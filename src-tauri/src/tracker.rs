use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::blender_ipc::BlenderBridge;
use crate::db::Database;
use crate::git_identity::inspect_git_repo;
use crate::models::{ApprovedProject, TrackerStateKind, TrackerStatus, IDLE_THRESHOLD_SECONDS};
use crate::repo_watcher::RepoWatcher;
use crate::tray::update_tray_status;
use crate::windows_monitor::{
    extract_godot_project_path, get_foreground_window, get_idle_seconds, get_process_details,
    is_blender_exe, is_godot_exe, is_godot_playtest,
};

/// Brief alt-tabs (checking docs, HackTrack Chat/Bugs, references) up to 30s continue
/// counting live toward the active session before holding it.
const UNFOCUS_GRACE_SECONDS: i64 = 30;
const REPO_ACTIVITY_WINDOW_SECS: u64 = 240;
const FG_SAVE_GRACE_SECS: u64 = 3;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateResumeState {
    kind: String,
    session_id: String,
    project_id: Option<String>,
    repo_identity: Option<String>,
    app_name: String,
    accumulated_seconds: i64,
    since_check: i64,
    saved_at_unix: i64,
    #[serde(default)]
    manual_mode: bool,
    #[serde(default)]
    manual_user: Option<String>,
    #[serde(default)]
    manual_team: Option<String>,
}

#[derive(Debug, Clone)]
struct ActiveSessionRuntime {
    session_id: String,
    project_id: String,
    repo_identity: String,
    app_name: String,
    accumulated_seconds: i64,
    seconds_since_db_flush: i64,
    unfocused_seconds: i64,
    /// Tracks ONLY the idle seconds that were actually credited to `accumulated_seconds`,
    /// preventing over-trimming when the user alt-tabs and then goes AFK.
    credited_idle_seconds: i64,
}

enum EvaluatedActivity {
    Tracking {
        app_name: String,
        project: ApprovedProject,
        repo_identity: String,
    },
    ExcludedPersonal {
        app_name: String,
    },
    Unverified {
        app_name: String,
        reason: String,
    },
    Inactive,
}

struct ManualTimer {
    user: String,
    team: String,
    id: Option<String>,
    seconds: i64,
    since_check: i64,
    last: std::time::Instant,
}

pub struct TrackerEngine {
    manual: Mutex<Option<ManualTimer>>,
    db: Arc<Database>,
    blender: Arc<BlenderBridge>,
    repo_watcher: Arc<RepoWatcher>,
    last_fg_tracking_at: Mutex<Option<Instant>>,
    watch_sync_counter: Mutex<u64>,
    cached_repo: Mutex<Option<(std::path::PathBuf, std::time::SystemTime, crate::models::GitRepoInspection)>>,
    paused: Mutex<bool>,
    status: Mutex<TrackerStatus>,
    active_session: Mutex<Option<ActiveSessionRuntime>>,
    last_logged_state: Mutex<String>,
    last_tick_utc: Mutex<DateTime<Utc>>,
}

impl TrackerEngine {
    pub fn new(db: Arc<Database>, blender: Arc<BlenderBridge>) -> Arc<Self> {
        let initial_paused = db
            .get_setting("tracking_paused")
            .ok()
            .flatten()
            .as_deref()
            == Some("true");

        let repo_watcher = RepoWatcher::new();
        let watched_count = repo_watcher.sync_watched_repos(&db);

        let mut initial_manual = None;
        let mut initial_active_session = None;
        let mut initial_status = TrackerStatus::default();
        initial_status.is_paused = initial_paused;
        initial_status.watched_repos_count = watched_count;
        if initial_paused {
            initial_status.state = TrackerStateKind::Paused;
            initial_status.status_reason = "Tracking paused by user".to_string();
        }
        initial_status.unsynced_count = db.count_unsynced_sessions();

        // Restore an active manual or automatic session checkpointed right before an in-app update
        if let Ok(Some(raw)) = db.get_setting("resume_session_after_update") {
            let _ = db.delete_setting("resume_session_after_update");
            if let Ok(resume) = serde_json::from_str::<UpdateResumeState>(&raw) {
                let age_ok = Utc::now().timestamp() - resume.saved_at_unix <= 600;
                if age_ok && db.session_in_workspace(&resume.session_id) {
                    if resume.kind == "manual" {
                        let check = resume.since_check.clamp(0, 599);
                        let user = resume
                            .manual_user
                            .or_else(|| db.get_setting("user_id").ok().flatten())
                            .unwrap_or_default();
                        let team = resume
                            .manual_team
                            .or_else(|| db.get_setting("team_id").ok().flatten())
                            .unwrap_or_default();
                        initial_manual = Some(ManualTimer {
                            user,
                            team,
                            id: Some(resume.session_id.clone()),
                            seconds: resume.accumulated_seconds,
                            since_check: check,
                            last: Instant::now(),
                        });
                        initial_status.state = TrackerStateKind::Tracking;
                        initial_status.active_app = Some("manual".to_string());
                        initial_status.active_project_name = db.get_setting("team_name").ok().flatten();
                        initial_status.active_session_id = Some(resume.session_id);
                        initial_status.active_session_seconds = resume.accumulated_seconds;
                        initial_status.manual_check_in = check;
                        initial_status.manual_mode = true;
                        initial_status.status_reason = "Resumed manual session after update".to_string();
                    } else if resume.kind == "auto" {
                        if let (Some(pid), Some(repo_id)) = (resume.project_id, resume.repo_identity) {
                            initial_active_session = Some(ActiveSessionRuntime {
                                session_id: resume.session_id.clone(),
                                project_id: pid,
                                repo_identity: repo_id,
                                app_name: resume.app_name.clone(),
                                accumulated_seconds: resume.accumulated_seconds,
                                seconds_since_db_flush: 0,
                                unfocused_seconds: 0,
                                credited_idle_seconds: 0,
                            });
                            initial_status.state = TrackerStateKind::Tracking;
                            initial_status.active_app = Some(resume.app_name);
                            initial_status.active_session_id = Some(resume.session_id);
                            initial_status.active_session_seconds = resume.accumulated_seconds;
                            initial_status.status_reason = "Resumed session after update".to_string();
                            if resume.manual_mode {
                                let user = resume
                                    .manual_user
                                    .or_else(|| db.get_setting("user_id").ok().flatten())
                                    .unwrap_or_default();
                                let team = resume
                                    .manual_team
                                    .or_else(|| db.get_setting("team_id").ok().flatten())
                                    .unwrap_or_default();
                                initial_manual = Some(ManualTimer {
                                    user,
                                    team,
                                    id: None,
                                    seconds: 0,
                                    since_check: 0,
                                    last: Instant::now(),
                                });
                                initial_status.manual_mode = true;
                            }
                        }
                    }
                }
            }
        }

        Arc::new(Self {
            db,
            blender,
            repo_watcher,
            last_fg_tracking_at: Mutex::new(None),
            watch_sync_counter: Mutex::new(0),
            manual: Mutex::new(initial_manual),
            cached_repo: Mutex::new(None),
            paused: Mutex::new(initial_paused),
            status: Mutex::new(initial_status),
            active_session: Mutex::new(initial_active_session),
            last_logged_state: Mutex::new(String::new()),
            last_tick_utc: Mutex::new(Utc::now()),
        })
    }

