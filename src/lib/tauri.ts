import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { open } from '@tauri-apps/plugin-dialog';
import type {
  ActivityLogEntry,
  AppSettings,
  ApprovedProject,
  ApprovedRepo,
  AuthSessionPayload,
  BlenderBridgeStatus,
  BugReport,
  FeedbackItem,
  GitCommitEntry,
  GitRepoInspection,
  GitRepoStatus,
  LocalGitIdentity,
  ManualEntryInput,
  OverlayNotificationPayload,
  RoadmapMilestone,
  StudioTask,
  TaskBoard,
  TimeSession,
  TrackerStatus,
} from '../types';

export const isTauriRuntime = (): boolean =>
  typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export const api = {
  // Tracker
  getTrackerStatus: () => invoke<TrackerStatus>('get_tracker_status'),
  setTrackingPaused: (paused: boolean) =>
    invoke<TrackerStatus>('set_tracking_paused', { paused }),
  toggleTrackingPaused: () => invoke<TrackerStatus>('toggle_tracking_paused'),
  listActivityLog: (limit = 50) => invoke<ActivityLogEntry[]>('list_activity_log', { limit }),
  onTrackerStatus: (cb: (status: TrackerStatus) => void): Promise<UnlistenFn> =>
    listen<TrackerStatus>('tracker:status', (event) => cb(event.payload)),

  // Projects & Git Repos
  listProjects: () => invoke<ApprovedProject[]>('list_projects'),
  createProject: (args: {
    name: string;
    color: string;
    weeklyTargetHours: number;
    description: string;
  }) => invoke<ApprovedProject>('create_project', args),
  updateProject: (args: {
    projectId: string;
    name: string;
    weeklyTargetHours: number;
    description: string;
  }) => invoke<void>('update_project', args),
  syncCloudProjectsToLocal: (projects: ApprovedProject[], teamId?: string) =>
    invoke<void>('sync_cloud_projects_to_local', { projects, teamId }),
  deleteProject: (projectId: string) => invoke<void>('delete_project', { projectId }),
  addApprovedRepo: (args: { projectId: string; rawUrl: string; label: string }) =>
    invoke<ApprovedRepo>('add_approved_repo', args),
  removeApprovedRepo: (repoId: string) => invoke<void>('remove_approved_repo', { repoId }),
  inspectLocalGitFolder: (folderPath: string) =>
    invoke<GitRepoInspection>('inspect_local_git_folder', { folderPath }),
  previewNormalizedGitUrl: (rawUrl: string) =>
    invoke<string | null>('preview_normalized_git_url', { rawUrl }),

  pickFolder: async (title: string): Promise<string | null> => {
    const selected = await open({ directory: true, multiple: false, title });
    return typeof selected === 'string' ? selected : null;
  },

  // Sessions & Manual Time
  listSessions: (limit = 200) => invoke<TimeSession[]>('list_sessions', { limit }),
  addManualEntry: (input: ManualEntryInput) => invoke<TimeSession>('add_manual_entry', { input }),
  deleteSession: (sessionId: string) => invoke<void>('delete_session', { sessionId }),

  // Blender Bridge
  getBlenderBridgeStatus: () => invoke<BlenderBridgeStatus>('get_blender_bridge_status'),
  installBlenderAddon: (version: string) =>
    invoke<string>('install_blender_addon', { version }),
  exportBlenderBridgeToFolder: (folderPath: string) =>
    invoke<string>('export_blender_bridge_to_folder', { folderPath }),
  getBlenderAddonSource: () => invoke<string>('get_blender_addon_source'),

  // Settings, Auth & Sync
  getAppSettings: () => invoke<AppSettings>('get_app_settings'),
  updateAppSettings: (args: {
    supabaseUrl: string;
    supabaseAnonKey: string;
    githubRepo: string;
    weeklyTargetHours: number;
  }) => invoke<AppSettings>('update_app_settings', args),
  saveAuthSession: (auth: AuthSessionPayload) => invoke<void>('save_auth_session', { auth }),
  updateAuthTokens: (userId: string, accessToken: string, refreshToken?: string) =>
    invoke<void>('update_auth_tokens', { userId, accessToken, refreshToken }),
  clearAuthSession: () => invoke<void>('clear_auth_session'),
  reconcileSessionOwners: (userId: string, teamId: string, ids: string[]) =>
    invoke<number>('reconcile_session_owners', { userId, teamId, ids }),
  manualAction: (action: 'start' | 'stop' | 'continue', user: string, team: string) =>
    invoke<TrackerStatus>('manual_action', { action, user, team }),
  triggerSyncNow: () => invoke<number>('trigger_sync_now'),

  // Studio Collaboration
  listBoards: () => invoke<TaskBoard[]>('list_boards'),
  upsertBoard: (board: TaskBoard) => invoke<TaskBoard>('upsert_board', { board }),
  deleteBoard: (boardId: string) => invoke<void>('delete_board', { boardId }),

  listTasks: () => invoke<StudioTask[]>('list_tasks'),
  upsertTask: (task: StudioTask) => invoke<StudioTask>('upsert_task', { task }),
  deleteTask: (taskId: string) => invoke<void>('delete_task', { taskId }),

  listBugs: () => invoke<BugReport[]>('list_bugs'),
  upsertBug: (bug: BugReport) => invoke<BugReport>('upsert_bug', { bug }),
  deleteBug: (bugId: string) => invoke<void>('delete_bug', { bugId }),

  listFeedback: () => invoke<FeedbackItem[]>('list_feedback'),
  upsertFeedback: (item: FeedbackItem) => invoke<FeedbackItem>('upsert_feedback', { item }),
  reorderFeedback: (orderedIds: string[]) => invoke<void>('reorder_feedback', { orderedIds }),
  deleteFeedback: (feedbackId: string) => invoke<void>('delete_feedback', { feedbackId }),

  listMilestones: () => invoke<RoadmapMilestone[]>('list_milestones'),
  upsertMilestone: (milestone: RoadmapMilestone) =>
    invoke<RoadmapMilestone>('upsert_milestone', { milestone }),
  deleteMilestone: (milestoneId: string) => invoke<void>('delete_milestone', { milestoneId }),

  // GitHub / Local Git Operations
  getLocalRepoPath: (normalizedUrl: string) =>
    invoke<string | null>('get_local_repo_path', { normalizedUrl }),
  setLocalRepoPath: (normalizedUrl: string, localPath: string) =>
    invoke<void>('set_local_repo_path', { normalizedUrl, localPath }),
  gitRepoStatus: (localPath: string) => invoke<GitRepoStatus>('git_repo_status', { localPath }),
  gitCommitLog: (localPath: string, limit = 100) =>
    invoke<GitCommitEntry[]>('git_commit_log', { localPath, limit }),
  gitFetch: (localPath: string) => invoke<string>('git_fetch', { localPath }),
  gitPull: (localPath: string, stashFirst: boolean) =>
    invoke<string>('git_pull', { localPath, stashFirst }),
  gitCommitAndPush: (localPath: string, files: string[], message: string, push: boolean) =>
    invoke<string>('git_commit_and_push', { localPath, files, message, push }),
  gitFileDiff: (localPath: string, filePath: string, isUntracked: boolean) =>
    invoke<string>('git_file_diff', { localPath, filePath, isUntracked }),
  gitPush: (localPath: string) => invoke<string>('git_push', { localPath }),
  gitDiscardFile: (localPath: string, filePath: string, isUntracked: boolean) =>
    invoke<void>('git_discard_file', { localPath, filePath, isUntracked }),
  gitSwitchBranch: (localPath: string, branch: string) =>
    invoke<string>('git_switch_branch', { localPath, branch }),
  gitAbortMerge: (localPath: string) => invoke<string>('git_abort_merge', { localPath }),
  gitCloneRepo: (remoteUrl: string, targetParentDir: string, normalizedUrl: string) =>
    invoke<string>('git_clone_repo', { remoteUrl, targetParentDir, normalizedUrl }),
  openFolderInExplorer: (path: string) => invoke<void>('open_folder_in_explorer', { path }),
  openExternalUrl: (url: string) => invoke<void>('open_external_url', { url }),
  getLocalGitIdentity: () => invoke<LocalGitIdentity>('get_local_git_identity'),

  // Floating Always-On-Top Desktop Notification Overlay
  showDesktopOverlay: (args: {
    title: string;
    body: string;
    kind: string;
    section: string;
  }) => invoke<void>('show_desktop_overlay', args),
  getPendingOverlayNotification: () =>
    invoke<OverlayNotificationPayload | null>('get_pending_overlay_notification'),
  hideDesktopOverlay: () => invoke<void>('hide_desktop_overlay'),
  focusMainOnSection: (section: string) => invoke<void>('focus_main_on_section', { section }),

  // Full-Screen Always-On-Top "Are you still working?" Check-In Overlay
  showStillWorkingOverlay: () => invoke<void>('show_still_working_overlay'),
  hideStillWorkingOverlay: () => invoke<void>('hide_still_working_overlay'),
  respondStillWorking: (keepWorking: boolean) =>
    invoke<void>('respond_still_working', { keepWorking }),
};
