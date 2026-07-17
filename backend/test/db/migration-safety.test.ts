import { describe, expect, it } from "vitest";

import {
  DatabaseConfigError,
  databaseTargetFromUrl,
  resolveDatabaseConnectionSettings
} from "../../src/db/database-config.js";
import {
  assertSafeMigrationTarget,
  assertSafeTestResetTarget,
  UnsafeDatabaseTargetError
} from "../../src/db/database-safety.js";
import { BASELINE_MIGRATIONS, SEED_MIGRATION } from "../../src/db/migrations/baseline.js";

describe("baseline migration registration", () => {
  it("registers the provided SQL files in deterministic phase order", () => {
    expect(BASELINE_MIGRATIONS.map((migration) => migration.id)).toEqual([
      "001",
      "002",
      "003",
      "004",
      "005",
      "006",
      "007",
      "008",
      "009",
      "010",
      "011"
    ]);
    expect(BASELINE_MIGRATIONS.map((migration) => migration.filePath)).toEqual([
      expect.stringContaining("001_initial_schema_gardening_helper.sql"),
      expect.stringContaining("002_views_gardening_helper.sql"),
      expect.stringContaining("003_seed_reference_data_gardening_helper.sql"),
      expect.stringContaining("004_guards_and_triggers_gardening_helper.sql"),
      expect.stringContaining("005_archive_activities.sql"),
      expect.stringContaining("006_ai_plant_ingestion.sql"),
      expect.stringContaining("007_ai_product_rule_generation.sql"),
      expect.stringContaining("008_problem_observations_and_resolve.sql"),
      expect.stringContaining("009_problems_archive.sql"),
      expect.stringContaining("010_schedules.sql"),
      expect.stringContaining("011_schedule_occurrence_notified_at.sql")
    ]);
  });

  it("marks seed migration as local/dev/test convenience data", () => {
    expect(SEED_MIGRATION.id).toBe("003");
    expect(SEED_MIGRATION.containsSeedData).toBe(true);
  });
});

