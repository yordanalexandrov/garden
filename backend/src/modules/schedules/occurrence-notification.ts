import type { PushNotificationMessage } from "../../integrations/push/push.types.js";
import type { UUID } from "../auth/auth.types.js";
import { localTimeToUtcDate } from "./schedule-time.js";

export type OccurrenceNotificationCandidate = {
  id: UUID;
  accountId: UUID;
  scheduleId: UUID;
  scheduledDate: string; // YYYY-MM-DD
  scheduledTime: string; // HH:MM or HH:MM:SS
  snoozedUntil: Date | null;
  notifiedAt: Date | null;
  timezone: string | null;
  scheduleName: string | null;
  targetSummary: string;
};

/**
 * The instant an occurrence should notify: the snooze target if snoozed,
 * otherwise the scheduled time interpreted in the place timezone (UTC fallback).
 */
export function occurrenceDueAt(candidate: OccurrenceNotificationCandidate): Date {
  if (candidate.snoozedUntil !== null) {
    return candidate.snoozedUntil;
  }

  return localTimeToUtcDate(candidate.scheduledDate, toSeconds(candidate.scheduledTime), candidate.timezone ?? "UTC");
}

/**
 * Due when the notify instant has passed and we have not already notified for
 * this wave. Re-notifies after a snooze because `snoozedUntil` (the new due
 * instant) is later than the previous `notifiedAt`.
 */
export function isOccurrenceDue(candidate: OccurrenceNotificationCandidate, now: Date): boolean {
  const dueAt = occurrenceDueAt(candidate);

  if (dueAt.getTime() > now.getTime()) {
    return false;
  }

  return candidate.notifiedAt === null || candidate.notifiedAt.getTime() < dueAt.getTime();
}

export function buildOccurrenceNotification(candidate: OccurrenceNotificationCandidate): PushNotificationMessage {
  const time = candidate.scheduledTime.slice(0, 5);
  const label = candidate.scheduleName ?? candidate.targetSummary;

  return {
    notification: {
      title: "Поливане",
      body: `${label} — ${time}`,
      tag: `schedule-occurrence:${candidate.id}`,
      data: {
        type: "schedule_occurrence",
        occurrenceId: candidate.id,
        scheduleId: candidate.scheduleId,
        url: "/calendar",
        // Angular NGSW navigates the app on click via this config.
        onActionClick: {
          default: { operation: "navigateLastFocusedOrOpen", url: "/calendar" }
        }
      }
    }
  };
}

function toSeconds(time: string): string {
  return time.length === 5 ? `${time}:00` : time;
}
