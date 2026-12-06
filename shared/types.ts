export const APP_CATEGORIES = [
  'JEE Study',
  'School',
  'Tuition',
  'Coding',
  'Personal Projects',
  'Digital Art',
  'Exercise',
  'Break',
  'Personal',
] as const;

export type AppCategory = (typeof APP_CATEGORIES)[number];

export const CATEGORY_COLORS: Record<string, string> = {
  'JEE Study': '#2DD4BF',
  School: '#60A5FA',
  Tuition: '#818CF8',
  Coding: '#34D399',
  'Personal Projects': '#38BDF8',
  'Digital Art': '#C084FC',
  Exercise: '#FBBF24',
  Break: '#94A3B8',
  Personal: '#A1A1AA',
};

export const PROJECT_CATEGORIES = [
  'JEE Preparation',
  'Personal Software Projects',
  'Hardware Projects',
  'Digital Art',
  'Hack Club Projects',
  'Academic',
  'Personal',
] as const;

export const ACCENT_PRESETS = {
  mint: { label: 'Mint', darkHsl: '172 66% 50%', lightHsl: '173 80% 34%', hex: '#2DD4BF' },
  emerald: { label: 'Emerald', darkHsl: '160 84% 48%', lightHsl: '160 84% 32%', hex: '#34D399' },
  ice: { label: 'Ice', darkHsl: '210 92% 65%', lightHsl: '212 80% 42%', hex: '#60A5FA' },
  violet: { label: 'Violet', darkHsl: '258 84% 72%', lightHsl: '258 64% 48%', hex: '#A78BFA' },
  amber: { label: 'Amber', darkHsl: '42 92% 58%', lightHsl: '36 86% 38%', hex: '#FBBF24' },
} as const;

export type AccentKey = keyof typeof ACCENT_PRESETS;
export type ThemeMode = 'dark' | 'light';

export type NavSection =
  | 'overview'
  | 'focus'
  | 'routine'
  | 'journal'
  | 'analytics'
  | 'projects'
  | 'achievements'
  | 'ai'
  | 'settings';

export type TaskPriority = 'low' | 'medium' | 'high' | 'critical';
export type TaskStatus = 'planned' | 'in_progress' | 'completed' | 'missed' | 'rescheduled' | 'rest';
export type FocusMode = 'countdown' | 'stopwatch';
export type FocusStatus = 'running' | 'paused' | 'completed' | 'aborted';
export type MoodType = 'energized' | 'focused' | 'neutral' | 'calm' | 'tired' | 'stressed';
export type JournalSource = 'manual' | 'auto_focus' | 'auto_tracker';
export type ProjectStatus = 'active' | 'paused' | 'completed' | 'archived';
export type BlockActionMode = 'notify' | 'overlay' | 'prompt_close';
export type InterruptionAction = 'dismissed' | 'closed_app' | 'paused_session' | 'ended_session' | 'manual_log';
export type CodingProvider = 'hackatime' | 'wakatime' | 'github' | 'manual';
export type AiProviderType = 'offline' | 'openai' | 'ollama';
export type AiFeatureType =
  | 'chat'
  | 'daily_review'
  | 'weekly_review'
  | 'study_analysis'
  | 'tomorrow_planner'
  | 'motivation';

export interface UserProfile {
  id: string;
  display_name: string;
  email: string | null;
  timezone: string;
  exam_target: string | null;
  daily_focus_goal_min: number;
  daily_study_goal_min: number;
  xp_total: number;
  level: number;
  level_xp_start: number;
  level_xp_next: number;
  level_progress_pct: number;
  current_streak: number;
  longest_streak: number;
  last_active_date: string | null;
  weekly_rest_allowance: number;
  created_at: string;
  updated_at: string;
}

