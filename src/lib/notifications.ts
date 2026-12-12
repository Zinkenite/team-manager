import { api, isTauriRuntime } from './tauri';
import type { NavSection } from '../types';

/**
 * Displays HackTrack's floating, always-on-top dark-emerald desktop overlay notification
 * right over the screen (Godot, Blender, or any active window) without stealing focus.
 */
export async function sendDesktopNotification(
  title: string,
  body: string,
  kind: 'bug' | 'feedback' | 'task' | 'chat' = 'chat',
  section: NavSection = 'dashboard'
): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await api.showDesktopOverlay({ title, body, kind, section });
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
