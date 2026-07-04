import { isPushProviderError, type PushPort } from "../../integrations/push/push.port.js";
import type { PushSubscriptionsRepository } from "../notifications/notifications.types.js";
import type { OccurrenceDeliveryRepository } from "./occurrence-delivery.repository.js";
import {
  buildOccurrenceNotification,
  isOccurrenceDue,
  type OccurrenceNotificationCandidate
} from "./occurrence-notification.js";

export type OccurrenceDeliveryResult = {
  processed: number;
  sent: number;
  failed: number;
  skipped: number;
};

export type OccurrenceDeliveryLogger = {
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
  error(obj: Record<string, unknown>, msg?: string): void;
};

export type OccurrenceDeliveryOptions = {
  batchSize?: number;
  logger?: OccurrenceDeliveryLogger;
};

const DEFAULT_BATCH_SIZE = 100;

/**
 * Backend-owned delivery of schedule-occurrence push notifications. Scans
 * occurrences whose notify instant (schedule time, or snooze target) has passed,
 * sends one notification per occurrence through the {@link PushPort}, and records
 * `notified_at` so each due wave notifies once. It never changes occurrence
 * status and never creates activities.
 */
export class OccurrenceDeliveryService {
  private readonly batchSize: number;
  private readonly logger: OccurrenceDeliveryLogger | undefined;

  constructor(
    private readonly deliveryRepository: OccurrenceDeliveryRepository,
    private readonly pushSubscriptionsRepository: PushSubscriptionsRepository,
    private readonly pushPort: PushPort,
    options: OccurrenceDeliveryOptions = {}
  ) {
    this.batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    this.logger = options.logger;
  }

  async deliverDueOccurrences(now: Date = new Date()): Promise<OccurrenceDeliveryResult> {
    const candidates = await this.deliveryRepository.listNotifiableOccurrences(now, this.batchSize);
    const result: OccurrenceDeliveryResult = { processed: 0, sent: 0, failed: 0, skipped: 0 };

    for (const candidate of candidates) {
      if (!isOccurrenceDue(candidate, now)) {
        continue;
      }

      result.processed += 1;
      const delivered = await this.deliverOccurrence(candidate, now);

      if (delivered === "sent") {
        result.sent += 1;
      } else if (delivered === "failed") {
        result.failed += 1;
      } else {
        result.skipped += 1;
      }
    }

    return result;
  }

  private async deliverOccurrence(
    candidate: OccurrenceNotificationCandidate,
    now: Date
  ): Promise<"sent" | "failed" | "skipped"> {
    const subscriptions = await this.pushSubscriptionsRepository.listActiveByAccount(candidate.accountId);

    // Mark the wave as handled regardless of the send outcome so the worker does
    // not rescan the same occurrence every tick. The occurrence status is never
    // touched; the user still sees and acts on it in the calendar.
    await this.deliveryRepository.markOccurrenceNotified(candidate.id, now);

    if (subscriptions.length === 0) {
      this.logger?.warn({ occurrenceId: candidate.id, accountId: candidate.accountId }, "No active push subscription for occurrence");
      return "skipped";
    }

    const payload = buildOccurrenceNotification(candidate);
    let anyDelivered = false;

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
        anyDelivered = true;
      } catch (error) {
        if (isPushProviderError(error) && error.subscriptionExpired) {
          await this.pushSubscriptionsRepository.deactivateByEndpoint(subscription.endpoint);
        }

        this.logger?.error({ occurrenceId: candidate.id, endpoint: subscription.endpoint, err: error }, "Occurrence push send failed");
      }
    }

    return anyDelivered ? "sent" : "failed";
  }
}
