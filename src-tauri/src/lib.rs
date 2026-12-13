pub mod blender_ipc;
pub mod commands;
pub mod db;
pub mod git_identity;
pub mod git_ops;
pub mod models;
pub mod sync;
pub mod tracker;
pub mod tray;
pub mod windows_monitor;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{Manager, WindowEvent};

pub static ALLOW_CLOSE_FOR_UPDATE: AtomicBool = AtomicBool::new(false);

#[tauri::command]
fn prepare_for_update(app: tauri::AppHandle) {
    ALLOW_CLOSE_FOR_UPDATE.store(true, Ordering::SeqCst);
    if let Some(overlay) = app.get_webview_window("notification-overlay") {
        let _ = overlay.close();
    }
    let engine = app.state::<Arc<TrackerEngine>>();
    engine.shutdown();
}
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

use crate::blender_ipc::BlenderBridge;
use crate::db::Database;
use crate::sync::SyncService;
use crate::tracker::TrackerEngine;
use crate::tray::{setup_tray, show_main_window};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter("hacktrack=info")
        .try_init();

    let db = Arc::new(Database::open().expect("Failed initializing HackTrack SQLite database"));
    let blender = BlenderBridge::new().expect("Failed initializing Blender IPC bridge");
    let tracker = TrackerEngine::new(Arc::clone(&db), Arc::clone(&blender));
    let sync = SyncService::new(Arc::clone(&db), Arc::clone(&tracker));

    let db_state = Arc::clone(&db);
    let db_setup = Arc::clone(&db);
    let blender_state = Arc::clone(&blender);
    let tracker_state = Arc::clone(&tracker);
    let sync_state = Arc::clone(&sync);

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--background"]),
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(db_state)
        .manage(blender_state)
        .manage(tracker_state)
        .manage(sync_state)
        .manage(commands::OverlayNotificationState(std::sync::Mutex::new(None)))
        .setup(move |app| {
            // Enable Windows login autostart by default on first launch
            if db_setup.get_setting("autostart_initialized").ok().flatten().as_deref() != Some("true") {
                if app.autolaunch().enable().is_ok() {
                    let _ = db_setup.set_setting("autostart_enabled", "true");
                }
                let _ = db_setup.set_setting("autostart_initialized", "true");
            }

            // Start background services completely independent of the UI window
            blender.start_server();
            tracker.start_loop(app.handle().clone());
            sync.start_loop(app.handle().clone());

            // Setup system tray with live tooltip and quick pause/resume
            setup_tray(app.handle(), Arc::clone(&tracker))?;

            // If launched with --background (e.g. Windows login autostart), stay minimized in tray
            let launched_in_bg = std::env::args().any(|a| a == "--background");
            if launched_in_bg {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }

            Ok(())
        })
        .on_window_event(|window, event| {
            // Minimize to system tray when the window close button is clicked,
            // unless we are closing for an in-app update.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if !ALLOW_CLOSE_FOR_UPDATE.load(Ordering::SeqCst) && window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            prepare_for_update,
            commands::get_tracker_status,
            commands::set_tracking_paused,
            commands::toggle_tracking_paused,
            commands::list_activity_log,
            commands::list_projects,
            commands::create_project,
            commands::update_project,
            commands::sync_cloud_projects_to_local,
            commands::delete_project,
            commands::add_approved_repo,
            commands::remove_approved_repo,
            commands::inspect_local_git_folder,
            commands::preview_normalized_git_url,
            commands::list_sessions,
            commands::add_manual_entry,
            commands::delete_session,
            commands::get_blender_bridge_status,
            commands::install_blender_addon,
            commands::export_blender_bridge_to_folder,
            commands::get_blender_addon_source,
            commands::get_app_settings,
            commands::update_app_settings,
            commands::set_autostart,
            commands::save_auth_session,
            commands::clear_auth_session,
            commands::trigger_sync_now,
            commands::list_boards,
            commands::upsert_board,
            commands::delete_board,
            commands::list_tasks,
            commands::upsert_task,
            commands::delete_task,
            commands::list_bugs,
            commands::upsert_bug,
            commands::delete_bug,
            commands::list_feedback,
            commands::upsert_feedback,
            commands::reorder_feedback,
            commands::delete_feedback,
            commands::list_milestones,
            commands::upsert_milestone,
            commands::delete_milestone,
            commands::get_local_repo_path,
            commands::set_local_repo_path,
            commands::git_repo_status,
            commands::git_commit_log,
            commands::git_fetch,
            commands::git_pull,
            commands::git_commit_and_push,
            commands::git_push,
            commands::git_discard_file,
            commands::git_switch_branch,
            commands::git_abort_merge,
            commands::git_clone_repo,
            commands::open_folder_in_explorer,
            commands::get_local_git_identity,
            commands::show_desktop_overlay,
            commands::get_pending_overlay_notification,
            commands::hide_desktop_overlay,
            commands::focus_main_on_section,
        ])
        .run(tauri::generate_context!())
        .expect("error while running HackTrack");
}
