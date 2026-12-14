use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindowBuilder};

use crate::blender_ipc::BlenderBridge;
use crate::db::Database;
use crate::git_identity::{inspect_git_repo, normalize_git_url};
use crate::git_ops;
use crate::models::{
    ActivityLogEntry, AppSettings, ApprovedProject, ApprovedRepo, AuthSessionPayload,
    BlenderBridgeStatus, BugReport, FeedbackItem, GitCommitEntry, GitRepoInspection,
    GitRepoStatus, LocalGitIdentity, ManualEntryInput, OverlayNotificationPayload,
    RoadmapMilestone, StudioTask, TaskBoard, TimeSession, TrackerStatus,
};
use crate::sync::SyncService;
use crate::tracker::TrackerEngine;

// ----------------------------------------------------------------------------
// Tracker Controls & Status
// ----------------------------------------------------------------------------

#[tauri::command]
pub fn get_tracker_status(tracker: State<'_, Arc<TrackerEngine>>) -> TrackerStatus {
    tracker.get_status()
}

#[tauri::command]
pub fn set_tracking_paused(
    paused: bool,
    tracker: State<'_, Arc<TrackerEngine>>,
) -> TrackerStatus {
    tracker.set_paused(paused)
}

#[tauri::command]
pub fn toggle_tracking_paused(tracker: State<'_, Arc<TrackerEngine>>) -> TrackerStatus {
    tracker.toggle_pause()
}

#[tauri::command]
pub fn list_activity_log(
    limit: Option<i64>,
    db: State<'_, Arc<Database>>,
) -> Result<Vec<ActivityLogEntry>, String> {
    db.list_activity_log(limit.unwrap_or(50))
}

// ----------------------------------------------------------------------------
// Approved Projects & Git Repo Identification
// ----------------------------------------------------------------------------

#[tauri::command]
pub fn list_projects(db: State<'_, Arc<Database>>) -> Result<Vec<ApprovedProject>, String> {
    db.list_projects()
}

#[tauri::command]
pub fn create_project(
    name: String,
    color: String,
    weekly_target_hours: f64,
    description: String,
    db: State<'_, Arc<Database>>,
) -> Result<ApprovedProject, String> {
    if name.trim().is_empty() {
        return Err("Project name cannot be empty".to_string());
    }
    db.create_project(&name, &color, weekly_target_hours, &description)
}

#[tauri::command]
pub fn update_project(
    project_id: String,
    name: String,
    weekly_target_hours: f64,
    description: String,
    db: State<'_, Arc<Database>>,
) -> Result<(), String> {
    if name.trim().is_empty() {
        return Err("Project name cannot be empty".to_string());
    }
    db.update_project(&project_id, &name, weekly_target_hours, &description)
}

#[tauri::command]
pub fn sync_cloud_projects_to_local(
    projects: Vec<ApprovedProject>,
    team_id: Option<String>,
    db: State<'_, Arc<Database>>,
    tracker: State<'_, Arc<TrackerEngine>>,
) -> Result<(), String> {
    db.sync_cloud_projects_to_local(&projects, team_id)?;
    tracker.refresh_repo_watches();
    Ok(())
}

#[tauri::command]
pub fn delete_project(project_id: String, db: State<'_, Arc<Database>>) -> Result<(), String> {
    db.delete_project(&project_id)
}

#[tauri::command]
pub fn add_approved_repo(
    project_id: String,
    raw_url: String,
    label: String,
    db: State<'_, Arc<Database>>,
) -> Result<ApprovedRepo, String> {
    db.add_approved_repo(&project_id, &raw_url, &label)
}

#[tauri::command]
pub fn remove_approved_repo(repo_id: String, db: State<'_, Arc<Database>>) -> Result<(), String> {
    db.remove_approved_repo(&repo_id)
}