    pub fn refresh_repo_watches(&self) {
        let count = self.repo_watcher.sync_watched_repos(&self.db);
        if let Ok(mut st) = self.status.lock() {
            st.watched_repos_count = count;
        }
    }

    pub fn suppress_repo_watch_for(&self, duration: Duration) {
        self.repo_watcher.suppress_for(duration);
    }

    pub fn get_status(&self) -> TrackerStatus {
        let mut st = self
            .status
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default();
        st.unsynced_count = self.db.count_unsynced_sessions();
        st.blender_connected_instances = self.blender.connected_count();
        st.watched_repos_count = self.repo_watcher.watched_count();
        st
    }

    pub fn is_paused(&self) -> bool {
        self.paused.lock().map(|p| *p).unwrap_or(false)
    }

    pub fn set_paused(&self, paused: bool) -> TrackerStatus {
        if let Ok(mut p) = self.paused.lock() {
            *p = paused;
        }
        let _ = self
            .db
            .set_setting("tracking_paused", if paused { "true" } else { "false" });

        if paused {
            self.finalize_active_session(0);
            self.log_transition(
                "paused",
                None,
                None,
                "Tracking paused by user",
            );
        } else {
            self.log_transition(
                "resumed",
                None,
                None,
                "Tracking resumed by user",
            );
        }

        if let Ok(mut st) = self.status.lock() {
            st.is_paused = paused;
            if paused && st.active_app.as_deref() != Some("manual") {
                st.state = TrackerStateKind::Paused;
                st.active_project_id = None;
                st.active_project_name = None;
                st.active_project_color = None;
                st.active_repo_identity = None;
                st.active_session_id = None;
                st.active_session_seconds = 0;
                st.status_reason = "Tracking paused by user".to_string();
            }
        }
        self.get_status()
    }

    pub fn toggle_pause(&self) -> TrackerStatus {
        let next = !self.is_paused();
        self.set_paused(next)
    }

    pub fn update_sync_meta(&self, last_sync_at: Option<String>, sync_error: Option<String>) {
        if let Ok(mut st) = self.status.lock() {
            if last_sync_at.is_some() {
                st.last_sync_at = last_sync_at;
            }
            st.sync_error = sync_error;
            st.unsynced_count = self.db.count_unsynced_sessions();
        }
    }

