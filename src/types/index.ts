export type TrackerStateKind =
  | 'tracking'
  | 'paused'
  | 'idle'
  | 'inactive'
  | 'unverified'
  | 'excluded_personal';

export interface TrackerStatus {
  state: TrackerStateKind;
  isPaused: boolean;
  idleSeconds: number;
  idleThresholdSeconds: number;
  activeApp: string | null;
  activeProjectId: string | null;
  activeProjectName: string | null;
  activeProjectColor: string | null;
  activeRepoIdentity: string | null;
  activeSessionId: string | null;
  activeSessionSeconds: number;
  manualCheckIn?: number;
  manualMode?: boolean;
  statusReason: string;
  blenderConnectedInstances: number;
  watchedReposCount?: number;
  unsyncedCount: number;
  lastSyncAt: string | null;
  syncError: string | null;
}

export interface ApprovedRepo {
  id: string;
  projectId: string;
  normalizedUrl: string;
  rawUrl: string;
  rootCommit: string | null;
  label: string;
  createdAt: string;
}

export interface ApprovedProject {
  id: string;
  name: string;
  slug: string;
  color: string;
  weeklyTargetHours: number;
  description: string;
  createdAt: string;
  repos: ApprovedRepo[];
}

export interface TimeSession {
  id: string;
  projectId: string | null;
  projectName: string;
  projectColor: string;
  repoIdentity: string | null;
  appName: string;
  source: 'automatic' | 'manual' | string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  status: 'active' | 'completed' | 'recovered' | string;
  verified: boolean;
  category: string;
  notes: string;
  taskId: string | null;
  syncedAt: string | null;
  syncError: string | null;
}

export interface TeamTimeEntry {
  live?: boolean;
  id: string;
  userId: string;
  userName: string;
  projectId: string | null;
  projectName: string;
  appName: string;
  source: 'automatic' | 'manual' | string;
  startedAt: string;
  endedAt: string;
  durationSeconds: number;
  verified: boolean;
  repoIdentity: string | null;
}

export interface ManualEntryInput {
  userId?: string;
  teamId?: string;
  teamName?: string;
  projectId: string;
  startedAt: string;
  durationMinutes: number;
  category: string;
  notes: string;
  taskId: string | null;
}

export interface ActivityLogEntry {
  id: number;
  timestamp: string;
  state: string;
  appName: string | null;
  projectName: string | null;
  message: string;
}

export interface GitRepoInspection {
  repoRoot: string;
  normalizedUrl: string | null;
  rawUrl: string | null;
  rootCommit: string | null;
  suggestedName: string;
}

export interface BlenderInstallTarget {
  version: string;
  addonsDir: string;
  installed: boolean;
  addonPath: string;
}

export interface BlenderBridgeStatus {
  ipcPort: number;
  ipcConfigPath: string;
  connectedInstances: number;
  targets: BlenderInstallTarget[];
}

export interface AppSettings {
  supabaseUrl: string;
  supabaseAnonKey: string;
  userId: string | null;
  userEmail: string | null;
  userDisplayName: string | null;
  teamId: string | null;
  teamName: string | null;
  accessToken: string | null;
  refreshToken?: string | null;
  githubRepo: string;
  weeklyTargetHours: number;
  autostartEnabled: boolean;
  trackingPaused: boolean;
}

export interface AuthSessionPayload {
  userId: string;
  email: string;
  displayName: string;
  accessToken: string;
  refreshToken?: string | null;
  teamId: string | null;
  teamName: string | null;
}

export interface UserProjectMembership {
  teamId: string;
  teamName: string;
  role: 'owner' | 'admin' | 'member';
}

export interface LocalGitIdentity {
  name: string | null;
  email: string | null;
}

export interface TaskSubtask {
  id: string;
  title: string;
  done: boolean;
}

export interface TaskAttachment {
  id: string;
  kind: 'image' | 'audio' | 'file';
  name: string;
  src: string;
  createdAt: string;
}

export interface TaskFilePath {
  id: string;
  path: string;
  kind: 'file' | 'folder';
  label: string;
  notes?: string;
}

export interface BoardColumn {
  id: string;
  title: string;
  color: string;
}

export interface TaskBoard {
  id: string;
  name: string;
  columns: BoardColumn[];
  sortOrder: number;
  createdAt: string;
}

