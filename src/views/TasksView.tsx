import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Flag,
  GitPullRequest,
  GripVertical,
  LayoutGrid,
  Plus,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { ApprovedProject, BoardColumn, StudioTask, TaskBoard, TeamMemberProfile } from '../types';
import { InlineEditableText } from '../components/InlineEditableText';
import { SelectDropdown } from '../components/SelectDropdown';
import { UserAvatar } from '../components/UserAvatar';
import type { ContextMenuState } from '../components/ContextMenu';
import { DEFAULT_BOARD_COLUMNS } from '../lib/supabase';
import { formatDurationShort } from '../lib/format';

interface TasksViewProps {
  focusItem?: string | null;

  boards: TaskBoard[];
  tasks: StudioTask[];
  projects: ApprovedProject[];
  roster: TeamMemberProfile[];
  currentUserName: string;
  onSaveBoard: (board: TaskBoard) => Promise<void>;
  onDeleteBoard: (boardId: string, destination: string, column: string) => Promise<void>;
  onSaveTask: (task: StudioTask) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
  onOpenContextMenu: (menu: ContextMenuState) => void;
}

const PRIORITY_ORDER: StudioTask['priority'][] = ['low', 'medium', 'high', 'urgent'];

const PRIORITY_STRIPE: Record<StudioTask['priority'], string> = {
  urgent: 'bg-rose-400',
  high: 'bg-amber-400',
  medium: 'bg-sky-400',
  low: 'bg-zinc-600',
};

