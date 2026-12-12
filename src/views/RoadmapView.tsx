import { useState } from 'react';
import { Calendar, Flag, Plus, Trash2 } from 'lucide-react';
import type { ApprovedProject, RoadmapMilestone } from '../types';
import { InlineEditableText } from '../components/InlineEditableText';

interface RoadmapViewProps {
  milestones: RoadmapMilestone[];
  projects: ApprovedProject[];
  onSaveMilestone: (m: RoadmapMilestone) => Promise<void>;
  onDeleteMilestone: (id: string) => Promise<void>;
}

const STATUS_STYLE: Record<RoadmapMilestone['status'], string> = {
  planned: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30',
  in_progress: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  completed: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  delayed: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
};

export function RoadmapView({
  milestones,
  projects,
  onSaveMilestone,
  onDeleteMilestone,
}: RoadmapViewProps) {
  const [title, setTitle] = useState('');
  const [targetDate, setTargetDate] = useState('');

  const handleQuickAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const clean = title.trim();
    setTitle('');
    await onSaveMilestone({
      id: '',
      projectId: projects[0]?.id ?? null,
      title: clean,
      description: '',
      status: 'in_progress',
      startDate: new Date().toISOString().slice(0, 10),
      targetDate: targetDate || null,
      progress: 0,
      createdAt: '',
    });
    setTargetDate('');
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">Development Roadmap</h1>
        <p className="text-xs text-[#779384] mt-0.5">
          Add a milestone inline below · Double-click any title to rename · Drag slider to update progress
        </p>
      </div>

      {/* Zero-Modal Inline Milestone Creator */}
      <form
        onSubmit={handleQuickAdd}
        className="rounded-xl bg-[#101814] border border-[#21362B] px-4 py-2.5 flex items-center gap-2.5 focus-within:border-[#10B981] transition-colors"
      >
        <Plus className="w-4 h-4 text-[#10B981] shrink-0" />
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="New milestone (e.g. Vertical Slice, Alpha Playtest) — press Enter..."
          className="flex-1 bg-transparent text-xs text-white placeholder-[#547061] focus:outline-none"
        />
        <input
          type="date"
          value={targetDate}
          onChange={(e) => setTargetDate(e.target.value)}
          className="rounded-md bg-[#0A100D] border border-[#243B2F] px-2.5 py-1 text-xs text-white"
        />
        <button
          type="submit"
          disabled={!title.trim()}
          className="px-3 py-1 rounded-md bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
        >
          Add
        </button>
      </form>

      <div className="space-y-3.5">
        {milestones.length === 0 ? (
          <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-10 text-center text-xs text-[#607C6D]">
            No milestones yet. Type one above and press Enter.
          </div>
        ) : (
          milestones.map((m) => (
            <div
              key={m.id}
              className="rounded-xl bg-[#101814] border border-[#1F3228] p-5 space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <Flag className="w-4 h-4 text-[#34D399] shrink-0" />
                    <h3 className="text-sm font-semibold text-white">
                      <InlineEditableText
                        value={m.title}
                        onSave={(next) => onSaveMilestone({ ...m, title: next })}
                      />
                    </h3>
                    <span
                      className={`text-[10px] uppercase px-2 py-0.5 rounded-full border ${STATUS_STYLE[m.status]}`}
                    >
                      {m.status.replace('_', ' ')}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  {m.targetDate && (
                    <span className="inline-flex items-center gap-1 text-xs font-mono text-[#8FAB9C]">
                      <Calendar className="w-3.5 h-3.5 text-[#10B981]" />
                      {m.targetDate}
                    </span>
                  )}
                  <select
                    value={m.status}
                    onChange={(e) =>
                      onSaveMilestone({
                        ...m,
                        status: e.target.value as RoadmapMilestone['status'],
                      })
                    }
                    className="rounded bg-[#0A100D] border border-[#243B2F] px-2 py-1 text-[11px] text-white"
                  >
                    <option value="planned">Planned</option>
                    <option value="in_progress">In Progress</option>
                    <option value="completed">Completed</option>
                    <option value="delayed">Delayed</option>
                  </select>
                  <button
                    onClick={() => onDeleteMilestone(m.id)}
                    className="p-1 text-[#5A7667] hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[#708C7D]">Progress</span>
                  <span className="font-mono tabular-nums text-white">{m.progress}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={m.progress}
                  onChange={(e) => onSaveMilestone({ ...m, progress: Number(e.target.value) })}
                  className="w-full accent-[#10B981] cursor-pointer"
                />
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
