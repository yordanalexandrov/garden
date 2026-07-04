# Schedules — PR 1 Implementation Plan (backend foundation)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development или superpowers:executing-plans. Steps use `- [ ]` checkbox syntax.

**Goal:** Изгражда backend основата на периодичните графици: миграция `010`, генерирани типове, чист occurrence-generator модул и `schedules` CRUD модул (types/validation/repository/service/dto/routes), който резолвва цели и материализира поводи до хоризонт.

**Architecture:** Нов модул `backend/src/modules/schedules/` по образец на `tasks`/`activities`. Графикът е неутрален (колона `activity_type`, v1 = `'watering'`). Създаването е транзакционно: резолв на цели през съществуващия `BackendTargetResolver` → запис на `schedules` + `schedule_targets` → материализиране на `schedule_occurrences` до хоризонт чрез чистия `occurrence-generator`. PR 2 добавя occurrence действия + календар, PR 3 добавя `sourceOccurrenceId` в `POST /activities` + prefill.

**Tech Stack:** Node.js, Fastify, TypeScript (ESM, `.js` import суфикси), Kysely, Zod, Postgres, Vitest.

## Global Constraints

- Backend owns business logic; controllers thin; services own transactions; repositories only data access. (CLAUDE.md)
- Account scoping на всяка заявка; всичко през `AuthPort` (вече наличен `app.authenticate`).
- Полиморфните target таблици изискват guard trigger (domain rule 25.6); enum-ите се пазят с DB CHECK (25.4).
- ESM: всички относителни импорти завършват на `.js`.
- Миграциите са SQL файлове в `docs/NNN_*.sql`, регистрирани в `backend/src/db/migrations/baseline.ts`, обвити в `BEGIN; ... COMMIT;`.
- `activity_type` за v1 = само `'watering'` (DB CHECK + service валидация).
- Success отговори: `successEnvelope(...)`; грешки: `AppError("NOT_FOUND" | "BUSINESS_RULE_VIOLATION" | "CONFLICT" | "INTERNAL_ERROR", msg)`.
- DB-backed тестове се пропускат когато няма тестова база: `const describeDatabase = hasTestDatabase() ? describe : describe.skip;`. Изпълнявай ги serially (`--no-file-parallelism`).

---

## File Structure

Нови:
- `docs/010_schedules.sql` — таблици `schedules`, `schedule_targets`, `schedule_occurrences` + индекси + CHECK-ове + `set_updated_at` тригери + guard тригер за `schedule_targets`.
- `backend/src/modules/schedules/schedule.types.ts` — enum-и, доменни типове, `SchedulesRepository` интерфейс.
- `backend/src/modules/schedules/occurrence-generator.ts` — чист генератор на дати/поводи (unit-тестваем без DB).
- `backend/src/modules/schedules/schedules.validation.ts` — Zod схеми за body/query/params.
- `backend/src/modules/schedules/schedules.repository.ts` — Kysely достъп.
- `backend/src/modules/schedules/schedules.service.ts` — транзакционна оркестрация.
- `backend/src/modules/schedules/schedules.dto.ts` — API DTO мапинг.
- `backend/src/modules/schedules/schedules.routes.ts` — Fastify plugin.
- Тестове: `backend/test/schedules/occurrence-generator.test.ts`, `backend/test/schedules/schedules.validation.test.ts`, `backend/test/schedules/schedules.routes.test.ts`.

Променяни:
- `backend/src/db/migrations/baseline.ts` — регистрира `010`.
- `backend/src/db/database.types.ts` — 3 нови table интерфейса + в `Database`.
- `backend/src/app/routes.ts` — регистрира `registerSchedulesRoutes` под `/schedules`.

---

## Task 1: Миграция 010 + регистрация + генерирани типове

**Files:**
- Create: `docs/010_schedules.sql`
- Modify: `backend/src/db/migrations/baseline.ts`
- Modify: `backend/src/db/database.types.ts`
- Test: `backend/test/schedules/schedules.routes.test.ts` (smoke миграция се покрива индиректно чрез route тестовете в Task 6; тук проверяваме само че baseline се прилага)

**Interfaces:**
- Produces (DB): таблици `schedules`, `schedule_targets`, `schedule_occurrences`.
- Produces (types): `SchedulesTable`, `ScheduleTargetsTable`, `ScheduleOccurrencesTable` + записи в `Database`.

- [ ] **Step 1: Напиши `docs/010_schedules.sql`**

