import { sql } from "kysely";

import type { DbHandle } from "../../db/transaction.js";
import type { UUID } from "../auth/auth.types.js";
import type { OccurrenceNotificationCandidate } from "./occurrence-notification.js";

export interface OccurrenceDeliveryRepository {
  listNotifiableOccurrences(now: Date, limit: number, db?: DbHandle): Promise<OccurrenceNotificationCandidate[]>;
  markOccurrenceNotified(occurrenceId: UUID, notifiedAt: Date, db?: DbHandle): Promise<void>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export class KyselyOccurrenceDeliveryRepository implements OccurrenceDeliveryRepository {
  constructor(private readonly dbHandle: DbHandle) {}

  async listNotifiableOccurrences(
    now: Date,
    limit: number,
    db: DbHandle = this.dbHandle
  ): Promise<OccurrenceNotificationCandidate[]> {
    // Broad candidate window; the service applies the precise timezone-aware due
    // check. Upper bound = tomorrow (UTC) so today's not-yet-due morning items are
    // included and re-evaluated on later ticks.
    const upperDate = new Date(now.getTime() + DAY_MS).toISOString().slice(0, 10);

    const rows = await db.db
      .selectFrom("schedule_occurrences as occ")
      .innerJoin("schedules as s", "s.id", "occ.schedule_id")
      .leftJoin("places as p", "p.id", "s.place_id")
      .select((eb) => [
        "occ.id as id",
        "occ.account_id as account_id",
        "occ.schedule_id as schedule_id",
        "occ.scheduled_date as scheduled_date",
        "occ.scheduled_time as scheduled_time",
        "occ.snoozed_until as snoozed_until",
        "occ.notified_at as notified_at",
        "p.timezone as timezone",
        "s.name as schedule_name",
        eb
          .selectFrom("schedule_targets as st")
          .select(sql<string>`count(*)`.as("target_count"))
          .whereRef("st.schedule_id", "=", "s.id")
          .as("target_count")
      ])
      .where("occ.status", "in", ["pending", "snoozed"])
      .where("s.status", "=", "active")
      .where("s.archived_at", "is", null)
      .where("occ.scheduled_date", "<=", upperDate)
      .orderBy("occ.scheduled_date", "asc")
      .limit(limit)
      .execute();

    return rows.map((row) => ({
      id: row.id,
      accountId: row.account_id,
      scheduleId: row.schedule_id,
      scheduledDate: row.scheduled_date,
      scheduledTime: row.scheduled_time,
      snoozedUntil: row.snoozed_until,
      notifiedAt: row.notified_at,
      timezone: row.timezone,
      scheduleName: row.schedule_name,
      targetSummary: formatTargets(Number(row.target_count))
    }));
  }

  async markOccurrenceNotified(occurrenceId: UUID, notifiedAt: Date, db: DbHandle = this.dbHandle): Promise<void> {
    await db.db
      .updateTable("schedule_occurrences")
      .set({ notified_at: notifiedAt })
      .where("id", "=", occurrenceId)
      .execute();
  }
}

function formatTargets(count: number): string {
  return `${count} ${count === 1 ? "цел" : "цели"}`;
}
