use std::path::PathBuf;
use std::sync::Mutex;

use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use uuid::Uuid;

use crate::git_identity::normalize_git_url;
use crate::models::{
    ActivityLogEntry, AppSettings, ApprovedProject, ApprovedRepo, AuthSessionPayload, BoardColumn,
    BugComment, BugReport, FeedbackItem, ManualEntryInput, RoadmapMilestone, StudioTask,
    TaskAttachment, TaskBoard, TaskFilePath, TaskSubtask, TimeSession,
};

pub struct Database {
    conn: Mutex<Connection>,
    pub sync_needed: tokio::sync::Notify,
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
            sync_needed: tokio::sync::Notify::new(),
        };
        db.migrate()?;
        db.recover_crashed_sessions()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory().map_err(|e| e.to_string())?;
        let db = Self {
            conn: Mutex::new(conn),
            sync_needed: tokio::sync::Notify::new(),
        };
        db.migrate()?;
        Ok(db)
    }

    pub(crate) fn migrate(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute_batch(
            r#"
            CREATE TABLE IF NOT EXISTS workspace_writes (
                seq INTEGER PRIMARY KEY AUTOINCREMENT,
                scope TEXT NOT NULL, key TEXT NOT NULL, payload TEXT NOT NULL,
                UNIQUE(scope,key)
            );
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
                attachments_json TEXT NOT NULL DEFAULT '[]',
                file_paths_json TEXT NOT NULL DEFAULT '[]',
                comments_json TEXT NOT NULL DEFAULT '[]',
                ai_ignore INTEGER NOT NULL DEFAULT 0,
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
                ai_ignore INTEGER NOT NULL DEFAULT 0,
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

        // Older caches reserved a URL globally, even for projects hidden by team filters.
        let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
        let global_url: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_index_list('approved_repos') i
             WHERE i.[unique] = 1 AND (SELECT count(*) FROM pragma_index_info(i.name)) = 1
             AND EXISTS (SELECT 1 FROM pragma_index_info(i.name) WHERE name = 'normalized_url'))",
            [], |row| row.get(0),
        ).map_err(|e| e.to_string())?;
        if global_url {
            tx.execute("ALTER TABLE approved_repos RENAME TO legacy_approved_repos", [])
                .map_err(|e| e.to_string())?;
        }
        tx.execute_batch("
            CREATE TABLE IF NOT EXISTS approved_repos (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL REFERENCES approved_projects(id) ON DELETE CASCADE,
                normalized_url TEXT NOT NULL,
                raw_url TEXT NOT NULL,
                root_commit TEXT,
                label TEXT NOT NULL DEFAULT 'Primary Repo',
                created_at TEXT NOT NULL,
                UNIQUE (project_id, normalized_url)
            );
            CREATE INDEX IF NOT EXISTS idx_repo_url ON approved_repos(normalized_url);
        ").map_err(|e| e.to_string())?;
        if global_url {
            tx.execute_batch("
                INSERT INTO approved_repos (id, project_id, normalized_url, raw_url, root_commit, label, created_at)
                SELECT id, project_id, normalized_url, raw_url, root_commit, label, created_at
                FROM legacy_approved_repos;
                DROP TABLE legacy_approved_repos;
            ").map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;

        // Never guess the account for a legacy session on a shared device.
        for (table, column) in [
            ("time_sessions", "user_id"),
            ("time_sessions", "team_id"),
            ("approved_projects", "team_id"),
        ] {
            let exists: bool = conn.query_row(
                "SELECT EXISTS(SELECT 1 FROM pragma_table_info(?1) WHERE name = ?2)",
                params![table, column], |row| row.get(0),
            ).map_err(|e| e.to_string())?;
            if !exists {
                conn.execute(&format!("ALTER TABLE {table} ADD COLUMN {column} TEXT"), [])
                    .map_err(|e| e.to_string())?;
            }
        }
        conn.execute_batch("
            CREATE TABLE IF NOT EXISTS deleted_sessions (
                id TEXT PRIMARY KEY, user_id TEXT NOT NULL, team_id TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_session_owner ON time_sessions(user_id, team_id, started_at);
            CREATE TRIGGER IF NOT EXISTS scope_new_session AFTER INSERT ON time_sessions
            WHEN NEW.user_id IS NULL
            BEGIN
                UPDATE time_sessions SET
                    user_id = (SELECT value FROM app_settings WHERE key = 'user_id'),
                    team_id = (SELECT value FROM app_settings WHERE key = 'team_id')
                WHERE id = NEW.id;
            END;
            CREATE TRIGGER IF NOT EXISTS scope_new_project AFTER INSERT ON approved_projects
            BEGIN
                UPDATE approved_projects SET team_id = (SELECT value FROM app_settings WHERE key = 'team_id')
                WHERE id = NEW.id;
            END;
        ").map_err(|e| e.to_string())?;

        // Safe incremental column migrations for existing local SQLite databases
        let _ = conn.execute("ALTER TABLE studio_tasks ADD COLUMN board_id TEXT", []);
        let _ = conn.execute(
            "ALTER TABLE studio_tasks ADD COLUMN attachments_json TEXT NOT NULL DEFAULT '[]'",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE studio_tasks ADD COLUMN file_paths_json TEXT NOT NULL DEFAULT '[]'",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE studio_tasks ADD COLUMN comments_json TEXT NOT NULL DEFAULT '[]'",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE studio_tasks ADD COLUMN ai_ignore INTEGER NOT NULL DEFAULT 0",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE studio_bugs ADD COLUMN description TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE studio_bugs ADD COLUMN ai_ignore INTEGER NOT NULL DEFAULT 0",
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
    /// is transitioned to 'recovered' so tracked time up to the last persisted heartbeat is never lost,
    /// except an active session explicitly checkpointed right before an in-app update restart.
    pub fn recover_crashed_sessions(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let preserve_id: Option<String> = conn
            .query_row(
                "SELECT value FROM app_settings WHERE key = 'resume_session_after_update'",
                [],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(&raw).ok())
            .and_then(|val| {
                let sid = val.get("sessionId")?.as_str()?.to_string();
                let saved_at = val.get("savedAtUnix")?.as_i64()?;
                if Utc::now().timestamp() - saved_at <= 600 {
                    Some(sid)
                } else {
                    None
                }
            });

        let recovered = if let Some(ref keep_id) = preserve_id {
            let n = conn
                .execute(
                    "UPDATE time_sessions SET status = 'recovered' WHERE status = 'active' AND duration_seconds > 0 AND id <> ?1",
                    params![keep_id],
                )
                .map_err(|e| e.to_string())?;
            let _ = conn.execute(
                "DELETE FROM time_sessions WHERE status = 'active' AND duration_seconds <= 0 AND id <> ?1",
                params![keep_id],
            );
            n
        } else {
            let _ = conn.execute(
                "DELETE FROM app_settings WHERE key = 'resume_session_after_update'",
                [],
            );
            let n = conn
                .execute(
                    "UPDATE time_sessions SET status = 'recovered' WHERE status = 'active' AND duration_seconds > 0",
                    [],
                )
                .map_err(|e| e.to_string())?;
            let _ = conn.execute(
                "DELETE FROM time_sessions WHERE status = 'active' AND duration_seconds <= 0",
                [],
            );
            n
        };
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

    pub fn workspace_writes(&self, scope: &str, key: Option<String>, payload: Option<String>) -> Result<Vec<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        if let Some(key) = key {
            if let Some(data) = payload {
                conn.execute("INSERT INTO workspace_writes(scope,key,payload) VALUES (?1,?2,?3)
                    ON CONFLICT(scope,key) DO UPDATE SET payload=excluded.payload",params![scope,key,data])
            } else {
                conn.execute("DELETE FROM workspace_writes WHERE scope=?1 AND key=?2",params![scope,key])
            }.map_err(|e| e.to_string())?;
            return Ok(vec![]);
        }
        let mut query = conn.prepare("SELECT payload FROM workspace_writes WHERE scope=?1 ORDER BY seq")
            .map_err(|e| e.to_string())?;
        let rows = query.query_map([scope], |r| r.get(0)).map_err(|e| e.to_string())?;
        rows.collect::<Result<Vec<_>,_>>().map_err(|e| e.to_string())
    }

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
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let get = |key: &str| conn.query_row(
            "SELECT value FROM app_settings WHERE key = ?1", [key], |row| row.get::<_, String>(0)
        ).optional().unwrap_or(None);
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
            github_repo: get("github_repo").unwrap_or_default(),
            weekly_target_hours: get("weekly_target_hours")
                .and_then(|v| v.parse::<f64>().ok())
                .unwrap_or(20.0),
            autostart_enabled: get("autostart_enabled").as_deref() == Some("true"),
            tracking_paused: get("tracking_paused").as_deref() == Some("true"),
        })
    }

    pub fn save_auth_session(&self, auth: &AuthSessionPayload) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        for (key, value) in [
            ("user_id", Some(auth.user_id.as_str())),
            ("user_email", Some(auth.email.as_str())),
            ("user_display_name", Some(auth.display_name.as_str())),
            ("team_id", auth.team_id.as_deref()),
            ("team_name", auth.team_name.as_deref()),
            ("access_token", Some(auth.access_token.as_str())),
            ("refresh_token", auth.refresh_token.as_deref()),
        ] {
            if let Some(value) = value.filter(|v| !v.is_empty()) {
                tx.execute("INSERT OR REPLACE INTO app_settings(key,value) VALUES (?1,?2)", [key, value])
            } else {
                tx.execute("DELETE FROM app_settings WHERE key = ?1", [key])
            }.map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        self.sync_needed.notify_one();
        Ok(())
    }

    pub fn update_tokens(&self, user: &str, access: &str, refresh: Option<&str>) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let current: Option<String> = tx.query_row(
            "SELECT value FROM app_settings WHERE key='user_id'", [], |row| row.get(0)
        ).optional().map_err(|e| e.to_string())?;
        if current.as_deref() != Some(user) { return Err("Account changed".into()); }
        for (key, value) in [("access_token", Some(access)), ("refresh_token", refresh)] {
            if let Some(value) = value.filter(|v| !v.is_empty()) {
                tx.execute("INSERT OR REPLACE INTO app_settings(key,value) VALUES (?1,?2)", [key, value])
                    .map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn clear_auth_session(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM app_settings WHERE key IN
            ('user_id','user_email','user_display_name','access_token','refresh_token','team_id','team_name')", [])
            .map_err(|e| e.to_string())?;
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
                 FROM approved_projects WHERE team_id = (SELECT value FROM app_settings WHERE key = 'team_id') ORDER BY created_at DESC",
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

    pub fn sync_cloud_projects_to_local(&self, projects: &[ApprovedProject], team: Option<String>) -> Result<(), String> {
        let mut guard = self.conn.lock().map_err(|e| e.to_string())?;
        let conn = guard.transaction().map_err(|e| e.to_string())?;
        let current: Option<String> = conn.query_row(
            "SELECT value FROM app_settings WHERE key = 'team_id'", [], |row| row.get(0)
        ).optional().map_err(|e| e.to_string())?;
        if team.is_some() && team != current {
            return Err("Workspace changed during refresh".into());
        }
        if team.is_some() {
            conn.execute("UPDATE approved_projects SET team_id = NULL WHERE team_id = ?1", [&current])
                .map_err(|e| e.to_string())?;
        }
        for p in projects {
            conn.execute(
                "INSERT INTO approved_projects (id, name, slug, color, weekly_target_hours, description, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(id) DO UPDATE SET
                   team_id = (SELECT value FROM app_settings WHERE key = 'team_id'),
                   name = excluded.name,
                   color = excluded.color,
                   weekly_target_hours = excluded.weekly_target_hours,
                   description = excluded.description",
                params![
                    p.id,
                    p.name,
                    format!("{}-{}", p.slug, p.id),
                    p.color,
                    p.weekly_target_hours,
                    p.description,
                    p.created_at
                ],
            )
            .map_err(|e| e.to_string())?;

            conn.execute("DELETE FROM approved_repos WHERE project_id = ?1", [&p.id])
                .map_err(|e| e.to_string())?;
            for r in &p.repos {
                let norm = normalize_git_url(&r.raw_url).unwrap_or_else(|| r.normalized_url.clone());
                conn.execute(
                    "INSERT INTO approved_repos (id, project_id, normalized_url, raw_url, root_commit, label, created_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                     ON CONFLICT(project_id, normalized_url) DO UPDATE SET
                       id = excluded.id,
                       raw_url = excluded.raw_url,
                       label = excluded.label",
                    params![r.id, p.id, norm, r.raw_url, r.root_commit, r.label, r.created_at],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        conn.commit().map_err(|e| e.to_string())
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
             SELECT ?1, ?2, ?3, ?4, NULL, ?5, ?6 FROM approved_projects
             WHERE id=?2 AND team_id=(SELECT value FROM app_settings WHERE key='team_id')
             ON CONFLICT(project_id, normalized_url) DO NOTHING",
            params![id, project_id, normalized, raw_url.trim(), label.trim(), now],
        ).map_err(|e| format!("Could not save tracked repository: {e}"))?;

        conn.query_row(
            "SELECT r.id, r.raw_url, r.root_commit, r.label, r.created_at
             FROM approved_repos r JOIN approved_projects p ON p.id=r.project_id
             WHERE r.project_id=?1 AND r.normalized_url=?2
             AND p.team_id=(SELECT value FROM app_settings WHERE key='team_id')",
            params![project_id, normalized],
            |row| Ok(ApprovedRepo {
                id: row.get(0)?,
                project_id: project_id.to_string(),
                normalized_url: normalized.clone(),
                raw_url: row.get(1)?,
                root_commit: row.get(2)?,
                label: row.get(3)?,
                created_at: row.get(4)?,
            }),
        ).map_err(|e| format!("Could not load repository for the active project: {e}"))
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
             WHERE r.normalized_url = ?1 AND p.team_id = (SELECT value FROM app_settings WHERE key = 'team_id')",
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
        let inserted = conn.execute(
            "INSERT INTO time_sessions
             (id, project_id, project_name, project_color, repo_identity, app_name, source, started_at, ended_at, duration_seconds, status, verified, category, notes)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6, 'automatic', ?7, ?7, 0, 'active', 1, 'development', ''
             FROM approved_projects WHERE id=?2 AND team_id IS (SELECT value FROM app_settings WHERE key='team_id')",
            params![id, project.id, project.name, project.color, repo_identity, app_name, now],
        )
        .map_err(|e| e.to_string())?;
        if inserted == 0 { return Err("Workspace changed".into()); }
        Ok(id)
    }

    pub fn start_manual(&self, user: &str, team: &str) -> Result<String, String> {
        let id = Uuid::new_v4().to_string();
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let rows = conn.execute(
            "INSERT INTO time_sessions
            (id, project_id, project_name, project_color, app_name, source, started_at, ended_at, duration_seconds, status, verified, category, notes, user_id, team_id)
            SELECT ?1, (SELECT id FROM approved_projects WHERE team_id=?3 ORDER BY id LIMIT 1),
              COALESCE((SELECT value FROM app_settings WHERE key='team_name'),'Project'),
              '#10B981','manual','manual',?4,?4,0,'active',1,'manual','',?2,?3
            WHERE ?2=(SELECT value FROM app_settings WHERE key='user_id')
              AND ?3=(SELECT value FROM app_settings WHERE key='team_id')",
            params![id,user,team,Utc::now().to_rfc3339()]).map_err(|e| e.to_string())?;
        if rows != 1 { return Err("Workspace changed".into()); }
        Ok(id)
    }

    pub fn finish_manual(&self, id: &str, seconds: i64) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let count = if seconds == 0 {
            conn.execute("DELETE FROM time_sessions WHERE id=?1 AND status='active' AND source='manual'", [id])
        } else {
            conn.execute("UPDATE time_sessions SET status='completed', duration_seconds=?2, ended_at=?3
                WHERE id=?1 AND status='active' AND source='manual'", params![id,seconds,Utc::now().to_rfc3339()])
        }.map_err(|e| e.to_string())?;
        if count != 1 { return Err("Manual session missing. Check activity history.".into()); }
        self.sync_needed.notify_one();
        Ok(())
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
        if duration_seconds < 30 {
            // Discard accidental sub-30-second flickers / micro-sessions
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
                "SELECT name, color FROM approved_projects WHERE id = ?1 AND team_id IS
                 COALESCE(?2,(SELECT value FROM app_settings WHERE key='team_id'))",
                params![input.project_id, input.team_id],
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
                (None, input.team_name.clone().unwrap_or(fallback_name), "#10B981".to_string())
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
             (id, project_id, project_name, project_color, repo_identity, app_name, source, started_at, ended_at, duration_seconds, status, verified, category, notes, task_id, user_id, team_id)
             VALUES (?1, ?2, ?3, ?4, NULL, 'manual', 'manual', ?5, ?6, ?7, 'completed', 1, ?8, ?9, ?10, ?11, ?12)",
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
                input.task_id,
                input.user_id,
                input.team_id
            ],
        )
        .map_err(|e| e.to_string())?;

        if let Some(ref tid) = input.task_id {
            let _ = conn.execute(
                "UPDATE studio_tasks SET tracked_seconds = tracked_seconds + ?1 WHERE id = ?2",
                params![duration_seconds, tid],
            );
        }

        self.sync_needed.notify_one();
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
                 WHERE user_id = (SELECT value FROM app_settings WHERE key = 'user_id')
                   AND team_id = (SELECT value FROM app_settings WHERE key = 'team_id')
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
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let removed = tx.execute(
            "INSERT OR IGNORE INTO deleted_sessions (id,user_id,team_id)
             SELECT id,user_id,team_id FROM time_sessions WHERE id=?1 AND status!='active'
             AND user_id=(SELECT value FROM app_settings WHERE key='user_id')
             AND team_id=(SELECT value FROM app_settings WHERE key='team_id')",
            [session_id],
        ).map_err(|e| e.to_string())?;
        if removed > 0 {
            tx.execute("DELETE FROM time_sessions WHERE id=?1", [session_id])
                .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())?;
        self.sync_needed.notify_one();
        Ok(())
    }

    pub fn pending_deletes(&self, user: &str, team: &str) -> Result<Vec<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn.prepare("SELECT id FROM deleted_sessions WHERE user_id=?1 AND team_id=?2")
            .map_err(|e| e.to_string())?;
        let ids = stmt.query_map([user, team], |row| row.get(0)).map_err(|e| e.to_string())?;
        ids.collect::<Result<_, _>>().map_err(|e| e.to_string())
    }

    pub fn acknowledge_delete(&self, id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute("DELETE FROM deleted_sessions WHERE id=?1", [id]).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_unsynced_sessions(&self, user: &str, team: &str) -> Result<Vec<TimeSession>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT id, project_id, project_name, project_color, repo_identity, app_name, source,
                        started_at, ended_at, duration_seconds, status, verified, category, notes,
                        task_id, synced_at, sync_error
                 FROM time_sessions
                 WHERE user_id = ?1 AND team_id = ?2 AND synced_at IS NULL AND status != 'active' AND duration_seconds > 0
                 ORDER BY started_at ASC
                 LIMIT 50",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([user, team], |row| {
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

    // Only a matching cloud row for this user and team can establish legacy ownership.
    pub fn reconcile_session_owners(&self, user: &str, team: &str, ids: &[String]) -> Result<usize, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let mut count = 0;
        {
            let mut statement = tx.prepare(
                "UPDATE time_sessions SET user_id=?1, team_id=?2, synced_at=COALESCE(synced_at,?3)
                 WHERE id=?4 AND user_id IS NULL AND team_id IS NULL"
            ).map_err(|e| e.to_string())?;
            let now = Utc::now().to_rfc3339();
            for id in ids {
                count += statement.execute(params![user, team, now, id]).map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(count)
    }

    pub fn session_in_workspace(&self, id: &str) -> bool {
        let Ok(conn) = self.conn.lock() else { return false };
        conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM time_sessions WHERE id=?1
                AND user_id IS (SELECT value FROM app_settings WHERE key='user_id')
                AND team_id IS (SELECT value FROM app_settings WHERE key='team_id'))",
            [id], |row| row.get(0)
        ).unwrap_or(false)
    }

    pub fn owns_session(&self, id: &str, user: &str, team: &str) -> bool {
        let Ok(conn) = self.conn.lock() else { return false };
        conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM time_sessions WHERE id=?1 AND user_id=?2 AND team_id=?3 AND status='active')",
            [id, user, team], |row| row.get(0)
        ).unwrap_or(false)
    }

    pub fn count_unsynced_sessions(&self) -> i64 {
        let Ok(conn) = self.conn.lock() else {
            return 0;
        };
        conn.query_row(
            "SELECT COUNT(*) FROM time_sessions
             WHERE user_id = (SELECT value FROM app_settings WHERE key = 'user_id')
               AND team_id = (SELECT value FROM app_settings WHERE key = 'team_id') AND synced_at IS NULL AND status != 'active' AND duration_seconds > 0",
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
                        due_date, estimated_hours, tracked_seconds, subtasks_json, attachments_json, file_paths_json, comments_json, ai_ignore, github_pr_url, created_at
                 FROM studio_tasks ORDER BY created_at DESC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                let subtasks_str: String = row.get(12)?;
                let subtasks: Vec<TaskSubtask> =
                    serde_json::from_str(&subtasks_str).unwrap_or_default();
                let attachments_str: String = row.get(13)?;
                let attachments: Vec<TaskAttachment> =
                    serde_json::from_str(&attachments_str).unwrap_or_default();
                let file_paths_str: String = row.get(14)?;
                let file_paths: Vec<TaskFilePath> =
                    serde_json::from_str(&file_paths_str).unwrap_or_default();
                let comments_str: String = row.get(15)?;
                let comments: Vec<BugComment> =
                    serde_json::from_str(&comments_str).unwrap_or_default();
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
                    attachments,
                    file_paths,
                    comments,
                    ai_ignore: row.get::<_, i64>(16)? != 0,
                    github_pr_url: row.get(17)?,
                    created_at: row.get(18)?,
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
        let attachments_json = serde_json::to_string(&t.attachments).unwrap_or_else(|_| "[]".to_string());
        let file_paths_json = serde_json::to_string(&t.file_paths).unwrap_or_else(|_| "[]".to_string());
        let comments_json = serde_json::to_string(&t.comments).unwrap_or_else(|_| "[]".to_string());
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO studio_tasks
             (id, board_id, project_id, milestone_id, title, description, status, priority, assignee, due_date, estimated_hours, tracked_seconds, subtasks_json, attachments_json, file_paths_json, comments_json, ai_ignore, github_pr_url, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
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
               attachments_json = excluded.attachments_json,
               file_paths_json = excluded.file_paths_json,
               comments_json = excluded.comments_json,
               ai_ignore = excluded.ai_ignore,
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
                attachments_json,
                file_paths_json,
                comments_json,
                if t.ai_ignore { 1 } else { 0 },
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
                        assignee, reporter, comments_json, ai_ignore, created_at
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
                    ai_ignore: row.get::<_, i64>(9)? != 0,
                    created_at: row.get(10)?,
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
             (id, project_id, title, severity, status, description, assignee, reporter, comments_json, ai_ignore, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(id) DO UPDATE SET
               project_id = excluded.project_id,
               title = excluded.title,
               severity = excluded.severity,
               status = excluded.status,
               description = excluded.description,
               assignee = excluded.assignee,
               comments_json = excluded.comments_json,
               ai_ignore = excluded.ai_ignore",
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
                if b.ai_ignore { 1 } else { 0 },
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
               updated_at = excluded.updated_at WHERE local_repo_paths.local_path <> excluded.local_path",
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

    /// Lists all mapped local repo folders belonging to the currently active team workspace.
    /// Returns `(ApprovedProject, normalized_url, local_path)` tuples.
    pub fn list_active_team_local_repos(
        &self,
    ) -> Result<Vec<(ApprovedProject, String, String)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT p.id, p.name, p.slug, p.color, p.weekly_target_hours, p.description, p.created_at,
                        r.normalized_url, l.local_path
                 FROM approved_projects p
                 JOIN approved_repos r ON r.project_id = p.id
                 JOIN local_repo_paths l ON l.normalized_url = r.normalized_url
                 WHERE p.team_id = (SELECT value FROM app_settings WHERE key = 'team_id')
                   AND l.local_path <> ''",
            )
            .map_err(|e| e.to_string())?;

        let rows = stmt
            .query_map([], |row| {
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
                let normalized_url: String = row.get(7)?;
                let local_path: String = row.get(8)?;
                Ok((project, normalized_url, local_path))
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;

        Ok(rows)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manual_checkpoints_and_writes_survive_recovery() -> Result<(), String> {
        let db = Database {
            conn: Mutex::new(Connection::open_in_memory().unwrap()),
            sync_needed: tokio::sync::Notify::new(),
        };
        db.migrate()?;
        db.set_setting("team_id", "team")?;
        db.set_setting("user_id", "member")?;
        assert!(db.start_manual("member", "other").is_err());
        let id = db.start_manual("member", "team")?;
        db.update_active_session(&id, 17)?;
        db.recover_crashed_sessions()?;
        let rows = db.list_unsynced_sessions("member", "team")?;
        assert_eq!((rows[0].duration_seconds, rows[0].status.as_str()), (17, "recovered"));
        let next = db.start_manual("member", "team")?;
        db.finish_manual(&next, 7)?;
        assert_eq!(db.list_unsynced_sessions("member", "team")?.iter().map(|s| s.duration_seconds).sum::<i64>(), 24);
        for (key,value) in [("a","old"),("b","next"),("a","new")] {
            db.workspace_writes("one",Some(key.into()),Some(value.into()))?;
        }
        assert_eq!(db.workspace_writes("one",None,None)?,vec!["new","next"]);
        assert!(db.workspace_writes("two",None,None)?.is_empty());
        db.workspace_writes("one",Some("a".into()),None)?;
        assert_eq!(db.workspace_writes("one",None,None)?,vec!["next"]);
        Ok(())
    }

    #[test]
    fn legacy_repo_does_not_block_another_project() -> Result<(), String> {
        let db = Database {
            conn: Mutex::new(Connection::open_in_memory().unwrap()),
            sync_needed: tokio::sync::Notify::new(),
        };
        db.migrate()?;
        db.conn.lock().unwrap().execute_batch("
            INSERT INTO approved_projects (id,name,slug,created_at) VALUES ('legacy','Legacy','legacy','2026-01-01');
            DROP TABLE approved_repos;
            CREATE TABLE IF NOT EXISTS approved_repos (
                id TEXT PRIMARY KEY,
                project_id TEXT NOT NULL REFERENCES approved_projects(id) ON DELETE CASCADE,
                normalized_url TEXT NOT NULL UNIQUE,
                raw_url TEXT NOT NULL,
                root_commit TEXT,
                label TEXT NOT NULL DEFAULT 'Primary Repo',
                created_at TEXT NOT NULL
            );
            INSERT INTO approved_repos VALUES ('old','legacy','github.com/org/game',
                'https://github.com/org/game.git', NULL,'Game','2026-01-01');
        ").unwrap();
        db.migrate()?;
        db.migrate()?;
        let preserved: i64 = db.conn.lock().unwrap().query_row(
            "SELECT count(*) FROM approved_repos WHERE id='old' AND project_id='legacy'",
            [], |row| row.get(0),
        ).unwrap();
        assert_eq!(preserved, 1);
        let url = "https://github.com/org/game.git";
        db.set_setting("team_id", "one")?;
        let first = db.create_project("First", "#000", 20.0, "")?;
        let repo = db.add_approved_repo(&first.id, url, "Game")?;
        assert_eq!(repo.normalized_url, "github.com/org/game");
        assert_eq!(db.add_approved_repo(&first.id, url, "Game")?.id, repo.id);
        db.set_setting("team_id", "two")?;
        let second = db.create_project("Second", "#000", 20.0, "")?;
        db.add_approved_repo(&second.id, url, "Game")?;
        let projects = db.list_projects()?;
        db.sync_cloud_projects_to_local(&projects, Some("two".into()))?;
        assert_eq!(db.find_project_by_normalized_repo(&repo.normalized_url)?.unwrap().0.id, second.id);
        db.set_setting("team_id", "one")?;
        assert_eq!(db.list_projects()?[0].repos[0].id, repo.id);
        Ok(())
    }

    #[test]
    fn sessions_keep_their_owner_across_switches_and_upgrades() -> Result<(), String> {
        let db = Database {
            conn: Mutex::new(Connection::open_in_memory().unwrap()),
            sync_needed: tokio::sync::Notify::new(),
        };
        db.migrate()?;
        let mut auth = AuthSessionPayload {
            user_id: "alice".into(), email: String::new(), display_name: "Alice".into(),
            team_id: Some("first".into()), team_name: None, access_token: "token".into(),
            refresh_token: None,
        };
        let mut manual = ManualEntryInput {
            user_id: None, team_id: None, team_name: None, project_id: String::new(),
            started_at: Utc::now().to_rfc3339(), duration_minutes: 1,
            category: "manual".into(), notes: String::new(), task_id: None,
        };
        let legacy = db.add_manual_entry(&manual)?;
        db.migrate()?;
        db.save_auth_session(&auth)?;
        assert!(db.list_unsynced_sessions("alice", "first")?.is_empty());
        let project = db.create_project("Game", "#000", 20.0, "")?;
        db.sync_cloud_projects_to_local(std::slice::from_ref(&project), auth.team_id.clone())?;
        assert_eq!(db.list_projects()?.len(), 1);
        let auto = db.start_auto_session(&project, "repo", "godot")?;
        assert!(db.owns_session(&auto, "alice", "first"));
        manual.user_id = Some(auth.user_id.clone());
        manual.team_id = auth.team_id.clone();
        manual.project_id = project.id.clone();

        auth.team_id = Some("second".into());
        db.save_auth_session(&auth)?;
        assert!(!db.session_in_workspace(&auto));
        assert!(db.list_projects()?.is_empty());
        assert!(db.sync_cloud_projects_to_local(&[], Some("first".into())).is_err());
        assert!(db.start_auto_session(&project, "repo", "godot").is_err());
        db.finish_active_session(&auto, 90, &Utc::now().to_rfc3339())?;
        db.add_manual_entry(&manual)?;
        assert!(db.list_sessions(250)?.is_empty());
        assert!(db.list_unsynced_sessions("alice", "second")?.is_empty());
        assert_eq!(db.list_unsynced_sessions("alice", "first")?.len(), 2);

        auth.user_id = "bob".into();
        auth.team_id = Some("first".into());
        db.save_auth_session(&auth)?;
        assert!(db.list_sessions(250)?.is_empty());
        assert_eq!(db.count_unsynced_sessions(), 0);
        assert_eq!(db.reconcile_session_owners("bob", "first", &[legacy.id])?, 1);
        let sessions = db.list_sessions(250)?;
        assert_eq!(sessions.len(), 1);
        db.delete_session(&sessions[0].id)?;
        assert!(db.pending_deletes("alice", "first")?.is_empty());
        assert_eq!(db.pending_deletes("bob", "first")?.len(), 1);
        db.acknowledge_delete(&sessions[0].id)?;
        assert!(db.pending_deletes("bob", "first")?.is_empty());
        assert_eq!(db.count_unsynced_sessions(), 0);
        Ok(())
    }
}
