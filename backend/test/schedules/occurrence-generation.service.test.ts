import { describe, expect, it } from "vitest";

import type { UUID } from "../../src/modules/auth/auth.types.js";
import type { CreateOccurrenceInput } from "../../src/modules/schedules/schedule.types.js";
import type {
  OccurrenceGenerationRepository,
  ScheduleGenerationCandidate
} from "../../src/modules/schedules/occurrence-generation.repository.js";
import { OccurrenceGenerationService } from "../../src/modules/schedules/occurrence-generation.service.js";

const ACCOUNT_A = "22222222-2222-4222-8222-222222222222";
const SCHEDULE_A = "33333333-3333-4333-8333-333333333333";

function candidate(overrides: Partial<ScheduleGenerationCandidate> = {}): ScheduleGenerationCandidate {
  return {
    id: SCHEDULE_A,
    accountId: ACCOUNT_A,
    placeId: "44444444-4444-4444-8444-444444444444",
    frequency: "every_n_days",
    interval: 1,
    weekdays: null,
    timeOfDay: "07:30",
    startsOn: "2026-01-01",
    endsOn: null,
    maxOccurrences: null,
    generatedUntil: "2026-07-10",
    timezone: "Europe/Sofia",
    alreadyGenerated: 191,
    ...overrides
  };
}

class FakeGenerationRepository implements OccurrenceGenerationRepository {
  readonly inserted: CreateOccurrenceInput[] = [];
  readonly generatedUntilUpdates: Array<{ id: UUID; date: string }> = [];

  constructor(private readonly candidates: ScheduleGenerationCandidate[]) {}

  async listSchedulesNeedingGeneration(): Promise<ScheduleGenerationCandidate[]> {
    return Promise.resolve(this.candidates);
  }

  async insertOccurrences(inputs: CreateOccurrenceInput[]): Promise<void> {
    await Promise.resolve();
    this.inserted.push(...inputs);
  }

  async updateGeneratedUntil(scheduleId: UUID, generatedUntil: string): Promise<void> {
    await Promise.resolve();
    this.generatedUntilUpdates.push({ id: scheduleId, date: generatedUntil });
  }
}

// 2026-07-11 08:00 Europe/Sofia is still 2026-07-11 there.
const NOW = new Date("2026-07-11T05:00:00.000Z");

describe("OccurrenceGenerationService", () => {
  it("rolls the horizon forward for a daily schedule whose generated_until lags", async () => {
    const repository = new FakeGenerationRepository([candidate({ generatedUntil: "2026-07-13" })]);
    const service = new OccurrenceGenerationService(repository);

    const result = await service.generateDueHorizon(NOW);

    // today = 2026-07-11, target horizon = today + 45 = 2026-08-25.
    // fromDate excludes already-generated dates (starts at 2026-07-14).
    expect(repository.generatedUntilUpdates).toEqual([{ id: SCHEDULE_A, date: "2026-08-25" }]);
    expect(result.schedulesExtended).toBe(1);
    expect(result.occurrencesCreated).toBeGreaterThan(0);
    expect(repository.inserted[0]?.scheduledDate).toBe("2026-07-14");
    expect(repository.inserted.at(-1)?.scheduledDate).toBe("2026-08-25");
    // Every inserted occurrence is pending and never re-emits an existing date.
    expect(repository.inserted.every((occurrence) => occurrence.scheduledDate > "2026-07-13")).toBe(true);
    expect(repository.inserted.every((occurrence) => occurrence.status === "pending")).toBe(true);
  });

  it("skips schedules already materialized to or beyond the target horizon", async () => {
    const repository = new FakeGenerationRepository([candidate({ generatedUntil: "2026-09-30" })]);
    const service = new OccurrenceGenerationService(repository);

    const result = await service.generateDueHorizon(NOW);

    expect(result.processed).toBe(1);
    expect(result.schedulesExtended).toBe(0);
    expect(repository.inserted).toHaveLength(0);
    expect(repository.generatedUntilUpdates).toHaveLength(0);
  });

  it("respects the max_occurrences budget across the rolling extension", async () => {
    const repository = new FakeGenerationRepository([
      candidate({ maxOccurrences: 193, alreadyGenerated: 191, generatedUntil: "2026-07-13" })
    ]);
    const service = new OccurrenceGenerationService(repository);

    await service.generateDueHorizon(NOW);

    // 193 - 191 already generated leaves budget for exactly 2 more.
    expect(repository.inserted).toHaveLength(2);
    expect(repository.inserted.map((occurrence) => occurrence.scheduledDate)).toEqual(["2026-07-14", "2026-07-15"]);
  });

  it("stops at ends_on within the horizon window", async () => {
    const repository = new FakeGenerationRepository([
      candidate({ endsOn: "2026-07-16", generatedUntil: "2026-07-13" })
    ]);
    const service = new OccurrenceGenerationService(repository);

    await service.generateDueHorizon(NOW);

    expect(repository.inserted.map((occurrence) => occurrence.scheduledDate)).toEqual([
      "2026-07-14",
      "2026-07-15",
      "2026-07-16"
    ]);
    // Horizon still advances so the schedule is not rescanned every tick.
    expect(repository.generatedUntilUpdates).toEqual([{ id: SCHEDULE_A, date: "2026-08-25" }]);
  });

  it("seeds a never-generated schedule from its start date without backfilling the past", async () => {
    const repository = new FakeGenerationRepository([
      candidate({ generatedUntil: null, alreadyGenerated: 0, startsOn: "2026-01-01", interval: 7, frequency: "every_n_days" })
    ]);
    const service = new OccurrenceGenerationService(repository);

    await service.generateDueHorizon(NOW);

    // No occurrence is created before today (2026-07-11).
    expect(repository.inserted.every((occurrence) => occurrence.scheduledDate >= "2026-07-11")).toBe(true);
    expect(repository.inserted.length).toBeGreaterThan(0);
    expect(repository.generatedUntilUpdates).toEqual([{ id: SCHEDULE_A, date: "2026-08-25" }]);
  });

  it("continues processing other schedules when one fails", async () => {
    const failing = candidate({ id: "55555555-5555-4555-8555-555555555555", generatedUntil: "2026-07-13" });
    const healthy = candidate({ id: SCHEDULE_A, generatedUntil: "2026-07-13" });
    const repository = new FakeGenerationRepository([failing, healthy]);
    const originalInsert = repository.insertOccurrences.bind(repository);
    let firstCall = true;
    repository.insertOccurrences = async (inputs) => {
      if (firstCall) {
        firstCall = false;
        throw new Error("insert boom");
      }
      return originalInsert(inputs);
    };
    const service = new OccurrenceGenerationService(repository);

    const result = await service.generateDueHorizon(NOW);

    expect(result.processed).toBe(2);
    expect(result.schedulesExtended).toBe(1);
    expect(repository.generatedUntilUpdates).toEqual([{ id: SCHEDULE_A, date: "2026-08-25" }]);
  });
});
