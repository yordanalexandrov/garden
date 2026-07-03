import webpush from "web-push";

import { PushProviderError, type PushPort } from "./push.port.js";
import type { SendReminderInput } from "./push.types.js";

export type WebPushAdapterConfig = {
  publicKey: string;
  privateKey: string;
  subject: string;
};

/**
 * Raw Web Push / VAPID adapter. This is the only place that talks to a Web Push
 * provider; domain services must go through {@link PushPort}. The VAPID private
 * key is backend-only and is passed in from backend configuration.
 */
export class WebPushAdapter implements PushPort {
  constructor(config: WebPushAdapterConfig) {
    webpush.setVapidDetails(config.subject, config.publicKey, config.privateKey);
  }

  async sendReminder(input: SendReminderInput): Promise<void> {
    try {
      await webpush.sendNotification(
        {
          endpoint: input.subscription.endpoint,
          keys: {
            p256dh: input.subscription.p256dh,
            auth: input.subscription.auth
          }
        },
        JSON.stringify(input.payload)
      );
    } catch (error) {
      const statusCode = extractStatusCode(error);
      const subscriptionExpired = statusCode === 404 || statusCode === 410;

      throw new PushProviderError("Web push send failed", {
        subscriptionExpired,
        ...(statusCode === undefined ? {} : { statusCode }),
        cause: error
      });
    }
  }
}

function extractStatusCode(error: unknown): number | undefined {
  if (typeof error === "object" && error !== null && "statusCode" in error) {
    const value: unknown = error.statusCode;
    return typeof value === "number" ? value : undefined;
  }

  return undefined;
}
