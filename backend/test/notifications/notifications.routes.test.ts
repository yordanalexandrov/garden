import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import type { Pool } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadConfig } from "../../src/config/config.js";
import { createDbClient } from "../../src/db/db.js";
import type { DbClient } from "../../src/db/transaction.js";
import { KyselyAccountsRepository } from "../../src/modules/accounts/accounts.repository.js";
import { TestAuthAdapter } from "../../src/modules/auth/test-auth.adapter.js";
import { createTestPool, hasTestDatabase, resetAndApplyBaseline } from "../db/helpers/test-database.js";
import { AccountFixtureIds, insertAuthAccountFixtures } from "../helpers/accounts.js";
import { createTestApp } from "../helpers/app.js";
import { accountAAuthHeaders, accountBAuthHeaders } from "../helpers/auth.js";

const describeDatabase = hasTestDatabase() ? describe : describe.skip;

type RegisterResponse = { data: { registered: boolean } };
type ListResponse = {
  data: { items: Array<{ id: string; endpoint: string; isActive: boolean; createdAt: string }> };
};
type DeactivateResponse = { data: { deactivated: boolean } };
type TestResponse = { data: { devices: number; sent: number; failed: number } };

const REGISTER_BODY = {
  endpoint: "https://push-service.example/device-a",
  keys: { p256dh: "p256dh-a", auth: "auth-a" },
  userAgent: "Mozilla/5.0"
};

