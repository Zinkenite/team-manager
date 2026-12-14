import { Modal } from './components/Modal';
import { lazy, Suspense, useSyncExternalStore, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ClipboardPaste, Copy, ExternalLink, Scissors } from 'lucide-react';
import { copyImageToClipboard } from './lib/media';
import { TeamOutbox, chatOrder, mergeRow } from './lib/teamSync';
import { listen } from '@tauri-apps/api/event';
import { Sidebar, type CloudSyncState } from './components/Sidebar';
import { TitleBar } from './components/TitleBar';
import { UpdateBanner } from './components/UpdateBanner';
import { CommandPalette } from './components/CommandPalette';
import { ContextMenu, type ContextMenuState } from './components/ContextMenu';
import { StillWorkingPopup } from './components/StillWorkingPopup';
import { VoiceDictationOverlay } from './components/VoiceDictationOverlay';
import { TrackerView } from './views/TrackerView';
import { DashboardView } from './views/DashboardView';
const TasksView = lazy(() => import('./views/TasksView').then(m => ({ default: m.TasksView })));
const BugsView = lazy(() => import('./views/BugsView').then(m => ({ default: m.BugsView })));
const FeedbackView = lazy(() => import('./views/FeedbackView').then(m => ({ default: m.FeedbackView })));
const ChatView = lazy(() => import('./views/ChatView').then(m => ({ default: m.ChatView })));
const GitHubView = lazy(() => import('./views/GitHubView').then(m => ({ default: m.GitHubView })));
import { TeamView } from './views/TeamView';
const ReportsView = lazy(() => import('./views/ReportsView').then(m => ({ default: m.ReportsView })));
const SettingsView = lazy(() => import('./views/SettingsView').then(m => ({ default: m.SettingsView })));
import { api, isTauriRuntime } from './lib/tauri';
import {
  isAssignedToMeOrAll,
  isMentionedInMessage,
  playNotificationSound,
  sendDesktopNotification,
} from './lib/notifications';
import { checkForAppUpdate, installAppUpdate, type UpdateInfo } from './lib/updater';
import {
  toLivePresenceMember, toTaskBoard, toStudioTask, toBugReport, toFeedbackItem,
  toChatMessage, toTeamTimeEntry,
  DEFAULT_BOARD_COLUMNS,
  ensureSupabaseSession,
  fetchCloudBoards,
  fetchCloudBugs,
  fetchCloudChatMessages,
  fetchCloudFeedback,
  fetchCloudProjects,
  fetchCloudTasks,
  fetchCloudTimeEntries,
  fetchTeamPresence,
  fetchTeamRoster,
  fetchUserPrimaryProject,
  fetchUserProjects,
  getSupabaseClient,
  resolveSupabaseConfig,
  toggleCloudChatReaction,
  updateCloudProfile,
} from './lib/supabase';
import type {
  ActivityLogEntry,
  AppNotification,
  AppSettings,
  ApprovedProject,
  BlenderBridgeStatus,
  BugReport,
  ChatMessage,
  ChatReplyTarget,
  FeedbackItem,
  GitCommitEntry,
  GitRepoStatus,
  LivePresenceMember,
  NavSection,
  StudioTask,
  TaskBoard,
  TeamMemberProfile,
  TeamTimeEntry,
  TimeSession,
  TrackerStatus,
  UserProjectMembership,
} from './types';

async function commitMessageId(teamId: string, hash: string): Promise<string> {
  const bytes = new TextEncoder().encode(`commit:${teamId}:${hash}`);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  digest[6] = (digest[6] & 0x0f) | 0x40;
  digest[8] = (digest[8] & 0x3f) | 0x80;
  const hex = Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

const DEFAULT_STATUS: TrackerStatus = {
  state: 'inactive',
  isPaused: false,
  idleSeconds: 0,
  idleThresholdSeconds: 300,
  activeApp: null,
  activeProjectId: null,
  activeProjectName: null,
  activeProjectColor: null,
  activeRepoIdentity: null,
  activeSessionId: null,
  activeSessionSeconds: 0,
  statusReason: 'Standing by — work in Godot, Blender, or edit files in a linked repo to track',
  blenderConnectedInstances: 0,
  watchedReposCount: 0,
  unsyncedCount: 0,
  lastSyncAt: null,
  syncError: null,
};

const DEFAULT_SETTINGS: AppSettings = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  userId: null,
  userEmail: null,
  userDisplayName: null,
  teamId: null,
  teamName: null,
  accessToken: null,
  refreshToken: null,
  githubRepo: '',
  weeklyTargetHours: 20,
  autostartEnabled: false,
  trackingPaused: false,
};

const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'file',
  'color',
  'range',
  'date',
  'datetime-local',
  'month',
  'time',
  'week',
  'button',
  'submit',
  'reset',
  'hidden',
  'image',
]);

function replaceEditableText(
  el: HTMLInputElement | HTMLTextAreaElement,
  start: number,
  end: number,
  text: string
) {
  const current = el.value ?? '';
  const safeStart = Math.max(0, Math.min(start, current.length));
  const safeEnd = Math.max(safeStart, Math.min(end, current.length));
  const nextValue = current.slice(0, safeStart) + text + current.slice(safeEnd);
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) {
    setter.call(el, nextValue);
  } else {
    el.value = nextValue;
  }
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.focus();
  const nextCursor = safeStart + text.length;
  try {
    el.setSelectionRange(nextCursor, nextCursor);
  } catch {
    // Ignore selection errors on unsupported input types
  }
}