const PRIORITY_TEXT: Record<StudioTask['priority'], string> = {
  urgent: 'text-rose-300',
  high: 'text-amber-300',
  medium: 'text-sky-300',
  low: 'text-zinc-500',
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
  focusItem,
  boards,
  tasks,
  projects,
  roster,
  currentUserName,
  onSaveBoard,
  onDeleteBoard,
  onSaveTask,
  onDeleteTask,
  onOpenContextMenu,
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
  const [inlineDraftAssignee, setInlineDraftAssignee] = useState('All');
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

  useEffect(() => { if (focusItem) setInspectedId(focusItem); }, [focusItem]);
  const [moveTarget, setMoveTarget] = useState('');
  const inspectedTask = tasks.find((t) => t.id === inspectedId) ?? null;

  useEffect(() => {
    if (!inspectedId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setInspectedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inspectedId]);

  const effectiveBoards = useMemo<TaskBoard[]>(() => {
    if (boards.length > 0) {
      return [...boards].sort((a, b) => a.sortOrder - b.sortOrder);
    }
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
    const names = new Set<string>(['All', currentUserName]);
    for (const m of roster) {
      if (m.displayName) names.add(m.displayName);
    }
    for (const t of tasks) {
      if (t.assignee && t.assignee.toLowerCase() !== 'unassigned') names.add(t.assignee);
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

  const handleMoveBoard = async (boardIndex: number, direction: -1 | 1) => {
    const targetIndex = boardIndex + direction;
    if (targetIndex < 0 || targetIndex >= effectiveBoards.length) return;
    const reordered = [...effectiveBoards];
    const [moved] = reordered.splice(boardIndex, 1);
    reordered.splice(targetIndex, 0, moved);
    await Promise.all(
      reordered.map((b, idx) =>
        b.sortOrder !== idx ? onSaveBoard({ ...b, sortOrder: idx }) : Promise.resolve()
      )
    );
  };

  // Inline Task Create
  const openInlineCreate = (boardId: string, colId: string) => {
    setCreatingIn({ boardId, colId });
    setInlineDraftTitle('');
    setInlineDraftAssignee('All');
    setTimeout(() => inlineInputRef.current?.focus(), 0);
  };

  const submitColumnInline = async (keepOpen: boolean) => {
    if (!creatingIn) return;
    const title = inlineDraftTitle.trim();
    if (!title) {
      if (!keepOpen) setCreatingIn(null);
      return;
    }
    const chosenAssignee = inlineDraftAssignee || 'All';
    setInlineDraftTitle('');
    setInlineDraftAssignee('All');
    await onSaveTask({
      id: '',
      boardId: creatingIn.boardId,
      projectId: projects[0]?.id ?? null,
      milestoneId: null,
      title,
      description: '',
      status: creatingIn.colId,
      priority: 'medium',
      assignee: chosenAssignee,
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
    <div className="relative flex flex-col space-y-4 pb-8 max-w-[1720px] mx-auto w-full">
      {/* Header + Filter + Quick New Board */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-xl font-semibold tracking-tight text-white">To-Do</h1>
          <span className="text-xs font-mono text-[#779384]">
            {tasks.length} task{tasks.length === 1 ? '' : 's'} · {effectiveBoards.length} board
            {effectiveBoards.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#607C6D] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter tasks..."
              className="h-8 w-44 rounded-lg ht-input pl-8 pr-2.5 text-xs text-white placeholder-[#547061]"
            />
          </div>

          <button
            onClick={() => setOnlyMine((v) => !v)}
            className={`h-8 px-3 rounded-lg text-xs border transition-colors cursor-pointer ${
              onlyMine
                ? 'ht-seg-active'
                : 'bg-[#0D1511] border-[#21362B] text-[#86A293] hover:text-white hover:border-[#2B4638]'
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
                className="h-8 w-40 rounded-lg ht-input px-2.5 text-xs text-white placeholder-[#547061]"
              />
              <button
                type="submit"
                disabled={!newBoardName.trim()}
                className="h-8 px-3 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
              >
                Create
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setCreatingBoard(true)}
              className="h-8 flex items-center gap-1 px-3 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
            >
              <Plus className="w-3.5 h-3.5" /> New Board
            </button>
          )}
        </div>
      </div>

      {/* Vertical Stack of Boards */}
      <div className="space-y-4">
        {effectiveBoards.map((board, boardIndex) => {
          const boardTasks = filteredTasks.filter(
            (t) => (t.boardId || firstBoardId) === board.id
          );

          const isCollapsed = collapsedBoards.has(board.id);

          const openBoardMenu = (e: React.MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            onOpenContextMenu({
              x: e.clientX,
              y: e.clientY,
              title: board.name,
              items: [
                {
                  id: 'toggle-collapse',
                  label: isCollapsed ? 'Expand Board' : 'Collapse Board',
                  icon: isCollapsed ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  ),
                  onSelect: () =>
                    setCollapsedBoards((prev) => {
                      const next = new Set(prev);
                      if (next.has(board.id)) next.delete(board.id);
                      else next.add(board.id);
                      return next;
                    }),
                },
                {
                  id: 'add-col',
                  label: 'Add Column',
                  icon: <Plus className="w-3.5 h-3.5" />,
                  onSelect: () => {
                    setAddingColBoardId(board.id);
                    setNewColTitle('');
                  },
                },
                ...(effectiveBoards.length > 1
                  ? [
                      {
                        id: 'move-up',
                        label: 'Move Board Up',
                        icon: <ArrowUp className="w-3.5 h-3.5" />,
                        disabled: boardIndex === 0,
                        dividerBefore: true,
                        onSelect: () => void handleMoveBoard(boardIndex, -1),
                      },
                      {
                        id: 'move-down',
                        label: 'Move Board Down',
                        icon: <ArrowDown className="w-3.5 h-3.5" />,
                        disabled: boardIndex === effectiveBoards.length - 1,
                        onSelect: () => void handleMoveBoard(boardIndex, 1),
                      },
                      {
                        id: 'delete-board',
                        label: 'Delete Board',
                        icon: <Trash2 className="w-3.5 h-3.5" />,
                        danger: true,
                        dividerBefore: true,
                        onSelect: () => setConfirmDeleteBoardId(board.id),
                      },
                    ]
                  : []),
              ],
            });
          };

          return (
            <section
              key={board.id}
              className="rounded-xl bg-[#0B110E] border border-[#1D2F25] p-3.5 space-y-3 pixel-surface"
            >
              {/* Board Header */}
              <div
                onContextMenu={openBoardMenu}
                className="flex items-center justify-between gap-3 px-1"
              >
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
                        <select aria-label="Move tasks before removing board" className="text-xs bg-[#183126]" value={moveTarget} onChange={e => setMoveTarget(e.target.value)}>
                          <option value="">Move tasks to…</option>
                          {boards.filter(b => b.id !== board.id).flatMap(b => b.columns.map(c =>
                            <option key={b.id+c.id} value={JSON.stringify([b.id,c.id])}>{b.name} · {c.title}</option>))}
                        </select>
                        <button
                          type="button" disabled={!moveTarget}
                          onClick={() => {
                            setConfirmDeleteBoardId(null);
                            const [dest, col] = JSON.parse(moveTarget);
                            setMoveTarget('');
                            void onDeleteBoard(board.id, dest, col);
                          }}
                          className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-[11px] font-medium text-white cursor-pointer"
                        >
                          Move &amp; delete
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

                  const openColumnMenu = (e: React.MouseEvent) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onOpenContextMenu({
                      x: e.clientX,
                      y: e.clientY,
                      title: col.title,
                      items: [
                        {
                          id: 'add-task',
                          label: 'Add Task',
                          icon: <Plus className="w-3.5 h-3.5" />,
                          onSelect: () => openInlineCreate(board.id, col.id),
                        },
                        ...(board.columns.length > 1
                          ? [
                              {
                                id: 'delete-col',
                                label: 'Delete Column',
                                icon: <Trash2 className="w-3.5 h-3.5" />,
                                danger: true,
                                dividerBefore: true,
                                onSelect: () => void handleDeleteColumn(board, col.id),
                              },
                            ]
                          : []),
                      ],
                    });
                  };

                  return (
                    <div
                      key={col.id}
                      data-drop-board={board.id}
                      data-drop-col={col.id}
                      onContextMenu={openColumnMenu}
                      className={`group/col rounded-xl border p-2.5 space-y-2 min-h-[160px] transition-colors ${
                        isDropTarget
                          ? 'bg-[#162920] border-[#10B981] shadow-[0_0_0_1px_rgba(16,185,129,0.4)]'
                          : 'bg-[#101814] border-[#1E3127]'
                      }`}
                    >
                      {/* Editable Column Header (Delete Column lives in right-click menu) */}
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
                              titleHint="Double-click to rename · Right-click for options"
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
                        </div>
                      </div>

                      {/* Inline Draft Task Card with Assignee Picker */}
                      {isCreatingHere && (
                        <div
                          onBlur={(e) => {
                            if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                            if (inlineDraftTitle.trim()) {
                              void submitColumnInline(false);
                            } else {
                              setCreatingIn(null);
                            }
                          }}
                          className="rounded-lg bg-[#16261E] border border-[#10B981] p-2.5 space-y-2 shadow-lg"
                        >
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
                            placeholder="Type task title, press Enter..."
                            className="w-full bg-transparent text-xs text-white placeholder-[#5A7667] focus:outline-none"
                          />
                          <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-[#1F382B]">
                            <SelectDropdown
                              size="sm"
                              value={inlineDraftAssignee}
                              options={assigneeOptions.map((name) => ({ value: name, label: name }))}
                              onChange={(val) => {
                                setInlineDraftAssignee(val);
                                setTimeout(() => inlineInputRef.current?.focus(), 0);
                              }}
                              icon={<User className="w-3 h-3" />}
                              className="max-w-[135px]"
                              menuMinWidth={145}
                            />
                            <span className="text-[10px] text-[#6C8879] shrink-0">
                              Enter · Esc
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Task Cards */}
                      <div className="space-y-2">
                        {colTasks.map((task) => {
                          const doneSub = task.subtasks.filter((s) => s.done).length;
                          const isBeingDragged = drag?.active && drag.task.id === task.id;
                          const isSelected = inspectedId === task.id;

                          const openTaskMenu = (e: React.MouseEvent) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const nextPrio =
                              PRIORITY_ORDER[
                                (PRIORITY_ORDER.indexOf(task.priority) + 1) % PRIORITY_ORDER.length
                              ];
                            onOpenContextMenu({
                              x: e.clientX,
                              y: e.clientY,
                              title: task.title,
                              items: [
                                {
                                  id: 'details',
                                  label: 'Open Details',
                                  icon: <SlidersHorizontal className="w-3.5 h-3.5" />,
                                  onSelect: () => setInspectedId(task.id),
                                },
                                {
                                  id: 'priority',
                                  label: `Set Priority: ${nextPrio}`,
                                  icon: <Flag className="w-3.5 h-3.5" />,
                                  onSelect: () => void onSaveTask({ ...task, priority: nextPrio }),
                                },
                                {
                                  id: 'assign-me',
                                  label:
                                    task.assignee === currentUserName
                                      ? 'Assign to All'
                                      : `Assign to ${currentUserName}`,
                                  icon: <User className="w-3.5 h-3.5" />,
                                  onSelect: () =>
                                    void onSaveTask({
                                      ...task,
                                      assignee:
                                        task.assignee === currentUserName
                                          ? 'All'
                                          : currentUserName,
                                    }),
                                },
                                ...board.columns
                                  .filter((c) => c.id !== col.id)
                                  .map((c, idx) => ({
                                    id: `move-${c.id}`,
                                    label: `Move to ${c.title}`,
                                    dividerBefore: idx === 0,
                                    onSelect: () => void onSaveTask({ ...task, status: c.id }),
                                  })),
                                {
                                  id: 'delete-task',
                                  label: 'Delete Task',
                                  icon: <Trash2 className="w-3.5 h-3.5" />,
                                  danger: true,
                                  dividerBefore: true,
                                  onSelect: () => {
                                    if (inspectedId === task.id) setInspectedId(null);
                                    void onDeleteTask(task.id);
                                  },
                                },
                              ],
                            });
                          };

                          return (
                            <div
                              key={task.id}
                              onPointerDown={(e) => startCardDrag(e, task)}
                              onContextMenu={openTaskMenu}
                              className={`group relative overflow-hidden rounded-lg ht-card pl-3.5 pr-2.5 py-2.5 space-y-2 select-none cursor-grab active:cursor-grabbing ${
                                isSelected
                                  ? '!border-[#10B981] ring-1 ring-[#10B981]/30'
                                  : ''
                              } ${isBeingDragged ? 'opacity-25 border-dashed !border-[#10B981]' : ''}`}
                            >
                              {/* Crisp 3px left priority accent stripe */}
                              <button
                                type="button"
                                onClick={(e) => void cyclePriority(e, task)}
                                title={`Priority: ${task.priority} (click to cycle)`}
                                className={`absolute left-0 top-0 bottom-0 w-[3px] cursor-pointer hover:w-[4px] transition-all ${PRIORITY_STRIPE[task.priority]}`}
                              />

                              <div className="flex items-start justify-between gap-2">
                                <div className="flex items-start gap-1.5 min-w-0 flex-1">
                                  <GripVertical className="w-3 h-3 mt-0.5 shrink-0 text-[#3E584A] group-hover:text-[#7F9B8C]" />
                                  <div className="text-[12.5px] font-medium text-[#ECF7F1] leading-snug break-words min-w-0">
                                    <InlineEditableText
                                      value={task.title}
                                      onSave={(next) => onSaveTask({ ...task, title: next })}
                                    />
                                  </div>
                                </div>

                                <select aria-label={'Move ' + task.title} title="Move task" value=""
                                  className="w-5 text-xs text-emerald-200 bg-[#12231B]"
                                  onChange={e => {
                                    if (!e.target.value) return;
                                    const [boardId, status] = JSON.parse(e.target.value);
                                    void onSaveTask({ ...task, boardId, status });
                                  }}>
                                  <option value="">Move to…</option>
                                  {effectiveBoards.flatMap(b => b.columns.map(c => <option key={b.id+c.id} value={JSON.stringify([b.id,c.id])}>{b.name} · {c.title}</option>))}
                                </select>
                                <button
                                  onClick={() =>
                                    setInspectedId(isSelected ? null : task.id)
                                  }
                                  className="p-1 rounded text-[#607C6D] hover:text-white hover:bg-[#22382C] opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer shrink-0"
                                >
                                  <SlidersHorizontal className="w-3 h-3" />
                                </button>
                              </div>

                              <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#6D897A] pl-4">
                                <div className="flex items-center gap-2 min-w-0">
                                  <button
                                    type="button"
                                    onClick={(e) => void cyclePriority(e, task)}
                                    className={`uppercase font-mono text-[9.5px] tracking-wide cursor-pointer hover:underline ${PRIORITY_TEXT[task.priority]}`}
                                  >
                                    {task.priority}
                                  </button>
                                  {task.dueDate && (
                                    <span className="font-mono text-[#6E8A7B]">
                                      {task.dueDate.slice(5)}
                                    </span>
                                  )}
                                  {task.githubPrUrl && (
                                    <GitPullRequest className="w-3 h-3 text-emerald-400" />
                                  )}
                                  {task.subtasks.length > 0 && (
                                    <span className="font-mono">
                                      {doneSub}/{task.subtasks.length}
                                    </span>
                                  )}
                                  {task.trackedSeconds > 0 && (
                                    <span className="inline-flex items-center gap-0.5 font-mono text-[#6EE7B7]">
                                      <Clock className="w-2.5 h-2.5" />
                                      {formatDurationShort(task.trackedSeconds)}
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  <UserAvatar name={task.assignee} size="xs" />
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
          className="fixed pointer-events-none z-50 overflow-hidden rounded-lg bg-[#16271F] border border-[#10B981] pl-3.5 pr-3 py-2.5 shadow-2xl rotate-[1.5deg] opacity-95"
        >
          <div className={`absolute left-0 top-0 bottom-0 w-[3px] ${PRIORITY_STRIPE[drag.task.priority]}`} />
          <div className="text-xs font-medium text-white">{drag.task.title}</div>
          <div className={`text-[10px] font-mono uppercase mt-1 ${PRIORITY_TEXT[drag.task.priority]}`}>
            {drag.task.priority}
          </div>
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
                <SelectDropdown
                  value={inspectedTask.boardId || firstBoardId}
                  options={effectiveBoards.map((b) => ({ value: b.id, label: b.name }))}
                  onChange={(val) => {
                    const nextBoard = effectiveBoards.find((b) => b.id === val);
                    const nextCol = nextBoard?.columns[0]?.id ?? 'todo';
                    void onSaveTask({
                      ...inspectedTask,
                      boardId: val,
                      status: nextCol,
                    });
                  }}
                  className="w-full"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6C8879] mb-1">Column</label>
                <SelectDropdown
                  value={inspectedTask.status}
                  options={(inspectedBoard?.columns ?? DEFAULT_BOARD_COLUMNS).map((c) => ({
                    value: c.id,
                    label: c.title,
                    dotColor: c.color,
                  }))}
                  onChange={(val) => void onSaveTask({ ...inspectedTask, status: val })}
                  className="w-full"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6C8879] mb-1">Priority</label>
                <SelectDropdown
                  value={inspectedTask.priority}
                  options={[
                    { value: 'urgent', label: 'Urgent', dotColor: '#FB7185' },
                    { value: 'high', label: 'High', dotColor: '#FBBF24' },
                    { value: 'medium', label: 'Medium', dotColor: '#38BDF8' },
                    { value: 'low', label: 'Low', dotColor: '#71717A' },
                  ]}
                  onChange={(val) =>
                    void onSaveTask({
                      ...inspectedTask,
                      priority: val as StudioTask['priority'],
                    })
                  }
                  className="w-full"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#6C8879] mb-1">Assignee</label>
                <SelectDropdown
                  value={inspectedTask.assignee}
                  options={assigneeOptions.map((a) => ({ value: a, label: a }))}
                  onChange={(val) => void onSaveTask({ ...inspectedTask, assignee: val })}
                  icon={<User className="w-3 h-3" />}
                  className="w-full"
                />
              </div>
              <div className="col-span-2">
                <label className="block text-[11px] text-[#6C8879] mb-1">Due Date</label>
                <input
                  type="date"
                  value={inspectedTask.dueDate ?? ''}
                  onChange={(e) =>
                    onSaveTask({ ...inspectedTask, dueDate: e.target.value || null })
                  }
                  className="w-full h-8 rounded-lg ht-input px-2.5 text-xs text-white"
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
                className="w-full rounded-lg ht-input px-3 py-2 text-xs text-white placeholder-[#486355]"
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
                className="w-full h-8 rounded-lg ht-input px-3 text-xs font-mono text-white placeholder-[#486355]"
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
