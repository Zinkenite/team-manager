use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use notify::event::ModifyKind;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};

use crate::db::Database;
use crate::models::ApprovedProject;

const IGNORED_DIRS: &[&str] = &[
    ".git",
    ".godot",
    ".import",
    "node_modules",
    "target",
    "dist",
    "build",
    "__pycache__",
    ".venv",
    ".cache",
    ".vs",
    ".idea",
    "tmp",
    ".tmp",
];

const IGNORED_EXTENSIONS: &[&str] = &[
    "tmp", "swp", "swo", "lock", "log", "blend1", "blend2", "uid", "import",
];

#[derive(Debug, Clone)]
pub struct RepoFileActivity {
    pub normalized_url: String,
    pub project: ApprovedProject,
    pub file_label: String,
    pub observed_at: Instant,
}

#[derive(Debug, Clone)]
struct WatchedRepoEntry {
    normalized_key: String,
    normalized_url: String,
    project: ApprovedProject,
}

#[derive(Default)]
struct WatcherState {
    entries: HashMap<PathBuf, WatchedRepoEntry>,
    last_activity: Option<RepoFileActivity>,
    suppressed_until: Option<Instant>,
}

pub struct RepoWatcher {
    state: Arc<Mutex<WatcherState>>,
    watcher: Mutex<Option<RecommendedWatcher>>,
}

impl RepoWatcher {
    pub fn new() -> Arc<Self> {
        let state = Arc::new(Mutex::new(WatcherState::default()));
        let cb_state = Arc::clone(&state);

        let watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
            if let Ok(event) = res {
                handle_notify_event(&cb_state, event);
            }
        })
        .ok();

        Arc::new(Self {
            state,
            watcher: Mutex::new(watcher),
        })
    }

    /// Synchronizes watched local directories with the active team's mapped repos in SQLite.
    pub fn sync_watched_repos(&self, db: &Database) -> usize {
        let desired_rows = match db.list_active_team_local_repos() {
            Ok(rows) => rows,
            Err(_) => return self.watched_count(),
        };

        let mut desired: HashMap<PathBuf, WatchedRepoEntry> = HashMap::new();
        for (project, normalized_url, raw_path) in desired_rows {
            let root = PathBuf::from(&raw_path);
            if !root.is_dir() {
                continue;
            }
            let canonical_or_raw = std::fs::canonicalize(&root).unwrap_or_else(|_| root.clone());
            let normalized_key = normalize_compare_path(&canonical_or_raw);
            desired.entry(root.clone()).or_insert(WatchedRepoEntry {
                normalized_key,
                normalized_url,
                project,
            });
        }

        let (to_unwatch, to_watch): (Vec<PathBuf>, Vec<PathBuf>) = {
            let Ok(mut st) = self.state.lock() else {
                return 0;
            };

            let stale: Vec<PathBuf> = st
                .entries
                .keys()
                .filter(|p| !desired.contains_key(*p))
                .cloned()
                .collect();
            for path in &stale {
                st.entries.remove(path);
            }

            let mut added = Vec::new();
            for (path, entry) in desired {
                if !st.entries.contains_key(&path) {
                    added.push(path.clone());
                }
                st.entries.insert(path, entry);
            }

            if let Some(ref last) = st.last_activity {
                let still_watched = st
                    .entries
                    .values()
                    .any(|e| e.normalized_url == last.normalized_url);
                if !still_watched {
                    st.last_activity = None;
                }
            }

            (stale, added)
        };

        if let Ok(mut guard) = self.watcher.lock() {
            if let Some(ref mut w) = *guard {
                for path in to_unwatch {
                    let _ = w.unwatch(&path);
                }
                for path in to_watch {
                    if let Err(err) = w.watch(&path, RecursiveMode::Recursive) {
                        tracing::debug!("Failed watching repo {}: {err}", path.display());
                        if let Ok(mut st) = self.state.lock() {
                            st.entries.remove(&path);
                        }
                    }
                }
            }
        }

        self.watched_count()
    }

    pub fn recent_activity(&self, max_age: Duration) -> Option<RepoFileActivity> {
        let st = self.state.lock().ok()?;
        let act = st.last_activity.as_ref()?;
        if Instant::now().saturating_duration_since(act.observed_at) <= max_age {
            Some(act.clone())
        } else {
            None
        }
    }

    pub fn watched_count(&self) -> usize {
        self.state.lock().map(|s| s.entries.len()).unwrap_or(0)
    }

    pub fn suppress_for(&self, duration: Duration) {
        if let Ok(mut st) = self.state.lock() {
            let target = Instant::now() + duration;
            st.suppressed_until = Some(match st.suppressed_until {
                Some(existing) if existing > target => existing,
                _ => target,
            });
        }
    }
}

