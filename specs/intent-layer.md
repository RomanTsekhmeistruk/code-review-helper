# Intent Layer — spec та план реалізації

Статус: **чернетка плану, реалізацію не розпочато** (2026-12-03).

## Прийняті рішення
- Intent визначається автоматично перед рев'ю, якщо його немає або він застарів (кеш за `head_sha`); також доступний ручний re-derive.
- Серйозні out-of-scope проблеми зводяться рівно до одного сигналу.
- Виклик класифікатора не пишеться в `agent_runs`; метрики лише в `pr_intent` і логах.
- Зовнішні посилання (Jira, Notion тощо) не fetch'иться: статус `unavailable` + `missing_context`.

## Відкрите
- Читання spec за `headSha` замість робочої копії клону.
- Конкретні ліміти (кількість джерел, символи, cap confidence) і перевірка дефолтної моделі в каталозі OpenRouter.

---

# Development Plan: Intent Layer (класифікатор наміру PR → scope-aware рев'ю)

> Розділи A–J із запиту розкладено так: **J** у §4, **A–H** у §5 (кроки згруповано за A–H), **I** у §6 і §9, acceptance criteria з **H** у §7.

## 1. Мета і що не робимо

**Що будуємо**
- Окремий дешевий LLM-виклик, класифікатор наміру. Модель flash-класу йде через OpenRouter і повертає структурований Intent: `summary`, `in_scope[]`, `out_of_scope[]`, `risk_areas[]`, `confidence`, `missing_context[]`, `sources[]` (кожне джерело має статус `used | unavailable | skipped`).
  - Вхід: title, body, linked issue, spec/plan із того самого репозиторію, список файлів і hunk headers.
  - Тіла diff у класифікатор не передаються.
- Intent зберігається в існуючій таблиці `pr_intent`: розширюємо її, нову не створюємо. Кнопка «Re-derive» запускає визначення повторно. Ознака `stale` з'являється, коли head PR змінився.
- Intent передається в рев'ю двома шляхами:
  - структурованою untrusted-секцією в промпті рев'юера;
  - чистим фільтром у `reviewer-core`, який відкидає out-of-scope findings, але лишає один сигнал про найсерйознішу проблему поза scope.
- Картка Intent на вкладці Overview (Intent / In scope / Out of scope / Risk areas + confidence + брак контексту) і кнопка повторного визначення.
- Окремий вибір моделі класифікатора. Механізм `feature_models.review_intent` уже є, змінюється лише дефолт.
- Структуровані логи двох окремих викликів: класифікатора і основного рев'ю.

**Що не будуємо**
- Не робимо fetch довільних зовнішніх URL (Jira, Notion, Confluence, gist тощо). Такі посилання записуються як `unavailable` з причиною і додаються в `missing_context`. Обґрунтування в §5-A.
- Не беремо issues з інших репозиторіїв і не робимо універсального HTTP-fetcher.
- Не чіпаємо `pr_brief` / `PrBrief`, блоки Blast / Risks brief і e2e-флоу. Сидовані флоу не викликають LLM, див. `e2e/AGENTS.md`.
- Не автоматизуємо re-run за webhook чи polling. Re-run ручний, плюс автоматичне визначення перед рев'ю, якщо intent відсутній або застарів (рішення в §9).

## 2. Зачеплені модулі

| Package | Area / files | Навіщо | Уроки з INSIGHTS.md (дати) |
|---|---|---|---|
| server | `src/vendor/shared/contracts/{brief,platform,findings,trace,review-api}.ts`, `src/vendor/shared/adapters.ts` (DiffHunk) | Контракти Intent, IntentRecord, Finding.scope, PromptAssembly.intent, дефолт моделі | root 2026-11-24: дві копії `@devdigest/shared` розійшлися (5 файлів, зокрема `trace.ts`, `adapters.ts`) |
| server | `src/db/schema/reviews.ts:48-55` (`prIntent`), `findings`; нова міграція | Нові колонки | server 2026-11-24: `pr_intent` лежить як заготовка для майбутніх milestone. server 2026-11-25: `pnpm db:migrate` нічого не робить, якщо в шляху є пробіли (у цього репо вони є). server 2026-11-24 (cost): Drizzle повертає `numeric` як string |
| server | новий `src/modules/intent/` (routes/service/repository/helpers/sources), `modules/index.ts`, `platform/container.ts` | Класифікатор, джерела, API | server 2026-11-30: існуючі порушення шарів зафіксовано як baseline; нові модулі мають бути чистими |
| server | `src/modules/reviews/run-executor.ts`, `repository/pull.repo.ts`, `helpers.ts` | Інжекція intent, логування, persist `scope` | server 2026-11-24: `tool_calls` у trace синтетичні |
| server | `src/adapters/git/diff-parser.ts:46` | Захопити текст hunk header | — |
| reviewer-core | `src/prompt.ts`, `src/review/run.ts`, новий `src/scope.ts`, `src/index.ts` | Секція intent у промпті, scope-фільтр | rc 2026-11-24: дефолт single-pass. rc 2026-11-29: мовне правило живе в `assemblePrompt`, а не в промптах агентів (той самий підхід для scope-правила) |
| client | `src/vendor/shared/**` (дзеркало), `lib/hooks/`, `lib/feature-models.ts`, `OverviewTab/`, новий `IntentCard/`, `FindingCard/`, `messages/en/*.json`, `page.tsx` | UI | client 2026-11-24: `apiFetch` ставить JSON content-type лише коли є body (POST re-derive без body). client 2026-11-29: window-шорткати й `data-no-shortcuts` стосуються FindingsPanel, не Overview |

## 3. Архітектурні обмеження

