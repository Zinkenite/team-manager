import { useImageSource } from './StudioImage';
import { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, X } from 'lucide-react';
import { copyImageToClipboard } from '../lib/media';
import { api, isTauriRuntime } from '../lib/tauri';

interface ImageLightboxProps {
  src: string | null;
  caption?: string;
  onClose: () => void;
}

export function ImageLightbox({ src: original, caption, onClose }: ImageLightboxProps) {
  const src = useImageSource(original);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setCopied(false);
  }, [src]);

  useEffect(() => {
    if (!src) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [src, onClose]);

  if (!src) return null;

  const handleOpenExternal = () => {
    if (isTauriRuntime()) {
      void api.openExternalUrl(src);
    } else {
      window.open(src, '_blank', 'noopener,noreferrer');
    }
  };

  const handleCopyImage = async () => {
    try {
      await copyImageToClipboard(src);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[200] bg-black/80 backdrop-blur-xs flex items-center justify-center p-6 animate-[ht-pop-in_140ms_ease]"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative max-w-[90vw] max-h-[88vh] flex flex-col items-center gap-2.5"
      >
        <div className="absolute -top-10 right-0 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handleCopyImage()}
            className="h-7 px-2.5 rounded-lg bg-[#111C16] border border-[#244132] text-[11px] text-[#CFE2D8] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            {copied ? <Check className="w-3 h-3 text-[#34D399]" /> : <Copy className="w-3 h-3" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
          {src.startsWith('http') && (
            <button
              type="button"
              onClick={handleOpenExternal}
              className="h-7 px-2.5 rounded-lg bg-[#111C16] border border-[#244132] text-[11px] text-[#CFE2D8] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ExternalLink className="w-3 h-3" />
              Open
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="h-7 w-7 rounded-lg bg-[#111C16] border border-[#244132] text-[#9BB5A7] hover:text-white inline-flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <img
          src={src}
          alt={caption || 'Screenshot'}
          className="max-w-[88vw] max-h-[80vh] rounded-xl border border-[#274636] shadow-[0_24px_60px_rgba(0,0,0,0.85)] object-contain bg-[#070B09]"
        />
        {caption && <div className="text-xs text-[#9BB5A7] font-mono">{caption}</div>}
      </div>
    </div>
  );
}
