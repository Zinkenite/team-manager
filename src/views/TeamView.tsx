import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  GitCommit,
  GitPullRequest,
  KeyRound,
  RefreshCw,
  Shield,
  Sparkles,
  UserPlus,
  Users,
} from 'lucide-react';
import type {
  AppSettings,
  GitHubCommitItem,
  GitHubPullRequestItem,
  TeamMemberProfile,
} from '../types';
import {
  createTeamWithOwner,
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

interface TeamViewProps {
  settings: AppSettings;
  roster: TeamMemberProfile[];
  onTeamConnected: () => Promise<void>;
  onToast: (message: string) => void;
}

export function TeamView({ settings, roster, onTeamConnected, onToast }: TeamViewProps) {
  const [commits, setCommits] = useState<GitHubCommitItem[]>([]);
  const [pulls, setPulls] = useState<GitHubPullRequestItem[]>([]);
  const [loadingGh, setLoadingGh] = useState(false);

  // Team invite & onboarding state
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [mode, setMode] = useState<'join' | 'create'>('join');

  // Join form (paste ONE invite token HT1:... or HACK-XXXX-XXXX)
  const [joinInput, setJoinInput] = useState('');
  const [email, setEmail] = useState(settings.userEmail ?? '');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState(settings.userDisplayName ?? '');
  const [isNewAccount, setIsNewAccount] = useState(!settings.userId);

  // Create form
  const [newTeamName, setNewTeamName] = useState('');
  const [sbUrl, setSbUrl] = useState(settings.supabaseUrl);
  const [sbKey, setSbKey] = useState(settings.supabaseAnonKey);

  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cfg = resolveSupabaseConfig(settings.supabaseUrl, settings.supabaseAnonKey);

  useEffect(() => {
    if (settings.teamId && cfg.url && cfg.anonKey) {
      fetchTeamInviteCode(cfg.url, cfg.anonKey, settings.teamId)
        .then(setInviteCode)
        .catch(() => {});
    }
  }, [settings.teamId, cfg.url, cfg.anonKey]);

  const loadGitHub = async () => {
    if (!settings.githubRepo.trim()) return;
    setLoadingGh(true);
    try {
      const data = await fetchGitHubActivity(settings.githubRepo);
      setCommits(data.commits);
      setPulls(data.pulls);
    } finally {
      setLoadingGh(false);
    }
  };

  useEffect(() => {
    loadGitHub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.githubRepo]);

  const decodedPreview = decodeInviteToken(joinInput);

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
      const res = await signUpSupabase(
        targetUrl,
        targetKey,
        email.trim(),
        password,
        displayName.trim() || email.split('@')[0]
      );
      if (res.needsEmailConfirm || !res.session) {
        throw new Error(
          'Account created! Confirm your email (or disable Email Confirm in Supabase Auth for instant team joins), then click Join again.'
        );
      }
      return res.session;
    }

    return await signInSupabase(targetUrl, targetKey, email.trim(), password);
  };

  const handleJoinTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setBusy(true);
    try {
      const decoded = decodeInviteToken(joinInput);
      const targetUrl = decoded ? decoded.supabaseUrl : resolveSupabaseConfig(sbUrl, sbKey).url;
      const targetKey = decoded
        ? decoded.supabaseAnonKey
        : resolveSupabaseConfig(sbUrl, sbKey).anonKey;
      const code = decoded ? decoded.inviteCode : joinInput.trim().toUpperCase();

      if (!targetUrl || !targetKey) {
        throw new Error(
          'Paste a full 1-click Invite Token (HT1:...) from your team lead, or configure Supabase first.'
        );
      }
      if (!code) throw new Error('Enter an invite token or invite code.');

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
      await onTeamConnected();
      onToast(`Joined "${joined.teamName}" — projects & repos synced!`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setBusy(true);
    try {
      const resolved = resolveSupabaseConfig(sbUrl, sbKey);
      if (!resolved.url || !resolved.anonKey) {
        throw new Error('Enter your Supabase Project URL and Anon Key once to host your team.');
      }
      if (!newTeamName.trim()) throw new Error('Enter a team name.');

      await api.updateAppSettings({
        supabaseUrl: resolved.url,
        supabaseAnonKey: resolved.anonKey,
        discordWebhookUrl: settings.discordWebhookUrl,
        githubRepo: settings.githubRepo,
        weeklyTargetHours: settings.weeklyTargetHours || 20,
      });

      const auth = await ensureAuth(resolved.url, resolved.anonKey);
      const created = await createTeamWithOwner(resolved.url, resolved.anonKey, newTeamName);

      await api.saveAuthSession({
        userId: auth.userId,
        email: auth.email,
        displayName: auth.displayName,
        accessToken: auth.accessToken,
        teamId: created.teamId,
        teamName: created.teamName,
      });

      setInviteCode(created.inviteCode);
      setNewTeamName('');
      await onTeamConnected();
      onToast(`Team "${created.teamName}" created! Copy the 1-click invite token to invite teammates.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyInviteToken = async () => {
    if (!inviteCode || !cfg.url || !cfg.anonKey) return;
    const token = encodeInviteToken({
      supabaseUrl: cfg.url,
      supabaseAnonKey: cfg.anonKey,
      inviteCode,
      teamName: settings.teamName || 'Studio Team',
    });
    await navigator.clipboard.writeText(token);
    setCopiedToken(true);
    onToast('1-click Invite Token copied! Paste it in Discord for teammates.');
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

  const effectiveRoster: TeamMemberProfile[] =
    roster.length > 0
      ? roster
      : [
          {
            userId: settings.userId ?? 'local',
            displayName: settings.userDisplayName || 'Studio Owner (Local)',
            email: settings.userEmail || 'Offline SQLite mode',
            role: 'owner',
            availability: 'available',
            weeklyTargetHours: settings.weeklyTargetHours || 20,
          },
        ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">
            Team &amp; GitHub Activity
          </h1>
          <p className="text-xs text-[#779384] mt-0.5">
            1-click team invites, member roster, and live GitHub commits &amp; PRs
          </p>
        </div>
        {settings.githubRepo && (
          <button
            onClick={loadGitHub}
            disabled={loadingGh}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14201A] hover:bg-[#1D2F25] border border-[#243B2F] text-xs text-[#BAD2C5] cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingGh ? 'animate-spin' : ''}`} />
            Refresh GitHub
          </button>
        )}
      </div>

      {/* Zero-Friction Team Onboarding OR Active Team Invite Card */}
      {!settings.teamId ? (
        <div className="rounded-xl bg-[#101814] border border-[#263F32] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-[#10B981]/15 border border-[#10B981]/35 flex items-center justify-center">
                <Sparkles className="w-4 h-4 text-[#6EE7B7]" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-white">Connect Your Game Dev Team</h2>
                <p className="text-xs text-[#779384]">
                  Join with a single Invite Token from your lead, or spin up a new studio team in 10 seconds
                </p>
              </div>
            </div>

            <div className="flex rounded-lg bg-[#0A100D] border border-[#21362B] p-0.5">
              <button
                onClick={() => {
                  setMode('join');
                  setErrorMsg(null);
                }}
                className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                  mode === 'join' ? 'bg-[#10B981] text-white' : 'text-[#7F9B8C]'
                }`}
              >
                Join Team
              </button>
              <button
                onClick={() => {
                  setMode('create');
                  setErrorMsg(null);
                }}
                className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                  mode === 'create' ? 'bg-[#10B981] text-white' : 'text-[#7F9B8C]'
                }`}
              >
                Create Team
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3.5 py-2 text-xs text-rose-300">
              {errorMsg}
            </div>
          )}

          {mode === 'join' ? (
            <form onSubmit={handleJoinTeam} className="space-y-3.5">
              <div>
                <label className="block text-[11px] text-[#7F9B8C] mb-1">
                  Paste 1-Click Invite Token (<span className="font-mono">HT1:...</span>) or Invite Code
                </label>
                <input
                  type="text"
                  required
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                  placeholder="HT1:eyJ1IjoiaHR0cHM6Ly8uLi4ifQ==  or  HACK-7K4M-9X2P"
                  className="w-full rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#10B981]"
                />
                {decodedPreview && (
                  <div className="mt-1.5 text-[11px] text-emerald-300 flex items-center gap-1.5">
                    <Check className="w-3.5 h-3.5" />
                    Detected team <strong>{decodedPreview.teamName}</strong> (code{' '}
                    <span className="font-mono">{decodedPreview.inviteCode}</span>) — Supabase
                    auto-configured!
                  </div>
                )}
              </div>

              {!settings.userId && (
                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center gap-3 text-xs">
                    <button
                      type="button"
                      onClick={() => setIsNewAccount(true)}
                      className={isNewAccount ? 'text-[#6EE7B7] font-medium' : 'text-[#678374] cursor-pointer'}
                    >
                      New account
                    </button>
                    <span className="text-[#2B4135]">·</span>
                    <button
                      type="button"
                      onClick={() => setIsNewAccount(false)}
                      className={!isNewAccount ? 'text-[#6EE7B7] font-medium' : 'text-[#678374] cursor-pointer'}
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
                        placeholder="Your Name (e.g. Alex)"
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
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" />
                {busy ? 'Connecting...' : 'Join Team & Sync Projects'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleCreateTeam} className="space-y-3.5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                <input
                  type="text"
                  required
                  value={newTeamName}
                  onChange={(e) => setNewTeamName(e.target.value)}
                  placeholder="Team Name (e.g. Wizard Studio)"
                  className="rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs text-white"
                />
                {!cfg.url && (
                  <>
                    <input
                      type="url"
                      required
                      value={sbUrl}
                      onChange={(e) => setSbUrl(e.target.value)}
                      placeholder="Supabase URL (https://xxx.supabase.co)"
                      className="rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs font-mono text-white"
                    />
                    <input
                      type="password"
                      required
                      value={sbKey}
                      onChange={(e) => setSbKey(e.target.value)}
                      placeholder="Supabase Anon Key"
                      className="rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs font-mono text-white"
                    />
                  </>
                )}
              </div>

              {!settings.userId && (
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
              )}

              <button
                type="submit"
                disabled={busy}
                className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {busy ? 'Creating Team...' : 'Create Team & Generate Invite Token'}
              </button>
            </form>
          )}
        </div>
      ) : (
        /* Connected Team Invite Banner */
        <div className="rounded-xl bg-[#111B16] border border-[#294335] p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-[#10B981]/15 border border-[#10B981]/35 flex items-center justify-center">
              <KeyRound className="w-4 h-4 text-[#6EE7B7]" />
            </div>
            <div>
              <div className="text-sm font-semibold text-white">
                {settings.teamName || 'Connected Studio Team'}
              </div>
              <div className="text-xs text-[#7C9889]">
                Invite Code:{' '}
                <span className="font-mono text-[#A7F3D0] font-semibold">
                  {inviteCode || 'Loading...'}
                </span>{' '}
                · Send the 1-click Invite Token in Discord so teammates join instantly.
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleCopyInviteToken}
              disabled={!inviteCode}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
            >
              {copiedToken ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copiedToken ? 'Copied Invite Token!' : 'Copy 1-Click Invite Token'}
            </button>
            <button
              onClick={handleRotateCode}
              title="Rotate invite code"
              className="px-2.5 py-1.5 rounded-lg bg-[#1A2B22] hover:bg-[#263E31] border border-[#2C493A] text-xs text-[#B8D0C3] cursor-pointer"
            >
              Rotate
            </button>
          </div>
        </div>
      )}

      {/* Team Members */}
      <div className="rounded-xl bg-[#101814] border border-[#1F3228] overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#1D2F25] flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#34D399]" />
            <h2 className="text-sm font-semibold text-white">
              Team Roster ({effectiveRoster.length})
            </h2>
          </div>
        </div>
        <div className="divide-y divide-[#1A2B22]">
          {effectiveRoster.map((member) => (
            <div
              key={member.userId}
              className="px-5 py-3.5 flex items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-full bg-[#1D3026] border border-[#2D4B3B] flex items-center justify-center text-xs font-semibold text-[#A7F3D0] shrink-0">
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

      {/* GitHub Integration Feed */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1D2F25] flex items-center justify-between">
            <div className="flex items-center gap-2">
              <GitCommit className="w-4 h-4 text-sky-400" />
              <h2 className="text-sm font-semibold text-white">Recent Commits</h2>
            </div>
            <span className="text-[11px] font-mono text-[#708C7D]">
              {settings.githubRepo || 'Not configured'}
            </span>
          </div>
          <div className="divide-y divide-[#1A2B22] max-h-80 overflow-y-auto">
            {!settings.githubRepo ? (
              <div className="p-6 text-xs text-[#658172]">
                Set your GitHub repository (<span className="font-mono">owner/repo</span>) in
                Settings to display live commits and pull requests.
              </div>
            ) : commits.length === 0 ? (
              <div className="p-6 text-xs text-[#658172]">
                {loadingGh ? 'Loading commits...' : 'No public commits found for this repository.'}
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
          <div className="divide-y divide-[#1A2B22] max-h-80 overflow-y-auto">
            {pulls.length === 0 ? (
              <div className="p-6 text-xs text-[#658172]">
                {settings.githubRepo
                  ? loadingGh
                    ? 'Loading pull requests...'
                    : 'No pull requests found.'
                  : 'Configure GitHub repository in Settings.'}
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
                          : 'bg-emerald-500/15 text-emerald-300'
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
    </div>
  );
}