#[tauri::command]
pub fn inspect_local_git_folder(folder_path: String) -> Result<GitRepoInspection, String> {
    let path = PathBuf::from(folder_path);
    inspect_git_repo(&path)
        .ok_or_else(|| "No Git repository (.git) found in the selected folder or its parents.".to_string())
}

#[tauri::command]
pub fn preview_normalized_git_url(raw_url: String) -> Option<String> {
    normalize_git_url(&raw_url)
}

// ----------------------------------------------------------------------------
// Time Sessions & Manual Entries
// ----------------------------------------------------------------------------

#[tauri::command]
pub fn list_sessions(
    limit: Option<i64>,
    db: State<'_, Arc<Database>>,
) -> Result<Vec<TimeSession>, String> {
    db.list_sessions(limit.unwrap_or(200))
}

#[tauri::command]
pub fn add_manual_entry(
    input: ManualEntryInput,
    db: State<'_, Arc<Database>>,
) -> Result<TimeSession, String> {
    db.add_manual_entry(&input)
}

#[tauri::command]
pub fn delete_session(session_id: String, db: State<'_, Arc<Database>>) -> Result<(), String> {
    db.delete_session(&session_id)
}

// ----------------------------------------------------------------------------
// Blender IPC Bridge & Add-on Installation
// ----------------------------------------------------------------------------

#[tauri::command]
pub fn get_blender_bridge_status(blender: State<'_, Arc<BlenderBridge>>) -> BlenderBridgeStatus {
    blender.get_status()
}

#[tauri::command]
pub fn install_blender_addon(
    version: String,
    blender: State<'_, Arc<BlenderBridge>>,
) -> Result<String, String> {
    blender.install_to_blender_version(&version)
}

#[tauri::command]
pub fn export_blender_bridge_to_folder(
    folder_path: String,
    blender: State<'_, Arc<BlenderBridge>>,
) -> Result<String, String> {
    blender.export_bridge_module_to_dir(&PathBuf::from(folder_path))
}

#[tauri::command]
pub fn get_blender_addon_source(blender: State<'_, Arc<BlenderBridge>>) -> String {
    blender.get_addon_source().to_string()
}

// ----------------------------------------------------------------------------
// Settings, Autostart, Auth & Sync
// ----------------------------------------------------------------------------

#[tauri::command]
pub fn get_app_settings(
    db: State<'_, Arc<Database>>,
) -> Result<AppSettings, String> {
    let mut settings = db.get_app_settings()?;
    settings.autostart_enabled = true;
    Ok(settings)
}

#[tauri::command]
pub fn update_app_settings(
    supabase_url: String,
    supabase_anon_key: String,
    github_repo: String,
    weekly_target_hours: f64,
    db: State<'_, Arc<Database>>,
) -> Result<AppSettings, String> {
    db.set_setting("supabase_url", supabase_url.trim())?;
    db.set_setting("supabase_anon_key", supabase_anon_key.trim())?;
    db.set_setting("github_repo", github_repo.trim())?;
    db.set_setting("weekly_target_hours", &weekly_target_hours.to_string())?;
    db.get_app_settings()
}

#[tauri::command]
pub fn save_auth_session(
    auth: AuthSessionPayload,
    db: State<'_, Arc<Database>>,
    tracker: State<'_, Arc<TrackerEngine>>,
) -> Result<(), String> {
    db.save_auth_session(&auth)?;
    tracker.refresh_repo_watches();
    Ok(())
}

#[tauri::command]
pub fn update_auth_tokens(
    db: State<'_, Arc<Database>>,
    user_id: String,
    access_token: String,
    refresh_token: Option<String>,
) -> Result<(), String> {
    db.update_tokens(&user_id, &access_token, refresh_token.as_deref())
}

#[tauri::command]
pub fn clear_auth_session(
    db: State<'_, Arc<Database>>,
    tracker: State<'_, Arc<TrackerEngine>>,
) -> Result<(), String> {
    db.clear_auth_session()?;
    tracker.refresh_repo_watches();
    Ok(())
}

