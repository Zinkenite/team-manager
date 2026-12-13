import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Sidebar, type CloudSyncState } from './components/Sidebar';
import { TitleBar } from './components/TitleBar';
import { UpdateBanner } from './components/UpdateBanner';
import { CommandPalette } from './components/CommandPalette';
import { ContextMenu, type ContextMenuState } from './components/ContextMenu';
import { StillWorkingPopup } from './components/StillWorkingPopup';
import { TrackerView } from './views/TrackerView';
import { DashboardView } from './views/DashboardView';
import { TasksView } from './views/TasksView';
import { BugsView } from './views/BugsView';
import { FeedbackView } from './views/FeedbackView';
import { ChatView } from './views/ChatView';
import { GitHubView } from './views/GitHubView';
import { TeamView } from './views/TeamView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';
import { api, isTauriRuntime } from './lib/tauri';
import {
  isAssignedToMeOrAll,
  isMentionedInMessage,
  sendDesktopNotification,
} from './lib/notifications';
import { checkForAppUpdate, installAppUpdate, type UpdateInfo } from './lib/updater';
import {
  DEFAULT_BOARD_COLUMNS,
  deleteCloudRow,
  editCloudChatMessage,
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
  pushCloudBoard,
  pushCloudBug,
  pushCloudFeedback,
  pushCloudProject,
  pushCloudRepo,
  pushCloudTask,
  resolveSupabaseConfig,
  sendCloudChatMessage,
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
  statusReason: 'Standing by — focus Godot or Blender on an approved project to track',
  blenderConnectedInstances: 0,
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
  const [feedback, setFeedback] = useState<FeedbackItem[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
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
  const lastKnownBehindRef = useRef<number | null>(null);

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
  const [manualActive, setManualActive] = useState(false);
  const [manualStartedAt, setManualStartedAt] = useState<string | null>(null);
  const [manualElapsedSeconds, setManualElapsedSeconds] = useState(0);
  const [manualSecondsSinceCheckIn, setManualSecondsSinceCheckIn] = useState(0);
  const [stillWorkingOpen, setStillWorkingOpen] = useState(false);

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
    (title: string, body: string, kind: AppNotification['kind'], targetSection: NavSection) => {
      const notif: AppNotification = {
        id: crypto.randomUUID(),
        title,
        body,
        kind,
        section: targetSection,
        createdAt: new Date().toISOString(),
        read: false,
      };
      setNotifications((prev) => [notif, ...prev].slice(0, 50));
      void sendDesktopNotification(title, body, kind, targetSection);
    },
    []
  );

  // Clear unread chat count whenever user views Chat
  useEffect(() => {
    if (section === 'chat') {
      setUnreadChatCount(0);
    }
  }, [section]);

  // Listen to navigation requests triggered by clicking the floating desktop overlay
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    listen<string>('app:navigate', (ev) => {
      const target = ev.payload as NavSection;
      if (target) {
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
          cfg.refreshToken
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

  const syncFromTeamCloud = useCallback(
    async (cfgObj?: AppSettings) => {
      const activeCfg = cfgObj ?? settingsRef.current;
      const resolved = resolveSupabaseConfig(activeCfg.supabaseUrl, activeCfg.supabaseAnonKey);
      if (!resolved.url || !resolved.anonKey || !activeCfg.userId) {
        setLivePresence([]);
        setRoster([]);
        setCloudTimeEntries([]);
        setUserProjects([]);
        setCloudSyncState('offline');
        return;
      }

      const sessionRes = await ensureSupabaseSession(
        resolved.url,
        resolved.anonKey,
        activeCfg.accessToken,
        activeCfg.refreshToken
      );
      if (!sessionRes.ok) {
        setCloudSyncState('auth_expired');
        return;
      }
      if (cloudSyncStateRef.current === 'auth_expired') {
        setCloudSyncState('connecting');
      }

      const myProjs = await fetchUserProjects(resolved.url, resolved.anonKey, activeCfg.userId);
      setUserProjects(myProjs);

      if (!activeCfg.teamId) {
        setLivePresence([]);
        setRoster([]);
        setCloudTimeEntries([]);
        return;
      }

      // Ensure user is still a member of this project (detect kick / deleted project!)
      if (myProjs.length > 0 && !myProjs.some((p) => p.teamId === activeCfg.teamId)) {
        const nextProj = myProjs[0];
        await api.saveAuthSession({
          userId: activeCfg.userId,
          email: activeCfg.userEmail ?? '',
          displayName: activeCfg.userDisplayName ?? 'Developer',
          accessToken: activeCfg.accessToken ?? '',
          refreshToken: activeCfg.refreshToken ?? null,
          teamId: nextProj.teamId,
          teamName: nextProj.teamName,
        });
        const updated = await api.getAppSettings();
        setSettings(updated);
        showToast(`Switched to "${nextProj.teamName}"`);
        return;
      }

      const [
        presence,
        members,
        cloudProjs,
        cloudBoards,
        cloudTasks,
        cloudBugs,
        cloudFb,
        cloudEntries,
        cloudChat,
      ] = await Promise.all([
        fetchTeamPresence(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchTeamRoster(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudProjects(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudBoards(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudTasks(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudBugs(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudFeedback(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudTimeEntries(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudChatMessages(resolved.url, resolved.anonKey, activeCfg.teamId),
      ]);

      setLivePresence(presence);
      setRoster(members);
      setCloudTimeEntries(cloudEntries);
      setBoards(cloudBoards);
      setTasks(cloudTasks);
      setBugs(cloudBugs);
      setFeedback(cloudFb);
      setChatMessages(cloudChat);

      if (cloudProjs.length > 0 && isTauriRuntime()) {
        await api.syncCloudProjectsToLocal(cloudProjs);
        setProjects(await api.listProjects());
      }
    },
    [showToast]
  );

  useEffect(() => {
    void loadLocal();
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
      await api
        .saveAuthSession({
          userId: curr.userId,
          email: curr.userEmail ?? '',
          displayName: curr.userDisplayName ?? 'Developer',
          accessToken,
          refreshToken: refreshToken ?? curr.refreshToken ?? null,
          teamId: curr.teamId,
          teamName: curr.teamName,
        })
        .catch(() => {});
      setSettings((prev) => ({
        ...prev,
        accessToken,
        refreshToken: refreshToken ?? prev.refreshToken,
      }));
    };

    // Sync immediately on mount: restore from SQLite if localStorage is empty, or persist fresher localStorage tokens
    void ensureSupabaseSession(
      sb.url,
      sb.anonKey,
      settingsRef.current.accessToken,
      settingsRef.current.refreshToken
    ).then((res) => {
      if (res.ok && res.accessToken) {
        void persistFreshTokens(res.accessToken, res.refreshToken);
      } else if (settingsRef.current.userId) {
        setCloudSyncState('auth_expired');
      }
    });

    const { data: sub } = client.auth.onAuthStateChange((_event, sess) => {
      if (sess?.access_token) {
        client.realtime.setAuth(sess.access_token);
        void persistFreshTokens(sess.access_token, sess.refresh_token);
      }
    });

    // Listen for Rust background sync token rotations so supabase-js never reuses a rotated refresh token!
    let unlistenRustTokens: (() => void) | undefined;
    listen<{ accessToken?: string; refreshToken?: string | null }>('auth:tokens-refreshed', (ev) => {
      const { accessToken, refreshToken } = ev.payload ?? {};
      if (accessToken && refreshToken) {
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

  // Automatic background update check on launch and every 10 minutes
  const notifiedUpdateVersionRef = useRef<string | null>(null);
  const runUpdateCheck = useCallback(
    async (manual = false) => {
      if (installInFlight.current) return;
      setCheckingUpdate(true);
      try {
        const found = await checkForAppUpdate();
        if (found) {
          setAvailableUpdate(found);
          setUpdateDismissed(false);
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
        } else if (manual) {
          showToast('You are on the latest version of HackTrack.');
        }
      } finally {
        setCheckingUpdate(false);
      }
    },
    [showToast, dispatchNotification]
  );

  useEffect(() => {
    const t = setTimeout(() => void runUpdateCheck(false), 4000);
    const interval = setInterval(() => void runUpdateCheck(false), 10 * 60 * 1000);
    return () => {
      clearTimeout(t);
      clearInterval(interval);
    };
  }, [runUpdateCheck]);

  const handleInstallUpdate = async () => {
    if (!availableUpdate || installInFlight.current) return;
    installInFlight.current = true;
    setUpdateDismissed(false);
    setInstallingUpdate(true);
    try {
      await installAppUpdate(availableUpdate.raw, setUpdateProgress);
    } catch (err) {
      installInFlight.current = false;
      setInstallingUpdate(false);
      setUpdateProgress(null);
      showToast(`Update failed: ${String(err)}`);
    }
  };

  // Listen to live 1s Rust background tracker events
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    let lastSessionId: string | null = null;

    api.onTrackerStatus((next) => {
      setStatus(next);
      if (next.activeSessionId !== lastSessionId) {
        lastSessionId = next.activeSessionId;
        api.listSessions(250).then(setSessions).catch(() => {});
        api.listActivityLog(50).then(setActivityLog).catch(() => {});
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Surgical, team-filtered Supabase Realtime subscriptions + authenticated handshake + reliable fallback sync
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
    let pollTick = 0;

    setCloudSyncState('connecting');

    void (async () => {
      const authRes = await ensureSupabaseSession(
        sb.url,
        sb.anonKey,
        settingsRef.current.accessToken,
        settingsRef.current.refreshToken
      );
      if (cancelled) return;
      if (!authRes.ok || !authRes.accessToken) {
        setCloudSyncState('auth_expired');
        return;
      }

      // Authenticate Realtime socket BEFORE subscribing so Postgres RLS never drops events!
      client.realtime.setAuth(authRes.accessToken);
      await syncFromTeamCloud();
      if (cancelled) return;

      const teamFilter = `team_id=eq.${teamId}`;
      channel = client
        .channel(`hacktrack-team-${teamId}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'live_presence', filter: teamFilter },
          () => {
            void fetchTeamPresence(sb.url, sb.anonKey, teamId).then(setLivePresence);
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'boards', filter: teamFilter },
          () => {
            void fetchCloudBoards(sb.url, sb.anonKey, teamId).then(setBoards);
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'tasks', filter: teamFilter },
          (payload) => {
            const row = payload.new as Record<string, unknown> | null;
            const rowId = row?.id ? String(row.id) : '';
            const myName = settingsRef.current.userDisplayName || '';
            if (row && rowId && !isRecentLocalMutation(rowId)) {
              const title = String(row.title ?? 'Untitled task');
              const assignee = String(row.assignee_name ?? 'All');
              const newStatus = String(row.status ?? '');
              const boardId = row.board_id ? String(row.board_id) : null;

              if (payload.eventType === 'INSERT') {
                if (isAssignedToMeOrAll(assignee, myName)) {
                  dispatchNotification(
                    'New Task Assigned',
                    `${title} (${assignee})`,
                    'task',
                    'tasks'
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
                    'tasks'
                  );
                }
              }
            }
            void fetchCloudTasks(sb.url, sb.anonKey, teamId).then(setTasks);
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'bugs', filter: teamFilter },
          (payload) => {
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
                  'bugs'
                );
              }
            }
            void fetchCloudBugs(sb.url, sb.anonKey, teamId).then(setBugs);
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'feedback_items', filter: teamFilter },
          (payload) => {
            const row = payload.new as Record<string, unknown> | null;
            const rowId = row?.id ? String(row.id) : '';
            if (payload.eventType === 'INSERT' && row && rowId && !isRecentLocalMutation(rowId)) {
              const author = String(row.author_name ?? 'Teammate');
              dispatchNotification(
                'New Feedback Posted',
                `${author}: ${String(row.title ?? '')}`,
                'feedback',
                'feedback'
              );
            }
            void fetchCloudFeedback(sb.url, sb.anonKey, teamId).then(setFeedback);
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'chat_messages', filter: teamFilter },
          (payload) => {
            const row = payload.new as Record<string, unknown> | null;
            if (payload.eventType === 'INSERT' && row) {
              const senderId = String(row.user_id ?? '');
              const rowId = String(row.id ?? '');
              if (senderId && senderId !== userId && !isRecentLocalMutation(rowId)) {
                const author = String(row.author_name ?? 'Teammate');
                const body = String(row.body ?? '');
                const myName = settingsRef.current.userDisplayName || '';
                const mentioned = isMentionedInMessage(body, myName);
                if (sectionRef.current !== 'chat') {
                  setUnreadChatCount((c) => c + 1);
                }
                const previewBody =
                  body.replace(/!\[[^\]]*\]\([^)]+\)/g, '[Screenshot]').trim() || '[Screenshot]';
                dispatchNotification(
                  mentioned ? `@Mention from ${author}` : `${author} in Chat`,
                  previewBody,
                  'chat',
                  'chat'
                );
              }
            }
            void fetchCloudChatMessages(sb.url, sb.anonKey, teamId).then(setChatMessages);
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'time_entries', filter: teamFilter },
          () => {
            void fetchCloudTimeEntries(sb.url, sb.anonKey, teamId).then(setCloudTimeEntries);
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'projects', filter: teamFilter },
          () => {
            void fetchCloudProjects(sb.url, sb.anonKey, teamId).then(async (cloudProjs) => {
              if (cloudProjs.length > 0 && isTauriRuntime()) {
                await api.syncCloudProjectsToLocal(cloudProjs);
                setProjects(await api.listProjects());
              }
            });
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'project_repos' },
          () => {
            void fetchCloudProjects(sb.url, sb.anonKey, teamId).then(async (cloudProjs) => {
              if (cloudProjs.length > 0 && isTauriRuntime()) {
                await api.syncCloudProjectsToLocal(cloudProjs);
                setProjects(await api.listProjects());
              }
            });
          }
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'team_members', filter: teamFilter },
          async () => {
            const [nextRoster, nextMyProjs] = await Promise.all([
              fetchTeamRoster(sb.url, sb.anonKey, teamId),
              fetchUserProjects(sb.url, sb.anonKey, userId),
            ]);
            setRoster(nextRoster);
            setUserProjects(nextMyProjs);

            // Live kick detection: if current user is no longer in this project, eject cleanly
            if (!nextMyProjs.some((p) => p.teamId === teamId)) {
              const curr = settingsRef.current;
              const fallback = nextMyProjs[0] ?? null;
              await api.saveAuthSession({
                userId: curr.userId!,
                email: curr.userEmail ?? '',
                displayName: curr.userDisplayName ?? 'Developer',
                accessToken: curr.accessToken ?? '',
                refreshToken: curr.refreshToken ?? null,
                teamId: fallback?.teamId ?? null,
                teamName: fallback?.teamName ?? null,
              });
              setSettings(await api.getAppSettings());
              showToast(
                fallback
                  ? `You were removed from the project. Switched to "${fallback.teamName}".`
                  : 'You are no longer a member of that project.'
              );
            }
          }
        )
        .subscribe((status, err) => {
          if (cancelled) return;
          if (status === 'SUBSCRIBED') {
            setCloudSyncState('live');
            void syncFromTeamCloud();
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            if (err) console.warn('Realtime channel status:', status, err.message);
            if (cloudSyncStateRef.current !== 'auth_expired') {
              setCloudSyncState('polling');
            }
          }
        });
    })();

    // Bulletproof fallback sync: every 6s when Realtime isn't SUBSCRIBED, or every 18s as a drift safety net
    const fallbackPoll = setInterval(() => {
      if (cancelled || cloudSyncStateRef.current === 'auth_expired') return;
      pollTick += 1;
      const isLive = cloudSyncStateRef.current === 'live';
      if (isLive && pollTick % 3 !== 0) return;

      void (async () => {
        const [presence, members, cloudChat, cloudTasks, cloudBugs, cloudFb] = await Promise.all([
          fetchTeamPresence(sb.url, sb.anonKey, teamId),
          fetchTeamRoster(sb.url, sb.anonKey, teamId),
          fetchCloudChatMessages(sb.url, sb.anonKey, teamId),
          fetchCloudTasks(sb.url, sb.anonKey, teamId),
          fetchCloudBugs(sb.url, sb.anonKey, teamId),
          fetchCloudFeedback(sb.url, sb.anonKey, teamId),
        ]);
        if (cancelled) return;
        setLivePresence(presence);
        if (members.length > 0) setRoster(members);
        setChatMessages(cloudChat);
        setTasks(cloudTasks);
        setBugs(cloudBugs);
        setFeedback(cloudFb);
      })();
    }, 6_000);

    const handleWakeSync = () => {
      if (!cancelled) void syncFromTeamCloud();
    };
    window.addEventListener('focus', handleWakeSync);
    window.addEventListener('online', handleWakeSync);

    return () => {
      cancelled = true;
      clearInterval(fallbackPoll);
      window.removeEventListener('focus', handleWakeSync);
      window.removeEventListener('online', handleWakeSync);
      if (channel) client.removeChannel(channel);
    };
  }, [
    isTeamCloudActive,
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
  const handleCloudWriteError = (label: string, err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (/jwt|unauthorized|permission denied|401|not authenticated/i.test(msg)) {
      setCloudSyncState('auth_expired');
      showToast(`Session expired — sign in again to sync ${label}`);
    } else {
      showToast(`Failed to sync ${label}: ${msg}`);
    }
  };

  const handleResignIn = async () => {
    const client = getSupabaseClient(sb.url, sb.anonKey);
    await client?.auth.signOut().catch(() => {});
    await api.clearAuthSession().catch(() => {});
    setCloudSyncState('offline');
    setSettings(await api.getAppSettings());
    showToast('Please sign in again to resume live team sync.');
  };

  const saveBoard = async (board: TaskBoard) => {
    const saved: TaskBoard = {
      ...board,
      id: board.id || crypto.randomUUID(),
      columns: board.columns.length > 0 ? board.columns : DEFAULT_BOARD_COLUMNS,
      createdAt: board.createdAt || new Date().toISOString(),
    };
    setBoards((prev) => {
      const exists = prev.some((b) => b.id === saved.id);
      return exists ? prev.map((b) => (b.id === saved.id ? saved : b)) : [...prev, saved];
    });
    if (isTeamCloudActive && settings.teamId) {
      try {
        await pushCloudBoard(sb.url, sb.anonKey, settings.teamId, saved);
      } catch (err) {
        handleCloudWriteError('board', err);
      }
    } else {
      await api.upsertBoard(saved);
    }
  };

  const removeBoard = async (boardId: string) => {
    setBoards((prev) => prev.filter((b) => b.id !== boardId));
    setTasks((prev) => prev.filter((t) => t.boardId !== boardId));
    if (isTeamCloudActive) {
      try {
        await deleteCloudRow(sb.url, sb.anonKey, 'boards', boardId);
      } catch (err) {
        handleCloudWriteError('board', err);
      }
    } else {
      await api.deleteBoard(boardId);
    }
  };

  const saveTask = async (task: StudioTask) => {
    const saved: StudioTask = {
      ...task,
      id: task.id || crypto.randomUUID(),
      createdAt: task.createdAt || new Date().toISOString(),
    };
    markLocalMutation(saved.id);
    setTasks((prev) => {
      const exists = prev.some((t) => t.id === saved.id);
      return exists ? prev.map((t) => (t.id === saved.id ? saved : t)) : [saved, ...prev];
    });
    if (isTeamCloudActive && settings.teamId) {
      try {
        await pushCloudTask(sb.url, sb.anonKey, settings.teamId, saved);
      } catch (err) {
        handleCloudWriteError('task', err);
      }
    } else {
      await api.upsertTask(saved);
    }
  };

  const removeTask = async (id: string) => {
    markLocalMutation(id);
    setTasks((prev) => prev.filter((t) => t.id !== id));
    if (isTeamCloudActive) {
      try {
        await deleteCloudRow(sb.url, sb.anonKey, 'tasks', id);
      } catch (err) {
        handleCloudWriteError('task', err);
      }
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
    setBugs((prev) => {
      const exists = prev.some((b) => b.id === saved.id);
      return exists ? prev.map((b) => (b.id === saved.id ? saved : b)) : [saved, ...prev];
    });
    if (isTeamCloudActive && settings.teamId) {
      try {
        await pushCloudBug(sb.url, sb.anonKey, settings.teamId, saved);
      } catch (err) {
        handleCloudWriteError('bug', err);
      }
    } else {
      await api.upsertBug(saved);
    }
  };

  const removeBug = async (id: string) => {
    markLocalMutation(id);
    setBugs((prev) => prev.filter((b) => b.id !== id));
    if (isTeamCloudActive) {
      try {
        await deleteCloudRow(sb.url, sb.anonKey, 'bugs', id);
      } catch (err) {
        handleCloudWriteError('bug', err);
      }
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
      try {
        await pushCloudFeedback(sb.url, sb.anonKey, settings.teamId, saved);
      } catch (err) {
        handleCloudWriteError('feedback', err);
      }
    } else {
      await api.upsertFeedback(saved);
    }
  };

  const reorderFeedbackItems = async (reordered: FeedbackItem[]) => {
    for (const f of reordered) markLocalMutation(f.id);
    setFeedback(reordered);
    if (isTeamCloudActive && settings.teamId) {
      try {
        await Promise.all(
          reordered.map((f) => pushCloudFeedback(sb.url, sb.anonKey, settings.teamId!, f))
        );
      } catch (err) {
        handleCloudWriteError('feedback order', err);
      }
    } else {
      await api.reorderFeedback(reordered.map((f) => f.id));
    }
  };

  const removeFeedback = async (id: string) => {
    markLocalMutation(id);
    setFeedback((prev) => prev.filter((f) => f.id !== id));
    if (isTeamCloudActive) {
      try {
        await deleteCloudRow(sb.url, sb.anonKey, 'feedback_items', id);
      } catch (err) {
        handleCloudWriteError('feedback', err);
      }
    } else {
      await api.deleteFeedback(id);
    }
  };

  // Team Chat Handlers
  const handleSendChatMessage = async (body: string) => {
    if (!settings.teamId || !settings.userId) return;
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      teamId: settings.teamId,
      userId: settings.userId,
      authorName: settings.userDisplayName || 'Studio Dev',
      body,
      editedAt: null,
      createdAt: new Date().toISOString(),
    };
    markLocalMutation(msg.id);
    setChatMessages((prev) => [...prev, msg]);
    try {
      await sendCloudChatMessage(sb.url, sb.anonKey, msg);
    } catch (err) {
      setChatMessages((prev) => prev.filter((m) => m.id !== msg.id));
      showToast(`Failed to send message: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleEditChatMessage = async (id: string, body: string) => {
    const editedAt = new Date().toISOString();
    markLocalMutation(id);
    setChatMessages((prev) => prev.map((m) => (m.id === id ? { ...m, body, editedAt } : m)));
    try {
      await editCloudChatMessage(sb.url, sb.anonKey, id, body, editedAt);
    } catch (err) {
      showToast(`Failed to edit message: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleDeleteChatMessage = async (id: string) => {
    markLocalMutation(id);
    setChatMessages((prev) => prev.filter((m) => m.id !== id));
    try {
      await deleteCloudRow(sb.url, sb.anonKey, 'chat_messages', id);
    } catch (err) {
      showToast(`Failed to delete message: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const handleAddRepo = async (projectId: string, rawUrl: string, label: string) => {
    const repo = await api.addApprovedRepo({ projectId, rawUrl, label });
    if (isTeamCloudActive) {
      await pushCloudRepo(sb.url, sb.anonKey, repo);
    }
    setProjects(await api.listProjects());
    return repo.normalizedUrl;
  };

  const handleRemoveRepo = async (repoId: string) => {
    await api.removeApprovedRepo(repoId);
    if (isTeamCloudActive) {
      await deleteCloudRow(sb.url, sb.anonKey, 'project_repos', repoId);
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
    setUnreadChatCount(0);
    setRoster([]);
    setLivePresence([]);
    setCloudTimeEntries([]);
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
    setUnreadChatCount(0);
    setRoster([]);
    setLivePresence([]);
    setCloudTimeEntries([]);
    if (next) {
      await syncFromTeamCloud(fresh);
    }
  };

  const handleTogglePause = async () => {
    if (!isTauriRuntime()) return;
    const next = await api.toggleTrackingPaused();
    setStatus(next);
    const [sess, log] = await Promise.all([api.listSessions(250), api.listActivityLog(50)]);
    setSessions(sess);
    setActivityLog(log);
  };

  // Live Manual Session ticker (triggers "Are you still working?" popup every 10 minutes)
  useEffect(() => {
    if (!manualActive || stillWorkingOpen) return;
    const interval = setInterval(() => {
      setManualElapsedSeconds((s) => s + 1);
      setManualSecondsSinceCheckIn((c) => {
        if (c + 1 >= MANUAL_CHECKIN_INTERVAL_SECS) {
          setStillWorkingOpen(true);
          return 0;
        }
        return c + 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [manualActive, stillWorkingOpen]);

  const handleStartManualSession = () => {
    setManualStartedAt(new Date().toISOString());
    setManualElapsedSeconds(0);
    setManualSecondsSinceCheckIn(0);
    setStillWorkingOpen(false);
    setManualActive(true);
    showToast('Manual session started');
  };

  const handleStopManualSession = useCallback(async () => {
    setManualActive(false);
    setStillWorkingOpen(false);
    const secs = manualElapsedSeconds;
    const started = manualStartedAt ?? new Date().toISOString();
    setManualElapsedSeconds(0);
    setManualSecondsSinceCheckIn(0);
    setManualStartedAt(null);

    if (secs < 10) {
      showToast('Manual session discarded (under 10s)');
      return;
    }

    const minutes = Math.max(1, Math.round(secs / 60));
    await api.addManualEntry({
      projectId: projects[0]?.id ?? '',
      startedAt: started,
      durationMinutes: minutes,
      category: 'manual',
      notes: '',
      taskId: null,
    });
    setSessions(await api.listSessions(250));
    showToast(`Manual session saved (${minutes}m)`);
  }, [manualElapsedSeconds, manualStartedAt, projects, showToast]);

  const handleStillWorkingYes = useCallback(() => {
    setStillWorkingOpen(false);
    setManualSecondsSinceCheckIn(0);
    showToast('Manual session continued — next check-in in 10 minutes');
  }, [showToast]);

  const handleStillWorkingNo = useCallback(() => {
    void handleStopManualSession();
  }, [handleStopManualSession]);

  const handleDeleteSession = async (id: string) => {
    await api.deleteSession(id);
    setSessions(await api.listSessions(250));
  };

  const handleSyncNow = async () => {
    await api.triggerSyncNow();
    setStatus(await api.getTrackerStatus());
    setSessions(await api.listSessions(250));
    await syncFromTeamCloud();
    showToast('Synced with studio cloud');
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
      githubPrUrl: '',
      createdAt: new Date().toISOString(),
    };
    const updatedFeedback: FeedbackItem = {
      ...item,
      status: 'converted',
      convertedTaskId: created.id,
    };

    await Promise.all([saveTask(created), saveFeedback(updatedFeedback)]);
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

  const refreshGitData = useCallback(
    async (doFetch = false, overridePath?: string) => {
      if (!isTauriRuntime()) return;
      const pathToUse = overridePath ?? repoLocalPath;
      if (!pathToUse) {
        setGitStatus(null);
        setGitCommits([]);
        return;
      }
      setGitLoading(true);
      setGitError(null);
      try {
        if (doFetch) {
          await api.gitFetch(pathToUse).catch(() => {});
        }
        const [st, log] = await Promise.all([
          api.gitRepoStatus(pathToUse),
          api.gitCommitLog(pathToUse, 100),
        ]);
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
        setGitStatus(st);
        setGitCommits(log);
      } catch (err) {
        setGitError(err instanceof Error ? err.message : String(err));
      } finally {
        setGitLoading(false);
      }
    },
    [repoLocalPath, dispatchNotification]
  );

  // Quiet background git fetch every 60s so teammates get notified when new commits can be pulled
  useEffect(() => {
    if (!isTauriRuntime() || !repoLocalPath || !isTeamCloudActive) return;
    const interval = setInterval(() => {
      void refreshGitData(true);
    }, 60 * 1000);
    return () => clearInterval(interval);
  }, [repoLocalPath, isTeamCloudActive, refreshGitData]);

  // Resolve local repo path whenever active tracked repo changes
  useEffect(() => {
    if (!isTauriRuntime() || !activeRepoUrl) {
      setRepoLocalPath(null);
      setGitStatus(null);
      setGitCommits([]);
      lastKnownBehindRef.current = null;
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
  }, [activeRepoUrl, refreshGitData]);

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

  const mergedTeamEntries = useMemo<TeamTimeEntry[]>(() => {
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

  const isReadyWorkspace = Boolean(settings.userId && settings.teamId);

  const ensurePrimaryProject = async () => {
    if (projects.length > 0) return projects[0].id;
    const created = await api.createProject({
      name: settings.teamName || 'My Project',
      color: '#10B981',
      weeklyTargetHours: 20,
      description: '',
    });
    if (isTeamCloudActive && settings.teamId) {
      await pushCloudProject(sb.url, sb.anonKey, settings.teamId, created);
    }
    setProjects(await api.listProjects());
    return created.id;
  };

  return (
    <div
      onContextMenu={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('input, textarea, [contenteditable="true"]')) return;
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
          setSection(n.section);
        }}
        onMarkAllNotificationsRead={() =>
          setNotifications((prev) => prev.map((n) => ({ ...n, read: true })))
        }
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
                onClick={async () => {
                  await api.clearAuthSession();
                  setSettings(await api.getAppSettings());
                  showToast('Signed out');
                }}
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
              setSection(next);
            }}
            status={status}
            manualActive={manualActive}
            manualElapsedSeconds={manualElapsedSeconds}
            onStartManual={handleStartManualSession}
            onStopManual={() => void handleStopManualSession()}
            onTogglePause={handleTogglePause}
            settings={settings}
            cloudSyncState={cloudSyncState}
            onCloudSyncAction={() => {
              if (cloudSyncState === 'auth_expired') {
                void handleResignIn();
              } else {
                void syncFromTeamCloud().then(() => showToast('Synced team workspace'));
              }
            }}
            counts={{
              tasks: tasks.filter((t) => t.status !== 'done').length,
              bugs: bugs.filter((b) => b.status !== 'fixed' && b.status !== 'closed').length,
              feedback: feedback.filter((f) => !f.convertedTaskId).length,
              chat: unreadChatCount,
              github: (gitStatus?.changes.length ?? 0) + (gitStatus?.behind ?? 0),
            }}
            onOpenContextMenu={setContextMenu}
          />

          <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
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
                  livePresence={livePresence}
                  manualActive={manualActive}
                  manualElapsedSeconds={manualElapsedSeconds}
                  trackedRepos={allTrackedRepos}
                  gitStatus={gitStatus}
                  gitCommits={gitCommits}
                  onNavigate={setSection}
                />
              )}

              {section === 'tasks' && (
                <TasksView
                  boards={boards}
                  tasks={tasks}
                  projects={projects}
                  roster={roster}
                  currentUserName={currentUserName}
                  onSaveBoard={saveBoard}
                  onDeleteBoard={removeBoard}
                  onSaveTask={saveTask}
                  onDeleteTask={removeTask}
                  onOpenContextMenu={setContextMenu}
                />
              )}

              {section === 'bugs' && (
                <BugsView
                  bugs={bugs}
                  projects={projects}
                  roster={roster}
                  currentUserName={currentUserName}
                  teamId={settings.teamId}
                  onSaveBug={saveBug}
                  onDeleteBug={removeBug}
                  onOpenContextMenu={setContextMenu}
                />
              )}

              {section === 'feedback' && (
                <FeedbackView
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
                <ChatView
                  projectName={settings.teamName || 'Team'}
                  teamId={settings.teamId}
                  messages={chatMessages}
                  roster={roster}
                  livePresence={livePresence}
                  currentUserId={settings.userId}
                  currentUserName={currentUserName}
                  onSendMessage={handleSendChatMessage}
                  onEditMessage={handleEditChatMessage}
                  onDeleteMessage={handleDeleteChatMessage}
                  onOpenContextMenu={setContextMenu}
                  onToast={showToast}
                />
              )}

              {section === 'github' && (
                <GitHubView
                  repos={allTrackedRepos}
                  selectedRepoUrl={activeRepoUrl}
                  onSelectRepoUrl={setSelectedRepoUrl}
                  localPath={repoLocalPath}
                  gitStatus={gitStatus}
                  commits={gitCommits}
                  loading={gitLoading}
                  error={gitError}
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
                <ReportsView
                  teamEntries={mergedTeamEntries}
                  roster={roster}
                  currentUserId={settings.userId}
                  currentUserEmail={settings.userEmail}
                  currentUserDisplayName={settings.userDisplayName}
                  defaultWeeklyTarget={settings.weeklyTargetHours || 20}
                  gitCommits={gitCommits}
                />
              )}

              {section === 'settings' && (
                <SettingsView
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

      <StillWorkingPopup
        open={stillWorkingOpen}
        onConfirmYes={handleStillWorkingYes}
        onConfirmNo={handleStillWorkingNo}
      />

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-[#182820] border border-[#315442] px-4 py-2.5 text-xs text-white shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
