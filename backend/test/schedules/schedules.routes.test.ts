import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDbClient } from "../../src/db/db.js";
import type { DbClient } from "../../src/db/transaction.js";
import { KyselyAccountsRepository } from "../../src/modules/accounts/accounts.repository.js";
import { TestAuthAdapter } from "../../src/modules/auth/test-auth.adapter.js";
import { loadConfig } from "../../src/config/config.js";
import { createTestPool, hasTestDatabase, resetAndApplyBaseline } from "../db/helpers/test-database.js";
import { AccountFixtureIds, insertAuthAccountFixtures } from "../helpers/accounts.js";
import { createTestApp } from "../helpers/app.js";
import { accountAAuthHeaders, accountBAuthHeaders } from "../helpers/auth.js";

const describeDatabase = hasTestDatabase() ? describe : describe.skip;

const Ids = {
  placeA: "11111111-1111-4111-8111-111111111111",
  placeB: "22222222-2222-4222-8222-222222222222",
  bedA: "55555555-5555-4555-8555-555555555555",
  bedB: "66666666-6666-4666-8666-666666666666"
} as const;

type ScheduleOccurrenceDto = {
  id: string;
  scheduledDate: string;
  scheduledTime: string;
  status: string;
};

type ScheduleDetailResponse = {
  data: {
    id: string;
    placeId: string;
    activityType: string;
    amountMinutes: number | null;
    frequency: string;
    interval: number;
    weekdays: number[] | null;
    timeOfDay: string;
    status: string;
    targets: Array<{ targetType: string; targetId: string }>;
    upcomingOccurrences: ScheduleOccurrenceDto[];
  };
};

type ScheduleListResponse = {
  data: {
    items: Array<{ id: string; status: string; targetSummary: string; frequency: string }>;
    total: number;
  };
};

function validCreatePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    placeId: Ids.placeA,
    activityType: "watering",
    amountMinutes: 20,
    targetScopeType: "all_beds_in_place",
    frequency: "weekly",
    interval: 1,
    weekdays: [1, 3, 5],
    timeOfDay: "07:30",
    startsOn: "2026-01-01",
    ...overrides
  };
}

function weekdayOf(isoDate: string): number {
  return new Date(`${isoDate}T00:00:00.000Z`).getUTCDay();
}

function parseJson<T>(response: { body: string }): T {
  return JSON.parse(response.body) as T;
}

describe("Schedules routes (no database)", () => {
  let app: FastifyInstance | undefined;

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it("protects schedule routes and validates recurrence before dispatch", async () => {
    app = await createTestApp({
      auth: {
        authPort: new TestAuthAdapter(),
        accountsRepository: new StaticAccountsRepository()
      }
    });

    const unauthenticated = await app.inject({ method: "GET", url: "/api/v1/schedules" });
    const weeklyWithoutWeekdays = await app.inject({
      method: "POST",
      url: "/api/v1/schedules",
      headers: accountAAuthHeaders(),
      payload: validCreatePayload({ weekdays: undefined })
    });
    const weekdaysOnEveryNDays = await app.inject({
      method: "POST",
      url: "/api/v1/schedules",
      headers: accountAAuthHeaders(),
      payload: validCreatePayload({ frequency: "every_n_days", weekdays: [1] })
    });

    expect(unauthenticated.statusCode).toBe(401);
    expect(weeklyWithoutWeekdays.statusCode).toBe(400);
    expect(weekdaysOnEveryNDays.statusCode).toBe(400);
  });
});

