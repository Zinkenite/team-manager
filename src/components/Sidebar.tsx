import {
  Activity,
  BarChart3,
  Bug,
  CheckSquare,
  Cloud,
  CloudOff,
  FolderGit2,
  GitBranch,
  LayoutDashboard,
  MessageSquarePlus,
  Pause,
  Play,
  Settings,
  Square,
} from 'lucide-react';
import type { AppSettings, NavSection, TrackerStatus } from '../types';
import type { ContextMenuState } from './ContextMenu';
import { formatTimer } from '../lib/format';

interface SidebarProps {
  active: NavSection;
  onNavigate: (section: NavSection) => void;
  status: TrackerStatus;
  manualActive: boolean;
  manualElapsedSeconds: number;
  onStopManual: () => void;
  onTogglePause: () => void;
  settings: AppSettings;
  counts: {
    tasks: number;
    bugs: number;
    feedback: number;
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
    badgeKey?: 'tasks' | 'bugs' | 'feedback' | 'github';
  }>;
}> = [
  {
    label: 'Overview',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'tracker', label: 'Live Tracker', icon: Activity },
      { id: 'reports', label: 'Reports', icon: BarChart3 },
    ],
  },
  {
    label: 'Project Channels',
    items: [
      { id: 'tasks', label: 'To-Do', icon: CheckSquare, badgeKey: 'tasks' },
      { id: 'bugs', label: 'Bugs', icon: Bug, badgeKey: 'bugs' },
      { id: 'feedback', label: 'Feedback', icon: MessageSquarePlus, badgeKey: 'feedback' },
      { id: 'github', label: 'GitHub', icon: GitBranch, badgeKey: 'github' },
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
  onStopManual,
  onTogglePause,
  settings,
  counts,
  onOpenContextMenu,
}: SidebarProps) {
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
    ? 'Active · 10m check-in'
    : status.activeApp
      ? status.activeApp
      : 'Godot · Blender';

  const isSyncedCloud = Boolean(settings.userId && settings.teamId);

  return (
    <aside className="w-[236px] shrink-0 bg-[#0C120F] border-r border-[#1A2B22] flex flex-col h-full">
      {/* Live Tracker / Manual Session Pill */}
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
                  label: 'Open Live Tracker',
                  icon: <Activity className="w-3.5 h-3.5" />,
                  onSelect: () => onNavigate('tracker'),
                },
                manualActive
                  ? {
                      id: 'stop-manual',
                      label: 'End Manual Session',
                      icon: <Square className="w-3.5 h-3.5" />,
                      danger: true,
                      onSelect: onStopManual,
                    }
                  : {
                      id: 'toggle-pause',
                      label: status.isPaused ? 'Resume Tracking' : 'Pause Tracking',
                      icon: status.isPaused ? (
                        <Play className="w-3.5 h-3.5" />
                      ) : (
                        <Pause className="w-3.5 h-3.5" />
                      ),
                      onSelect: onTogglePause,
                    },
              ],
            });
          }}
          className={`rounded-lg border p-2.5 transition-colors pixel-surface ${
            isTrackingAnything
              ? 'bg-[#102018] border-[#254A37]'
              : 'bg-[#121C17] border-[#21362B]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onNavigate('tracker')}
              className="flex items-center gap-2 min-w-0 text-left cursor-pointer"
            >
              <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass}`} />
              <span className="text-xs font-medium text-[#DFEDE5] truncate">{statusLabel}</span>
            </button>

            {manualActive ? (
              <button
                type="button"
                onClick={onStopManual}
                title="End Manual Session"
                className="p-1 rounded-md bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 transition-colors shrink-0 cursor-pointer"
              >
                <Square className="w-3 h-3" />
              </button>
            ) : (
              <button
                type="button"
                onClick={onTogglePause}
                title={status.isPaused ? 'Resume tracking' : 'Pause tracking'}
                className="p-1 rounded-md bg-[#1B2D24] hover:bg-[#274033] text-[#AAC4B6] hover:text-white transition-colors shrink-0 cursor-pointer"
              >
                {status.isPaused ? (
                  <Play className="w-3.5 h-3.5" />
                ) : (
                  <Pause className="w-3.5 h-3.5" />
                )}
              </button>
            )}
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#708C7D]">
            <span className="capitalize truncate">{subLabel}</span>
            <span
              className={`font-mono tabular-nums ${
                isTrackingAnything ? 'text-[#6EE7B7] font-medium' : 'text-[#9BB5A7]'
              }`}
            >
              {timerDisplay}
            </span>
          </div>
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
                    className={`relative w-full flex items-center justify-between px-2.5 py-1.5 rounded-[5px] text-[13px] transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#15241C] text-white font-medium shadow-[inset_2px_0_0_#34D399,inset_0_0_0_1px_#243E30]'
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
                    {badgeVal > 0 && (
                      <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.2 rounded bg-[#20352A] text-[#90AC9D]">
                        {badgeVal}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Sync & User Footer */}
      <div className="p-3 border-t border-[#1A2B22] bg-[#0A100D]">
        <div className="flex items-center justify-between text-[11px]">
          <div className="flex items-center gap-1.5 min-w-0">
            {isSyncedCloud ? (
              <Cloud className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <CloudOff className="w-3.5 h-3.5 text-[#607C6D] shrink-0" />
            )}
            <span className="text-[#8BA798] truncate">
              {settings.userDisplayName || (isSyncedCloud ? 'Cloud Synced' : 'Offline SQLite')}
            </span>
          </div>
          {status.unsyncedCount > 0 && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#22382C] text-[#A9C4B6]">
              {status.unsyncedCount} queued
            </span>
          )}
        </div>
      </div>
    </aside>
  );
}
