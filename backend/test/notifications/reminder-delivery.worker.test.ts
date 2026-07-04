import { describe, expect, it, vi } from "vitest";

import { loadConfig, type AppConfig } from "../../src/config/config.js";
import { LOG_REDACTION_PATHS } from "../../src/config/logger.js";
import { TestPushAdapter } from "../../src/integrations/push/test-push.adapter.js";
import type { DbClient } from "../../src/db/transaction.js";
import { isWorkerEnabled, ReminderDeliveryWorker } from "../../src/worker/reminder-delivery.worker.js";

function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({ NODE_ENV: "test", ...overrides });
}

// The worker only schedules a deferred, unref'd timer on start(); stop() cancels
// it before it fires, so the stub database is never queried.
function stubDbClient(): DbClient {
  const notUsed = (): never => {
    throw new Error("database should not be accessed in this test");
  };

  return {
    get db(): never {
      return notUsed();
    },
    transaction: notUsed,
    healthCheck: notUsed,
    destroy: async () => {
      await Promise.resolve();
    }
  };
}

describe("ReminderDeliveryWorker wiring", () => {
  it("reports enablement from WORKER_ENABLED config", () => {
    expect(isWorkerEnabled(testConfig({ WORKER_ENABLED: "true" }))).toBe(true);
    expect(isWorkerEnabled(testConfig({ WORKER_ENABLED: "false" }))).toBe(false);
    expect(isWorkerEnabled(testConfig())).toBe(false);
  });

  it("instantiates with a deterministic push adapter and starts/stops without side effects", () => {
    const push = new TestPushAdapter();
    const worker = new ReminderDeliveryWorker({
      config: testConfig({ REMINDER_JOB_INTERVAL_SECONDS: "30" }),
      db: stubDbClient(),
      pushPort: push
    });

    expect(() => {
      worker.start();
      worker.stop();
    }).not.toThrow();
    expect(push.sentReminders).toHaveLength(0);
  });

  it("keeps the event loop alive so the standalone worker does not exit between passes", () => {
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    const worker = new ReminderDeliveryWorker({
      config: testConfig({ REMINDER_JOB_INTERVAL_SECONDS: "30" }),
      db: stubDbClient(),
      pushPort: new TestPushAdapter()
    });

    worker.start();

    // The scheduled timer must be referenced; an unref'd timer would let the
    // standalone `npm run worker` process exit immediately (the pg pool is lazy).
    const timer = setTimeoutSpy.mock.results.at(-1)?.value as NodeJS.Timeout;
    expect(timer.hasRef()).toBe(true);

    worker.stop();
    setTimeoutSpy.mockRestore();
  });

  it("rejects invalid reminder job interval configuration", () => {
    expect(() => testConfig({ REMINDER_JOB_INTERVAL_SECONDS: "-5" })).toThrow();
    expect(() => testConfig({ REMINDER_JOB_INTERVAL_SECONDS: "not-a-number" })).toThrow();
    expect(testConfig({ REMINDER_JOB_INTERVAL_SECONDS: "45" }).integrations.reminderJobIntervalSeconds).toBe(45);
  });

  it("redacts the VAPID private key in log output configuration", () => {
    expect(LOG_REDACTION_PATHS).toContain("VAPID_PRIVATE_KEY");
    expect(LOG_REDACTION_PATHS).toContain("backendOnly.vapidPrivateKey");
  });
});
