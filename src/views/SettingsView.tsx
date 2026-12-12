import { useState } from 'react';
import {
  ArrowDownToLine,
  Bell,
  CheckCircle2,
  Code2,
  LogOut,
  Power,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  User,
} from 'lucide-react';
import type { AppSettings } from '../types';
import type { UpdateInfo } from '../lib/updater';
import { Modal } from '../components/Modal';
import { api } from '../lib/tauri';
import { deleteOwnAccount, resolveSupabaseConfig } from '../lib/supabase';

interface SettingsViewProps {
  settings: AppSettings;
  blenderConnectedInstances: number;
  onRefreshSettings: () => Promise<void>;
  availableUpdate: UpdateInfo | null;
  checkingUpdate: boolean;
  onCheckUpdates: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
}

export function SettingsView({
  settings,
  blenderConnectedInstances,
  onRefreshSettings,
  availableUpdate,
  checkingUpdate,
  onCheckUpdates,
  onInstallUpdate,
}: SettingsViewProps) {
  const [discordWebhookUrl, setDiscordWebhookUrl] = useState(settings.discordWebhookUrl);
  const [weeklyTargetHours, setWeeklyTargetHours] = useState(settings.weeklyTargetHours || 20);
  const [notice, setNotice] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  const cfg = resolveSupabaseConfig(settings.supabaseUrl, settings.supabaseAnonKey);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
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
      await onRefreshSettings();
      setNotice('Preferences saved.');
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
    setNotice('Signed out of project account.');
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
      setNotice('Test notification delivered to Discord!');
    } catch (err) {
      setErrMsg(String(err));
    }
  };

  return (
    <div className="space-y-3.5 max-w-3xl">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">App Settings</h1>
        <p className="text-xs text-[#779384] mt-0.5">
          Startup behavior, automatic updates, personal weekly target, and Discord notifications
        </p>
      </div>

      {notice && (
        <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-4 py-2.5 text-xs text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}
      {errMsg && (
        <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-4 py-2.5 text-xs text-rose-300">
          {errMsg}
        </div>
      )}

      {/* Account Card */}
      <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-3.5 flex items-center justify-between gap-4 pixel-surface">
        <div className="flex items-center gap-3">
          <User className="w-4 h-4 text-[#34D399]" />
          <div>
            <div className="text-sm font-medium text-white">
              {settings.userDisplayName || 'Not signed in'}
            </div>
            <div className="text-xs text-[#708C7D]">
              {settings.userId
                ? `${settings.userEmail ?? ''} · ${settings.teamName ? `In project "${settings.teamName}"` : 'No project joined'}`
                : 'Sign in or create an account from the Project tab.'}
            </div>
          </div>
        </div>
        {settings.userId && (
          <div className="flex items-center gap-2">
            <button
              onClick={handleSignOut}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A2B22] hover:bg-[#243B2F] border border-[#2A4637] text-[#CEE1D7] text-xs cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
            <button
              onClick={() => {
                setDeleteConfirmText('');
                setDeleteModalOpen(true);
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-rose-300 text-xs cursor-pointer"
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
              Automatic Updates · <span className="font-mono text-[#6EE7B7]">v0.6.6</span>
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
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              Update to v{availableUpdate.version}
            </button>
          ) : (
            <button
              onClick={onCheckUpdates}
              disabled={checkingUpdate}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1A2B22] hover:bg-[#263E31] border border-[#2A4637] text-xs text-[#CEE1D7] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
              {checkingUpdate ? 'Checking...' : 'Check for Updates'}
            </button>
          )}
        </div>
      </div>

      {/* Windows Desktop Behavior */}
      <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-3.5 flex items-center justify-between gap-4 pixel-surface">
        <div className="flex items-center gap-3">
          <Power className="w-4 h-4 text-[#34D399]" />
          <div>
            <div className="text-sm font-medium text-white">Start Automatically on Windows Login</div>
            <div className="text-xs text-[#708C7D]">
              Enabled by default — launches minimized in the system tray with background tracking active
            </div>
          </div>
        </div>
        <button
          onClick={handleToggleAutostart}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
            settings.autostartEnabled
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
              : 'bg-[#1A2B22] text-[#A9C4B6] border border-[#2A4637]'
          }`}
        >
          {settings.autostartEnabled ? 'Enabled' : 'Disabled'}
        </button>
      </div>

      {/* Personal Target & Discord Webhook */}
      <form
        onSubmit={handleSaveSettings}
        className="rounded-xl bg-[#101814] border border-[#1F3228] p-5 space-y-4 pixel-surface"
      >
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-[11px] text-[#7F9B8C] mb-1">
              Personal Weekly Target (Hours)
            </label>
            <input
              type="number"
              min={1}
              max={100}
              value={weeklyTargetHours}
              onChange={(e) => setWeeklyTargetHours(Number(e.target.value))}
              className="w-full rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-[11px] text-[#7F9B8C] mb-1">
              Discord Webhook URL (Optional)
            </label>
            <div className="flex gap-2">
              <input
                type="url"
                value={discordWebhookUrl}
                onChange={(e) => setDiscordWebhookUrl(e.target.value)}
                placeholder="https://discord.com/api/webhooks/..."
                className="flex-1 rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs font-mono text-white"
              />
              <button
                type="button"
                onClick={handleTestDiscord}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1A2B22] hover:bg-[#263F32] border border-[#2E4C3C] text-xs text-[#CEE1D7] cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5" /> Test
              </button>
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
          >
            <Save className="w-3.5 h-3.5" /> Save Preferences
          </button>
        </div>
      </form>

      {/* Live Blender Team Tools Bridge Status */}
      <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-3.5 flex items-center justify-between gap-4 pixel-surface">
        <div className="flex items-center gap-3">
          <Code2 className="w-4 h-4 text-[#34D399]" />
          <div>
            <div className="text-sm font-medium text-white">Blender Team Tools Bridge</div>
            <div className="text-xs text-[#708C7D]">
              Connects automatically via localhost IPC (<code className="font-mono text-[#A7F3D0]">hacktrack_bridge.py</code>)
            </div>
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border ${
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
              className="w-full rounded-lg bg-[#0A100D] border border-[#243B2F] px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-rose-500"
            />
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setDeleteModalOpen(false)}
              className="px-3.5 py-1.5 rounded-lg bg-[#1A2B22] hover:bg-[#243B2F] text-xs text-[#CFE2D8] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleteConfirmText.trim().toUpperCase() !== 'DELETE' || deletingAccount}
              onClick={() => void handleDeleteAccount()}
              className="px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-xs font-medium text-white cursor-pointer"
            >
              {deletingAccount ? 'Deleting...' : 'Delete My Account'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
