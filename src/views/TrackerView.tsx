import { useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  FolderInput,
  GitBranch,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  AlertTriangle,
} from 'lucide-react';
import type {
  ActivityLogEntry,
  ApprovedProject,
  BlenderBridgeStatus,
  ManualEntryInput,
  TimeSession,
  TrackerStatus,
} from '../types';
import { formatDurationShort, formatShortDateTime, formatTimer, isToday } from '../lib/format';
import { api } from '../lib/tauri';

interface TrackerViewProps {
  status: TrackerStatus;
  projects: ApprovedProject[];
  sessions: TimeSession[];
  activityLog: ActivityLogEntry[];
  blenderStatus: BlenderBridgeStatus | null;
  onTogglePause: () => void;
  onAddManualEntry: (input: ManualEntryInput) => Promise<void>;
  onDeleteSession: (id: string) => Promise<void>;
  onRefreshBlender: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onGoToProjects: () => void;
}

export function TrackerView({
  status,
  projects,
  sessions,
  activityLog,
  blenderStatus,
  onTogglePause,
  onAddManualEntry,
  onDeleteSession,
  onRefreshBlender,
  onSyncNow,
  onGoToProjects,
}: TrackerViewProps) {
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [category, setCategory] = useState('meeting');
  const [notes, setNotes] = useState('');
  const [manualBusy, setManualBusy] = useState(false);
  const [blenderNotice, setBlenderNotice] = useState<string | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);

  const effectiveProjectId = projectId || projects[0]?.id || '';

  const todaySeconds =
    sessions
      .filter((s) => isToday(s.startedAt) && s.status !== 'active')
      .reduce((acc, s) => acc + s.durationSeconds, 0) +
    (status.state === 'tracking' ? status.activeSessionSeconds : 0);

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveProjectId || durationMinutes <= 0) return;
    setManualBusy(true);
    try {
      const startedAt = new Date(Date.now() - durationMinutes * 60 * 1000).toISOString();
      await onAddManualEntry({
        projectId: effectiveProjectId,
        startedAt,
        durationMinutes,
        category,
        notes,
        taskId: null,
      });
      setNotes('');
    } finally {
      setManualBusy(false);
    }
  };

  const handleInstallBlender = async (version: string) => {
    setBlenderNotice(null);
    try {
      const installedPath = await api.installBlenderAddon(version);
      await onRefreshBlender();
      setBlenderNotice(
        `Installed to ${installedPath}. Enable "Runetrack Activity Bridge" in Blender Preferences → Add-ons.`
      );
    } catch (err) {
      setBlenderNotice(`Install error: ${String(err)}`);
    }
  };

  const handleExportToTeamTools = async () => {
    setBlenderNotice(null);
    try {
      const folder = await api.pickFolder('Select your Blender Team Tools Add-on folder');
      if (!folder) return;
      const exported = await api.exportBlenderBridgeToFolder(folder);
      setBlenderNotice(
        `Exported bridge module to ${exported}. Import runetrack_bridge and call register()/unregister() inside your Team Tools add-on.`
      );
    } catch (err) {
      setBlenderNotice(`Export error: ${String(err)}`);
    }
  };

  const handleSync = async () => {
    setSyncBusy(true);
    try {
      await onSyncNow();
    } finally {
      setSyncBusy(false);
    }
  };

  const badgeColors: Record<string, string> = {
    tracking: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    paused: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    idle: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30',
    unverified: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    excluded_personal: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    inactive: 'bg-[#1D2130] text-[#9BA2BA] border-[#292E42]',
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">Live Activity Tracker</h1>
          <p className="text-xs text-[#858CA3] mt-0.5">
            Native Rust background engine · Godot &amp; Blender · Fixed 5-minute idle cutoff
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleSync}
            disabled={syncBusy}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#161923] hover:bg-[#1E2230] border border-[#24293A] text-[#C6CCE0] transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncBusy ? 'animate-spin' : ''}`} />
            Sync Now
          </button>
          <button
            onClick={onTogglePause}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              status.isPaused
                ? 'bg-[#7C6AF6] hover:bg-[#6C58EC] text-white'
                : 'bg-[#1D2130] hover:bg-[#272D40] text-[#E6E9F4] border border-[#2A3046]'
            }`}
          >
            {status.isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            {status.isPaused ? 'Resume Tracking' : 'Pause Tracking'}
          </button>
        </div>
      </div>

      {/* Live Engine Status Card */}
      <div className="rounded-xl bg-[#12151E] border border-[#202433] p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <div className="flex items-center gap-2.5">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
                  badgeColors[status.state] ?? badgeColors.inactive
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    status.state === 'tracking' ? 'bg-emerald-400 animate-pulse' : 'bg-current'
                  }`}
                />
                {status.state.replace('_', ' ').toUpperCase()}
              </span>
              {status.activeApp && (
                <span className="text-xs px-2 py-0.5 rounded bg-[#1B1F2E] text-[#C5CBE0] capitalize">
                  {status.activeApp}
                </span>
              )}
              {status.activeRepoIdentity && (
                <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#8E96B0] bg-[#161924] px-2 py-0.5 rounded border border-[#232839]">
                  <GitBranch className="w-3 h-3 text-[#7C6AF6]" />
                  {status.activeRepoIdentity}
                </span>
              )}
            </div>
            <div className="text-sm text-[#DCE0EE]">{status.statusReason}</div>
          </div>

          <div className="text-right">
            <div className="text-[11px] uppercase tracking-wider text-[#6F768E]">
              Active Session
            </div>
            <div className="text-3xl font-mono font-semibold tabular-nums text-white mt-0.5">
              {formatTimer(status.activeSessionSeconds)}
            </div>
            <div className="text-xs text-[#858CA3] mt-1">
              Today total:{' '}
              <span className="font-mono text-[#D2D7E8]">{formatDurationShort(todaySeconds)}</span>
            </div>
          </div>
        </div>

        {/* Transparency & Privacy Bar */}
        <div className="mt-4 pt-4 border-t border-[#1D2130] grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
          <div className="flex items-center gap-2 text-[#98A0B8]">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>No screenshots or keystrokes</span>
          </div>
          <div className="flex items-center gap-2 text-[#98A0B8]">
            <Clock className="w-4 h-4 text-[#7C6AF6] shrink-0" />
            <span className="tabular-nums">
              Idle: {status.idleSeconds}s / {status.idleThresholdSeconds}s
            </span>
          </div>
          <div className="flex items-center gap-2 text-[#98A0B8]">
            <Cpu className="w-4 h-4 text-sky-400 shrink-0" />
            <span>
              Blender IPC:{' '}
              {status.blenderConnectedInstances > 0
                ? `${status.blenderConnectedInstances} connected`
                : `Listening :${blenderStatus?.ipcPort ?? '—'}`}
            </span>
          </div>
          <div className="flex items-center gap-2 text-[#98A0B8]">
            <GitBranch className="w-4 h-4 text-violet-400 shrink-0" />
            <span>
              {projects.reduce((acc, p) => acc + p.repos.length, 0)} approved Git repo(s)
            </span>
          </div>
        </div>

        {projects.length === 0 && (
          <div className="mt-4 rounded-lg bg-[#1A1829] border border-[#342D5C] p-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-[#D3CCF8]">
              <AlertTriangle className="w-4 h-4 text-[#9B8CFF] shrink-0" />
              <span>
                No approved project repositories yet. Add your wizard game Git repo so Godot and
                Blender hours are credited automatically.
              </span>
            </div>
            <button
              onClick={onGoToProjects}
              className="px-3 py-1.5 rounded-md bg-[#7C6AF6] hover:bg-[#6C58EC] text-white text-xs font-medium shrink-0 cursor-pointer"
            >
              Add Project Repo
            </button>
          </div>
        )}
      </div>

      {/* Two Column: Manual Entry + Blender Integration */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Manual Time Entry */}
        <form
          onSubmit={handleManualSubmit}
          className="rounded-xl bg-[#12151E] border border-[#202433] p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Log Manual Time</h2>
              <p className="text-xs text-[#7E859A]">
                Meetings, game design planning, playtests, and offline work
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-[#8E96B0] mb-1">Project</label>
              <select
                value={effectiveProjectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full rounded-lg bg-[#0D0F16] border border-[#24293B] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#7C6AF6]"
              >
                {projects.length === 0 && <option value="">Create a project first</option>}
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-[#8E96B0] mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-lg bg-[#0D0F16] border border-[#24293B] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#7C6AF6]"
              >
                <option value="meeting">Team Meeting</option>
                <option value="planning">Game Design &amp; Planning</option>
                <option value="playtest">Playtesting</option>
                <option value="offline">Offline / Research</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] text-[#8E96B0] mb-1">Minutes</label>
              <input
                type="number"
                min={5}
                max={720}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                className="w-full rounded-lg bg-[#0D0F16] border border-[#24293B] px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-[#7C6AF6]"
              />
            </div>
            <div className="col-span-2">
              <label className="block text-[11px] text-[#8E96B0] mb-1">Notes</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Spell combat sync, level review..."
                className="w-full rounded-lg bg-[#0D0F16] border border-[#24293B] px-3 py-2 text-xs text-white placeholder-[#565D75] focus:outline-none focus:border-[#7C6AF6]"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={manualBusy || !effectiveProjectId}
            className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#7C6AF6] hover:bg-[#6B58EB] disabled:opacity-40 text-white text-xs font-medium transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Manual Entry
          </button>
        </form>

        {/* Blender Bridge Add-on Manager */}
        <div className="rounded-xl bg-[#12151E] border border-[#202433] p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-white">Blender IPC Bridge</h2>
                <p className="text-xs text-[#7E859A]">
                  Localhost port{' '}
                  <span className="font-mono text-[#BCC2D6]">
                    127.0.0.1:{blenderStatus?.ipcPort ?? '—'}
                  </span>{' '}
                  · Token authenticated
                </p>
              </div>
              <span
                className={`text-[11px] px-2 py-0.5 rounded-full border ${
                  (blenderStatus?.connectedInstances ?? 0) > 0
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-[#191D2A] text-[#858CA3] border-[#252A3C]'
                }`}
              >
                {(blenderStatus?.connectedInstances ?? 0) > 0
                  ? `${blenderStatus?.connectedInstances} Active`
                  : 'No Blender Running'}
              </span>
            </div>

            {blenderStatus && blenderStatus.targets.length > 0 ? (
              <div className="space-y-2">
                {blenderStatus.targets.map((target) => (
                  <div
                    key={target.version}
                    className="flex items-center justify-between rounded-lg bg-[#0D0F16] border border-[#1E2231] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-white">
                        Blender {target.version}
                      </div>
                      <div className="text-[11px] text-[#6E758C] truncate">
                        {target.installed ? 'Bridge add-on installed' : 'Ready to install'}
                      </div>
                    </div>
                    <button
                      onClick={() => handleInstallBlender(target.version)}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer shrink-0 ${
                        target.installed
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/20'
                          : 'bg-[#7C6AF6] hover:bg-[#6C58EC] text-white'
                      }`}
                    >
                      {target.installed ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" /> Reinstall
                        </>
                      ) : (
                        <>
                          <Download className="w-3.5 h-3.5" /> Install
                        </>
                      )}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rounded-lg bg-[#0D0F16] border border-[#1E2231] p-3 text-xs text-[#858CA3]">
                No Blender installations detected in AppData yet. You can export the bridge module
                directly into your existing Blender Team Tools add-on folder below.
              </div>
            )}

            {blenderNotice && (
              <div className="rounded-lg bg-[#181B29] border border-[#2E344D] p-2.5 text-[11px] text-[#C8CEEA] break-all">
                {blenderNotice}
              </div>
            )}
          </div>

          <button
            onClick={handleExportToTeamTools}
            className="w-full flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#1A1E2B] hover:bg-[#23283A] border border-[#292F45] text-[#D7DCF0] text-xs font-medium transition-colors cursor-pointer"
          >
            <FolderInput className="w-3.5 h-3.5 text-[#9B8CFF]" />
            Export Bridge Module to Team Tools Add-on Folder
          </button>
        </div>
      </div>

      {/* Personal Activity History + Recent Engine Transitions */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="xl:col-span-2 rounded-xl bg-[#12151E] border border-[#202433] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#1E2230] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Personal Activity History</h2>
            <span className="text-[11px] text-[#7E859A]">{sessions.length} recorded sessions</span>
          </div>
          <div className="divide-y divide-[#1B1F2C] max-h-[360px] overflow-y-auto">
            {sessions.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6E758C]">
                No sessions yet. Open an approved Godot or Blender project, or log manual time
                above.
              </div>
            ) : (
              sessions.map((s) => (
                <div
                  key={s.id}
                  className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-[#161A25] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: s.projectColor || '#7C6AF6' }}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-medium text-white truncate">
                          {s.projectName}
                        </span>
                        <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#1C202E] text-[#9EA6BE]">
                          {s.appName}
                        </span>
                        {s.source === 'manual' && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-violet-500/15 text-violet-300">
                            {s.category}
                          </span>
                        )}
                        {s.status === 'recovered' && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">
                            recovered
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[#777E95] mt-0.5 truncate">
                        {formatShortDateTime(s.startedAt)}
                        {s.notes ? ` · ${s.notes}` : ''}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-xs font-mono tabular-nums text-[#E2E6F3]">
                      {formatDurationShort(s.durationSeconds)}
                    </span>
                    {s.status !== 'active' && (
                      <button
                        onClick={() => onDeleteSession(s.id)}
                        title="Delete session"
                        className="p-1 rounded text-[#626980] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Transparent Engine Log */}
        <div className="rounded-xl bg-[#12151E] border border-[#202433] overflow-hidden">
          <div className="px-4 py-3.5 border-b border-[#1E2230]">
            <h2 className="text-sm font-semibold text-white">Transparency Log</h2>
            <p className="text-[11px] text-[#7E859A]">Local-only state transitions</p>
          </div>
          <div className="divide-y divide-[#1B1F2C] max-h-[360px] overflow-y-auto">
            {activityLog.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#6E758C]">No transitions logged yet.</div>
            ) : (
              activityLog.slice(0, 30).map((entry) => (
                <div key={entry.id} className="px-4 py-2.5 text-xs">
                  <div className="flex items-center justify-between text-[11px] text-[#7B8299]">
                    <span className="uppercase font-mono text-[10px] text-[#A298FF]">
                      {entry.state}
                    </span>
                    <span>{formatShortDateTime(entry.timestamp)}</span>
                  </div>
                  <div className="text-[#C8CEE2] mt-0.5 leading-snug">{entry.message}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
