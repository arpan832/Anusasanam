//! Balanced, idempotent gamification engine.
//!
//! Principles:
//! - Duplicate XP claims are blocked at SQLite level via UNIQUE(idempotency_key).
//! - Negative XP is forbidden (CHECK amount >= 0).
//! - Idle time is never rewarded.
//! - Missed days do not permanently erase progress; rest days preserve streaks.

use crate::db::now_utc_iso;
use crate::error::AppResult;
use crate::models::{LevelStats, NewlyUnlockedAchievement, RewardOutcome};
use chrono::{Duration, NaiveDate};
use rusqlite::{params, Connection};
use std::collections::HashSet;
use uuid::Uuid;

pub fn compute_level(xp: i64) -> LevelStats {
    let safe_xp = xp.max(0);
    let mut level = 1i64;
    let mut start = 0i64;
    loop {
        let needed = 100 + (level - 1) * 50 + (level - 1) * (level - 1) * 10;
        if safe_xp < start + needed {
            let next = start + needed;
            let pct = if needed > 0 {
                (((safe_xp - start) * 100) / needed).clamp(0, 100)
            } else {
                0
            };
            return LevelStats {
                level,
                level_xp_start: start,
                level_xp_next: next,
                level_progress_pct: pct,
            };
        }
        start += needed;
        level += 1;
        if level > 200 {
            return LevelStats {
                level: 200,
                level_xp_start: start,
                level_xp_next: start + 1000,
                level_progress_pct: 100,
            };
        }
    }
}

pub fn get_setting_i64(conn: &Connection, key: &str, default_val: i64) -> i64 {
    conn.query_row("SELECT value FROM settings WHERE key = ?1", params![key], |r| {
        r.get::<_, String>(0)
    })
    .ok()
    .and_then(|s| s.trim().trim_matches('"').parse::<i64>().ok())
    .unwrap_or(default_val)
    .max(0)
}

pub fn award_xp_idempotent(
    conn: &Connection,
    idempotency_key: &str,
    source_type: &str,
    source_id: Option<&str>,
    amount: i64,
    reason: &str,
) -> AppResult<RewardOutcome> {
    let safe_amount = amount.max(0);
    let prev_level: i64 = conn.query_row(
        "SELECT level FROM users WHERE id = 'local-user'",
        [],
        |r| r.get(0),
    )?;

    let mut awarded = 0i64;
    if safe_amount > 0 {
        let inserted = conn.execute(
            "INSERT OR IGNORE INTO xp_transactions
                (id, user_id, idempotency_key, source_type, source_id, amount, reason, created_at)
             VALUES (?1, 'local-user', ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                Uuid::new_v4().to_string(),
                idempotency_key,
                source_type,
                source_id,
                safe_amount,
                reason,
                now_utc_iso()
            ],
        )?;
        if inserted > 0 {
            awarded = safe_amount;
        }
    }

    recompute_user_totals(conn)?;
    let unlocked = evaluate_achievements(conn)?;
    recompute_user_totals(conn)?;

    let (new_xp_total, new_level): (i64, i64) = conn.query_row(
        "SELECT xp_total, level FROM users WHERE id = 'local-user'",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;

    Ok(RewardOutcome {
        xp_awarded: awarded + unlocked.iter().map(|a| a.xp_reward).sum::<i64>(),
        new_xp_total,
        new_level,
        leveled_up: new_level > prev_level,
        unlocked_achievements: unlocked,
    })
}

pub fn recompute_user_totals(conn: &Connection) -> AppResult<()> {
    let total_xp: i64 = conn.query_row(
        "SELECT COALESCE(SUM(amount), 0) FROM xp_transactions WHERE user_id = 'local-user'",
        [],
        |r| r.get(0),
    )?;
    let stats = compute_level(total_xp);
    let (current_streak, longest_streak, last_active) = compute_streaks(conn)?;
    conn.execute(
        "UPDATE users
         SET xp_total = ?1, level = ?2, current_streak = ?3, longest_streak = MAX(longest_streak, ?4),
             last_active_date = COALESCE(?5, last_active_date), updated_at = ?6
         WHERE id = 'local-user'",
        params![
            total_xp,
            stats.level,
            current_streak,
            longest_streak,
            last_active,
            now_utc_iso()
        ],
    )?;
    Ok(())
}

/// Compute sustainable consistency streaks where verified activity OR intentional rest days keep momentum.
pub fn compute_streaks(conn: &Connection) -> AppResult<(i64, i64, Option<String>)> {
    let mut active_days = HashSet::<NaiveDate>::new();
    let mut stmt = conn.prepare(
        "SELECT d FROM (
            SELECT substr(started_at, 1, 10) AS d FROM focus_sessions WHERE status = 'completed' AND actual_duration_sec >= 60
            UNION
            SELECT entry_date AS d FROM journal_entries
            UNION
            SELECT reflection_date AS d FROM daily_reflections
            UNION
            SELECT scheduled_date AS d FROM tasks WHERE status = 'completed'
        ) WHERE d IS NOT NULL",
    )?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
    for r in rows.flatten() {
        if let Ok(date) = NaiveDate::parse_from_str(&r, "%Y-%m-%d") {
            active_days.insert(date);
        }
    }

    if active_days.is_empty() {
        return Ok((0, 0, None));
    }

    let mut sorted: Vec<NaiveDate> = active_days.iter().copied().collect();
    sorted.sort();
    let last_active = sorted.last().map(|d| d.format("%Y-%m-%d").to_string());

    let mut longest = 1i64;
    let mut run = 1i64;
    for win in sorted.windows(2) {
        let gap = (win[1] - win[0]).num_days();
        if gap == 1 {
            run += 1;
            longest = longest.max(run);
        } else if gap > 1 {
            run = 1;
        }
    }

    let today = chrono::Utc::now().date_naive();
    let yesterday = today - Duration::days(1);
    let anchor = if active_days.contains(&today) {
        Some(today)
    } else if active_days.contains(&yesterday) {
        Some(yesterday)
    } else {
        None
    };

    let mut current = 0i64;
    if let Some(mut cursor) = anchor {
        while active_days.contains(&cursor) {
            current += 1;
            cursor -= Duration::days(1);
        }
    }

    Ok((current, longest.max(current), last_active))
}

