-- Anusasanam Migration 002: Structural Defaults (ZERO fabricated user statistics)
-- Seeds only the single empty local profile, default preferences, core academic subjects,
-- disconnected integration metadata, and the static achievement catalog.

INSERT OR IGNORE INTO users (
  id, display_name, timezone, exam_target, daily_focus_goal_min, daily_study_goal_min,
  xp_total, level, current_streak, longest_streak, weekly_rest_allowance, created_at, updated_at
) VALUES (
  'local-user', 'Student', 'UTC', '', 240, 180,
  0, 1, 0, 0, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);

-- Default structural academic subjects (user can customize or add more)
INSERT OR IGNORE INTO subjects (id, name, code, color, target_hours_week, is_academic, sort_order, created_at) VALUES
  ('subj-physics', 'Physics', 'PHY', '#2DD4BF', 10, 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('subj-chemistry', 'Chemistry', 'CHE', '#60A5FA', 10, 1, 2, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('subj-mathematics', 'Mathematics', 'MAT', '#A78BFA', 12, 1, 3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('subj-cs', 'Computer Science', 'CS', '#34D399', 6, 1, 4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- Disconnected coding integration configs
INSERT OR IGNORE INTO integration_configs (provider, is_enabled, base_url, username, last_status, updated_at) VALUES
  ('hackatime', 0, 'https://hackatime.hackclub.com/api/v1', '', 'disconnected', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('wakatime', 0, 'https://wakatime.com/api/v1', '', 'disconnected', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('github', 0, 'https://api.github.com', '', 'disconnected', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- Default Settings (JSON encoded)
INSERT OR IGNORE INTO settings (key, value, category, updated_at) VALUES
  ('appearance.theme', '"dark"', 'appearance', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('appearance.accent', '"mint"', 'appearance', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('appearance.reducedMotion', 'false', 'appearance', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('appearance.compactDensity', 'false', 'appearance', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('appearance.sidebarCollapsed', 'false', 'appearance', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('appearance.showRightPanel', 'true', 'appearance', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('focus.defaultMode', '"countdown"', 'focus', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('focus.defaultDurationMin', '45', 'focus', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('focus.defaultBreakMin', '10', 'focus', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('focus.autoLogJournal', 'true', 'focus', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('focus.minMinutesForXp', '10', 'focus', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('focus.soundOnComplete', 'true', 'focus', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('monitoring.enabled', 'true', 'monitoring', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('monitoring.pollIntervalSec', '5', 'monitoring', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('monitoring.onlyDuringFocus', 'true', 'monitoring', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('monitoring.showOverlay', 'true', 'monitoring', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('notifications.enabled', 'true', 'notifications', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('notifications.hourlyJournalReminder', 'false', 'notifications', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('notifications.reminderStartHour', '8', 'notifications', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('notifications.reminderEndHour', '22', 'notifications', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('routine.dayStartHour', '6', 'routine', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('routine.dayEndHour', '23', 'routine', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('routine.slotMinutes', '30', 'routine', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('gamification.xpFocusSession', '20', 'gamification', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('gamification.xpDailyJournal', '15', 'gamification', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('gamification.xpDailyReflection', '15', 'gamification', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('gamification.xpDailyMission', '30', 'gamification', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('gamification.xpWeeklyRoutine', '100', 'gamification', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('gamification.xpProjectMilestone', '75', 'gamification', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('gamification.xpTaskCompleted', '10', 'gamification', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.enabled', 'true', 'ai', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.provider', '"offline"', 'ai', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.openaiModel', '"gpt-4.1-mini"', 'ai', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.openaiBaseUrl', '"https://api.openai.com/v1"', 'ai', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.ollamaBaseUrl', '"http://127.0.0.1:11434"', 'ai', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.ollamaModel', '"llama3.2"', 'ai', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.externalConsent', 'false', 'ai', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.scope.focus', 'true', 'privacy', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.scope.routines', 'true', 'privacy', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.scope.journal', 'true', 'privacy', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.scope.subjects', 'true', 'privacy', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.scope.coding', 'true', 'privacy', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.scope.interruptions', 'true', 'privacy', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.scope.tasks', 'true', 'privacy', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('ai.scope.testScores', 'true', 'privacy', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

-- Static Achievement Catalog
INSERT OR IGNORE INTO achievements (id, code, title, description, category, icon, tier, xp_reward, condition_type, condition_target, sort_order) VALUES
  ('ach-first-focus', 'FIRST_FOCUS', 'First Signal', 'Complete your first recorded focus session.', 'focus', 'target', 'bronze', 25, 'focus_sessions_count', 1, 1),
  ('ach-focus-10', 'FOCUS_10', 'Deep Cadence', 'Complete 10 focus sessions without cancelling.', 'focus', 'flame', 'silver', 60, 'focus_sessions_count', 10, 2),
  ('ach-focus-50', 'FOCUS_50', 'Quiet Discipline', 'Complete 50 completed focus sessions.', 'focus', 'shield', 'gold', 150, 'focus_sessions_count', 50, 3),
  ('ach-focus-10h', 'FOCUS_10H', 'Ten Solid Hours', 'Accumulate 10 total hours of verified focus time.', 'focus', 'clock', 'bronze', 50, 'focus_total_hours', 10, 4),
  ('ach-focus-100h', 'FOCUS_100H', 'Centurion of Focus', 'Accumulate 100 total hours of verified focus time.', 'focus', 'crown', 'platinum', 300, 'focus_total_hours', 100, 5),
  ('ach-journal-1', 'JOURNAL_1', 'First Logbook Entry', 'Record your first hourly journal activity block.', 'journal', 'book-open', 'bronze', 20, 'journal_entries_count', 1, 6),
  ('ach-journal-25', 'JOURNAL_25', 'Time Cartographer', 'Record 25 hourly journal entries.', 'journal', 'compass', 'silver', 75, 'journal_entries_count', 25, 7),
  ('ach-reflect-1', 'REFLECT_1', 'Honest Mirror', 'Complete your first end-of-day reflection.', 'journal', 'sparkles', 'bronze', 25, 'reflections_count', 1, 8),
  ('ach-reflect-7', 'REFLECT_7', 'Reflective Week', 'Complete 7 end-of-day reflections.', 'journal', 'moon', 'silver', 90, 'reflections_count', 7, 9),
  ('ach-routine-5', 'TASKS_5', 'Plan Executed', 'Complete 5 scheduled routine tasks.', 'routine', 'check-circle', 'bronze', 30, 'tasks_completed_count', 5, 10),
  ('ach-routine-50', 'TASKS_50', 'Reliable Architect', 'Complete 50 scheduled routine tasks.', 'routine', 'layers', 'gold', 140, 'tasks_completed_count', 50, 11),
  ('ach-streak-3', 'STREAK_3', 'Three-Day Momentum', 'Sustain a 3-day consistency streak (rest days honored).', 'streak', 'zap', 'bronze', 40, 'longest_streak', 3, 12),
  ('ach-streak-7', 'STREAK_7', 'Full Rotation', 'Sustain a 7-day consistency streak.', 'streak', 'calendar', 'silver', 100, 'longest_streak', 7, 13),
  ('ach-streak-30', 'STREAK_30', 'Steady Orbit', 'Sustain a 30-day consistency streak.', 'streak', 'orbit', 'platinum', 350, 'longest_streak', 30, 14),
  ('ach-project-1', 'PROJECT_MILESTONE_1', 'Milestone Reached', 'Complete your first personal project milestone.', 'projects', 'flag', 'bronze', 40, 'milestones_completed_count', 1, 15),
  ('ach-coding-5h', 'CODING_5H', 'Builder in Motion', 'Log or sync 5 total hours of coding activity.', 'coding', 'code-2', 'silver', 65, 'coding_total_hours', 5, 16),
  ('ach-rest-day', 'REST_DAY_1', 'Sustainable Pace', 'Take an intentional recovery / rest day without guilt.', 'balance', 'heart', 'bronze', 25, 'rest_days_count', 1, 17);