- Залежності йдуть лише всередину. `service.ts` / `run-executor.ts` не імпортують `drizzle-orm`, `src/db/**`, `src/adapters/**` і не читають `process.env`. Джерело: `onion-architecture` SKILL.md, Hard rules 1.
- Новий модуль має `service.ts` + `repository.ts`. Routes лише розбирають запит, викликають сервіс і повертають результат. Модуль реєструється в `modules/index.ts`. Джерела: `onion-architecture` правило 2; `server/AGENTS.md:18`.
- Модуль не імпортує `repository.ts` іншого модуля, крос-модульний доступ іде через сервіс або фасад, доступний через `container`. Джерела: `onion-architecture` правило 4; `platform/container.ts:70-72`.
- Адаптери й репозиторії створюються лише в `container.ts`. Кожен новий порт отримує mock в `adapters/mocks.ts`. Джерела: `onion-architecture` правило 6; `server/AGENTS.md:20`.
- Валідація лише через route `schema: { params, body }`, без `Schema.parse(req.body)`. Джерело: `server/AGENTS.md:19`.
- Секрети беруться лише через `container.secrets`, LLM-провайдери через `container.llm('openrouter')`. Джерела: `server/AGENTS.md:21`; `container.ts:165-173`.
- Тест, що імпортує `test/helpers/pg.ts`, мусить називатися `*.it.test.ts`. Джерело: `server/AGENTS.md:22`.
- `reviewer-core` не робить I/O. Усі untrusted дані (а derived intent теж untrusted, бо походить з тексту автора) проходять через `wrapUntrusted`. Захист від injection дає `INJECTION_GUARD`, а не пошук ключових слів. Джерела: `reviewer-core/AGENTS.md:17-20`; `prompt.ts:16-28`, де guard уже згадує «derived intent/scope».
- Усе, що споживач бере з reviewer-core, експортується з `reviewer-core/src/index.ts`. Джерело: `reviewer-core/AGENTS.md:14`.
- Zod лише 3.x. Схема для LLM structured output конвертується через `zodResponseFormat` у strict-режимі, тому опційні поля LLM-схеми робимо через `.nullable()`/`.nullish()`, як `Finding.suggestion`/`kind`. Джерела: root `AGENTS.md`; `reviewer-core/src/llm/structured.ts:19-22`; `findings.ts:56-58`. Що strict не приймає `.optional()`, це мій висновок, не перевірено.
- Існуючі файли міграцій не редагуємо. Нова міграція з'являється лише через `pnpm db:generate`, застосовується через `pnpm db:migrate` з обходом проблеми пробілів. Таблиці не видаляємо. Джерела: root `AGENTS.md`; server INSIGHTS 2026-11-25. Скіл `drizzle-orm-patterns` (рядок 114) радить `push` для dev, але в цьому проєкті він заборонений.
- Клієнт: дані йдуть шляхом компонент → хук у `lib/hooks` → `api`. UI імпортується лише з barrel `@devdigest/ui`. Рядки інтерфейсу йдуть через `useTranslations`. Форма папки компонента: `Name.tsx`, `index.ts`, `styles.ts`, `Name.test.tsx`. Джерело: `client/AGENTS.md:15-18`.
- Клієнт імпортує з `@devdigest/shared` лише типи. Runtime-значення дзеркалиться в `lib/` (див. `FEATURE_MODELS`). Джерело: `client/src/lib/feature-models.ts:3-12`.
- Query keys: прості масиви від загального до конкретного, без factories. Нові `export *` barrels заборонені. Джерело: `frontend-ui-architecture` SKILL.md, Rules.
- Ніколи не запускати `docker compose down -v`. Lockfiles вручну не редагувати. Нові залежності не потрібні.

## 4. Skills для implementer (J)

| Skill | Навіщо | Кроки |
|---|---|---|
| `zod` | Контракти Intent / IntentRecord / Finding.scope, strict-сумісна LLM-схема | 1, 2 |
| `typescript-expert` | Типи DTO, мапінг рядок → контракт, звуження типів | 1–9 |
| `onion-architecture` | Новий модуль `intent`, порт джерел, фасад у container | 4, 5, 6 |
| `drizzle-orm-patterns` | Колонки `pr_intent`/`findings`, upsert. Лише `generate` + `migrate`, не `push` | 3, 4 |
| `postgresql-table-design` | Типи колонок (jsonb, double precision, numeric, timestamptz), дефолти | 3 |
| `fastify-best-practices` | Маршрути GET/POST `/pulls/:id/intent`, rate limit, схеми | 5 |
| `security` | Розбір посилань, SSRF (allowlist, без зовнішнього fetch), відсутність секретів у логах, prompt injection через intent | 4, 7 |
| `frontend-ui-architecture` | Розміщення `IntentCard`, хуків, helpers | 8, 9 |
| `react-best-practices` | Стан картки, mutation, без дублювання server state | 8 |
| `next-best-practices` | Межа client component (`"use client"` на сторінці) | 8 |
| `react-testing-library` | `IntentCard.test.tsx`, тест на бейдж FindingCard | 8, 9 |
| `mermaid-diagram` | Діаграма послідовності в specs (за потреби) | 0 |
| `engineering-insights` | Завершальний крок | 10 |

`pr-self-review` не входить у кроки implementer'а. Це окремий gate перед PR.

## 5. Кроки

### Крок 0 — Spec (опційно, за прецедентом `specs/run-cost.md` + `.plan.md`)
- Package: root `specs/`
- Files: `specs/intent-layer.md` (create): вимоги 1–7 і діаграма нижче. Сам план зберігає головна розмова.
- Skills: `mermaid-diagram`
- Done when: spec закомічено поруч із планом.

---

### A. Джерела даних

**Що вже є (перевірено)**

| Дані | Де | Примітка |
|---|---|---|
| title, author, number, headSha, base, **body** | `pull_requests` (`db/schema/pulls.ts:16-26`), рядок через `ReviewRepository.getPull` (`repository/pull.repo.ts:9-19`) | `body` оновлюється в `GET /pulls/:id` (`modules/pulls/routes.ts:224-233`) |
| Список файлів + additions/deletions + patch | `pr_files` (`pulls.ts:36-45`); `UnifiedDiff.files[].hunks[]` через `loadDiff` (`reviews/diff-loader.ts:12-30`) | `DiffHunk` має `oldStart/oldLines/newStart/newLines` (`vendor/shared/adapters.ts:175-183`), але **не має тексту контексту** hunk header (`@@ … @@ function foo`): regex у `adapters/git/diff-parser.ts:46` його відкидає |
| Linked issue | `GitHubClient.getIssue` (`adapters.ts:164`, `octokit.ts:351-364`); `resolveLinkedIssue` (`octokit.ts:127-135`) повертає `PrDetail.linked_issue` | Regex `(?:closes\|fixes\|resolves)?\s*#(\d+)` бере **перший** `#N` у тексті. `linked_issue` **не зберігається** в БД, він є лише в live-відповіді. Mock: `adapters/mocks.ts:233-235` |
| Файли репозиторію (spec/plan) | `GitClient.readFile` (`adapters.ts:226`, `simple-git.ts:267-276`) з перевіркою realpath (S6) | Читає **робочу копію клону**, а не `headSha` PR (див. §9) |
| Таблиця intent | `pr_intent` (`schema/reviews.ts:48-55`, міграція `0000_init.sql:234-239`): `pr_id` PK, `intent` text, `in_scope`/`out_of_scope` jsonb | Repo-функції `upsertIntent`/`getIntent` (`pull.repo.ts:49-68`, `repository.ts:128-136`) **ніде не викликаються** (перевірено `grep`) |
| Контракт `Intent` | `contracts/brief.ts:9-14` (`intent`, `in_scope`, `out_of_scope`); `PrIntentRecord` (`review-api.ts:60-61`) | Використовується в `PrBrief` (`brief.ts:116-121`) і `test/contracts.test.ts:68-71` |
| Вибір моделі | `FeatureModelId 'review_intent'` (`platform.ts:14-20`, `52-57`); `resolveFeatureModel` (`modules/settings/feature-models.ts:51-57`); UI-пікер `SettingsModels.tsx:30-33` пише `{provider:'openrouter', model}` | Дефолт зараз `openai / gpt-4.1` (не flash і не OpenRouter). `resolveFeatureModel` ніде не викликається |
| Оцінка токенів | `container.tokenizer.count(text)` (`adapters/tokenizer/index.ts:16-18`, `container.ts:130-134`) | — |

**Чого бракує**
- Тексту hunk header у `DiffHunk`.
- Розбору посилань з body: issue-ref, same-repo GitHub URL (`/issues/N`, `/blob/<ref>/<path>`), відносні шляхи `*.md` у `specs/`/`docs/`.
- Колонок для confidence / sources / missing_context / risk_areas / model / head_sha / метрик.
- Сервісу, маршрутів і UI.
- Сервер не має маршруту Project Context: клієнтський `useContextFiles` викликає `/repos/:id/context` (`client/src/lib/hooks/core.ts:122-129`), але відповідного маршруту в `server/src/modules` немає. Тому spec беремо **лише з посилань у PR/issue**.

