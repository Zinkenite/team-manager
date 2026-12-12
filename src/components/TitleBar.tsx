import { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Bell,
  Bug,
  Check,
  CheckSquare,
  ChevronDown,
  Copy,
  FolderGit2,
  GitBranch,
  KeyRound,
  MessageSquare,
  MessageSquarePlus,
  Minus,
  Plus,
  Search,
  Square,
  X,
} from 'lucide-react';
import type { AppNotification, NavSection, UserProjectMembership } from '../types';
import { isTauriRuntime } from '../lib/tauri';
import { formatRelativeTime } from '../lib/gitMatch';

interface TitleBarProps {
  projectName: string | null;
  activeTeamId: string | null;
  userProjects: UserProjectMembership[];
  notifications?: AppNotification[];
  onClickNotification?: (notif: AppNotification) => void;
  onMarkAllNotificationsRead?: () => void;
  onSwitchProject?: (proj: UserProjectMembership) => void;
  onStartCreateProject?: () => void;
  onStartJoinProject?: () => void;
  onOpenProjectSettings?: () => void;
  onOpenPalette?: () => void;
  onNavigate?: (section: NavSection) => void;
}

export function TitleBar({
  projectName,
  activeTeamId,
  userProjects,
  notifications = [],
  onClickNotification,
  onMarkAllNotificationsRead,
  onSwitchProject,
  onStartCreateProject,
  onStartJoinProject,
  onOpenProjectSettings,
  onOpenPalette,
}: TitleBarProps) {
  const [maximized, setMaximized] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    win.isMaximized().then(setMaximized).catch(() => {});
    const unlistenPromise = win.onResized(() => {
      win.isMaximized().then(setMaximized).catch(() => {});
    });
    return () => {
      unlistenPromise.then((fn) => fn()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (!switcherOpen && !notifOpen) return;
    const onDown = (e: PointerEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSwitcherOpen(false);
        setNotifOpen(false);
      }
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('keydown', onKey);
    };
  }, [switcherOpen, notifOpen]);

  const handleMinimize = () => {
    if (!isTauriRuntime()) return;
    void getCurrentWindow().minimize();
  };

  const handleToggleMaximize = async () => {
    if (!isTauriRuntime()) return;
    const win = getCurrentWindow();
    await win.toggleMaximize();
    setMaximized(await win.isMaximized());
  };

  const handleClose = () => {
    if (!isTauriRuntime()) return;
    void getCurrentWindow().close();
  };

  const canSwitch = Boolean(projectName && onSwitchProject);

  return (
    <header
      data-tauri-drag-region
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('button, [data-no-drag]')) return;
        void handleToggleMaximize();
      }}
      className="h-10 shrink-0 bg-[#0A100D] border-b border-[#1A2B22] flex items-center justify-between pl-3.5 select-none z-50"
    >
      {/* Left: Clean Geometric Emerald Mark + Brand + Project Switcher */}
      <div className="flex items-center gap-2 min-w-0">
        <div data-tauri-drag-region className="flex items-center gap-2 pointer-events-none">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            className="shrink-0"
            aria-hidden="true"
          >
            <polygon
              points="12,2 21,12 12,22 3,12"
              stroke="#34D399"
              strokeWidth="2"
              fill="#10B981"
              fillOpacity="0.16"
            />
            <polygon points="12,7 16,12 12,17 8,12" fill="#34D399" />
          </svg>
          <span className="text-[12px] font-mono font-semibold tracking-tight text-[#E2F1E9]">
            HackTrack
          </span>
        </div>

        {projectName && (
          <>
            <span className="text-[#2C493A] pointer-events-none">/</span>
            {canSwitch ? (
              <div ref={switcherRef} data-no-drag className="relative">
                <button
                  type="button"
                  onClick={() => setSwitcherOpen((v) => !v)}
                  className={`h-7 flex items-center gap-1.5 px-2 rounded-md text-[11px] transition-colors cursor-pointer ${
                    switcherOpen
                      ? 'bg-[#17281F] text-white border border-[#2A4B3B]'
                      : 'text-[#9EE8C8] hover:bg-[#132019] hover:text-white border border-transparent'
                  }`}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <span className="truncate max-w-[160px] font-medium">{projectName}</span>
                  <ChevronDown
                    className={`w-3 h-3 text-[#6E8A7B] transition-transform ${
                      switcherOpen ? 'rotate-180 text-[#34D399]' : ''
                    }`}
                  />
                </button>

                {switcherOpen && (
                  <div className="absolute left-0 top-full mt-1.5 w-60 rounded-lg bg-[#0E1713] border border-[#253F31] shadow-[0_12px_32px_rgba(0,0,0,0.7)] py-1.5 z-[120] pixel-surface">
                    <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-[#5C7A6B]">
                      Your Projects ({userProjects.length || 1})
                    </div>
                    <div className="max-h-48 overflow-y-auto">
                      {(userProjects.length > 0
                        ? userProjects
                        : [{ teamId: activeTeamId || '', teamName: projectName, role: 'owner' as const }]
                      ).map((p) => {
                        const isCurrent = p.teamId === activeTeamId;
                        return (
                          <button
                            key={p.teamId}
                            type="button"
                            onClick={() => {
                              setSwitcherOpen(false);
                              if (!isCurrent && onSwitchProject) onSwitchProject(p);
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs text-left transition-colors cursor-pointer ${
                              isCurrent
                                ? 'bg-[#172920] text-[#A7F3D0] font-medium'
                                : 'text-[#CFE2D8] hover:bg-[#15231C] hover:text-white'
                            }`}
                          >
                            <span className="truncate">{p.teamName}</span>
                            {isCurrent ? (
                              <Check className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                            ) : (
                              <span className="text-[10px] uppercase font-mono text-[#5D796A]">
                                {p.role}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div className="my-1 border-t border-[#1A2C23]" />

                    {onStartCreateProject && (
                      <button
                        type="button"
                        onClick={() => {
                          setSwitcherOpen(false);
                          onStartCreateProject();
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-[#CFE2D8] hover:bg-[#192B22] hover:text-white cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5 text-[#34D399]" />
                        Create New Project
                      </button>
                    )}
                    {onStartJoinProject && (
                      <button
                        type="button"
                        onClick={() => {
                          setSwitcherOpen(false);
                          onStartJoinProject();
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-[#CFE2D8] hover:bg-[#192B22] hover:text-white cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-[#34D399]" />
                        Join with Invite Code
                      </button>
                    )}
                    {onOpenProjectSettings && (
                      <button
                        type="button"
                        onClick={() => {
                          setSwitcherOpen(false);
                          onOpenProjectSettings();
                        }}
                        className="w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-[#CFE2D8] hover:bg-[#192B22] hover:text-white cursor-pointer"
                      >
                        <FolderGit2 className="w-3.5 h-3.5 text-[#779384]" />
                        Project &amp; Members
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <span className="flex items-center gap-1.5 text-[11px] text-[#9EE8C8] truncate max-w-[200px] pointer-events-none">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                <span className="truncate">{projectName}</span>
              </span>
            )}
          </>
        )}
      </div>

      {/* Center: Quick Command Trigger (Ctrl+K) */}
      {onOpenPalette && (
        <button
          type="button"
          onClick={onOpenPalette}
          className="hidden sm:flex items-center gap-2 px-3 h-7 rounded-md bg-[#0F1813] hover:bg-[#15221B] border border-[#1E3227] text-[11px] text-[#6E8A7B] hover:text-[#CFE2D8] transition-colors cursor-pointer w-64 justify-between"
        >
          <span className="flex items-center gap-1.5">
            <Search className="w-3 h-3" />
            <span>Quick jump...</span>
          </span>
          <kbd className="text-[10px] font-mono px-1 py-0.2 rounded bg-[#16251D] border border-[#243B2F] text-[#8CA89A]">
            Ctrl K
          </kbd>
        </button>
      )}

      {/* Right: Notification Bell + Integrated Windows Controls */}
      <div className="flex items-center h-full">
        {canSwitch && (
          <div ref={notifRef} data-no-drag className="relative h-full flex items-center mr-1">
            <button
              type="button"
              onClick={() => setNotifOpen((v) => !v)}
              title="Notifications"
              className={`relative h-7 px-2 rounded-md flex items-center justify-center transition-colors cursor-pointer ${
                notifOpen
                  ? 'bg-[#17281F] text-white'
                  : 'text-[#779384] hover:text-white hover:bg-[#17261E]'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
              {unreadCount > 0 && (
                <span className="ml-1 px-1 min-w-[16px] h-4 rounded-full bg-[#10B981] text-[#05140C] text-[10px] font-mono font-bold flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-80 rounded-lg bg-[#0E1713] border border-[#253F31] shadow-[0_14px_36px_rgba(0,0,0,0.75)] overflow-hidden z-[120] pixel-surface">
                <div className="px-3 py-2 border-b border-[#1A2C23] flex items-center justify-between">
                  <span className="text-xs font-semibold text-white">Notifications</span>
                  {unreadCount > 0 && onMarkAllNotificationsRead && (
                    <button
                      type="button"
                      onClick={onMarkAllNotificationsRead}
                      className="text-[11px] text-[#34D399] hover:text-[#6EE7B7] cursor-pointer"
                    >
                      Mark all read
                    </button>
                  )}
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-[#16251C]">
                  {notifications.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#607C6D]">
                      You&apos;re all caught up — no notifications yet.
                    </div>
                  ) : (
                    notifications.slice(0, 30).map((n) => {
                      const KindIcon =
                        n.kind === 'bug'
                          ? Bug
                          : n.kind === 'task'
                            ? CheckSquare
                            : n.kind === 'feedback'
                              ? MessageSquarePlus
                              : n.kind === 'github'
                                ? GitBranch
                                : MessageSquare;
                      return (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            setNotifOpen(false);
                            onClickNotification?.(n);
                          }}
                          className={`w-full text-left px-3 py-2.5 hover:bg-[#15231C] transition-colors cursor-pointer flex items-start gap-2.5 ${
                            n.read ? 'opacity-65' : 'bg-[#101D16]'
                          }`}
                        >
                          <KindIcon className="w-3.5 h-3.5 text-[#34D399] shrink-0 mt-0.5" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-medium text-white truncate">
                                {n.title}
                              </span>
                              <span className="text-[10px] text-[#5D796A] shrink-0">
                                {formatRelativeTime(n.createdAt)}
                              </span>
                            </div>
                            <div className="text-[11px] text-[#8CA89A] mt-0.5 line-clamp-2">
                              {n.body}
                            </div>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>
        )}
        <button
          onClick={handleMinimize}
          title="Minimize"
          className="w-11 h-full flex items-center justify-center text-[#779384] hover:text-white hover:bg-[#17261E] transition-colors cursor-pointer"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => void handleToggleMaximize()}
          title={maximized ? 'Restore' : 'Maximize'}
          className="w-11 h-full flex items-center justify-center text-[#779384] hover:text-white hover:bg-[#17261E] transition-colors cursor-pointer"
        >
          {maximized ? (
            <Copy className="w-3 h-3 rotate-180" />
          ) : (
            <Square className="w-3 h-3" />
          )}
        </button>
        <button
          onClick={handleClose}
          title="Minimize to Tray (keeps tracking in background)"
          className="w-11 h-full flex items-center justify-center text-[#779384] hover:text-white hover:bg-rose-600/80 transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
}
