-- Anusasanam Migration 001: Normalized Core Schema
-- All timestamps are stored as UTC ISO-8601 text (YYYY-MM-DDTHH:MM:SS.sssZ).
-- PRAGMA foreign_keys = ON must be set on every SQLite connection.

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT 'Student',
  email TEXT,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  exam_target TEXT,
  daily_focus_goal_min INTEGER NOT NULL DEFAULT 240 CHECK (daily_focus_goal_min >= 15 AND daily_focus_goal_min <= 960),
  daily_study_goal_min INTEGER NOT NULL DEFAULT 180 CHECK (daily_study_goal_min >= 0 AND daily_study_goal_min <= 960),
  xp_total INTEGER NOT NULL DEFAULT 0 CHECK (xp_total >= 0),
  level INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1),
  current_streak INTEGER NOT NULL DEFAULT 0 CHECK (current_streak >= 0),
  longest_streak INTEGER NOT NULL DEFAULT 0 CHECK (longest_streak >= 0),
  last_active_date TEXT,
  weekly_rest_allowance INTEGER NOT NULL DEFAULT 1 CHECK (weekly_rest_allowance >= 0 AND weekly_rest_allowance <= 3),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS subjects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  code TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#2DD4BF',
  target_hours_week REAL NOT NULL DEFAULT 6.0 CHECK (target_hours_week >= 0 AND target_hours_week <= 80),
  is_academic INTEGER NOT NULL DEFAULT 1 CHECK (is_academic IN (0, 1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Personal Projects',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'archived')),
  color TEXT NOT NULL DEFAULT '#2DD4BF',
  start_date TEXT,
  target_date TEXT,
  notes TEXT NOT NULL DEFAULT '',
  progress_override INTEGER CHECK (progress_override IS NULL OR (progress_override >= 0 AND progress_override <= 100)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS project_milestones (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  due_date TEXT,
  is_completed INTEGER NOT NULL DEFAULT 0 CHECK (is_completed IN (0, 1)),
  completed_at TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  xp_awarded INTEGER NOT NULL DEFAULT 0 CHECK (xp_awarded IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS routines (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  days_of_week TEXT NOT NULL DEFAULT '[1,2,3,4,5,6]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS routine_tasks (
  id TEXT PRIMARY KEY,
  routine_id TEXT NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'JEE Study',
  subject_id TEXT REFERENCES subjects(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  start_minute INTEGER NOT NULL CHECK (start_minute >= 0 AND start_minute < 1440),
  end_minute INTEGER NOT NULL CHECK (end_minute > start_minute AND end_minute <= 1440),
  days_of_week TEXT NOT NULL DEFAULT '[1,2,3,4,5,6]',
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  is_recurring INTEGER NOT NULL DEFAULT 1 CHECK (is_recurring IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  routine_task_id TEXT REFERENCES routine_tasks(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  scheduled_date TEXT NOT NULL,
  start_minute INTEGER CHECK (start_minute IS NULL OR (start_minute >= 0 AND start_minute < 1440)),
  end_minute INTEGER CHECK (end_minute IS NULL OR (end_minute > 0 AND end_minute <= 1440)),
  category TEXT NOT NULL DEFAULT 'Personal',
  subject_id TEXT REFERENCES subjects(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'in_progress', 'completed', 'missed', 'rescheduled', 'rest')),
  is_recurring INTEGER NOT NULL DEFAULT 0 CHECK (is_recurring IN (0, 1)),
  recurrence_rule TEXT,
  completed_at TEXT,
  rescheduled_from_date TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (start_minute IS NULL OR end_minute IS NULL OR end_minute > start_minute)
);

CREATE TABLE IF NOT EXISTS focus_sessions (
  id TEXT PRIMARY KEY,
  client_token TEXT UNIQUE,
  mode TEXT NOT NULL CHECK (mode IN ('countdown', 'stopwatch')),
  status TEXT NOT NULL CHECK (status IN ('running', 'paused', 'completed', 'aborted')),
  planned_duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (planned_duration_sec >= 0),
  break_duration_sec INTEGER NOT NULL DEFAULT 300 CHECK (break_duration_sec >= 0),
  actual_duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (actual_duration_sec >= 0),
  pause_duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (pause_duration_sec >= 0),
  break_taken_sec INTEGER NOT NULL DEFAULT 0 CHECK (break_taken_sec >= 0),
  subject_id TEXT REFERENCES subjects(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
  category TEXT NOT NULL DEFAULT 'JEE Study',
  title TEXT NOT NULL DEFAULT 'Focus Session',
  notes TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL,
  paused_at TEXT,
  ended_at TEXT,
  xp_awarded INTEGER NOT NULL DEFAULT 0 CHECK (xp_awarded >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS blocked_apps (
  id TEXT PRIMARY KEY,
  process_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Distraction',
  action_mode TEXT NOT NULL DEFAULT 'notify' CHECK (action_mode IN ('notify', 'overlay', 'prompt_close')),
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_usage (
  id TEXT PRIMARY KEY,
  process_name TEXT NOT NULL,
  window_title TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Uncategorized',
  is_distracting INTEGER NOT NULL DEFAULT 0 CHECK (is_distracting IN (0, 1)),
  duration_sec INTEGER NOT NULL CHECK (duration_sec >= 0),
  recorded_date TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('auto_windows', 'auto_linux', 'manual')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS interruptions (
  id TEXT PRIMARY KEY,
  focus_session_id TEXT REFERENCES focus_sessions(id) ON DELETE CASCADE,
  process_name TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL,
  action_taken TEXT NOT NULL DEFAULT 'dismissed' CHECK (action_taken IN ('dismissed', 'closed_app', 'paused_session', 'ended_session', 'manual_log')),
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  occurred_at TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY,
  entry_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  start_minute INTEGER NOT NULL CHECK (start_minute >= 0 AND start_minute < 1440),
  end_minute INTEGER NOT NULL CHECK (end_minute > start_minute AND end_minute <= 1440),
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Personal',
  subject_id TEXT REFERENCES subjects(id) ON DELETE SET NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  focus_session_id TEXT REFERENCES focus_sessions(id) ON DELETE SET NULL,
  mood TEXT CHECK (mood IS NULL OR mood IN ('energized', 'focused', 'neutral', 'calm', 'tired', 'stressed')),
  tags TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'auto_focus', 'auto_tracker')),
  exclude_from_ai INTEGER NOT NULL DEFAULT 0 CHECK (exclude_from_ai IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_reflections (
  id TEXT PRIMARY KEY,
  reflection_date TEXT NOT NULL UNIQUE,
  accomplished TEXT NOT NULL DEFAULT '',
  went_well TEXT NOT NULL DEFAULT '',
  distracted_me TEXT NOT NULL DEFAULT '',
  improve_tomorrow TEXT NOT NULL DEFAULT '',
  mood_rating INTEGER CHECK (mood_rating IS NULL OR (mood_rating >= 1 AND mood_rating <= 5)),
  is_rest_day INTEGER NOT NULL DEFAULT 0 CHECK (is_rest_day IN (0, 1)),
  exclude_from_ai INTEGER NOT NULL DEFAULT 0 CHECK (exclude_from_ai IN (0, 1)),
  xp_awarded INTEGER NOT NULL DEFAULT 0 CHECK (xp_awarded IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coding_activity (
  id TEXT PRIMARY KEY,
  activity_date TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN ('hackatime', 'wakatime', 'github', 'manual')),
  project_name TEXT NOT NULL DEFAULT 'General',
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  language TEXT NOT NULL DEFAULT 'Unknown',
  duration_sec INTEGER NOT NULL DEFAULT 0 CHECK (duration_sec >= 0),
  commits_count INTEGER NOT NULL DEFAULT 0 CHECK (commits_count >= 0),
  external_id TEXT,
  notes TEXT NOT NULL DEFAULT '',
  synced_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(provider, external_id)
);

CREATE TABLE IF NOT EXISTS integration_configs (
  provider TEXT PRIMARY KEY CHECK (provider IN ('hackatime', 'wakatime', 'github')),
  is_enabled INTEGER NOT NULL DEFAULT 0 CHECK (is_enabled IN (0, 1)),
  base_url TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  last_synced_at TEXT,
  last_status TEXT NOT NULL DEFAULT 'disconnected' CHECK (last_status IN ('disconnected', 'connected', 'error', 'syncing')),
  last_error TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS achievements (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('focus', 'journal', 'routine', 'streak', 'coding', 'projects', 'balance')),
  icon TEXT NOT NULL DEFAULT 'award',
  tier TEXT NOT NULL DEFAULT 'bronze' CHECK (tier IN ('bronze', 'silver', 'gold', 'platinum')),
  xp_reward INTEGER NOT NULL DEFAULT 25 CHECK (xp_reward >= 0),
  condition_type TEXT NOT NULL,
  condition_target INTEGER NOT NULL CHECK (condition_target >= 1),
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS user_achievements (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  achievement_id TEXT NOT NULL REFERENCES achievements(id) ON DELETE CASCADE,
  unlocked_at TEXT NOT NULL,
  notified INTEGER NOT NULL DEFAULT 0 CHECK (notified IN (0, 1)),
  UNIQUE(user_id, achievement_id)
);

CREATE TABLE IF NOT EXISTS xp_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL UNIQUE,
  source_type TEXT NOT NULL CHECK (source_type IN (
    'focus_session',
    'daily_journal',
    'daily_reflection',
    'daily_quest',
    'weekly_mission',
    'weekly_routine',
    'project_milestone',
    'achievement',
    'task_completed'
  )),
  source_id TEXT,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quests (
  id TEXT PRIMARY KEY,
  quest_type TEXT NOT NULL CHECK (quest_type IN ('daily', 'weekly')),
  period_key TEXT NOT NULL,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  metric TEXT NOT NULL,
  target_value INTEGER NOT NULL CHECK (target_value >= 1),
  xp_reward INTEGER NOT NULL CHECK (xp_reward >= 0),
  claimed_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(period_key, code)
);

CREATE TABLE IF NOT EXISTS daily_statistics (
  stat_date TEXT PRIMARY KEY,
  focus_seconds INTEGER NOT NULL DEFAULT 0 CHECK (focus_seconds >= 0),
  planned_tasks INTEGER NOT NULL DEFAULT 0 CHECK (planned_tasks >= 0),
  completed_tasks INTEGER NOT NULL DEFAULT 0 CHECK (completed_tasks >= 0),
  missed_tasks INTEGER NOT NULL DEFAULT 0 CHECK (missed_tasks >= 0),
  journal_minutes INTEGER NOT NULL DEFAULT 0 CHECK (journal_minutes >= 0),
  journal_count INTEGER NOT NULL DEFAULT 0 CHECK (journal_count >= 0),
  coding_seconds INTEGER NOT NULL DEFAULT 0 CHECK (coding_seconds >= 0),
  interruptions_count INTEGER NOT NULL DEFAULT 0 CHECK (interruptions_count >= 0),
  xp_earned INTEGER NOT NULL DEFAULT 0 CHECK (xp_earned >= 0),
  is_rest_day INTEGER NOT NULL DEFAULT 0 CHECK (is_rest_day IN (0, 1)),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_conversations (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  feature_type TEXT NOT NULL DEFAULT 'chat' CHECK (feature_type IN (
    'chat',
    'daily_review',
    'weekly_review',
    'study_analysis',
    'tomorrow_planner',
    'motivation'
  )),
  provider TEXT NOT NULL DEFAULT 'offline',
  model TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES ai_conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('system', 'user', 'assistant')),
  content TEXT NOT NULL,
  context_summary TEXT,
  proposed_plan TEXT,
  plan_status TEXT CHECK (plan_status IS NULL OR plan_status IN ('pending', 'approved', 'dismissed')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS test_scores (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  score REAL NOT NULL CHECK (score >= 0),
  max_score REAL NOT NULL CHECK (max_score > 0),
  test_date TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  CHECK (score <= max_score)
);

-- Indexes for common desktop dashboard, timeline, and analytics queries
CREATE INDEX IF NOT EXISTS idx_tasks_date ON tasks(scheduled_date);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_subject ON tasks(subject_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status_date ON tasks(status, scheduled_date);

CREATE INDEX IF NOT EXISTS idx_routine_tasks_routine ON routine_tasks(routine_id);

CREATE INDEX IF NOT EXISTS idx_focus_started ON focus_sessions(started_at);
CREATE INDEX IF NOT EXISTS idx_focus_status ON focus_sessions(status);
CREATE INDEX IF NOT EXISTS idx_focus_subject ON focus_sessions(subject_id);
CREATE INDEX IF NOT EXISTS idx_focus_project ON focus_sessions(project_id);

CREATE INDEX IF NOT EXISTS idx_journal_date ON journal_entries(entry_date, start_minute);
CREATE INDEX IF NOT EXISTS idx_journal_project ON journal_entries(project_id);
CREATE INDEX IF NOT EXISTS idx_journal_subject ON journal_entries(subject_id);
CREATE INDEX IF NOT EXISTS idx_journal_source ON journal_entries(source);

CREATE INDEX IF NOT EXISTS idx_interruptions_session ON interruptions(focus_session_id);
CREATE INDEX IF NOT EXISTS idx_interruptions_occurred ON interruptions(occurred_at);

CREATE INDEX IF NOT EXISTS idx_app_usage_date ON app_usage(recorded_date);
CREATE INDEX IF NOT EXISTS idx_app_usage_process ON app_usage(process_name);

CREATE INDEX IF NOT EXISTS idx_coding_date ON coding_activity(activity_date);
CREATE INDEX IF NOT EXISTS idx_coding_provider ON coding_activity(provider);
CREATE INDEX IF NOT EXISTS idx_coding_project ON coding_activity(project_id);

CREATE INDEX IF NOT EXISTS idx_milestones_project ON project_milestones(project_id);
CREATE INDEX IF NOT EXISTS idx_xp_created ON xp_transactions(created_at);
CREATE INDEX IF NOT EXISTS idx_xp_user ON xp_transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_ai_messages_conv ON ai_messages(conversation_id, created_at);
CREATE INDEX IF NOT EXISTS idx_test_scores_subject_date ON test_scores(subject_id, test_date);
