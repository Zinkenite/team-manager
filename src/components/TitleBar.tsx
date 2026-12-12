import { useEffect, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Copy, Minus, Square, X } from 'lucide-react';
import { isTauriRuntime } from '../lib/tauri';

interface TitleBarProps {
  projectName: string | null;
}

export function TitleBar({ projectName }: TitleBarProps) {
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
      className="h-9 shrink-0 bg-[#0A100D] border-b border-[#1A2B22] flex items-center justify-between pl-3.5 select-none z-50"
    >
      {/* Left: Minimal Brand + Active Project */}
      <div data-tauri-drag-region className="flex items-center gap-2.5 pointer-events-none">
        <span className="w-2 h-2 rounded-[2px] bg-[#34D399]" />
        <span className="text-[11px] font-mono font-semibold tracking-wide text-[#CFE2D8]">
          HackTrack
        </span>
        {projectName && (
          <>
            <span className="text-[#2C493A]">/</span>
            <span className="text-[11px] text-[#779384] truncate max-w-[220px]">
              {projectName}
            </span>
          </>
        )}
      </div>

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
          title="Minimize to Tray"
          className="w-11 h-full flex items-center justify-center text-[#779384] hover:text-white hover:bg-rose-600/80 transition-colors cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
}
