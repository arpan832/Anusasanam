import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
import {
  CATEGORY_COLORS,
  PROTECTED_SYSTEM_PROCESSES,
  computeLevelFromXp,
} from '../shared/types.ts';
import type {
  AchievementItem,
  AiFeatureType,
  AppSettings,
  BackupEntry,
  NewlyUnlockedAchievement,
  ProcessMonitorSnapshot,
  ProposedPlanBlock,
  RewardOutcome,
  RunningProcess,
  UserProfile,
} from '../shared/types.ts';
import { LocalCredentialStore } from './credentials.ts';

export class ValidationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = statusCode;
  }
}

type AnyRow = Record<string, unknown>;
type Payload = Record<string, unknown>;

const EXPORT_TABLES = [
  'subjects',
  'projects',
  'project_milestones',
  'routines',
  'routine_tasks',
  'tasks',
  'focus_sessions',
  'blocked_apps',
  'app_usage',
  'interruptions',
  'journal_entries',
  'daily_reflections',
  'coding_activity',
  'xp_transactions',
  'daily_statistics',
  'test_scores',
  'settings',
] as const;

function nowIso(): string {
  return new Date().toISOString();
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function addDays(isoDate: string, delta: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function dayLabel(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dt.getUTCDay()];
}

function getMonday(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay();
  const offset = dow === 0 ? -6 : 1 - dow;
  return addDays(isoDate, offset);
}

function getIsoWeekKey(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil((((dt.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

function minsToHhmm(mins: number): string {
  const c = Math.max(0, Math.min(1440, Math.round(mins)));
  return `${String(Math.floor(c / 60)).padStart(2, '0')}:${String(c % 60).padStart(2, '0')}`;
}

function hhmmToMins(s: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 24 || m < 0 || m > 59 || (h === 24 && m > 0)) return null;
  return h * 60 + m;
}

function formatDurationHuman(sec: number): string {
  const totalMin = Math.round(sec / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function strVal(p: Payload, key: string, fallback = ''): string {
  const v = p[key];
  return typeof v === 'string' ? v : fallback;
}

function optStr(p: Payload, key: string): string | null {
  const v = p[key];
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t.length > 0 ? t : null;
}

function numVal(p: Payload, key: string, fallback: number): number {
  const v = p[key];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return fallback;
}

function optNum(p: Payload, key: string): number | null {
  const v = p[key];
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && Number.isFinite(Number(v))) return Number(v);
  return null;
}

function boolVal(p: Payload, key: string, fallback: boolean): boolean {
  const v = p[key];
  return typeof v === 'boolean' ? v : fallback;
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function isProtectedProcess(name: string): boolean {
  return PROTECTED_SYSTEM_PROCESSES.has(name.trim().toLowerCase());
}

function mapFocusRow(r: AnyRow): AnyRow {
  return {
    id: r.id,
    client_token: r.client_token ?? null,
    mode: r.mode,
    status: r.status,
    planned_duration_sec: Number(r.planned_duration_sec ?? 0),
    break_duration_sec: Number(r.break_duration_sec ?? 0),
    actual_duration_sec: Number(r.actual_duration_sec ?? 0),
    pause_duration_sec: Number(r.pause_duration_sec ?? 0),
    break_taken_sec: Number(r.break_taken_sec ?? 0),
    subject_id: r.subject_id ?? null,
    subject_name: r.subject_name ?? null,
    project_id: r.project_id ?? null,
    project_name: r.project_name ?? null,
    task_id: r.task_id ?? null,
    category: r.category,
    title: r.title,
    notes: r.notes ?? '',
    started_at: r.started_at,
    paused_at: r.paused_at ?? null,
    ended_at: r.ended_at ?? null,
    xp_awarded: Number(r.xp_awarded ?? 0),
    created_at: r.created_at,
    updated_at: r.updated_at,
    interruptions_count: Number(r.interruptions_count ?? 0),
  };
}

function mapJournalRow(r: AnyRow): AnyRow {
  return {
    id: r.id,
    entry_date: r.entry_date,
    start_time: r.start_time,
    end_time: r.end_time,
    start_minute: Number(r.start_minute),
    end_minute: Number(r.end_minute),
    title: r.title,
    description: r.description ?? '',
    notes: r.notes ?? '',
    category: r.category,
    subject_id: r.subject_id ?? null,
    subject_name: r.subject_name ?? null,
    project_id: r.project_id ?? null,
    project_name: r.project_name ?? null,
    focus_session_id: r.focus_session_id ?? null,
    mood: r.mood ?? null,
    tags: parseJsonSafe<string[]>(r.tags, []),
    source: r.source,
    exclude_from_ai: Number(r.exclude_from_ai ?? 0),
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

const FOCUS_SELECT = `
  SELECT fs.*, s.name AS subject_name, p.name AS project_name,
         (SELECT COUNT(*) FROM interruptions i WHERE i.focus_session_id = fs.id) AS interruptions_count
  FROM focus_sessions fs
  LEFT JOIN subjects s ON s.id = fs.subject_id
  LEFT JOIN projects p ON p.id = fs.project_id
`;

const TASK_SELECT = `
  SELECT t.*, s.name AS subject_name, p.name AS project_name
  FROM tasks t
  LEFT JOIN subjects s ON s.id = t.subject_id
  LEFT JOIN projects p ON p.id = t.project_id
`;

const JOURNAL_SELECT = `
  SELECT j.*, s.name AS subject_name, p.name AS project_name
  FROM journal_entries j
  LEFT JOIN subjects s ON s.id = j.subject_id
  LEFT JOIN projects p ON p.id = j.project_id
`;

export class RegainEngine {
  dbPath: string;
  migrationsDir: string;
  db: DatabaseSyncType;
  credentials: LocalCredentialStore;

  constructor(dbPath: string, migrationsDir: string) {
    this.dbPath = dbPath;
    this.migrationsDir = migrationsDir;
    const dataDir = path.dirname(dbPath);
    fs.mkdirSync(dataDir, { recursive: true });
    this.credentials = new LocalCredentialStore(dataDir);
    this.db = this.openDb();
    this.runMigrations();
  }

  private openDb(): DatabaseSyncType {
    const conn = new DatabaseSync(this.dbPath);
    conn.exec('PRAGMA journal_mode = WAL;');
    conn.exec('PRAGMA foreign_keys = ON;');
    conn.exec('PRAGMA synchronous = NORMAL;');
    conn.exec('PRAGMA busy_timeout = 5000;');
    return conn;
  }

  close(): void {
    try {
      this.db.close();
    } catch {
      // ignore if already closed
    }
  }

  runMigrations(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const files = fs
      .readdirSync(this.migrationsDir)
      .filter((f) => /^\d+_.*\.sql$/.test(f))
      .sort();

    for (const file of files) {
      const version = Number(file.split('_')[0]);
      const name = file.replace(/\.sql$/, '');
      const existing = this.db
        .prepare('SELECT COUNT(*) AS c FROM schema_migrations WHERE version = ?')
        .get(version) as { c: number };
      if (existing.c > 0) continue;

      const sql = fs.readFileSync(path.join(this.migrationsDir, file), 'utf8');
      this.db.exec('BEGIN IMMEDIATE;');
      try {
        this.db.exec(sql);
        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(version, name, nowIso());
        this.db.exec('COMMIT;');
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }
  }

  private backupsDir(): string {
    return path.join(path.dirname(this.dbPath), 'backups');
  }

  async invoke(command: string, payload: Payload = {}): Promise<unknown> {
    const p = payload && typeof payload === 'object' ? payload : {};
    switch (command) {
      case 'get_runtime_info': return this.getRuntimeInfo();
      case 'get_settings': return this.getSettings();
      case 'update_settings': return this.updateSettings(p);
      case 'get_user': return this.getUser();
      case 'update_user': return this.updateUser(p);
      case 'list_subjects': return this.listSubjects();
      case 'create_subject': return this.createSubject(p);
      case 'delete_subject': return this.deleteSubject(p);
      case 'get_overview': return this.getOverview(p);
      case 'get_active_focus_session': return this.getActiveFocusSession();
      case 'start_focus_session': return this.startFocusSession(p);
      case 'pause_focus_session': return this.pauseFocusSession(p);
      case 'resume_focus_session': return this.resumeFocusSession(p);
      case 'complete_focus_session': return this.completeFocusSession(p);
      case 'abort_focus_session': return this.abortFocusSession(p);
      case 'list_focus_sessions': return this.listFocusSessions(p);
      case 'log_interruption': return this.logInterruption(p);
      case 'list_interruptions': return this.listInterruptions(p);
      case 'list_blocked_apps': return this.listBlockedApps();
      case 'upsert_blocked_app': return this.upsertBlockedApp(p);
      case 'delete_blocked_app': return this.deleteBlockedApp(p);
      case 'scan_processes': return this.scanProcesses();
      case 'close_distracting_app': return this.closeDistractingApp(p);
      case 'list_app_usage': return this.listAppUsage(p);
      case 'log_app_usage': return this.logAppUsage(p);
      case 'list_tasks': return this.listTasks(p);
      case 'create_task': return this.createTask(p);
      case 'update_task': return this.updateTask(p);
      case 'delete_task': return this.deleteTask(p);
      case 'reschedule_missed_tasks': return this.rescheduleMissedTasks(p);
      case 'list_routines': return this.listRoutines();
      case 'create_routine': return this.createRoutine(p);
      case 'add_routine_task': return this.addRoutineTask(p);
      case 'delete_routine_task': return this.deleteRoutineTask(p);
      case 'delete_routine': return this.deleteRoutine(p);
      case 'apply_routine_to_date': return this.applyRoutineToDate(p);
      case 'list_journal_entries': return this.listJournalEntries(p);
      case 'search_journal_entries': return this.searchJournalEntries(p);
      case 'get_journal_calendar': return this.getJournalCalendar(p);
      case 'create_journal_entry': return this.createJournalEntry(p);
      case 'update_journal_entry': return this.updateJournalEntry(p);
      case 'delete_journal_entry': return this.deleteJournalEntry(p);
      case 'merge_journal_entries': return this.mergeJournalEntries(p);
      case 'split_journal_entry': return this.splitJournalEntry(p);
      case 'get_daily_reflection': return this.getDailyReflection(p);
      case 'save_daily_reflection': return this.saveDailyReflection(p);
      case 'list_projects': return this.listProjects();
      case 'create_project': return this.createProject(p);
      case 'update_project': return this.updateProject(p);
      case 'delete_project': return this.deleteProject(p);
      case 'create_milestone': return this.createMilestone(p);
      case 'toggle_milestone': return this.toggleMilestone(p);
      case 'delete_milestone': return this.deleteMilestone(p);
      case 'get_coding_summary': return this.getCodingSummary();
      case 'add_manual_coding_activity': return this.addManualCodingActivity(p);
      case 'delete_coding_activity': return this.deleteCodingActivity(p);
      case 'save_integration_config': return this.saveIntegrationConfig(p);
      case 'sync_coding_integration': return await this.syncCodingIntegration(p);
      case 'get_gamification_overview': return this.getGamificationOverview();
      case 'claim_quest': return this.claimQuest(p);
      case 'mark_achievements_notified': return this.markAchievementsNotified();
      case 'get_analytics': return this.getAnalytics(p);
      case 'list_test_scores': return this.listTestScores();
      case 'create_test_score': return this.createTestScore(p);
      case 'delete_test_score': return this.deleteTestScore(p);
      case 'save_ai_credential': return this.saveAiCredential(p);
      case 'clear_ai_credential': return this.clearAiCredential();
      case 'list_ollama_models': return await this.listOllamaModels();
      case 'list_ai_conversations': return this.listAiConversations();
      case 'get_ai_messages': return this.getAiMessages(p);
      case 'delete_ai_conversation': return this.deleteAiConversation(p);
      case 'clear_all_ai_history': return this.clearAllAiHistory();
      case 'run_ai_feature': return await this.runAiFeature(p);
      case 'apply_proposed_plan': return this.applyProposedPlan(p);
      case 'dismiss_proposed_plan': return this.dismissProposedPlan(p);
      case 'create_backup': return this.createBackup();
      case 'list_backups': return this.listBackups();
      case 'restore_backup': return this.restoreBackup(p);
      case 'export_data': return this.exportData(p);
      case 'import_data': return this.importData(p);
      case 'delete_all_personal_data': return this.deleteAllPersonalData(p);
      default:
        throw new ValidationError(`Unknown command: ${command}`, 404);
    }
  }

  // ---------------- Runtime & Settings ----------------

  getRuntimeInfo() {
    const ver = this.db
      .prepare('SELECT COALESCE(MAX(version), 0) AS v FROM schema_migrations')
      .get() as { v: number };
    const size = fs.existsSync(this.dbPath) ? fs.statSync(this.dbPath).size : 0;
    return {
      runtime: 'web_preview',
      platform: process.platform,
      db_path: this.dbPath,
      db_size_bytes: size,
      schema_version: Number(ver.v),
      app_version: '0.1.0',
      openai_credential: this.credentials.status('openai_api_key'),
    };
  }

  getSettings(): AppSettings {
    const rows = this.db.prepare('SELECT key, value FROM settings ORDER BY key ASC').all() as {
      key: string;
      value: string;
    }[];
    const out: Record<string, unknown> = {};
    for (const r of rows) {
      out[r.key] = parseJsonSafe(r.value, r.value);
    }
    return out as AppSettings;
  }

  private getSettingNum(key: string, fallback: number): number {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    if (!row) return fallback;
    const parsed = parseJsonSafe<unknown>(row.value, fallback);
    const n = Number(parsed);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  }

  updateSettings(p: Payload): AppSettings {
    const entries =
      p.entries && typeof p.entries === 'object' && !Array.isArray(p.entries)
        ? (p.entries as Record<string, unknown>)
        : p;
    const now = nowIso();
    const stmt = this.db.prepare(`
      INSERT INTO settings (key, value, category, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, category = excluded.category, updated_at = excluded.updated_at
    `);
    for (const [k, v] of Object.entries(entries)) {
      if (v === undefined) continue;
      const cat = k.includes('.') ? k.split('.')[0] : 'general';
      stmt.run(k, JSON.stringify(v), cat, now);
    }
    return this.getSettings();
  }

  getUser(): UserProfile {
    const r = this.db.prepare("SELECT * FROM users WHERE id = 'local-user'").get() as AnyRow;
    const xp = Number(r.xp_total ?? 0);
    const lvl = computeLevelFromXp(xp);
    return {
      id: String(r.id),
      display_name: String(r.display_name),
      email: (r.email as string | null) ?? null,
      timezone: String(r.timezone),
      exam_target: (r.exam_target as string | null) ?? null,
      daily_focus_goal_min: Number(r.daily_focus_goal_min),
      daily_study_goal_min: Number(r.daily_study_goal_min),
      xp_total: xp,
      level: lvl.level,
      level_xp_start: lvl.level_xp_start,
      level_xp_next: lvl.level_xp_next,
      level_progress_pct: lvl.level_progress_pct,
      current_streak: Number(r.current_streak ?? 0),
      longest_streak: Number(r.longest_streak ?? 0),
      last_active_date: (r.last_active_date as string | null) ?? null,
      weekly_rest_allowance: Number(r.weekly_rest_allowance ?? 1),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    };
  }

  updateUser(p: Payload): UserProfile {
    const cur = this.getUser();
    const displayName = optStr(p, 'display_name') ?? cur.display_name;
    const examTarget = 'exam_target' in p ? strVal(p, 'exam_target', '') : cur.exam_target ?? '';
    const timezone = optStr(p, 'timezone') ?? cur.timezone;
    const focusGoal = Math.max(15, Math.min(960, Math.round(numVal(p, 'daily_focus_goal_min', cur.daily_focus_goal_min))));
    const studyGoal = Math.max(0, Math.min(960, Math.round(numVal(p, 'daily_study_goal_min', cur.daily_study_goal_min))));
    const restAllow = Math.max(0, Math.min(3, Math.round(numVal(p, 'weekly_rest_allowance', cur.weekly_rest_allowance))));
    this.db
      .prepare(
        `UPDATE users SET display_name = ?, exam_target = ?, timezone = ?, daily_focus_goal_min = ?,
         daily_study_goal_min = ?, weekly_rest_allowance = ?, updated_at = ? WHERE id = 'local-user'`,
      )
      .run(displayName, examTarget, timezone, focusGoal, studyGoal, restAllow, nowIso());
    return this.getUser();
  }

  // ---------------- Subjects ----------------

  listSubjects() {
    return this.db
      .prepare('SELECT * FROM subjects ORDER BY sort_order ASC, name ASC')
      .all() as AnyRow[];
  }

  createSubject(p: Payload) {
    const name = strVal(p, 'name').trim();
    if (!name) throw new ValidationError('Subject name is required.');
    const code = (optStr(p, 'code') ?? name.slice(0, 3)).toUpperCase();
    const color = strVal(p, 'color', '#2DD4BF');
    const target = Math.max(0, Math.min(80, numVal(p, 'target_hours_week', 6)));
    const id = `subj-${crypto.randomUUID()}`;
    const now = nowIso();
    try {
      this.db
        .prepare(
          'INSERT INTO subjects (id, name, code, color, target_hours_week, is_academic, sort_order, created_at) VALUES (?, ?, ?, ?, ?, 1, 50, ?)',
        )
        .run(id, name, code, color, target, now);
    } catch (e) {
      throw new ValidationError(`Could not add subject "${name}": it may already exist.`);
    }
    return this.db.prepare('SELECT * FROM subjects WHERE id = ?').get(id);
  }

  deleteSubject(p: Payload) {
    const id = strVal(p, 'id');
    this.db.prepare('DELETE FROM subjects WHERE id = ?').run(id);
    return { deleted: true };
  }

  // ---------------- Daily Statistics & Gamification Core ----------------

  private refreshDailyStats(date: string): void {
    const focus = this.db
      .prepare(
        "SELECT COALESCE(SUM(actual_duration_sec), 0) AS s FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) = ?",
      )
      .get(date) as { s: number };
    const tasks = this.db
      .prepare(
        `SELECT COUNT(*) AS planned,
                COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
                COALESCE(SUM(CASE WHEN status = 'missed' THEN 1 ELSE 0 END), 0) AS missed
         FROM tasks WHERE scheduled_date = ? AND status != 'rest'`,
      )
      .get(date) as { planned: number; completed: number; missed: number };
    const journal = this.db
      .prepare(
        'SELECT COALESCE(SUM(end_minute - start_minute), 0) AS mins, COUNT(*) AS cnt FROM journal_entries WHERE entry_date = ?',
      )
      .get(date) as { mins: number; cnt: number };
    const coding = this.db
      .prepare('SELECT COALESCE(SUM(duration_sec), 0) AS s FROM coding_activity WHERE activity_date = ?')
      .get(date) as { s: number };
    const inter = this.db
      .prepare('SELECT COUNT(*) AS c FROM interruptions WHERE substr(occurred_at, 1, 10) = ?')
      .get(date) as { c: number };
    const xp = this.db
      .prepare('SELECT COALESCE(SUM(amount), 0) AS a FROM xp_transactions WHERE substr(created_at, 1, 10) = ?')
      .get(date) as { a: number };
    const refl = this.db
      .prepare('SELECT is_rest_day FROM daily_reflections WHERE reflection_date = ?')
      .get(date) as { is_rest_day: number } | undefined;

    this.db
      .prepare(
        `INSERT INTO daily_statistics
          (stat_date, focus_seconds, planned_tasks, completed_tasks, missed_tasks,
           journal_minutes, journal_count, coding_seconds, interruptions_count, xp_earned, is_rest_day, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(stat_date) DO UPDATE SET
           focus_seconds = excluded.focus_seconds,
           planned_tasks = excluded.planned_tasks,
           completed_tasks = excluded.completed_tasks,
           missed_tasks = excluded.missed_tasks,
           journal_minutes = excluded.journal_minutes,
           journal_count = excluded.journal_count,
           coding_seconds = excluded.coding_seconds,
           interruptions_count = excluded.interruptions_count,
           xp_earned = excluded.xp_earned,
           is_rest_day = excluded.is_rest_day,
           updated_at = excluded.updated_at`,
      )
      .run(
        date,
        Number(focus.s),
        Number(tasks.planned),
        Number(tasks.completed),
        Number(tasks.missed),
        Number(journal.mins),
        Number(journal.cnt),
        Number(coding.s),
        Number(inter.c),
        Number(xp.a),
        refl?.is_rest_day ? 1 : 0,
        nowIso(),
      );
  }

  private computeStreaks(): { current: number; longest: number; lastActive: string | null } {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT d FROM (
          SELECT substr(started_at, 1, 10) AS d FROM focus_sessions WHERE status = 'completed' AND actual_duration_sec >= 60
          UNION SELECT entry_date AS d FROM journal_entries
          UNION SELECT reflection_date AS d FROM daily_reflections
          UNION SELECT scheduled_date AS d FROM tasks WHERE status = 'completed'
        ) WHERE d IS NOT NULL AND length(d) = 10 ORDER BY d ASC`,
      )
      .all() as { d: string }[];

    if (rows.length === 0) return { current: 0, longest: 0, lastActive: null };
    const set = new Set(rows.map((r) => r.d));
    const dates = rows.map((r) => r.d);
    const lastActive = dates[dates.length - 1];

    let longest = 1;
    let run = 1;
    for (let i = 1; i < dates.length; i++) {
      if (addDays(dates[i - 1], 1) === dates[i]) {
        run += 1;
        if (run > longest) longest = run;
      } else {
        run = 1;
      }
    }

    const today = todayUtc();
    const yesterday = addDays(today, -1);
    let cursor: string | null = set.has(today) ? today : set.has(yesterday) ? yesterday : null;
    let current = 0;
    while (cursor && set.has(cursor)) {
      current += 1;
      cursor = addDays(cursor, -1);
    }
    return { current, longest: Math.max(longest, current), lastActive };
  }

  private recomputeUserTotals(): void {
    const row = this.db
      .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM xp_transactions WHERE user_id = 'local-user'")
      .get() as { total: number };
    const totalXp = Math.max(0, Number(row.total));
    const lvl = computeLevelFromXp(totalXp);
    const streaks = this.computeStreaks();
    this.db
      .prepare(
        `UPDATE users
         SET xp_total = ?, level = ?, current_streak = ?, longest_streak = MAX(longest_streak, ?),
             last_active_date = COALESCE(?, last_active_date), updated_at = ?
         WHERE id = 'local-user'`,
      )
      .run(totalXp, lvl.level, streaks.current, streaks.longest, streaks.lastActive, nowIso());
  }

  private achievementMetricValue(conditionType: string): number {
    const queries: Record<string, string> = {
      focus_sessions_count: "SELECT COUNT(*) AS v FROM focus_sessions WHERE status = 'completed'",
      focus_total_hours:
        "SELECT COALESCE(CAST(SUM(actual_duration_sec) / 3600 AS INTEGER), 0) AS v FROM focus_sessions WHERE status = 'completed'",
      journal_entries_count: 'SELECT COUNT(*) AS v FROM journal_entries',
      reflections_count:
        "SELECT COUNT(*) AS v FROM daily_reflections WHERE accomplished != '' OR went_well != '' OR improve_tomorrow != ''",
      tasks_completed_count: "SELECT COUNT(*) AS v FROM tasks WHERE status = 'completed'",
      longest_streak:
        "SELECT MAX(current_streak, longest_streak) AS v FROM users WHERE id = 'local-user'",
      milestones_completed_count: 'SELECT COUNT(*) AS v FROM project_milestones WHERE is_completed = 1',
      coding_total_hours:
        'SELECT COALESCE(CAST(SUM(duration_sec) / 3600 AS INTEGER), 0) AS v FROM coding_activity',
      rest_days_count: 'SELECT COUNT(*) AS v FROM daily_reflections WHERE is_rest_day = 1',
    };
    const sql = queries[conditionType];
    if (!sql) return 0;
    const r = this.db.prepare(sql).get() as { v: number } | undefined;
    return Number(r?.v ?? 0);
  }

  private evaluateAchievements(): NewlyUnlockedAchievement[] {
    const candidates = this.db
      .prepare(
        `SELECT a.*
         FROM achievements a
         LEFT JOIN user_achievements ua ON ua.achievement_id = a.id AND ua.user_id = 'local-user'
         WHERE ua.id IS NULL
         ORDER BY a.sort_order ASC`,
      )
      .all() as AnyRow[];

    const unlocked: NewlyUnlockedAchievement[] = [];
    for (const a of candidates) {
      const val = this.achievementMetricValue(String(a.condition_type));
      if (val >= Number(a.condition_target)) {
        const now = nowIso();
        const res = this.db
          .prepare(
            "INSERT OR IGNORE INTO user_achievements (id, user_id, achievement_id, unlocked_at, notified) VALUES (?, 'local-user', ?, ?, 0)",
          )
          .run(crypto.randomUUID(), String(a.id), now);
        if (Number(res.changes) > 0) {
          const xpReward = Number(a.xp_reward ?? 0);
          if (xpReward > 0) {
            this.db
              .prepare(
                `INSERT OR IGNORE INTO xp_transactions
                  (id, user_id, idempotency_key, source_type, source_id, amount, reason, created_at)
                 VALUES (?, 'local-user', ?, 'achievement', ?, ?, ?, ?)`,
              )
              .run(
                crypto.randomUUID(),
                `ach:${String(a.id)}`,
                String(a.id),
                xpReward,
                `Achievement unlocked: ${String(a.title)}`,
                now,
              );
          }
          unlocked.push({
            id: String(a.id),
            title: String(a.title),
            description: String(a.description),
            tier: a.tier as NewlyUnlockedAchievement['tier'],
            xp_reward: xpReward,
            icon: String(a.icon),
          });
        }
      }
    }
    return unlocked;
  }

  private awardXpIdempotent(
    idempotencyKey: string,
    sourceType: string,
    sourceId: string | null,
    amount: number,
    reason: string,
  ): RewardOutcome {
    const safeAmount = Math.max(0, Math.round(amount));
    const prev = this.getUser();
    let awarded = 0;

    if (safeAmount > 0) {
      const res = this.db
        .prepare(
          `INSERT OR IGNORE INTO xp_transactions
            (id, user_id, idempotency_key, source_type, source_id, amount, reason, created_at)
           VALUES (?, 'local-user', ?, ?, ?, ?, ?, ?)`,
        )
        .run(crypto.randomUUID(), idempotencyKey, sourceType, sourceId, safeAmount, reason, nowIso());
      if (Number(res.changes) > 0) awarded = safeAmount;
    }

    this.recomputeUserTotals();
    const unlocked = this.evaluateAchievements();
    this.recomputeUserTotals();
    const next = this.getUser();
    const bonusXp = unlocked.reduce((acc, a) => acc + a.xp_reward, 0);

    return {
      xp_awarded: awarded + bonusXp,
      new_xp_total: next.xp_total,
      new_level: next.level,
      leveled_up: next.level > prev.level,
      unlocked_achievements: unlocked,
    };
  }

  // ---------------- Overview Dashboard ----------------

  getOverview(p: Payload) {
    const date = optStr(p, 'date') ?? todayUtc();
    const user = this.getUser();
    const focusRow = this.db
      .prepare(
        "SELECT COALESCE(SUM(actual_duration_sec), 0) AS sec, COUNT(*) AS cnt FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) = ?",
      )
      .get(date) as { sec: number; cnt: number };
    const taskRow = this.db
      .prepare(
        `SELECT COUNT(*) AS planned,
                COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
                COALESCE(SUM(CASE WHEN status = 'missed' THEN 1 ELSE 0 END), 0) AS missed
         FROM tasks WHERE scheduled_date = ? AND status != 'rest'`,
      )
      .get(date) as { planned: number; completed: number; missed: number };
    const journalRow = this.db
      .prepare(
        'SELECT COALESCE(SUM(end_minute - start_minute), 0) AS mins, COUNT(*) AS cnt FROM journal_entries WHERE entry_date = ?',
      )
      .get(date) as { mins: number; cnt: number };
    const codingRow = this.db
      .prepare('SELECT COALESCE(SUM(duration_sec), 0) AS sec FROM coding_activity WHERE activity_date = ?')
      .get(date) as { sec: number };
    const interRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM interruptions WHERE substr(occurred_at, 1, 10) = ?')
      .get(date) as { cnt: number };
    const reflRow = this.db
      .prepare('SELECT is_rest_day FROM daily_reflections WHERE reflection_date = ?')
      .get(date) as { is_rest_day: number } | undefined;

    const focusPct = Math.min(100, (Number(focusRow.sec) / (user.daily_focus_goal_min * 60)) * 100);
    const taskPct = taskRow.planned > 0 ? (Number(taskRow.completed) / Number(taskRow.planned)) * 100 : focusPct;
    const dailyProgressPct =
      taskRow.planned > 0 ? Math.round(focusPct * 0.5 + taskPct * 0.5) : Math.round(focusPct);

    const activeRow = this.db
      .prepare(`${FOCUS_SELECT} WHERE fs.status IN ('running', 'paused') ORDER BY fs.started_at DESC LIMIT 1`)
      .get() as AnyRow | undefined;

    const todayTasks = this.db
      .prepare(
        `${TASK_SELECT} WHERE t.scheduled_date = ? ORDER BY COALESCE(t.start_minute, 9999) ASC, t.created_at ASC`,
      )
      .all(date) as AnyRow[];

    const recentJournal = (
      this.db
        .prepare(`${JOURNAL_SELECT} ORDER BY j.entry_date DESC, j.start_minute DESC LIMIT 5`)
        .all() as AnyRow[]
    ).map(mapJournalRow);

    const weeklySeries = [];
    for (let i = 6; i >= 0; i--) {
      const ds = addDays(date, -i);
      const fm = this.db
        .prepare(
          "SELECT COALESCE(CAST(ROUND(SUM(actual_duration_sec) / 60.0) AS INTEGER), 0) AS m FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) = ?",
        )
        .get(ds) as { m: number };
      const pm = this.db
        .prepare(
          "SELECT COALESCE(SUM(end_minute - start_minute), 0) AS m FROM tasks WHERE scheduled_date = ? AND start_minute IS NOT NULL AND end_minute IS NOT NULL AND status != 'rest'",
        )
        .get(ds) as { m: number };
      const cm = this.db
        .prepare(
          'SELECT COALESCE(CAST(ROUND(SUM(duration_sec) / 60.0) AS INTEGER), 0) AS m FROM coding_activity WHERE activity_date = ?',
        )
        .get(ds) as { m: number };
      weeklySeries.push({
        date: ds,
        label: dayLabel(ds),
        focus_minutes: Number(fm.m),
        planned_minutes: Number(pm.m),
        coding_minutes: Number(cm.m),
      });
    }

    const latestAi = this.db
      .prepare(
        `SELECT m.content, m.created_at, c.provider, c.feature_type
         FROM ai_messages m JOIN ai_conversations c ON c.id = m.conversation_id
         WHERE m.role = 'assistant' ORDER BY m.created_at DESC LIMIT 1`,
      )
      .get() as AnyRow | undefined;

    const anyCount = this.db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM focus_sessions) + (SELECT COUNT(*) FROM tasks) +
                (SELECT COUNT(*) FROM journal_entries) + (SELECT COUNT(*) FROM projects) +
                (SELECT COUNT(*) FROM coding_activity) AS c`,
      )
      .get() as { c: number };

    return {
      date,
      user,
      today_focus_seconds: Number(focusRow.sec),
      today_focus_sessions: Number(focusRow.cnt),
      today_planned_tasks: Number(taskRow.planned),
      today_completed_tasks: Number(taskRow.completed),
      today_missed_tasks: Number(taskRow.missed),
      today_journal_minutes: Number(journalRow.mins),
      today_journal_entries: Number(journalRow.cnt),
      today_coding_seconds: Number(codingRow.sec),
      today_interruptions: Number(interRow.cnt),
      is_rest_day: Boolean(reflRow?.is_rest_day),
      daily_progress_pct: dailyProgressPct,
      active_session: activeRow ? mapFocusRow(activeRow) : null,
      today_tasks: todayTasks,
      recent_journal: recentJournal,
      weekly_focus_series: weeklySeries,
      latest_ai_insight: latestAi ?? null,
      has_any_data: Number(anyCount.c) > 0,
    };
  }

  // ---------------- Focus Engine ----------------

  getActiveFocusSession() {
    const row = this.db
      .prepare(`${FOCUS_SELECT} WHERE fs.status IN ('running', 'paused') ORDER BY fs.started_at DESC LIMIT 1`)
      .get() as AnyRow | undefined;
    return row ? mapFocusRow(row) : null;
  }

  startFocusSession(p: Payload) {
    const clientToken = optStr(p, 'client_token');
    if (clientToken) {
      const existing = this.db
        .prepare(`${FOCUS_SELECT} WHERE fs.client_token = ?`)
        .get(clientToken) as AnyRow | undefined;
      if (existing) return mapFocusRow(existing);
    }

    const active = this.db
      .prepare("SELECT COUNT(*) AS c FROM focus_sessions WHERE status IN ('running', 'paused')")
      .get() as { c: number };
    if (active.c > 0) {
      throw new ValidationError(
        'An active focus session is already in progress. Pause, complete, or end it first.',
      );
    }

    const mode = strVal(p, 'mode', 'countdown') === 'stopwatch' ? 'stopwatch' : 'countdown';
    const plannedSec = Math.max(0, Math.round(numVal(p, 'planned_duration_sec', 2700)));
    const breakSec = Math.max(0, Math.round(numVal(p, 'break_duration_sec', 600)));
    const subjectId = optStr(p, 'subject_id');
    const projectId = optStr(p, 'project_id');
    const taskId = optStr(p, 'task_id');
    const category = strVal(p, 'category', 'JEE Study');
    const title = optStr(p, 'title') ?? 'Focus Session';
    const id = crypto.randomUUID();
    const now = nowIso();

    this.db
      .prepare(
        `INSERT INTO focus_sessions
          (id, client_token, mode, status, planned_duration_sec, break_duration_sec,
           subject_id, project_id, task_id, category, title, started_at, created_at, updated_at)
         VALUES (?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, clientToken, mode, plannedSec, breakSec, subjectId, projectId, taskId, category, title, now, now, now);

    if (taskId) {
      this.db
        .prepare("UPDATE tasks SET status = 'in_progress', updated_at = ? WHERE id = ? AND status = 'planned'")
        .run(now, taskId);
    }

    const row = this.db.prepare(`${FOCUS_SELECT} WHERE fs.id = ?`).get(id) as AnyRow;
    return mapFocusRow(row);
  }

  pauseFocusSession(p: Payload) {
    const id = strVal(p, 'id');
    const now = nowIso();
    this.db
      .prepare("UPDATE focus_sessions SET status = 'paused', paused_at = ?, updated_at = ? WHERE id = ? AND status = 'running'")
      .run(now, now, id);
    const row = this.db.prepare(`${FOCUS_SELECT} WHERE fs.id = ?`).get(id) as AnyRow | undefined;
    if (!row) throw new ValidationError('Focus session not found.', 404);
    return mapFocusRow(row);
  }

  resumeFocusSession(p: Payload) {
    const id = strVal(p, 'id');
    const cur = this.db
      .prepare("SELECT paused_at FROM focus_sessions WHERE id = ? AND status = 'paused'")
      .get(id) as { paused_at: string | null } | undefined;
    const extraPause = cur?.paused_at
      ? Math.max(0, Math.round((Date.now() - Date.parse(cur.paused_at)) / 1000))
      : 0;
    const now = nowIso();
    this.db
      .prepare(
        "UPDATE focus_sessions SET status = 'running', paused_at = NULL, pause_duration_sec = pause_duration_sec + ?, updated_at = ? WHERE id = ? AND status = 'paused'",
      )
      .run(extraPause, now, id);
    const row = this.db.prepare(`${FOCUS_SELECT} WHERE fs.id = ?`).get(id) as AnyRow | undefined;
    if (!row) throw new ValidationError('Focus session not found.', 404);
    return mapFocusRow(row);
  }

  completeFocusSession(p: Payload) {
    const id = strVal(p, 'id');
    const notes = strVal(p, 'notes', '');
    const cur = this.db.prepare('SELECT * FROM focus_sessions WHERE id = ?').get(id) as
      | AnyRow
      | undefined;
    if (!cur) throw new ValidationError('Focus session not found.', 404);
    if (cur.status === 'completed') {
      const sess = this.db.prepare(`${FOCUS_SELECT} WHERE fs.id = ?`).get(id) as AnyRow;
      return { session: mapFocusRow(sess), reward: null };
    }

    const nowMs = Date.now();
    const startMs = Date.parse(String(cur.started_at));
    const extraPause = cur.paused_at
      ? Math.max(0, Math.round((nowMs - Date.parse(String(cur.paused_at))) / 1000))
      : 0;
    const computedSec = Math.max(
      0,
      Math.round((nowMs - startMs) / 1000) - Number(cur.pause_duration_sec ?? 0) - extraPause,
    );
    const overrideSec = optNum(p, 'actual_duration_sec');
    // Allow explicit override within reasonable bounds (and for tests with allow_exact_duration)
    const actualSec =
      overrideSec !== null
        ? Math.max(0, Math.round(overrideSec))
        : computedSec;

    const now = nowIso();
    const minXpMin = this.getSettingNum('focus.minMinutesForXp', 10);
    const xpRule = this.getSettingNum('gamification.xpFocusSession', 20);
    // Idle time guard: require minimum active duration for XP
    const eligibleXp = actualSec >= minXpMin * 60 ? xpRule : 0;

    this.db
      .prepare(
        `UPDATE focus_sessions
         SET status = 'completed', actual_duration_sec = ?, pause_duration_sec = pause_duration_sec + ?,
             paused_at = NULL, ended_at = ?, notes = ?, xp_awarded = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(actualSec, extraPause, now, notes, eligibleXp, now, id);

    const settings = this.getSettings();
    const autoJournal = settings['focus.autoLogJournal'] !== false;
    if (autoJournal && actualSec >= 60) {
      const startDt = new Date(startMs);
      const entryDate = startDt.toISOString().slice(0, 10);
      const startMinute = Math.min(1438, startDt.getUTCHours() * 60 + startDt.getUTCMinutes());
      const durMin = Math.max(1, Math.ceil(actualSec / 60));
      const endMinute = Math.min(1440, startMinute + durMin);
      this.db
        .prepare(
          `INSERT INTO journal_entries
            (id, entry_date, start_time, end_time, start_minute, end_minute, title, description,
             category, subject_id, project_id, focus_session_id, source, tags, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'auto_focus', '["focus"]', ?, ?)`,
        )
        .run(
          crypto.randomUUID(),
          entryDate,
          minsToHhmm(startMinute),
          minsToHhmm(endMinute),
          startMinute,
          endMinute,
          String(cur.title),
          notes,
          String(cur.category),
          (cur.subject_id as string | null) ?? null,
          (cur.project_id as string | null) ?? null,
          id,
          now,
          now,
        );
    }

    if (boolVal(p, 'mark_task_completed', false) && cur.task_id) {
      this.db
        .prepare("UPDATE tasks SET status = 'completed', completed_at = ?, updated_at = ? WHERE id = ?")
        .run(now, now, String(cur.task_id));
    }

    const reward = this.awardXpIdempotent(
      `focus:${id}`,
      'focus_session',
      id,
      eligibleXp,
      `Completed focus session: ${String(cur.title)}`,
    );
    this.refreshDailyStats(String(cur.started_at).slice(0, 10));

    const sess = this.db.prepare(`${FOCUS_SELECT} WHERE fs.id = ?`).get(id) as AnyRow;
    return { session: mapFocusRow(sess), reward };
  }

  abortFocusSession(p: Payload) {
    const id = strVal(p, 'id');
    const notes = strVal(p, 'notes', '');
    const now = nowIso();
    this.db
      .prepare(
        `UPDATE focus_sessions
         SET status = 'aborted', ended_at = ?, paused_at = NULL,
             notes = CASE WHEN ? != '' THEN ? ELSE notes END, updated_at = ?
         WHERE id = ? AND status IN ('running', 'paused')`,
      )
      .run(now, notes, notes, now, id);
    const row = this.db.prepare(`${FOCUS_SELECT} WHERE fs.id = ?`).get(id) as AnyRow | undefined;
    if (!row) throw new ValidationError('Focus session not found.', 404);
    return mapFocusRow(row);
  }

  listFocusSessions(p: Payload) {
    const limit = Math.max(1, Math.min(500, Math.round(numVal(p, 'limit', 50))));
    const rows = this.db
      .prepare(`${FOCUS_SELECT} ORDER BY fs.started_at DESC LIMIT ?`)
      .all(limit) as AnyRow[];
    return rows.map(mapFocusRow);
  }

  logInterruption(p: Payload) {
    const id = crypto.randomUUID();
    const sessionId = optStr(p, 'focus_session_id');
    const processName = strVal(p, 'process_name', '').trim();
    const reason = optStr(p, 'reason') ?? 'Distraction logged';
    const actionTaken = strVal(p, 'action_taken', 'manual_log');
    const durationSec = Math.max(0, Math.round(numVal(p, 'duration_sec', 0)));
    const notes = strVal(p, 'notes', '');
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO interruptions (id, focus_session_id, process_name, reason, action_taken, duration_sec, occurred_at, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, sessionId, processName, reason, actionTaken, durationSec, now, notes);
    this.refreshDailyStats(now.slice(0, 10));
    return this.db.prepare('SELECT * FROM interruptions WHERE id = ?').get(id);
  }

  listInterruptions(p: Payload) {
    const limit = Math.max(1, Math.min(500, Math.round(numVal(p, 'limit', 50))));
    return this.db
      .prepare('SELECT * FROM interruptions ORDER BY occurred_at DESC LIMIT ?')
      .all(limit);
  }

  // ---------------- Process Monitor & Blocked Apps ----------------

  listBlockedApps() {
    return this.db.prepare('SELECT * FROM blocked_apps ORDER BY display_name ASC').all();
  }

  upsertBlockedApp(p: Payload) {
    const processName = strVal(p, 'process_name').trim();
    if (!processName) {
      throw new ValidationError('Process name is required (e.g. discord.exe or steam.exe).');
    }
    if (isProtectedProcess(processName)) {
      throw new ValidationError(
        `"${processName}" is a protected system process and cannot be added to the distraction blocker.`,
      );
    }
    const displayName = optStr(p, 'display_name') ?? processName;
    const category = strVal(p, 'category', 'Distraction');
    const actionMode = ['notify', 'overlay', 'prompt_close'].includes(strVal(p, 'action_mode'))
      ? strVal(p, 'action_mode')
      : 'notify';
    const isEnabled = boolVal(p, 'is_enabled', true) ? 1 : 0;
    const notes = strVal(p, 'notes', '');
    const id = optStr(p, 'id') ?? crypto.randomUUID();
    const now = nowIso();

    this.db
      .prepare(
        `INSERT INTO blocked_apps (id, process_name, display_name, category, action_mode, is_enabled, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(process_name) DO UPDATE SET
           display_name = excluded.display_name,
           category = excluded.category,
           action_mode = excluded.action_mode,
           is_enabled = excluded.is_enabled,
           notes = excluded.notes,
           updated_at = excluded.updated_at`,
      )
      .run(id, processName, displayName, category, actionMode, isEnabled, notes, now, now);

    return this.db
      .prepare('SELECT * FROM blocked_apps WHERE lower(process_name) = lower(?)')
      .get(processName);
  }

  deleteBlockedApp(p: Payload) {
    this.db.prepare('DELETE FROM blocked_apps WHERE id = ?').run(strVal(p, 'id'));
    return { deleted: true };
  }

  scanProcesses(): ProcessMonitorSnapshot {
    const rules = this.db
      .prepare('SELECT process_name, action_mode FROM blocked_apps WHERE is_enabled = 1')
      .all() as { process_name: string; action_mode: string }[];

    const ruleMap = new Map<string, string>();
    for (const r of rules) {
      const k = r.process_name.trim().toLowerCase();
      ruleMap.set(k, r.action_mode);
      ruleMap.set(k.replace(/\.exe$/, ''), r.action_mode);
    }

    const detected: RunningProcess[] = [];
    const sample: RunningProcess[] = [];
    const seen = new Set<string>();
    let runningCount = 0;

    if (process.platform === 'linux' && fs.existsSync('/proc')) {
      try {
        const entries = fs.readdirSync('/proc');
        for (const e of entries) {
          if (!/^\d+$/.test(e)) continue;
          runningCount += 1;
          try {
            const name = fs.readFileSync(`/proc/${e}/comm`, 'utf8').trim();
            if (!name) continue;
            const lower = name.toLowerCase();
            const isProtected = isProtectedProcess(lower);
            const matchedMode = ruleMap.get(lower) as RunningProcess['action_mode'] | undefined;
            const isBlocked = Boolean(matchedMode) && !isProtected;
            if (isBlocked) {
              detected.push({
                pid: Number(e),
                name,
                is_system_protected: false,
                is_blocked: true,
                action_mode: matchedMode,
              });
            }
            if (!isProtected && !seen.has(lower) && sample.length < 50) {
              seen.add(lower);
              sample.push({
                pid: Number(e),
                name,
                is_system_protected: false,
                is_blocked: isBlocked,
                action_mode: matchedMode,
              });
            }
          } catch {
            // process exited between readdir and readFile
          }
        }
      } catch {
        // ignore /proc permission errors
      }
    }

    sample.sort((a, b) => a.name.localeCompare(b.name));
    return {
      platform: process.platform === 'win32' ? 'windows' : process.platform === 'linux' ? 'linux' : process.platform === 'darwin' ? 'macos' : 'unknown',
      mode: 'preview_bridge',
      can_terminate: false,
      note: 'Read-only preview scan of local host processes. Optional app closing requires running the native Tauri 2 Windows desktop build (src-tauri/src/monitor.rs). System processes are always protected.',
      running_count: runningCount,
      detected_distractions: detected,
      sample_processes: sample,
      checked_at: nowIso(),
    };
  }

  closeDistractingApp(p: Payload) {
    const processName = strVal(p, 'process_name').trim();
    if (!processName) throw new ValidationError('Process name is required.');
    if (isProtectedProcess(processName)) {
      throw new ValidationError(`"${processName}" is a protected system process and cannot be closed.`);
    }
    throw new ValidationError(
      'Closing desktop applications is only available in the native Tauri 2 Windows desktop runtime. In web preview, log the interruption manually or build Anusasanam with `npm run tauri build` on Windows.',
      501,
    );
  }

  listAppUsage(p: Payload) {
    const date = optStr(p, 'date') ?? todayUtc();
    return this.db
      .prepare('SELECT * FROM app_usage WHERE recorded_date = ? ORDER BY duration_sec DESC')
      .all(date);
  }

  logAppUsage(p: Payload) {
    const processName = strVal(p, 'process_name').trim();
    if (!processName) throw new ValidationError('Application name is required.');
    const id = crypto.randomUUID();
    const date = optStr(p, 'recorded_date') ?? todayUtc();
    const dur = Math.max(0, Math.round(numVal(p, 'duration_sec', 0)));
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO app_usage (id, process_name, window_title, category, is_distracting, duration_sec, recorded_date, started_at, ended_at, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        processName,
        strVal(p, 'window_title', ''),
        strVal(p, 'category', 'Uncategorized'),
        boolVal(p, 'is_distracting', false) ? 1 : 0,
        dur,
        date,
        now,
        now,
        strVal(p, 'source', 'manual'),
        now,
      );
    return this.db.prepare('SELECT * FROM app_usage WHERE id = ?').get(id);
  }

  // ---------------- Tasks & Routine Builder ----------------

  listTasks(p: Payload) {
    const date = optStr(p, 'date');
    const startDate = optStr(p, 'start_date');
    const endDate = optStr(p, 'end_date');
    const projectId = optStr(p, 'project_id');
    if (date) {
      return this.db
        .prepare(
          `${TASK_SELECT} WHERE t.scheduled_date = ? ORDER BY COALESCE(t.start_minute, 9999) ASC, t.created_at ASC`,
        )
        .all(date);
    }
    if (startDate && endDate) {
      return this.db
        .prepare(
          `${TASK_SELECT} WHERE t.scheduled_date BETWEEN ? AND ? ORDER BY t.scheduled_date ASC, COALESCE(t.start_minute, 9999) ASC`,
        )
        .all(startDate, endDate);
    }
    if (projectId) {
      return this.db
        .prepare(
          `${TASK_SELECT} WHERE t.project_id = ? ORDER BY t.scheduled_date DESC, COALESCE(t.start_minute, 9999) ASC`,
        )
        .all(projectId);
    }
    return this.db
      .prepare(`${TASK_SELECT} ORDER BY t.scheduled_date DESC, COALESCE(t.start_minute, 9999) ASC LIMIT 300`)
      .all();
  }

  createTask(p: Payload) {
    const title = strVal(p, 'title').trim();
    if (!title) throw new ValidationError('Task title is required.');
    const date = optStr(p, 'scheduled_date') ?? todayUtc();
    const startMin = optNum(p, 'start_minute');
    const endMin = optNum(p, 'end_minute');
    if (startMin !== null && endMin !== null && endMin <= startMin) {
      throw new ValidationError('End time must be after start time.');
    }
    const id = crypto.randomUUID();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO tasks
          (id, title, description, scheduled_date, start_minute, end_minute, category, subject_id, project_id,
           priority, status, is_recurring, recurrence_rule, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        title,
        strVal(p, 'description', ''),
        date,
        startMin !== null ? Math.round(startMin) : null,
        endMin !== null ? Math.round(endMin) : null,
        strVal(p, 'category', 'Personal'),
        optStr(p, 'subject_id'),
        optStr(p, 'project_id'),
        strVal(p, 'priority', 'medium'),
        boolVal(p, 'is_recurring', false) ? 1 : 0,
        optStr(p, 'recurrence_rule'),
        strVal(p, 'notes', ''),
        now,
        now,
      );
    this.refreshDailyStats(date);
    return this.db.prepare(`${TASK_SELECT} WHERE t.id = ?`).get(id);
  }

  updateTask(p: Payload) {
    const id = strVal(p, 'id');
    const cur = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as AnyRow | undefined;
    if (!cur) throw new ValidationError('Task not found.', 404);

    const title = 'title' in p ? strVal(p, 'title').trim() : String(cur.title);
    if (!title) throw new ValidationError('Task title cannot be empty.');
    const newDate = optStr(p, 'scheduled_date') ?? String(cur.scheduled_date);
    const startMin = 'start_minute' in p ? optNum(p, 'start_minute') : (cur.start_minute as number | null);
    const endMin = 'end_minute' in p ? optNum(p, 'end_minute') : (cur.end_minute as number | null);
    if (startMin !== null && endMin !== null && endMin <= startMin) {
      throw new ValidationError('End time must be after start time.');
    }
    const newStatus = optStr(p, 'status') ?? String(cur.status);
    const now = nowIso();
    const completedAt =
      newStatus === 'completed' ? ((cur.completed_at as string | null) ?? now) : null;

    this.db
      .prepare(
        `UPDATE tasks SET
           title = ?, description = ?, scheduled_date = ?, start_minute = ?, end_minute = ?,
           category = ?, subject_id = ?, project_id = ?, priority = ?, status = ?,
           is_recurring = ?, completed_at = ?, rescheduled_from_date = ?, notes = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        title,
        'description' in p ? strVal(p, 'description') : String(cur.description ?? ''),
        newDate,
        startMin !== null ? Math.round(startMin) : null,
        endMin !== null ? Math.round(endMin) : null,
        optStr(p, 'category') ?? String(cur.category),
        'subject_id' in p ? optStr(p, 'subject_id') : ((cur.subject_id as string | null) ?? null),
        'project_id' in p ? optStr(p, 'project_id') : ((cur.project_id as string | null) ?? null),
        optStr(p, 'priority') ?? String(cur.priority),
        newStatus,
        'is_recurring' in p ? (boolVal(p, 'is_recurring', false) ? 1 : 0) : Number(cur.is_recurring ?? 0),
        completedAt,
        newDate !== cur.scheduled_date ? String(cur.scheduled_date) : ((cur.rescheduled_from_date as string | null) ?? null),
        'notes' in p ? strVal(p, 'notes') : String(cur.notes ?? ''),
        now,
        id,
      );

    let reward: RewardOutcome | null = null;
    if (cur.status !== 'completed' && newStatus === 'completed') {
      const xp = this.getSettingNum('gamification.xpTaskCompleted', 10);
      reward = this.awardXpIdempotent(
        `task:${id}`,
        'task_completed',
        id,
        xp,
        `Completed task: ${title}`,
      );
    }
    this.refreshDailyStats(String(cur.scheduled_date));
    if (newDate !== cur.scheduled_date) this.refreshDailyStats(newDate);
    const task = this.db.prepare(`${TASK_SELECT} WHERE t.id = ?`).get(id);
    return { task, reward };
  }

  deleteTask(p: Payload) {
    const id = strVal(p, 'id');
    const cur = this.db.prepare('SELECT scheduled_date FROM tasks WHERE id = ?').get(id) as
      | { scheduled_date: string }
      | undefined;
    this.db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    if (cur) this.refreshDailyStats(cur.scheduled_date);
    return { deleted: true };
  }

  rescheduleMissedTasks(p: Payload) {
    const fromDate = optStr(p, 'from_date') ?? todayUtc();
    const toDate = optStr(p, 'to_date') ?? addDays(fromDate, 1);
    const taskIds = Array.isArray(p.task_ids) ? (p.task_ids as string[]) : null;
    const now = nowIso();
    let moved = 0;
    if (taskIds && taskIds.length > 0) {
      const stmt = this.db.prepare(
        "UPDATE tasks SET scheduled_date = ?, status = 'planned', rescheduled_from_date = scheduled_date, updated_at = ? WHERE id = ?",
      );
      for (const tid of taskIds) {
        moved += Number(stmt.run(toDate, now, tid).changes);
      }
    } else {
      const res = this.db
        .prepare(
          "UPDATE tasks SET scheduled_date = ?, status = 'planned', rescheduled_from_date = ?, updated_at = ? WHERE scheduled_date = ? AND status IN ('missed', 'planned')",
        )
        .run(toDate, fromDate, now, fromDate);
      moved = Number(res.changes);
    }
    this.refreshDailyStats(fromDate);
    this.refreshDailyStats(toDate);
    return { moved_count: moved, from_date: fromDate, to_date: toDate };
  }

  listRoutines() {
    const routines = this.db.prepare('SELECT * FROM routines ORDER BY created_at DESC').all() as AnyRow[];
    return routines.map((r) => {
      const tasks = (
        this.db
          .prepare('SELECT * FROM routine_tasks WHERE routine_id = ? ORDER BY start_minute ASC')
          .all(String(r.id)) as AnyRow[]
      ).map((t) => ({
        ...t,
        days_of_week: parseJsonSafe<number[]>(t.days_of_week, [1, 2, 3, 4, 5, 6]),
      }));
      return {
        ...r,
        days_of_week: parseJsonSafe<number[]>(r.days_of_week, [1, 2, 3, 4, 5, 6]),
        tasks,
      };
    });
  }

  createRoutine(p: Payload) {
    const name = strVal(p, 'name').trim();
    if (!name) throw new ValidationError('Routine template name is required.');
    const id = crypto.randomUUID();
    const days = Array.isArray(p.days_of_week) ? p.days_of_week : [1, 2, 3, 4, 5, 6];
    const now = nowIso();
    this.db
      .prepare(
        'INSERT INTO routines (id, name, description, is_active, days_of_week, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?)',
      )
      .run(id, name, strVal(p, 'description', ''), JSON.stringify(days), now, now);
    return { id, name, description: strVal(p, 'description', ''), is_active: 1, days_of_week: days, tasks: [] };
  }

  deleteRoutine(p: Payload) {
    this.db.prepare('DELETE FROM routines WHERE id = ?').run(strVal(p, 'id'));
    return { deleted: true };
  }

  addRoutineTask(p: Payload) {
    const routineId = strVal(p, 'routine_id');
    const title = strVal(p, 'title').trim();
    const startMin = Math.round(numVal(p, 'start_minute', 540));
    const endMin = Math.round(numVal(p, 'end_minute', 600));
    if (!routineId || !title) throw new ValidationError('Routine and title are required.');
    if (endMin <= startMin) throw new ValidationError('End time must be after start time.');
    const id = crypto.randomUUID();
    const days = Array.isArray(p.days_of_week) ? p.days_of_week : [1, 2, 3, 4, 5, 6];
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO routine_tasks
          (id, routine_id, title, description, category, subject_id, project_id, start_minute, end_minute, days_of_week, priority, is_recurring, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      )
      .run(
        id,
        routineId,
        title,
        strVal(p, 'description', ''),
        strVal(p, 'category', 'JEE Study'),
        optStr(p, 'subject_id'),
        optStr(p, 'project_id'),
        startMin,
        endMin,
        JSON.stringify(days),
        strVal(p, 'priority', 'medium'),
        now,
        now,
      );
    return { id, routine_id: routineId, title, start_minute: startMin, end_minute: endMin };
  }

  deleteRoutineTask(p: Payload) {
    this.db.prepare('DELETE FROM routine_tasks WHERE id = ?').run(strVal(p, 'id'));
    return { deleted: true };
  }

  applyRoutineToDate(p: Payload) {
    const routineId = strVal(p, 'routine_id');
    const date = optStr(p, 'date') ?? todayUtc();
    const blocks = this.db
      .prepare('SELECT * FROM routine_tasks WHERE routine_id = ? ORDER BY start_minute ASC')
      .all(routineId) as AnyRow[];
    const now = nowIso();
    let created = 0;
    for (const b of blocks) {
      const exists = this.db
        .prepare('SELECT COUNT(*) AS c FROM tasks WHERE routine_task_id = ? AND scheduled_date = ?')
        .get(String(b.id), date) as { c: number };
      if (exists.c > 0) continue;
      this.db
        .prepare(
          `INSERT INTO tasks
            (id, routine_task_id, title, description, scheduled_date, start_minute, end_minute,
             category, subject_id, project_id, priority, status, is_recurring, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'planned', 1, ?, ?)`,
        )
        .run(
          crypto.randomUUID(),
          String(b.id),
          String(b.title),
          String(b.description ?? ''),
          date,
          Number(b.start_minute),
          Number(b.end_minute),
          String(b.category),
          (b.subject_id as string | null) ?? null,
          (b.project_id as string | null) ?? null,
          String(b.priority),
          now,
          now,
        );
      created += 1;
    }
    this.refreshDailyStats(date);
    return { created_count: created, date };
  }

  // ---------------- Hourly Journal & Daily Reflection ----------------

  listJournalEntries(p: Payload) {
    const date = optStr(p, 'date') ?? todayUtc();
    const rows = this.db
      .prepare(`${JOURNAL_SELECT} WHERE j.entry_date = ? ORDER BY j.start_minute ASC, j.created_at ASC`)
      .all(date) as AnyRow[];
    return rows.map(mapJournalRow);
  }

  searchJournalEntries(p: Payload) {
    const q = `%${strVal(p, 'query', '').trim().toLowerCase()}%`;
    const category = optStr(p, 'category');
    const source = optStr(p, 'source');
    const rows = this.db
      .prepare(
        `${JOURNAL_SELECT}
         WHERE (lower(j.title) LIKE ? OR lower(j.description) LIKE ? OR lower(j.notes) LIKE ? OR lower(j.tags) LIKE ?)
           AND (? IS NULL OR j.category = ?)
           AND (? IS NULL OR j.source = ?)
         ORDER BY j.entry_date DESC, j.start_minute DESC LIMIT 150`,
      )
      .all(q, q, q, q, category, category, source, source) as AnyRow[];
    return rows.map(mapJournalRow);
  }

  getJournalCalendar(p: Payload) {
    const month = optStr(p, 'month') ?? todayUtc().slice(0, 7);
    const prefix = `${month}-%`;
    const rows = this.db
      .prepare(
        `SELECT d.dt AS date,
                COALESCE((SELECT COUNT(*) FROM journal_entries j WHERE j.entry_date = d.dt), 0) AS entry_count,
                COALESCE((SELECT SUM(end_minute - start_minute) FROM journal_entries j WHERE j.entry_date = d.dt), 0) AS total_minutes,
                COALESCE((SELECT 1 FROM daily_reflections r WHERE r.reflection_date = d.dt AND (r.accomplished != '' OR r.went_well != '' OR r.improve_tomorrow != '')), 0) AS has_reflection,
                COALESCE((SELECT is_rest_day FROM daily_reflections r WHERE r.reflection_date = d.dt), 0) AS is_rest_day
         FROM (
           SELECT entry_date AS dt FROM journal_entries WHERE entry_date LIKE ?
           UNION SELECT reflection_date AS dt FROM daily_reflections WHERE reflection_date LIKE ?
         ) d ORDER BY d.dt ASC`,
      )
      .all(prefix, prefix) as AnyRow[];
    return rows.map((r) => ({
      date: String(r.date),
      entry_count: Number(r.entry_count),
      total_minutes: Number(r.total_minutes),
      has_reflection: Number(r.has_reflection) === 1,
      is_rest_day: Number(r.is_rest_day) === 1,
    }));
  }

  createJournalEntry(p: Payload) {
    const title = strVal(p, 'title').trim();
    if (!title) throw new ValidationError('Activity title is required.');
    const entryDate = optStr(p, 'entry_date') ?? todayUtc();
    const sm = optNum(p, 'start_minute') ?? hhmmToMins(strVal(p, 'start_time', '09:00'));
    const em = optNum(p, 'end_minute') ?? hhmmToMins(strVal(p, 'end_time', '10:00'));
    if (sm === null || em === null) throw new ValidationError('Provide valid HH:MM start and end times.');
    if (em <= sm) throw new ValidationError('End time must be after start time.');

    const tags = Array.isArray(p.tags)
      ? p.tags.map((t) => String(t).trim()).filter(Boolean)
      : [];
    const source = ['manual', 'auto_focus', 'auto_tracker'].includes(strVal(p, 'source'))
      ? strVal(p, 'source')
      : 'manual';
    const id = crypto.randomUUID();
    const now = nowIso();

    this.db
      .prepare(
        `INSERT INTO journal_entries
          (id, entry_date, start_time, end_time, start_minute, end_minute, title, description, notes,
           category, subject_id, project_id, mood, tags, source, exclude_from_ai, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        entryDate,
        minsToHhmm(sm),
        minsToHhmm(em),
        Math.round(sm),
        Math.round(em),
        title,
        strVal(p, 'description', ''),
        strVal(p, 'notes', ''),
        strVal(p, 'category', 'Personal'),
        optStr(p, 'subject_id'),
        optStr(p, 'project_id'),
        optStr(p, 'mood'),
        JSON.stringify(tags),
        source,
        boolVal(p, 'exclude_from_ai', false) ? 1 : 0,
        now,
        now,
      );

    const xp = this.getSettingNum('gamification.xpDailyJournal', 15);
    const reward = this.awardXpIdempotent(
      `daily_journal:${entryDate}`,
      'daily_journal',
      id,
      xp,
      `Logged hourly journal for ${entryDate}`,
    );
    this.refreshDailyStats(entryDate);
    const entry = mapJournalRow(
      this.db.prepare(`${JOURNAL_SELECT} WHERE j.id = ?`).get(id) as AnyRow,
    );
    return { entry, reward };
  }

  updateJournalEntry(p: Payload) {
    const id = strVal(p, 'id');
    const cur = this.db.prepare('SELECT * FROM journal_entries WHERE id = ?').get(id) as
      | AnyRow
      | undefined;
    if (!cur) throw new ValidationError('Journal entry not found.', 404);

    const sm =
      optNum(p, 'start_minute') ??
      (optStr(p, 'start_time') ? hhmmToMins(strVal(p, 'start_time')) : null) ??
      Number(cur.start_minute);
    const em =
      optNum(p, 'end_minute') ??
      (optStr(p, 'end_time') ? hhmmToMins(strVal(p, 'end_time')) : null) ??
      Number(cur.end_minute);
    if (em <= sm) throw new ValidationError('End time must be after start time.');

    const tags = Array.isArray(p.tags)
      ? JSON.stringify(p.tags.map((t) => String(t).trim()).filter(Boolean))
      : String(cur.tags ?? '[]');

    this.db
      .prepare(
        `UPDATE journal_entries SET
           start_time = ?, end_time = ?, start_minute = ?, end_minute = ?,
           title = ?, description = ?, notes = ?, category = ?,
           subject_id = ?, project_id = ?, mood = ?, tags = ?, exclude_from_ai = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        minsToHhmm(sm),
        minsToHhmm(em),
        Math.round(sm),
        Math.round(em),
        'title' in p ? strVal(p, 'title').trim() || String(cur.title) : String(cur.title),
        'description' in p ? strVal(p, 'description') : String(cur.description ?? ''),
        'notes' in p ? strVal(p, 'notes') : String(cur.notes ?? ''),
        optStr(p, 'category') ?? String(cur.category),
        'subject_id' in p ? optStr(p, 'subject_id') : ((cur.subject_id as string | null) ?? null),
        'project_id' in p ? optStr(p, 'project_id') : ((cur.project_id as string | null) ?? null),
        'mood' in p ? optStr(p, 'mood') : ((cur.mood as string | null) ?? null),
        tags,
        'exclude_from_ai' in p
          ? boolVal(p, 'exclude_from_ai', false)
            ? 1
            : 0
          : Number(cur.exclude_from_ai ?? 0),
        nowIso(),
        id,
      );
    this.refreshDailyStats(String(cur.entry_date));
    return mapJournalRow(this.db.prepare(`${JOURNAL_SELECT} WHERE j.id = ?`).get(id) as AnyRow);
  }

  deleteJournalEntry(p: Payload) {
    const id = strVal(p, 'id');
    const cur = this.db.prepare('SELECT entry_date FROM journal_entries WHERE id = ?').get(id) as
      | { entry_date: string }
      | undefined;
    this.db.prepare('DELETE FROM journal_entries WHERE id = ?').run(id);
    if (cur) this.refreshDailyStats(cur.entry_date);
    return { deleted: true };
  }

  mergeJournalEntries(p: Payload) {
    const firstId = strVal(p, 'first_id');
    const secondId = strVal(p, 'second_id');
    if (firstId === secondId) throw new ValidationError('Select two distinct entries to merge.');
    const a = this.db.prepare('SELECT * FROM journal_entries WHERE id = ?').get(firstId) as
      | AnyRow
      | undefined;
    const b = this.db.prepare('SELECT * FROM journal_entries WHERE id = ?').get(secondId) as
      | AnyRow
      | undefined;
    if (!a || !b) throw new ValidationError('One or both journal entries were not found.', 404);
    if (a.entry_date !== b.entry_date) {
      throw new ValidationError('Only entries on the same date can be merged.');
    }

    const sm = Math.min(Number(a.start_minute), Number(b.start_minute));
    const em = Math.max(Number(a.end_minute), Number(b.end_minute));
    const title =
      optStr(p, 'title') ??
      (a.title === b.title ? String(a.title) : `${String(a.title)} + ${String(b.title)}`);
    const desc = [String(a.description ?? ''), String(b.description ?? '')]
      .map((s) => s.trim())
      .filter(Boolean)
      .join('\n');
    const notes = [String(a.notes ?? ''), String(b.notes ?? '')]
      .map((s) => s.trim())
      .filter(Boolean)
      .join('\n');
    const mergedTags = Array.from(
      new Set([...parseJsonSafe<string[]>(a.tags, []), ...parseJsonSafe<string[]>(b.tags, [])]),
    );
    const exclude = Number(a.exclude_from_ai) === 1 || Number(b.exclude_from_ai) === 1 ? 1 : 0;

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db
        .prepare(
          `UPDATE journal_entries SET start_time = ?, end_time = ?, start_minute = ?, end_minute = ?,
           title = ?, description = ?, notes = ?, tags = ?, exclude_from_ai = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          minsToHhmm(sm),
          minsToHhmm(em),
          sm,
          em,
          title,
          desc,
          notes,
          JSON.stringify(mergedTags),
          exclude,
          nowIso(),
          firstId,
        );
      this.db.prepare('DELETE FROM journal_entries WHERE id = ?').run(secondId);
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    this.refreshDailyStats(String(a.entry_date));
    return mapJournalRow(this.db.prepare(`${JOURNAL_SELECT} WHERE j.id = ?`).get(firstId) as AnyRow);
  }

  splitJournalEntry(p: Payload) {
    const id = strVal(p, 'id');
    const cur = this.db.prepare('SELECT * FROM journal_entries WHERE id = ?').get(id) as
      | AnyRow
      | undefined;
    if (!cur) throw new ValidationError('Journal entry not found.', 404);
    const startM = Number(cur.start_minute);
    const endM = Number(cur.end_minute);
    const splitM =
      optNum(p, 'split_minute') ??
      (optStr(p, 'split_time') ? hhmmToMins(strVal(p, 'split_time')) : null) ??
      Math.floor((startM + endM) / 2);

    if (splitM <= startM || splitM >= endM) {
      throw new ValidationError('Split time must be strictly between the start and end time.');
    }
    const secondTitle = optStr(p, 'second_title') ?? `${String(cur.title)} (Part 2)`;
    const secondId = crypto.randomUUID();
    const now = nowIso();

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      this.db
        .prepare('UPDATE journal_entries SET end_time = ?, end_minute = ?, updated_at = ? WHERE id = ?')
        .run(minsToHhmm(splitM), Math.round(splitM), now, id);
      this.db
        .prepare(
          `INSERT INTO journal_entries
            (id, entry_date, start_time, end_time, start_minute, end_minute, title, description, notes,
             category, subject_id, project_id, mood, tags, source, exclude_from_ai, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          secondId,
          String(cur.entry_date),
          minsToHhmm(splitM),
          minsToHhmm(endM),
          Math.round(splitM),
          endM,
          secondTitle,
          String(cur.description ?? ''),
          '',
          String(cur.category),
          (cur.subject_id as string | null) ?? null,
          (cur.project_id as string | null) ?? null,
          (cur.mood as string | null) ?? null,
          String(cur.tags ?? '[]'),
          String(cur.source),
          Number(cur.exclude_from_ai ?? 0),
          now,
          now,
        );
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    this.refreshDailyStats(String(cur.entry_date));
    return {
      first_id: id,
      second_id: secondId,
    };
  }

  getDailyReflection(p: Payload) {
    const date = optStr(p, 'date') ?? todayUtc();
    return (
      this.db.prepare('SELECT * FROM daily_reflections WHERE reflection_date = ?').get(date) ?? null
    );
  }

  saveDailyReflection(p: Payload) {
    const date = optStr(p, 'reflection_date') ?? todayUtc();
    const accomplished = strVal(p, 'accomplished', '');
    const wentWell = strVal(p, 'went_well', '');
    const distractedMe = strVal(p, 'distracted_me', '');
    const improveTomorrow = strVal(p, 'improve_tomorrow', '');
    const rawMood = optNum(p, 'mood_rating');
    const moodRating = rawMood !== null ? Math.max(1, Math.min(5, Math.round(rawMood))) : null;
    const isRest = boolVal(p, 'is_rest_day', false) ? 1 : 0;
    const exclude = boolVal(p, 'exclude_from_ai', false) ? 1 : 0;
    const hasContent = Boolean(accomplished.trim() || wentWell.trim() || improveTomorrow.trim());
    const now = nowIso();

    this.db
      .prepare(
        `INSERT INTO daily_reflections
          (id, reflection_date, accomplished, went_well, distracted_me, improve_tomorrow,
           mood_rating, is_rest_day, exclude_from_ai, xp_awarded, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(reflection_date) DO UPDATE SET
           accomplished = excluded.accomplished,
           went_well = excluded.went_well,
           distracted_me = excluded.distracted_me,
           improve_tomorrow = excluded.improve_tomorrow,
           mood_rating = excluded.mood_rating,
           is_rest_day = excluded.is_rest_day,
           exclude_from_ai = excluded.exclude_from_ai,
           updated_at = excluded.updated_at`,
      )
      .run(
        crypto.randomUUID(),
        date,
        accomplished,
        wentWell,
        distractedMe,
        improveTomorrow,
        moodRating,
        isRest,
        exclude,
        hasContent ? 1 : 0,
        now,
        now,
      );

    const xp = hasContent ? this.getSettingNum('gamification.xpDailyReflection', 15) : 0;
    const reward = this.awardXpIdempotent(
      `reflection:${date}`,
      'daily_reflection',
      date,
      xp,
      `Completed end-of-day reflection for ${date}`,
    );
    this.refreshDailyStats(date);
    const reflection = this.db
      .prepare('SELECT * FROM daily_reflections WHERE reflection_date = ?')
      .get(date);
    return { reflection, reward };
  }

  // ---------------- Projects & Milestones ----------------

  listProjects() {
    const projects = this.db
      .prepare(
        `SELECT * FROM projects
         ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END, updated_at DESC`,
      )
      .all() as AnyRow[];

    return projects.map((proj) => {
      const id = String(proj.id);
      const milestones = this.db
        .prepare('SELECT * FROM project_milestones WHERE project_id = ? ORDER BY sort_order ASC, created_at ASC')
        .all(id) as AnyRow[];
      const mTotal = milestones.length;
      const mDone = milestones.filter((m) => Number(m.is_completed) === 1).length;
      const tRow = this.db
        .prepare(
          "SELECT COUNT(*) AS tot, COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS done FROM tasks WHERE project_id = ?",
        )
        .get(id) as { tot: number; done: number };
      const fRow = this.db
        .prepare(
          "SELECT COALESCE(SUM(actual_duration_sec), 0) AS s FROM focus_sessions WHERE project_id = ? AND status = 'completed'",
        )
        .get(id) as { s: number };
      const jRow = this.db
        .prepare(
          'SELECT COALESCE(SUM(end_minute - start_minute), 0) AS m FROM journal_entries WHERE project_id = ? AND focus_session_id IS NULL',
        )
        .get(id) as { m: number };
      const cRow = this.db
        .prepare('SELECT COALESCE(SUM(duration_sec), 0) AS s FROM coding_activity WHERE project_id = ?')
        .get(id) as { s: number };

      const override = proj.progress_override !== null && proj.progress_override !== undefined
        ? Number(proj.progress_override)
        : null;
      const progressPct =
        override !== null
          ? override
          : proj.status === 'completed'
            ? 100
            : mTotal > 0
              ? Math.round((mDone / mTotal) * 100)
              : tRow.tot > 0
                ? Math.round((tRow.done / tRow.tot) * 100)
                : 0;

      return {
        ...proj,
        milestones,
        milestones_total: mTotal,
        milestones_completed: mDone,
        tasks_total: Number(tRow.tot),
        tasks_completed: Number(tRow.done),
        focus_seconds: Number(fRow.s),
        journal_minutes: Number(jRow.m),
        coding_seconds: Number(cRow.s),
        progress_pct: progressPct,
      };
    });
  }

  createProject(p: Payload) {
    const name = strVal(p, 'name').trim();
    if (!name) throw new ValidationError('Project name is required.');
    const id = crypto.randomUUID();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO projects (id, name, description, category, status, color, start_date, target_date, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        name,
        strVal(p, 'description', ''),
        strVal(p, 'category', 'Personal Software Projects'),
        strVal(p, 'color', '#2DD4BF'),
        optStr(p, 'start_date'),
        optStr(p, 'target_date'),
        strVal(p, 'notes', ''),
        now,
        now,
      );
    return this.listProjects().find((x) => x.id === id);
  }

  updateProject(p: Payload) {
    const id = strVal(p, 'id');
    const cur = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as AnyRow | undefined;
    if (!cur) throw new ValidationError('Project not found.', 404);
    this.db
      .prepare(
        `UPDATE projects SET
           name = ?, description = ?, category = ?, status = ?, color = ?,
           start_date = ?, target_date = ?, notes = ?, progress_override = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        optStr(p, 'name') ?? String(cur.name),
        'description' in p ? strVal(p, 'description') : String(cur.description ?? ''),
        optStr(p, 'category') ?? String(cur.category),
        optStr(p, 'status') ?? String(cur.status),
        optStr(p, 'color') ?? String(cur.color),
        'start_date' in p ? optStr(p, 'start_date') : ((cur.start_date as string | null) ?? null),
        'target_date' in p ? optStr(p, 'target_date') : ((cur.target_date as string | null) ?? null),
        'notes' in p ? strVal(p, 'notes') : String(cur.notes ?? ''),
        'progress_override' in p
          ? optNum(p, 'progress_override')
          : ((cur.progress_override as number | null) ?? null),
        nowIso(),
        id,
      );
    return this.listProjects().find((x) => x.id === id);
  }

  deleteProject(p: Payload) {
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(strVal(p, 'id'));
    return { deleted: true };
  }

  createMilestone(p: Payload) {
    const projectId = strVal(p, 'project_id');
    const title = strVal(p, 'title').trim();
    if (!projectId || !title) throw new ValidationError('Project and milestone title are required.');
    const id = crypto.randomUUID();
    this.db
      .prepare(
        'INSERT INTO project_milestones (id, project_id, title, description, due_date, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, projectId, title, strVal(p, 'description', ''), optStr(p, 'due_date'), nowIso());
    return this.db.prepare('SELECT * FROM project_milestones WHERE id = ?').get(id);
  }

  toggleMilestone(p: Payload) {
    const id = strVal(p, 'id');
    const cur = this.db.prepare('SELECT * FROM project_milestones WHERE id = ?').get(id) as
      | AnyRow
      | undefined;
    if (!cur) throw new ValidationError('Milestone not found.', 404);
    const next = Number(cur.is_completed) === 1 ? 0 : 1;
    const now = nowIso();
    this.db
      .prepare(
        'UPDATE project_milestones SET is_completed = ?, completed_at = ?, xp_awarded = CASE WHEN ? = 1 THEN 1 ELSE xp_awarded END WHERE id = ?',
      )
      .run(next, next === 1 ? now : null, next, id);

    let reward: RewardOutcome | null = null;
    if (next === 1) {
      const xp = this.getSettingNum('gamification.xpProjectMilestone', 75);
      reward = this.awardXpIdempotent(
        `milestone:${id}`,
        'project_milestone',
        id,
        xp,
        `Completed project milestone: ${String(cur.title)}`,
      );
    }
    return {
      milestone: this.db.prepare('SELECT * FROM project_milestones WHERE id = ?').get(id),
      reward,
    };
  }

  deleteMilestone(p: Payload) {
    this.db.prepare('DELETE FROM project_milestones WHERE id = ?').run(strVal(p, 'id'));
    return { deleted: true };
  }

  // ---------------- Coding Activity & Integrations ----------------

  getCodingSummary() {
    const today = todayUtc();
    const weekStart = addDays(today, -6);
    const monthStart = addDays(today, -29);

    const totals = this.db
      .prepare('SELECT COALESCE(SUM(duration_sec), 0) AS sec, COALESCE(SUM(commits_count), 0) AS com FROM coding_activity')
      .get() as { sec: number; com: number };
    const todayRow = this.db
      .prepare('SELECT COALESCE(SUM(duration_sec), 0) AS sec FROM coding_activity WHERE activity_date = ?')
      .get(today) as { sec: number };
    const weekRow = this.db
      .prepare('SELECT COALESCE(SUM(duration_sec), 0) AS sec FROM coding_activity WHERE activity_date >= ?')
      .get(weekStart) as { sec: number };
    const monthRow = this.db
      .prepare('SELECT COALESCE(SUM(duration_sec), 0) AS sec FROM coding_activity WHERE activity_date >= ?')
      .get(monthStart) as { sec: number };

    const totalSec = Number(totals.sec);
    const languages = (
      this.db
        .prepare(
          'SELECT language, COALESCE(SUM(duration_sec), 0) AS seconds FROM coding_activity WHERE duration_sec > 0 GROUP BY language ORDER BY seconds DESC LIMIT 12',
        )
        .all() as { language: string; seconds: number }[]
    ).map((l) => ({
      language: l.language,
      seconds: Number(l.seconds),
      percentage: totalSec > 0 ? Math.round((Number(l.seconds) / totalSec) * 1000) / 10 : 0,
    }));

    const projects = (
      this.db
        .prepare(
          'SELECT project_name, COALESCE(SUM(duration_sec), 0) AS seconds, COALESCE(SUM(commits_count), 0) AS commits FROM coding_activity GROUP BY project_name ORDER BY seconds DESC, commits DESC LIMIT 12',
        )
        .all() as { project_name: string; seconds: number; commits: number }[]
    ).map((pr) => ({
      project_name: pr.project_name,
      seconds: Number(pr.seconds),
      commits: Number(pr.commits),
      percentage: totalSec > 0 ? Math.round((Number(pr.seconds) / totalSec) * 1000) / 10 : 0,
    }));

    const dailySeries = [];
    for (let i = 29; i >= 0; i--) {
      const ds = addDays(today, -i);
      const r = this.db
        .prepare(
          'SELECT COALESCE(SUM(duration_sec), 0) AS sec, COALESCE(SUM(commits_count), 0) AS com FROM coding_activity WHERE activity_date = ?',
        )
        .get(ds) as { sec: number; com: number };
      dailySeries.push({
        date: ds,
        seconds: Number(r.sec),
        hours: Math.round((Number(r.sec) / 3600) * 100) / 100,
        commits: Number(r.com),
      });
    }

    const heatmap = (
      this.db
        .prepare(
          'SELECT activity_date AS date, CAST(ROUND(COALESCE(SUM(duration_sec), 0) / 60.0) AS INTEGER) + COALESCE(SUM(commits_count), 0) * 10 AS value FROM coding_activity GROUP BY activity_date ORDER BY activity_date ASC',
        )
        .all() as { date: string; value: number }[]
    ).map((h) => ({ date: h.date, value: Number(h.value) }));

    const records = this.db
      .prepare('SELECT * FROM coding_activity ORDER BY activity_date DESC, created_at DESC LIMIT 80')
      .all();

    const integrations = (
      this.db.prepare('SELECT * FROM integration_configs ORDER BY provider ASC').all() as AnyRow[]
    ).map((cfg) => {
      const prov = String(cfg.provider);
      const acct =
        prov === 'hackatime'
          ? 'hackatime_api_key'
          : prov === 'wakatime'
            ? 'wakatime_api_key'
            : 'github_token';
      const cred = this.credentials.status(acct);
      return {
        ...cfg,
        has_credential: cred.configured,
        credential_hint: cred.hint,
      };
    });

    return {
      total_seconds: totalSec,
      today_seconds: Number(todayRow.sec),
      week_seconds: Number(weekRow.sec),
      month_seconds: Number(monthRow.sec),
      total_commits: Number(totals.com),
      languages,
      projects,
      daily_series: dailySeries,
      heatmap,
      records,
      integrations,
    };
  }

  addManualCodingActivity(p: Payload) {
    const date = optStr(p, 'activity_date') ?? todayUtc();
    const dur = Math.max(0, Math.round(numVal(p, 'duration_sec', 0)));
    const commits = Math.max(0, Math.round(numVal(p, 'commits_count', 0)));
    if (dur === 0 && commits === 0) {
      throw new ValidationError('Provide coding duration or commit count.');
    }
    const id = crypto.randomUUID();
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO coding_activity
          (id, activity_date, provider, project_name, project_id, language, duration_sec, commits_count, notes, synced_at, created_at)
         VALUES (?, ?, 'manual', ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        date,
        optStr(p, 'project_name') ?? 'General',
        optStr(p, 'project_id'),
        optStr(p, 'language') ?? 'TypeScript',
        dur,
        commits,
        strVal(p, 'notes', ''),
        now,
        now,
      );
    const unlocked = this.evaluateAchievements();
    this.recomputeUserTotals();
    this.refreshDailyStats(date);
    return {
      record: this.db.prepare('SELECT * FROM coding_activity WHERE id = ?').get(id),
      unlocked_achievements: unlocked,
    };
  }

  deleteCodingActivity(p: Payload) {
    const id = strVal(p, 'id');
    const cur = this.db
      .prepare('SELECT activity_date FROM coding_activity WHERE id = ?')
      .get(id) as { activity_date: string } | undefined;
    this.db.prepare('DELETE FROM coding_activity WHERE id = ?').run(id);
    if (cur) this.refreshDailyStats(cur.activity_date);
    return { deleted: true };
  }

  saveIntegrationConfig(p: Payload) {
    const provider = strVal(p, 'provider');
    const acctMap: Record<string, string> = {
      hackatime: 'hackatime_api_key',
      wakatime: 'wakatime_api_key',
      github: 'github_token',
    };
    const acct = acctMap[provider];
    if (!acct) throw new ValidationError('Unsupported coding integration provider.');

    const apiKey = optStr(p, 'api_key');
    if (apiKey) this.credentials.set(acct, apiKey);
    if (boolVal(p, 'clear_credential', false)) this.credentials.delete(acct);

    const cur = this.db
      .prepare('SELECT * FROM integration_configs WHERE provider = ?')
      .get(provider) as AnyRow;
    this.db
      .prepare(
        'UPDATE integration_configs SET is_enabled = ?, base_url = ?, username = ?, updated_at = ? WHERE provider = ?',
      )
      .run(
        'is_enabled' in p ? (boolVal(p, 'is_enabled', false) ? 1 : 0) : Number(cur.is_enabled),
        optStr(p, 'base_url') ?? String(cur.base_url),
        'username' in p ? strVal(p, 'username').trim() : String(cur.username ?? ''),
        nowIso(),
        provider,
      );
    return { saved: true, provider, credential: this.credentials.status(acct) };
  }

  async syncCodingIntegration(p: Payload) {
    const provider = strVal(p, 'provider');
    const cfg = this.db
      .prepare('SELECT * FROM integration_configs WHERE provider = ?')
      .get(provider) as AnyRow | undefined;
    if (!cfg) throw new ValidationError('Unsupported coding integration provider.');

    const now = nowIso();
    const endDate = todayUtc();
    const startDate = addDays(endDate, -13);
    const baseUrl = String(cfg.base_url).replace(/\/+$/, '');

    try {
      const rows: {
        date: string;
        project: string;
        language: string;
        seconds: number;
        commits: number;
        externalId: string;
      }[] = [];

      if (provider === 'hackatime' || provider === 'wakatime') {
        const key = this.credentials.get(
          provider === 'hackatime' ? 'hackatime_api_key' : 'wakatime_api_key',
        );
        if (!key) {
          throw new ValidationError(`Save your ${provider} API key before syncing.`);
        }
        const basic = Buffer.from(key).toString('base64');
        const resp = await fetch(
          `${baseUrl}/users/current/summaries?start=${startDate}&end=${endDate}`,
          {
            headers: { Authorization: `Basic ${basic}`, 'User-Agent': 'Anusasanam-Desktop/0.1.0' },
            signal: AbortSignal.timeout(15000),
          },
        );
        if (!resp.ok) {
          throw new Error(`${provider} API responded with HTTP ${resp.status}.`);
        }
        const body = (await resp.json()) as { data?: AnyRow[] };
        for (const day of body.data ?? []) {
          const range = day.range as { date?: string } | undefined;
          const date = range?.date ?? endDate;
          const projs = (day.projects as { name?: string }[] | undefined) ?? [];
          const topProj = projs[0]?.name ?? 'General';
          const langs = (day.languages as { name?: string; total_seconds?: number }[] | undefined) ?? [];
          for (const l of langs) {
            const secs = Math.round(Number(l.total_seconds ?? 0));
            if (secs > 0) {
              const langName = l.name ?? 'Unknown';
              rows.push({
                date,
                project: topProj,
                language: langName,
                seconds: secs,
                commits: 0,
                externalId: `${provider}:${date}:${topProj}:${langName}`,
              });
            }
          }
        }
      } else if (provider === 'github') {
        const username = String(cfg.username ?? '').trim();
        if (!username) {
          throw new ValidationError('Enter your GitHub username before syncing.');
        }
        const token = this.credentials.get('github_token');
        const headers: Record<string, string> = {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'Anusasanam-Desktop/0.1.0',
        };
        if (token) headers.Authorization = `Bearer ${token}`;
        const resp = await fetch(
          `${baseUrl}/users/${encodeURIComponent(username)}/events?per_page=100`,
          { headers, signal: AbortSignal.timeout(15000) },
        );
        if (!resp.ok) {
          throw new Error(`GitHub API responded with HTTP ${resp.status}.`);
        }
        const events = (await resp.json()) as AnyRow[];
        for (const ev of events) {
          if (ev.type !== 'PushEvent') continue;
          const id = String(ev.id ?? '');
          const date = String(ev.created_at ?? '').slice(0, 10);
          const repo = String((ev.repo as { name?: string } | undefined)?.name ?? 'repository');
          const pl = ev.payload as { size?: number; commits?: unknown[] } | undefined;
          const commits = Math.max(1, Number(pl?.size ?? pl?.commits?.length ?? 1));
          if (id && date.length === 10) {
            rows.push({
              date,
              project: repo,
              language: 'Git Push',
              seconds: 0,
              commits,
              externalId: `github:push:${id}`,
            });
          }
        }
      }

      const stmt = this.db.prepare(`
        INSERT INTO coding_activity
          (id, activity_date, provider, project_name, language, duration_sec, commits_count, external_id, synced_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(provider, external_id) DO UPDATE SET
          duration_sec = excluded.duration_sec,
          commits_count = excluded.commits_count,
          synced_at = excluded.synced_at
      `);
      for (const r of rows) {
        stmt.run(
          crypto.randomUUID(),
          r.date,
          provider,
          r.project,
          r.language,
          r.seconds,
          r.commits,
          r.externalId,
          now,
          now,
        );
      }

      this.db
        .prepare(
          "UPDATE integration_configs SET is_enabled = 1, last_synced_at = ?, last_status = 'connected', last_error = NULL, updated_at = ? WHERE provider = ?",
        )
        .run(now, now, provider);
      this.evaluateAchievements();
      this.recomputeUserTotals();
      return { synced_rows: rows.length, status: 'connected' };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      this.db
        .prepare(
          "UPDATE integration_configs SET last_status = 'error', last_error = ?, updated_at = ? WHERE provider = ?",
        )
        .run(msg, now, provider);
      throw new ValidationError(msg, 502);
    }
  }

  // ---------------- Gamification ----------------

  private ensureQuests(today: string): { dayKey: string; weekKey: string } {
    const weekKey = getIsoWeekKey(today);
    const now = nowIso();
    const xpDaily = this.getSettingNum('gamification.xpDailyMission', 30);
    const xpWeekly = this.getSettingNum('gamification.xpWeeklyRoutine', 100);
    const insert = this.db.prepare(`
      INSERT OR IGNORE INTO quests
        (id, quest_type, period_key, code, title, description, metric, target_value, xp_reward, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insert.run(crypto.randomUUID(), 'daily', today, 'DAILY_FOCUS_60', 'Deep Hour', 'Accumulate 60 minutes of verified focus time today.', 'today_focus_minutes', 60, xpDaily, now);
    insert.run(crypto.randomUUID(), 'daily', today, 'DAILY_TASKS_3', 'Steady Execution', 'Complete 3 scheduled routine tasks today.', 'today_tasks_completed', 3, xpDaily, now);
    insert.run(crypto.randomUUID(), 'daily', today, 'DAILY_JOURNAL_2', 'Log the Day', 'Record at least 2 hourly journal entries today.', 'today_journal_entries', 2, Math.max(10, Math.round(xpDaily * 0.67)), now);

    insert.run(crypto.randomUUID(), 'weekly', weekKey, 'WEEKLY_CONSISTENT_5', 'Consistent Week', 'Log focus, journal, or a rest day on 5 days this week.', 'week_active_days', 5, xpWeekly, now);
    insert.run(crypto.randomUUID(), 'weekly', weekKey, 'WEEKLY_FOCUS_600', 'Ten-Hour Horizon', 'Reach 600 minutes (10 hours) of verified focus this week.', 'week_focus_minutes', 600, xpWeekly, now);
    insert.run(crypto.randomUUID(), 'weekly', weekKey, 'WEEKLY_REFLECT_4', 'Mindful Review', 'Complete 4 end-of-day reflections this week.', 'week_reflections', 4, Math.max(25, Math.round(xpWeekly * 0.6)), now);

    return { dayKey: today, weekKey };
  }

  private questMetricValue(metric: string, today: string): number {
    const weekStart = getMonday(today);
    switch (metric) {
      case 'today_focus_minutes':
        return Number(
          (
            this.db
              .prepare(
                "SELECT COALESCE(CAST(SUM(actual_duration_sec) / 60 AS INTEGER), 0) AS v FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) = ?",
              )
              .get(today) as { v: number }
          ).v,
        );
      case 'today_tasks_completed':
        return Number(
          (
            this.db
              .prepare("SELECT COUNT(*) AS v FROM tasks WHERE scheduled_date = ? AND status = 'completed'")
              .get(today) as { v: number }
          ).v,
        );
      case 'today_journal_entries':
        return Number(
          (
            this.db.prepare('SELECT COUNT(*) AS v FROM journal_entries WHERE entry_date = ?').get(today) as {
              v: number;
            }
          ).v,
        );
      case 'week_focus_minutes':
        return Number(
          (
            this.db
              .prepare(
                "SELECT COALESCE(CAST(SUM(actual_duration_sec) / 60 AS INTEGER), 0) AS v FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) >= ?",
              )
              .get(weekStart) as { v: number }
          ).v,
        );
      case 'week_reflections':
        return Number(
          (
            this.db
              .prepare(
                "SELECT COUNT(*) AS v FROM daily_reflections WHERE reflection_date >= ? AND (accomplished != '' OR went_well != '' OR improve_tomorrow != '')",
              )
              .get(weekStart) as { v: number }
          ).v,
        );
      case 'week_active_days':
        return Number(
          (
            this.db
              .prepare(
                `SELECT COUNT(*) AS v FROM (
                  SELECT substr(started_at, 1, 10) AS d FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) >= ?
                  UNION SELECT entry_date AS d FROM journal_entries WHERE entry_date >= ?
                  UNION SELECT reflection_date AS d FROM daily_reflections WHERE reflection_date >= ?
                )`,
              )
              .get(weekStart, weekStart, weekStart) as { v: number }
          ).v,
        );
      default:
        return 0;
    }
  }

  getGamificationOverview() {
    const today = todayUtc();
    const { dayKey, weekKey } = this.ensureQuests(today);
    this.evaluateAchievements();
    this.recomputeUserTotals();
    const user = this.getUser();

    const loadQuests = (pk: string) =>
      (
        this.db.prepare('SELECT * FROM quests WHERE period_key = ? ORDER BY created_at ASC').all(pk) as AnyRow[]
      ).map((q) => {
        const target = Number(q.target_value);
        const current = this.questMetricValue(String(q.metric), today);
        return {
          ...q,
          target_value: target,
          current_value: current,
          progress_pct: Math.min(100, Math.round((current / Math.max(1, target)) * 100)),
          completed: current >= target,
          xp_reward: Number(q.xp_reward),
          claimed_at: (q.claimed_at as string | null) ?? null,
        };
      });

    const achievements: AchievementItem[] = (
      this.db
        .prepare(
          `SELECT a.*, ua.unlocked_at, COALESCE(ua.notified, 0) AS notified
           FROM achievements a
           LEFT JOIN user_achievements ua ON ua.achievement_id = a.id AND ua.user_id = 'local-user'
           ORDER BY a.sort_order ASC`,
        )
        .all() as AnyRow[]
    ).map((a) => {
      const target = Number(a.condition_target);
      const current = this.achievementMetricValue(String(a.condition_type));
      const unlocked = Boolean(a.unlocked_at);
      return {
        id: String(a.id),
        code: String(a.code),
        title: String(a.title),
        description: String(a.description),
        category: a.category as AchievementItem['category'],
        icon: String(a.icon),
        tier: a.tier as AchievementItem['tier'],
        xp_reward: Number(a.xp_reward),
        condition_type: String(a.condition_type),
        condition_target: target,
        current_value: current,
        progress_pct: unlocked ? 100 : Math.min(100, Math.round((current / Math.max(1, target)) * 100)),
        unlocked,
        unlocked_at: (a.unlocked_at as string | null) ?? null,
        notified: Number(a.notified) === 1,
      };
    });

    const recentXp = this.db
      .prepare('SELECT * FROM xp_transactions ORDER BY created_at DESC LIMIT 40')
      .all();
    const restRow = this.db
      .prepare('SELECT COUNT(*) AS c FROM daily_reflections WHERE reflection_date >= ? AND is_rest_day = 1')
      .get(getMonday(today)) as { c: number };

    return {
      user,
      daily_quests: loadQuests(dayKey),
      weekly_missions: loadQuests(weekKey),
      achievements,
      recent_xp: recentXp,
      unlocked_count: achievements.filter((a) => a.unlocked).length,
      total_achievements: achievements.length,
      rest_days_this_week: Number(restRow.c),
    };
  }

  claimQuest(p: Payload) {
    const id = strVal(p, 'id');
    const q = this.db.prepare('SELECT * FROM quests WHERE id = ?').get(id) as AnyRow | undefined;
    if (!q) throw new ValidationError('Quest not found.', 404);
    if (q.claimed_at) throw new ValidationError('This reward has already been claimed.');
    const current = this.questMetricValue(String(q.metric), todayUtc());
    if (current < Number(q.target_value)) {
      throw new ValidationError('Complete the quest target before claiming XP.');
    }
    const now = nowIso();
    const updated = this.db
      .prepare('UPDATE quests SET claimed_at = ? WHERE id = ? AND claimed_at IS NULL')
      .run(now, id);
    if (Number(updated.changes) === 0) {
      throw new ValidationError('This reward has already been claimed.');
    }
    const sourceType = q.quest_type === 'weekly' ? 'weekly_mission' : 'daily_quest';
    const reward = this.awardXpIdempotent(
      `quest:${String(q.period_key)}:${String(q.code)}`,
      sourceType,
      id,
      Number(q.xp_reward),
      `Claimed ${String(q.quest_type)} reward: ${String(q.title)}`,
    );
    return { claimed: true, reward };
  }

  markAchievementsNotified() {
    this.db.prepare('UPDATE user_achievements SET notified = 1 WHERE notified = 0').run();
    return { ok: true };
  }

  // ---------------- Analytics & Test Scores ----------------

  getAnalytics(p: Payload) {
    const days = Math.max(7, Math.min(365, Math.round(numVal(p, 'days', 14))));
    const subjectId = optStr(p, 'subject_id');
    const projectId = optStr(p, 'project_id');
    const category = optStr(p, 'category');
    const endDate = todayUtc();
    const startDate = addDays(endDate, -(days - 1));

    const fRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(actual_duration_sec), 0) AS sec, COUNT(*) AS cnt
         FROM focus_sessions
         WHERE status = 'completed' AND substr(started_at, 1, 10) BETWEEN ? AND ?
           AND (? IS NULL OR subject_id = ?) AND (? IS NULL OR project_id = ?) AND (? IS NULL OR category = ?)`,
      )
      .get(startDate, endDate, subjectId, subjectId, projectId, projectId, category, category) as {
      sec: number;
      cnt: number;
    };

    const tRow = this.db
      .prepare(
        `SELECT COUNT(*) AS planned,
                COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
                COALESCE(SUM(CASE WHEN start_minute IS NOT NULL AND end_minute IS NOT NULL THEN end_minute - start_minute ELSE 0 END), 0) AS mins
         FROM tasks
         WHERE scheduled_date BETWEEN ? AND ? AND status != 'rest'
           AND (? IS NULL OR subject_id = ?) AND (? IS NULL OR project_id = ?) AND (? IS NULL OR category = ?)`,
      )
      .get(startDate, endDate, subjectId, subjectId, projectId, projectId, category, category) as {
      planned: number;
      completed: number;
      mins: number;
    };

    const jRow = this.db
      .prepare(
        `SELECT COUNT(DISTINCT entry_date) AS jdays, COALESCE(SUM(end_minute - start_minute), 0) AS mins
         FROM journal_entries
         WHERE entry_date BETWEEN ? AND ?
           AND (? IS NULL OR subject_id = ?) AND (? IS NULL OR project_id = ?) AND (? IS NULL OR category = ?)`,
      )
      .get(startDate, endDate, subjectId, subjectId, projectId, projectId, category, category) as {
      jdays: number;
      mins: number;
    };

    const cRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(duration_sec), 0) AS sec FROM coding_activity
         WHERE activity_date BETWEEN ? AND ? AND (? IS NULL OR project_id = ?)`,
      )
      .get(startDate, endDate, projectId, projectId) as { sec: number };

    const iRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM interruptions WHERE substr(occurred_at, 1, 10) BETWEEN ? AND ?')
      .get(startDate, endDate) as { cnt: number };

    const aRow = this.db
      .prepare('SELECT COALESCE(SUM(duration_sec), 0) AS sec FROM app_usage WHERE recorded_date BETWEEN ? AND ?')
      .get(startDate, endDate) as { sec: number };

    const dailySeries = [];
    const weekBuckets = new Map<string, { focus: number; coding: number; done: number; planned: number }>();
    const monthBuckets = new Map<string, { focus: number; coding: number }>();

    const plotDays = Math.min(days, 90);
    for (let i = plotDays - 1; i >= 0; i--) {
      const ds = addDays(endDate, -i);
      const fs = (
        this.db
          .prepare(
            `SELECT COALESCE(SUM(actual_duration_sec), 0) AS s FROM focus_sessions
             WHERE status = 'completed' AND substr(started_at, 1, 10) = ?
               AND (? IS NULL OR subject_id = ?) AND (? IS NULL OR project_id = ?) AND (? IS NULL OR category = ?)`,
          )
          .get(ds, subjectId, subjectId, projectId, projectId, category, category) as { s: number }
      ).s;
      const pm = (
        this.db
          .prepare(
            `SELECT COALESCE(SUM(end_minute - start_minute), 0) AS m FROM tasks
             WHERE scheduled_date = ? AND start_minute IS NOT NULL AND end_minute IS NOT NULL AND status != 'rest'
               AND (? IS NULL OR subject_id = ?) AND (? IS NULL OR project_id = ?) AND (? IS NULL OR category = ?)`,
          )
          .get(ds, subjectId, subjectId, projectId, projectId, category, category) as { m: number }
      ).m;
      const jm = (
        this.db
          .prepare(
            `SELECT COALESCE(SUM(end_minute - start_minute), 0) AS m FROM journal_entries
             WHERE entry_date = ?
               AND (? IS NULL OR subject_id = ?) AND (? IS NULL OR project_id = ?) AND (? IS NULL OR category = ?)`,
          )
          .get(ds, subjectId, subjectId, projectId, projectId, category, category) as { m: number }
      ).m;
      const cs = (
        this.db
          .prepare(
            'SELECT COALESCE(SUM(duration_sec), 0) AS s FROM coding_activity WHERE activity_date = ? AND (? IS NULL OR project_id = ?)',
          )
          .get(ds, projectId, projectId) as { s: number }
      ).s;
      const ic = (
        this.db
          .prepare('SELECT COUNT(*) AS c FROM interruptions WHERE substr(occurred_at, 1, 10) = ?')
          .get(ds) as { c: number }
      ).c;
      const tr = this.db
        .prepare(
          "SELECT COUNT(*) AS p, COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) AS c FROM tasks WHERE scheduled_date = ? AND status != 'rest'",
        )
        .get(ds) as { p: number; c: number };

      dailySeries.push({
        date: ds,
        focus_hours: Math.round((Number(fs) / 3600) * 100) / 100,
        planned_hours: Math.round((Number(pm) / 60) * 100) / 100,
        actual_hours: Math.round((Math.max(Number(jm), Number(fs) / 60) / 60) * 100) / 100,
        coding_hours: Math.round((Number(cs) / 3600) * 100) / 100,
        interruptions: Number(ic),
        tasks_completed: Number(tr.c),
        tasks_planned: Number(tr.p),
      });

      const wk = getIsoWeekKey(ds);
      const wb = weekBuckets.get(wk) ?? { focus: 0, coding: 0, done: 0, planned: 0 };
      wb.focus += Number(fs);
      wb.coding += Number(cs);
      wb.done += Number(tr.c);
      wb.planned += Number(tr.p);
      weekBuckets.set(wk, wb);

      const mk = ds.slice(0, 7);
      const mb = monthBuckets.get(mk) ?? { focus: 0, coding: 0 };
      mb.focus += Number(fs);
      mb.coding += Number(cs);
      monthBuckets.set(mk, mb);
    }

    const weeklySeries = Array.from(weekBuckets.entries()).map(([week, b]) => ({
      week,
      focus_hours: Math.round((b.focus / 3600) * 100) / 100,
      coding_hours: Math.round((b.coding / 3600) * 100) / 100,
      completion_rate: b.planned > 0 ? Math.round((b.done / b.planned) * 100) : null,
    }));

    const monthlySeries = Array.from(monthBuckets.entries()).map(([month, b]) => ({
      month,
      focus_hours: Math.round((b.focus / 3600) * 100) / 100,
      coding_hours: Math.round((b.coding / 3600) * 100) / 100,
    }));

    const subjRows = this.db
      .prepare(
        `SELECT s.id, s.name, s.code, s.color, s.target_hours_week,
                COALESCE((SELECT SUM(actual_duration_sec) FROM focus_sessions f WHERE f.subject_id = s.id AND f.status = 'completed' AND substr(f.started_at, 1, 10) BETWEEN ? AND ?), 0) AS focus_sec,
                COALESCE((SELECT SUM(end_minute - start_minute) * 60 FROM journal_entries j WHERE j.subject_id = s.id AND j.focus_session_id IS NULL AND j.entry_date BETWEEN ? AND ?), 0) AS journal_sec,
                COALESCE((SELECT COUNT(DISTINCT d) FROM (
                  SELECT substr(started_at, 1, 10) AS d FROM focus_sessions f WHERE f.subject_id = s.id AND f.status = 'completed' AND substr(f.started_at, 1, 10) BETWEEN ? AND ?
                  UNION SELECT entry_date AS d FROM journal_entries j WHERE j.subject_id = s.id AND j.entry_date BETWEEN ? AND ?
                )), 0) AS active_days,
                COALESCE((SELECT COUNT(*) FROM test_scores ts WHERE ts.subject_id = s.id), 0) AS test_count,
                (SELECT AVG((ts.score / ts.max_score) * 100.0) FROM test_scores ts WHERE ts.subject_id = s.id) AS avg_score,
                (SELECT (ts.score / ts.max_score) * 100.0 FROM test_scores ts WHERE ts.subject_id = s.id ORDER BY ts.test_date DESC, ts.created_at DESC LIMIT 1) AS latest_score
         FROM subjects s ORDER BY s.sort_order ASC, s.name ASC`,
      )
      .all(startDate, endDate, startDate, endDate, startDate, endDate, startDate, endDate) as AnyRow[];

    const totalSubjSec = subjRows.reduce((a, r) => a + Number(r.focus_sec) + Number(r.journal_sec), 0);
    const subjectDistribution = subjRows
      .map((r) => {
        const secs = Number(r.focus_sec) + Number(r.journal_sec);
        return {
          subject_id: String(r.id),
          name: String(r.name),
          color: String(r.color),
          seconds: secs,
          hours: Math.round((secs / 3600) * 100) / 100,
          target_hours_week: Number(r.target_hours_week),
          percentage: totalSubjSec > 0 ? Math.round((secs / totalSubjSec) * 1000) / 10 : 0,
        };
      })
      .filter((x) => x.seconds > 0);

    const studyVsScores = subjRows.map((r) => {
      const secs = Number(r.focus_sec) + Number(r.journal_sec);
      return {
        subject_id: String(r.id),
        name: String(r.name),
        code: String(r.code),
        color: String(r.color),
        study_hours: Math.round((secs / 3600) * 100) / 100,
        active_days: Number(r.active_days),
        test_count: Number(r.test_count),
        avg_score_pct: r.avg_score !== null ? Math.round(Number(r.avg_score) * 10) / 10 : null,
        latest_score_pct: r.latest_score !== null ? Math.round(Number(r.latest_score) * 10) / 10 : null,
      };
    });

    const catRows = this.db
      .prepare(
        `SELECT category, SUM(mins) AS mins FROM (
           SELECT category, CAST(ROUND(actual_duration_sec / 60.0) AS INTEGER) AS mins
           FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) BETWEEN ? AND ?
           UNION ALL
           SELECT category, (end_minute - start_minute) AS mins
           FROM journal_entries WHERE entry_date BETWEEN ? AND ? AND focus_session_id IS NULL
         ) GROUP BY category HAVING SUM(mins) > 0 ORDER BY mins DESC`,
      )
      .all(startDate, endDate, startDate, endDate) as { category: string; mins: number }[];
    const totalCatMins = catRows.reduce((a, r) => a + Number(r.mins), 0);
    const categoryDistribution = catRows.map((r) => ({
      category: r.category,
      color: CATEGORY_COLORS[r.category] ?? '#2DD4BF',
      minutes: Number(r.mins),
      hours: Math.round((Number(r.mins) / 60) * 100) / 100,
      percentage: totalCatMins > 0 ? Math.round((Number(r.mins) / totalCatMins) * 1000) / 10 : 0,
    }));

    const appUsageBreakdown = (
      this.db
        .prepare(
          'SELECT process_name, category, MAX(is_distracting) AS dist, SUM(duration_sec) AS seconds FROM app_usage WHERE recorded_date BETWEEN ? AND ? GROUP BY process_name ORDER BY seconds DESC LIMIT 12',
        )
        .all(startDate, endDate) as AnyRow[]
    ).map((r) => ({
      process_name: String(r.process_name),
      category: String(r.category),
      is_distracting: Number(r.dist) === 1,
      seconds: Number(r.seconds),
    }));

    const distractionFrequency = (
      this.db
        .prepare(
          "SELECT CASE WHEN trim(process_name) = '' THEN reason ELSE process_name END AS name, COUNT(*) AS count, SUM(CASE WHEN action_taken = 'closed_app' THEN 1 ELSE 0 END) AS closed FROM interruptions WHERE substr(occurred_at, 1, 10) BETWEEN ? AND ? GROUP BY 1 ORDER BY count DESC LIMIT 10",
        )
        .all(startDate, endDate) as AnyRow[]
    ).map((r) => ({
      process_name: String(r.name),
      count: Number(r.count),
      closed_count: Number(r.closed),
    }));

    const heatmap = (
      this.db
        .prepare(
          `SELECT d AS date, SUM(val) AS value FROM (
             SELECT substr(started_at, 1, 10) AS d, CAST(ROUND(actual_duration_sec / 60.0) AS INTEGER) AS val FROM focus_sessions WHERE status = 'completed'
             UNION ALL
             SELECT entry_date AS d, (end_minute - start_minute) AS val FROM journal_entries WHERE focus_session_id IS NULL
           ) GROUP BY d ORDER BY d ASC`,
        )
        .all() as { date: string; value: number }[]
    ).map((h) => ({ date: h.date, value: Number(h.value) }));

    const curWStart = addDays(endDate, -6);
    const prevWStart = addDays(endDate, -13);
    const prevWEnd = addDays(endDate, -7);
    const curF = Number(
      (
        this.db
          .prepare(
            "SELECT COALESCE(SUM(actual_duration_sec), 0) AS s FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) BETWEEN ? AND ?",
          )
          .get(curWStart, endDate) as { s: number }
      ).s,
    );
    const prevF = Number(
      (
        this.db
          .prepare(
            "SELECT COALESCE(SUM(actual_duration_sec), 0) AS s FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) BETWEEN ? AND ?",
          )
          .get(prevWStart, prevWEnd) as { s: number }
      ).s,
    );
    const curT = Number(
      (
        this.db
          .prepare(
            "SELECT COUNT(*) AS c FROM tasks WHERE status = 'completed' AND scheduled_date BETWEEN ? AND ?",
          )
          .get(curWStart, endDate) as { c: number }
      ).c,
    );
    const prevT = Number(
      (
        this.db
          .prepare(
            "SELECT COUNT(*) AS c FROM tasks WHERE status = 'completed' AND scheduled_date BETWEEN ? AND ?",
          )
          .get(prevWStart, prevWEnd) as { c: number }
      ).c,
    );
    const curC = Number(
      (
        this.db
          .prepare(
            'SELECT COALESCE(SUM(duration_sec), 0) AS s FROM coding_activity WHERE activity_date BETWEEN ? AND ?',
          )
          .get(curWStart, endDate) as { s: number }
      ).s,
    );
    const prevC = Number(
      (
        this.db
          .prepare(
            'SELECT COALESCE(SUM(duration_sec), 0) AS s FROM coding_activity WHERE activity_date BETWEEN ? AND ?',
          )
          .get(prevWStart, prevWEnd) as { s: number }
      ).s,
    );
    const curI = Number(
      (
        this.db
          .prepare('SELECT COUNT(*) AS c FROM interruptions WHERE substr(occurred_at, 1, 10) BETWEEN ? AND ?')
          .get(curWStart, endDate) as { c: number }
      ).c,
    );
    const prevI = Number(
      (
        this.db
          .prepare('SELECT COUNT(*) AS c FROM interruptions WHERE substr(occurred_at, 1, 10) BETWEEN ? AND ?')
          .get(prevWStart, prevWEnd) as { c: number }
      ).c,
    );

    const hasData =
      Number(fRow.cnt) > 0 ||
      Number(tRow.planned) > 0 ||
      Number(jRow.jdays) > 0 ||
      Number(cRow.sec) > 0 ||
      Number(iRow.cnt) > 0 ||
      Number(aRow.sec) > 0;

    return {
      range_start: startDate,
      range_end: endDate,
      days,
      has_data: hasData,
      totals: {
        focus_seconds: Number(fRow.sec),
        avg_daily_focus_seconds: Math.round(Number(fRow.sec) / days),
        focus_sessions: Number(fRow.cnt),
        planned_minutes: Number(tRow.mins),
        actual_minutes: Math.max(Number(jRow.mins), Math.round(Number(fRow.sec) / 60)),
        tasks_planned: Number(tRow.planned),
        tasks_completed: Number(tRow.completed),
        routine_completion_rate:
          Number(tRow.planned) > 0 ? Math.round((Number(tRow.completed) / Number(tRow.planned)) * 100) : null,
        journal_days: Number(jRow.jdays),
        journal_consistency_rate: Math.round((Number(jRow.jdays) / days) * 100),
        journal_minutes: Number(jRow.mins),
        coding_seconds: Number(cRow.sec),
        interruptions_count: Number(iRow.cnt),
        app_usage_seconds: Number(aRow.sec),
      },
      weekly_comparison: {
        current_focus_seconds: curF,
        previous_focus_seconds: prevF,
        focus_delta_pct: prevF > 0 ? Math.round(((curF - prevF) / prevF) * 100) : null,
        current_tasks_completed: curT,
        previous_tasks_completed: prevT,
        current_coding_seconds: curC,
        previous_coding_seconds: prevC,
        current_interruptions: curI,
        previous_interruptions: prevI,
      },
      daily_series: dailySeries,
      weekly_series: weeklySeries,
      monthly_series: monthlySeries,
      subject_distribution: subjectDistribution,
      category_distribution: categoryDistribution,
      app_usage_breakdown: appUsageBreakdown,
      distraction_frequency: distractionFrequency,
      heatmap,
      study_vs_scores: studyVsScores,
    };
  }

  listTestScores() {
    const rows = this.db
      .prepare(
        `SELECT ts.*, s.name AS subject_name
         FROM test_scores ts JOIN subjects s ON s.id = ts.subject_id
         ORDER BY ts.test_date DESC, ts.created_at DESC`,
      )
      .all() as AnyRow[];
    return rows.map((r) => ({
      ...r,
      score: Number(r.score),
      max_score: Number(r.max_score),
      percentage: Math.round((Number(r.score) / Math.max(1, Number(r.max_score))) * 1000) / 10,
    }));
  }

  createTestScore(p: Payload) {
    const subjectId = strVal(p, 'subject_id');
    const title = strVal(p, 'title').trim();
    const score = numVal(p, 'score', -1);
    const maxScore = numVal(p, 'max_score', 100);
    if (!subjectId || !title) throw new ValidationError('Subject and test title are required.');
    if (maxScore <= 0 || score < 0 || score > maxScore) {
      throw new ValidationError('Score must be between 0 and max score.');
    }
    const id = crypto.randomUUID();
    this.db
      .prepare(
        'INSERT INTO test_scores (id, subject_id, title, score, max_score, test_date, notes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(id, subjectId, title, score, maxScore, optStr(p, 'test_date') ?? todayUtc(), strVal(p, 'notes', ''), nowIso());
    return { id };
  }

  deleteTestScore(p: Payload) {
    this.db.prepare('DELETE FROM test_scores WHERE id = ?').run(strVal(p, 'id'));
    return { deleted: true };
  }

  // ---------------- Anusasanam AI ----------------

  saveAiCredential(p: Payload) {
    return this.credentials.set('openai_api_key', strVal(p, 'api_key'));
  }

  clearAiCredential() {
    this.credentials.delete('openai_api_key');
    return { configured: false, hint: null };
  }

  async listOllamaModels(): Promise<string[]> {
    const cfg = this.getSettings();
    const base = String(cfg['ai.ollamaBaseUrl'] || 'http://127.0.0.1:11434').replace(/\/+$/, '');
    try {
      const resp = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(5000) });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const body = (await resp.json()) as { models?: { name?: string }[] };
      return (body.models ?? []).map((m) => String(m.name ?? '')).filter(Boolean);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ValidationError(`Could not reach local Ollama server at ${base}: ${msg}`, 502);
    }
  }

  listAiConversations() {
    return this.db
      .prepare(
        `SELECT c.*, (SELECT COUNT(*) FROM ai_messages m WHERE m.conversation_id = c.id) AS message_count
         FROM ai_conversations c ORDER BY c.updated_at DESC LIMIT 50`,
      )
      .all();
  }

  getAiMessages(p: Payload) {
    const convId = strVal(p, 'conversation_id');
    const rows = this.db
      .prepare('SELECT * FROM ai_messages WHERE conversation_id = ? ORDER BY created_at ASC')
      .all(convId) as AnyRow[];
    return rows.map((r) => ({
      ...r,
      context_summary: parseJsonSafe(r.context_summary, null),
      proposed_plan: parseJsonSafe(r.proposed_plan, null),
    }));
  }

  deleteAiConversation(p: Payload) {
    this.db.prepare('DELETE FROM ai_conversations WHERE id = ?').run(strVal(p, 'id'));
    return { deleted: true };
  }

  clearAllAiHistory() {
    this.db.prepare('DELETE FROM ai_conversations').run();
    return { cleared: true };
  }

  private buildAuthorizedAiContext(today: string) {
    const cfg = this.getSettings();
    const weekStart = addDays(today, -6);
    const prevWeekStart = addDays(today, -13);
    const prevWeekEnd = addDays(today, -7);
    const scopes: string[] = [];
    const ctx: Record<string, unknown> = { date: today };

    const excludedJournal = Number(
      (
        this.db
          .prepare('SELECT COUNT(*) AS c FROM journal_entries WHERE entry_date >= ? AND exclude_from_ai = 1')
          .get(weekStart) as { c: number }
      ).c,
    );

    if (cfg['ai.scope.focus'] !== false) {
      scopes.push('focus');
      const todayF = this.db
        .prepare(
          "SELECT COALESCE(SUM(actual_duration_sec), 0) AS s, COUNT(*) AS c FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) = ?",
        )
        .get(today) as { s: number; c: number };
      const weekF = this.db
        .prepare(
          "SELECT COALESCE(SUM(actual_duration_sec), 0) AS s, COUNT(*) AS c FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) BETWEEN ? AND ?",
        )
        .get(weekStart, today) as { s: number; c: number };
      const prevF = this.db
        .prepare(
          "SELECT COALESCE(SUM(actual_duration_sec), 0) AS s FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) BETWEEN ? AND ?",
        )
        .get(prevWeekStart, prevWeekEnd) as { s: number };
      const byDay = this.db
        .prepare(
          "SELECT substr(started_at, 1, 10) AS date, SUM(actual_duration_sec) AS seconds FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) BETWEEN ? AND ? GROUP BY 1 ORDER BY seconds DESC",
        )
        .all(weekStart, today) as { date: string; seconds: number }[];
      ctx.focus = {
        today_seconds: Number(todayF.s),
        today_sessions: Number(todayF.c),
        week_seconds: Number(weekF.s),
        week_sessions: Number(weekF.c),
        prev_week_seconds: Number(prevF.s),
        days_ranked: byDay,
      };
    }

    let unfinishedTasks: AnyRow[] = [];
    if (cfg['ai.scope.tasks'] !== false || cfg['ai.scope.routines'] !== false) {
      if (cfg['ai.scope.tasks'] !== false) scopes.push('tasks');
      if (cfg['ai.scope.routines'] !== false) scopes.push('routines');
      const todayTasks = this.db
        .prepare('SELECT title, category, status, priority, start_minute, end_minute FROM tasks WHERE scheduled_date = ?')
        .all(today) as AnyRow[];
      unfinishedTasks = todayTasks.filter((t) => t.status === 'planned' || t.status === 'missed');
      ctx.tasks_today = {
        total: todayTasks.length,
        completed: todayTasks.filter((t) => t.status === 'completed').map((t) => t.title),
        unfinished: unfinishedTasks.map((t) => ({
          title: t.title,
          category: t.category,
          priority: t.priority,
          start_minute: t.start_minute,
          end_minute: t.end_minute,
        })),
      };
    }

    if (cfg['ai.scope.journal'] !== false) {
      scopes.push('journal');
      const entries = this.db
        .prepare(
          'SELECT entry_date, start_time, end_time, title, category, mood, source FROM journal_entries WHERE entry_date >= ? AND exclude_from_ai = 0 ORDER BY entry_date DESC, start_minute ASC LIMIT 40',
        )
        .all(weekStart);
      const reflection = this.db
        .prepare(
          'SELECT reflection_date, accomplished, went_well, distracted_me, improve_tomorrow, is_rest_day FROM daily_reflections WHERE reflection_date = ? AND exclude_from_ai = 0',
        )
        .get(today) ?? null;
      ctx.journal = {
        authorized_entries_7d: entries,
        excluded_private_entries: excludedJournal,
        today_reflection: reflection,
      };
    }

    if (cfg['ai.scope.subjects'] !== false) {
      scopes.push('subjects');
      const subjs = this.db
        .prepare(
          `SELECT s.name, s.code, s.target_hours_week,
                  COALESCE((SELECT SUM(actual_duration_sec) FROM focus_sessions f WHERE f.subject_id = s.id AND f.status = 'completed' AND substr(f.started_at, 1, 10) BETWEEN ? AND ?), 0) AS focus_sec,
                  COALESCE((SELECT COUNT(DISTINCT substr(started_at, 1, 10)) FROM focus_sessions f WHERE f.subject_id = s.id AND f.status = 'completed' AND substr(f.started_at, 1, 10) BETWEEN ? AND ?), 0) AS active_days
           FROM subjects s ORDER BY s.sort_order ASC`,
        )
        .all(weekStart, today, weekStart, today);
      ctx.subjects_7d = subjs;
    }

    if (cfg['ai.scope.coding'] !== false) {
      scopes.push('coding');
      const cRow = this.db
        .prepare(
          'SELECT COALESCE(SUM(duration_sec), 0) AS sec, COALESCE(SUM(commits_count), 0) AS com FROM coding_activity WHERE activity_date BETWEEN ? AND ?',
        )
        .get(weekStart, today) as { sec: number; com: number };
      const langs = this.db
        .prepare(
          'SELECT language, SUM(duration_sec) AS sec FROM coding_activity WHERE activity_date BETWEEN ? AND ? AND duration_sec > 0 GROUP BY language ORDER BY sec DESC LIMIT 5',
        )
        .all(weekStart, today);
      ctx.coding_7d = { seconds: Number(cRow.sec), commits: Number(cRow.com), top_languages: langs };
    }

    if (cfg['ai.scope.interruptions'] !== false) {
      scopes.push('interruptions');
      const ints = this.db
        .prepare(
          "SELECT CASE WHEN trim(process_name) = '' THEN reason ELSE process_name END AS source, COUNT(*) AS count FROM interruptions WHERE substr(occurred_at, 1, 10) BETWEEN ? AND ? GROUP BY 1 ORDER BY count DESC LIMIT 6",
        )
        .all(weekStart, today);
      ctx.interruptions_7d = ints;
    }

    if (cfg['ai.scope.testScores'] !== false) {
      scopes.push('test_scores');
      ctx.test_scores = this.listTestScores().slice(0, 15);
    }

    const user = this.getUser();
    ctx.goals = {
      daily_focus_goal_min: user.daily_focus_goal_min,
      current_streak: user.current_streak,
      level: user.level,
    };

    return { cfg, scopes, excludedJournal, ctx, unfinishedTasks };
  }

  private buildProposedTomorrowPlan(
    tomorrowDate: string,
    unfinished: AnyRow[],
    availableStartMin: number,
  ): { target_date: string; blocks: ProposedPlanBlock[] } {
    const blocks: ProposedPlanBlock[] = [];
    let cursor = Math.max(360, Math.min(1140, availableStartMin));

    // Carry over unfinished tasks first
    for (const t of unfinished.slice(0, 5)) {
      const dur =
        t.start_minute !== null && t.end_minute !== null
          ? Math.max(30, Math.min(120, Number(t.end_minute) - Number(t.start_minute)))
          : 45;
      if (cursor + dur > 1350) break;
      blocks.push({
        title: String(t.title),
        category: String(t.category ?? 'Personal'),
        start_minute: cursor,
        end_minute: cursor + dur,
        priority: (t.priority as ProposedPlanBlock['priority']) ?? 'medium',
        notes: 'Rescheduled unfinished task from prior day',
      });
      cursor += dur + 15; // realistic buffer break
    }

    // Also include active routine template tasks if nothing unfinished or room remains
    if (blocks.length < 4) {
      const dow = new Date(`${tomorrowDate}T00:00:00Z`).getUTCDay();
      const rtRows = this.db
        .prepare(
          `SELECT rt.* FROM routine_tasks rt JOIN routines r ON r.id = rt.routine_id WHERE r.is_active = 1 ORDER BY rt.start_minute ASC LIMIT 6`,
        )
        .all() as AnyRow[];
      for (const rt of rtRows) {
        const days = parseJsonSafe<number[]>(rt.days_of_week, [0, 1, 2, 3, 4, 5, 6]);
        if (!days.includes(dow)) continue;
        if (blocks.some((b) => b.title.toLowerCase() === String(rt.title).toLowerCase())) continue;
        blocks.push({
          title: String(rt.title),
          category: String(rt.category),
          start_minute: Number(rt.start_minute),
          end_minute: Number(rt.end_minute),
          priority: (rt.priority as ProposedPlanBlock['priority']) ?? 'medium',
          notes: 'From active recurring routine template',
        });
      }
    }

    // If still empty (fresh installation), suggest adding least-studied academic subjects cleanly
    if (blocks.length === 0) {
      const subjs = this.listSubjects().slice(0, 3);
      for (const s of subjs) {
        blocks.push({
          title: `${String(s.name)} — Focused Study Block`,
          category: 'JEE Study',
          start_minute: cursor,
          end_minute: cursor + 50,
          priority: 'medium',
          subject_name: String(s.name),
          notes: 'Balanced starter block (no prior routine templates recorded yet)',
        });
        cursor += 65;
      }
    }

    blocks.sort((a, b) => a.start_minute - b.start_minute);
    return { target_date: tomorrowDate, blocks };
  }

  private renderOfflineSnapshot(
    feature: AiFeatureType,
    today: string,
    tomorrow: string,
    scopes: string[],
    excludedJournal: number,
    ctx: Record<string, unknown>,
    proposedPlan: { target_date: string; blocks: ProposedPlanBlock[] } | null,
  ): string {
    const header = `> **Offline Rule-Based Summary (No LLM)** — Generated strictly from your local SQLite database. Authorized scopes: \`${scopes.join(', ') || 'none'}\`${excludedJournal > 0 ? ` (${excludedJournal} private journal entr${excludedJournal === 1 ? 'y' : 'ies'} excluded)` : ''}.\n\n`;

    const focus = ctx.focus as
      | {
          today_seconds: number;
          today_sessions: number;
          week_seconds: number;
          week_sessions: number;
          prev_week_seconds: number;
          days_ranked: { date: string; seconds: number }[];
        }
      | undefined;
    const tasks = ctx.tasks_today as
      | { total: number; completed: string[]; unfinished: AnyRow[] }
      | undefined;
    const subjs = ctx.subjects_7d as
      | { name: string; code: string; target_hours_week: number; focus_sec: number; active_days: number }[]
      | undefined;
    const coding = ctx.coding_7d as
      | { seconds: number; commits: number; top_languages: { language: string; sec: number }[] }
      | undefined;
    const ints = ctx.interruptions_7d as { source: string; count: number }[] | undefined;
    const scores = ctx.test_scores as
      | { subject_name: string; title: string; score: number; max_score: number; percentage: number; test_date: string }[]
      | undefined;
    const goals = ctx.goals as { daily_focus_goal_min: number; current_streak: number; level: number };

    if (feature === 'daily_review') {
      const parts: string[] = [`### Daily Review — ${today}`];
      if (focus) {
        parts.push(
          `- **Focus time:** ${formatDurationHuman(focus.today_seconds)} across ${focus.today_sessions} completed session(s) (daily target: ${formatDurationHuman(goals.daily_focus_goal_min * 60)}).`,
        );
      }
      if (tasks) {
        parts.push(
          `- **Tasks:** ${tasks.completed.length} of ${tasks.total} completed${tasks.unfinished.length > 0 ? `, ${tasks.unfinished.length} remaining/unfinished` : ''}.`,
        );
        if (tasks.completed.length > 0) {
          parts.push(`- **Completed:** ${tasks.completed.join(', ')}.`);
        }
        if (tasks.unfinished.length > 0) {
          parts.push(
            `- **Still open:** ${tasks.unfinished.map((u) => String(u.title)).join(', ')}. Consider rescheduling instead of writing the day off.`,
          );
        }
      }
      const hasAny = (focus?.today_sessions ?? 0) > 0 || (tasks?.total ?? 0) > 0;
      parts.push('\n**Actionable Next Steps**');
      if (!hasAny) {
        parts.push(
          '1. No completed focus sessions or tasks are stored for today yet. Start with one realistic 25–45 minute block to establish a real baseline.',
          '2. Log an hourly journal block or short end-of-day reflection tonight so tomorrow’s review has concrete signal.',
        );
      } else {
        parts.push(
          tasks && tasks.unfinished.length > 0
            ? `1. Move the ${tasks.unfinished.length} unfinished block(s) into tomorrow with 15-minute buffers using the Routine Builder or Tomorrow Planner.`
            : '1. Keep tomorrow’s first block scoped clearly so you can start quickly without friction.',
          '2. Complete your 4-question evening reflection in the Journal tab to record distractions while they are fresh.',
        );
      }
      return header + parts.join('\n');
    }

    if (feature === 'weekly_review') {
      const parts: string[] = [`### 7-Day Weekly Review (ending ${today})`];
      if (focus) {
        const delta =
          focus.prev_week_seconds > 0
            ? `${Math.round(((focus.week_seconds - focus.prev_week_seconds) / focus.prev_week_seconds) * 100)}% vs previous week`
            : 'no previous-week baseline yet';
        parts.push(
          `- **Weekly focus:** ${formatDurationHuman(focus.week_seconds)} across ${focus.week_sessions} session(s) (${delta}).`,
        );
        if (focus.days_ranked.length > 0) {
          const top = focus.days_ranked[0];
          parts.push(`- **Strongest day:** ${top.date} (${formatDurationHuman(top.seconds)}).`);
          parts.push(`- **Active focus days:** ${focus.days_ranked.length} / 7.`);
        } else {
          parts.push('- **Active focus days:** 0 / 7 — no completed sessions recorded this week.');
        }
      }
      if (coding) {
        parts.push(
          `- **Coding activity:** ${formatDurationHuman(coding.seconds)}${coding.commits > 0 ? `, ${coding.commits} commit(s)` : ''}.`,
        );
      }
      if (ints && ints.length > 0) {
        parts.push(
          `- **Top distractions logged:** ${ints.map((x) => `${x.source} (${x.count})`).join(', ')}.`,
        );
      } else if (ints) {
        parts.push('- **Interruptions logged:** 0 in the last 7 days.');
      }
      if (subjs && subjs.length > 0) {
        const lines = subjs.map(
          (s) => `  - **${s.name}:** ${(s.focus_sec / 3600).toFixed(1)}h / ${s.target_hours_week}h target (${s.active_days} active day(s))`,
        );
        parts.push('- **Subject distribution:**\n' + lines.join('\n'));
      }
      return header + parts.join('\n');
    }

    if (feature === 'study_analysis') {
      const parts: string[] = [
        '### Academic Study Analysis (Last 7 Days)',
        '*Important distinction: Study time and consistency measure **effort**, NOT examination mastery. Anusasanam never infers exam readiness unless real test-score records exist.*',
        '',
        '**1. Study Time & Consistency (Effort)**',
      ];
      if (subjs && subjs.length > 0) {
        for (const s of subjs) {
          const hrs = (s.focus_sec / 3600).toFixed(1);
          parts.push(
            `- **${s.name} (${s.code}):** ${hrs}h logged across ${s.active_days} day(s) (weekly goal: ${s.target_hours_week}h).`,
          );
        }
      } else {
        parts.push('- Subject scope is disabled or no subjects are configured.');
      }
      parts.push('', '**2. Recorded Test Scores (Mastery Evidence)**');
      if (scores && scores.length > 0) {
        for (const sc of scores.slice(0, 6)) {
          parts.push(
            `- **${sc.subject_name}** — ${sc.title} (${sc.test_date}): **${sc.score}/${sc.max_score} (${sc.percentage}%)**`,
          );
        }
      } else {
        parts.push(
          '- *No mock or exam test scores have been recorded yet.* Add test scores below (in the Study Analysis card) before evaluating academic mastery or exam readiness.',
        );
      }
      return header + parts.join('\n');
    }

    if (feature === 'tomorrow_planner') {
      const count = proposedPlan?.blocks.length ?? 0;
      const lines = (proposedPlan?.blocks ?? []).map(
        (b) => `- \`${minsToHhmm(b.start_minute)}–${minsToHhmm(b.end_minute)}\` **${b.title}** _(${b.category}, ${b.priority})_`,
      );
      return (
        header +
        `### Proposed Plan for ${tomorrow}\n` +
        `Built ${count} time block(s) with realistic 15-minute buffers from your unfinished tasks, active routine templates, or configured subjects.\n\n` +
        `${lines.join('\n')}\n\n` +
        `**Nothing has been added to your schedule yet.** Review the card below and click **Approve & Apply to Routine** to commit these blocks.`
      );
    }

    if (feature === 'motivation') {
      const parts: string[] = ['### Grounded Progress Check-In'];
      const focusMin = Math.round((focus?.week_seconds ?? 0) / 60);
      if (focusMin === 0 && goals.current_streak === 0) {
        parts.push(
          'Your logbook is clean right now. Sustainable progress comes from small, repeatable blocks—not waiting for perfect days or cramming marathons.',
          '\nPick **one concrete 25-minute block** today, close one known distraction while it runs, and write a single line afterward.',
        );
      } else {
        parts.push(
          `Over the last 7 days you logged **${formatDurationHuman(focus?.week_seconds ?? 0)}** of real focus time and are currently at **Level ${goals.level}** with a **${goals.current_streak}-day** consistency streak.`,
          '\nProtect your rest days as deliberately as your study blocks. Consistency compounds faster than occasional burnout.',
        );
      }
      return header + parts.join('\n');
    }

    return (
      header +
      'Connect **OpenAI Responses API** or a **local Ollama model** in **Settings → AI & Privacy** for open-ended conversational analysis. Offline mode supports structured Daily Review, Weekly Review, Study Analysis, Tomorrow Planner, and Progress Check-In using your real SQLite records.'
    );
  }

  async runAiFeature(p: Payload) {
    const feature = (strVal(p, 'feature_type', 'daily_review') || 'daily_review') as AiFeatureType;
    const customPrompt = strVal(p, 'prompt', '').trim();
    const today = todayUtc();
    const tomorrow = addDays(today, 1);

    const { cfg, scopes, excludedJournal, ctx, unfinishedTasks } = this.buildAuthorizedAiContext(today);
    if (cfg['ai.enabled'] === false) {
      throw new ValidationError('Anusasanam AI is disabled. Re-enable it in Settings → AI & Privacy.', 403);
    }

    const provider = optStr(p, 'provider') ?? String(cfg['ai.provider'] ?? 'offline');
    if (provider === 'openai' && cfg['ai.externalConsent'] !== true) {
      throw new ValidationError(
        'External AI data consent is required before sending authorized summaries to OpenAI. Enable consent in Settings → AI & Privacy.',
        403,
      );
    }

    const startMin = Math.round(numVal(p, 'available_start_minute', 540));
    const proposedPlan =
      feature === 'tomorrow_planner'
        ? this.buildProposedTomorrowPlan(tomorrow, unfinishedTasks, startMin)
        : null;

    const model =
      provider === 'openai'
        ? String(cfg['ai.openaiModel'] || 'gpt-4.1-mini')
        : provider === 'ollama'
          ? String(cfg['ai.ollamaModel'] || 'llama3.2')
          : 'rule-based-local';

    const convId = optStr(p, 'conversation_id') ?? crypto.randomUUID();
    const existingConv = this.db
      .prepare('SELECT id FROM ai_conversations WHERE id = ?')
      .get(convId);
    const now = nowIso();
    const titles: Record<AiFeatureType, string> = {
      daily_review: 'Daily Review',
      weekly_review: 'Weekly Review',
      study_analysis: 'Study Analysis',
      tomorrow_planner: 'Tomorrow Planner',
      motivation: 'Progress Check-In',
      chat: 'Analyst Session',
    };
    if (!existingConv) {
      this.db
        .prepare(
          'INSERT INTO ai_conversations (id, title, feature_type, provider, model, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        )
        .run(convId, `${titles[feature] ?? 'Session'} · ${today}`, feature, provider, model, now, now);
    }

    const userText = customPrompt || `Generate ${titles[feature] ?? feature} for ${today}.`;
    this.db
      .prepare(
        "INSERT INTO ai_messages (id, conversation_id, role, content, created_at) VALUES (?, ?, 'user', ?, ?)",
      )
      .run(crypto.randomUUID(), convId, userText, now);

    const systemPrompt =
      'You are Anusasanam AI, a calm, analytical, supportive personal performance analyst for a student. Use ONLY the authorized JSON records provided. Never fabricate statistics or pretend to know exam readiness without recorded test_scores. Explicitly separate study time/consistency from academic mastery. Avoid guilt, shaming, or generic motivational clichés. Format clearly in concise Markdown.';
    const userPrompt = `Requested feature: ${feature}\nUser note: ${customPrompt || '(none)'}\nAuthorized database records (JSON):\n${JSON.stringify(ctx, null, 2)}`;

    let replyContent = '';
    let isOfflineDeterministic = false;

    if (provider === 'openai') {
      const apiKey = this.credentials.get('openai_api_key');
      if (!apiKey) {
        throw new ValidationError(
          'OpenAI API key is not configured. Save your key in Settings → AI & Privacy, or switch to Ollama or Offline Summary.',
        );
      }
      const base = String(cfg['ai.openaiBaseUrl'] || 'https://api.openai.com/v1').replace(/\/+$/, '');
      const resp = await fetch(`${base}/responses`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'User-Agent': 'Anusasanam-Desktop/0.1.0',
        },
        body: JSON.stringify({ model, instructions: systemPrompt, input: userPrompt }),
        signal: AbortSignal.timeout(45000),
      });
      const body = (await resp.json().catch(() => ({}))) as AnyRow;
      if (!resp.ok) {
        const msg = (body.error as { message?: string } | undefined)?.message ?? `HTTP ${resp.status}`;
        throw new ValidationError(`OpenAI Responses API error: ${msg}`, 502);
      }
      replyContent =
        typeof body.output_text === 'string' && body.output_text.trim()
          ? body.output_text
          : ((body.output as { content?: { text?: string }[] }[] | undefined) ?? [])
              .flatMap((o) => o.content ?? [])
              .map((c) => c.text ?? '')
              .filter(Boolean)
              .join('\n');
      if (!replyContent.trim()) {
        throw new ValidationError('OpenAI returned an empty response.', 502);
      }
    } else if (provider === 'ollama') {
      const base = String(cfg['ai.ollamaBaseUrl'] || 'http://127.0.0.1:11434').replace(/\/+$/, '');
      let resp: Response;
      try {
        resp = await fetch(`${base}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            stream: false,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          }),
          signal: AbortSignal.timeout(60000),
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new ValidationError(
          `Could not connect to local Ollama at ${base}. Ensure Ollama is running (${msg}).`,
          502,
        );
      }
      const body = (await resp.json().catch(() => ({}))) as AnyRow;
      if (!resp.ok) {
        throw new ValidationError(`Ollama error: ${String(body.error ?? `HTTP ${resp.status}`)}`, 502);
      }
      replyContent = String((body.message as { content?: string } | undefined)?.content ?? '');
      if (!replyContent.trim()) throw new ValidationError('Ollama returned an empty response.', 502);
    } else {
      isOfflineDeterministic = true;
      replyContent = this.renderOfflineSnapshot(
        feature,
        today,
        tomorrow,
        scopes,
        excludedJournal,
        ctx,
        proposedPlan,
      );
    }

    const contextSummary = {
      scopes_shared: scopes,
      excluded_journal_count: excludedJournal,
      provider_used: provider,
      model_used: model,
      is_offline_deterministic: isOfflineDeterministic,
    };
    const msgId = crypto.randomUUID();
    const replyTime = nowIso();
    this.db
      .prepare(
        `INSERT INTO ai_messages
          (id, conversation_id, role, content, context_summary, proposed_plan, plan_status, created_at)
         VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?)`,
      )
      .run(
        msgId,
        convId,
        replyContent,
        JSON.stringify(contextSummary),
        proposedPlan ? JSON.stringify(proposedPlan) : null,
        proposedPlan ? 'pending' : null,
        replyTime,
      );
    this.db
      .prepare('UPDATE ai_conversations SET updated_at = ?, provider = ?, model = ? WHERE id = ?')
      .run(replyTime, provider, model, convId);

    return {
      conversation_id: convId,
      message: {
        id: msgId,
        conversation_id: convId,
        role: 'assistant',
        content: replyContent,
        context_summary: contextSummary,
        proposed_plan: proposedPlan,
        plan_status: proposedPlan ? 'pending' : null,
        created_at: replyTime,
      },
    };
  }

  applyProposedPlan(p: Payload) {
    const msgId = strVal(p, 'message_id');
    const row = this.db
      .prepare('SELECT proposed_plan, plan_status FROM ai_messages WHERE id = ?')
      .get(msgId) as { proposed_plan: string | null; plan_status: string | null } | undefined;
    if (!row?.proposed_plan) throw new ValidationError('No proposed schedule found on this message.', 404);
    if (row.plan_status === 'approved') {
      throw new ValidationError('This proposed plan has already been applied.');
    }

    const plan = JSON.parse(row.proposed_plan) as {
      target_date: string;
      blocks: ProposedPlanBlock[];
    };
    const blocks = Array.isArray(p.blocks) ? (p.blocks as ProposedPlanBlock[]) : plan.blocks;
    const targetDate = optStr(p, 'target_date') ?? plan.target_date ?? addDays(todayUtc(), 1);
    const now = nowIso();
    const subjects = this.listSubjects();

    let created = 0;
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      for (const b of blocks) {
        if (!b.title || Number(b.end_minute) <= Number(b.start_minute)) continue;
        const matchedSubj = b.subject_name
          ? subjects.find((s) => String(s.name).toLowerCase() === b.subject_name!.toLowerCase())
          : undefined;
        this.db
          .prepare(
            `INSERT INTO tasks
              (id, title, scheduled_date, start_minute, end_minute, category, subject_id, priority, status, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'planned', ?, ?, ?)`,
          )
          .run(
            crypto.randomUUID(),
            b.title.trim(),
            targetDate,
            Math.round(b.start_minute),
            Math.round(b.end_minute),
            b.category || 'Personal',
            matchedSubj ? String(matchedSubj.id) : null,
            b.priority || 'medium',
            b.notes || 'Approved from Anusasanam AI Tomorrow Planner',
            now,
            now,
          );
        created += 1;
      }
      this.db.prepare("UPDATE ai_messages SET plan_status = 'approved' WHERE id = ?").run(msgId);
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    this.refreshDailyStats(targetDate);
    return { created_count: created, target_date: targetDate };
  }

  dismissProposedPlan(p: Payload) {
    this.db
      .prepare("UPDATE ai_messages SET plan_status = 'dismissed' WHERE id = ?")
      .run(strVal(p, 'message_id'));
    return { dismissed: true };
  }

  // ---------------- Backup, Restore, Export, Import & Erasure ----------------

  createBackup(): BackupEntry {
    const dir = this.backupsDir();
    fs.mkdirSync(dir, { recursive: true });
    const ts = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const suffix = crypto.randomBytes(2).toString('hex');
    const filename = `anusasanam-backup-${ts}-${suffix}.db`;
    const dest = path.join(dir, filename);
    const escaped = dest.replace(/'/g, "''");
    this.db.exec(`VACUUM INTO '${escaped}';`);
    const stat = fs.statSync(dest);
    return {
      filename,
      size_bytes: stat.size,
      created_at: nowIso(),
    };
  }

  listBackups(): BackupEntry[] {
    const dir = this.backupsDir();
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.db'))
      .map((filename) => {
        const st = fs.statSync(path.join(dir, filename));
        return {
          filename,
          size_bytes: st.size,
          created_at: st.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.filename.localeCompare(a.filename));
  }

  restoreBackup(p: Payload) {
    const filename = strVal(p, 'filename').trim();
    if (!filename || filename.includes('/') || filename.includes('\\') || filename.includes('..') || !filename.endsWith('.db')) {
      throw new ValidationError('Invalid backup filename.');
    }
    const src = path.join(this.backupsDir(), filename);
    if (!fs.existsSync(src)) throw new ValidationError(`Backup "${filename}" not found.`, 404);

    // Create a pre-restore safety snapshot
    try {
      this.createBackup();
    } catch {
      // continue if backup fails
    }

    this.db.close();
    for (const ext of ['-wal', '-shm']) {
      if (fs.existsSync(this.dbPath + ext)) fs.unlinkSync(this.dbPath + ext);
    }
    fs.copyFileSync(src, this.dbPath);
    this.db = this.openDb();
    this.runMigrations();
    return { restored: true, filename };
  }

  exportData(p: Payload) {
    const format = strVal(p, 'format', 'json');
    const table = strVal(p, 'table', 'all');

    const dump = (name: string): AnyRow[] => {
      if (!(EXPORT_TABLES as readonly string[]).includes(name)) {
        throw new ValidationError(`Unsupported export table: ${name}`);
      }
      return this.db.prepare(`SELECT * FROM ${name}`).all() as AnyRow[];
    };

    if (format === 'csv') {
      const target = table === 'all' ? 'journal_entries' : table;
      const rows = dump(target);
      const lines: string[] = [];
      if (rows.length > 0) {
        const headers = Object.keys(rows[0]);
        lines.push(headers.join(','));
        for (const row of rows) {
          lines.push(
            headers
              .map((h) => {
                const v = row[h];
                const s = v === null || v === undefined ? '' : String(v);
                return `"${s.replace(/"/g, '""')}"`;
              })
              .join(','),
          );
        }
      }
      return {
        filename: `anusasanam-${target}-${todayUtc()}.csv`,
        mime: 'text/csv;charset=utf-8',
        content: lines.join('\n'),
        row_count: rows.length,
      };
    }

    const bundle: Record<string, unknown> = {
      app: 'Anusasanam',
      version: '0.1.0',
      exported_at: nowIso(),
    };
    for (const name of EXPORT_TABLES) {
      bundle[name] = dump(name);
    }
    return {
      filename: `anusasanam-export-${todayUtc()}.json`,
      mime: 'application/json;charset=utf-8',
      content: JSON.stringify(bundle, null, 2),
    };
  }

  importData(p: Payload) {
    const raw = strVal(p, 'content');
    if (!raw.trim()) throw new ValidationError('Provide a valid Anusasanam JSON export payload.');
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      throw new ValidationError('Import file is not valid JSON.');
    }
    if (parsed.app !== 'Anusasanam') {
      throw new ValidationError('JSON file does not appear to be an Anusasanam export.');
    }

    this.createBackup();
    let imported = 0;
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      for (const table of [
        'subjects',
        'projects',
        'project_milestones',
        'routines',
        'routine_tasks',
        'tasks',
        'focus_sessions',
        'blocked_apps',
        'app_usage',
        'interruptions',
        'journal_entries',
        'daily_reflections',
        'coding_activity',
        'test_scores',
      ]) {
        const rows = parsed[table];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        const allowedCols = new Set(
          (this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name),
        );
        for (const r of rows as AnyRow[]) {
          const cols = Object.keys(r).filter((k) => allowedCols.has(k));
          if (cols.length === 0) continue;
          const placeholders = cols.map(() => '?').join(', ');
          const stmt = this.db.prepare(
            `INSERT OR IGNORE INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`,
          );
          const vals = cols.map((c) => {
            const v = r[c];
            if (v === undefined) return null;
            if (v !== null && typeof v === 'object') return JSON.stringify(v);
            return v as string | number | null;
          });
          imported += Number(stmt.run(...vals).changes);
        }
      }
      this.db.exec('COMMIT;');
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }

    this.evaluateAchievements();
    this.recomputeUserTotals();
    return { imported_rows: imported };
  }

  deleteAllPersonalData(p: Payload) {
    if (strVal(p, 'confirmation') !== 'DELETE ANUSASANAM DATA') {
      throw new ValidationError("Type 'DELETE ANUSASANAM DATA' exactly to confirm deletion.");
    }
    this.createBackup();
    this.db.exec(`
      BEGIN IMMEDIATE;
      DELETE FROM ai_messages;
      DELETE FROM ai_conversations;
      DELETE FROM interruptions;
      DELETE FROM app_usage;
      DELETE FROM blocked_apps;
      DELETE FROM journal_entries;
      DELETE FROM daily_reflections;
      DELETE FROM focus_sessions;
      DELETE FROM tasks;
      DELETE FROM routine_tasks;
      DELETE FROM routines;
      DELETE FROM project_milestones;
      DELETE FROM projects;
      DELETE FROM coding_activity;
      DELETE FROM user_achievements;
      DELETE FROM xp_transactions;
      DELETE FROM quests;
      DELETE FROM daily_statistics;
      DELETE FROM test_scores;
      UPDATE users SET xp_total = 0, level = 1, current_streak = 0, longest_streak = 0, last_active_date = NULL WHERE id = 'local-user';
      UPDATE integration_configs SET is_enabled = 0, last_synced_at = NULL, last_status = 'disconnected', last_error = NULL;
      COMMIT;
    `);
    return { deleted: true };
  }
}
