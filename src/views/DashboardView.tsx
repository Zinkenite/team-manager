import { creditedEntries, daySeconds, rangeStart } from '../lib/format';
import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  Bug,
  CheckSquare,
  Clock,
  GitBranch,
  GitCommit,
  Users,
} from 'lucide-react';
import type {
  AppSettings,
  ApprovedRepo,
  BugReport,
  GitCommitEntry,
  GitRepoStatus,
  LivePresenceMember,
  NavSection,
  StudioTask,
  TeamMemberProfile,
  TeamTimeEntry,
  TrackerStatus,
} from '../types';
import { formatTimer, formatDurationShort, formatHoursDecimal, isWithinDays } from '../lib/format';
import { formatRelativeTime, matchCommitToUserId } from '../lib/gitMatch';
import { UserAvatar } from '../components/UserAvatar';

interface DashboardViewProps {
  status: TrackerStatus;
  settings: AppSettings;
  teamEntries: TeamTimeEntry[];
  tasks: StudioTask[];
  bugs: BugReport[];
  roster: TeamMemberProfile[];
  livePresence: LivePresenceMember[];
  manualActive: boolean;
  trackedRepos: ApprovedRepo[];
  gitStatus: GitRepoStatus | null;
  gitCommits: GitCommitEntry[];
  onNavigate: (section: NavSection) => void;
}

const SEVERITY_ORDER: Record<BugReport['severity'], number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const SEVERITY_BADGE: Record<BugReport['severity'], string> = {
  critical: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  high: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  medium: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  low: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30',
};

const PRIORITY_DOT: Record<StudioTask['priority'], string> = {
  urgent: 'bg-rose-400',
  high: 'bg-amber-400',
  medium: 'bg-emerald-400',
  low: 'bg-zinc-500',
};

function classifyTool(appName: string): 'godot' | 'blender' | 'workspace' | 'manual' {
  const lower = appName.toLowerCase();
  if (lower.includes('godot')) return 'godot';
  if (lower.includes('blender')) return 'blender';
  if (lower.includes('workspace') || lower.includes('repo')) return 'workspace';
  return 'manual';
}

