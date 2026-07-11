import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadConfig } from "../../src/config/config.js";
import { createDbClient } from "../../src/db/db.js";
import type { DbClient } from "../../src/db/transaction.js";
import { KyselyAccountsRepository } from "../../src/modules/accounts/accounts.repository.js";
import { TestAuthAdapter } from "../../src/modules/auth/test-auth.adapter.js";
import { KyselyOccurrenceGenerationRepository } from "../../src/modules/schedules/occurrence-generation.repository.js";
import { OccurrenceGenerationService } from "../../src/modules/schedules/occurrence-generation.service.js";
import { createTestPool, hasTestDatabase, resetAndApplyBaseline } from "../db/helpers/test-database.js";
import { AccountFixtureIds, insertAuthAccountFixtures } from "../helpers/accounts.js";
import { createTestApp } from "../helpers/app.js";
import { accountAAuthHeaders } from "../helpers/auth.js";

const describeDatabase = hasTestDatabase() ? describe : describe.skip;

const Ids = {
  placeA: "11111111-1111-4111-8111-111111111111"
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

async function createDailySchedule(app: FastifyInstance, name: string): Promise<string> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/schedules",
    headers: accountAAuthHeaders(),
    payload: {
      placeId: Ids.placeA,
      activityType: "watering",
      name,
      targetScopeType: "all_beds_in_place",
      frequency: "every_n_days",
      interval: 1,
      timeOfDay: "07:30",
      startsOn: "2026-01-01"
    }
  });

  const body: { data: { id: string } } = response.json();
  return body.data.id;
}

describeDatabase("Occurrence generation repository", () => {
  let pool: Pool;
  let dbClient: DbClient;
  let app: FastifyInstance | undefined;

  beforeEach(async () => {
    pool = createTestPool();
    await resetAndApplyBaseline(pool);
    await insertAuthAccountFixtures(pool);
    await pool.query(`insert into places (id, account_id, name, timezone) values ($1, $2, 'Place A', 'Europe/Sofia')`, [
      Ids.placeA,
      AccountFixtureIds.accountA
    ]);
    await pool.query(`insert into beds (id, account_id, place_id, name, status) values ($1, $2, $3, 'Bed A', 'active')`, [
      "55555555-5555-4555-8555-555555555555",
      AccountFixtureIds.accountA,
      Ids.placeA
    ]);
    dbClient = createDbClient(
      loadConfig({ NODE_ENV: "test", DATABASE_URL: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL })
    );
    app = await createTestApp({
      db: dbClient,
      auth: { authPort: new TestAuthAdapter(), accountsRepository: new KyselyAccountsRepository(dbClient) }
    });
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    await dbClient.destroy();
    await pool.end();
  });

  it("lists active non-archived schedules whose horizon lags and excludes paused ones", async () => {
    const activeId = await createDailySchedule(app!, "Домати");
    const pausedId = await createDailySchedule(app!, "Краставици");
    await app!.inject({ method: "POST", url: `/api/v1/schedules/${pausedId}/pause`, headers: accountAAuthHeaders() });

    const repository = new KyselyOccurrenceGenerationRepository(dbClient);
    const candidates = await repository.listSchedulesNeedingGeneration("2999-01-01", 100);

    const ids = candidates.map((candidate) => candidate.id);
    expect(ids).toContain(activeId);
    expect(ids).not.toContain(pausedId);

    const active = candidates.find((candidate) => candidate.id === activeId)!;
    expect(active.timezone).toBe("Europe/Sofia");
    expect(active.alreadyGenerated).toBeGreaterThan(0);

    // A cutoff at or before the seeded horizon returns nothing to extend.
    const none = await repository.listSchedulesNeedingGeneration("2000-01-01", 100);
    expect(none.map((candidate) => candidate.id)).not.toContain(activeId);
  });

  it("rolls the horizon forward as time advances, creating new future occurrences", async () => {
    const scheduleId = await createDailySchedule(app!, "Домати");

    const before = await pool.query<{ generated_until: string; max_date: string; total: string }>(
      `select generated_until::text,
              max(scheduled_date)::text as max_date,
              count(occ.*)::text as total
         from schedules s
         join schedule_occurrences occ on occ.schedule_id = s.id
        where s.id = $1
        group by generated_until`,
      [scheduleId]
    );
    const seededHorizon = before.rows[0]!.generated_until;
    const seededMaxDate = before.rows[0]!.max_date;
    const seededTotal = Number(before.rows[0]!.total);

    const service = new OccurrenceGenerationService(new KyselyOccurrenceGenerationRepository(dbClient));
    // Simulate the worker running 30 days later: the horizon must advance.
    const laterNow = new Date(Date.now() + 30 * DAY_MS);
    const result = await service.generateDueHorizon(laterNow);

    expect(result.schedulesExtended).toBeGreaterThanOrEqual(1);
    expect(result.occurrencesCreated).toBeGreaterThan(0);

    const after = await pool.query<{ generated_until: string; max_date: string; total: string }>(
      `select generated_until::text,
              max(scheduled_date)::text as max_date,
              count(occ.*)::text as total
         from schedules s
         join schedule_occurrences occ on occ.schedule_id = s.id
        where s.id = $1
        group by generated_until`,
      [scheduleId]
    );
    expect(after.rows[0]!.generated_until > seededHorizon).toBe(true);
    expect(after.rows[0]!.max_date > seededMaxDate).toBe(true);
    expect(Number(after.rows[0]!.total)).toBeGreaterThan(seededTotal);

    // Idempotent: a second pass at the same instant creates nothing new.
    const repeat = await service.generateDueHorizon(laterNow);
    expect(repeat.occurrencesCreated).toBe(0);
  });
});