export interface AppSettings {
  'appearance.theme': ThemeMode;
  'appearance.accent': AccentKey;
  'appearance.reducedMotion': boolean;
  'appearance.compactDensity': boolean;
  'appearance.sidebarCollapsed': boolean;
  'appearance.showRightPanel': boolean;
  'focus.defaultMode': FocusMode;
  'focus.defaultDurationMin': number;
  'focus.defaultBreakMin': number;
  'focus.autoLogJournal': boolean;
  'focus.minMinutesForXp': number;
  'focus.soundOnComplete': boolean;
  'monitoring.enabled': boolean;
  'monitoring.pollIntervalSec': number;
  'monitoring.onlyDuringFocus': boolean;
  'monitoring.showOverlay': boolean;
  'notifications.enabled': boolean;
  'notifications.hourlyJournalReminder': boolean;
  'notifications.reminderStartHour': number;
  'notifications.reminderEndHour': number;
  'routine.dayStartHour': number;
  'routine.dayEndHour': number;
  'routine.slotMinutes': number;
  'gamification.xpFocusSession': number;
  'gamification.xpDailyJournal': number;
  'gamification.xpDailyReflection': number;
  'gamification.xpDailyMission': number;
  'gamification.xpWeeklyRoutine': number;
  'gamification.xpProjectMilestone': number;
  'gamification.xpTaskCompleted': number;
  'ai.enabled': boolean;
  'ai.provider': AiProviderType;
  'ai.openaiModel': string;
  'ai.openaiBaseUrl': string;
  'ai.ollamaBaseUrl': string;
  'ai.ollamaModel': string;
  'ai.externalConsent': boolean;
  'ai.scope.focus': boolean;
  'ai.scope.routines': boolean;
  'ai.scope.journal': boolean;
  'ai.scope.subjects': boolean;
  'ai.scope.coding': boolean;
  'ai.scope.interruptions': boolean;
  'ai.scope.tasks': boolean;
  'ai.scope.testScores': boolean;
  [key: string]: unknown;
}

export interface Subject {
  id: string;
  name: string;
  code: string;
  color: string;
  target_hours_week: number;
  is_academic: number;
  sort_order: number;
  created_at: string;
}

export interface ProjectMilestone {
  id: string;
  project_id: string;
  title: string;
  description: string;
  due_date: string | null;
  is_completed: number;
  completed_at: string | null;
  sort_order: number;
  xp_awarded: number;
  created_at: string;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  category: string;
  status: ProjectStatus;
  color: string;
  start_date: string | null;
  target_date: string | null;
  notes: string;
  progress_override: number | null;
  created_at: string;
  updated_at: string;
  // Computed from real DB rows:
  milestones: ProjectMilestone[];
  milestones_total: number;
  milestones_completed: number;
  tasks_total: number;
  tasks_completed: number;
  focus_seconds: number;
  journal_minutes: number;
  coding_seconds: number;
  progress_pct: number;
}

export interface Routine {
  id: string;
  name: string;
  description: string;
  is_active: number;
  days_of_week: number[];
  created_at: string;
  updated_at: string;
  tasks: RoutineTask[];
}

export interface RoutineTask {
  id: string;
  routine_id: string;
  title: string;
  description: string;
  category: string;
  subject_id: string | null;
  project_id: string | null;
  start_minute: number;
  end_minute: number;
  days_of_week: number[];
  priority: TaskPriority;
  is_recurring: number;
  created_at: string;
  updated_at: string;
}

