import type { FastifyPluginCallback } from "fastify";

import type { DbClient } from "../../db/transaction.js";
import { successEnvelope } from "../../shared/api/envelope.js";
import { validateRequest } from "../../shared/validation/request-validation.js";
import { KyselyAuditLogsRepository } from "../audit/audit.repository.js";
import { AuditService } from "../audit/audit.service.js";
import { hasAuthDecorator, requireActor } from "../auth/request-actor.js";
import { KyselyTargetResolverRepository } from "../targets/target-resolver.repository.js";
import { BackendTargetResolver } from "../targets/target-resolver.service.js";
import { toScheduleOccurrenceDetailDto } from "./schedules.dto.js";
import { KyselySchedulesRepository } from "./schedules.repository.js";
import { SchedulesService } from "./schedules.service.js";
import { occurrenceParamsSchema, snoozeOccurrenceBodySchema } from "./schedules.validation.js";

export type ScheduleOccurrencesRouteOptions = {
  db?: DbClient;
};

export const registerScheduleOccurrencesRoutes: FastifyPluginCallback<ScheduleOccurrencesRouteOptions> = (
  app,
  options,
  done
) => {
  const service = createSchedulesService(options.db);
  const protectedRoute = hasAuthDecorator(app) ? { preHandler: app.authenticate } : {};

  app.get("/:occurrenceId", protectedRoute, async (request) => {
    const actor = requireActor(request);
    const { params } = validateRequest(request, { params: occurrenceParamsSchema });
    const result = await requireService(service).getOccurrenceDetail(actor, params.occurrenceId);

    return successEnvelope(toScheduleOccurrenceDetailDto(result));
  });

  app.post("/:occurrenceId/snooze", protectedRoute, async (request) => {
    const actor = requireActor(request);
    const { params, body } = validateRequest(request, {
      params: occurrenceParamsSchema,
      body: snoozeOccurrenceBodySchema
    });
    const result = await requireService(service).snoozeOccurrence(actor, params.occurrenceId, body.type);

    return successEnvelope(toScheduleOccurrenceDetailDto(result));
  });

  app.post("/:occurrenceId/discard", protectedRoute, async (request) => {
    const actor = requireActor(request);
    const { params } = validateRequest(request, { params: occurrenceParamsSchema });
    const result = await requireService(service).discardOccurrence(actor, params.occurrenceId);

    return successEnvelope(toScheduleOccurrenceDetailDto(result));
  });

  done();
};

function createSchedulesService(db: DbClient | undefined): SchedulesService | undefined {
  if (db === undefined) {
    return undefined;
  }

  return new SchedulesService(
    new KyselySchedulesRepository(db),
    new BackendTargetResolver(new KyselyTargetResolverRepository(db)),
    db,
    new AuditService(new KyselyAuditLogsRepository(db))
  );
}

function requireService(service: SchedulesService | undefined): SchedulesService {
  if (service === undefined) {
    throw new Error("Schedule occurrence routes require a database client");
  }

  return service;
}
