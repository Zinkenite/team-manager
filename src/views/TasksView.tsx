import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckSquare,
  ChevronDown,
  ChevronRight,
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

const COLUMN_COLORS = ['#94A3B8', '#38BDF8', '#10B981', '#22C55E', '#F59E0B', '#EC4899'];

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
  const [creatingBoard, setCreatingBoard] = useState(false);
  const [collapsedBoards, setCollapsedBoards] = useState<Set<string>>(new Set());
  const [confirmDeleteBoardId, setConfirmDeleteBoardId] = useState<string | null>(null);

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
          <p className="text-xs text-[#779384] mt-0.5">
            Double-click any board, column, or task title to rename · Drag cards smoothly across columns or boards
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#607C6D] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter tasks..."
              className="w-40 rounded-lg bg-[#101814] border border-[#21362B] pl-8 pr-2.5 py-1.5 text-xs text-white placeholder-[#547061] focus:outline-none focus:border-[#10B981]"
            />
          </div>

          <button
            onClick={() => setOnlyMine((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg text-xs border transition-colors cursor-pointer ${
              onlyMine
                ? 'bg-[#10B981]/20 border-[#10B981]/50 text-[#A7F3D0]'
                : 'bg-[#101814] border-[#21362B] text-[#86A293] hover:text-white'
            }`}
          >
            Assigned to me
          </button>

          {creatingBoard ? (
            <form
              onSubmit={(e) => {
                void handleCreateBoard(e);
                setCreatingBoard(false);
              }}
              className="flex items-center gap-1.5"
            >
              <input
                autoFocus
                type="text"
                value={newBoardName}
                onChange={(e) => setNewBoardName(e.target.value)}
                onBlur={() => {
                  if (!newBoardName.trim()) setCreatingBoard(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setCreatingBoard(false);
                    setNewBoardName('');
                  }
                }}
                placeholder="Board name..."
                className="w-40 rounded-lg bg-[#101814] border border-[#34D399] px-2.5 py-1.5 text-xs text-white placeholder-[#547061] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!newBoardName.trim()}
                className="px-3 py-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
              >
                Create
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setCreatingBoard(true)}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
            >
              <Plus className="w-3.5 h-3.5" /> New Board
            </button>
          )}
        </div>
      </div>

      {/* Vertical Stack of Boards */}
      <div className="space-y-6">
        {effectiveBoards.map((board) => {
          const boardTasks = filteredTasks.filter(
            (t) => (t.boardId || firstBoardId) === board.id
          );

          const isCollapsed = collapsedBoards.has(board.id);

          return (
            <section
              key={board.id}
              className="rounded-2xl bg-[#0B110E] border border-[#1D2F25] p-4 space-y-3.5 pixel-surface"
            >
              {/* Board Header */}
              <div className="flex items-center justify-between gap-3 px-1">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedBoards((prev) => {
                        const next = new Set(prev);
                        if (next.has(board.id)) next.delete(board.id);
                        else next.add(board.id);
                        return next;
                      })
                    }
                    title={isCollapsed ? 'Expand board' : 'Collapse board'}
                    className="p-0.5 rounded text-[#6E8A7B] hover:text-white cursor-pointer shrink-0"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="w-4 h-4" />
                    ) : (
                      <ChevronDown className="w-4 h-4" />
                    )}
                  </button>
                  <LayoutGrid className="w-4 h-4 text-[#34D399] shrink-0" />
                  <h2 className="text-sm font-semibold text-white">
                    <InlineEditableText
                      value={board.name}
                      onSave={(next) => onSaveBoard({ ...board, name: next })}
                    />
                  </h2>
                  <span className="text-[11px] font-mono text-[#607C6D]">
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
                        className="w-32 rounded-md bg-[#111A15] border border-[#10B981] px-2 py-1 text-xs text-white focus:outline-none"
                      />
                      <button
                        type="submit"
                        className="px-2.5 py-1 rounded-md bg-[#10B981] text-[#05140C] font-semibold text-[11px] cursor-pointer"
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
                      className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#14201A] hover:bg-[#1E3127] border border-[#243B2F] text-[11px] text-[#A9C4B6] cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Column
                    </button>
                  )}

                  {effectiveBoards.length > 1 &&
                    (confirmDeleteBoardId === board.id ? (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteBoardId(null);
                            void onDeleteBoard(board.id);
                          }}
                          className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-[11px] font-medium text-white cursor-pointer"
                        >
                          Delete?
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBoardId(null)}
                          className="px-2 py-1 rounded-md bg-[#1A2B22] text-[11px] text-[#C8DDD2] cursor-pointer"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteBoardId(board.id)}
                        title="Delete board"
                        className="p-1.5 rounded-md text-[#587465] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ))}
                </div>
              </div>

              {/* Columns Grid */}
              {!isCollapsed && (
                <div className="overflow-x-auto pb-1">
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
                          ? 'bg-[#162920] border-[#10B981] shadow-[0_0_0_1px_rgba(124,106,246,0.4)]'
                          : 'bg-[#101814] border-[#1E3127]'
                      }`}
                    >
                      {/* Editable Column Header */}
                      <div className="flex items-center justify-between gap-1.5 px-1 py-0.5">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: col.color || '#10B981' }}
                          />
                          <span className="text-xs font-semibold text-[#D6E7DE] truncate">
                            <InlineEditableText
                              value={col.title}
                              onSave={(next) => handleRenameColumn(board, col.id, next)}
                              titleHint="Double-click to rename column"
                            />
                          </span>
                          <span className="text-[11px] font-mono text-[#5A7667] shrink-0">
                            {colTasks.length}
                          </span>
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            onClick={() => openInlineCreate(board.id, col.id)}
                            title={`Add task to ${col.title}`}
                            className="p-1 rounded-md text-[#779384] hover:text-white hover:bg-[#22382C] cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                          {board.columns.length > 1 && (
                            <button
                              onClick={() => handleDeleteColumn(board, col.id)}
                              title={`Delete "${col.title}" column`}
                              className="p-1 rounded-md text-[#547061] hover:text-rose-400 hover:bg-rose-500/10 opacity-0 group-hover/col:opacity-100 transition-opacity cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Inline Draft Task Card */}
                      {isCreatingHere && (
                        <div className="rounded-lg bg-[#16261E] border border-[#10B981] p-2.5 space-y-1.5 shadow-lg">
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
                            className="w-full bg-transparent text-xs text-white placeholder-[#5A7667] focus:outline-none"
                          />
                          <div className="text-[10px] text-[#6C8879]">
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
                              className={`group rounded-lg bg-[#15221B] hover:bg-[#1B2C23] border p-3 space-y-2 transition-colors select-none cursor-grab active:cursor-grabbing ${
                                isSelected
                                  ? 'border-[#10B981] ring-1 ring-[#10B981]/30'
                                  : 'border-[#253D30]'
                              } ${isBeingDragged ? 'opacity-25 border-dashed border-[#10B981]' : ''}`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5">
                                  <GripVertical className="w-3 h-3 text-[#3E584A] group-hover:text-[#7F9B8C]" />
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
                                    <span className="text-[10px] font-mono text-[#6E8A7B]">
                                      {task.dueDate.slice(5)}
                                    </span>
                                  )}
                                  <button
                                    onClick={() =>
                                      setInspectedId(isSelected ? null : task.id)
                                    }
                                    title="Open details"
                                    className="p-1 rounded text-[#607C6D] hover:text-white hover:bg-[#263E31] opacity-75 group-hover:opacity-100 cursor-pointer"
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

                              <div className="flex items-center justify-between text-[11px] text-[#6D897A] pt-0.5">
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
                                    <span className="inline-flex items-center gap-0.5 font-mono text-[10px] text-[#6EE7B7]">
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
                          className="w-full py-1.5 px-2 rounded-lg text-left text-[11px] text-[#587465] hover:text-[#AEC8BA] hover:bg-[#15221B] flex items-center gap-1.5 transition-colors cursor-pointer"
                        >
                          <Plus className="w-3 h-3" /> Add task
                        </button>
                      )}
                    </div>
                  );
                })}
                  </div>
                </div>
              )}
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
          className="fixed pointer-events-none z-50 rounded-lg bg-[#1B2E24] border border-[#10B981] p-3 shadow-2xl rotate-[1.5deg] opacity-95"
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
        <div className="fixed top-10 right-0 h-[calc(100vh-2.5rem)] w-[380px] bg-[#0E1612] border-l border-[#253D30] shadow-2xl z-40 flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#1E3127] flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#7F9B8C]">
              Task Details
            </span>
            <div className="flex items-center gap-1.5">
              <button
                onClick={async () => {
                  const id = inspectedTask.id;
                  setInspectedId(null);
                  await onDeleteTask(id);
                }}
                className="p-1.5 rounded text-[#678374] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                title="Delete task"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setInspectedId(null)}
                className="p-1.5 rounded text-[#779384] hover:text-white hover:bg-[#1B2D24] cursor-pointer"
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
                <label className="block text-[11px] text-[#6C8879] mb-1">Board</label>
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
                  className="w-full rounded-lg bg-[#090E0B] border border-[#243B2F] px-2.5 py-1.5 text-white"
                >
                  {effectiveBoards.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6C8879] mb-1">Column</label>
                <select
                  value={inspectedTask.status}
                  onChange={(e) =>
                    onSaveTask({ ...inspectedTask, status: e.target.value })
                  }
                  className="w-full rounded-lg bg-[#090E0B] border border-[#243B2F] px-2.5 py-1.5 text-white"
                >
                  {(inspectedBoard?.columns ?? DEFAULT_BOARD_COLUMNS).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6C8879] mb-1">Priority</label>
                <select
                  value={inspectedTask.priority}
                  onChange={(e) =>
                    onSaveTask({
                      ...inspectedTask,
                      priority: e.target.value as StudioTask['priority'],
                    })
                  }
                  className="w-full rounded-lg bg-[#090E0B] border border-[#243B2F] px-2.5 py-1.5 text-white"
                >
                  <option value="urgent">Urgent</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#6C8879] mb-1">Assignee</label>
                <select
                  value={inspectedTask.assignee}
                  onChange={(e) => onSaveTask({ ...inspectedTask, assignee: e.target.value })}
                  className="w-full rounded-lg bg-[#090E0B] border border-[#243B2F] px-2.5 py-1.5 text-white"
                >
                  {assigneeOptions.map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>
              <div className="col-span-2">
                <label className="block text-[11px] text-[#6C8879] mb-1">Due Date</label>
                <input
                  type="date"
                  value={inspectedTask.dueDate ?? ''}
                  onChange={(e) =>
                    onSaveTask({ ...inspectedTask, dueDate: e.target.value || null })
                  }
                  className="w-full rounded-lg bg-[#090E0B] border border-[#243B2F] px-2.5 py-1.5 text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-[#6C8879] mb-1">Description</label>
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
                className="w-full rounded-lg bg-[#090E0B] border border-[#243B2F] px-3 py-2 text-xs text-white placeholder-[#486355] focus:outline-none focus:border-[#10B981]"
              />
            </div>

            <div>
              <label className="block text-[11px] text-[#6C8879] mb-1">GitHub PR Link</label>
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
                className="w-full rounded-lg bg-[#090E0B] border border-[#243B2F] px-3 py-1.5 text-xs font-mono text-white placeholder-[#486355]"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-[11px] text-[#6C8879]">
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
                    className="flex items-center gap-2 text-left text-[#C8DDD2] cursor-pointer"
                  >
                    {st.done ? (
                      <CheckSquare className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <Square className="w-3.5 h-3.5 text-[#5A7667] shrink-0" />
                    )}
                    <span className={st.done ? 'line-through text-[#5A7667]' : ''}>{st.title}</span>
                  </button>
                  <button
                    onClick={() =>
                      onSaveTask({
                        ...inspectedTask,
                        subtasks: inspectedTask.subtasks.filter((x) => x.id !== st.id),
                      })
                    }
                    className="text-[#5A7667] hover:text-rose-400 cursor-pointer"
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
                  className="flex-1 rounded-lg bg-[#090E0B] border border-[#243B2F] px-2.5 py-1.5 text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() => void handleAddSubtask()}
                  className="px-2.5 py-1.5 rounded-lg bg-[#1F3328] hover:bg-[#2B4738] text-xs text-white cursor-pointer"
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
