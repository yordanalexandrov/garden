import type {
  CalendarActivityItem,
  CalendarFeed,
  CalendarProblemItem,
  CalendarQuarantinePeriodItem,
  CalendarScheduleOccurrenceItem,
  CalendarTaskItem,
  CalendarWeatherEventItem
} from "./calendar.types.js";

export function toCalendarFeedDto(feed: CalendarFeed): CalendarFeedDto {
  return {
    activities: feed.activities.map(toCalendarActivityDto),
    tasks: feed.tasks.map(toCalendarTaskDto),
    quarantinePeriods: feed.quarantinePeriods.map(toCalendarQuarantinePeriodDto),
    weatherEvents: feed.weatherEvents.map(toCalendarWeatherEventDto),
    problemDates: feed.problemDates,
    problems: feed.problems.map((p) => ({ ...p })),
    scheduleOccurrences: feed.scheduleOccurrences.map((o) => ({ ...o }))
  };
}

function toCalendarActivityDto(item: CalendarActivityItem): CalendarActivityDto {
  return {
    id: item.id,
    type: item.type,
    activityType: item.activityType,
    dateTime: item.dateTime.toISOString(),
    title: item.title,
    placeId: item.placeId,
    targetSummary: item.targetSummary
  };
}

function toCalendarTaskDto(item: CalendarTaskItem): CalendarTaskDto {
  return { ...item };
}

function toCalendarQuarantinePeriodDto(item: CalendarQuarantinePeriodItem): CalendarQuarantinePeriodDto {
  return { ...item };
}

function toCalendarWeatherEventDto(item: CalendarWeatherEventItem): CalendarWeatherEventDto {
  return { ...item };
}

type CalendarActivityDto = Omit<CalendarActivityItem, "dateTime"> & {
  dateTime: string;
};

type CalendarTaskDto = CalendarTaskItem;
type CalendarQuarantinePeriodDto = CalendarQuarantinePeriodItem;
type CalendarWeatherEventDto = CalendarWeatherEventItem;
type CalendarProblemDto = CalendarProblemItem;
type CalendarScheduleOccurrenceDto = CalendarScheduleOccurrenceItem;

type CalendarFeedDto = {
  activities: CalendarActivityDto[];
  tasks: CalendarTaskDto[];
  quarantinePeriods: CalendarQuarantinePeriodDto[];
  weatherEvents: CalendarWeatherEventDto[];
  problemDates: string[];
  problems: CalendarProblemDto[];
  scheduleOccurrences: CalendarScheduleOccurrenceDto[];
};
