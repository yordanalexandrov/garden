import type { SendNotificationInput, SendReminderInput } from "./push.types.js";

export interface PushPort {
  sendReminder(input: SendReminderInput): Promise<void>;
  sendNotification(input: SendNotificationInput): Promise<void>;
}

export type PushProviderErrorOptions = {
  subscriptionExpired?: boolean;
  statusCode?: number;
  cause?: unknown;
};

/**
 * Raised when the Web Push provider rejects a send.
 *
 * `subscriptionExpired` is set when the provider reports that the subscription is
 * no longer valid (HTTP 404/410), so the caller can deactivate it. A provider
 * failure never changes task state; it only affects the reminder row.
 */
export class PushProviderError extends Error {
  readonly subscriptionExpired: boolean;
  readonly statusCode: number | undefined;

  constructor(message = "Push provider failed", options: PushProviderErrorOptions = {}) {
    super(message);
    this.name = "PushProviderError";
    this.subscriptionExpired = options.subscriptionExpired ?? false;
    this.statusCode = options.statusCode;

    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

export function isPushProviderError(error: unknown): error is PushProviderError {
  return error instanceof PushProviderError;
}
