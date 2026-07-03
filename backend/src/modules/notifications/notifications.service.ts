import { AppError } from "../../shared/errors/app-error.js";
import type { AuthenticatedActor, UUID } from "../auth/auth.types.js";
import type {
  DeactivatePushSubscriptionResult,
  PushSubscription,
  PushSubscriptionsRepository,
  RegisterPushSubscriptionResult
} from "./notifications.types.js";

export type RegisterSubscriptionInput = {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
};

export class NotificationsService {
  constructor(private readonly pushSubscriptionsRepository: PushSubscriptionsRepository) {}

  async registerSubscription(
    actor: AuthenticatedActor,
    input: RegisterSubscriptionInput
  ): Promise<RegisterPushSubscriptionResult> {
    await this.pushSubscriptionsRepository.upsertByEndpoint({
      accountId: actor.accountId,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      userAgent: input.userAgent ?? null
    });

    return { registered: true };
  }

  async listSubscriptions(actor: AuthenticatedActor): Promise<PushSubscription[]> {
    return this.pushSubscriptionsRepository.listActiveByAccount(actor.accountId);
  }

  async deactivateSubscription(
    actor: AuthenticatedActor,
    subscriptionId: UUID
  ): Promise<DeactivatePushSubscriptionResult> {
    const deactivated = await this.pushSubscriptionsRepository.deactivate(actor.accountId, subscriptionId);

    if (deactivated === null) {
      throw new AppError("NOT_FOUND", "Push subscription not found");
    }

    return { deactivated: true };
  }
}
