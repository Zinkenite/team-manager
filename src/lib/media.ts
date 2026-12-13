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
  folder: 'bugs' | 'chat' | 'tasks'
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
      return 'studio-media/' + path;
    }
  }

  return dataUrl;
}

const AUDIO_EXTENSIONS = ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac', 'opus', 'webm'];
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg'];
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;
const MAX_FILE_BYTES = 50 * 1024 * 1024;

export function isAudioFile(file: File): boolean {
  if (file.type.startsWith('audio/')) return true;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return AUDIO_EXTENSIONS.includes(ext);
}

export function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return IMAGE_EXTENSIONS.includes(ext);
}

export function isBlendFile(file: File): boolean {
  return file.name.toLowerCase().endsWith('.blend');
}

/**
 * Uploads an audio file to private Supabase Storage bucket `studio-media`.
 */
export async function uploadStudioAudio(
  file: File,
  teamId: string | null,
  folder: 'bugs' | 'chat' | 'tasks' = 'chat'
): Promise<string> {
  if (file.size > MAX_AUDIO_BYTES) {
    throw new Error(`Audio file "${file.name}" exceeds the 25 MB limit.`);
  }
  const client = getSupabaseClient(DEFAULT_SUPABASE_URL, DEFAULT_SUPABASE_ANON_KEY);
  if (!client || !teamId) {
    throw new Error('Sign in and select a project before uploading audio files.');
  }
  const rawName = (file.name || 'sound.wav').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(-64);
  const path = `${teamId}/${folder}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${rawName}`;
  const ext = rawName.split('.').pop()?.toLowerCase() ?? 'mpeg';
  const contentType = file.type || `audio/${ext === 'mp3' ? 'mpeg' : ext}`;

  const { error } = await client.storage.from('studio-media').upload(path, file, {
    contentType,
    upsert: false,
  });
  if (error) {
    throw new Error(`Failed uploading "${file.name}": ${error.message}`);
  }
  return 'studio-media/' + path;
}

/**
 * Uploads a project asset file (such as .blend) to private Supabase Storage bucket `studio-media`.
 */
export async function uploadStudioFile(
  file: File,
  teamId: string | null,
  folder: 'bugs' | 'chat' | 'tasks' = 'chat'
): Promise<string> {
  if (file.size > MAX_FILE_BYTES) {
    throw new Error(`File "${file.name}" exceeds the 50 MB limit.`);
  }
  const client = getSupabaseClient(DEFAULT_SUPABASE_URL, DEFAULT_SUPABASE_ANON_KEY);
  if (!client || !teamId) {
    throw new Error('Sign in and select a project before uploading files.');
  }
  const rawName = (file.name || 'asset.blend').replace(/[^a-zA-Z0-9._-]+/g, '-').slice(-64);
  const path = `${teamId}/${folder}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${rawName}`;

  const { error } = await client.storage.from('studio-media').upload(path, file, {
    contentType: 'application/octet-stream',
    upsert: false,
  });
  if (error) {
    throw new Error(`Failed uploading "${file.name}": ${error.message}`);
  }
  return 'studio-media/' + path;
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

/**
 * Extracts all image/audio files from a ClipboardEvent.
 */
export function extractImagesFromClipboard(e: React.ClipboardEvent): File[] {
  const files: File[] = [];
  const items = e.clipboardData?.items;
  if (items) {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith('image/') || item.type.startsWith('audio/')) {
        const file = item.getAsFile();
        if (file) files.push(file);
      }
    }
  }
  if (files.length === 0 && e.clipboardData?.files?.length) {
    for (const f of Array.from(e.clipboardData.files)) {
      if (isImageFile(f) || isAudioFile(f) || isBlendFile(f)) files.push(f);
    }
  }
  return files;
}

/**
 * Fetches an image URL (e.g. WebP/PNG/data URL) and writes it as image/png to the clipboard.
 */
export async function copyImageToClipboard(url: string): Promise<void> {
  if (!url || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('Clipboard image copy is unavailable in this environment.');
  }
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error('Failed loading image for clipboard copy.');
  }
  const blob = await res.blob();
  let pngBlob: Blob;
  if (blob.type === 'image/png') {
    pngBlob = blob;
  } else {
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(bitmap, 0, 0);
      pngBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('PNG conversion failed'))),
          'image/png'
        );
      });
    } finally {
      bitmap.close();
    }
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
}