export interface StudioTask {
  id: string;
  boardId: string | null;
  projectId: string | null;
  milestoneId: string | null;
  title: string;
  description: string;
  status: string; // Column ID within its board (default: ideas | todo | in_progress | done)
  priority: 'urgent' | 'high' | 'medium' | 'low';
  assignee: string;
  dueDate: string | null;
  estimatedHours: number;
  trackedSeconds: number;
  subtasks: TaskSubtask[];
  attachments?: TaskAttachment[];
  filePaths?: TaskFilePath[];
  comments?: BugComment[];
  aiIgnore?: boolean;
  githubPrUrl: string;
  createdAt: string;
}

export interface BugComment {
  id: string;
  authorId?: string;
  author: string;
  body: string;
  imageUrl?: string;
  isAttachment?: boolean;
  editedAt?: string | null;
  createdAt: string;
}

export interface BugReport {
  id: string;
  projectId: string | null;
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  status: 'open' | 'triaged' | 'in_progress' | 'fixed' | 'closed';
  description: string;
  assignee: string;
  reporter: string;
  comments: BugComment[];
  aiIgnore?: boolean;
  createdAt: string;
}

export interface FeedbackItem {
  id: string;
  projectId: string | null;
  title: string;
  body: string;
  category: 'gameplay' | 'art' | 'audio' | 'ux' | 'performance' | 'other';
  status: 'open' | 'under_review' | 'accepted' | 'converted' | 'declined';
  sortOrder: number;
  author: string;
  convertedTaskId: string | null;
  createdAt: string;
}

export interface RoadmapMilestone {
  id: string;
  projectId: string | null;
  title: string;
  description: string;
  status: 'planned' | 'in_progress' | 'completed' | 'delayed';
  startDate: string | null;
  targetDate: string | null;
  progress: number;
  createdAt: string;
}

export interface LivePresenceMember {
  userId: string;
  displayName: string;
  state: string;
  appName: string | null;
  projectName: string | null;
  sessionStartedAt?: string | null;
  updatedAt: string;
}

export interface TeamMemberProfile {
  userId: string;
  displayName: string;
  email: string;
  gitEmail?: string;
  gitName?: string;
  role: 'owner' | 'admin' | 'member';
  availability: 'available' | 'busy' | 'away' | 'offline';
  weeklyTargetHours: number;
}

export interface GitHubCommitItem {
  sha: string;
  message: string;
  author: string;
  date: string;
  url: string;
}

export interface GitHubPullRequestItem {
  number: number;
  title: string;
  state: string;
  author: string;
  updatedAt: string;
  url: string;
}

export interface GitFileChange {
  path: string;
  status: 'M' | 'A' | 'D' | 'R' | '?' | 'U' | string;
  sizeBytes: number;
  staged: boolean;
}

export interface GitRepoStatus {
  localPath: string;
  branch: string;
  branches: string[];
  remoteUrl: string | null;
  hasRemote: boolean;
  ahead: number;
  behind: number;
  hasConflicts: boolean;
  conflictedFiles: string[];
  changes: GitFileChange[];
}

export interface GitCommitEntry {
  hash: string;
  shortHash: string;
  authorName: string;
  authorEmail: string;
  dateIso: string;
  subject: string;
  body: string;
  isLocalUnpushed: boolean;
  isRemoteIncoming?: boolean;
  filesChanged: number;
  insertions: number;
  deletions: number;
  files: string[];
}

export interface ChatReaction {
  userId: string;
  userName: string;
  emoji: string;
}

export interface ChatReplyTarget {
  id: string;
  authorName: string;
  preview: string;
}

export interface ChatMessage {
  id: string;
  teamId: string;
  userId: string;
  authorName: string;
  body: string;
  editedAt: string | null;
  createdAt: string;
  reactions?: ChatReaction[];
  replyToId?: string | null;
  replyToAuthor?: string | null;
  replyToPreview?: string | null;
}

export interface AppNotification {
  itemId?: string;
  id: string;
  title: string;
  body: string;
  kind: 'bug' | 'feedback' | 'task' | 'chat' | 'github' | 'update';
  section: NavSection;
  createdAt: string;
  read: boolean;
}

export interface OverlayNotificationPayload {
  id: string;
  title: string;
  body: string;
  kind: 'bug' | 'feedback' | 'task' | 'chat' | 'github' | string;
  section: string;
}

export type NavSection =
  | 'tracker'
  | 'dashboard'
  | 'tasks'
  | 'bugs'
  | 'feedback'
  | 'chat'
  | 'github'
  | 'team'
  | 'reports'
  | 'settings';
