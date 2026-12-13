# HackTrack

**Standalone Windows game development studio control room & automatic Godot/Blender activity tracker**, built with **Rust, Tauri 2, React, TypeScript, Tailwind CSS, SQLite, and Supabase**.

Designed with a dark-emerald, Linear-inspired desktop UI, custom integrated titlebar, pixel-art cracked-`H` branding, system tray persistence, and signed in-app auto-updates.

---

## Download & Auto-Updates

Download the latest Windows installer from **[GitHub Releases](https://github.com/Zinkenite/team-manager/releases/latest)** (`HackTrack_*_x64-setup.exe`).

- **Automatic Background Updates:** HackTrack checks for new signed releases on launch and every **10 minutes**. When an update is available, it pops a floating desktop overlay notification (with chime) and installs + restarts in-app with one click.
- **Windows Login Autostart:** Enabled by default; closing the window minimizes HackTrack to the system tray so background tracking continues uninterrupted.

---

## Core Features

### Automatic & Manual Time Tracking (Native Rust Engine)
- **Plugin-Free Godot Detection:** Reads native Windows process metadata to resolve `project.godot` / `--path` — including automatic project inheritance for `F5` playtest & multiplayer debug child windows.
- **Blender IPC Bridge:** Lightweight Python add-on (`hacktrack_bridge.py`, installable in 1 click or bundled into Team Tools) reports the active `.blend` file over localhost IPC.
- **Git-Identity Verification:** Identifies approved project repositories by normalized Git remote URL (not absolute folder paths), so teammates can clone repos anywhere on disk. Unrelated personal repositories are ignored and never logged.
- **Accurate Session Handling:**
  - **5-minute idle cutoff** with exact idle-tail trimming (never over-trims after alt-tabs).
  - **XInput gamepad detection** so controller playtesting in Godot counts as active work.
  - **60-second alt-tab focus bridge** for quick doc/chat/bug checks, while holding sessions open up to 5 minutes away.
  - **Sleep/wake protection** and **30-second minimum session filter** to eliminate micro-session clutter.
  - **Offline-first SQLite** with 15-second crash-recovery flushes and automatic JWT-refreshing Supabase sync.
- **Manual Sessions:** 1-click `+ Manual` session timer in the sidebar for meetings, planning, or offline work, with a 10-minute `"Still working?"` check-in popup (15-second countdown).

### Team Collaboration & Studio Channels (Live Realtime Sync)
- **Dashboard:** Mission Control overview with 7-day team/personal hours, Godot/Blender/Manual stacked bar chart (with custom hover breakdown tooltips), live teammate presence & roster, active tasks, critical bugs, and recent commits.
- **Chat:** Live team chat with `@mentions` autocomplete, **Ctrl+V / drag-and-drop screenshots**, fenced ```` ```code``` ```` blocks with 1-click copy, inline own-message edit/delete, smart scroll with an unread `"New messages"` divider + `"Jump to latest"` pill, and a live online roster strip.
- **To-Do Boards:** Multiple reorderable Kanban boards (`Ideas`, `To Do`, `In Progress`, `Done` by default — rename/add/delete columns), pointer-based drag-and-drop across columns and boards, inline task creation with assignee picker (`All` or specific teammates), priority left-accent stripes, subtasks, and right-click context menus.
- **Bugs Channel:** Quick inline reporting with severity cycling, assignee & status pickers, **Ctrl+V / drag-and-drop screenshots** (on bugs and comments) with full-screen lightbox viewer, and threaded discussion.
- **Feedback Channel:** Drag-and-drop priority ordering, expandable notes, and 1-click conversion into a To-Do task.
- **GitHub Tab:** Local repo status, staged/unstaged changes, 1-click **Commit & Push**, safe **Pull** (with automatic stash/pull/re-apply on conflicts), branch switching, repo clone/locate, and live team commit feed.
- **Reports:** Team & per-member breakdowns by timeframe (`Today`, `7 Days`, `30 Days`, `All Time`) and tool split, with CSV & JSON export.

### Floating Desktop Notification Overlay
- Always-on-top, non-focus-stealing dark-emerald overlay rendered right over Godot, Blender, or any active window, paired with a Web Audio studio chime and TitleBar Notification Center bell.
- Notifies on:
  - New **Bugs** assigned to you or `All`
  - New **Tasks** assigned to you or `All`, and any task moved to **Done**
  - New **Feedback** items
  - New **Chat** messages (with distinct highlight & 3-note chime on `@mentions`)
  - New **GitHub** commits ready to pull (60s background `git fetch`)
  - New **HackTrack app updates** ready to install

### Multi-Project Accounts & Onboarding
- Full-app Sign-In / Sign-Up gate followed by **Create Project** or **Join with Invite Code** (`HACK-XXXX-XXXX`). Tracked Git repos sync automatically on join.
- TitleBar **Project Switcher** for switching between multiple projects, plus owner controls (add/remove tracked repos, copy invite code, kick members, delete project) and self-service account deletion.

---

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl + K` | Open Command Palette |
| `Ctrl + 1` – `Ctrl + 7` | Jump to Dashboard, Chat, To-Do, Bugs, Feedback, GitHub, Reports |
| `N` | Focus quick-add input on the active tab (Bugs, Feedback, Chat) |
| `Esc` | Close drawers, popovers, lightbox, or cancel inline editing |
| Right-Click | Context-aware themed actions across Boards, Columns, Tasks, Bugs, Feedback, Chat, and Tracker |

---

## Supabase Setup

Run all SQL migrations in `supabase/migrations/` in order inside your Supabase SQL Editor:
1. `001_initial_schema.sql`
2. `002_team_invites_and_sync.sql`
3. `003_boards_feedback_order_bugs_desc.sql`
4. `004_grants_and_project_repos.sql`
5. `005_kick_and_delete_account.sql`
6. `006_studio_overhaul.sql`
7. `007_chat_messages.sql`
8. `008_studio_media.sql` *(optional — enables Supabase Storage CDN hosting for Bug & Chat screenshots; compressed inline fallback works automatically without it)*
9. `009_fix_team_roster.sql`
10. `010_ensure_realtime_and_grants.sql`
11. `011_replace_legacy_invite_codes.sql` *(replaces legacy branded invite codes with fresh `HACK-XXXX-XXXX` codes. Project owners can copy and share the new code from Project Settings.)*

---

## Local Development & Building

```powershell
# Install dependencies
pnpm install

# Run in development mode
pnpm tauri dev

# Type-check & build frontend
pnpm run build

# Build signed Windows NSIS installer
pnpm tauri build
```
