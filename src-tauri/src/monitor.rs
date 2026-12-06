//! Transparent, user-controlled process monitoring module.
//!
//! Safety guarantees:
//! - Independent from React UI components.
//! - NEVER terminates critical Windows or OS system processes.
//! - NEVER hides itself, alters OS security settings, or installs persistence hooks.
//! - Termination occurs ONLY when explicitly requested by the user for a configured distracting app.

use crate::db::now_utc_iso;
use crate::error::{AppResult, RegainError};
use crate::models::{BlockedAppRule, ProcessMonitorSnapshot, RunningProcess};
use std::collections::{HashMap, HashSet};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

const PROTECTED_SYSTEM_PROCESSES: &[&str] = &[
    "system",
    "registry",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "winlogon.exe",
    "services.exe",
    "lsass.exe",
    "svchost.exe",
    "dwm.exe",
    "explorer.exe",
    "fontdrvhost.exe",
    "memory compression",
    "ntoskrnl.exe",
    "taskmgr.exe",
    "cmd.exe",
    "powershell.exe",
    "pwsh.exe",
    "conhost.exe",
    "audiodg.exe",
    "spoolsv.exe",
    "searchindexer.exe",
    "securityhealthservice.exe",
    "msmpeng.exe",
    "anusasanam.exe",
    "systemd",
    "init",
    "kthreadd",
    "sshd",
    "bash",
    "sh",
];

pub fn is_protected_process(name: &str) -> bool {
    let normalized = name.trim().to_ascii_lowercase();
    PROTECTED_SYSTEM_PROCESSES.contains(&normalized.as_str())
}

pub struct ProcessMonitor {
    system: System,
}

impl ProcessMonitor {
    pub fn new() -> Self {
        Self {
            system: System::new(),
        }
    }

    /// Lightweight refresh of process list (no heavy disk/network/memory reads).
    pub fn scan(&mut self, rules: &[BlockedAppRule]) -> ProcessMonitorSnapshot {
        self.system.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing(),
        );

        let rule_map: HashMap<String, String> = rules
            .iter()
            .map(|r| (r.process_name.trim().to_ascii_lowercase(), r.action_mode.clone()))
            .collect();

        let mut seen_names = HashSet::new();
        let mut detected_distractions = Vec::new();
        let mut sample_processes = Vec::new();
        let mut running_count = 0usize;

        for (pid, proc_) in self.system.processes() {
            running_count += 1;
            let raw_name = proc_.name().to_string_lossy().to_string();
            let lower = raw_name.to_ascii_lowercase();
            let protected = is_protected_process(&lower);
            let matched_mode = rule_map.get(&lower).cloned().or_else(|| {
                let stem = lower.trim_end_matches(".exe");
                rule_map.get(stem).cloned()
            });
            let is_blocked = matched_mode.is_some() && !protected;

            if is_blocked {
                detected_distractions.push(RunningProcess {
                    pid: pid.as_u32(),
                    name: raw_name.clone(),
                    is_system_protected: false,
                    is_blocked: true,
                    action_mode: matched_mode.clone(),
                });
            }

            if !protected && seen_names.insert(lower) && sample_processes.len() < 80 {
                sample_processes.push(RunningProcess {
                    pid: pid.as_u32(),
                    name: raw_name,
                    is_system_protected: false,
                    is_blocked,
                    action_mode: matched_mode,
                });
            }
        }

        sample_processes.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        detected_distractions.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

        ProcessMonitorSnapshot {
            platform: std::env::consts::OS.to_string(),
            mode: "native_tauri".to_string(),
            can_terminate: true,
            note: "Native Tauri process monitor active. Critical OS processes are protected and never terminated.".to_string(),
            running_count,
            detected_distractions,
            sample_processes,
            checked_at: now_utc_iso(),
        }
    }

    /// Explicitly requested close action for a user-configured distracting application.
    pub fn close_process_by_name(&mut self, process_name: &str) -> AppResult<usize> {
        let target = process_name.trim().to_ascii_lowercase();
        if target.is_empty() {
            return Err(RegainError::Validation("Process name is required".into()));
        }
        if is_protected_process(&target) {
            return Err(RegainError::ProtectedProcess(process_name.to_string()));
        }

        self.system.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing(),
        );

        let own_pid = Pid::from_u32(std::process::id());
        let mut closed = 0usize;
        for (pid, proc_) in self.system.processes() {
            if *pid == own_pid {
                continue;
            }
            let lower = proc_.name().to_string_lossy().to_ascii_lowercase();
            if lower == target || lower.trim_end_matches(".exe") == target.trim_end_matches(".exe") {
                if is_protected_process(&lower) {
                    return Err(RegainError::ProtectedProcess(lower));
                }
                if proc_.kill() {
                    closed += 1;
                }
            }
        }
        Ok(closed)
    }
}

impl Default for ProcessMonitor {
    fn default() -> Self {
        Self::new()
    }
}
