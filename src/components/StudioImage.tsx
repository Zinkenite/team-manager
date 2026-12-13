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

export function StudioImage({src,...props}: ImgHTMLAttributes<HTMLImageElement>) {
  const resolved = useImageSource(src);
  if (!resolved) return <span role="status" className="text-xs text-zinc-300">{resolved === '' ? 'Attachment unavailable' : 'Loading attachment…'}</span>;
  return <img {...props} src={resolved} loading="lazy" />;
}
