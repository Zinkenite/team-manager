import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  FolderGit2,
  FolderSearch,
  GitBranch,
  KeyRound,
  LogIn,
  LogOut,
  Plus,
  Settings2,
  Shield,
  Sparkles,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  AppSettings,
  ApprovedProject,
  TeamMemberProfile,
} from '../types';
import { Modal } from '../components/Modal';
import { HackTrackIcon } from '../components/HackTrackIcon';
import {
  createProjectWithRepos,
  deleteCloudTeamProject,
  fetchTeamInviteCode,
  joinTeamByInviteCode,
  kickProjectMember,
  leaveProject,
  regenerateTeamInviteCode,
  resolveSupabaseConfig,
  sendPasswordReset,
  signInSupabase,
  signUpSupabase,
} from '../lib/supabase';
import { api, isTauriRuntime } from '../lib/tauri';

interface DraftRepo {
  normalizedUrl: string;
  rawUrl: string;
  label: string;
  localRoot?: string;
}

interface TeamViewProps {
  settings: AppSettings;
  projects: ApprovedProject[];
  roster: TeamMemberProfile[];
  forcedMode?: 'create' | 'join' | null;
  onCancelForcedMode?: () => void;
  onProjectConnected: () => Promise<void>;
  onProjectLeftOrDeleted: () => Promise<void>;
  onAddRepo: (projectId: string, rawUrl: string, label: string) => Promise<string>;
  onRemoveRepo: (repoId: string) => Promise<void>;
  onEnsurePrimaryProject: () => Promise<string>;
  onToast: (message: string) => void;
}

/** Extracts a HACK-XXXX-XXXX code even if someone pastes a full invite message. */
function extractInviteCode(raw: string): string {
  const match = raw.toUpperCase().match(/HACK-[A-Z0-9]{4}-[A-Z0-9]{4}/);
  if (match) return match[0];
  return raw.trim().toUpperCase();
}

