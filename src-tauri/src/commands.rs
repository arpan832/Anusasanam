//! Tauri 2 IPC command handlers.
//! Keeps all SQLite queries, OS credential handling, process monitoring, coding sync,
//! and AI provider requests safely inside the Rust backend process.

use crate::ai::{self, AiRequest};
use crate::credentials;
use crate::db::{now_utc_iso, today_utc_date};
use crate::error::{AppResult, RegainError};
use crate::gamification;
use crate::integrations;
use crate::models::{BackupEntry, BlockedAppRule, ProcessMonitorSnapshot, RuntimeInfo};
use crate::monitor::is_protected_process;
use crate::AppState;
use chrono::{Datelike, Duration, NaiveDate, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};
use tauri::State;
use uuid::Uuid;

fn lock_db<'a>(state: &'a State<'_, AppState>) -> AppResult<std::sync::MutexGuard<'a, crate::db::Database>> {
    state
        .db
        .lock()
        .map_err(|_| RegainError::Lock("Database mutex poisoned".into()))
}

fn str_field(v: &Value, key: &str, default: &str) -> String {
    v.get(key)
        .and_then(|x| x.as_str())
        .map(|s| s.to_string())
        .unwrap_or_else(|| default.to_string())
}

fn opt_str_field(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(|x| x.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn i64_field(v: &Value, key: &str, default: i64) -> i64 {
    v.get(key).and_then(|x| x.as_i64()).unwrap_or(default)
}

fn opt_i64_field(v: &Value, key: &str) -> Option<i64> {
    v.get(key).and_then(|x| x.as_i64())
}

fn bool_field(v: &Value, key: &str, default: bool) -> bool {
    v.get(key).and_then(|x| x.as_bool()).unwrap_or(default)
}

fn mins_to_hhmm(m: i64) -> String {
    let clamped = m.clamp(0, 1440);
    format!("{:02}:{:02}", clamped / 60, clamped % 60)
}

fn hhmm_to_mins(s: &str) -> Option<i64> {
    let mut parts = s.trim().split(':');
    let h: i64 = parts.next()?.parse().ok()?;
    let m: i64 = parts.next()?.parse().ok()?;
    if !(0..=24).contains(&h) || !(0..60).contains(&m) || (h == 24 && m > 0) {
        return None;
    }
    Some(h * 60 + m)
}

fn read_settings_map(conn: &Connection) -> AppResult<Map<String, Value>> {
    let mut stmt = conn.prepare("SELECT key, value FROM settings ORDER BY key ASC")?;
    let mut map = Map::new();
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    for row in rows {
        let (k, raw) = row?;
        let parsed = serde_json::from_str::<Value>(&raw).unwrap_or(Value::String(raw));
        map.insert(k, parsed);
    }
    Ok(map)
}

fn read_user_json(conn: &Connection) -> AppResult<Value> {
    conn.query_row(
        "SELECT id, display_name, email, timezone, exam_target, daily_focus_goal_min, daily_study_goal_min,
                xp_total, level, current_streak, longest_streak, last_active_date, weekly_rest_allowance,
                created_at, updated_at
         FROM users WHERE id = 'local-user'",
        [],
        |r| {
            let xp: i64 = r.get(7)?;
            let lvl = gamification::compute_level(xp);
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "display_name": r.get::<_, String>(1)?,
                "email": r.get::<_, Option<String>>(2)?,
                "timezone": r.get::<_, String>(3)?,
                "exam_target": r.get::<_, Option<String>>(4)?,
                "daily_focus_goal_min": r.get::<_, i64>(5)?,
                "daily_study_goal_min": r.get::<_, i64>(6)?,
                "xp_total": xp,
                "level": lvl.level,
                "level_xp_start": lvl.level_xp_start,
                "level_xp_next": lvl.level_xp_next,
                "level_progress_pct": lvl.level_progress_pct,
                "current_streak": r.get::<_, i64>(9)?,
                "longest_streak": r.get::<_, i64>(10)?,
                "last_active_date": r.get::<_, Option<String>>(11)?,
                "weekly_rest_allowance": r.get::<_, i64>(12)?,
                "created_at": r.get::<_, String>(13)?,
                "updated_at": r.get::<_, String>(14)?,
            }))
        },
    )
    .map_err(RegainError::from)
}

fn refresh_daily_stats(conn: &Connection, date: &str) -> AppResult<()> {
    let focus_sec: i64 = conn.query_row(
        "SELECT COALESCE(SUM(actual_duration_sec), 0) FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) = ?1",
        params![date],
        |r| r.get(0),
    )?;
    let planned_tasks: i64 = conn.query_row(
        "SELECT COUNT(*) FROM tasks WHERE scheduled_date = ?1 AND status != 'rest'",
        params![date],
        |r| r.get(0),
    )?;
    let completed_tasks: i64 = conn.query_row(
        "SELECT COUNT(*) FROM tasks WHERE scheduled_date = ?1 AND status = 'completed'",
        params![date],
        |r| r.get(0),
    )?;
    let missed_tasks: i64 = conn.query_row(
        "SELECT COUNT(*) FROM tasks WHERE scheduled_date = ?1 AND status = 'missed'",
        params![date],
        |r| r.get(0),
    )?;
    let (journal_min, journal_cnt): (i64, i64) = conn.query_row(
        "SELECT COALESCE(SUM(end_minute - start_minute), 0), COUNT(*) FROM journal_entries WHERE entry_date = ?1",
        params![date],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let coding_sec: i64 = conn.query_row(
        "SELECT COALESCE(SUM(duration_sec), 0) FROM coding_activity WHERE activity_date = ?1",
        params![date],
        |r| r.get(0),
    )?;
    let interruptions: i64 = conn.query_row(
        "SELECT COUNT(*) FROM interruptions WHERE substr(occurred_at, 1, 10) = ?1",
        params![date],
        |r| r.get(0),
    )?;
    let xp_earned: i64 = conn.query_row(
        "SELECT COALESCE(SUM(amount), 0) FROM xp_transactions WHERE substr(created_at, 1, 10) = ?1",
        params![date],
        |r| r.get(0),
    )?;
    let is_rest: i64 = conn
        .query_row(
            "SELECT COALESCE(is_rest_day, 0) FROM daily_reflections WHERE reflection_date = ?1",
            params![date],
            |r| r.get(0),
        )
        .unwrap_or(0);

    conn.execute(
        "INSERT INTO daily_statistics
            (stat_date, focus_seconds, planned_tasks, completed_tasks, missed_tasks,
             journal_minutes, journal_count, coding_seconds, interruptions_count, xp_earned, is_rest_day, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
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
            updated_at = excluded.updated_at",
        params![
            date, focus_sec, planned_tasks, completed_tasks, missed_tasks,
            journal_min, journal_cnt, coding_sec, interruptions, xp_earned, is_rest, now_utc_iso()
        ],
    )?;
    Ok(())
}

fn read_focus_session_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>(0)?,
        "client_token": r.get::<_, Option<String>>(1)?,
        "mode": r.get::<_, String>(2)?,
        "status": r.get::<_, String>(3)?,
        "planned_duration_sec": r.get::<_, i64>(4)?,
        "break_duration_sec": r.get::<_, i64>(5)?,
        "actual_duration_sec": r.get::<_, i64>(6)?,
        "pause_duration_sec": r.get::<_, i64>(7)?,
        "break_taken_sec": r.get::<_, i64>(8)?,
        "subject_id": r.get::<_, Option<String>>(9)?,
        "project_id": r.get::<_, Option<String>>(10)?,
        "task_id": r.get::<_, Option<String>>(11)?,
        "category": r.get::<_, String>(12)?,
        "title": r.get::<_, String>(13)?,
        "notes": r.get::<_, String>(14)?,
        "started_at": r.get::<_, String>(15)?,
        "paused_at": r.get::<_, Option<String>>(16)?,
        "ended_at": r.get::<_, Option<String>>(17)?,
        "xp_awarded": r.get::<_, i64>(18)?,
        "created_at": r.get::<_, String>(19)?,
        "updated_at": r.get::<_, String>(20)?,
        "subject_name": r.get::<_, Option<String>>(21)?,
        "project_name": r.get::<_, Option<String>>(22)?,
        "interruptions_count": r.get::<_, i64>(23)?,
    }))
}

const FOCUS_SELECT: &str = "
    SELECT fs.id, fs.client_token, fs.mode, fs.status, fs.planned_duration_sec, fs.break_duration_sec,
           fs.actual_duration_sec, fs.pause_duration_sec, fs.break_taken_sec, fs.subject_id,
           fs.project_id, fs.task_id, fs.category, fs.title, fs.notes, fs.started_at, fs.paused_at,
           fs.ended_at, fs.xp_awarded, fs.created_at, fs.updated_at,
           s.name, p.name,
           (SELECT COUNT(*) FROM interruptions i WHERE i.focus_session_id = fs.id)
    FROM focus_sessions fs
    LEFT JOIN subjects s ON s.id = fs.subject_id
    LEFT JOIN projects p ON p.id = fs.project_id
";

// ---------------- Runtime & Settings ----------------

#[tauri::command]
pub fn get_runtime_info(state: State<'_, AppState>) -> AppResult<RuntimeInfo> {
    let db = lock_db(&state)?;
    let size = std::fs::metadata(&db.path).map(|m| m.len()).unwrap_or(0);
    Ok(RuntimeInfo {
        runtime: "tauri".to_string(),
        platform: std::env::consts::OS.to_string(),
        db_path: db.path.to_string_lossy().to_string(),
        db_size_bytes: size,
        schema_version: db.schema_version()?,
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        openai_credential: credentials::get_status("openai_api_key"),
    })
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> AppResult<Value> {
    let db = lock_db(&state)?;
    Ok(Value::Object(read_settings_map(&db.conn)?))
}

#[tauri::command]
pub fn update_settings(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let entries = payload
        .get("entries")
        .and_then(|v| v.as_object())
        .or_else(|| payload.as_object())
        .ok_or_else(|| RegainError::Validation("Expected settings object".into()))?;
    let now = now_utc_iso();
    for (k, v) in entries {
        let cat = k.split('.').next().unwrap_or("general");
        let serialized = serde_json::to_string(v)?;
        db.conn.execute(
            "INSERT INTO settings (key, value, category, updated_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, category = excluded.category, updated_at = excluded.updated_at",
            params![k, serialized, cat, now],
        )?;
    }
    Ok(Value::Object(read_settings_map(&db.conn)?))
}

#[tauri::command]
pub fn get_user(state: State<'_, AppState>) -> AppResult<Value> {
    let db = lock_db(&state)?;
    read_user_json(&db.conn)
}

#[tauri::command]
pub fn update_user(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let display_name = opt_str_field(&payload, "display_name");
    let exam_target = payload.get("exam_target").and_then(|v| v.as_str()).map(String::from);
    let timezone = opt_str_field(&payload, "timezone");
    let focus_goal = opt_i64_field(&payload, "daily_focus_goal_min").map(|v| v.clamp(15, 960));
    let study_goal = opt_i64_field(&payload, "daily_study_goal_min").map(|v| v.clamp(0, 960));
    let rest_allow = opt_i64_field(&payload, "weekly_rest_allowance").map(|v| v.clamp(0, 3));

    db.conn.execute(
        "UPDATE users SET
            display_name = COALESCE(?1, display_name),
            exam_target = COALESCE(?2, exam_target),
            timezone = COALESCE(?3, timezone),
            daily_focus_goal_min = COALESCE(?4, daily_focus_goal_min),
            daily_study_goal_min = COALESCE(?5, daily_study_goal_min),
            weekly_rest_allowance = COALESCE(?6, weekly_rest_allowance),
            updated_at = ?7
         WHERE id = 'local-user'",
        params![display_name, exam_target, timezone, focus_goal, study_goal, rest_allow, now_utc_iso()],
    )?;
    read_user_json(&db.conn)
}

// ---------------- Subjects ----------------

#[tauri::command]
pub fn list_subjects(state: State<'_, AppState>) -> AppResult<Vec<Value>> {
    let db = lock_db(&state)?;
    let mut stmt = db.conn.prepare(
        "SELECT id, name, code, color, target_hours_week, is_academic, sort_order, created_at
         FROM subjects ORDER BY sort_order ASC, name ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(json!({
            "id": r.get::<_, String>(0)?,
            "name": r.get::<_, String>(1)?,
            "code": r.get::<_, String>(2)?,
            "color": r.get::<_, String>(3)?,
            "target_hours_week": r.get::<_, f64>(4)?,
            "is_academic": r.get::<_, i64>(5)?,
            "sort_order": r.get::<_, i64>(6)?,
            "created_at": r.get::<_, String>(7)?,
        }))
    })?;
    Ok(rows.collect::<Result<Vec<_>, _>>()?)
}

#[tauri::command]
pub fn create_subject(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let name = str_field(&payload, "name", "").trim().to_string();
    if name.is_empty() {
        return Err(RegainError::Validation("Subject name is required".into()));
    }
    let code = opt_str_field(&payload, "code")
        .unwrap_or_else(|| name.chars().take(3).collect::<String>().to_uppercase());
    let color = str_field(&payload, "color", "#2DD4BF");
    let target = payload.get("target_hours_week").and_then(|v| v.as_f64()).unwrap_or(6.0).clamp(0.0, 80.0);
    let id = format!("subj-{}", Uuid::new_v4());
    let now = now_utc_iso();
    db.conn.execute(
        "INSERT INTO subjects (id, name, code, color, target_hours_week, is_academic, sort_order, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 1, 50, ?6)",
        params![id, name, code, color, target, now],
    )?;
    Ok(json!({
        "id": id, "name": name, "code": code, "color": color,
        "target_hours_week": target, "is_academic": 1, "sort_order": 50, "created_at": now
    }))
}

#[tauri::command]
pub fn delete_subject(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = str_field(&payload, "id", "");
    db.conn.execute("DELETE FROM subjects WHERE id = ?1", params![id])?;
    Ok(json!({ "deleted": true }))
}

// ---------------- Overview ----------------

#[tauri::command]
pub fn get_overview(state: State<'_, AppState>, payload: Option<Value>) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let p = payload.unwrap_or_else(|| json!({}));
    let date = opt_str_field(&p, "date").unwrap_or_else(today_utc_date);
    let user = read_user_json(&db.conn)?;
    let focus_goal_min = user.get("daily_focus_goal_min").and_then(|v| v.as_i64()).unwrap_or(240).max(15);

    let (today_focus_sec, today_focus_sessions): (i64, i64) = db.conn.query_row(
        "SELECT COALESCE(SUM(actual_duration_sec), 0), COUNT(*) FROM focus_sessions
         WHERE status = 'completed' AND substr(started_at, 1, 10) = ?1",
        params![date],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let today_planned: i64 = db.conn.query_row(
        "SELECT COUNT(*) FROM tasks WHERE scheduled_date = ?1 AND status != 'rest'",
        params![date],
        |r| r.get(0),
    )?;
    let today_completed: i64 = db.conn.query_row(
        "SELECT COUNT(*) FROM tasks WHERE scheduled_date = ?1 AND status = 'completed'",
        params![date],
        |r| r.get(0),
    )?;
    let today_missed: i64 = db.conn.query_row(
        "SELECT COUNT(*) FROM tasks WHERE scheduled_date = ?1 AND status = 'missed'",
        params![date],
        |r| r.get(0),
    )?;
    let (today_journal_min, today_journal_entries): (i64, i64) = db.conn.query_row(
        "SELECT COALESCE(SUM(end_minute - start_minute), 0), COUNT(*) FROM journal_entries WHERE entry_date = ?1",
        params![date],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let today_coding_sec: i64 = db.conn.query_row(
        "SELECT COALESCE(SUM(duration_sec), 0) FROM coding_activity WHERE activity_date = ?1",
        params![date],
        |r| r.get(0),
    )?;
    let today_interruptions: i64 = db.conn.query_row(
        "SELECT COUNT(*) FROM interruptions WHERE substr(occurred_at, 1, 10) = ?1",
        params![date],
        |r| r.get(0),
    )?;
    let is_rest_day: bool = db.conn
        .query_row("SELECT is_rest_day FROM daily_reflections WHERE reflection_date = ?1", params![date], |r| r.get::<_, i64>(0))
        .unwrap_or(0) == 1;

    let focus_pct = ((today_focus_sec as f64 / (focus_goal_min * 60) as f64) * 100.0).min(100.0);
    let task_pct = if today_planned > 0 {
        (today_completed as f64 / today_planned as f64) * 100.0
    } else {
        focus_pct
    };
    let daily_progress_pct = if today_planned > 0 {
        ((focus_pct * 0.5) + (task_pct * 0.5)).round() as i64
    } else {
        focus_pct.round() as i64
    };

    let active_sql = format!("{FOCUS_SELECT} WHERE fs.status IN ('running', 'paused') ORDER BY fs.started_at DESC LIMIT 1");
    let active_session = db.conn.query_row(&active_sql, [], read_focus_session_row).optional()?;

    let mut t_stmt = db.conn.prepare(
        "SELECT t.id, t.routine_task_id, t.title, t.description, t.scheduled_date, t.start_minute, t.end_minute,
                t.category, t.subject_id, s.name, t.project_id, p.name, t.priority, t.status, t.is_recurring,
                t.recurrence_rule, t.completed_at, t.rescheduled_from_date, t.notes, t.created_at, t.updated_at
         FROM tasks t
         LEFT JOIN subjects s ON s.id = t.subject_id
         LEFT JOIN projects p ON p.id = t.project_id
         WHERE t.scheduled_date = ?1
         ORDER BY COALESCE(t.start_minute, 9999) ASC, t.created_at ASC",
    )?;
    let today_tasks: Vec<Value> = t_stmt
        .query_map(params![date], |r| {
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "routine_task_id": r.get::<_, Option<String>>(1)?,
                "title": r.get::<_, String>(2)?,
                "description": r.get::<_, String>(3)?,
                "scheduled_date": r.get::<_, String>(4)?,
                "start_minute": r.get::<_, Option<i64>>(5)?,
                "end_minute": r.get::<_, Option<i64>>(6)?,
                "category": r.get::<_, String>(7)?,
                "subject_id": r.get::<_, Option<String>>(8)?,
                "subject_name": r.get::<_, Option<String>>(9)?,
                "project_id": r.get::<_, Option<String>>(10)?,
                "project_name": r.get::<_, Option<String>>(11)?,
                "priority": r.get::<_, String>(12)?,
                "status": r.get::<_, String>(13)?,
                "is_recurring": r.get::<_, i64>(14)?,
                "recurrence_rule": r.get::<_, Option<String>>(15)?,
                "completed_at": r.get::<_, Option<String>>(16)?,
                "rescheduled_from_date": r.get::<_, Option<String>>(17)?,
                "notes": r.get::<_, String>(18)?,
                "created_at": r.get::<_, String>(19)?,
                "updated_at": r.get::<_, String>(20)?,
            }))
        })?
        .collect::<Result<_, _>>()?;

    let mut j_stmt = db.conn.prepare(
        "SELECT j.id, j.entry_date, j.start_time, j.end_time, j.start_minute, j.end_minute, j.title, j.description,
                j.notes, j.category, j.subject_id, s.name, j.project_id, p.name, j.focus_session_id, j.mood, j.tags,
                j.source, j.exclude_from_ai, j.created_at, j.updated_at
         FROM journal_entries j
         LEFT JOIN subjects s ON s.id = j.subject_id
         LEFT JOIN projects p ON p.id = j.project_id
         ORDER BY j.entry_date DESC, j.start_minute DESC LIMIT 5",
    )?;
    let recent_journal: Vec<Value> = j_stmt
        .query_map([], |r| {
            let tags_raw: String = r.get(16)?;
            let tags: Value = serde_json::from_str(&tags_raw).unwrap_or_else(|_| json!([]));
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "entry_date": r.get::<_, String>(1)?,
                "start_time": r.get::<_, String>(2)?,
                "end_time": r.get::<_, String>(3)?,
                "start_minute": r.get::<_, i64>(4)?,
                "end_minute": r.get::<_, i64>(5)?,
                "title": r.get::<_, String>(6)?,
                "description": r.get::<_, String>(7)?,
                "notes": r.get::<_, String>(8)?,
                "category": r.get::<_, String>(9)?,
                "subject_id": r.get::<_, Option<String>>(10)?,
                "subject_name": r.get::<_, Option<String>>(11)?,
                "project_id": r.get::<_, Option<String>>(12)?,
                "project_name": r.get::<_, Option<String>>(13)?,
                "focus_session_id": r.get::<_, Option<String>>(14)?,
                "mood": r.get::<_, Option<String>>(15)?,
                "tags": tags,
                "source": r.get::<_, String>(17)?,
                "exclude_from_ai": r.get::<_, i64>(18)?,
                "created_at": r.get::<_, String>(19)?,
                "updated_at": r.get::<_, String>(20)?,
            }))
        })?
        .collect::<Result<_, _>>()?;

    let anchor = NaiveDate::parse_from_str(&date, "%Y-%m-%d").unwrap_or_else(|_| Utc::now().date_naive());
    let mut weekly_series = Vec::new();
    for offset in (0..7).rev() {
        let d = anchor - Duration::days(offset);
        let ds = d.format("%Y-%m-%d").to_string();
        let label = d.format("%a").to_string();
        let f_min: i64 = db.conn.query_row(
            "SELECT COALESCE(CAST(ROUND(SUM(actual_duration_sec) / 60.0) AS INTEGER), 0)
             FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) = ?1",
            params![ds],
            |r| r.get(0),
        )?;
        let p_min: i64 = db.conn.query_row(
            "SELECT COALESCE(SUM(end_minute - start_minute), 0)
             FROM tasks WHERE scheduled_date = ?1 AND start_minute IS NOT NULL AND end_minute IS NOT NULL AND status != 'rest'",
            params![ds],
            |r| r.get(0),
        )?;
        let c_min: i64 = db.conn.query_row(
            "SELECT COALESCE(CAST(ROUND(SUM(duration_sec) / 60.0) AS INTEGER), 0)
             FROM coding_activity WHERE activity_date = ?1",
            params![ds],
            |r| r.get(0),
        )?;
        weekly_series.push(json!({
            "date": ds, "label": label, "focus_minutes": f_min, "planned_minutes": p_min, "coding_minutes": c_min
        }));
    }

    let latest_ai = db.conn.query_row(
        "SELECT m.content, m.created_at, c.provider, c.feature_type
         FROM ai_messages m JOIN ai_conversations c ON c.id = m.conversation_id
         WHERE m.role = 'assistant' ORDER BY m.created_at DESC LIMIT 1",
        [],
        |r| Ok(json!({
            "content": r.get::<_, String>(0)?,
            "created_at": r.get::<_, String>(1)?,
            "provider": r.get::<_, String>(2)?,
            "feature_type": r.get::<_, String>(3)?,
        })),
    ).optional()?;

    let total_records: i64 = db.conn.query_row(
        "SELECT (SELECT COUNT(*) FROM focus_sessions) + (SELECT COUNT(*) FROM tasks) +
                (SELECT COUNT(*) FROM journal_entries) + (SELECT COUNT(*) FROM projects) +
                (SELECT COUNT(*) FROM coding_activity)",
        [],
        |r| r.get(0),
    )?;

    Ok(json!({
        "date": date,
        "user": user,
        "today_focus_seconds": today_focus_sec,
        "today_focus_sessions": today_focus_sessions,
        "today_planned_tasks": today_planned,
        "today_completed_tasks": today_completed,
        "today_missed_tasks": today_missed,
        "today_journal_minutes": today_journal_min,
        "today_journal_entries": today_journal_entries,
        "today_coding_seconds": today_coding_sec,
        "today_interruptions": today_interruptions,
        "is_rest_day": is_rest_day,
        "daily_progress_pct": daily_progress_pct,
        "active_session": active_session,
        "today_tasks": today_tasks,
        "recent_journal": recent_journal,
        "weekly_focus_series": weekly_series,
        "latest_ai_insight": latest_ai,
        "has_any_data": total_records > 0,
    }))
}