describeDatabase("Schedules routes with database", () => {
  let pool: Pool;
  let dbClient: DbClient;
  let app: FastifyInstance | undefined;

  beforeEach(async () => {
    pool = createTestPool();
    await resetAndApplyBaseline(pool);
    await insertAuthAccountFixtures(pool);
    await insertSchedulesFixture(pool);
    dbClient = createDbClient(
      loadConfig({
        NODE_ENV: "test",
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
      })
    );
    app = await createTestApp({
      db: dbClient,
      auth: {
        authPort: new TestAuthAdapter(),
        accountsRepository: new KyselyAccountsRepository(dbClient)
      }
    });
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    await dbClient.destroy();
    await pool.end();
  });

  it("creates a weekly schedule, resolves targets and materializes future occurrences", async () => {
    const created = await app!.inject({
      method: "POST",
      url: "/api/v1/schedules",
      headers: accountAAuthHeaders(),
      payload: validCreatePayload()
    });

    expect(created.statusCode).toBe(200);
    const body = parseJson<ScheduleDetailResponse>(created);
    expect(body.data).toMatchObject({
      activityType: "watering",
      amountMinutes: 20,
      frequency: "weekly",
      timeOfDay: "07:30",
      status: "active"
    });
    expect(body.data.targets).toEqual([expect.objectContaining({ targetType: "bed", targetId: Ids.bedA })]);
    expect(body.data.upcomingOccurrences.length).toBeGreaterThan(0);
    for (const occurrence of body.data.upcomingOccurrences) {
      expect([1, 3, 5]).toContain(weekdayOf(occurrence.scheduledDate));
      expect(occurrence.status).toBe("pending");
      expect(occurrence.scheduledTime).toBe("07:30");
    }
  });

  it("scopes schedules by account and returns 404 across accounts", async () => {
    const created = parseJson<ScheduleDetailResponse>(
      await app!.inject({
        method: "POST",
        url: "/api/v1/schedules",
        headers: accountAAuthHeaders(),
        payload: validCreatePayload()
      })
    );

    const crossAccount = await app!.inject({
      method: "GET",
      url: `/api/v1/schedules/${created.data.id}`,
      headers: accountBAuthHeaders()
    });

    expect(crossAccount.statusCode).toBe(404);
  });

  it("lists schedules filtered by status", async () => {
    await app!.inject({
      method: "POST",
      url: "/api/v1/schedules",
      headers: accountAAuthHeaders(),
      payload: validCreatePayload()
    });

    const list = await app!.inject({
      method: "GET",
      url: "/api/v1/schedules?status=active&page=1&pageSize=10",
      headers: accountAAuthHeaders()
    });

    expect(list.statusCode).toBe(200);
    const body = parseJson<ScheduleListResponse>(list);
    expect(body.data.total).toBe(1);
    expect(body.data.items[0]).toMatchObject({ status: "active", frequency: "weekly", targetSummary: "1 target" });
  });

  it("pauses and resumes a schedule, removing and restoring future occurrences", async () => {
    const created = parseJson<ScheduleDetailResponse>(
      await app!.inject({
        method: "POST",
        url: "/api/v1/schedules",
        headers: accountAAuthHeaders(),
        payload: validCreatePayload()
      })
    );

    const paused = await app!.inject({
      method: "POST",
      url: `/api/v1/schedules/${created.data.id}/pause`,
      headers: accountAAuthHeaders()
    });
    const resumed = await app!.inject({
      method: "POST",
      url: `/api/v1/schedules/${created.data.id}/resume`,
      headers: accountAAuthHeaders()
    });

    expect(paused.statusCode).toBe(200);
    expect(parseJson<ScheduleDetailResponse>(paused).data.status).toBe("paused");
    expect(parseJson<ScheduleDetailResponse>(paused).data.upcomingOccurrences).toEqual([]);
    expect(resumed.statusCode).toBe(200);
    expect(parseJson<ScheduleDetailResponse>(resumed).data.status).toBe("active");
    expect(parseJson<ScheduleDetailResponse>(resumed).data.upcomingOccurrences.length).toBeGreaterThan(0);
  });

  it("does not create any activities when materializing occurrences", async () => {
    await app!.inject({
      method: "POST",
      url: "/api/v1/schedules",
      headers: accountAAuthHeaders(),
      payload: validCreatePayload()
    });

    const state = await pool.query<{ activities: string; reminders: string }>(
      `select
         (select count(*) from activities) as activities,
         (select count(*) from task_reminders) as reminders`
    );
    expect(state.rows[0]).toEqual({ activities: "0", reminders: "0" });
  });
});

async function insertSchedulesFixture(pool: Pool): Promise<void> {
  await pool.query(
    `insert into places (id, account_id, name, timezone)
     values ($1, $2, 'Place A', 'Europe/Sofia'), ($3, $4, 'Place B', 'UTC')`,
    [Ids.placeA, AccountFixtureIds.accountA, Ids.placeB, AccountFixtureIds.accountB]
  );
  await pool.query(
    `insert into beds (id, account_id, place_id, name, status)
     values ($1, $2, $3, 'Bed A', 'active'), ($4, $5, $6, 'Bed B', 'active')`,
    [Ids.bedA, AccountFixtureIds.accountA, Ids.placeA, Ids.bedB, AccountFixtureIds.accountB, Ids.placeB]
  );
}

class StaticAccountsRepository extends KyselyAccountsRepository {
  constructor() {
    super({ db: undefined as never });
  }

  override findById() {
    return Promise.resolve({
      id: AccountFixtureIds.accountA,
      email: "account-a@example.com",
      displayName: "Account A",
      createdAt: new Date("2026-05-18T00:00:00.000Z"),
      updatedAt: new Date("2026-05-18T00:00:00.000Z"),
      archivedAt: null
    });
  }
}
