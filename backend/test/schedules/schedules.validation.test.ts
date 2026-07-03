import { describe, expect, it } from "vitest";

import { createScheduleBodySchema, updateScheduleBodySchema } from "../../src/modules/schedules/schedules.validation.js";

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

  it("accepts every_n_days without weekdays", () => {
    const parsed = createScheduleBodySchema.parse({ ...base, frequency: "every_n_days", weekdays: undefined, interval: 2 });
    expect(parsed.frequency).toBe("every_n_days");
  });

  it("rejects weekly without weekdays", () => {
    expect(() => createScheduleBodySchema.parse({ ...base, weekdays: undefined })).toThrow();
  });

  it("rejects weekdays on every_n_days", () => {
    expect(() => createScheduleBodySchema.parse({ ...base, frequency: "every_n_days", weekdays: [1] })).toThrow();
  });

  it("rejects out-of-range weekday", () => {
    expect(() => createScheduleBodySchema.parse({ ...base, weekdays: [1, 7] })).toThrow();
  });

  it("rejects endsOn before startsOn", () => {
    expect(() => createScheduleBodySchema.parse({ ...base, endsOn: "2026-06-01" })).toThrow();
  });

  it("rejects bad timeOfDay", () => {
    expect(() => createScheduleBodySchema.parse({ ...base, timeOfDay: "9am" })).toThrow();
  });

  it("rejects selection field that does not match scope", () => {
    expect(() =>
      createScheduleBodySchema.parse({ ...base, targetScopeType: "selected_beds", targetSelection: { perennialIds: [base.placeId] } })
    ).toThrow();
  });

  it("rejects interval below 1", () => {
    expect(() => createScheduleBodySchema.parse({ ...base, interval: 0 })).toThrow();
  });
});

describe("updateScheduleBodySchema", () => {
  it("requires at least one field", () => {
    expect(() => updateScheduleBodySchema.parse({})).toThrow();
  });

  it("accepts a partial update", () => {
    const parsed = updateScheduleBodySchema.parse({ name: "Tomatoes" });
    expect(parsed.name).toBe("Tomatoes");
  });
});
