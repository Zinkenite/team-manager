import { Activity, Clock, FolderGit2, Target, Users } from 'lucide-react';
import type {
  AppSettings,
  ApprovedProject,
  LivePresenceMember,
  StudioTask,
  TimeSession,
  TrackerStatus,
} from '../types';
import { formatDurationShort, formatHoursDecimal, isWithinDays } from '../lib/format';

interface DashboardViewProps {
  status: TrackerStatus;
  settings: AppSettings;
  projects: ApprovedProject[];
  sessions: TimeSession[];
  tasks: StudioTask[];
  livePresence: LivePresenceMember[];
}

export function DashboardView({
  status,
  settings,
  projects,
  sessions,
  tasks,
  livePresence,
}: DashboardViewProps) {
  const weekSessions = sessions.filter((s) => isWithinDays(s.startedAt, 7));
  const weekSeconds =
    weekSessions.reduce((acc, s) => acc + s.durationSeconds, 0) +
    (status.state === 'tracking' ? status.activeSessionSeconds : 0);

  const weeklyTarget = settings.weeklyTargetHours || 20;
  const weekHours = weekSeconds / 3600;
  const targetPct = Math.min(100, Math.round((weekHours / weeklyTarget) * 100));

  const godotSeconds = weekSessions
    .filter((s) => s.appName === 'godot')
    .reduce((acc, s) => acc + s.durationSeconds, 0);
  const blenderSeconds = weekSessions
    .filter((s) => s.appName === 'blender')
    .reduce((acc, s) => acc + s.durationSeconds, 0);

  // Build 7-day daily totals
  const last7Days = Array.from({ length: 7 }, (_, idx) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - idx));
    const key = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString(undefined, { weekday: 'short' });
    const secs = sessions
      .filter((s) => s.startedAt.slice(0, 10) === key)
      .reduce((acc, s) => acc + s.durationSeconds, 0);
    return { key, label, secs };
  });
  const maxDaySecs = Math.max(3600, ...last7Days.map((d) => d.secs));

  const completedTasks = tasks.filter((t) => t.status === 'done').length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">Team Dashboard</h1>
        <p className="text-xs text-[#858CA3] mt-0.5">
          Real-time studio presence, weekly targets, and verified game dev hours
        </p>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl bg-[#12151E] border border-[#202433] p-4">
          <div className="flex items-center justify-between text-xs text-[#858CA3]">
            <span>Weekly Verified Hours</span>
            <Clock className="w-4 h-4 text-[#7C6AF6]" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-white">
            {formatHoursDecimal(weekSeconds)}h
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-[#1C2030] overflow-hidden">
            <div
              className="h-full rounded-full bg-[#7C6AF6] transition-all"
              style={{ width: `${targetPct}%` }}
            />
          </div>
          <div className="mt-1.5 text-[11px] text-[#7A8199]">
            {targetPct}% of {weeklyTarget}h weekly target
          </div>
        </div>

        <div className="rounded-xl bg-[#12151E] border border-[#202433] p-4">
          <div className="flex items-center justify-between text-xs text-[#858CA3]">
            <span>Godot vs Blender (7d)</span>
            <Activity className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-3">
            <span className="text-lg font-mono font-semibold text-sky-300">
              {formatHoursDecimal(godotSeconds)}h
            </span>
            <span className="text-xs text-[#6B728A]">Godot</span>
            <span className="text-lg font-mono font-semibold text-amber-300">
              {formatHoursDecimal(blenderSeconds)}h
            </span>
            <span className="text-xs text-[#6B728A]">Blender</span>
          </div>
          <div className="mt-3 text-[11px] text-[#7A8199]">
            Only active, verified repo sessions credited
          </div>
        </div>

        <div className="rounded-xl bg-[#12151E] border border-[#202433] p-4">
          <div className="flex items-center justify-between text-xs text-[#858CA3]">
            <span>Approved Projects</span>
            <FolderGit2 className="w-4 h-4 text-violet-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-white">
            {projects.length}
          </div>
          <div className="mt-2 text-[11px] text-[#7A8199]">
            {projects.reduce((acc, p) => acc + p.repos.length, 0)} Git repo identities bound
          </div>
        </div>

        <div className="rounded-xl bg-[#12151E] border border-[#202433] p-4">
          <div className="flex items-center justify-between text-xs text-[#858CA3]">
            <span>Tasks Completed</span>
            <Target className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-white">
            {completedTasks}
            <span className="text-sm text-[#6E758C]"> / {tasks.length}</span>
          </div>
          <div className="mt-2 text-[11px] text-[#7A8199]">
            {tasks.length > 0 ? Math.round((completedTasks / tasks.length) * 100) : 0}% sprint
            completion
          </div>
        </div>
      </div>

      {/* Main Content: 7-Day Activity Chart + Live Team Presence */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 rounded-xl bg-[#12151E] border border-[#202433] p-5">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h2 className="text-sm font-semibold text-white">7-Day Studio Activity</h2>
              <p className="text-xs text-[#7E859A]">Daily tracked hours across approved projects</p>
            </div>
          </div>
          <div className="grid grid-cols-7 gap-3 items-end h-44 pt-4">
            {last7Days.map((day) => {
              const pct = Math.max(4, Math.round((day.secs / maxDaySecs) * 100));
              return (
                <div key={day.key} className="flex flex-col items-center gap-2 h-full justify-end">
                  <span className="text-[10px] font-mono tabular-nums text-[#8F96AE]">
                    {day.secs > 0 ? formatDurationShort(day.secs) : '—'}
                  </span>
                  <div className="w-full max-w-[40px] flex-1 flex items-end bg-[#171B26] rounded-md overflow-hidden p-0.5">
                    <div
                      className="w-full rounded-sm bg-gradient-to-t from-[#5E4AE3] to-[#9485FF] transition-all"
                      style={{ height: `${day.secs > 0 ? pct : 0}%` }}
                    />
                  </div>
                  <span className="text-[11px] text-[#7C839B]">{day.label}</span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Live Team Presence */}
        <div className="rounded-xl bg-[#12151E] border border-[#202433] p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-[#9B8CFF]" />
              <h2 className="text-sm font-semibold text-white">Live Team Activity</h2>
            </div>
            <span className="text-[11px] text-[#7E859A]">
              {livePresence.length > 0 ? `${livePresence.length} online` : 'Local'}
            </span>
          </div>

          <div className="space-y-2.5 flex-1">
            {/* Always show local user card */}
            <div className="rounded-lg bg-[#0D0F16] border border-[#1E2231] p-3 flex items-center justify-between">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      status.state === 'tracking' ? 'bg-emerald-400' : 'bg-zinc-500'
                    }`}
                  />
                  <span className="text-xs font-medium text-white truncate">
                    {settings.userDisplayName || 'You'} (This PC)
                  </span>
                </div>
                <div className="text-[11px] text-[#7C839B] mt-0.5 truncate">
                  {status.state === 'tracking'
                    ? `${status.activeProjectName} · ${status.activeApp}`
                    : status.state.replace('_', ' ')}
                </div>
              </div>
              <span className="text-[11px] font-mono text-[#B7BEDA]">
                {formatDurationShort(status.activeSessionSeconds)}
              </span>
            </div>

            {livePresence
              .filter((m) => m.userId !== settings.userId)
              .map((member) => (
                <div
                  key={member.userId}
                  className="rounded-lg bg-[#0D0F16] border border-[#1E2231] p-3 flex items-center justify-between"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          member.state === 'tracking' ? 'bg-emerald-400' : 'bg-amber-400'
                        }`}
                      />
                      <span className="text-xs font-medium text-white truncate">
                        {member.displayName}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#7C839B] mt-0.5 truncate">
                      {member.projectName
                        ? `${member.projectName} · ${member.appName ?? ''}`
                        : member.state}
                    </div>
                  </div>
                </div>
              ))}

            {livePresence.length <= 1 && !settings.supabaseUrl && (
              <p className="text-[11px] text-[#6B728A] pt-2 leading-relaxed">
                Connect Supabase in Settings to see real-time presence and weekly totals across all
                wizard game team members.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Project Weekly Progress */}
      <div className="rounded-xl bg-[#12151E] border border-[#202433] p-5">
        <h2 className="text-sm font-semibold text-white mb-4">Project Progress (Last 7 Days)</h2>
        {projects.length === 0 ? (
          <div className="text-xs text-[#70778E]">
            No projects configured yet. Add your first project in Projects &amp; Repos.
          </div>
        ) : (
          <div className="space-y-3">
            {projects.map((p) => {
              const pSecs = weekSessions
                .filter((s) => s.projectId === p.id)
                .reduce((acc, s) => acc + s.durationSeconds, 0);
              const pct = Math.min(
                100,
                Math.round((pSecs / 3600 / Math.max(1, p.weeklyTargetHours)) * 100)
              );
              return (
                <div key={p.id} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: p.color }}
                      />
                      <span className="font-medium text-white">{p.name}</span>
                      <span className="text-[11px] text-[#6F768E]">
                        {p.repos.length} repo(s)
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-[#C4C9DC]">
                      {formatHoursDecimal(pSecs)}h / {p.weeklyTargetHours}h
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[#1A1E2B] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{ width: `${pct}%`, backgroundColor: p.color }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
