import { useEffect, useState } from 'react';
import {
  ArrowDownToLine,
  Bell,
  CheckCircle2,
  Code2,
  GitBranch,
  LogOut,
  Power,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  User,
} from 'lucide-react';
import type { AppSettings, TeamMemberProfile } from '../types';
import type { UpdateInfo } from '../lib/updater';
import { Modal } from '../components/Modal';
import { api, isTauriRuntime } from '../lib/tauri';
import {
  deleteOwnAccount,
  resolveSupabaseConfig,
  updateCloudProfile,
  updateCloudWeeklyTarget,
} from '../lib/supabase';

interface SettingsViewProps {
  settings: AppSettings;
  myProfile?: TeamMemberProfile | null;
  blenderConnectedInstances: number;
  onRefreshSettings: () => Promise<void>;
  availableUpdate: UpdateInfo | null;
  checkingUpdate: boolean;
  onCheckUpdates: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
}

export function SettingsView({
  settings,
  myProfile,
  blenderConnectedInstances,
  onRefreshSettings,
  availableUpdate,
  checkingUpdate,
  onCheckUpdates,
  onInstallUpdate,
}: SettingsViewProps) {
  const [displayName, setDisplayName] = useState(settings.userDisplayName || '');
  const [gitEmail, setGitEmail] = useState(myProfile?.gitEmail || '');
  const [discordWebhookUrl, setDiscordWebhookUrl] = useState(settings.discordWebhookUrl);
  const [weeklyTargetHours, setWeeklyTargetHours] = useState(settings.weeklyTargetHours || 20);
  const [notice, setNotice] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  const cfg = resolveSupabaseConfig(settings.supabaseUrl, settings.supabaseAnonKey);

  useEffect(() => {
    setDisplayName(settings.userDisplayName || '');
  }, [settings.userDisplayName]);

  useEffect(() => {
    if (myProfile?.gitEmail) {
      setGitEmail(myProfile.gitEmail);
    } else if (isTauriRuntime()) {
      api
        .getLocalGitIdentity()
        .then((id) => {
          if (id.email) setGitEmail((prev) => prev || id.email || '');
        })
        .catch(() => {});
    }
  }, [myProfile?.gitEmail]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setErrMsg(null);
    try {
      const cleanName = displayName.trim() || settings.userDisplayName || 'Developer';
      const targetHrs = Number(weeklyTargetHours) || 20;

      await api.updateAppSettings({
        supabaseUrl: cfg.url,
        supabaseAnonKey: cfg.anonKey,
        discordWebhookUrl,
        githubRepo: settings.githubRepo,
        weeklyTargetHours: targetHrs,
      });

      if (settings.userId) {
        await api.saveAuthSession({
          userId: settings.userId,
          email: settings.userEmail ?? '',
          displayName: cleanName,
          accessToken: settings.accessToken ?? '',
          refreshToken: settings.refreshToken ?? null,
          teamId: settings.teamId,
          teamName: settings.teamName,
        });

        await updateCloudProfile(cfg.url, cfg.anonKey, settings.userId, {
          displayName: cleanName,
          gitEmail: gitEmail.trim(),
        });

        if (settings.teamId) {
          await updateCloudWeeklyTarget(
            cfg.url,
            cfg.anonKey,
            settings.teamId,
            settings.userId,
            targetHrs
          );
        }
      }

      await onRefreshSettings();
      setNotice('Profile and preferences saved & synced to your team.');
    } catch (err) {
      setErrMsg(String(err));
    }
  };

  const handleToggleAutostart = async () => {
    setErrMsg(null);
    try {
      await api.setAutostart(!settings.autostartEnabled);
      await onRefreshSettings();
    } catch (err) {
      setErrMsg(String(err));
    }
  };

  const handleSignOut = async () => {
    await api.clearAuthSession();
    await onRefreshSettings();
    setNotice('Signed out of HackTrack.');
  };

  const handleDeleteAccount = async () => {
    if (deleteConfirmText.trim().toUpperCase() !== 'DELETE') return;
    setDeletingAccount(true);
    setErrMsg(null);
    try {
      await deleteOwnAccount(cfg.url, cfg.anonKey);
      await api.clearAuthSession();
      setDeleteModalOpen(false);
      setDeleteConfirmText('');
      await onRefreshSettings();
      setNotice('Your account has been permanently deleted.');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : String(err));
      setDeleteModalOpen(false);
    } finally {
      setDeletingAccount(false);
    }
  };

  const handleTestDiscord = async () => {
    setErrMsg(null);
    setNotice(null);
    try {
      await api.updateAppSettings({
        supabaseUrl: cfg.url,
        supabaseAnonKey: cfg.anonKey,
        discordWebhookUrl,
        githubRepo: settings.githubRepo,
        weeklyTargetHours,
      });
      await api.sendDiscordTest(
        'HackTrack Connected',
        'Studio tracking notifications are active for your project.'
      );
      setNotice('Sent test notification to Discord.');
    } catch (err) {
      setErrMsg(String(err));
    }
  };

  return (
    <div className="space-y-3.5 max-w-3xl">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">App Settings</h1>
        <p className="text-xs text-[#779384] mt-0.5">
          Profile, weekly target, Git identity, auto-updates, and desktop startup
        </p>
      </div>

      {notice && (
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-4 py-2 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {errMsg && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-2 text-xs text-rose-300">
          {errMsg}
        </div>
      )}

      {/* Account Card */}
      <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-3.5 flex items-center justify-between gap-4 pixel-surface">
        <div className="flex items-center gap-3 min-w-0">
          <User className="w-4 h-4 text-[#34D399] shrink-0" />
          <div className="min-w-0">
            <div className="text-sm font-medium text-white truncate">
              {settings.userDisplayName || 'Not signed in'}
            </div>
            <div className="text-xs text-[#708C7D] truncate">
              {settings.userEmail ?? ''} ·{' '}
              {settings.teamName ? `Active project: "${settings.teamName}"` : 'No project joined'}
            </div>
          </div>
        </div>
        {settings.userId && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={handleSignOut}
              className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-[#1A2B22] hover:bg-[#243B2F] border border-[#2A4637] text-[#CEE1D7] text-xs cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
            <button
              onClick={() => {
                setDeleteConfirmText('');
                setDeleteModalOpen(true);
              }}
              className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-xs cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete Account
            </button>
          </div>
        )}
      </div>

      {/* Auto-Updater & Version */}
      <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-3.5 flex flex-wrap items-center justify-between gap-4 pixel-surface">
        <div className="flex items-center gap-3">
          <ArrowDownToLine className="w-4 h-4 text-[#34D399]" />
          <div>
            <div className="text-sm font-medium text-white">
              Automatic Updates · <span className="font-mono text-[#6EE7B7]">v0.7.0</span>
            </div>
            <div className="text-xs text-[#708C7D]">
              {availableUpdate
                ? `HackTrack v${availableUpdate.version} is ready to install`
                : 'Checks GitHub Releases automatically on launch and updates in-place'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {availableUpdate ? (
            <button
              onClick={onInstallUpdate}
              className="h-8 flex items-center gap-1.5 px-3.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              Update to v{availableUpdate.version}
            </button>
          ) : (
            <button
              onClick={onCheckUpdates}
              disabled={checkingUpdate}
              className="h-8 flex items-center gap-1.5 px-3.5 rounded-lg bg-[#1A2B22] hover:bg-[#263E31] border border-[#2A4637] text-xs text-[#CEE1D7] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
              {checkingUpdate ? 'Checking...' : 'Check for Updates'}
            </button>
          )}
        </div>
      </div>

      {/* Windows Autostart + Live Blender Bridge Row */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-3.5 flex items-center justify-between gap-3 pixel-surface">
          <div className="flex items-center gap-2.5 min-w-0">
            <Power className="w-4 h-4 text-[#34D399] shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-medium text-white">Start on Windows Login</div>
              <div className="text-[11px] text-[#708C7D] truncate">Minimizes to tray on boot</div>
            </div>
          </div>
          <button
            onClick={handleToggleAutostart}
            className={`w-10 h-5 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
              settings.autostartEnabled ? 'bg-[#10B981]' : 'bg-[#22382C]'
            }`}
          >
            <span
              className={`block w-4 h-4 rounded-full bg-white transition-transform ${
                settings.autostartEnabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-3.5 flex items-center justify-between gap-3 pixel-surface">
          <div className="flex items-center gap-2.5 min-w-0">
            <Code2 className="w-4 h-4 text-[#34D399] shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-medium text-white">Blender Team Tools Bridge</div>
              <div className="text-[11px] text-[#708C7D] font-mono truncate">hacktrack_bridge.py</div>
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border shrink-0 ${
              blenderConnectedInstances > 0
                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                : 'bg-[#14201A] border-[#243B2F] text-[#86A293]'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                blenderConnectedInstances > 0 ? 'bg-emerald-400 animate-pulse' : 'bg-zinc-500'
              }`}
            />
            {blenderConnectedInstances > 0
              ? `Connected (${blenderConnectedInstances})`
              : 'Standby'}
          </span>
        </div>
      </div>

      {/* Profile, Git Identity & Preferences Form */}
      <form
        onSubmit={handleSave}
        className="rounded-xl bg-[#101814] border border-[#1F3228] p-4 space-y-3.5 pixel-surface"
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] text-[#7F9B8C] mb-1">Display Name</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Your name"
              className="w-full h-8 rounded-lg ht-input px-3 text-xs text-white"
            />
          </div>

          <div>
            <label className="block text-[11px] text-[#7F9B8C] mb-1">
              Personal Weekly Target (h)
            </label>
            <input
              type="number"
              min={1}
              max={120}
              value={weeklyTargetHours}
              onChange={(e) => setWeeklyTargetHours(Number(e.target.value))}
              className="w-full h-8 rounded-lg ht-input px-3 text-xs font-mono text-white"
            />
          </div>

          <div>
            <label className="block text-[11px] text-[#7F9B8C] mb-1 flex items-center gap-1">
              <GitBranch className="w-3 h-3 text-[#34D399]" />
              Git Author Email
            </label>
            <input
              type="email"
              value={gitEmail}
              onChange={(e) => setGitEmail(e.target.value)}
              placeholder="Auto-detected from git config"
              className="w-full h-8 rounded-lg ht-input px-3 text-xs font-mono text-white placeholder-[#486355]"
            />
          </div>
        </div>

        <div className="pt-3 border-t border-[#1D2F25] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-white">
              <Bell className="w-3.5 h-3.5 text-[#34D399]" />
              Discord Webhook (Optional)
            </div>
            <button
              type="button"
              onClick={handleTestDiscord}
              className="text-[11px] text-[#34D399] hover:text-[#6EE7B7] cursor-pointer"
            >
              Send Test
            </button>
          </div>
          <div className="flex gap-2">
            <input
              type="url"
              value={discordWebhookUrl}
              onChange={(e) => setDiscordWebhookUrl(e.target.value)}
              placeholder="https://discord.com/api/webhooks/..."
              className="flex-1 h-8 rounded-lg ht-input px-3 text-xs font-mono text-white placeholder-[#486355]"
            />
            <button
              type="submit"
              className="h-8 flex items-center gap-1.5 px-4 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn shrink-0"
            >
              <Save className="w-3.5 h-3.5" /> Save &amp; Sync
            </button>
          </div>
        </div>
      </form>

      {/* Subtle Privacy Footer */}
      <div className="flex items-center gap-2 text-[11px] text-[#668273] px-1">
        <ShieldCheck className="w-3.5 h-3.5 text-emerald-400/80 shrink-0" />
        <span>
          Privacy guaranteed: zero screenshots, keystrokes, or personal repo data — only verified
          active Godot/Blender project hours are credited.
        </span>
      </div>

      {/* Delete Account Confirmation Modal */}
      <Modal
        open={deleteModalOpen}
        title="Delete Account Permanently"
        onClose={() => setDeleteModalOpen(false)}
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-xs text-[#C4DACF] leading-relaxed">
            This will permanently delete your HackTrack account (
            <strong className="text-white">{settings.userEmail}</strong>), profile, and synced
            cloud data. This action cannot be undone.
          </p>
          <div>
            <label className="block text-[11px] text-[#7F9B8C] mb-1">
              Type <span className="font-mono text-rose-300">DELETE</span> to confirm
            </label>
            <input
              type="text"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder="DELETE"
              className="w-full h-9 rounded-lg ht-input px-3 text-xs font-mono text-white"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setDeleteModalOpen(false)}
              className="h-8 px-3.5 rounded-lg bg-[#1A2B22] hover:bg-[#243B2F] text-xs text-[#CFE2D8] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleteConfirmText.trim().toUpperCase() !== 'DELETE' || deletingAccount}
              onClick={() => void handleDeleteAccount()}
              className="h-8 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-xs font-medium text-white cursor-pointer"
            >
              {deletingAccount ? 'Deleting...' : 'Delete My Account'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
