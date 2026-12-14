import { useState } from 'react';
import {
  AlertTriangle,
  Clock,
  Cpu,
  GitBranch,
  GitCommit,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  Terminal,
  Timer,
  Trash2,
} from 'lucide-react';
import type {
  ActivityLogEntry,
  ApprovedProject,
  BlenderBridgeStatus,
  GitCommitEntry,
  TeamMemberProfile,
  TimeSession,
  TrackerStatus,
} from '../types';
import { formatAppName, formatDurationShort, formatShortDateTime, formatTimer, isToday } from '../lib/format';
import { findCommitsForSession } from '../lib/gitMatch';
import type { ContextMenuState } from '../components/ContextMenu';

interface TrackerViewProps {
  status: TrackerStatus;
  projects: ApprovedProject[];
  sessions: TimeSession[];
  activityLog: ActivityLogEntry[];
  blenderStatus: BlenderBridgeStatus | null;
  manualActive: boolean;
  manualElapsedSeconds: number;
  manualNextCheckInSeconds: number;
  onStartManual: () => void;
  onStopManual: () => Promise<void>;
  onTogglePause: () => void;
  onDeleteSession: (id: string) => Promise<void>;
  onSyncNow: () => Promise<void>;
  onGoToProjects: () => void;
  gitCommits: GitCommitEntry[];
  roster: TeamMemberProfile[];
  currentUser: { userId: string | null; email: string | null; displayName: string | null };
  onOpenContextMenu: (menu: ContextMenuState) => void;
}