pub fn metric_value(conn: &Connection, condition_type: &str) -> i64 {
    let sql = match condition_type {
        "focus_sessions_count" => "SELECT COUNT(*) FROM focus_sessions WHERE status = 'completed'",
        "focus_total_hours" => "SELECT COALESCE(CAST(SUM(actual_duration_sec) / 3600 AS INTEGER), 0) FROM focus_sessions WHERE status = 'completed'",
        "journal_entries_count" => "SELECT COUNT(*) FROM journal_entries",
        "reflections_count" => "SELECT COUNT(*) FROM daily_reflections WHERE accomplished != '' OR went_well != '' OR improve_tomorrow != ''",
        "tasks_completed_count" => "SELECT COUNT(*) FROM tasks WHERE status = 'completed'",
        "longest_streak" => "SELECT MAX(current_streak, longest_streak) FROM users WHERE id = 'local-user'",
        "milestones_completed_count" => "SELECT COUNT(*) FROM project_milestones WHERE is_completed = 1",
        "coding_total_hours" => "SELECT COALESCE(CAST(SUM(duration_sec) / 3600 AS INTEGER), 0) FROM coding_activity",
        "rest_days_count" => "SELECT COUNT(*) FROM daily_reflections WHERE is_rest_day = 1",
        _ => return 0,
    };
    conn.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap_or(0)
}

pub fn evaluate_achievements(conn: &Connection) -> AppResult<Vec<NewlyUnlockedAchievement>> {
    let mut stmt = conn.prepare(
        "SELECT a.id, a.title, a.description, a.tier, a.xp_reward, a.icon, a.condition_type, a.condition_target
         FROM achievements a
         LEFT JOIN user_achievements ua ON ua.achievement_id = a.id AND ua.user_id = 'local-user'
         WHERE ua.id IS NULL
         ORDER BY a.sort_order ASC",
    )?;

    let candidates: Vec<(String, String, String, String, i64, String, String, i64)> = stmt
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
                r.get(7)?,
            ))
        })?
        .filter_map(Result::ok)
        .collect();

    let mut unlocked = Vec::new();
    for (id, title, description, tier, xp_reward, icon, condition_type, target) in candidates {
        let current = metric_value(conn, &condition_type);
        if current >= target {
            let now = now_utc_iso();
            let inserted = conn.execute(
                "INSERT OR IGNORE INTO user_achievements (id, user_id, achievement_id, unlocked_at, notified)
                 VALUES (?1, 'local-user', ?2, ?3, 0)",
                params![Uuid::new_v4().to_string(), id, now],
            )?;
            if inserted > 0 {
                if xp_reward > 0 {
                    let _ = conn.execute(
                        "INSERT OR IGNORE INTO xp_transactions
                            (id, user_id, idempotency_key, source_type, source_id, amount, reason, created_at)
                         VALUES (?1, 'local-user', ?2, 'achievement', ?3, ?4, ?5, ?6)",
                        params![
                            Uuid::new_v4().to_string(),
                            format!("ach:{id}"),
                            id,
                            xp_reward,
                            format!("Achievement unlocked: {title}"),
                            now
                        ],
                    );
                }
                unlocked.push(NewlyUnlockedAchievement {
                    id,
                    title,
                    description,
                    tier,
                    xp_reward,
                    icon,
                });
            }
        }
    }
    Ok(unlocked)
}