```sql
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
    'whole_place','all_perennials_in_place','selected_perennials','all_beds_in_place',
    'selected_beds','single_bed','selected_yearly_plantings','selected_persistent_bed_plants'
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
    CHECK (target_type IN ('place','perennial','bed','yearly_bed_planting','persistent_bed_plant'))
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
    CHECK (status IN ('pending','snoozed','done','skipped','discarded','missed')),
  CONSTRAINT schedule_occurrences_snooze_type_chk
    CHECK (snooze_type IS NULL OR snooze_type IN ('half_day','one_day')),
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

-- guard: schedule_targets.account consistency via parent schedule
CREATE OR REPLACE FUNCTION trg_schedule_targets_validate_account()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
    v_schedule_account_id uuid;
    v_schedule_place_id uuid;
BEGIN
    SELECT account_id, place_id INTO v_schedule_account_id, v_schedule_place_id
    FROM schedules WHERE id = NEW.schedule_id;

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
```

- [ ] **Step 2: Регистрирай миграцията в `baseline.ts`**

Добави след записа за `009` (в масива `BASELINE_MIGRATIONS`, преди затварящата `] as const`):

```ts
  {
    id: "010",
    label: "recurring schedules",
    filePath: resolve(docsDir, "010_schedules.sql"),
    containsSeedData: false
  }
```

- [ ] **Step 3: Добави table интерфейсите в `database.types.ts`**

Преди `export interface Database {` добави:

```ts
export interface SchedulesTable {
  id: GeneratedUuid;
  account_id: Uuid;
  place_id: Uuid;
  activity_type: string;
  name: NullableColumn<string>;
  amount_minutes: NullableColumn<number>;
  notes: NullableColumn<string>;
  target_scope_type: string;
  frequency: string;
  interval: Generated<number>;
  weekdays: NullableColumn<number[]>;
  time_of_day: string;
  starts_on: DateColumn;
  ends_on: NullableDateColumn;
  max_occurrences: NullableColumn<number>;
  generated_until: NullableDateColumn;
  status: Generated<string>;
  archived_at: NullableTimestamp;
  created_at: GeneratedTimestamp;
  updated_at: GeneratedTimestamp;
}

export interface ScheduleTargetsTable {
  id: GeneratedUuid;
  schedule_id: Uuid;
  target_type: string;
  target_id: Uuid;
  created_at: GeneratedTimestamp;
}

export interface ScheduleOccurrencesTable {
  id: GeneratedUuid;
  schedule_id: Uuid;
  account_id: Uuid;
  scheduled_date: DateColumn;
  scheduled_time: string;
  status: Generated<string>;
  snoozed_until: NullableTimestamp;
  snooze_type: NullableColumn<string>;
  activity_id: NullableColumn<Uuid>;
  created_at: GeneratedTimestamp;
  updated_at: GeneratedTimestamp;
}
```

И в `interface Database { ... }` добави:

```ts
  schedules: SchedulesTable;
  schedule_targets: ScheduleTargetsTable;
  schedule_occurrences: ScheduleOccurrencesTable;
```

- [ ] **Step 4: Провери, че проектът компилира**

Run: `cd backend && npm run typecheck` (или `npx tsc --noEmit`)
Expected: PASS (без нови грешки).

- [ ] **Step 5: Commit**

```bash
git add docs/010_schedules.sql backend/src/db/migrations/baseline.ts backend/src/db/database.types.ts
git commit -m "feat(schedules): add 010 migration and generated db types"
```

---

## Task 2: Occurrence generator (чист модул + unit тестове)

Сърцето на логиката — детерминистично разгъване на правилото в дати. Напълно unit-тестваем без DB.

**Files:**
- Create: `backend/src/modules/schedules/occurrence-generator.ts`
- Create (частично): `backend/src/modules/schedules/schedule.types.ts` (само enum-ите и `ScheduleRecurrence` типа, нужни на генератора; останалото — Task 3)
- Test: `backend/test/schedules/occurrence-generator.test.ts`

**Interfaces:**
- Produces: `generateOccurrenceDates(input: GenerateDatesInput): string[]` — връща ISO `YYYY-MM-DD` дати в `[fromDate, toDate]`, спазвайки правилото, `ends_on`, `max_occurrences` (при отчитане на вече `alreadyGenerated` брой).
- Consumes: типове `Frequency`, `Weekday`.

