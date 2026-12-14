use serde::{Deserialize, Serialize};

pub const IDLE_THRESHOLD_SECONDS: u64 = 300; // Fixed 5 minutes

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TrackerStateKind {
    Tracking,
    Paused,
    Idle,
    Inactive,
    Unverified,
    ExcludedPersonal,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SupportedApp {
    Godot,
    Blender,
    Workspace,
    Manual,
}

impl SupportedApp {
    pub fn as_str(&self) -> &'static str {
        match self {
            SupportedApp::Godot => "godot",
            SupportedApp::Blender => "blender",
            SupportedApp::Workspace => "workspace",
            SupportedApp::Manual => "manual",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackerStatus {
    pub state: TrackerStateKind,
    pub is_paused: bool,
    pub idle_seconds: u64,
    pub idle_threshold_seconds: u64,
    pub active_app: Option<String>,
    pub active_project_id: Option<String>,
    pub active_project_name: Option<String>,
    pub active_project_color: Option<String>,
    pub active_repo_identity: Option<String>,
    pub active_session_id: Option<String>,
    pub active_session_seconds: i64,
    pub manual_check_in: i64,
    #[serde(default)]
    pub manual_mode: bool,
    pub status_reason: String,
    pub blender_connected_instances: usize,
    #[serde(default)]
    pub watched_repos_count: usize,
    pub unsynced_count: i64,
    pub last_sync_at: Option<String>,
    pub sync_error: Option<String>,
}

impl Default for TrackerStatus {
    fn default() -> Self {
        Self {
            state: TrackerStateKind::Inactive,
            is_paused: false,
            idle_seconds: 0,
            idle_threshold_seconds: IDLE_THRESHOLD_SECONDS,
            active_app: None,
            active_project_id: None,
            active_project_name: None,
            active_project_color: None,
            active_repo_identity: None,
            active_session_id: None,
            active_session_seconds: 0,
            manual_check_in: 0,
            manual_mode: false,
            status_reason: "Standing by — work in Godot, Blender, or edit files in a linked repo to track".to_string(),
            blender_connected_instances: 0,
            watched_repos_count: 0,
            unsynced_count: 0,
            last_sync_at: None,
            sync_error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovedProject {
    pub id: String,
    pub name: String,
    pub slug: String,
    pub color: String,
    pub weekly_target_hours: f64,
    pub description: String,
    pub created_at: String,
    pub repos: Vec<ApprovedRepo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovedRepo {
    pub id: String,
    pub project_id: String,
    pub normalized_url: String,
    pub raw_url: String,
    pub root_commit: Option<String>,
    pub label: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeSession {
    pub id: String,
    pub project_id: Option<String>,
    pub project_name: String,
    pub project_color: String,
    pub repo_identity: Option<String>,
    pub app_name: String,
    pub source: String, // "automatic" | "manual"
    pub started_at: String,
    pub ended_at: String,
    pub duration_seconds: i64,
    pub status: String, // "active" | "completed" | "recovered"
    pub verified: bool,
    pub category: String,
    pub notes: String,
    pub task_id: Option<String>,
    pub synced_at: Option<String>,
    pub sync_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManualEntryInput {
    pub user_id: Option<String>,
    pub team_id: Option<String>,
    pub team_name: Option<String>,
    pub project_id: String,
    pub started_at: String,
    pub duration_minutes: i64,
    pub category: String,
    pub notes: String,
    pub task_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityLogEntry {
    pub id: i64,
    pub timestamp: String,
    pub state: String,
    pub app_name: Option<String>,
    pub project_name: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoInspection {
    pub repo_root: String,
    pub normalized_url: Option<String>,
    pub raw_url: Option<String>,
    pub root_commit: Option<String>,
    pub suggested_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlenderInstallTarget {
    pub version: String,
    pub addons_dir: String,
    pub installed: bool,
    pub addon_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlenderBridgeStatus {
    pub ipc_port: u16,
    pub ipc_config_path: String,
    pub connected_instances: usize,
    pub targets: Vec<BlenderInstallTarget>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub supabase_url: String,
    pub supabase_anon_key: String,
    pub user_id: Option<String>,
    pub user_email: Option<String>,
    pub user_display_name: Option<String>,
    pub team_id: Option<String>,
    pub team_name: Option<String>,
    pub access_token: Option<String>,
    #[serde(default)]
    pub refresh_token: Option<String>,
    pub github_repo: String,
    pub weekly_target_hours: f64,
    pub autostart_enabled: bool,
    pub tracking_paused: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthSessionPayload {
    pub user_id: String,
    pub email: String,
    pub display_name: String,
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: Option<String>,
    pub team_id: Option<String>,
    pub team_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalGitIdentity {
    pub name: Option<String>,
    pub email: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayNotificationPayload {
    pub id: String,
    pub title: String,
    pub body: String,
    pub kind: String,    // bug | feedback | task | chat
    pub section: String, // bugs | feedback | tasks | chat
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskSubtask {
    pub id: String,
    pub title: String,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskAttachment {
    pub id: String,
    pub kind: String, // image | audio | file
    pub name: String,
    pub src: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskFilePath {
    pub id: String,
    pub path: String,
    pub kind: String, // file | folder
    pub label: String,
    #[serde(default)]
    pub notes: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardColumn {
    pub id: String,
    pub title: String,
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskBoard {
    pub id: String,
    pub name: String,
    pub columns: Vec<BoardColumn>,
    pub sort_order: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StudioTask {
    pub id: String,
    pub board_id: Option<String>,
    pub project_id: Option<String>,
    pub milestone_id: Option<String>,
    pub title: String,
    pub description: String,
    pub status: String,   // column id (e.g. ideas | todo | in_progress | done | custom)
    pub priority: String, // urgent | high | medium | low
    pub assignee: String,
    pub due_date: Option<String>,
    pub estimated_hours: f64,
    pub tracked_seconds: i64,
    pub subtasks: Vec<TaskSubtask>,
    #[serde(default)]
    pub attachments: Vec<TaskAttachment>,
    #[serde(default)]
    pub file_paths: Vec<TaskFilePath>,
    #[serde(default)]
    pub comments: Vec<BugComment>,
    #[serde(default)]
    pub ai_ignore: bool,
    pub github_pr_url: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BugComment {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author_id: Option<String>,
    pub author: String,
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_url: Option<String>,
    #[serde(default)]
    pub is_attachment: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edited_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BugReport {
    pub id: String,
    pub project_id: Option<String>,
    pub title: String,
    pub severity: String, // critical | high | medium | low
    pub status: String,   // open | triaged | in_progress | fixed | closed
    pub description: String,
    pub assignee: String,
    pub reporter: String,
    pub comments: Vec<BugComment>,
    #[serde(default)]
    pub ai_ignore: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackItem {
    pub id: String,
    pub project_id: Option<String>,
    pub title: String,
    pub body: String,
    pub category: String, // gameplay | art | audio | ux | performance | other
    pub status: String,   // open | under_review | accepted | converted | declined
    pub sort_order: i64,
    pub author: String,
    pub converted_task_id: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoadmapMilestone {
    pub id: String,
    pub project_id: Option<String>,
    pub title: String,
    pub description: String,
    pub status: String, // planned | in_progress | completed | delayed
    pub start_date: Option<String>,
    pub target_date: Option<String>,
    pub progress: i64,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileChange {
    pub path: String,
    pub status: String, // M | A | D | R | ? | U
    pub size_bytes: u64,
    pub staged: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRepoStatus {
    pub local_path: String,
    pub branch: String,
    pub branches: Vec<String>,
    pub remote_url: Option<String>,
    pub has_remote: bool,
    pub ahead: u32,
    pub behind: u32,
    pub has_conflicts: bool,
    pub conflicted_files: Vec<String>,
    pub changes: Vec<GitFileChange>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitEntry {
    pub hash: String,
    pub short_hash: String,
    pub author_name: String,
    pub author_email: String,
    pub date_iso: String,
    pub subject: String,
    pub body: String,
    pub is_local_unpushed: bool,
    #[serde(default)]
    pub is_remote_incoming: bool,
    pub files_changed: u32,
    pub insertions: u32,
    pub deletions: u32,
    pub files: Vec<String>,
}
