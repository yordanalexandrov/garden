import { describe, expect, it } from "vitest";

import { addDaysIso, computeSnoozedUntil, localDateInTimezone } from "../../src/modules/schedules/schedule-time.js";

describe("computeSnoozedUntil", () => {
  it("half_day snoozes to 13:00 on the same day in the place timezone", () => {
    const result = computeSnoozedUntil({
      type: "half_day",
      scheduledDate: "2026-07-06",
      timeOfDay: "07:30",
      timezone: "Europe/Sofia"
    });
    // 13:00 Europe/Sofia (UTC+3 in July) => 10:00Z
    expect(result.toISOString()).toBe("2026-07-06T10:00:00.000Z");
  });

  it("one_day snoozes to the schedule time on the next day in the place timezone", () => {
    const result = computeSnoozedUntil({
      type: "one_day",
      scheduledDate: "2026-07-06",
      timeOfDay: "07:30",
      timezone: "Europe/Sofia"
    });
    // 07:30 Europe/Sofia next day => 04:30Z
    expect(result.toISOString()).toBe("2026-07-07T04:30:00.000Z");
  });

  it("falls back to UTC when timezone is null", () => {
    const result = computeSnoozedUntil({
      type: "half_day",
      scheduledDate: "2026-07-06",
      timeOfDay: "07:30",
      timezone: null
    });
    expect(result.toISOString()).toBe("2026-07-06T13:00:00.000Z");
  });
});

describe("localDateInTimezone / addDaysIso", () => {
  it("computes the local calendar date in a timezone", () => {
    // 2026-07-06T23:30Z is already 2026-07-07 in Sofia (UTC+3)
    expect(localDateInTimezone(new Date("2026-07-06T23:30:00.000Z"), "Europe/Sofia")).toBe("2026-07-07");
    expect(localDateInTimezone(new Date("2026-07-06T23:30:00.000Z"), "UTC")).toBe("2026-07-06");
  });

  it("adds days to an ISO date string", () => {
    expect(addDaysIso("2026-07-06", 1)).toBe("2026-07-07");
    expect(addDaysIso("2026-07-31", 1)).toBe("2026-08-01");
    expect(addDaysIso("2026-07-06", 45)).toBe("2026-08-20");
  });
});
