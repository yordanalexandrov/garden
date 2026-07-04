import { describe, expect, it } from "vitest";

import { PushProviderError, type PushPort } from "../../src/integrations/push/push.port.js";
import type { SendReminderInput } from "../../src/integrations/push/push.types.js";
import type {
  DueReminder,
  PushSubscription,
  PushSubscriptionsRepository,
  ReminderDeliveryRepository
} from "../../src/modules/notifications/notifications.types.js";
import { ReminderDeliveryService } from "../../src/modules/notifications/reminder-delivery.service.js";

const NOW = new Date("2026-05-23T06:00:00.000Z");
const ACCOUNT_A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

class FakeReminderRepository implements ReminderDeliveryRepository {
  readonly sent: Array<{ reminderId: string; sentAt: Date }> = [];
  readonly failed: string[] = [];

  constructor(private due: DueReminder[]) {}

  async listDueReminders(_now: Date, limit: number): Promise<DueReminder[]> {
    await Promise.resolve();
    return this.due.slice(0, limit);
  }

  async markReminderSent(reminderId: string, sentAt: Date): Promise<void> {
    await Promise.resolve();
    this.sent.push({ reminderId, sentAt });
    this.due = this.due.filter((reminder) => reminder.reminderId !== reminderId);
  }

  async markReminderFailed(reminderId: string): Promise<void> {
    await Promise.resolve();
    this.failed.push(reminderId);
    this.due = this.due.filter((reminder) => reminder.reminderId !== reminderId);
  }
}

class FakeSubscriptionsRepository implements PushSubscriptionsRepository {
  readonly deactivatedEndpoints: string[] = [];

  constructor(private readonly byAccount: Map<string, PushSubscription[]>) {}

  async upsertByEndpoint(): Promise<PushSubscription> {
    await Promise.resolve();
    throw new Error("not used");
  }

  async listActiveByAccount(accountId: string): Promise<PushSubscription[]> {
    await Promise.resolve();
    return this.byAccount.get(accountId) ?? [];
  }

  async deactivate(): Promise<PushSubscription | null> {
    await Promise.resolve();
    return null;
  }

  async deactivateByEndpoint(endpoint: string): Promise<void> {
    await Promise.resolve();
    this.deactivatedEndpoints.push(endpoint);
  }
}

class RecordingPushPort implements PushPort {
  readonly sends: SendReminderInput[] = [];

  async sendReminder(input: SendReminderInput): Promise<void> {
    await Promise.resolve();
    this.sends.push(input);
  }

  async sendNotification(): Promise<void> {
    await Promise.resolve();
  }
}

class FailingPushPort implements PushPort {
  constructor(private readonly options: { subscriptionExpired?: boolean } = {}) {}

  async sendReminder(): Promise<void> {
    await Promise.resolve();
    throw new PushProviderError("boom", this.options);
  }

  async sendNotification(): Promise<void> {
    await Promise.resolve();
    throw new PushProviderError("boom", this.options);
  }
}

function subscription(overrides: Partial<PushSubscription> = {}): PushSubscription {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    accountId: ACCOUNT_A,
    endpoint: "https://push-service.example/abc",
    p256dh: "p",
    auth: "a",
    userAgent: null,
    isActive: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides
  };
}

function dueReminder(overrides: Partial<DueReminder> = {}): DueReminder {
  return {
    reminderId: "22222222-2222-4222-8222-222222222222",
    taskId: "33333333-3333-4333-8333-333333333333",
    accountId: ACCOUNT_A,
    taskStatus: "planned",
    taskType: "spraying",
    dueDate: "2026-05-23",
    ...overrides
  };
}

