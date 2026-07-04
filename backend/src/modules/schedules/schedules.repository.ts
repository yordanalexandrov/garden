import { sql, type Selectable } from "kysely";

import type { ScheduleOccurrencesTable, SchedulesTable, ScheduleTargetsTable } from "../../db/database.types.js";
import type { DbHandle } from "../../db/transaction.js";
import { AppError } from "../../shared/errors/app-error.js";
import type { UUID } from "../auth/auth.types.js";
import type { TargetScopeType, TargetSummary, TargetType } from "../targets/target-resolver.types.js";
import type {
  CreateOccurrenceInput,
  CreateScheduleInput,
  CreateScheduleTargetInput,
  Frequency,
  ListSchedulesFilters,
  OccurrenceStatus,
  OccurrenceStatusPatch,
  PaginatedSchedules,
  Schedule,
  ScheduleActivityType,
  ScheduleDetail,
  ScheduleListItem,
  ScheduleOccurrence,
  ScheduleOccurrenceCalendarItem,
  ScheduleStatus,
  SchedulesRepository,
  SnoozeType,
  UpdateScheduleInput
} from "./schedule.types.js";

const SCHEDULE_COLUMNS = [
  "id",
  "account_id",
  "place_id",
  "activity_type",
  "name",
  "amount_minutes",
  "notes",
  "target_scope_type",
  "frequency",
  "interval",
  "weekdays",
  "time_of_day",
  "starts_on",
  "ends_on",
  "max_occurrences",
  "generated_until",
  "status",
  "archived_at",
  "created_at",
  "updated_at"
] as const;

const OCCURRENCE_COLUMNS = [
  "id",
  "schedule_id",
  "account_id",
  "scheduled_date",
  "scheduled_time",
  "status",
  "snoozed_until",
  "snooze_type",
  "activity_id",
  "created_at",
  "updated_at"
] as const;

const SCHEDULE_TARGET_COLUMNS = ["id", "schedule_id", "target_type", "target_id", "created_at"] as const;

const UPCOMING_STATUSES: OccurrenceStatus[] = ["pending", "snoozed"];

type SelectedSchedule = Pick<Selectable<SchedulesTable>, (typeof SCHEDULE_COLUMNS)[number]>;
type SelectedOccurrence = Pick<Selectable<ScheduleOccurrencesTable>, (typeof OCCURRENCE_COLUMNS)[number]>;
type SelectedScheduleTarget = Pick<Selectable<ScheduleTargetsTable>, (typeof SCHEDULE_TARGET_COLUMNS)[number]>;
type CountRow = { count: string | number | bigint };

export class KyselySchedulesRepository implements SchedulesRepository {
  constructor(private readonly dbHandle: DbHandle) {}

  async list(accountId: UUID, filters: ListSchedulesFilters, db: DbHandle = this.dbHandle): Promise<PaginatedSchedules> {
    let itemsQuery = db.db
      .selectFrom("schedules")
      .select(SCHEDULE_COLUMNS)
      .where("account_id", "=", accountId)
      .where("archived_at", "is", null)
      .orderBy("created_at", "desc")
      .limit(filters.pageSize)
      .offset((filters.page - 1) * filters.pageSize);

    let countQuery = db.db
      .selectFrom("schedules")
      .select(sql<string>`count(*)`.as("count"))
      .where("account_id", "=", accountId)
      .where("archived_at", "is", null);

    if (filters.placeId !== undefined) {
      itemsQuery = itemsQuery.where("place_id", "=", filters.placeId);
      countQuery = countQuery.where("place_id", "=", filters.placeId);
    }

    if (filters.status !== undefined) {
      itemsQuery = itemsQuery.where("status", "=", filters.status);
      countQuery = countQuery.where("status", "=", filters.status);
    }

    const rows = await itemsQuery.execute();
    const totalRow = await countQuery.executeTakeFirst();
    const targetCounts = await this.targetCountsBySchedule(
      rows.map((row) => row.id),
      db
    );

    return {
      items: rows.map((row) => toScheduleListItem(row, targetCounts.get(row.id) ?? 0)),
      page: filters.page,
      pageSize: filters.pageSize,
      total: toCount(totalRow)
    };
  }

  async findById(accountId: UUID, scheduleId: UUID, db: DbHandle = this.dbHandle): Promise<Schedule | null> {
    const row = await db.db
      .selectFrom("schedules")
      .select(SCHEDULE_COLUMNS)
      .where("account_id", "=", accountId)
      .where("id", "=", scheduleId)
      .executeTakeFirst();

    return row === undefined ? null : toSchedule(row);
  }