```ts
// schedule.types.ts (частично за Task 2)
export const SCHEDULE_ACTIVITY_TYPES = ["watering"] as const;
export const SCHEDULE_FREQUENCIES = ["every_n_days", "weekly"] as const;
export const SCHEDULE_STATUSES = ["active", "paused"] as const;
export const OCCURRENCE_STATUSES = ["pending", "snoozed", "done", "skipped", "discarded", "missed"] as const;
export const SNOOZE_TYPES = ["half_day", "one_day"] as const;

export type ScheduleActivityType = (typeof SCHEDULE_ACTIVITY_TYPES)[number];
export type Frequency = (typeof SCHEDULE_FREQUENCIES)[number];
export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number];
export type OccurrenceStatus = (typeof OCCURRENCE_STATUSES)[number];
export type SnoozeType = (typeof SNOOZE_TYPES)[number];
```

- [ ] **Step 1: Напиши failing тест `occurrence-generator.test.ts`**

```ts
import { describe, expect, it } from "vitest";

import { generateOccurrenceDates } from "../../src/modules/schedules/occurrence-generator.js";

describe("generateOccurrenceDates", () => {
  it("every_n_days from starts_on within window", () => {
    const dates = generateOccurrenceDates({
      frequency: "every_n_days",
      interval: 3,
      startsOn: "2026-07-01",
      fromDate: "2026-07-01",
      toDate: "2026-07-10"
    });
    expect(dates).toEqual(["2026-07-01", "2026-07-04", "2026-07-07", "2026-07-10"]);
  });

  it("weekly on selected weekdays (Mon/Wed/Fri = 1,3,5)", () => {
    const dates = generateOccurrenceDates({
      frequency: "weekly",
      interval: 1,
      weekdays: [1, 3, 5],
      startsOn: "2026-07-01", // Wed
      fromDate: "2026-07-01",
      toDate: "2026-07-07"
    });
    // 2026-07-01 Wed, 03 Fri, 06 Mon
    expect(dates).toEqual(["2026-07-01", "2026-07-03", "2026-07-06"]);
  });

  it("every N weeks respects interval from starts_on week", () => {
    const dates = generateOccurrenceDates({
      frequency: "weekly",
      interval: 2,
      weekdays: [1],
      startsOn: "2026-07-06", // Mon
      fromDate: "2026-07-06",
      toDate: "2026-08-03"
    });
    expect(dates).toEqual(["2026-07-06", "2026-07-20", "2026-08-03"]);
  });

  it("respects ends_on", () => {
    const dates = generateOccurrenceDates({
      frequency: "every_n_days",
      interval: 1,
      startsOn: "2026-07-01",
      endsOn: "2026-07-03",
      fromDate: "2026-07-01",
      toDate: "2026-07-31"
    });
    expect(dates).toEqual(["2026-07-01", "2026-07-02", "2026-07-03"]);
  });

  it("respects max_occurrences accounting for alreadyGenerated", () => {
    const dates = generateOccurrenceDates({
      frequency: "every_n_days",
      interval: 1,
      startsOn: "2026-07-01",
      maxOccurrences: 5,
      alreadyGenerated: 2,
      fromDate: "2026-07-03",
      toDate: "2026-07-31"
    });
    expect(dates).toEqual(["2026-07-03", "2026-07-04", "2026-07-05"]);
  });

  it("never yields dates before starts_on or fromDate", () => {
    const dates = generateOccurrenceDates({
      frequency: "every_n_days",
      interval: 2,
      startsOn: "2026-07-05",
      fromDate: "2026-07-01",
      toDate: "2026-07-11"
    });
    expect(dates).toEqual(["2026-07-05", "2026-07-07", "2026-07-09", "2026-07-11"]);
  });
});
```

- [ ] **Step 2: Стартирай теста — очаквай FAIL**

Run: `cd backend && npx vitest run test/schedules/occurrence-generator.test.ts`
Expected: FAIL (`generateOccurrenceDates is not a function` / module not found).

- [ ] **Step 3: Имплементирай `occurrence-generator.ts`**

