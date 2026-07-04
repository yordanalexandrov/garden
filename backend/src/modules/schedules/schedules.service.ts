import type { DbHandle } from "../../db/transaction.js";
import type { DbClient } from "../../db/transaction.js";
import { AppError } from "../../shared/errors/app-error.js";
import type { AuditService } from "../audit/audit.service.js";
import type { AuthenticatedActor, UUID } from "../auth/auth.types.js";
import type { ResolvedTarget, TargetResolver } from "../targets/target-resolver.types.js";
import { generateOccurrenceDates } from "./occurrence-generator.js";
import type {
  CreateScheduleRequest,
  ListSchedulesFilters,
  PaginatedSchedules,
  Schedule,
  ScheduleDetail,
  SchedulesRepository,
  UpdateScheduleInput,
  UpdateScheduleRequest
} from "./schedule.types.js";

const HORIZON_DAYS = 45;
const UPCOMING_LIMIT = 50;

export class SchedulesService {
  constructor(
    private readonly repository: SchedulesRepository,
    private readonly targetResolver: TargetResolver,
    private readonly dbClient: DbClient,
    private readonly auditService?: AuditService
  ) {}

  async listSchedules(actor: AuthenticatedActor, filters: ListSchedulesFilters): Promise<PaginatedSchedules> {
    return this.repository.list(actor.accountId, filters);
  }

  async getSchedule(actor: AuthenticatedActor, scheduleId: UUID): Promise<ScheduleDetail> {
    const detail = await this.repository.getDetail(actor.accountId, scheduleId);

    if (detail === null) {
      throw new AppError("NOT_FOUND", "Schedule not found");
    }

    return detail;
  }

  async createSchedule(actor: AuthenticatedActor, input: CreateScheduleRequest): Promise<ScheduleDetail> {
    return this.dbClient.transaction(async (trx) => {
      const resolvedTargets = await this.resolveTargets(actor.accountId, input.placeId, input, trx);

      const schedule = await this.repository.create(
        {
          accountId: actor.accountId,
          placeId: input.placeId,
          activityType: input.activityType,
          name: input.name ?? null,
          amountMinutes: input.amountMinutes ?? null,
          notes: input.notes ?? null,
          targetScopeType: input.targetScopeType,
          frequency: input.frequency,
          interval: input.interval,
          weekdays: input.weekdays ?? null,
          timeOfDay: input.timeOfDay,
          startsOn: input.startsOn,
          endsOn: input.endsOn ?? null,
          maxOccurrences: input.maxOccurrences ?? null,
          generatedUntil: null,
          status: "active"
        },
        trx
      );

      await this.replaceTargets(schedule.id, resolvedTargets, trx);
      await this.materializeOccurrences(schedule, trx);

      await this.auditService?.logActorEvent(
        {
          actor,
          entityType: "schedule",
          entityId: schedule.id,
          action: "schedule.created",
          beforeJson: null,
          afterJson: { activityType: schedule.activityType, frequency: schedule.frequency }
        },
        trx
      );

      return this.requireDetail(actor.accountId, schedule.id, trx);
    });
  }

  async updateSchedule(actor: AuthenticatedActor, scheduleId: UUID, input: UpdateScheduleRequest): Promise<ScheduleDetail> {
    return this.dbClient.transaction(async (trx) => {
      const existing = await this.requireSchedule(actor.accountId, scheduleId, trx);

      const resolvedTargets =
        input.targetScopeType === undefined
          ? undefined
          : await this.resolveTargets(
              actor.accountId,
              existing.placeId,
              {
                targetScopeType: input.targetScopeType,
                ...(input.targetSelection === undefined ? {} : { targetSelection: input.targetSelection })
              },
              trx
            );

      const patch: UpdateScheduleInput = {
        ...(input.name === undefined ? {} : { name: input.name }),
        ...(input.amountMinutes === undefined ? {} : { amountMinutes: input.amountMinutes }),
        ...(input.notes === undefined ? {} : { notes: input.notes }),
        ...(input.targetScopeType === undefined ? {} : { targetScopeType: input.targetScopeType }),
        ...(input.frequency === undefined ? {} : { frequency: input.frequency }),
        ...(input.interval === undefined ? {} : { interval: input.interval }),
        ...(input.weekdays === undefined ? {} : { weekdays: input.weekdays }),
        ...(input.timeOfDay === undefined ? {} : { timeOfDay: input.timeOfDay }),
        ...(input.startsOn === undefined ? {} : { startsOn: input.startsOn }),
        ...(input.endsOn === undefined ? {} : { endsOn: input.endsOn }),
        ...(input.maxOccurrences === undefined ? {} : { maxOccurrences: input.maxOccurrences })
      };

      const updated = await this.repository.update(actor.accountId, scheduleId, patch, trx);

      if (updated === null) {
        throw new AppError("NOT_FOUND", "Schedule not found");
      }

      if (resolvedTargets !== undefined) {
        await this.replaceTargets(updated.id, resolvedTargets, trx);
      }

      // Regenerate only future pending occurrences against the new rule.
      const today = await this.today(updated, trx);
      await this.repository.deleteFuturePendingOccurrences(updated.id, today, trx);
      await this.materializeOccurrences(updated, trx);

      return this.requireDetail(actor.accountId, updated.id, trx);
    });
  }

