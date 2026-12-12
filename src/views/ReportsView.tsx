import { useMemo, useState } from 'react';
import { Download, FileJson } from 'lucide-react';
import type { TimeSession } from '../types';
import {
  exportSessionsToCsv,
  exportSessionsToJson,
  formatDurationShort,
  formatHoursDecimal,
  isToday,
  isWithinDays,
} from '../lib/format';

interface ReportsViewProps {
  sessions: TimeSession[];
}

type RangeKey = 'day' | 'week' | 'month' | 'all';

export function ReportsView({ sessions }: ReportsViewProps) {
  const [range, setRange] = useState<RangeKey>('week');

  const filtered = useMemo(() => {
    return sessions.filter((s) => {
      if (s.status === 'active') return false;
      if (range === 'day') return isToday(s.startedAt);
      if (range === 'week') return isWithinDays(s.startedAt, 7);
      if (range === 'month') return isWithinDays(s.startedAt, 30);
      return true;
    });
  }, [sessions, range]);

  const totalSeconds = filtered.reduce((acc, s) => acc + s.durationSeconds, 0);
  const autoSeconds = filtered
    .filter((s) => s.source === 'automatic')
    .reduce((acc, s) => acc + s.durationSeconds, 0);
  const manualSeconds = totalSeconds - autoSeconds;

  const byProject = useMemo(() => {
    const map = new Map<string, { name: string; color: string; seconds: number; count: number }>();
    for (const s of filtered) {
      const existing = map.get(s.projectName) ?? {
        name: s.projectName,
        color: s.projectColor || '#10B981',
        seconds: 0,
        count: 0,
      };
      existing.seconds += s.durationSeconds;
      existing.count += 1;
      map.set(s.projectName, existing);
    }
    return Array.from(map.values()).sort((a, b) => b.seconds - a.seconds);
  }, [filtered]);

  const byApp = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of filtered) {
      map.set(s.appName, (map.get(s.appName) ?? 0) + s.durationSeconds);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [filtered]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">Analytics &amp; Reports</h1>
          <p className="text-xs text-[#779384] mt-0.5">
            Daily, weekly, and monthly breakdowns with CSV &amp; JSON exports
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex rounded-lg bg-[#101814] border border-[#21362B] p-0.5">
            {(
              [
                ['day', 'Today'],
                ['week', '7 Days'],
                ['month', '30 Days'],
                ['all', 'All Time'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setRange(k)}
                className={`px-2.5 py-1 rounded-md text-xs cursor-pointer ${
                  range === k ? 'bg-[#22382C] text-white font-medium' : 'text-[#779384]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            onClick={() => exportSessionsToCsv(filtered)}
            disabled={filtered.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14201A] hover:bg-[#1D2F25] border border-[#243B2F] text-xs text-[#C8DDD2] disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button
            onClick={() => exportSessionsToJson(filtered)}
            disabled={filtered.length === 0}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14201A] hover:bg-[#1D2F25] border border-[#243B2F] text-xs text-[#C8DDD2] disabled:opacity-40 cursor-pointer"
          >
            <FileJson className="w-3.5 h-3.5" /> JSON
          </button>
        </div>
      </div>

      {/* Totals */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-4">
          <div className="text-xs text-[#779384]">Total Tracked Time</div>
          <div className="text-2xl font-mono font-semibold text-white mt-1.5 tabular-nums">
            {formatHoursDecimal(totalSeconds)}h
          </div>
          <div className="text-[11px] text-[#678374] mt-1">{filtered.length} sessions</div>
        </div>
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-4">
          <div className="text-xs text-[#779384]">Automatic (Verified Git Repo)</div>
          <div className="text-2xl font-mono font-semibold text-emerald-300 mt-1.5 tabular-nums">
            {formatHoursDecimal(autoSeconds)}h
          </div>
          <div className="text-[11px] text-[#678374] mt-1">
            {totalSeconds > 0 ? Math.round((autoSeconds / totalSeconds) * 100) : 0}% of total
          </div>
        </div>
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-4">
          <div className="text-xs text-[#779384]">Manual Entries</div>
          <div className="text-2xl font-mono font-semibold text-emerald-300 mt-1.5 tabular-nums">
            {formatHoursDecimal(manualSeconds)}h
          </div>
          <div className="text-[11px] text-[#678374] mt-1">Meetings, planning &amp; offline</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">By Project</h2>
          {byProject.length === 0 ? (
            <div className="text-xs text-[#607C6D]">No sessions in this range.</div>
          ) : (
            byProject.map((p) => {
              const pct = totalSeconds > 0 ? Math.round((p.seconds / totalSeconds) * 100) : 0;
              return (
                <div key={p.name} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 text-white">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: p.color }}
                      />
                      {p.name}
                    </span>
                    <span className="font-mono text-[#BDD5C8]">
                      {formatDurationShort(p.seconds)} ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#192920] overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${pct}%`, backgroundColor: p.color }}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-5 space-y-3">
          <h2 className="text-sm font-semibold text-white">By Application</h2>
          {byApp.length === 0 ? (
            <div className="text-xs text-[#607C6D]">No sessions in this range.</div>
          ) : (
            byApp.map(([app, secs]) => {
              const pct = totalSeconds > 0 ? Math.round((secs / totalSeconds) * 100) : 0;
              return (
                <div key={app} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="capitalize text-white">{app}</span>
                    <span className="font-mono text-[#BDD5C8]">
                      {formatDurationShort(secs)} ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#192920] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#10B981]"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
