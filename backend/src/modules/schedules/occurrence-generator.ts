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

/**
 * Expands a recurrence rule into concrete ISO dates within [fromDate, toDate].
 *
 * Occurrences strictly before `fromDate` are assumed to be already materialized
 * and are reflected via `alreadyGenerated`; the `max_occurrences` budget is
 * therefore `maxOccurrences - alreadyGenerated`. All arithmetic is in UTC on
 * date-only values, so it is timezone- and DST-agnostic.
 */
export function generateOccurrenceDates(input: GenerateDatesInput): string[] {
  const start = toUtc(input.startsOn);
  const windowStart = maxDate(start, toUtc(input.fromDate));
  const windowEnd = input.endsOn ? minDate(toUtc(input.endsOn), toUtc(input.toDate)) : toUtc(input.toDate);

  if (windowEnd < windowStart) {
    return [];
  }

  const budget =
    input.maxOccurrences == null ? Infinity : Math.max(0, input.maxOccurrences - (input.alreadyGenerated ?? 0));

  if (budget <= 0) {
    return [];
  }

  const dates: string[] = [];
  for (let cursor = windowStart; cursor <= windowEnd; cursor = addDays(cursor, 1)) {
    if (matchesRule(input, start, cursor)) {
      dates.push(toIso(cursor));
      if (dates.length >= budget) {
        break;
      }
    }
  }

  return dates;
}

function matchesRule(input: GenerateDatesInput, start: Date, date: Date): boolean {
  const dayDiff = Math.round((date.getTime() - start.getTime()) / DAY_MS);

  if (input.frequency === "every_n_days") {
    return dayDiff % input.interval === 0;
  }

  const weekdays = input.weekdays ?? [];
  if (!weekdays.includes(date.getUTCDay())) {
    return false;
  }

  return weekIndex(start, date) % input.interval === 0;
}

// Number of whole weeks between the (Sunday-based) week of `start` and of `date`.
function weekIndex(start: Date, date: Date): number {
  const startWeek = startOfWeek(start).getTime();
  const dateWeek = startOfWeek(date).getTime();
  return Math.round((dateWeek - startWeek) / (7 * DAY_MS));
}

function startOfWeek(date: Date): Date {
  return addDays(date, -date.getUTCDay());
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

function maxDate(a: Date, b: Date): Date {
  return a >= b ? a : b;
}

function minDate(a: Date, b: Date): Date {
  return a <= b ? a : b;
}