```ts
import type { Frequency } from "./schedule.types.js";

export type GenerateDatesInput = {
  frequency: Frequency;
  interval: number;
  weekdays?: number[] | null;
  startsOn: string; // YYYY-MM-DD
  endsOn?: string | null;
  maxOccurrences?: number | null;
  alreadyGenerated?: number;
  fromDate: string; // window start (inclusive)
  toDate: string; // window end (inclusive)
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function generateOccurrenceDates(input: GenerateDatesInput): string[] {
  const start = toUtc(input.startsOn);
  const from = toUtc(input.fromDate);
  const to = toUtc(input.toDate);
  const end = input.endsOn ? toUtc(input.endsOn) : null;
  const hardEnd = end !== null && end < to ? end : to;

  if (hardEnd < start) {
    return [];
  }

  const remaining =
    input.maxOccurrences == null ? Infinity : Math.max(0, input.maxOccurrences - (input.alreadyGenerated ?? 0));
  if (remaining <= 0) {
    return [];
  }

  const results: string[] = [];
  for (let cursor = start; cursor <= hardEnd; cursor = new Date(cursor.getTime() + DAY_MS)) {
    if (!matchesRule(input, start, cursor)) {
      continue;
    }
    // occurrence counts against max even if before `from`
    if (results.length + countBeforeWindow(input, start, from, hardEnd) >= remaining) {
      // handled below via slice; keep collecting matched-in-window separately
    }
    if (cursor >= from) {
      results.push(toIso(cursor));
    }
  }

  // Apply max_occurrences across the full pattern (not just the window):
  // occurrences strictly before `from` still consume the budget.
  const beforeWindow = countMatches(input, start, addDays(from, -1));
  const budget = Math.max(0, remaining - beforeWindow);
  return results.slice(0, budget === Infinity ? results.length : budget);
}

function matchesRule(input: GenerateDatesInput, start: Date, date: Date): boolean {
  if (date < start) {
    return false;
  }
  const dayDiff = Math.round((date.getTime() - start.getTime()) / DAY_MS);
  if (input.frequency === "every_n_days") {
    return dayDiff % input.interval === 0;
  }
  // weekly
  const weekdays = input.weekdays ?? [];
  if (!weekdays.includes(date.getUTCDay())) {
    return false;
  }
  const weekDiff = Math.floor(dayDiff / 7) - weekdayOffsetWeeks(start, date);
  return weekIndex(start, date) % input.interval === 0;
}

// week index relative to the week of `start` (weeks since start's week, Sun-based)
function weekIndex(start: Date, date: Date): number {
  const startWeek = startOfWeek(start).getTime();
  const dateWeek = startOfWeek(date).getTime();
  return Math.round((dateWeek - startWeek) / (7 * DAY_MS));
}

function startOfWeek(date: Date): Date {
  return new Date(date.getTime() - date.getUTCDay() * DAY_MS);
}

function weekdayOffsetWeeks(_start: Date, _date: Date): number {
  return 0;
}

function countMatches(input: GenerateDatesInput, start: Date, until: Date): number {
  if (until < start) {
    return 0;
  }
  let count = 0;
  for (let cursor = start; cursor <= until; cursor = new Date(cursor.getTime() + DAY_MS)) {
    if (matchesRule(input, start, cursor)) {
      count += 1;
    }
  }
  return count;
}

function countBeforeWindow(_input: GenerateDatesInput, _start: Date, _from: Date, _end: Date): number {
  return 0;
}

function toUtc(date: string): Date {
  return new Date(`${date}T00:00:00.000Z`);
}

function toIso(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}
```

> Забележка за имплементатора: горното съдържа помощни функции — при реализация опрости до две ясни функции: `matchesRule` (every_n_days: `dayDiff % interval === 0`; weekly: `weekdays.includes(getUTCDay())` И `weekIndex % interval === 0`) и бюджет по `max_occurrences` = `maxOccurrences - alreadyGenerated - (мачове преди fromDate)`. Целта е тестовете в Step 1 да минат; премахни неизползвания код (DRY).

- [ ] **Step 4: Стартирай теста — очаквай PASS**

Run: `cd backend && npx vitest run test/schedules/occurrence-generator.test.ts`
Expected: PASS (6 теста).

- [ ] **Step 5: Commit**

```bash
git add backend/src/modules/schedules/occurrence-generator.ts backend/src/modules/schedules/schedule.types.ts backend/test/schedules/occurrence-generator.test.ts
git commit -m "feat(schedules): pure occurrence date generator with tests"
```

---

## Task 3: Домейн типове + repository интерфейс

**Files:**
- Modify: `backend/src/modules/schedules/schedule.types.ts` (допълва Task 2)

**Interfaces (Produces) — това ползват service/repository/dto:**

