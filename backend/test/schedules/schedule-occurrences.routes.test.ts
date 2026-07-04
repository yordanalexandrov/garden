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
  bedA: "55555555-5555-4555-8555-555555555555"
} as const;

type OccurrenceDto = { id: string; scheduledDate: string; status: string; snoozeType: string | null };
type ScheduleDetail = { data: { id: string; upcomingOccurrences: OccurrenceDto[] } };
type OccurrenceDetail = {
  data: {
    id: string;
    status: string;
    snoozeType: string | null;
    snoozedUntil: string | null;
    placeId: string;
    activityType: string;
    targetScopeType: string;
    targets: Array<{ targetType: string; targetId: string }>;
  };
};

function json<T>(response: { body: string }): T {
  return JSON.parse(response.body) as T;
}

function dailyPayload(): Record<string, unknown> {
  return {
    placeId: Ids.placeA,
    activityType: "watering",
    amountMinutes: 15,
    targetScopeType: "all_beds_in_place",
    frequency: "every_n_days",
    interval: 1,
    timeOfDay: "07:30",
    startsOn: "2026-01-01"
  };
}

describeDatabase("Schedule occurrence actions", () => {
  let pool: Pool;
  let dbClient: DbClient;
  let app: FastifyInstance | undefined;

  beforeEach(async () => {
    pool = createTestPool();
    await resetAndApplyBaseline(pool);
    await insertAuthAccountFixtures(pool);
    await pool.query(
      `insert into places (id, account_id, name, timezone) values ($1, $2, 'Place A', 'Europe/Sofia')`,
      [Ids.placeA, AccountFixtureIds.accountA]
    );
    await pool.query(
      `insert into beds (id, account_id, place_id, name, status) values ($1, $2, $3, 'Bed A', 'active')`,
      [Ids.bedA, AccountFixtureIds.accountA, Ids.placeA]
    );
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

  async function firstOccurrenceId(): Promise<string> {
    const created = json<ScheduleDetail>(
      await app!.inject({ method: "POST", url: "/api/v1/schedules", headers: accountAAuthHeaders(), payload: dailyPayload() })
    );
    return created.data.upcomingOccurrences[0]!.id;
  }

  it("returns occurrence detail with schedule context for prefill", async () => {
    const occurrenceId = await firstOccurrenceId();

    const detail = await app!.inject({
      method: "GET",
      url: `/api/v1/schedule-occurrences/${occurrenceId}`,
      headers: accountAAuthHeaders()
    });

    expect(detail.statusCode).toBe(200);
    expect(json<OccurrenceDetail>(detail).data).toMatchObject({
      id: occurrenceId,
      placeId: Ids.placeA,
      activityType: "watering",
      targetScopeType: "all_beds_in_place",
      targets: [expect.objectContaining({ targetType: "bed", targetId: Ids.bedA })]
    });
  });

  it("snoozes an occurrence by half a day", async () => {
    const occurrenceId = await firstOccurrenceId();

    const snoozed = await app!.inject({
      method: "POST",
      url: `/api/v1/schedule-occurrences/${occurrenceId}/snooze`,
      headers: accountAAuthHeaders(),
      payload: { type: "half_day" }
    });

    expect(snoozed.statusCode).toBe(200);
    expect(json<OccurrenceDetail>(snoozed).data).toMatchObject({ status: "snoozed", snoozeType: "half_day" });
    expect(json<OccurrenceDetail>(snoozed).data.snoozedUntil).toEqual(expect.any(String));
  });

  it("surfaces a one-day-snoozed occurrence on the next day in the calendar (no dedup)", async () => {
    // interval 7 => the day after an occurrence has no occurrence, so one_day moves (not dedup)
    const created = json<ScheduleDetail>(
      await app!.inject({
        method: "POST",
        url: "/api/v1/schedules",
        headers: accountAAuthHeaders(),
        payload: { ...dailyPayload(), frequency: "every_n_days", interval: 7 }
      })
    );
    const occurrence = created.data.upcomingOccurrences[0]!;
    const nextDay = new Date(`${occurrence.scheduledDate}T00:00:00.000Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const nextDayIso = nextDay.toISOString().slice(0, 10);

    const snoozed = await app!.inject({
      method: "POST",
      url: `/api/v1/schedule-occurrences/${occurrence.id}/snooze`,
      headers: accountAAuthHeaders(),
      payload: { type: "one_day" }
    });
    expect(json<OccurrenceDetail>(snoozed).data.status).toBe("snoozed");

    const from = occurrence.scheduledDate;
    const to = new Date(Date.now() + 40 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const calendar = await app!.inject({
      method: "GET",
      url: `/api/v1/calendar?from=${from}&to=${to}`,
      headers: accountAAuthHeaders()
    });
    const occurrences = json<{
      data: { scheduleOccurrences: Array<{ id: string; scheduledDate: string; status: string }> };
    }>(calendar).data.scheduleOccurrences;
    const shown = occurrences.find((o) => o.id === occurrence.id);

    expect(shown).toBeDefined();
    expect(shown!.status).toBe("snoozed");
    expect(shown!.scheduledDate).toBe(nextDayIso);
  });

  it("discards today's occurrence on one-day snooze when the next day already has one (dedup)", async () => {
    const occurrenceId = await firstOccurrenceId();

    const snoozed = await app!.inject({
      method: "POST",
      url: `/api/v1/schedule-occurrences/${occurrenceId}/snooze`,
      headers: accountAAuthHeaders(),
      payload: { type: "one_day" }
    });

    // daily schedule => next day occurrence exists => today's is discarded
    expect(snoozed.statusCode).toBe(200);
    expect(json<OccurrenceDetail>(snoozed).data.status).toBe("discarded");
  });

  it("discards an occurrence and rejects a second action with 409", async () => {
    const occurrenceId = await firstOccurrenceId();

    const discarded = await app!.inject({
      method: "POST",
      url: `/api/v1/schedule-occurrences/${occurrenceId}/discard`,
      headers: accountAAuthHeaders()
    });
    const again = await app!.inject({
      method: "POST",
      url: `/api/v1/schedule-occurrences/${occurrenceId}/discard`,
      headers: accountAAuthHeaders()
    });

    expect(discarded.statusCode).toBe(200);
    expect(json<OccurrenceDetail>(discarded).data.status).toBe("discarded");
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ error: { code: "CONFLICT" } });
  });

  it("closes the occurrence when an activity is created from it", async () => {
    const occurrenceId = await firstOccurrenceId();

    const activity = await app!.inject({
      method: "POST",
      url: "/api/v1/activities",
      headers: accountAAuthHeaders(),
      payload: {
        placeId: Ids.placeA,
        type: "watering",
        performedAt: new Date().toISOString(),
        targetScopeType: "all_beds_in_place",
        allowInventoryShortage: false,
        sourceOccurrenceId: occurrenceId
      }
    });

    expect(activity.statusCode).toBe(200);
    expect(json<{ data: { closedOccurrence: { id: string; status: string } | null } }>(activity).data.closedOccurrence).toEqual({
      id: occurrenceId,
      status: "done"
    });

    const detail = await app!.inject({
      method: "GET",
      url: `/api/v1/schedule-occurrences/${occurrenceId}`,
      headers: accountAAuthHeaders()
    });
    const occurrence = json<OccurrenceDetail & { data: { activityId: string | null } }>(detail).data;
    expect(occurrence.status).toBe("done");

    const state = await pool.query<{ activities: string }>(`select count(*) as activities from activities`);
    expect(state.rows[0]).toEqual({ activities: "1" });
  });

  it("rejects a second activity claiming the same occurrence with 409", async () => {
    const occurrenceId = await firstOccurrenceId();
    const payload = {
      placeId: Ids.placeA,
      type: "watering",
      performedAt: new Date().toISOString(),
      targetScopeType: "all_beds_in_place",
      allowInventoryShortage: false,
      sourceOccurrenceId: occurrenceId
    };

    const first = await app!.inject({ method: "POST", url: "/api/v1/activities", headers: accountAAuthHeaders(), payload });
    const second = await app!.inject({ method: "POST", url: "/api/v1/activities", headers: accountAAuthHeaders(), payload });

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(409);
    const activities = await pool.query<{ count: string }>(`select count(*) as count from activities`);
    expect(activities.rows[0]).toEqual({ count: "1" });
  });

  it("rejects closing an occurrence when the activity type does not match the schedule", async () => {
    const occurrenceId = await firstOccurrenceId();

    const activity = await app!.inject({
      method: "POST",
      url: "/api/v1/activities",
      headers: accountAAuthHeaders(),
      payload: {
        placeId: Ids.placeA,
        type: "pruning",
        performedAt: new Date().toISOString(),
        targetScopeType: "all_beds_in_place",
        allowInventoryShortage: false,
        sourceOccurrenceId: occurrenceId
      }
    });

    expect(activity.statusCode).toBe(422);
    const activities = await pool.query<{ count: string }>(`select count(*) as count from activities`);
    expect(activities.rows[0]).toEqual({ count: "0" });
  });

  it("scopes occurrence access by account", async () => {
    const occurrenceId = await firstOccurrenceId();

    const crossAccount = await app!.inject({
      method: "GET",
      url: `/api/v1/schedule-occurrences/${occurrenceId}`,
      headers: accountBAuthHeaders()
    });

    expect(crossAccount.statusCode).toBe(404);
  });

  it("surfaces schedule occurrences in the calendar feed", async () => {
    await app!.inject({ method: "POST", url: "/api/v1/schedules", headers: accountAAuthHeaders(), payload: dailyPayload() });

    const from = new Date().toISOString().slice(0, 10);
    const to = new Date(Date.now() + 40 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const calendar = await app!.inject({
      method: "GET",
      url: `/api/v1/calendar?from=${from}&to=${to}`,
      headers: accountAAuthHeaders()
    });

    expect(calendar.statusCode).toBe(200);
    const feed = json<{ data: { scheduleOccurrences: Array<{ type: string; activityType: string; placeId: string }> } }>(
      calendar
    ).data;
    expect(feed.scheduleOccurrences.length).toBeGreaterThan(0);
    for (const occurrence of feed.scheduleOccurrences) {
      expect(occurrence.type).toBe("scheduleOccurrence");
      expect(occurrence.activityType).toBe("watering");
      expect(occurrence.placeId).toBe(Ids.placeA);
    }
  });

  it("does not create activities when acting on occurrences", async () => {
    const occurrenceId = await firstOccurrenceId();
    await app!.inject({
      method: "POST",
      url: `/api/v1/schedule-occurrences/${occurrenceId}/snooze`,
      headers: accountAAuthHeaders(),
      payload: { type: "half_day" }
    });

    const state = await pool.query<{ activities: string }>(`select count(*) as activities from activities`);
    expect(state.rows[0]).toEqual({ activities: "0" });
  });
});
