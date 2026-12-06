use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CredentialStatus {
    pub configured: bool,
    pub hint: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuntimeInfo {
    pub runtime: String,
    pub platform: String,
    pub db_path: String,
    pub db_size_bytes: u64,
    pub schema_version: i64,
    pub app_version: String,
    pub openai_credential: CredentialStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunningProcess {
    pub pid: u32,
    pub name: String,
    pub is_system_protected: bool,
    pub is_blocked: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action_mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProcessMonitorSnapshot {
    pub platform: String,
    pub mode: String,
    pub can_terminate: bool,
    pub note: String,
    pub running_count: usize,
    pub detected_distractions: Vec<RunningProcess>,
    pub sample_processes: Vec<RunningProcess>,
    pub checked_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BlockedAppRule {
    pub process_name: String,
    pub action_mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupEntry {
    pub filename: String,
    pub size_bytes: u64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LevelStats {
    pub level: i64,
    pub level_xp_start: i64,
    pub level_xp_next: i64,
    pub level_progress_pct: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewlyUnlockedAchievement {
    pub id: String,
    pub title: String,
    pub description: String,
    pub tier: String,
    pub xp_reward: i64,
    pub icon: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RewardOutcome {
    pub xp_awarded: i64,
    pub new_xp_total: i64,
    pub new_level: i64,
    pub leveled_up: bool,
    pub unlocked_achievements: Vec<NewlyUnlockedAchievement>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProposedPlanBlock {
    pub title: String,
    pub category: String,
    pub start_minute: i64,
    pub end_minute: i64,
    pub priority: String,
    pub subject_name: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenericPayload {
    #[serde(flatten)]
    pub fields: serde_json::Map<String, Value>,
}
