# Gardening Helper - Implementation Status Handoff

Last updated: 2026-07-11 (Recurring schedules follow-up: rolling occurrence-horizon worker so periodic-task notifications keep firing past the seeded window)

This file tracks implementation progress only. It does not replace the source-of-truth specs, domain rules, canonical API contract, or task documents. If this file conflicts with a higher-priority document, follow the source-of-truth priority in `AGENTS.md`.

Implementation agents must update this file in the same branch/PR whenever phase status, task status, the latest implemented step, or the next recommended step changes.

## Current Position

- Last implemented phase: Phase 26 - Frontend Notifications and PWA Registration.
- Last implemented step: Phase 26 Step 7 - Verification and PR Readiness.
- Last implemented step file: `docs/implementation-phases/phase-26/07-phase-26-verification-and-pr-readiness.md`.
- Last implementation commit observed: Phase 26 Frontend Notifications and PWA Registration on `feature/frontend-notifications` (Phase 25 backend push APIs merged to master via PR #117).
- Next implementation phase: Phase 27 - Deployment Hardening and Readiness.
- Next implementation step: Phase 27 Step 1 (see `docs/implementation-phases/phase-27/`).
- Phase 24.5 implemented: installed `openai` npm package (v6.42.0), OpenAiAdapter behind AiPort (ingestProduct/suggestBedPlan/assistProblem using Chat Completions json_object mode), type-safe normalization of OpenAI JSON responses into NormalizedSuggestion[], APIError/AuthenticationError/RateLimitError/APIConnectionError mapping to AiProviderError without key leakage, factory registration for AI_PROVIDER=openai, env.example documentation with supported model examples, 9 unit tests with mocked OpenAI SDK. 280 backend tests pass.
- Phase 24.5 accuracy tuning (2026-06-14): product ingestion was under-detecting products and omitting spraying rules. Set deterministic `temperature: 0` for all OpenAI extraction calls; rewrote the `ingestProduct` prompt to mandate a spraying/application rule for sprayable plant-protection products with honest-uncertainty warnings and input-language free text; switched `ingestProduct` to strict `json_schema` Structured Outputs enforcing valid category/unit enums; product_rule is normalized so all-null (non-sprayable) rules are dropped while partial rules (e.g. dilution-only) are kept. Recommended `AI_MODEL` updated to `gpt-5.4` (alternatives gpt-5.4-mini / gpt-5.5) in env.example. Added 3 adapter unit tests (temperature+schema assertion, all-null rule dropped, dilution-only rule kept); AI adapter suite passes 12/12. No API contract, schema, or domain-invariant changes — AI output remains a suggestion, not business truth.
- Phase 24.5 web search for product ingestion (2026-06-14): migrated `ingestProduct` from Chat Completions to the OpenAI Responses API so it can call the hosted `web_search` tool to look up products the model does not already know (official label / SDS). The prompt instructs the model to prefer official/manufacturer/regulatory sources, never invent doses, and cite the sources it used in `warnings`. Web search runs on OpenAI's side (no extra outbound access from this server). Added `AI_WEB_SEARCH` backend-only config (default enabled; set `false` to disable) wired through `createAiAdapter` into a new `OpenAiAdapterOptions.webSearch`. `suggestBedPlan`/`assistProblem` remain on Chat Completions. Shared OpenAI error mapping extracted to `mapError`. Added 2 adapter tests (web_search tool present when enabled, omitted when disabled); backend suite 284 pass / 216 skipped. Still a suggestion-only flow through the existing accept/reject workflow.
- AI plant ingestion enhancement (2026-07-02): extended `POST /api/v1/ai/plant-ingestion` to accept optional `group`, `variety`, `photoDataUrl` (base64 data URL, jpeg/png/webp, size-capped via `problemPhotoMaxBytes`, route-level bodyLimit) and `followUpAnswers`; `plantName` is now optional with a name-OR-photo refinement. The photo is ephemeral AI-only input — forwarded to the provider as a Responses API `input_image` part (works together with web_search + strict json_schema) and never persisted (session `raw_input_text` records only the text fields; inputMode name/image/mixed). The plant ingestion schema/prompt now returns typed `followUpQuestions` mapped to a `followup_questions` suggestion (guidance-only accept path already existed); a given variety focuses the search on that variety (1–2 suggestions). Frontend: `PlantIngestionPage` gained group/variety fields, a single-photo picker with preview reusing new shared `shared/utils/image-compression.ts` (extracted from `ProblemPhotoUploader`), a name-or-photo form validator, a follow-up questions block (yes/no radios + free text) with a refine submit that resends the same request plus answers and the in-memory photo. TestAiAdapter mirrors the variety-focus/follow-up contract. Tests: 577 backend (incl. AI routes DB integration) + 264 frontend pass.
- Recurring schedules (new feature, not a numbered phase) — PR 1 backend foundation (2026-07-03): added migration `010_schedules.sql` with neutral `schedules`/`schedule_targets`/`schedule_occurrences` tables (v1 `activity_type='watering'` via DB CHECK; frequency `every_n_days`/`weekly`, interval, weekdays, time_of_day, starts_on/ends_on/max_occurrences, generated_until watermark, status active/paused, archived_at; occurrence statuses pending/snoozed/done/skipped/discarded/missed with UNIQUE(schedule_id, scheduled_date); `set_updated_at` triggers + account guard trigger for schedule_targets), generated Kysely types, and a new `backend/src/modules/schedules/` module (types, Zod validation, Kysely repository, transactional service, DTOs, Fastify routes under `/api/v1/schedules` wired in `app/routes.ts`). Schedules generate occurrences via a pure `occurrence-generator` materialized to a ~45-day rolling horizon in the place timezone; activities are still created only through the existing transactional `POST /activities` flow (no auto-created activities, no task_reminders). Endpoints: list/create/detail/update/pause/resume/archive. Design spec `docs/superpowers/specs/2026-07-03-schedules-design.md`, plan `docs/superpowers/plans/2026-07-03-schedules-pr1.md`. Tests: occurrence-generator (7) and validation (11) unit suites pass; DB-backed route suite (5) written and skips without a test database; full backend suite 353 pass / 248 skipped, lint clean. Deferred to later PRs: occurrence snooze/discard/accept actions + calendar `scheduleOccurrences` (PR 2), optional `sourceOccurrenceId` in `POST /activities` + frontend prefill (PR 3), and the daily push integration (Phase 25/26). Not yet applied against a live database (no test DB in this environment); domain-rules/API-contract doc amendments are scoped in the design spec and pending.
- Recurring schedules — PR 2 occurrence actions + calendar + frontend (2026-07-04, PR 1 already merged to master): backend adds `/api/v1/schedule-occurrences/:id` (detail for prefill), `/snooze` (`half_day`→13:00 same day / `one_day`→next day at schedule time, with next-day dedup) and `/discard`, all via conditional status claims (409 CONFLICT on race) with a shared timezone helper (`schedule-time.ts`, place tz + UTC fallback) and lazy pending/snoozed→missed on read; `GET /calendar` gains a `scheduleOccurrences` array (joins schedules, excludes archived, statuses pending/snoozed/missed/done). Frontend adds a `features/schedules/` module (list page with pause/resume/archive; create page reusing `bulk-target-selector` with frequency/interval/weekdays/time/end-mode controls), a `SchedulesApiService` (CRUD + occurrence actions), a "Графици" nav entry, and renders `scheduleOccurrences` in the calendar with snooze ½-day / 1-day / discard actions. No activities or reminders are created by these flows. Tests: backend occurrence-actions DB suite + schedule-time unit (5) added — backend 378 pass / 263 skipped, lint+typecheck clean; frontend 286 pass, `ng build` + boundary checks clean. Deferred to PR 3: optional `sourceOccurrenceId` in `POST /activities` + accept→prefilled activity form; daily push stays with Phase 25/26; domain-rules/API-contract doc amendments still pending.
- Recurring schedules — PR 3 accept flow + calendar bugfix (2026-07-04, PR 1+2 merged): `POST /api/v1/activities` gains optional `sourceOccurrenceId`; on success the occurrence is closed (`done` + `activity_id`) in the same transaction via a conditional claim (409 CONFLICT on race, rolls back the activity), validating that the activity place and type match the schedule; the create-activity response gains `closedOccurrence`. Calendar now surfaces a one-day-snoozed occurrence on the next day (previously it kept `scheduled_date` and still showed on the original day with status snoozed). Frontend: calendar occurrences get a "Полей" (accept) action linking to `/activities/new?occurrenceId=`; the activity create page loads the occurrence and pre-fills place, type, targets (new `BulkTargetSelector` `initialScope`/`initialSelectedIds` inputs) and amount minutes into notes, sending `sourceOccurrenceId`. Tests: backend accept/dedup/type-mismatch/409 DB cases + calendar next-day case added — backend 378 pass / 264 skipped, lint+typecheck clean; frontend 286 pass, `ng build` + boundary checks clean. Completes the recurring-schedules feature except the daily push notification (Phase 25/26 integration) and the still-pending domain-rules/API-contract doc amendments.
- Recurring schedules — PR 4 push notifications (2026-07-04, PR 1-3 merged): wires schedule occurrences into the existing Phase 25 delivery worker. Migration `011_schedule_occurrence_notified_at.sql` adds `schedule_occurrences.notified_at` (partial index on pending/snoozed). `PushPort` gains `sendNotification(SendNotificationInput)` sending an NGSW-compatible `{ notification: {...} }` message (web-push + test adapters updated); the payload carries `data.onActionClick.default = navigateLastFocusedOrOpen /calendar`, so Angular NGSW shows the OS notification and opens the calendar on tap — no service-worker code needed. New `OccurrenceDeliveryService` (in the `schedules` module) scans notifiable occurrences (`pending`/`snoozed`, active non-archived schedules), computes the due instant (schedule `time_of_day` in place tz, or `snoozed_until`), sends one notification per due occurrence once per wave (tracked via `notified_at`; re-notifies after a snooze because the new due instant is later), never changes occurrence status and never creates activities. The `ReminderDeliveryWorker` now runs both reminder and occurrence delivery each tick / `runOnce`. Requires the existing `WORKER_ENABLED` + VAPID config. Tests: `occurrence-notification` (7) and `occurrence-delivery.service` (4) unit suites + an `occurrence-delivery.repository` DB test — backend 389 pass / 268 skipped, lint+typecheck clean. This completes the recurring-schedules feature; only the domain-rules/API-contract doc amendments remain.
- Recurring schedules — rolling occurrence-horizon worker (2026-07-11): closed a gap where periodic-task notifications silently stopped after the seeded window. `materializeOccurrences` only ran on schedule create/update/resume, so the ~45-day horizon (`generated_until`) never advanced and a long-running recurring schedule stopped producing `schedule_occurrences` — and therefore push notifications — once the initial window elapsed, violating the "rolling horizon" invariant (domain rules 31.2/31.7). Added a backend-owned `OccurrenceGenerationService` + cross-account `KyselyOccurrenceGenerationRepository` that, on each worker pass, extends every active non-archived schedule whose horizon lags to `today + SCHEDULE_HORIZON_DAYS` in the place timezone; generation is idempotent (`INSERT ... ON CONFLICT DO NOTHING`), bounded by `ends_on`/`max_occurrences` (starts strictly after `generated_until` so existing dates never re-consume the budget), never backfills the past, never touches occurrence status, and never creates activities. Wired into `ReminderDeliveryWorker.runOnce` before the occurrence-delivery scan so occurrences that become due today are materialized and notified in the same pass; `WorkerPassResult` gains an `occurrenceGeneration` summary. No schema, migration, or API-contract changes. Tests: `occurrence-generation.service` (6) unit suite + a gated `occurrence-generation.repository` DB integration test — full backend suite 400 pass / 271 skipped, targeted lint + typecheck clean.
- Recurring schedules — PR 5 source-of-truth doc amendments (2026-07-04, PR 1-4 merged): amended `gardening-helper-domain-rules-and-invariants-v1.md` (new section 31 for schedule/occurrence invariants superseding the "no recurring in v1" scope note; added notification rule 19.6; added allowed/forbidden automation entries in 26.1/26.3) and `gardening-helper-canonical-api-contract-v1.md` (new sections 20A Schedules API + 20B Schedule occurrences API; `sourceOccurrenceId` request + `closedOccurrence` response on POST /activities §17.2; `scheduleOccurrences` in GET /calendar §20.1; transaction-summary rows). Docs-only change. This closes the last outstanding item — the recurring-schedules feature is fully complete.
- Phase 24 implemented: AiApiService (productIngestion/bedPlanning/problemAssist/acceptSuggestion/rejectSuggestion), shared AiSuggestionCard component (OnPush, accept/reject/edit payload, status badge, entity links), AI landing page with three feature cards, ProductIngestionPage (reactive form, suggestion state management), BedPlanningPage (bed/year/candidates form, bed_plan payload renderer), ProblemAssistPage (radio input mode, problem_summary payload renderer, not-a-diagnosis advisory copy), lazy ai.routes.ts, global AI CSS classes, angular.json budget update, and boundary check script extension with AI-specific violation patterns. 206 frontend tests pass.
- Phase 25 implemented: backend push notifications and reminder-delivery worker on `feature/backend-push-worker`. Added `PushPort` with a raw Web Push/VAPID adapter (`web-push`), a deterministic `TestPushAdapter`, and a push-adapter factory that falls back to the test adapter when VAPID credentials are absent or `NODE_ENV=test`. Added the `notifications` module: account-scoped `KyselyPushSubscriptionsRepository` (upsert/reactivate by endpoint, active-only list, deactivate, deactivate-by-endpoint), `NotificationsService`, canonical DTOs, Zod validation, and three thin routes under `/api/v1/push` (`POST /subscriptions`, `GET /subscriptions`, `POST /subscriptions/:subscriptionId/deactivate`) with account derived server-side. Added backend-owned reminder delivery: `KyselyReminderDeliveryRepository` (due `scheduled` reminders joined to tasks; mark `sent`/`failed`), `ReminderDeliveryService` (planned-task-only, sends via `PushPort`, marks reminder status only, never mutates task state, deactivates expired subscriptions; no-active-subscription reminders are marked `failed` not `sent`), a `ReminderDeliveryWorker` scheduler wired opt-in into the API via `WORKER_ENABLED`, and a standalone worker entrypoint (`npm run worker` / `worker:once` / `worker:dev`). Removed the stale phase-09 deferred-feature guard that asserted `PushPort` absence. Docs: `docs/gardening-helper-worker-operations-v1.md`. Tests: 605 backend (incl. push routes + reminder-delivery DB integration, worker/service/validation/boundary units) pass; VAPID private key stays backend-only and redacted. No schema/migration changes (tables pre-existed); canonical push API section 23 preserved.
- Phase 26 implemented: frontend notifications and PWA push registration on `feature/frontend-notifications`. Added a frontend-safe `vapidPublicKey` environment field + `VAPID_PUBLIC_KEY` config token (no private key in frontend). Added the `features/settings/notifications` feature: typed `NotificationsApiService` (register/list/deactivate through the existing `ApiClient`), a testable `BrowserPushSubscriptionService` (capability/permission detection, VAPID key→Uint8Array conversion, `PushManager` subscribe with `userVisibleOnly` + public key, existing-subscription reuse, unsubscribe; no backend calls), and a `/settings/notifications` page rendering permission/support/blocked/unsupported states, an explicit user-initiated enable→register flow, read-only backend device list, deactivate (local unsubscribe scoped to the local endpoint), re-register, and canonical API error display. Added a `Notifications` app-shell nav entry (route-resolution test generalized for nested routes). Extended `scripts/check-pwa-and-boundaries.mjs` with Phase 26 checks (no `push_subscriptions` table access, no reminder timers/payload fields in notification code, no auto permission request at startup) and self-tests. Tasks/calendar/dashboard remain fully usable when notifications are unsupported/denied/disabled; startup never auto-requests permission or auto-registers. Tests: 282 frontend pass; typecheck/lint/build/`check:frontend-boundaries` green. No backend or API contract changes (consumes Phase 25 push API section 23).
- Phase 20 completed frontend dashboard widgets, task list/detail/actions, calendar month/agenda views, typed API services, route wiring, and focused frontend/boundary tests.
- Phase 21 completed backend WeatherPort/adapters, account-scoped place forecast endpoint, rain confirmation endpoint and persistence, canonical DTOs, provider error mapping, and focused regression/static tests.
- Phase 22 completed frontend Weather UX using the Phase 21 backend weather endpoints.

Note: Phase 6 completed the backend growing-structure API for perennials, beds, persistent bed plants, and yearly bed plantings with account-scoped Fastify handlers, canonical envelopes, archive behavior, historical bed occupancy reads, and duplicate same bed/plant/year yearly planting support. Phase 7 completed the Angular frontend garden-structure pages for places, plants, perennials, beds, persistent bed plants, and yearly plantings. Phase 8 completed the backend products and product usage rules APIs with account-scoped Fastify handlers, canonical envelopes, product category/unit validation, product/rule archive behavior, duplicate active product+plant rule enforcement, product/plant/account consistency checks, placeholder-compatible inventory summary fields, and focused validation/service/repository/route/guard tests. Phase 9 completed the backend inventory ledger API with account-scoped inventory overview, product lot listing, transactional lot purchase movement creation, movement history, transactional manual adjustments, audit log writes for inventory mutations, FEFO allocation and shortage/unit policy helpers, validation/DTO mapping, route wiring, and focused unit/API/guard/scope tests. Phase 10 completed the Angular frontend products and inventory pages with typed products/rules/inventory API services, product CRUD/archive UI, product detail with rules/lots/movements, usage rule forms with plant selector, inventory overview/detail, add-lot and manual-adjustment forms, movement-history navigation, visible API errors, and frontend boundary/static tests. Phase 11 completed the backend target resolver with canonical target contracts, validation/DTO helpers, account/place-scoped repository lookups, whole-place/all-group/selected-scope resolution, empty-result and partial-success rejection, transaction-compatible invocation, and focused validation/resolver tests. Phase 12 completed the backend activities list/detail/create APIs with service-owned transaction orchestration, resolved activity targets, product usage validation, FEFO consumption movements, shortage handling, rule-derived quarantine periods, suggested follow-up tasks without reminders, canonical side-effect arrays, and focused route/transaction regression tests. Phase 13 completed the backend audit module foundation, representative critical-operation audit integration, and account-scoped activity inventory correction endpoint with append-only correction movements, lot updates, audit rows, supported-case documentation, and focused validation/route tests. Phase 14 completed the Angular frontend activities flow with typed activity API services, list/detail/create pages, bulk target selector and product usage subforms, create-activity review/submit flow with backend side-effect rendering, route/spec wiring, and frontend regression/static checks. AI, push, and MCP business tools remain deferred. Phase 15 completed the backend problems and observations metadata API with account-scoped list/create/detail/update routes, service-owned place/target/linked activity validation, target label read models, empty Phase 15 photo metadata behavior, and focused validation/DTO/route regression tests. Phase 16 completed backend-mediated problem photo storage with StoragePort, deterministic test storage, Supabase Storage REST adapter boundary, multipart validation, problem-only/account-scoped upload, metadata persistence, cleanup on metadata failure, controlled signed URL detail mapping, and storage/security boundary tests. Phase 17 completed the Angular frontend problems and photos flow with typed `ProblemsApiService` (list/detail/create/update plus multipart `file` photo upload), `/problems` list filters, `/problems/:problemId` detail rendering backend-provided photo URLs and linked activity, `/problems/new` Reactive Forms create page with a reusable single-target `ProblemTargetSelector`, a problem-only `ProblemPhotoUploader` (hidden/disabled for observations, client MIME/size validation as UX only, backend-API upload after problem creation), save-without-photo support, metadata-preserving upload error handling, lazy problems routes, removal of `problems` from the deferred-feature boundary guard, and focused API-service/page regression tests. Phase 18 completed the backend task lifecycle and reminders API with account-scoped canonical task endpoints, manual task creation and patch flows using TargetResolver, transactional suggested-task confirmation and manual planned reminder creation, planned-only reminder boundaries, dismiss/complete/skip transitions without activity auto-creation, audit rows for confirm/dismiss, and focused validation/scheduler/route regression tests. Phase 19 completed the backend calendar and dashboard read APIs with authenticated account-scoped `/api/v1/calendar` and `/api/v1/dashboard` routes, required calendar date-range validation, optional account-authorized place filtering, separate calendar sections for activities/tasks/quarantinePeriods/weatherEvents, dashboard buckets for upcomingTasks/suggestedTasks/activeQuarantinePeriods/recentActivities/openProblems/lowStockProducts/places, read-only Kysely repositories, canonical camelCase DTOs, and focused validation/route/read-only regression tests. Phase 20 completed the Angular frontend tasks, calendar, and dashboard surfaces with typed API services, dashboard widgets, task list/detail/actions, calendar month/agenda views, read-only quarantine/weather summaries, lazy route wiring, and focused frontend/boundary tests. Phase 21 completed backend weather forecast and rain confirmation with WeatherPort/Open-Meteo adapter boundary, deterministic test adapter, account-scoped forecast and confirmation APIs, advisory-only semantics, provider failure mapping, and focused regression/static tests. Phase 22 completed the Angular frontend weather UX with a typed WeatherApiService, `/places/:placeId/weather` forecast page, enabled/disabled/empty/error forecast states, reusable observed-rain confirmation prompt/actions, calendar weather status markers, and focused frontend/boundary/static tests. Phase 23 completed backend AI suggestion workflows with AiPort/ports-and-adapters boundary, deterministic TestAiAdapter, ai_sessions/ai_suggestions DB tables, KyselyAiRepository (account-scoped session+suggestion persistence), AiService (product-ingestion/bed-planning/problem-assist generation, transaction-wrapped accept with product/rule creation via ProductsService, reject), 5 Fastify routes under `/api/v1/ai`, canonical DTOs, Zod v4 validation schemas, provider error mapping to EXTERNAL_SERVICE_ERROR, audit log entries on accept/reject, and a full test suite (26 unit tests + 23 DB integration tests). Phase 24 completed Angular frontend AI Assistant pages with AiApiService (5 typed methods), shared AiSuggestionCard component (OnPush, accept/reject/edit-payload/status-badge/entity-links), AI landing page, ProductIngestionPage (product name + label text form), BedPlanningPage (bed/year/candidates/notes form with inline bed_plan payload renderer), ProblemAssistPage (radio input-mode, problem_summary renderer, not-a-diagnosis advisory), lazy ai.routes.ts wired into app.routes.ts, global AI CSS classes, angular.json budget update to 1 MB warning / 1.5 MB error, boundary check script extended with AI provider SDK/URL and feature mutation pattern checks, and 206 passing frontend tests. Phase 25 through Phase 28 remain not implemented.

## Status Legend

- `[x]` Implemented and merged.
- `[ ]` Not implemented.
- `Task docs ready` means executable task files exist; it does not mean the implementation is complete.
- `Top-level spec only` means the phase has not yet been converted into executable task files.

## Phase Checklist

- [x] Phase 1 - Backend Project Foundation - implemented.
- [x] Phase 2 - Database Migration and Transaction Foundation - implemented.
- [x] Phase 3 - Auth and Account Boundary - implemented.
- [x] Phase 4 - Frontend Project Foundation - implemented.
- [x] Phase 5 - Backend Places and Plants API - implemented.
- [x] Phase 6 - Backend Growing Structure API - implemented.
- [x] Phase 7 - Frontend Garden Structure Pages - implemented.
- [x] Phase 8 - Backend Products and Usage Rules API - implemented.
- [x] Phase 9 - Backend Inventory Ledger API - implemented.
- [x] Phase 10 - Frontend Products and Inventory Pages - implemented.
- [x] Phase 11 - Backend Target Resolver - implemented.
- [x] Phase 12 - Backend Activity Transaction Flow - implemented.
- [x] Phase 13 - Backend Activity Correction and Audit Trail - implemented.
- [x] Phase 14 - Frontend Activities and Create Activity Flow - implemented.
- [x] Phase 15 - Backend Problems and Observations API - implemented.
- [x] Phase 16 - Backend Problem Photo Storage - implemented.
- [x] Phase 17 - Frontend Problems and Photos Flow - implemented.
- [x] Phase 18 - Backend Task Lifecycle and Reminders - implemented.
- [x] Phase 19 - Backend Calendar and Dashboard Read APIs - implemented.
- [x] Phase 20 - Frontend Tasks, Calendar, and Dashboard - implemented.
- [x] Phase 21 - Backend Weather and Rain Confirmation - implemented.
- [x] Phase 22 - Frontend Weather UX - implemented.
- [x] Phase 23 - Backend AI Suggestion Workflows - implemented.
- [x] Phase 24 - Frontend AI Assistant Pages - implemented.
- [x] Phase 24.5 - OpenAI Production AI Provider Adapter - implemented.
- [x] Phase 25 - Backend Push Notifications and Worker Scheduler - implemented on `feature/backend-push-worker` (merged via PR #117).
- [x] Phase 26 - Frontend Notifications and PWA Registration - implemented on `feature/frontend-notifications`.
- [ ] Phase 27 - Deployment and Operations Readiness - not implemented; top-level spec only.
- [ ] Phase 28 - Final Hardening and Acceptance - not implemented; top-level spec only.

## Phase Step Status

### Phase 1 - Backend Project Foundation

- [x] Step 1 - Backend Package and Tooling.
- [x] Step 2 - Fastify App Bootstrap.
- [x] Step 3 - API Envelopes and Error Model.
- [x] Step 4 - Validation Foundation.
- [x] Step 5 - Config and Logger.
- [x] Step 6 - Health Route.
- [x] Step 7 - Foundation Tests and PR Readiness.

### Phase 2 - Database Migration and Transaction Foundation

- [x] Step 1 - Database Dependencies and Config.
- [x] Step 2 - Baseline Migration Runner.
- [x] Step 3 - DB Client Lifecycle and Types.
- [x] Step 4 - Transaction Abstraction.
- [x] Step 5 - Test Database Reset and Fixtures.
- [x] Step 6 - Migration Integrity and Guard Tests.
- [x] Step 7 - Phase 02 Verification and PR Readiness.

### Phase 3 - Auth and Account Boundary

- [x] Step 1 - Auth Types and Port Contract.
- [x] Step 2 - Supabase Auth Adapter Boundary.
- [x] Step 3 - Accounts Repository and Account Lookup.
- [x] Step 4 - Fastify Auth Plugin and Protected Route Context.
- [x] Step 5 - Authenticated Route Test Helpers and Fixtures.
- [x] Step 6 - Auth Account Boundary Tests and Static Checks.
- [x] Step 7 - Phase 03 Verification and PR Readiness.

### Phase 4 - Frontend Project Foundation

- [x] Step 1 - Frontend Workspace and Tooling.
- [x] Step 2 - Angular Material and PWA Baseline.
- [x] Step 3 - App Shell Layout and Navigation.
- [x] Step 4 - Route Placeholders and Initialization.
- [x] Step 5 - Supabase Auth Session Foundation.
- [x] Step 6 - Typed API Client, Interceptors, and Errors.
- [x] Step 7 - Phase 04 Verification and PR Readiness.

### Phase 5 - Backend Places and Plants API

- [x] Step 1 - Module Contracts and Dependency Wiring.
- [x] Step 2 - Places Repository and Service.
- [x] Step 3 - Places Routes and API Contract.
- [x] Step 4 - Plants Repository and Service.
- [x] Step 5 - Plants Routes and API Contract.
- [x] Step 6 - Phase 05 Account Scope and Regression Tests.
- [x] Step 7 - Phase 05 Verification and PR Readiness.

### Phase 6 - Backend Growing Structure API

- [x] Step 1 - Growing Structure Module Contracts and Validation.
- [x] Step 2 - Perennials Repository and Service.
- [x] Step 3 - Perennials Routes and API Contract.
- [x] Step 4 - Beds Repository Service and Current Contents.
- [x] Step 5 - Beds Routes and API Contract.
- [x] Step 6 - Persistent Bed Plants Repository and Service.
- [x] Step 7 - Persistent Bed Plants Routes and API Contract.
- [x] Step 8 - Yearly Bed Plantings Repository and Service.
- [x] Step 9 - Yearly Bed Plantings Routes and API Contract.
- [x] Step 10 - Phase 06 Account Consistency and Regression Tests.
- [x] Step 11 - Phase 06 Verification and PR Readiness.

### Phase 7 - Frontend Garden Structure Pages

- [x] Step 1 - Garden Structure API Services and Feature Scaffold.
- [x] Step 2 - Shared Garden UI Components and Form Patterns.
- [x] Step 3 - Places List/Create/Edit/Archive Pages.
- [x] Step 4 - Place Detail Shell and Overview.
- [x] Step 5 - Plants List/Create/Edit/Archive Pages.
- [x] Step 6 - Perennials Place Pages.
- [x] Step 7 - Beds List Detail and Year Selector.
- [x] Step 8 - Persistent and Yearly Bed Planting Flows.
- [x] Step 9 - Phase 07 Frontend Regression and Boundary Tests.
- [x] Step 10 - Phase 07 Verification and PR Readiness.

### Phase 8 - Backend Products and Usage Rules API

- [x] Step 1 - Products/Rules Module Contracts, Validation, and Route Wiring.
- [x] Step 2 - Products Repository and Service.
- [x] Step 3 - Products Routes and API Contract.
- [x] Step 4 - Product Usage Rules Repository and Service.
- [x] Step 5 - Product Usage Rules Routes and API Contract.
- [x] Step 6 - Product/Rule Account Consistency and Regression Tests.
- [x] Step 7 - Phase 08 Verification and PR Readiness.

### Phase 9 - Backend Inventory Ledger API

- [x] Step 1 - Inventory Module Contracts, Validation, and Route Wiring.
- [x] Step 2 - FEFO Allocator and Shortage Policy Helper.
- [x] Step 3 - Inventory Repository and Overview Reads.
- [x] Step 4 - Inventory Lot Creation Purchase Movement Transaction.
- [x] Step 5 - Movement History and Manual Adjustment Routes.
- [x] Step 6 - Inventory Ledger Account Scope, Rollback, and Guards.
- [x] Step 7 - Phase 09 Verification and PR Readiness.

### Phase 10 - Frontend Products and Inventory Pages

- [x] Step 1 - Product Inventory API Services and Feature Scaffold.
- [x] Step 2 - Product List, Filters, Create/Edit, and Archive Forms.
- [x] Step 3 - Product Detail Shell with Rules, Inventory, Lots, and Movements.
- [x] Step 4 - Usage Rule Create/Edit/Archive Flows with Plant Selector.
- [x] Step 5 - Inventory Overview and Product Inventory Detail Pages.
- [x] Step 6 - Add Lot and Manual Adjustment Forms with Movement-History Refresh.
- [x] Step 7 - Frontend Regression, Boundary, and Error-Display Tests.
- [x] Step 8 - Phase 10 Verification and PR Readiness.

### Phase 11 - Backend Target Resolver

- [x] Step 1 - Target Module Contracts, Validation, and Wiring.
- [x] Step 2 - Target Repository Lookup Helpers.
- [x] Step 3 - Place and Whole-Group Scope Resolution.
- [x] Step 4 - Selected Target Scope Resolution.
- [x] Step 5 - Target Resolver Account, Place, and Archived Regression Tests.
- [x] Step 6 - Phase 11 Verification and PR Readiness.

### Phase 12 - Backend Activity Transaction Flow

Implemented.

- [x] Step 1 - Activities Module Contracts, Validation, and Route Wiring.
- [x] Step 2 - Activities Repository, List, and Detail Reads.
- [x] Step 3 - Create Activity Transaction Header, Targets, and Product Usages.
- [x] Step 4 - Inventory Allocation, Movements, and Shortage Policy.
- [x] Step 5 - Quarantine and Suggested Task Side Effects.
- [x] Step 6 - Activity Transaction Account Scope, Rollback, and Response Tests.
- [x] Step 7 - Phase 12 Verification and PR Readiness.

### Phase 13 - Backend Activity Correction and Audit Trail

Implemented.

- [x] Step 1 - Audit Module Contracts, Repository, and Helper.
- [x] Step 2 - Critical Operation Audit Integration.
- [x] Step 3 - Activity Correction Contract, Validation, and Route.
- [x] Step 4 - Activity Correction Transaction and Compensating Effects.
- [x] Step 5 - Correction/Audit Account Scope, Rollback, and Guards.
- [x] Step 6 - Phase 13 Verification and PR Readiness.

### Phase 14 - Frontend Activities and Create Activity Flow

Implemented.

- [x] Step 1 - Activities API Services and Feature Scaffold.
- [x] Step 2 - Activities List and Detail Pages.
- [x] Step 3 - Bulk Target Selector.
- [x] Step 4 - Product Usage Form Array.
- [x] Step 5 - Create Activity Form and Review Flow.
- [x] Step 6 - Create Activity Submit, Errors, and Side-Effect Summary.
- [x] Step 7 - Frontend Regression, Boundary, and Error-Display Tests.
- [x] Step 8 - Phase 14 Verification and PR Readiness.

### Phase 15 - Backend Problems and Observations API

Implemented.

- [x] Step 1 - Problems Module Contracts, Validation, and Route Wiring.
- [x] Step 2 - Problems Repository and Read Models.
- [x] Step 3 - Problems Service Create/Update and Linked Activity Validation.
- [x] Step 4 - Problems Routes and API Contract.
- [x] Step 5 - Problems Account, Place, Target, and Response Regression Tests.
- [x] Step 6 - Phase 15 Verification and PR Readiness.

### Phase 16 - Backend Problem Photo Storage

Implemented.

- [x] Step 1 - Storage Port, Config, and Adapters.
- [x] Step 2 - Multipart Photo Route and File Validation.
- [x] Step 3 - Problem Photo Upload, Metadata Transaction, and Cleanup.
- [x] Step 4 - Problem Detail Photo URL Mapping.
- [x] Step 5 - Problem Photo Regression, Security, and Boundary Tests.
- [x] Step 6 - Phase 16 Verification and PR Readiness.

### Phase 17 - Frontend Problems and Photos Flow

Implemented.

- [x] Step 1 - Problems API Services and Feature Scaffold.
- [x] Step 2 - Problems List and Detail Pages.
- [x] Step 3 - Create Problem/Observation Form and Target Selection.
- [x] Step 4 - Problem Photo Uploader.
- [x] Step 5 - Problem Submit, Upload Errors, and Detail Photo Display.
- [x] Step 6 - Frontend Regression, Boundary, and Error Tests.
- [x] Step 7 - Phase 17 Verification and PR Readiness.

### Phase 18 - Backend Task Lifecycle and Reminders

Implemented.

- [x] Step 1 - Tasks Module Contracts, Validation, and Route Wiring.
- [x] Step 2 - Tasks Repository Read and Write Models.
- [x] Step 3 - Reminder Scheduler and Service Transaction Workflows.
- [x] Step 4 - Tasks Routes and API Contract.
- [x] Step 5 - Task Status Transition and Reminder Regression Tests.
- [x] Step 6 - Phase 18 Verification and PR Readiness.

### Phase 19 - Backend Calendar and Dashboard Read APIs

Implemented.

- [x] Step 1 - Calendar/Dashboard Module Contracts, Validation, and Route Wiring.
- [x] Step 2 - Calendar Read Repository and Service.
- [x] Step 3 - Dashboard Read Repository and Service.
- [x] Step 4 - Calendar/Dashboard Routes and API Contract.
- [x] Step 5 - Calendar/Dashboard Account Scope, Read-Only, and Response Tests.
- [x] Step 6 - Phase 19 Verification and PR Readiness.

### Phase 20 - Frontend Tasks, Calendar, and Dashboard

Implemented.

- [x] Step 1 - Tasks, Calendar, and Dashboard API Services and Feature Scaffold.
- [x] Step 2 - Dashboard Summary Widgets.
- [x] Step 3 - Tasks List and Detail Pages.
- [x] Step 4 - Task Actions, Errors, and Refresh.
- [x] Step 5 - Calendar Month, Agenda, and Legend.
- [x] Step 6 - Calendar Filters, Item Links, and Read-Only Overlays.
- [x] Step 7 - Phase 20 Frontend Regression, Boundary, and Error Tests.
- [x] Step 8 - Phase 20 Verification and PR Readiness.


### Phase 21 - Backend Weather and Rain Confirmation

Implemented in `feature/backend-weather-rain`.

- [x] Step 1 - Weather Module Contracts, Validation, and Route Wiring.
- [x] Step 2 - Weather Port, Config, and Adapters.
- [x] Step 3 - Weather Repository and Forecast Service.
- [x] Step 4 - Rain Confirmation Service and Route.
- [x] Step 5 - Weather Account, Provider, and Side-Effect Regression Tests.
- [x] Step 6 - Phase 21 Verification and PR Readiness.

### Phase 22 - Frontend Weather UX

Implemented in `feature/frontend-weather`.

- [x] Step 1 - Weather API Services and Feature Scaffold.
- [x] Step 2 - Place Weather Page and Forecast States.
- [x] Step 3 - Rain Confirmation Prompt and Actions.
- [x] Step 4 - Calendar Weather Markers.
- [x] Step 5 - Frontend Regression, Boundary, and Error Tests.
- [x] Step 6 - Phase 22 Verification and PR Readiness.

### Phase 23 - Backend AI Suggestion Workflows

Implemented in `worktree-backend-ai-suggestions`.

- [x] Step 1 - AI Module Contracts, Validation, and Route Wiring.
- [x] Step 2 - AI Port, Config, and Deterministic Adapter.
- [x] Step 3 - AI Session/Suggestion Repository and Persistence.
- [x] Step 4 - AI Suggestion Generation Services and Routes.
- [x] Step 5 - AI Suggestion Accept/Reject Workflows.
- [x] Step 6 - AI Account, Audit, Rollback, and Contract Tests.
- [x] Step 7 - Phase 23 Verification and PR Readiness.


### Phase 24 - Frontend AI Assistant Pages

Implemented. See `docs/implementation-phases/phase-24/`.

- [x] Step 1 - AI API Services and Feature Scaffold.
- [x] Step 2 - Shared AI Suggestion Card and Review State.
- [x] Step 3 - Product Ingestion Page.
- [x] Step 4 - Bed Planning Page.
- [x] Step 5 - Problem Assist Page.
- [x] Step 6 - Phase 24 Frontend Regression, Boundary, and Error Tests.
- [x] Step 7 - Phase 24 Verification and PR Readiness.


### Phase 25 - Backend Push Notifications and Worker Scheduler

Not implemented; task docs ready in `docs/implementation-phases/phase-25/`.

- [x] Step 1 - Notifications Module Contracts, Validation, and Route Wiring.
- [x] Step 2 - Push Subscriptions Repository and Service.
- [x] Step 3 - Push Port, Config, and Adapters.
- [x] Step 4 - Reminder Delivery Worker and Status Workflows.
- [x] Step 5 - Push Worker Regression, Security, and Boundary Tests.
- [x] Step 6 - Worker Ownership Docs and Operational Hooks.
- [x] Step 7 - Phase 25 Verification and PR Readiness.


### Phase 26 - Frontend Notifications and PWA Registration

Implemented on `feature/frontend-notifications`.

- [x] Step 1 - Notifications API Services, Config, and Feature Scaffold.
- [x] Step 2 - Browser Service Worker Push Subscription Support.
- [x] Step 3 - Notification Settings Page and Permission States.
- [x] Step 4 - Subscription Register, Deactivate, and Re-register Flow.
- [x] Step 5 - App Shell PWA Status and Graceful Degradation.
- [x] Step 6 - Phase 26 Frontend Regression, Boundary, and Error Tests.
- [x] Step 7 - Phase 26 Verification and PR Readiness.


## Next Phase Step Checklist

### Phase 23 - Backend AI Suggestion Workflows

Not implemented; task docs ready.

- [ ] Step 1 - AI Module Contracts, Validation, and Route Wiring (`docs/implementation-phases/phase-23/01-ai-module-contracts-validation-and-route-wiring.md`).
- [ ] Step 2 - AI Port, Config, and Deterministic Adapter (`docs/implementation-phases/phase-23/02-ai-port-config-and-deterministic-adapter.md`).
- [ ] Step 3 - AI Session/Suggestion Repository and Persistence (`docs/implementation-phases/phase-23/03-ai-session-suggestion-repository-and-persistence.md`).
- [ ] Step 4 - AI Suggestion Generation Services and Routes (`docs/implementation-phases/phase-23/04-ai-suggestion-generation-services-and-routes.md`).
- [ ] Step 5 - AI Suggestion Accept/Reject Workflows (`docs/implementation-phases/phase-23/05-ai-suggestion-accept-reject-workflows.md`).
- [ ] Step 6 - AI Account, Audit, Rollback, and Contract Tests (`docs/implementation-phases/phase-23/06-ai-account-audit-rollback-and-contract-tests.md`).
- [ ] Step 7 - Phase 23 Verification and PR Readiness (`docs/implementation-phases/phase-23/07-phase-23-verification-and-pr-readiness.md`).

## Update Rules

When implementation work changes progress, update:

- `Last updated`.
- `Current Position`.
- `Phase Checklist`.
- `Phase Step Status` when a phase/step is completed.
- `Next Phase Step Checklist` when the next phase changes.

When only task documents are created for a future phase, do not mark that phase implemented. Record it as `task docs ready`.
