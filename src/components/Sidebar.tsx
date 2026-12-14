import {
  Activity,
  BarChart3,
  Bell,
  Bug,
  CheckSquare,
  Cloud,
  CloudOff,
  FolderGit2,
  GitBranch,
  LayoutDashboard,
  MessageSquare,
  MessageSquarePlus,
  Pause,
  Play,
  Settings,
  Square,
  Timer,
} from 'lucide-react';
import type { AppSettings, NavSection, TrackerStatus } from '../types';
import type { ContextMenuState } from './ContextMenu';
import { formatAppName, formatTimer } from '../lib/format';
import { UserAvatar } from './UserAvatar';

export type CloudSyncState = 'connecting' | 'live' | 'polling' | 'auth_expired' | 'offline';

interface SidebarProps {
  active: NavSection;
  onNavigate: (section: NavSection) => void;
  status: TrackerStatus;
  manualActive: boolean;
  manualElapsedSeconds: number;
  onStartManual: () => void;
  onStopManual: () => void;
  onTogglePause: () => void;
  settings: AppSettings;
  pending: number;
  failed: number;
  cloudSyncState?: CloudSyncState;
  onCloudSyncAction?: () => void;
  counts: {
    tasks: number;
    tasksUnread?: number;
    bugs: number;
    bugsUnread?: number;
    feedback: number;
    feedbackUnread?: number;
    chat: number;
    github: number;
  };
  onOpenContextMenu: (menu: ContextMenuState) => void;
}

const NAV_GROUPS: Array<{
  label: string;
  items: Array<{
    id: NavSection;
    label: string;
    icon: typeof Activity;
    badgeKey?: 'tasks' | 'bugs' | 'feedback' | 'chat' | 'github';
  }>;
}> = [
  {
    label: 'Studio',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'chat', label: 'Chat', icon: MessageSquare, badgeKey: 'chat' },
      { id: 'tasks', label: 'To-Do', icon: CheckSquare, badgeKey: 'tasks' },
      { id: 'bugs', label: 'Bugs', icon: Bug, badgeKey: 'bugs' },
      { id: 'feedback', label: 'Feedback', icon: MessageSquarePlus, badgeKey: 'feedback' },
      { id: 'github', label: 'GitHub', icon: GitBranch, badgeKey: 'github' },
      { id: 'reports', label: 'Reports', icon: BarChart3 },
    ],
  },
  {
    label: 'Workspace',
    items: [
      { id: 'team', label: 'Project', icon: FolderGit2 },
      { id: 'settings', label: 'Settings', icon: Settings },
    ],
  },
];

