import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Copy, Minus, Search, Square, X } from 'lucide-react';
import { isTauriRuntime } from '../lib/tauri';

interface TitleBarProps {
  projectName: string | null;
  onOpenPalette?: () => void;
}

export function TitleBar({ projectName, onOpenPalette }: TitleBarProps) {
  const [maximized, setMaximized] = useState(false);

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

  return (
    <header
      data-tauri-drag-region
      onDoubleClick={() => void handleToggleMaximize()}
      className="h-10 shrink-0 bg-[#0A100D] border-b border-[#1A2B22] flex items-center justify-between pl-3.5 select-none z-50"
    >
      {/* Left: Clean Geometric Emerald Mark + Brand + Active Project */}
      <div data-tauri-drag-region className="flex items-center gap-2.5 pointer-events-none min-w-0">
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
        {projectName && (
          <>
            <span className="text-[#2C493A]">/</span>
            <span className="flex items-center gap-1.5 text-[11px] text-[#9EE8C8] truncate max-w-[200px]">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
              <span className="truncate">{projectName}</span>
            </span>
          </>
        )}
      </div>

      {/* Center: Quick Command Trigger (Ctrl+K) */}
      {onOpenPalette && (
        <button
          type="button"
          onClick={onOpenPalette}
          className="hidden sm:flex items-center gap-2 px-3 py-1 rounded-md bg-[#0F1813] hover:bg-[#15221B] border border-[#1E3227] text-[11px] text-[#6E8A7B] hover:text-[#CFE2D8] transition-colors cursor-pointer w-64 justify-between"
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

      {/* Right: Integrated Windows Controls */}
      <div className="flex items-center h-full">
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