export function TeamView({
  settings,
  projects,
  roster,
  forcedMode = null,
  onCancelForcedMode,
  onProjectConnected,
  onProjectLeftOrDeleted,
  onAddRepo,
  onRemoveRepo,
  onEnsurePrimaryProject,
  onToast,
}: TeamViewProps) {
  // Auth gate state (when not signed in)
  const [authIsSignup, setAuthIsSignup] = useState(false);
  const [email, setEmail] = useState(settings.userEmail ?? '');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState(settings.userDisplayName ?? '');
  const [resetSent, setResetSent] = useState<string | null>(null);

  // Project create / join state
  const [mode, setMode] = useState<'create' | 'join'>(forcedMode ?? 'create');
  const [joinInput, setJoinInput] = useState('');
  const [newProjectName, setNewProjectName] = useState('');
  const [draftRepos, setDraftRepos] = useState<DraftRepo[]>([]);
  const [draftRepoUrl, setDraftRepoUrl] = useState('');

  // Active project state
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedInviteMsg, setCopiedInviteMsg] = useState(false);
  const [addRepoUrl, setAddRepoUrl] = useState('');
  const [kickTarget, setKickTarget] = useState<TeamMemberProfile | null>(null);
  const [kicking, setKicking] = useState(false);
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [deleteProjModalOpen, setDeleteProjModalOpen] = useState(false);
  const [deleteProjConfirm, setDeleteProjConfirm] = useState('');

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cfg = resolveSupabaseConfig(settings.supabaseUrl, settings.supabaseAnonKey);

  const myMembership = roster.find((m) => m.userId === settings.userId);
  const isOwner = myMembership?.role === 'owner' || myMembership?.role === 'admin';
  const isStrictOwner = myMembership?.role === 'owner';

  const allTrackedRepos = projects.flatMap((p) => p.repos);
  const [paths, setPaths] = useState<Record<string,string | null>>({});
  const [highlight, setHighlight] = useState('');
  useEffect(() => {
    let current = true;
    void Promise.all(projects.flatMap(p => p.repos).map(async r =>
      [r.normalizedUrl, await api.getLocalRepoPath(r.normalizedUrl).catch(() => null)] as const))
      .then(rows => { if (current) setPaths(Object.fromEntries(rows)); });
    return () => {current = false;};
  }, [projects]);
  const reveal = (url:string) => {
    setHighlight(url);
    requestAnimationFrame(() => document.getElementById('remote-'+url)?.scrollIntoView({block:'nearest'}));
  };

  useEffect(() => {
    if (forcedMode) setMode(forcedMode);
  }, [forcedMode]);

  // Prefill Display Name on Sign Up from local git config user.name
  useEffect(() => {
    if (!settings.userId && authIsSignup && !displayName && isTauriRuntime()) {
      api
        .getLocalGitIdentity()
        .then((id) => {
          if (id.name) setDisplayName(id.name);
        })
        .catch(() => {});
    }
  }, [settings.userId, authIsSignup, displayName]);

  useEffect(() => {
    if (settings.teamId && cfg.url && cfg.anonKey) {
      fetchTeamInviteCode(cfg.url, cfg.anonKey, settings.teamId)
        .then(setInviteCode)
        .catch(() => {});
    }
  }, [settings.teamId, cfg.url, cfg.anonKey]);

  // ============================================================================
  // Auth Handlers (State 1: Not Signed In)
  // ============================================================================
  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setResetSent(null);
    setBusy(true);
    try {
      await api.updateAppSettings({
        supabaseUrl: cfg.url,
        supabaseAnonKey: cfg.anonKey,
        githubRepo: settings.githubRepo,
        weeklyTargetHours: settings.weeklyTargetHours || 20,
      });

      let auth;
      if (authIsSignup) {
        try {
          const res = await signUpSupabase(
            cfg.url,
            cfg.anonKey,
            email.trim(),
            password,
            displayName.trim() || email.split('@')[0]
          );
          if (res.needsEmailConfirm || !res.session) {
            setErrorMsg(
              'Check your email to confirm your account, then sign in below.'
            );
            setAuthIsSignup(false);
            return;
          }
          auth = res.session;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (/already registered|already exists/i.test(msg)) {
            auth = await signInSupabase(cfg.url, cfg.anonKey, email.trim(), password);
          } else {
            throw err;
          }
        }
      } else {
        auth = await signInSupabase(cfg.url, cfg.anonKey, email.trim(), password);
      }

      await api.saveAuthSession(auth);
      setPassword('');
      await onProjectConnected();
      if (auth.teamId) {
        onToast(`Welcome back! Connected to "${auth.teamName}".`);
      } else {
        onToast(`Signed in as ${auth.displayName}.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleForgotPassword = async () => {
    setErrorMsg(null);
    setResetSent(null);
    if (!email.trim()) {
      setErrorMsg('Enter your email address first, then click Forgot password.');
      return;
    }
    setBusy(true);
    try {
      await sendPasswordReset(cfg.url, cfg.anonKey, email.trim());
      setResetSent(`Password reset link sent to ${email.trim()}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // ============================================================================
  // Project Create / Join Handlers
  // ============================================================================
  const handleScanDraftRepo = async () => {
    setErrorMsg(null);
    try {
      const folder = await api.pickFolder(
        'Select a Git repository folder to track (Godot / Blender)'
      );
      if (!folder) return;
      const info = await api.inspectLocalGitFolder(folder);
      if (!info.rawUrl || !info.normalizedUrl) {
        setErrorMsg(
          `Found Git repo at ${info.repoRoot}, but it has no remote origin URL configured.`
        );
        return;
      }
      if (draftRepos.some((r) => r.normalizedUrl === info.normalizedUrl)) {
        onToast('That repository is already in your tracked list.');
        return;
      }
      setDraftRepos((prev) => [
        ...prev,
        {
          normalizedUrl: info.normalizedUrl!,
          rawUrl: info.rawUrl!,
          label: info.suggestedName,
          localRoot: info.repoRoot,
        },
      ]);
      if (!newProjectName.trim()) {
        setNewProjectName(info.suggestedName);
      }
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleAddDraftRepoUrl = async () => {
    setErrorMsg(null);
    const raw = draftRepoUrl.trim();
    if (!raw) return;
    const normalized = await api.previewNormalizedGitUrl(raw);
    if (!normalized) {
      setErrorMsg('Enter a valid Git repository URL (e.g. https://github.com/org/repo.git).');
      return;
    }
    if (draftRepos.some((r) => r.normalizedUrl === normalized)) {
      setDraftRepoUrl('');
      return;
    }
    const label = normalized.split('/').pop() || 'Tracked Repo';
    setDraftRepos((prev) => [...prev, { normalizedUrl: normalized, rawUrl: raw, label }]);
    setDraftRepoUrl('');
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setBusy(true);
    try {
      if (!newProjectName.trim()) throw new Error('Enter a project name.');
      const created = await createProjectWithRepos(
        cfg.url,
        cfg.anonKey,
        newProjectName.trim(),
        draftRepos
      );

      // Remember any scanned local folders immediately so the GitHub tab works right away!
      for (const r of draftRepos) {
        if (r.localRoot) {
          await api.setLocalRepoPath(r.normalizedUrl, r.localRoot).catch(() => {});
        }
      }

      await api.saveAuthSession({
        userId: settings.userId!,
        email: settings.userEmail ?? '',
        displayName: settings.userDisplayName ?? 'Owner',
        accessToken: settings.accessToken ?? '',
        refreshToken: settings.refreshToken ?? null,
        teamId: created.teamId,
        teamName: created.teamName,
      });

      if (created.projectId && draftRepos.length > 0) {
        await api.syncCloudProjectsToLocal([
          {
            id: created.projectId,
            name: created.teamName,
            slug: created.teamName.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
            color: '#10B981',
            weeklyTargetHours: 20,
            description: '',
            createdAt: new Date().toISOString(),
            repos: draftRepos.map((r) => ({
              id: crypto.randomUUID(),
              projectId: created.projectId,
              normalizedUrl: r.normalizedUrl,
              rawUrl: r.rawUrl,
              rootCommit: null,
              label: r.label,
              createdAt: new Date().toISOString(),
            })),
          },
        ]);
      }

      setInviteCode(created.inviteCode);
      setNewProjectName('');
      setDraftRepos([]);
      await onProjectConnected();
      onCancelForcedMode?.();
      onToast(`Project "${created.teamName}" is live!`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleJoinProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setBusy(true);
    try {
      const code = extractInviteCode(joinInput);
      if (!code) throw new Error('Enter a project invite code (e.g. HACK-7K4M-9X2P).');

      const joined = await joinTeamByInviteCode(cfg.url, cfg.anonKey, code);

      await api.saveAuthSession({
        userId: settings.userId!,
        email: settings.userEmail ?? '',
        displayName: settings.userDisplayName ?? 'Member',
        accessToken: settings.accessToken ?? '',
        refreshToken: settings.refreshToken ?? null,
        teamId: joined.teamId,
        teamName: joined.teamName,
      });

      setInviteCode(joined.inviteCode);
      setJoinInput('');
      await onProjectConnected();
      onCancelForcedMode?.();
      onToast(`Joined "${joined.teamName}"! Tracked repos synced automatically.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  // ============================================================================
  // Active Project Actions (State 3)
  // ============================================================================
  const handleScanRepoIntoActiveProject = async () => {
    setErrorMsg(null);
    try {
      const folder = await api.pickFolder('Select a local Git repository folder to track');
      if (!folder) return;
      const info = await api.inspectLocalGitFolder(folder);
      if (!info.rawUrl || !info.normalizedUrl) {
        setErrorMsg(`No remote origin URL found in ${info.repoRoot}.`);
        return;
      }
      const projId = await onEnsurePrimaryProject();
      const existing = allTrackedRepos.find(r => r.normalizedUrl === info.normalizedUrl);
      const norm = existing?.normalizedUrl ?? await onAddRepo(projId, info.rawUrl, info.suggestedName);
      // Also save local folder path immediately so the GitHub tab connects without asking again
      await api.setLocalRepoPath(norm, info.repoRoot);
      setPaths(p => ({...p,[norm]:info.repoRoot}));
      window.dispatchEvent(new Event('hacktrack:repo-linked'));
      reveal(norm); onToast('Repository saved locally · ' + norm);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleBindRepoUrlIntoActiveProject = async () => {
    setErrorMsg(null);
    const raw = addRepoUrl.trim();
    if (!raw) return;
    try {
      const projId = await onEnsurePrimaryProject();
      const normalized = await api.previewNormalizedGitUrl(raw);
      if (normalized && allTrackedRepos.some(r => r.normalizedUrl === normalized)) {
        reveal(normalized); onToast('Already tracked · highlighted below'); return;
      }
      const label = raw.split('/').pop()?.replace(/\.git$/i, '') || 'Tracked Repo';
      const norm = await onAddRepo(projId, raw, label);
      setAddRepoUrl('');
      reveal(norm); onToast('Repository saved locally · ' + norm);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleConfirmKick = async () => {
    if (!kickTarget || !settings.teamId) return;
    setKicking(true);
    setErrorMsg(null);
    try {
      await kickProjectMember(cfg.url, cfg.anonKey, settings.teamId, kickTarget.userId);
      const kickedName = kickTarget.displayName;
      setKickTarget(null);
      await onProjectConnected();
      onToast(`Removed ${kickedName} from the project.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setKickTarget(null);
    } finally {
      setKicking(false);
    }
  };

  const handleConfirmLeave = async () => {
    if (!settings.teamId) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await leaveProject(cfg.url, cfg.anonKey, settings.teamId);
      setLeaveModalOpen(false);
      await onProjectLeftOrDeleted();
      onToast(`Left "${settings.teamName}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setLeaveModalOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeleteProject = async () => {
    if (!settings.teamId) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await deleteCloudTeamProject(cfg.url, cfg.anonKey, settings.teamId);
      setDeleteProjModalOpen(false);
      setDeleteProjConfirm('');
      await onProjectLeftOrDeleted();
      onToast(`Deleted project "${settings.teamName}".`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      setDeleteProjModalOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const handleCopyInviteCode = async () => {
    if (!inviteCode) return;
    await navigator.clipboard.writeText(inviteCode);
    setCopiedCode(true);
    onToast(`Copied invite code ${inviteCode}`);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleCopyInviteMessage = async () => {
    if (!inviteCode) return;
    const msg = `Join ${settings.teamName || 'our project'} in HackTrack with invite code: ${inviteCode}`;
    await navigator.clipboard.writeText(msg);
    setCopiedInviteMsg(true);
    onToast('Copied invite message!');
    setTimeout(() => setCopiedInviteMsg(false), 2200);
  };

  const handleRotateCode = async () => {
    if (!settings.teamId || !cfg.url || !cfg.anonKey) return;
    try {
      const next = await regenerateTeamInviteCode(cfg.url, cfg.anonKey, settings.teamId);
      setInviteCode(next);
      onToast(`Invite code rotated to ${next}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  // ============================================================================
  // STATE 1: NOT SIGNED IN — Centered Sign In / Create Account
  // ============================================================================
  if (!settings.userId) {
    return (
      <div className="h-full flex items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-xl bg-[#101814] border border-[#263F32] overflow-hidden pixel-surface">
          <div className="h-[3px] w-full pixel-gradient-bar" />
          <form onSubmit={handleAuthSubmit} className="p-6 space-y-4">
            <div className="text-center space-y-1.5">
              <div className="flex justify-center mb-2">
                <HackTrackIcon size={40} />
              </div>
              <h1 className="text-lg font-semibold text-white">
                {authIsSignup ? 'Create HackTrack Account' : 'Sign In to HackTrack'}
              </h1>
              <p className="text-xs text-[#779384]">
                {authIsSignup
                  ? 'Sign up to create or join a game dev project'
                  : 'Sign in to access your project, boards, and team sync'}
              </p>
            </div>

            {errorMsg && (
              <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-300">
                {errorMsg}
              </div>
            )}
            {resetSent && (
              <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-xs text-emerald-300">
                {resetSent}
              </div>
            )}

            <div className="space-y-3">
              {authIsSignup && (
                <div>
                  <label className="block text-[11px] text-[#7F9B8C] mb-1">Display Name</label>
                  <input
                    type="text"
                    required
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="Your name"
                    className="w-full h-9 rounded-lg ht-input px-3 text-xs text-white"
                  />
                </div>
              )}
              <div>
                <label className="block text-[11px] text-[#7F9B8C] mb-1">Email</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full h-9 rounded-lg ht-input px-3 text-xs text-white"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] text-[#7F9B8C]">Password</label>
                  {!authIsSignup && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleForgotPassword()}
                      className="text-[11px] text-[#6E8A7B] hover:text-[#34D399] cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full h-9 rounded-lg ht-input px-3 text-xs text-white"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full h-9 flex items-center justify-center gap-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
            >
              <LogIn className="w-3.5 h-3.5" />
              {busy
                ? authIsSignup
                  ? 'Creating Account...'
                  : 'Signing In...'
                : authIsSignup
                  ? 'Create Account'
                  : 'Sign In'}
            </button>

            <div className="text-center pt-1">
              <button
                type="button"
                onClick={() => {
                  setAuthIsSignup((v) => !v);
                  setErrorMsg(null);
                  setResetSent(null);
                }}
                className="text-xs text-[#779384] hover:text-[#A7F3D0] cursor-pointer"
              >
                {authIsSignup
                  ? 'Already have an account? Sign in'
                  : 'Need an account? Create one'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // ============================================================================
  // STATE 2: CREATE / JOIN PROJECT (No project yet OR adding a new project)
  // ============================================================================
  if (!settings.teamId || forcedMode) {
    return (
      <div className="max-w-2xl mx-auto space-y-4 pt-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-white">
              {mode === 'create' ? 'Create Project' : 'Join Project'}
            </h1>
            <p className="text-xs text-[#779384] mt-0.5">
              {mode === 'create'
                ? 'Set up your project and pick your Git repo — tracking and GitHub connect automatically.'
                : 'Paste the short invite code from your project owner (HACK-XXXX-XXXX).'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            {forcedMode && onCancelForcedMode && (
              <button
                type="button"
                onClick={onCancelForcedMode}
                className="h-8 px-3 rounded-lg bg-[#14201A] hover:bg-[#1D2F25] border border-[#243B2F] text-xs text-[#C8DDD2] cursor-pointer"
              >
                Back
              </button>
            )}
            <div className="h-8 flex items-center rounded-lg bg-[#0D1511] border border-[#21362B] p-0.5">
              <button
                type="button"
                onClick={() => {
                  setMode('create');
                  setErrorMsg(null);
                }}
                className={`h-7 px-3 rounded-md text-xs cursor-pointer transition-colors ${
                  mode === 'create'
                    ? 'ht-seg-active'
                    : 'text-[#7F9B8C] hover:text-white border border-transparent'
                }`}
              >
                Create Project
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('join');
                  setErrorMsg(null);
                }}
                className={`h-7 px-3 rounded-md text-xs cursor-pointer transition-colors ${
                  mode === 'join'
                    ? 'ht-seg-active'
                    : 'text-[#7F9B8C] hover:text-white border border-transparent'
                }`}
              >
                Join Project
              </button>
            </div>
          </div>
        </div>

        {errorMsg && (
          <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">
            {errorMsg}
          </div>
        )}

        <div className="rounded-xl bg-[#101814] border border-[#263F32] p-5 pixel-surface">
          {mode === 'create' ? (
            <form onSubmit={handleCreateProject} className="space-y-4">
              <div>
                <label className="block text-[11px] text-[#7F9B8C] mb-1">Project Name</label>
                <input
                  type="text"
                  required
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  placeholder="e.g. My Studio Project"
                  className="w-full h-9 rounded-lg ht-input px-3 text-xs text-white"
                />
              </div>

              <div className="rounded-lg bg-[#0B120E] border border-[#1E3127] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium text-white flex items-center gap-1.5">
                      <FolderGit2 className="w-3.5 h-3.5 text-[#34D399]" />
                      Repositories to Track (Godot &amp; Blender)
                    </div>
                    <div className="text-[11px] text-[#698576]">
                      Teammates inherit these automatically on join. Scanning a local folder also links the GitHub tab.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleScanDraftRepo}
                    className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/40 text-xs font-medium text-[#A7F3D0] shrink-0 cursor-pointer"
                  >
                    <FolderSearch className="w-3.5 h-3.5" />
                    Scan Local Folder
                  </button>
                </div>

                {draftRepos.length > 0 && (
                  <div className="space-y-1.5">
                    {draftRepos.map((r) => (
                      <div
                        key={r.normalizedUrl}
                        className="flex items-center justify-between rounded-lg bg-[#101814] border border-[#1F3228] px-3 py-1.5 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <GitBranch className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                          <span className="font-mono text-[#DDECE4] truncate">
                            {r.normalizedUrl} · {paths[r.normalizedUrl] || "No local folder"}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftRepos((prev) =>
                              prev.filter((x) => x.normalizedUrl !== r.normalizedUrl)
                            )
                          }
                          className="p-1 text-[#5A7667] hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={draftRepoUrl}
                    onChange={(e) => setDraftRepoUrl(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddDraftRepoUrl();
                      }
                    }}
                    placeholder="Or paste GitHub repo URL (https://github.com/org/repo.git)..."
                    className="flex-1 h-8 rounded-lg ht-input px-3 text-xs font-mono text-white placeholder-[#486355]"
                  />
                  <button
                    type="button"
                    onClick={handleAddDraftRepoUrl}
                    className="h-8 flex items-center gap-1 px-3 rounded-lg bg-[#1A2B22] hover:bg-[#233A2E] border border-[#263E31] text-xs text-white cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full h-9 flex items-center justify-center gap-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {busy ? 'Creating Project...' : 'Create Project'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleJoinProject} className="space-y-4">
              <div>
                <label className="block text-[11px] text-[#7F9B8C] mb-1">
                  Project Invite Code
                </label>
                <input
                  type="text"
                  required
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                  placeholder="HACK-7K4M-9X2P"
                  className="w-full h-9 rounded-lg ht-input px-3 text-xs font-mono text-white tracking-wide"
                />
                <p className="text-[11px] text-[#668273] mt-1.5">
                  Paste the invite code (or full invite message) from your teammate.
                </p>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full h-9 flex items-center justify-center gap-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {busy ? 'Joining Project...' : 'Join Project'}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  // ============================================================================
  // STATE 3: ACTIVE PROJECT — Clean Invite Code, Members, Owner Repos, Leave/Delete
  // ============================================================================
  return (
    <div className="space-y-4 max-w-4xl mx-auto w-full">
      {errorMsg && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Active Project Connected Status Card */}
      <div className="rounded-xl bg-[#101814] border border-[#264234] overflow-hidden pixel-surface">
        <div className="h-[3px] w-full pixel-gradient-bar" />
        <div className="p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
                <CheckCircle2 className="w-3 h-3" />
                Active Project
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] uppercase px-2 py-0.5 rounded bg-[#1A2B22] text-[#A7F3D0] font-mono">
                <Shield className="w-3 h-3 text-[#34D399]" />
                {myMembership?.role ?? 'Checking role…'}
              </span>
              <span className="text-[11px] text-[#708C7D]">
                · Tracking {allTrackedRepos.length} repo{allTrackedRepos.length === 1 ? '' : 's'}
              </span>
            </div>

            <h1 className="text-xl font-semibold tracking-tight text-white">
              {settings.teamName || 'Active Project'}
            </h1>

            <div className="flex items-center gap-2 text-xs text-[#7C9889]">
              <KeyRound className="w-3.5 h-3.5 text-[#34D399]" />
              <span>Invite Code:</span>
              <button
                onClick={handleCopyInviteCode}
                title="Click to copy invite code"
                className="font-mono text-[#A7F3D0] font-semibold hover:underline cursor-pointer"
              >
                {inviteCode || 'Loading...'}
              </button>
              {copiedCode && <span className="text-emerald-400">Copied!</span>}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={handleCopyInviteCode}
              disabled={!inviteCode}
              className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
            >
              {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedCode ? 'Copied Code!' : 'Copy Invite Code'}
            </button>
            <button
              onClick={handleCopyInviteMessage}
              disabled={!inviteCode}
              className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-[#1A2B22] hover:bg-[#263E31] border border-[#2C493A] disabled:opacity-40 text-xs text-[#CFE2D8] cursor-pointer"
            >
              {copiedInviteMsg ? 'Copied Message!' : 'Copy Invite Message'}
            </button>
            {isOwner && (
              <button
                onClick={handleRotateCode}
                title="Generate a new invite code (invalidates old code)"
                className="h-8 px-3 rounded-lg bg-[#14201A] hover:bg-[#1E3127] border border-[#243B2F] text-xs text-[#9BB5A7] hover:text-white cursor-pointer"
              >
                Rotate
              </button>
            )}
          </div>
        </div>

        {!isOwner && allTrackedRepos.length > 0 && (
          <div className="px-4 py-2.5 border-t border-[#1C2E24] bg-[#0C130F] flex flex-wrap items-center gap-2 text-xs">
            <span className="text-[#708C7D] text-[11px]">Auto-tracked repos:</span>
            {allTrackedRepos.map((r) => (
              <span
                key={r.id}
                className="inline-flex items-center gap-1.5 font-mono text-[11px] px-2 py-0.5 rounded bg-[#132019] border border-[#22382C] text-[#BDD5C8]"
              >
                <GitBranch className="w-3 h-3 text-[#34D399]" />
                {r.normalizedUrl}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Project Members (with Owner Kick button) */}
      <div className="rounded-xl bg-[#101814] border border-[#1F3228] overflow-hidden pixel-surface">
        <div className="px-4 py-3 border-b border-[#1D2F25] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#34D399]" />
            <h2 className="text-sm font-semibold text-white">
              Members ({roster.length || 1})
            </h2>
          </div>
        </div>
        <div className="divide-y divide-[#1A2B22]">
          {(roster.length > 0
            ? roster
            : [
                {
                  userId: settings.userId ?? 'me',
                  displayName: settings.userDisplayName || 'You',
                  email: settings.userEmail || '',
                  role: 'owner' as const,
                  availability: 'available' as const,
                  weeklyTargetHours: settings.weeklyTargetHours || 20,
                },
              ]
          ).map((member) => {
            const canKick =
              isOwner && member.userId !== settings.userId && member.role !== 'owner';
            return (
              <div
                key={member.userId}
                className="px-4 py-2.5 flex items-center justify-between gap-4"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-8 h-8 rounded-md bg-[#1D3026] border border-[#2D4B3B] flex items-center justify-center text-xs font-mono font-semibold text-[#A7F3D0] shrink-0">
                    {member.displayName.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-white truncate">
                        {member.displayName}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#1A2B22] text-[#93AFA0]">
                        <Shield className="w-2.5 h-2.5 text-[#10B981]" />
                        {member.role}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#678374] truncate">{member.email}</div>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0 text-xs">
                  <span className="font-mono text-[#A8C3B5]">{member.weeklyTargetHours}h / wk</span>
                  {canKick && (
                    <button
                      onClick={() => setKickTarget(member)}
                      title={`Remove ${member.displayName} from project`}
                      className="h-7 flex items-center gap-1 px-2 rounded-md bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-[11px] cursor-pointer"
                    >
                      <UserMinus className="w-3 h-3" /> Kick
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Owner-Only Tracked Git Repositories */}
      {isOwner && (
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-4 space-y-3 pixel-surface">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#1C2E24]">
            <div className="flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-[#34D399]" />
              <h2 className="text-sm font-semibold text-white">
                Tracked Git Repositories ({allTrackedRepos.length})
              </h2>
              <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#1A2B22] text-[#6EE7B7] font-mono">
                Owner Only
              </span>
            </div>
            <button
              onClick={handleScanRepoIntoActiveProject}
              className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/40 text-xs font-medium text-[#A7F3D0] cursor-pointer"
            >
              <FolderSearch className="w-3.5 h-3.5" />
              Scan Local Folder
            </button>
          </div>

          {allTrackedRepos.length > 0 && (
            <div className="space-y-1.5">
              {allTrackedRepos.map((repo) => (
                <div
                  key={repo.id} id={'remote-'+repo.normalizedUrl}
                  style={highlight === repo.normalizedUrl ? {outline:'2px solid #34d399'} : undefined}
                  className="flex items-center justify-between rounded-lg bg-[#0A100D] border border-[#1D2F25] px-3 py-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <GitBranch className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs font-mono text-[#DDECE4] truncate">
                        {repo.normalizedUrl}
                      </div>
                      <div className="text-[11px] text-[#607C6D] truncate">{paths[repo.normalizedUrl] || 'Shared remote · no local folder on this PC'}</div>
                    </div>
                  </div>
                  <button
                    onClick={() => onRemoveRepo(repo.id)}
                    className="p-1 text-[#5A7667] hover:text-rose-400 cursor-pointer"
                    title="Remove tracked repository"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex gap-2">
            <input
              type="text"
              value={addRepoUrl}
              onChange={(e) => setAddRepoUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleBindRepoUrlIntoActiveProject();
                }
              }}
              placeholder="Add Git URL (https://github.com/org/repo.git) and press Enter..."
              className="flex-1 h-8 rounded-lg ht-input px-3 text-xs font-mono text-white placeholder-[#486355]"
            />
            <button
              type="button"
              onClick={handleBindRepoUrlIntoActiveProject}
              disabled={!addRepoUrl.trim()}
              className="h-8 px-3.5 rounded-lg bg-[#1F3329] hover:bg-[#2B4738] border border-[#2C4A3A] disabled:opacity-40 text-xs font-medium text-white cursor-pointer"
            >
              Add Repo
            </button>
          </div>
        </div>
      )}

      {/* Danger / Membership Zone: Leave Project (Member) or Delete Project (Owner) */}
      <div className="flex items-center justify-end gap-2 pt-1">
        {!myMembership ? null : !isStrictOwner ? (
          <button
            type="button"
            onClick={() => setLeaveModalOpen(true)}
            className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-xs cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Leave Project
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setDeleteProjConfirm('');
              setDeleteProjModalOpen(true);
            }}
            className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-xs cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Delete Project
          </button>
        )}
      </div>

      {/* Kick Member Confirmation Modal */}
      <Modal
        open={Boolean(kickTarget)}
        title="Remove Project Member"
        onClose={() => setKickTarget(null)}
        maxWidthClass="max-w-md"
      >
        {kickTarget && (
          <div className="space-y-4">
            <p className="text-xs text-[#C4DACF] leading-relaxed">
              Are you sure you want to remove{' '}
              <strong className="text-white">{kickTarget.displayName}</strong> ({kickTarget.email})
              from <strong className="text-white">{settings.teamName}</strong>?
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setKickTarget(null)}
                className="h-8 px-3.5 rounded-lg bg-[#1A2B22] hover:bg-[#243B2F] text-xs text-[#CFE2D8] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={kicking}
                onClick={() => void handleConfirmKick()}
                className="h-8 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-xs font-medium text-white cursor-pointer"
              >
                {kicking ? 'Removing...' : 'Remove Member'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Leave Project Modal */}
      <Modal
        open={leaveModalOpen}
        title="Leave Project"
        onClose={() => setLeaveModalOpen(false)}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-xs text-[#C4DACF] leading-relaxed">
            Leave <strong className="text-white">{settings.teamName}</strong>? You can rejoin later
            with an invite code.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setLeaveModalOpen(false)}
              className="h-8 px-3.5 rounded-lg bg-[#1A2B22] hover:bg-[#243B2F] text-xs text-[#CFE2D8] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleConfirmLeave()}
              className="h-8 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-xs font-medium text-white cursor-pointer"
            >
              {busy ? 'Leaving...' : 'Leave Project'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Delete Project Modal (Owner Only) */}
      <Modal
        open={deleteProjModalOpen}
        title="Delete Project Permanently"
        onClose={() => setDeleteProjModalOpen(false)}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-xs text-[#C4DACF] leading-relaxed">
            This permanently deletes <strong className="text-white">{settings.teamName}</strong> and
            all of its boards, tasks, bugs, feedback, and tracked repositories for every member.
          </p>
          <div>
            <label className="block text-[11px] text-[#7F9B8C] mb-1">
              Type <span className="font-mono text-rose-300">{settings.teamName}</span> to confirm
            </label>
            <input
              type="text"
              value={deleteProjConfirm}
              onChange={(e) => setDeleteProjConfirm(e.target.value)}
              placeholder={settings.teamName || ''}
              className="w-full h-9 rounded-lg ht-input px-3 text-xs font-mono text-white"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setDeleteProjModalOpen(false)}
              className="h-8 px-3.5 rounded-lg bg-[#1A2B22] hover:bg-[#243B2F] text-xs text-[#CFE2D8] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleteProjConfirm.trim() !== (settings.teamName || '').trim() || busy}
              onClick={() => void handleConfirmDeleteProject()}
              className="h-8 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-xs font-medium text-white cursor-pointer"
            >
              {busy ? 'Deleting...' : 'Delete Project'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
