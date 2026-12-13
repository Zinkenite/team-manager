use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::Utc;
use reqwest::Client;
use serde::Deserialize;
use serde_json::json;
use tauri::{AppHandle, Emitter};

use crate::db::Database;
use crate::models::TrackerStateKind;
use crate::tracker::TrackerEngine;

const DEFAULT_SUPABASE_URL: &str = "https://zmuqugndomfamwmiplax.supabase.co";
const DEFAULT_SUPABASE_ANON_KEY: &str = "sb_publishable_FGBrMc4zLyS8z4ni4HyFAA_tK2HYyNT";

#[derive(Debug, Deserialize)]
struct SupabaseTokenResponse {
    access_token: String,
    refresh_token: Option<String>,
}

pub struct SyncService {
    presence: tokio::sync::Mutex<()>,
    upload: Arc<tokio::sync::Mutex<()>>,
    db: Arc<Database>,
    tracker: Arc<TrackerEngine>,
    http: Client,
    app_handle: Mutex<Option<AppHandle>>,
}

impl SyncService {
    pub fn new(db: Arc<Database>, tracker: Arc<TrackerEngine>) -> Arc<Self> {
        let http = Client::builder()
            .timeout(Duration::from_secs(12))
            .build()
            .unwrap_or_else(|_| Client::new());
        Arc::new(Self {
            presence: tokio::sync::Mutex::new(()),
            upload: Arc::new(tokio::sync::Mutex::new(())),
            db,
            tracker,
            http,
            app_handle: Mutex::new(None),
        })
    }

