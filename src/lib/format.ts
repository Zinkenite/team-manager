import type { TeamTimeEntry, TimeSession } from '../types';

export function formatTimer(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatAppName(appName: string): string {
  const lower = appName.trim().toLowerCase();
  if (lower === 'godot_playtest' || lower.includes('playtest')) return 'Godot Playtest';
  if (lower === 'godot') return 'Godot';
  if (lower === 'blender') return 'Blender';
  if (lower === 'workspace') return 'Workspace';
  if (lower === 'manual') return 'Manual';
  return appName
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function formatDurationShort(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  if (s < 60) return `${s}s`;
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

export function formatHoursDecimal(totalSeconds: number): string {
  return (Math.max(0, totalSeconds) / 3600).toFixed(1);
}

export function formatShortDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function isWithinDays(iso: string, days: number): boolean {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return d.getTime() >= rangeStart(days).getTime() && d.getTime() <= Date.now();
}

export function rangeStart(days: number) {
  const d = new Date();
  d.setHours(0,0,0,0);
  d.setDate(d.getDate() - days + 1);
  return d;
}

// Credit the union of each person's intervals. Earlier starts take precedence.
// Keep source IDs for exports and count each session once across calendar days.
export function creditedEntries(rows: TeamTimeEntry[], from = 0, to = Date.now()) {
  const through = new Map<string, number>();
  const result: TeamTimeEntry[] = [];
  for (const row of [...rows].sort((a,b) => Date.parse(a.startedAt)-Date.parse(b.startedAt) || a.id.localeCompare(b.id))) {
    const start = Math.floor(Date.parse(row.startedAt)/1000)*1000;
    const a = Math.max(start,from,through.get(row.userId) ?? 0);
    const b = Math.min(start + row.durationSeconds*1000,to);
    const seconds = Math.floor((b-a)/1000);
    if (!(seconds > 0)) continue;
    through.set(row.userId,b);
    result.push({...row,startedAt:new Date(a).toISOString(),endedAt:new Date(b).toISOString(),durationSeconds:seconds});
  }
  return result.reverse();
}

export function daySeconds(entry: TeamTimeEntry, day: Date) {
  const a = new Date(day); a.setHours(0,0,0,0);
  const b = new Date(a); b.setDate(b.getDate()+1);
  return Math.max(0, (Math.min(+b,Date.parse(entry.endedAt))-Math.max(+a,Date.parse(entry.startedAt)))/1000);
}

export function isToday(iso: string): boolean {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

export function exportSessionsToCsv(sessions: TimeSession[]): void {
  const header = [
    'ID',
    'Project',
    'App',
    'Source',
    'Category',
    'Started At',
    'Ended At',
    'Duration (Seconds)',
    'Duration (Hours)',
    'Verified',
    'Repo Identity',
    'Notes',
  ];
  const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const rows = sessions.map((s) =>
    [
      s.id,
      s.projectName,
      s.appName,
      s.source,
      s.category,
      s.startedAt,
      s.endedAt,
      String(s.durationSeconds),
      (s.durationSeconds / 3600).toFixed(3),
      s.verified ? 'true' : 'false',
      s.repoIdentity ?? '',
      s.notes,
    ]
      .map(escape)
      .join(',')
  );

  const csv = [header.join(','), ...rows].join('\n');
  triggerDownload(csv, `hacktrack-report-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv');
}

export function exportSessionsToJson(sessions: TimeSession[]): void {
  const json = JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      totalSessions: sessions.length,
      totalHours: Number(
        (sessions.reduce((acc, s) => acc + s.durationSeconds, 0) / 3600).toFixed(2)
      ),
      sessions,
    },
    null,
    2
  );
  triggerDownload(
    json,
    `hacktrack-report-${new Date().toISOString().slice(0, 10)}.json`,
    'application/json'
  );
}

export function exportTeamEntriesToCsv(
  entries: TeamTimeEntry[],
  filenamePrefix = 'hacktrack-team-report'
): void {
  const header = [
    'ID',
    'Member',
    'Project',
    'App',
    'Source',
    'Started At',
    'Ended At',
    'Duration (Seconds)',
    'Duration (Hours)',
    'Verified',
    'Repo Identity',
  ];
  const escape = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const rows = entries.map((e) =>
    [
      e.id,
      e.userName,
      e.projectName,
      e.appName,
      e.source,
      e.startedAt,
      e.endedAt,
      String(e.durationSeconds),
      (e.durationSeconds / 3600).toFixed(3),
      e.verified ? 'true' : 'false',
      e.repoIdentity ?? '',
    ]
      .map(escape)
      .join(',')
  );

  const csv = [header.join(','), ...rows].join('\n');
  triggerDownload(csv, `${filenamePrefix}-${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv');
}

export function exportTeamEntriesToJson(
  entries: TeamTimeEntry[],
  filenamePrefix = 'hacktrack-team-report'
): void {
  const json = JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      totalSessions: entries.length,
      totalHours: Number(
        (entries.reduce((acc, e) => acc + e.durationSeconds, 0) / 3600).toFixed(2)
      ),
      entries,
    },
    null,
    2
  );
  triggerDownload(
    json,
    `${filenamePrefix}-${new Date().toISOString().slice(0, 10)}.json`,
    'application/json'
  );
}

function triggerDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