fn handle_notify_event(state: &Arc<Mutex<WatcherState>>, event: Event) {
    if !is_relevant_event_kind(&event.kind) {
        return;
    }

    let now = Instant::now();

    if event.paths.iter().any(|p| is_git_bulk_trigger(p)) {
        if let Ok(mut st) = state.lock() {
            let until = now + Duration::from_secs(4);
            st.suppressed_until = Some(match st.suppressed_until {
                Some(existing) if existing > until => existing,
                _ => until,
            });
        }
        return;
    }

    let meaningful_paths: Vec<&PathBuf> = event
        .paths
        .iter()
        .filter(|p| !should_ignore_path(p))
        .collect();
    if meaningful_paths.is_empty() {
        return;
    }

    let Ok(mut st) = state.lock() else {
        return;
    };

    if let Some(until) = st.suppressed_until {
        if now < until {
            return;
        }
        st.suppressed_until = None;
    }

    for path in meaningful_paths {
        let norm_event_path = normalize_compare_path(path);
        let best_match = st
            .entries
            .values()
            .filter(|entry| {
                norm_event_path == entry.normalized_key
                    || norm_event_path.starts_with(&format!("{}/", entry.normalized_key))
            })
            .max_by_key(|entry| entry.normalized_key.len())
            .cloned();

        if let Some(entry) = best_match {
            let file_label = path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "repo file".to_string());

            st.last_activity = Some(RepoFileActivity {
                normalized_url: entry.normalized_url,
                project: entry.project,
                file_label,
                observed_at: now,
            });
            break;
        }
    }
}

fn is_relevant_event_kind(kind: &EventKind) -> bool {
    matches!(
        kind,
        EventKind::Create(_) | EventKind::Modify(ModifyKind::Data(_) | ModifyKind::Name(_) | ModifyKind::Any)
    )
}

pub fn is_git_bulk_trigger(path: &Path) -> bool {
    let in_git_dir = path.components().any(|c| match c {
        Component::Normal(s) => s.to_string_lossy().eq_ignore_ascii_case(".git"),
        _ => false,
    });
    if !in_git_dir {
        return false;
    }
    let Some(name) = path.file_name().map(|n| n.to_string_lossy().to_ascii_uppercase()) else {
        return false;
    };
    matches!(
        name.as_str(),
        "HEAD" | "MERGE_HEAD" | "ORIG_HEAD" | "REBASE_HEAD"
    )
}

pub fn should_ignore_path(path: &Path) -> bool {
    for comp in path.components() {
        if let Component::Normal(part) = comp {
            let lower = part.to_string_lossy().to_ascii_lowercase();
            if IGNORED_DIRS.iter().any(|d| *d == lower) {
                return true;
            }
        }
    }

    let Some(file_name) = path.file_name().map(|n| n.to_string_lossy().to_ascii_lowercase()) else {
        return false;
    };

    if file_name.ends_with('~')
        || file_name.starts_with(".#")
        || file_name.starts_with("~$")
    {
        return true;
    }

    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        let lower_ext = ext.to_ascii_lowercase();
        if IGNORED_EXTENSIONS.iter().any(|x| *x == lower_ext) {
            return true;
        }
    }

    false
}