export function TrackerView({
  status,
  projects,
  sessions,
  activityLog,
  blenderStatus,
  manualActive,
  manualElapsedSeconds,
  manualNextCheckInSeconds,
  onStartManual,
  onStopManual,
  onTogglePause,
  onDeleteSession,
  onSyncNow,
  onGoToProjects,
  gitCommits,
  roster,
  currentUser,
  onOpenContextMenu,
}: TrackerViewProps) {
  const [syncBusy, setSyncBusy] = useState(false);
  const [expandedSessionId, setExpandedSessionId] = useState<string | null>(null);
  const [showEngineLog, setShowEngineLog] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const todaySeconds =
    sessions
      .filter((s) => isToday(s.startedAt) && s.status !== 'active')
      .reduce((acc, s) => acc + s.durationSeconds, 0) +
    (status.activeSessionId ? status.activeSessionSeconds : 0);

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
    inactive: 'bg-[#1B2D24] text-[#8CA899] border-[#284234]',
  };

  const nextCheckMins = Math.floor(manualNextCheckInSeconds / 60);
  const nextCheckSecs = manualNextCheckInSeconds % 60;

  return (
    <div className="h-full min-h-[500px] max-w-5xl mx-auto w-full flex flex-col gap-3.5">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">Live Activity Tracker</h1>
          <p className="text-xs text-[#779384] mt-0.5">
            Native Rust engine · Godot, Blender &amp; Live Repo Watcher · Sessions end after 5 minutes of inactivity
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={handleSync}
            disabled={syncBusy}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-[#14201A] hover:bg-[#1D2F25] border border-[#243B2F] text-[#BAD2C5] transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncBusy ? 'animate-spin' : ''}`} />
            Sync Now
          </button>
          <button
            disabled={manualActive} onClick={onTogglePause}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              status.isPaused
                ? 'bg-[#10B981] hover:bg-[#059669] text-[#05140C] font-semibold pixel-btn'
                : 'bg-[#1B2D24] hover:bg-[#274033] text-[#E2EFE8] border border-[#2A4637]'
            }`}
          >
            {status.isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            {manualActive ? 'Auto suspended' : status.isPaused ? 'Resume Tracking' : 'Pause Tracking'}
          </button>
        </div>
      </div>

      {/* Live Engine Status Card */}
      <div className="rounded-lg bg-[#101814] border border-[#1F3228] overflow-hidden pixel-surface">
        <div className="h-[3px] w-full pixel-gradient-bar opacity-85" />
        <div className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2 max-w-2xl">
              <div className="flex items-center gap-2.5 flex-wrap">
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
                  <span className="text-xs px-2 py-0.5 rounded bg-[#192920] text-[#B9D1C4]">
                    {formatAppName(status.activeApp)}
                  </span>
                )}
                {status.activeRepoIdentity && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-[#7F9B8C] bg-[#14201A] px-2 py-0.5 rounded border border-[#23392D]">
                    <GitBranch className="w-3 h-3 text-[#10B981]" />
                    {status.activeRepoIdentity}
                  </span>
                )}
                {(status.watchedReposCount ?? 0) > 0 && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-300/90 bg-emerald-500/10 px-2 py-0.5 rounded border border-emerald-500/25">
                    {status.watchedReposCount} repo{status.watchedReposCount === 1 ? '' : 's'} watched
                  </span>
                )}
              </div>
              <div className="text-sm text-[#D6E7DE]">{status.statusReason}</div>
            </div>

            <div className="text-right">
              <div className="text-[11px] uppercase tracking-wider text-[#617D6E]">
                Active Session
              </div>
              <div className="text-3xl font-mono font-semibold tabular-nums text-white mt-0.5">
                {formatTimer(status.activeSessionSeconds)}
              </div>
              <div className="text-xs text-[#779384] mt-1">
                Today total:{' '}
                <span className="font-mono text-[#C8DDD2]">{formatDurationShort(todaySeconds)}</span>
              </div>
            </div>
          </div>

          {/* Transparency & Privacy Bar */}
          <div className="mt-4 pt-4 border-t border-[#1B2D24] grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div className="flex items-center gap-2 text-[#89A596]">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>No screenshots or keystrokes</span>
            </div>
            <div className="flex items-center gap-2 text-[#89A596]">
              <Clock className="w-4 h-4 text-[#10B981] shrink-0" />
              <span className="tabular-nums">
                Idle: {status.idleSeconds}s / {status.idleThresholdSeconds}s
              </span>
            </div>
            <div className="flex items-center gap-2 text-[#89A596]">
              <Cpu className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                Blender Bridge:{' '}
                {(blenderStatus?.connectedInstances ?? 0) > 0
                  ? `${blenderStatus?.connectedInstances} connected`
                  : 'Ready'}
              </span>
            </div>
            <div className="flex items-center gap-2 text-[#89A596]">
              <GitBranch className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                {projects.reduce((acc, p) => acc + p.repos.length, 0)} tracked Git repo(s)
              </span>
            </div>
          </div>

          {projects.reduce((acc, p) => acc + p.repos.length, 0) === 0 && (
            <div className="mt-4 rounded-lg bg-[#0F1E17] border border-[#1F4432] p-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-[#A7F3D0]">
                <AlertTriangle className="w-4 h-4 text-[#34D399] shrink-0" />
                <span>
                  No repository connected. Add a Git repository in Project, or ask the owner to connect one.
                </span>
              </div>
              <button
                onClick={onGoToProjects}
                className="px-3 py-1.5 rounded-md bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold shrink-0 cursor-pointer pixel-btn"
              >
                Open Project
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Streamlined Live Manual Session Card */}
      <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-5 flex flex-wrap items-center justify-between gap-4 pixel-surface">
        <div className="flex items-center gap-3.5">
          <div
            className={`w-10 h-10 rounded-lg flex items-center justify-center border ${
              manualActive
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-[#15221B] border-[#243B2F] text-[#708C7D]'
            }`}
          >
            <Timer className={`w-5 h-5 ${manualActive ? 'animate-pulse' : ''}`} />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Manual Session</h2>
            <p className="text-xs text-[#708C7D] mt-0.5">
              {manualActive
                ? `Running · Next "Still working?" check-in in ${nextCheckMins}m ${String(nextCheckSecs).padStart(2, '0')}s`
                : 'For meetings, planning, or work outside Godot & Blender · Checks in every 10 minutes'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-4">
          {manualActive && (
            <span className="text-xl font-mono font-semibold tabular-nums text-[#6EE7B7]">
              {formatTimer(manualElapsedSeconds)}
            </span>
          )}

          {manualActive ? (
            <button
              onClick={() => void onStopManual()}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-200 text-xs font-medium cursor-pointer"
            >
              <Square className="w-3.5 h-3.5" />
              End Session
            </button>
          ) : (
            <button
              onClick={onStartManual}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
            >
              <Play className="w-3.5 h-3.5" />
              Start Manual Session
            </button>
          )}
        </div>
      </div>

      {/* Personal Activity History + Collapsible Engine Log */}
      <div className={`flex-1 min-h-0 grid grid-cols-1 gap-4 ${showEngineLog ? 'xl:grid-cols-3' : ''}`}>
        <div
          className={`${
            showEngineLog ? 'xl:col-span-2' : ''
          } rounded-xl bg-[#101814] border border-[#1F3228] overflow-hidden pixel-surface flex flex-col min-h-0`}
        >
          <div className="px-5 py-3 border-b border-[#1D2F25] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5">
              <h2 className="text-sm font-semibold text-white">Personal Activity History</h2>
              <span className="text-[11px] text-[#708C7D]">{sessions.length} recorded</span>
            </div>
            <button
              type="button"
              onClick={() => setShowEngineLog((v) => !v)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] border transition-colors cursor-pointer ${
                showEngineLog
                  ? 'bg-[#182B21] border-[#34D399]/50 text-[#A7F3D0]'
                  : 'bg-[#0C1410] border-[#1F3228] text-[#779384] hover:text-white'
              }`}
            >
              <Terminal className="w-3 h-3" />
              Engine Log
            </button>
          </div>
          <div className="divide-y divide-[#192920] flex-1 min-h-0 overflow-y-auto">
            {sessions.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#607C6D]">
                No sessions yet. Open an approved Godot or Blender project, or start a manual
                session above.
              </div>
            ) : (
              sessions.map((s) => {
                const matchedCommits = findCommitsForSession(
                  gitCommits,
                  s.startedAt,
                  s.endedAt,
                  roster,
                  currentUser
                );
                const isExpanded = expandedSessionId === s.id;
                return (
                  <div
                    key={s.id}
                    onContextMenu={(e) => {
                      if (s.status === 'active') return;
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenContextMenu({
                        x: e.clientX,
                        y: e.clientY,
                        title: `${s.projectName} · ${formatAppName(s.appName)}`,
                        items: [
                          {
                            id: 'delete-session',
                            label: 'Delete Session',
                            icon: <Trash2 className="w-3.5 h-3.5" />,
                            danger: true,
                            onSelect: () => void onDeleteSession(s.id),
                          },
                        ],
                      });
                    }}
                    className="hover:bg-[#15211B] transition-colors"
                  >
                    <div className="px-5 py-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: s.projectColor || '#10B981' }}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-medium text-white truncate">
                              {s.projectName}
                            </span>
                            <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#1A2B22] text-[#8FAB9C]">
                              {formatAppName(s.appName)}
                            </span>
                            {matchedCommits.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedSessionId(isExpanded ? null : s.id)
                                }
                                className="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 cursor-pointer"
                              >
                                <GitCommit className="w-2.5 h-2.5" />
                                {matchedCommits.length}{' '}
                                {matchedCommits.length === 1 ? 'commit' : 'commits'}
                              </button>
                            )}
                            {s.status === 'recovered' && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">
                                recovered
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-[#698576] mt-0.5 truncate">
                            {formatShortDateTime(s.startedAt)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-xs font-mono tabular-nums text-[#DDECE4]">
                          {formatDurationShort(s.durationSeconds)}
                        </span>
                        {s.status !== 'active' &&
                          (confirmDeleteId === s.id ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteId(null);
                                  void onDeleteSession(s.id);
                                }}
                                className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-[10px] text-white cursor-pointer"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-1.5 py-0.5 rounded bg-[#1A2B22] text-[10px] text-[#C8DDD2] cursor-pointer"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(s.id)}
                              title="Delete session"
                              className="p-1 rounded text-[#547061] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ))}
                      </div>
                    </div>

                    {isExpanded && matchedCommits.length > 0 && (
                      <div className="px-10 pb-3 space-y-1">
                        {matchedCommits.map((c) => (
                          <div
                            key={c.hash}
                            className="flex items-center justify-between gap-2 text-[11px] text-[#9BB5A7] bg-[#0B120E] border border-[#1B2C22] rounded px-2.5 py-1"
                          >
                            <span className="truncate">{c.subject}</span>
                            <span className="font-mono text-[10px] text-[#627E6F] shrink-0">
                              {c.shortHash}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Collapsible Engine Log */}
        {showEngineLog && (
          <div className="rounded-xl bg-[#101814] border border-[#1F3228] overflow-hidden pixel-surface flex flex-col min-h-0">
            <div className="px-4 py-3 border-b border-[#1D2F25] shrink-0">
              <h2 className="text-sm font-semibold text-white">Engine Log</h2>
              <p className="text-[11px] text-[#708C7D]">Local-only state transitions</p>
            </div>
            <div className="divide-y divide-[#192920] flex-1 min-h-0 overflow-y-auto">
              {activityLog.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#607C6D]">
                  No transitions logged yet.
                </div>
              ) : (
                activityLog.slice(0, 30).map((entry) => (
                  <div key={entry.id} className="px-4 py-2.5 text-xs">
                    <div className="flex items-center justify-between text-[11px] text-[#6D897A]">
                      <span className="uppercase font-mono text-[10px] text-[#6EE7B7]">
                        {entry.state}
                      </span>
                      <span>{formatShortDateTime(entry.timestamp)}</span>
                    </div>
                    <div className="text-[#BDD5C8] mt-0.5 leading-snug">{entry.message}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
