import { ApiListData } from '../../core/api/api.types';
import { TargetScopeType, TargetSelection, TargetSummary } from '../activities/activities.models';
import { PagedFilter } from '../garden-structure-api.types';

export const SCHEDULE_ACTIVITY_TYPES = ['watering'] as const;
export const SCHEDULE_FREQUENCIES = ['every_n_days', 'weekly'] as const;
export const SCHEDULE_STATUSES = ['active', 'paused'] as const;
export const OCCURRENCE_STATUSES = [
  'pending',
  'snoozed',
  'done',
  'skipped',
  'discarded',
  'missed',
] as const;
export const SNOOZE_TYPES = ['half_day', 'one_day'] as const;

export type ScheduleActivityType = (typeof SCHEDULE_ACTIVITY_TYPES)[number];
export type Frequency = (typeof SCHEDULE_FREQUENCIES)[number];
export type ScheduleStatus = (typeof SCHEDULE_STATUSES)[number];
export type OccurrenceStatus = (typeof OCCURRENCE_STATUSES)[number];
export type SnoozeType = (typeof SNOOZE_TYPES)[number];

export interface ScheduleListItem {
  readonly id: string;
  readonly placeId: string;
  readonly activityType: ScheduleActivityType;
  readonly name: string | null;
  readonly targetScopeType: TargetScopeType;
  readonly targetSummary: string;
  readonly frequency: Frequency;
  readonly interval: number;
  readonly status: ScheduleStatus;
  readonly startsOn: string;
  readonly endsOn: string | null;
}

export interface ScheduleOccurrence {
  readonly id: string;
  readonly scheduleId: string;
  readonly scheduledDate: string;
  readonly scheduledTime: string;
  readonly status: OccurrenceStatus;
  readonly snoozedUntil: string | null;
  readonly snoozeType: SnoozeType | null;
  readonly activityId: string | null;
}

export interface ScheduleDetail {
  readonly id: string;
  readonly placeId: string;
  readonly activityType: ScheduleActivityType;
  readonly name: string | null;
  readonly amountMinutes: number | null;
  readonly notes: string | null;
  readonly targetScopeType: TargetScopeType;
  readonly frequency: Frequency;
  readonly interval: number;
  readonly weekdays: readonly number[] | null;
  readonly timeOfDay: string;
  readonly startsOn: string;
  readonly endsOn: string | null;
  readonly maxOccurrences: number | null;
  readonly status: ScheduleStatus;
  readonly archivedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly targets: readonly TargetSummary[];
  readonly upcomingOccurrences: readonly ScheduleOccurrence[];
}

export interface ScheduleOccurrenceDetail extends ScheduleOccurrence {
  readonly placeId: string;
  readonly activityType: ScheduleActivityType;
  readonly amountMinutes: number | null;
  readonly notes: string | null;
  readonly targetScopeType: TargetScopeType;
  readonly targets: readonly TargetSummary[];
}

export interface ListSchedulesFilters extends PagedFilter {
  readonly placeId?: string;
  readonly status?: ScheduleStatus;
}

export interface CreateScheduleRequest {
  readonly placeId: string;
  readonly activityType: ScheduleActivityType;
  readonly name?: string | null;
  readonly amountMinutes?: number | null;
  readonly notes?: string | null;
  readonly targetScopeType: TargetScopeType;
  readonly targetSelection?: TargetSelection;
  readonly frequency: Frequency;
  readonly interval: number;
  readonly weekdays?: readonly number[] | null;
  readonly timeOfDay: string;
  readonly startsOn: string;
  readonly endsOn?: string | null;
  readonly maxOccurrences?: number | null;
}

export type SchedulesPage = ApiListData<ScheduleListItem>;
