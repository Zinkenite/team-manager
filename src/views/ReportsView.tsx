import { creditedEntries, daySeconds, rangeStart } from '../lib/format';
import { fetchReport } from '../lib/supabase';
import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Clock, Download, FileJson, Filter, GitCommit, Users } from 'lucide-react';
import type { GitCommitEntry, TeamMemberProfile, TeamTimeEntry } from '../types';
import {
  exportTeamEntriesToCsv,
  exportTeamEntriesToJson,
  formatDurationShort,
  formatHoursDecimal,
  formatShortDateTime,
  isToday,
  isWithinDays,
} from '../lib/format';
import { matchCommitToUserId } from '../lib/gitMatch';
import { SelectDropdown } from '../components/SelectDropdown';
import { UserAvatar } from '../components/UserAvatar';

interface ReportsViewProps {
  teamEntries: TeamTimeEntry[];
  url: string; anonKey: string; teamId: string; repo: string | null;
  roster: TeamMemberProfile[];
  currentUserId: string | null;
  currentUserEmail: string | null;
  currentUserDisplayName: string | null;
  defaultWeeklyTarget: number;
  gitCommits: GitCommitEntry[];
}

type RangeKey = 'day' | 'week' | 'month' | 'all';
type ToolKey = 'godot' | 'godot_playtest' | 'blender' | 'workspace' | 'manual';

function classifyTool(appName: string): ToolKey {
  const lower = appName.toLowerCase();
  if (lower.includes('playtest')) return 'godot_playtest';
  if (lower.includes('godot')) return 'godot';
  if (lower.includes('blender')) return 'blender';
  if (lower.includes('workspace') || lower.includes('repo')) return 'workspace';
  return 'manual';
}

const TOOL_META: Record<ToolKey, { label: string; bar: string; text: string; dot: string }> = {
  godot: { label: 'Godot', bar: 'bg-sky-400', text: 'text-sky-300', dot: 'bg-sky-400' },
  godot_playtest: { label: 'Godot Playtest', bar: 'bg-teal-400', text: 'text-teal-300', dot: 'bg-teal-400' },
  blender: { label: 'Blender', bar: 'bg-amber-400', text: 'text-amber-300', dot: 'bg-amber-400' },
  workspace: { label: 'Workspace', bar: 'bg-violet-400', text: 'text-violet-300', dot: 'bg-violet-400' },
  manual: { label: 'Manual', bar: 'bg-emerald-400', text: 'text-emerald-300', dot: 'bg-emerald-400' },
};

