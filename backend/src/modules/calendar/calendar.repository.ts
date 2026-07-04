import { sql } from "kysely";

import type { DbHandle } from "../../db/transaction.js";
import { AppError } from "../../shared/errors/app-error.js";
import { targetSummary, titleFromType } from "../../shared/formatting/read-model-helpers.js";
import type { UUID } from "../auth/auth.types.js";
import type {
  CalendarActivityItem,
  CalendarProblemItem,
  CalendarQuery,
  CalendarQuarantinePeriodItem,
  CalendarRepository,
  CalendarScheduleOccurrenceItem,
  CalendarTaskItem,
  CalendarWeatherEventItem
} from "./calendar.types.js";

const CALENDAR_OCCURRENCE_STATUSES = ["pending", "snoozed", "missed", "done"] as const;

export class KyselyCalendarRepository implements CalendarRepository {
  constructor(private readonly dbHandle: DbHandle) {}

  async ensurePlaceBelongsToAccount(accountId: UUID, placeId: UUID, db: DbHandle = this.dbHandle): Promise<void> {
    const row = await db.db
      .selectFrom("places")
      .select("id")
      .where("account_id", "=", accountId)
      .where("id", "=", placeId)
      .where("archived_at", "is", null)
      .executeTakeFirst();

    if (row === undefined) {
      throw new AppError("NOT_FOUND", "Place not found");
    }
  }

  async listActivities(accountId: UUID, query: CalendarQuery, db: DbHandle = this.dbHandle): Promise<CalendarActivityItem[]> {
    let builder = db.db
      .selectFrom("activities as a")
      .select((eb) => [
        "a.id",
        "a.type as activity_type",
        "a.performed_at",
        "a.place_id",
        eb
          .selectFrom("activity_targets as at")
          .select(sql<string>`count(*)`.as("target_count"))
          .whereRef("at.activity_id", "=", "a.id")
          .as("target_count")
      ])
      .where("a.account_id", "=", accountId)
      .where("a.is_archived", "=", false)
      .where(sql<boolean>`a.performed_at >= ${query.from}::date`)
      .where(sql<boolean>`a.performed_at < (${query.to}::date + interval '1 day')`)
      .orderBy("a.performed_at", "asc")
      .orderBy("a.id", "asc");

    if (query.placeId !== undefined) {
      builder = builder.where("a.place_id", "=", query.placeId);
    }

    const rows = await builder.execute();

    return rows.map((row) => ({
      id: row.id,
      type: "activity",
      activityType: row.activity_type as CalendarActivityItem["activityType"],
      dateTime: row.performed_at,
      title: titleFromType(row.activity_type),
      placeId: row.place_id,
      targetSummary: targetSummary(row.target_count)
    }));
  }

  async listScheduleOccurrences(
    accountId: UUID,
    query: CalendarQuery,
    db: DbHandle = this.dbHandle
  ): Promise<CalendarScheduleOccurrenceItem[]> {
    let builder = db.db
      .selectFrom("schedule_occurrences as occ")
      .innerJoin("schedules as s", "s.id", "occ.schedule_id")
      .select((eb) => [
        "occ.id as id",
        "occ.schedule_id as schedule_id",
        "s.place_id as place_id",
        "s.activity_type as activity_type",
        "occ.scheduled_date as scheduled_date",
        "occ.scheduled_time as scheduled_time",
        "occ.status as status",
        "occ.snooze_type as snooze_type",
        "s.amount_minutes as amount_minutes",
        "s.target_scope_type as target_scope_type",
        eb
          .selectFrom("schedule_targets as st")
          .select(sql<string>`count(*)`.as("target_count"))
          .whereRef("st.schedule_id", "=", "s.id")
          .as("target_count")
      ])
      .where("occ.account_id", "=", accountId)
      .where("s.archived_at", "is", null)
      .where("occ.scheduled_date", ">=", query.from)
      .where("occ.scheduled_date", "<=", query.to)
      .where("occ.status", "in", [...CALENDAR_OCCURRENCE_STATUSES])
      .orderBy("occ.scheduled_date", "asc")
      .orderBy("occ.id", "asc");

    if (query.placeId !== undefined) {
      builder = builder.where("s.place_id", "=", query.placeId);
    }

    const rows = await builder.execute();

    return rows.map((row) => ({
      id: row.id,
      type: "scheduleOccurrence",
      scheduleId: row.schedule_id,
      activityType: row.activity_type,
      // A one-day snooze keeps scheduled_date but should surface on the next day.
      scheduledDate: displayDate(row.scheduled_date, row.status, row.snooze_type),
      scheduledTime: row.scheduled_time.length >= 5 ? row.scheduled_time.slice(0, 5) : row.scheduled_time,
      status: row.status,
      amountMinutes: row.amount_minutes,
      placeId: row.place_id,
      targetScopeType: row.target_scope_type,
      targetSummary: targetSummary(row.target_count)
    }));
  }

