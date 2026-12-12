import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bug,
  CheckSquare,
  FolderGit2,
  GitBranch,
  LayoutDashboard,
  MessageSquare,
  MessageSquarePlus,
  Pause,
  RefreshCw,
  Search,
  Settings,
} from 'lucide-react';
import type { NavSection } from '../types';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (section: NavSection) => void;
  onTogglePause: () => void;
  onCheckUpdates: () => void;
  isPaused: boolean;
}

interface CommandItem {
  id: string;
  label: string;
  hint: string;
  icon: typeof Activity;
  action: () => void;
}

export function CommandPalette({
  open,
  onClose,
  onNavigate,
  onTogglePause,
  onCheckUpdates,
  isPaused,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const items = useMemo<CommandItem[]>(
    () => [
      { id: 'tracker', label: 'Go to Live Tracker', hint: 'Tracking', icon: Activity, action: () => onNavigate('tracker') },
      { id: 'dashboard', label: 'Go to Dashboard', hint: 'Overview', icon: LayoutDashboard, action: () => onNavigate('dashboard') },
      { id: 'chat', label: 'Go to Team Chat', hint: 'Messages & @mentions', icon: MessageSquare, action: () => onNavigate('chat') },
      { id: 'tasks', label: 'Go to To-Do Boards', hint: 'Kanban', icon: CheckSquare, action: () => onNavigate('tasks') },
      { id: 'bugs', label: 'Go to Bugs Channel', hint: 'Issues', icon: Bug, action: () => onNavigate('bugs') },
      { id: 'feedback', label: 'Go to Feedback Channel', hint: 'Playtest', icon: MessageSquarePlus, action: () => onNavigate('feedback') },
      { id: 'github', label: 'Go to GitHub (Push & Pull)', hint: 'Commits & Sync', icon: GitBranch, action: () => onNavigate('github') },
      { id: 'team', label: 'Go to Project & Repos', hint: 'Invite & Git Repos', icon: FolderGit2, action: () => onNavigate('team') },
      { id: 'reports', label: 'Go to Reports', hint: 'CSV / JSON', icon: BarChart3, action: () => onNavigate('reports') },
      { id: 'settings', label: 'Go to Settings', hint: 'Config', icon: Settings, action: () => onNavigate('settings') },
      {
        id: 'pause',
        label: isPaused ? 'Resume Automatic Tracking' : 'Pause Automatic Tracking',
        hint: 'Tracker',
        icon: Pause,
        action: onTogglePause,
      },
      {
        id: 'updates',
        label: 'Check for App Updates',
        hint: 'Auto-Updater',
        icon: RefreshCw,
        action: onCheckUpdates,
      },
    ],
    [isPaused, onNavigate, onTogglePause, onCheckUpdates]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) => i.label.toLowerCase().includes(q) || i.hint.toLowerCase().includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setSelectedIdx(0);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  if (!open) return null;

  const runItem = (item: CommandItem) => {
    item.action();
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-start justify-center pt-24 p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-xl bg-[#111A15] border border-[#284234] shadow-2xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[#1F3228] flex items-center gap-2.5">
          <Search className="w-4 h-4 text-[#6E8A7B]" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSelectedIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSelectedIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter' && filtered[selectedIdx]) {
                e.preventDefault();
                runItem(filtered[selectedIdx]);
              } else if (e.key === 'Escape') {
                onClose();
              }
            }}
            placeholder="Jump to channel or run action..."
            className="flex-1 bg-transparent text-sm text-white placeholder-[#5A7667] focus:outline-none"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#1A2B22] text-[#7F9B8C]">
            ESC
          </kbd>
        </div>

        <div className="max-h-72 overflow-y-auto py-1.5">
          {filtered.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-[#607C6D]">No matching actions</div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => runItem(item)}
                  className={`w-full px-4 py-2.5 flex items-center justify-between text-left text-xs cursor-pointer ${
                    idx === selectedIdx ? 'bg-[#1B2E24] text-white' : 'text-[#A2BEB0]'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 text-[#34D399]" />
                    <span>{item.label}</span>
                  </span>
                  <span className="text-[11px] text-[#607C6D]">{item.hint}</span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
