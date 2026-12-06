# Anusasanam — Local-First Student Productivity, Focus, Journaling & AI Performance Suite

**Anusasanam** is a local-first desktop application designed for students managing competitive exam preparation (such as JEE Physics, Chemistry, and Mathematics), school & tuition schedules, personal software/hardware projects, digital art, daily routines, coding activity, distractions, and long-term self-improvement.

Built with **Tauri 2 + Rust** for Windows 10/11, **React 18 + TypeScript + Vite + Tailwind CSS**, normalized **SQLite** with ordered migrations, **Recharts** + custom SVG heatmaps, **Motion**, **Zustand**, **TanStack Query**, and **React Hook Form + Zod**.

> **Zero Fabricated Data Policy:** On a fresh install, Anusasanam starts cleanly with `0` focus hours, `0` XP, Level `1`, `0` streaks, and honest empty states. Every statistic, chart, heatmap cell, quest progress bar, and AI insight comes exclusively from real SQLite queries.

---

## Core Modules

1. **Overview** — Time-of-day greeting, animated daily progress ring, fresh-install welcome state, live active-focus banner, 4 KPI cards, 7-day planned-vs-focus bar chart, today's schedule (complete & launch focus), recent journal entries, and latest AI Daily Insight.
2. **Focus & Distraction Guard** — Countdown and stopwatch modes, custom focus & break durations, soft completion chime, overtime tracking, subject/project tagging, interruption logging, active session crash/restart persistence, configurable blocked applications, transparent process scanning, and optional user-initiated app closure.
3. **Routine** — Daily drag-and-drop **Planned vs Actual** timeline (15-minute snap, `-15`/`+15` resize, click-to-add), task CRUD across 9 categories (`JEE Study`, `School`, `Tuition`, `Coding`, `Personal Projects`, `Digital Art`, `Exercise`, `Break`, `Personal`), recurring routine templates with one-click apply, Mon–Sun weekly grid, and compassionate rescheduling for missed tasks (never treats a missed task as a failed day).
4. **Journal** — Hackatime-inspired 24-hour visual ribbon distinguishing **manual** vs **auto-tracked** (focus session) records, hourly timeline with CRUD, inline notes, split/merge adjacent entries, optional hourly reminder, per-entry `exclude_from_ai` privacy lock, 4-question end-of-day reflection (`What did I accomplish?`, `What went well?`, `What distracted me?`, `What should I improve tomorrow?`), intentional rest-day flag, monthly calendar, and searchable archive.
5. **Analytics & Coding Activity** — Daily/weekly/monthly focus & coding trends, planned-vs-actual bars, category & subject distributions, rolling 7-day comparisons, 32-week activity consistency heatmap, app usage & distraction frequency charts, date/subject/project/category filters, separate **Study Hours vs Recorded Test Scores** panel (never conflates hours studied with exam mastery), and official API integrations for **Hackatime**, **WakaTime**, and **GitHub** (plus offline manual coding time logging).
6. **Projects** — Full project workspaces (JEE Prep, Personal Software, Hardware, Digital Art, Hack Club, etc.) with milestones, linked tasks, computed focus + journal + coding time spent, progress %, notes editor, and 1-click focus launch.
7. **Achievements & Progression** — Configurable XP reward rules, level progression formula, 17 filterable achievements with unlock modal animations, Daily Quests & Weekly Missions with idempotent claim keys, verified XP ledger, sustainable streak tracking, weekly rest-day allowance, idle-time guard (`focus.minMinutesForXp`), and **zero negative XP** (`CHECK(amount >= 0)`).
8. **Anusasanam AI** — Provider abstraction supporting **OpenAI Responses API**, **local Ollama** models, and a clearly labeled **Offline Rule-Based Snapshot (No LLM)**. Includes Daily Review, Weekly Review, Study Analysis (keeps Physics/Chemistry/Math effort separate from test scores), Tomorrow Planner (requires explicit user review & approval before inserting tasks), Personal Check-In, freeform chat, granular per-category data scope switches, journal exclusion enforcement, explicit external API consent gate, and full history deletion.
9. **Settings** — Dark charcoal (default) & light themes, single-accent color presets (Mint/Teal default), reduced motion, compact density, profile & exam targets, custom academic subjects, focus/routine/notification preferences, monitoring controls, XP rule tuning, AI provider credentials, SQLite backup/restore (`VACUUM INTO`), JSON export/import, per-table CSV exports, and safeguarded personal data wipe (`DELETE ANUSASANAM DATA` with automatic pre-wipe safety snapshot).

Global navigation also includes a collapsible sidebar, optional contextual right panel, toast feedback, keyboard shortcuts (`Ctrl+K` command palette, `Alt+1`–`Alt+9` sections, `Ctrl+B` sidebar, `Ctrl+.` right panel).

---

## Quick Start

### Prerequisites

- **Web Preview / Development Mode (Linux, macOS, Windows):**
  - Node.js **22.12+** (uses built-in `node:sqlite` and native TypeScript type-stripping — no native C++ addons needed)
  - npm **10+**
- **Native Desktop Build (Windows 10/11 via Tauri 2):**
  - Rust toolchain (`rustup`, `rustc`, `cargo` stable)
  - Microsoft Visual Studio C++ Build Tools (Desktop development with C++)
  - WebView2 Runtime (pre-installed on Windows 11; Evergreen Bootstrapper for Windows 10)
  - Network access to `crates.io`

### 1. Install Dependencies

```bash
npm install
```

### 2. Run in Web Preview Mode (Real SQLite Backend)

