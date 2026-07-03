import type { PushSubscription } from "./notifications.types.js";

export type PushSubscriptionDto = {
  id: string;
  endpoint: string;
  isActive: boolean;
  createdAt: string;
};

export function toPushSubscriptionDto(subscription: PushSubscription): PushSubscriptionDto {
  return {
    id: subscription.id,
    endpoint: subscription.endpoint,
    isActive: subscription.isActive,
    createdAt: subscription.createdAt.toISOString()
  };
}
