import { sql } from "kysely";

import type { DbHandle } from "../../db/transaction.js";
import type { UUID } from "../auth/auth.types.js";
import type { CreateOccurrenceInput, Frequency } from "./schedule.types.js";

/**
 * A worker-scoped view of an active schedule whose occurrence horizon may need
 * to be rolled forward. Unlike {@link SchedulesRepository}, this query spans all
 * accounts because the horizon-generation worker is backend-owned and account
 * scoping is enforced per row via the schedule's own `account_id`.
 */
export type ScheduleGenerationCandidate = {
  id: UUID;
  accountId: UUID;
  placeId: UUID;
  frequency: Frequency;
  interval: number;
  weekdays: number[] | null;
  timeOfDay: string; // HH:MM or HH:MM:SS
  startsOn: string; // YYYY-MM-DD
  endsOn: string | null;
  maxOccurrences: number | null;
  generatedUntil: string | null;
  timezone: string | null;
  alreadyGenerated: number;
};

export interface OccurrenceGenerationRepository {
  listSchedulesNeedingGeneration(cutoffDate: string, limit: number, db?: DbHandle): Promise<ScheduleGenerationCandidate[]>;
  insertOccurrences(inputs: CreateOccurrenceInput[], db?: DbHandle): Promise<void>;
  updateGeneratedUntil(scheduleId: UUID, generatedUntil: string, db?: DbHandle): Promise<void>;
}

export class KyselyOccurrenceGenerationRepository implements OccurrenceGenerationRepository {
  constructor(private readonly dbHandle: DbHandle) {}

  async listSchedulesNeedingGeneration(
    cutoffDate: string,
    limit: number,
    db: DbHandle = this.dbHandle
  ): Promise<ScheduleGenerationCandidate[]> {
    // Coarse candidate filter: any active, non-archived schedule whose horizon
    // (`generated_until`) has not yet reached `cutoffDate`. The service applies
    // the precise per-schedule, timezone-aware horizon before inserting.
    const rows = await db.db
      .selectFrom("schedules as s")
      .leftJoin("places as p", "p.id", "s.place_id")
      .select((eb) => [
        "s.id as id",
        "s.account_id as account_id",
        "s.place_id as place_id",
        "s.frequency as frequency",
        "s.interval as interval",
        "s.weekdays as weekdays",
        "s.time_of_day as time_of_day",
        "s.starts_on as starts_on",
        "s.ends_on as ends_on",
        "s.max_occurrences as max_occurrences",
        "s.generated_until as generated_until",
        "p.timezone as timezone",
        eb
          .selectFrom("schedule_occurrences as occ")
          .select(sql<string>`count(*)`.as("count"))
          .whereRef("occ.schedule_id", "=", "s.id")
          .as("already_generated")
      ])
      .where("s.status", "=", "active")
      .where("s.archived_at", "is", null)
      .where((eb) =>
        eb.or([eb("s.generated_until", "is", null), eb("s.generated_until", "<", cutoffDate)])
      )
      .orderBy("s.generated_until", sql`asc nulls first`)
      .limit(limit)
      .execute();

    return rows.map((row) => ({
      id: row.id,
      accountId: row.account_id,
      placeId: row.place_id,
      frequency: row.frequency as Frequency,
      interval: row.interval,
      weekdays: row.weekdays,
      timeOfDay: row.time_of_day,
      startsOn: row.starts_on,
      endsOn: row.ends_on,
      maxOccurrences: row.max_occurrences,
      generatedUntil: row.generated_until,
      timezone: row.timezone,
      alreadyGenerated: Number(row.already_generated ?? 0)
    }));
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

  async updateGeneratedUntil(scheduleId: UUID, generatedUntil: string, db: DbHandle = this.dbHandle): Promise<void> {
    await db.db
      .updateTable("schedules")
      .set({ generated_until: generatedUntil })
      .where("id", "=", scheduleId)
      .execute();
  }
}
