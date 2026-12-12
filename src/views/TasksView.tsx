import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  Clock,
  GitPullRequest,
  GripVertical,
  LayoutGrid,
  Plus,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import type { ApprovedProject, BoardColumn, StudioTask, TaskBoard, TeamMemberProfile } from '../types';
import { InlineEditableText } from '../components/InlineEditableText';
import { DEFAULT_BOARD_COLUMNS } from '../lib/supabase';
import { formatDurationShort } from '../lib/format';

interface TasksViewProps {
  boards: TaskBoard[];
  tasks: StudioTask[];
  projects: ApprovedProject[];
  roster: TeamMemberProfile[];
  currentUserName: string;
  onSaveBoard: (board: TaskBoard) => Promise<void>;
  onDeleteBoard: (boardId: string) => Promise<void>;
  onSaveTask: (task: StudioTask) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
}

const PRIORITY_ORDER: StudioTask['priority'][] = ['low', 'medium', 'high', 'urgent'];

const PRIORITY_STYLES: Record<StudioTask['priority'], string> = {
  urgent: 'bg-rose-500/15 text-rose-300 border-rose-500/35 hover:bg-rose-500/25',
  high: 'bg-amber-500/15 text-amber-300 border-amber-500/35 hover:bg-amber-500/25',
  medium: 'bg-sky-500/15 text-sky-300 border-sky-500/35 hover:bg-sky-500/25',
  low: 'bg-zinc-500/15 text-zinc-400 border-zinc-600/35 hover:bg-zinc-500/25',
};

const COLUMN_COLORS = ['#94A3B8', '#38BDF8', '#7C6AF6', '#22C55E', '#F59E0B', '#EC4899'];

interface ActivePointerDrag {
  task: StudioTask;
  startX: number;
  startY: number;
  x: number;
  y: number;
  offsetX: number;
  offsetY: number;
  width: number;
  active: boolean;
}

