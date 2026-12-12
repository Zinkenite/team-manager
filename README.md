# HackTrack — Game Development Studio Tracker

Standalone Windows desktop application built with **Rust, Tauri 2, React, TypeScript, Tailwind CSS, SQLite, and Supabase** for indie game development teams using **Godot** and **Blender**.

## Highlights (v0.2.0)
- **Zero-Friction Team Onboarding:** Create a team in 1 click, copy a single **1-Click Invite Token (`RT1:...`)**, and send it on Discord. Teammates paste ONE string to configure Supabase, join the team, and auto-sync all approved Git repos, tasks, bugs, feedback, and milestones.
- **Built-in Signed Auto-Updater:** Checks GitHub Releases (`Zinkenite/team-manager`) automatically on launch and every 4 hours, downloads signed updates in-app with live progress, and restarts automatically — no manual downloads needed.
- **Linear-Grade Inline UI (No Modal Spam):**
  - Click `+` in any Kanban column to type tasks directly inline; press `Enter` to rapid-fire create.
  - **Double-click any title** (Tasks, Bugs, Feedback, Roadmap, Projects) to rename in place.
  - **Drag-and-drop** cards across Kanban columns; click priority/severity pills to cycle inline.
  - **`Ctrl+K` Command Palette** to jump anywhere or pause tracking from the keyboard.
- **Independent Rust Background Engine:** Native Win32 foreground window detection, plugin-free Godot `--path`/`project.godot` resolution, Blender IPC bridge (standalone or integrated into your Team Tools add-on), normalized Git repository identification, fixed 5-minute idle cutoff, system tray persistence, and Windows login autostart.

## Supabase Setup
Run both SQL migrations in your Supabase SQL Editor in order:
1. `supabase/migrations/001_initial_schema.sql`
2. `supabase/migrations/002_team_invites_and_sync.sql`

*(Tip: Under Supabase → Authentication → Providers → Email, disabling "Confirm email" makes teammate sign-ups instant with zero email verification friction.)*

## Publishing a New Auto-Updating Release
1. Bump `"version"` in `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`.
2. Commit, tag, and push:
   ```powershell
   git tag v0.2.1
   git push origin main --tags
   ```
3. GitHub Actions (`.github/workflows/release.yml`) automatically builds, signs with `TAURI_SIGNING_PRIVATE_KEY`, generates `latest.json`, and publishes the release. Every teammate's app picks it up automatically!
