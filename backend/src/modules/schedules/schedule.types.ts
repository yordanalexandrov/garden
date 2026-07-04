import type { DbHandle } from "../../db/transaction.js";
import type { UUID } from "../auth/auth.types.js";
import type { TargetScopeType, TargetSelection, TargetSummary, TargetType } from "../targets/target-resolver.types.js";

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

export type UpdateScheduleRequest = {
  name?: string | null;
  amountMinutes?: number | null;
  notes?: string | null;
  targetScopeType?: TargetScopeType;
  targetSelection?: TargetSelection;
  frequency?: Frequency;
  interval?: number;
  weekdays?: number[] | null;
  timeOfDay?: string;
  startsOn?: string;
  endsOn?: string | null;
  maxOccurrences?: number | null;
};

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

export type CreateScheduleInput = {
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
  timeOfDay: string;
  startsOn: string;
  endsOn: string | null;
  maxOccurrences: number | null;
  generatedUntil: string | null;
  status: ScheduleStatus;
};

export type UpdateScheduleInput = {
  name?: string | null;
  amountMinutes?: number | null;
  notes?: string | null;
  targetScopeType?: TargetScopeType;
  frequency?: Frequency;
  interval?: number;
  weekdays?: number[] | null;
  timeOfDay?: string;
  startsOn?: string;
  endsOn?: string | null;
  maxOccurrences?: number | null;
  generatedUntil?: string | null;
  status?: ScheduleStatus;
  archivedAt?: Date | null;
};

export type ScheduleOccurrenceDetail = ScheduleOccurrence & {
  placeId: UUID;
  activityType: ScheduleActivityType;
  amountMinutes: number | null;
  notes: string | null;
  targetScopeType: TargetScopeType;
  targets: TargetSummary[];
};

export type ScheduleOccurrenceCalendarItem = {
  id: UUID;
  scheduleId: UUID;
  placeId: UUID;
  activityType: ScheduleActivityType;
  scheduledDate: string;
  scheduledTime: string;
  status: OccurrenceStatus;
  amountMinutes: number | null;
  targetScopeType: TargetScopeType;
  targetSummary: string;
};

export type OccurrenceStatusPatch = {
  status: OccurrenceStatus;
  snoozedUntil?: Date | null;
  snoozeType?: SnoozeType | null;
  activityId?: UUID | null;
};

export type CreateScheduleTargetInput = {
  scheduleId: UUID;
  targetType: TargetType;
  targetId: UUID;
};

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
  insertOccurrences(inputs: CreateOccurrenceInput[], db?: DbHandle): Promise<void>;
  deleteFuturePendingOccurrences(scheduleId: UUID, fromDate: string, db?: DbHandle): Promise<void>;
  discardFutureOpenOccurrences(scheduleId: UUID, fromDate: string, db?: DbHandle): Promise<void>;
  listUpcomingOccurrences(scheduleId: UUID, fromDate: string, limit: number, db?: DbHandle): Promise<ScheduleOccurrence[]>;
  getPlaceTimezone(accountId: UUID, placeId: UUID, db?: DbHandle): Promise<string | null>;
  findOccurrenceById(accountId: UUID, occurrenceId: UUID, db?: DbHandle): Promise<ScheduleOccurrence | null>;
  updateOccurrenceStatus(
    accountId: UUID,
    occurrenceId: UUID,
    allowedStatuses: OccurrenceStatus[],
    patch: OccurrenceStatusPatch,
    db?: DbHandle
  ): Promise<ScheduleOccurrence | null>;
  occurrenceExistsForDate(scheduleId: UUID, scheduledDate: string, statuses: OccurrenceStatus[], db?: DbHandle): Promise<boolean>;
  listOccurrencesInRange(
    accountId: UUID,
    from: string,
    to: string,
    placeId: UUID | undefined,
    db?: DbHandle
  ): Promise<ScheduleOccurrenceCalendarItem[]>;
}