  async pauseSchedule(actor: AuthenticatedActor, scheduleId: UUID): Promise<ScheduleDetail> {
    return this.dbClient.transaction(async (trx) => {
      const existing = await this.requireSchedule(actor.accountId, scheduleId, trx);

      if (existing.status === "paused") {
        throw new AppError("BUSINESS_RULE_VIOLATION", "Schedule is already paused");
      }

      await this.repository.update(actor.accountId, scheduleId, { status: "paused" }, trx);
      const today = await this.today(existing, trx);
      await this.repository.deleteFuturePendingOccurrences(scheduleId, today, trx);

      return this.requireDetail(actor.accountId, scheduleId, trx);
    });
  }

  async resumeSchedule(actor: AuthenticatedActor, scheduleId: UUID): Promise<ScheduleDetail> {
    return this.dbClient.transaction(async (trx) => {
      const existing = await this.requireSchedule(actor.accountId, scheduleId, trx);

      if (existing.status === "active") {
        throw new AppError("BUSINESS_RULE_VIOLATION", "Schedule is already active");
      }

      const resumed = await this.repository.update(actor.accountId, scheduleId, { status: "active" }, trx);

      if (resumed === null) {
        throw new AppError("NOT_FOUND", "Schedule not found");
      }

      await this.materializeOccurrences(resumed, trx);

      return this.requireDetail(actor.accountId, scheduleId, trx);
    });
  }

  async archiveSchedule(actor: AuthenticatedActor, scheduleId: UUID): Promise<ScheduleDetail> {
    return this.dbClient.transaction(async (trx) => {
      const existing = await this.requireSchedule(actor.accountId, scheduleId, trx);

      if (existing.archivedAt !== null) {
        throw new AppError("BUSINESS_RULE_VIOLATION", "Schedule is already archived");
      }

      await this.repository.update(
        actor.accountId,
        scheduleId,
        { status: "paused", archivedAt: new Date() },
        trx
      );
      const today = await this.today(existing, trx);
      await this.repository.discardFutureOpenOccurrences(scheduleId, today, trx);

      await this.auditService?.logActorEvent(
        {
          actor,
          entityType: "schedule",
          entityId: scheduleId,
          action: "schedule.archived",
          beforeJson: { archivedAt: null },
          afterJson: { archivedAt: new Date().toISOString() }
        },
        trx
      );

      return this.requireDetail(actor.accountId, scheduleId, trx);
    });
  }

  private async materializeOccurrences(schedule: Schedule, db: DbHandle): Promise<void> {
    const today = await this.today(schedule, db);
    const fromDate = maxIso(schedule.startsOn, today);
    const toDate = addDaysIso(today, HORIZON_DAYS);
    const alreadyGenerated = await this.repository.countGeneratedOccurrences(schedule.id, db);

    const dates = generateOccurrenceDates({
      frequency: schedule.frequency,
      interval: schedule.interval,
      weekdays: schedule.weekdays,
      startsOn: schedule.startsOn,
      endsOn: schedule.endsOn,
      maxOccurrences: schedule.maxOccurrences,
      alreadyGenerated,
      fromDate,
      toDate
    });

    await this.repository.insertOccurrences(
      dates.map((scheduledDate) => ({
        scheduleId: schedule.id,
        accountId: schedule.accountId,
        scheduledDate,
        scheduledTime: schedule.timeOfDay,
        status: "pending" as const
      })),
      db
    );

    await this.repository.update(schedule.accountId, schedule.id, { generatedUntil: toDate }, db);
  }

  private async resolveTargets(
    accountId: UUID,
    placeId: UUID,
    input: Pick<CreateScheduleRequest, "targetScopeType" | "targetSelection">,
    db: DbHandle
  ): Promise<ResolvedTarget[]> {
    const resolved = await this.targetResolver.resolveActivityTargets(
      accountId,
      {
        placeId,
        targetScopeType: input.targetScopeType,
        ...(input.targetSelection === undefined ? {} : { targetSelection: input.targetSelection })
      },
      db
    );

    if (resolved.length === 0) {
      throw new AppError("BUSINESS_RULE_VIOLATION", "Schedule target scope resolved to no targets");
    }

    return resolved;
  }

  private async replaceTargets(scheduleId: UUID, resolved: ResolvedTarget[], db: DbHandle): Promise<void> {
    await this.repository.replaceTargets(
      scheduleId,
      resolved.map((target) => ({ scheduleId, targetType: target.targetType, targetId: target.targetId })),
      db
    );
  }

  private async today(schedule: Schedule, db: DbHandle): Promise<string> {
    const timezone = (await this.repository.getPlaceTimezone(schedule.accountId, schedule.placeId, db)) ?? "UTC";
    return localDateInTimezone(new Date(), timezone);
  }

  private async requireSchedule(accountId: UUID, scheduleId: UUID, db: DbHandle): Promise<Schedule> {
    const schedule = await this.repository.findById(accountId, scheduleId, db);

    if (schedule === null) {
      throw new AppError("NOT_FOUND", "Schedule not found");
    }

    return schedule;
  }

  private async requireDetail(accountId: UUID, scheduleId: UUID, db: DbHandle): Promise<ScheduleDetail> {
    const detail = await this.repository.getDetail(accountId, scheduleId, db);

    if (detail === null) {
      throw new AppError("NOT_FOUND", "Schedule not found");
    }

    return detail;
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

function localDateInTimezone(instant: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(instant);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return `${values.get("year")}-${values.get("month")}-${values.get("day")}`;
}

function addDaysIso(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  return new Date(value.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

function maxIso(a: string, b: string): string {
  return a >= b ? a : b;
}

export const SCHEDULE_HORIZON_DAYS = HORIZON_DAYS;
export const SCHEDULE_UPCOMING_LIMIT = UPCOMING_LIMIT;