  async listTasks(accountId: UUID, query: CalendarQuery, db: DbHandle = this.dbHandle): Promise<CalendarTaskItem[]> {
    let builder = db.db
      .selectFrom("tasks as t")
      .select((eb) => [
        "t.id",
        "t.type as task_type",
        "t.due_date",
        "t.status",
        "t.place_id",
        eb
          .selectFrom("task_targets as tt")
          .select(sql<string>`count(*)`.as("target_count"))
          .whereRef("tt.task_id", "=", "t.id")
          .as("target_count")
      ])
      .where("t.account_id", "=", accountId)
      .where("t.due_date", ">=", query.from)
      .where("t.due_date", "<=", query.to)
      .orderBy("t.due_date", "asc")
      .orderBy("t.id", "asc");

    if (query.placeId !== undefined) {
      builder = builder.where("t.place_id", "=", query.placeId);
    }

    const rows = await builder.execute();

    return rows.map((row) => ({
      id: row.id,
      type: "task",
      taskType: row.task_type as CalendarTaskItem["taskType"],
      dueDate: row.due_date,
      status: row.status as CalendarTaskItem["status"],
      title: titleFromType(row.task_type),
      placeId: row.place_id,
      targetSummary: targetSummary(row.target_count)
    }));
  }

  async listQuarantinePeriods(
    accountId: UUID,
    query: CalendarQuery,
    db: DbHandle = this.dbHandle
  ): Promise<CalendarQuarantinePeriodItem[]> {
    let builder = db.db
      .selectFrom("quarantine_periods as qp")
      .innerJoin("products as p", "p.id", "qp.product_id")
      .select([
        "qp.id",
        "qp.starts_on",
        "qp.ends_on",
        "qp.activity_id",
        "qp.product_id",
        "qp.place_id",
        "p.name as product_name"
      ])
      .where("qp.account_id", "=", accountId)
      .where("qp.starts_on", "<=", query.to)
      .where("qp.ends_on", ">=", query.from)
      .orderBy("qp.starts_on", "asc")
      .orderBy("qp.id", "asc");

    if (query.placeId !== undefined) {
      builder = builder.where("qp.place_id", "=", query.placeId);
    }

    const rows = await builder.execute();

    return rows.map((row) => ({
      id: row.id,
      type: "quarantine",
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      title: `Quarantine: ${row.product_name}`,
      activityId: row.activity_id,
      productId: row.product_id,
      productName: row.product_name,
      placeId: row.place_id
    }));
  }