describe("ReminderDeliveryService", () => {
  it("sends due planned reminders to active subscriptions and marks them sent", async () => {
    const reminders = new FakeReminderRepository([dueReminder()]);
    const subs = new FakeSubscriptionsRepository(new Map([[ACCOUNT_A, [subscription()]]]));
    const push = new RecordingPushPort();
    const service = new ReminderDeliveryService(reminders, subs, push);

    const result = await service.deliverDueReminders(NOW);

    expect(result).toEqual({ processed: 1, sent: 1, failed: 0, skipped: 0 });
    expect(push.sends).toHaveLength(1);
    expect(push.sends[0]?.payload.data.taskId).toBe("33333333-3333-4333-8333-333333333333");
    expect(reminders.sent).toEqual([{ reminderId: "22222222-2222-4222-8222-222222222222", sentAt: NOW }]);
    expect(reminders.failed).toEqual([]);
  });

  it("skips reminders for non-planned tasks without sending or updating them", async () => {
    const reminders = new FakeReminderRepository([dueReminder({ taskStatus: "canceled" })]);
    const subs = new FakeSubscriptionsRepository(new Map([[ACCOUNT_A, [subscription()]]]));
    const push = new RecordingPushPort();
    const service = new ReminderDeliveryService(reminders, subs, push);

    const result = await service.deliverDueReminders(NOW);

    expect(result).toEqual({ processed: 1, sent: 0, failed: 0, skipped: 1 });
    expect(push.sends).toHaveLength(0);
    expect(reminders.sent).toEqual([]);
    expect(reminders.failed).toEqual([]);
  });

  it("marks a reminder failed (not sent) when the account has no active subscriptions", async () => {
    const reminders = new FakeReminderRepository([dueReminder()]);
    const subs = new FakeSubscriptionsRepository(new Map());
    const push = new RecordingPushPort();
    const service = new ReminderDeliveryService(reminders, subs, push);

    const result = await service.deliverDueReminders(NOW);

    expect(result).toEqual({ processed: 1, sent: 0, failed: 1, skipped: 0 });
    expect(push.sends).toHaveLength(0);
    expect(reminders.sent).toHaveLength(0);
    expect(reminders.failed).toEqual(["22222222-2222-4222-8222-222222222222"]);
  });

  it("marks a reminder failed when every send fails and never touches task state", async () => {
    const reminders = new FakeReminderRepository([dueReminder()]);
    const subs = new FakeSubscriptionsRepository(new Map([[ACCOUNT_A, [subscription()]]]));
    const push = new FailingPushPort();
    const service = new ReminderDeliveryService(reminders, subs, push);

    const result = await service.deliverDueReminders(NOW);

    expect(result).toEqual({ processed: 1, sent: 0, failed: 1, skipped: 0 });
    expect(reminders.failed).toEqual(["22222222-2222-4222-8222-222222222222"]);
    expect(reminders.sent).toEqual([]);
  });

  it("deactivates expired subscriptions reported by the provider", async () => {
    const reminders = new FakeReminderRepository([dueReminder()]);
    const subs = new FakeSubscriptionsRepository(
      new Map([[ACCOUNT_A, [subscription({ endpoint: "https://push-service.example/gone" })]]])
    );
    const push = new FailingPushPort({ subscriptionExpired: true });
    const service = new ReminderDeliveryService(reminders, subs, push);

    const result = await service.deliverDueReminders(NOW);

    expect(result.failed).toBe(1);
    expect(subs.deactivatedEndpoints).toEqual(["https://push-service.example/gone"]);
  });

  it("marks sent if at least one subscription delivery succeeds", async () => {
    class PartialPushPort implements PushPort {
      readonly sends: SendReminderInput[] = [];

      async sendReminder(input: SendReminderInput): Promise<void> {
        await Promise.resolve();
        if (input.subscription.endpoint.endsWith("/bad")) {
          throw new PushProviderError("boom");
        }
        this.sends.push(input);
      }

      async sendNotification(): Promise<void> {
        await Promise.resolve();
      }
    }

    const reminders = new FakeReminderRepository([dueReminder()]);
    const subs = new FakeSubscriptionsRepository(
      new Map([
        [
          ACCOUNT_A,
          [
            subscription({ id: "aaaa1111-1111-4111-8111-111111111111", endpoint: "https://push-service.example/bad" }),
            subscription({ id: "bbbb2222-2222-4222-8222-222222222222", endpoint: "https://push-service.example/ok" })
          ]
        ]
      ])
    );
    const push = new PartialPushPort();
    const service = new ReminderDeliveryService(reminders, subs, push);

    const result = await service.deliverDueReminders(NOW);

    expect(result.sent).toBe(1);
    expect(result.failed).toBe(0);
    expect(push.sends).toHaveLength(1);
  });
});