// ---------------- Focus Engine ----------------

#[tauri::command]
pub fn get_active_focus_session(state: State<'_, AppState>) -> AppResult<Option<Value>> {
    let db = lock_db(&state)?;
    let sql = format!("{FOCUS_SELECT} WHERE fs.status IN ('running', 'paused') ORDER BY fs.started_at DESC LIMIT 1");
    Ok(db.conn.query_row(&sql, [], read_focus_session_row).optional()?)
}

#[tauri::command]
pub fn start_focus_session(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let client_token = opt_str_field(&payload, "client_token");
    if let Some(ref tok) = client_token {
        let sql = format!("{FOCUS_SELECT} WHERE fs.client_token = ?1");
        if let Some(existing) = db.conn.query_row(&sql, params![tok], read_focus_session_row).optional()? {
            return Ok(existing);
        }
    }
    let active: i64 = db.conn.query_row(
        "SELECT COUNT(*) FROM focus_sessions WHERE status IN ('running', 'paused')",
        [],
        |r| r.get(0),
    )?;
    if active > 0 {
        return Err(RegainError::Validation("An active focus session already exists. Pause, complete, or end it first.".into()));
    }
    let id = Uuid::new_v4().to_string();
    let mode = match str_field(&payload, "mode", "countdown").as_str() {
        "stopwatch" => "stopwatch",
        _ => "countdown",
    };
    let planned_sec = i64_field(&payload, "planned_duration_sec", 2700).max(0);
    let break_sec = i64_field(&payload, "break_duration_sec", 600).max(0);
    let subject_id = opt_str_field(&payload, "subject_id");
    let project_id = opt_str_field(&payload, "project_id");
    let task_id = opt_str_field(&payload, "task_id");
    let category = str_field(&payload, "category", "JEE Study");
    let title = opt_str_field(&payload, "title").unwrap_or_else(|| "Focus Session".into());
    let now = now_utc_iso();

    db.conn.execute(
        "INSERT INTO focus_sessions
            (id, client_token, mode, status, planned_duration_sec, break_duration_sec,
             subject_id, project_id, task_id, category, title, started_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, 'running', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11, ?11)",
        params![id, client_token, mode, planned_sec, break_sec, subject_id, project_id, task_id, category, title, now],
    )?;

    if let Some(ref tid) = task_id {
        let _ = db.conn.execute(
            "UPDATE tasks SET status = 'in_progress', updated_at = ?2 WHERE id = ?1 AND status = 'planned'",
            params![tid, now],
        );
    }

    let sql = format!("{FOCUS_SELECT} WHERE fs.id = ?1");
    Ok(db.conn.query_row(&sql, params![id], read_focus_session_row)?)
}

#[tauri::command]
pub fn pause_focus_session(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = str_field(&payload, "id", "");
    let now = now_utc_iso();
    db.conn.execute(
        "UPDATE focus_sessions SET status = 'paused', paused_at = ?2, updated_at = ?2 WHERE id = ?1 AND status = 'running'",
        params![id, now],
    )?;
    let sql = format!("{FOCUS_SELECT} WHERE fs.id = ?1");
    db.conn.query_row(&sql, params![id], read_focus_session_row).map_err(|_| RegainError::NotFound("Focus session not found".into()))
}

#[tauri::command]
pub fn resume_focus_session(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = str_field(&payload, "id", "");
    let paused_at: Option<String> = db.conn
        .query_row("SELECT paused_at FROM focus_sessions WHERE id = ?1 AND status = 'paused'", params![id], |r| r.get(0))
        .optional()?
        .flatten();
    let add_pause = paused_at
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(&s).ok())
        .map(|dt| (Utc::now() - dt.with_timezone(&Utc)).num_seconds().max(0))
        .unwrap_or(0);
    let now = now_utc_iso();
    db.conn.execute(
        "UPDATE focus_sessions SET status = 'running', paused_at = NULL, pause_duration_sec = pause_duration_sec + ?2, updated_at = ?3
         WHERE id = ?1 AND status = 'paused'",
        params![id, add_pause, now],
    )?;
    let sql = format!("{FOCUS_SELECT} WHERE fs.id = ?1");
    db.conn.query_row(&sql, params![id], read_focus_session_row).map_err(|_| RegainError::NotFound("Focus session not found".into()))
}

#[tauri::command]
pub fn complete_focus_session(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = str_field(&payload, "id", "");
    let notes = str_field(&payload, "notes", "");
    let row = db.conn.query_row(
        "SELECT started_at, paused_at, pause_duration_sec, status, title, category, subject_id, project_id, task_id
         FROM focus_sessions WHERE id = ?1",
        params![id],
        |r| Ok((
            r.get::<_, String>(0)?,
            r.get::<_, Option<String>>(1)?,
            r.get::<_, i64>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, String>(5)?,
            r.get::<_, Option<String>>(6)?,
            r.get::<_, Option<String>>(7)?,
            r.get::<_, Option<String>>(8)?,
        )),
    ).optional()?.ok_or_else(|| RegainError::NotFound("Focus session not found".into()))?;

    let (started_at, paused_at, pause_sec, status, title, category, subject_id, project_id, task_id) = row;
    if status == "completed" {
        let sql = format!("{FOCUS_SELECT} WHERE fs.id = ?1");
        let sess = db.conn.query_row(&sql, params![id], read_focus_session_row)?;
        return Ok(json!({ "session": sess, "reward": null }));
    }

    let now_dt = Utc::now();
    let start_dt = chrono::DateTime::parse_from_rfc3339(&started_at)
        .map(|d| d.with_timezone(&Utc))
        .unwrap_or(now_dt);
    let extra_pause = paused_at
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(&s).ok())
        .map(|d| (now_dt - d.with_timezone(&Utc)).num_seconds().max(0))
        .unwrap_or(0);
    let computed_sec = (now_dt - start_dt).num_seconds().saturating_sub(pause_sec + extra_pause).max(0);
    let actual_sec = opt_i64_field(&payload, "actual_duration_sec")
        .map(|v| v.max(0).min(computed_sec + 120))
        .unwrap_or(computed_sec);
    let now = now_utc_iso();

    let min_xp_min = gamification::get_setting_i64(&db.conn, "focus.minMinutesForXp", 10);
    let xp_rule = gamification::get_setting_i64(&db.conn, "gamification.xpFocusSession", 20);
    let eligible_xp = if actual_sec >= min_xp_min * 60 { xp_rule } else { 0 };

    db.conn.execute(
        "UPDATE focus_sessions
         SET status = 'completed', actual_duration_sec = ?2, pause_duration_sec = pause_duration_sec + ?3,
             paused_at = NULL, ended_at = ?4, notes = ?5, xp_awarded = ?6, updated_at = ?4
         WHERE id = ?1",
        params![id, actual_sec, extra_pause, now, notes, eligible_xp],
    )?;

    let auto_journal = read_settings_map(&db.conn)?
        .get("focus.autoLogJournal")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    if auto_journal && actual_sec >= 60 {
        let entry_date = start_dt.format("%Y-%m-%d").to_string();
        let start_m = (start_dt.format("%H").to_string().parse::<i64>().unwrap_or(0) * 60
            + start_dt.format("%M").to_string().parse::<i64>().unwrap_or(0))
            .clamp(0, 1438);
        let dur_m = ((actual_sec as f64 / 60.0).ceil() as i64).max(1);
        let end_m = (start_m + dur_m).min(1440);
        let _ = db.conn.execute(
            "INSERT INTO journal_entries
                (id, entry_date, start_time, end_time, start_minute, end_minute, title, description,
                 category, subject_id, project_id, focus_session_id, source, tags, created_at, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, 'auto_focus', '[\"focus\"]', ?13, ?13)",
            params![
                Uuid::new_v4().to_string(), entry_date, mins_to_hhmm(start_m), mins_to_hhmm(end_m),
                start_m, end_m, title, notes, category, subject_id, project_id, id, now
            ],
        );
    }

    if bool_field(&payload, "mark_task_completed", false) {
        if let Some(ref tid) = task_id {
            let _ = db.conn.execute(
                "UPDATE tasks SET status = 'completed', completed_at = ?2, updated_at = ?2 WHERE id = ?1",
                params![tid, now],
            );
        }
    }

    let reward = gamification::award_xp_idempotent(
        &db.conn,
        &format!("focus:{id}"),
        "focus_session",
        Some(&id),
        eligible_xp,
        &format!("Completed focus session: {title}"),
    )?;
    refresh_daily_stats(&db.conn, &started_at[..10.min(started_at.len())])?;

    let sql = format!("{FOCUS_SELECT} WHERE fs.id = ?1");
    let sess = db.conn.query_row(&sql, params![id], read_focus_session_row)?;
    Ok(json!({ "session": sess, "reward": reward }))
}

#[tauri::command]
pub fn abort_focus_session(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = str_field(&payload, "id", "");
    let notes = str_field(&payload, "notes", "");
    let now = now_utc_iso();
    db.conn.execute(
        "UPDATE focus_sessions SET status = 'aborted', ended_at = ?2, paused_at = NULL,
         notes = CASE WHEN ?3 != '' THEN ?3 ELSE notes END, updated_at = ?2
         WHERE id = ?1 AND status IN ('running', 'paused')",
        params![id, now, notes],
    )?;
    let sql = format!("{FOCUS_SELECT} WHERE fs.id = ?1");
    db.conn.query_row(&sql, params![id], read_focus_session_row).map_err(|_| RegainError::NotFound("Focus session not found".into()))
}