describeDatabase("Push subscription routes with database", () => {
  let pool: Pool;
  let dbClient: DbClient;
  let app: FastifyInstance | undefined;

  beforeEach(async () => {
    pool = createTestPool();
    await resetAndApplyBaseline(pool);
    await insertAuthAccountFixtures(pool);
    dbClient = createDbClient(
      loadConfig({
        NODE_ENV: "test",
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
      })
    );
    app = await createTestApp({
      db: dbClient,
      auth: {
        authPort: new TestAuthAdapter(),
        accountsRepository: new KyselyAccountsRepository(dbClient)
      }
    });
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
    await dbClient.destroy();
    await pool.end();
  });

  it("requires authentication and rejects invalid subscription payloads", async () => {
    const unauthenticated = await app!.inject({
      method: "POST",
      url: "/api/v1/push/subscriptions",
      payload: REGISTER_BODY
    });
    const missingEndpoint = await app!.inject({
      method: "POST",
      url: "/api/v1/push/subscriptions",
      headers: accountAAuthHeaders(),
      payload: { keys: REGISTER_BODY.keys }
    });
    const missingAuthKey = await app!.inject({
      method: "POST",
      url: "/api/v1/push/subscriptions",
      headers: accountAAuthHeaders(),
      payload: { endpoint: REGISTER_BODY.endpoint, keys: { p256dh: "p256dh-a" } }
    });

    expect(unauthenticated.statusCode).toBe(401);
    expect(missingEndpoint.statusCode).toBe(400);
    expect(missingEndpoint.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });
    expect(missingAuthKey.statusCode).toBe(400);
  });

  it("registers, reactivates by endpoint, and derives the account from auth context", async () => {
    const registered = await app!.inject({
      method: "POST",
      url: "/api/v1/push/subscriptions",
      headers: accountAAuthHeaders(),
      // An injected accountId must be ignored; the server derives it from the token.
      payload: { ...REGISTER_BODY, accountId: AccountFixtureIds.accountB }
    });

    expect(registered.statusCode).toBe(200);
    expect(parse<RegisterResponse>(registered).data).toEqual({ registered: true });

    const owner = await readSubscriptionOwner(pool, REGISTER_BODY.endpoint);
    expect(owner.account_id).toBe(AccountFixtureIds.accountA);
    expect(owner.is_active).toBe(true);

    // Deactivate then re-register the same endpoint reactivates the row.
    await pool.query("update push_subscriptions set is_active = false where endpoint = $1", [REGISTER_BODY.endpoint]);
    const reactivated = await app!.inject({
      method: "POST",
      url: "/api/v1/push/subscriptions",
      headers: accountAAuthHeaders(),
      payload: REGISTER_BODY
    });

    expect(reactivated.statusCode).toBe(200);
    const afterReactivate = await countSubscriptions(pool, REGISTER_BODY.endpoint);
    expect(afterReactivate.total).toBe(1);
    expect(afterReactivate.active).toBe(1);
  });

  it("lists only the current account's active subscriptions", async () => {
    await app!.inject({
      method: "POST",
      url: "/api/v1/push/subscriptions",
      headers: accountAAuthHeaders(),
      payload: REGISTER_BODY
    });
    await app!.inject({
      method: "POST",
      url: "/api/v1/push/subscriptions",
      headers: accountBAuthHeaders(),
      payload: { ...REGISTER_BODY, endpoint: "https://push-service.example/device-b" }
    });

    const listA = await app!.inject({
      method: "GET",
      url: "/api/v1/push/subscriptions",
      headers: accountAAuthHeaders()
    });

    expect(listA.statusCode).toBe(200);
    const items = parse<ListResponse>(listA).data.items;
    expect(items).toHaveLength(1);
    expect(items[0]?.endpoint).toBe(REGISTER_BODY.endpoint);
    expect(items[0]?.isActive).toBe(true);
    // Key material is never returned.
    expect(JSON.stringify(items)).not.toContain("p256dh-a");
    expect(JSON.stringify(items)).not.toContain("auth-a");
  });

  it("deactivates own subscriptions and rejects cross-account deactivation", async () => {
    await app!.inject({
      method: "POST",
      url: "/api/v1/push/subscriptions",
      headers: accountAAuthHeaders(),
      payload: REGISTER_BODY
    });
    const subscriptionId = (await readSubscriptionOwner(pool, REGISTER_BODY.endpoint)).id;

    const crossAccount = await app!.inject({
      method: "POST",
      url: `/api/v1/push/subscriptions/${subscriptionId}/deactivate`,
      headers: accountBAuthHeaders()
    });
    const owner = await app!.inject({
      method: "POST",
      url: `/api/v1/push/subscriptions/${subscriptionId}/deactivate`,
      headers: accountAAuthHeaders()
    });

    expect(crossAccount.statusCode).toBe(404);
    expect(owner.statusCode).toBe(200);
    expect(parse<DeactivateResponse>(owner).data).toEqual({ deactivated: true });

    const afterState = await countSubscriptions(pool, REGISTER_BODY.endpoint);
    expect(afterState.active).toBe(0);
  });

  it("sends a test notification to the account's active devices and validates the body", async () => {
    const unauthenticated = await app!.inject({
      method: "POST",
      url: "/api/v1/push/test",
      payload: { title: "T", body: "B", type: "task_reminder" }
    });
    expect(unauthenticated.statusCode).toBe(401);

    const invalidType = await app!.inject({
      method: "POST",
      url: "/api/v1/push/test",
      headers: accountAAuthHeaders(),
      payload: { title: "T", body: "B", type: "not_a_type" }
    });
    expect(invalidType.statusCode).toBe(400);
    expect(invalidType.json()).toMatchObject({ error: { code: "VALIDATION_ERROR" } });

    const missingTitle = await app!.inject({
      method: "POST",
      url: "/api/v1/push/test",
      headers: accountAAuthHeaders(),
      payload: { body: "B", type: "task_reminder" }
    });
    expect(missingTitle.statusCode).toBe(400);

    // No devices registered yet for account A.
    const noDevices = await app!.inject({
      method: "POST",
      url: "/api/v1/push/test",
      headers: accountAAuthHeaders(),
      payload: { title: "Тест", body: "Здравей", type: "schedule_occurrence" }
    });
    expect(noDevices.statusCode).toBe(200);
    expect(parse<TestResponse>(noDevices).data).toEqual({ devices: 0, sent: 0, failed: 0 });

    // Register a device, then the send targets it (test push adapter succeeds).
    await app!.inject({
      method: "POST",
      url: "/api/v1/push/subscriptions",
      headers: accountAAuthHeaders(),
      payload: REGISTER_BODY
    });

    const withDevice = await app!.inject({
      method: "POST",
      url: "/api/v1/push/test",
      headers: accountAAuthHeaders(),
      payload: { title: "Тест", body: "Здравей", tag: "manual", type: "schedule_occurrence" }
    });
    expect(withDevice.statusCode).toBe(200);
    expect(parse<TestResponse>(withDevice).data).toEqual({ devices: 1, sent: 1, failed: 0 });

    // Account B has no devices, so its send never reaches account A's device.
    const otherAccount = await app!.inject({
      method: "POST",
      url: "/api/v1/push/test",
      headers: accountBAuthHeaders(),
      payload: { title: "T", body: "B", type: "task_reminder" }
    });
    expect(parse<TestResponse>(otherAccount).data).toEqual({ devices: 0, sent: 0, failed: 0 });
  });
});

async function readSubscriptionOwner(
  pool: Pool,
  endpoint: string
): Promise<{ id: string; account_id: string; is_active: boolean }> {
  const result = await pool.query<{ id: string; account_id: string; is_active: boolean }>(
    "select id, account_id, is_active from push_subscriptions where endpoint = $1",
    [endpoint]
  );
  return result.rows[0]!;
}

async function countSubscriptions(pool: Pool, endpoint: string): Promise<{ total: number; active: number }> {
  const result = await pool.query<{ total: string; active: string }>(
    "select count(*) as total, count(*) filter (where is_active) as active from push_subscriptions where endpoint = $1",
    [endpoint]
  );
  return { total: Number(result.rows[0]!.total), active: Number(result.rows[0]!.active) };
}

function parse<T>(response: LightMyRequestResponse): T {
  return response.json<T>();
}
