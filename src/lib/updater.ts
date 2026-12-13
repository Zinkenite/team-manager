import { Channel, invoke } from '@tauri-apps/api/core';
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
    const update = await check({ timeout: 20_000 });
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
  const progress = new Channel<number | null>();
  progress.onmessage = (percent) => onProgress?.(percent);
  onProgress?.(0);
  await invoke('install_app_update', { rid: update.rid, progress });
  await relaunch();
}
