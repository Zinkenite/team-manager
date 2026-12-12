use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, State};
use tauri_plugin_autostart::ManagerExt;

use crate::blender_ipc::BlenderBridge;
use crate::db::Database;
use crate::git_identity::{inspect_git_repo, normalize_git_url};
use crate::git_ops;
use crate::models::{
    ActivityLogEntry, AppSettings, ApprovedProject, ApprovedRepo, AuthSessionPayload,
    BlenderBridgeStatus, BugReport, FeedbackItem, GitCommitEntry, GitRepoInspection,
    GitRepoStatus, LocalGitIdentity, ManualEntryInput, RoadmapMilestone, StudioTask, TaskBoard,
    TimeSession, TrackerStatus,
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
    db: State<'_, Arc<Database>>,
) -> Result<(), String> {
    db.sync_cloud_projects_to_local(&projects)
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
// Settings, Autostart, Auth, Sync & Discord
// ----------------------------------------------------------------------------

#[tauri::command]
pub fn get_app_settings(
    app: AppHandle,
    db: State<'_, Arc<Database>>,
) -> Result<AppSettings, String> {
    let mut settings = db.get_app_settings()?;
    if let Ok(enabled) = app.autolaunch().is_enabled() {
        settings.autostart_enabled = enabled;
    }
    Ok(settings)
}

#[tauri::command]
pub fn update_app_settings(
    supabase_url: String,
    supabase_anon_key: String,
    discord_webhook_url: String,
    github_repo: String,
    weekly_target_hours: f64,
    db: State<'_, Arc<Database>>,
) -> Result<AppSettings, String> {
    db.set_setting("supabase_url", supabase_url.trim())?;
    db.set_setting("supabase_anon_key", supabase_anon_key.trim())?;
    db.set_setting("discord_webhook_url", discord_webhook_url.trim())?;
    db.set_setting("github_repo", github_repo.trim())?;
    db.set_setting("weekly_target_hours", &weekly_target_hours.to_string())?;
    db.get_app_settings()
}

#[tauri::command]
pub fn set_autostart(
    enabled: bool,
    app: AppHandle,
    db: State<'_, Arc<Database>>,
) -> Result<bool, String> {
    let manager = app.autolaunch();
    if enabled {
        manager.enable().map_err(|e| format!("Failed enabling autostart: {e}"))?;
    } else {
        manager.disable().map_err(|e| format!("Failed disabling autostart: {e}"))?;
    }
    db.set_setting("autostart_enabled", if enabled { "true" } else { "false" })?;
    Ok(enabled)
}

#[tauri::command]
pub fn save_auth_session(
    auth: AuthSessionPayload,
    db: State<'_, Arc<Database>>,
) -> Result<(), String> {
    db.save_auth_session(&auth)
}

#[tauri::command]
pub fn clear_auth_session(db: State<'_, Arc<Database>>) -> Result<(), String> {
    db.clear_auth_session()
}

#[tauri::command]
pub async fn trigger_sync_now(sync: State<'_, Arc<SyncService>>) -> Result<usize, String> {
    sync.sync_once().await
}

#[tauri::command]
pub async fn send_discord_test(
    title: String,
    message: String,
    sync: State<'_, Arc<SyncService>>,
) -> Result<(), String> {
    sync.send_discord_notification(&title, &message).await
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
) -> Result<(), String> {
    db.set_local_repo_path(&normalized_url, &local_path)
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
pub async fn git_pull(local_path: String, stash_first: bool) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || git_ops::pull_repo(&local_path, stash_first))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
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
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        git_ops::discard_file(&local_path, &file_path, is_untracked)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_switch_branch(local_path: String, branch: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || git_ops::switch_branch(&local_path, &branch))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_abort_merge(local_path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || git_ops::abort_merge(&local_path))
        .await
        .map_err(|e| format!("Task join error: {e}"))?
}

#[tauri::command]
pub async fn git_clone_repo(
    remote_url: String,
    target_parent_dir: String,
    normalized_url: String,
    db: State<'_, Arc<Database>>,
) -> Result<String, String> {
    let cloned = tauri::async_runtime::spawn_blocking(move || {
        git_ops::clone_repo(&remote_url, &target_parent_dir)
    })
    .await
    .map_err(|e| format!("Task join error: {e}"))??;
    let _ = db.set_local_repo_path(&normalized_url, &cloned);
    Ok(cloned)
}

#[tauri::command]
pub fn open_folder_in_explorer(path: String) -> Result<(), String> {
    git_ops::open_folder(&path)
}

#[tauri::command]
pub async fn get_local_git_identity() -> Result<LocalGitIdentity, String> {
    tauri::async_runtime::spawn_blocking(git_ops::get_local_git_identity)
        .await
        .map_err(|e| format!("Task join error: {e}"))
}