    /// Background sync worker with automatic reconnection & exponential backoff on failure.
    pub fn start_loop(self: &Arc<Self>, app_handle: AppHandle) {
        if let Ok(mut guard) = self.app_handle.lock() {
            *guard = Some(app_handle);
        }
        let svc = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            let mut backoff_secs: u64 = 20;
            loop {
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_secs(backoff_secs)) => {},
                    _ = svc.db.sync_needed.notified() => {},
                }
                match svc.sync_pass(false).await {
                    Ok(_) => {
                        backoff_secs = 20;
                    }
                    Err(err) => {
                        tracing::debug!("Sync skipped or failed: {err}");
                        backoff_secs = (backoff_secs * 2).min(60);
                    }
                }
            }
        });
    }

    /// Refreshes an expired Supabase JWT directly from Rust so background tray sync works 24/7
    /// even when the desktop window has been closed for hours or days.
    /// Re-checks SQLite first to avoid colliding with supabase-js's own token rotation,
    /// and notifies the WebView immediately so both sides stay on the exact same refresh token.
    async fn refresh_jwt(
        &self,
        url: &str,
        anon_key: &str,
        user_id: &str,
        stale_access_token: &str,
        refresh_token: &str,
    ) -> Result<String, String> {
        // If frontend supabase-js already refreshed SQLite moments ago, reuse that token instead of double-rotating!
        if let Ok(latest) = self.db.get_app_settings() {
            if latest.user_id.as_deref() != Some(user_id) { return Err("Account changed".into()); }
            if let Some(ref latest_at) = latest.access_token {
                if !latest_at.is_empty() && latest_at != stale_access_token {
                    return Ok(latest_at.clone());
                }
            }
        }

        let endpoint = format!("{url}/auth/v1/token?grant_type=refresh_token");
        let resp = self
            .http
            .post(&endpoint)
            .header("apikey", anon_key)
            .header("Content-Type", "application/json")
            .json(&json!({ "refresh_token": refresh_token }))
            .send()
            .await
            .map_err(|e| format!("JWT refresh network error: {e}"))?;

        if !resp.status().is_success() {
            return Err(format!("JWT refresh failed with HTTP {}", resp.status()));
        }

        let parsed: SupabaseTokenResponse = resp
            .json()
            .await
            .map_err(|e| format!("Invalid JWT refresh response: {e}"))?;

        self.db
            .update_tokens(user_id, &parsed.access_token, parsed.refresh_token.as_deref())?;

        // Push rotated tokens to the frontend supabase-js client so refresh_token never diverges
        if let Ok(guard) = self.app_handle.lock() {
            if let Some(ref app) = *guard {
                let _ = app.emit(
                    "auth:tokens-refreshed",
                    json!({
                        "userId": user_id,
                        "accessToken": parsed.access_token,
                        "refreshToken": parsed.refresh_token,
                    }),
                );
            }
        }

        Ok(parsed.access_token)
    }

    pub async fn sync_once(self: &Arc<Self>) -> Result<usize, String> {
        self.sync_pass(true).await
    }

    async fn sync_pass(self: &Arc<Self>, wait: bool) -> Result<usize, String> {
        let presence = self.presence.lock().await;
        let settings = self.db.get_app_settings()?;
        let raw_url = settings.supabase_url.trim().trim_end_matches('/');
        let url = if raw_url.is_empty() {
            DEFAULT_SUPABASE_URL.to_string()
        } else {
            raw_url.to_string()
        };
        let raw_key = settings.supabase_anon_key.trim();
        let anon_key = if raw_key.is_empty() {
            DEFAULT_SUPABASE_ANON_KEY.to_string()
        } else {
            raw_key.to_string()
        };
        let Some(mut access_token) = settings.access_token.filter(|t| !t.is_empty()) else {
            return Ok(0);
        };
        let refresh_token = settings.refresh_token.filter(|t| !t.is_empty());
        let Some(user_id) = settings.user_id.filter(|u| !u.is_empty()) else {
            return Ok(0);
        };
        let Some(team_id) = settings.team_id.as_deref() else { return Ok(0) };
        if url.is_empty() || anon_key.is_empty() {
            return Ok(0);
        }

        // 1. Upsert live presence (privacy-safe: excluded personal projects report as 'inactive')
        let status = self.tracker.get_status();
        let owns_active = status.active_session_id.as_deref()
            .is_some_and(|id| self.db.owns_session(id, &user_id, team_id));
        let presence_state = match status.state {
            TrackerStateKind::Tracking if !owns_active => "inactive",
            TrackerStateKind::Tracking => "tracking",
            TrackerStateKind::Idle => "idle",
            TrackerStateKind::Paused => "paused",
            TrackerStateKind::Unverified => "unverified",
            TrackerStateKind::Inactive | TrackerStateKind::ExcludedPersonal => "inactive",
        };
        // Use credited seconds, excluding idle time, as the heartbeat baseline.
        let now = Utc::now();
        let credited = status.active_session_seconds;
        let session_start = (presence_state == "tracking" || owns_active)
            .then(|| (now - chrono::Duration::seconds(credited)).to_rfc3339());
        let presence_payload = json!({
            "user_id": user_id,
            "team_id": settings.team_id,
            "display_name": settings.user_display_name.unwrap_or_else(|| "Developer".to_string()),
            "state": presence_state,
            "app_name": if owns_active { status.active_app } else { None },
            "project_name": if owns_active { status.active_project_name } else { None },
            "session_started_at": session_start,
            "updated_at": now.to_rfc3339(),
        });

        let presence_endpoint = format!("{url}/rest/v1/live_presence");
        let mut pres_resp = self
            .http
            .post(&presence_endpoint)
            .header("apikey", &anon_key)
            .header("Authorization", format!("Bearer {access_token}"))
            .header("Prefer", "resolution=merge-duplicates")
            .json(&presence_payload)
            .send()
            .await;

        // If JWT expired (HTTP 401), refresh it right here and retry presence
        if let Ok(ref r) = pres_resp {
            if r.status() == reqwest::StatusCode::UNAUTHORIZED {
                if let Some(ref rt) = refresh_token {
                    if let Ok(fresh_token) = self
                        .refresh_jwt(&url, &anon_key, &user_id, &access_token, rt)
                        .await
                    {
                        access_token = fresh_token;
                        pres_resp = self
                            .http
                            .post(&presence_endpoint)
                            .header("apikey", &anon_key)
                            .header("Authorization", format!("Bearer {access_token}"))
                            .header("Prefer", "resolution=merge-duplicates")
                            .json(&presence_payload)
                            .send()
                            .await;
                    }
                }
            }
        }

        // 2. Push unsynced time sessions from SQLite outbox to Supabase
        let failure = pres_resp.and_then(|r| r.error_for_status()).err().map(|e| e.to_string());
        drop(presence);
        if !wait {
            if let Ok(lock) = self.upload.clone().try_lock_owned() {
                let svc = Arc::clone(self);
                let team_id_owned = team_id.to_string();
                tauri::async_runtime::spawn(async move {
                    let _upload = lock;
                    let result = svc.push_sessions(url, anon_key, access_token, refresh_token, user_id, team_id_owned, failure).await;
                    if let Err(e) = result { svc.tracker.update_sync_meta(None,Some(e)); }
                });
            }
            return Ok(0);
        }
        let _upload = self.upload.lock().await;
        self.push_sessions(url,anon_key,access_token,refresh_token,user_id,team_id.to_string(),failure).await
    }

    async fn push_sessions(&self, url:String, anon_key:String, mut access_token:String,
        refresh_token:Option<String>, user_id:String, team:String, mut failure:Option<String>) -> Result<usize,String> {
        let team_id = team.as_str();
        let mut synced_count = 0usize;

        let endpoint = format!("{url}/rest/v1/time_entries");
        for id in self.db.pending_deletes(&user_id, team_id)? {
            let response = self.http.delete(&endpoint)
                .header("apikey", &anon_key)
                .bearer_auth(&access_token)
                .query(&[("id", format!("eq.{id}")), ("team_id", format!("eq.{team_id}")),
                    ("user_id", format!("eq.{user_id}"))])
                .send().await.and_then(|r| r.error_for_status());
            match response {
                Ok(_) => self.db.acknowledge_delete(&id)?,
                Err(error) => {
                    failure = Some(error.to_string());
                    break;
                }
            }
        }
        // Read uploads after draining deletes so a concurrent delete cannot
        // be acknowledged and then undone by a previously captured upload.
        let unsynced = self.db.list_unsynced_sessions(&user_id, team_id)?;
        for sess in unsynced {
            let payload = json!({
                "id": sess.id,
                "team_id": team_id,
                "user_id": user_id,
                "project_id": sess.project_id,
                "project_name": sess.project_name,
                "repo_identity": sess.repo_identity,
                "app_name": sess.app_name,
                "source": sess.source,
                "started_at": sess.started_at,
                "ended_at": sess.ended_at,
                "duration_seconds": sess.duration_seconds,
                "verified": sess.verified,
                "category": sess.category,
                "notes": sess.notes,
                "task_id": sess.task_id,
            });

            let mut resp = self
                .http
                .post(&endpoint)
                .header("apikey", &anon_key)
                .header("Authorization", format!("Bearer {access_token}"))
                .header("Prefer", "resolution=merge-duplicates")
                .json(&payload)
                .send()
                .await;

            // Automatic 401 JWT refresh + single retry
            if let Ok(ref r) = resp {
                if r.status() == reqwest::StatusCode::UNAUTHORIZED {
                    if let Some(ref rt) = refresh_token {
                        if let Ok(fresh_token) = self
                            .refresh_jwt(&url, &anon_key, &user_id, &access_token, rt)
                            .await
                        {
                            access_token = fresh_token;
                            resp = self
                                .http
                                .post(&endpoint)
                                .header("apikey", &anon_key)
                                .header("Authorization", format!("Bearer {access_token}"))
                                .header("Prefer", "resolution=merge-duplicates")
                                .json(&payload)
                                .send()
                                .await;
                        }
                    }
                }
            }

            match resp {
                Ok(r) if r.status().is_success() => {
                    let _ = self.db.mark_session_synced(&sess.id);
                    synced_count += 1;
                }
                Ok(r) => {
                    let code = r.status();
                    let body = r.text().await.unwrap_or_default();
                    let msg = format!("HTTP {code}: {}", body.chars().take(120).collect::<String>());
                    let _ = self.db.mark_session_sync_error(&sess.id, &msg);
                    failure = Some(msg);
                }
                Err(e) => {
                    let msg = format!("Network error: {e}");
                    let _ = self.db.mark_session_sync_error(&sess.id, &msg);
                    failure = Some(msg);
                    break;
                }
            }
        }

        if let Some(error) = failure {
            self.tracker.update_sync_meta(None, Some(error.clone()));
            return Err(error);
        }
        if synced_count == 50 { self.db.sync_needed.notify_one(); }
        self.tracker
            .update_sync_meta(Some(Utc::now().to_rfc3339()), None);
        Ok(synced_count)
    }
}
