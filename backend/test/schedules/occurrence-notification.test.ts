import { describe, expect, it } from "vitest";

import {
  buildOccurrenceNotification,
  isOccurrenceDue,
  occurrenceDueAt,
  type OccurrenceNotificationCandidate
} from "../../src/modules/schedules/occurrence-notification.js";

function candidate(overrides: Partial<OccurrenceNotificationCandidate> = {}): OccurrenceNotificationCandidate {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    accountId: "22222222-2222-4222-8222-222222222222",
    scheduleId: "33333333-3333-4333-8333-333333333333",
    scheduledDate: "2026-07-06",
    scheduledTime: "07:30",
    snoozedUntil: null,
    notifiedAt: null,
    timezone: "Europe/Sofia",
    scheduleName: null,
    targetSummary: "2 targets",
    ...overrides
  };
}

describe("occurrenceDueAt", () => {
  it("uses the scheduled time in the place timezone when not snoozed", () => {
    // 07:30 Europe/Sofia (UTC+3 in July) => 04:30Z
    expect(occurrenceDueAt(candidate()).toISOString()).toBe("2026-07-06T04:30:00.000Z");
  });

  it("uses snoozedUntil when snoozed", () => {
    const snoozedUntil = new Date("2026-07-06T10:00:00.000Z");
    expect(occurrenceDueAt(candidate({ snoozedUntil })).toISOString()).toBe("2026-07-06T10:00:00.000Z");
  });
});

describe("isOccurrenceDue", () => {
  it("is not due before the scheduled time", () => {
    expect(isOccurrenceDue(candidate(), new Date("2026-07-06T04:29:00.000Z"))).toBe(false);
  });

  it("is due at/after the scheduled time when never notified", () => {
    expect(isOccurrenceDue(candidate(), new Date("2026-07-06T04:30:00.000Z"))).toBe(true);
  });

  it("is not due again once notified for the same wave", () => {
    const notifiedAt = new Date("2026-07-06T04:30:00.000Z");
    expect(isOccurrenceDue(candidate({ notifiedAt }), new Date("2026-07-06T05:00:00.000Z"))).toBe(false);
  });

  it("re-notifies after a snooze pushes the due instant past the last notification", () => {
    const notifiedAt = new Date("2026-07-06T04:30:00.000Z");
    const snoozedUntil = new Date("2026-07-06T10:00:00.000Z");
    expect(isOccurrenceDue(candidate({ notifiedAt, snoozedUntil }), new Date("2026-07-06T10:01:00.000Z"))).toBe(true);
  });
});

describe("buildOccurrenceNotification", () => {
  it("builds an NGSW notification with a calendar deep link", () => {
    const message = buildOccurrenceNotification(candidate({ scheduleName: "Домати" }));
    expect(message.notification.title).toBe("Поливане");
    expect(message.notification.body).toBe("Домати — 07:30");
    expect(message.notification.data).toMatchObject({
      type: "schedule_occurrence",
      occurrenceId: candidate().id,
      onActionClick: { default: { operation: "navigateLastFocusedOrOpen", url: "/calendar" } }
    });
  });
});