describe("database target safety", () => {
  it("derives safe target metadata from DATABASE_URL", () => {
    expect(databaseTargetFromUrl("postgres://garden_user:secret@localhost:5432/garden_test")).toEqual({
      host: "localhost",
      database: "garden_test",
      user: "garden_user"
    });
  });

  it("rejects URL targets without an explicit host or database name", () => {
    expect(() => databaseTargetFromUrl("postgres://garden_user:secret@localhost:5432")).toThrow(DatabaseConfigError);
    expect(() => databaseTargetFromUrl("postgresql:///garden_test")).toThrow(DatabaseConfigError);
  });

  it("rejects DATABASE_URL target override query parameters", () => {
    expect(() => databaseTargetFromUrl("postgresql://localhost/garden_test?host=db.example.com")).toThrow(
      DatabaseConfigError
    );
    expect(() => databaseTargetFromUrl("postgresql://localhost/garden_test?hostaddr=203.0.113.10")).toThrow(
      DatabaseConfigError
    );
    expect(() => databaseTargetFromUrl("postgresql://localhost/garden_test?database=garden_prod")).toThrow(
      DatabaseConfigError
    );
    expect(() => databaseTargetFromUrl("postgresql://localhost/garden_test?user=prod_user")).toThrow(
      DatabaseConfigError
    );
    expect(() => databaseTargetFromUrl("postgresql://localhost/garden_test?password=secret")).toThrow(
      DatabaseConfigError
    );
    expect(() => databaseTargetFromUrl("postgresql://localhost/garden_test?port=5433")).toThrow(DatabaseConfigError);
  });

  it("prefers DATABASE_URL over discrete postgres settings", () => {
    expect(
      resolveDatabaseConnectionSettings({
        databaseUrl: "postgres://garden_user:secret@localhost:5432/garden_test",
        postgresHost: "ignored",
        postgresPort: 5433,
        postgresDb: "ignored",
        postgresUser: "ignored",
        postgresPassword: "ignored",
        supabaseServiceRoleKey: undefined,
        supabaseJwtSecret: undefined,
        vapidPrivateKey: undefined,
        aiApiKey: undefined,
        supabaseStudioUsername: undefined,
        supabaseStudioPassword: undefined
      })
    ).toEqual({ connectionString: "postgres://garden_user:secret@localhost:5432/garden_test" });
  });

  it("allows local/private migration targets outside production", () => {
    expect(() =>
      assertSafeMigrationTarget({ host: "postgres", database: "garden_dev", user: "garden" }, { nodeEnv: "development" })
    ).not.toThrow();
  });

  it("rejects production and public migration targets", () => {
    expect(() =>
      assertSafeMigrationTarget({ host: "localhost", database: "garden_test", user: "garden" }, { nodeEnv: "production" })
    ).toThrow(UnsafeDatabaseTargetError);

    expect(() =>
      assertSafeMigrationTarget(
        { host: "db.example.com", database: "garden_test", user: "garden" },
        { nodeEnv: "test" }
      )
    ).toThrow(UnsafeDatabaseTargetError);

    expect(() =>
      assertSafeMigrationTarget({ host: "localhost", database: "garden_prod", user: "garden" }, { nodeEnv: "test" })
    ).toThrow(UnsafeDatabaseTargetError);
  });

  it("treats private prefixes as private only for full IPv4 literals", () => {
    expect(() =>
      assertSafeMigrationTarget({ host: "127.0.0.1", database: "garden_test", user: "garden" }, { nodeEnv: "test" })
    ).not.toThrow();
    expect(() =>
      assertSafeMigrationTarget({ host: "10.0.0.2", database: "garden_test", user: "garden" }, { nodeEnv: "test" })
    ).not.toThrow();
    expect(() =>
      assertSafeMigrationTarget({ host: "192.168.1.2", database: "garden_test", user: "garden" }, { nodeEnv: "test" })
    ).not.toThrow();
    expect(() =>
      assertSafeMigrationTarget({ host: "172.16.0.2", database: "garden_test", user: "garden" }, { nodeEnv: "test" })
    ).not.toThrow();

    expect(() =>
      assertSafeMigrationTarget({ host: "127.example.com", database: "garden_test", user: "garden" }, { nodeEnv: "test" })
    ).toThrow(UnsafeDatabaseTargetError);
    expect(() =>
      assertSafeMigrationTarget({ host: "10.evil.com", database: "garden_test", user: "garden" }, { nodeEnv: "test" })
    ).toThrow(UnsafeDatabaseTargetError);
    expect(() =>
      assertSafeMigrationTarget(
        { host: "192.168.attacker.tld", database: "garden_test", user: "garden" },
        { nodeEnv: "test" }
      )
    ).toThrow(UnsafeDatabaseTargetError);
    expect(() =>
      assertSafeMigrationTarget(
        { host: "172.16.example.com", database: "garden_test", user: "garden" },
        { nodeEnv: "test" }
      )
    ).toThrow(UnsafeDatabaseTargetError);
  });

  it("rejects public IPv6 literals while allowing loopback and private IPv6 literals", () => {
    expect(() =>
      assertSafeMigrationTarget({ host: "::1", database: "garden_test", user: "garden" }, { nodeEnv: "test" })
    ).not.toThrow();
    expect(() =>
      assertSafeMigrationTarget({ host: "[fd00::1]", database: "garden_test", user: "garden" }, { nodeEnv: "test" })
    ).not.toThrow();
    expect(() =>
      assertSafeMigrationTarget({ host: "fe80::1", database: "garden_test", user: "garden" }, { nodeEnv: "test" })
    ).not.toThrow();

    expect(() =>
      assertSafeMigrationTarget(
        { host: "2001:4860:4860::8888", database: "garden_test", user: "garden" },
        { nodeEnv: "test" }
      )
    ).toThrow(UnsafeDatabaseTargetError);
    expect(() =>
      assertSafeMigrationTarget(
        { host: "[2001:4860:4860::8888]", database: "garden_test", user: "garden" },
        { nodeEnv: "test" }
      )
    ).toThrow(UnsafeDatabaseTargetError);
  });

  it("allows production migrations only with the explicit deploy opt-in", () => {
    expect(() =>
      assertSafeMigrationTarget(
        { host: "127.0.0.1", database: "postgres", user: "postgres" },
        { nodeEnv: "production", allowProduction: true }
      )
    ).not.toThrow();
  });

  it("keeps target and host guards enforced under the production opt-in", () => {
    expect(() =>
      assertSafeMigrationTarget(
        { host: "db.example.com", database: "postgres", user: "postgres" },
        { nodeEnv: "production", allowProduction: true }
      )
    ).toThrow(UnsafeDatabaseTargetError);

    expect(() =>
      assertSafeMigrationTarget(
        { host: "127.0.0.1", database: "garden_prod", user: "postgres" },
        { nodeEnv: "production", allowProduction: true }
      )
    ).toThrow(UnsafeDatabaseTargetError);
  });

  it("never lets a reset inherit the production migration opt-in", () => {
    expect(() =>
      assertSafeTestResetTarget(
        { host: "127.0.0.1", database: "garden_test", user: "postgres" },
        { nodeEnv: "production", allowProduction: true, allowReset: true }
      )
    ).toThrow(UnsafeDatabaseTargetError);
  });

  it("requires a test marker or explicit override for reset targets", () => {
    expect(() =>
      assertSafeTestResetTarget({ host: "localhost", database: "garden_test", user: "garden" }, { nodeEnv: "test" })
    ).not.toThrow();

    expect(() =>
      assertSafeTestResetTarget({ host: "localhost", database: "garden_dev", user: "garden" }, { nodeEnv: "test" })
    ).toThrow(UnsafeDatabaseTargetError);

    expect(() =>
      assertSafeTestResetTarget(
        { host: "localhost", database: "garden_dev", user: "garden" },
        { nodeEnv: "test", allowReset: true }
      )
    ).not.toThrow();
  });
});
