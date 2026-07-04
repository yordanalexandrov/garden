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
