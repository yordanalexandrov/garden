import { describe, expect, it } from "vitest";

import { TestPushAdapter } from "../../src/integrations/push/test-push.adapter.js";
import type { UUID } from "../../src/modules/auth/auth.types.js";
import type { PushSubscription, PushSubscriptionsRepository } from "../../src/modules/notifications/notifications.types.js";
import type { OccurrenceDeliveryRepository } from "../../src/modules/schedules/occurrence-delivery.repository.js";
import { OccurrenceDeliveryService } from "../../src/modules/schedules/occurrence-delivery.service.js";
import type { OccurrenceNotificationCandidate } from "../../src/modules/schedules/occurrence-notification.js";

const ACCOUNT_A = "22222222-2222-4222-8222-222222222222";
const OCCURRENCE_A = "11111111-1111-4111-8111-111111111111";
// 07:30 Europe/Sofia (UTC+3 in July) => 04:30Z
const DUE_AT = new Date("2026-07-06T04:30:00.000Z");

function candidate(overrides: Partial<OccurrenceNotificationCandidate> = {}): OccurrenceNotificationCandidate {
  return {
    id: OCCURRENCE_A,
    accountId: ACCOUNT_A,
    scheduleId: "33333333-3333-4333-8333-333333333333",
    scheduledDate: "2026-07-06",
    scheduledTime: "07:30",
    snoozedUntil: null,
    notifiedAt: null,
    timezone: "Europe/Sofia",
    scheduleName: "Домати",
    targetSummary: "2 цели",
    ...overrides
  };
}

class FakeDeliveryRepository implements OccurrenceDeliveryRepository {
  readonly notified: Array<{ id: UUID; at: Date }> = [];

  constructor(private readonly candidates: OccurrenceNotificationCandidate[]) {}

  async listNotifiableOccurrences(): Promise<OccurrenceNotificationCandidate[]> {
    return Promise.resolve(this.candidates);
  }

  async markOccurrenceNotified(occurrenceId: UUID, notifiedAt: Date): Promise<void> {
    await Promise.resolve();
    this.notified.push({ id: occurrenceId, at: notifiedAt });
  }
}

class FakeSubscriptionsRepository implements PushSubscriptionsRepository {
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

  async deactivateByEndpoint(): Promise<void> {
    await Promise.resolve();
  }
}

function subscription(): PushSubscription {
  return {
    id: "99999999-9999-4999-8999-999999999999",
    accountId: ACCOUNT_A,
    endpoint: "https://push-service.example/abc",
    p256dh: "p",
    auth: "a",
    userAgent: null,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date()
  };
}

describe("OccurrenceDeliveryService", () => {
  it("sends a notification for a due occurrence and marks it notified", async () => {
    const repo = new FakeDeliveryRepository([candidate()]);
    const push = new TestPushAdapter();
    const service = new OccurrenceDeliveryService(
      repo,
      new FakeSubscriptionsRepository(new Map([[ACCOUNT_A, [subscription()]]])),
      push
    );

    const result = await service.deliverDueOccurrences(new Date(DUE_AT.getTime() + 60_000));

    expect(result).toEqual({ processed: 1, sent: 1, failed: 0, skipped: 0 });
    expect(push.sentNotifications).toHaveLength(1);
    expect(push.sentNotifications[0]!.payload.notification.data).toMatchObject({
      type: "schedule_occurrence",
      occurrenceId: OCCURRENCE_A
    });
    expect(repo.notified).toHaveLength(1);
  });

  it("does not process an occurrence before its scheduled time", async () => {
    const repo = new FakeDeliveryRepository([candidate()]);
    const push = new TestPushAdapter();
    const service = new OccurrenceDeliveryService(
      repo,
      new FakeSubscriptionsRepository(new Map([[ACCOUNT_A, [subscription()]]])),
      push
    );

    const result = await service.deliverDueOccurrences(new Date(DUE_AT.getTime() - 60_000));

    expect(result.processed).toBe(0);
    expect(push.sentNotifications).toHaveLength(0);
    expect(repo.notified).toHaveLength(0);
  });

  it("does not re-notify an occurrence already notified for the same wave", async () => {
    const repo = new FakeDeliveryRepository([candidate({ notifiedAt: DUE_AT })]);
    const push = new TestPushAdapter();
    const service = new OccurrenceDeliveryService(
      repo,
      new FakeSubscriptionsRepository(new Map([[ACCOUNT_A, [subscription()]]])),
      push
    );

    const result = await service.deliverDueOccurrences(new Date(DUE_AT.getTime() + 3_600_000));

    expect(result.processed).toBe(0);
    expect(push.sentNotifications).toHaveLength(0);
  });

  it("marks notified but skips sending when the account has no active subscription", async () => {
    const repo = new FakeDeliveryRepository([candidate()]);
    const push = new TestPushAdapter();
    const service = new OccurrenceDeliveryService(repo, new FakeSubscriptionsRepository(new Map()), push);

    const result = await service.deliverDueOccurrences(new Date(DUE_AT.getTime() + 60_000));

    expect(result).toEqual({ processed: 1, sent: 0, failed: 0, skipped: 1 });
    expect(push.sentNotifications).toHaveLength(0);
    expect(repo.notified).toHaveLength(1);
  });
});
