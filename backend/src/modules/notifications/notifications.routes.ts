import type { FastifyPluginCallback } from "fastify";

import type { AppConfig } from "../../config/config.js";
import type { DbClient } from "../../db/transaction.js";
import { createPushAdapter } from "../../integrations/push/push-adapter.factory.js";
import { successEnvelope } from "../../shared/api/envelope.js";
import { validateRequest } from "../../shared/validation/request-validation.js";
import { hasAuthDecorator, requireActor } from "../auth/request-actor.js";
import { toPushSubscriptionDto } from "./notifications.dto.js";
import { NotificationsService } from "./notifications.service.js";
import {
  pushSubscriptionParamsSchema,
  registerPushSubscriptionBodySchema,
  sendTestNotificationBodySchema
} from "./notifications.validation.js";
import { KyselyPushSubscriptionsRepository } from "./push-subscriptions.repository.js";

export type NotificationsRouteOptions = {
  db?: DbClient;
  config?: AppConfig;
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

  // Temporary manual test endpoint: sends a notification, built from the given
  // fields, to all of the acting account's active devices. Account-scoped and
  // side-effect-free on business data.
  app.post("/test", protectedRoute, async (request) => {
    const actor = requireActor(request);
    const { body } = validateRequest(request, { body: sendTestNotificationBodySchema });
    const result = await requireNotificationsService(notificationsService).sendTestNotification(actor, {
      title: body.title,
      body: body.body,
      type: body.type,
      ...(body.tag === undefined ? {} : { tag: body.tag })
    });

    return successEnvelope(result);
  });

  done();
};

function createNotificationsService(options: NotificationsRouteOptions): NotificationsService | undefined {
  if (options.db === undefined) {
    return undefined;
  }

  const pushPort = options.config === undefined ? undefined : createPushAdapter(options.config);

  return new NotificationsService(new KyselyPushSubscriptionsRepository(options.db), pushPort);
}

function requireNotificationsService(service: NotificationsService | undefined): NotificationsService {
  if (service === undefined) {
    throw new Error("Notification routes require a database client");
  }

  return service;
}
