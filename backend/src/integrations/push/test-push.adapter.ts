import { PushProviderError, type PushPort } from "./push.port.js";
import type { SendReminderInput } from "./push.types.js";

export type TestPushAdapterOptions = {
  failSends?: boolean;
  expireSubscriptions?: boolean;
};

/**
 * Deterministic push adapter used in tests and local/dev when VAPID credentials
 * are not configured. It records every attempted send and never performs network
 * I/O, so automated tests do not require a real Web Push provider or VAPID keys.
 */
export class TestPushAdapter implements PushPort {
  readonly sentReminders: SendReminderInput[] = [];

  constructor(private readonly options: TestPushAdapterOptions = {}) {}

  async sendReminder(input: SendReminderInput): Promise<void> {
    await Promise.resolve();

    if (this.options.failSends === true) {
      throw new PushProviderError("Test push send failed", {
        subscriptionExpired: this.options.expireSubscriptions ?? false
      });
    }

    this.sentReminders.push(input);
  }
}
