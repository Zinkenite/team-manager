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

export function getReleaseInstallerUrl(version: string): string {
  const clean = version.replace(/^v/i, '');
  return `https://github.com/Zinkenite/team-manager/releases/download/v${clean}/HackTrack_${clean}_x64-setup.exe`;
}

export async function installAppUpdate(
  update: Update,
  onProgress?: (percent: number | null) => void
): Promise<void> {
  let downloaded = 0;
  let total = 0;
  let lastReportedPct = 0;
  const FALLBACK_TOTAL_BYTES = 3.3 * 1024 * 1024;
  onProgress?.(0);

  // Download with explicit 45s HTTP timeout + 60s JS watchdog + throttled progress updates
  const downloadPromise = update.download(
    (event) => {
      if (event.event === 'Started') {
        total = event.data.contentLength ?? 0;
        lastReportedPct = 1;
        onProgress?.(1);
      } else if (event.event === 'Progress') {
        downloaded += event.data.chunkLength;
        const denom = total > 0 ? total : FALLBACK_TOTAL_BYTES;
        const pct = Math.min(99, Math.max(1, Math.round((downloaded / denom) * 100)));
        if (pct !== lastReportedPct) {
          lastReportedPct = pct;
          onProgress?.(pct);
        }
      } else if (event.event === 'Finished') {
        lastReportedPct = 100;
        onProgress?.(100);
      }
    },
    { timeout: 45_000 }
  );

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Download timed out after 60s — use the Direct Installer button to update.'));
    }, 60_000);
  });

  try {
    await Promise.race([downloadPromise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }

  // Switch UI to "Installing...", close overlay, and allow NSIS to close the main window cleanly
  onProgress?.(null);
  await invoke('prepare_for_update').catch(() => {});
  await update.install();
  await relaunch();
}