  async getDetail(accountId: UUID, scheduleId: UUID, db: DbHandle = this.dbHandle): Promise<ScheduleDetail | null> {
    const schedule = await this.findById(accountId, scheduleId, db);

    if (schedule === null) {
      return null;
    }

    const [targets, upcomingOccurrences] = await Promise.all([
      this.listTargetSummaries(schedule.id, db),
      this.listUpcomingOccurrences(schedule.id, todayIsoUtc(), 50, db)
    ]);

    return { ...schedule, targets, upcomingOccurrences };
  }

  async create(input: CreateScheduleInput, db: DbHandle = this.dbHandle): Promise<Schedule> {
    const row = await db.db
      .insertInto("schedules")
      .values({
        account_id: input.accountId,
        place_id: input.placeId,
        activity_type: input.activityType,
        name: input.name,
        amount_minutes: input.amountMinutes,
        notes: input.notes,
        target_scope_type: input.targetScopeType,
        frequency: input.frequency,
        interval: input.interval,
        weekdays: input.weekdays,
        time_of_day: input.timeOfDay,
        starts_on: input.startsOn,
        ends_on: input.endsOn,
        max_occurrences: input.maxOccurrences,
        generated_until: input.generatedUntil,
        status: input.status
      })
      .returning(SCHEDULE_COLUMNS)
      .executeTakeFirstOrThrow();

    return toSchedule(row);
  }

  async update(
    accountId: UUID,
    scheduleId: UUID,
    patch: UpdateScheduleInput,
    db: DbHandle = this.dbHandle
  ): Promise<Schedule | null> {
    const values = {
      ...(patch.name === undefined ? {} : { name: patch.name }),
      ...(patch.amountMinutes === undefined ? {} : { amount_minutes: patch.amountMinutes }),
      ...(patch.notes === undefined ? {} : { notes: patch.notes }),
      ...(patch.targetScopeType === undefined ? {} : { target_scope_type: patch.targetScopeType }),
      ...(patch.frequency === undefined ? {} : { frequency: patch.frequency }),
      ...(patch.interval === undefined ? {} : { interval: patch.interval }),
      ...(patch.weekdays === undefined ? {} : { weekdays: patch.weekdays }),
      ...(patch.timeOfDay === undefined ? {} : { time_of_day: patch.timeOfDay }),
      ...(patch.startsOn === undefined ? {} : { starts_on: patch.startsOn }),
      ...(patch.endsOn === undefined ? {} : { ends_on: patch.endsOn }),
      ...(patch.maxOccurrences === undefined ? {} : { max_occurrences: patch.maxOccurrences }),
      ...(patch.generatedUntil === undefined ? {} : { generated_until: patch.generatedUntil }),
      ...(patch.status === undefined ? {} : { status: patch.status }),
      ...(patch.archivedAt === undefined ? {} : { archived_at: patch.archivedAt })
    };

    if (Object.keys(values).length === 0) {
      return this.findById(accountId, scheduleId, db);
    }

    const row = await db.db
      .updateTable("schedules")
      .set(values)
      .where("account_id", "=", accountId)
      .where("id", "=", scheduleId)
      .returning(SCHEDULE_COLUMNS)
      .executeTakeFirst();

    return row === undefined ? null : toSchedule(row);
  }

  async replaceTargets(
    scheduleId: UUID,
    targets: CreateScheduleTargetInput[],
    db: DbHandle = this.dbHandle
  ): Promise<void> {
    await db.db.deleteFrom("schedule_targets").where("schedule_id", "=", scheduleId).execute();

    if (targets.length === 0) {
      return;
    }

    await db.db
      .insertInto("schedule_targets")
      .values(
        targets.map((target) => ({
          schedule_id: target.scheduleId,
          target_type: target.targetType,
          target_id: target.targetId
        }))
      )
      .execute();
  }

  async countGeneratedOccurrences(scheduleId: UUID, db: DbHandle = this.dbHandle): Promise<number> {
    const row = await db.db
      .selectFrom("schedule_occurrences")
      .select(sql<string>`count(*)`.as("count"))
      .where("schedule_id", "=", scheduleId)
      .executeTakeFirst();

    return toCount(row);
  }

  async insertOccurrences(inputs: CreateOccurrenceInput[], db: DbHandle = this.dbHandle): Promise<void> {
    if (inputs.length === 0) {
      return;
    }

    await db.db
      .insertInto("schedule_occurrences")
      .values(
        inputs.map((input) => ({
          schedule_id: input.scheduleId,
          account_id: input.accountId,
          scheduled_date: input.scheduledDate,
          scheduled_time: input.scheduledTime,
          status: input.status
        }))
      )
      .onConflict((oc) => oc.columns(["schedule_id", "scheduled_date"]).doNothing())
      .execute();
  }

