import { useEffect, useState, type ImgHTMLAttributes } from 'react';
import { getSupabaseClient, DEFAULT_SUPABASE_URL, DEFAULT_SUPABASE_ANON_KEY } from '../lib/supabase';

// Rows contain durable object names. Refresh short-lived links while the image is visible.
export function useImageSource(src?: string | null) {
  const marker = '/storage/v1/object/public/studio-media/';
  const path = src?.startsWith('studio-media/') ? src.slice(13)
    : src?.includes(marker) ? src.split(marker)[1].split('?')[0] : null;
  const [signed,setSigned] = useState<{key:string;url:string}>();
  useEffect(() => {
    if (!path) return;
    let active = true;
    const update = async () => {
      const client = getSupabaseClient(DEFAULT_SUPABASE_URL,DEFAULT_SUPABASE_ANON_KEY);
      const result = await client?.storage.from('studio-media').createSignedUrl(path,900);
      if (active) setSigned({key:path,url:result?.data?.signedUrl ?? ''});
    };
    void update();
    const interval = setInterval(update, 720000);
    return () => { active=false; clearInterval(interval); };
  },[path]);
  return path ? signed?.key === path ? signed.url : undefined : src ?? undefined;
}

import { Box, Download, Volume2 } from 'lucide-react';

export function StudioImage({src,...props}: ImgHTMLAttributes<HTMLImageElement>) {
  const resolved = useImageSource(src);
  if (!resolved) return <span role="status" className="text-xs text-zinc-300">{resolved === '' ? 'Attachment unavailable' : 'Loading attachment…'}</span>;
  return <img {...props} src={resolved} loading="lazy" />;
}

export function StudioAudio({ src, name }: { src: string; name?: string }) {
  const resolved = useImageSource(src);
  const displayName = name || src.split('/').pop() || 'audio-clip';

  if (resolved === undefined) {
    return (
      <div className="rounded-lg bg-[#0A130F] border border-[#223C2F] px-3 py-2 text-xs text-zinc-300">
        Loading audio…
      </div>
    );
  }

  if (!resolved) {
    return (
      <div className="rounded-lg bg-[#0A130F] border border-[#223C2F] px-3 py-2 text-xs text-rose-300">
        Audio attachment unavailable ({displayName})
      </div>
    );
  }

  return (
    <div className="rounded-lg bg-[#0A130F] border border-[#223C2F] px-3 py-2 flex flex-col gap-1.5 max-w-sm">
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 min-w-0">
          <Volume2 className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
          <span className="text-[#E2F1E9] font-medium truncate">{displayName}</span>
          <span className="px-1.5 py-0.2 rounded bg-[#152B20] border border-[#29533E] text-[9.5px] font-mono text-[#6EE7B7] shrink-0">
            AUDIO
          </span>
        </div>
        <a
          href={resolved}
          download={displayName}
          onClick={(e) => e.stopPropagation()}
          title="Download audio"
          className="p-1 rounded text-[#6E8A7B] hover:text-[#6EE7B7] hover:bg-[#14251C] shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
        </a>
      </div>
      <audio controls preload="metadata" src={resolved} className="w-full h-8" />
    </div>
  );
}

export function StudioFile({ src, name }: { src: string; name?: string }) {
  const resolved = useImageSource(src);
  const displayName = name || src.split('/').pop() || 'attachment';
  const isBlend = displayName.toLowerCase().endsWith('.blend');

  if (resolved === undefined) {
    return (
      <div className="rounded-lg bg-[#0A130F] border border-[#223C2F] px-3 py-2 text-xs text-zinc-300">
        Loading file…
      </div>
    );
  }

  if (!resolved) {
    return (
      <div className="rounded-lg bg-[#0A130F] border border-[#223C2F] px-3 py-2 text-xs text-rose-300">
        File attachment unavailable ({displayName})
      </div>
    );
  }

  return (
    <div className="rounded-lg bg-[#0A130F] border border-[#223C2F] px-3 py-2 flex items-center justify-between gap-3 max-w-sm">
      <div className="flex items-center gap-2 min-w-0">
        <Box className={`w-4 h-4 shrink-0 ${isBlend ? 'text-orange-400' : 'text-[#34D399]'}`} />
        <span className="text-xs text-[#E2F1E9] font-medium truncate">{displayName}</span>
        <span
          className={`px-1.5 py-0.2 rounded border text-[9.5px] font-mono shrink-0 ${
            isBlend
              ? 'bg-orange-500/15 border-orange-500/35 text-orange-300'
              : 'bg-[#152B20] border-[#29533E] text-[#6EE7B7]'
          }`}
        >
          {isBlend ? '.BLEND' : 'FILE'}
        </span>
      </div>
      <a
        href={resolved}
        download={displayName}
        onClick={(e) => e.stopPropagation()}
        title="Download file"
        className="p-1 rounded text-[#6E8A7B] hover:text-[#6EE7B7] hover:bg-[#14251C] shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
      </a>
    </div>
  );
}
