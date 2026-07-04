export type PushSubscriptionTarget = {
  endpoint: string;
  p256dh: string;
  auth: string;
};

export type ReminderNotificationPayload = {
  title: string;
  body: string;
  data: {
    type: "task_reminder";
    taskId: string;
    reminderId: string;
    dueDate: string;
  };
};

export type SendReminderInput = {
  subscription: PushSubscriptionTarget;
  payload: ReminderNotificationPayload;
};

/**
 * NGSW-compatible push message. Angular's `ngsw-worker.js` shows an OS
 * notification when the pushed JSON has a top-level `notification` object, and
 * handles clicks through `notification.data.onActionClick`.
 */
export type PushNotificationMessage = {
  notification: {
    title: string;
    body: string;
    tag?: string;
    data: Record<string, unknown>;
  };
};

export type SendNotificationInput = {
  subscription: PushSubscriptionTarget;
  payload: PushNotificationMessage;
};
