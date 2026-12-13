import { ArrowDownToLine, ExternalLink, RefreshCw, Sparkles, X } from 'lucide-react';
import { getReleaseInstallerUrl, type UpdateInfo } from '../lib/updater';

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
    <div className="bg-[#0F1F18] border-b border-[#1D4433] px-5 py-2 flex items-center justify-between gap-4 text-xs shrink-0">
      <div className="flex items-center gap-2.5 min-w-0">
        <Sparkles className="w-4 h-4 text-[#6EE7B7] shrink-0" />
        <span className="font-medium text-white shrink-0">
          HackTrack v{update.version} is available
        </span>
        <span className="text-[#9ABFA9] truncate hidden sm:inline">
          {update.body.split('\n')[0]}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {installing ? (
          <>
            <div className="flex items-center gap-2 text-[#A7F3D0]">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span className="font-mono tabular-nums">
                {progress === null ? 'Installing…' : progress === 0 ? 'Downloading…' : `Downloading ${progress}%`}
              </span>
            </div>
            <a
              href={getReleaseInstallerUrl(update.version)}
              target="_blank"
              rel="noreferrer"
              title="Download installer directly in your browser"
              className="flex items-center gap-1 px-2 py-1 rounded-md bg-[#162C22] hover:bg-[#1E3B2E] border border-[#274D3C] text-[#9EE8C8] transition-colors cursor-pointer"
            >
              <ExternalLink className="w-3 h-3" />
              Direct .exe
            </a>
          </>
        ) : (
          <>
            <button
              onClick={onInstall}
              className="flex items-center gap-1.5 px-3 py-1 rounded-md bg-[#10B981] hover:bg-[#059669] text-white font-medium transition-colors cursor-pointer"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              Update &amp; Restart
            </button>
            <a
              href={getReleaseInstallerUrl(update.version)}
              target="_blank"
              rel="noreferrer"
              title="Download installer directly in your browser"
              className="flex items-center gap-1 px-2 py-1 rounded-md bg-[#162C22] hover:bg-[#1E3B2E] border border-[#274D3C] text-[#9EE8C8] transition-colors cursor-pointer"
            >
              <ExternalLink className="w-3 h-3" />
              .exe
            </a>
            <button
              onClick={onDismiss}
              className="p-1 rounded text-[#6B967E] hover:text-white cursor-pointer"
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
