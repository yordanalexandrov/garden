import type { AppConfig } from "../../config/config.js";
import type { PushPort } from "./push.port.js";
import { TestPushAdapter } from "./test-push.adapter.js";
import { WebPushAdapter } from "./web-push.adapter.js";

/**
 * Selects the push adapter. The raw Web Push/VAPID adapter is used only when a
 * full VAPID credential set is configured and we are not running tests; otherwise
 * the deterministic test adapter is used so the app runs without notification
 * secrets (notifications are optional).
 */
export function createPushAdapter(config: AppConfig): PushPort {
  const publicKey = config.frontendSafe.vapidPublicKey;
  const privateKey = config.backendOnly.vapidPrivateKey;
  const subject = config.integrations.vapidSubject;

  if (
    config.nodeEnv === "test" ||
    publicKey === undefined ||
    privateKey === undefined ||
    subject === undefined
  ) {
    return new TestPushAdapter();
  }

  return new WebPushAdapter({ publicKey, privateKey, subject });
}
