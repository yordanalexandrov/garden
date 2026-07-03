import type { FastifyPluginCallback } from "fastify";

import type { DbClient } from "../../db/transaction.js";
import { successEnvelope } from "../../shared/api/envelope.js";
import { validateRequest } from "../../shared/validation/request-validation.js";
import { hasAuthDecorator, requireActor } from "../auth/request-actor.js";
import { toPushSubscriptionDto } from "./notifications.dto.js";
import { NotificationsService } from "./notifications.service.js";
import {
  pushSubscriptionParamsSchema,
  registerPushSubscriptionBodySchema
} from "./notifications.validation.js";
import { KyselyPushSubscriptionsRepository } from "./push-subscriptions.repository.js";

export type NotificationsRouteOptions = {
  db?: DbClient;
};

export const registerPushRoutes: FastifyPluginCallback<NotificationsRouteOptions> = (app, options, done) => {
  const notificationsService = createNotificationsService(options);
  const protectedRoute = hasAuthDecorator(app) ? { preHandler: app.authenticate } : {};

  app.post("/subscriptions", protectedRoute, async (request) => {
    const actor = requireActor(request);
    const { body } = validateRequest(request, { body: registerPushSubscriptionBodySchema });
    const result = await requireNotificationsService(notificationsService).registerSubscription(actor, {
      endpoint: body.endpoint,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
      ...(body.userAgent === undefined ? {} : { userAgent: body.userAgent })
    });

    return successEnvelope(result);
  });

  app.get("/subscriptions", protectedRoute, async (request) => {
    const actor = requireActor(request);
    const subscriptions = await requireNotificationsService(notificationsService).listSubscriptions(actor);

    return successEnvelope({ items: subscriptions.map(toPushSubscriptionDto) });
  });

  app.post("/subscriptions/:subscriptionId/deactivate", protectedRoute, async (request) => {
    const actor = requireActor(request);
    const { params } = validateRequest(request, { params: pushSubscriptionParamsSchema });
    const result = await requireNotificationsService(notificationsService).deactivateSubscription(
      actor,
      params.subscriptionId
    );

    return successEnvelope(result);
  });

  done();
};

function createNotificationsService(options: NotificationsRouteOptions): NotificationsService | undefined {
  if (options.db === undefined) {
    return undefined;
  }

  return new NotificationsService(new KyselyPushSubscriptionsRepository(options.db));
}

function requireNotificationsService(service: NotificationsService | undefined): NotificationsService {
  if (service === undefined) {
    throw new Error("Notification routes require a database client");
  }

  return service;
}
