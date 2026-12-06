use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum RegainError {
    #[error("Database error: {0}")]
    Db(#[from] rusqlite::Error),

    #[error("Serialization error: {0}")]
    Json(#[from] serde_json::Error),

    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),

    #[error("HTTP request error: {0}")]
    Http(#[from] reqwest::Error),

    #[error("Validation error: {0}")]
    Validation(String),

    #[error("Not found: {0}")]
    NotFound(String),

    #[error("Protected system process cannot be modified: {0}")]
    ProtectedProcess(String),

    #[error("Credential storage error: {0}")]
    Credential(String),

    #[error("External provider error: {0}")]
    Provider(String),

    #[error("Privacy policy blocked request: {0}")]
    Privacy(String),

    #[error("Internal lock error: {0}")]
    Lock(String),
}

impl Serialize for RegainError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}

pub type AppResult<T> = Result<T, RegainError>;