  async deleteFuturePendingOccurrences(
    scheduleId: UUID,
    fromDate: string,
    db: DbHandle = this.dbHandle
  ): Promise<void> {
    await db.db
      .deleteFrom("schedule_occurrences")
      .where("schedule_id", "=", scheduleId)
      .where("scheduled_date", ">=", fromDate)
      .where("status", "=", "pending")
      .execute();
  }

  async discardFutureOpenOccurrences(
    scheduleId: UUID,
    fromDate: string,
    db: DbHandle = this.dbHandle
  ): Promise<void> {
    await db.db
      .updateTable("schedule_occurrences")
      .set({ status: "discarded" })
      .where("schedule_id", "=", scheduleId)
      .where("scheduled_date", ">=", fromDate)
      .where("status", "in", ["pending", "snoozed"])
      .execute();
  }

  async listUpcomingOccurrences(
    scheduleId: UUID,
    fromDate: string,
    limit: number,
    db: DbHandle = this.dbHandle
  ): Promise<ScheduleOccurrence[]> {
    const rows = await db.db
      .selectFrom("schedule_occurrences")
      .select(OCCURRENCE_COLUMNS)
      .where("schedule_id", "=", scheduleId)
      .where("scheduled_date", ">=", fromDate)
      .where("status", "in", UPCOMING_STATUSES)
      .orderBy("scheduled_date", "asc")
      .limit(limit)
      .execute();

    return rows.map(toOccurrence);
  }

  async getPlaceTimezone(accountId: UUID, placeId: UUID, db: DbHandle = this.dbHandle): Promise<string | null> {
    const row = await db.db
      .selectFrom("places")
      .select("timezone")
      .where("account_id", "=", accountId)
      .where("id", "=", placeId)
      .executeTakeFirst();

    return row?.timezone ?? null;
  }

  async findOccurrenceById(
    accountId: UUID,
    occurrenceId: UUID,
    db: DbHandle = this.dbHandle
  ): Promise<ScheduleOccurrence | null> {
    const row = await db.db
      .selectFrom("schedule_occurrences")
      .select(OCCURRENCE_COLUMNS)
      .where("account_id", "=", accountId)
      .where("id", "=", occurrenceId)
      .executeTakeFirst();

    return row === undefined ? null : toOccurrence(row);
  }

  async updateOccurrenceStatus(
    accountId: UUID,
    occurrenceId: UUID,
    allowedStatuses: OccurrenceStatus[],
    patch: OccurrenceStatusPatch,
    db: DbHandle = this.dbHandle
  ): Promise<ScheduleOccurrence | null> {
    const values = {
      status: patch.status,
      ...(patch.snoozedUntil === undefined ? {} : { snoozed_until: patch.snoozedUntil }),
      ...(patch.snoozeType === undefined ? {} : { snooze_type: patch.snoozeType }),
      ...(patch.activityId === undefined ? {} : { activity_id: patch.activityId })
    };

    const row = await db.db
      .updateTable("schedule_occurrences")
      .set(values)
      .where("id", "=", occurrenceId)
      .where("account_id", "=", accountId)
      .where("status", "in", allowedStatuses)
      .returning(OCCURRENCE_COLUMNS)
      .executeTakeFirst();

    return row === undefined ? null : toOccurrence(row);
  }

  async occurrenceExistsForDate(
    scheduleId: UUID,
    scheduledDate: string,
    statuses: OccurrenceStatus[],
    db: DbHandle = this.dbHandle
  ): Promise<boolean> {
    const row = await db.db
      .selectFrom("schedule_occurrences")
      .select("id")
      .where("schedule_id", "=", scheduleId)
      .where("scheduled_date", "=", scheduledDate)
      .where("status", "in", statuses)
      .executeTakeFirst();

    return row !== undefined;
  }

