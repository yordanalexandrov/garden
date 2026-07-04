import { z } from "zod";

import { uuidSchema } from "../../shared/validation/common-schemas.js";

export const registerPushSubscriptionBodySchema = z.object({
  endpoint: z.string().min(1),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1)
  }),
  userAgent: z.string().min(1).max(512).optional()
});

export const pushSubscriptionParamsSchema = z.object({
  subscriptionId: uuidSchema
});

export type RegisterPushSubscriptionBody = z.infer<typeof registerPushSubscriptionBodySchema>;
export type PushSubscriptionParams = z.infer<typeof pushSubscriptionParamsSchema>;
