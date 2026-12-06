use crate::error::{AppResult, RegainError};
use crate::models::BackupEntry;
use chrono::Utc;
use rusqlite::{backup::Backup, params, Connection};
use std::path::{Path, PathBuf};
use std::time::Duration;

const MIGRATIONS: &[(i64, &str, &str)] = &[
    (1, "001_initial", include_str!("../migrations/001_initial.sql")),
    (2, "002_seed_defaults", include_str!("../migrations/002_seed_defaults.sql")),
];

pub struct Database {
    pub conn: Connection,
    pub path: PathBuf,
}

impl Database {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;
        conn.busy_timeout(Duration::from_secs(5))?;

        let mut db = Self {
            conn,
            path: path.to_path_buf(),
        };
        db.run_migrations()?;
        Ok(db)
    }

    pub fn run_migrations(&mut self) -> AppResult<()> {
        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                applied_at TEXT NOT NULL
            );",
        )?;

        for (version, name, sql) in MIGRATIONS {
            let applied: i64 = self.conn.query_row(
                "SELECT COUNT(*) FROM schema_migrations WHERE version = ?1",
                params![version],
                |row| row.get(0),
            )?;
            if applied == 0 {
                let tx = self.conn.transaction()?;
                tx.execute_batch(sql)?;
                tx.execute(
                    "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?1, ?2, ?3)",
                    params![version, name, Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)],
                )?;
                tx.commit()?;
            }
        }
        Ok(())
    }

    pub fn schema_version(&self) -> AppResult<i64> {
        let v: i64 = self
            .conn
            .query_row("SELECT COALESCE(MAX(version), 0) FROM schema_migrations", [], |r| r.get(0))?;
        Ok(v)
    }

    pub fn backups_dir(&self) -> PathBuf {
        self.path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join("backups")
    }

    pub fn create_backup(&self) -> AppResult<BackupEntry> {
        let dir = self.backups_dir();
        std::fs::create_dir_all(&dir)?;
        let ts = Utc::now().format("%Y%m%d-%H%M%S");
        let filename = format!("anusasanam-backup-{ts}.db");
        let dest_path = dir.join(&filename);
        let mut dest = Connection::open(&dest_path)?;
        {
            let backup = Backup::new(&self.conn, &mut dest)?;
            backup.run_to_completion(64, Duration::from_millis(10), None)?;
        }
        let meta = std::fs::metadata(&dest_path)?;
        Ok(BackupEntry {
            filename,
            size_bytes: meta.len(),
            created_at: Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
        })
    }

    pub fn list_backups(&self) -> AppResult<Vec<BackupEntry>> {
        let dir = self.backups_dir();
        if !dir.exists() {
            return Ok(vec![]);
        }
        let mut entries = Vec::new();
        for item in std::fs::read_dir(dir)? {
            let entry = item?;
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.ends_with(".db") {
                continue;
            }
            let meta = entry.metadata()?;
            let modified = meta
                .modified()
                .map(|m| chrono::DateTime::<Utc>::from(m).to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
                .unwrap_or_default();
            entries.push(BackupEntry {
                filename: name,
                size_bytes: meta.len(),
                created_at: modified,
            });
        }
        entries.sort_by(|a, b| b.filename.cmp(&a.filename));
        Ok(entries)
    }

    pub fn restore_backup(&mut self, filename: &str) -> AppResult<()> {
        if filename.contains('/') || filename.contains('\\') || filename.contains("..") || !filename.ends_with(".db") {
            return Err(RegainError::Validation("Invalid backup filename".into()));
        }
        let src_path = self.backups_dir().join(filename);
        if !src_path.exists() {
            return Err(RegainError::NotFound(format!("Backup {filename} not found")));
        }
        // Take a safety snapshot before restoring.
        let _ = self.create_backup();
        let src = Connection::open(&src_path)?;
        {
            let backup = Backup::new(&src, &mut self.conn)?;
            backup.run_to_completion(64, Duration::from_millis(10), None)?;
        }
        self.conn.pragma_update(None, "foreign_keys", "ON")?;
        self.run_migrations()?;
        Ok(())
    }
}

pub fn now_utc_iso() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

pub fn today_utc_date() -> String {
    Utc::now().format("%Y-%m-%d").to_string()
}
