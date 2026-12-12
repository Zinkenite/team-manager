import { useCallback, useEffect, useState } from 'react';
import { Sidebar } from './components/Sidebar';
import { UpdateBanner } from './components/UpdateBanner';
import { CommandPalette } from './components/CommandPalette';
import { TrackerView } from './views/TrackerView';
import { DashboardView } from './views/DashboardView';
import { ProjectsView } from './views/ProjectsView';
import { TasksView } from './views/TasksView';
import { BugsView } from './views/BugsView';
import { FeedbackView } from './views/FeedbackView';
import { RoadmapView } from './views/RoadmapView';
import { TeamView } from './views/TeamView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';
import { api, isTauriRuntime } from './lib/tauri';
import { checkForAppUpdate, installAppUpdate, type UpdateInfo } from './lib/updater';
import {
  deleteCloudRow,
  fetchCloudBugs,
  fetchCloudFeedback,
  fetchCloudMilestones,
  fetchCloudProjects,
  fetchCloudTasks,
  fetchTeamPresence,
  fetchTeamRoster,
  getSupabaseClient,
  pushCloudBug,
  pushCloudFeedback,
  pushCloudMilestone,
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
  LivePresenceMember,
  ManualEntryInput,
  NavSection,
  RoadmapMilestone,
  StudioTask,
  TeamMemberProfile,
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
  const [section, setSection] = useState<NavSection>('tracker');
  const [status, setStatus] = useState<TrackerStatus>(DEFAULT_STATUS);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [projects, setProjects] = useState<ApprovedProject[]>([]);
  const [sessions, setSessions] = useState<TimeSession[]>([]);
  const [activityLog, setActivityLog] = useState<ActivityLogEntry[]>([]);
  const [blenderStatus, setBlenderStatus] = useState<BlenderBridgeStatus | null>(null);
  const [tasks, setTasks] = useState<StudioTask[]>([]);
  const [bugs, setBugs] = useState<BugReport[]>([]);
  const [feedback, setFeedback] = useState<FeedbackItem[]>([]);
  const [milestones, setMilestones] = useState<RoadmapMilestone[]>([]);
  const [livePresence, setLivePresence] = useState<LivePresenceMember[]>([]);
  const [roster, setRoster] = useState<TeamMemberProfile[]>([]);

  // UX polish: Command Palette, Toast notifications, and Auto-Updater state
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<UpdateInfo | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  const sb = resolveSupabaseConfig(settings.supabaseUrl, settings.supabaseAnonKey);
  const isTeamCloudActive = Boolean(sb.url && sb.anonKey && settings.userId && settings.teamId);

  const loadLocal = useCallback(async () => {
    if (!isTauriRuntime()) return;
    const [st, cfg, projs, sess, log, bl, tsk, bgs, fb, ms] = await Promise.all([
      api.getTrackerStatus(),
      api.getAppSettings(),
      api.listProjects(),
      api.listSessions(250),
      api.listActivityLog(50),
      api.getBlenderBridgeStatus(),
      api.listTasks(),
      api.listBugs(),
      api.listFeedback(),
      api.listMilestones(),
    ]);
    setStatus(st);
    setSettings(cfg);
    setProjects(projs);
    setSessions(sess);
    setActivityLog(log);
    setBlenderStatus(bl);
    setTasks(tsk);
    setBugs(bgs);
    setFeedback(fb);
    setMilestones(ms);
  }, []);

  const syncFromTeamCloud = useCallback(async (cfgObj?: AppSettings) => {
    const activeCfg = cfgObj ?? settings;
    const resolved = resolveSupabaseConfig(activeCfg.supabaseUrl, activeCfg.supabaseAnonKey);
    if (!resolved.url || !resolved.anonKey || !activeCfg.userId || !activeCfg.teamId) {
      setLivePresence([]);
      setRoster([]);
      return;
    }

    const [presence, members, cloudProjs, cloudTasks, cloudBugs, cloudFb, cloudMs] =
      await Promise.all([
        fetchTeamPresence(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchTeamRoster(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudProjects(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudTasks(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudBugs(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudFeedback(resolved.url, resolved.anonKey, activeCfg.teamId),
        fetchCloudMilestones(resolved.url, resolved.anonKey, activeCfg.teamId),
      ]);

    setLivePresence(presence);
    setRoster(members);
    setTasks(cloudTasks);
    setBugs(cloudBugs);
    setFeedback(cloudFb);
    setMilestones(cloudMs);

    // Mirror cloud-approved projects & repos into local SQLite so the Rust
    // Godot/Blender background tracker recognizes every team repo automatically!
    if (cloudProjs.length > 0 && isTauriRuntime()) {
      await api.syncCloudProjectsToLocal(cloudProjs);
      setProjects(await api.listProjects());
    }
  }, [settings]);

  useEffect(() => {
    void loadLocal();
  }, [loadLocal]);

  // Global keyboard shortcut: Ctrl+K / Cmd+K for Command Palette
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
          showToast('You are on the latest version of Runetrack.');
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

  // Full Supabase Realtime sync for presence, tasks, bugs, feedback, projects, milestones
  useEffect(() => {
    if (!isTeamCloudActive) return;

    void syncFromTeamCloud();

    const client = getSupabaseClient(sb.url, sb.anonKey);
    if (!client) return;

    const channel = client
      .channel(`runetrack-team-${settings.teamId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_presence' }, () => {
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
      .on('postgres_changes', { event: '*', schema: 'public', table: 'milestones' }, () => {
        void syncFromTeamCloud();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'projects' }, () => {
        void syncFromTeamCloud();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'project_repos' }, () => {
        void syncFromTeamCloud();
      })
      .subscribe();

    return () => {
      client.removeChannel(channel);
    };
  }, [isTeamCloudActive, sb.url, sb.anonKey, settings.teamId, syncFromTeamCloud]);

  // Unified save/delete handlers (optimistic UI + local SQLite + Supabase cloud sync)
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
      return exists ? prev.map((f) => (f.id === saved.id ? saved : f)) : [saved, ...prev];
    });
    if (isTeamCloudActive && settings.teamId) {
      await pushCloudFeedback(sb.url, sb.anonKey, settings.teamId, saved);
    }
  };

  const removeFeedback = async (id: string) => {
    setFeedback((prev) => prev.filter((f) => f.id !== id));
    await api.deleteFeedback(id);
    if (isTeamCloudActive) {
      await deleteCloudRow(sb.url, sb.anonKey, 'feedback_items', id);
    }
  };

  const saveMilestone = async (ms: RoadmapMilestone) => {
    const saved = await api.upsertMilestone(ms);
    setMilestones((prev) => {
      const exists = prev.some((m) => m.id === saved.id);
      return exists ? prev.map((m) => (m.id === saved.id ? saved : m)) : [saved, ...prev];
    });
    if (isTeamCloudActive && settings.teamId) {
      await pushCloudMilestone(sb.url, sb.anonKey, settings.teamId, saved);
    }
  };

  const removeMilestone = async (id: string) => {
    setMilestones((prev) => prev.filter((m) => m.id !== id));
    await api.deleteMilestone(id);
    if (isTeamCloudActive) {
      await deleteCloudRow(sb.url, sb.anonKey, 'milestones', id);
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

  const handleAddManualEntry = async (input: ManualEntryInput) => {
    await api.addManualEntry(input);
    const [sess, tsk] = await Promise.all([api.listSessions(250), api.listTasks()]);
    setSessions(sess);
    setTasks(tsk);
    showToast('Manual time entry logged');
  };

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
    const created = await api.upsertTask({
      id: '',
      projectId: item.projectId,
      milestoneId: null,
      title: item.title,
      description: `Converted from Gameplay Feedback (${item.category}):\n\n${item.body}`,
      status: 'todo',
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

  return (
    <div className="flex h-screen w-screen bg-[#0B0C0F] text-[#ECEEF4] overflow-hidden">
      <Sidebar
        active={section}
        onNavigate={setSection}
        status={status}
        onTogglePause={handleTogglePause}
        onOpenPalette={() => setPaletteOpen(true)}
        settings={settings}
        counts={{
          tasks: tasks.filter((t) => t.status !== 'done').length,
          bugs: bugs.filter((b) => b.status !== 'fixed' && b.status !== 'closed').length,
          feedback: feedback.filter((f) => f.status === 'open').length,
        }}
      />

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {!updateDismissed && (
          <UpdateBanner
            update={availableUpdate}
            installing={installingUpdate}
            progress={updateProgress}
            onInstall={handleInstallUpdate}
            onDismiss={() => setUpdateDismissed(true)}
          />
        )}

        <main className="flex-1 overflow-y-auto px-7 py-6">
          {section === 'tracker' && (
            <TrackerView
              status={status}
              projects={projects}
              sessions={sessions}
              activityLog={activityLog}
              blenderStatus={blenderStatus}
              onTogglePause={handleTogglePause}
              onAddManualEntry={handleAddManualEntry}
              onDeleteSession={handleDeleteSession}
              onRefreshBlender={async () => setBlenderStatus(await api.getBlenderBridgeStatus())}
              onSyncNow={handleSyncNow}
              onGoToProjects={() => setSection('projects')}
            />
          )}

          {section === 'dashboard' && (
            <DashboardView
              status={status}
              settings={settings}
              projects={projects}
              sessions={sessions}
              tasks={tasks}
              livePresence={livePresence}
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
              tasks={tasks}
              projects={projects}
              roster={roster}
              currentUserName={currentUserName}
              onSaveTask={saveTask}
              onDeleteTask={removeTask}
            />
          )}

          {section === 'bugs' && (
            <BugsView
              bugs={bugs}
              projects={projects}
              currentUserName={currentUserName}
              onSaveBug={saveBug}
              onDeleteBug={removeBug}
            />
          )}

          {section === 'feedback' && (
            <FeedbackView
              items={feedback}
              projects={projects}
              currentUserName={currentUserName}
              onSaveItem={saveFeedback}
              onDeleteItem={removeFeedback}
              onConvertToTask={handleConvertFeedbackToTask}
            />
          )}

          {section === 'roadmap' && (
            <RoadmapView
              milestones={milestones}
              projects={projects}
              onSaveMilestone={saveMilestone}
              onDeleteMilestone={removeMilestone}
            />
          )}

          {section === 'team' && (
            <TeamView
              settings={settings}
              roster={roster}
              onTeamConnected={async () => {
                const fresh = await api.getAppSettings();
                setSettings(fresh);
                await syncFromTeamCloud(fresh);
              }}
              onToast={showToast}
            />
          )}

          {section === 'reports' && <ReportsView sessions={sessions} />}

          {section === 'settings' && (
            <SettingsView
              settings={settings}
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

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onNavigate={setSection}
        onTogglePause={handleTogglePause}
        onCheckUpdates={() => void runUpdateCheck(true)}
        isPaused={status.isPaused}
      />

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-lg bg-[#1A1E2D] border border-[#323855] px-4 py-2.5 text-xs text-white shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
