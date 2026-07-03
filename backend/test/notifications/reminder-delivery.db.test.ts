import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TestPushAdapter } from "../../src/integrations/push/test-push.adapter.js";
import { loadConfig } from "../../src/config/config.js";
import { createDbClient } from "../../src/db/db.js";
import type { DbClient } from "../../src/db/transaction.js";
import { KyselyPushSubscriptionsRepository } from "../../src/modules/notifications/push-subscriptions.repository.js";
import { KyselyReminderDeliveryRepository } from "../../src/modules/notifications/reminder-delivery.repository.js";
import { ReminderDeliveryService } from "../../src/modules/notifications/reminder-delivery.service.js";
import { createTestPool, hasTestDatabase, resetAndApplyBaseline } from "../db/helpers/test-database.js";
import { AccountFixtureIds, insertAuthAccountFixtures } from "../helpers/accounts.js";

const describeDatabase = hasTestDatabase() ? describe : describe.skip;

const NOW = new Date("2026-05-23T06:00:00.000Z");

const Ids = {
  plannedTaskA: "11111111-1111-4111-8111-111111111111",
  suggestedTaskA: "22222222-2222-4222-8222-222222222222",
  plannedTaskB: "33333333-3333-4333-8333-333333333333",
  dueReminderA: "44444444-4444-4444-8444-444444444444",
  futureReminderA: "55555555-5555-4555-8555-555555555555",
  dueReminderB: "77777777-7777-4777-8777-777777777777"
} as const;

describeDatabase("Reminder delivery worker with database", () => {
  let pool: Pool;
  let dbClient: DbClient | undefined;

  beforeEach(async () => {
    pool = createTestPool();
    await resetAndApplyBaseline(pool);
    await insertAuthAccountFixtures(pool);
    await insertReminderFixture(pool);
    dbClient = createDbClient(
      loadConfig({
        NODE_ENV: "test",
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
      })
    );
  });

  afterEach(async () => {
    await dbClient?.destroy();
    await pool.end();
  });

  it("delivers only due planned reminders, marks them sent, and never changes task status", async () => {
    await insertSubscription(pool, AccountFixtureIds.accountA, "https://push-service.example/a");
    await insertSubscription(pool, AccountFixtureIds.accountB, "https://push-service.example/b");
    const push = new TestPushAdapter();
    const service = buildService(push);

    const result = await service.deliverDueReminders(NOW);

    expect(result).toEqual({ processed: 2, sent: 2, failed: 0, skipped: 0 });
    // Account A due reminder -> A subscription; account B due reminder -> B subscription.
    expect(push.sentReminders).toHaveLength(2);
    const endpoints = push.sentReminders.map((send) => send.subscription.endpoint).sort();
    expect(endpoints).toEqual(["https://push-service.example/a", "https://push-service.example/b"]);

    expect(await reminderStatus(pool, Ids.dueReminderA)).toBe("sent");
    expect(await reminderSentAt(pool, Ids.dueReminderA)).not.toBeNull();
    expect(await reminderStatus(pool, Ids.dueReminderB)).toBe("sent");
    // Future reminder stays scheduled.
    expect(await reminderStatus(pool, Ids.futureReminderA)).toBe("scheduled");

    // Task statuses are unchanged by delivery.
    expect(await taskStatus(pool, Ids.plannedTaskA)).toBe("planned");
    expect(await taskStatus(pool, Ids.suggestedTaskA)).toBe("suggested");
  });

  it("marks a reminder failed (not sent) when the account has no active subscriptions", async () => {
    const push = new TestPushAdapter();
    const service = buildService(push);

    const result = await service.deliverDueReminders(NOW);

    expect(result.failed).toBe(2);
    expect(result.sent).toBe(0);
    expect(push.sentReminders).toHaveLength(0);
    expect(await reminderStatus(pool, Ids.dueReminderA)).toBe("failed");
    // Delivery status changes never touch task state.
    expect(await taskStatus(pool, Ids.plannedTaskA)).toBe("planned");
  });

  it("marks a reminder failed on provider failure and leaves the task untouched", async () => {
    await insertSubscription(pool, AccountFixtureIds.accountA, "https://push-service.example/a");
    const push = new TestPushAdapter({ failSends: true });
    const service = buildService(push);

    const result = await service.deliverDueReminders(NOW);

    expect(result.failed).toBeGreaterThanOrEqual(1);
    expect(await reminderStatus(pool, Ids.dueReminderA)).toBe("failed");
    expect(await taskStatus(pool, Ids.plannedTaskA)).toBe("planned");
  });

  it("deactivates expired subscriptions and is idempotent across runs", async () => {
    await insertSubscription(pool, AccountFixtureIds.accountA, "https://push-service.example/a");
    const push = new TestPushAdapter({ failSends: true, expireSubscriptions: true });
    const service = buildService(push);

    await service.deliverDueReminders(NOW);
    expect(await subscriptionActive(pool, "https://push-service.example/a")).toBe(false);

    // Second run must not re-process sent/failed reminders.
    const secondRun = await service.deliverDueReminders(NOW);
    expect(secondRun.processed).toBe(0);
  });

  function buildService(push: TestPushAdapter): ReminderDeliveryService {
    if (dbClient === undefined) {
      throw new Error("dbClient is not initialized");
    }

    return new ReminderDeliveryService(
      new KyselyReminderDeliveryRepository(dbClient),
      new KyselyPushSubscriptionsRepository(dbClient),
      push
    );
  }
});

