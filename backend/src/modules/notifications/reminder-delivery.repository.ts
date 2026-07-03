import type { DbHandle } from "../../db/transaction.js";
import type { UUID } from "../auth/auth.types.js";
import type { DueReminder, ReminderDeliveryRepository } from "./notifications.types.js";

export class KyselyReminderDeliveryRepository implements ReminderDeliveryRepository {
  constructor(private readonly dbHandle: DbHandle) {}

  async listDueReminders(now: Date, limit: number, db: DbHandle = this.dbHandle): Promise<DueReminder[]> {
    const rows = await db.db
      .selectFrom("task_reminders")
      .innerJoin("tasks", "tasks.id", "task_reminders.task_id")
      .select([
        "task_reminders.id as reminder_id",
        "task_reminders.task_id as task_id",
        "tasks.account_id as account_id",
        "tasks.status as task_status",
        "tasks.type as task_type",
        "tasks.due_date as due_date"
      ])
      .where("task_reminders.status", "=", "scheduled")
      .where("task_reminders.scheduled_for", "<=", now)
      .orderBy("task_reminders.scheduled_for", "asc")
      .limit(limit)
      .execute();

    return rows.map((row) => ({
      reminderId: row.reminder_id,
      taskId: row.task_id,
      accountId: row.account_id,
      taskStatus: row.task_status,
      taskType: row.task_type,
      dueDate: String(row.due_date)
    }));
  }

  async markReminderSent(reminderId: UUID, sentAt: Date, db: DbHandle = this.dbHandle): Promise<void> {
    await db.db
      .updateTable("task_reminders")
      .set({ status: "sent", sent_at: sentAt })
      .where("id", "=", reminderId)
      .where("status", "=", "scheduled")
      .execute();
  }

  async markReminderFailed(reminderId: UUID, db: DbHandle = this.dbHandle): Promise<void> {
    await db.db
      .updateTable("task_reminders")
      .set({ status: "failed" })
      .where("id", "=", reminderId)
      .where("status", "=", "scheduled")
      .execute();
  }
}
