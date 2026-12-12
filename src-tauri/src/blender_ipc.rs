use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use rand::RngCore;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::net::TcpListener;

use crate::models::{BlenderBridgeStatus, BlenderInstallTarget};

const BLENDER_ADDON_SOURCE: &str = include_str!("../../resources/blender_addon/hacktrack_bridge.py");
const INSTANCE_STALE_SECONDS: u64 = 20;

#[derive(Debug, Clone)]
pub struct BlenderInstanceInfo {
    pub pid: u32,
    pub blend_path: String,
    pub is_saved: bool,
    pub blender_version: String,
    pub last_seen: Instant,
}

#[derive(Debug, Deserialize)]
struct IncomingBlenderMessage {
    token: String,
    pid: u32,
    #[serde(default)]
    blend_path: String,
    #[serde(default)]
    is_saved: bool,
    #[serde(default)]
    blender_version: String,
    #[serde(default)]
    _event: String,
}

#[derive(Debug, Serialize)]
struct IpcConfigFile {
    port: u16,
    token: String,
    protocol_version: u8,
}

pub struct BlenderBridge {
    port: Mutex<u16>,
    token: String,
    config_path: PathBuf,
    instances: Arc<Mutex<HashMap<u32, BlenderInstanceInfo>>>,
}

impl BlenderBridge {
    pub fn new() -> Result<Arc<Self>, String> {
        let mut token_bytes = [0u8; 24];
        rand::thread_rng().fill_bytes(&mut token_bytes);
        let token = token_bytes
            .iter()
            .map(|b| format!("{:02x}", b))
            .collect::<String>();

        let dir = dirs::data_local_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("HackTrack");
        std::fs::create_dir_all(&dir).map_err(|e| format!("Failed creating IPC dir: {e}"))?;
        let config_path = dir.join("ipc.json");

        Ok(Arc::new(Self {
            port: Mutex::new(0),
            token,
            config_path,
            instances: Arc::new(Mutex::new(HashMap::new())),
        }))
    }

