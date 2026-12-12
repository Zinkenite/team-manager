use std::path::PathBuf;
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::git_identity::normalize_git_url;
use crate::models::{
    ActivityLogEntry, AppSettings, ApprovedProject, ApprovedRepo, AuthSessionPayload, BoardColumn,
    BugComment, BugReport, FeedbackItem, ManualEntryInput, RoadmapMilestone, StudioTask,
    TaskBoard, TaskSubtask, TimeSession,
};

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn open() -> Result<Self, String> {
        let data_dir = dirs::data_local_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("HackTrack");
        std::fs::create_dir_all(&data_dir).map_err(|e| format!("Failed creating data dir: {e}"))?;
        let db_path = data_dir.join("hacktrack.db");

        let conn = Connection::open(&db_path).map_err(|e| format!("Failed opening SQLite: {e}"))?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA foreign_keys = ON;
            PRAGMA synchronous = NORMAL;
            ",
        )
        .map_err(|e| format!("Failed configuring SQLite pragmas: {e}"))?;

        let db = Self {
            conn: Mutex::new(conn),
        };
        db.migrate()?;
        db.recover_crashed_sessions()?;
        Ok(db)
    }

    fn migrate(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS approved_projects (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                slug TEXT NOT NULL UNIQUE,
                color TEXT NOT NULL DEFAULT '#10B981',
                weekly_target_hours REAL NOT NULL DEFAULT 20.0,
                description TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS approved_repos (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL REFERENCES approved_projects(id) ON DELETE CASCADE,
                normalized_url TEXT NOT NULL UNIQUE,
                raw_url TEXT NOT NULL,
                root_commit TEXT,
                label TEXT NOT NULL DEFAULT 'Primary Repo',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS local_repo_paths (
                normalized_url TEXT PRIMARY KEY,
                local_path TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS time_sessions (
                id TEXT PRIMARY KEY,
                project_id TEXT REFERENCES approved_projects(id) ON DELETE SET NULL,
                project_name TEXT NOT NULL,
                project_color TEXT NOT NULL DEFAULT '#10B981',
                repo_identity TEXT,
                app_name TEXT NOT NULL,
                source TEXT NOT NULL,
                started_at TEXT NOT NULL,
                ended_at TEXT NOT NULL,
                duration_seconds INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL DEFAULT 'completed',
                verified INTEGER NOT NULL DEFAULT 1,
                category TEXT NOT NULL DEFAULT 'development',
                notes TEXT NOT NULL DEFAULT '',
                task_id TEXT,
                synced_at TEXT,
                sync_error TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_time_sessions_started ON time_sessions(started_at DESC);
            CREATE INDEX IF NOT EXISTS idx_time_sessions_unsynced ON time_sessions(synced_at) WHERE status != 'active';

            CREATE TABLE IF NOT EXISTS activity_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                state TEXT NOT NULL,
                app_name TEXT,
                project_name TEXT,
                message TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS studio_boards (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                columns_json TEXT NOT NULL,
                sort_order INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS studio_tasks (
                id TEXT PRIMARY KEY,
                board_id TEXT,
                project_id TEXT,
                milestone_id TEXT,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'todo',
                priority TEXT NOT NULL DEFAULT 'medium',
                assignee TEXT NOT NULL DEFAULT 'Unassigned',
                due_date TEXT,
                estimated_hours REAL NOT NULL DEFAULT 0,
                tracked_seconds INTEGER NOT NULL DEFAULT 0,
                subtasks_json TEXT NOT NULL DEFAULT '[]',
                github_pr_url TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS studio_bugs (
                id TEXT PRIMARY KEY,
                project_id TEXT,
                title TEXT NOT NULL,
                severity TEXT NOT NULL DEFAULT 'medium',
                status TEXT NOT NULL DEFAULT 'open',
                description TEXT NOT NULL DEFAULT '',
                repro_steps TEXT NOT NULL DEFAULT '',
                expected_behavior TEXT NOT NULL DEFAULT '',
                assignee TEXT NOT NULL DEFAULT 'Unassigned',
                reporter TEXT NOT NULL DEFAULT 'Team Member',
                comments_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS studio_feedback (
                id TEXT PRIMARY KEY,
                project_id TEXT,
                title TEXT NOT NULL,
                body TEXT NOT NULL DEFAULT '',
                category TEXT NOT NULL DEFAULT 'gameplay',
                status TEXT NOT NULL DEFAULT 'open',
                upvotes INTEGER NOT NULL DEFAULT 1,
                sort_order INTEGER NOT NULL DEFAULT 0,
                author TEXT NOT NULL DEFAULT 'Team Member',
                converted_task_id TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS studio_milestones (
                id TEXT PRIMARY KEY,
                project_id TEXT,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'planned',
                start_date TEXT,
                target_date TEXT,
                progress INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            "#,
        )
        .map_err(|e| format!("Migration failed: {e}"))?;

        // Safe incremental column migrations for existing local SQLite databases
        let _ = conn.execute("ALTER TABLE studio_tasks ADD COLUMN board_id TEXT", []);
        let _ = conn.execute(
            "ALTER TABLE studio_bugs ADD COLUMN description TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE studio_feedback ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0",
            [],
        );
        // Migrate any old 'backlog' tasks to 'ideas'
        let _ = conn.execute(
            "UPDATE studio_tasks SET status = 'ideas' WHERE status = 'backlog'",
            [],
        );
        // Copy legacy repro_steps into description if description is empty
        let _ = conn.execute(
            "UPDATE studio_bugs SET description = repro_steps WHERE description = '' AND repro_steps != ''",
            [],
        );

        // Ensure at least one default To-Do board exists
        let board_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM studio_boards", [], |row| row.get(0))
            .unwrap_or(0);
        if board_count == 0 {
            let default_board_id = Uuid::new_v4().to_string();
            let default_cols = serde_json::to_string(&default_board_columns())
                .unwrap_or_else(|_| "[]".to_string());
            let now = Utc::now().to_rfc3339();
            let _ = conn.execute(
                "INSERT INTO studio_boards (id, name, columns_json, sort_order, created_at)
                 VALUES (?1, 'Main Board', ?2, 0, ?3)",
                params![default_board_id, default_cols, now],
            );
            let _ = conn.execute(
                "UPDATE studio_tasks SET board_id = ?1 WHERE board_id IS NULL",
                params![default_board_id],
            );
        }

        Ok(())
    }

    /// Crash recovery: any session left in 'active' state from a previous ungraceful shutdown
    /// is transitioned to 'recovered' so tracked time up to the last persisted heartbeat is never lost.
    fn recover_crashed_sessions(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let recovered = conn
            .execute(
                "UPDATE time_sessions SET status = 'recovered' WHERE status = 'active' AND duration_seconds > 0",
                [],
            )
            .map_err(|e| e.to_string())?;
        let _ = conn.execute(
            "DELETE FROM time_sessions WHERE status = 'active' AND duration_seconds <= 0",
            [],
        );
        if recovered > 0 {
            let now = Utc::now().to_rfc3339();
            let _ = conn.execute(
                "INSERT INTO activity_log (timestamp, state, app_name, project_name, message) VALUES (?1, 'recovered', NULL, NULL, ?2)",
                params![now, format!("Recovered {recovered} session(s) from unexpected shutdown")],
            );
        }
        Ok(())
    }

    // ------------------------------------------------------------------------
    // Settings
    // ------------------------------------------------------------------------

    pub fn get_setting(&self, key: &str) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT value FROM app_settings WHERE key = ?1",
            params![key],
            |row| row.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    pub fn set_setting(&self, key: &str, value: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![key, value],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn delete_setting(&self, key: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM app_settings WHERE key = ?1", params![key])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_app_settings(&self) -> Result<AppSettings, String> {
        let get = |k: &str| self.get_setting(k).unwrap_or(None);
        Ok(AppSettings {
            supabase_url: get("supabase_url").unwrap_or_default(),
            supabase_anon_key: get("supabase_anon_key").unwrap_or_default(),
            user_id: get("user_id"),
            user_email: get("user_email"),
            user_display_name: get("user_display_name"),
            team_id: get("team_id"),
            team_name: get("team_name"),
            access_token: get("access_token"),
            refresh_token: get("refresh_token"),
            discord_webhook_url: get("discord_webhook_url").unwrap_or_default(),
            github_repo: get("github_repo").unwrap_or_default(),
            weekly_target_hours: get("weekly_target_hours")
                .and_then(|v| v.parse::<f64>().ok())
                .unwrap_or(20.0),
            autostart_enabled: get("autostart_enabled").as_deref() == Some("true"),
            tracking_paused: get("tracking_paused").as_deref() == Some("true"),
        })
    }

    pub fn save_auth_session(&self, auth: &AuthSessionPayload) -> Result<(), String> {
        self.set_setting("user_id", &auth.user_id)?;
        self.set_setting("user_email", &auth.email)?;
        self.set_setting("user_display_name", &auth.display_name)?;
        if !auth.access_token.is_empty() {
            self.set_setting("access_token", &auth.access_token)?;
        }
        if let Some(ref rt) = auth.refresh_token {
            if !rt.is_empty() {
                self.set_setting("refresh_token", rt)?;
            }
        }
        match auth.team_id {
            Some(ref tid) if !tid.is_empty() => self.set_setting("team_id", tid)?,
            _ => {
                let _ = self.delete_setting("team_id");
            }
        }
        match auth.team_name {
            Some(ref tname) if !tname.is_empty() => self.set_setting("team_name", tname)?,
            _ => {
                let _ = self.delete_setting("team_name");
            }
        }
        Ok(())
    }

    pub fn update_tokens(&self, access_token: &str, refresh_token: Option<&str>) -> Result<(), String> {
        if !access_token.is_empty() {
            self.set_setting("access_token", access_token)?;
        }
        if let Some(rt) = refresh_token {
            if !rt.is_empty() {
                self.set_setting("refresh_token", rt)?;
            }
        }
        Ok(())
    }

    pub fn clear_auth_session(&self) -> Result<(), String> {
        for key in [
            "user_id",
            "user_email",
            "user_display_name",
            "access_token",
            "refresh_token",
            "team_id",
            "team_name",
        ] {
            let _ = self.delete_setting(key);
        }
        Ok(())
    }

    // ------------------------------------------------------------------------
    // Approved Projects & Git Repositories
    // ------------------------------------------------------------------------

    pub fn list_projects(&self) -> Result<Vec<ApprovedProject>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, slug, color, weekly_target_hours, description, created_at
                 FROM approved_projects ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;

        let projects: Vec<ApprovedProject> = stmt
            .query_map([], |row| {
                Ok(ApprovedProject {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    slug: row.get(2)?,
                    color: row.get(3)?,
                    weekly_target_hours: row.get(4)?,
                    description: row.get(5)?,
                    created_at: row.get(6)?,
                    repos: Vec::new(),
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;

        let mut repo_stmt = conn
            .prepare(
                "SELECT id, project_id, normalized_url, raw_url, root_commit, label, created_at
                 FROM approved_repos ORDER BY created_at ASC",
            )
            .map_err(|e| e.to_string())?;

        let repos: Vec<ApprovedRepo> = repo_stmt
            .query_map([], |row| {
                Ok(ApprovedRepo {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    normalized_url: row.get(2)?,
                    raw_url: row.get(3)?,
                    root_commit: row.get(4)?,
                    label: row.get(5)?,
                    created_at: row.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;

        let mut result = projects;
        for proj in &mut result {
            proj.repos = repos
                .iter()
                .filter(|r| r.project_id == proj.id)
                .cloned()
                .collect();
        }
        Ok(result)
    }

    pub fn create_project(
        &self,
        name: &str,
        color: &str,
        weekly_target_hours: f64,
        description: &str,
    ) -> Result<ApprovedProject, String> {
        let id = Uuid::new_v4().to_string();
        let slug_base: String = name
            .to_ascii_lowercase()
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect();
        let slug = format!("{}-{}", slug_base.trim_matches('-'), &id[..6]);
        let now = Utc::now().to_rfc3339();

        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO approved_projects (id, name, slug, color, weekly_target_hours, description, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![id, name.trim(), slug, color, weekly_target_hours, description.trim(), now],
        )
        .map_err(|e| format!("Failed creating project: {e}"))?;

        Ok(ApprovedProject {
            id,
            name: name.trim().to_string(),
            slug,
            color: color.to_string(),
            weekly_target_hours,
            description: description.trim().to_string(),
            created_at: now,
            repos: Vec::new(),
        })
    }

    pub fn update_project(
        &self,
        project_id: &str,
        name: &str,
        weekly_target_hours: f64,
        description: &str,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE approved_projects SET name = ?1, weekly_target_hours = ?2, description = ?3 WHERE id = ?4",
            params![name.trim(), weekly_target_hours, description.trim(), project_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn sync_cloud_projects_to_local(&self, projects: &[ApprovedProject]) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        for p in projects {
            conn.execute(
                "INSERT INTO approved_projects (id, name, slug, color, weekly_target_hours, description, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(id) DO UPDATE SET
                   name = excluded.name,
                   color = excluded.color,
                   weekly_target_hours = excluded.weekly_target_hours,
                   description = excluded.description",
                params![
                    p.id,
                    p.name,
                    p.slug,
                    p.color,
                    p.weekly_target_hours,
                    p.description,
                    p.created_at
                ],
            )
            .map_err(|e| e.to_string())?;

            for r in &p.repos {
                let norm = normalize_git_url(&r.raw_url).unwrap_or_else(|| r.normalized_url.clone());
                conn.execute(
                    "INSERT INTO approved_repos (id, project_id, normalized_url, raw_url, root_commit, label, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                     ON CONFLICT(normalized_url) DO UPDATE SET
                       project_id = excluded.project_id,
                       raw_url = excluded.raw_url,
                       label = excluded.label",
                    params![r.id, p.id, norm, r.raw_url, r.root_commit, r.label, r.created_at],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    }

    pub fn delete_project(&self, project_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM approved_projects WHERE id = ?1", params![project_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn add_approved_repo(
        &self,
        project_id: &str,
        raw_url: &str,
        label: &str,
    ) -> Result<ApprovedRepo, String> {
        let normalized = normalize_git_url(raw_url)
            .ok_or_else(|| "Invalid Git repository URL. Use HTTPS or SSH format (e.g. github.com/org/repo).".to_string())?;
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();

        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO approved_repos (id, project_id, normalized_url, raw_url, root_commit, label, created_at)
             VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6)",
            params![id, project_id, normalized, raw_url.trim(), label.trim(), now],
        )
        .map_err(|e| format!("Repository already approved or DB error: {e}"))?;

        Ok(ApprovedRepo {
            id,
            project_id: project_id.to_string(),
            normalized_url: normalized,
            raw_url: raw_url.trim().to_string(),
            root_commit: None,
            label: label.trim().to_string(),
            created_at: now,
        })
    }

    pub fn remove_approved_repo(&self, repo_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM approved_repos WHERE id = ?1", params![repo_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Looks up an approved project matching a normalized Git repository URL.
    pub fn find_project_by_normalized_repo(
        &self,
        normalized_url: &str,
    ) -> Result<Option<(ApprovedProject, ApprovedRepo)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT p.id, p.name, p.slug, p.color, p.weekly_target_hours, p.description, p.created_at,
                    r.id, r.project_id, r.normalized_url, r.raw_url, r.root_commit, r.label, r.created_at
             FROM approved_repos r
             JOIN approved_projects p ON p.id = r.project_id
             WHERE r.normalized_url = ?1",
            params![normalized_url],
            |row| {
                let project = ApprovedProject {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    slug: row.get(2)?,
                    color: row.get(3)?,
                    weekly_target_hours: row.get(4)?,
                    description: row.get(5)?,
                    created_at: row.get(6)?,
                    repos: Vec::new(),
                };
                let repo = ApprovedRepo {
                    id: row.get(7)?,
                    project_id: row.get(8)?,
                    normalized_url: row.get(9)?,
                    raw_url: row.get(10)?,
                    root_commit: row.get(11)?,
                    label: row.get(12)?,
                    created_at: row.get(13)?,
                };
                Ok((project, repo))
            },
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    // ------------------------------------------------------------------------
    // Time Sessions & Activity Log
    // ------------------------------------------------------------------------

    pub fn start_auto_session(
        &self,
        project: &ApprovedProject,
        repo_identity: &str,
        app_name: &str,
    ) -> Result<String, String> {
        let id = Uuid::new_v4().to_string();
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO time_sessions
             (id, project_id, project_name, project_color, repo_identity, app_name, source, started_at, ended_at, duration_seconds, status, verified, category, notes)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'automatic', ?7, ?7, 0, 'active', 1, 'development', '')",
            params![id, project.id, project.name, project.color, repo_identity, app_name, now],
        )
        .map_err(|e| e.to_string())?;
        Ok(id)
    }

    pub fn update_active_session(&self, session_id: &str, duration_seconds: i64) -> Result<(), String> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE time_sessions SET ended_at = ?1, duration_seconds = ?2 WHERE id = ?3",
            params![now, duration_seconds.max(0), session_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn finish_active_session(
        &self,
        session_id: &str,
        duration_seconds: i64,
        ended_at: &str,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        if duration_seconds < 5 {
            // Discard accidental sub-5-second alt-tab flickers
            conn.execute("DELETE FROM time_sessions WHERE id = ?1", params![session_id])
                .map_err(|e| e.to_string())?;
            return Ok(());
        }
        conn.execute(
            "UPDATE time_sessions SET ended_at = ?1, duration_seconds = ?2, status = 'completed' WHERE id = ?3",
            params![ended_at, duration_seconds, session_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn add_manual_entry(&self, input: &ManualEntryInput) -> Result<TimeSession, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let found: Option<(String, String)> = conn
            .query_row(
                "SELECT name, color FROM approved_projects WHERE id = ?1",
                params![input.project_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        let (resolved_project_id, project_name, project_color) = match found {
            Some((name, color)) => (Some(input.project_id.clone()), name, color),
            None => {
                let fallback_name: String = conn
                    .query_row(
                        "SELECT value FROM app_settings WHERE key = 'team_name'",
                        [],
                        |row| row.get(0),
                    )
                    .optional()
                    .ok()
                    .flatten()
                    .unwrap_or_else(|| "Project".to_string());
                (None, fallback_name, "#10B981".to_string())
            }
        };

        let duration_seconds = (input.duration_minutes.max(1)) * 60;
        let start_dt = chrono::DateTime::parse_from_rfc3339(&input.started_at)
            .map(|d| d.with_timezone(&Utc))
            .unwrap_or_else(|_| Utc::now() - chrono::Duration::seconds(duration_seconds));
        let end_dt = start_dt + chrono::Duration::seconds(duration_seconds);

        let id = Uuid::new_v4().to_string();
        let started_at = start_dt.to_rfc3339();
        let ended_at = end_dt.to_rfc3339();

        conn.execute(
            "INSERT INTO time_sessions
             (id, project_id, project_name, project_color, repo_identity, app_name, source, started_at, ended_at, duration_seconds, status, verified, category, notes, task_id)
             VALUES (?1, ?2, ?3, ?4, NULL, 'manual', 'manual', ?5, ?6, ?7, 'completed', 1, ?8, ?9, ?10)",
            params![
                id,
                resolved_project_id,
                project_name,
                project_color,
                started_at,
                ended_at,
                duration_seconds,
                input.category,
                input.notes.trim(),
                input.task_id
            ],
        )
        .map_err(|e| e.to_string())?;

        if let Some(ref tid) = input.task_id {
            let _ = conn.execute(
                "UPDATE studio_tasks SET tracked_seconds = tracked_seconds + ?1 WHERE id = ?2",
                params![duration_seconds, tid],
            );
        }

        Ok(TimeSession {
            id,
            project_id: resolved_project_id,
            project_name,
            project_color,
            repo_identity: None,
            app_name: "manual".to_string(),
            source: "manual".to_string(),
            started_at,
            ended_at,
            duration_seconds,
            status: "completed".to_string(),
            verified: true,
            category: input.category.clone(),
            notes: input.notes.trim().to_string(),
            task_id: input.task_id.clone(),
            synced_at: None,
            sync_error: None,
        })
    }

    pub fn list_sessions(&self, limit: i64) -> Result<Vec<TimeSession>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, project_id, project_name, project_color, repo_identity, app_name, source,
                        started_at, ended_at, duration_seconds, status, verified, category, notes,
                        task_id, synced_at, sync_error
                 FROM time_sessions
                 ORDER BY started_at DESC
                 LIMIT ?1",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map(params![limit], |row| {
                Ok(TimeSession {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    project_name: row.get(2)?,
                    project_color: row.get(3)?,
                    repo_identity: row.get(4)?,
                    app_name: row.get(5)?,
                    source: row.get(6)?,
                    started_at: row.get(7)?,
                    ended_at: row.get(8)?,
                    duration_seconds: row.get(9)?,
                    status: row.get(10)?,
                    verified: row.get::<_, i64>(11)? != 0,
                    category: row.get(12)?,
                    notes: row.get(13)?,
                    task_id: row.get(14)?,
                    synced_at: row.get(15)?,
                    sync_error: row.get(16)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn delete_session(&self, session_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "DELETE FROM time_sessions WHERE id = ?1 AND status != 'active'",
            params![session_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_unsynced_sessions(&self) -> Result<Vec<TimeSession>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, project_id, project_name, project_color, repo_identity, app_name, source,
                        started_at, ended_at, duration_seconds, status, verified, category, notes,
                        task_id, synced_at, sync_error
                 FROM time_sessions
                 WHERE synced_at IS NULL AND status != 'active' AND duration_seconds > 0
                 ORDER BY started_at ASC
                 LIMIT 50",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
                Ok(TimeSession {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    project_name: row.get(2)?,
                    project_color: row.get(3)?,
                    repo_identity: row.get(4)?,
                    app_name: row.get(5)?,
                    source: row.get(6)?,
                    started_at: row.get(7)?,
                    ended_at: row.get(8)?,
                    duration_seconds: row.get(9)?,
                    status: row.get(10)?,
                    verified: row.get::<_, i64>(11)? != 0,
                    category: row.get(12)?,
                    notes: row.get(13)?,
                    task_id: row.get(14)?,
                    synced_at: row.get(15)?,
                    sync_error: row.get(16)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn count_unsynced_sessions(&self) -> i64 {
        let Ok(conn) = self.conn.lock() else {
            return 0;
        };
        conn.query_row(
            "SELECT COUNT(*) FROM time_sessions WHERE synced_at IS NULL AND status != 'active' AND duration_seconds > 0",
            [],
            |row| row.get(0),
        )
        .unwrap_or(0)
    }

    pub fn mark_session_synced(&self, session_id: &str) -> Result<(), String> {
        let now = Utc::now().to_rfc3339();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE time_sessions SET synced_at = ?1, sync_error = NULL WHERE id = ?2",
            params![now, session_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn mark_session_sync_error(&self, session_id: &str, err: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "UPDATE time_sessions SET sync_error = ?1 WHERE id = ?2",
            params![err, session_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn append_activity_log(
        &self,
        state: &str,
        app_name: Option<&str>,
        project_name: Option<&str>,
        message: &str,
    ) {
        if let Ok(conn) = self.conn.lock() {
            let now = Utc::now().to_rfc3339();
            let _ = conn.execute(
                "INSERT INTO activity_log (timestamp, state, app_name, project_name, message)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![now, state, app_name, project_name, message],
            );
            // Keep local audit log bounded to last 500 transitions
            let _ = conn.execute(
                "DELETE FROM activity_log WHERE id NOT IN (SELECT id FROM activity_log ORDER BY id DESC LIMIT 500)",
                [],
            );
        }
    }

    pub fn list_activity_log(&self, limit: i64) -> Result<Vec<ActivityLogEntry>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, timestamp, state, app_name, project_name, message
                 FROM activity_log ORDER BY id DESC LIMIT ?1",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![limit], |row| {
                Ok(ActivityLogEntry {
                    id: row.get(0)?,
                    timestamp: row.get(1)?,
                    state: row.get(2)?,
                    app_name: row.get(3)?,
                    project_name: row.get(4)?,
                    message: row.get(5)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    // ------------------------------------------------------------------------
    // Local Studio Collaboration Tables (Boards, Tasks, Bugs, Feedback)
    // ------------------------------------------------------------------------

    pub fn list_boards(&self) -> Result<Vec<TaskBoard>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, name, columns_json, sort_order, created_at
                 FROM studio_boards ORDER BY sort_order ASC, created_at ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                let cols_str: String = row.get(2)?;
                let columns: Vec<BoardColumn> =
                    serde_json::from_str(&cols_str).unwrap_or_else(|_| default_board_columns());
                Ok(TaskBoard {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    columns,
                    sort_order: row.get(3)?,
                    created_at: row.get(4)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn upsert_board(&self, board: &TaskBoard) -> Result<TaskBoard, String> {
        let mut b = board.clone();
        if b.id.is_empty() {
            b.id = Uuid::new_v4().to_string();
        }
        if b.created_at.is_empty() {
            b.created_at = Utc::now().to_rfc3339();
        }
        if b.columns.is_empty() {
            b.columns = default_board_columns();
        }
        let cols_json = serde_json::to_string(&b.columns).unwrap_or_else(|_| "[]".to_string());
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO studio_boards (id, name, columns_json, sort_order, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               columns_json = excluded.columns_json,
               sort_order = excluded.sort_order",
            params![b.id, b.name.trim(), cols_json, b.sort_order, b.created_at],
        )
        .map_err(|e| e.to_string())?;
        Ok(b)
    }

    pub fn delete_board(&self, board_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM studio_tasks WHERE board_id = ?1", params![board_id])
            .map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM studio_boards WHERE id = ?1", params![board_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_tasks(&self) -> Result<Vec<StudioTask>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, board_id, project_id, milestone_id, title, description, status, priority, assignee,
                        due_date, estimated_hours, tracked_seconds, subtasks_json, github_pr_url, created_at
                 FROM studio_tasks ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                let subtasks_str: String = row.get(12)?;
                let subtasks: Vec<TaskSubtask> =
                    serde_json::from_str(&subtasks_str).unwrap_or_default();
                Ok(StudioTask {
                    id: row.get(0)?,
                    board_id: row.get(1)?,
                    project_id: row.get(2)?,
                    milestone_id: row.get(3)?,
                    title: row.get(4)?,
                    description: row.get(5)?,
                    status: row.get(6)?,
                    priority: row.get(7)?,
                    assignee: row.get(8)?,
                    due_date: row.get(9)?,
                    estimated_hours: row.get(10)?,
                    tracked_seconds: row.get(11)?,
                    subtasks,
                    github_pr_url: row.get(13)?,
                    created_at: row.get(14)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn upsert_task(&self, task: &StudioTask) -> Result<StudioTask, String> {
        let mut t = task.clone();
        if t.id.is_empty() {
            t.id = Uuid::new_v4().to_string();
        }
        if t.created_at.is_empty() {
            t.created_at = Utc::now().to_rfc3339();
        }
        let subtasks_json = serde_json::to_string(&t.subtasks).unwrap_or_else(|_| "[]".to_string());
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO studio_tasks
             (id, board_id, project_id, milestone_id, title, description, status, priority, assignee, due_date, estimated_hours, tracked_seconds, subtasks_json, github_pr_url, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
             ON CONFLICT(id) DO UPDATE SET
               board_id = excluded.board_id,
               project_id = excluded.project_id,
               milestone_id = excluded.milestone_id,
               title = excluded.title,
               description = excluded.description,
               status = excluded.status,
               priority = excluded.priority,
               assignee = excluded.assignee,
               due_date = excluded.due_date,
               estimated_hours = excluded.estimated_hours,
               tracked_seconds = excluded.tracked_seconds,
               subtasks_json = excluded.subtasks_json,
               github_pr_url = excluded.github_pr_url",
            params![
                t.id,
                t.board_id,
                t.project_id,
                t.milestone_id,
                t.title,
                t.description,
                t.status,
                t.priority,
                t.assignee,
                t.due_date,
                t.estimated_hours,
                t.tracked_seconds,
                subtasks_json,
                t.github_pr_url,
                t.created_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(t)
    }

    pub fn delete_task(&self, task_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM studio_tasks WHERE id = ?1", params![task_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_bugs(&self) -> Result<Vec<BugReport>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, project_id, title, severity, status, description,
                        assignee, reporter, comments_json, created_at
                 FROM studio_bugs ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                let comments_str: String = row.get(8)?;
                let comments: Vec<BugComment> =
                    serde_json::from_str(&comments_str).unwrap_or_default();
                Ok(BugReport {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    title: row.get(2)?,
                    severity: row.get(3)?,
                    status: row.get(4)?,
                    description: row.get(5)?,
                    assignee: row.get(6)?,
                    reporter: row.get(7)?,
                    comments,
                    created_at: row.get(9)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn upsert_bug(&self, bug: &BugReport) -> Result<BugReport, String> {
        let mut b = bug.clone();
        if b.id.is_empty() {
            b.id = Uuid::new_v4().to_string();
        }
        if b.created_at.is_empty() {
            b.created_at = Utc::now().to_rfc3339();
        }
        let comments_json = serde_json::to_string(&b.comments).unwrap_or_else(|_| "[]".to_string());
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO studio_bugs
             (id, project_id, title, severity, status, description, assignee, reporter, comments_json, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(id) DO UPDATE SET
               project_id = excluded.project_id,
               title = excluded.title,
               severity = excluded.severity,
               status = excluded.status,
               description = excluded.description,
               assignee = excluded.assignee,
               comments_json = excluded.comments_json",
            params![
                b.id,
                b.project_id,
                b.title,
                b.severity,
                b.status,
                b.description,
                b.assignee,
                b.reporter,
                comments_json,
                b.created_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(b)
    }

    pub fn delete_bug(&self, bug_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM studio_bugs WHERE id = ?1", params![bug_id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_feedback(&self) -> Result<Vec<FeedbackItem>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, project_id, title, body, category, status, sort_order, author, converted_task_id, created_at
                 FROM studio_feedback ORDER BY sort_order ASC, created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(FeedbackItem {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    title: row.get(2)?,
                    body: row.get(3)?,
                    category: row.get(4)?,
                    status: row.get(5)?,
                    sort_order: row.get(6)?,
                    author: row.get(7)?,
                    converted_task_id: row.get(8)?,
                    created_at: row.get(9)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn upsert_feedback(&self, item: &FeedbackItem) -> Result<FeedbackItem, String> {
        let mut f = item.clone();
        if f.id.is_empty() {
            f.id = Uuid::new_v4().to_string();
        }
        if f.created_at.is_empty() {
            f.created_at = Utc::now().to_rfc3339();
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO studio_feedback
             (id, project_id, title, body, category, status, sort_order, author, converted_task_id, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(id) DO UPDATE SET
               title = excluded.title,
               body = excluded.body,
               category = excluded.category,
               status = excluded.status,
               sort_order = excluded.sort_order,
               converted_task_id = excluded.converted_task_id",
            params![
                f.id,
                f.project_id,
                f.title,
                f.body,
                f.category,
                f.status,
                f.sort_order,
                f.author,
                f.converted_task_id,
                f.created_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(f)
    }

    pub fn reorder_feedback(&self, ordered_ids: &[String]) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        for (idx, id) in ordered_ids.iter().enumerate() {
            conn.execute(
                "UPDATE studio_feedback SET sort_order = ?1 WHERE id = ?2",
                params![idx as i64, id],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    pub fn delete_feedback(&self, feedback_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "DELETE FROM studio_feedback WHERE id = ?1",
            params![feedback_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_milestones(&self) -> Result<Vec<RoadmapMilestone>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, project_id, title, description, status, start_date, target_date, progress, created_at
                 FROM studio_milestones ORDER BY target_date ASC, created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok(RoadmapMilestone {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    title: row.get(2)?,
                    description: row.get(3)?,
                    status: row.get(4)?,
                    start_date: row.get(5)?,
                    target_date: row.get(6)?,
                    progress: row.get(7)?,
                    created_at: row.get(8)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        Ok(rows)
    }

    pub fn upsert_milestone(&self, ms: &RoadmapMilestone) -> Result<RoadmapMilestone, String> {
        let mut m = ms.clone();
        if m.id.is_empty() {
            m.id = Uuid::new_v4().to_string();
        }
        if m.created_at.is_empty() {
            m.created_at = Utc::now().to_rfc3339();
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO studio_milestones
             (id, project_id, title, description, status, start_date, target_date, progress, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(id) DO UPDATE SET
               project_id = excluded.project_id,
               title = excluded.title,
               description = excluded.description,
               status = excluded.status,
               start_date = excluded.start_date,
               target_date = excluded.target_date,
               progress = excluded.progress",
            params![
                m.id,
                m.project_id,
                m.title,
                m.description,
                m.status,
                m.start_date,
                m.target_date,
                m.progress,
                m.created_at
            ],
        )
        .map_err(|e| e.to_string())?;
        Ok(m)
    }

    pub fn delete_milestone(&self, milestone_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "DELETE FROM studio_milestones WHERE id = ?1",
            params![milestone_id],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ------------------------------------------------------------------------
    // Local Repo Path Registry (strictly per-PC, never synced to cloud)
    // ------------------------------------------------------------------------

    pub fn set_local_repo_path(&self, normalized_url: &str, local_path: &str) -> Result<(), String> {
        let key = normalized_url.trim().to_ascii_lowercase();
        let val = local_path.trim();
        if key.is_empty() || val.is_empty() {
            return Ok(());
        }
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO local_repo_paths (normalized_url, local_path, updated_at)
             VALUES (?1, ?2, ?3)
             ON CONFLICT(normalized_url) DO UPDATE SET
               local_path = excluded.local_path,
               updated_at = excluded.updated_at",
            params![key, val, Utc::now().to_rfc3339()],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn get_local_repo_path(&self, normalized_url: &str) -> Result<Option<String>, String> {
        let key = normalized_url.trim().to_ascii_lowercase();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.query_row(
            "SELECT local_path FROM local_repo_paths WHERE normalized_url = ?1",
            params![key],
            |row| row.get::<_, String>(0),
        )
        .optional()
        .map_err(|e| e.to_string())
    }
}

pub fn default_board_columns() -> Vec<BoardColumn> {
    vec![
        BoardColumn {
            id: "ideas".to_string(),
            title: "Ideas".to_string(),
            color: "#94A3B8".to_string(),
        },
        BoardColumn {
            id: "todo".to_string(),
            title: "To Do".to_string(),
            color: "#38BDF8".to_string(),
        },
        BoardColumn {
            id: "in_progress".to_string(),
            title: "In Progress".to_string(),
            color: "#10B981".to_string(),
        },
        BoardColumn {
            id: "done".to_string(),
            title: "Done".to_string(),
            color: "#22C55E".to_string(),
        },
    ]
}
