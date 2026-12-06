import type {
  AiConversation,
  AiFeatureType,
  AiMessage,
  AnalyticsData,
  AppSettings,
  AppUsageRecord,
  BackupEntry,
  BlockedApp,
  CodingSummary,
  DailyReflection,
  FocusSession,
  GamificationOverview,
  InterruptionRecord,
  JournalCalendarDay,
  JournalEntry,
  OverviewData,
  ProcessMonitorSnapshot,
  Project,
  ProposedPlanBlock,
  RewardOutcome,
  Routine,
  RuntimeInfo,
  Subject,
  TaskItem,
  TestScore,
  UserProfile,
} from '../../shared/types';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function invokeBackend<T>(
  command: string,
  payload?: Record<string, unknown>,
): Promise<T> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>(command, payload ? { payload } : {});
  }

  const resp = await fetch(`/api/invoke/${encodeURIComponent(command)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload ?? {}),
  });

  const json = (await resp.json().catch(() => null)) as
    | { ok: true; data: T }
    | { ok: false; error?: string }
    | null;

  if (!resp.ok || !json || !json.ok) {
    const message =
      (json && !json.ok && json.error) || `Backend command "${command}" failed (HTTP ${resp.status})`;
    throw new Error(message);
  }
  return json.data;
}

export const api = {
  // Runtime, settings, user
  getRuntimeInfo: () => invokeBackend<RuntimeInfo>('get_runtime_info'),
  getSettings: () => invokeBackend<AppSettings>('get_settings'),
  updateSettings: (entries: Partial<AppSettings>) =>
    invokeBackend<AppSettings>('update_settings', { entries }),
  getUser: () => invokeBackend<UserProfile>('get_user'),
  updateUser: (payload: Partial<UserProfile>) =>
    invokeBackend<UserProfile>('update_user', payload as Record<string, unknown>),

  // Subjects
  listSubjects: () => invokeBackend<Subject[]>('list_subjects'),
  createSubject: (payload: { name: string; code?: string; color?: string; target_hours_week?: number }) =>
    invokeBackend<Subject>('create_subject', payload),
  deleteSubject: (id: string) => invokeBackend<{ deleted: boolean }>('delete_subject', { id }),

  // Overview
  getOverview: (date?: string) => invokeBackend<OverviewData>('get_overview', date ? { date } : {}),

  // Focus Engine
  getActiveFocusSession: () => invokeBackend<FocusSession | null>('get_active_focus_session'),
  startFocusSession: (payload: {
    client_token?: string;
    mode: 'countdown' | 'stopwatch';
    planned_duration_sec: number;
    break_duration_sec: number;
    subject_id?: string | null;
    project_id?: string | null;
    task_id?: string | null;
    category: string;
    title: string;
  }) => invokeBackend<FocusSession>('start_focus_session', payload),
  pauseFocusSession: (id: string) => invokeBackend<FocusSession>('pause_focus_session', { id }),
  resumeFocusSession: (id: string) => invokeBackend<FocusSession>('resume_focus_session', { id }),
  completeFocusSession: (payload: {
    id: string;
    notes?: string;
    actual_duration_sec?: number;
    mark_task_completed?: boolean;
  }) =>
    invokeBackend<{ session: FocusSession; reward: RewardOutcome | null }>(
      'complete_focus_session',
      payload,
    ),
  abortFocusSession: (id: string, notes?: string) =>
    invokeBackend<FocusSession>('abort_focus_session', { id, notes }),
  listFocusSessions: (limit = 50) => invokeBackend<FocusSession[]>('list_focus_sessions', { limit }),
  logInterruption: (payload: {
    focus_session_id?: string | null;
    process_name?: string;
    reason: string;
    action_taken?: string;
    duration_sec?: number;
    notes?: string;
  }) => invokeBackend<InterruptionRecord>('log_interruption', payload),
  listInterruptions: (limit = 50) =>
    invokeBackend<InterruptionRecord[]>('list_interruptions', { limit }),

  // Process monitor & blocked apps
  listBlockedApps: () => invokeBackend<BlockedApp[]>('list_blocked_apps'),
  upsertBlockedApp: (payload: {
    id?: string;
    process_name: string;
    display_name?: string;
    category?: string;
    action_mode?: 'notify' | 'overlay' | 'prompt_close';
    is_enabled?: boolean;
    notes?: string;
  }) => invokeBackend<BlockedApp>('upsert_blocked_app', payload),
  deleteBlockedApp: (id: string) => invokeBackend<{ deleted: boolean }>('delete_blocked_app', { id }),
  scanProcesses: () => invokeBackend<ProcessMonitorSnapshot>('scan_processes'),
  closeDistractingApp: (process_name: string, focus_session_id?: string | null) =>
    invokeBackend<{ closed_count: number; process_name: string }>('close_distracting_app', {
      process_name,
      focus_session_id,
    }),
  listAppUsage: (date?: string) =>
    invokeBackend<AppUsageRecord[]>('list_app_usage', date ? { date } : {}),
  logAppUsage: (payload: {
    process_name: string;
    window_title?: string;
    category?: string;
    is_distracting?: boolean;
    duration_sec: number;
    recorded_date?: string;
  }) => invokeBackend<AppUsageRecord>('log_app_usage', payload),

  // Tasks & Routines
  listTasks: (params?: { date?: string; start_date?: string; end_date?: string; project_id?: string }) =>
    invokeBackend<TaskItem[]>('list_tasks', params ?? {}),
  createTask: (payload: Record<string, unknown>) => invokeBackend<TaskItem>('create_task', payload),
  updateTask: (payload: Record<string, unknown>) =>
    invokeBackend<{ task?: TaskItem; reward?: RewardOutcome | null }>('update_task', payload),
  deleteTask: (id: string) => invokeBackend<{ deleted: boolean }>('delete_task', { id }),
  rescheduleMissedTasks: (payload: { from_date: string; to_date: string; task_ids?: string[] }) =>
    invokeBackend<{ moved_count: number; from_date: string; to_date: string }>(
      'reschedule_missed_tasks',
      payload,
    ),
  listRoutines: () => invokeBackend<Routine[]>('list_routines'),
  createRoutine: (payload: { name: string; description?: string; days_of_week?: number[] }) =>
    invokeBackend<Routine>('create_routine', payload),
  deleteRoutine: (id: string) => invokeBackend<{ deleted: boolean }>('delete_routine', { id }),
  addRoutineTask: (payload: Record<string, unknown>) =>
    invokeBackend<Record<string, unknown>>('add_routine_task', payload),
  deleteRoutineTask: (id: string) =>
    invokeBackend<{ deleted: boolean }>('delete_routine_task', { id }),
  applyRoutineToDate: (routine_id: string, date: string) =>
    invokeBackend<{ created_count: number; date: string }>('apply_routine_to_date', {
      routine_id,
      date,
    }),

  // Hourly Journal & Reflection
  listJournalEntries: (date?: string) =>
    invokeBackend<JournalEntry[]>('list_journal_entries', date ? { date } : {}),
  searchJournalEntries: (params: { query?: string; category?: string | null; source?: string | null }) =>
    invokeBackend<JournalEntry[]>('search_journal_entries', params as Record<string, unknown>),
  getJournalCalendar: (month: string) =>
    invokeBackend<JournalCalendarDay[]>('get_journal_calendar', { month }),
  createJournalEntry: (payload: Record<string, unknown>) =>
    invokeBackend<{ entry?: JournalEntry; reward?: RewardOutcome | null }>(
      'create_journal_entry',
      payload,
    ),
  updateJournalEntry: (payload: Record<string, unknown>) =>
    invokeBackend<JournalEntry>('update_journal_entry', payload),
  deleteJournalEntry: (id: string) =>
    invokeBackend<{ deleted: boolean }>('delete_journal_entry', { id }),
  mergeJournalEntries: (first_id: string, second_id: string, title?: string) =>
    invokeBackend<JournalEntry>('merge_journal_entries', { first_id, second_id, title }),
  splitJournalEntry: (id: string, split_time: string, second_title?: string) =>
    invokeBackend<{ first_id: string; second_id: string }>('split_journal_entry', {
      id,
      split_time,
      second_title,
    }),
  getDailyReflection: (date?: string) =>
    invokeBackend<DailyReflection | null>('get_daily_reflection', date ? { date } : {}),
  saveDailyReflection: (payload: Record<string, unknown>) =>
    invokeBackend<{ reflection?: DailyReflection; reward?: RewardOutcome | null }>(
      'save_daily_reflection',
      payload,
    ),

  // Projects
  listProjects: () => invokeBackend<Project[]>('list_projects'),
  createProject: (payload: Record<string, unknown>) =>
    invokeBackend<Project>('create_project', payload),
  updateProject: (payload: Record<string, unknown>) =>
    invokeBackend<Project>('update_project', payload),
  deleteProject: (id: string) => invokeBackend<{ deleted: boolean }>('delete_project', { id }),
  createMilestone: (payload: { project_id: string; title: string; description?: string; due_date?: string | null }) =>
    invokeBackend<Record<string, unknown>>('create_milestone', payload),
  toggleMilestone: (id: string) =>
    invokeBackend<{ reward?: RewardOutcome | null }>('toggle_milestone', { id }),
  deleteMilestone: (id: string) => invokeBackend<{ deleted: boolean }>('delete_milestone', { id }),

  // Coding activity
  getCodingSummary: () => invokeBackend<CodingSummary>('get_coding_summary'),
  addManualCodingActivity: (payload: Record<string, unknown>) =>
    invokeBackend<Record<string, unknown>>('add_manual_coding_activity', payload),
  deleteCodingActivity: (id: string) =>
    invokeBackend<{ deleted: boolean }>('delete_coding_activity', { id }),
  saveIntegrationConfig: (payload: Record<string, unknown>) =>
    invokeBackend<Record<string, unknown>>('save_integration_config', payload),
  syncCodingIntegration: (provider: 'hackatime' | 'wakatime' | 'github') =>
    invokeBackend<{ synced_rows: number; status: string }>('sync_coding_integration', { provider }),

  // Gamification
  getGamificationOverview: () =>
    invokeBackend<GamificationOverview>('get_gamification_overview'),
  claimQuest: (id: string) =>
    invokeBackend<{ claimed: boolean; reward: RewardOutcome }>('claim_quest', { id }),
  markAchievementsNotified: () => invokeBackend<{ ok: boolean }>('mark_achievements_notified'),

  // Analytics & Test Scores
  getAnalytics: (params: {
    days: number;
    subject_id?: string | null;
    project_id?: string | null;
    category?: string | null;
  }) => invokeBackend<AnalyticsData>('get_analytics', params as Record<string, unknown>),
  listTestScores: () => invokeBackend<TestScore[]>('list_test_scores'),
  createTestScore: (payload: {
    subject_id: string;
    title: string;
    score: number;
    max_score: number;
    test_date: string;
    notes?: string;
  }) => invokeBackend<{ id: string }>('create_test_score', payload),
  deleteTestScore: (id: string) => invokeBackend<{ deleted: boolean }>('delete_test_score', { id }),

  // Anusasanam AI
  saveAiCredential: (api_key: string) =>
    invokeBackend<{ configured: boolean; hint: string | null }>('save_ai_credential', { api_key }),
  clearAiCredential: () =>
    invokeBackend<{ configured: boolean; hint: string | null }>('clear_ai_credential'),
  listOllamaModels: () => invokeBackend<string[]>('list_ollama_models'),
  listAiConversations: () => invokeBackend<AiConversation[]>('list_ai_conversations'),
  getAiMessages: (conversation_id: string) =>
    invokeBackend<AiMessage[]>('get_ai_messages', { conversation_id }),
  deleteAiConversation: (id: string) =>
    invokeBackend<{ deleted: boolean }>('delete_ai_conversation', { id }),
  clearAllAiHistory: () => invokeBackend<{ cleared: boolean }>('clear_all_ai_history'),
  runAiFeature: (payload: {
    feature_type: AiFeatureType;
    prompt?: string;
    conversation_id?: string | null;
    provider?: string;
    available_start_minute?: number;
  }) => invokeBackend<{ conversation_id: string; message: AiMessage }>('run_ai_feature', payload),
  applyProposedPlan: (message_id: string, blocks?: ProposedPlanBlock[], target_date?: string) =>
    invokeBackend<{ created_count: number; target_date: string }>('apply_proposed_plan', {
      message_id,
      blocks,
      target_date,
    }),
  dismissProposedPlan: (message_id: string) =>
    invokeBackend<{ dismissed: boolean }>('dismiss_proposed_plan', { message_id }),

  // Backup, export, import & delete
  createBackup: () => invokeBackend<BackupEntry>('create_backup'),
  listBackups: () => invokeBackend<BackupEntry[]>('list_backups'),
  restoreBackup: (filename: string) =>
    invokeBackend<{ restored: boolean; filename: string }>('restore_backup', { filename }),
  exportData: (format: 'json' | 'csv', table = 'all') =>
    invokeBackend<{ filename: string; mime: string; content: string; row_count?: number }>(
      'export_data',
      { format, table },
    ),
  importData: (content: string) =>
    invokeBackend<{ imported_rows: number }>('import_data', { content }),
  deleteAllPersonalData: (confirmation: string) =>
    invokeBackend<{ deleted: boolean }>('delete_all_personal_data', { confirmation }),
};
