import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadConfig } from "../../src/config/config.js";
import { createDbClient } from "../../src/db/db.js";
import type { DbClient } from "../../src/db/transaction.js";
import { KyselyAccountsRepository } from "../../src/modules/accounts/accounts.repository.js";
import { TestAuthAdapter } from "../../src/modules/auth/test-auth.adapter.js";
import { KyselyOccurrenceDeliveryRepository } from "../../src/modules/schedules/occurrence-delivery.repository.js";
import { createTestPool, hasTestDatabase, resetAndApplyBaseline } from "../db/helpers/test-database.js";
import { AccountFixtureIds, insertAuthAccountFixtures } from "../helpers/accounts.js";
import { createTestApp } from "../helpers/app.js";
import { accountAAuthHeaders } from "../helpers/auth.js";

const describeDatabase = hasTestDatabase() ? describe : describe.skip;

const Ids = {
  placeA: "11111111-1111-4111-8111-111111111111",
  bedA: "55555555-5555-4555-8555-555555555555"
} as const;

describeDatabase("Occurrence delivery repository", () => {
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
      Ids.bedA,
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

  it("lists materialized occurrences as notify candidates and marks them notified", async () => {
    await app!.inject({
      method: "POST",
      url: "/api/v1/schedules",
      headers: accountAAuthHeaders(),
      payload: {
        placeId: Ids.placeA,
        activityType: "watering",
        name: "Домати",
        targetScopeType: "all_beds_in_place",
        frequency: "every_n_days",
        interval: 1,
        timeOfDay: "07:30",
        startsOn: "2026-01-01"
      }
    });

    const repository = new KyselyOccurrenceDeliveryRepository(dbClient);
    const far = new Date("2999-01-01T00:00:00.000Z");
    const candidates = await repository.listNotifiableOccurrences(far, 100);

    expect(candidates.length).toBeGreaterThan(0);
    const first = candidates[0]!;
    expect(first).toMatchObject({
      accountId: AccountFixtureIds.accountA,
      timezone: "Europe/Sofia",
      scheduleName: "Домати",
      notifiedAt: null
    });
    expect(first.targetSummary).toContain("цел");

    const notifiedAt = new Date();
    await repository.markOccurrenceNotified(first.id, notifiedAt);

    const row = await pool.query<{ notified_at: Date | null }>(
      `select notified_at from schedule_occurrences where id = $1`,
      [first.id]
    );
    expect(row.rows[0]?.notified_at).not.toBeNull();
  });
});
