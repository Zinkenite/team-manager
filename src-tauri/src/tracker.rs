use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::{DateTime, Utc};
use tauri::{AppHandle, Emitter};

use crate::blender_ipc::BlenderBridge;
use crate::db::Database;
use crate::git_identity::inspect_git_repo;
use crate::models::{ApprovedProject, TrackerStateKind, TrackerStatus, IDLE_THRESHOLD_SECONDS};
use crate::tray::update_tray_status;
use crate::windows_monitor::{
    extract_godot_project_path, get_foreground_window, get_idle_seconds, get_process_details,
    is_blender_exe, is_godot_exe,
};

/// Brief alt-tabs (checking docs, HackTrack Chat/Bugs, references) up to 60s are
/// bridged smoothly when the user returns to Godot/Blender.
const ALT_TAB_BRIDGE_SECONDS: i64 = 60;

struct ActiveSessionRuntime {
    session_id: String,
    project_id: String,
    repo_identity: String,
    app_name: String,
    started_at: DateTime<Utc>,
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
    id: String,
    seconds: i64,
    since_check: i64,
    last: std::time::Instant,
}

pub struct TrackerEngine {
    manual: Mutex<Option<ManualTimer>>,
    db: Arc<Database>,
    blender: Arc<BlenderBridge>,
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

        let mut initial_status = TrackerStatus::default();
        initial_status.is_paused = initial_paused;
        if initial_paused {
            initial_status.state = TrackerStateKind::Paused;
            initial_status.status_reason = "Tracking paused by user".to_string();
        }
        initial_status.unsynced_count = db.count_unsynced_sessions();