#[tauri::command]
pub fn list_focus_sessions(state: State<'_, AppState>, payload: Option<Value>) -> AppResult<Vec<Value>> {
    let db = lock_db(&state)?;
    let p = payload.unwrap_or_else(|| json!({}));
    let limit = i64_field(&p, "limit", 50).clamp(1, 500);
    let sql = format!("{FOCUS_SELECT} ORDER BY fs.started_at DESC LIMIT ?1");
    let mut stmt = db.conn.prepare(&sql)?;
    let rows = stmt.query_map(params![limit], read_focus_session_row)?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[tauri::command]
pub fn log_interruption(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = Uuid::new_v4().to_string();
    let session_id = opt_str_field(&payload, "focus_session_id");
    let process_name = str_field(&payload, "process_name", "");
    let reason = opt_str_field(&payload, "reason").unwrap_or_else(|| "Distraction logged".into());
    let action = str_field(&payload, "action_taken", "manual_log");
    let dur = i64_field(&payload, "duration_sec", 0).max(0);
    let notes = str_field(&payload, "notes", "");
    let now = now_utc_iso();
    db.conn.execute(
        "INSERT INTO interruptions (id, focus_session_id, process_name, reason, action_taken, duration_sec, occurred_at, notes)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![id, session_id, process_name, reason, action, dur, now, notes],
    )?;
    refresh_daily_stats(&db.conn, &now[..10])?;
    Ok(json!({
        "id": id, "focus_session_id": session_id, "process_name": process_name,
        "reason": reason, "action_taken": action, "duration_sec": dur, "occurred_at": now, "notes": notes
    }))
}

#[tauri::command]
pub fn list_interruptions(state: State<'_, AppState>, payload: Option<Value>) -> AppResult<Vec<Value>> {
    let db = lock_db(&state)?;
    let p = payload.unwrap_or_else(|| json!({}));
    let limit = i64_field(&p, "limit", 50).clamp(1, 500);
    let mut stmt = db.conn.prepare(
        "SELECT id, focus_session_id, process_name, reason, action_taken, duration_sec, occurred_at, notes
         FROM interruptions ORDER BY occurred_at DESC LIMIT ?1",
    )?;
    let rows = stmt.query_map(params![limit], |r| {
        Ok(json!({
            "id": r.get::<_, String>(0)?,
            "focus_session_id": r.get::<_, Option<String>>(1)?,
            "process_name": r.get::<_, String>(2)?,
            "reason": r.get::<_, String>(3)?,
            "action_taken": r.get::<_, String>(4)?,
            "duration_sec": r.get::<_, i64>(5)?,
            "occurred_at": r.get::<_, String>(6)?,
            "notes": r.get::<_, String>(7)?,
        }))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

// ---------------- Process Monitoring & Blocked Apps ----------------

#[tauri::command]
pub fn list_blocked_apps(state: State<'_, AppState>) -> AppResult<Vec<Value>> {
    let db = lock_db(&state)?;
    let mut stmt = db.conn.prepare(
        "SELECT id, process_name, display_name, category, action_mode, is_enabled, notes, created_at, updated_at
         FROM blocked_apps ORDER BY display_name ASC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(json!({
            "id": r.get::<_, String>(0)?,
            "process_name": r.get::<_, String>(1)?,
            "display_name": r.get::<_, String>(2)?,
            "category": r.get::<_, String>(3)?,
            "action_mode": r.get::<_, String>(4)?,
            "is_enabled": r.get::<_, i64>(5)?,
            "notes": r.get::<_, String>(6)?,
            "created_at": r.get::<_, String>(7)?,
            "updated_at": r.get::<_, String>(8)?,
        }))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[tauri::command]
pub fn upsert_blocked_app(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let process_name = str_field(&payload, "process_name", "").trim().to_string();
    if process_name.is_empty() {
        return Err(RegainError::Validation("Process name is required (e.g. discord.exe)".into()));
    }
    if is_protected_process(&process_name) {
        return Err(RegainError::ProtectedProcess(process_name));
    }
    let display_name = opt_str_field(&payload, "display_name").unwrap_or_else(|| process_name.clone());
    let category = str_field(&payload, "category", "Distraction");
    let action_mode = str_field(&payload, "action_mode", "notify");
    let is_enabled = if bool_field(&payload, "is_enabled", true) { 1i64 } else { 0i64 };
    let notes = str_field(&payload, "notes", "");
    let id = opt_str_field(&payload, "id").unwrap_or_else(|| Uuid::new_v4().to_string());
    let now = now_utc_iso();

    db.conn.execute(
        "INSERT INTO blocked_apps (id, process_name, display_name, category, action_mode, is_enabled, notes, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
         ON CONFLICT(process_name) DO UPDATE SET
            display_name = excluded.display_name,
            category = excluded.category,
            action_mode = excluded.action_mode,
            is_enabled = excluded.is_enabled,
            notes = excluded.notes,
            updated_at = excluded.updated_at",
        params![id, process_name, display_name, category, action_mode, is_enabled, notes, now],
    )?;
    Ok(json!({
        "id": id, "process_name": process_name, "display_name": display_name, "category": category,
        "action_mode": action_mode, "is_enabled": is_enabled, "notes": notes, "created_at": now, "updated_at": now
    }))
}

#[tauri::command]
pub fn delete_blocked_app(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    db.conn.execute("DELETE FROM blocked_apps WHERE id = ?1", params![str_field(&payload, "id", "")])?;
    Ok(json!({ "deleted": true }))
}

#[tauri::command]
pub fn scan_processes(state: State<'_, AppState>) -> AppResult<ProcessMonitorSnapshot> {
    let rules: Vec<BlockedAppRule> = {
        let db = lock_db(&state)?;
        let mut stmt = db.conn.prepare("SELECT process_name, action_mode FROM blocked_apps WHERE is_enabled = 1")?;
        stmt.query_map([], |r| {
            Ok(BlockedAppRule {
                process_name: r.get(0)?,
                action_mode: r.get(1)?,
            })
        })?
        .filter_map(Result::ok)
        .collect()
    };
    let mut monitor = state.monitor.lock().map_err(|_| RegainError::Lock("Monitor mutex poisoned".into()))?;
    Ok(monitor.scan(&rules))
}

#[tauri::command]
pub fn close_distracting_app(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let process_name = str_field(&payload, "process_name", "");
    let focus_session_id = opt_str_field(&payload, "focus_session_id");
    let closed_count = {
        let mut monitor = state.monitor.lock().map_err(|_| RegainError::Lock("Monitor mutex poisoned".into()))?;
        monitor.close_process_by_name(&process_name)?
    };
    let db = lock_db(&state)?;
    let now = now_utc_iso();
    db.conn.execute(
        "INSERT INTO interruptions (id, focus_session_id, process_name, reason, action_taken, duration_sec, occurred_at, notes)
         VALUES (?1, ?2, ?3, 'Distracting application detected', 'closed_app', 0, ?4, ?5)",
        params![
            Uuid::new_v4().to_string(),
            focus_session_id,
            process_name,
            now,
            format!("User confirmed closing {closed_count} instance(s)")
        ],
    )?;
    Ok(json!({ "closed_count": closed_count, "process_name": process_name }))
}

#[tauri::command]
pub fn list_app_usage(state: State<'_, AppState>, payload: Option<Value>) -> AppResult<Vec<Value>> {
    let db = lock_db(&state)?;
    let p = payload.unwrap_or_else(|| json!({}));
    let date = opt_str_field(&p, "date").unwrap_or_else(today_utc_date);
    let mut stmt = db.conn.prepare(
        "SELECT id, process_name, window_title, category, is_distracting, duration_sec, recorded_date, started_at, ended_at, source, created_at
         FROM app_usage WHERE recorded_date = ?1 ORDER BY duration_sec DESC",
    )?;
    let rows = stmt.query_map(params![date], |r| {
        Ok(json!({
            "id": r.get::<_, String>(0)?,
            "process_name": r.get::<_, String>(1)?,
            "window_title": r.get::<_, String>(2)?,
            "category": r.get::<_, String>(3)?,
            "is_distracting": r.get::<_, i64>(4)?,
            "duration_sec": r.get::<_, i64>(5)?,
            "recorded_date": r.get::<_, String>(6)?,
            "started_at": r.get::<_, String>(7)?,
            "ended_at": r.get::<_, String>(8)?,
            "source": r.get::<_, String>(9)?,
            "created_at": r.get::<_, String>(10)?,
        }))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[tauri::command]
pub fn log_app_usage(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = Uuid::new_v4().to_string();
    let process_name = str_field(&payload, "process_name", "");
    if process_name.trim().is_empty() {
        return Err(RegainError::Validation("Application name is required".into()));
    }
    let now = now_utc_iso();
    let date = opt_str_field(&payload, "recorded_date").unwrap_or_else(today_utc_date);
    let dur = i64_field(&payload, "duration_sec", 0).max(0);
    let category = str_field(&payload, "category", "Uncategorized");
    let is_dist = if bool_field(&payload, "is_distracting", false) { 1i64 } else { 0i64 };
    let window_title = str_field(&payload, "window_title", "");
    let source = str_field(&payload, "source", "manual");
    db.conn.execute(
        "INSERT INTO app_usage (id, process_name, window_title, category, is_distracting, duration_sec, recorded_date, started_at, ended_at, source, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?9, ?8)",
        params![id, process_name, window_title, category, is_dist, dur, date, now, source],
    )?;
    Ok(json!({ "id": id, "process_name": process_name, "duration_sec": dur, "recorded_date": date }))
}

// ---------------- Tasks & Routine Builder ----------------

#[tauri::command]
pub fn list_tasks(state: State<'_, AppState>, payload: Option<Value>) -> AppResult<Vec<Value>> {
    let db = lock_db(&state)?;
    let p = payload.unwrap_or_else(|| json!({}));
    let date = opt_str_field(&p, "date");
    let project_id = opt_str_field(&p, "project_id");

    let (sql, bind): (String, Option<String>) = if let Some(d) = date {
        (
            "SELECT t.id, t.routine_task_id, t.title, t.description, t.scheduled_date, t.start_minute, t.end_minute,
                    t.category, t.subject_id, s.name, t.project_id, p.name, t.priority, t.status, t.is_recurring,
                    t.recurrence_rule, t.completed_at, t.rescheduled_from_date, t.notes, t.created_at, t.updated_at
             FROM tasks t LEFT JOIN subjects s ON s.id = t.subject_id LEFT JOIN projects p ON p.id = t.project_id
             WHERE t.scheduled_date = ?1 ORDER BY COALESCE(t.start_minute, 9999) ASC, t.created_at ASC".into(),
            Some(d),
        )
    } else if let Some(pid) = project_id {
        (
            "SELECT t.id, t.routine_task_id, t.title, t.description, t.scheduled_date, t.start_minute, t.end_minute,
                    t.category, t.subject_id, s.name, t.project_id, p.name, t.priority, t.status, t.is_recurring,
                    t.recurrence_rule, t.completed_at, t.rescheduled_from_date, t.notes, t.created_at, t.updated_at
             FROM tasks t LEFT JOIN subjects s ON s.id = t.subject_id LEFT JOIN projects p ON p.id = t.project_id
             WHERE t.project_id = ?1 ORDER BY t.scheduled_date DESC, COALESCE(t.start_minute, 9999) ASC".into(),
            Some(pid),
        )
    } else {
        (
            "SELECT t.id, t.routine_task_id, t.title, t.description, t.scheduled_date, t.start_minute, t.end_minute,
                    t.category, t.subject_id, s.name, t.project_id, p.name, t.priority, t.status, t.is_recurring,
                    t.recurrence_rule, t.completed_at, t.rescheduled_from_date, t.notes, t.created_at, t.updated_at
             FROM tasks t LEFT JOIN subjects s ON s.id = t.subject_id LEFT JOIN projects p ON p.id = t.project_id
             ORDER BY t.scheduled_date DESC, COALESCE(t.start_minute, 9999) ASC LIMIT 300".into(),
            None,
        )
    };

    let mut stmt = db.conn.prepare(&sql)?;
    let mapper = |r: &rusqlite::Row<'_>| {
        Ok(json!({
            "id": r.get::<_, String>(0)?,
            "routine_task_id": r.get::<_, Option<String>>(1)?,
            "title": r.get::<_, String>(2)?,
            "description": r.get::<_, String>(3)?,
            "scheduled_date": r.get::<_, String>(4)?,
            "start_minute": r.get::<_, Option<i64>>(5)?,
            "end_minute": r.get::<_, Option<i64>>(6)?,
            "category": r.get::<_, String>(7)?,
            "subject_id": r.get::<_, Option<String>>(8)?,
            "subject_name": r.get::<_, Option<String>>(9)?,
            "project_id": r.get::<_, Option<String>>(10)?,
            "project_name": r.get::<_, Option<String>>(11)?,
            "priority": r.get::<_, String>(12)?,
            "status": r.get::<_, String>(13)?,
            "is_recurring": r.get::<_, i64>(14)?,
            "recurrence_rule": r.get::<_, Option<String>>(15)?,
            "completed_at": r.get::<_, Option<String>>(16)?,
            "rescheduled_from_date": r.get::<_, Option<String>>(17)?,
            "notes": r.get::<_, String>(18)?,
            "created_at": r.get::<_, String>(19)?,
            "updated_at": r.get::<_, String>(20)?,
        }))
    };
    let items: Vec<Value> = if let Some(b) = bind {
        stmt.query_map(params![b], mapper)?.collect::<Result<_, _>>()?
    } else {
        stmt.query_map([], mapper)?.collect::<Result<_, _>>()?
    };
    Ok(items)
}

#[tauri::command]
pub fn create_task(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let title = str_field(&payload, "title", "").trim().to_string();
    if title.is_empty() {
        return Err(RegainError::Validation("Task title is required".into()));
    }
    let id = Uuid::new_v4().to_string();
    let date = opt_str_field(&payload, "scheduled_date").unwrap_or_else(today_utc_date);
    let start_m = opt_i64_field(&payload, "start_minute");
    let end_m = opt_i64_field(&payload, "end_minute");
    if let (Some(s), Some(e)) = (start_m, end_m) {
        if e <= s {
            return Err(RegainError::Validation("End time must be after start time".into()));
        }
    }
    let now = now_utc_iso();
    db.conn.execute(
        "INSERT INTO tasks
            (id, title, description, scheduled_date, start_minute, end_minute, category, subject_id, project_id,
             priority, status, is_recurring, recurrence_rule, notes, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'planned', ?11, ?12, ?13, ?14, ?14)",
        params![
            id,
            title,
            str_field(&payload, "description", ""),
            date,
            start_m,
            end_m,
            str_field(&payload, "category", "Personal"),
            opt_str_field(&payload, "subject_id"),
            opt_str_field(&payload, "project_id"),
            str_field(&payload, "priority", "medium"),
            if bool_field(&payload, "is_recurring", false) { 1i64 } else { 0i64 },
            opt_str_field(&payload, "recurrence_rule"),
            str_field(&payload, "notes", ""),
            now,
        ],
    )?;
    refresh_daily_stats(&db.conn, &date)?;
    Ok(json!({ "id": id, "title": title, "scheduled_date": date, "status": "planned" }))
}

#[tauri::command]
pub fn update_task(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = str_field(&payload, "id", "");
    let prev: (String, String, String) = db.conn
        .query_row("SELECT status, scheduled_date, title FROM tasks WHERE id = ?1", params![id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .optional()?
        .ok_or_else(|| RegainError::NotFound("Task not found".into()))?;
    let now = now_utc_iso();
    let new_status = opt_str_field(&payload, "status").unwrap_or_else(|| prev.0.clone());
    let completed_at = if new_status == "completed" { Some(now.clone()) } else { None };
    let new_date = opt_str_field(&payload, "scheduled_date").unwrap_or_else(|| prev.1.clone());

    db.conn.execute(
        "UPDATE tasks SET
            title = COALESCE(?2, title),
            description = COALESCE(?3, description),
            scheduled_date = ?4,
            start_minute = COALESCE(?5, start_minute),
            end_minute = COALESCE(?6, end_minute),
            category = COALESCE(?7, category),
            subject_id = CASE WHEN ?8 = 1 THEN ?9 ELSE subject_id END,
            project_id = CASE WHEN ?10 = 1 THEN ?11 ELSE project_id END,
            priority = COALESCE(?12, priority),
            status = ?13,
            completed_at = COALESCE(?14, completed_at),
            notes = COALESCE(?15, notes),
            updated_at = ?16
         WHERE id = ?1",
        params![
            id,
            opt_str_field(&payload, "title"),
            payload.get("description").and_then(|v| v.as_str()).map(String::from),
            new_date,
            opt_i64_field(&payload, "start_minute"),
            opt_i64_field(&payload, "end_minute"),
            opt_str_field(&payload, "category"),
            if payload.get("subject_id").is_some() { 1 } else { 0 },
            opt_str_field(&payload, "subject_id"),
            if payload.get("project_id").is_some() { 1 } else { 0 },
            opt_str_field(&payload, "project_id"),
            opt_str_field(&payload, "priority"),
            new_status,
            completed_at,
            payload.get("notes").and_then(|v| v.as_str()).map(String::from),
            now,
        ],
    )?;

    let mut reward = Value::Null;
    if prev.0 != "completed" && new_status == "completed" {
        let xp = gamification::get_setting_i64(&db.conn, "gamification.xpTaskCompleted", 10);
        let outcome = gamification::award_xp_idempotent(
            &db.conn,
            &format!("task:{id}"),
            "task_completed",
            Some(&id),
            xp,
            &format!("Completed task: {}", prev.2),
        )?;
        reward = serde_json::to_value(outcome)?;
    }
    refresh_daily_stats(&db.conn, &prev.1)?;
    refresh_daily_stats(&db.conn, &new_date)?;
    Ok(json!({ "id": id, "status": new_status, "reward": reward }))
}

#[tauri::command]
pub fn delete_task(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = str_field(&payload, "id", "");
    let date: Option<String> = db.conn
        .query_row("SELECT scheduled_date FROM tasks WHERE id = ?1", params![id], |r| r.get(0))
        .optional()?;
    db.conn.execute("DELETE FROM tasks WHERE id = ?1", params![id])?;
    if let Some(d) = date {
        refresh_daily_stats(&db.conn, &d)?;
    }
    Ok(json!({ "deleted": true }))
}

#[tauri::command]
pub fn reschedule_missed_tasks(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let from_date = opt_str_field(&payload, "from_date").unwrap_or_else(today_utc_date);
    let to_date = opt_str_field(&payload, "to_date").unwrap_or_else(|| {
        let d = NaiveDate::parse_from_str(&from_date, "%Y-%m-%d").unwrap_or_else(|_| Utc::now().date_naive());
        (d + Duration::days(1)).format("%Y-%m-%d").to_string()
    });
    let now = now_utc_iso();
    let count = db.conn.execute(
        "UPDATE tasks SET scheduled_date = ?2, status = 'planned', rescheduled_from_date = ?1, updated_at = ?3
         WHERE scheduled_date = ?1 AND status IN ('missed', 'planned')",
        params![from_date, to_date, now],
    )?;
    refresh_daily_stats(&db.conn, &from_date)?;
    refresh_daily_stats(&db.conn, &to_date)?;
    Ok(json!({ "moved_count": count, "from_date": from_date, "to_date": to_date }))
}

#[tauri::command]
pub fn list_routines(state: State<'_, AppState>) -> AppResult<Vec<Value>> {
    let db = lock_db(&state)?;
    let mut stmt = db.conn.prepare(
        "SELECT id, name, description, is_active, days_of_week, created_at, updated_at FROM routines ORDER BY created_at DESC",
    )?;
    let routines: Vec<(String, String, String, i64, String, String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)))?
        .collect::<Result<_, _>>()?;
    let mut out = Vec::new();
    for (id, name, desc, active, days_raw, created, updated) in routines {
        let mut t_stmt = db.conn.prepare(
            "SELECT id, routine_id, title, description, category, subject_id, project_id, start_minute, end_minute, days_of_week, priority, is_recurring, created_at, updated_at
             FROM routine_tasks WHERE routine_id = ?1 ORDER BY start_minute ASC",
        )?;
        let tasks: Vec<Value> = t_stmt
            .query_map(params![id], |r| {
                let d: String = r.get(9)?;
                Ok(json!({
                    "id": r.get::<_, String>(0)?,
                    "routine_id": r.get::<_, String>(1)?,
                    "title": r.get::<_, String>(2)?,
                    "description": r.get::<_, String>(3)?,
                    "category": r.get::<_, String>(4)?,
                    "subject_id": r.get::<_, Option<String>>(5)?,
                    "project_id": r.get::<_, Option<String>>(6)?,
                    "start_minute": r.get::<_, i64>(7)?,
                    "end_minute": r.get::<_, i64>(8)?,
                    "days_of_week": serde_json::from_str::<Value>(&d).unwrap_or_else(|_| json!([])),
                    "priority": r.get::<_, String>(10)?,
                    "is_recurring": r.get::<_, i64>(11)?,
                    "created_at": r.get::<_, String>(12)?,
                    "updated_at": r.get::<_, String>(13)?,
                }))
            })?
            .collect::<Result<_, _>>()?;
        out.push(json!({
            "id": id, "name": name, "description": desc, "is_active": active,
            "days_of_week": serde_json::from_str::<Value>(&days_raw).unwrap_or_else(|_| json!([])),
            "created_at": created, "updated_at": updated, "tasks": tasks
        }));
    }
    Ok(out)
}

#[tauri::command]
pub fn create_routine(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let name = str_field(&payload, "name", "").trim().to_string();
    if name.is_empty() {
        return Err(RegainError::Validation("Routine name is required".into()));
    }
    let id = Uuid::new_v4().to_string();
    let days = payload.get("days_of_week").cloned().unwrap_or_else(|| json!([1,2,3,4,5,6]));
    let now = now_utc_iso();
    db.conn.execute(
        "INSERT INTO routines (id, name, description, is_active, days_of_week, created_at, updated_at)
         VALUES (?1, ?2, ?3, 1, ?4, ?5, ?5)",
        params![id, name, str_field(&payload, "description", ""), days.to_string(), now],
    )?;
    Ok(json!({ "id": id, "name": name, "days_of_week": days, "tasks": [] }))
}

#[tauri::command]
pub fn add_routine_task(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = Uuid::new_v4().to_string();
    let routine_id = str_field(&payload, "routine_id", "");
    let title = str_field(&payload, "title", "").trim().to_string();
    let start_m = i64_field(&payload, "start_minute", 540);
    let end_m = i64_field(&payload, "end_minute", 600);
    if title.is_empty() || end_m <= start_m {
        return Err(RegainError::Validation("Valid title and time window are required".into()));
    }
    let days = payload.get("days_of_week").cloned().unwrap_or_else(|| json!([1,2,3,4,5,6]));
    let now = now_utc_iso();
    db.conn.execute(
        "INSERT INTO routine_tasks
            (id, routine_id, title, description, category, subject_id, project_id, start_minute, end_minute, days_of_week, priority, is_recurring, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 1, ?12, ?12)",
        params![
            id, routine_id, title, str_field(&payload, "description", ""),
            str_field(&payload, "category", "JEE Study"),
            opt_str_field(&payload, "subject_id"),
            opt_str_field(&payload, "project_id"),
            start_m, end_m, days.to_string(),
            str_field(&payload, "priority", "medium"),
            now
        ],
    )?;
    Ok(json!({ "id": id, "routine_id": routine_id, "title": title }))
}

#[tauri::command]
pub fn delete_routine(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = str_field(&payload, "id", "");
    db.conn.execute("DELETE FROM routines WHERE id = ?1", params![id])?;
    Ok(json!({ "deleted": true }))
}

#[tauri::command]
pub fn delete_routine_task(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    db.conn.execute("DELETE FROM routine_tasks WHERE id = ?1", params![str_field(&payload, "id", "")])?;
    Ok(json!({ "deleted": true }))
}

#[tauri::command]
pub fn apply_routine_to_date(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let routine_id = str_field(&payload, "routine_id", "");
    let date = opt_str_field(&payload, "date").unwrap_or_else(today_utc_date);
    let mut stmt = db.conn.prepare(
        "SELECT id, title, description, category, subject_id, project_id, start_minute, end_minute, priority
         FROM routine_tasks WHERE routine_id = ?1 ORDER BY start_minute ASC",
    )?;
    let blocks: Vec<(String, String, String, String, Option<String>, Option<String>, i64, i64, String)> = stmt
        .query_map(params![routine_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?)))?
        .collect::<Result<_, _>>()?;
    let now = now_utc_iso();
    let mut created = 0i64;
    for (rt_id, title, desc, cat, sid, pid, sm, em, prio) in blocks {
        let exists: i64 = db.conn.query_row(
            "SELECT COUNT(*) FROM tasks WHERE routine_task_id = ?1 AND scheduled_date = ?2",
            params![rt_id, date],
            |r| r.get(0),
        )?;
        if exists == 0 {
            db.conn.execute(
                "INSERT INTO tasks (id, routine_task_id, title, description, scheduled_date, start_minute, end_minute, category, subject_id, project_id, priority, status, is_recurring, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'planned', 1, ?12, ?12)",
                params![Uuid::new_v4().to_string(), rt_id, title, desc, date, sm, em, cat, sid, pid, prio, now],
            )?;
            created += 1;
        }
    }
    refresh_daily_stats(&db.conn, &date)?;
    Ok(json!({ "created_count": created, "date": date }))
}

// ---------------- Hourly Journal & Daily Reflection ----------------

#[tauri::command]
pub fn list_journal_entries(state: State<'_, AppState>, payload: Option<Value>) -> AppResult<Vec<Value>> {
    let db = lock_db(&state)?;
    let p = payload.unwrap_or_else(|| json!({}));
    let date = opt_str_field(&p, "date").unwrap_or_else(today_utc_date);
    let mut stmt = db.conn.prepare(
        "SELECT j.id, j.entry_date, j.start_time, j.end_time, j.start_minute, j.end_minute, j.title, j.description,
                j.notes, j.category, j.subject_id, s.name, j.project_id, p.name, j.focus_session_id, j.mood, j.tags,
                j.source, j.exclude_from_ai, j.created_at, j.updated_at
         FROM journal_entries j
         LEFT JOIN subjects s ON s.id = j.subject_id
         LEFT JOIN projects p ON p.id = j.project_id
         WHERE j.entry_date = ?1
         ORDER BY j.start_minute ASC, j.created_at ASC",
    )?;
    let rows = stmt.query_map(params![date], |r| {
        let tags_raw: String = r.get(16)?;
        Ok(json!({
            "id": r.get::<_, String>(0)?,
            "entry_date": r.get::<_, String>(1)?,
            "start_time": r.get::<_, String>(2)?,
            "end_time": r.get::<_, String>(3)?,
            "start_minute": r.get::<_, i64>(4)?,
            "end_minute": r.get::<_, i64>(5)?,
            "title": r.get::<_, String>(6)?,
            "description": r.get::<_, String>(7)?,
            "notes": r.get::<_, String>(8)?,
            "category": r.get::<_, String>(9)?,
            "subject_id": r.get::<_, Option<String>>(10)?,
            "subject_name": r.get::<_, Option<String>>(11)?,
            "project_id": r.get::<_, Option<String>>(12)?,
            "project_name": r.get::<_, Option<String>>(13)?,
            "focus_session_id": r.get::<_, Option<String>>(14)?,
            "mood": r.get::<_, Option<String>>(15)?,
            "tags": serde_json::from_str::<Value>(&tags_raw).unwrap_or_else(|_| json!([])),
            "source": r.get::<_, String>(17)?,
            "exclude_from_ai": r.get::<_, i64>(18)?,
            "created_at": r.get::<_, String>(19)?,
            "updated_at": r.get::<_, String>(20)?,
        }))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[tauri::command]
pub fn search_journal_entries(state: State<'_, AppState>, payload: Option<Value>) -> AppResult<Vec<Value>> {
    let db = lock_db(&state)?;
    let p = payload.unwrap_or_else(|| json!({}));
    let q = format!("%{}%", str_field(&p, "query", "").to_lowercase());
    let category = opt_str_field(&p, "category");
    let source = opt_str_field(&p, "source");
    let mut stmt = db.conn.prepare(
        "SELECT j.id, j.entry_date, j.start_time, j.end_time, j.start_minute, j.end_minute, j.title, j.description,
                j.notes, j.category, j.subject_id, s.name, j.project_id, p.name, j.focus_session_id, j.mood, j.tags,
                j.source, j.exclude_from_ai, j.created_at, j.updated_at
         FROM journal_entries j
         LEFT JOIN subjects s ON s.id = j.subject_id
         LEFT JOIN projects p ON p.id = j.project_id
         WHERE (lower(j.title) LIKE ?1 OR lower(j.description) LIKE ?1 OR lower(j.notes) LIKE ?1 OR lower(j.tags) LIKE ?1)
           AND (?2 IS NULL OR j.category = ?2)
           AND (?3 IS NULL OR j.source = ?3)
         ORDER BY j.entry_date DESC, j.start_minute DESC LIMIT 150",
    )?;
    let rows = stmt.query_map(params![q, category, source], |r| {
        let tags_raw: String = r.get(16)?;
        Ok(json!({
            "id": r.get::<_, String>(0)?,
            "entry_date": r.get::<_, String>(1)?,
            "start_time": r.get::<_, String>(2)?,
            "end_time": r.get::<_, String>(3)?,
            "start_minute": r.get::<_, i64>(4)?,
            "end_minute": r.get::<_, i64>(5)?,
            "title": r.get::<_, String>(6)?,
            "description": r.get::<_, String>(7)?,
            "notes": r.get::<_, String>(8)?,
            "category": r.get::<_, String>(9)?,
            "subject_id": r.get::<_, Option<String>>(10)?,
            "subject_name": r.get::<_, Option<String>>(11)?,
            "project_id": r.get::<_, Option<String>>(12)?,
            "project_name": r.get::<_, Option<String>>(13)?,
            "focus_session_id": r.get::<_, Option<String>>(14)?,
            "mood": r.get::<_, Option<String>>(15)?,
            "tags": serde_json::from_str::<Value>(&tags_raw).unwrap_or_else(|_| json!([])),
            "source": r.get::<_, String>(17)?,
            "exclude_from_ai": r.get::<_, i64>(18)?,
            "created_at": r.get::<_, String>(19)?,
            "updated_at": r.get::<_, String>(20)?,
        }))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[tauri::command]
pub fn get_journal_calendar(state: State<'_, AppState>, payload: Option<Value>) -> AppResult<Vec<Value>> {
    let db = lock_db(&state)?;
    let p = payload.unwrap_or_else(|| json!({}));
    let month = opt_str_field(&p, "month").unwrap_or_else(|| Utc::now().format("%Y-%m").to_string());
    let prefix = format!("{month}-%");
    let mut stmt = db.conn.prepare(
        "SELECT d.dt,
                COALESCE((SELECT COUNT(*) FROM journal_entries j WHERE j.entry_date = d.dt), 0),
                COALESCE((SELECT SUM(end_minute - start_minute) FROM journal_entries j WHERE j.entry_date = d.dt), 0),
                COALESCE((SELECT 1 FROM daily_reflections r WHERE r.reflection_date = d.dt AND (r.accomplished != '' OR r.went_well != '' OR r.improve_tomorrow != '')), 0),
                COALESCE((SELECT is_rest_day FROM daily_reflections r WHERE r.reflection_date = d.dt), 0)
         FROM (
            SELECT entry_date AS dt FROM journal_entries WHERE entry_date LIKE ?1
            UNION
            SELECT reflection_date AS dt FROM daily_reflections WHERE reflection_date LIKE ?1
         ) d ORDER BY d.dt ASC",
    )?;
    let rows = stmt.query_map(params![prefix], |r| {
        Ok(json!({
            "date": r.get::<_, String>(0)?,
            "entry_count": r.get::<_, i64>(1)?,
            "total_minutes": r.get::<_, i64>(2)?,
            "has_reflection": r.get::<_, i64>(3)? == 1,
            "is_rest_day": r.get::<_, i64>(4)? == 1,
        }))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[tauri::command]
pub fn create_journal_entry(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let title = str_field(&payload, "title", "").trim().to_string();
    if title.is_empty() {
        return Err(RegainError::Validation("Activity title is required".into()));
    }
    let entry_date = opt_str_field(&payload, "entry_date").unwrap_or_else(today_utc_date);
    let start_time = str_field(&payload, "start_time", "09:00");
    let end_time = str_field(&payload, "end_time", "10:00");
    let sm = opt_i64_field(&payload, "start_minute")
        .or_else(|| hhmm_to_mins(&start_time))
        .ok_or_else(|| RegainError::Validation("Invalid start_time".into()))?;
    let em = opt_i64_field(&payload, "end_minute")
        .or_else(|| hhmm_to_mins(&end_time))
        .ok_or_else(|| RegainError::Validation("Invalid end_time".into()))?;
    if em <= sm {
        return Err(RegainError::Validation("End time must be after start time".into()));
    }
    let tags = payload.get("tags").cloned().unwrap_or_else(|| json!([]));
    let id = Uuid::new_v4().to_string();
    let now = now_utc_iso();
    db.conn.execute(
        "INSERT INTO journal_entries
            (id, entry_date, start_time, end_time, start_minute, end_minute, title, description, notes,
             category, subject_id, project_id, mood, tags, source, exclude_from_ai, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17)",
        params![
            id, entry_date, mins_to_hhmm(sm), mins_to_hhmm(em), sm, em, title,
            str_field(&payload, "description", ""),
            str_field(&payload, "notes", ""),
            str_field(&payload, "category", "Personal"),
            opt_str_field(&payload, "subject_id"),
            opt_str_field(&payload, "project_id"),
            opt_str_field(&payload, "mood"),
            tags.to_string(),
            str_field(&payload, "source", "manual"),
            if bool_field(&payload, "exclude_from_ai", false) { 1i64 } else { 0i64 },
            now
        ],
    )?;
    let xp = gamification::get_setting_i64(&db.conn, "gamification.xpDailyJournal", 15);
    let reward = gamification::award_xp_idempotent(
        &db.conn,
        &format!("daily_journal:{entry_date}"),
        "daily_journal",
        Some(&id),
        xp,
        &format!("Daily journal logged for {entry_date}"),
    )?;
    refresh_daily_stats(&db.conn, &entry_date)?;
    Ok(json!({ "id": id, "entry_date": entry_date, "reward": reward }))
}

#[tauri::command]
pub fn update_journal_entry(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = str_field(&payload, "id", "");
    let existing: (String, i64, i64) = db.conn
        .query_row("SELECT entry_date, start_minute, end_minute FROM journal_entries WHERE id = ?1", params![id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .optional()?
        .ok_or_else(|| RegainError::NotFound("Journal entry not found".into()))?;
    let sm = opt_i64_field(&payload, "start_minute")
        .or_else(|| opt_str_field(&payload, "start_time").and_then(|s| hhmm_to_mins(&s)))
        .unwrap_or(existing.1);
    let em = opt_i64_field(&payload, "end_minute")
        .or_else(|| opt_str_field(&payload, "end_time").and_then(|s| hhmm_to_mins(&s)))
        .unwrap_or(existing.2);
    if em <= sm {
        return Err(RegainError::Validation("End time must be after start time".into()));
    }
    let tags_str = payload.get("tags").map(|t| t.to_string());
    let exclude = payload.get("exclude_from_ai").and_then(|v| v.as_bool()).map(|b| if b { 1i64 } else { 0i64 });
    let now = now_utc_iso();
    db.conn.execute(
        "UPDATE journal_entries SET
            start_time = ?2, end_time = ?3, start_minute = ?4, end_minute = ?5,
            title = COALESCE(?6, title),
            description = COALESCE(?7, description),
            notes = COALESCE(?8, notes),
            category = COALESCE(?9, category),
            mood = CASE WHEN ?10 = 1 THEN ?11 ELSE mood END,
            tags = COALESCE(?12, tags),
            exclude_from_ai = COALESCE(?13, exclude_from_ai),
            updated_at = ?14
         WHERE id = ?1",
        params![
            id, mins_to_hhmm(sm), mins_to_hhmm(em), sm, em,
            opt_str_field(&payload, "title"),
            payload.get("description").and_then(|v| v.as_str()).map(String::from),
            payload.get("notes").and_then(|v| v.as_str()).map(String::from),
            opt_str_field(&payload, "category"),
            if payload.get("mood").is_some() { 1 } else { 0 },
            opt_str_field(&payload, "mood"),
            tags_str,
            exclude,
            now
        ],
    )?;
    refresh_daily_stats(&db.conn, &existing.0)?;
    Ok(json!({ "updated": true, "id": id }))
}

#[tauri::command]
pub fn delete_journal_entry(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = str_field(&payload, "id", "");
    let date: Option<String> = db.conn
        .query_row("SELECT entry_date FROM journal_entries WHERE id = ?1", params![id], |r| r.get(0))
        .optional()?;
    db.conn.execute("DELETE FROM journal_entries WHERE id = ?1", params![id])?;
    if let Some(d) = date {
        refresh_daily_stats(&db.conn, &d)?;
    }
    Ok(json!({ "deleted": true }))
}

#[tauri::command]
pub fn merge_journal_entries(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let first_id = str_field(&payload, "first_id", "");
    let second_id = str_field(&payload, "second_id", "");
    let fetch = |id: &str| -> AppResult<(String, i64, i64, String, String, String)> {
        db.conn.query_row(
            "SELECT entry_date, start_minute, end_minute, title, description, notes FROM journal_entries WHERE id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
        ).optional()?.ok_or_else(|| RegainError::NotFound("Journal entry not found".into()))
    };
    let a = fetch(&first_id)?;
    let b = fetch(&second_id)?;
    if a.0 != b.0 {
        return Err(RegainError::Validation("Can only merge entries from the same day".into()));
    }
    let sm = a.1.min(b.1);
    let em = a.2.max(b.2);
    let title = opt_str_field(&payload, "title").unwrap_or_else(|| {
        if a.3 == b.3 { a.3.clone() } else { format!("{} + {}", a.3, b.3) }
    });
    let desc = [a.4, b.4].into_iter().filter(|s| !s.trim().is_empty()).collect::<Vec<_>>().join("\n");
    let notes = [a.5, b.5].into_iter().filter(|s| !s.trim().is_empty()).collect::<Vec<_>>().join("\n");
    let now = now_utc_iso();
    db.conn.execute(
        "UPDATE journal_entries SET start_time = ?2, end_time = ?3, start_minute = ?4, end_minute = ?5,
         title = ?6, description = ?7, notes = ?8, updated_at = ?9 WHERE id = ?1",
        params![first_id, mins_to_hhmm(sm), mins_to_hhmm(em), sm, em, title, desc, notes, now],
    )?;
    db.conn.execute("DELETE FROM journal_entries WHERE id = ?1", params![second_id])?;
    refresh_daily_stats(&db.conn, &a.0)?;
    Ok(json!({ "merged_id": first_id }))
}

#[tauri::command]
pub fn split_journal_entry(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = str_field(&payload, "id", "");
    let row = db.conn.query_row(
        "SELECT entry_date, start_minute, end_minute, title, description, category, subject_id, project_id, mood, tags, source, exclude_from_ai
         FROM journal_entries WHERE id = ?1",
        params![id],
        |r| Ok((
            r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?,
            r.get::<_, String>(3)?, r.get::<_, String>(4)?, r.get::<_, String>(5)?,
            r.get::<_, Option<String>>(6)?, r.get::<_, Option<String>>(7)?,
            r.get::<_, Option<String>>(8)?, r.get::<_, String>(9)?,
            r.get::<_, String>(10)?, r.get::<_, i64>(11)?
        )),
    ).optional()?.ok_or_else(|| RegainError::NotFound("Journal entry not found".into()))?;
    let split_m = opt_i64_field(&payload, "split_minute")
        .or_else(|| opt_str_field(&payload, "split_time").and_then(|s| hhmm_to_mins(&s)))
        .unwrap_or((row.1 + row.2) / 2);
    if split_m <= row.1 || split_m >= row.2 {
        return Err(RegainError::Validation("Split time must fall strictly inside the entry duration".into()));
    }
    let second_title = opt_str_field(&payload, "second_title").unwrap_or_else(|| format!("{} (Part 2)", row.3));
    let new_id = Uuid::new_v4().to_string();
    let now = now_utc_iso();
    db.conn.execute(
        "UPDATE journal_entries SET end_time = ?2, end_minute = ?3, updated_at = ?4 WHERE id = ?1",
        params![id, mins_to_hhmm(split_m), split_m, now],
    )?;
    db.conn.execute(
        "INSERT INTO journal_entries
            (id, entry_date, start_time, end_time, start_minute, end_minute, title, description, category,
             subject_id, project_id, mood, tags, source, exclude_from_ai, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?16)",
        params![
            new_id, row.0, mins_to_hhmm(split_m), mins_to_hhmm(row.2), split_m, row.2,
            second_title, row.4, row.5, row.6, row.7, row.8, row.9, row.10, row.11, now
        ],
    )?;
    refresh_daily_stats(&db.conn, &row.0)?;
    Ok(json!({ "first_id": id, "second_id": new_id }))
}

#[tauri::command]
pub fn get_daily_reflection(state: State<'_, AppState>, payload: Option<Value>) -> AppResult<Option<Value>> {
    let db = lock_db(&state)?;
    let p = payload.unwrap_or_else(|| json!({}));
    let date = opt_str_field(&p, "date").unwrap_or_else(today_utc_date);
    let row = db.conn.query_row(
        "SELECT id, reflection_date, accomplished, went_well, distracted_me, improve_tomorrow,
                mood_rating, is_rest_day, exclude_from_ai, xp_awarded, created_at, updated_at
         FROM daily_reflections WHERE reflection_date = ?1",
        params![date],
        |r| Ok(json!({
            "id": r.get::<_, String>(0)?,
            "reflection_date": r.get::<_, String>(1)?,
            "accomplished": r.get::<_, String>(2)?,
            "went_well": r.get::<_, String>(3)?,
            "distracted_me": r.get::<_, String>(4)?,
            "improve_tomorrow": r.get::<_, String>(5)?,
            "mood_rating": r.get::<_, Option<i64>>(6)?,
            "is_rest_day": r.get::<_, i64>(7)?,
            "exclude_from_ai": r.get::<_, i64>(8)?,
            "xp_awarded": r.get::<_, i64>(9)?,
            "created_at": r.get::<_, String>(10)?,
            "updated_at": r.get::<_, String>(11)?,
        })),
    ).optional()?;
    Ok(row)
}

#[tauri::command]
pub fn save_daily_reflection(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let date = opt_str_field(&payload, "reflection_date").unwrap_or_else(today_utc_date);
    let accomplished = str_field(&payload, "accomplished", "");
    let went_well = str_field(&payload, "went_well", "");
    let distracted_me = str_field(&payload, "distracted_me", "");
    let improve_tomorrow = str_field(&payload, "improve_tomorrow", "");
    let mood_rating = opt_i64_field(&payload, "mood_rating").map(|v| v.clamp(1, 5));
    let is_rest = if bool_field(&payload, "is_rest_day", false) { 1i64 } else { 0i64 };
    let exclude = if bool_field(&payload, "exclude_from_ai", false) { 1i64 } else { 0i64 };
    let now = now_utc_iso();
    let id = Uuid::new_v4().to_string();

    let has_content = !accomplished.trim().is_empty() || !went_well.trim().is_empty() || !improve_tomorrow.trim().is_empty();
    db.conn.execute(
        "INSERT INTO daily_reflections
            (id, reflection_date, accomplished, went_well, distracted_me, improve_tomorrow, mood_rating, is_rest_day, exclude_from_ai, xp_awarded, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)
         ON CONFLICT(reflection_date) DO UPDATE SET
            accomplished = excluded.accomplished,
            went_well = excluded.went_well,
            distracted_me = excluded.distracted_me,
            improve_tomorrow = excluded.improve_tomorrow,
            mood_rating = excluded.mood_rating,
            is_rest_day = excluded.is_rest_day,
            exclude_from_ai = excluded.exclude_from_ai,
            updated_at = excluded.updated_at",
        params![id, date, accomplished, went_well, distracted_me, improve_tomorrow, mood_rating, is_rest, exclude, if has_content { 1 } else { 0 }, now],
    )?;

    let xp_amount = if has_content {
        gamification::get_setting_i64(&db.conn, "gamification.xpDailyReflection", 15)
    } else {
        0
    };
    let reward = gamification::award_xp_idempotent(
        &db.conn,
        &format!("reflection:{date}"),
        "daily_reflection",
        Some(&date),
        xp_amount,
        &format!("Completed daily reflection for {date}"),
    )?;
    refresh_daily_stats(&db.conn, &date)?;
    Ok(json!({ "saved": true, "reflection_date": date, "reward": reward }))
}

// ---------------- Projects & Milestones ----------------

#[tauri::command]
pub fn list_projects(state: State<'_, AppState>) -> AppResult<Vec<Value>> {
    let db = lock_db(&state)?;
    let mut stmt = db.conn.prepare(
        "SELECT id, name, description, category, status, color, start_date, target_date, notes, progress_override, created_at, updated_at
         FROM projects ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'paused' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END, updated_at DESC",
    )?;
    let projs: Vec<(String, String, String, String, String, String, Option<String>, Option<String>, String, Option<i64>, String, String)> = stmt
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?, r.get(10)?, r.get(11)?)))?
        .collect::<Result<_, _>>()?;
    let mut out = Vec::new();
    for (id, name, desc, cat, status, color, start, target, notes, p_ovr, created, updated) in projs {
        let mut m_stmt = db.conn.prepare(
            "SELECT id, project_id, title, description, due_date, is_completed, completed_at, sort_order, xp_awarded, created_at
             FROM project_milestones WHERE project_id = ?1 ORDER BY sort_order ASC, created_at ASC",
        )?;
        let milestones: Vec<Value> = m_stmt
            .query_map(params![id], |r| Ok(json!({
                "id": r.get::<_, String>(0)?,
                "project_id": r.get::<_, String>(1)?,
                "title": r.get::<_, String>(2)?,
                "description": r.get::<_, String>(3)?,
                "due_date": r.get::<_, Option<String>>(4)?,
                "is_completed": r.get::<_, i64>(5)?,
                "completed_at": r.get::<_, Option<String>>(6)?,
                "sort_order": r.get::<_, i64>(7)?,
                "xp_awarded": r.get::<_, i64>(8)?,
                "created_at": r.get::<_, String>(9)?,
            })))?
            .collect::<Result<_, _>>()?;
        let m_tot = milestones.len() as i64;
        let m_done = milestones.iter().filter(|m| m.get("is_completed").and_then(|v| v.as_i64()) == Some(1)).count() as i64;
        let (t_tot, t_done): (i64, i64) = db.conn.query_row(
            "SELECT COUNT(*), COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0) FROM tasks WHERE project_id = ?1",
            params![id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let focus_sec: i64 = db.conn.query_row(
            "SELECT COALESCE(SUM(actual_duration_sec), 0) FROM focus_sessions WHERE project_id = ?1 AND status = 'completed'",
            params![id],
            |r| r.get(0),
        )?;
        let journal_min: i64 = db.conn.query_row(
            "SELECT COALESCE(SUM(end_minute - start_minute), 0) FROM journal_entries WHERE project_id = ?1",
            params![id],
            |r| r.get(0),
        )?;
        let coding_sec: i64 = db.conn.query_row(
            "SELECT COALESCE(SUM(duration_sec), 0) FROM coding_activity WHERE project_id = ?1",
            params![id],
            |r| r.get(0),
        )?;
        let pct = p_ovr.unwrap_or_else(|| {
            if status == "completed" {
                100
            } else if m_tot > 0 {
                (m_done * 100) / m_tot
            } else if t_tot > 0 {
                (t_done * 100) / t_tot
            } else {
                0
            }
        });
        out.push(json!({
            "id": id, "name": name, "description": desc, "category": cat, "status": status,
            "color": color, "start_date": start, "target_date": target, "notes": notes,
            "progress_override": p_ovr, "created_at": created, "updated_at": updated,
            "milestones": milestones, "milestones_total": m_tot, "milestones_completed": m_done,
            "tasks_total": t_tot, "tasks_completed": t_done,
            "focus_seconds": focus_sec, "journal_minutes": journal_min, "coding_seconds": coding_sec,
            "progress_pct": pct
        }));
    }
    Ok(out)
}

#[tauri::command]
pub fn create_project(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let name = str_field(&payload, "name", "").trim().to_string();
    if name.is_empty() {
        return Err(RegainError::Validation("Project name is required".into()));
    }
    let id = Uuid::new_v4().to_string();
    let now = now_utc_iso();
    db.conn.execute(
        "INSERT INTO projects (id, name, description, category, status, color, start_date, target_date, notes, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?6, ?7, ?8, ?9, ?9)",
        params![
            id, name, str_field(&payload, "description", ""),
            str_field(&payload, "category", "Personal Software Projects"),
            str_field(&payload, "color", "#2DD4BF"),
            opt_str_field(&payload, "start_date"),
            opt_str_field(&payload, "target_date"),
            str_field(&payload, "notes", ""),
            now
        ],
    )?;
    Ok(json!({ "id": id, "name": name }))
}

#[tauri::command]
pub fn update_project(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = str_field(&payload, "id", "");
    db.conn.execute(
        "UPDATE projects SET
            name = COALESCE(?2, name),
            description = COALESCE(?3, description),
            category = COALESCE(?4, category),
            status = COALESCE(?5, status),
            color = COALESCE(?6, color),
            start_date = CASE WHEN ?7 = 1 THEN ?8 ELSE start_date END,
            target_date = CASE WHEN ?9 = 1 THEN ?10 ELSE target_date END,
            notes = COALESCE(?11, notes),
            updated_at = ?12
         WHERE id = ?1",
        params![
            id,
            opt_str_field(&payload, "name"),
            payload.get("description").and_then(|v| v.as_str()).map(String::from),
            opt_str_field(&payload, "category"),
            opt_str_field(&payload, "status"),
            opt_str_field(&payload, "color"),
            if payload.get("start_date").is_some() { 1 } else { 0 },
            opt_str_field(&payload, "start_date"),
            if payload.get("target_date").is_some() { 1 } else { 0 },
            opt_str_field(&payload, "target_date"),
            payload.get("notes").and_then(|v| v.as_str()).map(String::from),
            now_utc_iso()
        ],
    )?;
    Ok(json!({ "updated": true, "id": id }))
}

#[tauri::command]
pub fn delete_project(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    db.conn.execute("DELETE FROM projects WHERE id = ?1", params![str_field(&payload, "id", "")])?;
    Ok(json!({ "deleted": true }))
}

#[tauri::command]
pub fn create_milestone(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let project_id = str_field(&payload, "project_id", "");
    let title = str_field(&payload, "title", "").trim().to_string();
    if title.is_empty() {
        return Err(RegainError::Validation("Milestone title is required".into()));
    }
    let id = Uuid::new_v4().to_string();
    let now = now_utc_iso();
    db.conn.execute(
        "INSERT INTO project_milestones (id, project_id, title, description, due_date, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, project_id, title, str_field(&payload, "description", ""), opt_str_field(&payload, "due_date"), now],
    )?;
    Ok(json!({ "id": id, "project_id": project_id, "title": title }))
}

#[tauri::command]
pub fn toggle_milestone(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = str_field(&payload, "id", "");
    let (done, title): (i64, String) = db.conn
        .query_row("SELECT is_completed, title FROM project_milestones WHERE id = ?1", params![id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?
        .ok_or_else(|| RegainError::NotFound("Milestone not found".into()))?;
    let next = if done == 1 { 0i64 } else { 1i64 };
    let now = now_utc_iso();
    db.conn.execute(
        "UPDATE project_milestones SET is_completed = ?2, completed_at = ?3, xp_awarded = CASE WHEN ?2 = 1 THEN 1 ELSE xp_awarded END WHERE id = ?1",
        params![id, next, if next == 1 { Some(now) } else { None }],
    )?;
    let reward = if next == 1 {
        let xp = gamification::get_setting_i64(&db.conn, "gamification.xpProjectMilestone", 75);
        Some(gamification::award_xp_idempotent(
            &db.conn,
            &format!("milestone:{id}"),
            "project_milestone",
            Some(&id),
            xp,
            &format!("Completed milestone: {title}"),
        )?)
    } else {
        None
    };
    Ok(json!({ "id": id, "is_completed": next, "reward": reward }))
}

#[tauri::command]
pub fn delete_milestone(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    db.conn.execute("DELETE FROM project_milestones WHERE id = ?1", params![str_field(&payload, "id", "")])?;
    Ok(json!({ "deleted": true }))
}

// ---------------- Coding Activity & Integrations ----------------

#[tauri::command]
pub fn get_coding_summary(state: State<'_, AppState>) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let today = Utc::now().date_naive();
    let today_s = today.format("%Y-%m-%d").to_string();
    let week_s = (today - Duration::days(6)).format("%Y-%m-%d").to_string();
    let month_s = (today - Duration::days(29)).format("%Y-%m-%d").to_string();

    let (total_sec, total_commits): (i64, i64) = db.conn.query_row(
        "SELECT COALESCE(SUM(duration_sec), 0), COALESCE(SUM(commits_count), 0) FROM coding_activity",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let today_sec: i64 = db.conn.query_row("SELECT COALESCE(SUM(duration_sec), 0) FROM coding_activity WHERE activity_date = ?1", params![today_s], |r| r.get(0))?;
    let week_sec: i64 = db.conn.query_row("SELECT COALESCE(SUM(duration_sec), 0) FROM coding_activity WHERE activity_date >= ?1", params![week_s], |r| r.get(0))?;
    let month_sec: i64 = db.conn.query_row("SELECT COALESCE(SUM(duration_sec), 0) FROM coding_activity WHERE activity_date >= ?1", params![month_s], |r| r.get(0))?;

    let mut l_stmt = db.conn.prepare("SELECT language, COALESCE(SUM(duration_sec), 0) FROM coding_activity WHERE duration_sec > 0 GROUP BY language ORDER BY 2 DESC LIMIT 12")?;
    let languages: Vec<Value> = l_stmt.query_map([], |r| {
        let s: i64 = r.get(1)?;
        let pct = if total_sec > 0 { ((s as f64 / total_sec as f64) * 1000.0).round() / 10.0 } else { 0.0 };
        Ok(json!({ "language": r.get::<_, String>(0)?, "seconds": s, "percentage": pct }))
    })?.collect::<Result<_, _>>()?;

    let mut p_stmt = db.conn.prepare("SELECT project_name, COALESCE(SUM(duration_sec), 0), COALESCE(SUM(commits_count), 0) FROM coding_activity GROUP BY project_name ORDER BY 2 DESC, 3 DESC LIMIT 12")?;
    let projects: Vec<Value> = p_stmt.query_map([], |r| {
        let s: i64 = r.get(1)?;
        let pct = if total_sec > 0 { ((s as f64 / total_sec as f64) * 1000.0).round() / 10.0 } else { 0.0 };
        Ok(json!({ "project_name": r.get::<_, String>(0)?, "seconds": s, "commits": r.get::<_, i64>(2)?, "percentage": pct }))
    })?.collect::<Result<_, _>>()?;

    let mut daily = Vec::new();
    for offset in (0..30).rev() {
        let ds = (today - Duration::days(offset)).format("%Y-%m-%d").to_string();
        let (sec, com): (i64, i64) = db.conn.query_row(
            "SELECT COALESCE(SUM(duration_sec), 0), COALESCE(SUM(commits_count), 0) FROM coding_activity WHERE activity_date = ?1",
            params![ds],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        daily.push(json!({ "date": ds, "seconds": sec, "hours": ((sec as f64 / 3600.0) * 100.0).round() / 100.0, "commits": com }));
    }

    let mut h_stmt = db.conn.prepare("SELECT activity_date, COALESCE(SUM(duration_sec), 0) + COALESCE(SUM(commits_count), 0) * 600 FROM coding_activity GROUP BY activity_date ORDER BY activity_date ASC")?;
    let heatmap: Vec<Value> = h_stmt.query_map([], |r| Ok(json!({ "date": r.get::<_, String>(0)?, "value": r.get::<_, i64>(1)? })))?.collect::<Result<_, _>>()?;

    let mut r_stmt = db.conn.prepare(
        "SELECT id, activity_date, provider, project_name, project_id, language, duration_sec, commits_count, external_id, notes, synced_at, created_at
         FROM coding_activity ORDER BY activity_date DESC, created_at DESC LIMIT 80",
    )?;
    let records: Vec<Value> = r_stmt.query_map([], |r| Ok(json!({
        "id": r.get::<_, String>(0)?,
        "activity_date": r.get::<_, String>(1)?,
        "provider": r.get::<_, String>(2)?,
        "project_name": r.get::<_, String>(3)?,
        "project_id": r.get::<_, Option<String>>(4)?,
        "language": r.get::<_, String>(5)?,
        "duration_sec": r.get::<_, i64>(6)?,
        "commits_count": r.get::<_, i64>(7)?,
        "external_id": r.get::<_, Option<String>>(8)?,
        "notes": r.get::<_, String>(9)?,
        "synced_at": r.get::<_, String>(10)?,
        "created_at": r.get::<_, String>(11)?,
    })))?.collect::<Result<_, _>>()?;

    let mut i_stmt = db.conn.prepare("SELECT provider, is_enabled, base_url, username, last_synced_at, last_status, last_error, updated_at FROM integration_configs ORDER BY provider ASC")?;
    let integrations: Vec<Value> = i_stmt.query_map([], |r| {
        let prov: String = r.get(0)?;
        let acct = match prov.as_str() {
            "hackatime" => "hackatime_api_key",
            "wakatime" => "wakatime_api_key",
            _ => "github_token",
        };
        let cred = credentials::get_status(acct);
        Ok(json!({
            "provider": prov,
            "is_enabled": r.get::<_, i64>(1)?,
            "base_url": r.get::<_, String>(2)?,
            "username": r.get::<_, String>(3)?,
            "last_synced_at": r.get::<_, Option<String>>(4)?,
            "last_status": r.get::<_, String>(5)?,
            "last_error": r.get::<_, Option<String>>(6)?,
            "has_credential": cred.configured,
            "credential_hint": cred.hint,
            "updated_at": r.get::<_, String>(7)?,
        }))
    })?.collect::<Result<_, _>>()?;

    Ok(json!({
        "total_seconds": total_sec,
        "today_seconds": today_sec,
        "week_seconds": week_sec,
        "month_seconds": month_sec,
        "total_commits": total_commits,
        "languages": languages,
        "projects": projects,
        "daily_series": daily,
        "heatmap": heatmap,
        "records": records,
        "integrations": integrations,
    }))
}

#[tauri::command]
pub fn add_manual_coding_activity(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = Uuid::new_v4().to_string();
    let date = opt_str_field(&payload, "activity_date").unwrap_or_else(today_utc_date);
    let dur = i64_field(&payload, "duration_sec", 0).max(0);
    let commits = i64_field(&payload, "commits_count", 0).max(0);
    if dur == 0 && commits == 0 {
        return Err(RegainError::Validation("Provide coding duration or commit count".into()));
    }
    let now = now_utc_iso();
    db.conn.execute(
        "INSERT INTO coding_activity (id, activity_date, provider, project_name, project_id, language, duration_sec, commits_count, notes, synced_at, created_at)
         VALUES (?1, ?2, 'manual', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)",
        params![
            id, date, str_field(&payload, "project_name", "General"),
            opt_str_field(&payload, "project_id"),
            str_field(&payload, "language", "TypeScript"),
            dur, commits, str_field(&payload, "notes", ""), now
        ],
    )?;
    let _ = gamification::evaluate_achievements(&db.conn)?;
    let _ = gamification::recompute_user_totals(&db.conn)?;
    refresh_daily_stats(&db.conn, &date)?;
    Ok(json!({ "id": id, "activity_date": date }))
}

#[tauri::command]
pub fn delete_coding_activity(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    db.conn.execute("DELETE FROM coding_activity WHERE id = ?1", params![str_field(&payload, "id", "")])?;
    Ok(json!({ "deleted": true }))
}

#[tauri::command]
pub fn save_integration_config(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let provider = str_field(&payload, "provider", "");
    let acct = match provider.as_str() {
        "hackatime" => "hackatime_api_key",
        "wakatime" => "wakatime_api_key",
        "github" => "github_token",
        _ => return Err(RegainError::Validation("Unsupported provider".into())),
    };
    if let Some(secret) = opt_str_field(&payload, "api_key") {
        credentials::set_secret(acct, &secret)?;
    }
    if bool_field(&payload, "clear_credential", false) {
        credentials::delete_secret(acct)?;
    }
    let db = lock_db(&state)?;
    db.conn.execute(
        "UPDATE integration_configs SET
            is_enabled = COALESCE(?2, is_enabled),
            base_url = COALESCE(?3, base_url),
            username = COALESCE(?4, username),
            updated_at = ?5
         WHERE provider = ?1",
        params![
            provider,
            payload.get("is_enabled").and_then(|v| v.as_bool()).map(|b| if b { 1i64 } else { 0i64 }),
            opt_str_field(&payload, "base_url"),
            payload.get("username").and_then(|v| v.as_str()).map(String::from),
            now_utc_iso()
        ],
    )?;
    Ok(json!({ "saved": true, "provider": provider }))
}

#[tauri::command]
pub async fn sync_coding_integration(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let provider = str_field(&payload, "provider", "");
    let (base_url, username) = {
        let db = lock_db(&state)?;
        db.conn.query_row(
            "SELECT base_url, username FROM integration_configs WHERE provider = ?1",
            params![provider],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )?
    };
    let end = Utc::now().date_naive();
    let start = end - Duration::days(13);
    let result = match provider.as_str() {
        "hackatime" => {
            let key = credentials::get_secret("hackatime_api_key")
                .ok_or_else(|| RegainError::Provider("Hackatime API key is not configured.".into()))?;
            integrations::fetch_wakatime_like("hackatime", &base_url, &key, &start.format("%Y-%m-%d").to_string(), &end.format("%Y-%m-%d").to_string()).await
        }
        "wakatime" => {
            let key = credentials::get_secret("wakatime_api_key")
                .ok_or_else(|| RegainError::Provider("WakaTime API key is not configured.".into()))?;
            integrations::fetch_wakatime_like("wakatime", &base_url, &key, &start.format("%Y-%m-%d").to_string(), &end.format("%Y-%m-%d").to_string()).await
        }
        "github" => {
            let tok = credentials::get_secret("github_token");
            integrations::fetch_github_events(&base_url, &username, tok.as_deref()).await
        }
        _ => Err(RegainError::Validation("Unsupported provider".into())),
    };

    let now = now_utc_iso();
    let db = lock_db(&state)?;
    match result {
        Ok(rows) => {
            let mut synced = 0i64;
            for r in rows {
                db.conn.execute(
                    "INSERT INTO coding_activity (id, activity_date, provider, project_name, language, duration_sec, commits_count, external_id, synced_at, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)
                     ON CONFLICT(provider, external_id) DO UPDATE SET
                        duration_sec = excluded.duration_sec,
                        commits_count = excluded.commits_count,
                        synced_at = excluded.synced_at",
                    params![Uuid::new_v4().to_string(), r.activity_date, provider, r.project_name, r.language, r.duration_sec, r.commits_count, r.external_id, now],
                )?;
                synced += 1;
            }
            db.conn.execute(
                "UPDATE integration_configs SET is_enabled = 1, last_synced_at = ?2, last_status = 'connected', last_error = NULL, updated_at = ?2 WHERE provider = ?1",
                params![provider, now],
            )?;
            let _ = gamification::evaluate_achievements(&db.conn);
            Ok(json!({ "synced_rows": synced, "status": "connected" }))
        }
        Err(e) => {
            let msg = e.to_string();
            db.conn.execute(
                "UPDATE integration_configs SET last_status = 'error', last_error = ?2, updated_at = ?3 WHERE provider = ?1",
                params![provider, msg, now],
            )?;
            Err(e)
        }
    }
}

// ---------------- Gamification ----------------

fn ensure_quests(conn: &Connection, today: NaiveDate) -> AppResult<(String, String)> {
    let day_key = today.format("%Y-%m-%d").to_string();
    let iso = today.iso_week();
    let week_key = format!("{}-W{:02}", iso.year(), iso.week());
    let now = now_utc_iso();
    let xp_daily = gamification::get_setting_i64(conn, "gamification.xpDailyMission", 30);
    let xp_weekly = gamification::get_setting_i64(conn, "gamification.xpWeeklyRoutine", 100);

    let daily_defs = [
        ("DAILY_FOCUS_60", "Deep Hour", "Accumulate 60 minutes of focused work today.", "today_focus_minutes", 60, xp_daily),
        ("DAILY_TASKS_3", "Steady Execution", "Complete 3 planned tasks scheduled for today.", "today_tasks_completed", 3, xp_daily),
        ("DAILY_JOURNAL_2", "Log the Day", "Record at least 2 hourly journal entries today.", "today_journal_entries", 2, 20),
    ];
    for (code, title, desc, metric, target, xp) in daily_defs {
        conn.execute(
            "INSERT OR IGNORE INTO quests (id, quest_type, period_key, code, title, description, metric, target_value, xp_reward, created_at)
             VALUES (?1, 'daily', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![Uuid::new_v4().to_string(), day_key, code, title, desc, metric, target, xp, now],
        )?;
    }

    let weekly_defs = [
        ("WEEKLY_CONSISTENT_5", "Consistent Week", "Record verified focus or journal activity on 5 days this week.", "week_active_days", 5, xp_weekly),
        ("WEEKLY_FOCUS_600", "Ten-Hour Horizon", "Reach 600 minutes (10 hours) of verified focus this week.", "week_focus_minutes", 600, xp_weekly),
        ("WEEKLY_REFLECT_4", "Mindful Review", "Complete 4 end-of-day reflections this week.", "week_reflections", 4, 60),
    ];
    for (code, title, desc, metric, target, xp) in weekly_defs {
        conn.execute(
            "INSERT OR IGNORE INTO quests (id, quest_type, period_key, code, title, description, metric, target_value, xp_reward, created_at)
             VALUES (?1, 'weekly', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            params![Uuid::new_v4().to_string(), week_key, code, title, desc, metric, target, xp, now],
        )?;
    }
    Ok((day_key, week_key))
}

fn quest_metric_value(conn: &Connection, metric: &str, today: NaiveDate) -> i64 {
    let day = today.format("%Y-%m-%d").to_string();
    let monday = today - Duration::days(today.weekday().num_days_from_monday() as i64);
    let week_start = monday.format("%Y-%m-%d").to_string();
    match metric {
        "today_focus_minutes" => conn.query_row("SELECT COALESCE(CAST(SUM(actual_duration_sec)/60 AS INTEGER), 0) FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) = ?1", params![day], |r| r.get(0)).unwrap_or(0),
        "today_tasks_completed" => conn.query_row("SELECT COUNT(*) FROM tasks WHERE scheduled_date = ?1 AND status = 'completed'", params![day], |r| r.get(0)).unwrap_or(0),
        "today_journal_entries" => conn.query_row("SELECT COUNT(*) FROM journal_entries WHERE entry_date = ?1", params![day], |r| r.get(0)).unwrap_or(0),
        "week_focus_minutes" => conn.query_row("SELECT COALESCE(CAST(SUM(actual_duration_sec)/60 AS INTEGER), 0) FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) >= ?1", params![week_start], |r| r.get(0)).unwrap_or(0),
        "week_reflections" => conn.query_row("SELECT COUNT(*) FROM daily_reflections WHERE reflection_date >= ?1 AND (accomplished != '' OR went_well != '' OR improve_tomorrow != '')", params![week_start], |r| r.get(0)).unwrap_or(0),
        "week_active_days" => conn.query_row(
            "SELECT COUNT(*) FROM (
                SELECT substr(started_at, 1, 10) AS d FROM focus_sessions WHERE status = 'completed' AND substr(started_at, 1, 10) >= ?1
                UNION SELECT entry_date AS d FROM journal_entries WHERE entry_date >= ?1
                UNION SELECT reflection_date AS d FROM daily_reflections WHERE reflection_date >= ?1
            )", params![week_start], |r| r.get(0)).unwrap_or(0),
        _ => 0,
    }
}

#[tauri::command]
pub fn get_gamification_overview(state: State<'_, AppState>) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let today = Utc::now().date_naive();
    let (day_key, week_key) = ensure_quests(&db.conn, today)?;
    let _ = gamification::evaluate_achievements(&db.conn)?;
    let _ = gamification::recompute_user_totals(&db.conn)?;
    let user = read_user_json(&db.conn)?;

    let load_quests = |pk: &str| -> AppResult<Vec<Value>> {
        let mut stmt = db.conn.prepare(
            "SELECT id, quest_type, period_key, code, title, description, metric, target_value, xp_reward, claimed_at
             FROM quests WHERE period_key = ?1 ORDER BY created_at ASC",
        )?;
        let rows = stmt.query_map(params![pk], |r| {
            let metric: String = r.get(6)?;
            let target: i64 = r.get(7)?;
            let current = quest_metric_value(&db.conn, &metric, today);
            let pct = ((current * 100) / target.max(1)).clamp(0, 100);
            Ok(json!({
                "id": r.get::<_, String>(0)?,
                "quest_type": r.get::<_, String>(1)?,
                "period_key": r.get::<_, String>(2)?,
                "code": r.get::<_, String>(3)?,
                "title": r.get::<_, String>(4)?,
                "description": r.get::<_, String>(5)?,
                "metric": metric,
                "target_value": target,
                "current_value": current,
                "progress_pct": pct,
                "completed": current >= target,
                "xp_reward": r.get::<_, i64>(8)?,
                "claimed_at": r.get::<_, Option<String>>(9)?,
            }))
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    };

    let daily_quests = load_quests(&day_key)?;
    let weekly_missions = load_quests(&week_key)?;

    let mut a_stmt = db.conn.prepare(
        "SELECT a.id, a.code, a.title, a.description, a.category, a.icon, a.tier, a.xp_reward, a.condition_type, a.condition_target,
                ua.unlocked_at, COALESCE(ua.notified, 0)
         FROM achievements a
         LEFT JOIN user_achievements ua ON ua.achievement_id = a.id AND ua.user_id = 'local-user'
         ORDER BY a.sort_order ASC",
    )?;
    let achievements: Vec<Value> = a_stmt.query_map([], |r| {
        let cond: String = r.get(8)?;
        let target: i64 = r.get(9)?;
        let unlocked_at: Option<String> = r.get(10)?;
        let current = gamification::metric_value(&db.conn, &cond);
        let pct = if unlocked_at.is_some() { 100 } else { ((current * 100) / target.max(1)).clamp(0, 100) };
        Ok(json!({
            "id": r.get::<_, String>(0)?,
            "code": r.get::<_, String>(1)?,
            "title": r.get::<_, String>(2)?,
            "description": r.get::<_, String>(3)?,
            "category": r.get::<_, String>(4)?,
            "icon": r.get::<_, String>(5)?,
            "tier": r.get::<_, String>(6)?,
            "xp_reward": r.get::<_, i64>(7)?,
            "condition_type": cond,
            "condition_target": target,
            "current_value": current,
            "progress_pct": pct,
            "unlocked": unlocked_at.is_some(),
            "unlocked_at": unlocked_at,
            "notified": r.get::<_, i64>(11)? == 1,
        }))
    })?.collect::<Result<_, _>>()?;

    let unlocked_count = achievements.iter().filter(|a| a.get("unlocked") == Some(&Value::Bool(true))).count();
    let total_achievements = achievements.len();

    let mut x_stmt = db.conn.prepare("SELECT id, idempotency_key, source_type, source_id, amount, reason, created_at FROM xp_transactions ORDER BY created_at DESC LIMIT 30")?;
    let recent_xp: Vec<Value> = x_stmt.query_map([], |r| Ok(json!({
        "id": r.get::<_, String>(0)?,
        "idempotency_key": r.get::<_, String>(1)?,
        "source_type": r.get::<_, String>(2)?,
        "source_id": r.get::<_, Option<String>>(3)?,
        "amount": r.get::<_, i64>(4)?,
        "reason": r.get::<_, String>(5)?,
        "created_at": r.get::<_, String>(6)?,
    })))?.collect::<Result<_, _>>()?;

    let monday = today - Duration::days(today.weekday().num_days_from_monday() as i64);
    let rest_days_this_week: i64 = db.conn.query_row(
        "SELECT COUNT(*) FROM daily_reflections WHERE reflection_date >= ?1 AND is_rest_day = 1",
        params![monday.format("%Y-%m-%d").to_string()],
        |r| r.get(0),
    )?;

    Ok(json!({
        "user": user,
        "daily_quests": daily_quests,
        "weekly_missions": weekly_missions,
        "achievements": achievements,
        "recent_xp": recent_xp,
        "unlocked_count": unlocked_count,
        "total_achievements": total_achievements,
        "rest_days_this_week": rest_days_this_week,
    }))
}

#[tauri::command]
pub fn claim_quest(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let id = str_field(&payload, "id", "");
    let row: (String, String, String, String, String, i64, i64, Option<String>) = db.conn.query_row(
        "SELECT quest_type, period_key, code, title, metric, target_value, xp_reward, claimed_at FROM quests WHERE id = ?1",
        params![id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)),
    ).optional()?.ok_or_else(|| RegainError::NotFound("Quest not found".into()))?;
    if row.7.is_some() {
        return Err(RegainError::Validation("Quest reward has already been claimed".into()));
    }
    let current = quest_metric_value(&db.conn, &row.4, Utc::now().date_naive());
    if current < row.5 {
        return Err(RegainError::Validation("Quest target not yet completed".into()));
    }
    let now = now_utc_iso();
    db.conn.execute("UPDATE quests SET claimed_at = ?2 WHERE id = ?1 AND claimed_at IS NULL", params![id, now])?;
    let source_type = if row.0 == "weekly" { "weekly_mission" } else { "daily_quest" };
    let reward = gamification::award_xp_idempotent(
        &db.conn,
        &format!("quest:{}:{}", row.1, row.2),
        source_type,
        Some(&id),
        row.6,
        &format!("Claimed {}: {}", row.0, row.3),
    )?;
    Ok(json!({ "claimed": true, "reward": reward }))
}

#[tauri::command]
pub fn mark_achievements_notified(state: State<'_, AppState>) -> AppResult<Value> {
    let db = lock_db(&state)?;
    db.conn.execute("UPDATE user_achievements SET notified = 1 WHERE notified = 0", [])?;
    Ok(json!({ "ok": true }))
}

// ---------------- Analytics & Test Scores ----------------

#[tauri::command]
pub fn get_analytics(state: State<'_, AppState>, payload: Option<Value>) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let p = payload.unwrap_or_else(|| json!({}));
    let days = i64_field(&p, "days", 14).clamp(7, 365);
    let subject_id = opt_str_field(&p, "subject_id");
    let project_id = opt_str_field(&p, "project_id");
    let category = opt_str_field(&p, "category");

    let end = Utc::now().date_naive();
    let start = end - Duration::days(days - 1);
    let start_s = start.format("%Y-%m-%d").to_string();
    let end_s = end.format("%Y-%m-%d").to_string();

    let (focus_sec, focus_cnt): (i64, i64) = db.conn.query_row(
        "SELECT COALESCE(SUM(actual_duration_sec), 0), COUNT(*) FROM focus_sessions
         WHERE status = 'completed' AND substr(started_at, 1, 10) BETWEEN ?1 AND ?2
           AND (?3 IS NULL OR subject_id = ?3) AND (?4 IS NULL OR project_id = ?4) AND (?5 IS NULL OR category = ?5)",
        params![start_s, end_s, subject_id, project_id, category],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let (tasks_planned, tasks_completed, planned_min): (i64, i64, i64) = db.conn.query_row(
        "SELECT COUNT(*), COALESCE(SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END), 0),
                COALESCE(SUM(CASE WHEN start_minute IS NOT NULL AND end_minute IS NOT NULL THEN end_minute - start_minute ELSE 0 END), 0)
         FROM tasks WHERE scheduled_date BETWEEN ?1 AND ?2 AND status != 'rest'
           AND (?3 IS NULL OR subject_id = ?3) AND (?4 IS NULL OR project_id = ?4) AND (?5 IS NULL OR category = ?5)",
        params![start_s, end_s, subject_id, project_id, category],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    let (journal_days, journal_min): (i64, i64) = db.conn.query_row(
        "SELECT COUNT(DISTINCT entry_date), COALESCE(SUM(end_minute - start_minute), 0)
         FROM journal_entries WHERE entry_date BETWEEN ?1 AND ?2
           AND (?3 IS NULL OR subject_id = ?3) AND (?4 IS NULL OR project_id = ?4) AND (?5 IS NULL OR category = ?5)",
        params![start_s, end_s, subject_id, project_id, category],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    let coding_sec: i64 = db.conn.query_row(
        "SELECT COALESCE(SUM(duration_sec), 0) FROM coding_activity WHERE activity_date BETWEEN ?1 AND ?2 AND (?3 IS NULL OR project_id = ?3)",
        params![start_s, end_s, project_id],
        |r| r.get(0),
    )?;
    let interruptions_cnt: i64 = db.conn.query_row(
        "SELECT COUNT(*) FROM interruptions WHERE substr(occurred_at, 1, 10) BETWEEN ?1 AND ?2",
        params![start_s, end_s],
        |r| r.get(0),
    )?;
    let app_usage_sec: i64 = db.conn.query_row(
        "SELECT COALESCE(SUM(duration_sec), 0) FROM app_usage WHERE recorded_date BETWEEN ?1 AND ?2",
        params![start_s, end_s],
        |r| r.get(0),
    )?;

    let mut daily_series = Vec::new();
    let mut week_buckets: std::collections::BTreeMap<String, (i64, i64, i64, i64)> =
        std::collections::BTreeMap::new();
    let mut month_buckets: std::collections::BTreeMap<String, (i64, i64)> =
        std::collections::BTreeMap::new();
    let plot_days = days.min(90);
    for off in (0..days).rev() {
        let day_dt = end - Duration::days(off);
        let ds = day_dt.format("%Y-%m-%d").to_string();
        let fs: i64 = db.conn.query_row(
            "SELECT COALESCE(SUM(actual_duration_sec), 0) FROM focus_sessions WHERE status='completed' AND substr(started_at,1,10)=?1
             AND (?2 IS NULL OR subject_id=?2) AND (?3 IS NULL OR project_id=?3) AND (?4 IS NULL OR category=?4)",
            params![ds, subject_id, project_id, category], |r| r.get(0))?;
        let cs: i64 = db.conn.query_row("SELECT COALESCE(SUM(duration_sec), 0) FROM coding_activity WHERE activity_date=?1 AND (?2 IS NULL OR project_id=?2)", params![ds, project_id], |r| r.get(0))?;
        let (tp, tc): (i64, i64) = db.conn.query_row("SELECT COUNT(*), COALESCE(SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END),0) FROM tasks WHERE scheduled_date=?1 AND status!='rest'", params![ds], |r| Ok((r.get(0)?, r.get(1)?)))?;

        let iso = day_dt.iso_week();
        let week_key = format!("{}-W{:02}", iso.year(), iso.week());
        let wb = week_buckets.entry(week_key).or_insert((0, 0, 0, 0));
        wb.0 += fs;
        wb.1 += cs;
        wb.2 += tp;
        wb.3 += tc;

        let month_key = day_dt.format("%Y-%m").to_string();
        let mb = month_buckets.entry(month_key).or_insert((0, 0));
        mb.0 += fs;
        mb.1 += cs;

        if off < plot_days {
            let pm: i64 = db.conn.query_row(
                "SELECT COALESCE(SUM(end_minute - start_minute), 0) FROM tasks WHERE scheduled_date=?1 AND start_minute IS NOT NULL AND end_minute IS NOT NULL AND status!='rest'
                 AND (?2 IS NULL OR subject_id=?2) AND (?3 IS NULL OR project_id=?3) AND (?4 IS NULL OR category=?4)",
                params![ds, subject_id, project_id, category], |r| r.get(0))?;
            let jm: i64 = db.conn.query_row(
                "SELECT COALESCE(SUM(end_minute - start_minute), 0) FROM journal_entries WHERE entry_date=?1
                 AND (?2 IS NULL OR subject_id=?2) AND (?3 IS NULL OR project_id=?3) AND (?4 IS NULL OR category=?4)",
                params![ds, subject_id, project_id, category], |r| r.get(0))?;
            let ic: i64 = db.conn.query_row("SELECT COUNT(*) FROM interruptions WHERE substr(occurred_at,1,10)=?1", params![ds], |r| r.get(0))?;
            daily_series.push(json!({
                "date": ds,
                "focus_hours": ((fs as f64 / 3600.0) * 100.0).round() / 100.0,
                "planned_hours": ((pm as f64 / 60.0) * 100.0).round() / 100.0,
                "actual_hours": ((jm.max(fs / 60) as f64 / 60.0) * 100.0).round() / 100.0,
                "coding_hours": ((cs as f64 / 3600.0) * 100.0).round() / 100.0,
                "interruptions": ic,
                "tasks_completed": tc,
                "tasks_planned": tp,
            }));
        }
    }

    let weekly_series: Vec<Value> = week_buckets
        .into_iter()
        .map(|(week, (f, c, planned, done))| {
            let rate = if planned > 0 {
                Some(((done as f64 / planned as f64) * 100.0).round() as i64)
            } else {
                None
            };
            json!({
                "week": week,
                "focus_hours": ((f as f64 / 3600.0) * 100.0).round() / 100.0,
                "coding_hours": ((c as f64 / 3600.0) * 100.0).round() / 100.0,
                "completion_rate": rate,
            })
        })
        .collect();

    let monthly_series: Vec<Value> = month_buckets
        .into_iter()
        .map(|(month, (f, c))| {
            json!({
                "month": month,
                "focus_hours": ((f as f64 / 3600.0) * 100.0).round() / 100.0,
                "coding_hours": ((c as f64 / 3600.0) * 100.0).round() / 100.0,
            })
        })
        .collect();

    let mut s_stmt = db.conn.prepare(
        "SELECT s.id, s.name, s.code, s.color, s.target_hours_week,
                COALESCE((SELECT SUM(actual_duration_sec) FROM focus_sessions f WHERE f.subject_id=s.id AND f.status='completed' AND substr(f.started_at,1,10) BETWEEN ?1 AND ?2), 0),
                COALESCE((SELECT COUNT(DISTINCT substr(started_at,1,10)) FROM focus_sessions f WHERE f.subject_id=s.id AND f.status='completed' AND substr(f.started_at,1,10) BETWEEN ?1 AND ?2), 0),
                COALESCE((SELECT COUNT(*) FROM test_scores ts WHERE ts.subject_id=s.id), 0),
                (SELECT AVG((ts.score / ts.max_score) * 100.0) FROM test_scores ts WHERE ts.subject_id=s.id),
                (SELECT (ts.score / ts.max_score) * 100.0 FROM test_scores ts WHERE ts.subject_id=s.id ORDER BY ts.test_date DESC, ts.created_at DESC LIMIT 1)
         FROM subjects s ORDER BY s.sort_order ASC",
    )?;
    let subj_raw: Vec<(String, String, String, String, f64, i64, i64, i64, Option<f64>, Option<f64>)> =
        s_stmt.query_map(params![start_s, end_s], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?)))?.collect::<Result<_, _>>()?;
    let tot_subj_sec: i64 = subj_raw.iter().map(|x| x.5).sum();
    let subject_distribution: Vec<Value> = subj_raw.iter().filter(|x| x.5 > 0).map(|x| json!({
        "subject_id": x.0, "name": x.1, "color": x.3, "seconds": x.5,
        "hours": ((x.5 as f64 / 3600.0) * 100.0).round() / 100.0,
        "target_hours_week": x.4,
        "percentage": if tot_subj_sec > 0 { ((x.5 as f64 / tot_subj_sec as f64) * 1000.0).round() / 10.0 } else { 0.0 }
    })).collect();
    let study_vs_scores: Vec<Value> = subj_raw.iter().map(|x| json!({
        "subject_id": x.0, "name": x.1, "code": x.2, "color": x.3,
        "study_hours": ((x.5 as f64 / 3600.0) * 100.0).round() / 100.0,
        "active_days": x.6,
        "test_count": x.7,
        "avg_score_pct": x.8.map(|v| (v * 10.0).round() / 10.0),
        "latest_score_pct": x.9.map(|v| (v * 10.0).round() / 10.0),
    })).collect();

    let mut c_stmt = db.conn.prepare(
        "SELECT category, SUM(mins) FROM (
            SELECT category, CAST(ROUND(actual_duration_sec / 60.0) AS INTEGER) AS mins FROM focus_sessions WHERE status='completed' AND substr(started_at,1,10) BETWEEN ?1 AND ?2
            UNION ALL
            SELECT category, (end_minute - start_minute) AS mins FROM journal_entries WHERE entry_date BETWEEN ?1 AND ?2 AND focus_session_id IS NULL
         ) GROUP BY category HAVING SUM(mins) > 0 ORDER BY 2 DESC",
    )?;
    let cats: Vec<(String, i64)> = c_stmt.query_map(params![start_s, end_s], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
    let tot_cat: i64 = cats.iter().map(|c| c.1).sum();
    let category_color = |cat: &str| -> &'static str {
        match cat {
            "JEE Study" => "#2DD4BF",
            "School" => "#60A5FA",
            "Tuition" => "#818CF8",
            "Coding" => "#34D399",
            "Personal Projects" => "#38BDF8",
            "Digital Art" => "#C084FC",
            "Exercise" => "#FBBF24",
            "Break" => "#94A3B8",
            "Personal" => "#A1A1AA",
            _ => "#2DD4BF",
        }
    };
    let category_distribution: Vec<Value> = cats.into_iter().map(|(cat, mins)| {
        let color = category_color(&cat);
        json!({
            "category": cat, "color": color, "minutes": mins,
            "hours": ((mins as f64 / 60.0) * 100.0).round() / 100.0,
            "percentage": if tot_cat > 0 { ((mins as f64 / tot_cat as f64) * 1000.0).round() / 10.0 } else { 0.0 }
        })
    }).collect();

    let mut au_stmt = db.conn.prepare("SELECT process_name, category, MAX(is_distracting), SUM(duration_sec) FROM app_usage WHERE recorded_date BETWEEN ?1 AND ?2 GROUP BY process_name ORDER BY 4 DESC LIMIT 12")?;
    let app_usage_breakdown: Vec<Value> = au_stmt.query_map(params![start_s, end_s], |r| Ok(json!({
        "process_name": r.get::<_, String>(0)?, "category": r.get::<_, String>(1)?,
        "is_distracting": r.get::<_, i64>(2)? == 1, "seconds": r.get::<_, i64>(3)?
    })))?.collect::<Result<_, _>>()?;

    let mut df_stmt = db.conn.prepare("SELECT CASE WHEN process_name = '' THEN reason ELSE process_name END, COUNT(*), SUM(CASE WHEN action_taken='closed_app' THEN 1 ELSE 0 END) FROM interruptions WHERE substr(occurred_at,1,10) BETWEEN ?1 AND ?2 GROUP BY 1 ORDER BY 2 DESC LIMIT 10")?;
    let distraction_frequency: Vec<Value> = df_stmt.query_map(params![start_s, end_s], |r| Ok(json!({
        "process_name": r.get::<_, String>(0)?, "count": r.get::<_, i64>(1)?, "closed_count": r.get::<_, i64>(2)?
    })))?.collect::<Result<_, _>>()?;

    let mut hm_stmt = db.conn.prepare(
        "SELECT d, SUM(val) FROM (
            SELECT substr(started_at,1,10) AS d, CAST(actual_duration_sec/60 AS INTEGER) AS val FROM focus_sessions WHERE status='completed'
            UNION ALL
            SELECT entry_date AS d, (end_minute - start_minute) AS val FROM journal_entries WHERE focus_session_id IS NULL
         ) GROUP BY d ORDER BY d ASC",
    )?;
    let heatmap: Vec<Value> = hm_stmt.query_map([], |r| Ok(json!({ "date": r.get::<_, String>(0)?, "value": r.get::<_, i64>(1)? })))?.collect::<Result<_, _>>()?;

    let cur_w_start = (end - Duration::days(6)).format("%Y-%m-%d").to_string();
    let prev_w_start = (end - Duration::days(13)).format("%Y-%m-%d").to_string();
    let prev_w_end = (end - Duration::days(7)).format("%Y-%m-%d").to_string();
    let cur_f: i64 = db.conn.query_row("SELECT COALESCE(SUM(actual_duration_sec),0) FROM focus_sessions WHERE status='completed' AND substr(started_at,1,10) BETWEEN ?1 AND ?2", params![cur_w_start, end_s], |r| r.get(0))?;
    let prev_f: i64 = db.conn.query_row("SELECT COALESCE(SUM(actual_duration_sec),0) FROM focus_sessions WHERE status='completed' AND substr(started_at,1,10) BETWEEN ?1 AND ?2", params![prev_w_start, prev_w_end], |r| r.get(0))?;
    let delta_pct = if prev_f > 0 { Some((((cur_f - prev_f) as f64 / prev_f as f64) * 100.0).round() as i64) } else { None };
    let cur_t: i64 = db.conn.query_row("SELECT COUNT(*) FROM tasks WHERE status='completed' AND scheduled_date BETWEEN ?1 AND ?2", params![cur_w_start, end_s], |r| r.get(0))?;
    let prev_t: i64 = db.conn.query_row("SELECT COUNT(*) FROM tasks WHERE status='completed' AND scheduled_date BETWEEN ?1 AND ?2", params![prev_w_start, prev_w_end], |r| r.get(0))?;
    let cur_c: i64 = db.conn.query_row("SELECT COALESCE(SUM(duration_sec),0) FROM coding_activity WHERE activity_date BETWEEN ?1 AND ?2", params![cur_w_start, end_s], |r| r.get(0))?;
    let prev_c: i64 = db.conn.query_row("SELECT COALESCE(SUM(duration_sec),0) FROM coding_activity WHERE activity_date BETWEEN ?1 AND ?2", params![prev_w_start, prev_w_end], |r| r.get(0))?;
    let cur_i: i64 = db.conn.query_row("SELECT COUNT(*) FROM interruptions WHERE substr(occurred_at,1,10) BETWEEN ?1 AND ?2", params![cur_w_start, end_s], |r| r.get(0))?;
    let prev_i: i64 = db.conn.query_row("SELECT COUNT(*) FROM interruptions WHERE substr(occurred_at,1,10) BETWEEN ?1 AND ?2", params![prev_w_start, prev_w_end], |r| r.get(0))?;

    let routine_rate = if tasks_planned > 0 { Some(((tasks_completed as f64 / tasks_planned as f64) * 100.0).round() as i64) } else { None };
    let has_data = focus_cnt > 0 || tasks_planned > 0 || journal_days > 0 || coding_sec > 0 || interruptions_cnt > 0 || app_usage_sec > 0;

    Ok(json!({
        "range_start": start_s, "range_end": end_s, "days": days, "has_data": has_data,
        "totals": {
            "focus_seconds": focus_sec,
            "avg_daily_focus_seconds": focus_sec / days.max(1),
            "focus_sessions": focus_cnt,
            "planned_minutes": planned_min,
            "actual_minutes": journal_min.max(focus_sec / 60),
            "tasks_planned": tasks_planned,
            "tasks_completed": tasks_completed,
            "routine_completion_rate": routine_rate,
            "journal_days": journal_days,
            "journal_consistency_rate": ((journal_days as f64 / days.max(1) as f64) * 100.0).round() as i64,
            "journal_minutes": journal_min,
            "coding_seconds": coding_sec,
            "interruptions_count": interruptions_cnt,
            "app_usage_seconds": app_usage_sec,
        },
        "weekly_comparison": {
            "current_focus_seconds": cur_f, "previous_focus_seconds": prev_f, "focus_delta_pct": delta_pct,
            "current_tasks_completed": cur_t, "previous_tasks_completed": prev_t,
            "current_coding_seconds": cur_c, "previous_coding_seconds": prev_c,
            "current_interruptions": cur_i, "previous_interruptions": prev_i,
        },
        "daily_series": daily_series,
        "weekly_series": weekly_series,
        "monthly_series": monthly_series,
        "subject_distribution": subject_distribution,
        "category_distribution": category_distribution,
        "app_usage_breakdown": app_usage_breakdown,
        "distraction_frequency": distraction_frequency,
        "heatmap": heatmap,
        "study_vs_scores": study_vs_scores,
    }))
}

#[tauri::command]
pub fn list_test_scores(state: State<'_, AppState>) -> AppResult<Vec<Value>> {
    let db = lock_db(&state)?;
    let mut stmt = db.conn.prepare(
        "SELECT ts.id, ts.subject_id, s.name, ts.title, ts.score, ts.max_score, ts.test_date, ts.notes, ts.created_at
         FROM test_scores ts JOIN subjects s ON s.id = ts.subject_id ORDER BY ts.test_date DESC, ts.created_at DESC",
    )?;
    let rows = stmt.query_map([], |r| {
        let sc: f64 = r.get(4)?;
        let mx: f64 = r.get(5)?;
        Ok(json!({
            "id": r.get::<_, String>(0)?,
            "subject_id": r.get::<_, String>(1)?,
            "subject_name": r.get::<_, String>(2)?,
            "title": r.get::<_, String>(3)?,
            "score": sc,
            "max_score": mx,
            "percentage": ((sc / mx.max(1.0)) * 1000.0).round() / 10.0,
            "test_date": r.get::<_, String>(6)?,
            "notes": r.get::<_, String>(7)?,
            "created_at": r.get::<_, String>(8)?,
        }))
    })?;
    Ok(rows.collect::<Result<_, _>>()?)
}

#[tauri::command]
pub fn create_test_score(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let subject_id = str_field(&payload, "subject_id", "");
    let title = str_field(&payload, "title", "").trim().to_string();
    let score = payload.get("score").and_then(|v| v.as_f64()).unwrap_or(0.0);
    let max_score = payload.get("max_score").and_then(|v| v.as_f64()).unwrap_or(100.0);
    if title.is_empty() || max_score <= 0.0 || score < 0.0 || score > max_score {
        return Err(RegainError::Validation("Provide a valid title, score, and max score".into()));
    }
    let id = Uuid::new_v4().to_string();
    let date = opt_str_field(&payload, "test_date").unwrap_or_else(today_utc_date);
    db.conn.execute(
        "INSERT INTO test_scores (id, subject_id, title, score, max_score, test_date, notes, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
        params![id, subject_id, title, score, max_score, date, str_field(&payload, "notes", ""), now_utc_iso()],
    )?;
    Ok(json!({ "id": id }))
}

#[tauri::command]
pub fn delete_test_score(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    db.conn.execute("DELETE FROM test_scores WHERE id = ?1", params![str_field(&payload, "id", "")])?;
    Ok(json!({ "deleted": true }))
}

// ---------------- Anusasanam AI ----------------

#[tauri::command]
pub fn save_ai_credential(payload: Value) -> AppResult<Value> {
    let key = str_field(&payload, "api_key", "");
    let status = credentials::set_secret("openai_api_key", &key)?;
    Ok(serde_json::to_value(status)?)
}

#[tauri::command]
pub fn clear_ai_credential() -> AppResult<Value> {
    credentials::delete_secret("openai_api_key")?;
    Ok(json!({ "configured": false, "hint": null }))
}

#[tauri::command]
pub async fn list_ollama_models(state: State<'_, AppState>) -> AppResult<Vec<String>> {
    let base_url = {
        let db = lock_db(&state)?;
        read_settings_map(&db.conn)?
            .get("ai.ollamaBaseUrl")
            .and_then(|v| v.as_str())
            .unwrap_or("http://127.0.0.1:11434")
            .to_string()
    };
    ai::list_ollama_models(&base_url).await
}

#[tauri::command]
pub fn list_ai_conversations(state: State<'_, AppState>) -> AppResult<Vec<Value>> {
    let db = lock_db(&state)?;
    let mut stmt = db.conn.prepare(
        "SELECT c.id, c.title, c.feature_type, c.provider, c.model, c.created_at, c.updated_at,
                (SELECT COUNT(*) FROM ai_messages m WHERE m.conversation_id = c.id)
         FROM ai_conversations c ORDER BY c.updated_at DESC LIMIT 50",
    )?;
    let rows = stmt.query_map([], |r| Ok(json!({
        "id": r.get::<_, String>(0)?,
        "title": r.get::<_, String>(1)?,
        "feature_type": r.get::<_, String>(2)?,
        "provider": r.get::<_, String>(3)?,
        "model": r.get::<_, String>(4)?,
        "created_at": r.get::<_, String>(5)?,
        "updated_at": r.get::<_, String>(6)?,
        "message_count": r.get::<_, i64>(7)?,
    })))?.collect::<Result<_, _>>()?;
    Ok(rows)
}

#[tauri::command]
pub fn get_ai_messages(state: State<'_, AppState>, payload: Value) -> AppResult<Vec<Value>> {
    let db = lock_db(&state)?;
    let conv_id = str_field(&payload, "conversation_id", "");
    let mut stmt = db.conn.prepare(
        "SELECT id, conversation_id, role, content, context_summary, proposed_plan, plan_status, created_at
         FROM ai_messages WHERE conversation_id = ?1 ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map(params![conv_id], |r| {
        let cs: Option<String> = r.get(4)?;
        let pp: Option<String> = r.get(5)?;
        Ok(json!({
            "id": r.get::<_, String>(0)?,
            "conversation_id": r.get::<_, String>(1)?,
            "role": r.get::<_, String>(2)?,
            "content": r.get::<_, String>(3)?,
            "context_summary": cs.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
            "proposed_plan": pp.and_then(|s| serde_json::from_str::<Value>(&s).ok()),
            "plan_status": r.get::<_, Option<String>>(6)?,
            "created_at": r.get::<_, String>(7)?,
        }))
    })?.collect::<Result<_, _>>()?;
    Ok(rows)
}

#[tauri::command]
pub fn delete_ai_conversation(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    db.conn.execute("DELETE FROM ai_conversations WHERE id = ?1", params![str_field(&payload, "id", "")])?;
    Ok(json!({ "deleted": true }))
}

#[tauri::command]
pub fn clear_all_ai_history(state: State<'_, AppState>) -> AppResult<Value> {
    let db = lock_db(&state)?;
    db.conn.execute("DELETE FROM ai_conversations", [])?;
    Ok(json!({ "cleared": true }))
}

#[tauri::command]
pub async fn run_ai_feature(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let feature = str_field(&payload, "feature_type", "daily_review");
    let custom_prompt = str_field(&payload, "prompt", "");
    let today = Utc::now().date_naive();
    let today_s = today.format("%Y-%m-%d").to_string();
    let tomorrow_s = (today + Duration::days(1)).format("%Y-%m-%d").to_string();
    let week_start = (today - Duration::days(6)).format("%Y-%m-%d").to_string();

    let (provider, model, base_url, scopes, excluded_cnt, context_json, proposed_plan, conv_id) = {
        let db = lock_db(&state)?;
        let cfg = read_settings_map(&db.conn)?;
        if cfg.get("ai.enabled").and_then(|v| v.as_bool()) == Some(false) {
            return Err(RegainError::Privacy("Anusasanam AI is disabled in Settings -> Data Privacy.".into()));
        }
        let provider = opt_str_field(&payload, "provider")
            .or_else(|| cfg.get("ai.provider").and_then(|v| v.as_str()).map(String::from))
            .unwrap_or_else(|| "offline".into());
        if provider == "openai" && cfg.get("ai.externalConsent").and_then(|v| v.as_bool()) != Some(true) {
            return Err(RegainError::Privacy("External OpenAI consent is required in Settings -> AI & Privacy before sending authorized summaries.".into()));
        }
        let mut scopes = Vec::new();
        let mut ctx = Map::new();
        let allow = |k: &str| cfg.get(k).and_then(|v| v.as_bool()).unwrap_or(true);
        if allow("ai.scope.focus") {
            scopes.push("focus".to_string());
            let sec: i64 = db.conn.query_row("SELECT COALESCE(SUM(actual_duration_sec),0) FROM focus_sessions WHERE status='completed' AND substr(started_at,1,10)=?1", params![today_s], |r| r.get(0))?;
            let wsec: i64 = db.conn.query_row("SELECT COALESCE(SUM(actual_duration_sec),0) FROM focus_sessions WHERE status='completed' AND substr(started_at,1,10)>=?1", params![week_start], |r| r.get(0))?;
            ctx.insert("focus".into(), json!({ "today_minutes": sec / 60, "last_7d_minutes": wsec / 60 }));
        }
        let mut unfinished_blocks: Vec<Value> = Vec::new();
        if allow("ai.scope.tasks") || allow("ai.scope.routines") {
            scopes.push("tasks".to_string());
            let (tp, tc): (i64, i64) = db.conn.query_row("SELECT COUNT(*), COALESCE(SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END),0) FROM tasks WHERE scheduled_date=?1", params![today_s], |r| Ok((r.get(0)?, r.get(1)?)))?;
            ctx.insert("tasks_today".into(), json!({ "planned": tp, "completed": tc }));
            let mut st = db.conn.prepare("SELECT title, category, COALESCE(start_minute, 540), COALESCE(end_minute, 600), priority FROM tasks WHERE scheduled_date=?1 AND status IN ('planned','missed') LIMIT 8")?;
            unfinished_blocks = st.query_map(params![today_s], |r| Ok(json!({
                "title": r.get::<_, String>(0)?, "category": r.get::<_, String>(1)?,
                "start_minute": r.get::<_, i64>(2)?, "end_minute": r.get::<_, i64>(3)?,
                "priority": r.get::<_, String>(4)?, "notes": "Carried over from today"
            })))?.filter_map(Result::ok).collect();
        }
        let excluded_cnt: i64 = db.conn.query_row("SELECT COUNT(*) FROM journal_entries WHERE entry_date >= ?1 AND exclude_from_ai = 1", params![week_start], |r| r.get(0))?;
        if allow("ai.scope.journal") {
            scopes.push("journal".to_string());
            let cnt: i64 = db.conn.query_row("SELECT COUNT(*) FROM journal_entries WHERE entry_date >= ?1 AND exclude_from_ai = 0", params![week_start], |r| r.get(0))?;
            ctx.insert("journal".into(), json!({ "authorized_entries_7d": cnt, "excluded_private_entries": excluded_cnt }));
        }
        if allow("ai.scope.coding") {
            scopes.push("coding".to_string());
            let csec: i64 = db.conn.query_row("SELECT COALESCE(SUM(duration_sec),0) FROM coding_activity WHERE activity_date >= ?1", params![week_start], |r| r.get(0))?;
            ctx.insert("coding_7d_minutes".into(), json!(csec / 60));
        }
        if allow("ai.scope.interruptions") {
            scopes.push("interruptions".to_string());
            let ic: i64 = db.conn.query_row("SELECT COUNT(*) FROM interruptions WHERE substr(occurred_at,1,10) >= ?1", params![week_start], |r| r.get(0))?;
            ctx.insert("interruptions_7d".into(), json!(ic));
        }
        if allow("ai.scope.testScores") {
            scopes.push("test_scores".to_string());
            let tc: i64 = db.conn.query_row("SELECT COUNT(*) FROM test_scores", [], |r| r.get(0))?;
            ctx.insert("recorded_test_scores".into(), json!(tc));
        }

        let model = match provider.as_str() {
            "openai" => cfg.get("ai.openaiModel").and_then(|v| v.as_str()).unwrap_or("gpt-4.1-mini").to_string(),
            "ollama" => cfg.get("ai.ollamaModel").and_then(|v| v.as_str()).unwrap_or("llama3.2").to_string(),
            _ => "deterministic-local".to_string(),
        };
        let base_url = match provider.as_str() {
            "openai" => cfg.get("ai.openaiBaseUrl").and_then(|v| v.as_str()).unwrap_or("https://api.openai.com/v1").to_string(),
            "ollama" => cfg.get("ai.ollamaBaseUrl").and_then(|v| v.as_str()).unwrap_or("http://127.0.0.1:11434").to_string(),
            _ => String::new(),
        };

        let proposed = if feature == "tomorrow_planner" && !unfinished_blocks.is_empty() {
            Some(json!({ "target_date": tomorrow_s, "blocks": unfinished_blocks }))
        } else {
            None
        };

        let conv_id = opt_str_field(&payload, "conversation_id").unwrap_or_else(|| Uuid::new_v4().to_string());
        let exists: i64 = db.conn.query_row("SELECT COUNT(*) FROM ai_conversations WHERE id=?1", params![conv_id], |r| r.get(0))?;
        let now = now_utc_iso();
        if exists == 0 {
            let label = match feature.as_str() {
                "daily_review" => "Daily Review",
                "weekly_review" => "Weekly Review",
                "study_analysis" => "Study Analysis",
                "tomorrow_planner" => "Tomorrow Planner",
                "motivation" => "Personal Check-in",
                _ => "Performance Analyst",
            };
            db.conn.execute(
                "INSERT INTO ai_conversations (id, title, feature_type, provider, model, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)",
                params![conv_id, format!("{label} — {today_s}"), feature, provider, model, now],
            )?;
        }
        let user_msg = if custom_prompt.trim().is_empty() {
            format!("Run {} for {}.", feature.replace('_', " "), today_s)
        } else {
            custom_prompt.clone()
        };
        db.conn.execute(
            "INSERT INTO ai_messages (id, conversation_id, role, content, created_at) VALUES (?1, ?2, 'user', ?3, ?4)",
            params![Uuid::new_v4().to_string(), conv_id, user_msg, now],
        )?;
        (provider, model, base_url, scopes, excluded_cnt, Value::Object(ctx), proposed, conv_id)
    };

    let sys = "You are Anusasanam AI, a calm, grounded personal performance analyst for a student. Use ONLY the authorized database facts provided. Never fabricate statistics or claim exam mastery without recorded test scores. Avoid guilt, shaming, or generic motivational spam. Keep suggestions concise and practical.";
    let usr = format!("Feature: {feature}\nUser request: {custom_prompt}\nAuthorized JSON data:\n{}", serde_json::to_string_pretty(&context_json)?);

    let (reply_text, is_offline) = match provider.as_str() {
        "openai" => {
            let key = credentials::get_secret("openai_api_key");
            let r = ai::call_openai_responses(&AiRequest { provider: "openai".into(), model: model.clone(), base_url, api_key: key, system_prompt: sys.into(), user_prompt: usr }).await?;
            (r.content, false)
        }
        "ollama" => {
            let r = ai::call_ollama(&AiRequest { provider: "ollama".into(), model: model.clone(), base_url, api_key: None, system_prompt: sys.into(), user_prompt: usr }).await?;
            (r.content, false)
        }
        _ => {
            let summary = format!(
                "**Offline Rule-Based Snapshot** (no external LLM used)\n\nAuthorized scopes analyzed: {}.\n\n```json\n{}\n```\n\nConfigure OpenAI Responses API or a local Ollama model in **Settings → AI & Privacy** for narrative coaching.",
                if scopes.is_empty() { "none".into() } else { scopes.join(", ") },
                serde_json::to_string_pretty(&context_json)?
            );
            (summary, true)
        }
    };

    let ctx_summary = json!({
        "scopes_shared": scopes,
        "excluded_journal_count": excluded_cnt,
        "provider_used": provider,
        "model_used": model,
        "is_offline_deterministic": is_offline,
    });
    let msg_id = Uuid::new_v4().to_string();
    let now = now_utc_iso();
    let db = lock_db(&state)?;
    db.conn.execute(
        "INSERT INTO ai_messages (id, conversation_id, role, content, context_summary, proposed_plan, plan_status, created_at)
         VALUES (?1, ?2, 'assistant', ?3, ?4, ?5, ?6, ?7)",
        params![
            msg_id, conv_id, reply_text, ctx_summary.to_string(),
            proposed_plan.as_ref().map(|p| p.to_string()),
            if proposed_plan.is_some() { Some("pending") } else { None },
            now
        ],
    )?;
    db.conn.execute("UPDATE ai_conversations SET updated_at = ?2, provider = ?3, model = ?4 WHERE id = ?1", params![conv_id, now, provider, model])?;
    Ok(json!({
        "conversation_id": conv_id,
        "message": {
            "id": msg_id, "conversation_id": conv_id, "role": "assistant",
            "content": reply_text, "context_summary": ctx_summary,
            "proposed_plan": proposed_plan,
            "plan_status": if proposed_plan.is_some() { Some("pending") } else { None },
            "created_at": now
        }
    }))
}

#[tauri::command]
pub fn apply_proposed_plan(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let msg_id = str_field(&payload, "message_id", "");
    let raw: Option<String> = db.conn.query_row("SELECT proposed_plan FROM ai_messages WHERE id = ?1", params![msg_id], |r| r.get(0)).optional()?.flatten();
    let plan: Value = raw.and_then(|s| serde_json::from_str(&s).ok()).ok_or_else(|| RegainError::NotFound("No proposed plan on message".into()))?;
    let target_date = plan.get("target_date").and_then(|v| v.as_str()).unwrap_or(&today_utc_date()).to_string();
    let blocks = plan.get("blocks").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let now = now_utc_iso();
    let mut created = 0i64;
    for b in blocks {
        let title = str_field(&b, "title", "Study Block");
        let cat = str_field(&b, "category", "Personal");
        let sm = i64_field(&b, "start_minute", 540);
        let em = i64_field(&b, "end_minute", 600);
        let prio = str_field(&b, "priority", "medium");
        let notes = str_field(&b, "notes", "");
        if em > sm {
            db.conn.execute(
                "INSERT INTO tasks (id, title, scheduled_date, start_minute, end_minute, category, priority, status, notes, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'planned', ?8, ?9, ?9)",
                params![Uuid::new_v4().to_string(), title, target_date, sm, em, cat, prio, notes, now],
            )?;
            created += 1;
        }
    }
    db.conn.execute("UPDATE ai_messages SET plan_status = 'approved' WHERE id = ?1", params![msg_id])?;
    refresh_daily_stats(&db.conn, &target_date)?;
    Ok(json!({ "created_count": created, "target_date": target_date }))
}

#[tauri::command]
pub fn dismiss_proposed_plan(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let db = lock_db(&state)?;
    db.conn.execute("UPDATE ai_messages SET plan_status = 'dismissed' WHERE id = ?1", params![str_field(&payload, "message_id", "")])?;
    Ok(json!({ "dismissed": true }))
}

// ---------------- Backup, Export & Data Erasure ----------------

#[tauri::command]
pub fn create_backup(state: State<'_, AppState>) -> AppResult<BackupEntry> {
    let db = lock_db(&state)?;
    db.create_backup()
}

#[tauri::command]
pub fn list_backups(state: State<'_, AppState>) -> AppResult<Vec<BackupEntry>> {
    let db = lock_db(&state)?;
    db.list_backups()
}

#[tauri::command]
pub fn restore_backup(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let mut db = lock_db(&state)?;
    let filename = str_field(&payload, "filename", "");
    db.restore_backup(&filename)?;
    Ok(json!({ "restored": true, "filename": filename }))
}

#[tauri::command]
pub fn export_data(state: State<'_, AppState>, payload: Option<Value>) -> AppResult<Value> {
    let db = lock_db(&state)?;
    let p = payload.unwrap_or_else(|| json!({}));
    let format = str_field(&p, "format", "json");
    let table = str_field(&p, "table", "all");

    let dump_table = |name: &str| -> AppResult<Vec<Value>> {
        let allowed = [
            "subjects", "projects", "project_milestones", "routines", "routine_tasks",
            "tasks", "focus_sessions", "blocked_apps", "app_usage", "interruptions",
            "journal_entries", "daily_reflections", "coding_activity", "xp_transactions",
            "daily_statistics", "test_scores", "settings"
        ];
        if !allowed.contains(&name) {
            return Err(RegainError::Validation(format!("Invalid export table: {name}")));
        }
        let mut stmt = db.conn.prepare(&format!("SELECT * FROM {name}"))?;
        let cols: Vec<String> = stmt.column_names().into_iter().map(String::from).collect();
        let rows = stmt.query_map([], |r| {
            let mut obj = Map::new();
            for (i, c) in cols.iter().enumerate() {
                let val = match r.get_ref(i)? {
                    rusqlite::types::ValueRef::Null => Value::Null,
                    rusqlite::types::ValueRef::Integer(n) => json!(n),
                    rusqlite::types::ValueRef::Real(f) => json!(f),
                    rusqlite::types::ValueRef::Text(b) => Value::String(String::from_utf8_lossy(b).to_string()),
                    rusqlite::types::ValueRef::Blob(b) => Value::String(base64::Engine::encode(&base64::engine::general_purpose::STANDARD, b)),
                };
                obj.insert(c.clone(), val);
            }
            Ok(Value::Object(obj))
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    };

    if format == "csv" {
        let target = if table == "all" { "journal_entries" } else { table.as_str() };
        let rows = dump_table(target)?;
        let mut lines = Vec::new();
        if let Some(first) = rows.first().and_then(|v| v.as_object()) {
            let headers: Vec<&String> = first.keys().collect();
            lines.push(headers.iter().map(|h| h.as_str()).collect::<Vec<_>>().join(","));
            for row in &rows {
                if let Some(obj) = row.as_object() {
                    let cells: Vec<String> = headers.iter().map(|h| {
                        let s = match obj.get(*h) {
                            None | Some(Value::Null) => String::new(),
                            Some(Value::String(s)) => s.clone(),
                            Some(v) => v.to_string(),
                        };
                        format!("\"{}\"", s.replace('"', "\"\""))
                    }).collect();
                    lines.push(cells.join(","));
                }
            }
        }
        return Ok(json!({
            "filename": format!("anusasanam-{target}-{}.csv", today_utc_date()),
            "mime": "text/csv;charset=utf-8",
            "content": lines.join("\n"),
        }));
    }

    let mut bundle = Map::new();
    bundle.insert("exported_at".into(), Value::String(now_utc_iso()));
    bundle.insert("app".into(), Value::String("Anusasanam".into()));
    bundle.insert("version".into(), Value::String(env!("CARGO_PKG_VERSION").into()));
    for name in [
        "subjects", "projects", "project_milestones", "routines", "routine_tasks",
        "tasks", "focus_sessions", "blocked_apps", "app_usage", "interruptions",
        "journal_entries", "daily_reflections", "coding_activity", "xp_transactions",
        "daily_statistics", "test_scores", "settings"
    ] {
        bundle.insert(name.into(), Value::Array(dump_table(name)?));
    }
    Ok(json!({
        "filename": format!("anusasanam-export-{}.json", today_utc_date()),
        "mime": "application/json;charset=utf-8",
        "content": serde_json::to_string_pretty(&Value::Object(bundle))?,
    }))
}

#[tauri::command]
pub fn import_data(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    let raw = str_field(&payload, "content", "");
    if raw.trim().is_empty() {
        return Err(RegainError::Validation("Provide a valid Anusasanam JSON export payload.".into()));
    }
    let parsed: Value = serde_json::from_str(&raw)
        .map_err(|_| RegainError::Validation("Import file is not valid JSON.".into()))?;
    if parsed.get("app").and_then(|v| v.as_str()) != Some("Anusasanam") {
        return Err(RegainError::Validation("JSON file does not appear to be an Anusasanam export.".into()));
    }

    let db = lock_db(&state)?;
    let _ = db.create_backup();
    let allowed_tables = [
        "subjects",
        "projects",
        "project_milestones",
        "routines",
        "routine_tasks",
        "tasks",
        "focus_sessions",
        "blocked_apps",
        "app_usage",
        "interruptions",
        "journal_entries",
        "daily_reflections",
        "coding_activity",
        "test_scores",
    ];
    let mut imported_rows: usize = 0;
    db.conn.execute_batch("BEGIN IMMEDIATE;")?;
    let import_res: AppResult<()> = (|| {
        for table in allowed_tables {
            let Some(rows) = parsed.get(table).and_then(|v| v.as_array()) else {
                continue;
            };
            if rows.is_empty() {
                continue;
            }
            let mut pragma_stmt = db.conn.prepare(&format!("PRAGMA table_info({table})"))?;
            let allowed_cols: std::collections::HashSet<String> = pragma_stmt
                .query_map([], |r| r.get::<_, String>(1))?
                .collect::<Result<_, _>>()?;
            for row_val in rows {
                let Some(obj) = row_val.as_object() else {
                    continue;
                };
                let cols: Vec<&String> = obj.keys().filter(|k| allowed_cols.contains(*k)).collect();
                if cols.is_empty() {
                    continue;
                }
                let col_list = cols.iter().map(|c| c.as_str()).collect::<Vec<_>>().join(", ");
                let placeholders = (0..cols.len()).map(|_| "?").collect::<Vec<_>>().join(", ");
                let sql = format!("INSERT OR IGNORE INTO {table} ({col_list}) VALUES ({placeholders})");
                let sql_vals: Vec<rusqlite::types::Value> = cols
                    .iter()
                    .map(|c| match obj.get(*c) {
                        None | Some(Value::Null) => rusqlite::types::Value::Null,
                        Some(Value::Bool(b)) => rusqlite::types::Value::Integer(if *b { 1 } else { 0 }),
                        Some(Value::Number(n)) => {
                            if let Some(i) = n.as_i64() {
                                rusqlite::types::Value::Integer(i)
                            } else {
                                rusqlite::types::Value::Real(n.as_f64().unwrap_or(0.0))
                            }
                        }
                        Some(Value::String(s)) => rusqlite::types::Value::Text(s.clone()),
                        Some(other) => rusqlite::types::Value::Text(other.to_string()),
                    })
                    .collect();
                let changed = db.conn.execute(&sql, rusqlite::params_from_iter(sql_vals.iter()))?;
                imported_rows += changed;
            }
        }
        Ok(())
    })();
    match import_res {
        Ok(()) => {
            db.conn.execute_batch("COMMIT;")?;
            Ok(json!({ "imported_rows": imported_rows }))
        }
        Err(e) => {
            let _ = db.conn.execute_batch("ROLLBACK;");
            Err(e)
        }
    }
}

#[tauri::command]
pub fn delete_all_personal_data(state: State<'_, AppState>, payload: Value) -> AppResult<Value> {
    if str_field(&payload, "confirmation", "") != "DELETE ANUSASANAM DATA" {
        return Err(RegainError::Validation("Type 'DELETE ANUSASANAM DATA' to confirm permanent deletion.".into()));
    }
    let db = lock_db(&state)?;
    let _ = db.create_backup();
    db.conn.execute_batch(
        "DELETE FROM ai_messages;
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
         UPDATE integration_configs SET is_enabled = 0, last_synced_at = NULL, last_status = 'disconnected', last_error = NULL;",
    )?;
    Ok(json!({ "deleted": true }))
}