#[tauri::command]
pub async fn reconcile_session_owners(
    db: State<'_, Arc<Database>>,
    user_id: String,
    team_id: String,
    ids: Vec<String>,
) -> Result<usize, String> {
    db.reconcile_session_owners(&user_id, &team_id, &ids)
}

#[tauri::command]
pub fn workspace_writes(db: State<'_, Arc<Database>>, scope: String, key: Option<String>, payload: Option<String>) -> Result<Vec<String>, String> {
    db.workspace_writes(&scope,key,payload)
}

#[tauri::command]
pub fn manual_action(tracker: State<'_, Arc<TrackerEngine>>, action: String, user: String, team: String) -> Result<TrackerStatus, String> {
    tracker.manual_action(&action, &user, &team)
}

#[tauri::command]
pub async fn trigger_sync_now(sync: State<'_, Arc<SyncService>>) -> Result<usize, String> {
    sync.sync_once().await
}

// ----------------------------------------------------------------------------
// Studio Collaboration Commands (Tasks, Bugs, Feedback, Roadmap)
// ----------------------------------------------------------------------------

#[tauri::command]
pub fn list_boards(db: State<'_, Arc<Database>>) -> Result<Vec<TaskBoard>, String> {
    db.list_boards()
}

#[tauri::command]
pub fn upsert_board(board: TaskBoard, db: State<'_, Arc<Database>>) -> Result<TaskBoard, String> {
    db.upsert_board(&board)
}

#[tauri::command]
pub fn delete_board(board_id: String, db: State<'_, Arc<Database>>) -> Result<(), String> {
    db.delete_board(&board_id)
}

#[tauri::command]
pub fn list_tasks(db: State<'_, Arc<Database>>) -> Result<Vec<StudioTask>, String> {
    db.list_tasks()
}

#[tauri::command]
pub fn upsert_task(task: StudioTask, db: State<'_, Arc<Database>>) -> Result<StudioTask, String> {
    db.upsert_task(&task)
}

#[tauri::command]
pub fn delete_task(task_id: String, db: State<'_, Arc<Database>>) -> Result<(), String> {
    db.delete_task(&task_id)
}

#[tauri::command]
pub fn list_bugs(db: State<'_, Arc<Database>>) -> Result<Vec<BugReport>, String> {
    db.list_bugs()
}

#[tauri::command]
pub fn upsert_bug(bug: BugReport, db: State<'_, Arc<Database>>) -> Result<BugReport, String> {
    db.upsert_bug(&bug)
}

#[tauri::command]
pub fn delete_bug(bug_id: String, db: State<'_, Arc<Database>>) -> Result<(), String> {
    db.delete_bug(&bug_id)
}

#[tauri::command]
pub fn list_feedback(db: State<'_, Arc<Database>>) -> Result<Vec<FeedbackItem>, String> {
    db.list_feedback()
}

#[tauri::command]
pub fn upsert_feedback(
    item: FeedbackItem,
    db: State<'_, Arc<Database>>,
) -> Result<FeedbackItem, String> {
    db.upsert_feedback(&item)
}

#[tauri::command]
pub fn reorder_feedback(
    ordered_ids: Vec<String>,
    db: State<'_, Arc<Database>>,
) -> Result<(), String> {
    db.reorder_feedback(&ordered_ids)
}

#[tauri::command]
pub fn delete_feedback(feedback_id: String, db: State<'_, Arc<Database>>) -> Result<(), String> {
    db.delete_feedback(&feedback_id)
}

#[tauri::command]
pub fn list_milestones(db: State<'_, Arc<Database>>) -> Result<Vec<RoadmapMilestone>, String> {
    db.list_milestones()
}

#[tauri::command]
pub fn upsert_milestone(
    milestone: RoadmapMilestone,
    db: State<'_, Arc<Database>>,
) -> Result<RoadmapMilestone, String> {
    db.upsert_milestone(&milestone)
}

