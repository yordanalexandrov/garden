import type { AppConfig } from "../config/config.js";
import type { DbClient } from "../db/transaction.js";
import { createPushAdapter } from "../integrations/push/push-adapter.factory.js";
import type { PushPort } from "../integrations/push/push.port.js";
import { KyselyPushSubscriptionsRepository } from "../modules/notifications/push-subscriptions.repository.js";
import { KyselyReminderDeliveryRepository } from "../modules/notifications/reminder-delivery.repository.js";
import {
  ReminderDeliveryService,
  type ReminderDeliveryLogger,
  type ReminderDeliveryResult
} from "../modules/notifications/reminder-delivery.service.js";
import { KyselyOccurrenceDeliveryRepository } from "../modules/schedules/occurrence-delivery.repository.js";
import {
  OccurrenceDeliveryService,
  type OccurrenceDeliveryResult
} from "../modules/schedules/occurrence-delivery.service.js";
import { KyselyOccurrenceGenerationRepository } from "../modules/schedules/occurrence-generation.repository.js";
import {
  OccurrenceGenerationService,
  type OccurrenceGenerationResult
} from "../modules/schedules/occurrence-generation.service.js";

const DEFAULT_INTERVAL_SECONDS = 60;
const MIN_INTERVAL_SECONDS = 5;

export type ReminderDeliveryWorkerDeps = {
  config: AppConfig;
  db: DbClient;
  pushPort?: PushPort;
  logger?: ReminderDeliveryLogger;
};

/**
 * Explicit owner of periodic reminder delivery. The worker is backend-owned and
 * opt-in via `WORKER_ENABLED`; there is no frontend timer. Each tick runs one
 * delivery pass and reschedules only after the pass settles, so ticks never
 * overlap.
 */
export type WorkerPassResult = {
  reminders: ReminderDeliveryResult;
  occurrences: OccurrenceDeliveryResult;
  occurrenceGeneration: OccurrenceGenerationResult;
};

export class ReminderDeliveryWorker {
  private readonly service: ReminderDeliveryService;
  private readonly occurrenceService: OccurrenceDeliveryService;
  private readonly occurrenceGenerationService: OccurrenceGenerationService;
  private readonly intervalMs: number;
  private readonly logger: ReminderDeliveryLogger | undefined;
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private stopped = false;

  constructor(deps: ReminderDeliveryWorkerDeps) {
    const pushPort = deps.pushPort ?? createPushAdapter(deps.config);
    const pushSubscriptions = new KyselyPushSubscriptionsRepository(deps.db);

    this.service = new ReminderDeliveryService(
      new KyselyReminderDeliveryRepository(deps.db),
      pushSubscriptions,
      pushPort,
      deps.logger === undefined ? {} : { logger: deps.logger }
    );
    this.occurrenceService = new OccurrenceDeliveryService(
      new KyselyOccurrenceDeliveryRepository(deps.db),
      pushSubscriptions,
      pushPort,
      deps.logger === undefined ? {} : { logger: deps.logger }
    );
    this.occurrenceGenerationService = new OccurrenceGenerationService(
      new KyselyOccurrenceGenerationRepository(deps.db),
      deps.logger === undefined ? {} : { logger: deps.logger }
    );
    this.intervalMs = resolveIntervalMs(deps.config);
    this.logger = deps.logger;
  }

  start(): void {
    if (this.timer !== undefined) {
      return;
    }

    this.stopped = false;
    this.logger?.info({ intervalMs: this.intervalMs }, "Reminder delivery worker started");
    this.scheduleNext();
  }

  stop(): void {
    this.stopped = true;

    if (this.timer !== undefined) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
  }

  async runOnce(now: Date = new Date()): Promise<WorkerPassResult> {
    const reminders = await this.service.deliverDueReminders(now);
    // Roll the schedule horizon forward first so occurrences that become due
    // today are materialized before the delivery scan runs in the same pass.
    const occurrenceGeneration = await this.occurrenceGenerationService.generateDueHorizon(now);
    const occurrences = await this.occurrenceService.deliverDueOccurrences(now);
    return { reminders, occurrences, occurrenceGeneration };
  }

  private scheduleNext(): void {
    if (this.stopped) {
      return;
    }

    // The timer must keep the event loop alive so the standalone worker
    // process (`npm run worker`) stays running between passes; the pg pool is
    // lazy and holds no socket until the first query. In-process use is safe
    // because the server calls stop() on close, which clears this timer.
    this.timer = setTimeout(() => {
      void this.tick();
    }, this.intervalMs);
  }

  private async tick(): Promise<void> {
    if (this.running) {
      return;
    }

    this.running = true;

    try {
      const result = await this.runOnce();

      if (
        result.reminders.processed > 0 ||
        result.occurrences.processed > 0 ||
        result.occurrenceGeneration.occurrencesCreated > 0
      ) {
        this.logger?.info({ ...result }, "Delivery pass completed");
      }
    } catch (error) {
      this.logger?.error({ err: error }, "Reminder delivery pass failed");
    } finally {
      this.running = false;
      this.scheduleNext();
    }
  }
}

function resolveIntervalMs(config: AppConfig): number {
  const seconds = config.integrations.reminderJobIntervalSeconds ?? DEFAULT_INTERVAL_SECONDS;
  return Math.max(seconds, MIN_INTERVAL_SECONDS) * 1000;
}

export function isWorkerEnabled(config: AppConfig): boolean {
  return config.integrations.workerEnabled === true;
}
