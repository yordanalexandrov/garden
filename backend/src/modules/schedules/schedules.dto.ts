import type {
  PaginatedSchedules,
  Schedule,
  ScheduleDetail,
  ScheduleListItem,
  ScheduleOccurrence,
  ScheduleOccurrenceDetail
} from "./schedule.types.js";

export function toScheduleListDto(schedules: PaginatedSchedules): ScheduleListDto {
  return {
    items: schedules.items.map(toScheduleListItemDto),
    page: schedules.page,
    pageSize: schedules.pageSize,
    total: schedules.total
  };
}

export function toScheduleDetailDto(schedule: ScheduleDetail): ScheduleDetailDto {
  return {
    ...toScheduleBaseDto(schedule),
    targets: schedule.targets,
    upcomingOccurrences: schedule.upcomingOccurrences.map(toOccurrenceDto)
  };
}

export function toScheduleMutationDto(schedule: ScheduleDetail): ScheduleDetailDto {
  return toScheduleDetailDto(schedule);
}

export function toScheduleOccurrenceDetailDto(detail: ScheduleOccurrenceDetail): ScheduleOccurrenceDetailDto {
  return {
    ...toOccurrenceDto(detail),
    placeId: detail.placeId,
    activityType: detail.activityType,
    amountMinutes: detail.amountMinutes,
    notes: detail.notes,
    targetScopeType: detail.targetScopeType,
    targets: detail.targets
  };
}

export function toOccurrenceDto(occurrence: ScheduleOccurrence): ScheduleOccurrenceDto {
  return {
    id: occurrence.id,
    scheduleId: occurrence.scheduleId,
    scheduledDate: occurrence.scheduledDate,
    scheduledTime: occurrence.scheduledTime,
    status: occurrence.status,
    snoozedUntil: occurrence.snoozedUntil?.toISOString() ?? null,
    snoozeType: occurrence.snoozeType,
    activityId: occurrence.activityId
  };
}

function toScheduleBaseDto(schedule: Schedule): ScheduleBaseDto {
  return {
    id: schedule.id,
    placeId: schedule.placeId,
    activityType: schedule.activityType,
    name: schedule.name,
    amountMinutes: schedule.amountMinutes,
    notes: schedule.notes,
    targetScopeType: schedule.targetScopeType,
    frequency: schedule.frequency,
    interval: schedule.interval,
    weekdays: schedule.weekdays,
    timeOfDay: schedule.timeOfDay,
    startsOn: schedule.startsOn,
    endsOn: schedule.endsOn,
    maxOccurrences: schedule.maxOccurrences,
    status: schedule.status,
    archivedAt: schedule.archivedAt?.toISOString() ?? null,
    createdAt: schedule.createdAt.toISOString(),
    updatedAt: schedule.updatedAt.toISOString()
  };
}

function toScheduleListItemDto(item: ScheduleListItem): ScheduleListItemDto {
  return {
    id: item.id,
    placeId: item.placeId,
    activityType: item.activityType,
    name: item.name,
    targetScopeType: item.targetScopeType,
    targetSummary: item.targetSummary,
    frequency: item.frequency,
    interval: item.interval,
    status: item.status,
    startsOn: item.startsOn,
    endsOn: item.endsOn
  };
}

type ScheduleListItemDto = ScheduleListItem;

type ScheduleListDto = {
  items: ScheduleListItemDto[];
  page: number;
  pageSize: number;
  total: number;
};

type ScheduleOccurrenceDto = {
  id: string;
  scheduleId: string;
  scheduledDate: string;
  scheduledTime: string;
  status: string;
  snoozedUntil: string | null;
  snoozeType: string | null;
  activityId: string | null;
};

type ScheduleBaseDto = {
  id: string;
  placeId: string;
  activityType: string;
  name: string | null;
  amountMinutes: number | null;
  notes: string | null;
  targetScopeType: string;
  frequency: string;
  interval: number;
  weekdays: number[] | null;
  timeOfDay: string;
  startsOn: string;
  endsOn: string | null;
  maxOccurrences: number | null;
  status: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type ScheduleDetailDto = ScheduleBaseDto & {
  targets: ScheduleDetail["targets"];
  upcomingOccurrences: ScheduleOccurrenceDto[];
};

type ScheduleOccurrenceDetailDto = ScheduleOccurrenceDto & {
  placeId: string;
  activityType: string;
  amountMinutes: number | null;
  notes: string | null;
  targetScopeType: string;
  targets: ScheduleDetail["targets"];
};
