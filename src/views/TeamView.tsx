import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  FolderGit2,
  FolderSearch,
  GitBranch,
  GitCommit,
  GitPullRequest,
  KeyRound,
  Plus,
  RefreshCw,
  Settings2,
  Shield,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  AppSettings,
  ApprovedProject,
  GitHubCommitItem,
  GitHubPullRequestItem,
  TeamMemberProfile,
} from '../types';
import {
  createProjectWithRepos,
  decodeInviteToken,
  encodeInviteToken,
  fetchGitHubActivity,
  fetchTeamInviteCode,
  joinTeamByInviteCode,
  regenerateTeamInviteCode,
  resolveSupabaseConfig,
  signInSupabase,
  signUpSupabase,
} from '../lib/supabase';
import { api } from '../lib/tauri';
import { formatShortDateTime } from '../lib/format';

interface DraftRepo {
  normalizedUrl: string;
  rawUrl: string;
  label: string;
}

interface TeamViewProps {
  settings: AppSettings;
  projects: ApprovedProject[];
  roster: TeamMemberProfile[];
  onProjectConnected: () => Promise<void>;
  onAddRepo: (projectId: string, rawUrl: string, label: string) => Promise<string>;
  onRemoveRepo: (repoId: string) => Promise<void>;
  onEnsurePrimaryProject: () => Promise<string>;
  onToast: (message: string) => void;
}

