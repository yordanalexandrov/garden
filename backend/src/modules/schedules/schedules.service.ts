import type { DbHandle } from "../../db/transaction.js";
import type { DbClient } from "../../db/transaction.js";
import { AppError } from "../../shared/errors/app-error.js";
import type { AuditService } from "../audit/audit.service.js";
import type { AuthenticatedActor, UUID } from "../auth/auth.types.js";
import type { ResolvedTarget, TargetResolver } from "../targets/target-resolver.types.js";
import { generateOccurrenceDates } from "./occurrence-generator.js";
import { addDaysIso, computeSnoozedUntil, localDateInTimezone, maxIso } from "./schedule-time.js";
import type {
  CreateScheduleRequest,
  ListSchedulesFilters,
  OccurrenceStatus,
  PaginatedSchedules,
  Schedule,
  ScheduleDetail,
  ScheduleOccurrence,
  ScheduleOccurrenceDetail,
  SchedulesRepository,
  SnoozeType,
  UpdateScheduleInput,
  UpdateScheduleRequest
} from "./schedule.types.js";

const ACTIONABLE_OCCURRENCE_STATUSES: OccurrenceStatus[] = ["pending", "snoozed", "missed"];
const OPEN_OCCURRENCE_STATUSES: OccurrenceStatus[] = ["pending", "snoozed"];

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

  async getOccurrenceDetail(actor: AuthenticatedActor, occurrenceId: UUID): Promise<ScheduleOccurrenceDetail> {
    return this.dbClient.transaction(async (trx) => {
      const occurrence = await this.requireOccurrence(actor.accountId, occurrenceId, trx);
      const schedule = await this.requireSchedule(actor.accountId, occurrence.scheduleId, trx);
      const settled = await this.applyLazyMissed(actor.accountId, occurrence, schedule, trx);
      return this.buildOccurrenceDetail(settled, schedule, trx);
    });
  }

  async snoozeOccurrence(actor: AuthenticatedActor, occurrenceId: UUID, type: SnoozeType): Promise<ScheduleOccurrenceDetail> {
    return this.dbClient.transaction(async (trx) => {
      const occurrence = await this.requireOccurrence(actor.accountId, occurrenceId, trx);
      const schedule = await this.requireSchedule(actor.accountId, occurrence.scheduleId, trx);

      // One-day snooze that would collide with an existing next-day occurrence is
      // discarded instead of moved (dedup), so the schedule is not double-surfaced.
      if (type === "one_day") {
        const nextDay = addDaysIso(occurrence.scheduledDate, 1);
        const collides = await this.repository.occurrenceExistsForDate(schedule.id, nextDay, OPEN_OCCURRENCE_STATUSES, trx);
        if (collides) {
          const discarded = await this.claimOccurrence(actor.accountId, occurrenceId, { status: "discarded" }, trx);
          return this.buildOccurrenceDetail(discarded, schedule, trx);
        }
      }

      const timezone = await this.repository.getPlaceTimezone(actor.accountId, schedule.placeId, trx);
      const snoozedUntil = computeSnoozedUntil({
        type,
        scheduledDate: occurrence.scheduledDate,
        timeOfDay: schedule.timeOfDay,
        timezone
      });

      const updated = await this.claimOccurrence(
        actor.accountId,
        occurrenceId,
        { status: "snoozed", snoozedUntil, snoozeType: type },
        trx
      );

      return this.buildOccurrenceDetail(updated, schedule, trx);
    });
  }

  async discardOccurrence(actor: AuthenticatedActor, occurrenceId: UUID): Promise<ScheduleOccurrenceDetail> {
    return this.dbClient.transaction(async (trx) => {
      const occurrence = await this.requireOccurrence(actor.accountId, occurrenceId, trx);
      const schedule = await this.requireSchedule(actor.accountId, occurrence.scheduleId, trx);
      const discarded = await this.claimOccurrence(actor.accountId, occurrenceId, { status: "discarded" }, trx);
      return this.buildOccurrenceDetail(discarded, schedule, trx);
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

  private async requireOccurrence(accountId: UUID, occurrenceId: UUID, db: DbHandle): Promise<ScheduleOccurrence> {
    const occurrence = await this.repository.findOccurrenceById(accountId, occurrenceId, db);

    if (occurrence === null) {
      throw new AppError("NOT_FOUND", "Schedule occurrence not found");
    }

    return occurrence;
  }

  private async claimOccurrence(
    accountId: UUID,
    occurrenceId: UUID,
    patch: { status: OccurrenceStatus; snoozedUntil?: Date | null; snoozeType?: SnoozeType | null },
    db: DbHandle
  ): Promise<ScheduleOccurrence> {
    const updated = await this.repository.updateOccurrenceStatus(
      accountId,
      occurrenceId,
      ACTIONABLE_OCCURRENCE_STATUSES,
      patch,
      db
    );

    if (updated === null) {
      throw new AppError("CONFLICT", "Schedule occurrence is no longer actionable");
    }

    return updated;
  }

  private async applyLazyMissed(
    accountId: UUID,
    occurrence: ScheduleOccurrence,
    schedule: Schedule,
    db: DbHandle
  ): Promise<ScheduleOccurrence> {
    if (occurrence.status !== "pending" && occurrence.status !== "snoozed") {
      return occurrence;
    }

    const timezone = await this.repository.getPlaceTimezone(accountId, schedule.placeId, db);
    const today = localDateInTimezone(new Date(), timezone ?? "UTC");

    if (occurrence.scheduledDate >= today) {
      return occurrence;
    }

    const missed = await this.repository.updateOccurrenceStatus(
      accountId,
      occurrence.id,
      OPEN_OCCURRENCE_STATUSES,
      { status: "missed" },
      db
    );

    return missed ?? occurrence;
  }

  private async buildOccurrenceDetail(
    occurrence: ScheduleOccurrence,
    schedule: Schedule,
    db: DbHandle
  ): Promise<ScheduleOccurrenceDetail> {
    const targets = await this.repository.listTargetSummaries(schedule.id, db);

    return {
      ...occurrence,
      placeId: schedule.placeId,
      activityType: schedule.activityType,
      amountMinutes: schedule.amountMinutes,
      notes: schedule.notes,
      targetScopeType: schedule.targetScopeType,
      targets
    };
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

export const SCHEDULE_HORIZON_DAYS = HORIZON_DAYS;
export const SCHEDULE_UPCOMING_LIMIT = UPCOMING_LIMIT;