export function TasksView({
  boards,
  tasks,
  projects,
  roster,
  currentUserName,
  onSaveBoard,
  onDeleteBoard,
  onSaveTask,
  onDeleteTask,
}: TasksViewProps) {
  const [search, setSearch] = useState('');
  const [onlyMine, setOnlyMine] = useState(false);

  // Create new board inline
  const [newBoardName, setNewBoardName] = useState('');

  // Inline task creation inside a specific (boardId, colId)
  const [creatingIn, setCreatingIn] = useState<{ boardId: string; colId: string } | null>(null);
  const [inlineDraftTitle, setInlineDraftTitle] = useState('');
  const inlineInputRef = useRef<HTMLInputElement>(null);

  // Inline add column per board
  const [addingColBoardId, setAddingColBoardId] = useState<string | null>(null);
  const [newColTitle, setNewColTitle] = useState('');

  // Pointer-based Drag-and-Drop (100% reliable in Tauri WebView2!)
  const [drag, setDrag] = useState<ActivePointerDrag | null>(null);
  const [hoverTarget, setHoverTarget] = useState<{ boardId: string; colId: string } | null>(null);
  const dragRef = useRef<ActivePointerDrag | null>(null);
  const hoverTargetRef = useRef<{ boardId: string; colId: string } | null>(null);

  // Right-hand slide-over detail inspector
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [subtaskDraft, setSubtaskDraft] = useState('');

  const inspectedTask = tasks.find((t) => t.id === inspectedId) ?? null;

  const effectiveBoards = useMemo<TaskBoard[]>(() => {
    if (boards.length > 0) return boards;
    return [
      {
        id: 'default-board',
        name: 'Main Board',
        columns: DEFAULT_BOARD_COLUMNS,
        sortOrder: 0,
        createdAt: new Date().toISOString(),
      },
    ];
  }, [boards]);

  const firstBoardId = effectiveBoards[0]?.id ?? 'default-board';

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

  // Global pointer move / up listeners for silky-smooth WebView2-proof drag-and-drop
  useEffect(() => {
    if (!drag) return;

    const handleMove = (e: PointerEvent) => {
      const current = dragRef.current;
      if (!current) return;

      const dist = Math.hypot(e.clientX - current.startX, e.clientY - current.startY);
      const isActive = current.active || dist > 6;

      const next: ActivePointerDrag = {
        ...current,
        x: e.clientX,
        y: e.clientY,
        active: isActive,
      };
      dragRef.current = next;
      setDrag(next);

      if (isActive) {
        const elems = document.elementsFromPoint(e.clientX, e.clientY);
        let found: { boardId: string; colId: string } | null = null;
        for (const el of elems) {
          const bId = el.getAttribute('data-drop-board');
          const cId = el.getAttribute('data-drop-col');
          if (bId && cId) {
            found = { boardId: bId, colId: cId };
            break;
          }
        }
        hoverTargetRef.current = found;
        setHoverTarget(found);
      }
    };

    const handleUp = () => {
      const current = dragRef.current;
      const target = hoverTargetRef.current;
      dragRef.current = null;
      hoverTargetRef.current = null;
      setDrag(null);
      setHoverTarget(null);

      if (current?.active && target) {
        const currentBoardId = current.task.boardId || firstBoardId;
        if (currentBoardId !== target.boardId || current.task.status !== target.colId) {
          void onSaveTask({
            ...current.task,
            boardId: target.boardId,
            status: target.colId,
          });
        }
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [Boolean(drag), firstBoardId, onSaveTask]);

  const startCardDrag = (e: React.PointerEvent, task: StudioTask) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    // Never hijack clicks on buttons, inputs, selects, or double-click text editing
    if (target.closest('button, input, select, textarea')) return;

    const cardEl = e.currentTarget as HTMLElement;
    const rect = cardEl.getBoundingClientRect();
    const initial: ActivePointerDrag = {
      task,
      startX: e.clientX,
      startY: e.clientY,
      x: e.clientX,
      y: e.clientY,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
      width: rect.width,
      active: false,
    };
    dragRef.current = initial;
    setDrag(initial);
  };

  // Board CRUD
  const handleCreateBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newBoardName.trim();
    if (!name) return;
    setNewBoardName('');
    await onSaveBoard({
      id: '',
      name,
      columns: DEFAULT_BOARD_COLUMNS.map((c) => ({ ...c })),
      sortOrder: boards.length,
      createdAt: '',
    });
  };

  const handleRenameColumn = async (board: TaskBoard, colId: string, newTitle: string) => {
    await onSaveBoard({
      ...board,
      columns: board.columns.map((c) => (c.id === colId ? { ...c, title: newTitle } : c)),
    });
  };

  const handleDeleteColumn = async (board: TaskBoard, colId: string) => {
    if (board.columns.length <= 1) return;
    const remaining = board.columns.filter((c) => c.id !== colId);
    const fallbackColId = remaining[0].id;

    // Move any tasks in the deleted column safely into the first remaining column
    const affected = tasks.filter(
      (t) => (t.boardId || firstBoardId) === board.id && t.status === colId
    );
    for (const t of affected) {
      await onSaveTask({ ...t, status: fallbackColId });
    }
    await onSaveBoard({ ...board, columns: remaining });
  };

  const handleAddColumn = async (board: TaskBoard) => {
    const title = newColTitle.trim();
    setAddingColBoardId(null);
    setNewColTitle('');
    if (!title) return;
    const id =
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_|_$/g, '') +
      '_' +
      Math.random().toString(36).slice(2, 5);
    const color = COLUMN_COLORS[board.columns.length % COLUMN_COLORS.length];
    const nextCol: BoardColumn = { id, title, color };
    await onSaveBoard({ ...board, columns: [...board.columns, nextCol] });
  };

  // Inline Task Create
  const openInlineCreate = (boardId: string, colId: string) => {
    setCreatingIn({ boardId, colId });
    setInlineDraftTitle('');
    setTimeout(() => inlineInputRef.current?.focus(), 0);
  };

  const submitColumnInline = async (keepOpen: boolean) => {
    if (!creatingIn) return;
    const title = inlineDraftTitle.trim();
    if (!title) {
      if (!keepOpen) setCreatingIn(null);
      return;
    }
    setInlineDraftTitle('');
    await onSaveTask({
      id: '',
      boardId: creatingIn.boardId,
      projectId: projects[0]?.id ?? null,
      milestoneId: null,
      title,
      description: '',
      status: creatingIn.colId,
      priority: 'medium',
      assignee: currentUserName || 'Unassigned',
      dueDate: null,
      estimatedHours: 0,
      trackedSeconds: 0,
      subtasks: [],
      githubPrUrl: '',
      createdAt: '',
    });
    if (keepOpen) {
      setTimeout(() => inlineInputRef.current?.focus(), 0);
    } else {
      setCreatingIn(null);
    }
  };

  const cyclePriority = async (e: React.MouseEvent, task: StudioTask) => {
    e.stopPropagation();
    const nextIdx = (PRIORITY_ORDER.indexOf(task.priority) + 1) % PRIORITY_ORDER.length;
    await onSaveTask({ ...task, priority: PRIORITY_ORDER[nextIdx] });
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

  // Columns available for the inspected task's board
  const inspectedBoard =
    effectiveBoards.find((b) => b.id === (inspectedTask?.boardId || firstBoardId)) ??
    effectiveBoards[0];

  return (
    <div className="relative flex flex-col space-y-5 pb-10">
      {/* Header + Filter + Quick New Board */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">To-Do Boards</h1>
          <p className="text-xs text-[#858CA3] mt-0.5">
            Double-click any board, column, or task title to rename · Drag cards smoothly across columns or boards
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#6E758C] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter tasks..."
              className="w-40 rounded-lg bg-[#12151E] border border-[#222636] pl-8 pr-2.5 py-1.5 text-xs text-white placeholder-[#626980] focus:outline-none focus:border-[#7C6AF6]"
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

          <form onSubmit={handleCreateBoard} className="flex items-center gap-1.5">
            <input
              type="text"
              value={newBoardName}
              onChange={(e) => setNewBoardName(e.target.value)}
              placeholder="New board name..."
              className="w-40 rounded-lg bg-[#12151E] border border-[#222636] px-2.5 py-1.5 text-xs text-white placeholder-[#626980] focus:outline-none focus:border-[#7C6AF6]"
            />
            <button
              type="submit"
              disabled={!newBoardName.trim()}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#7C6AF6] hover:bg-[#6B58EB] disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> New Board
            </button>
          </form>
        </div>
      </div>

      {/* Vertical Stack of Boards */}
      <div className="space-y-6">
        {effectiveBoards.map((board) => {
          const boardTasks = filteredTasks.filter(
            (t) => (t.boardId || firstBoardId) === board.id
          );

          return (
            <section
              key={board.id}
              className="rounded-2xl bg-[#0E1017] border border-[#1E2230] p-4 space-y-3.5"
            >
              {/* Board Header */}
              <div className="flex items-center justify-between gap-3 px-1">
                <div className="flex items-center gap-2.5 min-w-0">
                  <LayoutGrid className="w-4 h-4 text-[#9B8CFF] shrink-0" />
                  <h2 className="text-sm font-semibold text-white">
                    <InlineEditableText
                      value={board.name}
                      onSave={(next) => onSaveBoard({ ...board, name: next })}
                    />
                  </h2>
                  <span className="text-[11px] font-mono text-[#6E758C]">
                    {boardTasks.length} task{boardTasks.length === 1 ? '' : 's'}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {addingColBoardId === board.id ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void handleAddColumn(board);
                      }}
                      className="flex items-center gap-1.5"
                    >
                      <input
                        autoFocus
                        type="text"
                        value={newColTitle}
                        onChange={(e) => setNewColTitle(e.target.value)}
                        onBlur={() => {
                          if (!newColTitle.trim()) setAddingColBoardId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setAddingColBoardId(null);
                            setNewColTitle('');
                          }
                        }}
                        placeholder="Column name..."
                        className="w-32 rounded-md bg-[#131722] border border-[#7C6AF6] px-2 py-1 text-xs text-white focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="px-2 py-1 rounded-md bg-[#7C6AF6] text-white text-[11px] cursor-pointer"
                      >
                        Add
                      </button>
                    </form>
                  ) : (
                    <button
                      onClick={() => {
                        setAddingColBoardId(board.id);
                        setNewColTitle('');
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#161925] hover:bg-[#1E2333] border border-[#24293B] text-[11px] text-[#B8BFE0] cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Column
                    </button>
                  )}

                  {effectiveBoards.length > 1 && (
                    <button
                      onClick={() => onDeleteBoard(board.id)}
                      title="Delete board"
                      className="p-1.5 rounded-md text-[#666E85] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Columns Grid */}
              <div
                className="grid gap-3 items-start"
                style={{
                  gridTemplateColumns: `repeat(${Math.max(1, board.columns.length)}, minmax(210px, 1fr))`,
                }}
              >
                {board.columns.map((col, colIndex) => {
                  // Match tasks belonging to this column (or orphaned tasks into first column)
                  const knownColIds = new Set(board.columns.map((c) => c.id));
                  const colTasks = boardTasks.filter(
                    (t) =>
                      t.status === col.id ||
                      (colIndex === 0 && !knownColIds.has(t.status))
                  );
                  const isDropTarget =
                    drag?.active &&
                    hoverTarget?.boardId === board.id &&
                    hoverTarget?.colId === col.id;

                  const isCreatingHere =
                    creatingIn?.boardId === board.id && creatingIn?.colId === col.id;

                  return (
                    <div
                      key={col.id}
                      data-drop-board={board.id}
                      data-drop-col={col.id}
                      className={`group/col rounded-xl border p-2.5 space-y-2 min-h-[210px] transition-colors ${
                        isDropTarget
                          ? 'bg-[#191D30] border-[#7C6AF6] shadow-[0_0_0_1px_rgba(124,106,246,0.4)]'
                          : 'bg-[#12151E] border-[#1F2433]'
                      }`}
                    >
                      {/* Editable Column Header */}
                      <div className="flex items-center justify-between gap-1.5 px-1 py-0.5">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: col.color || '#7C6AF6' }}
                          />
                          <span className="text-xs font-semibold text-[#DCE0EE] truncate">
                            <InlineEditableText
                              value={col.title}
                              onSave={(next) => handleRenameColumn(board, col.id, next)}
                              titleHint="Double-click to rename column"
                            />
                          </span>
                          <span className="text-[11px] font-mono text-[#687089] shrink-0">
                            {colTasks.length}
                          </span>
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            onClick={() => openInlineCreate(board.id, col.id)}
                            title={`Add task to ${col.title}`}
                            className="p-1 rounded-md text-[#858CA3] hover:text-white hover:bg-[#22273A] cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          {board.columns.length > 1 && (
                            <button
                              onClick={() => handleDeleteColumn(board, col.id)}
                              title={`Delete "${col.title}" column`}
                              className="p-1 rounded-md text-[#626980] hover:text-rose-400 hover:bg-rose-500/10 opacity-0 group-hover/col:opacity-100 transition-opacity cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Inline Draft Task Card */}
                      {isCreatingHere && (
                        <div className="rounded-lg bg-[#181C2B] border border-[#7C6AF6] p-2.5 space-y-1.5 shadow-lg">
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
                                setCreatingIn(null);
                                setInlineDraftTitle('');
                              }
                            }}
                            onBlur={() => {
                              if (inlineDraftTitle.trim()) {
                                void submitColumnInline(false);
                              } else {
                                setCreatingIn(null);
                              }
                            }}
                            placeholder="Type task title, press Enter..."
                            className="w-full bg-transparent text-xs text-white placeholder-[#687089] focus:outline-none"
                          />
                          <div className="text-[10px] text-[#7A8199]">
                            Enter to add · Esc to close
                          </div>
                        </div>
                      )}

                      {/* Task Cards */}
                      <div className="space-y-2">
                        {colTasks.map((task) => {
                          const doneSub = task.subtasks.filter((s) => s.done).length;
                          const isBeingDragged = drag?.active && drag.task.id === task.id;
                          const isSelected = inspectedId === task.id;

                          return (
                            <div
                              key={task.id}
                              onPointerDown={(e) => startCardDrag(e, task)}
                              className={`group rounded-lg bg-[#171B26] hover:bg-[#1C2130] border p-3 space-y-2 transition-colors select-none cursor-grab active:cursor-grabbing ${
                                isSelected
                                  ? 'border-[#7C6AF6] ring-1 ring-[#7C6AF6]/30'
                                  : 'border-[#252A3C]'
                              } ${isBeingDragged ? 'opacity-25 border-dashed border-[#7C6AF6]' : ''}`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5">
                                  <GripVertical className="w-3 h-3 text-[#4B526B] group-hover:text-[#8E96B0]" />
                                  <button
                                    onClick={(e) => void cyclePriority(e, task)}
                                    title="Click to cycle priority"
                                    className={`text-[10px] uppercase px-1.5 py-0.5 rounded border transition-colors cursor-pointer ${PRIORITY_STYLES[task.priority]}`}
                                  >
                                    {task.priority}
                                  </button>
                                </div>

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
                                    className="p-1 rounded text-[#6E758C] hover:text-white hover:bg-[#252B40] opacity-75 group-hover:opacity-100 cursor-pointer"
                                  >
                                    <SlidersHorizontal className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>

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

                      {!isCreatingHere && (
                        <button
                          onClick={() => openInlineCreate(board.id, col.id)}
                          className="w-full py-1.5 px-2 rounded-lg text-left text-[11px] text-[#666E85] hover:text-[#BCC3DA] hover:bg-[#171B27] flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Plus className="w-3 h-3" /> Add task
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {/* Floating Pointer Drag Ghost */}
      {drag?.active && (
        <div
          style={{
            left: drag.x - drag.offsetX,
            top: drag.y - drag.offsetY,
            width: drag.width,
          }}
          className="fixed pointer-events-none z-50 rounded-lg bg-[#1D2234] border border-[#7C6AF6] p-3 shadow-2xl rotate-[1.5deg] opacity-95"
        >
          <div className="flex items-center gap-1.5 mb-1.5">
            <span
              className={`text-[10px] uppercase px-1.5 py-0.5 rounded border ${PRIORITY_STYLES[drag.task.priority]}`}
            >
              {drag.task.priority}
            </span>
          </div>
          <div className="text-xs font-medium text-white">{drag.task.title}</div>
        </div>
      )}

      {/* Slide-Over Task Detail Drawer */}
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
                <label className="block text-[11px] text-[#7A8199] mb-1">Board</label>
                <select
                  value={inspectedTask.boardId || firstBoardId}
                  onChange={(e) => {
                    const nextBoard = effectiveBoards.find((b) => b.id === e.target.value);
                    const nextCol = nextBoard?.columns[0]?.id ?? 'todo';
                    void onSaveTask({
                      ...inspectedTask,
                      boardId: e.target.value,
                      status: nextCol,
                    });
                  }}
                  className="w-full rounded-lg bg-[#0C0E15] border border-[#24293B] px-2.5 py-1.5 text-white"
                >
                  {effectiveBoards.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#7A8199] mb-1">Column</label>
                <select
                  value={inspectedTask.status}
                  onChange={(e) =>
                    onSaveTask({ ...inspectedTask, status: e.target.value })
                  }
                  className="w-full rounded-lg bg-[#0C0E15] border border-[#24293B] px-2.5 py-1.5 text-white"
                >
                  {(inspectedBoard?.columns ?? DEFAULT_BOARD_COLUMNS).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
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
              <div className="col-span-2">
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
