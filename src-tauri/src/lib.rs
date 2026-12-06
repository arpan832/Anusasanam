pub mod ai;
pub mod commands;
pub mod credentials;
pub mod db;
pub mod error;
pub mod gamification;
pub mod integrations;
pub mod models;
pub mod monitor;

use std::sync::Mutex;
use tauri::Manager;

pub struct AppState {
    pub db: Mutex<db::Database>,
    pub monitor: Mutex<monitor::ProcessMonitor>,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let app_dir = app
                .path()
                .app_data_dir()
                .expect("failed to resolve local app data directory");
            std::fs::create_dir_all(&app_dir)?;
            let db_path = app_dir.join("anusasanam.db");
            let database = db::Database::open(&db_path)
                .map_err(|e| Box::new(e) as Box<dyn std::error::Error>)?;
            app.manage(AppState {
                db: Mutex::new(database),
                monitor: Mutex::new(monitor::ProcessMonitor::new()),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_runtime_info,
            commands::get_settings,
            commands::update_settings,
            commands::get_user,
            commands::update_user,
            commands::list_subjects,
            commands::create_subject,
            commands::delete_subject,
            commands::get_overview,
            commands::get_active_focus_session,
            commands::start_focus_session,
            commands::pause_focus_session,
            commands::resume_focus_session,
            commands::complete_focus_session,
            commands::abort_focus_session,
            commands::list_focus_sessions,
            commands::log_interruption,
            commands::list_interruptions,
            commands::list_blocked_apps,
            commands::upsert_blocked_app,
            commands::delete_blocked_app,
            commands::scan_processes,
            commands::close_distracting_app,
            commands::list_app_usage,
            commands::log_app_usage,
            commands::list_tasks,
            commands::create_task,
            commands::update_task,
            commands::delete_task,
            commands::reschedule_missed_tasks,
            commands::list_routines,
            commands::create_routine,
            commands::delete_routine,
            commands::add_routine_task,
            commands::delete_routine_task,
            commands::apply_routine_to_date,
            commands::list_journal_entries,
            commands::search_journal_entries,
            commands::get_journal_calendar,
            commands::create_journal_entry,
            commands::update_journal_entry,
            commands::delete_journal_entry,
            commands::merge_journal_entries,
            commands::split_journal_entry,
            commands::get_daily_reflection,
            commands::save_daily_reflection,
            commands::list_projects,
            commands::create_project,
            commands::update_project,
            commands::delete_project,
            commands::create_milestone,
            commands::toggle_milestone,
            commands::delete_milestone,
            commands::get_coding_summary,
            commands::add_manual_coding_activity,
            commands::delete_coding_activity,
            commands::save_integration_config,
            commands::sync_coding_integration,
            commands::get_gamification_overview,
            commands::claim_quest,
            commands::mark_achievements_notified,
            commands::get_analytics,
            commands::list_test_scores,
            commands::create_test_score,
            commands::delete_test_score,
            commands::save_ai_credential,
            commands::clear_ai_credential,
            commands::list_ollama_models,
            commands::list_ai_conversations,
            commands::get_ai_messages,
            commands::delete_ai_conversation,
            commands::clear_all_ai_history,
            commands::run_ai_feature,
            commands::apply_proposed_plan,
            commands::dismiss_proposed_plan,
            commands::create_backup,
            commands::list_backups,
            commands::restore_backup,
            commands::export_data,
            commands::import_data,
            commands::delete_all_personal_data,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Anusasanam desktop application");
}