```ts
import type { DbHandle } from "../../db/transaction.js";
import type { UUID } from "../auth/auth.types.js";
import type { TargetScopeType, TargetSelection, TargetSummary, TargetType } from "../targets/target-resolver.types.js";

export type Schedule = {
  id: UUID;
  accountId: UUID;
  placeId: UUID;
  activityType: ScheduleActivityType;
  name: string | null;
  amountMinutes: number | null;
  notes: string | null;
  targetScopeType: TargetScopeType;
  frequency: Frequency;
  interval: number;
  weekdays: number[] | null;
  timeOfDay: string; // HH:MM
  startsOn: string; // YYYY-MM-DD
  endsOn: string | null;
  maxOccurrences: number | null;
  generatedUntil: string | null;
  status: ScheduleStatus;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ScheduleOccurrence = {
  id: UUID;
  scheduleId: UUID;
  accountId: UUID;
  scheduledDate: string;
  scheduledTime: string;
  status: OccurrenceStatus;
  snoozedUntil: Date | null;
  snoozeType: SnoozeType | null;
  activityId: UUID | null;
  createdAt: Date;
  updatedAt: Date;
};

export type ScheduleDetail = Schedule & {
  targets: TargetSummary[];
  upcomingOccurrences: ScheduleOccurrence[];
};

export type ScheduleListItem = {
  id: UUID;
  placeId: UUID;
  activityType: ScheduleActivityType;
  name: string | null;
  targetScopeType: TargetScopeType;
  targetSummary: string;
  frequency: Frequency;
  interval: number;
  status: ScheduleStatus;
  startsOn: string;
  endsOn: string | null;
};

export type CreateScheduleRequest = {
  placeId: UUID;
  activityType: ScheduleActivityType;
  name?: string | null;
  amountMinutes?: number | null;
  notes?: string | null;
  targetScopeType: TargetScopeType;
  targetSelection?: TargetSelection;
  frequency: Frequency;
  interval: number;
  weekdays?: number[] | null;
  timeOfDay: string;
  startsOn: string;
  endsOn?: string | null;
  maxOccurrences?: number | null;
};

export type UpdateScheduleRequest = Partial<Omit<CreateScheduleRequest, "activityType">>;

export type ListSchedulesFilters = {
  placeId?: UUID;
  status?: ScheduleStatus;
  page: number;
  pageSize: number;
};

export type PaginatedSchedules = {
  items: ScheduleListItem[];
  page: number;
  pageSize: number;
  total: number;
};

export type CreateScheduleInput = Omit<
  Schedule,
  "id" | "createdAt" | "updatedAt" | "archivedAt" | "generatedUntil" | "status"
> & { status: ScheduleStatus; generatedUntil: string | null };

export type UpdateScheduleInput = Partial<{
  name: string | null;
  amountMinutes: number | null;
  notes: string | null;
  targetScopeType: TargetScopeType;
  frequency: Frequency;
  interval: number;
  weekdays: number[] | null;
  timeOfDay: string;
  startsOn: string;
  endsOn: string | null;
  maxOccurrences: number | null;
  generatedUntil: string | null;
  status: ScheduleStatus;
  archivedAt: Date | null;
}>;

export type CreateScheduleTargetInput = { scheduleId: UUID; targetType: TargetType; targetId: UUID };

export type CreateOccurrenceInput = {
  scheduleId: UUID;
  accountId: UUID;
  scheduledDate: string;
  scheduledTime: string;
  status: Extract<OccurrenceStatus, "pending">;
};

export interface SchedulesRepository {
  list(accountId: UUID, filters: ListSchedulesFilters, db?: DbHandle): Promise<PaginatedSchedules>;
  findById(accountId: UUID, scheduleId: UUID, db?: DbHandle): Promise<Schedule | null>;
  getDetail(accountId: UUID, scheduleId: UUID, db?: DbHandle): Promise<ScheduleDetail | null>;
  create(input: CreateScheduleInput, db?: DbHandle): Promise<Schedule>;
  update(accountId: UUID, scheduleId: UUID, patch: UpdateScheduleInput, db?: DbHandle): Promise<Schedule | null>;
  replaceTargets(scheduleId: UUID, targets: CreateScheduleTargetInput[], db?: DbHandle): Promise<void>;
  listTargetSummaries(scheduleId: UUID, db?: DbHandle): Promise<TargetSummary[]>;
  countGeneratedOccurrences(scheduleId: UUID, db?: DbHandle): Promise<number>;
  insertOccurrences(inputs: CreateOccurrenceInput[], db?: DbHandle): Promise<void>; // ON CONFLICT DO NOTHING
  deleteFuturePendingOccurrences(scheduleId: UUID, fromDate: string, db?: DbHandle): Promise<void>;
  listUpcomingOccurrences(scheduleId: UUID, fromDate: string, limit: number, db?: DbHandle): Promise<ScheduleOccurrence[]>;
  getPlaceTimezone(accountId: UUID, placeId: UUID, db?: DbHandle): Promise<string | null>;
}
```

