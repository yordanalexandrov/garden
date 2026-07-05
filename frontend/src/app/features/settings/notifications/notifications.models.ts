/**
 * Canonical push subscription contracts consumed by the frontend. These mirror
 * the backend Push Notifications API. The frontend only collects the browser
 * subscription and registers it; reminder delivery is backend-owned.
 */

export interface PushSubscriptionKeys {
  readonly p256dh: string;
  readonly auth: string;
}

export interface RegisterPushSubscriptionRequest {
  readonly endpoint: string;
  readonly keys: PushSubscriptionKeys;
  readonly userAgent?: string;
}

export interface RegisterPushSubscriptionResult {
  readonly registered: boolean;
}

export interface DeactivatePushSubscriptionResult {
  readonly deactivated: boolean;
}

export interface PushSubscriptionListItem {
  readonly id: string;
  readonly endpoint: string;
  readonly isActive: boolean;
  readonly createdAt: string;
}

export interface PushSubscriptionListResult {
  readonly items: readonly PushSubscriptionListItem[];
}

/** `data.type` a manual test notification can impersonate; mirrors the backend. */
export type TestNotificationType = 'task_reminder' | 'schedule_occurrence';

/** Fields sent to the temporary test-notification endpoint. */
export interface SendTestNotificationRequest {
  readonly title: string;
  readonly body: string;
  readonly tag?: string;
  readonly type: TestNotificationType;
}

export interface SendTestNotificationResult {
  /** Active devices the notification was attempted against. */
  readonly devices: number;
  readonly sent: number;
  readonly failed: number;
}

/** Browser Notification permission, plus an `unsupported` sentinel. */
export type NotificationPermissionState = 'default' | 'granted' | 'denied' | 'unsupported';

/**
 * Why browser push cannot be used, when it cannot. `supported` means the
 * required browser APIs and a configured public key are present.
 */
export type BrowserPushSupport =
  | 'supported'
  | 'unsupported-browser'
  | 'service-worker-unavailable'
  | 'missing-public-key';

/** Result of a browser subscription attempt, mapped to UI-safe states. */
export type BrowserSubscriptionOutcome =
  | { readonly status: 'subscribed'; readonly subscription: RegisterPushSubscriptionRequest }
  | { readonly status: 'permission-denied' }
  | { readonly status: 'unsupported'; readonly reason: BrowserPushSupport }
  | { readonly status: 'error'; readonly message: string };