export interface TaskItem {
  id: string;
  routine_task_id: string | null;
  title: string;
  description: string;
  scheduled_date: string;
  start_minute: number | null;
  end_minute: number | null;
  category: string;
  subject_id: string | null;
  subject_name?: string | null;
  project_id: string | null;
  project_name?: string | null;
  priority: TaskPriority;
  status: TaskStatus;
  is_recurring: number;
  recurrence_rule: string | null;
  completed_at: string | null;
  rescheduled_from_date: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface FocusSession {
  id: string;
  client_token: string | null;
  mode: FocusMode;
  status: FocusStatus;
  planned_duration_sec: number;
  break_duration_sec: number;
  actual_duration_sec: number;
  pause_duration_sec: number;
  break_taken_sec: number;
  subject_id: string | null;
  subject_name?: string | null;
  project_id: string | null;
  project_name?: string | null;
  task_id: string | null;
  category: string;
  title: string;
  notes: string;
  started_at: string;
  paused_at: string | null;
  ended_at: string | null;
  xp_awarded: number;
  created_at: string;
  updated_at: string;
  interruptions_count?: number;
}

export interface BlockedApp {
  id: string;
  process_name: string;
  display_name: string;
  category: string;
  action_mode: BlockActionMode;
  is_enabled: number;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface RunningProcess {
  pid: number;
  name: string;
  is_system_protected: boolean;
  is_blocked: boolean;
  action_mode?: BlockActionMode;
}

export interface ProcessMonitorSnapshot {
  platform: 'windows' | 'linux' | 'macos' | 'unknown';
  mode: 'native_tauri' | 'preview_bridge';
  can_terminate: boolean;
  note: string;
  running_count: number;
  detected_distractions: RunningProcess[];
  sample_processes: RunningProcess[];
  checked_at: string;
}

export interface InterruptionRecord {
  id: string;
  focus_session_id: string | null;
  process_name: string;
  reason: string;
  action_taken: InterruptionAction;
  duration_sec: number;
  occurred_at: string;
  notes: string;
}

export interface AppUsageRecord {
  id: string;
  process_name: string;
  window_title: string;
  category: string;
  is_distracting: number;
  duration_sec: number;
  recorded_date: string;
  started_at: string;
  ended_at: string;
  source: 'auto_windows' | 'auto_linux' | 'manual';
  created_at: string;
}

export interface JournalEntry {
  id: string;
  entry_date: string;
  start_time: string;
  end_time: string;
  start_minute: number;
  end_minute: number;
  title: string;
  description: string;
  notes: string;
  category: string;
  subject_id: string | null;
  subject_name?: string | null;
  project_id: string | null;
  project_name?: string | null;
  focus_session_id: string | null;
  mood: MoodType | null;
  tags: string[];
  source: JournalSource;
  exclude_from_ai: number;
  created_at: string;
  updated_at: string;
}

export interface DailyReflection {
  id: string;
  reflection_date: string;
  accomplished: string;
  went_well: string;
  distracted_me: string;
  improve_tomorrow: string;
  mood_rating: number | null;
  is_rest_day: number;
  exclude_from_ai: number;
  xp_awarded: number;
  created_at: string;
  updated_at: string;
}

export interface JournalCalendarDay {
  date: string;
  entry_count: number;
  total_minutes: number;
  has_reflection: boolean;
  is_rest_day: boolean;
}

export interface CodingActivityRecord {
  id: string;
  activity_date: string;
  provider: CodingProvider;
  project_name: string;
  project_id: string | null;
  language: string;
  duration_sec: number;
  commits_count: number;
  external_id: string | null;
  notes: string;
  synced_at: string;
  created_at: string;
}

export interface IntegrationConfig {
  provider: 'hackatime' | 'wakatime' | 'github';
  is_enabled: number;
  base_url: string;
  username: string;
  last_synced_at: string | null;
  last_status: 'disconnected' | 'connected' | 'error' | 'syncing';
  last_error: string | null;
  has_credential: boolean;
  credential_hint: string | null;
  updated_at: string;
}

export interface CodingSummary {
  total_seconds: number;
  today_seconds: number;
  week_seconds: number;
  month_seconds: number;
  total_commits: number;
  languages: { language: string; seconds: number; percentage: number }[];
  projects: { project_name: string; seconds: number; commits: number; percentage: number }[];
  daily_series: { date: string; seconds: number; hours: number; commits: number }[];
  heatmap: { date: string; value: number }[];
  records: CodingActivityRecord[];
  integrations: IntegrationConfig[];
}

export interface AchievementItem {
  id: string;
  code: string;
  title: string;
  description: string;
  category: 'focus' | 'journal' | 'routine' | 'streak' | 'coding' | 'projects' | 'balance';
  icon: string;
  tier: 'bronze' | 'silver' | 'gold' | 'platinum';
  xp_reward: number;
  condition_type: string;
  condition_target: number;
  current_value: number;
  progress_pct: number;
  unlocked: boolean;
  unlocked_at: string | null;
  notified: boolean;
}

export interface QuestItem {
  id: string;
  quest_type: 'daily' | 'weekly';
  period_key: string;
  code: string;
  title: string;
  description: string;
  metric: string;
  target_value: number;
  current_value: number;
  progress_pct: number;
  completed: boolean;
  xp_reward: number;
  claimed_at: string | null;
}

export interface XpTransaction {
  id: string;
  idempotency_key: string;
  source_type: string;
  source_id: string | null;
  amount: number;
  reason: string;
  created_at: string;
}

export interface GamificationOverview {
  user: UserProfile;
  daily_quests: QuestItem[];
  weekly_missions: QuestItem[];
  achievements: AchievementItem[];
  recent_xp: XpTransaction[];
  unlocked_count: number;
  total_achievements: number;
  rest_days_this_week: number;
}

export interface NewlyUnlockedAchievement {
  id: string;
  title: string;
  description: string;
  tier: 'bronze' | 'silver' | 'gold' | 'platinum';
  xp_reward: number;
  icon: string;
}

export interface RewardOutcome {
  xp_awarded: number;
  new_xp_total: number;
  new_level: number;
  leveled_up: boolean;
  unlocked_achievements: NewlyUnlockedAchievement[];
}

export interface ProposedPlanBlock {
  title: string;
  category: string;
  start_minute: number;
  end_minute: number;
  priority: TaskPriority;
  subject_name?: string | null;
  notes?: string;
}

export interface AiMessage {
  id: string;
  conversation_id: string;
  role: 'system' | 'user' | 'assistant';
  content: string;
  context_summary: {
    scopes_shared: string[];
    excluded_journal_count: number;
    provider_used: string;
    model_used: string;
    is_offline_deterministic: boolean;
  } | null;
  proposed_plan: {
    target_date: string;
    blocks: ProposedPlanBlock[];
  } | null;
  plan_status: 'pending' | 'approved' | 'dismissed' | null;
  created_at: string;
}

export interface AiConversation {
  id: string;
  title: string;
  feature_type: AiFeatureType;
  provider: string;
  model: string;
  created_at: string;
  updated_at: string;
  message_count?: number;
}

export interface TestScore {
  id: string;
  subject_id: string;
  subject_name: string;
  title: string;
  score: number;
  max_score: number;
  percentage: number;
  test_date: string;
  notes: string;
  created_at: string;
}

export interface OverviewData {
  date: string;
  user: UserProfile;
  today_focus_seconds: number;
  today_focus_sessions: number;
  today_planned_tasks: number;
  today_completed_tasks: number;
  today_missed_tasks: number;
  today_journal_minutes: number;
  today_journal_entries: number;
  today_coding_seconds: number;
  today_interruptions: number;
  is_rest_day: boolean;
  daily_progress_pct: number;
  active_session: FocusSession | null;
  today_tasks: TaskItem[];
  recent_journal: JournalEntry[];
  weekly_focus_series: { date: string; label: string; focus_minutes: number; planned_minutes: number; coding_minutes: number }[];
  latest_ai_insight: {
    content: string;
    created_at: string;
    provider: string;
    feature_type: string;
  } | null;
  has_any_data: boolean;
}

export interface AnalyticsData {
  range_start: string;
  range_end: string;
  days: number;
  has_data: boolean;
  totals: {
    focus_seconds: number;
    avg_daily_focus_seconds: number;
    focus_sessions: number;
    planned_minutes: number;
    actual_minutes: number;
    tasks_planned: number;
    tasks_completed: number;
    routine_completion_rate: number | null;
    journal_days: number;
    journal_consistency_rate: number;
    journal_minutes: number;
    coding_seconds: number;
    interruptions_count: number;
    app_usage_seconds: number;
  };
  weekly_comparison: {
    current_focus_seconds: number;
    previous_focus_seconds: number;
    focus_delta_pct: number | null;
    current_tasks_completed: number;
    previous_tasks_completed: number;
    current_coding_seconds: number;
    previous_coding_seconds: number;
    current_interruptions: number;
    previous_interruptions: number;
  };
  daily_series: {
    date: string;
    focus_hours: number;
    planned_hours: number;
    actual_hours: number;
    coding_hours: number;
    interruptions: number;
    tasks_completed: number;
    tasks_planned: number;
  }[];
  weekly_series: {
    week: string;
    focus_hours: number;
    coding_hours: number;
    completion_rate: number | null;
  }[];
  monthly_series: {
    month: string;
    focus_hours: number;
    coding_hours: number;
  }[];
  subject_distribution: {
    subject_id: string | null;
    name: string;
    color: string;
    seconds: number;
    hours: number;
    target_hours_week: number;
    percentage: number;
  }[];
  category_distribution: {
    category: string;
    color: string;
    minutes: number;
    hours: number;
    percentage: number;
  }[];
  app_usage_breakdown: {
    process_name: string;
    category: string;
    is_distracting: boolean;
    seconds: number;
  }[];
  distraction_frequency: {
    process_name: string;
    count: number;
    closed_count: number;
  }[];
  heatmap: { date: string; value: number }[];
  study_vs_scores: {
    subject_id: string;
    name: string;
    code: string;
    color: string;
    study_hours: number;
    active_days: number;
    test_count: number;
    avg_score_pct: number | null;
    latest_score_pct: number | null;
  }[];
}

export interface RuntimeInfo {
  runtime: 'tauri' | 'web_preview';
  platform: string;
  db_path: string;
  db_size_bytes: number;
  schema_version: number;
  app_version: string;
  openai_credential: { configured: boolean; hint: string | null };
}

export interface BackupEntry {
  filename: string;
  size_bytes: number;
  created_at: string;
}

export function computeLevelFromXp(xp: number): {
  level: number;
  level_xp_start: number;
  level_xp_next: number;
  level_progress_pct: number;
} {
  const safeXp = Math.max(0, Math.floor(xp));
  let level = 1;
  let start = 0;
  // Balanced quadratic-lite curve: Lv1->2 = 100 XP, Lv2->3 = 150 XP, Lv3->4 = 210 XP, ...
  while (true) {
    const needed = 100 + (level - 1) * 50 + Math.floor(((level - 1) * (level - 1)) * 10);
    if (safeXp < start + needed) {
      const next = start + needed;
      const pct = needed > 0 ? Math.min(100, Math.round(((safeXp - start) / needed) * 100)) : 0;
      return { level, level_xp_start: start, level_xp_next: next, level_progress_pct: pct };
    }
    start += needed;
    level += 1;
    if (level > 200) {
      return { level: 200, level_xp_start: start, level_xp_next: start + 1000, level_progress_pct: 100 };
    }
  }
}

export const PROTECTED_SYSTEM_PROCESSES = new Set([
  'system',
  'registry',
  'smss.exe',
  'csrss.exe',
  'wininit.exe',
  'winlogon.exe',
  'services.exe',
  'lsass.exe',
  'svchost.exe',
  'dwm.exe',
  'explorer.exe',
  'fontdrvhost.exe',
  'memory compression',
  'ntoskrnl.exe',
  'taskmgr.exe',
  'cmd.exe',
  'powershell.exe',
  'pwsh.exe',
  'conhost.exe',
  'audiodg.exe',
  'spoolsv.exe',
  'searchindexer.exe',
  'securityhealthservice.exe',
  'msmpeng.exe',
  'anusasanam.exe',
  'systemd',
  'init',
  'kthreadd',
  'sshd',
  'bash',
  'sh',
  'node',
]);