  async listOccurrencesInRange(
    accountId: UUID,
    from: string,
    to: string,
    placeId: UUID | undefined,
    db: DbHandle = this.dbHandle
  ): Promise<ScheduleOccurrenceCalendarItem[]> {
    let query = db.db
      .selectFrom("schedule_occurrences as occ")
      .innerJoin("schedules as s", "s.id", "occ.schedule_id")
      .select([
        "occ.id as id",
        "occ.schedule_id as schedule_id",
        "s.place_id as place_id",
        "s.activity_type as activity_type",
        "occ.scheduled_date as scheduled_date",
        "occ.scheduled_time as scheduled_time",
        "occ.status as status",
        "s.amount_minutes as amount_minutes",
        "s.target_scope_type as target_scope_type"
      ])
      .where("occ.account_id", "=", accountId)
      .where("s.archived_at", "is", null)
      .where("occ.scheduled_date", ">=", from)
      .where("occ.scheduled_date", "<=", to)
      .where("occ.status", "in", ["pending", "snoozed", "missed", "done"])
      .orderBy("occ.scheduled_date", "asc");

    if (placeId !== undefined) {
      query = query.where("s.place_id", "=", placeId);
    }

    const rows = await query.execute();
    const targetCounts = await this.targetCountsBySchedule(
      [...new Set(rows.map((row) => row.schedule_id))],
      db
    );

    return rows.map((row) => ({
      id: row.id,
      scheduleId: row.schedule_id,
      placeId: row.place_id,
      activityType: row.activity_type as ScheduleActivityType,
      scheduledDate: row.scheduled_date,
      scheduledTime: normalizeTime(row.scheduled_time),
      status: row.status as OccurrenceStatus,
      amountMinutes: row.amount_minutes,
      targetScopeType: row.target_scope_type as TargetScopeType,
      targetSummary: formatCountSummary(targetCounts.get(row.schedule_id) ?? 0, "target")
    }));
  }

  async listTargetSummaries(scheduleId: UUID, db: DbHandle = this.dbHandle): Promise<TargetSummary[]> {
    const rows = await db.db
      .selectFrom("schedule_targets")
      .select(SCHEDULE_TARGET_COLUMNS)
      .where("schedule_id", "=", scheduleId)
      .orderBy("created_at", "asc")
      .execute();

    const summariesByKey = await this.loadTargetSummariesByKey(rows, db);

    return rows.map((row) => {
      const summary = summariesByKey.get(targetSummaryKey(row.target_type as TargetType, row.target_id));

      if (summary === undefined) {
        throw new AppError("INTERNAL_ERROR", "Persisted schedule target could not be loaded");
      }

      return summary;
    });
  }

  private async targetCountsBySchedule(scheduleIds: UUID[], db: DbHandle): Promise<Map<UUID, number>> {
    const counts = new Map<UUID, number>();

    if (scheduleIds.length === 0) {
      return counts;
    }

    const rows = await db.db
      .selectFrom("schedule_targets")
      .select(["schedule_id", sql<string>`count(*)`.as("count")])
      .where("schedule_id", "in", scheduleIds)
      .groupBy("schedule_id")
      .execute();

    for (const row of rows) {
      counts.set(row.schedule_id, Number(row.count));
    }

    return counts;
  }

