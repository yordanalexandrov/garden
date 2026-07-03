import pino, { type Logger } from "pino";

import { loadConfig, type AppConfig } from "./config/config.js";
import { createLoggerOptions } from "./config/logger.js";
import { createDbClient } from "./db/db.js";
import type { DbClient } from "./db/transaction.js";
import { isWorkerEnabled, ReminderDeliveryWorker } from "./worker/reminder-delivery.worker.js";

function createWorkerLogger(config: AppConfig): Logger {
  const options = createLoggerOptions(config);
  return typeof options === "object" ? pino(options) : pino({ enabled: false });
}

/**
 * Standalone reminder-delivery worker entrypoint.
 *
 * Process ownership is explicit: the API process (`npm start`) serves push
 * subscription endpoints, while this worker process (`npm run worker`) is the
 * sole owner of due-reminder delivery. Pass `--once` to run a single delivery
 * pass and exit (suitable for an external cron scheduler).
 */
async function startWorker(): Promise<void> {
  const runOnce = process.argv.includes("--once");
  const config = loadConfig();
  const logger = createWorkerLogger(config);

  if (!runOnce && !isWorkerEnabled(config)) {
    logger.warn("Reminder delivery worker is disabled (set WORKER_ENABLED=true to run the scheduled loop)");
    return;
  }

  const db: DbClient = createDbClient(config);
  const worker = new ReminderDeliveryWorker({ config, db, logger });

  if (runOnce) {
    try {
      const result = await worker.runOnce();
      logger.info({ ...result }, "Reminder delivery single pass completed");
    } finally {
      await db.destroy();
    }
    return;
  }

  worker.start();
  logger.info("Reminder delivery worker started");

  const shutdown = (signal: string): void => {
    logger.info({ signal }, "Stopping reminder delivery worker");
    worker.stop();
    void db.destroy().finally(() => process.exit(0));
  };

  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));
}

void startWorker().catch((error: unknown) => {
  console.error("Failed to start reminder delivery worker", error);
  process.exit(1);
});
