import { ArrowDownToLine, RefreshCw, Sparkles, X } from 'lucide-react';
import type { UpdateInfo } from '../lib/updater';

interface UpdateBannerProps {
  update: UpdateInfo | null;
  installing: boolean;
  progress: number | null;
  onInstall: () => void;
  onDismiss: () => void;
}

export function UpdateBanner({
  update,
  installing,
  progress,
  onInstall,
  onDismiss,
}: UpdateBannerProps) {
  if (!update) return null;

  return (
    <div className="bg-[#1A1730] border-b border-[#342C66] px-5 py-2 flex items-center justify-between gap-4 text-xs shrink-0">
      <div className="flex items-center gap-2.5 min-w-0">
        <Sparkles className="w-4 h-4 text-[#A89AFF] shrink-0" />
        <span className="font-medium text-white shrink-0">
          Runetrack v{update.version} is available
        </span>
        <span className="text-[#B8B2E0] truncate hidden sm:inline">
          {update.body.split('\n')[0]}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {installing ? (
          <div className="flex items-center gap-2 text-[#C8C0FF]">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            <span className="font-mono tabular-nums">
              {progress !== null ? `Downloading ${progress}%` : 'Installing...'}
            </span>
          </div>
        ) : (
          <>
            <button
              onClick={onInstall}
              className="flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#7C6AF6] hover:bg-[#6B58EB] text-white font-medium transition-colors cursor-pointer"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              Update &amp; Restart
            </button>
            <button
              onClick={onDismiss}
              className="p-1 rounded text-[#8E86C4] hover:text-white cursor-pointer"
              title="Dismiss for now"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
