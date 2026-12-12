import { useCallback, useEffect, useMemo, useState } from 'react';
import { Sidebar } from './components/Sidebar';
import { TitleBar } from './components/TitleBar';
import { UpdateBanner } from './components/UpdateBanner';
import { CommandPalette } from './components/CommandPalette';
import { ContextMenu, type ContextMenuState } from './components/ContextMenu';
import { StillWorkingPopup } from './components/StillWorkingPopup';
import { TrackerView } from './views/TrackerView';
import { DashboardView } from './views/DashboardView';
import { ProjectsView } from './views/ProjectsView';
import { TasksView } from './views/TasksView';
import { BugsView } from './views/BugsView';
import { FeedbackView } from './views/FeedbackView';
import { GitHubView } from './views/GitHubView';
import { TeamView } from './views/TeamView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';
import { api, isTauriRuntime } from './lib/tauri';
import { checkForAppUpdate, installAppUpdate, type UpdateInfo } from './lib/updater';
import {
  DEFAULT_BOARD_COLUMNS,
  deleteCloudRow,
  fetchCloudBoards,
  fetchCloudBugs,
  fetchCloudFeedback,
  fetchCloudProjects,
  fetchCloudTasks,
  fetchCloudTimeEntries,
  fetchTeamPresence,
  fetchTeamRoster,
  fetchUserPrimaryProject,
  getSupabaseClient,
  pushCloudBoard,
  pushCloudBug,
  pushCloudFeedback,
  pushCloudProject,
  pushCloudRepo,
  pushCloudTask,
  resolveSupabaseConfig,
} from './lib/supabase';
import type {
  ActivityLogEntry,
  AppSettings,
  ApprovedProject,
  BlenderBridgeStatus,
  BugReport,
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
  discordWebhookUrl: '',
  githubRepo: '',
  weeklyTargetHours: 20,
  autostartEnabled: false,
  trackingPaused: false,
};