        Arc::new(Self {
            db,
            blender,
            manual: Mutex::new(None),
            cached_repo: Mutex::new(None),
            paused: Mutex::new(initial_paused),
            status: Mutex::new(initial_status),
            active_session: Mutex::new(None),
            last_logged_state: Mutex::new(String::new()),
            last_tick_utc: Mutex::new(Utc::now()),
        })
    }

    pub fn get_status(&self) -> TrackerStatus {
        let mut st = self
            .status
            .lock()
            .map(|s| s.clone())
            .unwrap_or_default();
        st.unsynced_count = self.db.count_unsynced_sessions();
        st.blender_connected_instances = self.blender.connected_count();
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

    /// Gracefully finalizes any in-progress session (e.g. on app exit).
    pub fn manual_action(&self, action: &str, user: &str, team: &str) -> Result<TrackerStatus, String> {
        let mut guard = self.manual.lock().map_err(|e| e.to_string())?;
        match (action, guard.as_mut()) {
            ("start", None) => {
                self.finalize_active_session(0);
                let id = self.db.start_manual(user, team)?;
                *guard = Some(ManualTimer { id, seconds: 0, since_check: 0, last: std::time::Instant::now() });
            }
            ("continue", Some(timer)) if self.db.session_in_workspace(&timer.id) => {
                timer.since_check = 0;
                timer.last = std::time::Instant::now();
            }
            ("stop", Some(timer)) => {
                self.db.finish_manual(&timer.id, timer.seconds)?;
                *guard = None;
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
        st.state = if timer.is_some() && check < 600 { TrackerStateKind::Tracking } else { TrackerStateKind::Inactive };
        st.manual_check_in = check;
        st.idle_seconds = 0;
        st.active_session_id = timer.map(|t| t.id.clone());
        st.active_session_seconds = timer.map_or(0, |t| t.seconds);
        st.active_app = timer.map(|_| "manual".into());
        st.active_project_name = timer.and_then(|_| self.db.get_setting("team_name").ok().flatten());
        st.active_project_id = None;
        st.active_project_color = None;
        st.active_repo_identity = None;
        st.status_reason = if timer.is_none() { "Manual session ended" }
            else if check >= 600 { "Waiting for check-in" } else { "Manual session · automatic credit suspended" }.into();
        st.clone()
    }

    pub fn shutdown(&self) {
        let _ = self.manual_action("stop", "", "");
        self.finalize_active_session(0);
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
                    }
                }
            }

            let Some(project_dir) = project_dir else {
                return EvaluatedActivity::Unverified {
                    app_name: "godot".to_string(),
                    reason: "Godot is open, but no project.godot path could be detected (Project Manager or unverified launch)".to_string(),
                };
            };

            return self.match_path_to_approved_repo("godot", &project_dir);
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
                    capitalize(app_name)
                ),
            };
        };

        let Some(normalized) = inspection.normalized_url else {
            return EvaluatedActivity::Unverified {
                app_name: app_name.to_string(),
                reason: format!(
                    "{} Git repository has no configured remote URL — marked unverified",
                    capitalize(app_name)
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

    fn tick_once(&self) -> TrackerStatus {
        // Serialize the decision to start automatic credit with manual start/stop.
        let mut manual = self.manual.lock().unwrap();
        if let Some(t) = manual.as_mut() {
            if !self.db.session_in_workspace(&t.id) {
                if self.db.finish_manual(&t.id, t.seconds).is_ok() { *manual = None; }
                return self.manual_status(None);
            }
            let now = std::time::Instant::now();
            let gap = now.duration_since(t.last).as_secs() as i64;
            if gap > 30 {
                t.since_check = 600;
                t.last = now;
            } else if gap > 0 && t.since_check < 600 {
                let elapsed = gap.min(600 - t.since_check);
                t.seconds += elapsed;
                t.since_check += elapsed;
                t.last += Duration::from_secs(elapsed as u64);
                if let Err(e) = self.db.update_active_session(&t.id, t.seconds) {
                    self.update_sync_meta(None, Some(format!("Manual checkpoint failed: {e}")));
                }
            }
            return self.manual_status(Some(t));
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
            self.log_transition(
                "inactive",
                None,
                None,
                "Finalized previous session after system sleep/resume",
            );
        }

        let idle_seconds = get_idle_seconds();
        let blender_connected = self.blender.connected_count();
        let unsynced_count = self.db.count_unsynced_sessions();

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
            st.status_reason = "Tracking paused by user".to_string();
            st.blender_connected_instances = blender_connected;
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
            st.status_reason = format!("Idle for {}m — time is not being credited", idle_seconds / 60);
            st.blender_connected_instances = blender_connected;
            st.unsynced_count = unsynced_count;
            return st.clone();
        }

        // 3. Evaluate foreground app + Git identity
        match self.evaluate_foreground() {
            EvaluatedActivity::Tracking {
                app_name,
                project,
                repo_identity,
            } => {
                // Check if we can continue existing session or need to switch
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
                            started_at: Utc::now(),
                            accumulated_seconds: 1,
                            seconds_since_db_flush: 1,
                            unfocused_seconds: 0,
                            credited_idle_seconds: if idle_seconds > 0 { 1 } else { 0 },
                        });
                        self.log_transition(
                            "tracking",
                            Some(&app_name),
                            Some(&project.name),
                            &format!("Tracking {} in {}", project.name, capitalize(&app_name)),
                        );
                    }
                } else if let Ok(mut guard) = self.active_session.lock() {
                    if let Some(ref mut curr) = *guard {
                        // Bridge brief alt-tabs (<= 60s) smoothly into the active session
                        let bridge = if curr.unfocused_seconds > 0
                            && curr.unfocused_seconds <= ALT_TAB_BRIDGE_SECONDS
                        {
                            curr.unfocused_seconds
                        } else {
                            0
                        };
                        curr.accumulated_seconds += 1 + bridge;
                        curr.seconds_since_db_flush += 1 + bridge;
                        curr.unfocused_seconds = 0;
                        if idle_seconds == 0 {
                            curr.credited_idle_seconds = 0;
                        } else {
                            curr.credited_idle_seconds += 1;
                        }
                        // Persist active session every 15s for crash recovery
                        if curr.seconds_since_db_flush >= 15 {
                            let _ = self
                                .db
                                .update_active_session(&curr.session_id, curr.accumulated_seconds);
                            curr.seconds_since_db_flush = 0;
                        }
                    }
                }

                let (sess_id, sess_secs, _started) = {
                    let guard = self.active_session.lock().unwrap();
                    guard
                        .as_ref()
                        .map(|s| (Some(s.session_id.clone()), s.accumulated_seconds, s.started_at))
                        .unwrap_or((None, 0, Utc::now()))
                };

                let mut st = self.status.lock().unwrap();
                st.state = TrackerStateKind::Tracking;
                st.is_paused = false;
                st.idle_seconds = idle_seconds;
                st.active_app = Some(app_name.clone());
                st.active_project_id = Some(project.id);
                st.active_project_name = Some(project.name.clone());
                st.active_project_color = Some(project.color);
                st.active_repo_identity = Some(repo_identity);
                st.active_session_id = sess_id;
                st.active_session_seconds = sess_secs;
                st.status_reason = format!("Crediting active time to {} ({})", project.name, capitalize(&app_name));
                st.blender_connected_instances = blender_connected;
                st.unsynced_count = unsynced_count;
                st.clone()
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
                st.status_reason =
                    "Personal / unapproved repository detected — excluded and not logged".to_string();
                st.blender_connected_instances = blender_connected;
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
                st.status_reason = reason;
                st.blender_connected_instances = blender_connected;
                st.unsynced_count = unsynced_count;
                st.clone()
            }
            EvaluatedActivity::Inactive => {
                // Keep the active session alive across brief alt-tabs (checking docs, Discord,
                // references, etc.) and only end it after 5 full minutes (300s) away or idle.
                let mut should_finalize = false;
                let mut active_info: Option<(String, String, String, i64, i64)> = None;

                if let Ok(mut guard) = self.active_session.lock() {
                    if let Some(ref mut curr) = *guard {
                        curr.unfocused_seconds += 1;
                        if curr.unfocused_seconds >= IDLE_THRESHOLD_SECONDS as i64 {
                            should_finalize = true;
                        } else {
                            active_info = Some((
                                curr.session_id.clone(),
                                curr.project_id.clone(),
                                curr.app_name.clone(),
                                curr.accumulated_seconds,
                                curr.unfocused_seconds,
                            ));
                        }
                    }
                }

                if should_finalize {
                    self.finalize_active_session(0);
                    self.log_transition(
                        "inactive",
                        None,
                        None,
                        "Ended session after 5 minutes away from Godot/Blender",
                    );
                }

                let mut st = self.status.lock().unwrap();
                if let Some((sess_id, _pid, app_name, sess_secs, away_secs)) = active_info {
                    let remaining = (IDLE_THRESHOLD_SECONDS as i64 - away_secs).max(0);
                    st.state = TrackerStateKind::Inactive;
                    st.is_paused = false;
                    st.idle_seconds = idle_seconds;
                    st.active_app = Some(app_name);
                    st.active_session_id = Some(sess_id);
                    st.active_session_seconds = sess_secs;
                    st.status_reason = format!(
                        "Session held while unfocused — returns to Godot/Blender within {}m {}s to continue",
                        remaining / 60,
                        remaining % 60
                    );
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
                        "Standing by — focus Godot or Blender on an approved project to track"
                            .to_string();
                }
                st.blender_connected_instances = blender_connected;
                st.unsynced_count = unsynced_count;
                st.clone()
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
