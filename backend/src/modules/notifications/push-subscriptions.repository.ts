import type { Selectable } from "kysely";

import type { PushSubscriptionsTable } from "../../db/database.types.js";
import type { DbHandle } from "../../db/transaction.js";
import type { UUID } from "../auth/auth.types.js";
import type {
  PushSubscription,
  PushSubscriptionsRepository,
  UpsertPushSubscriptionInput
} from "./notifications.types.js";

const PUSH_SUBSCRIPTION_COLUMNS = [
  "id",
  "account_id",
  "endpoint",
  "p256dh",
  "auth",
  "user_agent",
  "is_active",
  "created_at",
  "updated_at"
] as const;

type SelectedPushSubscription = Pick<Selectable<PushSubscriptionsTable>, (typeof PUSH_SUBSCRIPTION_COLUMNS)[number]>;

export class KyselyPushSubscriptionsRepository implements PushSubscriptionsRepository {
  constructor(private readonly dbHandle: DbHandle) {}

  async upsertByEndpoint(
    input: UpsertPushSubscriptionInput,
    db: DbHandle = this.dbHandle
  ): Promise<PushSubscription> {
    const row = await db.db
      .insertInto("push_subscriptions")
      .values({
        account_id: input.accountId,
        endpoint: input.endpoint,
        p256dh: input.p256dh,
        auth: input.auth,
        user_agent: input.userAgent ?? null,
        is_active: true
      })
      .onConflict((oc) =>
        oc.column("endpoint").doUpdateSet({
          account_id: input.accountId,
          p256dh: input.p256dh,
          auth: input.auth,
          user_agent: input.userAgent ?? null,
          is_active: true,
          updated_at: new Date()
        })
      )
      .returning(PUSH_SUBSCRIPTION_COLUMNS)
      .executeTakeFirstOrThrow();

    return toPushSubscription(row);
  }

  async listActiveByAccount(accountId: UUID, db: DbHandle = this.dbHandle): Promise<PushSubscription[]> {
    const rows = await db.db
      .selectFrom("push_subscriptions")
      .select(PUSH_SUBSCRIPTION_COLUMNS)
      .where("account_id", "=", accountId)
      .where("is_active", "=", true)
      .orderBy("created_at", "asc")
      .execute();

    return rows.map(toPushSubscription);
  }

  async deactivate(
    accountId: UUID,
    subscriptionId: UUID,
    db: DbHandle = this.dbHandle
  ): Promise<PushSubscription | null> {
    const row = await db.db
      .updateTable("push_subscriptions")
      .set({ is_active: false, updated_at: new Date() })
      .where("account_id", "=", accountId)
      .where("id", "=", subscriptionId)
      .returning(PUSH_SUBSCRIPTION_COLUMNS)
      .executeTakeFirst();

    return row === undefined ? null : toPushSubscription(row);
  }

  async deactivateByEndpoint(endpoint: string, db: DbHandle = this.dbHandle): Promise<void> {
    await db.db
      .updateTable("push_subscriptions")
      .set({ is_active: false, updated_at: new Date() })
      .where("endpoint", "=", endpoint)
      .where("is_active", "=", true)
      .execute();
  }
}

function toPushSubscription(row: SelectedPushSubscription): PushSubscription {
  return {
    id: row.id,
    accountId: row.account_id,
    endpoint: row.endpoint,
    p256dh: row.p256dh,
    auth: row.auth,
    userAgent: row.user_agent,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
