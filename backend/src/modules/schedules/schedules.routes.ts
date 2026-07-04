import type { FastifyPluginCallback } from "fastify";

import type { DbClient } from "../../db/transaction.js";
import { successEnvelope } from "../../shared/api/envelope.js";
import { validateRequest } from "../../shared/validation/request-validation.js";
import { KyselyAuditLogsRepository } from "../audit/audit.repository.js";
import { AuditService } from "../audit/audit.service.js";
import { hasAuthDecorator, requireActor } from "../auth/request-actor.js";
import { KyselyTargetResolverRepository } from "../targets/target-resolver.repository.js";
import { BackendTargetResolver } from "../targets/target-resolver.service.js";
import type { TargetSelection } from "../targets/target-resolver.types.js";
import { toScheduleDetailDto, toScheduleListDto, toScheduleMutationDto } from "./schedules.dto.js";
import { KyselySchedulesRepository } from "./schedules.repository.js";
import { SchedulesService } from "./schedules.service.js";
import type { CreateScheduleRequest, ListSchedulesFilters, UpdateScheduleRequest } from "./schedule.types.js";
import {
  createScheduleBodySchema,
  scheduleListQuerySchema,
  scheduleParamsSchema,
  updateScheduleBodySchema,
  type CreateScheduleBody,
  type ScheduleListQuery,
  type UpdateScheduleBody
} from "./schedules.validation.js";

export type SchedulesRouteOptions = {
  db?: DbClient;
};

export const registerSchedulesRoutes: FastifyPluginCallback<SchedulesRouteOptions> = (app, options, done) => {
  const schedulesService = createSchedulesService(options.db);
  const protectedRoute = hasAuthDecorator(app) ? { preHandler: app.authenticate } : {};

  app.get("/", protectedRoute, async (request) => {
    const actor = requireActor(request);
    const { query } = validateRequest(request, { query: scheduleListQuerySchema });
    const result = await requireSchedulesService(schedulesService).listSchedules(actor, toListSchedulesFilters(query));

    return successEnvelope(toScheduleListDto(result));
  });

  app.post("/", protectedRoute, async (request) => {
    const actor = requireActor(request);
    const { body } = validateRequest(request, { body: createScheduleBodySchema });
    const result = await requireSchedulesService(schedulesService).createSchedule(actor, toCreateScheduleRequest(body));

    return successEnvelope(toScheduleMutationDto(result));
  });

  app.get("/:scheduleId", protectedRoute, async (request) => {
    const actor = requireActor(request);
    const { params } = validateRequest(request, { params: scheduleParamsSchema });
    const result = await requireSchedulesService(schedulesService).getSchedule(actor, params.scheduleId);

    return successEnvelope(toScheduleDetailDto(result));
  });

  app.patch("/:scheduleId", protectedRoute, async (request) => {
    const actor = requireActor(request);
    const { params, body } = validateRequest(request, { params: scheduleParamsSchema, body: updateScheduleBodySchema });
    const result = await requireSchedulesService(schedulesService).updateSchedule(
      actor,
      params.scheduleId,
      toUpdateScheduleRequest(body)
    );

    return successEnvelope(toScheduleMutationDto(result));
  });

  app.post("/:scheduleId/pause", protectedRoute, async (request) => {
    const actor = requireActor(request);
    const { params } = validateRequest(request, { params: scheduleParamsSchema });
    const result = await requireSchedulesService(schedulesService).pauseSchedule(actor, params.scheduleId);

    return successEnvelope(toScheduleMutationDto(result));
  });

  app.post("/:scheduleId/resume", protectedRoute, async (request) => {
    const actor = requireActor(request);
    const { params } = validateRequest(request, { params: scheduleParamsSchema });
    const result = await requireSchedulesService(schedulesService).resumeSchedule(actor, params.scheduleId);

    return successEnvelope(toScheduleMutationDto(result));
  });

  app.post("/:scheduleId/archive", protectedRoute, async (request) => {
    const actor = requireActor(request);
    const { params } = validateRequest(request, { params: scheduleParamsSchema });
    const result = await requireSchedulesService(schedulesService).archiveSchedule(actor, params.scheduleId);

    return successEnvelope(toScheduleMutationDto(result));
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

function requireSchedulesService(service: SchedulesService | undefined): SchedulesService {
  if (service === undefined) {
    throw new Error("Schedules routes require a database client");
  }

  return service;
}

function toListSchedulesFilters(query: ScheduleListQuery): ListSchedulesFilters {
  return {
    page: query.page,
    pageSize: query.pageSize,
    ...(query.placeId === undefined ? {} : { placeId: query.placeId }),
    ...(query.status === undefined ? {} : { status: query.status })
  };
}

function toCreateScheduleRequest(body: CreateScheduleBody): CreateScheduleRequest {
  return {
    placeId: body.placeId,
    activityType: body.activityType,
    targetScopeType: body.targetScopeType,
    frequency: body.frequency,
    interval: body.interval,
    timeOfDay: body.timeOfDay,
    startsOn: body.startsOn,
    ...(body.name === undefined ? {} : { name: body.name }),
    ...(body.amountMinutes === undefined ? {} : { amountMinutes: body.amountMinutes }),
    ...(body.notes === undefined ? {} : { notes: body.notes }),
    ...(body.weekdays === undefined ? {} : { weekdays: body.weekdays }),
    ...(body.endsOn === undefined ? {} : { endsOn: body.endsOn }),
    ...(body.maxOccurrences === undefined ? {} : { maxOccurrences: body.maxOccurrences }),
    ...(body.targetSelection === undefined ? {} : { targetSelection: normalizeTargetSelection(body.targetSelection) })
  };
}

function toUpdateScheduleRequest(body: UpdateScheduleBody): UpdateScheduleRequest {
  return {
    ...(body.name === undefined ? {} : { name: body.name }),
    ...(body.amountMinutes === undefined ? {} : { amountMinutes: body.amountMinutes }),
    ...(body.notes === undefined ? {} : { notes: body.notes }),
    ...(body.targetScopeType === undefined ? {} : { targetScopeType: body.targetScopeType }),
    ...(body.frequency === undefined ? {} : { frequency: body.frequency }),
    ...(body.interval === undefined ? {} : { interval: body.interval }),
    ...(body.weekdays === undefined ? {} : { weekdays: body.weekdays }),
    ...(body.timeOfDay === undefined ? {} : { timeOfDay: body.timeOfDay }),
    ...(body.startsOn === undefined ? {} : { startsOn: body.startsOn }),
    ...(body.endsOn === undefined ? {} : { endsOn: body.endsOn }),
    ...(body.maxOccurrences === undefined ? {} : { maxOccurrences: body.maxOccurrences }),
    ...(body.targetSelection === undefined ? {} : { targetSelection: normalizeTargetSelection(body.targetSelection) })
  };
}

function normalizeTargetSelection(selection: NonNullable<CreateScheduleBody["targetSelection"]>): TargetSelection {
  return {
    ...(selection.perennialIds === undefined ? {} : { perennialIds: selection.perennialIds }),
    ...(selection.bedIds === undefined ? {} : { bedIds: selection.bedIds }),
    ...(selection.yearlyPlantingIds === undefined ? {} : { yearlyPlantingIds: selection.yearlyPlantingIds }),
    ...(selection.persistentBedPlantIds === undefined ? {} : { persistentBedPlantIds: selection.persistentBedPlantIds })
  };
}
