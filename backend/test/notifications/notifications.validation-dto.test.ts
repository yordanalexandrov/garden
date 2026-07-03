import { describe, expect, it } from "vitest";

import { PushProviderError } from "../../src/integrations/push/push.port.js";
import { TestPushAdapter } from "../../src/integrations/push/test-push.adapter.js";
import { toPushSubscriptionDto } from "../../src/modules/notifications/notifications.dto.js";
import type { PushSubscription } from "../../src/modules/notifications/notifications.types.js";
import { registerPushSubscriptionBodySchema } from "../../src/modules/notifications/notifications.validation.js";
import { buildReminderPayload } from "../../src/modules/notifications/reminder-delivery.service.js";

const VALID_BODY = {
  endpoint: "https://push-service.example/abc",
  keys: { p256dh: "p256dh-key", auth: "auth-key" },
  userAgent: "Mozilla/5.0"
};

describe("notifications validation, DTOs, and push adapter", () => {
  it("accepts a canonical subscription payload", () => {
    expect(registerPushSubscriptionBodySchema.safeParse(VALID_BODY).success).toBe(true);
    // userAgent is optional
    expect(
      registerPushSubscriptionBodySchema.safeParse({ endpoint: VALID_BODY.endpoint, keys: VALID_BODY.keys }).success
    ).toBe(true);
  });

  it("rejects missing endpoint, p256dh, and auth", () => {
    expect(registerPushSubscriptionBodySchema.safeParse({ keys: VALID_BODY.keys }).success).toBe(false);
    expect(
      registerPushSubscriptionBodySchema.safeParse({ endpoint: VALID_BODY.endpoint, keys: { auth: "auth-key" } }).success
    ).toBe(false);
    expect(
      registerPushSubscriptionBodySchema.safeParse({ endpoint: VALID_BODY.endpoint, keys: { p256dh: "p256dh-key" } })
        .success
    ).toBe(false);
    expect(
      registerPushSubscriptionBodySchema.safeParse({ endpoint: "", keys: { p256dh: "", auth: "" } }).success
    ).toBe(false);
  });

  it("does not accept a client-supplied accountId in the subscription body", () => {
    const parsed = registerPushSubscriptionBodySchema.parse({
      ...VALID_BODY,
      accountId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
    });

    expect(parsed).not.toHaveProperty("accountId");
  });

  it("maps subscription to a DTO without exposing key material", () => {
    const subscription: PushSubscription = {
      id: "11111111-1111-4111-8111-111111111111",
      accountId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      endpoint: "https://push-service.example/abc",
      p256dh: "secret-p256dh",
      auth: "secret-auth",
      userAgent: "Mozilla/5.0",
      isActive: true,
      createdAt: new Date("2026-05-13T12:00:00.000Z"),
      updatedAt: new Date("2026-05-13T12:00:00.000Z")
    };

    const dto = toPushSubscriptionDto(subscription);

    expect(dto).toEqual({
      id: "11111111-1111-4111-8111-111111111111",
      endpoint: "https://push-service.example/abc",
      isActive: true,
      createdAt: "2026-05-13T12:00:00.000Z"
    });
    const serialized = JSON.stringify(dto);
    expect(serialized).not.toContain("secret-p256dh");
    expect(serialized).not.toContain("secret-auth");
  });

  it("records deterministic sends and can simulate provider/expired failures", async () => {
    const adapter = new TestPushAdapter();
    const payload = buildReminderPayload({
      reminderId: "22222222-2222-4222-8222-222222222222",
      taskId: "33333333-3333-4333-8333-333333333333",
      accountId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
      taskStatus: "planned",
      taskType: "spraying",
      dueDate: "2026-05-23"
    });

    await adapter.sendReminder({
      subscription: { endpoint: "https://push-service.example/abc", p256dh: "p", auth: "a" },
      payload
    });

    expect(adapter.sentReminders).toHaveLength(1);
    expect(payload.data).toEqual({
      type: "task_reminder",
      taskId: "33333333-3333-4333-8333-333333333333",
      reminderId: "22222222-2222-4222-8222-222222222222",
      dueDate: "2026-05-23"
    });

    const expiring = new TestPushAdapter({ failSends: true, expireSubscriptions: true });
    await expect(
      expiring.sendReminder({
        subscription: { endpoint: "https://push-service.example/gone", p256dh: "p", auth: "a" },
        payload
      })
    ).rejects.toMatchObject({ name: "PushProviderError", subscriptionExpired: true });
    expect(expiring.sentReminders).toHaveLength(0);
  });

  it("defaults PushProviderError.subscriptionExpired to false", () => {
    expect(new PushProviderError().subscriptionExpired).toBe(false);
  });
});
