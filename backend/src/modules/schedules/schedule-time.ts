import type { SnoozeType } from "./schedule.types.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const HALF_DAY_TIME = "13:00:00";

export type ComputeSnoozedUntilInput = {
  type: SnoozeType;
  scheduledDate: string; // YYYY-MM-DD
  timeOfDay: string; // HH:MM or HH:MM:SS
  timezone: string | null;
};

/**
 * Half-day snooze re-surfaces the occurrence at 13:00 on the same day; one-day
 * snooze moves it to the schedule's time on the next day. Both are computed in
 * the place timezone (UTC fallback), DST-safe via Intl offsets.
 */
export function computeSnoozedUntil(input: ComputeSnoozedUntilInput): Date {
  const timezone = input.timezone ?? "UTC";

  if (input.type === "half_day") {
    return localTimeToUtcDate(input.scheduledDate, HALF_DAY_TIME, timezone);
  }

  return localTimeToUtcDate(addDaysIso(input.scheduledDate, 1), toSeconds(input.timeOfDay), timezone);
}

export function localDateInTimezone(instant: Date, timezone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(instant);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return `${values.get("year")}-${values.get("month")}-${values.get("day")}`;
}

export function addDaysIso(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  return new Date(value.getTime() + days * DAY_MS).toISOString().slice(0, 10);
}

export function maxIso(a: string, b: string): string {
  return a >= b ? a : b;
}

function toSeconds(time: string): string {
  return time.length === 5 ? `${time}:00` : time;
}

export function localTimeToUtcDate(date: string, time: string, timezone: string): Date {
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute, second] = time.split(":").map(Number);

  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined ||
    second === undefined
  ) {
    throw new Error("Invalid local date/time");
  }

  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  const offset = timezoneOffsetMilliseconds(new Date(utcGuess), timezone);
  return new Date(utcGuess - offset);
}

function timezoneOffsetMilliseconds(date: Date, timezone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return (
    Date.UTC(
      Number(values.get("year")),
      Number(values.get("month")) - 1,
      Number(values.get("day")),
      Number(values.get("hour")),
      Number(values.get("minute")),
      Number(values.get("second"))
    ) - date.getTime()
  );
}
