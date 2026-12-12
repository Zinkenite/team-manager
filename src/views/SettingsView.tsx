import { useState } from 'react';
import {
  ArrowDownToLine,
  Bell,
  CheckCircle2,
  Cloud,
  Code2,
  LogOut,
  Power,
  RefreshCw,
  Save,
  ShieldCheck,
} from 'lucide-react';
import type { AppSettings } from '../types';
import type { UpdateInfo } from '../lib/updater';
import { api } from '../lib/tauri';
import { signInSupabase, signUpSupabase } from '../lib/supabase';

interface SettingsViewProps {
  settings: AppSettings;
  onRefreshSettings: () => Promise<void>;
  availableUpdate: UpdateInfo | null;
  checkingUpdate: boolean;
  onCheckUpdates: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
}

export function SettingsView({
  settings,
  onRefreshSettings,
  availableUpdate,
  checkingUpdate,
  onCheckUpdates,
  onInstallUpdate,
}: SettingsViewProps) {
  const [supabaseUrl, setSupabaseUrl] = useState(settings.supabaseUrl);
  const [supabaseAnonKey, setSupabaseAnonKey] = useState(settings.supabaseAnonKey);
  const [discordWebhookUrl, setDiscordWebhookUrl] = useState(settings.discordWebhookUrl);
  const [githubRepo, setGithubRepo] = useState(settings.githubRepo);
  const [weeklyTargetHours, setWeeklyTargetHours] = useState(settings.weeklyTargetHours || 20);

  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setNotice(null);
    try {
      await api.updateAppSettings({
        supabaseUrl,
        supabaseAnonKey,
        discordWebhookUrl,
        githubRepo,
        weeklyTargetHours,
      });
      await onRefreshSettings();
      setNotice('Settings saved to local SQLite.');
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

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg(null);
    setNotice(null);
    try {
      // Save latest Supabase credentials first
      await api.updateAppSettings({
        supabaseUrl,
        supabaseAnonKey,
        discordWebhookUrl,
        githubRepo,
        weeklyTargetHours,
      });

      if (authMode === 'signin') {
        const session = await signInSupabase(supabaseUrl, supabaseAnonKey, email, password);
        await api.saveAuthSession(session);
        await onRefreshSettings();
        setNotice(`Signed in as ${session.displayName}. Background Supabase sync enabled.`);
      } else {
        const res = await signUpSupabase(
          supabaseUrl,
          supabaseAnonKey,
          email,
          password,
          displayName
        );
        if (res.session) {
          await api.saveAuthSession(res.session);
          await onRefreshSettings();
          setNotice(`Account created & signed in as ${res.session.displayName}.`);
        } else if (res.needsEmailConfirm) {
          setNotice('Account created! Check your email to confirm, then sign in.');
        }
      }
      setPassword('');
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSignOut = async () => {
    await api.clearAuthSession();
    await onRefreshSettings();
    setNotice('Signed out. Local SQLite tracking continues offline.');
  };

  const handleTestDiscord = async () => {
    setErrMsg(null);
    setNotice(null);
    try {
      await api.updateAppSettings({
        supabaseUrl,
        supabaseAnonKey,
        discordWebhookUrl,
        githubRepo,
        weeklyTargetHours,
      });
      await api.sendDiscordTest(
        'Runetrack Connected',
        'Studio tracking notifications are active for your game development team.'
      );
      setNotice('Test notification delivered to Discord!');
    } catch (err) {
      setErrMsg(String(err));
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">Settings &amp; Integrations</h1>
        <p className="text-xs text-[#858CA3] mt-0.5">
          Windows startup, Supabase cloud sync, Discord webhooks, and Team Tools Blender bridge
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

      {/* Auto-Updater & Version */}
      <div className="rounded-xl bg-[#12151E] border border-[#202433] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <ArrowDownToLine className="w-4 h-4 text-[#9B8CFF]" />
          <div>
            <div className="text-sm font-medium text-white">
              Automatic Updates · <span className="font-mono text-[#A99BFF]">v0.3.0</span>
            </div>
            <div className="text-xs text-[#7E859A]">
              {availableUpdate
                ? `Runetrack v${availableUpdate.version} is ready to install`
                : 'Checks GitHub Releases automatically on launch and updates in-place'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {availableUpdate ? (
            <button
              onClick={onInstallUpdate}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#7C6AF6] hover:bg-[#6B58EB] text-white text-xs font-medium cursor-pointer"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              Update to v{availableUpdate.version}
            </button>
          ) : (
            <button
              onClick={onCheckUpdates}
              disabled={checkingUpdate}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#1C2030] hover:bg-[#252B42] border border-[#2A3046] text-xs text-[#D5DAF0] cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingUpdate ? 'animate-spin' : ''}`} />
              {checkingUpdate ? 'Checking...' : 'Check for Updates'}
            </button>
          )}
        </div>
      </div>

      {/* Windows Desktop Behavior */}
      <div className="rounded-xl bg-[#12151E] border border-[#202433] p-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Power className="w-4 h-4 text-[#9B8CFF]" />
          <div>
            <div className="text-sm font-medium text-white">Start Automatically on Windows Login</div>
            <div className="text-xs text-[#7E859A]">
              Launches minimized in the system tray with background tracking active
            </div>
          </div>
        </div>
        <button
          onClick={handleToggleAutostart}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
            settings.autostartEnabled
              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
              : 'bg-[#1C2030] text-[#B8BFE0] border border-[#2A3046]'
          }`}
        >
          {settings.autostartEnabled ? 'Enabled' : 'Disabled'}
        </button>
      </div>

      {/* Supabase + Integrations Form */}
      <form
        onSubmit={handleSaveSettings}
        className="rounded-xl bg-[#12151E] border border-[#202433] p-5 space-y-4"
      >
        <div className="flex items-center gap-2">
          <Cloud className="w-4 h-4 text-[#9B8CFF]" />
          <h2 className="text-sm font-semibold text-white">Supabase, GitHub &amp; Discord</h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-[11px] text-[#8E96B0] mb-1">Supabase Project URL</label>
            <input
              type="url"
              value={supabaseUrl}
              onChange={(e) => setSupabaseUrl(e.target.value)}
              placeholder="https://xxxx.supabase.co"
              className="w-full rounded-lg bg-[#0D0F16] border border-[#24293B] px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#8E96B0] mb-1">Supabase Anon Key</label>
            <input
              type="password"
              value={supabaseAnonKey}
              onChange={(e) => setSupabaseAnonKey(e.target.value)}
              placeholder="eyJhbGciOiJIUzI1NiIs..."
              className="w-full rounded-lg bg-[#0D0F16] border border-[#24293B] px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#8E96B0] mb-1">
              GitHub Repository (<span className="font-mono">owner/repo</span>)
            </label>
            <input
              type="text"
              value={githubRepo}
              onChange={(e) => setGithubRepo(e.target.value)}
              placeholder="wizard-studio/wizard-game"
              className="w-full rounded-lg bg-[#0D0F16] border border-[#24293B] px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] text-[#8E96B0] mb-1">
              Personal Weekly Target (Hours)
            </label>
            <input
              type="number"
              min={1}
              max={100}
              value={weeklyTargetHours}
              onChange={(e) => setWeeklyTargetHours(Number(e.target.value))}
              className="w-full rounded-lg bg-[#0D0F16] border border-[#24293B] px-3 py-2 text-xs font-mono text-white"
            />
          </div>
        </div>

        <div>
          <label className="block text-[11px] text-[#8E96B0] mb-1">
            Discord Webhook URL (Optional)
          </label>
          <div className="flex gap-2">
            <input
              type="url"
              value={discordWebhookUrl}
              onChange={(e) => setDiscordWebhookUrl(e.target.value)}
              placeholder="https://discord.com/api/webhooks/..."
              className="flex-1 rounded-lg bg-[#0D0F16] border border-[#24293B] px-3 py-2 text-xs font-mono text-white"
            />
            <button
              type="button"
              onClick={handleTestDiscord}
              className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1B2030] hover:bg-[#252C42] border border-[#2C334D] text-xs text-[#D5DAF0] cursor-pointer"
            >
              <Bell className="w-3.5 h-3.5" /> Test
            </button>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#7C6AF6] hover:bg-[#6B58EB] text-white text-xs font-medium cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" /> Save Configuration
          </button>
        </div>
      </form>

      {/* Supabase Account Auth */}
      <div className="rounded-xl bg-[#12151E] border border-[#202433] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Team Authentication (Supabase)</h2>
          {settings.userId && (
            <button
              onClick={handleSignOut}
              className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          )}
        </div>

        {settings.userId ? (
          <div className="rounded-lg bg-[#0D0F16] border border-[#1E2231] p-3.5 text-xs space-y-1">
            <div className="text-white font-medium">{settings.userDisplayName}</div>
            <div className="text-[#858CA3]">{settings.userEmail}</div>
            <div className="text-emerald-400 text-[11px] pt-1">
              Authenticated — offline SQLite sessions sync automatically every 20s.
            </div>
          </div>
        ) : (
          <form onSubmit={handleAuthSubmit} className="space-y-3">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setAuthMode('signin')}
                className={`px-3 py-1 rounded-md text-xs cursor-pointer ${
                  authMode === 'signin' ? 'bg-[#22273A] text-white' : 'text-[#858CA3]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => setAuthMode('signup')}
                className={`px-3 py-1 rounded-md text-xs cursor-pointer ${
                  authMode === 'signup' ? 'bg-[#22273A] text-white' : 'text-[#858CA3]'
                }`}
              >
                Create Account
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {authMode === 'signup' && (
                <input
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Display Name"
                  className="rounded-lg bg-[#0D0F16] border border-[#24293B] px-3 py-2 text-xs text-white"
                />
              )}
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                className="rounded-lg bg-[#0D0F16] border border-[#24293B] px-3 py-2 text-xs text-white"
              />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                className="rounded-lg bg-[#0D0F16] border border-[#24293B] px-3 py-2 text-xs text-white"
              />
            </div>

            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-[#7C6AF6] hover:bg-[#6B58EB] text-white text-xs font-medium cursor-pointer"
            >
              {authMode === 'signin' ? 'Sign In to Studio' : 'Register Account'}
            </button>
          </form>
        )}
      </div>

      {/* Extending Existing Blender Team Tools Add-on */}
      <div className="rounded-xl bg-[#12151E] border border-[#202433] p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Code2 className="w-4 h-4 text-[#9B8CFF]" />
          <h2 className="text-sm font-semibold text-white">
            Extending Your Existing Blender Team Tools Add-on
          </h2>
        </div>
        <p className="text-xs text-[#949CB3] leading-relaxed">
          Use &ldquo;Export Bridge Module to Team Tools Add-on Folder&rdquo; in Live Tracker to drop{' '}
          <code className="font-mono text-[#C7C0FF]">runetrack_bridge.py</code> directly into your
          existing Blender add-on package, then add 2 lines to your{' '}
          <code className="font-mono text-[#C7C0FF]">__init__.py</code>:
        </p>
        <pre className="rounded-lg bg-[#0B0D13] border border-[#1F2333] p-3 text-[11px] font-mono text-[#C8CEE6] overflow-x-auto">
{`from . import runetrack_bridge

def register():
    ...
    runetrack_bridge.register()

def unregister():
    runetrack_bridge.unregister()
    ...`}
        </pre>
      </div>

      {/* Privacy Guarantee */}
      <div className="rounded-xl bg-[#10141B] border border-emerald-500/20 p-4 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
        <div className="text-xs text-[#9EA6BE] leading-relaxed">
          <strong className="text-white">Privacy &amp; Transparency Guarantee:</strong> Runetrack
          never captures screenshots, keystrokes, clipboard data, or personal repository names.
          Automatic tracking only credits hours when Godot or Blender is focused, input idle time is
          under 5 minutes, and the open project matches an approved Git repository identity.
        </div>
      </div>
    </div>
  );
}