    /// Starts the 1-second background monitoring loop completely independent of the UI WebView.
    pub fn start_loop(self: &Arc<Self>, app_handle: AppHandle) {
        let engine = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(1));
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let mut last = None;
            loop {
                interval.tick().await;
                let snapshot = engine.tick_once();
                let identity = (snapshot.state.clone(), snapshot.active_session_id.clone());
                if last.as_ref() != Some(&identity) {
                    engine.db.sync_needed.notify_one();
                    last = Some(identity);
                }
                update_tray_status(&app_handle, &snapshot);
                let _ = app_handle.emit("tracker:status", &snapshot);
            }
        });
    }

    /// Gracefully manages manual fallback mode while letting automatic tracking take priority.
    pub fn manual_action(&self, action: &str, user: &str, team: &str) -> Result<TrackerStatus, String> {
        let mut guard = self.manual.lock().map_err(|e| e.to_string())?;
        match (action, guard.as_mut()) {
            ("start", None) => {
                self.finalize_active_session(0);
                let id = self.db.start_manual(user, team)?;
                *guard = Some(ManualTimer {
                    user: user.to_string(),
                    team: team.to_string(),
                    id: Some(id),
                    seconds: 0,
                    since_check: 0,
                    last: std::time::Instant::now(),
                });
            }
            ("continue", Some(timer))
                if timer
                    .id
                    .as_deref()
                    .is_none_or(|id| self.db.session_in_workspace(id)) =>
            {
                timer.since_check = 0;
                timer.last = std::time::Instant::now();
                if timer.id.is_none() {
                    let status = {
                        let mut st = self.status.lock().unwrap();
                        st.manual_mode = true;
                        st.manual_check_in = 0;
                        st.clone()
                    };
                    return Ok(status);
                }
            }
            ("stop", Some(timer)) => {
                if let Some(ref id) = timer.id {
                    self.db.finish_manual(id, timer.seconds)?;
                }
                *guard = None;
                let has_auto = self
                    .active_session
                    .lock()
                    .ok()
                    .and_then(|g| g.as_ref().map(|_| ()))
                    .is_some();
                if has_auto {
                    let status = {
                        let mut st = self.status.lock().unwrap();
                        st.manual_mode = false;
                        st.manual_check_in = 0;
                        st.clone()
                    };
                    self.db.sync_needed.notify_one();
                    return Ok(status);
                }
            }
            ("stop", None) => return Ok(self.get_status()),
            _ => return Err("Timer changed. Check the tracker and try again.".into()),
        }
        let status = self.manual_status(guard.as_ref());
        self.db.sync_needed.notify_one();
        Ok(status)
    }

    fn manual_status(&self, timer: Option<&ManualTimer>) -> TrackerStatus {
        let mut st = self.status.lock().unwrap();
        let check = timer.map_or(0, |t| t.since_check);
        st.state = if timer.is_some() && check < 600 {
            TrackerStateKind::Tracking
        } else {
            TrackerStateKind::Inactive
        };
        st.manual_check_in = check;
        st.manual_mode = timer.is_some();
        st.idle_seconds = 0;
        st.active_session_id = timer.and_then(|t| t.id.clone());
        st.active_session_seconds = timer.map_or(0, |t| t.seconds);
        st.active_app = timer.map(|_| "manual".into());
        st.active_project_name = timer.and_then(|_| self.db.get_setting("team_name").ok().flatten());
        st.active_project_id = None;
        st.active_project_color = None;
        st.active_repo_identity = None;
        st.watched_repos_count = self.repo_watcher.watched_count();
        st.status_reason = if timer.is_none() {
            "Manual session ended".to_string()
        } else if check >= 600 {
            "Waiting for check-in".to_string()
        } else {
            "Manual session · switches to Godot, Blender, or Repo when active".to_string()
        };
        st.clone()
    }

    fn yield_manual_session(&self, timer: &mut ManualTimer) {
        if let Some(id) = timer.id.take() {
            let _ = self.db.finish_manual(&id, timer.seconds);
            timer.seconds = 0;
            timer.since_check = 0;
            timer.last = std::time::Instant::now();
            self.db.sync_needed.notify_one();
        }
    }

    pub fn shutdown(&self) {
        let _ = self.manual_action("stop", "", "");
        self.finalize_active_session(0);
    }

    /// Saves the currently running manual or automatic session so it resumes with
    /// its accumulated duration immediately after an in-app update restarts HackTrack.
    pub fn prepare_for_update_restart(&self) {
        let (manual_mode, manual_user, manual_team) = if let Ok(guard) = self.manual.lock() {
            if let Some(ref t) = *guard {
                if let Some(ref id) = t.id {
                    let _ = self.db.update_active_session(id, t.seconds);
                    let state = UpdateResumeState {
                        kind: "manual".to_string(),
                        session_id: id.clone(),
                        project_id: None,
                        repo_identity: None,
                        app_name: "manual".to_string(),
                        accumulated_seconds: t.seconds,
                        since_check: t.since_check,
                        saved_at_unix: Utc::now().timestamp(),
                        manual_mode: true,
                        manual_user: Some(t.user.clone()),
                        manual_team: Some(t.team.clone()),
                    };
                    if let Ok(json) = serde_json::to_string(&state) {
                        let _ = self.db.set_setting("resume_session_after_update", &json);
                    }
                    return;
                }
                (true, Some(t.user.clone()), Some(t.team.clone()))
            } else {
                (false, None, None)
            }
        } else {
            (false, None, None)
        };

        if let Ok(guard) = self.active_session.lock() {
            if let Some(ref s) = *guard {
                let _ = self.db.update_active_session(&s.session_id, s.accumulated_seconds);
                let state = UpdateResumeState {
                    kind: "auto".to_string(),
                    session_id: s.session_id.clone(),
                    project_id: Some(s.project_id.clone()),
                    repo_identity: Some(s.repo_identity.clone()),
                    app_name: s.app_name.clone(),
                    accumulated_seconds: s.accumulated_seconds,
                    since_check: 0,
                    saved_at_unix: Utc::now().timestamp(),
                    manual_mode,
                    manual_user,
                    manual_team,
                };
                if let Ok(json) = serde_json::to_string(&state) {
                    let _ = self.db.set_setting("resume_session_after_update", &json);
                }
            }
        }
    }

    pub fn cancel_update_restart(&self) {
        let _ = self.db.delete_setting("resume_session_after_update");
    }

    fn log_transition(
        &self,
        state: &str,
        app_name: Option<&str>,
        project_name: Option<&str>,
        message: &str,
    ) {
        let key = format!("{state}|{:?}|{:?}|{message}", app_name, project_name);
        if let Ok(mut last) = self.last_logged_state.lock() {
            if *last == key {
                return;
            }
            *last = key;
        }
        self.db
            .append_activity_log(state, app_name, project_name, message);
    }

    fn finalize_active_session(&self, trim_seconds: i64) {
        let maybe_session = self
            .active_session
            .lock()
            .ok()
            .and_then(|mut guard| guard.take());

        if let Some(sess) = maybe_session {
            let final_duration = (sess.accumulated_seconds - trim_seconds).max(0);
            let ended_at = (Utc::now() - chrono::Duration::seconds(trim_seconds.max(0))).to_rfc3339();
            let _ = self
                .db
                .finish_active_session(&sess.session_id, final_duration, &ended_at);
        }
    }

    fn evaluate_foreground(&self) -> EvaluatedActivity {
        let Some(fg) = get_foreground_window() else {
            return EvaluatedActivity::Inactive;
        };

        if is_godot_exe(&fg.exe_name) {
            let details = get_process_details(fg.pid);
            let mut inherited_from_parent = false;
            let mut project_dir = extract_godot_project_path(
                details.command_line.as_deref(),
                details.current_dir.as_deref(),
            );

            // If this is a child Godot playtest / debug window (F5), inherit the parent editor's project path.
            if project_dir.is_none() {
                if let Some(ppid) = details.parent_pid {
                    if ppid != 0 && ppid != fg.pid {
                        let parent_details = get_process_details(ppid);
                        project_dir = extract_godot_project_path(
                            parent_details.command_line.as_deref(),
                            parent_details.current_dir.as_deref(),
                        );
                        if project_dir.is_some() {
                            inherited_from_parent = true;
                        }
                    }
                }
            }

            let is_playtest = is_godot_playtest(
                details.command_line.as_deref(),
                &fg.window_title,
                inherited_from_parent,
            );
            let godot_app_name = if is_playtest { "godot_playtest" } else { "godot" };

            let Some(project_dir) = project_dir else {
                return EvaluatedActivity::Unverified {
                    app_name: godot_app_name.to_string(),
                    reason: "Godot is open, but no project.godot path could be detected (Project Manager or unverified launch)".to_string(),
                };
            };

            return self.match_path_to_approved_repo(godot_app_name, &project_dir);
        }

        if is_blender_exe(&fg.exe_name) {
            let Some(instance) = self.blender.get_instance_for_pid(fg.pid) else {
                return EvaluatedActivity::Unverified {
                    app_name: "blender".to_string(),
                    reason: "Blender is focused — install & enable the HackTrack Bridge add-on to verify the open .blend file".to_string(),
                };
            };

            if !instance.is_saved || instance.blend_path.trim().is_empty() {
                return EvaluatedActivity::Unverified {
                    app_name: "blender".to_string(),
                    reason: "Blender has an unsaved .blend file — save inside an approved Git repository to track".to_string(),
                };
            }

            return self.match_path_to_approved_repo("blender", Path::new(&instance.blend_path));
        }

        EvaluatedActivity::Inactive
    }

    fn match_path_to_approved_repo(&self, app_name: &str, path: &Path) -> EvaluatedActivity {
        let cached = || {
            let (_, dir) = crate::git_identity::find_git_dir(path)?;
            let config = crate::git_identity::resolve_common_git_dir(&dir).join("config");
            let modified = config.metadata().ok()?.modified().ok()?;
            let mut cache = self.cached_repo.lock().ok()?;
            if let Some((previous,stamp,repo)) = cache.as_ref() {
                if previous == &config && *stamp == modified { return Some(repo.clone()); }
            }
            let repo = inspect_git_repo(path)?;
            *cache = Some((config,modified,repo.clone()));
            Some(repo)
        };
        let Some(inspection) = cached().or_else(|| inspect_git_repo(path)) else {
            return EvaluatedActivity::Unverified {
                app_name: app_name.to_string(),
                reason: format!(
                    "{} project is not inside a Git repository — marked unverified and not credited",
                    format_app_label(app_name)
                ),
            };
        };

        let Some(normalized) = inspection.normalized_url else {
            return EvaluatedActivity::Unverified {
                app_name: app_name.to_string(),
                reason: format!(
                    "{} Git repository has no configured remote URL — marked unverified",
                    format_app_label(app_name)
                ),
            };
        };

        match self.db.find_project_by_normalized_repo(&normalized) {
            Ok(Some((project, _repo))) => {
                // Remember this teammate's local folder for the GitHub tab (strictly local SQLite)
                let _ = self.db.set_local_repo_path(&normalized, &inspection.repo_root);
                EvaluatedActivity::Tracking {
                    app_name: app_name.to_string(),
                    project,
                    repo_identity: normalized,
                }
            }
            Ok(None) => {
                // Privacy guarantee: never log or store personal repo names or paths.
                EvaluatedActivity::ExcludedPersonal {
                    app_name: app_name.to_string(),
                }
            }
            Err(_) => EvaluatedActivity::Unverified {
                app_name: app_name.to_string(),
                reason: "Unable to query approved repository registry".to_string(),
            },
        }
    }

    fn evaluate_repo_activity(&self) -> Option<(ApprovedProject, String, String)> {
        let activity = self
            .repo_watcher
            .recent_activity(Duration::from_secs(REPO_ACTIVITY_WINDOW_SECS))?;

        if let Ok(guard) = self.last_fg_tracking_at.lock() {
            if let Some(fg_at) = *guard {
                if activity.observed_at <= fg_at + Duration::from_secs(FG_SAVE_GRACE_SECS) {
                    return None;
                }
            }
        }

        let (project, _) = self
            .db
            .find_project_by_normalized_repo(&activity.normalized_url)
            .ok()??;
        Some((project, activity.normalized_url, activity.file_label))
    }

    fn credit_tracking_tick(
        &self,
        app_name: String,
        project: ApprovedProject,
        repo_identity: String,
        status_reason: String,
        idle_seconds: u64,
        blender_connected: usize,
        unsynced_count: i64,
        watched_repos: usize,
    ) -> TrackerStatus {
        let need_new = {
            let guard = self.active_session.lock().unwrap();
            match guard.as_ref() {
                Some(curr) => {
                    curr.project_id != project.id
                        || curr.app_name != app_name
                        || curr.repo_identity != repo_identity
                }
                None => true,
            }
        };

        if need_new {
            self.finalize_active_session(0);
            if let Ok(session_id) =
                self.db
                    .start_auto_session(&project, &repo_identity, &app_name)
            {
                let mut guard = self.active_session.lock().unwrap();
                *guard = Some(ActiveSessionRuntime {
                    session_id,
                    project_id: project.id.clone(),
                    repo_identity: repo_identity.clone(),
                    app_name: app_name.clone(),
                    accumulated_seconds: 1,
                    seconds_since_db_flush: 1,
                    unfocused_seconds: 0,
                    credited_idle_seconds: if idle_seconds > 0 { 1 } else { 0 },
                });
                self.log_transition(
                    "tracking",
                    Some(&app_name),
                    Some(&project.name),
                    &format!("Tracking {} ({})", project.name, format_app_label(&app_name)),
                );
            }
        } else if let Ok(mut guard) = self.active_session.lock() {
            if let Some(ref mut curr) = *guard {
                curr.accumulated_seconds += 1;
                curr.seconds_since_db_flush += 1;
                curr.unfocused_seconds = 0;
                if idle_seconds == 0 {
                    curr.credited_idle_seconds = 0;
                } else {
                    curr.credited_idle_seconds += 1;
                }
                if curr.seconds_since_db_flush >= 15 {
                    let _ = self
                        .db
                        .update_active_session(&curr.session_id, curr.accumulated_seconds);
                    curr.seconds_since_db_flush = 0;
                }
            }
        }

        let (sess_id, sess_secs) = {
            let guard = self.active_session.lock().unwrap();
            guard
                .as_ref()
                .map(|s| (Some(s.session_id.clone()), s.accumulated_seconds))
                .unwrap_or((None, 0))
        };

        let mut st = self.status.lock().unwrap();
        st.state = TrackerStateKind::Tracking;
        st.is_paused = false;
        st.idle_seconds = idle_seconds;
        st.manual_mode = false;
        st.manual_check_in = 0;
        st.active_app = Some(app_name);
        st.active_project_id = Some(project.id);
        st.active_project_name = Some(project.name);
        st.active_project_color = Some(project.color);
        st.active_repo_identity = Some(repo_identity);
        st.active_session_id = sess_id;
        st.active_session_seconds = sess_secs;
        st.status_reason = status_reason;
        st.blender_connected_instances = blender_connected;
        st.watched_repos_count = watched_repos;
        st.unsynced_count = unsynced_count;
        st.clone()
    }

    fn handle_inactive_tick(
        &self,
        idle_seconds: u64,
        blender_connected: usize,
        unsynced_count: i64,
        watched_repos: usize,
    ) -> TrackerStatus {
        let mut should_finalize = false;
        // (session_id, app_name, accumulated_seconds, unfocused_seconds, within_grace)
        let mut active_info: Option<(String, String, i64, i64, bool)> = None;

        if let Ok(mut guard) = self.active_session.lock() {
            if let Some(ref mut curr) = *guard {
                curr.unfocused_seconds += 1;
                if curr.unfocused_seconds <= UNFOCUS_GRACE_SECONDS {
                    curr.accumulated_seconds += 1;
                    curr.seconds_since_db_flush += 1;
                    if idle_seconds == 0 {
                        curr.credited_idle_seconds = 0;
                    } else {
                        curr.credited_idle_seconds += 1;
                    }
                    if curr.seconds_since_db_flush >= 15 {
                        let _ = self
                            .db
                            .update_active_session(&curr.session_id, curr.accumulated_seconds);
                        curr.seconds_since_db_flush = 0;
                    }
                    active_info = Some((
                        curr.session_id.clone(),
                        curr.app_name.clone(),
                        curr.accumulated_seconds,
                        curr.unfocused_seconds,
                        true,
                    ));
                } else if curr.unfocused_seconds < IDLE_THRESHOLD_SECONDS as i64 {
                    active_info = Some((
                        curr.session_id.clone(),
                        curr.app_name.clone(),
                        curr.accumulated_seconds,
                        curr.unfocused_seconds,
                        false,
                    ));
                } else {
                    should_finalize = true;
                }
            }
        }

        if should_finalize {
            self.finalize_active_session(0);
            self.log_transition(
                "inactive",
                None,
                None,
                "Ended session after 5 minutes without active work",
            );
        }

        let mut st = self.status.lock().unwrap();
        st.manual_mode = false;
        st.manual_check_in = 0;
        if let Some((sess_id, app_name, sess_secs, away_secs, within_grace)) = active_info {
            st.is_paused = false;
            st.idle_seconds = idle_seconds;
            st.active_app = Some(app_name.clone());
            st.active_session_id = Some(sess_id);
            st.active_session_seconds = sess_secs;
            if within_grace {
                let remaining_grace = (UNFOCUS_GRACE_SECONDS - away_secs).max(0);
                st.state = TrackerStateKind::Tracking;
                st.status_reason = format!(
                    "Tracking {} (unfocused · {}s grace)",
                    format_app_label(&app_name),
                    remaining_grace
                );
            } else {
                let remaining = (IDLE_THRESHOLD_SECONDS as i64 - away_secs).max(0);
                st.state = TrackerStateKind::Inactive;
                st.status_reason = format!(
                    "Session held while unfocused — resumes automatically within {}m {}s",
                    remaining / 60,
                    remaining % 60
                );
            }
        } else {
            st.state = TrackerStateKind::Inactive;
            st.is_paused = false;
            st.idle_seconds = idle_seconds;
            st.active_app = None;
            st.active_project_id = None;
            st.active_project_name = None;
            st.active_project_color = None;
            st.active_repo_identity = None;
            st.active_session_id = None;
            st.active_session_seconds = 0;
            st.status_reason =
                "Standing by — work in Godot, Blender, or edit files in a linked repo to track"
                    .to_string();
        }
        st.blender_connected_instances = blender_connected;
        st.watched_repos_count = watched_repos;
        st.unsynced_count = unsynced_count;
        st.clone()
    }

    fn tick_once(&self) -> TrackerStatus {
        let fg = self.evaluate_foreground();
        let idle_seconds = get_idle_seconds();
        self.tick_with_activity(fg, idle_seconds)
    }

    fn tick_with_activity(&self, fg: EvaluatedActivity, idle_seconds: u64) -> TrackerStatus {
        // Serialize the decision to start automatic credit with manual start/stop.
        let mut manual = self.manual.lock().unwrap();
        if let Some(t) = manual.as_ref() {
            let valid_workspace = match t.id.as_deref() {
                Some(id) => self.db.session_in_workspace(id),
                None => {
                    self.db.get_setting("user_id").ok().flatten().as_deref() == Some(t.user.as_str())
                        && self.db.get_setting("team_id").ok().flatten().as_deref()
                            == Some(t.team.as_str())
                }
            };
            if !valid_workspace {
                if let Some(t) = manual.take() {
                    if let Some(ref id) = t.id {
                        let _ = self.db.finish_manual(id, t.seconds);
                    }
                }
                return self.manual_status(None);
            }
        }
        let owner_changed = self.active_session.lock().ok()
            .and_then(|guard| guard.as_ref().map(|session| session.session_id.clone()))
            .is_some_and(|id| !self.db.session_in_workspace(&id));
        if owner_changed {
            self.finalize_active_session(0);
        }
        // Guard against PC sleep/hibernate wall-clock jumps (> 30s between ticks)
        let now_utc = Utc::now();
        let slept = {
            let mut last_tick = self.last_tick_utc.lock().unwrap();
            let gap = (now_utc - *last_tick).num_seconds();
            *last_tick = now_utc;
            gap > 30
        };
        if slept {
            self.finalize_active_session(0);
            if let Some(ref mut t) = *manual {
                t.since_check = 600;
                t.last = Instant::now();
            }
            self.log_transition(
                "inactive",
                None,
                None,
                "Finalized previous session after system sleep/resume",
            );
        }

        let should_sync_watches = {
            let mut c = self.watch_sync_counter.lock().unwrap();
            let trigger = *c % 5 == 0;
            *c = c.wrapping_add(1);
            trigger
        };
        if should_sync_watches {
            self.repo_watcher.sync_watched_repos(&self.db);
        }

        let blender_connected = self.blender.connected_count();
        let watched_repos = self.repo_watcher.watched_count();
        let unsynced_count = self.db.count_unsynced_sessions();

        // When Manual mode is ON, automatic tracking takes priority whenever active;
        // otherwise tracking falls back seamlessly to the Manual session.
        if manual.is_some() {
            if !self.is_paused() && idle_seconds < IDLE_THRESHOLD_SECONDS {
                match fg {
                    EvaluatedActivity::Tracking {
                        app_name,
                        project,
                        repo_identity,
                    } => {
                        self.yield_manual_session(manual.as_mut().unwrap());
                        if let Ok(mut fg_guard) = self.last_fg_tracking_at.lock() {
                            *fg_guard = Some(Instant::now());
                        }
                        let reason = format!(
                            "Crediting active time to {} ({}) · manual standby",
                            project.name,
                            format_app_label(&app_name)
                        );
                        let mut st = self.credit_tracking_tick(
                            app_name,
                            project,
                            repo_identity,
                            reason,
                            idle_seconds,
                            blender_connected,
                            unsynced_count,
                            watched_repos,
                        );
                        if let Ok(mut guard) = self.status.lock() {
                            guard.manual_mode = true;
                            guard.manual_check_in = 0;
                            st = guard.clone();
                        }
                        return st;
                    }
                    EvaluatedActivity::Inactive => {
                        if let Some((project, repo_identity, file_label)) =
                            self.evaluate_repo_activity()
                        {
                            self.yield_manual_session(manual.as_mut().unwrap());
                            let reason = format!(
                                "Crediting workspace edits to {} ({}) · manual standby",
                                project.name, file_label
                            );
                            let mut st = self.credit_tracking_tick(
                                "workspace".to_string(),
                                project,
                                repo_identity,
                                reason,
                                idle_seconds,
                                blender_connected,
                                unsynced_count,
                                watched_repos,
                            );
                            if let Ok(mut guard) = self.status.lock() {
                                guard.manual_mode = true;
                                guard.manual_check_in = 0;
                                st = guard.clone();
                            }
                            return st;
                        }

                        let in_grace = self
                            .active_session
                            .lock()
                            .ok()
                            .and_then(|g| {
                                g.as_ref()
                                    .map(|s| s.unfocused_seconds < UNFOCUS_GRACE_SECONDS)
                            })
                            .unwrap_or(false);
                        if in_grace {
                            let mut st = self.handle_inactive_tick(
                                idle_seconds,
                                blender_connected,
                                unsynced_count,
                                watched_repos,
                            );
                            if let Ok(mut guard) = self.status.lock() {
                                guard.manual_mode = true;
                                guard.manual_check_in = 0;
                                st = guard.clone();
                            }
                            return st;
                        }
                        self.finalize_active_session(0);
                    }
                    EvaluatedActivity::ExcludedPersonal { .. }
                    | EvaluatedActivity::Unverified { .. } => {
                        self.finalize_active_session(0);
                    }
                }
            } else if idle_seconds >= IDLE_THRESHOLD_SECONDS {
                let trim_secs = self
                    .active_session
                    .lock()
                    .ok()
                    .and_then(|g| g.as_ref().map(|s| s.credited_idle_seconds))
                    .unwrap_or(0)
                    .min(IDLE_THRESHOLD_SECONDS as i64);
                self.finalize_active_session(trim_secs);
            } else {
                self.finalize_active_session(0);
            }

            let t = manual.as_mut().unwrap();
            if t.id.is_none() {
                match self.db.start_manual(&t.user, &t.team) {
                    Ok(id) => {
                        t.id = Some(id);
                        t.last = Instant::now();
                        if idle_seconds >= IDLE_THRESHOLD_SECONDS {
                            t.seconds = 0;
                            t.since_check = 600;
                        } else {
                            t.seconds = 1;
                            t.since_check = 1;
                            if let Some(ref sid) = t.id {
                                let _ = self.db.update_active_session(sid, t.seconds);
                            }
                        }
                        self.db.sync_needed.notify_one();
                        self.log_transition(
                            "tracking",
                            Some("manual"),
                            None,
                            "Resumed manual session (no automatic activity)",
                        );
                    }
                    Err(e) => {
                        self.update_sync_meta(None, Some(format!("Manual resume failed: {e}")));
                    }
                }
            } else {
                let now = Instant::now();
                let gap = now.duration_since(t.last).as_secs() as i64;
                if gap > 30 {
                    t.since_check = 600;
                    t.last = now;
                } else if gap > 0 && t.since_check < 600 {
                    let elapsed = gap.min(600 - t.since_check);
                    t.seconds += elapsed;
                    t.since_check += elapsed;
                    t.last += Duration::from_secs(elapsed as u64);
                    if let Some(ref sid) = t.id {
                        if let Err(e) = self.db.update_active_session(sid, t.seconds) {
                            self.update_sync_meta(
                                None,
                                Some(format!("Manual checkpoint failed: {e}")),
                            );
                        }
                    }
                }
            }
            return self.manual_status(Some(t));
        }

        // 1. Respect manual pause
        if self.is_paused() {
            self.finalize_active_session(0);
            let mut st = self.status.lock().unwrap();
            st.state = TrackerStateKind::Paused;
            st.is_paused = true;
            st.idle_seconds = idle_seconds;
            st.active_app = None;
            st.active_project_id = None;
            st.active_project_name = None;
            st.active_project_color = None;
            st.active_repo_identity = None;
            st.active_session_id = None;
            st.active_session_seconds = 0;
            st.manual_mode = false;
            st.manual_check_in = 0;
            st.status_reason = "Tracking paused by user".to_string();
            st.blender_connected_instances = blender_connected;
            st.watched_repos_count = watched_repos;
            st.unsynced_count = unsynced_count;
            return st.clone();
        }

        // 2. Fixed 5-minute (300s) idle threshold
        if idle_seconds >= IDLE_THRESHOLD_SECONDS {
            // Trim ONLY the idle seconds that were actually credited to this session
            let trim_secs = self
                .active_session
                .lock()
                .ok()
                .and_then(|g| g.as_ref().map(|s| s.credited_idle_seconds))
                .unwrap_or(0)
                .min(IDLE_THRESHOLD_SECONDS as i64);
            self.finalize_active_session(trim_secs);
            self.log_transition("idle", None, None, "Paused due to 5 minutes of inactivity");

            let mut st = self.status.lock().unwrap();
            st.state = TrackerStateKind::Idle;
            st.is_paused = false;
            st.idle_seconds = idle_seconds;
            st.active_app = None;
            st.active_project_id = None;
            st.active_project_name = None;
            st.active_project_color = None;
            st.active_repo_identity = None;
            st.active_session_id = None;
            st.active_session_seconds = 0;
            st.manual_mode = false;
            st.manual_check_in = 0;
            st.status_reason = format!("Idle for {}m — time is not being credited", idle_seconds / 60);
            st.blender_connected_instances = blender_connected;
            st.watched_repos_count = watched_repos;
            st.unsynced_count = unsynced_count;
            return st.clone();
        }

        // 3. Evaluate foreground app + Git identity (with RepoWatcher fallback on Inactive)
        match fg {
            EvaluatedActivity::Tracking {
                app_name,
                project,
                repo_identity,
            } => {
                if let Ok(mut fg_guard) = self.last_fg_tracking_at.lock() {
                    *fg_guard = Some(Instant::now());
                }
                let reason = format!(
                    "Crediting active time to {} ({})",
                    project.name,
                    format_app_label(&app_name)
                );
                self.credit_tracking_tick(
                    app_name,
                    project,
                    repo_identity,
                    reason,
                    idle_seconds,
                    blender_connected,
                    unsynced_count,
                    watched_repos,
                )
            }
            EvaluatedActivity::ExcludedPersonal { app_name } => {
                self.finalize_active_session(0);
                self.log_transition(
                    "excluded_personal",
                    Some(&app_name),
                    None,
                    "Personal / unapproved Git repository ignored (not recorded)",
                );

                let mut st = self.status.lock().unwrap();
                st.state = TrackerStateKind::ExcludedPersonal;
                st.is_paused = false;
                st.idle_seconds = idle_seconds;
                st.active_app = Some(app_name);
                st.active_project_id = None;
                st.active_project_name = None;
                st.active_project_color = None;
                st.active_repo_identity = None;
                st.active_session_id = None;
                st.active_session_seconds = 0;
                st.manual_mode = false;
                st.manual_check_in = 0;
                st.status_reason =
                    "Personal / unapproved repository detected — excluded and not logged".to_string();
                st.blender_connected_instances = blender_connected;
                st.watched_repos_count = watched_repos;
                st.unsynced_count = unsynced_count;
                st.clone()
            }
            EvaluatedActivity::Unverified { app_name, reason } => {
                self.finalize_active_session(0);
                self.log_transition("unverified", Some(&app_name), None, &reason);

                let mut st = self.status.lock().unwrap();
                st.state = TrackerStateKind::Unverified;
                st.is_paused = false;
                st.idle_seconds = idle_seconds;
                st.active_app = Some(app_name);
                st.active_project_id = None;
                st.active_project_name = None;
                st.active_project_color = None;
                st.active_repo_identity = None;
                st.active_session_id = None;
                st.active_session_seconds = 0;
                st.manual_mode = false;
                st.manual_check_in = 0;
                st.status_reason = reason;
                st.blender_connected_instances = blender_connected;
                st.watched_repos_count = watched_repos;
                st.unsynced_count = unsynced_count;
                st.clone()
            }
            EvaluatedActivity::Inactive => {
                // Live repo filesystem watcher fallback (credit external editors, scripts, tools)
                if let Some((project, repo_identity, file_label)) = self.evaluate_repo_activity() {
                    let reason = format!(
                        "Crediting workspace edits to {} ({})",
                        project.name, file_label
                    );
                    return self.credit_tracking_tick(
                        "workspace".to_string(),
                        project,
                        repo_identity,
                        reason,
                        idle_seconds,
                        blender_connected,
                        unsynced_count,
                        watched_repos,
                    );
                }

                self.handle_inactive_tick(
                    idle_seconds,
                    blender_connected,
                    unsynced_count,
                    watched_repos,
                )
            }
        }
    }
}

