# Периодични графици (Schedules) — дизайн

Дата: 2026-07-03
Статус: одобрен дизайн (ревизиран след Review Agent преглед), готов за implementation plan

## Контекст

Потребителят иска периодичност на дейностите — да настрои за място/леха/дърво повтарящо се
поливане (с опционално количество в минути и час), с богати правила за периодичност (както в
Google Calendar). Тези поводи трябва да се появяват в календара като бъдещи, потребителят да
бъде нотифициран (когато има push нотификации), и от нотификацията/UI да може да:
**отложи с половин ден** (напомняне пак ~13:00), **отложи с 1 ден** (ако на другия ден вече има
същия повод — днешният отпада), **откаже** (discard), или **приеме** — което го води в
предварително попълнена форма за създаване на дейност.

Днес няма нищо подобно: домейн правилата изрично казват „no recurring watering automation in v1".
Това е ново, съзнателно разширение над v1 и изисква изрична промяна на source-of-truth документите
(виж „Амендменти по source-of-truth документите").

### Решения от brainstorming (потвърдени)

- **Push се разделя**: сега строим модела за периодичност + показване в календара + управление в
  UI (snooze/accept/discard в приложението). Реалната дневна push нотификация се закача, когато
  Phase 25/26 (worker + PushPort) бъдат готови.
- **Само поливане за v1**, но моделът е неутрален (виж именуване по-долу).
- **Периодичност — средно ниво**: на всеки N дни; седмично на избрани дни от седмицата; на всеки N седмици.
- **Цел — като дейностите**: пълните scope опции, през съществуващия target resolver.
- **Край на график**: начална дата + опционален край (крайна дата / брой повторения / безкрайно).
- **Количество (минути) — само в графика/бележка**, не пипаме таблицата `activities`.
- **Управление — самостоятелен раздел** „Графици".
- **Редакция на активен график**: промените важат само за бъдещите неприети поводи; миналите/приетите не се пипат.

## Именуване

Таблиците и API са **неутрални** (не са обвързани с „watering"). Поливането е стойност в колоната
`activity_type`.

- Таблици: `schedules`, `schedule_targets`, `schedule_occurrences`
- API: `/api/v1/schedules`, `/api/v1/schedule-occurrences`
- Календар поле: `scheduleOccurrences`
- Frontend раздел: „Графици"

`activity_type` за v1 приема само `'watering'`. Валидира се в service слоя **и** през DB CHECK
(разширяването после е едноредова миграция; DB е финалната предпазна мрежа — домейн правила 22.3/25.4).

## Домейн граница (най-важното)

Периодичните графици **не създават дейности автоматично**.

- Графикът поражда **occurrences** (поводи) — показват се в календара като бъдещи.
- „Приеми" → отваря предварително попълнена форма за дейност (`/activities/new`).
- Реалната дейност се създава само през съществуващия `POST /api/v1/activities` транзакционен flow.
- Поводът се затваря (`done`) чак когато дейността е реално записана.

Така таблицата `activities`, inventory ledger-ът и цялата транзакционна логика остават непокътнати.
Поводите **не** пораждат `task_reminders` редове (инвариант „reminders only for planned tasks" остава в сила).

## Амендменти по source-of-truth документите (в обхвата)

Тъй като CLAUDE.md дава приоритет на Domain Rules (#1) и API Contract (#2), спецификацията **включва**
следните промени по документите, за да няма конфликт при имплементацията:

- `gardening-helper-domain-rules-and-invariants-v1.md`:
  - нова секция за Schedules/Occurrences: поводите са отделна същност (не са tasks, не са activities);
    не създават reminder редове; дейност се създава само през транзакционния flow при приемане;
  - изрично изключение към „no recurring automation in v1";
  - актуализация на нотификационните инварианти 19.3/19.4: бъдещият push job праща и за дължими
    `schedule_occurrences` (когато Phase 25/26 дойдат), без да създава reminder редове.
- `gardening-helper-canonical-api-contract-v1.md`:
  - нови endpoint-и `/schedules`, `/schedule-occurrences`;
  - разширяване на `GET /calendar` с `scheduleOccurrences` (additive);
  - опционален `sourceOccurrenceId` в `POST /activities` + `closedOccurrence` в отговора (additive).

## Модел на данните

Нова миграция `docs/010_schedules.sql`, регистрирана в `backend/src/db/migrations/baseline.ts`
(следва 009). Генерираните типове в `backend/src/db/database.types.ts` се обновяват. Всички
CHECK/guard конструкции по образец на `004_guards_and_triggers_gardening_helper.sql`.

### `schedules`

- `id` uuid PK, `account_id` uuid NOT NULL, `place_id` uuid NOT NULL
- `activity_type` text NOT NULL — CHECK (`'watering'` за v1)
- `name` text NULL, `amount_minutes` int NULL (CHECK > 0), `notes` text NULL
- `target_scope_type` text NOT NULL — преизползва `TargetScopeType` enum (CHECK)
- Периодичност:
  - `frequency` text NOT NULL — CHECK IN (`'every_n_days'`, `'weekly'`)
  - `interval` int NOT NULL DEFAULT 1 — CHECK >= 1
  - `weekdays` int[] NULL — за `weekly`; CHECK (`weekdays <@ ARRAY[0..6]` и непразен когато `frequency='weekly'`)
- `time_of_day` time NOT NULL DEFAULT `'09:00'`
- `starts_on` date NOT NULL, `ends_on` date NULL (CHECK `ends_on >= starts_on`),
  `max_occurrences` int NULL (CHECK > 0)
- `generated_until` date NULL — watermark докъде са материализирани поводи (за idempotent top-up и детерминистично броене)
- `status` text NOT NULL DEFAULT `'active'` — CHECK IN (`'active'`, `'paused'`)
- `archived_at` timestamptz NULL
- `created_at`, `updated_at` timestamptz

### `schedule_targets`

Полиморфно `target_type` + `target_id`, като `activity_targets`; попълва се през `target-resolver`.
Изисква guard trigger (домейн правило 25.6), както другите полиморфни таблици.

- `id`, `schedule_id` (FK, ON DELETE CASCADE — резолюционен snapshot), `account_id`
- `target_type` text (CHECK), `target_id` uuid, `place_id` uuid, `label` text NULL

### `schedule_occurrences`

- `id`, `schedule_id` (FK, **ON DELETE RESTRICT** — пази `done` историята, свързана с activities), `account_id`
- `scheduled_date` date NOT NULL, `scheduled_time` time NOT NULL
- `status` text NOT NULL DEFAULT `'pending'` — CHECK IN
  (`'pending'`, `'snoozed'`, `'done'`, `'skipped'`, `'discarded'`, `'missed'`)
- `snoozed_until` timestamptz NULL, `snooze_type` text NULL — CHECK IN (`'half_day'`, `'one_day'`)
- `activity_id` uuid NULL — FK към `activities`, попълва се при приемане
- `created_at`, `updated_at`
- `UNIQUE(schedule_id, scheduled_date)`
- индекс `(account_id, scheduled_date, status)`

Графиците само се **архивират**, не се трият, така че RESTRICT е практически латентен, но пази
историята при случаен hard delete.

## Timezone семантика

Всички дата/час изчисления са в **timezone на мястото** (`places.timezone`, nullable → fallback `'UTC'`),
по същия модел като `backend/src/modules/tasks/reminder-scheduler.ts` (`localTimeToUtcDate`). Това
покрива и DST коректно — не се смятат ръчни offset-и.

- `time_of_day`, `scheduled_time` — локален час на мястото.
- `snoozed_until` (timestamptz) се изчислява от локален час на мястото → UTC.
- „Изтекъл ден" (за `missed`) и границата на хоризонта се оценяват в timezone на мястото
  (иначе Sofia повод би станал `missed` в 02:00 локално).

## Генериране на occurrences (без worker засега)

Материализираме поводи за **подвижен хоризонт** (~45 дни напред):

- при създаване/редакция на график (генерира до хоризонта, вдига `generated_until`);
- лениво при заявка на календара за бъдещ диапазон (top-up до края на диапазона).

Генераторът (чист, тестваем модул `backend/src/modules/schedules/occurrence-generator.ts`):

- разгъва `frequency`/`interval`/`weekdays` от `starts_on` нататък;
- спазва `ends_on` и `max_occurrences` (`max_occurrences` брои материализирани поводи; `generated_until`
  прави броенето детерминистично, без `COUNT(*)` под конкуренция);
- вмъква с `INSERT ... ON CONFLICT (schedule_id, scheduled_date) DO NOTHING` (idempotent; **не** update —
  не презаписва потребителски решения);
- реконсилира само `pending` редове при редакция: при `PATCH` бъдещите `pending` поводи (по днешна
  граница в place tz) се изтриват и се регенерират спрямо новото правило; `snoozed`/`done`/`skipped`/
  `discarded`/`missed` не се пипат.

**Idempotency при lazy top-up** (календарът е read model, но тук пише — толерируемо):

- top-up тече за **всички** активни (не paused/archived) графици на акаунта, чийто диапазон се сече с
  заявения; `generated_until` прави повторните четения евтин no-op;
- провал в генерирането **не** проваля четенето на календара (логва се, връща наличното);
- `?placeId=` филтърът се прилага към показаните поводи, но top-up-ът не се ограничава до едно място
  (за да няма застоял хоризонт при следваща нефилтрирана заявка).

Когато push worker-ът (Phase 25) дойде, дневната задача сканира дължимите `pending`/`snoozed` поводи,
праща push и дозарежда хоризонта — без промяна в модела.

## Snooze / accept / discard / missed семантика

Всички преходи на повод са **условни UPDATE-и** (защита от race при двойно натискане / два клиента):
`UPDATE schedule_occurrences SET ... WHERE id=$1 AND account_id=$2 AND status IN (<допустими>) RETURNING id`;
нула засегнати редове → `CONFLICT` грешка.

- **Сутрин** (`time_of_day`, default 09:00) — поводът е активен за деня.
- **Отложи с половин ден** → `status='snoozed'`, `snooze_type='half_day'`,
  `snoozed_until = scheduled_date @ 13:00` (place tz). Показва се пак следобед.
- **Отложи с 1 ден** → **на същия ред** (без нов повод): `status='snoozed'`, `snooze_type='one_day'`,
  `snoozed_until = (scheduled_date + 1) @ time_of_day` (place tz).
  Dedup: ако за следващия ден вече има повод от същия график (по правилото), днешният става `discarded`
  вместо да се отлага. (Този вариант избягва конфликт с генератора и не влияе на `max_occurrences`.)
- **Discard** → `status='discarded'`.
- **Приеми** → навигация към попълнена форма за дейност → при успешен запис поводът става `done`.
- **Пропуснат**: `pending` **или** `snoozed` повод, чийто ден е изтекъл (place tz) без действие →
  `status='missed'`; лениво при заявка (или от бъдещия worker), без отделен процес. Показва се приглушен.

Допустими статуси за приемане: `pending`, `snoozed`, **и `missed`** (закъсняло поливане на другата
сутрин е валиден сценарий; транзакционният activity flow валидира всичко останало).

## API (ново, под `/api/v1`)

Нов модул `backend/src/modules/schedules/` (по образец на `activities`/`tasks`): routes, service,
repository, validation (Zod), types, dto. Всичко през `AuthPort`, account-scoped, тънки контролери,
транзакции в service.

Графици:

- `POST /schedules` — създава график **в една транзакция** (резолвва targets → `schedule_targets` →
  генерира начални поводи до хоризонта → вдига `generated_until`)
- `GET /schedules` — списък (филтри място/статус)
- `GET /schedules/:id` — детайл (targets summary + следващи поводи)
- `PATCH /schedules/:id` — редакция (регенерира само бъдещите `pending` поводи)
- `POST /schedules/:id/pause` / `POST /schedules/:id/resume`
- `POST /schedules/:id/archive`

Поводи:

- `GET /schedule-occurrences/:id` — за prefill на формата (виж Frontend)
- `POST /schedule-occurrences/:id/snooze` `{ type: 'half_day' | 'one_day' }`
- `POST /schedule-occurrences/:id/discard`

Затваряне на повода при приемане:

- `POST /activities` получава **опционален** `sourceOccurrenceId`. При успешно създаване на дейността,
  **в същата транзакция**, поводът се затваря чрез условен claim:
  `UPDATE schedule_occurrences SET status='done', activity_id=$new WHERE id=$occ AND account_id=$acc
  AND status IN ('pending','snoozed','missed') RETURNING id`; нула редове → транзакцията се проваля
  (`CONFLICT`). Валидира се `activity.placeId === schedule.place_id` и `activity.type === schedule.activity_type`.
- Отговорът на `POST /activities` добавя `closedOccurrence: { id, status }` (side-effect summary, правило 23.3).

Календар:

- `GET /calendar` се разширява с масив `scheduleOccurrences` за диапазона (additive; същият паралелен
  fetch pattern в `CalendarService`, който вече бе разширяван с `problemDates`/`problems`). Всеки item
  носи достатъчно за визуализация и prefill (place, scope, targets, `amount_minutes`, `activity_type`,
  status, час). Поводите са визуално различими от задачи/дейности (правило 15.2); `missed` е приглушен.

Семантика при pause/resume/archive за съществуващи поводи:

- **pause**: бъдещите `pending`/`snoozed` поводи се изключват от календара и не се дозареждат; `done`/минали остават.
- **resume**: генерирането продължава от днес нататък (place tz); паузираният интервал **не** се backfill-ва.
- **archive**: бъдещите `pending`/`snoozed` поводи стават `discarded`; `done` историята се пази.

## Frontend

Нов lazy feature модул `frontend/src/app/features/schedules/` (routes, api-service, models, pages),
достъпен от нов раздел „Графици":

- **Списък** + създаване/редакция.
- Нов reusable компонент `frontend/src/app/shared/forms/recurrence-form/` (честота / интервал / дни
  от седмицата / начало / край или брой повторения / час / минути). Преизползва `bulk-target-selector`.
- **Календарът** рендира предстоящите `scheduleOccurrences` с бутони: приеми / отложи ½ ден / отложи
  ден / откажи. Действията викат endpoint-ите и опресняват изгледа (signals).
- **Prefill на формата за дейност**: чрез `?occurrenceId=` (по-надеждно и тестваемо от `history.state`);
  `activity-create-page` зарежда повода през `GET /schedule-occurrences/:id` и попълва: `type='watering'`,
  `performedAt=сега`, `amount_minutes` → в бележката, `sourceOccurrenceId`, и целите:
  - за `whole_place` / `all_*` scope изпраща **само scope-а** (пре-резолюцията става в `createActivity`,
    така новодобавени цели се включват, а архивирани — не);
  - за `selected_*` изпраща конкретните ids.
  Днес формата няма prefill — добавя се четене на query param + начална стойност за `bulk-target-selector`.

Обработка на архивирани цели (дългоживеещ график):

- при `selected_*` scope, ако цел бъде архивирана, `target-resolver` би отхвърлил приемането
  (`resolveSelectedTargets` хвърля при неактивна цел). Затова: при генериране/приемане архивираните
  ids се изключват от prefill; ако не остане нито една цел, графикът се **паузира** автоматично с warning.
- при архивиране на **мястото** графикът се паузира автоматично.

Дневната push нотификация с action-бутони и обработката им в service worker-а се **документират като
интеграционна точка** към Phase 25/26 — не се строят в този обхват.

## Декомпозиция на имплементацията

Един свързан дизайн, но за преглед се разбива на 3 последователни PR-а (пази малък diff по критичния
`activities` модул — приоритет #3 в домейн правилата):

1. Миграция `010` + генерирани типове + `schedules` CRUD + `occurrence-generator` + тестове.
2. Действия на поводи (snooze/discard, GET :id, lazy missed) + `scheduleOccurrences` в `GET /calendar`
   + календарен UI с действия + новия feature модул/списък/`recurrence-form`.
3. `sourceOccurrenceId` в `POST /activities` (условен claim + `closedOccurrence`) + prefill на формата
   + end-to-end accept flow.

## Тестове

Backend:

- account scoping на `schedules` и `schedule_occurrences`;
- target резолюция (всички scope типове, cross-place отказ);
- генератор: `every_n_days`, `weekly` с избрани дни, спазване на `ends_on`/`max_occurrences`,
  idempotent (`ON CONFLICT DO NOTHING`), без презаписване на не-`pending` поводи, коректен `generated_until`;
- timezone: `snoozed_until` и `missed` граници в place tz + UTC fallback + DST;
- snooze `half_day` (деня @13:00), snooze `one_day` на същия ред + dedup при съществуващ повод утре;
- условни преходи (race): двоен accept → само един успява (`CONFLICT`);
- discard преход; lazy `pending → missed` и `snoozed → missed`;
- атомарно затваряне на повода (`done` + `activity_id` + `closedOccurrence`) при `POST /activities` с
  `sourceOccurrenceId`, вкл. rollback при провал на създаването и валидация place/type;
- pause/resume/archive ефект върху бъдещи поводи; архивирана цел/място → auto-pause;
- `GET /calendar` shape с `scheduleOccurrences` (backward-compatible).

Frontend:

- създаване на график (валидни/невалидни правила за периодичност през `recurrence-form`);
- рендиране на поводи в календара + действия (snooze/discard/accept);
- prefill на формата през `?occurrenceId=` (scope-only vs concrete ids) и успешен запис, който затваря повода.

## Засегнати/нови файлове (ориентир)

Нови:

- `docs/010_schedules.sql`
- `backend/src/modules/schedules/` (routes, service, repository, validation, types, dto,
  `occurrence-generator.ts` + тестове)
- `frontend/src/app/features/schedules/`
- `frontend/src/app/shared/forms/recurrence-form/`

Променяни:

- `backend/src/db/migrations/baseline.ts` (регистрира 010)
- `backend/src/db/database.types.ts`
- `backend/src/modules/activities/*` (опционален `sourceOccurrenceId` + условен claim + `closedOccurrence`)
- `backend/src/modules/calendar/*` (`scheduleOccurrences` + lazy top-up)
- `frontend/src/app/app.routes.ts` (раздел „Графици")
- `frontend/src/app/features/calendar/*` (рендиране + действия)
- `frontend/src/app/features/activities/pages/activity-create-page/*` (prefill)
- `docs/gardening-helper-domain-rules-and-invariants-v1.md` (амендменти)
- `docs/gardening-helper-canonical-api-contract-v1.md` (нови endpoint-и / разширения)
- `docs/gardening-helper-implementation-status-handoff.md` (статус)

## Верификация (end-to-end)

1. Мигриране: `010_schedules.sql` през migrator-а; типовете се генерират.
2. Backend тестове (Vitest) — групите по-горе, вкл. транзакционните и race тестовете.
3. Frontend тестове — за новите компоненти.
4. Ръчно: седмичен график (пон/сряда/петък, 09:00, 20 мин) за „всички лехи" → поводите се появяват в
   календара → snooze ½ ден → повод се мести на 13:00 → snooze 1 ден на друг → отива утре (или discard
   при дублат) → приеми трети → отваря се попълнена форма → запис → поводът става `done` и изчезва от
   предстоящите.
