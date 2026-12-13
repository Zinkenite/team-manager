import { useImageSource } from './StudioImage';
import { useEffect } from 'react';
import { ExternalLink, X } from 'lucide-react';

interface ImageLightboxProps {
  src: string | null;
  caption?: string;
  onClose: () => void;
}

export function ImageLightbox({ src: original, caption, onClose }: ImageLightboxProps) {
  const src = useImageSource(original);
  useEffect(() => {
    if (!src) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [src, onClose]);

  if (!src) return null;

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
          {src.startsWith('http') && (
            <a
              href={src}
              target="_blank"
              rel="noreferrer"
              className="h-7 px-2.5 rounded-lg bg-[#111C16] border border-[#244132] text-[11px] text-[#CFE2D8] hover:text-white inline-flex items-center gap-1.5"
            >
              <ExternalLink className="w-3 h-3" />
              Open
            </a>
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