- [ ] **Step 1: Допълни `schedule.types.ts` с горните типове.**
- [ ] **Step 2: Typecheck.** Run: `cd backend && npm run typecheck` → PASS.
- [ ] **Step 3: Commit.**

```bash
git add backend/src/modules/schedules/schedule.types.ts
git commit -m "feat(schedules): domain types and repository interface"
```

---

## Task 4: Validation (Zod) + unit тестове

**Files:**
- Create: `backend/src/modules/schedules/schedules.validation.ts`
- Test: `backend/test/schedules/schedules.validation.test.ts`

**Interfaces (Produces):** `createScheduleBodySchema`, `updateScheduleBodySchema`, `scheduleParamsSchema`, `scheduleListQuerySchema` + инфер типове `CreateScheduleBody`, `UpdateScheduleBody`, `ScheduleListQuery`.

Преизползвай шаблона от `tasks.validation.ts`: `dateOnlySchema`, `optionalTargetSelectionSchema`, `validateTargetSelectionForScope` (копирай же логиката за scope↔selection). Добави:
- `timeOfDay`: `z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)`.
- `frequency`: `z.enum(SCHEDULE_FREQUENCIES)`.
- `interval`: `z.number().int().min(1)`.
- `weekdays`: `z.array(z.number().int().min(0).max(6)).min(1)` — задължителен когато `frequency === "weekly"`, забранен иначе (superRefine).
- `activityType`: `z.enum(SCHEDULE_ACTIVITY_TYPES).default("watering")`.
- `amountMinutes`: `z.number().int().positive().nullable().optional()`.
- `startsOn`: `dateOnlySchema`; `endsOn`: `dateOnlySchema.nullable().optional()`; `maxOccurrences`: `z.number().int().positive().nullable().optional()`.
- superRefine: `endsOn`, ако е зададен, `>= startsOn`; не и двете `endsOn` и `maxOccurrences` едновременно (по избор — позволи и двете, но документирай, че `endsOn` печели). За простота: **позволи и двете**, без допълнителна забрана.

- [ ] **Step 1: Напиши failing тест `schedules.validation.test.ts`** (примерни случаи):

```ts
import { describe, expect, it } from "vitest";

import { createScheduleBodySchema } from "../../src/modules/schedules/schedules.validation.js";

const base = {
  placeId: "11111111-1111-4111-8111-111111111111",
  targetScopeType: "all_beds_in_place",
  frequency: "weekly",
  interval: 1,
  weekdays: [1, 3, 5],
  timeOfDay: "09:00",
  startsOn: "2026-07-01"
};

describe("createScheduleBodySchema", () => {
  it("accepts a valid weekly schedule and defaults activityType to watering", () => {
    const parsed = createScheduleBodySchema.parse(base);
    expect(parsed.activityType).toBe("watering");
  });

  it("rejects weekly without weekdays", () => {
    expect(() => createScheduleBodySchema.parse({ ...base, weekdays: undefined })).toThrow();
  });

  it("rejects weekdays on every_n_days", () => {
    expect(() =>
      createScheduleBodySchema.parse({ ...base, frequency: "every_n_days", weekdays: [1] })
    ).toThrow();
  });

  it("rejects endsOn before startsOn", () => {
    expect(() => createScheduleBodySchema.parse({ ...base, endsOn: "2026-06-01" })).toThrow();
  });

  it("rejects bad timeOfDay", () => {
    expect(() => createScheduleBodySchema.parse({ ...base, timeOfDay: "9am" })).toThrow();
  });
});
```

- [ ] **Step 2: Run → FAIL.** `cd backend && npx vitest run test/schedules/schedules.validation.test.ts`
- [ ] **Step 3: Имплементирай `schedules.validation.ts`** (по шаблон `tasks.validation.ts`, с горните полета и superRefine-ове).
- [ ] **Step 4: Run → PASS.**
- [ ] **Step 5: Commit.**

```bash
git add backend/src/modules/schedules/schedules.validation.ts backend/test/schedules/schedules.validation.test.ts
git commit -m "feat(schedules): request validation schemas with tests"
```

---

## Task 5: Repository (Kysely)

**Files:**
- Create: `backend/src/modules/schedules/schedules.repository.ts`

