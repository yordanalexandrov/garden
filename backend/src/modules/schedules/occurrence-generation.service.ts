import type { CreateOccurrenceInput } from "./schedule.types.js";
import { generateOccurrenceDates } from "./occurrence-generator.js";
import type {
  OccurrenceGenerationRepository,
  ScheduleGenerationCandidate
} from "./occurrence-generation.repository.js";
import { SCHEDULE_HORIZON_DAYS } from "./schedules.service.js";
import { addDaysIso, localDateInTimezone, maxIso } from "./schedule-time.js";

export type OccurrenceGenerationResult = {
  processed: number;
  schedulesExtended: number;
  occurrencesCreated: number;
};

export type OccurrenceGenerationLogger = {
  info(obj: Record<string, unknown>, msg?: string): void;
  warn(obj: Record<string, unknown>, msg?: string): void;
  error(obj: Record<string, unknown>, msg?: string): void;
};

export type OccurrenceGenerationOptions = {
  batchSize?: number;
  horizonDays?: number;
  logger?: OccurrenceGenerationLogger;
};

const DEFAULT_BATCH_SIZE = 200;

/**
 * Backend-owned rolling materialization of schedule occurrences.
 *
 * Domain rule 31.2/31.7: an active schedule materializes occurrences over a
 * *rolling* horizon. Create/update/resume seed the first window synchronously,
 * but without this worker pass the horizon would freeze at the seeded date and
 * a recurring ("periodic") schedule would silently stop producing occurrences —
 * and therefore stop producing notifications — once the initial window elapsed.
 *
 * Each pass extends every active, non-archived schedule whose horizon lags the
 * target (today + horizon) in its place timezone. Generation is idempotent
 * (`INSERT ... ON CONFLICT DO NOTHING`) and bounded by `ends_on` /
 * `max_occurrences`. It never touches occurrence status and never creates
 * activities.
 */
export class OccurrenceGenerationService {
  private readonly batchSize: number;
  private readonly horizonDays: number;
  private readonly logger: OccurrenceGenerationLogger | undefined;

  constructor(
    private readonly repository: OccurrenceGenerationRepository,
    options: OccurrenceGenerationOptions = {}
  ) {
    this.batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    this.horizonDays = options.horizonDays ?? SCHEDULE_HORIZON_DAYS;
    this.logger = options.logger;
  }

  async generateDueHorizon(now: Date = new Date()): Promise<OccurrenceGenerationResult> {
    // Coarse cutoff in UTC; per-schedule timezone differences are under a day, so
    // any schedule whose horizon actually lags is captured and refined below.
    const cutoff = addDaysIso(localDateInTimezone(now, "UTC"), this.horizonDays);
    const candidates = await this.repository.listSchedulesNeedingGeneration(cutoff, this.batchSize);

    const result: OccurrenceGenerationResult = { processed: 0, schedulesExtended: 0, occurrencesCreated: 0 };

    for (const candidate of candidates) {
      result.processed += 1;

      try {
        const created = await this.extendSchedule(candidate, now);

        if (created !== null) {
          result.schedulesExtended += 1;
          result.occurrencesCreated += created;
        }
      } catch (error) {
        this.logger?.error({ scheduleId: candidate.id, err: error }, "Occurrence horizon generation failed");
      }
    }

    return result;
  }

  /**
   * Returns the number of occurrences inserted (0 when the window produced no new
   * dates but the horizon still advanced), or `null` when the schedule already
   * covered the target horizon and was skipped.
   */
  private async extendSchedule(candidate: ScheduleGenerationCandidate, now: Date): Promise<number | null> {
    const timezone = candidate.timezone ?? "UTC";
    const today = localDateInTimezone(now, timezone);
    const targetHorizon = addDaysIso(today, this.horizonDays);

    if (candidate.generatedUntil !== null && candidate.generatedUntil >= targetHorizon) {
      return null;
    }

    // Start strictly after the already-generated horizon so existing dates are
    // never re-emitted; re-emitting them would consume the `max_occurrences`
    // budget without inserting anything new. Never backfill the past.
    const lowerBounds = [candidate.startsOn, today];
    if (candidate.generatedUntil !== null) {
      lowerBounds.push(addDaysIso(candidate.generatedUntil, 1));
    }
    const fromDate = lowerBounds.reduce(maxIso);

    const dates = generateOccurrenceDates({
      frequency: candidate.frequency,
      interval: candidate.interval,
      weekdays: candidate.weekdays,
      startsOn: candidate.startsOn,
      endsOn: candidate.endsOn,
      maxOccurrences: candidate.maxOccurrences,
      alreadyGenerated: candidate.alreadyGenerated,
      fromDate,
      toDate: targetHorizon
    });

    const occurrences: CreateOccurrenceInput[] = dates.map((scheduledDate) => ({
      scheduleId: candidate.id,
      accountId: candidate.accountId,
      scheduledDate,
      scheduledTime: candidate.timeOfDay,
      status: "pending"
    }));

    await this.repository.insertOccurrences(occurrences);
    await this.repository.updateGeneratedUntil(candidate.id, targetHorizon);

    return occurrences.length;
  }
}