fn normalize_compare_path(path: &Path) -> String {
    let raw = path.to_string_lossy().replace('\\', "/");
    let stripped = raw.strip_prefix("//?/").unwrap_or(&raw);
    stripped.trim_end_matches('/').to_ascii_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use uuid::Uuid;

    fn sample_project() -> ApprovedProject {
        ApprovedProject {
            id: "proj-1".to_string(),
            name: "Studio Core".to_string(),
            slug: "studio-core".to_string(),
            color: "#10B981".to_string(),
            weekly_target_hours: 20.0,
            description: String::new(),
            created_at: "2026-01-01T00:00:00Z".to_string(),
            repos: Vec::new(),
        }
    }

    #[test]
    fn ignores_noisy_paths_and_accepts_source_files() {
        assert!(should_ignore_path(Path::new("/repo/.git/objects/pack/abc")));
        assert!(should_ignore_path(Path::new("/repo/node_modules/pkg/index.js")));
        assert!(should_ignore_path(Path::new("/repo/src-tauri/target/debug/app.exe")));
        assert!(should_ignore_path(Path::new("/repo/.godot/editor/cache.dat")));
        assert!(should_ignore_path(Path::new("/repo/assets/hero.blend1")));
        assert!(should_ignore_path(Path::new("/repo/scripts/player.gd~")));
        assert!(should_ignore_path(Path::new("/repo/docs/~$design.docx")));

        assert!(!should_ignore_path(Path::new("/repo/scripts/player.gd")));
        assert!(!should_ignore_path(Path::new("/repo/src/App.tsx")));
        assert!(!should_ignore_path(Path::new("/repo/assets/hero.png")));
    }

    #[test]
    fn detects_git_bulk_triggers() {
        assert!(is_git_bulk_trigger(Path::new("/repo/.git/HEAD")));
        assert!(is_git_bulk_trigger(Path::new("/repo/.git/MERGE_HEAD")));
        assert!(is_git_bulk_trigger(Path::new("/repo/.git/ORIG_HEAD")));
        assert!(is_git_bulk_trigger(Path::new("/repo/.git/REBASE_HEAD")));
        assert!(!is_git_bulk_trigger(Path::new("/repo/.git/index")));
        assert!(!is_git_bulk_trigger(Path::new("/repo/src/HEAD")));
    }

    #[test]
    fn watcher_records_real_file_edit_and_ignores_git_fetch() {
        let root = std::env::temp_dir().join(format!("hacktrack_watch_test_{}", Uuid::new_v4()));
        let git_dir = root.join(".git");
        let scripts_dir = root.join("scripts");
        fs::create_dir_all(&git_dir).unwrap();
        fs::create_dir_all(&scripts_dir).unwrap();

        let watcher = RepoWatcher::new();
        let canonical = fs::canonicalize(&root).unwrap_or_else(|_| root.clone());
        {
            let mut st = watcher.state.lock().unwrap();
            st.entries.insert(
                root.clone(),
                WatchedRepoEntry {
                    normalized_key: normalize_compare_path(&canonical),
                    normalized_url: "github.com/studioorg/sampleproject".to_string(),
                    project: sample_project(),
                },
            );
        }
        {
            let mut w = watcher.watcher.lock().unwrap();
            w.as_mut()
                .unwrap()
                .watch(&root, RecursiveMode::Recursive)
                .unwrap();
        }

        // Write .git/FETCH_HEAD first -> must be ignored
        fs::write(git_dir.join("FETCH_HEAD"), "deadbeef\n").unwrap();
        std::thread::sleep(Duration::from_millis(250));
        assert!(watcher.recent_activity(Duration::from_secs(5)).is_none());

        // Write a real source file -> must be captured
        fs::write(scripts_dir.join("movement.gd"), "extends Node\n").unwrap();
        let mut found = None;
        for _ in 0..25 {
            if let Some(act) = watcher.recent_activity(Duration::from_secs(5)) {
                found = Some(act);
                break;
            }
            std::thread::sleep(Duration::from_millis(100));
        }

        let act = found.expect("expected real source file edit to trigger repo watcher");
        assert_eq!(act.normalized_url, "github.com/studioorg/sampleproject");
        assert_eq!(act.file_label, "movement.gd");

        let _ = fs::remove_dir_all(&root);
    }
}
