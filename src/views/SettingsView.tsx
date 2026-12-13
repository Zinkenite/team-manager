import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Bell,
  CheckCircle2,
  Code2,
  GitBranch,
  LogOut,
  Mic,
  RefreshCw,
  Save,
  ShieldCheck,
  Square,
  Trash2,
  User,
  Volume2,
} from 'lucide-react';
import type { AppSettings, TeamMemberProfile } from '../types';
import type { UpdateInfo } from '../lib/updater';
import { Modal } from '../components/Modal';
import { SelectDropdown } from '../components/SelectDropdown';
import { api, isTauriRuntime } from '../lib/tauri';
import {
  deleteOwnAccount,
  resolveSupabaseConfig,
  updateCloudProfile,
  updateCloudWeeklyTarget,
} from '../lib/supabase';
import { sendDesktopNotification } from '../lib/notifications';
import {
  attachLiveLevelMeter,
  clearSpeechModelCache,
  getSpeechBackend,
  isSpeechModelCached,
  onSpeechProgress,
  openMicrophoneStream,
  preloadSpeechModel,
  VOICE_MODEL_ID,
} from '../lib/localSpeech';
import {
  loadVoiceSettings,
  saveVoiceSettings,
  type VoiceSettings,
} from '../lib/voiceSettings';

interface SettingsViewProps {
  settings: AppSettings;
  myProfile?: TeamMemberProfile | null;
  blenderConnectedInstances: number;
  onSignOut: () => Promise<void>;
  onRefreshSettings: () => Promise<void>;
  availableUpdate: UpdateInfo | null;
  checkingUpdate: boolean;
  installingUpdate: boolean;
  onCheckUpdates: () => Promise<void>;
  onInstallUpdate: () => Promise<void>;
}