  private async loadTargetSummariesByKey(
    rows: SelectedScheduleTarget[],
    db: DbHandle
  ): Promise<Map<string, TargetSummary>> {
    const summaries = new Map<string, TargetSummary>();
    const placeIds = targetIdsForType(rows, "place");
    const bedIds = targetIdsForType(rows, "bed");
    const perennialIds = targetIdsForType(rows, "perennial");
    const yearlyPlantingIds = targetIdsForType(rows, "yearly_bed_planting");
    const persistentBedPlantIds = targetIdsForType(rows, "persistent_bed_plant");

    if (placeIds.length > 0) {
      const places = await db.db.selectFrom("places").select(["id", "name"]).where("id", "in", placeIds).execute();
      for (const place of places) {
        summaries.set(targetSummaryKey("place", place.id), {
          targetType: "place",
          targetId: place.id,
          label: place.name,
          placeId: place.id
        });
      }
    }

    if (bedIds.length > 0) {
      const beds = await db.db.selectFrom("beds").select(["id", "name", "place_id"]).where("id", "in", bedIds).execute();
      for (const bed of beds) {
        summaries.set(targetSummaryKey("bed", bed.id), {
          targetType: "bed",
          targetId: bed.id,
          label: bed.name,
          placeId: bed.place_id
        });
      }
    }

    if (perennialIds.length > 0) {
      const perennials = await db.db
        .selectFrom("perennials")
        .leftJoin("plants", "plants.id", "perennials.plant_id")
        .select(["perennials.id", "perennials.label", "perennials.place_id", "plants.common_name", "plants.variety"])
        .where("perennials.id", "in", perennialIds)
        .execute();
      for (const perennial of perennials) {
        summaries.set(targetSummaryKey("perennial", perennial.id), {
          targetType: "perennial",
          targetId: perennial.id,
          label: perennial.label ?? formatPlantName(perennial.common_name, perennial.variety),
          placeId: perennial.place_id
        });
      }
    }

    if (yearlyPlantingIds.length > 0) {
      const plantings = await db.db
        .selectFrom("yearly_bed_plantings")
        .innerJoin("beds", "beds.id", "yearly_bed_plantings.bed_id")
        .leftJoin("plants", "plants.id", "yearly_bed_plantings.plant_id")
        .select([
          "yearly_bed_plantings.id",
          "beds.place_id",
          "yearly_bed_plantings.year",
          "plants.common_name",
          "plants.variety"
        ])
        .where("yearly_bed_plantings.id", "in", yearlyPlantingIds)
        .execute();
      for (const planting of plantings) {
        const plantName = formatPlantName(planting.common_name, planting.variety);
        summaries.set(targetSummaryKey("yearly_bed_planting", planting.id), {
          targetType: "yearly_bed_planting",
          targetId: planting.id,
          label: `${plantName ?? "Yearly planting"} ${planting.year}`,
          placeId: planting.place_id
        });
      }
    }

    if (persistentBedPlantIds.length > 0) {
      const persistentPlants = await db.db
        .selectFrom("persistent_bed_plants")
        .innerJoin("beds", "beds.id", "persistent_bed_plants.bed_id")
        .leftJoin("plants", "plants.id", "persistent_bed_plants.plant_id")
        .select(["persistent_bed_plants.id", "beds.place_id", "plants.common_name", "plants.variety"])
        .where("persistent_bed_plants.id", "in", persistentBedPlantIds)
        .execute();
      for (const persistent of persistentPlants) {
        summaries.set(targetSummaryKey("persistent_bed_plant", persistent.id), {
          targetType: "persistent_bed_plant",
          targetId: persistent.id,
          label: formatPlantName(persistent.common_name, persistent.variety),
          placeId: persistent.place_id
        });
      }
    }

    return summaries;
  }
}

function toSchedule(row: SelectedSchedule): Schedule {
  return {
    id: row.id,
    accountId: row.account_id,
    placeId: row.place_id,
    activityType: row.activity_type as ScheduleActivityType,
    name: row.name,
    amountMinutes: row.amount_minutes,
    notes: row.notes,
    targetScopeType: row.target_scope_type as TargetScopeType,
    frequency: row.frequency as Frequency,
    interval: row.interval,
    weekdays: row.weekdays,
    timeOfDay: normalizeTime(row.time_of_day),
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    maxOccurrences: row.max_occurrences,
    generatedUntil: row.generated_until,
    status: row.status as ScheduleStatus,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toOccurrence(row: SelectedOccurrence): ScheduleOccurrence {
  return {
    id: row.id,
    scheduleId: row.schedule_id,
    accountId: row.account_id,
    scheduledDate: row.scheduled_date,
    scheduledTime: normalizeTime(row.scheduled_time),
    status: row.status as OccurrenceStatus,
    snoozedUntil: row.snoozed_until,
    snoozeType: row.snooze_type as SnoozeType | null,
    activityId: row.activity_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function toScheduleListItem(row: SelectedSchedule, targetCount: number): ScheduleListItem {
  return {
    id: row.id,
    placeId: row.place_id,
    activityType: row.activity_type as ScheduleActivityType,
    name: row.name,
    targetScopeType: row.target_scope_type as TargetScopeType,
    targetSummary: formatCountSummary(targetCount, "target"),
    frequency: row.frequency as Frequency,
    interval: row.interval,
    status: row.status as ScheduleStatus,
    startsOn: row.starts_on,
    endsOn: row.ends_on
  };
}

function targetIdsForType(rows: SelectedScheduleTarget[], targetType: TargetType): UUID[] {
  return rows.filter((row) => row.target_type === targetType).map((row) => row.target_id);
}

function targetSummaryKey(targetType: TargetType, targetId: UUID): string {
  return `${targetType}:${targetId}`;
}

function toCount(row: CountRow | undefined): number {
  return row === undefined ? 0 : Number(row.count);
}

function formatCountSummary(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function formatPlantName(commonName: string | null | undefined, variety: string | null | undefined): string | null {
  if (commonName === null || commonName === undefined) {
    return null;
  }

  return variety === null || variety === undefined ? commonName : `${commonName} - ${variety}`;
}

// Postgres `time` columns come back as "HH:MM:SS"; expose "HH:MM".
function normalizeTime(value: string): string {
  return value.length >= 5 ? value.slice(0, 5) : value;
}

function todayIsoUtc(): string {
  return new Date().toISOString().slice(0, 10);
}