async function insertReminderFixture(pool: Pool): Promise<void> {
  await pool.query(
    `insert into tasks (id, account_id, place_id, type, due_date, source_type, target_scope_type, status, confirmed_at)
     values
       ($1, $4, null, 'spraying', '2026-05-23', 'manual', 'whole_place', 'planned', now()),
       ($2, $4, null, 'spraying', '2026-05-23', 'manual', 'whole_place', 'suggested', null),
       ($3, $5, null, 'spraying', '2026-05-23', 'manual', 'whole_place', 'planned', now())`,
    [Ids.plannedTaskA, Ids.suggestedTaskA, Ids.plannedTaskB, AccountFixtureIds.accountA, AccountFixtureIds.accountB]
  );
  // A DB guard (migration 004) rejects reminders for non-planned tasks, so the
  // suggested task intentionally has none. The worker's defensive skip of
  // non-planned tasks is covered by the service unit test.
  await pool.query(
    `insert into task_reminders (id, task_id, reminder_type, scheduled_for, status)
     values
       ($1, $4, 'same_day', '2026-05-23T05:00:00.000Z', 'scheduled'),
       ($2, $4, 'day_before', '2026-06-01T05:00:00.000Z', 'scheduled'),
       ($3, $5, 'same_day', '2026-05-23T05:00:00.000Z', 'scheduled')`,
    [Ids.dueReminderA, Ids.futureReminderA, Ids.dueReminderB, Ids.plannedTaskA, Ids.plannedTaskB]
  );
}

async function insertSubscription(pool: Pool, accountId: string, endpoint: string): Promise<void> {
  await pool.query(
    `insert into push_subscriptions (account_id, endpoint, p256dh, auth, is_active)
     values ($1, $2, 'p256dh', 'auth', true)`,
    [accountId, endpoint]
  );
}

async function reminderStatus(pool: Pool, id: string): Promise<string> {
  const result = await pool.query<{ status: string }>("select status from task_reminders where id = $1", [id]);
  return result.rows[0]!.status;
}

async function reminderSentAt(pool: Pool, id: string): Promise<Date | null> {
  const result = await pool.query<{ sent_at: Date | null }>("select sent_at from task_reminders where id = $1", [id]);
  return result.rows[0]!.sent_at;
}

async function taskStatus(pool: Pool, id: string): Promise<string> {
  const result = await pool.query<{ status: string }>("select status from tasks where id = $1", [id]);
  return result.rows[0]!.status;
}

async function subscriptionActive(pool: Pool, endpoint: string): Promise<boolean> {
  const result = await pool.query<{ is_active: boolean }>(
    "select is_active from push_subscriptions where endpoint = $1",
    [endpoint]
  );
  return result.rows[0]!.is_active;
}
