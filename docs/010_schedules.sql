-- 010_schedules.sql
-- Gardening Helper — recurring schedules (v1: watering)
-- Schedules generate occurrences; activities are still created only via the
-- transactional POST /activities flow. No task_reminders are created here.

BEGIN;

CREATE TABLE schedules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  place_id uuid NOT NULL REFERENCES places(id) ON DELETE RESTRICT,
  activity_type text NOT NULL,
  name text,
  amount_minutes integer,
  notes text,
  target_scope_type text NOT NULL,
  frequency text NOT NULL,
  interval integer NOT NULL DEFAULT 1,
  weekdays integer[],
  time_of_day time NOT NULL DEFAULT '09:00',
  starts_on date NOT NULL,
  ends_on date,
  max_occurrences integer,
  generated_until date,
  status text NOT NULL DEFAULT 'active',
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT schedules_activity_type_chk CHECK (activity_type IN ('watering')),
  CONSTRAINT schedules_status_chk CHECK (status IN ('active', 'paused')),
  CONSTRAINT schedules_frequency_chk CHECK (frequency IN ('every_n_days', 'weekly')),
  CONSTRAINT schedules_interval_chk CHECK (interval >= 1),
  CONSTRAINT schedules_amount_minutes_chk CHECK (amount_minutes IS NULL OR amount_minutes > 0),
  CONSTRAINT schedules_max_occurrences_chk CHECK (max_occurrences IS NULL OR max_occurrences > 0),
  CONSTRAINT schedules_ends_on_chk CHECK (ends_on IS NULL OR ends_on >= starts_on),
  CONSTRAINT schedules_weekdays_chk CHECK (
    frequency <> 'weekly'
    OR (weekdays IS NOT NULL AND array_length(weekdays, 1) >= 1 AND weekdays <@ ARRAY[0,1,2,3,4,5,6])
  ),
  CONSTRAINT schedules_target_scope_type_chk CHECK (target_scope_type IN (
    'whole_place',
    'all_perennials_in_place',
    'selected_perennials',
    'all_beds_in_place',
    'selected_beds',
    'single_bed',
    'selected_yearly_plantings',
    'selected_persistent_bed_plants'
  ))
);

CREATE INDEX idx_schedules_account_status ON schedules(account_id, status);
CREATE INDEX idx_schedules_place ON schedules(place_id);

CREATE TABLE schedule_targets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id uuid NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  target_type text NOT NULL,
  target_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT schedule_targets_target_type_chk
    CHECK (target_type IN ('place', 'perennial', 'bed', 'yearly_bed_planting', 'persistent_bed_plant'))
);

CREATE INDEX idx_schedule_targets_schedule ON schedule_targets(schedule_id);

CREATE TABLE schedule_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id uuid NOT NULL REFERENCES schedules(id) ON DELETE RESTRICT,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  scheduled_date date NOT NULL,
  scheduled_time time NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  snoozed_until timestamptz,
  snooze_type text,
  activity_id uuid REFERENCES activities(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT NOW(),
  updated_at timestamptz NOT NULL DEFAULT NOW(),
  CONSTRAINT schedule_occurrences_status_chk
    CHECK (status IN ('pending', 'snoozed', 'done', 'skipped', 'discarded', 'missed')),
  CONSTRAINT schedule_occurrences_snooze_type_chk
    CHECK (snooze_type IS NULL OR snooze_type IN ('half_day', 'one_day')),
  CONSTRAINT schedule_occurrences_unique_date UNIQUE (schedule_id, scheduled_date)
);

CREATE INDEX idx_schedule_occurrences_account_date_status
  ON schedule_occurrences(account_id, scheduled_date, status);

CREATE TRIGGER trg_schedules_set_updated_at
BEFORE UPDATE ON schedules
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER trg_schedule_occurrences_set_updated_at
BEFORE UPDATE ON schedule_occurrences
FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- guard: schedule_targets must reference an existing schedule (account/place owned by parent)
CREATE OR REPLACE FUNCTION trg_schedule_targets_validate_account()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_schedule_account_id uuid;
BEGIN
    SELECT account_id INTO v_schedule_account_id
    FROM schedules
    WHERE id = NEW.schedule_id;

    IF v_schedule_account_id IS NULL THEN
        RAISE EXCEPTION 'schedule_targets.schedule_id does not exist';
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_schedule_targets_validate_account ON schedule_targets;
CREATE TRIGGER trg_schedule_targets_validate_account
BEFORE INSERT OR UPDATE ON schedule_targets
FOR EACH ROW EXECUTE FUNCTION trg_schedule_targets_validate_account();

COMMIT;