**Звідки брати ticket/spec (політика v1)**

| Тип посилання в body / issue body | Дія | Статус у `sources` |
|---|---|---|
| `#N`, `closes #N`, `https://github.com/<owner>/<repo>/issues/N` того самого репо | `github.getIssue(repoRef, N)` | `used`, або `unavailable` (404/помилка/немає токена) |
| `https://github.com/<owner>/<repo>/blob/<ref>/<path>` того самого репо; відносний `specs/…md`, `docs/…md` | `git.readFile(repoRef, path)` (contained), cap розміру | `used` / `unavailable` (немає клону, файл відсутній, escape) |
| Будь-який інший хост або інший репозиторій | **Не fetch'имо** | `unavailable` з причиною `external_not_fetched`, додається в `missing_context` |

Правило 7: недоступне джерело ніколи не замінюється вигадкою. Сервіс записує його в `sources[].status='unavailable'` і `missing_context[]` детерміновано, а не з тексту LLM. Класифікатору прямо передаємо список недоступних джерел і забороняємо домислювати їхній зміст (trusted-інструкція в системному промпті класифікатора).

**SSRF і безпека**
- v1 не має вихідних HTTP-запитів на URL, контрольовані автором PR: GitHub лише через Octokit-порт на `api.github.com`, файли лише з клону. Клас SSRF-атак закрито за побудовою.
- Same-repo перевірка: `owner/name` з URL нормалізуються (lowercase) і порівнюються з `repos.owner/name`. Шляхи з `..`, абсолютні шляхи й `\0` відкидаються ще до `readFile`. `readFile` додатково перевіряє realpath (`simple-git.ts:268-274`).
- Ліміти: не більше N джерел на PR (константа, напр. 5) і cap символів на джерело й на весь промпт класифікатора. Для spec-файлів читати лише текстові розширення (`.md`, `.txt`, `.mdx`). Конкретні значення лишаю на implementer, вони мають жити в `modules/intent/constants.ts`.
- Issues з інших репозиторіїв не читаємо: PAT може мати доступ до приватних репо, і їхній вміст потрапив би в LLM (data exfiltration через PR body).
- Майбутній зовнішній fetch, поза scope v1: окремий порт `LinkFetcher` + адаптер + mock. Вимоги до нього: allowlist хостів, лише https, DNS-резолв з блокуванням loopback/private/link-local (169.254.169.254) і IPv6-аналогів, без редиректів або з повторною перевіркою кожного, timeout, cap розміру, лише text content-type. Позначити для security review.

### Крок 1 — Контракти (shared, server — source of truth)
- Package: server
- Files:
  - `server/src/vendor/shared/contracts/brief.ts` (modify, рядки 8-14):
    - перейменувати поле `Intent.intent` на `summary`;
    - додати `risk_areas: z.array(z.string())`, `confidence: z.number().min(0).max(1)`, `missing_context: z.array(z.string())`.
    - Додати `IntentSourceKind = z.enum(['pr_title','pr_description','linked_issue','spec','file_list','hunk_headers'])`, `IntentSourceStatus = z.enum(['used','unavailable','skipped'])`, `IntentSource = z.object({ kind, ref: z.string(), status, reason: z.string().nullable() })`.
    - Окремо додати `IntentClassification`, тобто LLM-output схему: `summary`, `in_scope`, `out_of_scope`, `risk_areas`, `confidence`, `missing_context`. Без `sources`, бо їх рахує сервер, а не LLM.
  - `server/src/vendor/shared/contracts/review-api.ts:59-61` (modify): `PrIntentRecord = Intent.extend({ pr_id, sources: z.array(IntentSource), model: z.string().nullable(), provider: z.string().nullable(), head_sha: z.string().nullable(), stale: z.boolean(), derived_at: z.string() })`. Додати `IntentDeriveResponse = PrIntentRecord`.
  - `server/src/vendor/shared/contracts/findings.ts:47-62` (modify): `scope: z.enum(['in_scope','out_of_scope']).nullish().describe('…relative to the derived PR intent; null when no intent was provided')`.
  - `server/src/vendor/shared/contracts/trace.ts:39-53` (modify): `PromptAssembly.intent: z.string().nullish()`.
  - `server/src/vendor/shared/contracts/platform.ts:51-57` (modify): дефолт `review_intent` змінити на `defaultProvider: 'openrouter'`, `defaultModel: 'deepseek/deepseek-v4-flash'`. Значення взято з дефолту `onboarding` (`platform.ts:45-50`) і з `docs/agent-prompts/choosing-a-model.md`.
  - `server/src/vendor/shared/adapters.ts:175-183` (modify): `DiffHunk.header?: string` (текст після другого `@@`).
- Skills: `zod`, `typescript-expert`
- Tests: `server/test/contracts.test.ts:68-71` (unit), оновити `Intent.parse({ summary, … })`, додати кейси `IntentClassification`, `PrIntentRecord`, `Finding` з `scope: null` і без `scope`.
- Verify (з `server/`): `pnpm typecheck && pnpm exec vitest run test/contracts.test.ts`
- Done when: typecheck зелений. `PrBrief` компілюється з новим `Intent`, бо `PrBrief` ніде в коді не будується; перевірити `git grep -n "PrBrief" server/src`.

### Крок 2 — Дзеркало контрактів у client
- Package: client
- Files: `client/src/vendor/shared/contracts/{brief,review-api,findings,platform}.ts`, `client/src/vendor/shared/contracts/trace.ts` (modify); `client/src/lib/feature-models.ts:21-27` (modify, той самий дефолт); `client/src/lib/types.ts` (modify, реекспорт типів `PrIntentRecord`, `Intent`, `IntentSource`).
- Порядок дій:
  1. Перед правками: `diff -rq server/src/vendor/shared client/src/vendor/shared`. Очікується рівно 5 відмінностей: `adapters.ts`, `eval-ci.ts`, `knowledge.ts`, `productionize.ts`, `trace.ts`.
  2. `brief.ts`, `review-api.ts`, `findings.ts`, `platform.ts` зараз ідентичні, тож їх можна скопіювати з server.
  3. `trace.ts` дрейфнув (лише коментарі `PromptAssembly`), тому туди точково додати поле `intent`, файл не перезаписувати.
  4. `adapters.ts` не чіпати, бо клієнт не використовує `DiffHunk` (`grep` по `client/src` поза vendor нічого не знайшов).
  5. Після правок `diff -rq` має показувати ті самі 5 файлів, і не більше.
