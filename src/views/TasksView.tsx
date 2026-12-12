import { useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Clock,
  Columns3,
  GitPullRequest,
  List,
  Plus,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { ApprovedProject, StudioTask, TeamMemberProfile } from '../types';
import { InlineEditableText } from '../components/InlineEditableText';
import { formatDurationShort } from '../lib/format';

interface TasksViewProps {
  tasks: StudioTask[];
  projects: ApprovedProject[];
  roster: TeamMemberProfile[];
  currentUserName: string;
  onSaveTask: (task: StudioTask) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
}

const COLUMNS: Array<{ id: StudioTask['status']; label: string; dot: string }> = [
  { id: 'backlog', label: 'Backlog', dot: 'bg-zinc-500' },
  { id: 'todo', label: 'To Do', dot: 'bg-sky-400' },
  { id: 'in_progress', label: 'In Progress', dot: 'bg-[#7C6AF6]' },
  { id: 'review', label: 'Review', dot: 'bg-amber-400' },
  { id: 'done', label: 'Done', dot: 'bg-emerald-400' },
];

const PRIORITY_ORDER: StudioTask['priority'][] = ['low', 'medium', 'high', 'urgent'];

const PRIORITY_STYLES: Record<StudioTask['priority'], string> = {
  urgent: 'bg-rose-500/15 text-rose-300 border-rose-500/35 hover:bg-rose-500/25',
  high: 'bg-amber-500/15 text-amber-300 border-amber-500/35 hover:bg-amber-500/25',
  medium: 'bg-sky-500/15 text-sky-300 border-sky-500/35 hover:bg-sky-500/25',
  low: 'bg-zinc-500/15 text-zinc-400 border-zinc-600/35 hover:bg-zinc-500/25',
};

export function TasksView({
  tasks,
  projects,
  roster,
  currentUserName,
  onSaveTask,
  onDeleteTask,
}: TasksViewProps) {
  const [viewMode, setViewMode] = useState<'kanban' | 'list'>('kanban');
  const [search, setSearch] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);

  // Inline creation state (no modal!)
  const [creatingInCol, setCreatingInCol] = useState<StudioTask['status'] | null>(null);
  const [inlineDraftTitle, setInlineDraftTitle] = useState('');
  const [listDraftTitle, setListDraftTitle] = useState('');
  const [listDraftPriority, setListDraftPriority] = useState<StudioTask['priority']>('medium');

  // Drag-and-drop state
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<StudioTask['status'] | null>(null);

  // Non-blocking slide-over inspector drawer
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [subtaskDraft, setSubtaskDraft] = useState('');
  const inlineInputRef = useRef<HTMLInputElement>(null);

  const inspectedTask = tasks.find((t) => t.id === inspectedId) ?? null;

  const filteredTasks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tasks.filter((t) => {
      if (onlyMine && t.assignee.toLowerCase() !== currentUserName.toLowerCase()) {
        return false;
      }
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.assignee.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
      );
    });
  }, [tasks, search, onlyMine, currentUserName]);

  const assigneeOptions = useMemo(() => {
    const names = new Set<string>(['Unassigned', currentUserName]);
    for (const m of roster) {
      if (m.displayName) names.add(m.displayName);
    }
    for (const t of tasks) {
      if (t.assignee) names.add(t.assignee);
    }
    return Array.from(names);
  }, [roster, tasks, currentUserName]);

  const createQuickTask = async (
    title: string,
    status: StudioTask['status'],
    priority: StudioTask['priority'] = 'medium'
  ) => {
    const clean = title.trim();
    if (!clean) return;
    await onSaveTask({
      id: '',
      projectId: projects[0]?.id ?? null,
      milestoneId: null,
      title: clean,
      description: '',
      status,
      priority,
      assignee: currentUserName || 'Unassigned',
      dueDate: null,
      estimatedHours: 0,
      trackedSeconds: 0,
      subtasks: [],
      githubPrUrl: '',
      createdAt: '',
    });
  };

  const openInlineCreate = (colId: StudioTask['status']) => {
    setCreatingInCol(colId);
    setInlineDraftTitle('');
    setTimeout(() => inlineInputRef.current?.focus(), 0);
  };

  const submitColumnInline = async (keepOpen: boolean) => {
    if (!creatingInCol) return;
    const title = inlineDraftTitle.trim();
    if (!title) {
      if (!keepOpen) setCreatingInCol(null);
      return;
    }
    setInlineDraftTitle('');
    await createQuickTask(title, creatingInCol);
    if (keepOpen) {
      setTimeout(() => inlineInputRef.current?.focus(), 0);
    } else {
      setCreatingInCol(null);
    }
  };

  const cyclePriority = async (e: React.MouseEvent, task: StudioTask) => {
    e.stopPropagation();
    const nextIdx = (PRIORITY_ORDER.indexOf(task.priority) + 1) % PRIORITY_ORDER.length;
    await onSaveTask({ ...task, priority: PRIORITY_ORDER[nextIdx] });
  };

  const handleDropOnColumn = async (targetCol: StudioTask['status']) => {
    setDragOverCol(null);
    if (!draggingId) return;
    const task = tasks.find((t) => t.id === draggingId);
    setDraggingId(null);
    if (!task || task.status === targetCol) return;
    await onSaveTask({ ...task, status: targetCol });
  };

  const handleAddSubtask = async () => {
    if (!inspectedTask || !subtaskDraft.trim()) return;
    const text = subtaskDraft.trim();
    setSubtaskDraft('');
    await onSaveTask({
      ...inspectedTask,
      subtasks: [...inspectedTask.subtasks, { id: crypto.randomUUID(), title: text, done: false }],
    });
  };

  return (
    <div className="relative flex flex-col h-full space-y-4">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">To-Do Channel</h1>
          <p className="text-xs text-[#858CA3] mt-0.5">
            Click <span className="text-[#C7C0FF]">+</span> in any column to type directly · Double-click any title to rename · Drag cards between columns
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6E758C] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter tasks..."
              className="w-44 rounded-lg bg-[#12151E] border border-[#222636] pl-8 pr-2.5 py-1.5 text-xs text-white placeholder-[#626980] focus:outline-none focus:border-[#7C6AF6]"
            />
          </div>

          <button
            onClick={() => setOnlyMine((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg text-xs border transition-colors cursor-pointer ${
              onlyMine
                ? 'bg-[#7C6AF6]/20 border-[#7C6AF6]/50 text-[#D4CDFF]'
                : 'bg-[#12151E] border-[#222636] text-[#959CB3] hover:text-white'
            }`}
          >
            Assigned to me
          </button>

          <div className="flex rounded-lg bg-[#12151E] border border-[#222636] p-0.5">
            <button
              onClick={() => setViewMode('kanban')}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs cursor-pointer ${
                viewMode === 'kanban' ? 'bg-[#22273A] text-white' : 'text-[#858CA3]'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" /> Board
            </button>
            <button
              onClick={() => setViewMode('list')}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs cursor-pointer ${
                viewMode === 'list' ? 'bg-[#22273A] text-white' : 'text-[#858CA3]'
              }`}
            >
              <List className="w-3.5 h-3.5" /> List
            </button>
          </div>
        </div>
      </div>

      {/* Board View */}
      {viewMode === 'kanban' ? (
        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-3.5 items-start flex-1">
          {COLUMNS.map((col) => {
            const colTasks = filteredTasks.filter((t) => t.status === col.id);
            const isDropTarget = dragOverCol === col.id;
            return (
              <div
                key={col.id}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverCol !== col.id) setDragOverCol(col.id);
                }}
                onDragLeave={() => {
                  if (dragOverCol === col.id) setDragOverCol(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  void handleDropOnColumn(col.id);
                }}
                className={`rounded-xl border p-2.5 space-y-2 min-h-[300px] transition-colors ${
                  isDropTarget
                    ? 'bg-[#181B2C] border-[#7C6AF6]/70 shadow-[0_0_0_1px_rgba(124,106,246,0.3)]'
                    : 'bg-[#10131B] border-[#1E2230]'
                }`}
              >
                {/* Column Header with direct + button */}
                <div className="flex items-center justify-between px-1.5 py-1">
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${col.dot}`} />
                    <span className="text-xs font-semibold text-[#D6DBE9]">{col.label}</span>
                    <span className="text-[11px] font-mono text-[#687089]">{colTasks.length}</span>
                  </div>
                  <button
                    onClick={() => openInlineCreate(col.id)}
                    title={`Add task to ${col.label}`}
                    className="p-1 rounded-md text-[#858CA3] hover:text-white hover:bg-[#212638] transition-colors cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Inline New Task Card right inside the column */}
                {creatingInCol === col.id && (
                  <div className="rounded-lg bg-[#171B29] border border-[#7C6AF6] p-2.5 space-y-2 shadow-lg">
                    <input
                      ref={inlineInputRef}
                      type="text"
                      value={inlineDraftTitle}
                      onChange={(e) => setInlineDraftTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void submitColumnInline(true);
                        } else if (e.key === 'Escape') {
                          setCreatingInCol(null);
                          setInlineDraftTitle('');
                        }
                      }}
                      onBlur={() => {
                        if (inlineDraftTitle.trim()) {
                          void submitColumnInline(false);
                        } else {
                          setCreatingInCol(null);
                        }
                      }}
                      placeholder="Type task title, press Enter..."
                      className="w-full bg-transparent text-xs text-white placeholder-[#687089] focus:outline-none"
                    />
                    <div className="flex items-center justify-between text-[10px] text-[#7A8199]">
                      <span>Enter to add · Esc to close</span>
                    </div>
                  </div>
                )}

                {/* Task Cards */}
                <div className="space-y-2">
                  {colTasks.map((task) => {
                    const doneSub = task.subtasks.filter((s) => s.done).length;
                    const isSelected = inspectedId === task.id;
                    return (
                      <div
                        key={task.id}
                        draggable
                        onDragStart={() => setDraggingId(task.id)}
                        onDragEnd={() => {
                          setDraggingId(null);
                          setDragOverCol(null);
                        }}
                        className={`group rounded-lg bg-[#151924] hover:bg-[#191E2C] border p-3 space-y-2 transition-all cursor-grab active:cursor-grabbing ${
                          isSelected
                            ? 'border-[#7C6AF6] ring-1 ring-[#7C6AF6]/30'
                            : 'border-[#23283A]'
                        } ${draggingId === task.id ? 'opacity-40' : ''}`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            onClick={(e) => void cyclePriority(e, task)}
                            title="Click to cycle priority"
                            className={`text-[10px] uppercase px-1.5 py-0.5 rounded border transition-colors cursor-pointer ${PRIORITY_STYLES[task.priority]}`}
                          >
                            {task.priority}
                          </button>

                          <div className="flex items-center gap-1">
                            {task.dueDate && (
                              <span className="text-[10px] font-mono text-[#7C839B]">
                                {task.dueDate.slice(5)}
                              </span>
                            )}
                            <button
                              onClick={() =>
                                setInspectedId(isSelected ? null : task.id)
                              }
                              title="Open details"
                              className="p-1 rounded text-[#6E758C] hover:text-white hover:bg-[#252B40] opacity-70 group-hover:opacity-100 cursor-pointer"
                            >
                              <SlidersHorizontal className="w-3 h-3" />
                            </button>
                          </div>
                        </div>

                        {/* Double-click directly on title to rename! */}
                        <div className="text-xs font-medium text-white leading-snug">
                          <InlineEditableText
                            value={task.title}
                            onSave={(next) => onSaveTask({ ...task, title: next })}
                          />
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-[#7B829A] pt-0.5">
                          <span className="truncate max-w-[110px]">{task.assignee}</span>
                          <div className="flex items-center gap-2 shrink-0">
                            {task.githubPrUrl && (
                              <GitPullRequest className="w-3 h-3 text-emerald-400" />
                            )}
                            {task.subtasks.length > 0 && (
                              <span className="font-mono text-[10px]">
                                {doneSub}/{task.subtasks.length}
                              </span>
                            )}
                            {task.trackedSeconds > 0 && (
                              <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-[#A69EFF]">
                                <Clock className="w-2.5 h-2.5" />
                                {formatDurationShort(task.trackedSeconds)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Subtle bottom inline trigger */}
                {creatingInCol !== col.id && (
                  <button
                    onClick={() => openInlineCreate(col.id)}
                    className="w-full py-1.5 px-2 rounded-lg text-left text-[11px] text-[#666E85] hover:text-[#BCC3DA] hover:bg-[#161A26] flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Add task
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        /* List View with always-ready inline quick-add bar */
        <div className="rounded-xl bg-[#12151E] border border-[#202433] overflow-hidden">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!listDraftTitle.trim()) return;
              const t = listDraftTitle;
              setListDraftTitle('');
              await createQuickTask(t, 'todo', listDraftPriority);
            }}
            className="px-4 py-2.5 border-b border-[#202433] bg-[#0F121A] flex items-center gap-2.5"
          >
            <Plus className="w-4 h-4 text-[#7C6AF6] shrink-0" />
            <input
              type="text"
              value={listDraftTitle}
              onChange={(e) => setListDraftTitle(e.target.value)}
              placeholder="New task title — type and press Enter..."
              className="flex-1 bg-transparent text-xs text-white placeholder-[#626980] focus:outline-none"
            />
            <select
              value={listDraftPriority}
              onChange={(e) => setListDraftPriority(e.target.value as StudioTask['priority'])}
              className="rounded bg-[#151924] border border-[#262B3D] px-2 py-1 text-[11px] text-[#C8CEE2]"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
              <option value="urgent">Urgent</option>
            </select>
            <button
              type="submit"
              disabled={!listDraftTitle.trim()}
              className="px-2.5 py-1 rounded bg-[#7C6AF6] hover:bg-[#6B58EB] disabled:opacity-40 text-white text-[11px] font-medium cursor-pointer"
            >
              Add
            </button>
          </form>

          <div className="divide-y divide-[#1C202E]">
            {filteredTasks.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#6E758C]">
                No tasks match. Type above and hit Enter to create one instantly.
              </div>
            ) : (
              filteredTasks.map((task) => (
                <div
                  key={task.id}
                  className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-[#161A25]"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <button
                      onClick={(e) => void cyclePriority(e, task)}
                      title="Click to cycle priority"
                      className={`text-[10px] uppercase px-1.5 py-0.5 rounded border shrink-0 cursor-pointer ${PRIORITY_STYLES[task.priority]}`}
                    >
                      {task.priority}
                    </button>
                    <div className="text-xs font-medium text-white truncate flex-1">
                      <InlineEditableText
                        value={task.title}
                        onSave={(next) => onSaveTask({ ...task, title: next })}
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={task.assignee}
                      onChange={(e) => onSaveTask({ ...task, assignee: e.target.value })}
                      className="rounded bg-[#0D0F16] border border-[#24293B] px-2 py-1 text-[11px] text-[#B8BFE0]"
                    >
                      {assigneeOptions.map((a) => (
                        <option key={a} value={a}>
                          {a}
                        </option>
                      ))}
                    </select>
                    <select
                      value={task.status}
                      onChange={(e) =>
                        onSaveTask({ ...task, status: e.target.value as StudioTask['status'] })
                      }
                      className="rounded bg-[#0D0F16] border border-[#24293B] px-2 py-1 text-[11px] text-[#D2D7E8]"
                    >
                      {COLUMNS.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <button
                      onClick={() => setInspectedId(task.id)}
                      className="p-1 text-[#7A8199] hover:text-white cursor-pointer"
                      title="Details"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => onDeleteTask(task.id)}
                      className="p-1 text-[#687089] hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Non-blocking Slide-Over Inspector Drawer */}
      {inspectedTask && (
        <div className="fixed top-0 right-0 h-screen w-[380px] bg-[#11141D] border-l border-[#252A3D] shadow-2xl z-40 flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#1F2433] flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#8E96B0]">
              Task Details
            </span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={async () => {
                  const id = inspectedTask.id;
                  setInspectedId(null);
                  await onDeleteTask(id);
                }}
                className="p-1.5 rounded text-[#757C94] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                title="Delete task"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setInspectedId(null)}
                className="p-1.5 rounded text-[#858CA3] hover:text-white hover:bg-[#1D2130] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            <div className="text-base font-semibold text-white">
              <InlineEditableText
                value={inspectedTask.title}
                onSave={(next) => onSaveTask({ ...inspectedTask, title: next })}
              />
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-[#7A8199] mb-1">Status</label>
                <select
                  value={inspectedTask.status}
                  onChange={(e) =>
                    onSaveTask({
                      ...inspectedTask,
                      status: e.target.value as StudioTask['status'],
                    })
                  }
                  className="w-full rounded-lg bg-[#0C0E15] border border-[#24293B] px-2.5 py-1.5 text-white"
                >
                  {COLUMNS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#7A8199] mb-1">Priority</label>
                <select
                  value={inspectedTask.priority}
                  onChange={(e) =>
                    onSaveTask({
                      ...inspectedTask,
                      priority: e.target.value as StudioTask['priority'],
                    })
                  }
                  className="w-full rounded-lg bg-[#0C0E15] border border-[#24293B] px-2.5 py-1.5 text-white"
                >
                  <option value="urgent">Urgent</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#7A8199] mb-1">Assignee</label>
                <select
                  value={inspectedTask.assignee}
                  onChange={(e) => onSaveTask({ ...inspectedTask, assignee: e.target.value })}
                  className="w-full rounded-lg bg-[#0C0E15] border border-[#24293B] px-2.5 py-1.5 text-white"
                >
                  {assigneeOptions.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#7A8199] mb-1">Due Date</label>
                <input
                  type="date"
                  value={inspectedTask.dueDate ?? ''}
                  onChange={(e) =>
                    onSaveTask({ ...inspectedTask, dueDate: e.target.value || null })
                  }
                  className="w-full rounded-lg bg-[#0C0E15] border border-[#24293B] px-2.5 py-1.5 text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[#7A8199] mb-1">Description</label>
              <textarea
                key={inspectedTask.id + '-desc'}
                rows={4}
                defaultValue={inspectedTask.description}
                onBlur={(e) => {
                  if (e.target.value !== inspectedTask.description) {
                    void onSaveTask({ ...inspectedTask, description: e.target.value });
                  }
                }}
                placeholder="Notes, implementation details, scene paths..."
                className="w-full rounded-lg bg-[#0C0E15] border border-[#24293B] px-3 py-2 text-xs text-white placeholder-[#565D75] focus:outline-none focus:border-[#7C6AF6]"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#7A8199] mb-1">GitHub PR Link</label>
              <input
                key={inspectedTask.id + '-pr'}
                type="url"
                defaultValue={inspectedTask.githubPrUrl}
                onBlur={(e) => {
                  if (e.target.value !== inspectedTask.githubPrUrl) {
                    void onSaveTask({ ...inspectedTask, githubPrUrl: e.target.value });
                  }
                }}
                placeholder="https://github.com/..."
                className="w-full rounded-lg bg-[#0C0E15] border border-[#24293B] px-3 py-1.5 text-xs font-mono text-white placeholder-[#565D75]"
              />
            </div>

            {/* Inline Subtasks */}
            <div className="space-y-2">
              <label className="block text-[11px] text-[#7A8199]">
                Subtasks ({inspectedTask.subtasks.filter((s) => s.done).length}/
                {inspectedTask.subtasks.length})
              </label>
              {inspectedTask.subtasks.map((st) => (
                <div key={st.id} className="flex items-center justify-between gap-2 text-xs">
                  <button
                    onClick={() =>
                      onSaveTask({
                        ...inspectedTask,
                        subtasks: inspectedTask.subtasks.map((x) =>
                          x.id === st.id ? { ...x, done: !x.done } : x
                        ),
                      })
                    }
                    className="flex items-center gap-2 text-left text-[#D2D7E8] cursor-pointer"
                  >
                    {st.done ? (
                      <CheckSquare className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <Square className="w-3.5 h-3.5 text-[#687089] shrink-0" />
                    )}
                    <span className={st.done ? 'line-through text-[#687089]' : ''}>{st.title}</span>
                  </button>
                  <button
                    onClick={() =>
                      onSaveTask({
                        ...inspectedTask,
                        subtasks: inspectedTask.subtasks.filter((x) => x.id !== st.id),
                      })
                    }
                    className="text-[#687089] hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
              <div className="flex gap-2 pt-1">
                <input
                  type="text"
                  value={subtaskDraft}
                  onChange={(e) => setSubtaskDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddSubtask();
                    }
                  }}
                  placeholder="Add subtask, press Enter..."
                  className="flex-1 rounded-lg bg-[#0C0E15] border border-[#24293B] px-2.5 py-1.5 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => void handleAddSubtask()}
                  className="px-2.5 py-1.5 rounded-lg bg-[#1F2436] hover:bg-[#2A3048] text-xs text-white cursor-pointer"
                >
                  Add
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