export function App() {
  const [section, setSection] = useState<NavSection>('dashboard');
  const sectionRef = useRef<NavSection>('dashboard');
  sectionRef.current = section;

  const [bootLoaded, setBootLoaded] = useState(false);
  const [status, setStatus] = useState<TrackerStatus>(DEFAULT_STATUS);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  settingsRef.current = settings;

  const [projects, setProjects] = useState<ApprovedProject[]>([]);
  const [userProjects, setUserProjects] = useState<UserProjectMembership[]>([]);
  const [forcedProjectMode, setForcedProjectMode] = useState<'create' | 'join' | null>(null);

  const [sessions, setSessions] = useState<TimeSession[]>([]);
  const [activityLog, setActivityLog] = useState<ActivityLogEntry[]>([]);
  const [blenderStatus, setBlenderStatus] = useState<BlenderBridgeStatus | null>(null);
  const [boards, setBoards] = useState<TaskBoard[]>([]);
  const boardsRef = useRef<TaskBoard[]>([]);
  boardsRef.current = boards;

  const [tasks, setTasks] = useState<StudioTask[]>([]);
  const tasksMapRef = useRef<Map<string, StudioTask>>(new Map());
  useEffect(() => {
    tasksMapRef.current = new Map(tasks.map((t) => [t.id, t]));
  }, [tasks]);

  const [bugs, setBugs] = useState<BugReport[]>([]);
  const bugsRef = useRef<BugReport[]>([]);
  bugsRef.current = bugs;
  const [unreadBugCommentIds, setUnreadBugCommentIds] = useState<Set<string>>(() => new Set());
  const activeBugIdRef = useRef<string | null>(null);
  const [unreadTaskCommentIds, setUnreadTaskCommentIds] = useState<Set<string>>(() => new Set());
  const activeTaskIdRef = useRef<string | null>(null);
  const [hasUnreadTasks, setHasUnreadTasks] = useState(false);
  const [hasUnreadFeedback, setHasUnreadFeedback] = useState(false);
  const hydratedNotifScopeRef = useRef<string>('');
  const [feedback, setFeedback] = useState<FeedbackItem[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const chatMessagesRef = useRef<ChatMessage[]>([]);
  chatMessagesRef.current = chatMessages;
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const recentLocalMutationsRef = useRef<Map<string, number>>(new Map());

  const [livePresence, setLivePresence] = useState<LivePresenceMember[]>([]);
  const [roster, setRoster] = useState<TeamMemberProfile[]>([]);
  const [cloudTimeEntries, setCloudTimeEntries] = useState<TeamTimeEntry[]>([]);
  const [cloudSyncState, setCloudSyncState] = useState<CloudSyncState>('offline');
  const cloudSyncStateRef = useRef<CloudSyncState>('offline');
  cloudSyncStateRef.current = cloudSyncState;

  // GitHub / Local Git state shared across GitHub tab, Dashboard, Reports, and Live Tracker
  const [selectedRepoUrl, setSelectedRepoUrl] = useState<string | null>(null);
  const [repoLocalPath, setRepoLocalPath] = useState<string | null>(null);
  const [gitStatus, setGitStatus] = useState<GitRepoStatus | null>(null);
  const [gitCommits, setGitCommits] = useState<GitCommitEntry[]>([]);
  const [gitLoading, setGitLoading] = useState(false);
  const [gitError, setGitError] = useState<string | null>(null);
  const [lastGitSyncAt, setLastGitSyncAt] = useState<string | null>(null);
  const lastKnownBehindRef = useRef<number | null>(null);
  const seenCommitHashesRef = useRef<Set<string> | null>(null);
  const gitFetchInFlightRef = useRef(false);

  // UX polish: Command Palette, Context Menu, Toast notifications, Auto-Updater, and Live Manual Session
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const installInFlight = useRef(false);
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);

  // Live Manual Session with 10-minute (600s) "Still working?" check-in popup
  const MANUAL_CHECKIN_INTERVAL_SECS = 600;
  const manualActive = status.activeApp === 'manual';
  const manualElapsedSeconds = manualActive ? status.activeSessionSeconds : 0;
  const manualSecondsSinceCheckIn = status.manualCheckIn ?? 0;
  const stillWorkingOpen = manualActive && manualSecondsSinceCheckIn >= MANUAL_CHECKIN_INTERVAL_SECS;

  const showToast = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  const markLocalMutation = useCallback((id: string) => {
    const now = Date.now();
    recentLocalMutationsRef.current.set(id, now);
    // Prune entries older than 15s
    for (const [k, ts] of recentLocalMutationsRef.current.entries()) {
      if (now - ts > 15000) recentLocalMutationsRef.current.delete(k);
    }
  }, []);

  const isRecentLocalMutation = useCallback((id: string) => {
    const ts = recentLocalMutationsRef.current.get(id);
    return Boolean(ts && Date.now() - ts < 10000);
  }, []);

  const isDoneStatus = useCallback((statusId: string, boardId: string | null) => {
    const clean = (statusId || '').trim().toLowerCase();
    if (clean === 'done') return true;
    const b = boardsRef.current.find((x) => x.id === boardId) ?? boardsRef.current[0];
    const col = b?.columns.find((c) => c.id === statusId);
    return Boolean(col && /\b(done|complete|completed)\b/i.test(col.title));
  }, []);

  const dispatchNotification = useCallback(
    (title: string, body: string, kind: AppNotification['kind'], targetSection: NavSection, itemId?: string) => {
      const notif: AppNotification = {
        id: crypto.randomUUID(),
        title,
        body,
        kind,
        section: targetSection, itemId,
        createdAt: new Date().toISOString(),
        read: false,
      };
      setNotifications((prev) => [notif, ...prev].slice(0, 50));
      void sendDesktopNotification(title, body, kind, targetSection,itemId);
    },
    []
  );

  const clearBugNotifications = useCallback((bugId: string) => {
    setUnreadBugCommentIds((prev) => {
      if (!prev.has(bugId)) return prev;
      const next = new Set(prev);
      next.delete(bugId);
      return next;
    });
    setNotifications((prev) => {
      if (!prev.some((n) => n.kind === 'bug' && n.itemId === bugId && !n.read)) return prev;
      return prev.map((n) => (n.kind === 'bug' && n.itemId === bugId ? { ...n, read: true } : n));
    });
  }, []);

  // Clear section unread badges whenever user opens Chat, To-Do, or Feedback
  useEffect(() => {
    if (section === 'chat') {
      setUnreadChatCount(0);
    } else if (section === 'tasks') {
      setHasUnreadTasks(false);
    } else if (section === 'feedback') {
      setHasUnreadFeedback(false);
    }
  }, [section]);

  useEffect(() => {
    const scope = settings.userId && settings.teamId ? `${settings.userId}:${settings.teamId}` : '';
    if (!scope || hydratedNotifScopeRef.current !== scope) return;
    try {
      localStorage.setItem(
        `hacktrack:notifs:${scope}`,
        JSON.stringify({
          notifications: notifications.slice(0, 50),
          unreadChatCount,
          unreadBugCommentIds: Array.from(unreadBugCommentIds),
          unreadTaskCommentIds: Array.from(unreadTaskCommentIds),
          hasUnreadTasks,
          hasUnreadFeedback,
        })
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [
    notifications,
    unreadChatCount,
    unreadBugCommentIds,
    unreadTaskCommentIds,
    hasUnreadTasks,
    hasUnreadFeedback,
    settings.userId,
    settings.teamId,
  ]);

  // Listen to navigation requests triggered by clicking the floating desktop overlay
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    listen<string>('app:navigate', (ev) => {
      const [route, item] = ev.payload.split('#');
      setFocusItem(item ?? null);
      const target = route as NavSection;
      if (target) {
        setNotifications((prev) =>
          prev.map((n) =>
            !n.read && n.section === target && (!item || n.itemId === item)
              ? { ...n, read: true }
              : n
          )
        );
        setForcedProjectMode(null);
        setSection(target);
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const sb = resolveSupabaseConfig(settings.supabaseUrl, settings.supabaseAnonKey);
  const isTeamCloudActive = Boolean(sb.url && sb.anonKey && settings.userId && settings.teamId);

  const loadLocal = useCallback(async () => {
    if (!isTauriRuntime()) {
      setBootLoaded(true);
      return;
    }
    try {
      const [st, cfg, projs, sess, log, bl] = await Promise.all([
        api.getTrackerStatus(),
        api.getAppSettings(),
        api.listProjects(),
        api.listSessions(250),
        api.listActivityLog(50),
        api.getBlenderBridgeStatus(),
      ]);
      setStatus(st);
      setSettings(cfg);
      setProjects(projs);
      setSessions(sess);
      setActivityLog(log);
      setBlenderStatus(bl);

      // If user is signed in, restore Supabase JS auth session from SQLite BEFORE any cloud queries!
      if (cfg.userId) {
        const resolved = resolveSupabaseConfig(cfg.supabaseUrl, cfg.supabaseAnonKey);
        const sessionRes = await ensureSupabaseSession(
          resolved.url,
          resolved.anonKey,
          cfg.accessToken,
          cfg.refreshToken,
          cfg.userId
        );

        if (!sessionRes.ok) {
          setCloudSyncState('auth_expired');
        } else {
          // Persist any refreshed tokens back to SQLite so Rust & JS stay in lockstep
          if (
            sessionRes.accessToken &&
            (sessionRes.accessToken !== cfg.accessToken ||
              (sessionRes.refreshToken && sessionRes.refreshToken !== cfg.refreshToken))
          ) {
            await api
              .saveAuthSession({
                userId: cfg.userId,
                email: cfg.userEmail ?? '',
                displayName: cfg.userDisplayName ?? 'Developer',
                accessToken: sessionRes.accessToken,
                refreshToken: sessionRes.refreshToken ?? cfg.refreshToken ?? null,
                teamId: cfg.teamId,
                teamName: cfg.teamName,
              })
              .catch(() => {});
            setSettings(await api.getAppSettings());
          }

          const allUserProjs = await fetchUserProjects(resolved.url, resolved.anonKey, cfg.userId);
          setUserProjects(allUserProjs);

          if (!cfg.teamId) {
            const found = await fetchUserPrimaryProject(resolved.url, resolved.anonKey, cfg.userId);
            if (found) {
              await api.saveAuthSession({
                userId: cfg.userId,
                email: cfg.userEmail ?? '',
                displayName: cfg.userDisplayName ?? 'Developer',
                accessToken: sessionRes.accessToken || found.accessToken || cfg.accessToken || '',
                refreshToken: sessionRes.refreshToken || found.refreshToken || cfg.refreshToken || null,
                teamId: found.teamId,
                teamName: found.teamName,
              });
              setSettings(await api.getAppSettings());
            }
          }
        }
      }
    } finally {
      setBootLoaded(true);
    }
  }, []);

  const restoredTeam = useRef('');
  const refreshId = useRef(0);
  const versions = useRef<Record<string, number>>({});
  const touch = useCallback((table: string) => {
    versions.current[table] = (versions.current[table] ?? 0) + 1;
  }, []);
  const outbox = useMemo(() => new TeamOutbox(
    sb.url, sb.anonKey, settings.userId ?? '', settings.teamId ?? '', showToast, touch
  ), [sb.url, sb.anonKey, settings.userId, settings.teamId, showToast, touch]);
  const queueVersion = useSyncExternalStore(outbox.subscribe, outbox.snapshot);
  const [reviewSync, setReviewSync] = useState(false);
  const [slowQueue, setSlowQueue] = useState(false);
  const waiting = outbox.pending > 0;
  useEffect(() => {
    setSlowQueue(false);
    if (!waiting) return;
    const timer = setTimeout(() => setSlowQueue(true), 800);
    return () => clearTimeout(timer);
  }, [waiting, outbox]);
  useEffect(() => { if (!outbox.failures.length) setReviewSync(false); }, [outbox, queueVersion]);
  const [focusItem, setFocusItem] = useState<string | null>(null);
  useEffect(() => { setFocusItem(null); }, [outbox]);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const chatDepth = useRef(200);
  const [reconnect, setReconnect] = useState(0);

  useEffect(() => {
    refreshId.current++;
    chatDepth.current = 200;
    setHasOlder(false);
    setLoadingOlder(false);
    setChatMessages(outbox.overlay('chat_messages', []).sort(chatOrder));
    setBoards(outbox.overlay('boards', []));
    setTasks(outbox.overlay('tasks', []));
    setBugs(outbox.overlay('bugs', []));
    setFeedback(outbox.overlay('feedback_items', []));
    setCloudTimeEntries([]);
    setSessions([]);
    setProjects([]);
    setLivePresence([]);
    setRoster([]);
    const scope = settings.userId && settings.teamId ? `${settings.userId}:${settings.teamId}` : '';
    if (scope) {
      try {
        const raw = localStorage.getItem(`hacktrack:notifs:${scope}`);
        if (raw) {
          const parsed = JSON.parse(raw) as {
            notifications?: AppNotification[];
            unreadChatCount?: number;
            unreadBugCommentIds?: string[];
            unreadTaskCommentIds?: string[];
            hasUnreadTasks?: boolean;
            hasUnreadFeedback?: boolean;
          };
          setNotifications(Array.isArray(parsed.notifications) ? parsed.notifications : []);
          setUnreadChatCount(Number(parsed.unreadChatCount) || 0);
          setUnreadBugCommentIds(
            new Set(Array.isArray(parsed.unreadBugCommentIds) ? parsed.unreadBugCommentIds : [])
          );
          setUnreadTaskCommentIds(
            new Set(Array.isArray(parsed.unreadTaskCommentIds) ? parsed.unreadTaskCommentIds : [])
          );
          setHasUnreadTasks(Boolean(parsed.hasUnreadTasks));
          setHasUnreadFeedback(Boolean(parsed.hasUnreadFeedback));
        } else {
          setNotifications([]);
          setUnreadChatCount(0);
          setUnreadBugCommentIds(new Set());
          setUnreadTaskCommentIds(new Set());
          setHasUnreadTasks(false);
          setHasUnreadFeedback(false);
        }
      } catch {
        setNotifications([]);
        setUnreadChatCount(0);
        setUnreadBugCommentIds(new Set());
        setUnreadTaskCommentIds(new Set());
        setHasUnreadTasks(false);
        setHasUnreadFeedback(false);
      }
      hydratedNotifScopeRef.current = scope;
    } else {
      hydratedNotifScopeRef.current = '';
      setNotifications([]);
      setUnreadChatCount(0);
      setUnreadBugCommentIds(new Set());
      setUnreadTaskCommentIds(new Set());
      setHasUnreadTasks(false);
      setHasUnreadFeedback(false);
    }
    if (isTauriRuntime()) {
      let disposed = false;
      void api.listSessions(250).then(rows => { if (!disposed) setSessions(rows); });
      void api.listProjects().then(rows => { if (!disposed) setProjects(rows); });
      return () => { disposed = true; };
    }
  }, [outbox]);

  const loadOlder = async () => {
    const { userId, teamId } = settings;
    if (!teamId || loadingOlder || !chatMessages.length) return;
    const current = () => settingsRef.current.teamId === teamId && settingsRef.current.userId === userId;
    setLoadingOlder(true);
    try {
      const older = await fetchCloudChatMessages(sb.url, sb.anonKey, teamId, 200, chatMessages[0]);
      if (!current()) return;
      chatDepth.current += older.length;
      touch('chat_messages');
      setHasOlder(older.length === 200);
      setChatMessages(rows => {
        const merged = new Map([...older, ...rows].map(row => [row.id, row]));
        return outbox.overlay('chat_messages', Array.from(merged.values())).sort(chatOrder);
      });
    } catch {
      if (current()) showToast('Could not load earlier messages. Try again.');
    } finally {
      if (current()) setLoadingOlder(false);
    }
  };

  const syncFromTeamCloud = useCallback(async (cfg?: AppSettings) => {
    const { teamId, userId } = cfg ?? settingsRef.current;
    if (!userId || !teamId || teamId !== settings.teamId || userId !== settings.userId) return;
    const request = ++refreshId.current;
    const current = () => request === refreshId.current &&
      teamId === settingsRef.current.teamId && userId === settingsRef.current.userId;
    const { url, anonKey } = sb;
    const refresh = async <T,>(table: string, read: () => Promise<T>, apply: (data: T) => void | Promise<void>) => {
      // If an event or local write raced a snapshot, never replace it with an older response.
      for (let attempt = 0; attempt < 2; attempt++) {
        const before = versions.current[table];
        const rows = await read();
        if (!current()) return;
        if (before === versions.current[table]) {
          await apply(rows);
          return;
        }
      }
      throw new Error(`Changes arrived during ${table} refresh. Retrying shortly.`);
    };
    try {
      const session = await getSupabaseClient(url, anonKey)?.auth.getSession();
      if (!current()) return;
      if (session?.data.session?.user.id !== userId) {
        setCloudSyncState('auth_expired');
        return false;
      }
      const memberships = await fetchUserProjects(url, anonKey, userId);
      if (!current()) return;
      setUserProjects(memberships);
      if (!memberships.some(p => p.teamId === teamId)) {
        const next = memberships[0];
        const curr = settingsRef.current;
        await api.saveAuthSession({
          userId, email: curr.userEmail ?? '', displayName: curr.userDisplayName ?? 'Developer',
          accessToken: curr.accessToken ?? '', refreshToken: curr.refreshToken,
          teamId: next?.teamId ?? null, teamName: next?.teamName ?? null,
        });
        const updated = await api.getAppSettings();
        if (current()) setSettings(updated);
        return;
      }

      await Promise.all([
        refresh('live_presence', () => fetchTeamPresence(url, anonKey, teamId), setLivePresence),
        refresh('team_members', () => fetchTeamRoster(url, anonKey, teamId), setRoster),
        refresh('boards', () => fetchCloudBoards(url, anonKey, teamId),
          rows => setBoards(outbox.overlay('boards', rows))),
        refresh('tasks', () => fetchCloudTasks(url, anonKey, teamId),
          rows => setTasks(outbox.overlay('tasks', rows))),
        refresh('bugs', () => fetchCloudBugs(url, anonKey, teamId),
          rows => setBugs(outbox.overlay('bugs', rows))),
        refresh('feedback_items', () => fetchCloudFeedback(url, anonKey, teamId),
          rows => setFeedback(outbox.overlay('feedback_items', rows))),
        refresh('time_entries', () => fetchCloudTimeEntries(url, anonKey, teamId), async rows => {
          setCloudTimeEntries(rows);
          const scope = userId + ':' + teamId;
          if (!isTauriRuntime() || restoredTeam.current === scope) return;
          const ids = rows.filter(row => row.userId === userId).map(row => row.id);
          const count = await api.reconcileSessionOwners(userId, teamId, ids);
          if (!current()) return;
          restoredTeam.current = scope;
          if (count) {
            const local = await api.listSessions(250);
            if (current()) setSessions(local);
          }
        }),
        refresh('chat_messages', () => fetchCloudChatMessages(url, anonKey, teamId, chatDepth.current), rows => {
          setHasOlder(rows.length === chatDepth.current);
          setChatMessages(outbox.overlay('chat_messages', rows).sort(chatOrder));
        }),
        refresh('projects', () => fetchCloudProjects(url, anonKey, teamId), async rows => {
          if (outbox.hasProjectWrites()) return;
          if (isTauriRuntime()) await api.syncCloudProjectsToLocal(rows, teamId);
          if (current()) setProjects(rows);
        }),
      ]);
      return current();
    } catch (error) {
      if (current()) {
        console.warn('Workspace refresh failed, retaining local data', error);
        setCloudSyncState('polling');
      }
      return false;
    }
  }, [sb.url, sb.anonKey, settings.teamId, settings.userId, outbox]);

  useEffect(() => {
    void loadLocal().catch(error => console.warn('Workspace startup failed', error));
  }, [loadLocal]);

  // Keep Rust SQLite JWT tokens fresh whenever Supabase auto-refreshes the session (fixes 1h expiry bug!)
  useEffect(() => {
    if (!isTauriRuntime() || !sb.url || !sb.anonKey) return;
    const client = getSupabaseClient(sb.url, sb.anonKey);
    if (!client) return;

    const persistFreshTokens = async (accessToken?: string, refreshToken?: string) => {
      const curr = settingsRef.current;
      if (!curr.userId || !accessToken) return;
      if (curr.accessToken === accessToken && (!refreshToken || curr.refreshToken === refreshToken)) {
        return;
      }
      await api.updateAuthTokens(curr.userId, accessToken, refreshToken).catch(() => {});
      if (settingsRef.current.userId !== curr.userId) return;
      setSettings((prev) => ({
        ...prev,
        accessToken,
        refreshToken: refreshToken ?? prev.refreshToken,
      }));
    };

    const { data: sub } = client.auth.onAuthStateChange((_event, sess) => {
      if (sess?.access_token && sess.user.id === settingsRef.current.userId) {
        client.realtime.setAuth(sess.access_token);
        void persistFreshTokens(sess.access_token, sess.refresh_token);
      }
    });

    // Listen for Rust background sync token rotations so supabase-js never reuses a rotated refresh token!
    let unlistenRustTokens: (() => void) | undefined;
    listen<{ userId: string; accessToken?: string; refreshToken?: string | null }>('auth:tokens-refreshed', (ev) => {
      const { accessToken, refreshToken } = ev.payload ?? {};
      if (ev.payload.userId === settingsRef.current.userId && accessToken && refreshToken) {
        client.realtime.setAuth(accessToken);
        void client.auth
          .setSession({ access_token: accessToken, refresh_token: refreshToken })
          .catch(() => {});
        setSettings((prev) => ({
          ...prev,
          accessToken,
          refreshToken,
        }));
      }
    }).then((fn) => {
      unlistenRustTokens = fn;
    });

    return () => {
      sub.subscription.unsubscribe();
      if (unlistenRustTokens) unlistenRustTokens();
    };
  }, [sb.url, sb.anonKey, settings.userId]);

  // Auto-detect local Git identity (email/name) and sync to Supabase profile once signed in
  useEffect(() => {
    if (!isTauriRuntime() || !settings.userId || !sb.url || !sb.anonKey) return;
    api
      .getLocalGitIdentity()
      .then((gitId) => {
        if (gitId.email || gitId.name) {
          void updateCloudProfile(sb.url, sb.anonKey, settings.userId!, {
            gitEmail: gitId.email ?? undefined,
            gitName: gitId.name ?? undefined,
          });
        }
      })
      .catch(() => {});
  }, [settings.userId, sb.url, sb.anonKey]);

  // Global keyboard shortcuts: Ctrl+K (palette), Ctrl+1..7 (Studio tabs), N (focus quick-add)
  useEffect(() => {
    const tabMap: Record<string, NavSection> = {
      '1': 'dashboard',
      '2': 'chat',
      '3': 'tasks',
      '4': 'bugs',
      '5': 'feedback',
      '6': 'github',
      '7': 'reports',
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && tabMap[e.key]) {
        e.preventDefault();
        setSection(tabMap[e.key]);
        return;
      }
      if (
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        e.key.toLowerCase() === 'n' &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement) &&
        !(e.target as HTMLElement | null)?.isContentEditable
      ) {
        const quickEl = document.querySelector<HTMLElement>('[data-quick-add="true"]');
        if (quickEl) {
          e.preventDefault();
          quickEl.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Automatic update install on launch + periodic background check every 10 minutes
  const notifiedUpdateVersionRef = useRef<string | null>(null);
  const startupAutoUpdateAttemptedRef = useRef(false);

  const installFoundUpdate = useCallback(
    async (update: UpdateInfo) => {
      if (installInFlight.current) return;
      installInFlight.current = true;
      setUpdateDismissed(false);
      setInstallingUpdate(true);
      try {
        await installAppUpdate(update.raw, setUpdateProgress);
      } catch (err) {
        installInFlight.current = false;
        setInstallingUpdate(false);
        setUpdateProgress(null);
        showToast(`Update failed: ${String(err)}`);
      }
    },
    [showToast]
  );

  const runUpdateCheck = useCallback(
    async (manual = false, autoInstall = false) => {
      if (installInFlight.current) return;
      setCheckingUpdate(true);
      try {
        const found = await checkForAppUpdate();
        if (found) {
          setAvailableUpdate(found);
          setUpdateDismissed(false);
          if (autoInstall && !startupAutoUpdateAttemptedRef.current) {
            startupAutoUpdateAttemptedRef.current = true;
            showToast(`Installing HackTrack v${found.version}...`);
            void installFoundUpdate(found);
          } else {
            if (notifiedUpdateVersionRef.current !== found.version) {
              notifiedUpdateVersionRef.current = found.version;
              dispatchNotification(
                `HackTrack v${found.version} Available`,
                found.body?.trim()
                  ? found.body.trim()
                  : 'A new update is ready — click to open Settings and install.',
                'update',
                'settings'
              );
            }
            if (manual) showToast(`Update v${found.version} available!`);
          }
        } else if (manual) {
          showToast('You are on the latest version of HackTrack.');
        }
      } catch (error) {
        if (manual) showToast('Could not check for updates. Check your connection and retry. ' + String(error));
      } finally {
        setCheckingUpdate(false);
      }
    },
    [showToast, dispatchNotification, installFoundUpdate]
  );

  useEffect(() => {
    const t = setTimeout(() => void runUpdateCheck(false, true), 2500);
    const interval = setInterval(() => void runUpdateCheck(false, false), 10 * 60 * 1000);
    return () => {
      clearTimeout(t);
      clearInterval(interval);
    };
  }, [runUpdateCheck]);

  const handleInstallUpdate = async () => {
    if (availableUpdate) {
      await installFoundUpdate(availableUpdate);
    }
  };

  // Listen to live 1s Rust background tracker events
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    let lastSessionId: string | null = null;
    let disposed = false;

    api.onTrackerStatus((next) => {
      if (disposed) return;
      setStatus(next);
      if (next.activeSessionId !== lastSessionId) {
        lastSessionId = next.activeSessionId;
        const { userId, teamId } = settingsRef.current;
        api.listSessions(250).then(rows => {
          if (userId === settingsRef.current.userId && teamId === settingsRef.current.teamId) {
            setSessions(rows);
          }
        }).catch(() => {});
        api.listActivityLog(50).then(setActivityLog).catch(() => {});
      }
    }).then((fn) => {
      if (disposed) fn(); else unlisten = fn;
    });

    return () => {
      disposed = true;
      if (unlisten) unlisten();
    };
  }, []);

  // Reconcile on subscription, reconnect and wake. Apply individual rows between snapshots.
  useEffect(() => {
    if (!isTeamCloudActive || !settings.teamId || !settings.userId) {
      setCloudSyncState('offline');
      return;
    }

    const teamId = settings.teamId;
    const userId = settings.userId;
    const client = getSupabaseClient(sb.url, sb.anonKey);
    if (!client) return;

    let cancelled = false;
    let channel: ReturnType<typeof client.channel> | null = null;
    let lastRefresh = 0;
    let subscribed = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const current = () => !cancelled && settingsRef.current.teamId === teamId &&
      settingsRef.current.userId === userId;
    const refresh = () => {
      if (!current()) return;
      lastRefresh = Date.now();
      void syncFromTeamCloud().then(ok => {
        if (ok && current() && subscribed) setCloudSyncState('live');
      });
    };
    const retryConnection = () => {
      if (retry || !current()) return;
      retry = setTimeout(() => setReconnect(n => n + 1), 15000);
    };

    setCloudSyncState('connecting');
    let refreshing = false;
    let degradedDelay = 6000;
    const poll = async () => {
      if (!current() || refreshing) return;
      if (cloudSyncStateRef.current === 'auth_expired') {
        retryConnection();
        return;
      }
      const live = subscribed && cloudSyncStateRef.current === 'live';
      if (Date.now() - lastRefresh < (live ? 240000 : degradedDelay)) return;
      refreshing = true;
      lastRefresh = Date.now();
      try {
        const ok = await syncFromTeamCloud();
        degradedDelay = ok ? 6000 : Math.min(60000,degradedDelay*2);
        if (ok && current() && subscribed) setCloudSyncState('live');
      } finally {
        refreshing = false;
      }
    };

    void (async () => {
      const authRes = await ensureSupabaseSession(
        sb.url,
        sb.anonKey,
        settingsRef.current.accessToken,
        settingsRef.current.refreshToken,
        userId
      );
      if (cancelled) return;
      if (!authRes.ok || !authRes.accessToken) {
        setCloudSyncState('auth_expired');
        retryConnection();
        return;
      }

      // Authenticate Realtime socket BEFORE subscribing so Postgres RLS never drops events!
      await client.realtime.setAuth(authRes.accessToken);
      if (!current()) return;
      outbox.start();
      void api.updateAuthTokens(userId, authRes.accessToken, authRes.refreshToken).catch(() => {});

      const teamFilter = `team_id=eq.${teamId}`;
      channel = client
        .channel(`hacktrack-team-${teamId}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'live_presence', filter: teamFilter },
          (payload) => {
            if (!current()) return;
            const source = payload.eventType === 'DELETE' ? payload.old : payload.new;
            if (source.team_id && source.team_id !== teamId) return;
            const id = String(source.user_id ?? '');
            if (!id) return;
            touch('live_presence');
            const value = payload.eventType === 'DELETE' ? undefined : toLivePresenceMember(source);
            setLivePresence(prev => {
              const next = prev.filter(member => member.userId !== id);
              return value ? [value, ...next] : next;
            });
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'boards', filter: teamFilter },
          (payload) => {
            if (!current()) return;
            const source = payload.eventType === 'DELETE' ? payload.old : payload.new;
            if (source.team_id && source.team_id !== teamId) return;
            const id = String(source.id ?? '');
            if (!id) return;
            touch('boards');
            const value = payload.eventType === 'DELETE' ? undefined : toTaskBoard(source);
            setBoards(prev => outbox.overlay('boards', mergeRow(prev, id, value)).sort((a, b) => a.sortOrder - b.sortOrder));
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'tasks', filter: teamFilter },
          (payload) => {
            if (!current()) return;
            const row = payload.new as Record<string, unknown> | null;
            const rowId = row?.id ? String(row.id) : '';
            const myName = settingsRef.current.userDisplayName || '';
            if (row && rowId && !isRecentLocalMutation(rowId)) {
              const title = String(row.title ?? 'Untitled task');
              const assignee = String(row.assignee_name ?? 'All');
              const newStatus = String(row.status ?? '');
              const boardId = row.board_id ? String(row.board_id) : null;

              if (payload.eventType === 'INSERT') {
                if (typeof setHasUnreadTasks !== 'undefined' && sectionRef.current !== 'tasks') {
                  setHasUnreadTasks(true);
                }
                if (isAssignedToMeOrAll(assignee, myName)) {
                  dispatchNotification(
                    'New Task Assigned',
                    `${title} (${assignee})`,
                    'task',
                    'tasks', rowId
                  );
                }
              } else if (payload.eventType === 'UPDATE') {
                const prev = tasksMapRef.current.get(rowId);
                if (
                  prev &&
                  !isDoneStatus(prev.status, prev.boardId) &&
                  isDoneStatus(newStatus, boardId)
                ) {
                  dispatchNotification(
                    'Task Completed',
                    `"${title}" was moved to Done`,
                    'task',
                    'tasks', rowId
                  );
                }
                if (
                  typeof setUnreadTaskCommentIds !== 'undefined' &&
                  typeof activeTaskIdRef !== 'undefined'
                ) {
                  const nextTask = toStudioTask(row);
                  const prevIds = new Set((prev?.comments ?? []).map((c) => c.id));
                  const myClean = myName.trim().toLowerCase();
                  const newComments = (nextTask.comments ?? []).filter(
                    (c) =>
                      !c.isAttachment &&
                      !prevIds.has(c.id) &&
                      (!myClean || c.author.trim().toLowerCase() !== myClean)
                  );
                  if (newComments.length > 0) {
                    if (!(sectionRef.current === 'tasks' && activeTaskIdRef.current === rowId)) {
                      setUnreadTaskCommentIds((prevSet) => {
                        if (prevSet.has(rowId)) return prevSet;
                        const next = new Set(prevSet);
                        next.add(rowId);
                        return next;
                      });
                    }
                    const latest = newComments[newComments.length - 1];
                    const preview =
                      latest.body?.trim() || (latest.imageUrl ? '[Screenshot]' : 'New comment');
                    dispatchNotification(
                      `${latest.author} commented on a task`,
                      `${nextTask.title}: ${preview}`,
                      'task',
                      'tasks',
                      rowId
                    );
                  }
                }
              }
            }
            const source = payload.eventType === 'DELETE' ? payload.old : payload.new;
            if (source.team_id && source.team_id !== teamId) return;
            const id = String(source.id ?? '');
            if (!id) return;
            touch('tasks');
            const value = payload.eventType === 'DELETE' ? undefined : toStudioTask(source);
            setTasks(prev => outbox.overlay('tasks', mergeRow(prev, id, value)));
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'bugs', filter: teamFilter },
          (payload) => {
            if (!current()) return;
            const row = payload.new as Record<string, unknown> | null;
            const rowId = row?.id ? String(row.id) : '';
            const myName = settingsRef.current.userDisplayName || '';
              if (payload.eventType === 'INSERT' && row && rowId && !isRecentLocalMutation(rowId)) {
                const assignee = String(row.assignee_name ?? 'All');
                if (isAssignedToMeOrAll(assignee, myName)) {
                  const sev = String(row.severity ?? 'bug').toUpperCase();
                  dispatchNotification(
                    'New Bug Assigned',
                    `[${sev}] ${String(row.title ?? 'Bug report')}`,
                    'bug',
                    'bugs', rowId
                  );
                }
              } else if (
                payload.eventType === 'UPDATE' &&
                row &&
                rowId &&
                typeof bugsRef !== 'undefined' &&
                typeof setUnreadBugCommentIds !== 'undefined' &&
                !isRecentLocalMutation(rowId)
              ) {
                const prevBug = bugsRef.current.find((b) => b.id === rowId);
                const nextBug = toBugReport(row);
                if (nextBug.status === 'fixed' || nextBug.status === 'closed') {
                  if (typeof clearBugNotifications !== 'undefined') {
                    clearBugNotifications(rowId);
                  }
                } else {
                  const prevIds = new Set(
                    (prevBug?.comments ?? []).filter((c) => !c.isAttachment).map((c) => c.id)
                  );
                  const myClean = myName.trim().toLowerCase();
                  const newComments = nextBug.comments.filter(
                    (c) =>
                      !c.isAttachment &&
                      !prevIds.has(c.id) &&
                      (!myClean || c.author.trim().toLowerCase() !== myClean)
                  );
                  if (newComments.length > 0) {
                    if (!(sectionRef.current === 'bugs' && activeBugIdRef.current === rowId)) {
                      setUnreadBugCommentIds((prev) => {
                        if (prev.has(rowId)) return prev;
                        const next = new Set(prev);
                        next.add(rowId);
                        return next;
                      });
                    }
                    const latest = newComments[newComments.length - 1];
                    const preview =
                      latest.body?.trim() || (latest.imageUrl ? '[Screenshot]' : 'New comment');
                    dispatchNotification(
                      `${latest.author} commented on a bug`,
                      `${nextBug.title}: ${preview}`,
                      'bug',
                      'bugs',
                      rowId
                    );
                  }
                }
              }
            const source = payload.eventType === 'DELETE' ? payload.old : payload.new;
            if (source.team_id && source.team_id !== teamId) return;
            const id = String(source.id ?? '');
            if (!id) return;
            touch('bugs');
            const value = payload.eventType === 'DELETE' ? undefined : toBugReport(source);
            setBugs(prev => outbox.overlay('bugs', mergeRow(prev, id, value)));
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'feedback_items', filter: teamFilter },
          (payload) => {
            if (!current()) return;
            const row = payload.new as Record<string, unknown> | null;
            const rowId = row?.id ? String(row.id) : '';
            if (payload.eventType === 'INSERT' && row && rowId && !isRecentLocalMutation(rowId)) {
              const author = String(row.author_name ?? 'Teammate');
              if (typeof setHasUnreadFeedback !== 'undefined' && sectionRef.current !== 'feedback') {
                setHasUnreadFeedback(true);
              }
              dispatchNotification(
                'New Feedback Posted',
                `${author}: ${String(row.title ?? '')}`,
                'feedback',
                'feedback', rowId
              );
            }
            const source = payload.eventType === 'DELETE' ? payload.old : payload.new;
            if (source.team_id && source.team_id !== teamId) return;
            const id = String(source.id ?? '');
            if (!id) return;
            touch('feedback_items');
            const value = payload.eventType === 'DELETE' ? undefined : toFeedbackItem(source);
            setFeedback(prev => outbox.overlay('feedback_items', mergeRow(prev, id, value)).sort((a, b) => a.sortOrder - b.sortOrder));
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'chat_messages', filter: teamFilter },
          (payload) => {
            if (!current()) return;
            const row = payload.new as Record<string, unknown> | null;
            if (payload.eventType === 'INSERT' && row) {
              const senderId = String(row.user_id ?? '');
              const rowId = String(row.id ?? '');
              if (senderId && senderId !== userId && !isRecentLocalMutation(rowId)) {
                const author = String(row.author_name ?? 'Teammate');
                const body = String(row.body ?? '');
                const myName = settingsRef.current.userDisplayName || '';
                const mentioned = isMentionedInMessage(body, myName);
                const replyToId = row.reply_to_id ? String(row.reply_to_id) : null;
                const repliedToMine = Boolean(
                  replyToId &&
                    chatMessagesRef.current.some((m) => m.id === replyToId && m.userId === userId)
                );
                if (sectionRef.current !== 'chat') {
                  setUnreadChatCount((c) => c + 1);
                }
                const previewBody = body
                  .replace(
                    /:::commit\[([^|\]]+)\|([^|\]]+)\|([^\]]+)\]\r?\n([\s\S]*?)\r?\n:::/g,
                    'Commit $1 ($2) by $3: $4'
                  )
                  .replace(/:::folder\[([^\]]+)\][\s\S]*?:::/g, '[Folder: $1]')
                  .replace(/\[audio:([^\]]*)\]\([^)]+\)/g, '[Audio: $1]')
                  .replace(/\[file:([^\]]*)\]\([^)]+\)/g, '[File: $1]')
                  .replace(/!\[[^\]]*\]\([^)]+\)/g, '[Screenshot]')
                  .trim() || '[Attachment]';
                dispatchNotification(
                  mentioned
                    ? `@Mention from ${author}`
                    : repliedToMine
                      ? `${author} replied to you`
                      : `${author} in Chat`,
                  previewBody,
                  'chat',
                  'chat', rowId
                );
              }
            } else if (
              payload.eventType === 'UPDATE' &&
              row &&
              Array.isArray(row.reactions) &&
              row.reactions.length > 0 &&
              typeof chatMessagesRef !== 'undefined'
            ) {
              const id = String(row.id ?? '');
              if (id && String(row.user_id ?? '') === userId) {
                const prevReactions = chatMessagesRef.current.find((m) => m.id === id)?.reactions ?? [];
                const nextMsg = toChatMessage(row);
                const nextReactions = nextMsg.reactions ?? [];
                const added = nextReactions.filter(
                  (r) =>
                    r.userId &&
                    r.userId !== userId &&
                    !prevReactions.some((p) => p.userId === r.userId && p.emoji === r.emoji)
                );
                if (added.length > 0) {
                  const previewBody = String(row.body ?? '')
                    .replace(
                      /:::commit\[([^|\]]+)\|([^|\]]+)\|([^\]]+)\]\r?\n([\s\S]*?)\r?\n:::/g,
                      'Commit $1 ($2) by $3: $4'
                    )
                    .replace(/:::folder\[([^\]]+)\][\s\S]*?:::/g, '[Folder: $1]')
                    .replace(/\[audio:([^\]]*)\]\([^)]+\)/g, '[Audio: $1]')
                    .replace(/\[file:([^\]]*)\]\([^)]+\)/g, '[File: $1]')
                    .replace(/!\[[^\]]*\]\([^)]+\)/g, '[Screenshot]')
                    .trim() || '[Attachment]';
                  for (const r of added) {
                    dispatchNotification(
                      `${r.userName} reacted ${r.emoji}`,
                      previewBody,
                      'chat',
                      'chat',
                      id
                    );
                  }
                }
              }
            }
            const source = payload.eventType === 'DELETE' ? payload.old : payload.new;
            if (source.team_id && source.team_id !== teamId) return;
            const id = String(source.id ?? '');
            if (!id) return;
            touch('chat_messages');
            const value = payload.eventType === 'DELETE' ? undefined : toChatMessage(source);
            setChatMessages(prev => outbox.overlay('chat_messages', mergeRow(prev, id, value)).sort(chatOrder));
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'time_entries', filter: teamFilter },
          (payload) => {
            if (!current()) return;
            const source = payload.eventType === 'DELETE' ? payload.old : payload.new;
            if (source.team_id && source.team_id !== teamId) return;
            const id = String(source.id ?? '');
            if (!id) return;
            touch('time_entries');
            const value = payload.eventType === 'DELETE' ? undefined : toTeamTimeEntry(source);
            setCloudTimeEntries(prev => mergeRow(prev, id, value));
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'projects', filter: teamFilter },
          refresh
        )
        .on('postgres_changes', { event: '*', schema: 'public', table: 'project_repos' }, refresh)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'team_members', filter: teamFilter }, refresh)
        .subscribe((status, err) => {
          if (cancelled) return;
          if (status === 'SUBSCRIBED') {
            subscribed = true;
            clearTimeout(retry);
            retry = undefined;
            setCloudSyncState('live');
            refresh();
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            subscribed = false;
            retryConnection();
            if (err) console.warn('Realtime channel status:', status, err.message);
            if (cloudSyncStateRef.current !== 'auth_expired') {
              setCloudSyncState('polling');
            }
          }
        });
    })().catch(error => {
      if (!current()) return;
      console.warn('Realtime connection failed', error);
      setCloudSyncState('polling');
      retryConnection();
    });

    const fallbackPoll = setInterval(() => void poll(), 6000);

    const handleWakeSync = (event: Event) => {
      if (!current()) return;
      void outbox.flush();
      if (!subscribed) setReconnect(n => n + 1);
      else if (event.type === 'online' || Date.now() - lastRefresh > 10000) refresh();
    };
    window.addEventListener('hacktrack:reconcile', refresh);
    window.addEventListener('focus', handleWakeSync);
    window.addEventListener('online', handleWakeSync);

    return () => {
      cancelled = true;
      refreshId.current++;
      clearTimeout(retry);
      outbox.stop();
      clearInterval(fallbackPoll);
      window.removeEventListener('hacktrack:reconcile', refresh);
      window.removeEventListener('focus', handleWakeSync);
      window.removeEventListener('online', handleWakeSync);
      if (channel) client.removeChannel(channel);
    };
  }, [
    isTeamCloudActive,
    reconnect, outbox, touch,
    sb.url,
    sb.anonKey,
    settings.teamId,
    settings.userId,
    syncFromTeamCloud,
    showToast,
    isRecentLocalMutation,
    isDoneStatus,
    dispatchNotification,
  ]);

  // ============================================================================
  // Single-Source-of-Truth Team Channel Handlers (Supabase direct + optimistic UI)
  // ============================================================================
  const handleResignIn = async () => {
    try {
      await api.manualAction('stop', settings.userId ?? '', settings.teamId ?? '');
      outbox.stop();
      const client = getSupabaseClient(sb.url, sb.anonKey);
      const result = await client?.auth.signOut({ scope: 'local' });
      if (result?.error) throw result.error;
      await api.clearAuthSession();
      setCloudSyncState('offline');
      setSettings(await api.getAppSettings());
      showToast('Signed out');
    } catch (e) { outbox.start(); showToast('Sign-out incomplete · ' + String(e)); }
  };

  const saveBoard = async (board: TaskBoard) => {
    const saved: TaskBoard = {
      ...board,
      id: board.id === 'default-board' ? crypto.randomUUID() : board.id || crypto.randomUUID(),
      columns: board.columns.length > 0 ? board.columns : DEFAULT_BOARD_COLUMNS,
      createdAt: board.createdAt || new Date().toISOString(),
    };
    setBoards((prev) => {
      const exists = prev.some((b) => b.id === saved.id);
      return exists ? prev.map((b) => (b.id === saved.id ? saved : b)) : [...prev, saved];
    });
    if (isTeamCloudActive && settings.teamId) {
      outbox.enqueue({ table: 'boards', value: saved });
    } else {
      await api.upsertBoard(saved);
    }
  };

  const transaction = async (name: string, args: Record<string, unknown>) => {
    await outbox.flush();
    const client = getSupabaseClient(sb.url, sb.anonKey);
    if (!client || outbox.pending || outbox.failures.length) throw new Error('Sync pending changes first.');
    const { error, data } = await client.rpc(name, { p_team: settings.teamId, ...args });
    if (error) throw new Error(error.message);
    await syncFromTeamCloud();
    return data;
  };
  const removeBoard = async (boardId: string, destination: string, column: string) => {
    if (isTeamCloudActive) {
      try {
        await transaction('move_and_remove_board', {p_board: boardId, p_destination: destination, p_column: column});
        showToast('Board removed and tasks moved');
      } catch (e) { showToast('Board change failed · ' + String(e)); }
      return;
    }
    for (const task of tasks.filter(t => t.boardId === boardId)) {
      await saveTask({...task, boardId: destination, status: column});
    }
    setBoards((prev) => prev.filter((b) => b.id !== boardId));
    await api.deleteBoard(boardId);
  };

  const saveTask = async (task: StudioTask) => {
    const saved: StudioTask = {
      ...task,
      boardId: task.boardId === 'default-board' ? null : task.boardId,
      id: task.id || crypto.randomUUID(),
      createdAt: task.createdAt || new Date().toISOString(),
    };
    markLocalMutation(saved.id);
    setTasks((prev) => {
      const exists = prev.some((t) => t.id === saved.id);
      return exists ? prev.map((t) => (t.id === saved.id ? saved : t)) : [saved, ...prev];
    });
    if (isTeamCloudActive && settings.teamId) {
      outbox.enqueue({ table: 'tasks', value: saved, previous: tasks.find(row => row.id === saved.id) });
    } else {
      await api.upsertTask(saved);
    }
  };

  const removeTask = async (id: string) => {
    markLocalMutation(id);
    setTasks((prev) => prev.filter((t) => t.id !== id));
    if (isTeamCloudActive) {
      outbox.enqueue({ table: 'tasks', remove: id });
    } else {
      await api.deleteTask(id);
    }
  };

  const saveBug = async (bug: BugReport) => {
    const saved: BugReport = {
      ...bug,
      id: bug.id || crypto.randomUUID(),
      createdAt: bug.createdAt || new Date().toISOString(),
    };
    markLocalMutation(saved.id);
    if (saved.status === 'fixed' || saved.status === 'closed') {
      clearBugNotifications(saved.id);
    }
    setBugs((prev) => {
      const exists = prev.some((b) => b.id === saved.id);
      return exists ? prev.map((b) => (b.id === saved.id ? saved : b)) : [saved, ...prev];
    });
    if (isTeamCloudActive && settings.teamId) {
      outbox.enqueue({ table: 'bugs', value: saved, previous: bugs.find(row => row.id === saved.id) });
    } else {
      await api.upsertBug(saved);
    }
  };

  const removeBug = async (id: string) => {
    markLocalMutation(id);
    clearBugNotifications(id);
    setBugs((prev) => prev.filter((b) => b.id !== id));
    if (isTeamCloudActive) {
      outbox.enqueue({ table: 'bugs', remove: id });
    } else {
      await api.deleteBug(id);
    }
  };

  const saveFeedback = async (item: FeedbackItem) => {
    const saved: FeedbackItem = {
      ...item,
      id: item.id || crypto.randomUUID(),
      createdAt: item.createdAt || new Date().toISOString(),
    };
    markLocalMutation(saved.id);
    setFeedback((prev) => {
      const exists = prev.some((f) => f.id === saved.id);
      return exists ? prev.map((f) => (f.id === saved.id ? saved : f)) : [...prev, saved];
    });
    if (isTeamCloudActive && settings.teamId) {
      outbox.enqueue({ table: 'feedback_items', value: saved, previous: feedback.find(row => row.id === saved.id) });
    } else {
      await api.upsertFeedback(saved);
    }
  };

  const reorderFeedbackItems = async (reordered: FeedbackItem[]) => {
    for (const f of reordered) markLocalMutation(f.id);
    setFeedback(reordered);
    if (isTeamCloudActive && settings.teamId) {
      for (const value of reordered) outbox.enqueue({ table: 'feedback_items', value, previous: feedback.find(row => row.id === value.id) });
    } else {
      await api.reorderFeedback(reordered.map((f) => f.id));
    }
  };

  const removeFeedback = async (id: string) => {
    markLocalMutation(id);
    setFeedback((prev) => prev.filter((f) => f.id !== id));
    if (isTeamCloudActive) {
      outbox.enqueue({ table: 'feedback_items', remove: id });
    } else {
      await api.deleteFeedback(id);
    }
  };

  // Team Chat Handlers
  const handleSendChatMessage = async (body: string, replyTo?: ChatReplyTarget | null) => {
    if (!settings.teamId || !settings.userId) return;
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      teamId: settings.teamId,
      userId: settings.userId,
      authorName: settings.userDisplayName || 'Studio Dev',
      body,
      editedAt: null,
      createdAt: new Date().toISOString(),
      replyToId: replyTo?.id ?? null,
      replyToAuthor: replyTo?.authorName ?? null,
      replyToPreview: replyTo?.preview ?? null,
    };
    markLocalMutation(msg.id);
    setChatMessages((prev) => [...prev, msg]);
    outbox.enqueue({ table: 'chat_messages', value: msg });
  };

  const handleEditChatMessage = async (id: string, body: string) => {
    const editedAt = new Date().toISOString();
    markLocalMutation(id);
    setChatMessages((prev) => prev.map((m) => (m.id === id ? { ...m, body, editedAt } : m)));
    outbox.enqueue({ table: 'chat_messages', edit: id, body, editedAt });
  };

  const handleDeleteChatMessage = async (id: string) => {
    markLocalMutation(id);
    setChatMessages((prev) => prev.filter((m) => m.id !== id));
    outbox.enqueue({ table: 'chat_messages', remove: id });
  };

  const handleToggleChatReaction = async (messageId: string, emoji = '👍') => {
    const uid = settings.userId;
    if (!uid) return;
    const uname = settings.userDisplayName || 'Studio Dev';
    const existingMsg = chatMessagesRef.current.find((m) => m.id === messageId);
    const prevReactions = existingMsg?.reactions ?? [];
    const hasReacted = prevReactions.some((r) => r.userId === uid && r.emoji === emoji);
    const optimisticReactions = hasReacted
      ? prevReactions.filter((r) => !(r.userId === uid && r.emoji === emoji))
      : [...prevReactions, { userId: uid, userName: uname, emoji }];

    touch('chat_messages');
    setChatMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, reactions: optimisticReactions } : m))
    );

    try {
      const serverReactions = await toggleCloudChatReaction(sb.url, sb.anonKey, messageId, emoji);
      touch('chat_messages');
      setChatMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, reactions: serverReactions } : m))
      );
    } catch (e) {
      setChatMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, reactions: prevReactions } : m))
      );
      showToast('Reaction failed · ' + (e instanceof Error ? e.message : String(e)));
    }
  };

  const handleAddRepo = async (projectId: string, rawUrl: string, label: string) => {
    const repo = await api.addApprovedRepo({ projectId, rawUrl, label });
    if (isTeamCloudActive) {
      outbox.enqueue({ table: 'project_repos', value: repo });
    }
    setProjects(await api.listProjects());
    return repo.normalizedUrl;
  };

  const handleRemoveRepo = async (repoId: string) => {
    await api.removeApprovedRepo(repoId);
    if (isTeamCloudActive) {
      outbox.enqueue({ table: 'project_repos', remove: repoId });
    }
    setProjects(await api.listProjects());
  };

  // Multi-Project Switching / Leave / Delete handlers
  const handleSwitchProject = async (proj: UserProjectMembership) => {
    if (!settings.userId) return;
    setForcedProjectMode(null);
    await api.saveAuthSession({
      userId: settings.userId,
      email: settings.userEmail ?? '',
      displayName: settings.userDisplayName ?? 'Developer',
      accessToken: settings.accessToken ?? '',
      refreshToken: settings.refreshToken ?? null,
      teamId: proj.teamId,
      teamName: proj.teamName,
    });
    const fresh = await api.getAppSettings();
    setSettings(fresh);
    setBoards([]);
    setTasks([]);
    setBugs([]);
    setFeedback([]);
    setChatMessages([]);
    setRoster([]);
    setLivePresence([]);
    setCloudTimeEntries([]);
    seenCommitHashesRef.current = null;
    await syncFromTeamCloud(fresh);
    setSection('dashboard');
    showToast(`Switched to "${proj.teamName}"`);
  };

  const handleProjectLeftOrDeleted = async () => {
    if (!settings.userId) return;
    const remaining = await fetchUserProjects(sb.url, sb.anonKey, settings.userId);
    setUserProjects(remaining);
    const next = remaining[0] ?? null;

    await api.saveAuthSession({
      userId: settings.userId,
      email: settings.userEmail ?? '',
      displayName: settings.userDisplayName ?? 'Developer',
      accessToken: settings.accessToken ?? '',
      refreshToken: settings.refreshToken ?? null,
      teamId: next?.teamId ?? null,
      teamName: next?.teamName ?? null,
    });
    const fresh = await api.getAppSettings();
    setSettings(fresh);
    setBoards([]);
    setTasks([]);
    setBugs([]);
    setFeedback([]);
    setChatMessages([]);
    setRoster([]);
    setLivePresence([]);
    setCloudTimeEntries([]);
    seenCommitHashesRef.current = null;
    if (next) {
      await syncFromTeamCloud(fresh);
    }
  };

  const handleTogglePause = async () => {
    if (manualActive) { showToast('End the manual session before changing automatic tracking.'); return; }
    if (!isTauriRuntime()) return;
    const next = await api.toggleTrackingPaused();
    setStatus(next);
    const [sess, log] = await Promise.all([api.listSessions(250), api.listActivityLog(50)]);
    setSessions(sess);
    setActivityLog(log);
  };

  const timerBusy = useRef(false);
  const controlManual = async (action: 'start' | 'stop' | 'continue') => {
    if (timerBusy.current || !settings.teamId || !settings.userId) return;
    timerBusy.current = true;
    try {
      const next = await api.manualAction(action, settings.userId, settings.teamId);
      setStatus(next);
      setSessions(await api.listSessions(250));
      showToast(action === 'stop' ? 'Manual session ended' : 'Manual tracking active · automatic credit suspended');
    } catch (error) {
      showToast('Timer error · ' + String(error));
    } finally { timerBusy.current = false; }
  };
  const handleStartManualSession = () => controlManual('start');
  const handleStopManualSession = () => controlManual('stop');
  const handleStillWorkingYes = () => controlManual('continue');
  const handleStillWorkingNo = handleStopManualSession;

  const stillWorkingYesRef = useRef(handleStillWorkingYes);
  stillWorkingYesRef.current = handleStillWorkingYes;
  const stillWorkingNoRef = useRef(handleStillWorkingNo);
  stillWorkingNoRef.current = handleStillWorkingNo;
  const prevStillWorkingRef = useRef(false);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    if (stillWorkingOpen && !prevStillWorkingRef.current) {
      playNotificationSound(true);
      void api.showStillWorkingOverlay();
    } else if (!stillWorkingOpen && prevStillWorkingRef.current) {
      void api.hideStillWorkingOverlay();
    }
    prevStillWorkingRef.current = stillWorkingOpen;
  }, [stillWorkingOpen]);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    listen<boolean>('still-working:response', (ev) => {
      if (ev.payload) {
        void stillWorkingYesRef.current();
      } else {
        void stillWorkingNoRef.current();
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleDeleteSession = async (id: string) => {
    await api.deleteSession(id);
    touch('time_entries');
    setCloudTimeEntries(rows => rows.filter(row => row.id !== id));
    setSessions(await api.listSessions(250));
  };

  const handleSyncNow = async () => {
    try {
    await outbox.flush();
    await api.triggerSyncNow();
    setStatus(await api.getTrackerStatus());
    setSessions(await api.listSessions(250));
    const refreshed = await syncFromTeamCloud();
    const tracker = await api.getTrackerStatus();
    const pending = outbox.pending + tracker.unsyncedCount;
    showToast(outbox.failures.length ? 'Some changes need review' : pending ? pending + ' changes pending' :
      refreshed && !tracker.syncError ? 'Synced with studio cloud' : 'Workspace refresh incomplete');
    } catch (e) { showToast('Sync incomplete · ' + String(e)); }
  };

  const handleConvertFeedbackToTask = async (item: FeedbackItem) => {
    const targetBoard = boards[0];
    const targetCol =
      targetBoard?.columns.find((c) => c.id === 'todo')?.id ??
      targetBoard?.columns[0]?.id ??
      'todo';

    const created: StudioTask = {
      id: crypto.randomUUID(),
      boardId: targetBoard?.id ?? null,
      projectId: item.projectId,
      milestoneId: null,
      title: item.title,
      description: `Converted from Gameplay Feedback (${item.category}):\n\n${item.body}`,
      status: targetCol,
      priority: 'medium',
      assignee: 'All',
      dueDate: null,
      estimatedHours: 2,
      trackedSeconds: 0,
      subtasks: [],
      attachments: [],
      filePaths: [],
      githubPrUrl: '',
      createdAt: new Date().toISOString(),
    };
    const updatedFeedback: FeedbackItem = {
      ...item,
      status: 'converted',
      convertedTaskId: created.id,
    };

    if (isTeamCloudActive) {
      try {
        const id = await transaction('convert_studio_feedback', { p_feedback: item.id, p_task: created.id,
          p_board: created.boardId, p_status: targetCol });
        setFocusItem(String(id));
        setSection('tasks');
      } catch (e) { showToast('Conversion failed · ' + String(e)); return; }
    } else {
      await saveTask(created);
      await saveFeedback(updatedFeedback);
    }
    showToast(`Converted "${item.title}" to a task`);
  };

  const currentUserName = settings.userDisplayName || 'Studio Dev';
  const myProfile = useMemo(
    () => roster.find((m) => m.userId === settings.userId) ?? null,
    [roster, settings.userId]
  );

  const allTrackedRepos = useMemo(() => projects.flatMap((p) => p.repos), [projects]);
  const activeRepoUrl = useMemo(() => {
    if (selectedRepoUrl && allTrackedRepos.some((r) => r.normalizedUrl === selectedRepoUrl)) {
      return selectedRepoUrl;
    }
    return allTrackedRepos[0]?.normalizedUrl ?? null;
  }, [selectedRepoUrl, allTrackedRepos]);

  const outboxRef = useRef(outbox);
  outboxRef.current = outbox;

  const gitRequest = useRef(0);
  const refreshGitData = useCallback(
    async (doFetch = false, overridePath?: string) => {
      if (!isTauriRuntime()) return;
      if (!doFetch && !overridePath && gitFetchInFlightRef.current) return;
      const request = ++gitRequest.current;
      const pathToUse = overridePath ?? repoLocalPath;
      if (!pathToUse) {
        setGitStatus(null);
        setGitCommits([]);
        return;
      }
      setGitLoading(true);
      setGitError(null);
      if (doFetch) {
        gitFetchInFlightRef.current = true;
      }
      try {
        if (doFetch) {
          try {
            await api.gitFetch(pathToUse).catch(error => { if (request === gitRequest.current) setGitError(String(error)); });
          } finally {
            gitFetchInFlightRef.current = false;
          }
        }
        const [st, log] = await Promise.all([
          api.gitRepoStatus(pathToUse),
          api.gitCommitLog(pathToUse, 100),
        ]);
        if (request !== gitRequest.current) return;
        if (lastKnownBehindRef.current !== null && st.behind > lastKnownBehindRef.current) {
          const added = st.behind - lastKnownBehindRef.current;
          dispatchNotification(
            added === 1 ? 'New Commit Ready to Pull' : `${added} New Commits Ready to Pull`,
            `${st.behind} commit${st.behind === 1 ? '' : 's'} behind on ${st.branch} — click to open GitHub & pull`,
            'github',
            'github'
          );
        }
        lastKnownBehindRef.current = st.behind;

        const localLog = log.filter((c) => !c.isRemoteIncoming);
        if (seenCommitHashesRef.current === null) {
          seenCommitHashesRef.current = new Set(localLog.map((c) => c.hash));
        } else {
          const freshCommits = localLog.filter((c) => !seenCommitHashesRef.current!.has(c.hash));
          for (const c of freshCommits) {
            seenCommitHashesRef.current.add(c.hash);
          }
          const cfg = settingsRef.current;
          const activeSb = resolveSupabaseConfig(cfg.supabaseUrl, cfg.supabaseAnonKey);
          if (freshCommits.length > 0 && activeSb.url && activeSb.anonKey && cfg.userId && cfg.teamId) {
            for (const c of freshCommits.slice(0, 5).reverse()) {
              const id = await commitMessageId(cfg.teamId, c.hash);
              if (chatMessagesRef.current.some((m) => m.id === id)) continue;
              const body = `:::commit[${c.shortHash}|${st.branch}|${c.authorName}]\n${c.subject}\n:::`;
              const msg: ChatMessage = {
                id,
                teamId: cfg.teamId,
                userId: cfg.userId,
                authorName: c.authorName || cfg.userDisplayName || 'Studio Dev',
                body,
                editedAt: null,
                createdAt: c.dateIso || new Date().toISOString(),
                reactions: [],
              };
              markLocalMutation(id);
              setChatMessages((prev) => {
                if (prev.some((m) => m.id === id)) return prev;
                return [...prev, msg].sort(chatOrder);
              });
              outboxRef.current.enqueue({ table: 'chat_messages', value: msg });
            }
          }
        }

        setGitStatus(st);
        setGitCommits(log);
        setLastGitSyncAt(new Date().toISOString());
      } catch (err) {
        if (request === gitRequest.current) setGitError(err instanceof Error ? err.message : String(err));
      } finally {
        if (doFetch) {
          gitFetchInFlightRef.current = false;
        }
        if (request === gitRequest.current) setGitLoading(false);
      }
    },
    [repoLocalPath, dispatchNotification, markLocalMutation]
  );

  // Quiet background git fetch every 60s when outside GitHub tab so teammates get notified of incoming commits
  useEffect(() => {
    if (!isTauriRuntime() || !repoLocalPath || !isTeamCloudActive || section === 'github') return;
    const interval = setInterval(() => {
      void refreshGitData(true);
    }, 60 * 1000);
    return () => clearInterval(interval);
  }, [repoLocalPath, isTeamCloudActive, section, refreshGitData]);

  // Live GitHub tab monitoring: 5s local status/log poll, 30s remote fetch, and instant refresh on window focus
  useEffect(() => {
    if (!isTauriRuntime() || !repoLocalPath || section !== 'github') return;
    const localTimer = setInterval(() => {
      void refreshGitData(false);
    }, 5000);
    const remoteTimer = setInterval(() => {
      void refreshGitData(true);
    }, 30 * 1000);
    const onFocus = () => {
      void refreshGitData(true);
    };
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(localTimer);
      clearInterval(remoteTimer);
      window.removeEventListener('focus', onFocus);
    };
  }, [repoLocalPath, section, refreshGitData]);

  const [repoRevision, setRepoRevision] = useState(0);
  useEffect(() => {
    const refresh = () => setRepoRevision(n => n+1);
    window.addEventListener('hacktrack:repo-linked',refresh);
    return () => window.removeEventListener('hacktrack:repo-linked',refresh);
  }, []);
  // Resolve local repo path whenever active tracked repo changes
  useEffect(() => {
    gitRequest.current++;
    setRepoLocalPath(null);
    setGitLoading(false);
    setGitStatus(null);
    setGitCommits([]);
    setLastGitSyncAt(null);
    lastKnownBehindRef.current = null;
    seenCommitHashesRef.current = null;
    if (!isTauriRuntime() || !activeRepoUrl) {
      setRepoLocalPath(null);
      setGitStatus(null);
      setGitCommits([]);
      return;
    }
    let cancelled = false;
    lastKnownBehindRef.current = null;
    api
      .getLocalRepoPath(activeRepoUrl)
      .then((found) => {
        if (cancelled) return;
        setRepoLocalPath(found);
        if (found) {
          void refreshGitData(false, found);
        } else {
          setGitStatus(null);
          setGitCommits([]);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeRepoUrl,repoRevision]);

  // Auto-refresh Git status when switching to GitHub/Dashboard/Reports
  useEffect(() => {
    if (!repoLocalPath) return;
    if (section === 'github') {
      void refreshGitData(true);
    } else if (section === 'dashboard' || section === 'reports') {
      void refreshGitData(false);
    }
  }, [section, repoLocalPath, refreshGitData]);

  const handleSetLocalRepoPath = async (normalizedUrl: string, path: string) => {
    await api.setLocalRepoPath(normalizedUrl, path);
    setSelectedRepoUrl(normalizedUrl);
    setRepoLocalPath(path);
    await refreshGitData(false, path);
  };

  const completedEntries = useMemo<TeamTimeEntry[]>(() => {
    const rosterMap = new Map(roster.map((m) => [m.userId, m.displayName]));
    const byId = new Map<string, TeamTimeEntry>();

    for (const entry of cloudTimeEntries) {
      const resolvedName =
        rosterMap.get(entry.userId) ||
        (entry.userId === settings.userId ? currentUserName : entry.userName);
      byId.set(entry.id, { ...entry, userName: resolvedName });
    }

    const myId = settings.userId || 'local';
    for (const s of sessions) {
      if (s.status === 'active') continue;
      if (!byId.has(s.id)) {
        byId.set(s.id, {
          id: s.id,
          userId: myId,
          userName: currentUserName,
          projectId: s.projectId,
          projectName: s.projectName,
          appName: s.appName,
          source: s.source,
          startedAt: s.startedAt,
          endedAt: s.endedAt,
          durationSeconds: s.durationSeconds,
          verified: s.verified,
          repoIdentity: s.repoIdentity,
        });
      }
    }

    return Array.from(byId.values()).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }, [cloudTimeEntries, sessions, roster, settings.userId, currentUserName]);

  // Tracker events tick once per second even when the timer is running on a teammate's PC.
  const now = Date.now();
  const recentPresence = useMemo(
    () => livePresence.filter(p => now - Date.parse(p.updatedAt) < 65000),
    [livePresence, Math.floor(now / 5000)]
  );
  const mergedTeamEntries = useMemo(() => {
    const active: TeamTimeEntry[] = [];
    const append = (userId: string, userName: string, appName: string, projectName: string, seconds: number) => {
      if (!Number.isFinite(seconds) || seconds <= 0) return;
      active.push({
        id: `live:${userId}:${appName}`, live: true, userId, userName, appName,
        projectId: null, projectName, source: appName === 'manual' ? 'manual' : 'automatic',
        startedAt: new Date(now - seconds * 1000).toISOString(),
        endedAt: new Date(now).toISOString(), durationSeconds: seconds,
        verified: false, repoIdentity: null,
      });
    };
    for (const p of recentPresence) {
      if (p.userId === settings.userId || !p.sessionStartedAt || !p.appName) continue;
      const start = Date.parse(p.sessionStartedAt);
      const end = p.state === 'tracking' ? now : Date.parse(p.updatedAt);
      // A completion can arrive before the next heartbeat after reconnecting.
      if (completedEntries.some(e => e.userId === p.userId && e.appName === p.appName &&
          Date.parse(e.endedAt) >= Date.parse(p.updatedAt) && Date.parse(e.startedAt) <= start + 1000)) continue;
      append(p.userId, p.displayName, p.appName, p.projectName ?? '', Math.floor((end - start) / 1000));
    }
    const myId = settings.userId ?? 'local';
    if (status.activeSessionId && status.activeApp && sessions.some(s => s.id === status.activeSessionId && s.status === 'active')) {
      append(myId, currentUserName, status.activeApp, status.activeProjectName ?? '', status.activeSessionSeconds);
    }
    return active.length ? [...active, ...completedEntries] : completedEntries;
  }, [completedEntries, recentPresence, status, sessions, settings.userId, settings.teamId,
      settings.teamName, currentUserName, manualActive, manualElapsedSeconds, Math.floor(now / 1000)]);

  const isReadyWorkspace = Boolean(settings.userId && settings.teamId);

  const markBugRead = useCallback(
    (bugId: string) => {
      clearBugNotifications(bugId);
    },
    [clearBugNotifications]
  );

  // Ensure any fixed/closed/deleted bugs never retain unread comment badges or unread bug notifications
  useEffect(() => {
    if (bugs.length === 0) return;
    const existingIds = new Set(bugs.map((b) => b.id));
    const resolvedIds = new Set(
      bugs.filter((b) => b.status === 'fixed' || b.status === 'closed').map((b) => b.id)
    );
    setUnreadBugCommentIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (existingIds.has(id) && !resolvedIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    if (resolvedIds.size > 0) {
      setNotifications((prev) => {
        if (
          !prev.some(
            (n) => n.kind === 'bug' && n.itemId && resolvedIds.has(n.itemId) && !n.read
          )
        ) {
          return prev;
        }
        return prev.map((n) =>
          n.kind === 'bug' && n.itemId && resolvedIds.has(n.itemId) ? { ...n, read: true } : n
        );
      });
    }
  }, [bugs]);

  const handleSelectedBugChange = useCallback((bugId: string | null) => {
    activeBugIdRef.current = bugId;
  }, []);

  const markTaskRead = useCallback((taskId: string) => {
    setUnreadTaskCommentIds((prev) => {
      if (!prev.has(taskId)) return prev;
      const next = new Set(prev);
      next.delete(taskId);
      return next;
    });
  }, []);

  const handleSelectedTaskChange = useCallback((taskId: string | null) => {
    activeTaskIdRef.current = taskId;
  }, []);

  // Keep the 1 Hz desktop timer outside expensive board and chat rendering.
  const collaborationView = useMemo(() => <>
    {section === 'tasks' && (
      <TasksView focusItem={focusItem}
        boards={boards}
        tasks={tasks}
        projects={projects}
        roster={roster}
        currentUserId={settings.userId}
        currentUserName={currentUserName}
        isOwner={myProfile?.role === 'owner'}
        teamId={settings.teamId}
        unreadTaskIds={unreadTaskCommentIds}
        onMarkTaskRead={markTaskRead}
        onSelectedTaskChange={handleSelectedTaskChange}
        onSaveBoard={saveBoard}
        onDeleteBoard={removeBoard}
        onSaveTask={saveTask}
        onDeleteTask={removeTask}
        onOpenContextMenu={setContextMenu}
      />
    )}

    {section === 'bugs' && (
      <BugsView synced={cloudSyncState === 'live'} focusItem={focusItem}
        bugs={bugs}
        projects={projects}
        roster={roster}
        currentUserId={settings.userId}
        currentUserName={currentUserName}
        isOwner={myProfile?.role === 'owner'}
        teamId={settings.teamId}
        unreadBugIds={unreadBugCommentIds}
        onMarkBugRead={markBugRead}
        onSelectedBugChange={handleSelectedBugChange}
        onSaveBug={saveBug}
        onDeleteBug={removeBug}
        onOpenContextMenu={setContextMenu}
      />
    )}

    {section === 'feedback' && (
      <FeedbackView focusItem={focusItem} openTask={id => { setFocusItem(id); setSection('tasks'); }}
        items={feedback}
        projects={projects}
        currentUserName={currentUserName}
        onSaveItem={saveFeedback}
        onReorderItems={reorderFeedbackItems}
        onDeleteItem={removeFeedback}
        onConvertToTask={handleConvertFeedbackToTask}
        onOpenContextMenu={setContextMenu}
      />
    )}

    {section === 'chat' && (
      <ChatView retryMessage={id => outbox.retryFailed(id)} focusItem={focusItem} delivery={id => outbox.state(id)}
        projectName={settings.teamName || 'Team'}
        teamId={settings.teamId}
        key={settings.teamId}
        messages={chatMessages}
        hasOlder={hasOlder}
        loadingOlder={loadingOlder}
        onLoadOlder={loadOlder}
        roster={roster}
        livePresence={recentPresence}
        currentUserId={settings.userId}
        currentUserName={currentUserName}
        isOwner={myProfile?.role === 'owner'}
        onSendMessage={handleSendChatMessage}
        onEditMessage={handleEditChatMessage}
        onDeleteMessage={handleDeleteChatMessage}
        onToggleReaction={handleToggleChatReaction}
        onOpenContextMenu={setContextMenu}
        onToast={showToast}
      />
    )}
  </>, [section, focusItem, settings, projects, roster, myProfile?.role, currentUserName, boards, tasks, bugs, feedback,
    chatMessages, hasOlder, loadingOlder, recentPresence, outbox, queueVersion, syncFromTeamCloud, cloudSyncState,
    unreadBugCommentIds, markBugRead, handleSelectedBugChange, unreadTaskCommentIds, markTaskRead, handleSelectedTaskChange]);

  const ensurePrimaryProject = async () => {
    if (projects.length > 0) return projects[0].id;
    const created = await api.createProject({
      name: settings.teamName || 'My Project',
      color: '#10B981',
      weeklyTargetHours: 20,
      description: '',
    });
    if (isTeamCloudActive && settings.teamId) {
      outbox.enqueue({ table: 'projects', value: created });
    }
    setProjects(await api.listProjects());
    return created.id;
  };

  return (
    <div
      onContextMenu={(e) => {
        const target = e.target as HTMLElement | null;
        const editable = target?.closest('input, textarea') as
          | HTMLInputElement
          | HTMLTextAreaElement
          | null;
        if (editable) {
          const isNonTextInput =
            editable instanceof HTMLInputElement &&
            NON_TEXT_INPUT_TYPES.has((editable.type || 'text').toLowerCase());
          if (!isNonTextInput) {
            e.preventDefault();
            const start = editable.selectionStart ?? 0;
            const end = editable.selectionEnd ?? 0;
            const hasSelection = end > start;
            const selectedText = hasSelection ? editable.value.slice(start, end) : '';
            const isReadOnly = editable.readOnly || editable.disabled;
            const hasValue = editable.value.length > 0;
            setContextMenu({
              x: e.clientX,
              y: e.clientY,
              items: [
                {
                  id: 'input-cut',
                  label: 'Cut',
                  icon: <Scissors className="w-3.5 h-3.5" />,
                  shortcut: 'Ctrl+X',
                  disabled: !hasSelection || isReadOnly,
                  onSelect: () => {
                    void navigator.clipboard.writeText(selectedText);
                    replaceEditableText(editable, start, end, '');
                  },
                },
                {
                  id: 'input-copy',
                  label: 'Copy',
                  icon: <Copy className="w-3.5 h-3.5" />,
                  shortcut: 'Ctrl+C',
                  disabled: !hasSelection,
                  onSelect: () => {
                    void navigator.clipboard.writeText(selectedText);
                  },
                },
                {
                  id: 'input-paste',
                  label: 'Paste',
                  icon: <ClipboardPaste className="w-3.5 h-3.5" />,
                  shortcut: 'Ctrl+V',
                  disabled: isReadOnly,
                  onSelect: () => {
                    void navigator.clipboard
                      .readText()
                      .then((clip) => {
                        if (clip) replaceEditableText(editable, start, end, clip);
                      })
                      .catch(() => {});
                  },
                },
                {
                  id: 'input-select-all',
                  label: 'Select All',
                  shortcut: 'Ctrl+A',
                  dividerBefore: true,
                  disabled: !hasValue,
                  onSelect: () => {
                    editable.focus();
                    editable.select();
                  },
                },
              ],
            });
            return;
          }
        }
        const imgEl = target?.closest('img') as HTMLImageElement | null;
        if (imgEl) {
          const imgSrc = imgEl.currentSrc || imgEl.src;
          const rect = imgEl.getBoundingClientRect();
          if (imgSrc && rect.width >= 40) {
            e.preventDefault();
            setContextMenu({
              x: e.clientX,
              y: e.clientY,
              items: [
                {
                  id: 'img-copy',
                  label: 'Copy Image',
                  icon: <Copy className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    void copyImageToClipboard(imgSrc)
                      .then(() => showToast('Image copied to clipboard'))
                      .catch((err) =>
                        showToast(err instanceof Error ? err.message : 'Failed to copy image')
                      );
                  },
                },
                ...(imgSrc.startsWith('http')
                  ? [
                      {
                        id: 'img-open',
                        label: 'Open in Browser',
                        icon: <ExternalLink className="w-3.5 h-3.5" />,
                        onSelect: () => {
                          if (isTauriRuntime()) {
                            void api.openExternalUrl(imgSrc);
                          } else {
                            window.open(imgSrc, '_blank', 'noopener,noreferrer');
                          }
                        },
                      },
                    ]
                  : []),
              ],
            });
            return;
          }
        }
        e.preventDefault();
      }}
      className="flex flex-col h-screen w-screen bg-[#080C0A] text-[#E7F2EC] overflow-hidden border border-[#1A2B22]"
    >
      <TitleBar
        projectName={settings.teamName}
        activeTeamId={settings.teamId}
        userProjects={userProjects}
        notifications={notifications}
        onClickNotification={(n) => {
          setNotifications((prev) =>
            prev.map((x) => (x.id === n.id ? { ...x, read: true } : x))
          );
          setForcedProjectMode(null);
          setFocusItem(n.itemId ?? null);
          setSection(n.section);
        }}
        onMarkAllNotificationsRead={() =>
          setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
        }
        onClearNotifications={() => setNotifications([])}
        onSwitchProject={isReadyWorkspace ? (p) => void handleSwitchProject(p) : undefined}
        onStartCreateProject={
          isReadyWorkspace
            ? () => {
                setForcedProjectMode('create');
                setSection('team');
              }
            : undefined
        }
        onStartJoinProject={
          isReadyWorkspace
            ? () => {
                setForcedProjectMode('join');
                setSection('team');
              }
            : undefined
        }
        onOpenProjectSettings={
          isReadyWorkspace
            ? () => {
                setForcedProjectMode(null);
                setSection('team');
              }
            : undefined
        }
        onOpenPalette={isReadyWorkspace ? () => setPaletteOpen(true) : undefined}
      />

      {!updateDismissed && (
        <UpdateBanner
          update={availableUpdate}
          installing={installingUpdate}
          progress={updateProgress}
          onInstall={handleInstallUpdate}
          onDismiss={() => setUpdateDismissed(true)}
        />
      )}

      {!bootLoaded ? (
        <div className="flex-1 pixel-grid-bg flex items-center justify-center text-xs font-mono text-[#698576]">
          Loading HackTrack...
        </div>
      ) : !isReadyWorkspace ? (
        /* Full-app Gate 1 (Sign In) & Gate 2 (Create / Join Project) */
        <div className="flex-1 overflow-y-auto pixel-grid-bg px-6 py-8 flex flex-col">
          {settings.userId && (
            <div className="max-w-2xl w-full mx-auto flex items-center justify-between text-xs text-[#779384] pb-2">
              <span>
                Signed in as{' '}
                <strong className="text-[#CFE2D8]">
                  {settings.userDisplayName || settings.userEmail}
                </strong>
              </span>
              <button
                onClick={handleResignIn}
                className="text-[#779384] hover:text-white underline cursor-pointer"
              >
                Sign out
              </button>
            </div>
          )}
          <div className="flex-1 flex flex-col justify-center">
            <TeamView
              settings={settings}
              projects={projects}
              roster={roster}
              onProjectConnected={async () => {
                const fresh = await api.getAppSettings();
                setSettings(fresh);
                await syncFromTeamCloud(fresh);
              }}
              onProjectLeftOrDeleted={handleProjectLeftOrDeleted}
              onAddRepo={handleAddRepo}
              onRemoveRepo={handleRemoveRepo}
              onEnsurePrimaryProject={ensurePrimaryProject}
              onToast={showToast}
            />
          </div>
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 overflow-hidden">
          <Sidebar
            active={section}
            onNavigate={(next) => {
              setForcedProjectMode(null);
              setFocusItem(null);
              setSection(next);
            }}
            status={status}
            manualActive={manualActive}
            manualElapsedSeconds={manualElapsedSeconds}
            onStartManual={handleStartManualSession}
            onStopManual={() => void handleStopManualSession()}
            onTogglePause={handleTogglePause}
            settings={settings}
            pending={slowQueue ? outbox.pending : 0}
            failed={outbox.failures.length}
            cloudSyncState={cloudSyncState}
            onCloudSyncAction={() => {
              if (cloudSyncState === 'auth_expired') {
                void handleResignIn();
              } else if (outbox.failures.length) {
                setReviewSync(true);
              } else {
                void handleSyncNow();
              }
            }}
            counts={{
              tasks: tasks.filter((t) => t.status !== 'done').length,
              tasksUnread: (hasUnreadTasks ? 1 : 0) + unreadTaskCommentIds.size,
              bugs: bugs.filter((b) => b.status !== 'fixed' && b.status !== 'closed').length,
              bugsUnread: unreadBugCommentIds.size,
              feedback: feedback.filter((f) => !f.convertedTaskId).length,
              feedbackUnread: hasUnreadFeedback ? 1 : 0,
              chat: unreadChatCount,
              github: (gitStatus?.changes.length ?? 0) + (gitStatus?.behind ?? 0),
            }}
            onOpenContextMenu={setContextMenu}
          />

          <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
            <Modal open={reviewSync && outbox.failures.length > 0} title="Changes that couldn’t sync" onClose={() => setReviewSync(false)}>
              <div className="space-y-3 text-xs text-[#BDD5C8]">
              {outbox.failures.map((failure,i) => <div key={i} className="flex items-center gap-3">
                <span className="flex-1">{failure.table} · {failure.error}</span>
                <button onClick={() => void navigator.clipboard.writeText(failure.draft)}>Copy draft</button>
                <button onClick={() => outbox.retryFailed(failure.id)}>Retry</button>
                <button onClick={() => outbox.retryFailed(failure.id,true)}>Discard</button>
              </div>)}
              </div>
            </Modal>
            {cloudSyncState === 'auth_expired' && (
              <div className="shrink-0 bg-rose-500/15 border-b border-rose-500/30 px-4 py-2 flex items-center justify-between gap-3 text-xs">
                <span className="text-rose-200">
                  Cloud session expired — live team roster, chat, and tasks are paused.
                </span>
                <button
                  type="button"
                  onClick={() => void handleResignIn()}
                  className="px-2.5 py-1 rounded-md bg-rose-500 hover:bg-rose-400 text-white font-semibold transition-colors cursor-pointer shrink-0"
                >
                  Sign In Again
                </button>
              </div>
            )}
            <main
              key={section}
              className="flex-1 overflow-y-auto px-5 py-3.5 pixel-grid-bg flex flex-col min-h-0 ht-animate-view"
            >
              <Suspense fallback={<div role="status" className="p-4 text-emerald-200">Loading view…</div>}>
              {section === 'tracker' && (
                <TrackerView
                  status={status}
                  projects={projects}
                  sessions={sessions}
                  activityLog={activityLog}
                  blenderStatus={blenderStatus}
                  manualActive={manualActive}
                  manualElapsedSeconds={manualElapsedSeconds}
                  manualNextCheckInSeconds={Math.max(
                    0,
                    MANUAL_CHECKIN_INTERVAL_SECS - manualSecondsSinceCheckIn
                  )}
                  onStartManual={handleStartManualSession}
                  onStopManual={handleStopManualSession}
                  onTogglePause={handleTogglePause}
                  onDeleteSession={handleDeleteSession}
                  onSyncNow={handleSyncNow}
                  onGoToProjects={() => setSection('team')}
                  gitCommits={gitCommits}
                  roster={roster}
                  currentUser={{
                    userId: settings.userId,
                    email: settings.userEmail,
                    displayName: settings.userDisplayName,
                  }}
                  onOpenContextMenu={setContextMenu}
                />
              )}

              {section === 'dashboard' && (
                <DashboardView
                  status={status}
                  settings={settings}
                  teamEntries={mergedTeamEntries}
                  tasks={tasks}
                  bugs={bugs}
                  roster={roster}
                  livePresence={recentPresence}
                  manualActive={manualActive}
                  trackedRepos={allTrackedRepos}
                  gitStatus={gitStatus}
                  gitCommits={gitCommits}
                  onNavigate={setSection}
                />
              )}

              {collaborationView}

              {section === 'github' && (
                <GitHubView openProject={() => setSection('team')}
                  repos={allTrackedRepos}
                  selectedRepoUrl={activeRepoUrl}
                  onSelectRepoUrl={setSelectedRepoUrl}
                  localPath={repoLocalPath}
                  gitStatus={gitStatus}
                  commits={gitCommits}
                  loading={gitLoading}
                  error={gitError}
                  lastSyncAt={lastGitSyncAt}
                  onLocalPathSet={handleSetLocalRepoPath}
                  onRefresh={(doFetch) => refreshGitData(Boolean(doFetch))}
                  onToast={showToast}
                  onOpenContextMenu={setContextMenu}
                />
              )}

              {section === 'team' && (
                <TeamView
                  settings={settings}
                  projects={projects}
                  roster={roster}
                  forcedMode={forcedProjectMode}
                  onCancelForcedMode={() => setForcedProjectMode(null)}
                  onProjectConnected={async () => {
                    const fresh = await api.getAppSettings();
                    setSettings(fresh);
                    await syncFromTeamCloud(fresh);
                  }}
                  onProjectLeftOrDeleted={handleProjectLeftOrDeleted}
                  onAddRepo={handleAddRepo}
                  onRemoveRepo={handleRemoveRepo}
                  onEnsurePrimaryProject={ensurePrimaryProject}
                  onToast={showToast}
                />
              )}

              {section === 'reports' && (
                <ReportsView key={settings.teamId} url={sb.url} anonKey={sb.anonKey} teamId={settings.teamId ?? ''} repo={activeRepoUrl}
                  teamEntries={completedEntries}
                  roster={roster}
                  currentUserId={settings.userId}
                  currentUserEmail={settings.userEmail}
                  currentUserDisplayName={settings.userDisplayName}
                  defaultWeeklyTarget={settings.weeklyTargetHours || 20}
                  gitCommits={gitCommits}
                />
              )}

              {section === 'settings' && (
                <SettingsView onSignOut={handleResignIn}
                  settings={settings}
                  myProfile={myProfile}
                  blenderConnectedInstances={blenderStatus?.connectedInstances ?? 0}
                  onRefreshSettings={async () => {
                    const fresh = await api.getAppSettings();
                    setSettings(fresh);
                    await syncFromTeamCloud(fresh);
                  }}
                  availableUpdate={availableUpdate}
                  checkingUpdate={checkingUpdate}
                  installingUpdate={installingUpdate}
                  onCheckUpdates={() => runUpdateCheck(true)}
                  onInstallUpdate={handleInstallUpdate}
                />
              )}
              </Suspense>
            </main>
          </div>
        </div>
      )}

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={(next) => {
          setForcedProjectMode(null);
          setSection(next);
        }}
        onTogglePause={handleTogglePause}
        onCheckUpdates={() => void runUpdateCheck(true)}
        isPaused={status.isPaused}
      />

      <ContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />

      <VoiceDictationOverlay onToast={showToast} />

      {!isTauriRuntime() && (
        <StillWorkingPopup
          open={stillWorkingOpen}
          onConfirmYes={handleStillWorkingYes}
          onConfirmNo={handleStillWorkingNo}
        />
      )}

      {toast && (
        <div className="fixed top-12 right-4 z-50 rounded-lg bg-[#0D1A14]/95 border border-[#2A4D3C] px-3.5 py-2 text-xs text-[#E5F4EC] shadow-[0_10px_24px_rgba(0,0,0,0.55)] pixel-surface ht-animate-overlay">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
