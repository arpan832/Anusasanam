# Anusasanam — Engineering & Architecture Notes (`DEVELOPMENT.md`)

## 1. Architecture Overview

Anusasanam uses a **dual-mode typed IPC architecture** so that the exact same React + TypeScript frontend (`src/`) and SQLite SQL migrations (`src-tauri/migrations/*.sql`) power both:

1. **Native Desktop Mode (Tauri 2 + Rust on Windows 10/11):**
   `src/lib/backend.ts` detects `window.__TAURI_INTERNALS__` and routes all 81 commands through `@tauri-apps/api/core::invoke` into `src-tauri/src/commands.rs`.
2. **Local Web Preview Mode (Node 22 `node:sqlite` bridge):**
   When opened in a browser via `npm run dev:web` (`scripts/dev-web.mjs`), `src/lib/backend.ts` dispatches `POST /api/invoke/:command` through the Vite dev proxy (`vite.config.ts`) to `server/index.ts` (`127.0.0.1:4174`), backed by `server/engine.ts` running the exact same SQL migrations against `data/anusasanam.db`.

```
React 18 + TS + Tailwind + Radix + Motion + Recharts (src/)
   │  Typed IPC client (src/lib/backend.ts) + TanStack Query (src/lib/queries.ts) + Zustand (src/stores/appStore.ts)
   ├── [Tauri 2 Desktop] ──► src-tauri/src/commands.rs
   │                           ├── db.rs           (rusqlite + WAL + FK + migrations + VACUUM INTO backups)
   │                           ├── credentials.rs  (Windows Credential Manager via `keyring`)
   │                           ├── monitor.rs      (Independent `sysinfo` process scanner + protected list)
   │                           ├── gamification.rs (Idempotent XP ledger, levels, quests, streaks, achievements)
   │                           ├── integrations.rs (Hackatime, WakaTime, GitHub official REST clients)
   │                           └── ai.rs           (OpenAI Responses API, local Ollama, offline rule-based summary)
   └── [Web Preview]     ──► server/index.ts (127.0.0.1:4174)
                               ├── engine.ts       (node:sqlite RegainEngine, 81 IPC commands)
                               └── credentials.ts  (AES-256-GCM encrypted local store, mode 0600)
```

Shared TypeScript contracts, categories, `CATEGORY_COLORS`, `ACCENT_PRESETS`, `computeLevelFromXp`, and `PROTECTED_SYSTEM_PROCESSES` live in `shared/types.ts`.

---

## 2. Database Design (`src-tauri/migrations/`)