export function ReportsView({
  teamEntries: changes, url, anonKey, teamId, repo,
  roster,
  currentUserId,
  currentUserEmail,
  currentUserDisplayName,
  defaultWeeklyTarget,
  gitCommits,
}: ReportsViewProps) {
  const [range, setRange] = useState<RangeKey>('week');
  const [memberFilter, setMemberFilter] = useState<string>('all');
  const [showAllRows, setShowAllRows] = useState(false);

  const [teamEntries,setEntries] = useState<TeamTimeEntry[]>([]);
  const [validation,setValidation] = useState('Loading complete sessions…');
  const [attempt,setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setValidation('Checking totals…');
    const from = range === 'all' ? new Date(0) : rangeStart(range === 'day' ? 1 : range === 'week' ? 7 : 30);
    const to = new Date();
    const timer = setTimeout(() => {
      void fetchReport(url,anonKey,teamId,from,to).then(({entries,seconds}) => {
        if (!current) return;
        const credited = creditedEntries(entries,+from,+to);
        setEntries(credited);
        setValidation(credited.reduce((sum,row) => sum + row.durationSeconds,0) === seconds
          ? '' : 'Totals changed during refresh. Check again before export.');
      }).catch(e => {
        if (current) { setEntries([]); setValidation('Report unavailable · ' + String(e)); }
      });
    },200);
    return () => { current = false; clearTimeout(timer); };
  },[url,anonKey,teamId,range,changes,attempt]);
  useEffect(() => { setEntries([]); },[range,teamId]);
  // Available members list (union of roster and entries)
  const memberOptions = useMemo(() => {
    const map = new Map<string, { userId: string; displayName: string; weeklyTargetHours: number }>();
    for (const m of roster) {
      map.set(m.userId, {
        userId: m.userId,
        displayName: m.displayName,
        weeklyTargetHours: m.weeklyTargetHours || defaultWeeklyTarget,
      });
    }
    for (const e of teamEntries) {
      if (!map.has(e.userId)) {
        map.set(e.userId, {
          userId: e.userId,
          displayName: e.userName,
          weeklyTargetHours: defaultWeeklyTarget,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.displayName.localeCompare(b.displayName));
  }, [roster, teamEntries, defaultWeeklyTarget]);

  // Filter by time range first (for member leaderboard)
  const rangeEntries = useMemo(() => {
    return teamEntries.filter((e) => {
      if (range === 'day') return isToday(e.startedAt);
      if (range === 'week') return isWithinDays(e.startedAt, 7);
      if (range === 'month') return isWithinDays(e.startedAt, 30);
      return true;
    });
  }, [teamEntries, range]);

  // Apply member filter
  const filtered = useMemo(() => {
    if (memberFilter === 'all') return rangeEntries;
    return rangeEntries.filter((e) => e.userId === memberFilter);
  }, [rangeEntries, memberFilter]);

  const totalSeconds = filtered.reduce((acc, e) => acc + e.durationSeconds, 0);
  const autoSeconds = filtered
    .filter((e) => e.source === 'automatic')
    .reduce((acc, e) => acc + e.durationSeconds, 0);
  const manualSeconds = totalSeconds - autoSeconds;
  const autoPct = totalSeconds > 0 ? Math.round((autoSeconds / totalSeconds) * 100) : 0;

  const avgSessionSecs = filtered.length > 0 ? Math.round(totalSeconds / filtered.length) : 0;
  const activeContributorCount = useMemo(
    () => new Set(filtered.map((e) => e.userId)).size,
    [filtered]
  );

  const avgPerDaySecs = useMemo(() => {
    if (range === 'week') return Math.round(totalSeconds / 7);
    if (range === 'month') return Math.round(totalSeconds / 30);
    return null;
  }, [range, totalSeconds]);

  // Filter commits by range + member
  const rangeCommits = useMemo(() => {
    return gitCommits.filter((c) => {
      if (range === 'day') return isToday(c.dateIso);
      if (range === 'week') return isWithinDays(c.dateIso, 7);
      if (range === 'month') return isWithinDays(c.dateIso, 30);
      return true;
    });
  }, [gitCommits, range]);

  const currentUserRef = useMemo(
    () => ({
      userId: currentUserId,
      email: currentUserEmail,
      displayName: currentUserDisplayName,
    }),
    [currentUserId, currentUserEmail, currentUserDisplayName]
  );

  const filteredCommits = useMemo(() => {
    if (memberFilter === 'all') return rangeCommits;
    return rangeCommits.filter(
      (c) => matchCommitToUserId(c, roster, currentUserRef) === memberFilter
    );
  }, [rangeCommits, memberFilter, roster, currentUserRef]);

  const totalFilesTouched = filteredCommits.reduce((acc, c) => acc + c.filesChanged, 0);

  // Breakdown by Team Member (always computed across rangeEntries so you can compare/click)
  const rangeTotalSeconds = rangeEntries.reduce((acc, e) => acc + e.durationSeconds, 0);
  const byMember = useMemo(() => {
    const map = new Map<
      string,
      {
        userId: string;
        name: string;
        seconds: number;
        godot: number;
        godotPlaytest: number;
        blender: number;
        workspace: number;
        manual: number;
        count: number;
        commits: number;
        filesTouched: number;
        weeklyTargetHours: number;
      }
    >();

    for (const m of memberOptions) {
      map.set(m.userId, {
        userId: m.userId,
        name: m.displayName,
        seconds: 0,
        godot: 0,
        godotPlaytest: 0,
        blender: 0,
        workspace: 0,
        manual: 0,
        count: 0,
        commits: 0,
        filesTouched: 0,
        weeklyTargetHours: m.weeklyTargetHours,
      });
    }

    for (const e of rangeEntries) {
      const existing = map.get(e.userId) ?? {
        userId: e.userId,
        name: e.userName,
        seconds: 0,
        godot: 0,
        godotPlaytest: 0,
        blender: 0,
        workspace: 0,
        manual: 0,
        count: 0,
        commits: 0,
        filesTouched: 0,
        weeklyTargetHours: defaultWeeklyTarget,
      };
      existing.seconds += e.durationSeconds;
      existing.count += 1;
      const tool = classifyTool(e.appName);
      if (tool === 'godot') existing.godot += e.durationSeconds;
      else if (tool === 'godot_playtest') existing.godotPlaytest += e.durationSeconds;
      else if (tool === 'blender') existing.blender += e.durationSeconds;
      else if (tool === 'workspace') existing.workspace += e.durationSeconds;
      else existing.manual += e.durationSeconds;
      map.set(e.userId, existing);
    }

    for (const c of rangeCommits) {
      const uid = matchCommitToUserId(c, roster, currentUserRef);
      if (!uid) continue;
      const existing = map.get(uid);
      if (existing) {
        existing.commits += 1;
        existing.filesTouched += c.filesChanged;
      }
    }

    return Array.from(map.values()).sort((a, b) => b.seconds - a.seconds);
  }, [rangeEntries, rangeCommits, roster, currentUserRef, memberOptions, defaultWeeklyTarget]);

  // Breakdown by Tool (Godot / Godot Playtest / Blender / Workspace / Manual)
  const byTool = useMemo(() => {
    const buckets: Record<ToolKey, { seconds: number; count: number }> = {
      godot: { seconds: 0, count: 0 },
      godot_playtest: { seconds: 0, count: 0 },
      blender: { seconds: 0, count: 0 },
      workspace: { seconds: 0, count: 0 },
      manual: { seconds: 0, count: 0 },
    };
    for (const e of filtered) {
      const t = classifyTool(e.appName);
      buckets[t].seconds += e.durationSeconds;
      buckets[t].count += 1;
    }
    return (['godot', 'godot_playtest', 'blender', 'workspace', 'manual'] as const)
      .map((key) => ({
        key,
        ...TOOL_META[key],
        seconds: buckets[key].seconds,
        count: buckets[key].count,
        avgSeconds:
          buckets[key].count > 0 ? Math.round(buckets[key].seconds / buckets[key].count) : 0,
      }))
      .sort((a, b) => b.seconds - a.seconds);
  }, [filtered]);

  // Daily Trend (for 7d or 30d)
  const dailyTrend = useMemo(() => {
    if (range !== 'week' && range !== 'month') return [];
    const days = range === 'week' ? 7 : 30;
    return Array.from({ length: days }, (_, idx) => {
      const d = new Date();
      d.setDate(d.getDate() - (days - 1 - idx));
      const key = d.toDateString();
      const label =
        days === 7
          ? d.toLocaleDateString(undefined, { weekday: 'short' })
          : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      let godot = 0;
      let godotPlaytest = 0;
      let blender = 0;
      let workspace = 0;
      let manual = 0;
      for (const e of filtered) {
        const seconds = daySeconds(e,d);
        if (!seconds) continue;
        const tool = classifyTool(e.appName);
        if (tool === 'godot') godot += seconds;
        else if (tool === 'godot_playtest') godotPlaytest += seconds;
        else if (tool === 'blender') blender += seconds;
        else if (tool === 'workspace') workspace += seconds;
        else manual += seconds;
      }
      const commits = filteredCommits.filter((c) => new Date(c.dateIso).toDateString() === key).length;
      return {
        key,
        label,
        godot,
        godotPlaytest,
        blender,
        workspace,
        manual,
        total: godot + godotPlaytest + blender + workspace + manual,
        commits,
      };
    });
  }, [filtered, filteredCommits, range]);

  const maxTrendSecs = Math.max(1800, ...dailyTrend.map((d) => d.total));
  const visibleRows = showAllRows ? filtered : filtered.slice(0, 30);

  return (
    <div className="min-h-full max-w-6xl mx-auto w-full flex flex-col gap-3.5">
      {/* Header & Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">Team Reports</h1>
          <p className="text-xs text-[#779384] mt-0.5">
            Completed cloud sessions · {Intl.DateTimeFormat().resolvedOptions().timeZone} · Overlaps counted once
            <br />Git · {repo ? repo + ' (latest 100)' : 'No repository selected'}
            <br /><span role="status">{validation || 'Totals verified'}</span>
            <button className="ml-2 text-emerald-300" onClick={() => setAttempt(n => n+1)}>Refresh</button>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Member filter */}
          <SelectDropdown
            value={memberFilter}
            options={[
              { value: 'all', label: 'All Team Members' },
              ...memberOptions.map((m) => ({
                value: m.userId,
                label: `${m.displayName}${m.userId === currentUserId ? ' (You)' : ''}`,
              })),
            ]}
            onChange={setMemberFilter}
            icon={<Filter className="w-3.5 h-3.5" />}
            menuMinWidth={176}
          />

          {/* Timeframe tabs */}
          <div className="h-8 flex items-center rounded-lg bg-[#0D1511] border border-[#21362B] p-0.5">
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
                type="button"
                onClick={() => setRange(k)}
                className={`h-7 px-2.5 rounded-md text-xs cursor-pointer transition-colors ${
                  range === k
                    ? 'ht-seg-active'
                    : 'text-[#779384] hover:text-white border border-transparent'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => exportTeamEntriesToCsv(filtered)}
            disabled={!!validation || filtered.length === 0}
            className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-[#14201A] hover:bg-[#1D2F25] border border-[#243B2F] text-xs text-[#C8DDD2] disabled:opacity-40 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> CSV
          </button>
          <button
            type="button"
            onClick={() => exportTeamEntriesToJson(filtered)}
            disabled={!!validation || filtered.length === 0}
            className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-[#14201A] hover:bg-[#1D2F25] border border-[#243B2F] text-xs text-[#C8DDD2] disabled:opacity-40 cursor-pointer"
          >
            <FileJson className="w-3.5 h-3.5" /> JSON
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-3">
          <div className="flex items-center justify-between text-xs text-[#779384]">
            <span>Total Tracked Time</span>
            <Clock className="w-4 h-4 text-[#10B981]" />
          </div>
          <div className="text-2xl font-mono font-semibold text-white mt-1.5 tabular-nums">
            {formatHoursDecimal(totalSeconds)}h
          </div>
          <div className="text-[11px] text-[#678374] mt-1">
            {filtered.length} session{filtered.length === 1 ? '' : 's'}
            {avgPerDaySecs !== null && ` · avg ${formatDurationShort(avgPerDaySecs)}/day`}
          </div>
        </div>

        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-4">
          <div className="flex items-center justify-between text-xs text-[#779384]">
            <span>Automatic vs Manual</span>
            <BarChart3 className="w-4 h-4 text-sky-400" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-3">
            <span className="text-lg font-mono font-semibold text-emerald-300 tabular-nums">
              {formatHoursDecimal(autoSeconds)}h
            </span>
            <span className="text-[11px] text-[#678374]">Auto ({autoPct}%)</span>
            <span className="text-lg font-mono font-semibold text-amber-300 tabular-nums">
              {formatHoursDecimal(manualSeconds)}h
            </span>
            <span className="text-[11px] text-[#678374]">Manual</span>
          </div>
          <div className="mt-2.5 h-1.5 rounded-full bg-[#192920] overflow-hidden flex">
            {totalSeconds > 0 && (
              <>
                <div className="h-full bg-emerald-400" style={{ width: `${autoPct}%` }} />
                <div className="h-full bg-amber-400" style={{ width: `${100 - autoPct}%` }} />
              </>
            )}
          </div>
        </div>

        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-4">
          <div className="flex items-center justify-between text-xs text-[#779384]">
            <span>Active Contributors</span>
            <Users className="w-4 h-4 text-[#34D399]" />
          </div>
          <div className="text-2xl font-mono font-semibold text-white mt-1.5 tabular-nums">
            {activeContributorCount}
            <span className="text-sm text-[#607C6D]"> / {Math.max(1, memberOptions.length)}</span>
          </div>
          <div className="text-[11px] text-[#678374] mt-1">
            Avg session: {avgSessionSecs > 0 ? formatDurationShort(avgSessionSecs) : '—'}
          </div>
        </div>

        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-4">
          <div className="flex items-center justify-between text-xs text-[#779384]">
            <span>GitHub Commits</span>
            <GitCommit className="w-4 h-4 text-[#34D399]" />
          </div>
          <div className="text-2xl font-mono font-semibold text-white mt-1.5 tabular-nums">
            {filteredCommits.length}
          </div>
          <div className="text-[11px] text-[#678374] mt-1">
            {totalFilesTouched} file{totalFilesTouched === 1 ? '' : 's'} touched
          </div>
        </div>
      </div>

      {/* Main Breakdown: By Team Member + By Tool */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 shrink-0 min-h-[230px]">
        {/* By Team Member */}
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-4 flex flex-col gap-2.5 min-h-0">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">By Team Member</h2>
            {memberFilter !== 'all' && (
              <button
                type="button"
                onClick={() => setMemberFilter('all')}
                className="text-[11px] text-[#34D399] hover:text-[#6EE7B7] cursor-pointer"
              >
                Show all
              </button>
            )}
          </div>

          {byMember.length === 0 ? (
            <div className="text-xs text-[#607C6D]">No team members found.</div>
          ) : (
            <div className="space-y-2 flex-1 max-h-96 overflow-y-auto pr-0.5">
              {byMember.map((m) => {
                const sharePct =
                  rangeTotalSeconds > 0 ? Math.round((m.seconds / rangeTotalSeconds) * 100) : 0;
                const isSelected = memberFilter === m.userId;
                const targetPct =
                  range === 'week'
                    ? Math.min(100, Math.round((m.seconds / 3600 / m.weeklyTargetHours) * 100))
                    : null;

                return (
                  <button
                    key={m.userId}
                    type="button"
                    onClick={() => setMemberFilter(isSelected ? 'all' : m.userId)}
                    className={`w-full text-left rounded-lg p-2.5 border transition-colors cursor-pointer space-y-1.5 ${
                      isSelected
                        ? 'bg-[#14261C] border-[#34D399]/60'
                        : 'bg-[#0A100D] hover:bg-[#0F1813] border-[#1B2C22]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <UserAvatar name={m.name} size="xs" />
                        <span className="font-medium text-white truncate">{m.name}</span>
                        {m.userId === currentUserId && (
                          <span className="text-[10px] text-[#6C8879]">(You)</span>
                        )}
                        <span className="text-[10px] text-[#5D796A]">
                          {m.count} sess
                          {m.commits > 0 ? ` · ${m.commits} commits` : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 font-mono">
                        <span className="text-[#D4E6DC] font-medium">
                          {formatDurationShort(m.seconds)}
                        </span>
                        <span className="text-[11px] text-[#6C8879]">({sharePct}%)</span>
                      </div>
                    </div>

                    {/* Stacked tool bar */}
                    <div className="h-1.5 rounded-full bg-[#192920] overflow-hidden flex">
                      {m.seconds > 0 && (
                        <>
                          <div
                            className="h-full bg-sky-400"
                            style={{ width: `${(m.godot / Math.max(1, rangeTotalSeconds)) * 100}%` }}
                          />
                          <div
                            className="h-full bg-teal-400"
                            style={{ width: `${(m.godotPlaytest / Math.max(1, rangeTotalSeconds)) * 100}%` }}
                          />
                          <div
                            className="h-full bg-amber-400"
                            style={{
                              width: `${(m.blender / Math.max(1, rangeTotalSeconds)) * 100}%`,
                            }}
                          />
                          <div
                            className="h-full bg-violet-400"
                            style={{
                              width: `${(m.workspace / Math.max(1, rangeTotalSeconds)) * 100}%`,
                            }}
                          />
                          <div
                            className="h-full bg-emerald-400"
                            style={{
                              width: `${(m.manual / Math.max(1, rangeTotalSeconds)) * 100}%`,
                            }}
                          />
                        </>
                      )}
                    </div>

                    {targetPct !== null && (
                      <div className="flex items-center justify-between text-[10px] text-[#668273]">
                        <span>
                          Godot {formatDurationShort(m.godot)} · Playtest{' '}
                          {formatDurationShort(m.godotPlaytest)} · Blender{' '}
                          {formatDurationShort(m.blender)} · Workspace{' '}
                          {formatDurationShort(m.workspace)} · Manual{' '}
                          {formatDurationShort(m.manual)}
                        </span>
                        <span>
                          {targetPct}% of {m.weeklyTargetHours}h target
                        </span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* By Tool */}
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-4 flex flex-col gap-3 min-h-0">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">By Tool</h2>
            <span className="text-[11px] text-[#6E8A7B]">Color-coded split</span>
          </div>

          {totalSeconds === 0 ? (
            <div className="text-xs text-[#607C6D]">No sessions in this range.</div>
          ) : (
            <div className="space-y-4">
              {byTool.map((t) => {
                const pct = totalSeconds > 0 ? Math.round((t.seconds / totalSeconds) * 100) : 0;
                return (
                  <div key={t.key} className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 text-white font-medium">
                        <span className={`w-2.5 h-2.5 rounded-[2px] ${t.dot}`} />
                        {t.label}
                      </span>
                      <span className={`font-mono ${t.text}`}>
                        {formatDurationShort(t.seconds)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#192920] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${t.bar}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#668273]">
                      <span>
                        {t.count} session{t.count === 1 ? '' : 's'}
                      </span>
                      <span>
                        Avg: {t.avgSeconds > 0 ? formatDurationShort(t.avgSeconds) : '—'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Daily Trend Chart (7d / 30d) */}
      {dailyTrend.length > 0 && (
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-4 shrink-0">
          <div className="flex items-center justify-between mb-2.5">
            <div>
              <h2 className="text-sm font-semibold text-white">
                Daily Trend ({range === 'week' ? 'Last 7 Days' : 'Last 30 Days'})
              </h2>
              <p className="text-xs text-[#708C7D]">
                Hover any bar to inspect Godot, Godot Playtest, Blender, Workspace, and Manual hours
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#809C8D]">
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-[2px] bg-sky-400" /> Godot
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-[2px] bg-teal-400" /> Playtest
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-[2px] bg-amber-400" /> Blender
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-[2px] bg-violet-400" /> Workspace
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2 h-2 rounded-[2px] bg-emerald-400" /> Manual
              </span>
            </div>
          </div>

          <div
            className={`grid items-end h-24 pt-2 ${
              range === 'week' ? 'grid-cols-7 gap-3' : 'grid-cols-[repeat(30,minmax(0,1fr))] gap-1'
            }`}
          >
            {dailyTrend.map((day, idx) => {
              const heightPct =
                day.total > 0 ? Math.max(6, Math.round((day.total / maxTrendSecs) * 100)) : 0;
              const godotShare = day.total > 0 ? (day.godot / day.total) * 100 : 0;
              const playtestShare = day.total > 0 ? (day.godotPlaytest / day.total) * 100 : 0;
              const blenderShare = day.total > 0 ? (day.blender / day.total) * 100 : 0;
              const workspaceShare = day.total > 0 ? (day.workspace / day.total) * 100 : 0;
              const manualShare = day.total > 0 ? (day.manual / day.total) * 100 : 0;
              const showLabel = range === 'week' || idx % 5 === 0 || idx === dailyTrend.length - 1;

              return (
                <div
                  key={day.key}
                  className="group relative flex flex-col items-center gap-1.5 h-full justify-end"
                >
                  <div className="pointer-events-none opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all duration-150 absolute bottom-full mb-2 left-1/2 -translate-x-1/2 z-30 w-40 rounded-lg bg-[#111C16] border border-[#2A4C3B] shadow-[0_10px_28px_rgba(0,0,0,0.75)] px-2.5 py-2 text-[11px]">
                    <div className="flex items-center justify-between font-medium text-white border-b border-[#1D3127] pb-1 mb-1">
                      <span>{day.label}</span>
                      <span className="font-mono text-[#6EE7B7]">
                        {day.total > 0 ? formatDurationShort(day.total) : '0m'}
                      </span>
                    </div>
                    <div className="space-y-0.5 text-[10px] text-[#9BB5A7]">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-sky-400" /> Godot
                        </span>
                        <span className="font-mono text-sky-300">{formatDurationShort(day.godot)}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-teal-400" /> Playtest
                        </span>
                        <span className="font-mono text-teal-300">{formatDurationShort(day.godotPlaytest)}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-amber-400" /> Blender
                        </span>
                        <span className="font-mono text-amber-300">{formatDurationShort(day.blender)}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-violet-400" /> Workspace
                        </span>
                        <span className="font-mono text-violet-300">{formatDurationShort(day.workspace)}</span>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> Manual
                        </span>
                        <span className="font-mono text-emerald-300">{formatDurationShort(day.manual)}</span>
                      </div>
                      {day.commits > 0 && (
                        <div className="flex items-center justify-between pt-0.5 border-t border-[#1D3127] text-[#A7F3D0]">
                          <span>Commits</span>
                          <span className="font-mono">{day.commits}</span>
                        </div>
                      )}
                    </div>
                  </div>
                  {range === 'week' && (
                    <span className="text-[10px] font-mono text-[#6E8A7B] h-3.5">
                      {day.commits > 0 ? `${day.commits}c` : ''}
                    </span>
                  )}
                  <div className="w-full flex-1 flex items-end bg-[#0A110E] border border-[rgba(110,231,183,0.1)] group-hover:border-[rgba(52,211,153,0.3)] rounded-[3px] overflow-hidden p-[1px] transition-colors">
                    {day.total > 0 && (
                      <div
                        className="w-full flex flex-col-reverse rounded-[1px] overflow-hidden transition-all"
                        style={{ height: `${heightPct}%` }}
                      >
                        {day.godot > 0 && (
                          <div className="w-full bg-sky-400" style={{ height: `${godotShare}%` }} />
                        )}
                        {day.godotPlaytest > 0 && (
                          <div className="w-full bg-teal-400" style={{ height: `${playtestShare}%` }} />
                        )}
                        {day.blender > 0 && (
                          <div
                            className="w-full bg-amber-400"
                            style={{ height: `${blenderShare}%` }}
                          />
                        )}
                        {day.workspace > 0 && (
                          <div
                            className="w-full bg-violet-400"
                            style={{ height: `${workspaceShare}%` }}
                          />
                        )}
                        {day.manual > 0 && (
                          <div
                            className="w-full bg-emerald-400"
                            style={{ height: `${manualShare}%` }}
                          />
                        )}
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] text-[#6E8A7B] h-3.5 whitespace-nowrap">
                    {showLabel ? day.label : ''}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Session Log Table */}
      <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-4 flex-1 min-h-[340px] flex flex-col">
        <div className="flex items-center justify-between mb-2.5 shrink-0">
          <div>
            <h2 className="text-sm font-semibold text-white">Session Log</h2>
            <p className="text-xs text-[#708C7D]">
              Showing {visibleRows.length} of {filtered.length} session
              {filtered.length === 1 ? '' : 's'}
            </p>
          </div>
          {filtered.length > 30 && (
            <button
              type="button"
              onClick={() => setShowAllRows((prev) => !prev)}
              className="text-xs text-[#34D399] hover:text-[#6EE7B7] cursor-pointer"
            >
              {showAllRows ? 'Show fewer' : `Show all ${filtered.length}`}
            </button>
          )}
        </div>

        {filtered.length === 0 ? (
          <div className="text-xs text-[#607C6D] py-6 text-center rounded-lg bg-[#0A100D] border border-[#18271F]">
            No sessions recorded for this filter.
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#1D2F25] text-[11px] text-[#6E8A7B]">
                  <th className="py-2 pr-3 font-medium">Member</th>
                  <th className="py-2 px-3 font-medium">Tool</th>
                  <th className="py-2 px-3 font-medium">Source</th>
                  <th className="py-2 px-3 font-medium">Started</th>
                  <th className="py-2 pl-3 font-medium text-right">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#16251C]">
                {visibleRows.map((entry) => {
                  const tool = classifyTool(entry.appName);
                  const meta = TOOL_META[tool];
                  return (
                    <tr key={entry.id} className="hover:bg-[#0C1410]">
                      <td className="py-2 pr-3 text-white font-medium">
                        {entry.userName}
                        {entry.userId === currentUserId && (
                          <span className="text-[10px] text-[#6C8879] font-normal"> (You)</span>
                        )}
                      </td>
                      <td className="py-2 px-3">
                        <span className={`inline-flex items-center gap-1.5 ${meta.text}`}>
                          <span className={`w-1.5 h-1.5 rounded-full ${meta.dot}`} />
                          {meta.label}
                        </span>
                      </td>
                      <td className="py-2 px-3 capitalize text-[#8CA698]">{entry.source}{entry.live && ' · Live'}</td>
                      <td className="py-2 px-3 text-[#7E998B] font-mono text-[11px]">
                        {formatShortDateTime(entry.startedAt)}
                      </td>
                      <td className="py-2 pl-3 text-right font-mono tabular-nums text-[#D4E6DC]">
                        {formatDurationShort(entry.durationSeconds)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