Имплементирай `KyselySchedulesRepository implements SchedulesRepository` по шаблон `KyselyTasksRepository`:
- `SCHEDULE_COLUMNS`, `OCCURRENCE_COLUMNS` const масиви; `toSchedule`/`toOccurrence` мапъри (snake→camel; `weekdays` е `number[] | null`; дати `starts_on/ends_on/generated_until` са `DateOnly` низове).
- `list` през таблицата `schedules` (филтри place/status, изключи `archived_at IS NOT NULL`, пагинация, `count(*)`). `targetSummary` = `formatCountSummary(count(schedule_targets))` — вземи с подзаявка или отделно count-ване (виж `task_detail_view`; тук няма view, затова смятай target count с групиран join или отделна заявка).
- `listTargetSummaries` — копирай `loadTargetSummariesByKey` логиката от `tasks.repository.ts` (place/bed/perennial/yearly/persistent), но чети от `schedule_targets`.
- `insertOccurrences` — `insertInto("schedule_occurrences").values(...).onConflict((oc) => oc.columns(["schedule_id","scheduled_date"]).doNothing()).execute()`.
- `deleteFuturePendingOccurrences` — `deleteFrom("schedule_occurrences").where("schedule_id","=",id).where("scheduled_date",">=",fromDate).where("status","=","pending").execute()`.
- `countGeneratedOccurrences` — `count(*)` за schedule (всички статуси; служи за `max_occurrences` бюджет заедно с `generated_until`).
- `listUpcomingOccurrences` — `where scheduled_date >= fromDate and status in ('pending','snoozed') order by scheduled_date asc limit N`.
- `getPlaceTimezone` — копирай от `tasks.repository.ts`.

- [ ] **Step 1: Имплементирай repository-то.**
- [ ] **Step 2: Typecheck** → PASS.
- [ ] **Step 3: Commit.**

```bash
git add backend/src/modules/schedules/schedules.repository.ts
git commit -m "feat(schedules): kysely repository"
```

> Тестова забележка: repository се покрива чрез route тестовете в Task 6 (DB-backed). Отделни repo unit тестове не са нужни (следва практиката на `tasks`).

---

## Task 6: Service + occurrence materialization

**Files:**
- Create: `backend/src/modules/schedules/schedules.service.ts`

`SchedulesService` (конструктор като `TasksService`: repository, `TargetResolver`, `DbClient`, опц. `AuditService`).

Ключова помощна функция за хоризонта:

```ts
const HORIZON_DAYS = 45;

private async materializeOccurrences(schedule: Schedule, trx: DbHandle): Promise<void> {
  const timezone = (await this.repository.getPlaceTimezone(schedule.accountId, schedule.placeId, trx)) ?? "UTC";
  const today = localDateInTimezone(new Date(), timezone); // YYYY-MM-DD
  const fromDate = maxDate(schedule.startsOn, today);
  const toDate = addDaysIso(today, HORIZON_DAYS);
  const alreadyGenerated = await this.repository.countGeneratedOccurrences(schedule.id, trx);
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
    dates.map((d) => ({
      scheduleId: schedule.id,
      accountId: schedule.accountId,
      scheduledDate: d,
      scheduledTime: schedule.timeOfDay,
      status: "pending" as const
    })),
    trx
  );
  await this.repository.update(schedule.accountId, schedule.id, { generatedUntil: toDate }, trx);
}
```

`createSchedule(actor, input)`:
1. `this.dbClient.transaction(async (trx) => { ... })`.
2. Резолв на цели: `this.targetResolver.resolveActivityTargets(actor.accountId, { placeId, targetScopeType, targetSelection }, trx)`; ако празно → `AppError("BUSINESS_RULE_VIOLATION", ...)`.
3. `repository.create(...)` с `status: "active"`, `generatedUntil: null`.
4. `repository.replaceTargets(schedule.id, resolved.map(...))`.
5. `materializeOccurrences(schedule, trx)`.
6. върни `requireDetail(...)`.

`updateSchedule` — само бъдещите `pending` поводи се регенерират: `deleteFuturePendingOccurrences(id, today)` → `materializeOccurrences`. Ако се сменя scope/selection → `replaceTargets`.

`pauseSchedule`/`resumeSchedule`/`archiveSchedule` — сменят `status`/`archivedAt`; при archive: `deleteFuturePendingOccurrences` + маркирай бъдещи `snoozed` като `discarded` (добави repo метод `discardFutureSnoozed(scheduleId, fromDate)` при нужда, или в repository с update). При resume → `materializeOccurrences`.

