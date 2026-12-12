import type { GitCommitEntry, TeamMemberProfile } from '../types';

/**
 * Matches a Git commit author (by email or display name) to a HackTrack team member's userId.
 */
export function matchCommitToUserId(
  commit: GitCommitEntry,
  roster: TeamMemberProfile[],
  currentUser?: { userId: string | null; email: string | null; displayName: string | null }
): string | null {
  const email = commit.authorEmail.trim().toLowerCase();
  const name = commit.authorName.trim().toLowerCase();

  // 1. Exact Git email match against roster (highest accuracy!)
  for (const m of roster) {
    if (m.gitEmail && email && m.gitEmail.trim().toLowerCase() === email) {
      return m.userId;
    }
    if (m.email && email && m.email.trim().toLowerCase() === email) {
      return m.userId;
    }
  }
  if (currentUser?.userId && currentUser.email && email === currentUser.email.trim().toLowerCase()) {
    return currentUser.userId;
  }

  // 2. Git author name / display name / email prefix match
  const emailPrefix = email.split('@')[0] || '';
  for (const m of roster) {
    const mGitName = (m.gitName || '').trim().toLowerCase();
    const mName = m.displayName.trim().toLowerCase();
    const mEmailPrefix = (m.email || '').trim().toLowerCase().split('@')[0] || '';
    if (
      (mGitName && name === mGitName) ||
      (mName && (name === mName || emailPrefix === mName)) ||
      (mEmailPrefix && (name === mEmailPrefix || emailPrefix === mEmailPrefix))
    ) {
      return m.userId;
    }
  }

  if (currentUser?.userId && currentUser.displayName) {
    const myName = currentUser.displayName.trim().toLowerCase();
    if (name === myName || emailPrefix === myName) {
      return currentUser.userId;
    }
  }

  return null;
}

/**
 * Finds commits whose timestamp falls within a session's [startedAt, endedAt + 10 min grace] window.
 * If currentUser is provided, filters to commits authored by the current user (or unmatched local commits).
 */
export function findCommitsForSession(
  commits: GitCommitEntry[],
  startedAt: string,
  endedAt: string,
  roster: TeamMemberProfile[],
  currentUser?: { userId: string | null; email: string | null; displayName: string | null }
): GitCommitEntry[] {
  const startMs = new Date(startedAt).getTime();
  const endMs = new Date(endedAt).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return [];

  // Allow 10 minutes after a session ends (developers often commit right after closing Godot/Blender)
  const GRACE_MS = 10 * 60 * 1000;
  const windowEnd = endMs + GRACE_MS;

  return commits.filter((c) => {
    const t = new Date(c.dateIso).getTime();
    if (Number.isNaN(t) || t < startMs || t > windowEnd) return false;
    if (currentUser?.userId) {
      const matched = matchCommitToUserId(c, roster, currentUser);
      if (matched && matched !== currentUser.userId) return false;
    }
    return true;
  });
}

export function formatRelativeTime(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return iso;
  const diffSec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