- Skills: `zod`, `typescript-expert`
- Tests: існуючі клієнтські тести; fixtures `Partial<FindingRecord>`/`ReviewRecord` перевірити на поле `scope` (nullish, тож не обов'язкове).
- Verify (з кореня): `diff -rq server/src/vendor/shared client/src/vendor/shared`; з `client/`: `pnpm typecheck && pnpm test`
- Done when: список відмінностей не змінився, typecheck і тести зелені.

---

### B. Послідовність викликів (end-to-end)

```mermaid
sequenceDiagram
  participant UI as Client (Overview / Run Review)
  participant API as Fastify routes
  participant IS as IntentService
  participant SRC as IntentSources (GitHub getIssue / git readFile)
  participant LLM1 as OpenRouter (flash: review_intent)
  participant EX as ReviewRunExecutor
  participant RC as reviewer-core
  participant LLM2 as Agent LLM (review)

  alt Ручний re-derive
    UI->>API: POST /pulls/:id/intent
    API->>IS: derive(workspaceId, prId, log)
  else Перед рев'ю
    UI->>API: POST /pulls/:id/review
    API-->>UI: runIds (fire-and-forget)
    API->>EX: executeRuns
    EX->>EX: loadDiff
    EX->>IS: ensureFresh(pull, repo, diff, runLog)
    Note over IS: cached if head_sha == pull.headSha
  end
  IS->>SRC: extractRefs(body) → getIssue / readFile (same-repo only)
  SRC-->>IS: sources (used / unavailable)
  IS->>LLM1: CALL #1 completeStructured(IntentClassification) — title, body, issue, specs, files + hunk headers (no diff bodies)
  LLM1-->>IS: intent + tokens + cost
  IS->>IS: confidence cap (empty body) + missing_context from unavailable
  IS->>IS: upsert pr_intent + log "intent.classify"
  IS-->>EX: PrIntentRecord | undefined (degrade on error)
  loop each agent
    EX->>RC: reviewPullRequest({..., intent})
    RC->>LLM2: CALL #2 completeStructured(Review) with "## PR intent" section
    RC->>RC: groundFindings → applyScopeFilter (one out-of-scope signal)
    RC-->>EX: outcome (+ scopeDropped)
    EX->>EX: persist + log "review.agent" + trace.prompt_assembly.intent
  end
```

Ключові рішення:
- Класифікатор вбудовується в `executeRuns` (`run-executor.ts:95-105`) **після** `loadDiff` і **до** циклу агентів, як спільна pre-work. Коментарі в коді вже передбачають «diff + intent» (`run-executor.ts:39`, `62-64`; `platform/run-logger.ts:7`, `16`).
- Помилка класифікатора **не валить** рев'ю. Подія `runLog.info('intent: classifier failed — …')`, далі рев'ю без intent, і промпт ідентичний поточному. Це за зразком `buildCallersDigest` (`run-executor.ts:336-343`).
- Для OpenRouter використовуються окремі `sessionId`: `${owner}/${name}#${n}:intent` для класифікатора і поточний `…:${agent.name}` для рев'ю (`run-executor.ts:207`).

### Крок 3 — Схема БД і міграція (C)
- Package: server
- Перевірено: `pr_intent` уже існує (`schema/reviews.ts:48-55`). Нова таблиця не потрібна, колонки `intent` не перейменовуємо, бо rename у `drizzle-kit generate` вмикає інтерактивне питання rename/create. Контракт `summary` мапиться на колонку `intent` у репозиторії.
- Files: `server/src/db/schema/reviews.ts` (modify):
  - `prIntent` додати колонки:
    - `confidence: doublePrecision('confidence')`, nullable;
    - `riskAreas: jsonb('risk_areas').$type<string[]>().notNull().default(sql\`'[]'::jsonb\`)`;
    - `missingContext: jsonb('missing_context').$type<string[]>().notNull().default(sql\`'[]'::jsonb\`)`;
    - `sources: jsonb('sources').$type<IntentSourceRow[]>().notNull().default(sql\`'[]'::jsonb\`)`;
    - `provider: text('provider')`, `model: text('model')`;
    - `headSha: text('head_sha')`;
    - `tokensIn: integer('tokens_in')`, `tokensOut: integer('tokens_out')`;
    - `costUsd: numeric('cost_usd', { precision: 12, scale: 6 })`, як у `runs.ts:22`;
    - `derivedAt: timestamp('derived_at', { withTimezone: true }).defaultNow().notNull()`.
  - `findings` додати `scope: text('scope')`, nullable.
  - Імпорт `numeric` додати в рядок 2.
- Команди (з `server/`, Postgres з **кореневого** `docker-compose.yml`):
  1. `pnpm db:generate` створить новий `src/db/migrations/0011_*.sql` + `meta/0011_snapshot.json` + запис у `_journal.json`. Існуючі `0000`–`0010` не редагувати.
  2. Переглянути SQL: лише `ALTER TABLE … ADD COLUMN`, жодних `DROP`.
  3. `pnpm db:migrate`. Шлях репо містить пробіли, тому за INSIGHTS 2026-11-25 це нічого не зробить, і треба використати обхід: `pnpm exec tsx -e "import('./src/db/migrate.ts').then(m => m.runMigrations(process.env.DATABASE_URL))"`. Виправлення `migrate.ts:37` через `pathToFileURL` можливе, але це окрема зміна поза цим планом.
- Skills: `drizzle-orm-patterns`, `postgresql-table-design`
- Tests: перевіряються через it-тест у кроці 4.
- Verify: `psql … -c '\d pr_intent'` і `-c '\d findings'` показують нові колонки; `git status server/src/db/migrations` показує лише нові файли і змінений `_journal.json`.
- Done when: колонки існують у dev-БД, `git diff` по `0000`–`0010` порожній.

### Крок 4 — Модуль `intent`: repository, sources, helpers (C/A)
- Package: server
- Files:
  - `server/src/modules/intent/repository.ts` (create): `IntentRepository` з методами `get(prId): PrIntentRow→domain`, `upsert(prId, data)`. Мапінг колонка `intent` → `summary`; `numeric` перетворюється через `Number()`/`String()` (INSIGHTS 2026-11-24). Drizzle-типи назовні не виходять.
  - `server/src/modules/reviews/repository/pull.repo.ts:47-68` і `repository.ts:128-136` (modify): видалити невикористані `upsertIntent`/`getIntent`. Перед видаленням підтвердити `git grep -n "upsertIntent\|getIntent" server/` (зараз викликів немає). Коментар `repository.ts:7` про «owns pr_intent» оновити.
  - `server/src/modules/intent/helpers.ts` (create, pure):
    - `extractSourceRefs(text, repo)` → `{ issues: number[], repoPaths: string[], external: string[] }`;
    - `formatFileManifest(diff)` → рядки `path (+a/−d)` + `@@ -o,l +n,l @@ <header>`;
    - `applyConfidencePolicy(llmConfidence, { emptyBody, unavailableCount })`: порожній body або недоступні джерела обмежують confidence зверху (cap, напр. ≤ 0.5; значення вирішує implementer у constants);
    - `buildMissingContext(sources)`.
  - `server/src/modules/intent/constants.ts` (create): ліміти символів, максимальна кількість джерел, дозволені розширення, `INTENT_SCHEMA_NAME='IntentClassification'`.
  - `server/src/modules/intent/sources.ts` (create, application): `resolveSources(github, git, repoRef, pull, refs)` через порти `GitHubClient`/`GitClient` (передаються з container), повертає `{ texts, sources: IntentSource[] }`.
  - `server/src/adapters/git/diff-parser.ts:46-58` (modify): до regex додати групу `(.*)$` і писати `header` у hunk.
  - `server/src/platform/container.ts` (modify): `get intentRepo()` за зразком `reviewRepo` (`container.ts:101-103`).
- Skills: `onion-architecture`, `drizzle-orm-patterns`, `security`, `typescript-expert`
- Tests:
  - `server/test/intent-helpers.test.ts` (unit): `#12`, `closes #12`, same-repo `/issues/12`, `/blob/main/specs/x.md`, відносний `specs/x.md`, чужий хост → `external`, чужий репо → `external`, `../../etc/passwd` відкидається; confidence cap при порожньому body; маніфест не містить рядків `+`/`-` з diff.
  - `server/test/diff-parser-header.test.ts` (unit; або доповнити існуючий тест парсера, якщо він є, бо не перевірено): `@@ -1,3 +1,4 @@ function foo()` → `header: 'function foo()'`.
  - `server/test/intent.it.test.ts` (*.it.test.ts, testcontainers): upsert/get roundtrip, `cost_usd` як number, повторний upsert перезаписує.
- Verify (з `server/`): `pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts'` і `pnpm exec vitest run intent.it.test`
- Done when: тести зелені; `git grep -n "drizzle-orm\|db/schema" server/src/modules/intent/` показує збіги лише в `repository.ts`.

### Крок 5 — IntentService + API (D)
- Package: server
- Files:
  - `server/src/modules/intent/service.ts` (create): `IntentService(container)`:
    - `getForPull(workspaceId, prId)` → `PrIntentRecord | null` з `stale = row.headSha !== pull.headSha`;
    - `derive(workspaceId, prId, logger)`: getPull/getRepo через `container.reviewRepo`, `loadDiff`, `classify`;
    - `ensureFresh(workspaceId, pull, repo, diff, runLog)` для executor'а: повертає кеш, якщо не stale, інакше `classify`; при помилці `undefined`;
    - private `classify(...)`:
      1. `resolveFeatureModel(container, workspaceId, 'review_intent')` (`settings/feature-models.ts:51`);
      2. `container.llm(choice.provider)`;
      3. `llm.completeStructured({ schema: IntentClassification, schemaName, messages, sessionId })`;
      4. confidence policy, upsert, лог.
    - Промпт класифікатора збирається через `assemblePrompt`/`wrapUntrusted` з `@devdigest/reviewer-core`, або окремою чистою функцією `buildIntentPrompt` у reviewer-core (див. крок 6). Системна інструкція класифікатора trusted і живе в коді або в `src/prompts/intent.system.md` через `loadPromptTemplate` (`platform/prompts.ts:24-30`).
  - Як `run-executor` дістає `loadDiff`: спільна функція з `reviews/diff-loader.ts` імпортується в `intent/service.ts`. Це крос-модульний імпорт не-repository функції. Альтернатива: сервіс отримує `diff` параметром від route-рівня. Рекомендую параметр у `ensureFresh`, а для `derive` повторно використовувати `loadDiff` (позначено в §9).
  - `server/src/platform/container.ts` (modify): `get intent(): IntentService` як фасад (за зразком `repoIntel`, `container.ts:116-120`), щоб `reviews` викликав його без імпорту чужого repository. Залежність container → modules/intent/service уже має прецедент (`container.ts:29`).
  - `server/src/modules/intent/routes.ts` (create):
    - `GET /pulls/:id/intent`, `{ schema: { params: IdParams } }` → `PrIntentRecord`, або `NotFoundError('Intent not derived yet')` з `platform/errors.ts`;
    - `POST /pulls/:id/intent`, `{ schema: { params: IdParams }, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }` → `IntentDeriveResponse`. Body не потрібен (див. client INSIGHTS про порожній POST). Ліміт узято за зразком `reviews/routes.ts:27-30`.
    - Обидва маршрути викликають `getContext(container, req)` для workspace scoping (`modules/_shared/context.ts`).
  - `server/src/modules/index.ts:24-33` (modify): зареєструвати `intent`.
- Skills: `fastify-best-practices`, `onion-architecture`, `zod`, `security`
- Tests:
  - `server/test/intent-service.test.ts` (unit, без Docker): `MockLLMProvider` з `structuredBySchema: { IntentClassification: … }` (`adapters/mocks.ts:44-56`, `98-110`), `MockGitHubClient`, `MockGitClient` через `ContainerOverrides`. Кейси:
    - (a) messages не містять тіл diff, лише `@@` headers;
    - (b) порожній body → confidence ≤ cap, у sources `pr_description: skipped`;
    - (c) недоступний issue/spec → `unavailable` і `missing_context`;
    - (d) external URL не викликає жодного мережевого методу;
    - (e) використовується модель з `feature_models.review_intent`, якщо вона задана, інакше дефолт.
    - Якщо `resolveFeatureModel` вимагає БД, цей кейс переноситься в it-тест.
  - `server/test/intent.it.test.ts` (доповнити): GET 404 до derive; POST → 200 + запис; зміна `head_sha` у `pull_requests` → GET `stale: true`; зайвий workspace → 404.
  - `server/test/routes-smoke.test.ts`: додати маршрути, якщо там є перелік (не перевіряв вміст).
- Verify (з `server/`): `pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test`
- Done when: `curl -X POST localhost:3001/pulls/<uuid>/intent` на dev-стеку повертає запис із `sources`, у stdout рівно один лог `intent.classify`.

---

### Крок 6 — reviewer-core: промпт і scope-фільтр (E)
- Package: reviewer-core
- Files:
  - `reviewer-core/src/prompt.ts` (modify):
    - `PromptParts.intent?: PromptIntent`, де `{ summary; inScope: string[]; outOfScope: string[]; riskAreas: string[]; confidence: number | null; missingContext: string[] }`, plain-тип без імпорту БД.
    - Рендер `## PR intent (derived)` через `wrapUntrusted('intent', …)` одразу після `## PR description` (`prompt.ts:116-118`).
    - Коли intent присутній, у system додається trusted `SCOPE_RULE` після `OUTPUT_LANGUAGE_RULE` (`prompt.ts:96`): заповнити `scope` для кожного finding; out-of-scope findings відфільтровуються, крім одного найсерйознішого; scope **ніколи** не знижує severity. Це узгоджено з `INJECTION_GUARD`, `prompt.ts:26-28`.
    - `assembly.intent = renderedIntent ?? null`.
    - Без intent промпт байт-у-байт той самий.
  - `reviewer-core/src/intent-prompt.ts` (create, опційно): чиста `buildIntentClassifierPrompt({ title, description, issue, specs, manifest, unavailable })` → `ChatMessage[]` через `wrapUntrusted`. Тримає збирання промпту класифікатора в одному чистому місці, I/O лишається в сервері.
  - `reviewer-core/src/scope.ts` (create): `applyScopeFilter(findings, { enabled }) → { kept, dropped: {finding, reason}[], signal: Finding | null }`.
    - Правило: `scope !== 'out_of_scope'` → kept.
    - Серед out-of-scope «серйозні» = `CRITICAL`, або `WARNING` з `category ∈ {security, bug}`. Точне визначення «серйозності» в §9.
    - Із серйозних лишається **рівно один**: найвища severity, далі найвища confidence. Решта out-of-scope відкидаються з причиною.
    - `enabled=false` (немає intent) → нічого не відкидається.
  - `reviewer-core/src/review/run.ts` (modify):
    - `ReviewInput.intent?: PromptIntent` → у `promptParts` (`run.ts:130-139`).
    - Після `groundFindings` (`run.ts:197`) викликати `applyScopeFilter`, на кожен відкинутий finding `emit('info', 'scope dropped "<title>": …')`, на сигнал `emit('result', 'out-of-scope signal kept: …')`.
    - Score рахувати з фінального списку (`run.ts:208`).
    - `ReviewOutcome.scopeDropped`.
  - `reviewer-core/src/index.ts` (modify): експортувати `applyScopeFilter`, `PromptIntent`, `buildIntentClassifierPrompt`.
- Skills: `typescript-expert`, `zod`
- Tests:
  - `reviewer-core/test/prompt.test.ts` (unit): секція intent обгорнута в untrusted і стоїть після PR description; без intent `assemblePrompt` дає той самий результат (snapshot або порівняння `user`/`system`); `SCOPE_RULE` є лише з intent; `</untrusted>` в intent екранується.
  - `reviewer-core/test/scope.test.ts` (unit, create): 0 out-of-scope; кілька out-of-scope SUGGESTION відкидаються всі; два CRITICAL out-of-scope лишають рівно один; `enabled=false` → без змін; in-scope ніколи не відкидаються.
  - `reviewer-core/test/run.test.ts` (unit): stub LLM повертає findings зі `scope`; outcome містить один сигнал, score перераховано.
- Verify (з `reviewer-core/`): `npm run typecheck && npm test`
- Done when: тести зелені, у пакеті немає імпортів `fs`/`process.env`/БД (`git grep -n "process.env\|node:fs" reviewer-core/src` має давати порожній результат).

### Крок 7 — Інжекція в executor, persist scope, observability (E/G)
- Package: server
- Files:
  - `server/src/modules/reviews/run-executor.ts` (modify):
    - після `runLog.info('Diff ready …')` (`run-executor.ts:105`): `const intent = await runLog.step('Deriving PR intent', () => this.container.intent.ensureFresh(workspaceId, pull, repo, diff, runLog), { kind: 'tool' }).catch(() => undefined)`; без exception при помилці;
    - передати `intent` у `runOneAgent` і в `reviewPullRequest({... , ...(intent ? { intent: toPromptIntent(intent) } : {})})` (`run-executor.ts:190-212`);
    - `trace.prompt_assembly` уже бере `outcome.assembly` (`run-executor.ts:273`), тож `intent` потрапить туди автоматично;
    - `trace.specs_read` (`run-executor.ts:282`) заповнити шляхами spec, де `status='used'` (поле вже є в контракті).
  - `server/src/modules/reviews/helpers.ts` (modify): чистий `toPromptIntent(record)`; `findingRowToDto` (`helpers.ts:34-53`) додає `scope: row.scope ?? null`.
  - `server/src/modules/reviews/repository/review.repo.ts` (modify): `insertFindings` пише `scope` (файл не читав повністю, implementer має знайти місце вставки).
  - **Логування (G):**
    - Виклик #1, класифікатор, з `IntentService.classify`: `logger.info({ call: 'intent_classifier', prId, provider, model, sessionId, promptParts: { title_chars, description_chars | 0, description_empty: bool, linked_issue: '#N' | null, specs: [paths], files: n, hunk_headers: n }, est_tokens_in: container.tokenizer.count(system + user), tokens_in, tokens_out, cost_usd, duration_ms, sources: [{kind, ref, status, reason}], confidence, missing_context_count }, 'intent: classified')`.
    - Те саме коротко дублюється в `runLog.info` для Live Log, якщо виклик іде з рев'ю.
    - Виклик #2, рев'ю: доповнити існуючі логи `run-executor.ts:109-124`: `{ call: 'review', runId, agent, provider, model, intent: 'fresh' | 'cached' | 'none', prompt_sections: { system_chars, pr_description_chars, intent_chars, repo_map_chars, callers_chars, diff_files }, est_tokens_in, tokens_in, tokens_out, cost_usd, scope_dropped: n, out_of_scope_signal: bool }`.
    - **Заборонено логувати:** тексти body, issue, spec, diff і ключі. Лише довжини, шляхи, номери й статуси. `ref` для external URL логувати лише як host, без query string: у query можуть бути токени. Це мій висновок з міркувань безпеки, перевірити в security review.
- Skills: `onion-architecture`, `security`, `typescript-expert`
- Tests:
  - `server/test/reviews.it.test.ts` (*.it.test.ts, доповнити): `MockLLMProvider` з `structuredBySchema: { IntentClassification: …, Review: … }`. Після `POST /pulls/:id/review` маємо:
    - (a) `calls` містить два різні `schemaName` (`IntentClassification`, `Review`);
    - (b) повідомлення Review містять `## PR intent`;
    - (c) у збережених findings рівно один `scope='out_of_scope'`;
    - (d) `pr_intent` створено;
    - (e) повторне рев'ю без зміни head не викликає класифікатор (кеш).
  - Тест логів (unit): fake pino-logger збирає записи; є рівно один `call:'intent_classifier'` і N `call:'review'`; JSON записів не містить fixture-рядка з body/diff (наприклад, маркер `SECRET_DIFF_LINE`).
  - Помилка класифікатора (mock кидає exception) → рев'ю завершується `done`, промпт без секції intent.
- Verify (з `server/`): `pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test`
- Done when: у dev (`./scripts/dev.sh`) stdout сервера показує окремі рядки `intent: classified` і `review: agent … started/done`, а Live Log показує крок «Deriving PR intent».

---

### Крок 8 — UI: хуки й картка Intent (F)
- Package: client
- Files:
  - `client/src/lib/hooks/intent.ts` (create):
    - `usePrIntent(prId)`: `useQuery({ queryKey: ['pr-intent', prId], queryFn: () => api.get<PrIntentRecord>(\`/pulls/${prId}/intent\`), enabled: !!prId })`. 404 означає «ще не визначено»: обробляти `ApiError` зі статусом 404 як `null` у `queryFn`. Перевірити поле статусу в `ApiError` у `lib/api.ts`, я його не читав.
    - `useDeriveIntent(prId)`: `useMutation(() => api.post<PrIntentRecord>(\`/pulls/${prId}/intent\`))`, без body; `onSuccess` викликає `qc.setQueryData(['pr-intent', prId], data)`.
    - Після завершення рев'ю (`page.tsx:156-160` `onRunDone`) робити `invalidateQueries(['pr-intent', prId])`, бо рев'ю могло визначити intent заново.
  - `client/src/lib/hooks/index.ts` (modify): додати рядок `export * from "./intent";` у **grandfathered** barrel, за існуючим патерном. Інакше імпортувати напряму з `lib/hooks/intent`; правило «без нових barrels» стосується нових файлів-barrel.
  - `client/src/app/repos/[repoId]/pulls/[number]/_components/IntentCard/` (create): `IntentCard.tsx`, `index.ts`, `styles.ts`, `helpers.ts` (чисті: `confidenceLevel(c)` → `'high'|'medium'|'low'`, групування sources), `IntentCard.test.tsx`.
    - Вміст картки: блоки **Intent** (summary + бейдж confidence), **In scope**, **Out of scope**, **Risk areas** (списки), блок «Missing context / unavailable sources» (warning-стиль, якщо список непорожній), рядок джерел (`kind: ref · status`), бейдж «Outdated — PR changed» при `stale`.
    - Кнопка «Re-derive intent» (disabled + «Deriving…» під час mutation). Порожній стан «Intent not derived yet» з кнопкою «Derive intent».
    - Примітиви з `@devdigest/ui`: `SectionLabel` уже використовується в `OverviewTab.tsx:4`; `Card`, `Badge`, `Button`, `Chip` є в `vendor/ui/primitives` (точні props перевірити в `src/vendor/ui/README.md`).
  - `client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/OverviewTab.tsx` (modify): props `prId`; рендерити `<IntentCard prId={prId} />` **перед** Description (рядки 13-21). Порядок «перед результатами рев'ю» виконується тим, що Overview — вкладка за замовчуванням (`page.tsx:60`), а findings живуть в окремій вкладці.
  - `client/src/app/repos/[repoId]/pulls/[number]/page.tsx:137` (modify): `<OverviewTab prBody={pr.body} prId={prId} />`; у `onRunDone` додати інвалідацію `['pr-intent', prId]`.
  - `client/messages/en/prReview.json` (modify): новий об'єкт `intent` (`title`, `inScope`, `outOfScope`, `riskAreas`, `confidence`, `missingContext`, `sources`, `stale`, `rederive`, `deriving`, `derive`, `notDerived`, `error`). Альтернатива: namespace `brief`, де вже є `"block.intent"` (`messages/en/brief.json:3`); рішення лишаю на implementer, рекомендую `prReview`.
- Skills: `frontend-ui-architecture`, `react-best-practices`, `next-best-practices`, `react-testing-library`
- Tests: `IntentCard.test.tsx` (RTL + `NextIntlClientProvider`, як `VerdictBanner.test.tsx:1-15`; мок хуків через `vi.mock` на модуль `lib/hooks/intent`). Кейси:
  - рендер чотирьох блоків;
  - low confidence показує бейдж;
  - `missing_context` показує warning;
  - `stale` показує бейдж;
  - клік «Re-derive» викликає `mutate`;
  - порожній стан.
- Verify (з `client/`): `pnpm typecheck && pnpm test`
- Done when: на `/repos/:id/pulls/:n` (Overview) видно картку, після «Re-derive» дані оновлюються без перезавантаження.

### Крок 9 — UI: сигнал поза scope і налаштування моделі (F)
- Package: client
- Files:
  - `client/src/app/repos/[repoId]/pulls/[number]/_components/FindingCard/FindingCard.tsx` (modify): якщо `finding.scope === 'out_of_scope'`, показати бейдж «Outside PR scope», рядок у `prReview.json`. Оновити `FindingCard.test.tsx`.
  - Налаштування моделі: `SettingsModels.tsx` уже рендерить пікер для `review_intent` з `FEATURE_MODELS` (`SettingsModels.tsx:39-67`) і пише `provider: 'openrouter'`. Код не змінюється, лише дефолт (`lib/feature-models.ts`, крок 2). Опис у реєстрі можна уточнити до «Cheap model that classifies PR intent before review (separate from agent models)» в обох копіях: server `platform.ts:54` і client `feature-models.ts:24`.
- Skills: `react-testing-library`, `frontend-ui-architecture`
- Tests: `FindingCard.test.tsx` (бейдж є або відсутній).
- Verify (з `client/`): `pnpm typecheck && pnpm test`
- Done when: Settings → Models показує «PR Review · Intent» з дефолтом `deepseek/deepseek-v4-flash` і тегом «using default»; out-of-scope сигнал позначений бейджем.

### Крок 10 — Фінальна перевірка та insights (H)
- Команди:
  - `server/`: `pnpm typecheck && pnpm exec vitest run --exclude '**/*.it.test.ts' && pnpm exec vitest run .it.test`
  - `reviewer-core/`: `npm run typecheck && npm test`
  - `client/`: `pnpm typecheck && pnpm test`
  - корінь: `diff -rq server/src/vendor/shared client/src/vendor/shared`, ті самі 5 відмінностей.
- Ручний прогін (`./scripts/dev.sh`, потрібен ключ OpenRouter):
  - (1) PR з порожнім body → низька confidence;
  - (2) PR з `closes #N` → issue в sources;
  - (3) PR з посиланням на Jira → `unavailable` + missing_context, вигаданого вмісту немає;
  - (4) зміна head (новий push + refresh списку) → `stale`, «Re-derive» → свіжий запис;
  - (5) Run Review → у stdout два типи логів.
- `/engineering-insights` для `server/INSIGHTS.md`, `reviewer-core/INSIGHTS.md`, `client/INSIGHTS.md`. Кандидати: колонка `intent` ↔ поле `summary`; політика «без зовнішнього fetch»; strict schema і `nullable`; оновити запис 2026-11-24 «Leftovers…»: `pr_intent` тепер використовується.

## 6. Ризики та залежності (I)
- **Intent виводиться з untrusted тексту автора.** Зловмисний body може задати `out_of_scope`, щоб приховати знахідки. Мітигація:
  - intent у промпті рев'юера обгорнутий в untrusted;
  - `SCOPE_RULE` забороняє знижувати severity;
  - фільтр детермінований і завжди лишає один серйозний сигнал;
  - фільтр діє лише на findings із `scope='out_of_scope'`, яке виставляє модель рев'ю, а не класифікатор.
  - Позначено для security review.
- **Втрата критичних знахідок:** якщо поза scope кілька CRITICAL, видно лише одну. Це вимога 3, але ризик реальний. Мітигація: кожна відкинута знахідка йде в Live Log/trace (`emit`), кількість видно в логах. Варіант на розсуд: кілька CRITICAL з `category='security'` не колапсувати (див. §9).
- **Зміна LLM-схеми Review (`Finding.scope`)** може погіршити структурований вивід слабких моделей. Мітигація: поле nullish, без intent фільтр вимкнено, тести parse-with-repair лишаються.
- **Інтерактивний rename у drizzle-kit.** Мітигація: колонку `intent` не перейменовуємо, лише додаємо колонки; перед комітом переглянути SQL.
- **`pnpm db:migrate` нічого не робить через пробіли в шляху.** Мітигація: обхідна команда з INSIGHTS і перевірка `\d pr_intent`.
- **Дрейф `vendor/shared`.** Мітигація: точкові правки, `diff -rq` до і після, `trace.ts` не перезаписувати.
- **`git.readFile` читає робочу копію клону,** а не `headSha` PR: spec, змінений у самому PR, може бути застарілим. Мітигація: у v1 позначати в `sources.reason`; можливе розширення через порт читання за ref (§9).
- **`resolveLinkedIssue` бере перший `#N`** (`octokit.ts:128`), а це може бути не issue. Мітигація: власний `extractSourceRefs` у helpers з пріоритетом `closes/fixes/resolves`, плюс same-repo URL.
- **Вартість і латентність:** додатковий виклик перед кожним рев'ю. Мітигація: кеш за `head_sha`, дешева модель за замовчуванням.
- **Немає ключа OpenRouter** при дефолті `openrouter` → класифікатор кидає `ConfigError` (`container.ts:206`). Мітигація: рев'ю деградує без intent; маршрут POST повертає помилку, картка показує стан помилки.
- **Порушення шарів:** `resolveFeatureModel` робить прямий запит у БД з `modules/settings` (grandfathered). Мітигація: виклик через функцію, без копіювання SQL; позначено для architecture review.

## 7. Acceptance criteria (H)
- [ ] `POST /pulls/:id/intent` повертає `PrIntentRecord` з `summary`, `in_scope`, `out_of_scope`, `risk_areas`, `confidence`, `missing_context`, `sources`, `model`, `head_sha`, `stale=false`. `GET` повертає те саме, до першого визначення 404.
- [ ] Повідомлення класифікатора містять title, body (або явну позначку його відсутності), issue, spec, список файлів і `@@` hunk headers, але **жодного** рядка тіла diff (unit-тест з маркером).
- [ ] Порожній body: використовуються title, файли й hunk headers, `confidence` не вище cap, `pr_description` у sources має статус `skipped`.
- [ ] `closes #N` того самого репо: issue в `sources` зі статусом `used`, його текст іде в промпт класифікатора.
- [ ] Посилання на зовнішній хост або недоступний ресурс: `sources[].status='unavailable'` з `reason`, запис у `missing_context`, без вихідного HTTP-запиту, а `summary` не посилається на вміст цього джерела (перевірка: fixture LLM + детермінований `missing_context`).
- [ ] Після зміни `head_sha` `GET` повертає `stale=true`; кнопка Re-derive оновлює запис і знімає `stale`.
- [ ] Рев'ю з intent: промпт містить `## PR intent (derived)` в `<untrusted source="intent">`. Без intent промпт ідентичний поточному (тест).
- [ ] Out-of-scope findings відфільтровані; серед серйозних out-of-scope лишається рівно один, збережений з `scope='out_of_scope'` і показаний з бейджем.
- [ ] Помилка класифікатора не валить рев'ю (run `done`).
- [ ] У stdout два окремі типи записів: `call:'intent_classifier'` і `call:'review'`, з provider, model, оцінкою токенів, складом промпта й джерелами; без текстів body, diff, spec і без ключів.
- [ ] Settings → Models: «PR Review · Intent» з дефолтом `openrouter / deepseek/deepseek-v4-flash`; вибір зберігається і використовується класифікатором незалежно від моделей агентів.
- [ ] Overview показує картку Intent (Intent / In scope / Out of scope / Risk areas, confidence, missing context, джерела) перед Description, з кнопкою Re-derive.
- [ ] Нова міграція `0011_*` згенерована через `pnpm db:generate`; `git diff` по `0000`–`0010` порожній; колонки є в БД.
- [ ] `diff -rq` між копіями shared показує ті самі 5 файлів, що й до змін.
- [ ] Усі typecheck і тести зелені в server, reviewer-core і client.

## 8. Поза зоною implementer
Architecture review, security review і `/pr-self-review` виконують окремі агенти/кроки. Їм варто подивитися:
- **Security:** розбір посилань і same-repo перевірка, відсутність вихідного fetch, cap розміру; prompt injection через derived intent; правило колапсу out-of-scope CRITICAL; що потрапляє в pino-логи (без body/diff/URL query/ключів); data exfiltration через issues інших репо (заборонено).
- **Architecture:** межі модуля `intent` (фасад у container, `IntentRepository` як єдиний власник `pr_intent`, видалення старих функцій із reviews repo); виклик `resolveFeatureModel` і `loadDiff` з іншого модуля; чистота `reviewer-core` (`scope.ts`, `intent-prompt.ts`).
- **Contracts:** зміна `Intent.intent` → `summary` (впливає на `PrBrief`) і нове поле `Finding.scope` у strict LLM-схемі.

## 9. Відкриті питання / не перевірено (I)
- **«Risk areas» на скріншоті:** скріншота я не бачив. Додав `risk_areas: string[]` у вивід класифікатора на основі опису в запиті; вимога 1 перелічує лише `summary/in_scope/out_of_scope`. Потрібне підтвердження і, бажано, сам дизайн картки.
- **Визначення «серйозної» проблеми** для out-of-scope сигналу: запропоновано `CRITICAL` або `WARNING`+`security|bug`, з рівно одним сигналом. Чи колапсувати кілька security CRITICAL в один, вирішує власник продукту або security.
- **Авто-визначення intent перед кожним рев'ю,** якщо він відсутній або stale: я припустив «так». Альтернатива — інжектити лише вже визначений intent, і тоді класифікатор викликається тільки вручну.
- **Чи записувати класифікатор як окремий `agent_runs` рядок** (`agentId` nullable, `schema/runs.ts:13`) для видимості в Run history і PR cost. План пише метрики в `pr_intent` + pino + Live Log, щоб не засмічувати історію агентів і суму COST. Потрібне рішення.
- **`readFile` не за ref:** `GitClient.readFile` (`adapters.ts:226`) читає робочу копію клону; на якій гілці стоїть клон під час рев'ю, я не перевіряв. Spec, доданий у самому PR, може бути відсутній. Також не вирішено, чи можна передавати зміст spec-файлу, що сам входить у diff, з огляду на правило «тіла diff не передаються».
- **`strict` + `.optional()`:** що OpenAI `zodResponseFormat` у strict-режимі не приймає `.optional()` і треба `.nullable()`/`.nullish()`, — висновок із загальних знань і з того, що існуючі контракти використовують `nullish`. У репо це не перевірено тестом.
- **`ApiError` і статус 404:** структуру `ApiError` у `client/src/lib/api.ts` повністю не читав (лише рядки 65-73). Implementer має підтвердити, як дістати статус.
- **Деталі, які я не читав:** вміст `server/test/routes-smoke.test.ts`; точне місце `insertFindings` у `review.repo.ts`; наявність окремого тесту diff-parser; props примітивів `Card`/`Badge`/`Button` у `@devdigest/ui`.
- **Дефолт `deepseek/deepseek-v4-flash`:** доступність і назва моделі на OpenRouter взяті з `platform.ts:49` і `docs/agent-prompts/choosing-a-model.md`; live не перевіряв.
- **Значення лімітів** (кількість джерел, кількість символів, cap confidence) не задані в репо; їх визначає implementer у `modules/intent/constants.ts`.

**Ключові файли (абсолютні шляхи):**
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/server/src/db/schema/reviews.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/server/src/vendor/shared/contracts/brief.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/server/src/vendor/shared/contracts/review-api.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/server/src/vendor/shared/contracts/platform.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/server/src/vendor/shared/contracts/findings.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/server/src/vendor/shared/contracts/trace.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/server/src/vendor/shared/adapters.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/server/src/modules/reviews/run-executor.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/server/src/modules/reviews/repository/pull.repo.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/server/src/modules/settings/feature-models.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/server/src/platform/container.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/server/src/adapters/git/diff-parser.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/server/src/adapters/github/octokit.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/reviewer-core/src/prompt.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/reviewer-core/src/review/run.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/client/src/app/repos/[repoId]/pulls/[number]/_components/OverviewTab/OverviewTab.tsx
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/client/src/app/repos/[repoId]/pulls/[number]/page.tsx
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/client/src/lib/feature-models.ts
- /Users/roman.tsekhmeistruk/Documents/projects/ai agentic engineering course/code-review-helper/client/src/app/settings/[section]/_components/SettingsView/_components/SettingsModels/SettingsModels.tsx