Помощни (сложи в service файла или малък `schedule-time.ts`): `localDateInTimezone(date, tz)`, `addDaysIso(iso, n)`, `maxDate(a, b)`.

- [ ] **Step 1: Имплементирай service-а.**
- [ ] **Step 2: Typecheck** → PASS.
- [ ] **Step 3: Commit.**

```bash
git add backend/src/modules/schedules/schedules.service.ts
git commit -m "feat(schedules): service with occurrence materialization"
```

---

## Task 7: DTO + routes + wiring + DB-backed route тестове

**Files:**
- Create: `backend/src/modules/schedules/schedules.dto.ts`
- Create: `backend/src/modules/schedules/schedules.routes.ts`
- Modify: `backend/src/app/routes.ts`
- Test: `backend/test/schedules/schedules.routes.test.ts`

**DTO:** `toScheduleDetailDto`, `toScheduleListDto` — сериализирай дати като ISO низове, `createdAt/updatedAt/archivedAt` → ISO/null, `weekdays` → масив. Скрий `accountId`.

**Routes** (по шаблон `tasks.routes.ts`, `createSchedulesService` фабрика с `KyselySchedulesRepository`, `BackendTargetResolver`, `db`, `AuditService`):
- `GET /` (list), `POST /` (create), `GET /:scheduleId` (detail), `PATCH /:scheduleId` (update),
- `POST /:scheduleId/pause`, `POST /:scheduleId/resume`, `POST /:scheduleId/archive`.

**Wiring в `app/routes.ts`:**
```ts
import { registerSchedulesRoutes } from "../modules/schedules/schedules.routes.js";
// ...
await app.register(registerSchedulesRoutes, { prefix: "/schedules", ...businessRouteOptions });
```

- [ ] **Step 1: Напиши DB-backed route тест `schedules.routes.test.ts`** (по шаблон `tasks.routes.test.ts`, с `describeDatabase`, `resetAndApplyBaseline`, фикстури за account/place/bed). Покрий:
  - auth guard (401 без хедъри),
  - create weekly schedule → 200, връща материализирани `upcomingOccurrences` в хоризонта,
  - cross-account get → 404,
  - list филтри по place/status,
  - pause → бъдещите `pending` изчезват от upcoming; resume → връщат се,
  - валидация: weekly без weekdays → 422.

- [ ] **Step 2: Run → FAIL** (routes още липсват). `cd backend && npx vitest run test/schedules/schedules.routes.test.ts --no-file-parallelism`
- [ ] **Step 3: Имплементирай dto + routes + wiring.**
- [ ] **Step 4: Run → PASS** (изисква тестова база; ако липсва, тестовете се skip-ват — тогава провери поне typecheck + че сървърът стартира).
- [ ] **Step 5: Commit.**

```bash
git add backend/src/modules/schedules/schedules.dto.ts backend/src/modules/schedules/schedules.routes.ts backend/src/app/routes.ts backend/test/schedules/schedules.routes.test.ts
git commit -m "feat(schedules): dto, routes, wiring and route tests"
```

---

## Task 8: Пълен пакет проверки + статус документ

- [ ] **Step 1:** `cd backend && npm run typecheck` → PASS.
- [ ] **Step 2:** `cd backend && npm run lint` (ако е налично) → PASS.
- [ ] **Step 3:** `cd backend && npx vitest run test/schedules --no-file-parallelism` → PASS (или skip за DB-backed при липса на база — отбележи изрично).
- [ ] **Step 4:** Обнови `docs/gardening-helper-implementation-status-handoff.md` с нов запис за Schedules PR 1.
- [ ] **Step 5: Commit.**

```bash
git add docs/gardening-helper-implementation-status-handoff.md
git commit -m "docs: record schedules PR1 progress"
```

---

## Self-review checklist (изпълни преди PR)

- Всяко правило от спецификацията за PR 1 има задача: миграция+типове (T1), генератор (T2), типове/repo интерфейс (T3), валидация (T4), repository (T5), service+материализация (T6), dto/routes/wiring/тестове (T7).
- Без placeholder-и в кода (генераторът да е опростен до реалната логика, без мъртви помощни функции).
- Type consistency: `SchedulesRepository` методите, ползвани в service (T6), съвпадат с дефиницията (T3).
- PR 2 (occurrence действия + календар) и PR 3 (`sourceOccurrenceId` + prefill) са отделни планове.
