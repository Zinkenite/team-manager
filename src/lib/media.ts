import {
  DEFAULT_SUPABASE_ANON_KEY,
  DEFAULT_SUPABASE_URL,
  getSupabaseClient,
} from './supabase';

const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.82;

/**
 * Downscales large screenshots into a crisp, compact WebP/JPEG blob so uploads
 * and inline fallbacks stay fast and lightweight.
 */
async function compressImageFile(file: File | Blob): Promise<{ blob: Blob; dataUrl: string; ext: string }> {
  const rawUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid image'));
      el.src = rawUrl;
    });

    let { width, height } = img;
    if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
      const ratio = Math.min(MAX_DIMENSION / width, MAX_DIMENSION / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.drawImage(img, 0, 0, width, height);

    const mime = 'image/webp';
    const dataUrl = canvas.toDataURL(mime, JPEG_QUALITY);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Compression failed'))),
        mime,
        JPEG_QUALITY
      );
    });
    return { blob, dataUrl, ext: 'webp' };
  } finally {
    URL.revokeObjectURL(rawUrl);
  }
}

/**
 * Uploads an image (from clipboard paste, drag-and-drop, or file input) to
 * Supabase Storage bucket `studio-media`. If the bucket is not yet created,
 * gracefully falls back to a compressed data URL so screenshots still work
 * immediately without blocking the user.
 */
export async function uploadStudioImage(
  file: File | Blob,
  teamId: string | null,
  folder: 'bugs' | 'chat'
): Promise<string> {
  const { blob, dataUrl, ext } = await compressImageFile(file);

  const client = getSupabaseClient(DEFAULT_SUPABASE_URL, DEFAULT_SUPABASE_ANON_KEY);
  if (client && teamId) {
    const path = `${teamId}/${folder}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
    const { error } = await client.storage.from('studio-media').upload(path, blob, {
      contentType: `image/${ext}`,
      upsert: false,
    });
    if (!error) {
      const { data } = client.storage.from('studio-media').getPublicUrl(path);
      if (data?.publicUrl) return data.publicUrl;
    }
  }

  return dataUrl;
}

/**
 * Extracts the first image File from a ClipboardEvent (Ctrl+V screenshot).
 */
export function extractImageFromClipboard(e: React.ClipboardEvent): File | null {
  const items = e.clipboardData?.items;
  if (!items) return null;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.type.startsWith('image/')) {
      const file = item.getAsFile();
      if (file) return file;
    }
  }
  return null;
}
