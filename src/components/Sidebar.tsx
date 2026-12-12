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
  Search,
  Settings,
} from 'lucide-react';
import type { AppSettings, NavSection, TrackerStatus } from '../types';
import { formatTimer } from '../lib/format';

interface SidebarProps {
  active: NavSection;
  onNavigate: (section: NavSection) => void;
  status: TrackerStatus;
  onTogglePause: () => void;
  onOpenPalette: () => void;
  settings: AppSettings;
  counts: {
    tasks: number;
    bugs: number;
    feedback: number;
    github: number;
  };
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
    label: 'Tracking',
    items: [
      { id: 'tracker', label: 'Live Tracker', icon: Activity },
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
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
    label: 'Project',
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
  onTogglePause,
  onOpenPalette,
  settings,
  counts,
}: SidebarProps) {
  const statusDotClass =
    status.state === 'tracking'
      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
      : status.state === 'paused' || status.state === 'unverified'
        ? 'bg-amber-400'
        : status.state === 'excluded_personal'
          ? 'bg-sky-400'
          : 'bg-zinc-500';

  const statusLabel =
    status.state === 'tracking'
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

  const isSyncedCloud = Boolean(settings.supabaseUrl && settings.userId);

  return (
    <aside className="w-[244px] shrink-0 bg-[#0C120F] border-r border-[#1A2B22] flex flex-col h-full">
      {/* Studio Brand */}
      <div className="px-4 h-14 flex items-center justify-between border-b border-[#1A2B22] pixel-header-wash">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-[4px] pixel-gradient-bar p-[1px] shrink-0 shadow-[0_2px_0_#04120B]">
            <div className="w-full h-full rounded-[3px] bg-[#0A140F] flex items-center justify-center font-mono font-bold text-xs text-[#34D399] tracking-tighter">
              H
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold font-mono tracking-tight text-white truncate">
              HackTrack
            </div>
            <div className="text-[11px] flex items-center gap-1.5 truncate">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  settings.teamId ? 'bg-emerald-400' : 'bg-[#486355]'
                }`}
              />
              <span className={settings.teamId ? 'text-[#A7F3D0] truncate' : 'text-[#708C7D] truncate'}>
                {settings.teamName || 'No Project Joined'}
              </span>
            </div>
          </div>
        </div>
        <button
          onClick={onOpenPalette}
          title="Quick Command (Ctrl+K)"
          className="p-1.5 rounded-md text-[#688475] hover:text-white hover:bg-[#17261E] transition-colors cursor-pointer"
        >
          <Search className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Live Tracker Pill */}
      <div className="p-3 border-b border-[#1A2B22]">
        <div className="rounded-lg bg-[#121C17] border border-[#21362B] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass}`} />
              <span className="text-xs font-medium text-[#DFEDE5] truncate">
                {statusLabel}
              </span>
            </div>
            <button
              onClick={onTogglePause}
              title={status.isPaused ? 'Resume tracking' : 'Pause tracking'}
              className="p-1 rounded-md bg-[#1B2D24] hover:bg-[#274033] text-[#AAC4B6] hover:text-white transition-colors shrink-0 cursor-pointer"
            >
              {status.isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#708C7D]">
            <span className="capitalize">
              {status.activeApp ? `${status.activeApp}` : 'Godot · Blender'}
            </span>
            <span className="font-mono tabular-nums text-[#B8CFC3]">
              {status.state === 'tracking' ? formatTimer(status.activeSessionSeconds) : '00:00:00'}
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
              {settings.userDisplayName || (isSyncedCloud ? 'Supabase Synced' : 'Offline SQLite')}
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
