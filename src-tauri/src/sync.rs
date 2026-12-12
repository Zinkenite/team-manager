use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;
use reqwest::Client;
use serde_json::json;

use crate::db::Database;
use crate::models::TrackerStateKind;
use crate::tracker::TrackerEngine;

pub struct SyncService {
    db: Arc<Database>,
    tracker: Arc<TrackerEngine>,
    http: Client,
}

impl SyncService {
    pub fn new(db: Arc<Database>, tracker: Arc<TrackerEngine>) -> Arc<Self> {
        let http = Client::builder()
            .timeout(Duration::from_secs(12))
            .build()
            .unwrap_or_else(|_| Client::new());
        Arc::new(Self { db, tracker, http })
    }

    /// Background sync worker with automatic reconnection & exponential backoff on failure.
    pub fn start_loop(self: &Arc<Self>) {
        let svc = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            let mut backoff_secs: u64 = 20;
            loop {
                tokio::time::sleep(Duration::from_secs(backoff_secs)).await;
                match svc.sync_once().await {
                    Ok(_) => {
                        backoff_secs = 20;
                    }
                    Err(err) => {
                        tracing::debug!("Sync skipped or failed: {err}");
                        backoff_secs = (backoff_secs * 2).min(300);
                    }
                }
            }
        });
    }

    pub async fn sync_once(&self) -> Result<usize, String> {
        let settings = self.db.get_app_settings()?;
        let url = settings.supabase_url.trim().trim_end_matches('/').to_string();
        let anon_key = settings.supabase_anon_key.trim().to_string();
        let Some(access_token) = settings.access_token.filter(|t| !t.is_empty()) else {
            return Ok(0);
        };
        let Some(user_id) = settings.user_id.filter(|u| !u.is_empty()) else {
            return Ok(0);
        };
        if url.is_empty() || anon_key.is_empty() {
            return Ok(0);
        }

        // 1. Upsert live presence (privacy-safe: excluded personal projects report as 'inactive')
        let status = self.tracker.get_status();
        let presence_state = match status.state {
            TrackerStateKind::Tracking => "tracking",
            TrackerStateKind::Idle => "idle",
            TrackerStateKind::Paused => "paused",
            TrackerStateKind::Unverified => "unverified",
            TrackerStateKind::Inactive | TrackerStateKind::ExcludedPersonal => "inactive",
        };
        let presence_payload = json!({
            "user_id": user_id,
            "team_id": settings.team_id,
            "display_name": settings.user_display_name.unwrap_or_else(|| "Developer".to_string()),
            "state": presence_state,
            "app_name": if presence_state == "tracking" { status.active_app } else { None },
            "project_name": if presence_state == "tracking" { status.active_project_name } else { None },
            "updated_at": Utc::now().to_rfc3339(),
        });

        let presence_endpoint = format!("{url}/rest/v1/live_presence");
        let _ = self
            .http
            .post(&presence_endpoint)
            .header("apikey", &anon_key)
            .header("Authorization", format!("Bearer {access_token}"))
            .header("Prefer", "resolution=merge-duplicates")
            .json(&presence_payload)
            .send()
            .await;

        // 2. Push unsynced time sessions from SQLite outbox to Supabase
        let unsynced = self.db.list_unsynced_sessions()?;
        let mut synced_count = 0usize;

        let endpoint = format!("{url}/rest/v1/time_entries");
        for sess in unsynced {
            let payload = json!({
                "id": sess.id,
                "team_id": settings.team_id,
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

            let resp = self
                .http
                .post(&endpoint)
                .header("apikey", &anon_key)
                .header("Authorization", format!("Bearer {access_token}"))
                .header("Prefer", "resolution=merge-duplicates")
                .json(&payload)
                .send()
                .await;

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
                    self.tracker.update_sync_meta(None, Some(msg.clone()));
                    return Err(msg);
                }
                Err(e) => {
                    let msg = format!("Network error: {e}");
                    let _ = self.db.mark_session_sync_error(&sess.id, &msg);
                    self.tracker.update_sync_meta(None, Some(msg.clone()));
                    return Err(msg);
                }
            }
        }

        self.tracker
            .update_sync_meta(Some(Utc::now().to_rfc3339()), None);
        Ok(synced_count)
    }

    pub async fn send_discord_notification(&self, title: &str, message: &str) -> Result<(), String> {
        let settings = self.db.get_app_settings()?;
        let webhook = settings.discord_webhook_url.trim().to_string();
        if webhook.is_empty() {
            return Err("No Discord webhook URL configured in Settings".to_string());
        }

        let payload = json!({
            "username": "Runetrack",
            "embeds": [{
                "title": title,
                "description": message,
                "color": 8153846,
                "timestamp": Utc::now().to_rfc3339()
            }]
        });

        let resp = self
            .http
            .post(&webhook)
            .json(&payload)
            .send()
            .await
            .map_err(|e| format!("Failed sending Discord webhook: {e}"))?;

        if !resp.status().is_success() {
            return Err(format!("Discord returned HTTP {}", resp.status()));
        }
        Ok(())
    }
}