export function DashboardView({
  status,
  settings,
  teamEntries,
  tasks,
  bugs,
  roster,
  livePresence,
  manualActive,
  trackedRepos,
  gitStatus,
  gitCommits,
  onNavigate,
}: DashboardViewProps) {
  const [chartScope, setChartScope] = useState<'team' | 'me'>('team');

  const myUserId = settings.userId || 'local';
  const myDisplayName = settings.userDisplayName || 'You';
  const weeklyTarget = settings.weeklyTargetHours || 20;

  const weekEntries = useMemo(
    () => creditedEntries(teamEntries, +rangeStart(7)),
    [teamEntries]
  );

  // Team & Personal 7-day totals
  const teamWeekSecs =
    weekEntries.reduce((acc, e) => acc + e.durationSeconds, 0);

  const myWeekSecs =
    weekEntries
      .filter((e) => e.userId === myUserId)
      .reduce((acc, e) => acc + e.durationSeconds, 0);

  const myTargetPct = Math.min(100, Math.round((myWeekSecs / 3600 / weeklyTarget) * 100));

  // Tool split across team (7d)
  const toolTotals = useMemo(() => {
    let godot = 0;
    let blender = 0;
    let workspace = 0;
    let manual = 0;
    for (const e of weekEntries) {
      const tool = classifyTool(e.appName);
      if (tool === 'godot') godot += e.durationSeconds;
      else if (tool === 'blender') blender += e.durationSeconds;
      else if (tool === 'workspace') workspace += e.durationSeconds;
      else manual += e.durationSeconds;
    }
    const total = godot + blender + workspace + manual;
    return { godot, blender, workspace, manual, total };
  }, [weekEntries]);

  // 7-day stacked bar data (Team vs Me)
  const last7Days = useMemo(() => {
    const sourceEntries =
      chartScope === 'me'
        ? weekEntries.filter((e) => e.userId === myUserId)
        : weekEntries;

    return Array.from({ length: 7 }, (_, idx) => {
      const d = new Date();
      d.setDate(d.getDate() - (6 - idx));
      const key = d.toDateString();
      const label = d.toLocaleDateString(undefined, { weekday: 'short' });

      let godot = 0;
      let blender = 0;
      let workspace = 0;
      let manual = 0;
      for (const e of sourceEntries) {
        const seconds = daySeconds(e,d);
        if (!seconds) continue;
        const tool = classifyTool(e.appName);
        if (tool === 'godot') godot += seconds;
        else if (tool === 'blender') blender += seconds;
        else if (tool === 'workspace') workspace += seconds;
        else manual += seconds;
      }

      const total = godot + blender + workspace + manual;
      return { key, label, godot, blender, workspace, manual, total };
    });
  }, [weekEntries, chartScope, myUserId]);

  const maxDaySecs = Math.max(3600, ...last7Days.map((d) => d.total));

  // Team Roster merged with Live Presence + 7d hours + 7d commits
  const commitsByUser7d = useMemo(() => {
    const map = new Map<string, number>();
    const currentUser = {
      userId: settings.userId,
      email: settings.userEmail,
      displayName: settings.userDisplayName,
    };
    for (const c of gitCommits) {
      if (!isWithinDays(c.dateIso, 7)) continue;
      const uid = matchCommitToUserId(c, roster, currentUser);
      if (uid) map.set(uid, (map.get(uid) ?? 0) + 1);
    }
    return map;
  }, [gitCommits, roster, settings.userId, settings.userEmail, settings.userDisplayName]);

  const memberRows = useMemo(() => {
    const presenceMap = new Map(livePresence.map((p) => [p.userId, p]));
    const weekByUser = new Map<string, number>();
    const liveByUser = new Map<string, number>();
    for (const e of weekEntries) {
      if (e.live) liveByUser.set(e.userId, (liveByUser.get(e.userId) ?? 0) + e.durationSeconds);
      weekByUser.set(e.userId, (weekByUser.get(e.userId) ?? 0) + e.durationSeconds);
    }

    const baseMembers: Array<{
      userId: string;
      displayName: string;
      role?: string;
      weeklyTargetHours: number;
    }> = roster.map((m) => ({
      userId: m.userId,
      displayName: m.displayName,
      role: m.role,
      weeklyTargetHours: m.weeklyTargetHours || 20,
    }));

    if (!baseMembers.some((m) => m.userId === myUserId)) {
      baseMembers.unshift({
        userId: myUserId,
        displayName: myDisplayName,
        weeklyTargetHours: weeklyTarget,
      });
    }

    return baseMembers
      .map((m) => {
        const isMe = m.userId === myUserId;
        const p = presenceMap.get(m.userId);
        const liveState = isMe
          ? manualActive
            ? 'tracking'
            : status.state
          : p?.state ?? 'offline';
        const liveApp = isMe
          ? manualActive
            ? 'Manual'
            : status.state === 'tracking'
            ? status.activeApp
            : null
          : p?.state === 'tracking'
          ? p.appName
          : null;
        const liveSeconds = liveByUser.get(m.userId) ?? 0;
        const weekSecs = (weekByUser.get(m.userId) ?? 0);
        const isOnline = isMe || Boolean(p);

        return {
          ...m,
          isMe,
          liveState,
          liveApp,
          isOnline,
          weekSecs, liveSeconds,
          weekCommits: commitsByUser7d.get(m.userId) ?? 0,
        };
      })
      .sort((a, b) => {
        if (a.liveState === 'tracking' && b.liveState !== 'tracking') return -1;
        if (b.liveState === 'tracking' && a.liveState !== 'tracking') return 1;
        return b.weekSecs - a.weekSecs;
      });
  }, [
    roster,
    livePresence,
    weekEntries,
    myUserId,
    myDisplayName,
    weeklyTarget,
    manualActive,
    status.state,
    status.activeApp,
    commitsByUser7d,
  ]);

  const onlineCount = memberRows.filter((m) => m.liveState === 'tracking' || m.isOnline).length;

  // Tasks & Bugs metrics
  const completedTasks = tasks.filter((t) => t.status === 'done').length;
  const inProgressTasks = tasks.filter((t) => t.status === 'in_progress').length;
  const taskPct = tasks.length > 0 ? Math.round((completedTasks / tasks.length) * 100) : 0;

  const attentionTasks = useMemo(() => {
    const active = tasks.filter((t) => t.status !== 'done');
    const mineOrActive = active.filter(
      (t) =>
        t.status === 'in_progress' ||
        t.assignee.toLowerCase() === myDisplayName.toLowerCase()
    );
    const list = mineOrActive.length > 0 ? mineOrActive : active;
    const priorityRank: Record<StudioTask['priority'], number> = {
      urgent: 0,
      high: 1,
      medium: 2,
      low: 3,
    };
    return [...list]
      .sort((a, b) => {
        if (a.status === 'in_progress' && b.status !== 'in_progress') return -1;
        if (b.status === 'in_progress' && a.status !== 'in_progress') return 1;
        return priorityRank[a.priority] - priorityRank[b.priority];
      })
      .slice(0, 5);
  }, [tasks, myDisplayName]);

  const openBugs = useMemo(
    () =>
      bugs
        .filter((b) => b.status !== 'fixed' && b.status !== 'closed')
        .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]),
    [bugs]
  );
  const urgentBugCount = openBugs.filter(
    (b) => b.severity === 'critical' || b.severity === 'high'
  ).length;

  return (
    <div className="h-full min-h-[540px] max-w-[1600px] mx-auto w-full flex flex-col gap-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-semibold tracking-tight text-white">Team Dashboard</h1>
            {settings.teamName && (
              <span className="px-2 py-0.5 rounded-md text-[11px] font-medium bg-[#13251B] border border-[#244032] text-[#34D399]">
                {settings.teamName}
              </span>
            )}
          </div>
          <p className="text-xs text-[#779384] mt-0.5">
            Real-time team pulse, weekly hours, and what needs attention
          </p>
        </div>

        {/* Repo Sync Pill */}
        {gitStatus && (
          <button
            type="button"
            onClick={() => onNavigate('github')}
            className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#101814] hover:bg-[#15221B] border border-[#21362B] text-xs cursor-pointer transition-colors"
          >
            <GitBranch className="w-3.5 h-3.5 text-[#34D399]" />
            <span className="font-mono text-[#A7F3D0]">{gitStatus.branch}</span>
            <span className="text-[#4E695B]">·</span>
            {gitStatus.behind > 0 ? (
              <span className="text-amber-300 font-medium">↓ {gitStatus.behind} to pull</span>
            ) : gitStatus.ahead > 0 ? (
              <span className="text-emerald-300 font-medium">↑ {gitStatus.ahead} to push</span>
            ) : gitStatus.changes.length > 0 ? (
              <span className="text-sky-300 font-medium">
                {gitStatus.changes.length} uncommitted
              </span>
            ) : (
              <span className="text-[#779384]">Up to date</span>
            )}
          </button>
        )}
      </div>

      {/* First-Time Teammate Repo Setup Prompt */}
      {!trackedRepos.length && <button className="shrink-0 rounded-lg bg-emerald-900/30 px-3 py-2 text-left text-xs text-emerald-200"
        onClick={() => onNavigate('team')}>Automatic tracking needs a shared Git repository · Open Project →</button>}
      {trackedRepos.length > 0 && !gitStatus && (
        <div className="shrink-0 rounded-xl bg-[#0F1E17] border border-[#234836] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 pixel-surface">
          <div className="flex items-center gap-2.5 text-xs text-[#C6E4D5] min-w-0">
            <GitBranch className="w-4 h-4 text-[#34D399] shrink-0" />
            <span className="truncate">
              Connect{' '}
              <span className="font-mono text-[#6EE7B7]">
                {trackedRepos[0].normalizedUrl.replace(/^github\.com\//i, '')}
              </span>{' '}
              on this PC for 1-click GitHub Push/Pull &amp; commit tracking.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('github')}
            className="h-7 px-3 rounded-md bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn shrink-0"
          >
            Clone or Locate Repo
          </button>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 shrink-0">
        {/* 1. Team Hours (7d) */}
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-3">
          <div className="flex items-center justify-between text-xs text-[#779384]">
            <span>Team Hours (7d)</span>
            <Clock className="w-4 h-4 text-[#10B981]" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold font-mono tabular-nums text-white">
              {formatHoursDecimal(teamWeekSecs)}h
            </span>
            <span className="text-[11px] text-[#6C8879]">
              · You: {formatHoursDecimal(myWeekSecs)}h
            </span>
          </div>
          <div className="mt-2.5 h-2 rounded-[2px] bg-[#16241C] overflow-hidden">
            <div
              className="h-full pixel-gradient-bar transition-all"
              style={{ width: `${myTargetPct}%` }}
            />
          </div>
          <div className="mt-1.5 text-[11px] text-[#6C8879]">
            Your goal: {myTargetPct}% of {weeklyTarget}h/wk
          </div>
        </div>

        {/* 2. Tool Split (7d) */}
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-3">
          <div className="flex items-center justify-between text-xs text-[#779384]">
            <span>Tool Split (7d)</span>
            <Activity className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-3 flex-wrap">
            <div className="flex items-baseline gap-1">
              <span className="text-base font-mono font-semibold text-sky-300">
                {formatHoursDecimal(toolTotals.godot)}h
              </span>
              <span className="text-[10px] text-[#6C8879]">Godot</span>
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-base font-mono font-semibold text-amber-300">
                {formatHoursDecimal(toolTotals.blender)}h
              </span>
              <span className="text-[10px] text-[#6C8879]">Blender</span>
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-base font-mono font-semibold text-violet-300">
                {formatHoursDecimal(toolTotals.workspace)}h
              </span>
              <span className="text-[10px] text-[#6C8879]">Workspace</span>
            </div>
            <div className="flex items-baseline gap-1">
              <span className="text-base font-mono font-semibold text-emerald-300">
                {formatHoursDecimal(toolTotals.manual)}h
              </span>
              <span className="text-[10px] text-[#6C8879]">Manual</span>
            </div>
          </div>
          <div className="mt-2.5 h-2 rounded-[2px] bg-[#16241C] overflow-hidden flex">
            {toolTotals.total > 0 && (
              <>
                <div
                  className="h-full bg-sky-400 transition-all"
                  style={{ width: `${(toolTotals.godot / toolTotals.total) * 100}%` }}
                />
                <div
                  className="h-full bg-amber-400 transition-all"
                  style={{ width: `${(toolTotals.blender / toolTotals.total) * 100}%` }}
                />
                <div
                  className="h-full bg-violet-400 transition-all"
                  style={{ width: `${(toolTotals.workspace / toolTotals.total) * 100}%` }}
                />
                <div
                  className="h-full bg-emerald-400 transition-all"
                  style={{ width: `${(toolTotals.manual / toolTotals.total) * 100}%` }}
                />
              </>
            )}
          </div>
          <div className="mt-1.5 text-[11px] text-[#6C8879]">
            Combined across all teammates
          </div>
        </div>

        {/* 3. Tasks Progress */}
        <button
          type="button"
          onClick={() => onNavigate('tasks')}
          className="text-left rounded-xl bg-[#101814] hover:bg-[#131F19] border border-[#1F3228] hover:border-[#2C4738] p-3 transition-colors cursor-pointer group pixel-surface"
        >
          <div className="flex items-center justify-between text-xs text-[#779384]">
            <span>Tasks Progress</span>
            <CheckSquare className="w-4 h-4 text-emerald-400 group-hover:scale-105 transition-transform" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold font-mono tabular-nums text-white">
              {completedTasks}
              <span className="text-sm text-[#607C6D]"> / {tasks.length}</span>
            </span>
            {inProgressTasks > 0 && (
              <span className="text-[11px] text-amber-300 font-medium">
                {inProgressTasks} in progress
              </span>
            )}
          </div>
          <div className="mt-2.5 h-2 rounded-[2px] bg-[#16241C] overflow-hidden">
            <div
              className="h-full bg-emerald-400 transition-all"
              style={{ width: `${taskPct}%` }}
            />
          </div>
          <div className="mt-1.5 text-[11px] text-[#6C8879]">
            {taskPct}% completed · Open To-Do
          </div>
        </button>

        {/* 4. Open Bugs */}
        <button
          type="button"
          onClick={() => onNavigate('bugs')}
          className="text-left rounded-xl bg-[#101814] hover:bg-[#131F19] border border-[#1F3228] hover:border-[#2C4738] p-3 transition-colors cursor-pointer group pixel-surface"
        >
          <div className="flex items-center justify-between text-xs text-[#779384]">
            <span>Open Bugs</span>
            <Bug
              className={`w-4 h-4 ${
                urgentBugCount > 0 ? 'text-rose-400' : 'text-emerald-400'
              } group-hover:scale-105 transition-transform`}
            />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-semibold font-mono tabular-nums text-white">
              {openBugs.length}
            </span>
            {urgentBugCount > 0 ? (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-rose-500/15 text-rose-300 border border-rose-500/30">
                {urgentBugCount} critical/high
              </span>
            ) : (
              <span className="text-[11px] text-emerald-400">No critical bugs</span>
            )}
          </div>
          <div className="mt-4 text-[11px] text-[#6C8879]">
            {bugs.length - openBugs.length} resolved · Open Bugs
          </div>
        </button>
      </div>

      {/* Main Content: 7-Day Activity Chart + Team Roster & Live Status */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5 flex-[1.15] min-h-[195px]">
        {/* 7-Day Stacked Activity Chart */}
        <div className="lg:col-span-2 rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-4 flex flex-col min-h-0">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-white">7-Day Activity</h2>
              <p className="text-xs text-[#708C7D]">
                {chartScope === 'team'
                  ? 'Combined daily hours across all teammates'
                  : 'Your personal daily hours'}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="hidden sm:flex items-center gap-2.5 text-[11px] text-[#809C8D]">
                <span className="flex items-center gap-1">
                  <span className="w-2 h-2 rounded-[2px] bg-sky-400" /> Godot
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
              <div className="h-7 flex items-center rounded-lg bg-[#0D1511] border border-[#21362B] p-0.5">
                <button
                  type="button"
                  onClick={() => setChartScope('team')}
                  className={`h-6 px-2.5 rounded-md text-xs cursor-pointer transition-colors ${
                    chartScope === 'team'
                      ? 'ht-seg-active'
                      : 'text-[#779384] hover:text-white border border-transparent'
                  }`}
                >
                  Team
                </button>
                <button
                  type="button"
                  onClick={() => setChartScope('me')}
                  className={`h-6 px-2.5 rounded-md text-xs cursor-pointer transition-colors ${
                    chartScope === 'me'
                      ? 'ht-seg-active'
                      : 'text-[#779384] hover:text-white border border-transparent'
                  }`}
                >
                  Me
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-3 items-end flex-1 min-h-[120px] pt-2">
            {last7Days.map((day) => {
              const totalPct = day.total > 0 ? Math.max(6, Math.round((day.total / maxDaySecs) * 100)) : 0;
              const godotShare = day.total > 0 ? (day.godot / day.total) * 100 : 0;
              const blenderShare = day.total > 0 ? (day.blender / day.total) * 100 : 0;
              const workspaceShare = day.total > 0 ? (day.workspace / day.total) * 100 : 0;
              const manualShare = day.total > 0 ? (day.manual / day.total) * 100 : 0;

              return (
                <div
                  key={day.key}
                  className="group relative flex flex-col items-center gap-2 h-full justify-end"
                >
                  {/* Custom dark-emerald breakdown tooltip */}
                  <div className="pointer-events-none opacity-0 group-hover:opacity-100 translate-y-1 group-hover:translate-y-0 transition-all duration-150 absolute bottom-full mb-2 left-1/2 -translate-x-1/2 z-30 w-36 rounded-lg bg-[#111C16] border border-[#2A4C3B] shadow-[0_10px_28px_rgba(0,0,0,0.75)] px-2.5 py-2 text-[11px]">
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
                    </div>
                  </div>

                  <span className="text-[10px] font-mono tabular-nums text-[#809C8D] group-hover:text-white transition-colors">
                    {day.total > 0 ? formatDurationShort(day.total) : '—'}
                  </span>
                  <div className="w-full max-w-[42px] flex-1 flex items-end bg-[#0A110E] border border-[rgba(110,231,183,0.1)] group-hover:border-[rgba(52,211,153,0.3)] rounded-[4px] overflow-hidden p-0.5 transition-colors">
                    {day.total > 0 && (
                      <div
                        className="w-full flex flex-col-reverse rounded-[2px] overflow-hidden transition-all"
                        style={{ height: `${totalPct}%` }}
                      >
                        {day.godot > 0 && (
                          <div className="w-full bg-sky-400" style={{ height: `${godotShare}%` }} />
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
                  <span className="text-[11px] text-[#6E8A7B] group-hover:text-[#CFE2D8] transition-colors">
                    {day.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Team Roster & Live Status */}
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-4 flex flex-col min-h-0">
          <div className="flex items-center justify-between mb-2.5 shrink-0">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#34D399]" />
              <h2 className="text-sm font-semibold text-white">Team Roster</h2>
            </div>
            <span className="text-[11px] text-[#708C7D]">
              {onlineCount} / {memberRows.length} active
            </span>
          </div>

          <div className="space-y-1.5 flex-1 min-h-0 overflow-y-auto pr-0.5">
            {memberRows.map((member) => {
              const dotClass =
                member.liveState === 'tracking'
                  ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.7)]'
                  : member.liveState === 'idle' || member.liveState === 'paused'
                  ? 'bg-amber-400'
                  : 'bg-zinc-600';

              const statusLine =
                member.liveState === 'tracking'
                  ? `Tracking · ${member.liveApp || 'Active'}`
                  : member.liveState === 'idle'
                  ? 'Idle'
                  : member.liveState === 'paused'
                  ? 'Paused'
                  : member.isOnline ? 'Online' : 'Offline';

              return (
                <div
                  key={member.userId}
                  className="rounded-lg bg-[#121D17] border border-[rgba(110,231,183,0.09)] px-3 py-2 flex items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar
                      name={member.displayName}
                      size="sm"
                      online={member.liveState === 'tracking'}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-medium text-white truncate">
                          {member.displayName}
                          {member.isMe && (
                            <span className="text-[#6C8879] font-normal"> (You)</span>
                          )}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-[#6E8A7B] truncate capitalize">
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`} />
                        <span className="truncate">{statusLine}{member.liveSeconds > 0 && ` · ${formatTimer(member.liveSeconds)}`}</span>
                      </div>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-mono tabular-nums text-[#C4DBD0]">
                      {formatHoursDecimal(member.weekSecs)}h
                    </div>
                    <div className="text-[10px] text-[#5D796A]">
                      {member.weekCommits > 0
                        ? `${member.weekCommits} commit${member.weekCommits === 1 ? '' : 's'}`
                        : '7d'}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Bottom Row: Active Tasks + Priority Open Bugs + Recent GitHub Commits */}
      <div
        className={`grid grid-cols-1 gap-3.5 flex-1 min-h-[165px] ${
          gitCommits.length > 0 ? 'lg:grid-cols-3' : 'lg:grid-cols-2'
        }`}
      >
        {/* Active & Assigned Tasks */}
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-4 flex flex-col min-h-0">
          <div className="flex items-center justify-between mb-2.5 shrink-0">
            <div className="flex items-center gap-2">
              <CheckSquare className="w-4 h-4 text-[#34D399]" />
              <h2 className="text-sm font-semibold text-white">Active &amp; Assigned Tasks</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('tasks')}
              className="flex items-center gap-1 text-xs text-[#34D399] hover:text-[#6EE7B7] cursor-pointer"
            >
              View board <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {attentionTasks.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-xs text-[#627E6F] text-center rounded-lg bg-[#0A100D] border border-[#18271F] p-4">
              All caught up — no active tasks right now.
            </div>
          ) : (
            <div className="space-y-1.5 flex-1 min-h-0 overflow-y-auto pr-0.5">
              {attentionTasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => onNavigate('tasks')}
                  className="w-full text-left rounded-lg bg-[#0A100D] hover:bg-[#0F1813] border border-[#1D2F25] px-3 py-2 flex items-center justify-between gap-3 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${PRIORITY_DOT[task.priority]}`}
                      title={`Priority: ${task.priority}`}
                    />
                    <span className="text-xs font-medium text-white truncate">{task.title}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {task.status === 'in_progress' && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] bg-amber-500/15 text-amber-300 border border-amber-500/25">
                        In Progress
                      </span>
                    )}
                    <span className="text-[11px] text-[#6E8A7B] truncate max-w-[80px]">
                      {task.assignee || 'All'}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Priority Open Bugs */}
        <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-4 flex flex-col min-h-0">
          <div className="flex items-center justify-between mb-2.5 shrink-0">
            <div className="flex items-center gap-2">
              <Bug className="w-4 h-4 text-rose-400" />
              <h2 className="text-sm font-semibold text-white">Priority Open Bugs</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('bugs')}
              className="flex items-center gap-1 text-xs text-[#34D399] hover:text-[#6EE7B7] cursor-pointer"
            >
              View bugs <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {openBugs.length === 0 ? (
            <div className="flex-1 flex items-center justify-center text-xs text-[#627E6F] text-center rounded-lg bg-[#0A100D] border border-[#18271F] p-4">
              Zero open bugs — looking clean!
            </div>
          ) : (
            <div className="space-y-1.5 flex-1 min-h-0 overflow-y-auto pr-0.5">
              {openBugs.slice(0, 6).map((bug) => (
                <button
                  key={bug.id}
                  type="button"
                  onClick={() => onNavigate('bugs')}
                  className="w-full text-left rounded-lg bg-[#0A100D] hover:bg-[#0F1813] border border-[#1D2F25] px-3 py-2 flex items-center justify-between gap-3 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-medium uppercase border shrink-0 ${SEVERITY_BADGE[bug.severity]}`}
                    >
                      {bug.severity}
                    </span>
                    <span className="text-xs font-medium text-white truncate">{bug.title}</span>
                  </div>
                  <span className="text-[11px] text-[#6E8A7B] capitalize shrink-0">
                    {bug.status.replace('_', ' ')}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Recent GitHub Commits */}
        {gitCommits.length > 0 && (
          <div className="rounded-xl bg-[#101814] border border-[#1F3228] pixel-surface p-4 flex flex-col min-h-0">
            <div className="flex items-center justify-between mb-2.5 shrink-0">
              <div className="flex items-center gap-2">
                <GitCommit className="w-4 h-4 text-[#34D399]" />
                <h2 className="text-sm font-semibold text-white">Recent Commits</h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('github')}
                className="flex items-center gap-1 text-xs text-[#34D399] hover:text-[#6EE7B7] cursor-pointer"
              >
                GitHub <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="space-y-1.5 flex-1 min-h-0 overflow-y-auto pr-0.5">
              {gitCommits.slice(0, 6).map((c) => (
                <button
                  key={c.hash}
                  type="button"
                  onClick={() => onNavigate('github')}
                  className="w-full text-left rounded-lg bg-[#0A100D] hover:bg-[#0F1813] border border-[#1D2F25] px-3 py-2 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                >
                  <div className="min-w-0 flex items-center gap-1.5">
                    {c.isLocalUnpushed && (
                      <span className="px-1 py-0.2 rounded text-[9px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 shrink-0">
                        LOCAL
                      </span>
                    )}
                    <span className="text-xs font-medium text-white truncate">{c.subject}</span>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] text-[#6E8A7B] shrink-0">
                    <span>{formatRelativeTime(c.dateIso)}</span>
                    <span className="font-mono text-[10px] text-[#5D796A]">{c.filesChanged}f</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
