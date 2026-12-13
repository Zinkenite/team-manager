import { invoke } from '@tauri-apps/api/core';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import { isTauriRuntime } from './tauri';

export interface UpdateInfo {
  version: string;
  body: string;
  date?: string;
  raw: Update;
}

export async function checkForAppUpdate(): Promise<UpdateInfo | null> {
  if (!isTauriRuntime()) return null;
  try {
    const update = await check();
    if (!update) return null;
    return {
      version: update.version,
      body: update.body ?? 'Bug fixes and improvements.',
      date: update.date,
      raw: update,
    };
  } catch (err) {
    console.debug('Updater check skipped/failed:', err);
    return null;
  }
}

export async function installAppUpdate(
  update: Update,
  onProgress?: (percent: number | null) => void
): Promise<void> {
  let downloaded = 0;
  let total = 0;
  onProgress?.(0);

  // Download first with progress reporting
  await update.download((event) => {
    if (event.event === 'Started') {
      total = event.data.contentLength ?? 0;
      onProgress?.(0);
    } else if (event.event === 'Progress') {
      downloaded += event.data.chunkLength;
      if (total > 0) {
        onProgress?.(Math.min(99, Math.round((downloaded / total) * 100)));
      }
    } else if (event.event === 'Finished') {
      onProgress?.(100);
    }
  });

  // Switch UI to "Installing...", close overlay, and allow NSIS to close the main window cleanly
  onProgress?.(null);
  await invoke('prepare_for_update').catch(() => {});
  await update.install();
  await relaunch();
}
