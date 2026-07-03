import type { DbHandle } from "../../db/transaction.js";
import type { UUID } from "../auth/auth.types.js";

export type PushSubscription = {
  id: UUID;
  accountId: UUID;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
};

export type UpsertPushSubscriptionInput = {
  accountId: UUID;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
};

export type RegisterPushSubscriptionResult = {
  registered: true;
};

export type DeactivatePushSubscriptionResult = {
  deactivated: true;
};

/**
 * A due reminder joined with its owning task. `taskStatus` is included so the
 * worker can enforce the planned-task-only invariant even if bad data exists.
 */
export type DueReminder = {
  reminderId: UUID;
  taskId: UUID;
  accountId: UUID;
  taskStatus: string;
  taskType: string;
  dueDate: string;
};

export interface PushSubscriptionsRepository {
  upsertByEndpoint(input: UpsertPushSubscriptionInput, db?: DbHandle): Promise<PushSubscription>;
  listActiveByAccount(accountId: UUID, db?: DbHandle): Promise<PushSubscription[]>;
  deactivate(accountId: UUID, subscriptionId: UUID, db?: DbHandle): Promise<PushSubscription | null>;
  deactivateByEndpoint(endpoint: string, db?: DbHandle): Promise<void>;
}

export interface ReminderDeliveryRepository {
  listDueReminders(now: Date, limit: number, db?: DbHandle): Promise<DueReminder[]>;
  markReminderSent(reminderId: UUID, sentAt: Date, db?: DbHandle): Promise<void>;
  markReminderFailed(reminderId: UUID, db?: DbHandle): Promise<void>;
}