export function SettingsView({
  settings,
  myProfile,
  blenderConnectedInstances,
  onSignOut, onRefreshSettings,
  availableUpdate,
  checkingUpdate,
  installingUpdate,
  onCheckUpdates,
  onInstallUpdate,
}: SettingsViewProps) {
  const [displayName, setDisplayName] = useState(settings.userDisplayName || '');
  const [gitEmail, setGitEmail] = useState(myProfile?.gitEmail || '');
  const [weeklyTargetHours, setWeeklyTargetHours] = useState(settings.weeklyTargetHours || 20);
  const [notice, setNotice] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletingAccount, setDeletingAccount] = useState(false);

  const [voiceSettings, setVoiceSettings] = useState<VoiceSettings>(loadVoiceSettings);
  const [micDevices, setMicDevices] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [testingMic, setTestingMic] = useState(false);
  const [testLevel, setTestLevel] = useState(0);
  const [voiceErr, setVoiceErr] = useState<string | null>(null);
  const [modelCached, setModelCached] = useState<boolean>(false);
  const [preloadingModel, setPreloadingModel] = useState(false);
  const [preloadProgress, setPreloadProgress] = useState<number | null>(null);
  const [speechBackend, setSpeechBackend] = useState<'webgpu' | 'wasm' | null>(getSpeechBackend);
  const micTestCleanupRef = useRef<(() => void) | null>(null);

  const stopMicTest = useCallback(() => {
    if (micTestCleanupRef.current) {
      micTestCleanupRef.current();
      micTestCleanupRef.current = null;
    }
    setTestingMic(false);
    setTestLevel(0);
  }, []);

  const refreshMicDevices = useCallback(async (requestPermission = false) => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    setVoiceErr(null);
    try {
      if (requestPermission) {
        const tempStream = await openMicrophoneStream();
        for (const t of tempStream.getTracks()) t.stop();
      }
      const list = await navigator.mediaDevices.enumerateDevices();
      const inputs = list
        .filter((d) => d.kind === 'audioinput' && d.deviceId)
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label?.trim() || `Microphone ${idx + 1}`,
        }));
      setMicDevices(inputs);
    } catch (err) {
      if (requestPermission) {
        setVoiceErr(err instanceof Error ? err.message : String(err));
      }
    }
  }, []);

  useEffect(() => {
    void refreshMicDevices(false);
    void isSpeechModelCached().then(setModelCached);
    const unsubProgress = onSpeechProgress(({ percent, status }) => {
      if (status === 'ready' || status === 'done' || percent >= 100) {
        setPreloadProgress(null);
      } else if (percent > 0) {
        setPreloadProgress(percent);
      }
    });
    const onDeviceChange = () => void refreshMicDevices(false);
    navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange);
    return () => {
      unsubProgress();
      stopMicTest();
      navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
    };
  }, [refreshMicDevices, stopMicTest]);

  const handleToggleMicTest = async () => {
    if (testingMic) {
      stopMicTest();
      return;
    }
    setVoiceErr(null);
    try {
      const stream = await openMicrophoneStream(voiceSettings.deviceId || undefined);
      await refreshMicDevices(false);
      const stopMeter = attachLiveLevelMeter(stream, setTestLevel);
      micTestCleanupRef.current = () => {
        stopMeter();
        for (const t of stream.getTracks()) t.stop();
      };
      setTestingMic(true);
    } catch (err) {
      stopMicTest();
      setVoiceErr(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePreloadModel = async () => {
    if (preloadingModel) return;
    setVoiceErr(null);
    setPreloadingModel(true);
    try {
      const backend = await preloadSpeechModel();
      setSpeechBackend(backend);
      setModelCached(true);
    } catch (err) {
      setVoiceErr(err instanceof Error ? err.message : String(err));
    } finally {
      setPreloadingModel(false);
      setPreloadProgress(null);
    }
  };

  const handleClearModelCache = async () => {
    await clearSpeechModelCache();
    setModelCached(false);
    setSpeechBackend(null);
  };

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
        githubRepo: settings.githubRepo,
        weeklyTargetHours: targetHrs,
      });

      setNotice('Desktop preferences saved. Updating the team profile…');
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
      setNotice('Desktop settings and team profile saved.');
    } catch (err) {
      setNotice(null);
      setErrMsg(String(err));
    }
  };

  const handleSignOut = onSignOut;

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

  const handleTestNotification = async () => {
    setErrMsg(null);
    setNotice(null);
    try {
      await sendDesktopNotification(
        'HackTrack Overlay Active',
        'Notifications float over Godot, Blender, and your desktop without stealing focus.',
        'chat',
        'dashboard'
      );
      setNotice('Displayed a test desktop overlay notification.');
    } catch (err) {
      setErrMsg(String(err));
    }
  };

  return (
    <div className="space-y-3.5 max-w-3xl mx-auto w-full">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">App Settings</h1>
        <p className="text-xs text-[#779384] mt-0.5">
          Profile, weekly target, Git identity, and auto-updates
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
              Automatic Updates · <span className="font-mono text-[#6EE7B7]">v0.10.20</span>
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
              disabled={installingUpdate}
              className="h-8 flex items-center gap-1.5 px-3.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              {installingUpdate ? 'Updating…' : `Update to v${availableUpdate.version}`}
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

      {/* Live Blender Bridge */}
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

      {/* Voice & Microphone Dictation */}
      <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-4 space-y-3.5 pixel-surface">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Mic className="w-4 h-4 text-[#34D399] shrink-0" />
            <div>
              <div className="text-sm font-medium text-white">Voice &amp; Microphone Dictation</div>
              <div className="text-[11px] text-[#708C7D]">
                Local offline Whisper (<span className="font-mono text-[#96B8A6]">{VOICE_MODEL_ID}</span>) · <span className="font-mono text-[#A7F3D0]">Alt+M</span> to dictate · <span className="font-mono text-[#A7F3D0]">Esc</span> to cancel
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              const next = saveVoiceSettings({ enabled: !voiceSettings.enabled });
              setVoiceSettings(next);
              if (!next.enabled) stopMicTest();
            }}
            className={`h-7 px-3 rounded-md text-[11px] font-medium border cursor-pointer transition-colors ${
              voiceSettings.enabled
                ? 'bg-[#122D21] border-[#2E7D57] text-[#8CE6BD]'
                : 'bg-[#16201B] border-[#263B30] text-[#7A9687]'
            }`}
          >
            {voiceSettings.enabled ? 'Enabled' : 'Disabled'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] text-[#7F9B8C]">Input Microphone</label>
              <button
                type="button"
                onClick={() => void refreshMicDevices(true)}
                className="inline-flex items-center gap-1 text-[10.5px] text-[#789787] hover:text-[#A7F3D0] cursor-pointer"
                title="Refresh microphone list"
              >
                <RefreshCw className="w-3 h-3" />
                Refresh
              </button>
            </div>
            <SelectDropdown
              value={voiceSettings.deviceId}
              options={[
                { value: '', label: 'System Default Microphone' },
                ...micDevices.map((d) => ({ value: d.deviceId, label: d.label })),
              ]}
              onChange={(val) => {
                const next = saveVoiceSettings({ deviceId: val });
                setVoiceSettings(next);
                if (testingMic) {
                  stopMicTest();
                }
              }}
              icon={<Mic className="w-3 h-3" />}
              className="w-full"
            />
          </div>

          <div>
            <label className="block text-[11px] text-[#7F9B8C] mb-1">
              Input Level &amp; Auto-Stop
            </label>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleToggleMicTest()}
                className={`h-8 px-2.5 rounded-lg border text-xs inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors ${
                  testingMic
                    ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                    : 'bg-[#1A2B22] hover:bg-[#233B2E] border-[#2A4637] text-[#CEE1D7]'
                }`}
              >
                {testingMic ? <Square className="w-3 h-3 fill-current" /> : <Volume2 className="w-3.5 h-3.5 text-[#34D399]" />}
                <span>{testingMic ? 'Stop' : 'Test Mic'}</span>
              </button>

              <div
                className="flex-1 h-2.5 rounded-full bg-[#09100C] border border-[#1E3328] overflow-hidden"
                title="Live microphone input level"
              >
                <div
                  className={`h-full transition-[width] duration-75 ${
                    testLevel > 0.85 ? 'bg-amber-400' : 'bg-[#10B981]'
                  }`}
                  style={{ width: `${Math.round(testLevel * 100)}%` }}
                />
              </div>

              <button
                type="button"
                onClick={() =>
                  setVoiceSettings(
                    saveVoiceSettings({ autoStopOnSilence: !voiceSettings.autoStopOnSilence })
                  )
                }
                title="Automatically finish recording after ~2s of silence"
                className={`h-8 px-2.5 rounded-lg border text-[11px] cursor-pointer shrink-0 transition-colors ${
                  voiceSettings.autoStopOnSilence
                    ? 'bg-[#122D21] border-[#2E7D57] text-[#8CE6BD]'
                    : 'bg-[#141E19] border-[#243B2F] text-[#799586]'
                }`}
              >
                {voiceSettings.autoStopOnSilence ? 'Auto-stop On' : 'Manual Stop'}
              </button>
            </div>
          </div>
        </div>

        <div className="pt-2.5 border-t border-[#1A2C23] flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex items-center gap-2 text-[#8CA89A]">
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10.5px] font-mono ${
                modelCached
                  ? 'bg-emerald-500/12 border-emerald-500/35 text-[#8CE6BD]'
                  : 'bg-[#14201A] border-[#243B2F] text-[#7D998A]'
              }`}
            >
              {speechBackend
                ? `Ready · ${speechBackend.toUpperCase()}`
                : modelCached
                  ? 'Cached locally'
                  : 'Not downloaded (~45 MB)'}
            </span>
            {preloadingModel && preloadProgress !== null && (
              <span className="font-mono text-[11px] text-[#A7F3D0]">
                Downloading {preloadProgress}%…
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {!modelCached && (
              <button
                type="button"
                disabled={preloadingModel}
                onClick={() => void handlePreloadModel()}
                className="h-7 px-2.5 rounded-md bg-[#1A2B22] hover:bg-[#233B2E] border border-[#2A4637] text-[11px] text-[#CEE1D7] cursor-pointer disabled:opacity-50"
              >
                {preloadingModel ? 'Downloading…' : 'Preload Model'}
              </button>
            )}
            {modelCached && (
              <button
                type="button"
                onClick={() => void handleClearModelCache()}
                className="h-7 px-2.5 rounded-md bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/25 text-[11px] text-rose-200 cursor-pointer"
              >
                Clear Cache
              </button>
            )}
          </div>
        </div>

        {voiceErr && (
          <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-[11px] text-rose-200">
            {voiceErr}
          </div>
        )}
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

        <div className="pt-3 border-t border-[#1D2F25] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#8CA89A]">
            <Bell className="w-3.5 h-3.5 text-[#34D399]" />
            <span>Native Windows notifications enabled for chat, feedback, bugs &amp; tasks</span>
            <button
              type="button"
              onClick={handleTestNotification}
              className="text-[11px] text-[#34D399] hover:text-[#6EE7B7] underline cursor-pointer ml-1"
            >
              Test
            </button>
          </div>
          <button
            type="submit"
            className="h-8 flex items-center gap-1.5 px-4 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn shrink-0"
          >
            <Save className="w-3.5 h-3.5" /> Save &amp; Sync
          </button>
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