  async listWeatherEvents(accountId: UUID, query: CalendarQuery, db: DbHandle = this.dbHandle): Promise<CalendarWeatherEventItem[]> {
    const eventDate = sql<string>`coalesce(t.due_date, a.performed_at::date, we.created_at::date)`;
    let builder = db.db
      .selectFrom("weather_events as we")
      .leftJoin("tasks as t", (join) =>
        join.onRef("t.id", "=", "we.related_entity_id").on("we.related_entity_type", "=", "task")
      )
      .leftJoin("activities as a", (join) =>
        join.onRef("a.id", "=", "we.related_entity_id").on("we.related_entity_type", "=", "activity")
      )
      .select(["we.id", "we.place_id", "we.event_type", "we.user_confirmation_status"])
      .select(eventDate.as("event_date"))
      .where("we.account_id", "=", accountId)
      .where(sql<boolean>`${eventDate} >= ${query.from}::date`)
      .where(sql<boolean>`${eventDate} <= ${query.to}::date`)
      .orderBy("event_date", "asc")
      .orderBy("we.id", "asc");

    if (query.placeId !== undefined) {
      builder = builder.where("we.place_id", "=", query.placeId);
    }

    const rows = await builder.execute();

    return rows.map((row) => ({
      id: row.id,
      type: "weather",
      date: row.event_date,
      eventType: row.event_type,
      userConfirmationStatus: row.user_confirmation_status,
      placeId: row.place_id
    }));
  }

  async listProblemDates(accountId: UUID, query: CalendarQuery, db: DbHandle = this.dbHandle): Promise<string[]> {
    if (query.placeId === undefined) {
      return [];
    }

    const rows = await db.db
      .selectFrom("problems")
      .select(sql<string>`distinct (observed_at::date)::text`.as("date"))
      .where("account_id", "=", accountId)
      .where("place_id", "=", query.placeId)
      .where(sql<boolean>`observed_at::date >= ${query.from}::date`)
      .where(sql<boolean>`observed_at::date <= ${query.to}::date`)
      .orderBy("date", "asc")
      .execute();

    return rows.map((row) => row.date);
  }

  async listProblems(accountId: UUID, query: CalendarQuery, db: DbHandle = this.dbHandle): Promise<CalendarProblemItem[]> {
    let observedBuilder = db.db
      .selectFrom("problems as pr")
      .select(["pr.id", "pr.title", "pr.status", "pr.place_id", sql<string>`pr.observed_at::date`.as("date")])
      .select(sql<boolean>`false`.as("is_resolution_entry"))
      .where("pr.account_id", "=", accountId)
      .where(sql<boolean>`pr.observed_at::date >= ${query.from}::date`)
      .where(sql<boolean>`pr.observed_at::date <= ${query.to}::date`);

    if (query.placeId !== undefined) {
      observedBuilder = observedBuilder.where("pr.place_id", "=", query.placeId);
    }

    let resolvedBuilder = db.db
      .selectFrom("problems as pr")
      .select(["pr.id", "pr.title", "pr.status", "pr.place_id", sql<string>`pr.resolved_at::date`.as("date")])
      .select(sql<boolean>`true`.as("is_resolution_entry"))
      .where("pr.account_id", "=", accountId)
      .where("pr.status", "=", "resolved")
      .where("pr.resolved_at", "is not", null)
      .where(sql<boolean>`pr.resolved_at::date >= ${query.from}::date`)
      .where(sql<boolean>`pr.resolved_at::date <= ${query.to}::date`);

    if (query.placeId !== undefined) {
      resolvedBuilder = resolvedBuilder.where("pr.place_id", "=", query.placeId);
    }

    const [observedRows, resolvedRows] = await Promise.all([
      observedBuilder.execute(),
      resolvedBuilder.execute()
    ]);

    type ProblemRow = { id: string; title: string; status: string; place_id: string | null; date: string; is_resolution_entry: boolean };

    const toItem = (row: ProblemRow): CalendarProblemItem => ({
      id: row.id,
      type: "problem",
      date: row.date,
      title: row.title,
      status: row.status as CalendarProblemItem["status"],
      placeId: row.place_id,
      isResolutionEntry: row.is_resolution_entry
    });

    return [...observedRows.map(toItem), ...resolvedRows.map(toItem)].sort((a, b) => a.date.localeCompare(b.date));
  }
}

// A one-day-snoozed occurrence keeps its scheduled_date but is surfaced on the
// following day; half-day snoozes and everything else stay on scheduled_date.
function displayDate(scheduledDate: string, status: string, snoozeType: string | null): string {
  if (status === "snoozed" && snoozeType === "one_day") {
    const next = new Date(`${scheduledDate}T00:00:00.000Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    return next.toISOString().slice(0, 10);
  }

  return scheduledDate;
}

