# Gardening Helper — Reminder Delivery Worker Operations (v1)

This note documents the backend-owned reminder delivery worker introduced in
Phase 25. It is operational guidance only; production deployment wiring (process
supervision, Docker/Compose services) is finalized in Phase 27.

## Process ownership

Reminder delivery is backend-owned. Ownership is split across two explicit
process roles:

- **API process** (`npm start` → `dist/server.js`): serves the push subscription
  endpoints under `/api/v1/push`. It does **not** send notifications, except that
  it can optionally run the worker in-process when `WORKER_ENABLED=true` (see
  below), for single-node deployments.
- **Worker process** (`npm run worker` → `dist/worker.js`): the sole owner of
  scanning due `task_reminders` and sending notifications through `PushPort`.

Run **exactly one** delivery loop. The in-process worker (`WORKER_ENABLED=true`
on the API) and the standalone worker process are **mutually exclusive** — enable
one or the other, never both. Running both makes two loops scan the same
`scheduled` reminders concurrently and send each notification twice (the status
guard prevents a double status change, but not the duplicate push). For a
single-node deployment set `WORKER_ENABLED=true` and do not run `npm run worker`;
for a separate worker container set `WORKER_ENABLED=false` on the API and run
`npm run worker`.

There is no frontend timer and no client-owned reminder scheduling.

## What the worker does

On each pass the worker:

1. Selects due `scheduled` reminders (`scheduled_for <= now`) joined to their task.
2. Skips any reminder whose task is not `planned` (defensive; the DB also guards
   against creating reminders for non-planned tasks).
3. Sends the notification to every active push subscription for the reminder's
   account via `PushPort`.
4. Marks the reminder `sent` (with `sent_at`) if at least one delivery succeeds,
   or `failed` if all deliveries fail. Task status is **never** changed.
5. Deactivates subscriptions the provider reports as expired (HTTP 404/410).

Reminders with no active subscription for the account are marked `sent` (nothing
to deliver) so they are not re-scanned indefinitely. Only `scheduled` reminders
are ever selected, so passes are idempotent and `canceled` reminders are left
untouched.

## Commands

Run from the `backend/` package root:

```bash
# Scheduled loop (long-running). Requires WORKER_ENABLED=true.
npm run worker

# Single delivery pass, then exit (suitable for an external cron scheduler).
npm run worker:once

# Local development against TypeScript sources.
npm run worker:dev
```

`npm run worker:once` runs one pass regardless of `WORKER_ENABLED`.

## Configuration

All notification secrets are backend-only.

| Variable | Purpose | Notes |
| --- | --- | --- |
| `WORKER_ENABLED` | Enables the scheduled loop (`true`/`false`). | The scheduled loop is off unless `true`. |
| `REMINDER_JOB_INTERVAL_SECONDS` | Delay between delivery passes. | Positive integer; defaults to 60s, clamped to a 5s minimum. Invalid values fail config validation at startup. |
| `VAPID_PUBLIC_KEY` | VAPID public key. | Frontend-safe; may be exposed to the browser for subscription. |
| `VAPID_PRIVATE_KEY` | VAPID private key. | **Backend-only.** Redacted from logs; never sent to the frontend. |
| `VAPID_SUBJECT` | VAPID subject (`mailto:` or URL). | Backend-only. |

When VAPID credentials are absent (or `NODE_ENV=test`), the deterministic test
push adapter is used, so the app and worker run without notification secrets —
notifications are optional.

## Logging

The worker logs non-secret context only: reminder id, task id, subscription
`endpoint`, skipped non-planned reminders, and per-pass counts
(`processed/sent/failed/skipped`). Subscription key material (`p256dh`, `auth`)
and the VAPID private key are never logged; secret env paths are redacted via the
shared logger redaction configuration.

## Phase 27 (deployment) handoff

- Run the worker as a supervised long-running process (`npm run worker`) or as a
  scheduled `npm run worker:once` job.
- Provide the VAPID credential set as backend-only secrets.
- Keep PostgreSQL private and Supabase Studio protected; the worker needs only the
  backend database connection, no public exposure.
