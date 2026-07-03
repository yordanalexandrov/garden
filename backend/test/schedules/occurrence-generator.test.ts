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

  it("returns empty when max_occurrences already exhausted", () => {
    const dates = generateOccurrenceDates({
      frequency: "every_n_days",
      interval: 1,
      startsOn: "2026-07-01",
      maxOccurrences: 2,
      alreadyGenerated: 2,
      fromDate: "2026-07-03",
      toDate: "2026-07-31"
    });
    expect(dates).toEqual([]);
  });
});
