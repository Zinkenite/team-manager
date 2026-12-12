import {
  Activity,
  BarChart3,
  Bug,
  CheckSquare,
  Cloud,
  CloudOff,
  FolderGit2,
  LayoutDashboard,
  Map,
  MessageSquarePlus,
  Pause,
  Play,
  Search,
  Settings,
  Sparkles,
  Users,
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
  };
}

const NAV_GROUPS: Array<{
  label: string;
  items: Array<{ id: NavSection; label: string; icon: typeof Activity; badgeKey?: 'tasks' | 'bugs' | 'feedback' }>;
}> = [
  {
    label: 'Tracking',
    items: [
      { id: 'tracker', label: 'Live Tracker', icon: Activity },
      { id: 'dashboard', label: 'Team Dashboard', icon: LayoutDashboard },
      { id: 'projects', label: 'Projects & Repos', icon: FolderGit2 },
      { id: 'reports', label: 'Reports', icon: BarChart3 },
    ],
  },
  {
    label: 'Studio Channels',
    items: [
      { id: 'tasks', label: 'To-Do', icon: CheckSquare, badgeKey: 'tasks' },
      { id: 'bugs', label: 'Bugs', icon: Bug, badgeKey: 'bugs' },
      { id: 'feedback', label: 'Feedback', icon: MessageSquarePlus, badgeKey: 'feedback' },
      { id: 'roadmap', label: 'Roadmap', icon: Map },
    ],
  },
  {
    label: 'Workspace',
    items: [
      { id: 'team', label: 'Team & GitHub', icon: Users },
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
    <aside className="w-[244px] shrink-0 bg-[#0F1117] border-r border-[#1D202B] flex flex-col h-screen">
      {/* Studio Brand */}
      <div className="px-4 h-14 flex items-center justify-between border-b border-[#1D202B]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-[#7C6AF6] to-[#4C3FD1] flex items-center justify-center shadow-inner shrink-0">
            <Sparkles className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold tracking-tight text-white truncate">
              Runetrack
            </div>
            <div className="text-[11px] text-[#7E859A] truncate">
              {settings.teamName || 'Local Studio Mode'}
            </div>
          </div>
        </div>
        <button
          onClick={onOpenPalette}
          title="Quick Command (Ctrl+K)"
          className="p-1.5 rounded-md text-[#767D94] hover:text-white hover:bg-[#191D2B] transition-colors cursor-pointer"
        >
          <Search className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Live Tracker Pill */}
      <div className="p-3 border-b border-[#1D202B]">
        <div className="rounded-lg bg-[#141721] border border-[#222636] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className={`w-2 h-2 rounded-full shrink-0 ${statusDotClass}`} />
              <span className="text-xs font-medium text-[#E4E7F0] truncate">
                {statusLabel}
              </span>
            </div>
            <button
              onClick={onTogglePause}
              title={status.isPaused ? 'Resume tracking' : 'Pause tracking'}
              className="p-1 rounded-md bg-[#1D2130] hover:bg-[#272C40] text-[#B9C0D4] hover:text-white transition-colors shrink-0 cursor-pointer"
            >
              {status.isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#7E859A]">
            <span className="capitalize">
              {status.activeApp ? `${status.activeApp}` : 'Godot · Blender'}
            </span>
            <span className="font-mono tabular-nums text-[#C4C9DC]">
              {status.state === 'tracking' ? formatTimer(status.activeSessionSeconds) : '00:00:00'}
            </span>
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-2.5 py-3 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <div className="px-2 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#646B82]">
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
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-[13px] transition-colors cursor-pointer ${
                      isActive
                        ? 'bg-[#1C2030] text-white font-medium shadow-[inset_0_0_0_1px_#2A3046]'
                        : 'text-[#9299B0] hover:bg-[#151822] hover:text-[#DCE0EE]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isActive ? 'text-[#9B8CFF]' : 'text-[#6E758C]'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {badgeVal > 0 && (
                      <span className="text-[11px] font-mono tabular-nums px-1.5 py-0.2 rounded bg-[#212536] text-[#9FA6BD]">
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
      <div className="p-3 border-t border-[#1D202B] bg-[#0D0F15]">
        <div className="flex items-center justify-between text-[11px]">
          <div className="flex items-center gap-1.5 min-w-0">
            {isSyncedCloud ? (
              <Cloud className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <CloudOff className="w-3.5 h-3.5 text-[#6E758C] shrink-0" />
            )}
            <span className="text-[#9AA1B8] truncate">
              {settings.userDisplayName || (isSyncedCloud ? 'Supabase Synced' : 'Offline SQLite')}
            </span>
          </div>
          {status.unsyncedCount > 0 && (
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#232738] text-[#B8BFE0]">
              {status.unsyncedCount} queued
            </span>
          )}
        </div>
      </div>
    </aside>
  );
}