    pub fn start_server(self: &Arc<Self>) {
        let bridge = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            let listener = match TcpListener::bind("127.0.0.1:0").await {
                Ok(l) => l,
                Err(e) => {
                    tracing::error!("Failed starting Blender IPC TCP server: {e}");
                    return;
                }
            };

            let port = match listener.local_addr() {
                Ok(addr) => addr.port(),
                Err(_) => return,
            };

            if let Ok(mut p) = bridge.port.lock() {
                *p = port;
            }

            let cfg = IpcConfigFile {
                port,
                token: bridge.token.clone(),
                protocol_version: 1,
            };
            if let Ok(json) = serde_json::to_string_pretty(&cfg) {
                let _ = std::fs::write(&bridge.config_path, json);
            }

            tracing::info!("Blender IPC server listening on 127.0.0.1:{port}");

            loop {
                let Ok((socket, _peer)) = listener.accept().await else {
                    continue;
                };
                let expected_token = bridge.token.clone();
                let instances = Arc::clone(&bridge.instances);

                tokio::spawn(async move {
                    let mut reader = BufReader::new(socket);
                    let mut line = String::new();
                    if reader.read_line(&mut line).await.is_ok() {
                        if let Ok(msg) = serde_json::from_str::<IncomingBlenderMessage>(&line) {
                            if msg.token == expected_token && msg.pid > 0 {
                                if let Ok(mut map) = instances.lock() {
                                    map.insert(
                                        msg.pid,
                                        BlenderInstanceInfo {
                                            pid: msg.pid,
                                            blend_path: msg.blend_path,
                                            is_saved: msg.is_saved,
                                            blender_version: msg.blender_version,
                                            last_seen: Instant::now(),
                                        },
                                    );
                                }
                            }
                        }
                    }
                });
            }
        });
    }

    /// Returns the reported Blender state for a specific foreground process PID if fresh.
    pub fn get_instance_for_pid(&self, pid: u32) -> Option<BlenderInstanceInfo> {
        let mut map = self.instances.lock().ok()?;
        let now = Instant::now();
        map.retain(|_, info| {
            now.duration_since(info.last_seen) <= Duration::from_secs(INSTANCE_STALE_SECONDS)
        });
        map.get(&pid).cloned()
    }

    pub fn connected_count(&self) -> usize {
        let Ok(mut map) = self.instances.lock() else {
            return 0;
        };
        let now = Instant::now();
        map.retain(|_, info| {
            now.duration_since(info.last_seen) <= Duration::from_secs(INSTANCE_STALE_SECONDS)
        });
        map.len()
    }

    /// Scans `%APPDATA%\Blender Foundation\Blender` for installed Blender versions.
    pub fn discover_install_targets(&self) -> Vec<BlenderInstallTarget> {
        let mut targets = Vec::new();
        let Some(roaming) = dirs::config_dir() else {
            return targets;
        };
        let blender_root = roaming.join("Blender Foundation").join("Blender");
        let Ok(entries) = std::fs::read_dir(&blender_root) else {
            return targets;
        };

        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let version = entry.file_name().to_string_lossy().to_string();
            // Only pick version folders like "4.2", "4.3", "3.6"
            if !version
                .chars()
                .next()
                .map(|c| c.is_ascii_digit())
                .unwrap_or(false)
            {
                continue;
            }

            let addons_dir = path.join("scripts").join("addons");
            let addon_path = addons_dir.join("hacktrack_bridge.py");
            targets.push(BlenderInstallTarget {
                version,
                addons_dir: addons_dir.to_string_lossy().to_string(),
                installed: addon_path.exists(),
                addon_path: addon_path.to_string_lossy().to_string(),
            });
        }

        targets.sort_by(|a, b| b.version.cmp(&a.version));
        targets
    }

    pub fn get_status(&self) -> BlenderBridgeStatus {
        let port = self.port.lock().map(|p| *p).unwrap_or(0);
        BlenderBridgeStatus {
            ipc_port: port,
            ipc_config_path: self.config_path.to_string_lossy().to_string(),
            connected_instances: self.connected_count(),
            targets: self.discover_install_targets(),
        }
    }

    /// Installs the standalone `hacktrack_bridge.py` add-on into the chosen Blender version directory.
    pub fn install_to_blender_version(&self, version: &str) -> Result<String, String> {
        let roaming = dirs::config_dir()
            .ok_or_else(|| "Could not resolve AppData Roaming directory".to_string())?;
        let addons_dir = roaming
            .join("Blender Foundation")
            .join("Blender")
            .join(version)
            .join("scripts")
            .join("addons");
        std::fs::create_dir_all(&addons_dir)
            .map_err(|e| format!("Failed creating Blender addons folder: {e}"))?;
        let target_file = addons_dir.join("hacktrack_bridge.py");
        std::fs::write(&target_file, BLENDER_ADDON_SOURCE)
            .map_err(|e| format!("Failed writing Blender add-on: {e}"))?;
        Ok(target_file.to_string_lossy().to_string())
    }

    /// Exports `hacktrack_bridge.py` into an existing Blender add-on folder (such as a studio
    /// Team Tools add-on package) so it can be imported and wired into `register()`/`unregister()`.
    pub fn export_bridge_module_to_dir(&self, target_dir: &Path) -> Result<String, String> {
        if !target_dir.exists() || !target_dir.is_dir() {
            return Err("Selected directory does not exist".to_string());
        }
        let target_file = target_dir.join("hacktrack_bridge.py");
        std::fs::write(&target_file, BLENDER_ADDON_SOURCE)
            .map_err(|e| format!("Failed writing bridge module: {e}"))?;
        Ok(target_file.to_string_lossy().to_string())
    }

    pub fn get_addon_source(&self) -> &'static str {
        BLENDER_ADDON_SOURCE
    }
}