- **`001_initial.sql`** creates **25 normalized SQLite tables** with `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, `CHECK` constraints, UTC ISO-8601 timestamps, indexes, and idempotency keys:
  - Core & Config: `schema_migrations`, `users`, `settings`, `subjects`
  - Planning: `projects`, `project_milestones`, `routines`, `routine_tasks`, `tasks`
  - Focus & Monitoring: `focus_sessions` (`UNIQUE(client_token)`), `blocked_apps`, `app_usage`, `interruptions`
  - Journaling: `journal_entries` (`source = 'manual' | 'focus_auto'`, `exclude_from_ai`), `daily_reflections` (`is_rest_day`, `exclude_from_ai`)
  - Developer Integrations: `integration_configs`, `coding_activity`
  - Gamification: `achievements`, `user_achievements` (`UNIQUE(user_id, achievement_id)`), `xp_transactions` (`UNIQUE(idempotency_key)`, `CHECK(amount >= 0)`), `quests` (`UNIQUE(period_key, code)`)
  - Analytics & Academics: `daily_statistics`, `test_scores`
  - Anusasanam AI: `ai_conversations`, `ai_messages` (`plan_status = 'pending' | 'approved' | 'dismissed'`)
- **`002_seed_defaults.sql`** seeds structural metadata only:
  - Single profile `local-user` at `0 XP`, Level `1`, `0` current/longest streak
  - 4 academic subjects (`Physics`, `Chemistry`, `Mathematics`, `Computer Science`)
  - 3 disconnected integration rows (`hackatime`, `wakatime`, `github`)
  - Default preferences in `settings`
  - 17 unlockable achievement definitions across 7 categories & 4 tiers

### Timestamp & Timezone Rules
- All timestamps are persisted in **UTC ISO-8601** (`YYYY-MM-DDTHH:MM:SS.sssZ`) and date keys in `YYYY-MM-DD`.
- UI components render timestamps in the user's local timezone via `formatLocalDateTime` / `formatLocalTime` in `src/lib/utils.ts`.

### Data Integrity & Gamification Safeguards
- **Duplicate session prevention:** `focus_sessions.client_token` is unique.
- **Duplicate XP prevention:** `xp_transactions.idempotency_key` uses deterministic keys (`focus:{id}`, `task:{id}`, `daily_journal:{date}`, `reflection:{date}`, `milestone:{id}`, `quest:{period_key}:{code}`, `ach:{id}`).
- **Idle-time XP guard:** Focus sessions shorter than `focus.minMinutesForXp` (default 10 min) complete honestly with `0` XP awarded.
- **Zero negative XP:** Enforced by `CHECK(amount >= 0)` in SQLite.
- **Sustainable streaks:** Intentional rest days (`daily_reflections.is_rest_day = 1`) preserve streak momentum up to `weekly_rest_allowance` without penalty.
- **Level curve:** `xpForLevel(L) = 100 + (L - 1) * 50 + (L - 1)^2 * 10` (capped at Level 200), identical in `shared/types.ts` and `src-tauri/src/gamification.rs`.
- **Safe destructive operations:** `restore_backup`, `import_data`, and `delete_all_personal_data` create an automatic `VACUUM INTO` snapshot before mutating state.

---

## 3. Windows-Specific APIs & Permissions

When running natively on Windows 10/11 via Tauri 2 (`src-tauri/`):

| Capability | Crate / API | Permission Level | Notes |
|---|---|---|---|
| Desktop WebView | Tauri 2 + WebView2 (`msedgewebview2.exe`) | Standard user | Built into Windows 11; Evergreen runtime on Windows 10 |
| Local SQLite storage | `rusqlite` (`bundled`) | Standard user | `%APPDATA%\app.anusasanam.desktop\anusasanam.db` |
| API key storage | `keyring` (Windows Credential Manager) | Standard user | Per-user encrypted vault (`CredWriteW` / `CredReadW`) |
| Process enumeration | `sysinfo` (Win32 `CreateToolhelp32Snapshot` / `QueryFullProcessImageNameW`) | Standard user | Visible user processes only; no driver or hook |
| Optional app closing | `sysinfo::Process::kill()` (Win32 `TerminateProcess` after user click) | Standard user | Strictly skips `PROTECTED_SYSTEM_PROCESSES`; fails gracefully on elevated PIDs |
| Desktop notifications | `tauri-plugin-notification` (Windows Toast API) | Standard user | Honored via `capabilities/default.json` |

---

## 4. AI Provider Abstraction & Privacy Architecture

- **Providers:** `openai` (OpenAI Responses API `POST /v1/responses`), `ollama` (local `POST /api/chat` & `GET /api/tags`), and `offline` (deterministic SQLite summary explicitly badged `Offline Snapshot (No LLM)`).
- **Hard Privacy Controls:**
  1. Master kill switch (`ai.enabled = false`) blocks all AI endpoints on the backend.
  2. External provider consent gate (`ai.externalConsent = true`) is required before `openai` sends any network request.
  3. Granular per-table data scopes (`ai.scope.{focus,routines,tasks,journal,subjects,coding,interruptions,testScores}`).
  4. Rows with `exclude_from_ai = 1` in `journal_entries` or `daily_reflections` are filtered out in SQL before context assembly; only the count of excluded entries is reported in the UI pill.
  5. Every assistant message records `context_summary` showing exact scopes shared and provider used.
  6. **Tomorrow Planner Approval Gate:** Generated schedules are stored as `proposed_plan` JSON with `plan_status = 'pending'`. Tasks are inserted into `tasks` **only** when the user clicks **Approve & Apply** (`apply_proposed_plan`).

---

## 5. Implementation Phases & Verification Log

- **Phase 1 — Foundation, Database & Backend Engine:** Environment audit, dual-mode architecture, 25-table SQLite schema + structural seed migrations, Rust Tauri 2 backend modules (`src-tauri/src/*`), Node 22 `node:sqlite` preview bridge (`server/*`), AES-256-GCM local credential store, unified dev launcher (`scripts/dev-web.mjs`), and Vitest integration suite (`tests/engine.test.ts` — 6/6 passing).
- **Phase 2 — Core Productivity UI:** Design tokens (`src/index.css`), UI primitives (`src/components/ui/*`), `AppShell` + `CommandPalette` + `AchievementUnlockModal` + `DistractionOverlay`, `OverviewPage`, `FocusPage`, `RoutinePage`, `JournalPage`.
- **Phase 3 — Analytics & Coding Integrations:** `AnalyticsPage` with 4 tabs (`Focus & Routine`, `Study & Scores`, `Coding Activity`, `Apps & Distractions`), daily/weekly/monthly trends, Recharts bar/area/donut charts, 32-week SVG `ActivityHeatmap`, Hackatime/WakaTime/GitHub API configuration & sync + offline manual coding log, and honest study-time vs test-score separation.
- **Phase 4 — Projects & Gamification:** `ProjectsPage` (milestones, linked tasks, computed focus/journal/coding time, progress %, notes) and `AchievementsPage` (level curve, sustainable streak + rest-day button, Daily Quests & Weekly Missions with idempotent claim buttons, 17 filterable achievements, XP ledger).
- **Phase 5 — Anusasanam AI:** `AiPage` with 5 one-click review/planning actions, interactive Tomorrow Plan approval/edit/dismiss card, chat transcript with safe `MarkdownView`, transparent shared-scope badges, and Privacy Controls dialog.
- **Phase 6 — Settings, Data Safety, Parity & Docs:** `SettingsPage` (7 tabs covering appearance, profile/subjects, focus/routine/reminders, monitoring, XP rules, AI/Ollama credentials, SQLite backup/restore, JSON export/import, CSV table export, and safeguarded wipe), Rust parity update (`delete_routine`, `import_data`, `weekly_series`, `monthly_series`, category color mapping — 81/81 IPC commands matched), Vite chunk splitting, `README.md`, and `DEVELOPMENT.md`.

### Known Limitations & Next Steps on Windows
- `rustc`/`cargo` and outbound `crates.io` access were unavailable in the Linux authoring sandbox, so `src-tauri/` was audited carefully against the Tauri 2 / `rusqlite` / `sysinfo` / `keyring` / `reqwest` APIs but has **not** yet been compiled with `cargo build`. Run `cd src-tauri && cargo check` and `npm run tauri:build` on a Windows 10/11 machine with Rust + WebView2 installed.
- `node:sqlite` in Node 22 emits `ExperimentalWarning: SQLite is an experimental feature` on stderr in web-preview / Vitest mode; this is harmless and expected for Node 22.
- Vitest 2.1 SSR module loader strips `node:` on static imports; `server/engine.ts` loads `node:sqlite` via `createRequire(import.meta.url)('node:sqlite')` with a type-only import to remain cleanly compatible with both Node 22 and Vitest.
