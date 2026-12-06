//! Provider-agnostic AI Performance Analyst backend.
//!
//! Supports:
//! - OpenAI Responses API (`POST /v1/responses`)
//! - Local Ollama (`POST /api/chat`, `GET /api/tags`)
//! - Deterministic offline rule-based snapshots (clearly labeled as non-LLM)

use crate::error::{AppResult, RegainError};
use serde_json::{json, Value};
use std::time::Duration;

#[derive(Debug, Clone)]
pub struct AiRequest {
    pub provider: String,
    pub model: String,
    pub base_url: String,
    pub api_key: Option<String>,
    pub system_prompt: String,
    pub user_prompt: String,
}

#[derive(Debug, Clone)]
pub struct AiResponse {
    pub content: String,
    pub provider: String,
    pub model: String,
}

fn http_client() -> AppResult<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .timeout(Duration::from_secs(45))
        .user_agent("Anusasanam-Desktop/0.1.0")
        .build()?)
}

pub async fn call_openai_responses(req: &AiRequest) -> AppResult<AiResponse> {
    let api_key = req
        .api_key
        .as_deref()
        .filter(|k| !k.trim().is_empty())
        .ok_or_else(|| {
            RegainError::Provider(
                "OpenAI API key is not configured. Add it in Settings -> AI & Credentials.".into(),
            )
        })?;

    let base = req.base_url.trim_end_matches('/');
    let url = format!("{base}/responses");
    let client = http_client()?;

    let resp = client
        .post(&url)
        .bearer_auth(api_key)
        .json(&json!({
            "model": req.model,
            "instructions": req.system_prompt,
            "input": req.user_prompt
        }))
        .send()
        .await?;

    let status = resp.status();
    let body: Value = resp.json().await.unwrap_or_else(|_| json!({}));
    if !status.is_success() {
        let msg = body
            .pointer("/error/message")
            .and_then(|v| v.as_str())
            .unwrap_or("OpenAI request failed");
        return Err(RegainError::Provider(format!("HTTP {}: {}", status.as_u16(), msg)));
    }

    // Extract text from OpenAI Responses API output_text or output[].content[].text
    let text = body
        .get("output_text")
        .and_then(|v| v.as_str())
        .map(String::from)
        .or_else(|| {
            body.get("output")
                .and_then(|v| v.as_array())
                .map(|items| {
                    items
                        .iter()
                        .filter_map(|item| item.get("content").and_then(|c| c.as_array()))
                        .flatten()
                        .filter_map(|c| c.get("text").and_then(|t| t.as_str()))
                        .collect::<Vec<_>>()
                        .join("\n")
                })
                .filter(|s| !s.is_empty())
        })
        .ok_or_else(|| RegainError::Provider("OpenAI returned an empty response body.".into()))?;

    Ok(AiResponse {
        content: text,
        provider: "openai".to_string(),
        model: req.model.clone(),
    })
}

pub async fn call_ollama(req: &AiRequest) -> AppResult<AiResponse> {
    let base = req.base_url.trim_end_matches('/');
    let url = format!("{base}/api/chat");
    let client = http_client()?;

    let resp = client
        .post(&url)
        .json(&json!({
            "model": req.model,
            "stream": false,
            "messages": [
                { "role": "system", "content": req.system_prompt },
                { "role": "user", "content": req.user_prompt }
            ]
        }))
        .send()
        .await
        .map_err(|e| {
            RegainError::Provider(format!(
                "Could not reach local Ollama at {base}. Make sure Ollama is running ({e})."
            ))
        })?;

    let status = resp.status();
    let body: Value = resp.json().await.unwrap_or_else(|_| json!({}));
    if !status.is_success() {
        let msg = body
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("Ollama returned an error");
        return Err(RegainError::Provider(format!("HTTP {}: {}", status.as_u16(), msg)));
    }

    let text = body
        .pointer("/message/content")
        .and_then(|v| v.as_str())
        .ok_or_else(|| RegainError::Provider("Ollama response did not include message content.".into()))?
        .to_string();

    Ok(AiResponse {
        content: text,
        provider: "ollama".to_string(),
        model: req.model.clone(),
    })
}

pub async fn list_ollama_models(base_url: &str) -> AppResult<Vec<String>> {
    let base = base_url.trim_end_matches('/');
    let client = http_client()?;
    let resp = client
        .get(format!("{base}/api/tags"))
        .send()
        .await
        .map_err(|e| RegainError::Provider(format!("Ollama unreachable at {base}: {e}")))?;

    if !resp.status().is_success() {
        return Err(RegainError::Provider(format!("Ollama HTTP {}", resp.status().as_u16())));
    }
    let body: Value = resp.json().await?;
    let models = body
        .get("models")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m.get("name").and_then(|n| n.as_str()).map(String::from))
                .collect()
        })
        .unwrap_or_default();
    Ok(models)
}
