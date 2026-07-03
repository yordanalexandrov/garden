import { isPushProviderError, type PushPort } from "../../integrations/push/push.port.js";
import type { ReminderNotificationPayload } from "../../integrations/push/push.types.js";
import type {
  DueReminder,
  PushSubscriptionsRepository,
  ReminderDeliveryRepository
} from "./notifications.types.js";

export type ReminderDeliveryResult = {
  processed: number;
  sent: number;
  failed: number;
  skipped: number;
};

export type ReminderDeliveryLogger = {
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
  error(obj: Record<string, unknown>, msg?: string): void;
};

export type ReminderDeliveryOptions = {
  batchSize?: number;
  logger?: ReminderDeliveryLogger;
};

const DEFAULT_BATCH_SIZE = 100;

/**
 * Backend-owned reminder delivery. Scans due `task_reminders`, sends through the
 * {@link PushPort}, and updates only the reminder row status. It never mutates
 * task state and never sends for non-planned tasks.
 */
export class ReminderDeliveryService {
  private readonly batchSize: number;
  private readonly logger: ReminderDeliveryLogger | undefined;

  constructor(
    private readonly reminderRepository: ReminderDeliveryRepository,
    private readonly pushSubscriptionsRepository: PushSubscriptionsRepository,
    private readonly pushPort: PushPort,
    options: ReminderDeliveryOptions = {}
  ) {
    this.batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    this.logger = options.logger;
  }

  async deliverDueReminders(now: Date = new Date()): Promise<ReminderDeliveryResult> {
    const due = await this.reminderRepository.listDueReminders(now, this.batchSize);
    const result: ReminderDeliveryResult = { processed: 0, sent: 0, failed: 0, skipped: 0 };

    for (const reminder of due) {
      result.processed += 1;

      if (reminder.taskStatus !== "planned") {
        result.skipped += 1;
        this.logger?.warn(
          { reminderId: reminder.reminderId, taskId: reminder.taskId, taskStatus: reminder.taskStatus },
          "Skipping reminder for non-planned task"
        );
        continue;
      }

      const delivered = await this.deliverReminder(reminder, now);

      if (delivered) {
        result.sent += 1;
      } else {
        result.failed += 1;
      }
    }

    return result;
  }

  private async deliverReminder(reminder: DueReminder, now: Date): Promise<boolean> {
    const subscriptions = await this.pushSubscriptionsRepository.listActiveByAccount(reminder.accountId);

    if (subscriptions.length === 0) {
      // Nothing was delivered because the account has no active device. Record a
      // failed (not sent) terminal status so it is not re-scanned forever and the
      // status does not misrepresent a delivery that never happened.
      await this.reminderRepository.markReminderFailed(reminder.reminderId);
      this.logger?.warn(
        { reminderId: reminder.reminderId, accountId: reminder.accountId },
        "No active push subscription for due reminder"
      );
      return false;
    }

    const payload = buildReminderPayload(reminder);
    let anyDelivered = false;

    for (const subscription of subscriptions) {
      try {
        await this.pushPort.sendReminder({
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

        this.logger?.error(
          { reminderId: reminder.reminderId, endpoint: subscription.endpoint, err: error },
          "Push reminder send failed"
        );
      }
    }

    if (anyDelivered) {
      await this.reminderRepository.markReminderSent(reminder.reminderId, now);
      return true;
    }

    // Failure updates only the reminder row; task state is never changed.
    await this.reminderRepository.markReminderFailed(reminder.reminderId);
    return false;
  }
}

export function buildReminderPayload(reminder: DueReminder): ReminderNotificationPayload {
  return {
    title: "Gardening reminder",
    body: `Task "${reminder.taskType}" is due on ${reminder.dueDate}.`,
    data: {
      type: "task_reminder",
      taskId: reminder.taskId,
      reminderId: reminder.reminderId,
      dueDate: reminder.dueDate
    }
  };
}
