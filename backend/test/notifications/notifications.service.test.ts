import { describe, expect, it } from "vitest";

import { TestPushAdapter } from "../../src/integrations/push/test-push.adapter.js";
import type { AuthenticatedActor, UUID } from "../../src/modules/auth/auth.types.js";
import { NotificationsService } from "../../src/modules/notifications/notifications.service.js";
import type {
  PushSubscription,
  PushSubscriptionsRepository
} from "../../src/modules/notifications/notifications.types.js";

const ACCOUNT_A = "22222222-2222-4222-8222-222222222222";
const ACCOUNT_B = "33333333-3333-4333-8333-333333333333";

function actor(accountId: string = ACCOUNT_A): AuthenticatedActor {
  // Only `accountId` is read by the service under test.
  return { accountId } as AuthenticatedActor;
}

function subscription(overrides: Partial<PushSubscription> = {}): PushSubscription {
  return {
    id: "99999999-9999-4999-8999-999999999999",
    accountId: ACCOUNT_A,
    endpoint: "https://push-service.example/device-a",
    p256dh: "p",
    auth: "a",
    userAgent: null,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides
  };
}

class FakeSubscriptionsRepository implements PushSubscriptionsRepository {
  readonly deactivatedEndpoints: string[] = [];

  constructor(private readonly byAccount: Map<string, PushSubscription[]>) {}

  async listActiveByAccount(accountId: UUID): Promise<PushSubscription[]> {
    return Promise.resolve(this.byAccount.get(accountId) ?? []);
  }

  async upsertByEndpoint(): Promise<PushSubscription> {
    return Promise.reject(new Error("not used"));
  }

  async deactivate(): Promise<PushSubscription | null> {
    return Promise.resolve(null);
  }

  async deactivateByEndpoint(endpoint: string): Promise<void> {
    await Promise.resolve();
    this.deactivatedEndpoints.push(endpoint);
  }
}

describe("NotificationsService.sendTestNotification", () => {
  it("sends the built notification to every active device of the acting account only", async () => {
    const repo = new FakeSubscriptionsRepository(
      new Map([
        [
          ACCOUNT_A,
          [
            subscription({ endpoint: "https://push-service.example/a1" }),
            subscription({ id: "a2", endpoint: "https://push-service.example/a2" })
          ]
        ],
        [ACCOUNT_B, [subscription({ accountId: ACCOUNT_B, endpoint: "https://push-service.example/b1" })]]
      ])
    );
    const push = new TestPushAdapter();
    const service = new NotificationsService(repo, push);

    const result = await service.sendTestNotification(actor(), {
      title: "Тест",
      body: "Здравей",
      tag: "manual-test",
      type: "schedule_occurrence"
    });

    expect(result).toEqual({ devices: 2, sent: 2, failed: 0 });
    expect(push.sentNotifications).toHaveLength(2);

    const endpoints = push.sentNotifications.map((entry) => entry.subscription.endpoint);
    expect(endpoints).toEqual(["https://push-service.example/a1", "https://push-service.example/a2"]);

    const first = push.sentNotifications[0]!.payload.notification;
    expect(first.title).toBe("Тест");
    expect(first.body).toBe("Здравей");
    expect(first.tag).toBe("manual-test");
    expect(first.data).toMatchObject({ type: "schedule_occurrence", test: true, url: "/calendar" });
  });

  it("maps the click url from the notification type and omits an empty tag", async () => {
    const repo = new FakeSubscriptionsRepository(new Map([[ACCOUNT_A, [subscription()]]]));
    const push = new TestPushAdapter();
    const service = new NotificationsService(repo, push);

    await service.sendTestNotification(actor(), {
      title: "Reminder",
      body: "Body",
      type: "task_reminder"
    });

    const notification = push.sentNotifications[0]!.payload.notification;
    expect(notification.tag).toBeUndefined();
    expect(notification.data).toMatchObject({ type: "task_reminder", url: "/tasks" });
  });

  it("reports no devices when the account has no active subscription", async () => {
    const repo = new FakeSubscriptionsRepository(new Map());
    const push = new TestPushAdapter();
    const service = new NotificationsService(repo, push);

    const result = await service.sendTestNotification(actor(), {
      title: "T",
      body: "B",
      type: "task_reminder"
    });

    expect(result).toEqual({ devices: 0, sent: 0, failed: 0 });
    expect(push.sentNotifications).toHaveLength(0);
  });

  it("counts failures and deactivates subscriptions the provider reports as expired", async () => {
    const repo = new FakeSubscriptionsRepository(
      new Map([[ACCOUNT_A, [subscription({ endpoint: "https://push-service.example/dead" })]]])
    );
    const push = new TestPushAdapter({ failSends: true, expireSubscriptions: true });
    const service = new NotificationsService(repo, push);

    const result = await service.sendTestNotification(actor(), {
      title: "T",
      body: "B",
      type: "schedule_occurrence"
    });

    expect(result).toEqual({ devices: 1, sent: 0, failed: 1 });
    expect(repo.deactivatedEndpoints).toEqual(["https://push-service.example/dead"]);
  });

  it("fails clearly when no push provider is configured", async () => {
    const repo = new FakeSubscriptionsRepository(new Map([[ACCOUNT_A, [subscription()]]]));
    const service = new NotificationsService(repo);

    await expect(
      service.sendTestNotification(actor(), { title: "T", body: "B", type: "task_reminder" })
    ).rejects.toThrow(/push provider/i);
  });
});
