import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RegainEngine } from '../server/engine.ts';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'src-tauri/migrations');

describe('Anusasanam SQLite Engine (Phases 1–6 Backend Integrity)', () => {
  let tmpDir: string;
  let dbPath: string;
  let engine: RegainEngine;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anusasanam-test-'));
    dbPath = path.join(tmpDir, 'anusasanam.db');
    engine = new RegainEngine(dbPath, MIGRATIONS_DIR);
  });

  afterEach(() => {
    engine.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Phase 1: runs migrations cleanly with zero fabricated user statistics', async () => {
    const info = (await engine.invoke('get_runtime_info')) as { schema_version: number };
    expect(info.schema_version).toBe(2);

    const overview = (await engine.invoke('get_overview')) as {
      has_any_data: boolean;
      today_focus_seconds: number;
      today_planned_tasks: number;
      user: { xp_total: number; level: number; current_streak: number };
    };
    expect(overview.has_any_data).toBe(false);
    expect(overview.today_focus_seconds).toBe(0);
    expect(overview.today_planned_tasks).toBe(0);
    expect(overview.user.xp_total).toBe(0);
    expect(overview.user.level).toBe(1);
    expect(overview.user.current_streak).toBe(0);

    // Settings persistence roundtrip
    await engine.invoke('update_settings', {
      entries: { 'appearance.theme': 'light', 'appearance.accent': 'emerald', 'focus.defaultDurationMin': 50 },
    });
    const settings = (await engine.invoke('get_settings')) as Record<string, unknown>;
    expect(settings['appearance.theme']).toBe('light');
    expect(settings['appearance.accent']).toBe('emerald');
    expect(settings['focus.defaultDurationMin']).toBe(50);

    // Re-opening the same database is idempotent
    engine.close();
    engine = new RegainEngine(dbPath, MIGRATIONS_DIR);
    const settingsAfter = (await engine.invoke('get_settings')) as Record<string, unknown>;
    expect(settingsAfter['focus.defaultDurationMin']).toBe(50);
  });

  it('Phase 2: focus session lifecycle, idempotent client_token, auto-journal, and idle XP guard', async () => {
    const s1 = (await engine.invoke('start_focus_session', {
      client_token: 'tok-abc-123',
      mode: 'countdown',
      planned_duration_sec: 1500,
      title: 'Electrostatics PYQs',
      category: 'JEE Study',
      subject_id: 'subj-physics',
    })) as { id: string; status: string };

    // Duplicate token returns same session instead of creating a duplicate
    const s1Dup = (await engine.invoke('start_focus_session', {
      client_token: 'tok-abc-123',
      mode: 'countdown',
      planned_duration_sec: 1500,
      title: 'Electrostatics PYQs',
    })) as { id: string };
    expect(s1Dup.id).toBe(s1.id);

    // Starting a second concurrent session fails cleanly
    await expect(
      engine.invoke('start_focus_session', { mode: 'stopwatch', title: 'Another' }),
    ).rejects.toThrow(/already in progress/i);

    // Pause and resume
    const paused = (await engine.invoke('pause_focus_session', { id: s1.id })) as { status: string };
    expect(paused.status).toBe('paused');
    const resumed = (await engine.invoke('resume_focus_session', { id: s1.id })) as { status: string };
    expect(resumed.status).toBe('running');

    // Complete with 25 minutes -> earns 20 XP + First Signal achievement (25 XP) = 45 XP
    const done = (await engine.invoke('complete_focus_session', {
      id: s1.id,
      actual_duration_sec: 1500,
      notes: 'Solved 18 problems',
    })) as { session: { status: string; xp_awarded: number }; reward: { xp_awarded: number; unlocked_achievements: { id: string }[] } };
    expect(done.session.status).toBe('completed');
    expect(done.session.xp_awarded).toBe(20);
    expect(done.reward.unlocked_achievements.some((a) => a.id === 'ach-first-focus')).toBe(true);

    // Completing again awards NO duplicate XP
    const doneAgain = (await engine.invoke('complete_focus_session', { id: s1.id })) as { reward: unknown };
    expect(doneAgain.reward).toBeNull();

    // Auto-journal entry created with source='auto_focus'
    const entries = (await engine.invoke('list_journal_entries')) as { source: string; title: string }[];
    expect(entries.length).toBe(1);
    expect(entries[0].source).toBe('auto_focus');
    expect(entries[0].title).toBe('Electrostatics PYQs');

    // Very short (2 min) session does NOT award idle/trivial XP
    const shortSess = (await engine.invoke('start_focus_session', {
      mode: 'stopwatch',
      title: 'Quick check',
    })) as { id: string };
    const shortDone = (await engine.invoke('complete_focus_session', {
      id: shortSess.id,
      actual_duration_sec: 120,
    })) as { session: { xp_awarded: number } };
    expect(shortDone.session.xp_awarded).toBe(0);
  });

  it('Phase 2: routine templates, tasks, rescheduling, and journal split/merge', async () => {
    const routine = (await engine.invoke('create_routine', {
      name: 'Weekday JEE Block',
      days_of_week: [1, 2, 3, 4, 5],
    })) as { id: string };
    await engine.invoke('add_routine_task', {
      routine_id: routine.id,
      title: 'Calculus Drills',
      category: 'JEE Study',
      subject_id: 'subj-mathematics',
      start_minute: 360,
      end_minute: 450,
      priority: 'high',
    });

    const applied1 = (await engine.invoke('apply_routine_to_date', {
      routine_id: routine.id,
      date: '2026-12-06',
    })) as { created_count: number };
    expect(applied1.created_count).toBe(1);

    // Applying again does not duplicate routine tasks
    const applied2 = (await engine.invoke('apply_routine_to_date', {
      routine_id: routine.id,
      date: '2026-12-06',
    })) as { created_count: number };
    expect(applied2.created_count).toBe(0);

    // Reschedule unfinished task to next day
    const moved = (await engine.invoke('reschedule_missed_tasks', {
      from_date: '2026-12-06',
      to_date: '2026-12-07',
    })) as { moved_count: number };
    expect(moved.moved_count).toBe(1);

    // Journal create -> split -> merge roundtrip
    const created = (await engine.invoke('create_journal_entry', {
      entry_date: '2026-12-06',
      start_time: '09:00',
      end_time: '11:00',
      title: 'Deep Study',
      category: 'JEE Study',
      tags: ['physics', 'optics'],
    })) as { entry: { id: string } };

    const split = (await engine.invoke('split_journal_entry', {
      id: created.entry.id,
      split_time: '10:00',
      second_title: 'Optics Problems',
    })) as { first_id: string; second_id: string };
    const afterSplit = (await engine.invoke('list_journal_entries', { date: '2026-12-06' })) as { start_time: string; end_time: string }[];
    expect(afterSplit.length).toBe(2);
    expect(afterSplit[0].end_time).toBe('10:00');
    expect(afterSplit[1].start_time).toBe('10:00');

    const merged = (await engine.invoke('merge_journal_entries', {
      first_id: split.first_id,
      second_id: split.second_id,
    })) as { start_time: string; end_time: string };
    expect(merged.start_time).toBe('09:00');
    expect(merged.end_time).toBe('11:00');
  });

  it('Phase 3: protects system processes, manages projects/milestones idempotently, and coding activity', async () => {
    await expect(
      engine.invoke('upsert_blocked_app', { process_name: 'explorer.exe', display_name: 'Explorer' }),
    ).rejects.toThrow(/protected system process/i);
    await expect(
      engine.invoke('upsert_blocked_app', { process_name: 'lsass.exe' }),
    ).rejects.toThrow(/protected system process/i);

    await engine.invoke('upsert_blocked_app', {
      process_name: 'discord.exe',
      display_name: 'Discord',
      action_mode: 'overlay',
    });
    const scan = (await engine.invoke('scan_processes')) as { mode: string; can_terminate: boolean };
    expect(scan.mode).toBe('preview_bridge');
    expect(scan.can_terminate).toBe(false);

    // Project & milestone idempotent XP
    const proj = (await engine.invoke('create_project', {
      name: 'Anusasanam Desktop',
      category: 'Personal Software Projects',
    })) as { id: string };
    const ms = (await engine.invoke('create_milestone', {
      project_id: proj.id,
      title: 'Finish SQLite migrations',
    })) as { id: string };

    await engine.invoke('toggle_milestone', { id: ms.id });
    const xpAfterFirst = ((await engine.invoke('get_user')) as { xp_total: number }).xp_total;
    expect(xpAfterFirst).toBeGreaterThanOrEqual(75);

    // Uncheck and re-check must NOT grant duplicate milestone XP
    await engine.invoke('toggle_milestone', { id: ms.id });
    await engine.invoke('toggle_milestone', { id: ms.id });
    const xpAfterToggle = ((await engine.invoke('get_user')) as { xp_total: number }).xp_total;
    expect(xpAfterToggle).toBe(xpAfterFirst);

    // Manual coding entry + honest error on unconfigured sync
    await engine.invoke('add_manual_coding_activity', {
      project_name: 'Anusasanam',
      project_id: proj.id,
      language: 'TypeScript',
      duration_sec: 5400,
      commits_count: 3,
    });
    const coding = (await engine.invoke('get_coding_summary')) as { total_seconds: number; total_commits: number };
    expect(coding.total_seconds).toBe(5400);
    expect(coding.total_commits).toBe(3);

    await expect(engine.invoke('sync_coding_integration', { provider: 'wakatime' })).rejects.toThrow(/API key/i);
  });

  it('Phase 4 & 5: enforces AI privacy rules, excludes private journal entries, and requires approval for Tomorrow Plan', async () => {
    await engine.invoke('create_journal_entry', {
      start_time: '14:00',
      end_time: '15:00',
      title: 'Private personal note',
      exclude_from_ai: true,
    });

    // External OpenAI blocked without explicit consent
    await expect(
      engine.invoke('run_ai_feature', { feature_type: 'daily_review', provider: 'openai' }),
    ).rejects.toThrow(/consent/i);

    // Offline summary works and reports 1 excluded entry
    const res = (await engine.invoke('run_ai_feature', {
      feature_type: 'tomorrow_planner',
      provider: 'offline',
    })) as {
      message: {
        id: string;
        context_summary: { excluded_journal_count: number; is_offline_deterministic: boolean };
        proposed_plan: { target_date: string; blocks: unknown[] };
        plan_status: string;
      };
    };
    expect(res.message.context_summary.excluded_journal_count).toBe(1);
    expect(res.message.context_summary.is_offline_deterministic).toBe(true);
    expect(res.message.plan_status).toBe('pending');
    expect(res.message.proposed_plan.blocks.length).toBeGreaterThan(0);

    // Tasks are NOT yet inserted until approved
    const beforeTasks = (await engine.invoke('list_tasks', {
      date: res.message.proposed_plan.target_date,
    })) as unknown[];
    expect(beforeTasks.length).toBe(0);

    // Approve & apply plan
    const applied = (await engine.invoke('apply_proposed_plan', {
      message_id: res.message.id,
    })) as { created_count: number };
    expect(applied.created_count).toBe(res.message.proposed_plan.blocks.length);

    // Disabling AI blocks calls
    await engine.invoke('update_settings', { entries: { 'ai.enabled': false } });
    await expect(
      engine.invoke('run_ai_feature', { feature_type: 'daily_review' }),
    ).rejects.toThrow(/disabled/i);

    // Negative XP is forbidden by DB CHECK constraint
    expect(() =>
      engine.db
        .prepare(
          "INSERT INTO xp_transactions (id, user_id, idempotency_key, source_type, amount, reason, created_at) VALUES ('x','local-user','neg','task_completed',-10,'bad','2026-01-01T00:00:00.000Z')",
        )
        .run(),
    ).toThrow();
  });

  it('Phase 6: backup, restore, JSON/CSV export, and confirmed personal data wipe', async () => {
    await engine.invoke('create_task', { title: 'Keep via backup', scheduled_date: '2026-12-06' });
    const backup = (await engine.invoke('create_backup')) as { filename: string; size_bytes: number };
    expect(backup.size_bytes).toBeGreaterThan(0);

    const exportedJson = (await engine.invoke('export_data', { format: 'json' })) as { content: string };
    expect(JSON.parse(exportedJson.content).app).toBe('Anusasanam');

    const exportedCsv = (await engine.invoke('export_data', { format: 'csv', table: 'tasks' })) as { content: string };
    expect(exportedCsv.content).toContain('Keep via backup');

    // Wrong confirmation string rejected
    await expect(
      engine.invoke('delete_all_personal_data', { confirmation: 'wrong' }),
    ).rejects.toThrow(/DELETE ANUSASANAM DATA/);

    // Wipe confirmed
    await engine.invoke('delete_all_personal_data', { confirmation: 'DELETE ANUSASANAM DATA' });
    expect(((await engine.invoke('list_tasks')) as unknown[]).length).toBe(0);

    // Restore brings back task
    await engine.invoke('restore_backup', { filename: backup.filename });
    const restoredTasks = (await engine.invoke('list_tasks')) as { title: string }[];
    expect(restoredTasks.some((t) => t.title === 'Keep via backup')).toBe(true);
  });
});
