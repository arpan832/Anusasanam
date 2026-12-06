//! Coding Activity API clients for Hackatime, WakaTime, and GitHub.
//! Uses only official documented REST endpoints and reports connection errors honestly.

use crate::error::{AppResult, RegainError};
use base64::Engine;
use serde_json::Value;
use std::time::Duration;

#[derive(Debug, Clone)]
pub struct SyncedCodingRow {
    pub activity_date: String,
    pub project_name: String,
    pub language: String,
    pub duration_sec: i64,
    pub commits_count: i64,
    pub external_id: String,
}

fn client() -> AppResult<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .user_agent("Anusasanam-Desktop/0.1.0")
        .build()?)
}

pub async fn fetch_wakatime_like(
    provider: &str,
    base_url: &str,
    api_key: &str,
    start_date: &str,
    end_date: &str,
) -> AppResult<Vec<SyncedCodingRow>> {
    let encoded = base64::engine::general_purpose::STANDARD.encode(api_key.trim());
    let base = base_url.trim_end_matches('/');
    let url = format!("{base}/users/current/summaries?start={start_date}&end={end_date}");
    let resp = client()?
        .get(&url)
        .header("Authorization", format!("Basic {encoded}"))
        .send()
        .await?;

    if !resp.status().is_success() {
        return Err(RegainError::Provider(format!(
            "{provider} API returned HTTP {}",
            resp.status().as_u16()
        )));
    }
    let body: Value = resp.json().await?;
    let mut rows = Vec::new();
    if let Some(days) = body.get("data").and_then(|d| d.as_array()) {
        for day in days {
            let date = day
                .pointer("/range/date")
                .and_then(|v| v.as_str())
                .unwrap_or(end_date)
                .to_string();
            let top_project = day
                .get("projects")
                .and_then(|p| p.as_array())
                .and_then(|arr| arr.first())
                .and_then(|p| p.get("name"))
                .and_then(|n| n.as_str())
                .unwrap_or("General")
                .to_string();
            if let Some(langs) = day.get("languages").and_then(|l| l.as_array()) {
                for lang in langs {
                    let lang_name = lang
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Unknown")
                        .to_string();
                    let secs = lang
                        .get("total_seconds")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.0)
                        .round() as i64;
                    if secs > 0 {
                        rows.push(SyncedCodingRow {
                            activity_date: date.clone(),
                            project_name: top_project.clone(),
                            language: lang_name.clone(),
                            duration_sec: secs,
                            commits_count: 0,
                            external_id: format!("{provider}:{date}:{top_project}:{lang_name}"),
                        });
                    }
                }
            }
        }
    }
    Ok(rows)
}

pub async fn fetch_github_events(
    base_url: &str,
    username: &str,
    token: Option<&str>,
) -> AppResult<Vec<SyncedCodingRow>> {
    if username.trim().is_empty() {
        return Err(RegainError::Validation("GitHub username is required.".into()));
    }
    let base = base_url.trim_end_matches('/');
    let url = format!("{base}/users/{}/events?per_page=100", username.trim());
    let mut req = client()?
        .get(&url)
        .header("Accept", "application/vnd.github+json");
    if let Some(tok) = token.filter(|t| !t.trim().is_empty()) {
        req = req.bearer_auth(tok.trim());
    }
    let resp = req.send().await?;
    if !resp.status().is_success() {
        return Err(RegainError::Provider(format!(
            "GitHub API returned HTTP {}",
            resp.status().as_u16()
        )));
    }
    let events: Vec<Value> = resp.json().await?;
    let mut rows = Vec::new();
    for ev in events {
        if ev.get("type").and_then(|v| v.as_str()) != Some("PushEvent") {
            continue;
        }
        let id = ev.get("id").and_then(|v| v.as_str()).unwrap_or_default();
        let created = ev.get("created_at").and_then(|v| v.as_str()).unwrap_or_default();
        let date = created.get(0..10).unwrap_or_default().to_string();
        let repo = ev
            .pointer("/repo/name")
            .and_then(|v| v.as_str())
            .unwrap_or("repository")
            .to_string();
        let commits = ev
            .pointer("/payload/size")
            .and_then(|v| v.as_i64())
            .unwrap_or(1)
            .max(1);
        if !date.is_empty() && !id.is_empty() {
            rows.push(SyncedCodingRow {
                activity_date: date,
                project_name: repo,
                language: "Git Push".to_string(),
                duration_sec: 0,
                commits_count: commits,
                external_id: format!("github:push:{id}"),
            });
        }
    }
    Ok(rows)
}
