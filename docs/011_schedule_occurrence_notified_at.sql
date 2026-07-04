-- 011_schedule_occurrence_notified_at.sql
-- Gardening Helper — track when a schedule occurrence was last push-notified,
-- so the delivery worker sends the morning (and snooze re-notify) push once per
-- due wave instead of every tick.

BEGIN;

ALTER TABLE schedule_occurrences
  ADD COLUMN IF NOT EXISTS notified_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_schedule_occurrences_notify
  ON schedule_occurrences (status, scheduled_date)
  WHERE status IN ('pending', 'snoozed');

COMMIT;