#[tauri::command]
pub fn delete_milestone(milestone_id: String, db: State<'_, Arc<Database>>) -> Result<(), String> {
    db.delete_milestone(&milestone_id)
}

// ----------------------------------------------------------------------------
// GitHub / Local Git Operations
// ----------------------------------------------------------------------------

#[tauri::command]
pub fn get_local_repo_path(
    normalized_url: String,
    db: State<'_, Arc<Database>>,
) -> Result<Option<String>, String> {
    db.get_local_repo_path(&normalized_url)
}

#[tauri::command]
pub fn set_local_repo_path(
    normalized_url: String,
    local_path: String,
    db: State<'_, Arc<Database>>,
    tracker: State<'_, Arc<TrackerEngine>>,
) -> Result<(), String> {
    db.set_local_repo_path(&normalized_url, &local_path)?;
    tracker.refresh_repo_watches();
    Ok(())
}

#[tauri::command]
pub async fn git_repo_status(local_path: String) -> Result<GitRepoStatus, String> {
    tauri::async_runtime::spawn_blocking(move || git_ops::get_repo_status(&local_path))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_commit_log(
    local_path: String,
    limit: Option<u32>,
) -> Result<Vec<GitCommitEntry>, String> {
    let n = limit.unwrap_or(80);
    tauri::async_runtime::spawn_blocking(move || git_ops::get_commit_log(&local_path, n))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_fetch(local_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || git_ops::fetch_repo(&local_path))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_pull(
    local_path: String,
    stash_first: bool,
    tracker: State<'_, Arc<TrackerEngine>>,
) -> Result<String, String> {
    tracker.suppress_repo_watch_for(std::time::Duration::from_secs(5));
    let res = tauri::async_runtime::spawn_blocking(move || git_ops::pull_repo(&local_path, stash_first))
        .await
        .map_err(|e| format!("Task join error: {e}"))?;
    tracker.suppress_repo_watch_for(std::time::Duration::from_secs(5));
    res
}

#[tauri::command]
pub async fn git_commit_and_push(
    local_path: String,
    files: Vec<String>,
    message: String,
    push: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_ops::commit_and_push(&local_path, files, message, push)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_file_diff(
    local_path: String,
    file_path: String,
    is_untracked: bool,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_ops::get_file_diff(&local_path, &file_path, is_untracked)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_push(local_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || git_ops::push_only(&local_path))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_discard_file(
    local_path: String,
    file_path: String,
    is_untracked: bool,
    tracker: State<'_, Arc<TrackerEngine>>,
) -> Result<(), String> {
    tracker.suppress_repo_watch_for(std::time::Duration::from_secs(5));
    let res = tauri::async_runtime::spawn_blocking(move || {
        git_ops::discard_file(&local_path, &file_path, is_untracked)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?;
    tracker.suppress_repo_watch_for(std::time::Duration::from_secs(5));
    res
}

#[tauri::command]
pub async fn git_switch_branch(
    local_path: String,
    branch: String,
    tracker: State<'_, Arc<TrackerEngine>>,
) -> Result<String, String> {
    tracker.suppress_repo_watch_for(std::time::Duration::from_secs(5));
    let res = tauri::async_runtime::spawn_blocking(move || git_ops::switch_branch(&local_path, &branch))
        .await
        .map_err(|e| format!("Task join error: {e}"))?;
    tracker.suppress_repo_watch_for(std::time::Duration::from_secs(5));
    res
}

#[tauri::command]
pub async fn git_abort_merge(
    local_path: String,
    tracker: State<'_, Arc<TrackerEngine>>,
) -> Result<String, String> {
    tracker.suppress_repo_watch_for(std::time::Duration::from_secs(5));
    let res = tauri::async_runtime::spawn_blocking(move || git_ops::abort_merge(&local_path))
        .await
        .map_err(|e| format!("Task join error: {e}"))?;
    tracker.suppress_repo_watch_for(std::time::Duration::from_secs(5));
    res
}

#[tauri::command]
pub async fn git_clone_repo(
    remote_url: String,
    target_parent_dir: String,
    normalized_url: String,
    db: State<'_, Arc<Database>>,
    tracker: State<'_, Arc<TrackerEngine>>,
) -> Result<String, String> {
    tracker.suppress_repo_watch_for(std::time::Duration::from_secs(5));
    let cloned = tauri::async_runtime::spawn_blocking(move || {
        git_ops::clone_repo(&remote_url, &target_parent_dir)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))??;
    let _ = db.set_local_repo_path(&normalized_url, &cloned);
    tracker.suppress_repo_watch_for(std::time::Duration::from_secs(5));
    tracker.refresh_repo_watches();
    Ok(cloned)
}

#[tauri::command]
pub fn open_folder_in_explorer(path: String) -> Result<(), String> {
    git_ops::open_folder(&path)
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    git_ops::open_url(&url)
}

#[tauri::command]
pub async fn get_local_git_identity() -> Result<LocalGitIdentity, String> {
    tauri::async_runtime::spawn_blocking(git_ops::get_local_git_identity)
        .await
        .map_err(|e| format!("Task join error: {e}"))
}

// ----------------------------------------------------------------------------
// Floating Always-On-Top Desktop Notification Overlay
// ----------------------------------------------------------------------------

pub struct OverlayNotificationState(pub Mutex<Option<OverlayNotificationPayload>>);

fn hide_overlay_window(win: &tauri::WebviewWindow) {
    let _ = win.set_ignore_cursor_events(true);
    let _ = win.set_always_on_top(false);
    let _ = win.hide();
    #[cfg(windows)]
    {
        if let Ok(hwnd) = win.hwnd() {
            unsafe {
                windows_sys::Win32::UI::WindowsAndMessaging::ShowWindow(
                    hwnd.0 as _,
                    windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE,
                );
            }
        }
    }
}

// Creating a WebView2 window inside a synchronous IPC handler can deadlock Windows.
#[tauri::command]
pub async fn show_desktop_overlay(
    app: AppHandle,
    state: State<'_, OverlayNotificationState>,
    title: String,
    body: String,
    kind: String,
    section: String,
) -> Result<(), String> {
    let payload = OverlayNotificationPayload {
        id: uuid::Uuid::new_v4().to_string(),
        title,
        body,
        kind,
        section,
    };

    if let Ok(mut guard) = state.0.lock() {
        *guard = Some(payload.clone());
    }

    let overlay_w = 388.0_f64;
    let overlay_h = 116.0_f64;

    // Position cleanly at top-right of the primary monitor
    let (pos_x, pos_y) = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| {
            let scale = m.scale_factor();
            let sw = m.size().width as f64 / scale;
            let ox = m.position().x as f64 / scale;
            let oy = m.position().y as f64 / scale;
            (ox + sw - overlay_w - 14.0, oy + 14.0)
        })
        .unwrap_or((1100.0, 20.0));

    if let Some(existing) = app.get_webview_window("notification-overlay") {
        let _ = existing.set_size(tauri::Size::Logical(tauri::LogicalSize::new(
            overlay_w, overlay_h,
        )));
        let _ = existing.set_position(tauri::Position::Logical(tauri::LogicalPosition::new(
            pos_x, pos_y,
        )));
        let _ = existing.set_ignore_cursor_events(false);
        let _ = existing.set_always_on_top(true);
        #[cfg(windows)]
        {
            if let Ok(hwnd) = existing.hwnd() {
                unsafe {
                    windows_sys::Win32::UI::WindowsAndMessaging::ShowWindow(
                        hwnd.0 as _,
                        windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNOACTIVATE,
                    );
                }
            } else {
                let _ = existing.show();
            }
        }
        #[cfg(not(windows))]
        {
            let _ = existing.show();
        }
        let _ = existing.emit("overlay:notify", &payload);
        return Ok(());
    }

    let win = WebviewWindowBuilder::new(
        &app,
        "notification-overlay",
        WebviewUrl::App("index.html?overlay=1".into()),
    )
    .title("HackTrack Notification")
    .inner_size(overlay_w, overlay_h)
    .position(pos_x, pos_y)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .shadow(false)
    .focused(false)
    .build()
    .map_err(|e| format!("Failed creating notification overlay: {e}"))?;

    let _ = win.set_ignore_cursor_events(false);
    let _ = win.emit("overlay:notify", &payload);
    Ok(())
}

#[tauri::command]
pub fn get_pending_overlay_notification(
    state: State<'_, OverlayNotificationState>,
) -> Option<OverlayNotificationPayload> {
    state.0.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
pub fn hide_desktop_overlay(
    app: AppHandle,
    state: State<'_, OverlayNotificationState>,
) -> Result<(), String> {
    if let Ok(mut guard) = state.0.lock() {
        *guard = None;
    }
    if let Some(win) = app.get_webview_window("notification-overlay") {
        hide_overlay_window(&win);
    }
    Ok(())
}

#[tauri::command]
pub fn focus_main_on_section(
    app: AppHandle,
    state: State<'_, OverlayNotificationState>,
    section: String,
) -> Result<(), String> {
    if let Ok(mut guard) = state.0.lock() {
        *guard = None;
    }
    if let Some(overlay) = app.get_webview_window("notification-overlay") {
        hide_overlay_window(&overlay);
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.show();
        let _ = main.unminimize();
        let _ = main.set_focus();
        let _ = main.emit("app:navigate", section);
    }
    Ok(())
}

// ----------------------------------------------------------------------------
// Full-Screen Always-On-Top "Are you still working?" Check-In Overlay
// ----------------------------------------------------------------------------

#[tauri::command]
pub async fn show_still_working_overlay(app: AppHandle) -> Result<(), String> {
    let (ox, oy, sw, sh) = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| {
            let scale = m.scale_factor();
            (
                m.position().x as f64 / scale,
                m.position().y as f64 / scale,
                m.size().width as f64 / scale,
                m.size().height as f64 / scale,
            )
        })
        .unwrap_or((0.0, 0.0, 1920.0, 1080.0));

    if let Some(existing) = app.get_webview_window("still-working-overlay") {
        let _ = existing.set_size(tauri::Size::Logical(tauri::LogicalSize::new(sw, sh)));
        let _ = existing.set_position(tauri::Position::Logical(tauri::LogicalPosition::new(ox, oy)));
        let _ = existing.set_ignore_cursor_events(false);
        let _ = existing.set_always_on_top(true);
        let _ = existing.show();
        let _ = existing.set_focus();
        let _ = existing.emit("still-working:show", ());
        return Ok(());
    }

    let win = WebviewWindowBuilder::new(
        &app,
        "still-working-overlay",
        WebviewUrl::App("index.html?stillworking=1".into()),
    )
    .title("HackTrack Check-In")
    .inner_size(sw, sh)
    .position(ox, oy)
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(false)
    .shadow(false)
    .focused(true)
    .build()
    .map_err(|e| format!("Failed creating still-working overlay: {e}"))?;

    let _ = win.set_ignore_cursor_events(false);
    let _ = win.emit("still-working:show", ());
    Ok(())
}

#[tauri::command]
pub fn hide_still_working_overlay(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("still-working-overlay") {
        hide_overlay_window(&win);
    }
    Ok(())
}

#[tauri::command]
pub fn respond_still_working(app: AppHandle, keep_working: bool) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("still-working-overlay") {
        hide_overlay_window(&win);
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.emit("still-working:response", keep_working);
    }
    Ok(())
}
