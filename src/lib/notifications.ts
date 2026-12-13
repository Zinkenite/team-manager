import { api, isTauriRuntime } from './tauri';
import type { NavSection } from '../types';

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/**
 * Plays a soft, modern two-tone studio chime using the Web Audio API (zero external audio files).
 * Uses a slightly brighter 3-note ping for direct @mentions.
 */
export function playNotificationSound(isMention = false): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = isMention ? [659.25, 880.0, 1046.5] : [587.33, 880.0]; // E5-A5-C6 or D5-A5

    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.085);

      const start = now + idx * 0.085;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.09, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start(start);
      osc.stop(start + 0.24);
    });
  } catch {
    // Ignore audio context errors gracefully
  }
}

/**
 * Displays HackTrack's floating, always-on-top dark-emerald desktop overlay notification
 * right over the screen (Godot, Blender, or any active window) without stealing focus,
 * and plays a subtle notification chime.
 */
export async function sendDesktopNotification(
  title: string,
  body: string,
  kind: 'bug' | 'feedback' | 'task' | 'chat' | 'github' | 'update' = 'chat',
  section: NavSection = 'dashboard', itemId?: string
): Promise<void> {
  playNotificationSound(title.startsWith('@Mention'));
  if (!isTauriRuntime()) return;
  try {
    await api.showDesktopOverlay({ title, body, kind, section: itemId ? section + '#' + itemId : section });
  } catch {
    // Gracefully ignore overlay errors
  }
}

/**
 * Checks whether an assignee string targets the current user ('All' or matching displayName).
 */
export function isAssignedToMeOrAll(
  assignee: string | null | undefined,
  myDisplayName: string
): boolean {
  const clean = (assignee ?? '').trim().toLowerCase();
  if (!clean || clean === 'unassigned') return false;
  if (clean === 'all' || clean === 'everyone') return true;
  const me = myDisplayName.trim().toLowerCase();
  return Boolean(me && clean === me);
}

/**
 * Checks whether a chat message @mentions the current user or @all / @everyone.
 */
export function isMentionedInMessage(body: string, myDisplayName: string): boolean {
  const lower = body.toLowerCase();
  if (/(^|\s)@(all|everyone)\b/i.test(lower)) return true;
  const me = myDisplayName.trim().toLowerCase();
  if (!me) return false;
  const escaped = me.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const firstToken = me.split(/\s+/)[0];
  const escapedFirst = firstToken.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const fullRe = new RegExp(`(^|\\s)@${escaped}(?=$|\\s|[.,!?:;])`, 'i');
  const firstRe = new RegExp(`(^|\\s)@${escapedFirst}(?=$|\\s|[.,!?:;])`, 'i');
  return fullRe.test(body) || firstRe.test(body);
}