fn capitalize(s: &str) -> String {
    let mut chars = s.chars();
    match chars.next() {
        None => String::new(),
        Some(f) => f.to_uppercase().collect::<String>() + chars.as_str(),
    }
}

fn format_app_label(app_name: &str) -> String {
    match app_name {
        "godot_playtest" => "Godot Playtest".to_string(),
        _ => capitalize(app_name),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::blender_ipc::BlenderBridge;

    fn setup_test_db() -> Arc<Database> {
        let db = Arc::new(Database::open_in_memory().unwrap());
        db.set_setting("team_id", "team-1").unwrap();
        db.set_setting("team_name", "Test Studio").unwrap();
        db.set_setting("user_id", "user-1").unwrap();
        let proj = ApprovedProject {
            id: "proj-1".to_string(),
            name: "Studio Core".to_string(),
            slug: "studio-core".to_string(),
            color: "#10B981".to_string(),
            weekly_target_hours: 20.0,
            description: String::new(),
            created_at: "2026-01-01T00:00:00Z".to_string(),
            repos: Vec::new(),
        };
        db.sync_cloud_projects_to_local(&[proj], Some("team-1".to_string())).unwrap();
        db
    }

    #[test]
    fn update_resume_preserves_manual_and_auto_sessions() {
        // 1. Manual session preserved across update restart
        let db = setup_test_db();
        let blender = BlenderBridge::new().unwrap();
        let engine = TrackerEngine::new(Arc::clone(&db), Arc::clone(&blender));

        let sid_manual = db.start_manual("user-1", "team-1").unwrap();
        {
            let mut m = engine.manual.lock().unwrap();
            *m = Some(ManualTimer {
                user: "user-1".to_string(),
                team: "team-1".to_string(),
                id: Some(sid_manual.clone()),
                seconds: 425,
                since_check: 112,
                last: Instant::now(),
            });
        }
        engine.prepare_for_update_restart();
        db.recover_crashed_sessions().unwrap();

        let resumed_engine = TrackerEngine::new(Arc::clone(&db), Arc::clone(&blender));
        let st = resumed_engine.get_status();
        assert_eq!(st.active_app.as_deref(), Some("manual"));
        assert_eq!(st.active_session_id.as_deref(), Some(sid_manual.as_str()));
        assert_eq!(st.active_session_seconds, 425);
        assert_eq!(st.manual_check_in, 112);
        assert!(st.manual_mode);

        // 2. Auto session (godot) preserved across update restart
        let db2 = setup_test_db();
        let engine2 = TrackerEngine::new(Arc::clone(&db2), Arc::clone(&blender));
        let proj = db2.list_projects().unwrap().into_iter().next().unwrap();
        let sid_auto = db2
            .start_auto_session(&proj, "github.com/org/repo", "godot")
            .unwrap();
        {
            let mut a = engine2.active_session.lock().unwrap();
            *a = Some(ActiveSessionRuntime {
                session_id: sid_auto.clone(),
                project_id: proj.id.clone(),
                repo_identity: "github.com/org/repo".to_string(),
                app_name: "godot".to_string(),
                accumulated_seconds: 910,
                seconds_since_db_flush: 5,
                unfocused_seconds: 0,
                credited_idle_seconds: 0,
            });
        }
        engine2.prepare_for_update_restart();
        db2.recover_crashed_sessions().unwrap();

        let resumed_engine2 = TrackerEngine::new(Arc::clone(&db2), Arc::clone(&blender));
        let st2 = resumed_engine2.get_status();
        assert_eq!(st2.active_app.as_deref(), Some("godot"));
        assert_eq!(st2.active_session_id.as_deref(), Some(sid_auto.as_str()));
        assert_eq!(st2.active_session_seconds, 910);
        let guard = resumed_engine2.active_session.lock().unwrap();
        assert_eq!(guard.as_ref().unwrap().accumulated_seconds, 910);
    }

    #[test]
    fn unfocus_grace_counts_for_30_seconds_then_holds_without_double_counting() {
        let db = setup_test_db();
        let blender = BlenderBridge::new().unwrap();
        let engine = TrackerEngine::new(Arc::clone(&db), Arc::clone(&blender));
        let proj = db.list_projects().unwrap().into_iter().next().unwrap();

        let st0 = engine.credit_tracking_tick(
            "godot".to_string(),
            proj.clone(),
            "github.com/org/repo".to_string(),
            "Crediting active time".to_string(),
            0,
            0,
            0,
            0,
        );
        assert_eq!(st0.state, TrackerStateKind::Tracking);
        assert_eq!(st0.active_session_seconds, 1);

        // 30 unfocused ticks still count live as Tracking and credit +30s
        for i in 1..=30 {
            let last_st = engine.handle_inactive_tick(0, 0, 0, 0);
            assert_eq!(last_st.state, TrackerStateKind::Tracking);
            assert_eq!(last_st.active_session_seconds, 1 + i);
            assert!(last_st.active_session_id.is_some());
        }

        // Tick 31 transitions to held (Inactive) without adding a second
        let held = engine.handle_inactive_tick(0, 0, 0, 0);
        assert_eq!(held.state, TrackerStateKind::Inactive);
        assert_eq!(held.active_session_seconds, 31);
        assert!(held.active_session_id.is_some());

        // Refocusing adds only +1 second (no double-counting of the 30s grace period)
        let resumed = engine.credit_tracking_tick(
            "godot".to_string(),
            proj,
            "github.com/org/repo".to_string(),
            "Crediting active time".to_string(),
            0,
            0,
            0,
            0,
        );
        assert_eq!(resumed.state, TrackerStateKind::Tracking);
        assert_eq!(resumed.active_session_seconds, 32);
    }

    #[test]
    fn manual_mode_prioritizes_auto_tracking_and_resumes_manual_when_idle_or_unfocused() {
        let db = setup_test_db();
        let blender = BlenderBridge::new().unwrap();
        let engine = TrackerEngine::new(Arc::clone(&db), Arc::clone(&blender));
        let proj = db.list_projects().unwrap().into_iter().next().unwrap();

        // 1. Start manual session -> manual active with manual_mode = true
        let start_st = engine.manual_action("start", "user-1", "team-1").unwrap();
        assert_eq!(start_st.active_app.as_deref(), Some("manual"));
        assert!(start_st.manual_mode);
        let first_manual_id = start_st.active_session_id.clone().unwrap();

        // Simulate 45 seconds of manual work so the session isn't discarded as a 0s micro-session
        if let Ok(mut guard) = engine.manual.lock() {
            if let Some(ref mut t) = *guard {
                t.seconds = 45;
            }
        }

        // 2. Focus Godot -> yields manual session cleanly and prioritizes Godot
        let godot_st = engine.tick_with_activity(
            EvaluatedActivity::Tracking {
                app_name: "godot".to_string(),
                project: proj.clone(),
                repo_identity: "github.com/org/repo".to_string(),
            },
            0,
        );
        assert_eq!(godot_st.state, TrackerStateKind::Tracking);
        assert_eq!(godot_st.active_app.as_deref(), Some("godot"));
        assert!(godot_st.manual_mode);
        assert_eq!(godot_st.manual_check_in, 0);
        let godot_sid = godot_st.active_session_id.clone().unwrap();
        assert_ne!(godot_sid, first_manual_id);

        // 3. Unfocus for 30s grace -> Godot remains active during grace period
        for _ in 0..30 {
            let grace_st = engine.tick_with_activity(EvaluatedActivity::Inactive, 0);
            assert_eq!(grace_st.state, TrackerStateKind::Tracking);
            assert_eq!(grace_st.active_app.as_deref(), Some("godot"));
            assert!(grace_st.manual_mode);
        }

        // 4. Tick 31 without activity -> Godot session ends and manual resumes automatically
        let resumed_manual_st = engine.tick_with_activity(EvaluatedActivity::Inactive, 0);
        assert_eq!(resumed_manual_st.state, TrackerStateKind::Tracking);
        assert_eq!(resumed_manual_st.active_app.as_deref(), Some("manual"));
        assert!(resumed_manual_st.manual_mode);
        assert_eq!(resumed_manual_st.active_session_seconds, 1);
        let second_manual_id = resumed_manual_st.active_session_id.clone().unwrap();
        assert_ne!(second_manual_id, first_manual_id);

        // 5. Switch back to Godot, then stop manual fallback -> Godot stays running with manual_mode = false
        let godot2 = engine.tick_with_activity(
            EvaluatedActivity::Tracking {
                app_name: "godot".to_string(),
                project: proj,
                repo_identity: "github.com/org/repo".to_string(),
            },
            0,
        );
        assert_eq!(godot2.active_app.as_deref(), Some("godot"));
        assert!(godot2.manual_mode);

        let stopped = engine.manual_action("stop", "user-1", "team-1").unwrap();
        assert_eq!(stopped.state, TrackerStateKind::Tracking);
        assert_eq!(stopped.active_app.as_deref(), Some("godot"));
        assert!(!stopped.manual_mode);
        assert_eq!(stopped.manual_check_in, 0);
    }
}