export function TeamView({
  settings,
  projects,
  roster,
  onProjectConnected,
  onAddRepo,
  onRemoveRepo,
  onEnsurePrimaryProject,
  onToast,
}: TeamViewProps) {
  const [commits, setCommits] = useState<GitHubCommitItem[]>([]);
  const [pulls, setPulls] = useState<GitHubPullRequestItem[]>([]);
  const [loadingGh, setLoadingGh] = useState(false);

  // Project invite & onboarding state
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [mode, setMode] = useState<'create' | 'join' | 'signin'>('create');

  // Join form
  const [joinInput, setJoinInput] = useState('');
  const [email, setEmail] = useState(settings.userEmail ?? '');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState(settings.userDisplayName ?? '');
  const [isNewAccount, setIsNewAccount] = useState(!settings.userId);

  // Create Project form + tracked repos
  const [newProjectName, setNewProjectName] = useState('');
  const [draftRepos, setDraftRepos] = useState<DraftRepo[]>([]);
  const [draftRepoUrl, setDraftRepoUrl] = useState('');

  // Owner Project Settings state
  const [addRepoUrl, setAddRepoUrl] = useState('');
  const [projectGithubRepo, setProjectGithubRepo] = useState(settings.githubRepo);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cfg = resolveSupabaseConfig(settings.supabaseUrl, settings.supabaseAnonKey);

  // Determine if current user is Owner of the active project
  const myMembership = roster.find((m) => m.userId === settings.userId);
  const isOwner = !myMembership || myMembership.role === 'owner' || myMembership.role === 'admin';

  // Auto-derive a default GitHub repo from the first tracked github.com repo if not explicitly set
  const allTrackedRepos = projects.flatMap((p) => p.repos);
  const derivedGithubSlug = (() => {
    if (settings.githubRepo.trim()) return settings.githubRepo.trim();
    const ghRepo = allTrackedRepos.find((r) => r.normalizedUrl.startsWith('github.com/'));
    return ghRepo ? ghRepo.normalizedUrl.replace(/^github\.com\//, '') : '';
  })();

  useEffect(() => {
    setProjectGithubRepo(settings.githubRepo);
  }, [settings.githubRepo]);

  useEffect(() => {
    if (settings.teamId && cfg.url && cfg.anonKey) {
      fetchTeamInviteCode(cfg.url, cfg.anonKey, settings.teamId)
        .then(setInviteCode)
        .catch(() => {});
    }
  }, [settings.teamId, cfg.url, cfg.anonKey]);

  const loadGitHub = async () => {
    if (!derivedGithubSlug) return;
    setLoadingGh(true);
    try {
      const data = await fetchGitHubActivity(derivedGithubSlug);
      setCommits(data.commits);
      setPulls(data.pulls);
    } finally {
      setLoadingGh(false);
    }
  };

  useEffect(() => {
    if (settings.teamId && derivedGithubSlug) {
      void loadGitHub();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.teamId, derivedGithubSlug]);

  const decodedPreview = decodeInviteToken(joinInput);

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

  const ensureAuth = async (targetUrl: string, targetKey: string) => {
    if (settings.userId && settings.accessToken && cfg.url === targetUrl) {
      return {
        userId: settings.userId,
        email: settings.userEmail ?? email,
        displayName: settings.userDisplayName ?? displayName,
        accessToken: settings.accessToken,
      };
    }

    if (isNewAccount) {
      try {
        const res = await signUpSupabase(
          targetUrl,
          targetKey,
          email.trim(),
          password,
          displayName.trim() || email.split('@')[0]
        );
        if (res.needsEmailConfirm || !res.session) {
          throw new Error(
            'Account created! Confirm your email (or disable Confirm Email in Supabase Auth), then try again.'
          );
        }
        return res.session;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        // If user already exists on Supabase, seamlessly sign them in instead of failing!
        if (/already registered|already exists/i.test(msg)) {
          return await signInSupabase(targetUrl, targetKey, email.trim(), password);
        }
        throw err;
      }
    }

    return await signInSupabase(targetUrl, targetKey, email.trim(), password);
  };

  const handleSignInExisting = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setBusy(true);
    try {
      const auth = await signInSupabase(cfg.url, cfg.anonKey, email.trim(), password);
      await api.updateAppSettings({
        supabaseUrl: cfg.url,
        supabaseAnonKey: cfg.anonKey,
        discordWebhookUrl: settings.discordWebhookUrl,
        githubRepo: settings.githubRepo,
        weeklyTargetHours: settings.weeklyTargetHours || 20,
      });
      await api.saveAuthSession(auth);
      await onProjectConnected();
      if (auth.teamId) {
        onToast(`Welcome back! Restored project "${auth.teamName}".`);
      } else {
        setMode('create');
        onToast(`Signed in as ${auth.displayName}. Now create or join a project.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setBusy(true);
    try {
      if (!newProjectName.trim()) throw new Error('Enter a project name.');

      await api.updateAppSettings({
        supabaseUrl: cfg.url,
        supabaseAnonKey: cfg.anonKey,
        discordWebhookUrl: settings.discordWebhookUrl,
        githubRepo: settings.githubRepo,
        weeklyTargetHours: settings.weeklyTargetHours || 20,
      });

      const auth = await ensureAuth(cfg.url, cfg.anonKey);
      const created = await createProjectWithRepos(
        cfg.url,
        cfg.anonKey,
        newProjectName.trim(),
        draftRepos
      );

      await api.saveAuthSession({
        userId: auth.userId,
        email: auth.email,
        displayName: auth.displayName,
        accessToken: auth.accessToken,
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
      onToast(`Project "${created.teamName}" is live! Share the invite code with your team.`);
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
      const decoded = decodeInviteToken(joinInput);
      const targetUrl = decoded ? decoded.supabaseUrl : cfg.url;
      const targetKey = decoded ? decoded.supabaseAnonKey : cfg.anonKey;
      const code = decoded ? decoded.inviteCode : joinInput.trim().toUpperCase();

      if (!code) throw new Error('Enter a project invite code or invite token.');

      await api.updateAppSettings({
        supabaseUrl: targetUrl,
        supabaseAnonKey: targetKey,
        discordWebhookUrl: settings.discordWebhookUrl,
        githubRepo: settings.githubRepo,
        weeklyTargetHours: settings.weeklyTargetHours || 20,
      });

      const auth = await ensureAuth(targetUrl, targetKey);
      const joined = await joinTeamByInviteCode(targetUrl, targetKey, code);

      await api.saveAuthSession({
        userId: auth.userId,
        email: auth.email,
        displayName: auth.displayName,
        accessToken: auth.accessToken,
        teamId: joined.teamId,
        teamName: joined.teamName,
      });

      setInviteCode(joined.inviteCode);
      setJoinInput('');
      await onProjectConnected();
      onToast(`Joined "${joined.teamName}"! Tracked repos synced automatically.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleScanRepoIntoActiveProject = async () => {
    setErrorMsg(null);
    try {
      const folder = await api.pickFolder('Select a local Git repository folder to track');
      if (!folder) return;
      const info = await api.inspectLocalGitFolder(folder);
      if (!info.rawUrl) {
        setErrorMsg(`No remote origin URL found in ${info.repoRoot}.`);
        return;
      }
      const projId = await onEnsurePrimaryProject();
      const norm = await onAddRepo(projId, info.rawUrl, info.suggestedName);
      onToast(`Now tracking "${norm}" for all project members.`);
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
      const label = raw.split('/').pop()?.replace(/\.git$/i, '') || 'Tracked Repo';
      const norm = await onAddRepo(projId, raw, label);
      setAddRepoUrl('');
      onToast(`Now tracking "${norm}" for all project members.`);
    } catch (err) {
      setErrorMsg(String(err));
    }
  };

  const handleSaveProjectGithub = async () => {
    await api.updateAppSettings({
      supabaseUrl: cfg.url,
      supabaseAnonKey: cfg.anonKey,
      discordWebhookUrl: settings.discordWebhookUrl,
      githubRepo: projectGithubRepo.trim(),
      weeklyTargetHours: settings.weeklyTargetHours || 20,
    });
    await onProjectConnected();
    onToast('Project GitHub repository updated.');
  };

  const handleCopyInviteCode = async () => {
    if (!inviteCode) return;
    await navigator.clipboard.writeText(inviteCode);
    setCopiedCode(true);
    onToast(`Copied invite code ${inviteCode}`);
    setTimeout(() => setCopiedCode(false), 2000);
  };

  const handleCopyInviteToken = async () => {
    if (!inviteCode || !cfg.url || !cfg.anonKey) return;
    const token = encodeInviteToken({
      supabaseUrl: cfg.url,
      supabaseAnonKey: cfg.anonKey,
      inviteCode,
      teamName: settings.teamName || 'HackTrack Project',
    });
    await navigator.clipboard.writeText(token);
    setCopiedToken(true);
    onToast('Copied 1-click Invite Token!');
    setTimeout(() => setCopiedToken(false), 2500);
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
  // STATE A: NOT IN A PROJECT YET — Clean, focused Create / Join Project screen
  // ============================================================================
  if (!settings.teamId) {
    return (
      <div className="max-w-2xl mx-auto space-y-5 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-white">
              {mode === 'create'
                ? 'Create Project'
                : mode === 'join'
                  ? 'Join Project'
                  : 'Sign In to Existing Project'}
            </h1>
            <p className="text-xs text-[#779384] mt-0.5">
              {mode === 'create'
                ? 'Set up your project and choose which Git repos to track for your team.'
                : mode === 'join'
                  ? 'Enter an invite code from your project owner — tracked repos sync automatically.'
                  : 'Sign in with your existing HackTrack account to restore your project and tracked repos.'}
            </p>
          </div>

          <div className="flex rounded-lg bg-[#0C120F] border border-[#21362B] p-0.5">
            <button
              onClick={() => {
                setMode('create');
                setErrorMsg(null);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                mode === 'create' ? 'bg-[#10B981] text-[#05140C] font-semibold' : 'text-[#7F9B8C]'
              }`}
            >
              Create Project
            </button>
            <button
              onClick={() => {
                setMode('join');
                setErrorMsg(null);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                mode === 'join' ? 'bg-[#10B981] text-[#05140C] font-semibold' : 'text-[#7F9B8C]'
              }`}
            >
              Join Project
            </button>
            <button
              onClick={() => {
                setMode('signin');
                setErrorMsg(null);
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer ${
                mode === 'signin' ? 'bg-[#10B981] text-[#05140C] font-semibold' : 'text-[#7F9B8C]'
              }`}
            >
              Sign In
            </button>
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
                  placeholder="e.g. Wizard 1v1"
                  className="w-full rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#10B981]"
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
                      Teammates won&apos;t need to set these — they sync automatically on join.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleScanDraftRepo}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/40 text-xs font-medium text-[#A7F3D0] shrink-0 cursor-pointer"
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
                        className="flex items-center justify-between rounded bg-[#101814] border border-[#1F3228] px-3 py-1.5 text-xs"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <GitBranch className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                          <span className="font-mono text-[#DDECE4] truncate">
                            {r.normalizedUrl}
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
                    className="flex-1 rounded-md bg-[#080C0A] border border-[#243B2F] px-3 py-1.5 text-xs font-mono text-white placeholder-[#486355] focus:outline-none focus:border-[#10B981]"
                  />
                  <button
                    type="button"
                    onClick={handleAddDraftRepoUrl}
                    className="flex items-center gap-1 px-3 py-1.5 rounded-md bg-[#1A2B22] hover:bg-[#233A2E] text-xs text-white cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add
                  </button>
                </div>
              </div>

              {!settings.userId && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => setIsNewAccount(true)}
                      className={
                        isNewAccount ? 'text-[#6EE7B7] font-medium' : 'text-[#678374] cursor-pointer'
                      }
                    >
                      New account
                    </button>
                    <span className="text-[#2B4135]">·</span>
                    <button
                      type="button"
                      onClick={() => setIsNewAccount(false)}
                      className={
                        !isNewAccount ? 'text-[#6EE7B7] font-medium' : 'text-[#678374] cursor-pointer'
                      }
                    >
                      Already have an account
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    {isNewAccount && (
                      <input
                        type="text"
                        required
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Your Display Name"
                        className="rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs text-white"
                      />
                    )}
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Email"
                      className="rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password"
                      className="rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs text-white"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {busy ? 'Creating Project...' : 'Create Project'}
              </button>
            </form>
          ) : mode === 'join' ? (
            <form onSubmit={handleJoinProject} className="space-y-4">
              <div>
                <label className="block text-[11px] text-[#7F9B8C] mb-1">
                  Project Invite Code (<span className="font-mono">HACK-XXXX-XXXX</span>) or Invite Token
                </label>
                <input
                  type="text"
                  required
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                  placeholder="HACK-7K4M-9X2P  or  HT1:..."
                  className="w-full rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#10B981]"
                />
                {decodedPreview && (
                  <div className="mt-1.5 text-[11px] text-emerald-300 flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5" />
                    Joining <strong>{decodedPreview.teamName}</strong> — tracked repos sync automatically.
                  </div>
                )}
              </div>

              {!settings.userId && (
                <div className="space-y-2">
                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => setIsNewAccount(true)}
                      className={
                        isNewAccount ? 'text-[#6EE7B7] font-medium' : 'text-[#678374] cursor-pointer'
                      }
                    >
                      New account
                    </button>
                    <span className="text-[#2B4135]">·</span>
                    <button
                      type="button"
                      onClick={() => setIsNewAccount(false)}
                      className={
                        !isNewAccount ? 'text-[#6EE7B7] font-medium' : 'text-[#678374] cursor-pointer'
                      }
                    >
                      Already have an account
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                    {isNewAccount && (
                      <input
                        type="text"
                        required
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder="Your Name"
                        className="rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs text-white"
                      />
                    )}
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Email"
                      className="rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs text-white"
                    />
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Password"
                      className="rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs text-white"
                    />
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {busy ? 'Joining Project...' : 'Join Project'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleSignInExisting} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[#7F9B8C] mb-1">Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#10B981]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#7F9B8C] mb-1">Password</label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password"
                    className="w-full rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#10B981]"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={busy}
                className="w-full flex items-center justify-center gap-1.5 py-2.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {busy ? 'Signing In...' : 'Sign In & Restore Project'}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  // ============================================================================
  // STATE B: ACTIVE PROJECT — Clear status banner, Members, and Owner-only Settings
  // ============================================================================
  return (
    <div className="space-y-6">
      {errorMsg && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Active Project Connected Status Card */}
      <div className="rounded-xl bg-[#101814] border border-[#264234] overflow-hidden pixel-surface">
        <div className="h-[3px] w-full pixel-gradient-bar" />
        <div className="p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
                <CheckCircle2 className="w-3.5 h-3.5" />
                Connected to Project
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] uppercase px-2 py-0.5 rounded bg-[#1A2B22] text-[#A7F3D0] font-mono">
                <Shield className="w-3 h-3 text-[#34D399]" />
                {isOwner ? 'Owner' : 'Member'}
              </span>
              <span className="text-[11px] text-[#708C7D]">
                · Auto-tracking {allTrackedRepos.length} repo{allTrackedRepos.length === 1 ? '' : 's'}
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

          <div className="flex items-center gap-2">
            <button
              onClick={handleCopyInviteToken}
              disabled={!inviteCode}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
            >
              {copiedToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedToken ? 'Copied Invite!' : 'Copy Invite Token'}
            </button>
            {isOwner && (
              <button
                onClick={handleRotateCode}
                title="Rotate invite code"
                className="px-3 py-2 rounded-lg bg-[#1A2B22] hover:bg-[#263E31] border border-[#2C493A] text-xs text-[#B8D0C3] cursor-pointer"
              >
                Rotate
              </button>
            )}
          </div>
        </div>

        {/* Non-owners see a clean read-only strip of which repos are being auto-tracked */}
        {!isOwner && allTrackedRepos.length > 0 && (
          <div className="px-5 py-3 border-t border-[#1C2E24] bg-[#0C130F] flex flex-wrap items-center gap-2 text-xs">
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

      {/* Project Members */}
      <div className="rounded-xl bg-[#101814] border border-[#1F3228] overflow-hidden pixel-surface">
        <div className="px-5 py-3.5 border-b border-[#1D2F25] flex items-center justify-between">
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
          ).map((member) => (
            <div
              key={member.userId}
              className="px-5 py-3.5 flex items-center justify-between gap-4"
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
              <div className="flex items-center gap-4 shrink-0 text-xs">
                <span className="capitalize text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300">
                  {member.availability}
                </span>
                <span className="font-mono text-[#A8C3B5]">{member.weeklyTargetHours}h / wk</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Owner-Only Project Settings (Tracked Git Repos + Project GitHub Repo) */}
      {isOwner && (
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-5 space-y-5 pixel-surface">
          <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#1C2E24]">
            <div className="flex items-center gap-2">
              <Settings2 className="w-4 h-4 text-[#34D399]" />
              <h2 className="text-sm font-semibold text-white">Project Settings</h2>
              <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#1A2B22] text-[#6EE7B7] font-mono">
                Owner Only
              </span>
            </div>
          </div>

          {/* Tracked Repositories */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-medium text-white flex items-center gap-1.5">
                  <FolderGit2 className="w-3.5 h-3.5 text-[#34D399]" />
                  Tracked Git Repositories ({allTrackedRepos.length})
                </div>
                <p className="text-[11px] text-[#698576] mt-0.5">
                  Godot and Blender work inside these repositories is automatically credited for everyone in this project.
                </p>
              </div>
              <button
                onClick={handleScanRepoIntoActiveProject}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/40 text-xs font-medium text-[#A7F3D0] cursor-pointer"
              >
                <FolderSearch className="w-3.5 h-3.5" />
                Scan Local Folder
              </button>
            </div>

            {allTrackedRepos.length > 0 && (
              <div className="space-y-2">
                {allTrackedRepos.map((repo) => (
                  <div
                    key={repo.id}
                    className="flex items-center justify-between rounded-lg bg-[#0A100D] border border-[#1D2F25] px-3.5 py-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <GitBranch className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                      <div className="min-w-0">
                        <div className="text-xs font-mono text-[#DDECE4] truncate">
                          {repo.normalizedUrl}
                        </div>
                        <div className="text-[11px] text-[#607C6D] truncate">{repo.rawUrl}</div>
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
                className="flex-1 rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-1.5 text-xs font-mono text-white placeholder-[#486355] focus:outline-none focus:border-[#10B981]"
              />
              <button
                type="button"
                onClick={handleBindRepoUrlIntoActiveProject}
                disabled={!addRepoUrl.trim()}
                className="px-3.5 py-1.5 rounded-lg bg-[#1F3329] hover:bg-[#2B4738] disabled:opacity-40 text-xs font-medium text-white cursor-pointer"
              >
                Add Repo
              </button>
            </div>
          </div>

          {/* Per-Project GitHub Activity Feed Repo */}
          <div className="pt-3 border-t border-[#1C2E24] space-y-2">
            <label className="block text-xs font-medium text-white">
              GitHub Activity Feed (<span className="font-mono text-[#708C7D]">owner/repo</span>)
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={projectGithubRepo}
                onChange={(e) => setProjectGithubRepo(e.target.value)}
                placeholder={derivedGithubSlug || 'e.g. Zinkenite/1v1-Multiplayer'}
                className="flex-1 rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-1.5 text-xs font-mono text-white placeholder-[#486355] focus:outline-none focus:border-[#10B981]"
              />
              <button
                type="button"
                onClick={handleSaveProjectGithub}
                className="px-3.5 py-1.5 rounded-lg bg-[#1F3329] hover:bg-[#2B4738] text-xs font-medium text-white cursor-pointer"
              >
                Save
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GitHub Commits & PRs Feed */}
      {derivedGithubSlug && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="rounded-xl bg-[#101814] border border-[#1F3228] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#1D2F25] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <GitCommit className="w-4 h-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-white">Recent Commits</h2>
              </div>
              <button
                onClick={loadGitHub}
                disabled={loadingGh}
                className="text-[11px] font-mono text-[#708C7D] hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${loadingGh ? 'animate-spin' : ''}`} />
                {derivedGithubSlug}
              </button>
            </div>
            <div className="divide-y divide-[#1A2B22] max-h-72 overflow-y-auto">
              {commits.length === 0 ? (
                <div className="p-6 text-xs text-[#658172]">
                  {loadingGh ? 'Loading commits...' : 'No public commits found.'}
                </div>
              ) : (
                commits.map((c) => (
                  <div key={c.sha} className="px-5 py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-white truncate">{c.message}</span>
                      <span className="font-mono text-[11px] text-[#34D399] shrink-0">{c.sha}</span>
                    </div>
                    <div className="text-[11px] text-[#678374]">
                      {c.author} · {formatShortDateTime(c.date)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-xl bg-[#101814] border border-[#1F3228] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#1D2F25] flex items-center justify-between">
              <div className="flex items-center gap-2">
                <GitPullRequest className="w-4 h-4 text-emerald-400" />
                <h2 className="text-sm font-semibold text-white">Pull Requests</h2>
              </div>
              <span className="text-[11px] font-mono text-[#708C7D]">{pulls.length} recent</span>
            </div>
            <div className="divide-y divide-[#1A2B22] max-h-72 overflow-y-auto">
              {pulls.length === 0 ? (
                <div className="p-6 text-xs text-[#658172]">
                  {loadingGh ? 'Loading pull requests...' : 'No pull requests found.'}
                </div>
              ) : (
                pulls.map((pr) => (
                  <div key={pr.number} className="px-5 py-3 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-white truncate">
                        #{pr.number} {pr.title}
                      </span>
                      <span
                        className={`text-[10px] uppercase px-1.5 py-0.5 rounded shrink-0 ${
                          pr.state === 'open'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-[#1A2B22] text-[#93AFA0]'
                        }`}
                      >
                        {pr.state}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#678374]">
                      {pr.author} · Updated {formatShortDateTime(pr.updatedAt)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
