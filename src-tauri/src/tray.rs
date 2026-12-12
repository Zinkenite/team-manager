use std::sync::Arc;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::models::{TrackerStateKind, TrackerStatus};
use crate::tracker::TrackerEngine;

const TRAY_ID: &str = "runetrack-tray";

pub fn setup_tray(app: &AppHandle, tracker: Arc<TrackerEngine>) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "show", "Open Runetrack", true, None::<&str>)?;
    let toggle_item = MenuItem::with_id(
        app,
        "toggle_pause",
        if tracker.is_paused() {
            "Resume Tracking"
        } else {
            "Pause Tracking"
        },
        true,
        None::<&str>,
    )?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit Runetrack", true, None::<&str>)?;

    let menu = Menu::with_items(app, &[&show_item, &toggle_item, &quit_item])?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("Runetrack — Standing by")
        .show_menu_on_left_click(false)
        .on_menu_event(move |app_handle, event| match event.id.as_ref() {
            "show" => {
                show_main_window(app_handle);
            }
            "toggle_pause" => {
                let engine = app_handle.state::<Arc<TrackerEngine>>();
                let status = engine.toggle_pause();
                update_tray_status(app_handle, &status);
            }
            "quit" => {
                let engine = app_handle.state::<Arc<TrackerEngine>>();
                engine.shutdown();
                app_handle.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn update_tray_status(app: &AppHandle, status: &TrackerStatus) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else {
        return;
    };

    let tooltip = match status.state {
        TrackerStateKind::Tracking => {
            let proj = status.active_project_name.as_deref().unwrap_or("Project");
            let app_name = status.active_app.as_deref().unwrap_or("App");
            let mins = status.active_session_seconds / 60;
            format!("Runetrack — Tracking {proj} ({app_name}) · {mins}m")
        }
        TrackerStateKind::Paused => "Runetrack — Tracking Paused".to_string(),
        TrackerStateKind::Idle => "Runetrack — Idle (5m+)".to_string(),
        TrackerStateKind::Unverified => "Runetrack — Unverified Project (Not Credited)".to_string(),
        TrackerStateKind::ExcludedPersonal => "Runetrack — Personal Repo Excluded".to_string(),
        TrackerStateKind::Inactive => "Runetrack — Standing by".to_string(),
    };

    let _ = tray.set_tooltip(Some(&tooltip));
}