export function App() {
  const [section, setSection] = useState<NavSection>('dashboard');
  const [bootLoaded, setBootLoaded] = useState(false);
  const [status, setStatus] = useState<TrackerStatus>(DEFAULT_STATUS);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [projects, setProjects] = useState<ApprovedProject[]>([]);
  const [sessions, setSessions] = useState<TimeSession[]>([]);
  const [activityLog, setActivityLog] = useState<ActivityLogEntry[]>([]);
  const [blenderStatus, setBlenderStatus] = useState<BlenderBridgeStatus | null>(null);
  const [boards, setBoards] = useState<TaskBoard[]>([]);
  const [tasks, setTasks] = useState<StudioTask[]>([]);
  const [bugs, setBugs] = useState<BugReport[]>([]);
  const [feedback, setFeedback] = useState<FeedbackItem[]>([]);
  const [livePresence, setLivePresence] = useState<LivePresenceMember[]>([]);
  const [roster, setRoster] = useState<TeamMemberProfile[]>([]);
  const [cloudTimeEntries, setCloudTimeEntries] = useState<TeamTimeEntry[]>([]);

  // GitHub / Local Git state shared across GitHub tab, Dashboard, Reports, and Live Tracker
  const [selectedRepoUrl, setSelectedRepoUrl] = useState<string | null>(null);
  const [repoLocalPath, setRepoLocalPath] = useState<string | null>(null);
  const [gitStatus, setGitStatus] = useState<GitRepoStatus | null>(null);
  const [gitCommits, setGitCommits] = useState<GitCommitEntry[]>([]);
  const [gitLoading, setGitLoading] = useState(false);
  const [gitError, setGitError] = useState<string | null>(null);

  // UX polish: Command Palette, Context Menu, Toast notifications, Auto-Updater, and Live Manual Session
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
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

  const sb = resolveSupabaseConfig(settings.supabaseUrl, settings.supabaseAnonKey);
  const isTeamCloudActive = Boolean(sb.url && sb.anonKey && settings.userId && settings.teamId);

  const loadLocal = useCallback(async () => {
    if (!isTauriRuntime()) {
      setBootLoaded(true);
      return;
    }
    try {
      const [st, cfg, projs, sess, log, bl, brds, tsk, bgs, fb] = await Promise.all([
        api.getTrackerStatus(),
        api.getAppSettings(),
        api.listProjects(),
        api.listSessions(250),
        api.listActivityLog(50),
        api.getBlenderBridgeStatus(),
        api.listBoards(),
        api.listTasks(),
        api.listBugs(),
        api.listFeedback(),
      ]);
      setStatus(st);
      setSettings(cfg);
      setProjects(projs);
      setSessions(sess);
      setActivityLog(log);
      setBlenderStatus(bl);
      setBoards(brds);
      setTasks(tsk);
      setBugs(bgs);
      setFeedback(fb);

      // If user is signed in but teamId is missing locally, recover their existing project from Supabase
      if (cfg.userId && !cfg.teamId) {
        const resolved = resolveSupabaseConfig(cfg.supabaseUrl, cfg.supabaseAnonKey);
        const found = await fetchUserPrimaryProject(resolved.url, resolved.anonKey, cfg.userId);
        if (found) {
          await api.saveAuthSession({
            userId: cfg.userId,
            email: cfg.userEmail ?? '',
            displayName: cfg.userDisplayName ?? 'Developer',
            accessToken: found.accessToken || cfg.accessToken || '',
            teamId: found.teamId,
            teamName: found.teamName,
          });
          setSettings(await api.getAppSettings());
        }
      }
    } finally {
      setBootLoaded(true);
    }
  }, []);

  const syncFromTeamCloud = useCallback(
    async (cfgObj?: AppSettings) => {
      const activeCfg = cfgObj ?? settings;
      const resolved = resolveSupabaseConfig(activeCfg.supabaseUrl, activeCfg.supabaseAnonKey);
      if (!resolved.url || !resolved.anonKey || !activeCfg.userId || !activeCfg.teamId) {
        setLivePresence([]);
        setRoster([]);
        setCloudTimeEntries([]);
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
      ] = await Promise.all([
        fetchTeamPresence(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchTeamRoster(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudProjects(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudBoards(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudTasks(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudBugs(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudFeedback(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudTimeEntries(resolved.url, resolved.anonKey, activeCfg.teamId),
      ]);

      setLivePresence(presence);
      setRoster(members);
      setCloudTimeEntries(cloudEntries);
      if (cloudBoards.length > 0) {
        setBoards(cloudBoards);
      }
      setTasks(cloudTasks);
      setBugs(cloudBugs);
      setFeedback(cloudFb);

      if (cloudProjs.length > 0 && isTauriRuntime()) {
        await api.syncCloudProjectsToLocal(cloudProjs);
        setProjects(await api.listProjects());
      }
    },
    [settings]
  );

  useEffect(() => {
    void loadLocal();
  }, [loadLocal]);

  // Global keyboard shortcut: Ctrl+K / Cmd+K
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Automatic background update check on launch and every 4 hours
  const runUpdateCheck = useCallback(
    async (manual = false) => {
      setCheckingUpdate(true);
      try {
        const found = await checkForAppUpdate();
        if (found) {
          setAvailableUpdate(found);
          setUpdateDismissed(false);
          if (manual) showToast(`Update v${found.version} available!`);
        } else if (manual) {
          showToast('You are on the latest version of HackTrack.');
        }
      } finally {
        setCheckingUpdate(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    const t = setTimeout(() => void runUpdateCheck(false), 4000);
    const interval = setInterval(() => void runUpdateCheck(false), 4 * 60 * 60 * 1000);
    return () => {
      clearTimeout(t);
      clearInterval(interval);
    };
  }, [runUpdateCheck]);

  const handleInstallUpdate = async () => {
    if (!availableUpdate) return;
    setInstallingUpdate(true);
    try {
      await installAppUpdate(availableUpdate.raw, setUpdateProgress);
    } catch (err) {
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

  // Supabase Realtime team sync
  useEffect(() => {
    if (!isTeamCloudActive) return;

    void syncFromTeamCloud();

    const client = getSupabaseClient(sb.url, sb.anonKey);
    if (!client) return;

    const channel = client
      .channel(`hacktrack-team-${settings.teamId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_presence' }, () => {
        void syncFromTeamCloud();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'boards' }, () => {
        void syncFromTeamCloud();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tasks' }, () => {
        void syncFromTeamCloud();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bugs' }, () => {
        void syncFromTeamCloud();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'feedback_items' }, () => {
        void syncFromTeamCloud();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'projects' }, () => {
        void syncFromTeamCloud();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'project_repos' }, () => {
        void syncFromTeamCloud();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'time_entries' }, () => {
        void syncFromTeamCloud();
      })
      .subscribe();

    return () => {
      client.removeChannel(channel);
    };
  }, [isTeamCloudActive, sb.url, sb.anonKey, settings.teamId, syncFromTeamCloud]);

  // Unified Board / Task / Bug / Feedback handlers
  const saveBoard = async (board: TaskBoard) => {
    const toSave = {
      ...board,
      columns: board.columns.length > 0 ? board.columns : DEFAULT_BOARD_COLUMNS,
    };
    const saved = await api.upsertBoard(toSave);
    setBoards((prev) => {
      const exists = prev.some((b) => b.id === saved.id);
      return exists ? prev.map((b) => (b.id === saved.id ? saved : b)) : [...prev, saved];
    });
    if (isTeamCloudActive && settings.teamId) {
      await pushCloudBoard(sb.url, sb.anonKey, settings.teamId, saved);
    }
  };

  const removeBoard = async (boardId: string) => {
    setBoards((prev) => prev.filter((b) => b.id !== boardId));
    setTasks((prev) => prev.filter((t) => t.boardId !== boardId));
    await api.deleteBoard(boardId);
    if (isTeamCloudActive) {
      await deleteCloudRow(sb.url, sb.anonKey, 'boards', boardId);
    }
  };

  const saveTask = async (task: StudioTask) => {
    const saved = await api.upsertTask(task);
    setTasks((prev) => {
      const exists = prev.some((t) => t.id === saved.id);
      return exists ? prev.map((t) => (t.id === saved.id ? saved : t)) : [saved, ...prev];
    });
    if (isTeamCloudActive && settings.teamId) {
      await pushCloudTask(sb.url, sb.anonKey, settings.teamId, saved);
    }
  };

  const removeTask = async (id: string) => {
    setTasks((prev) => prev.filter((t) => t.id !== id));
    await api.deleteTask(id);
    if (isTeamCloudActive) {
      await deleteCloudRow(sb.url, sb.anonKey, 'tasks', id);
    }
  };

  const saveBug = async (bug: BugReport) => {
    const saved = await api.upsertBug(bug);
    setBugs((prev) => {
      const exists = prev.some((b) => b.id === saved.id);
      return exists ? prev.map((b) => (b.id === saved.id ? saved : b)) : [saved, ...prev];
    });
    if (isTeamCloudActive && settings.teamId) {
      await pushCloudBug(sb.url, sb.anonKey, settings.teamId, saved);
    }
  };

  const removeBug = async (id: string) => {
    setBugs((prev) => prev.filter((b) => b.id !== id));
    await api.deleteBug(id);
    if (isTeamCloudActive) {
      await deleteCloudRow(sb.url, sb.anonKey, 'bugs', id);
    }
  };

  const saveFeedback = async (item: FeedbackItem) => {
    const saved = await api.upsertFeedback(item);
    setFeedback((prev) => {
      const exists = prev.some((f) => f.id === saved.id);
      return exists ? prev.map((f) => (f.id === saved.id ? saved : f)) : [...prev, saved];
    });
    if (isTeamCloudActive && settings.teamId) {
      await pushCloudFeedback(sb.url, sb.anonKey, settings.teamId, saved);
    }
  };

  const reorderFeedbackItems = async (reordered: FeedbackItem[]) => {
    setFeedback(reordered);
    await api.reorderFeedback(reordered.map((f) => f.id));
    if (isTeamCloudActive && settings.teamId) {
      await Promise.all(
        reordered.map((f) => pushCloudFeedback(sb.url, sb.anonKey, settings.teamId!, f))
      );
    }
  };

  const removeFeedback = async (id: string) => {
    setFeedback((prev) => prev.filter((f) => f.id !== id));
    await api.deleteFeedback(id);
    if (isTeamCloudActive) {
      await deleteCloudRow(sb.url, sb.anonKey, 'feedback_items', id);
    }
  };

  const handleCreateProject = async (args: {
    name: string;
    color: string;
    weeklyTargetHours: number;
    description: string;
  }) => {
    const created = await api.createProject(args);
    if (isTeamCloudActive && settings.teamId) {
      await pushCloudProject(sb.url, sb.anonKey, settings.teamId, created);
    }
    setProjects(await api.listProjects());
  };

  const handleRenameProject = async (project: ApprovedProject, newName: string) => {
    await api.updateProject({
      projectId: project.id,
      name: newName,
      weeklyTargetHours: project.weeklyTargetHours,
      description: project.description,
    });
    if (isTeamCloudActive && settings.teamId) {
      await pushCloudProject(sb.url, sb.anonKey, settings.teamId, { ...project, name: newName });
    }
    setProjects(await api.listProjects());
  };

  const handleDeleteProject = async (projectId: string) => {
    await api.deleteProject(projectId);
    if (isTeamCloudActive) {
      await deleteCloudRow(sb.url, sb.anonKey, 'projects', projectId);
    }
    setProjects(await api.listProjects());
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

    const created = await api.upsertTask({
      id: '',
      boardId: targetBoard?.id ?? null,
      projectId: item.projectId,
      milestoneId: null,
      title: item.title,
      description: `Converted from Gameplay Feedback (${item.category}):\n\n${item.body}`,
      status: targetCol,
      priority: 'medium',
      assignee: 'Unassigned',
      dueDate: null,
      estimatedHours: 2,
      trackedSeconds: 0,
      subtasks: [],
      githubPrUrl: '',
      createdAt: '',
    });
    const updatedFeedback: FeedbackItem = {
      ...item,
      status: 'converted',
      convertedTaskId: created.id,
    };
    await api.upsertFeedback(updatedFeedback);
    if (isTeamCloudActive && settings.teamId) {
      await Promise.all([
        pushCloudTask(sb.url, sb.anonKey, settings.teamId, created),
        pushCloudFeedback(sb.url, sb.anonKey, settings.teamId, updatedFeedback),
      ]);
    }
    setTasks((prev) => [created, ...prev]);
    setFeedback((prev) => prev.map((f) => (f.id === item.id ? updatedFeedback : f)));
    showToast(`Converted "${item.title}" to a task`);
  };

  const currentUserName = settings.userDisplayName || 'Studio Dev';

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
        setGitStatus(st);
        setGitCommits(log);
      } catch (err) {
        setGitError(err instanceof Error ? err.message : String(err));
      } finally {
        setGitLoading(false);
      }
    },
    [repoLocalPath]
  );

  // Resolve local repo path whenever active tracked repo changes
  useEffect(() => {
    if (!isTauriRuntime() || !activeRepoUrl) {
      setRepoLocalPath(null);
      setGitStatus(null);
      setGitCommits([]);
      return;
    }
    let cancelled = false;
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

  // Auto-refresh Git status when switching to GitHub/Dashboard/Reports (with fetch on GitHub tab)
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
              onAddRepo={handleAddRepo}
              onRemoveRepo={handleRemoveRepo}
              onEnsurePrimaryProject={async () => {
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
              }}
              onToast={showToast}
            />
          </div>
        </div>
      ) : (
        <div className="flex flex-1 min-h-0 overflow-hidden">
          <Sidebar
            active={section}
            onNavigate={setSection}
            status={status}
            manualActive={manualActive}
            manualElapsedSeconds={manualElapsedSeconds}
            onStopManual={() => void handleStopManualSession()}
            onTogglePause={handleTogglePause}
            settings={settings}
            counts={{
              tasks: tasks.filter((t) => t.status !== 'done').length,
              bugs: bugs.filter((b) => b.status !== 'fixed' && b.status !== 'closed').length,
              feedback: feedback.filter((f) => f.status === 'open').length,
              github: (gitStatus?.changes.length ?? 0) + (gitStatus?.behind ?? 0),
            }}
            onOpenContextMenu={setContextMenu}
          />

          <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
            <main className="flex-1 overflow-y-auto px-5 py-3.5 pixel-grid-bg">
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
              gitStatus={gitStatus}
              gitCommits={gitCommits}
              onNavigate={setSection}
            />
          )}

          {section === 'projects' && (
            <ProjectsView
              projects={projects}
              onCreateProject={handleCreateProject}
              onRenameProject={handleRenameProject}
              onDeleteProject={handleDeleteProject}
              onAddRepo={handleAddRepo}
              onRemoveRepo={handleRemoveRepo}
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
              onProjectConnected={async () => {
                const fresh = await api.getAppSettings();
                setSettings(fresh);
                await syncFromTeamCloud(fresh);
              }}
              onAddRepo={handleAddRepo}
              onRemoveRepo={handleRemoveRepo}
              onEnsurePrimaryProject={async () => {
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
              }}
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
              blenderConnectedInstances={blenderStatus?.connectedInstances ?? 0}
              onRefreshSettings={async () => {
                const fresh = await api.getAppSettings();
                setSettings(fresh);
                await syncFromTeamCloud(fresh);
              }}
              availableUpdate={availableUpdate}
              checkingUpdate={checkingUpdate}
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
        onNavigate={setSection}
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
