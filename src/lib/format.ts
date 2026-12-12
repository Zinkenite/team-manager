import type { TeamTimeEntry, TimeSession } from '../types';

export function formatTimer(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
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
  const diffMs = Date.now() - d.getTime();
  return diffMs >= 0 && diffMs <= days * 24 * 60 * 60 * 1000;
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
