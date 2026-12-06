use crate::error::{AppResult, RegainError};
use crate::models::CredentialStatus;

const SERVICE_NAME: &str = "app.anusasanam.desktop";

fn mask_secret(secret: &str) -> String {
    let trimmed = secret.trim();
    if trimmed.len() <= 6 {
        return "••••".to_string();
    }
    let prefix = &trimmed[..trimmed.len().min(3)];
    let suffix = &trimmed[trimmed.len().saturating_sub(4)..];
    format!("{prefix}…{suffix}")
}

/// Store a credential using the OS credential store (Windows Credential Manager on Windows 10/11).
pub fn set_secret(account: &str, value: &str) -> AppResult<CredentialStatus> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(RegainError::Validation("Credential value cannot be empty".into()));
    }
    let entry = keyring::Entry::new(SERVICE_NAME, account)
        .map_err(|e| RegainError::Credential(e.to_string()))?;
    entry
        .set_password(trimmed)
        .map_err(|e| RegainError::Credential(e.to_string()))?;
    Ok(CredentialStatus {
        configured: true,
        hint: Some(mask_secret(trimmed)),
    })
}

/// Read a secret internally inside the Rust backend. Never send this string back to the frontend.
pub fn get_secret(account: &str) -> Option<String> {
    if let Ok(entry) = keyring::Entry::new(SERVICE_NAME, account) {
        if let Ok(secret) = entry.get_password() {
            if !secret.trim().is_empty() {
                return Some(secret);
            }
        }
    }
    // Optional environment fallback for developer setups
    let env_key = match account {
        "openai_api_key" => "OPENAI_API_KEY",
        "hackatime_api_key" => "HACKATIME_API_KEY",
        "wakatime_api_key" => "WAKATIME_API_KEY",
        "github_token" => "GITHUB_TOKEN",
        _ => return None,
    };
    std::env::var(env_key).ok().filter(|v| !v.trim().is_empty())
}

pub fn get_status(account: &str) -> CredentialStatus {
    match get_secret(account) {
        Some(secret) => CredentialStatus {
            configured: true,
            hint: Some(mask_secret(&secret)),
        },
        None => CredentialStatus {
            configured: false,
            hint: None,
        },
    }
}

pub fn delete_secret(account: &str) -> AppResult<()> {
    let entry = keyring::Entry::new(SERVICE_NAME, account)
        .map_err(|e| RegainError::Credential(e.to_string()))?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(RegainError::Credential(e.to_string())),
    }
}
