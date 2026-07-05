import { isPushProviderError, type PushPort } from "../../integrations/push/push.port.js";
import type { PushNotificationMessage } from "../../integrations/push/push.types.js";
import { AppError } from "../../shared/errors/app-error.js";
import type { AuthenticatedActor, UUID } from "../auth/auth.types.js";
import type {
  DeactivatePushSubscriptionResult,
  PushSubscription,
  PushSubscriptionsRepository,
  RegisterPushSubscriptionResult
} from "./notifications.types.js";

export type RegisterSubscriptionInput = {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
};

/**
 * Notification `data.type` values a manual test send can impersonate. Mirrors the
 * types real deliveries use so a test notification behaves like the real thing on
 * the device (including click navigation).
 */
export type TestNotificationType = "task_reminder" | "schedule_occurrence";

export type SendTestNotificationInput = {
  title: string;
  body: string;
  tag?: string | undefined;
  type: TestNotificationType;
};

export type SendTestNotificationResult = {
  /** Active devices the notification was attempted against. */
  devices: number;
  sent: number;
  failed: number;
};

/** Where the app navigates when a test notification of each type is clicked. */
const TEST_NOTIFICATION_URLS: Record<TestNotificationType, string> = {
  task_reminder: "/tasks",
  schedule_occurrence: "/calendar"
};

export class NotificationsService {
  constructor(
    private readonly pushSubscriptionsRepository: PushSubscriptionsRepository,
    private readonly pushPort?: PushPort
  ) {}

  async registerSubscription(
    actor: AuthenticatedActor,
    input: RegisterSubscriptionInput
  ): Promise<RegisterPushSubscriptionResult> {
    await this.pushSubscriptionsRepository.upsertByEndpoint({
      accountId: actor.accountId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      userAgent: input.userAgent ?? null
    });

    return { registered: true };
  }

  async listSubscriptions(actor: AuthenticatedActor): Promise<PushSubscription[]> {
    return this.pushSubscriptionsRepository.listActiveByAccount(actor.accountId);
  }

  async deactivateSubscription(
    actor: AuthenticatedActor,
    subscriptionId: UUID
  ): Promise<DeactivatePushSubscriptionResult> {
    const deactivated = await this.pushSubscriptionsRepository.deactivate(actor.accountId, subscriptionId);

    if (deactivated === null) {
      throw new AppError("NOT_FOUND", "Push subscription not found");
    }

    return { deactivated: true };
  }

  /**
   * Manual test send: pushes one notification, built from the given fields, to
   * every active device of the acting account. It touches no business tables and
   * changes no task/occurrence state; it only exercises the push pipeline.
   * Expired subscriptions reported by the provider are deactivated, matching the
   * backend-owned delivery services.
   */
  async sendTestNotification(
    actor: AuthenticatedActor,
    input: SendTestNotificationInput
  ): Promise<SendTestNotificationResult> {
    if (this.pushPort === undefined) {
      throw new AppError("INTERNAL_ERROR", "Push provider is not configured");
    }

    const subscriptions = await this.pushSubscriptionsRepository.listActiveByAccount(actor.accountId);
    const result: SendTestNotificationResult = { devices: subscriptions.length, sent: 0, failed: 0 };

    if (subscriptions.length === 0) {
      return result;
    }

    const payload = buildTestNotificationMessage(input);

    for (const subscription of subscriptions) {
      try {
        await this.pushPort.sendNotification({
          subscription: {
            endpoint: subscription.endpoint,
            p256dh: subscription.p256dh,
            auth: subscription.auth
          },
          payload
        });
        result.sent += 1;
      } catch (error) {
        result.failed += 1;

        if (isPushProviderError(error) && error.subscriptionExpired) {
          await this.pushSubscriptionsRepository.deactivateByEndpoint(subscription.endpoint);
        }
      }
    }

    return result;
  }
}

function buildTestNotificationMessage(input: SendTestNotificationInput): PushNotificationMessage {
  const url = TEST_NOTIFICATION_URLS[input.type];

  return {
    notification: {
      title: input.title,
      body: input.body,
      ...(input.tag === undefined || input.tag === "" ? {} : { tag: input.tag }),
      data: {
        type: input.type,
        // Marks this as a manual test send so nothing downstream treats it as real.
        test: true,
        url,
        onActionClick: {
          default: { operation: "navigateLastFocusedOrOpen", url }
        }
      }
    }
  };
}