```bash
npm run dev:web
```

This spawns:
- Local SQLite HTTP IPC bridge (`server/index.ts`) on `http://127.0.0.1:4174` using the exact same SQL migrations (`src-tauri/migrations/*.sql`) and writing to `data/anusasanam.db`
- Vite dev server on `http://0.0.0.0:5173` proxying `/api` to the local bridge

### 3. Run as Native Tauri 2 Desktop App (Windows 10/11)

```bash
npm run tauri:dev
```

To build a release Windows installer (`.msi` / `.exe` via NSIS):

```bash
npm run tauri:build
```

### 4. Typecheck, Build & Test

```bash
npm run typecheck   # Strict TypeScript check
npm run build       # Typecheck + production Vite build
npm test            # Vitest SQLite engine & IPC integration suite
```

---

## Environment Variables & Credentials

Copy `.env.example` to `.env` if you prefer supplying environment fallbacks during local development. **Never commit API keys to Git.**

| Variable | Purpose | Default |
|---|---|---|
| `ANUSASANAM_DATA_DIR` | Directory holding `anusasanam.db`, backups, and encrypted preview secrets | `./data` |
| `ANUSASANAM_API_PORT` | Port for the local web-preview SQLite bridge | `4174` |
| `OPENAI_API_KEY` | Optional fallback if not saved inside Settings → AI & Privacy | _(unset)_ |
| `WAKATIME_API_KEY` | Optional fallback for WakaTime v1 sync | _(unset)_ |
| `HACKATIME_API_KEY` | Optional fallback for Hackatime sync | _(unset)_ |
| `GITHUB_TOKEN` | Optional PAT for higher GitHub REST API rate limits | _(unset)_ |

**Credential Storage:**
- **Tauri Desktop (Windows):** Stored via the OS native **Windows Credential Manager** (`keyring` crate under service `app.anusasanam.desktop`). Never echoed back to React after saving (only a masked hint like `sk-a••••1234` is returned).
- **Web Preview Bridge (Node):** Encrypted at rest with **AES-256-GCM** using a random per-install key in `<dataDir>/.anusasanam.key` and ciphertext in `<dataDir>/.anusasanam.secrets.enc` (file permissions `0600`).

---

## Integration Setup

All integrations are **disconnected by default** and only use documented public APIs (zero scraping):

- **Hackatime:** Go to **Analytics → Coding Activity → Hackatime → Configure**. Default base URL: `https://hackatime.hackclub.com/api/hackatime/v1`. Paste your Hackatime API key and click **Sync**.
- **WakaTime:** Go to **Analytics → Coding Activity → WakaTime → Configure**. Default base URL: `https://wakatime.com/api/v1`. Paste your WakaTime secret API key and click **Sync**.
- **GitHub:** Go to **Analytics → Coding Activity → GitHub → Configure**. Enter your GitHub username (optional Personal Access Token for private/higher-rate limits). Default base URL: `https://api.github.com`. Click **Sync**.
- **Offline Fallback:** Use **Log Coding Time** inside **Analytics → Coding Activity** to record language, repository/project, duration, and commits completely offline.
- **OpenAI Responses API:** Go to **Settings → AI & Privacy**, save your API key, choose your model (default `gpt-4.1-mini`), and explicitly enable **External AI Consent**.
- **Local Ollama:** Run `ollama serve` locally (`http://127.0.0.1:11434`), then click **Fetch Models** in **Settings → AI & Privacy** to select an installed model (no external consent required for local models).

---

## Windows Process Monitoring & Safety Guarantees

The standalone Rust monitoring module (`src-tauri/src/monitor.rs`) uses `sysinfo` to enumerate user-visible running processes when enabled:

- Runs **transparently** inside the normal desktop app (no hidden services, no registry persistence, no kernel drivers, no OS security modifications).
- Requires **standard user privileges** only; processes owned by `SYSTEM` or elevated administrators cannot (and will not) be terminated without elevation.
- Hard-blocks a protected OS process list (`explorer.exe`, `lsass.exe`, `csrss.exe`, `svchost.exe`, `winlogon.exe`, `dwm.exe`, `services.exe`, `smss.exe`, `system`, `systemd`, `taskmgr.exe`, `anusasanam.exe`, etc.) at both database registration (`upsert_blocked_app`) and close request (`close_distracting_app`).
- Supports **user-controlled actions only** (notify/overlay, emergency pause/end focus, or explicitly clicked close of a non-protected app).
- In the browser-based **web preview bridge**, OS process termination returns `501 Not Implemented` intentionally; full process inspection and user-initiated closing are active in the native Tauri 2 desktop binary.

---

## Current Verification Status

See [`DEVELOPMENT.md`](./DEVELOPMENT.md) for the full architecture plan, 25-table schema overview, and phase log.

- **Verified in this environment:** Strict TypeScript (`tsc --noEmit`), Vite production build (`dist/`), Node `node:sqlite` dual-mode IPC bridge, 25-table SQLite migrations (`001_initial.sql`, `002_seed_defaults.sql`), 81-command parity across frontend / Node engine / Rust `invoke_handler`, Vitest backend integration suite, and live preview HTTP/Vite smoke tests.
- **Pending on a native Windows Rust host:** Compiling and packaging `src-tauri/` (`cargo check` / `npm run tauri:build`) and testing live Win32 `sysinfo` process termination & Windows Credential Manager `keyring` integration (the Linux sandbox where this codebase was authored does not include `rustc`/`cargo` or outbound `crates.io` access).