export function Sidebar({
  active,
  onNavigate,
  status,
  manualActive,
  manualElapsedSeconds,
  onStartManual,
  onStopManual,
  onTogglePause,
  settings,
  pending, failed, cloudSyncState = 'offline',
  onCloudSyncAction,
  counts,
  onOpenContextMenu,
}: SidebarProps) {
  const manualStandby = Boolean(status.manualMode && !manualActive);
  const manualOn = Boolean(manualActive || status.manualMode);
  const isTrackingAnything = manualActive || status.state === 'tracking';

  const statusDotClass = isTrackingAnything
    ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)] animate-pulse'
    : status.state === 'paused' || status.state === 'unverified'
      ? 'bg-amber-400'
      : status.state === 'excluded_personal'
        ? 'bg-sky-400'
        : 'bg-zinc-500';

  const statusLabel = manualActive
    ? 'Manual Session'
    : status.state === 'tracking'
      ? status.activeProjectName ?? 'Tracking'
      : status.state === 'paused'
        ? 'Paused'
        : status.state === 'idle'
          ? 'Idle (5m+)'
          : status.state === 'unverified'
            ? 'Unverified'
            : status.state === 'excluded_personal'
              ? 'Personal Excluded'
              : 'Standing By';

  const timerDisplay = manualActive
    ? formatTimer(manualElapsedSeconds)
    : status.state === 'tracking'
      ? formatTimer(status.activeSessionSeconds)
      : '00:00:00';

  const subLabel = manualActive
    ? 'Manual fallback · auto on Godot/Blender/Repo'
    : status.activeApp
      ? manualStandby
        ? `${formatAppName(status.activeApp)} · manual standby`
        : formatAppName(status.activeApp)
      : (status.watchedReposCount ?? 0) > 0
        ? 'Godot · Blender · Repo'
        : 'Godot · Blender';

  const isSyncedCloud = Boolean(settings.userId && settings.teamId);

  return (
    <aside className="w-[232px] shrink-0 bg-[#0C120F] border-r border-[#1A2B22] flex flex-col h-full">
      {/* Ambient Live Tracker & 1-Click Manual Session Card */}
      <div className="p-3 border-b border-[#1A2B22]">
        <div
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onOpenContextMenu({
              x: e.clientX,
              y: e.clientY,
              title: 'Live Tracker',
              items: [
                {
                  id: 'open-tracker',
                  label: 'Open Activity & Diagnostics',
                  icon: <Activity className="w-3.5 h-3.5" />,
                  onSelect: () => onNavigate('tracker'),
                },
                manualOn
                  ? {
                      id: 'stop-manual',
                      label: manualStandby ? 'Turn Off Manual Standby' : 'End Manual Session',
                      icon: <Square className="w-3 h-3" />,
                      danger: true,
                      onSelect: onStopManual,
                    }
                  : {
                      id: 'start-manual',
                      label: 'Start Manual Session',
                      icon: <Timer className="w-3.5 h-3.5" />,
                      onSelect: onStartManual,
                    },
                {
                  id: 'toggle-pause',
                  label: status.isPaused ? 'Resume Auto-Tracking' : 'Pause Auto-Tracking',
                  icon: status.isPaused ? (
                    <Play className="w-3.5 h-3.5" />
                  ) : (
                    <Pause className="w-3.5 h-3.5" />
                  ),
                  dividerBefore: true,
                  onSelect: onTogglePause,
                },
              ],
            });
          }}
          className={`rounded-lg border p-2.5 transition-colors pixel-surface ${
            active === 'tracker'
              ? 'bg-[#13241B] border-[#2E5643]'
              : isTrackingAnything
                ? 'bg-[#102018] border-[#254A37]'
                : 'bg-[#121C17] border-[#21362B]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onNavigate('tracker')}
              title="Open Live Tracker & Activity History"
              className="flex items-center gap-2 min-w-0 text-left cursor-pointer group"
            >
              <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass}`} />
              <span className="text-xs font-medium text-[#DFEDE5] group-hover:text-white truncate">
                {statusLabel}
              </span>
            </button>

            <div className="flex items-center gap-1 shrink-0">
              {manualOn ? (
                <button
                  type="button"
                  onClick={onStopManual}
                  title={manualStandby ? 'Turn off Manual Fallback' : 'End Manual Session'}
                  className="p-1 rounded-md bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 transition-colors cursor-pointer"
                >
                  <Square className="w-3 h-3" />
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={onStartManual}
                    title="Start Manual Session (meetings, planning, offline)"
                    className="px-1.5 py-0.5 rounded-md bg-[#16281F] hover:bg-[#1F3A2D] border border-[#274737] text-[10px] font-medium text-[#9EE8C8] hover:text-white transition-colors cursor-pointer"
                  >
                    + Manual
                  </button>
                  <button
                    type="button"
                    onClick={onTogglePause}
                    title={status.isPaused ? 'Resume tracking' : 'Pause tracking'}
                    className="p-1 rounded-md bg-[#1B2D24] hover:bg-[#274033] text-[#AAC4B6] hover:text-white transition-colors cursor-pointer"
                  >
                    {status.isPaused ? (
                      <Play className="w-3 h-3" />
                    ) : (
                      <Pause className="w-3 h-3" />
                    )}
                  </button>
                </>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate('tracker')}
            className="w-full mt-1.5 flex items-center justify-between text-[11px] text-[#708C7D] hover:text-[#A8C3B5] cursor-pointer"
          >
            <span className="capitalize truncate">{subLabel}</span>
            <span
              className={`font-mono tabular-nums ${
                isTrackingAnything ? 'text-[#6EE7B7] font-medium' : 'text-[#9BB5A7]'
              }`}
            >
              {timerDisplay}
            </span>
          </button>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <div className="px-2 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#567263]">
              {group.label}
            </div>
            <div className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive = active === item.id;
                const badgeVal = item.badgeKey ? counts[item.badgeKey] : 0;
                return (
                  <button
                    key={item.id}
                    onClick={() => onNavigate(item.id)}
                    className={`relative w-full flex items-center justify-between px-2.5 py-1.5 rounded-[6px] text-[13px] transition-all duration-150 cursor-pointer ${
                      isActive
                        ? 'bg-[#15251D] text-white font-medium shadow-[inset_2.5px_0_0_#34D399,inset_0_0_0_1px_rgba(52,211,153,0.18)]'
                        : 'text-[#839F90] hover:bg-[#111C16] hover:text-[#D6E7DE]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-[#34D399]' : 'text-[#607C6D]'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      {((item.id === 'bugs' && (counts.bugsUnread ?? 0) > 0) ||
                        (item.id === 'tasks' && (counts.tasksUnread ?? 0) > 0) ||
                        (item.id === 'feedback' && (counts.feedbackUnread ?? 0) > 0)) && (
                        <span
                          title={
                            item.id === 'bugs'
                              ? 'Unread bug comments'
                              : item.id === 'tasks'
                                ? 'New To-Do task activity'
                                : 'New feedback posted'
                          }
                          className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-rose-500/20 border border-rose-500/45 text-rose-400"
                        >
                          <Bell className="w-2.5 h-2.5" />
                        </span>
                      )}
                      {badgeVal > 0 && (
                        <span
                          className={`text-[11px] font-mono tabular-nums px-1.5 py-0.2 rounded ${
                            item.id === 'chat'
                              ? 'bg-rose-500/15 border border-rose-500/35 text-rose-400 font-semibold'
                              : 'bg-[#20352A] text-[#90AC9D]'
                          }`}
                        >
                          {badgeVal}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Sync & User Footer */}
      <div className="p-2.5 border-t border-[rgba(110,231,183,0.08)] bg-[#0A100D]">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2 min-w-0">
            <UserAvatar
              name={settings.userDisplayName || 'You'}
              size="xs"
              online={isSyncedCloud && cloudSyncState === 'live'}
            />
            <span className="text-[#A8C4B6] font-medium truncate">
              {settings.userDisplayName || (isSyncedCloud ? 'Cloud Synced' : 'Offline SQLite')}
            </span>
          </div>
          {cloudSyncState === 'auth_expired' ? (
            <button
              type="button"
              onClick={onCloudSyncAction}
              title="Your cloud session expired — click to sign in again"
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/20 border border-rose-500/40 text-[10px] font-medium text-rose-300 hover:bg-rose-500/30 transition-colors cursor-pointer shrink-0"
            >
              <CloudOff className="w-3 h-3" />
              Sign in
            </button>
          ) : failed > 0 ? (
            <button type="button" onClick={onCloudSyncAction} title="Review failed changes"
              className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-rose-300 bg-rose-500/10">
              Review ({failed})
            </button>
          ) : pending + status.unsyncedCount > 0 ? (
            <button type="button" onClick={onCloudSyncAction} title="Changes waiting to sync · click to retry"
              className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-amber-200/80 bg-amber-500/10">
              {pending + status.unsyncedCount} queued
            </button>
          ) : isSyncedCloud && cloudSyncState === 'live' ? (
            <button
              type="button"
              onClick={onCloudSyncAction}
              title="Live team sync connected — click to refresh now"
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/10 text-[10px] font-medium text-emerald-300 hover:bg-emerald-500/20 transition-colors cursor-pointer shrink-0"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Live
            </button>
          ) : isSyncedCloud ? (
            <button
              type="button"
              onClick={onCloudSyncAction}
              title="Auto-polling team sync (reconnecting live channel) — click to sync now"
              className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/10 text-[10px] font-medium text-amber-300 hover:bg-amber-500/20 transition-colors cursor-pointer shrink-0"
            >
              <Cloud className="w-3 h-3" />
              Sync
            </button>
          ) : (
            <CloudOff className="w-3.5 h-3.5 text-[#607C6D] shrink-0" />
          )}
        </div>
      </div>
    </aside>
  );
}
