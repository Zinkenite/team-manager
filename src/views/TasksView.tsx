import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { open as openDialog } from '@tauri-apps/plugin-dialog';
import {
  AlignLeft,
  ArrowDown,
  ArrowUp,
  BotOff,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  FileCode,
  Flag,
  Folder,
  FolderOpen,
  GripVertical,
  ImagePlus,
  LayoutGrid,
  Loader2,
  MessageSquare,
  Paperclip,
  Pencil,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type {
  ApprovedProject,
  BoardColumn,
  BugComment,
  StudioTask,
  TaskAttachment,
  TaskBoard,
  TaskFilePath,
  TeamMemberProfile,
} from '../types';
import { AutoGrowTextarea } from '../components/AutoGrowTextarea';
import { InlineEditableText } from '../components/InlineEditableText';
import { SelectDropdown } from '../components/SelectDropdown';
import { UserAvatar } from '../components/UserAvatar';
import { ImageLightbox } from '../components/ImageLightbox';
import { StudioAudio, StudioFile, StudioImage } from '../components/StudioImage';
import type { ContextMenuState } from '../components/ContextMenu';
import { DEFAULT_BOARD_COLUMNS } from '../lib/supabase';
import { formatDurationShort, formatShortDateTime } from '../lib/format';
import { api, isTauriRuntime } from '../lib/tauri';
import {
  extractImageFromClipboard,
  isAudioFile,
  isBlendFile,
  isImageFile,
  uploadStudioAudio,
  uploadStudioFile,
  uploadStudioImage,
} from '../lib/media';

interface TasksViewProps {
  focusItem?: string | null;

  boards: TaskBoard[];
  tasks: StudioTask[];
  projects: ApprovedProject[];
  roster: TeamMemberProfile[];
  currentUserId?: string | null;
  currentUserName: string;
  isOwner?: boolean;
  teamId: string | null;
  unreadTaskIds?: Set<string>;
  onMarkTaskRead?: (taskId: string) => void;
  onSelectedTaskChange?: (taskId: string | null) => void;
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
  currentUserId,
  currentUserName,
  isOwner,
  teamId,
  unreadTaskIds,
  onMarkTaskRead,
  onSelectedTaskChange,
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

  // Task Detail Modal state
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [subtaskDraft, setSubtaskDraft] = useState('');
  const [titleDraft, setTitleDraft] = useState('');
  const [descDraft, setDescDraft] = useState('');
  const [confirmDeleteTask, setConfirmDeleteTask] = useState(false);
  const [uploadingTaskMedia, setUploadingTaskMedia] = useState(false);
  const [dragOverTaskModal, setDragOverTaskModal] = useState(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [copiedPathId, setCopiedPathId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ src: string; caption?: string } | null>(null);
  const taskFileInputRef = useRef<HTMLInputElement>(null);

  // Task comments state
  const [taskCommentText, setTaskCommentText] = useState('');
  const [pendingCommentImg, setPendingCommentImg] = useState<string | null>(null);
  const [uploadingCommentImg, setUploadingCommentImg] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editCommentDraft, setEditCommentDraft] = useState('');
  const [confirmDeleteCommentId, setConfirmDeleteCommentId] = useState<string | null>(null);
  const taskDiscussionScrollRef = useRef<HTMLDivElement>(null);
  const taskDiscussionContentRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const programmaticScrollRef = useRef(false);

  useEffect(() => { if (focusItem) setInspectedId(focusItem); }, [focusItem]);
  const [moveTarget, setMoveTarget] = useState('');
  const inspectedTask = tasks.find((t) => t.id === inspectedId) ?? null;
  const inspectedTaskId = inspectedTask?.id ?? null;
  const taskDiscussion = (inspectedTask?.comments ?? []).filter((c) => !c.isAttachment);
  const lastTaskCommentId = taskDiscussion[taskDiscussion.length - 1]?.id ?? null;

  const scrollTaskDiscussionToBottom = useCallback(() => {
    const el = taskDiscussionScrollRef.current;
    if (!el) return;
    programmaticScrollRef.current = true;
    el.scrollTop = el.scrollHeight;
    requestAnimationFrame(() => {
      const curr = taskDiscussionScrollRef.current;
      if (curr) {
        curr.scrollTop = curr.scrollHeight;
      }
      programmaticScrollRef.current = false;
    });
  }, []);

  useEffect(() => {
    onSelectedTaskChange?.(inspectedTaskId);
    if (inspectedTaskId && unreadTaskIds?.has(inspectedTaskId)) {
      onMarkTaskRead?.(inspectedTaskId);
    }
    return () => {
      onSelectedTaskChange?.(null);
    };
  }, [inspectedTaskId, unreadTaskIds, onMarkTaskRead, onSelectedTaskChange]);

  useEffect(() => {
    setTitleDraft(inspectedTask?.title ?? '');
    setDescDraft(inspectedTask?.description ?? '');
    setSubtaskDraft('');
    setConfirmDeleteTask(false);
    setAttachmentError(null);
    setTaskCommentText('');
    setPendingCommentImg(null);
    setEditingCommentId(null);
    setEditCommentDraft('');
    setConfirmDeleteCommentId(null);
  }, [inspectedTask?.id]);

  useLayoutEffect(() => {
    if (!inspectedTaskId) return;
    stickToBottomRef.current = true;
    scrollTaskDiscussionToBottom();
  }, [inspectedTaskId, taskDiscussion.length, lastTaskCommentId, scrollTaskDiscussionToBottom]);

  useEffect(() => {
    if (!inspectedTaskId) return;
    const scrollEl = taskDiscussionScrollRef.current;
    const contentEl = taskDiscussionContentRef.current;
    if (!scrollEl) return;

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (stickToBottomRef.current) {
              scrollTaskDiscussionToBottom();
            }
          })
        : null;

    if (observer) {
      if (contentEl) observer.observe(contentEl);
      observer.observe(scrollEl);
    }

    const onMediaLoad = () => {
      if (stickToBottomRef.current) {
        scrollTaskDiscussionToBottom();
      }
    };
    scrollEl.addEventListener('load', onMediaLoad, true);

    return () => {
      observer?.disconnect();
      scrollEl.removeEventListener('load', onMediaLoad, true);
    };
  }, [inspectedTaskId, scrollTaskDiscussionToBottom]);

  // Keep draft inputs in sync if updated externally while user isn't actively editing them
  useEffect(() => {
    if (inspectedTask) {
      setTitleDraft((prev) => (document.activeElement?.getAttribute('data-task-field') === 'title' ? prev : inspectedTask.title));
      setDescDraft((prev) => (document.activeElement?.getAttribute('data-task-field') === 'desc' ? prev : inspectedTask.description));
    }
  }, [inspectedTask?.title, inspectedTask?.description]);

  useEffect(() => {
    if (!inspectedId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !lightbox) setInspectedId(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inspectedId, lightbox]);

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
      } else if (current && !current.active) {
        setInspectedId(current.task.id);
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
      attachments: [],
      filePaths: [],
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

  const attachFilesToTask = async (files: File[]) => {
    if (!inspectedTask || files.length === 0 || uploadingTaskMedia) return;
    const valid = files.filter((f) => isImageFile(f) || isAudioFile(f) || isBlendFile(f));
    if (valid.length === 0) return;
    setUploadingTaskMedia(true);
    setAttachmentError(null);
    try {
      const uploaded: TaskAttachment[] = [];
      for (const file of valid) {
        if (isAudioFile(file)) {
          const src = await uploadStudioAudio(file, teamId, 'tasks');
          uploaded.push({
            id: crypto.randomUUID(),
            kind: 'audio',
            name: file.name || 'Audio clip',
            src,
            createdAt: new Date().toISOString(),
          });
        } else if (isBlendFile(file)) {
          const src = await uploadStudioFile(file, teamId, 'tasks');
          uploaded.push({
            id: crypto.randomUUID(),
            kind: 'file',
            name: file.name || 'scene.blend',
            src,
            createdAt: new Date().toISOString(),
          });
        } else {
          const src = await uploadStudioImage(file, teamId, 'tasks');
          uploaded.push({
            id: crypto.randomUUID(),
            kind: 'image',
            name: file.name || 'Screenshot',
            src,
            createdAt: new Date().toISOString(),
          });
        }
      }
      if (uploaded.length > 0) {
        await onSaveTask({
          ...inspectedTask,
          attachments: [...(inspectedTask.attachments ?? []), ...uploaded],
        });
      }
    } catch (err) {
      setAttachmentError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploadingTaskMedia(false);
    }
  };

  const attachFilesRef = useRef(attachFilesToTask);
  attachFilesRef.current = attachFilesToTask;

  useEffect(() => {
    if (!inspectedId) return;
    const onWindowPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-task-comment-composer="true"]')) return;
      const items = e.clipboardData?.items;
      const files: File[] = [];
      if (items) {
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (item.type.startsWith('image/') || item.type.startsWith('audio/')) {
            const f = item.getAsFile();
            if (f) files.push(f);
          }
        }
      }
      if (files.length > 0) {
        e.preventDefault();
        void attachFilesRef.current(files);
      }
    };
    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, [inspectedId]);

  const removeTaskAttachment = async (attachmentId: string) => {
    if (!inspectedTask) return;
    await onSaveTask({
      ...inspectedTask,
      attachments: (inspectedTask.attachments ?? []).filter((a) => a.id !== attachmentId),
    });
  };

  const basenameOf = (rawPath: string) => {
    const parts = rawPath.split(/[\\/]+/).filter(Boolean);
    return parts[parts.length - 1] ?? rawPath;
  };

  const addFilePaths = async (entries: Array<{ path: string; kind: 'file' | 'folder'; label?: string }>) => {
    if (!inspectedTask || entries.length === 0) return;
    const existing = inspectedTask.filePaths ?? [];
    const additions: TaskFilePath[] = [];
    for (const entry of entries) {
      const cleanPath = entry.path.trim();
      if (!cleanPath) continue;
      const cleanLabel = (entry.label ?? '').trim() || basenameOf(cleanPath);
      additions.push({
        id: crypto.randomUUID(),
        path: cleanPath,
        kind: entry.kind,
        label: cleanLabel,
        notes: '',
      });
    }
    if (additions.length === 0) return;
    await onSaveTask({
      ...inspectedTask,
      filePaths: [...existing, ...additions],
    });
  };

  const pickNativePaths = async (kind: 'file' | 'folder') => {
    if (!isTauriRuntime() || !inspectedTask) return;
    const picked = await openDialog({
      multiple: true,
      directory: kind === 'folder',
      title: kind === 'folder' ? 'Link Folder(s) to Task' : 'Link File(s) to Task',
    });
    if (!picked) return;
    const list = Array.isArray(picked) ? picked : [picked];
    await addFilePaths(list.map((p) => ({ path: p, kind })));
  };

  const updateTaskFilePath = async (id: string, patch: Partial<TaskFilePath>) => {
    if (!inspectedTask) return;
    await onSaveTask({
      ...inspectedTask,
      filePaths: (inspectedTask.filePaths ?? []).map((fp) =>
        fp.id === id ? { ...fp, ...patch } : fp
      ),
    });
  };

  const removeTaskFilePath = async (id: string) => {
    if (!inspectedTask) return;
    await onSaveTask({
      ...inspectedTask,
      filePaths: (inspectedTask.filePaths ?? []).filter((fp) => fp.id !== id),
    });
  };

  const handleAddTaskComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectedTask || (!taskCommentText.trim() && !pendingCommentImg)) return;
    const body = taskCommentText.trim();
    const imageUrl = pendingCommentImg ?? undefined;
    setTaskCommentText('');
    setPendingCommentImg(null);
    const nextComment: BugComment = {
      id: crypto.randomUUID(),
      authorId: currentUserId ?? undefined,
      author: currentUserName,
      body,
      imageUrl,
      isAttachment: false,
      createdAt: new Date().toISOString(),
    };
    await onSaveTask({
      ...inspectedTask,
      comments: [...(inspectedTask.comments ?? []), nextComment],
    });
  };

  const handleSaveTaskCommentEdit = async (commentId: string) => {
    if (!inspectedTask) return;
    const trimmed = editCommentDraft.trim();
    if (!trimmed) {
      setEditingCommentId(null);
      return;
    }
    const editedAt = new Date().toISOString();
    setEditingCommentId(null);
    await onSaveTask({
      ...inspectedTask,
      comments: (inspectedTask.comments ?? []).map((c) =>
        c.id === commentId ? { ...c, body: trimmed, editedAt } : c
      ),
    });
  };

  const handleDeleteTaskComment = async (commentId: string) => {
    if (!inspectedTask) return;
    setConfirmDeleteCommentId(null);
    await onSaveTask({
      ...inspectedTask,
      comments: (inspectedTask.comments ?? []).filter((c) => c.id !== commentId),
    });
  };

  const handlePasteInTaskComment = async (e: React.ClipboardEvent) => {
    const file = extractImageFromClipboard(e);
    if (!file || uploadingCommentImg) return;
    e.preventDefault();
    setUploadingCommentImg(true);
    try {
      const url = await uploadStudioImage(file, teamId, 'tasks');
      setPendingCommentImg(url);
    } finally {
      setUploadingCommentImg(false);
    }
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
                            const next = e.relatedTarget as HTMLElement | null;
                            if (
                              next &&
                              (e.currentTarget.contains(next) ||
                                next.closest('[data-ht-select-menu="true"]'))
                            ) {
                              return;
                            }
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
                                  id: 'ai-ignore',
                                  label: task.aiIgnore ? 'Allow for AI' : 'Ignore for AI',
                                  icon: <BotOff className="w-3.5 h-3.5" />,
                                  dividerBefore: true,
                                  onSelect: () =>
                                    void onSaveTask({ ...task, aiIgnore: !task.aiIgnore }),
                                },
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
                              className={`group relative overflow-hidden rounded-lg ht-card pl-3.5 pr-3 py-2.5 space-y-2 select-none cursor-pointer active:cursor-grabbing ${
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

                              <div className="flex items-start gap-1.5 min-w-0">
                                <GripVertical className="w-3 h-3 mt-0.5 shrink-0 text-[#3E584A] group-hover:text-[#7F9B8C]" />
                                <div className="text-[12.5px] font-medium text-[#ECF7F1] leading-snug break-words min-w-0">
                                  {task.title}
                                </div>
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
                                  {task.description.trim().length > 0 && (
                                    <span title="Has description">
                                      <AlignLeft className="w-3 h-3 text-[#6E8A7B]" />
                                    </span>
                                  )}
                                  {(task.attachments?.length ?? 0) > 0 && (
                                    <span
                                      title={`${task.attachments!.length} attachment(s)`}
                                      className="inline-flex items-center gap-0.5 font-mono text-[#80CFA9]"
                                    >
                                      <Paperclip className="w-2.5 h-2.5" />
                                      {task.attachments!.length}
                                    </span>
                                  )}
                                  {(task.filePaths?.length ?? 0) > 0 && (
                                    <span
                                      title={`${task.filePaths!.length} linked file/folder path(s)`}
                                      className="inline-flex items-center gap-0.5 font-mono text-sky-300"
                                    >
                                      <Folder className="w-2.5 h-2.5" />
                                      {task.filePaths!.length}
                                    </span>
                                  )}
                                  {(() => {
                                    const commentCount = (task.comments ?? []).filter((c) => !c.isAttachment).length;
                                    const isUnreadComments = Boolean(unreadTaskIds?.has(task.id));
                                    if (commentCount === 0 && !isUnreadComments) return null;
                                    return (
                                      <span
                                        title={isUnreadComments ? 'Unread comments' : `${commentCount} comment(s)`}
                                        className={`inline-flex items-center gap-0.5 font-mono ${
                                          isUnreadComments ? 'text-rose-400 font-semibold' : 'text-[#6E8A7B]'
                                        }`}
                                      >
                                        <MessageSquare className={`w-2.5 h-2.5 ${isUnreadComments ? 'text-rose-400' : ''}`} />
                                        {commentCount}
                                      </span>
                                    );
                                  })()}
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
                                  {task.aiIgnore && (
                                    <span title="Ignored by AI" className="text-amber-300">
                                      <BotOff className="w-3 h-3" />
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

      {/* Redesigned 2-Pane Task Details & Discussion Modal */}
      {inspectedTask &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            onClick={() => setInspectedId(null)}
            className="fixed inset-0 z-[140] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              onDragOver={(e) => {
                if (e.dataTransfer.types.includes('Files')) {
                  e.preventDefault();
                  setDragOverTaskModal(true);
                }
              }}
              onDragLeave={() => setDragOverTaskModal(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOverTaskModal(false);
                void attachFilesToTask(Array.from(e.dataTransfer.files));
              }}
              className={`w-full max-w-[1120px] h-[86vh] flex flex-col rounded-xl bg-[#0C130F] border shadow-[0_28px_80px_rgba(0,0,0,0.85)] overflow-hidden pixel-surface transition-colors ${
                dragOverTaskModal ? 'border-[#10B981] ring-2 ring-[#10B981]/35' : 'border-[#243E30]'
              }`}
            >
              <input
                ref={taskFileInputRef}
                type="file"
                accept="image/*,audio/*,.blend"
                multiple
                className="hidden"
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  if (picked.length > 0) void attachFilesToTask(picked);
                }}
              />

              {/* Top Bar */}
              <div className="px-5 py-3 border-b border-[#1A2D23] bg-[#080E0B] flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 text-xs text-[#7F9B8C] min-w-0 flex-wrap">
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${PRIORITY_STRIPE[inspectedTask.priority]}`}
                    title={`Priority: ${inspectedTask.priority}`}
                  />
                  <span className="font-semibold text-[#A7C4B5] truncate max-w-[180px]">
                    {inspectedBoard?.name ?? 'Board'}
                  </span>
                  <span className="text-[#3E584A]">/</span>
                  {(() => {
                    const col = (inspectedBoard?.columns ?? DEFAULT_BOARD_COLUMNS).find(
                      (c) => c.id === inspectedTask.status
                    );
                    return (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-[#122018] border border-[#223B2E] text-[11px] font-medium text-[#D6EAE0]">
                        {col && (
                          <span
                            className="w-1.5 h-1.5 rounded-full shrink-0"
                            style={{ backgroundColor: col.color }}
                          />
                        )}
                        <span>{col?.title ?? inspectedTask.status}</span>
                      </span>
                    );
                  })()}
                  <span className="hidden sm:inline text-[11px] text-[#557162] font-mono">
                    Created {formatShortDateTime(inspectedTask.createdAt)}
                  </span>
                  {inspectedTask.trackedSeconds > 0 && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#11251B] border border-[#214B36] font-mono text-[10.5px] text-[#6EE7B7]">
                      <Clock className="w-3 h-3" />
                      {formatDurationShort(inspectedTask.trackedSeconds)}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void onSaveTask({ ...inspectedTask, aiIgnore: !inspectedTask.aiIgnore })
                    }
                    title="When enabled, AI tools (MCP) will ignore this task"
                    className={`h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      inspectedTask.aiIgnore
                        ? 'bg-amber-500/15 border-amber-500/35 text-amber-200 hover:bg-amber-500/20'
                        : 'bg-[#14201A] border-[#243B2F] text-[#7D998A] hover:text-[#D5EAE0]'
                    }`}
                  >
                    <BotOff className="w-3.5 h-3.5" />
                    <span>{inspectedTask.aiIgnore ? 'AI Ignored' : 'AI Ignore'}</span>
                  </button>

                  {confirmDeleteTask ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={async () => {
                          const id = inspectedTask.id;
                          setConfirmDeleteTask(false);
                          setInspectedId(null);
                          await onDeleteTask(id);
                        }}
                        className="h-7 px-2.5 rounded-md bg-rose-600 hover:bg-rose-500 text-[11px] font-semibold text-white cursor-pointer"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteTask(false)}
                        className="h-7 px-2.5 rounded-md bg-[#18271F] hover:bg-[#22382C] text-[11px] text-[#CEE1D7] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteTask(true)}
                      className="h-7 px-2.5 rounded-md border border-rose-500/20 bg-rose-500/5 hover:bg-rose-500/15 text-[11px] font-medium text-rose-300 inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      title="Delete task"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Delete</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setInspectedId(null)}
                    className="h-7 w-7 rounded-md text-[#779384] hover:text-white hover:bg-[#1B2D24] inline-flex items-center justify-center cursor-pointer"
                    title="Close (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* 2-Pane Split: Structured Details Left + Live Discussion Right */}
              <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
                {/* Left Pane: Task Definition & Resources */}
                <div className="flex-[1.35] min-w-0 min-h-0 overflow-y-auto p-5 sm:p-6 space-y-4">
                  {/* Large Editable Title */}
                  <input
                    data-task-field="title"
                    type="text"
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={() => {
                      const clean = titleDraft.trim();
                      if (clean && clean !== inspectedTask.title) {
                        void onSaveTask({ ...inspectedTask, title: clean });
                      } else if (!clean) {
                        setTitleDraft(inspectedTask.title);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.currentTarget.blur();
                      }
                    }}
                    className="w-full bg-transparent text-xl font-semibold text-white rounded-lg px-2.5 py-1.5 -mx-2.5 border border-transparent hover:border-[#21382B] focus:border-[#10B981]/60 focus:bg-[#080E0B] focus:outline-none transition-colors"
                    placeholder="Task title..."
                  />

                  {/* Compact Horizontal Properties Bar */}
                  <div className="rounded-xl bg-[#0A120E] border border-[#1B2E24] p-3 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-5 gap-2.5">
                    <div>
                      <label className="block text-[10px] uppercase tracking-wider text-[#5E7B6C] mb-1">
                        Board
                      </label>
                      <SelectDropdown
                        size="sm"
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
                      <label className="block text-[10px] uppercase tracking-wider text-[#5E7B6C] mb-1">
                        Column
                      </label>
                      <SelectDropdown
                        size="sm"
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
                      <label className="block text-[10px] uppercase tracking-wider text-[#5E7B6C] mb-1">
                        Priority
                      </label>
                      <SelectDropdown
                        size="sm"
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
                      <label className="block text-[10px] uppercase tracking-wider text-[#5E7B6C] mb-1">
                        Assignee
                      </label>
                      <SelectDropdown
                        size="sm"
                        value={inspectedTask.assignee}
                        options={assigneeOptions.map((a) => ({ value: a, label: a }))}
                        onChange={(val) => void onSaveTask({ ...inspectedTask, assignee: val })}
                        icon={<UserAvatar name={inspectedTask.assignee} size="xs" />}
                        className="w-full"
                      />
                    </div>

                    <div className="col-span-2 sm:col-span-1">
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[10px] uppercase tracking-wider text-[#5E7B6C]">
                          Due Date
                        </label>
                        {inspectedTask.dueDate && (
                          <button
                            type="button"
                            onClick={() => void onSaveTask({ ...inspectedTask, dueDate: null })}
                            className="text-[10px] text-[#6E8A7B] hover:text-white cursor-pointer"
                          >
                            Clear
                          </button>
                        )}
                      </div>
                      <input
                        type="date"
                        value={inspectedTask.dueDate ?? ''}
                        onChange={(e) =>
                          void onSaveTask({ ...inspectedTask, dueDate: e.target.value || null })
                        }
                        className="w-full h-7 rounded-md ht-input px-2 text-[11px] text-white"
                      />
                    </div>
                  </div>

                  {/* Description Card */}
                  <div className="rounded-xl bg-[#0A120E] border border-[#1B2E24] p-3.5 space-y-2">
                    <label className="block text-[11px] uppercase tracking-wider text-[#617D6E]">
                      Description
                    </label>
                    <textarea
                      data-task-field="desc"
                      rows={4}
                      value={descDraft}
                      onChange={(e) => setDescDraft(e.target.value)}
                      onBlur={() => {
                        if (descDraft !== inspectedTask.description) {
                          void onSaveTask({ ...inspectedTask, description: descDraft });
                        }
                      }}
                      placeholder="Describe the goal, acceptance criteria, technical notes..."
                      className="w-full rounded-lg ht-input px-3 py-2 text-xs text-[#DCECE3] placeholder-[#486355] leading-relaxed"
                    />
                  </div>

                  {/* Subtasks Card */}
                  {(() => {
                    const doneCount = inspectedTask.subtasks.filter((s) => s.done).length;
                    const totalCount = inspectedTask.subtasks.length;
                    const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
                    return (
                      <div className="rounded-xl bg-[#0A120E] border border-[#1B2E24] p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between">
                          <label className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[#617D6E]">
                            <CheckSquare className="w-3.5 h-3.5 text-[#34D399]" />
                            Subtasks ({doneCount}/{totalCount})
                          </label>
                          {totalCount > 0 && (
                            <span className="text-[10.5px] font-mono text-[#6EE7B7]">{pct}%</span>
                          )}
                        </div>
                        {totalCount > 0 && (
                          <div className="h-1.5 w-full rounded-full bg-[#070D0A] overflow-hidden border border-[#1A2E23]">
                            <div
                              className="h-full bg-[#10B981] transition-all duration-200"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        )}
                        {totalCount > 0 && (
                          <div className="space-y-1">
                            {inspectedTask.subtasks.map((st) => (
                              <div
                                key={st.id}
                                className="group flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-[#132019] text-xs"
                              >
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onSaveTask({
                                      ...inspectedTask,
                                      subtasks: inspectedTask.subtasks.map((x) =>
                                        x.id === st.id ? { ...x, done: !x.done } : x
                                      ),
                                    })
                                  }
                                  title={st.done ? 'Mark incomplete' : 'Mark complete'}
                                  className="cursor-pointer shrink-0 p-0.5"
                                >
                                  {st.done ? (
                                    <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />
                                  ) : (
                                    <Square className="w-3.5 h-3.5 text-[#5A7667] hover:text-[#96B8A6]" />
                                  )}
                                </button>
                                <input
                                  key={`${st.id}-${st.title}`}
                                  type="text"
                                  defaultValue={st.title}
                                  onBlur={(e) => {
                                    const next = e.target.value.trim();
                                    if (!next) {
                                      e.currentTarget.value = st.title;
                                      return;
                                    }
                                    if (next !== st.title) {
                                      void onSaveTask({
                                        ...inspectedTask,
                                        subtasks: inspectedTask.subtasks.map((x) =>
                                          x.id === st.id ? { ...x, title: next } : x
                                        ),
                                      });
                                    }
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.currentTarget.blur();
                                    } else if (e.key === 'Escape') {
                                      e.currentTarget.value = st.title;
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  className={`flex-1 min-w-0 bg-transparent rounded px-1.5 py-0.5 text-xs border border-transparent hover:border-[#243E30] focus:border-[#10B981]/50 focus:bg-[#070D0A] focus:outline-none ${
                                    st.done ? 'line-through text-[#5A7667]' : 'text-[#D2E6DC]'
                                  }`}
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onSaveTask({
                                      ...inspectedTask,
                                      subtasks: inspectedTask.subtasks.filter((x) => x.id !== st.id),
                                    })
                                  }
                                  title="Delete subtask"
                                  className="opacity-0 group-hover:opacity-100 text-[#5A7667] hover:text-rose-400 cursor-pointer p-1 shrink-0"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="flex gap-2">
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
                            placeholder="Add a subtask checklist item and press Enter..."
                            className="flex-1 h-8 rounded-lg ht-input px-3 text-xs text-white placeholder-[#486355]"
                          />
                          <button
                            type="button"
                            onClick={() => void handleAddSubtask()}
                            disabled={!subtaskDraft.trim()}
                            className="h-8 px-3 rounded-lg bg-[#1A2E24] hover:bg-[#234031] disabled:opacity-40 text-xs font-medium text-[#D8EDE2] cursor-pointer"
                          >
                            Add
                          </button>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Linked Files & Folders Card */}
                  {(() => {
                    const linkedPaths = inspectedTask.filePaths ?? [];
                    return (
                      <div className="rounded-xl bg-[#0A120E] border border-[#1B2E24] p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[#617D6E]">
                            <FolderOpen className="w-3.5 h-3.5 text-sky-300" />
                            Linked Files &amp; Folders ({linkedPaths.length})
                          </span>
                          {isTauriRuntime() && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => void pickNativePaths('file')}
                                className="h-7 px-2.5 rounded-md bg-[#14231B] hover:bg-[#1B3126] border border-[rgba(110,231,183,0.18)] text-[11px] text-[#A7F3D0] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                                File
                              </button>
                              <button
                                type="button"
                                onClick={() => void pickNativePaths('folder')}
                                className="h-7 px-2.5 rounded-md bg-[#14231B] hover:bg-[#1B3126] border border-[rgba(110,231,183,0.18)] text-[11px] text-sky-200 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                                Folder
                              </button>
                            </div>
                          )}
                        </div>

                        {linkedPaths.length === 0 ? (
                          <div className="rounded-lg border border-dashed border-[rgba(110,231,183,0.1)] bg-[#080E0B] px-3 py-2 text-[11px] text-[#557062] text-center select-none">
                            Link local files or folders so teammates and AI tools have direct project context.
                          </div>
                        ) : (
                          <div className="space-y-2">
                            {linkedPaths.map((fp) => {
                              const openTarget =
                                fp.kind === 'folder'
                                  ? fp.path
                                  : fp.path.replace(/[\\/][^\\/]+$/, '') || fp.path;
                              return (
                                <div
                                  key={fp.id}
                                  className="rounded-lg bg-[#080F0C] border border-[#1E3328] p-2.5 space-y-1.5"
                                >
                                  <div className="flex items-center gap-2">
                                    {fp.kind === 'folder' ? (
                                      <Folder className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                                    ) : (
                                      <FileCode className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                                    )}
                                    <input
                                      key={fp.id + '-label-' + fp.label}
                                      type="text"
                                      defaultValue={fp.label}
                                      onBlur={(e) => {
                                        const next = e.target.value.trim();
                                        if (next && next !== fp.label) {
                                          void updateTaskFilePath(fp.id, { label: next });
                                        }
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') e.currentTarget.blur();
                                      }}
                                      placeholder="Name / label for this file or folder..."
                                      className="flex-1 min-w-0 bg-transparent text-xs font-medium text-white rounded px-1.5 py-0.5 border border-transparent hover:border-[#243E30] focus:border-[#10B981]/50 focus:bg-[#070D0A] focus:outline-none"
                                    />
                                    <button
                                      type="button"
                                      title="Copy path"
                                      onClick={() => {
                                        void navigator.clipboard.writeText(fp.path);
                                        setCopiedPathId(fp.id);
                                        setTimeout(() => {
                                          setCopiedPathId((curr) => (curr === fp.id ? null : curr));
                                        }, 1500);
                                      }}
                                      className="p-1 rounded text-[#6E8A7B] hover:text-[#A7F3D0] hover:bg-[#14251C] cursor-pointer"
                                    >
                                      {copiedPathId === fp.id ? (
                                        <Check className="w-3.5 h-3.5 text-[#34D399]" />
                                      ) : (
                                        <Copy className="w-3.5 h-3.5" />
                                      )}
                                    </button>
                                    {isTauriRuntime() && (
                                      <button
                                        type="button"
                                        title="Open in Explorer"
                                        onClick={() => void api.openFolderInExplorer(openTarget)}
                                        className="p-1 rounded text-[#6E8A7B] hover:text-sky-300 hover:bg-[#14251C] cursor-pointer"
                                      >
                                        <FolderOpen className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      title="Remove linked path"
                                      onClick={() => void removeTaskFilePath(fp.id)}
                                      className="p-1 rounded text-[#678374] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>

                                  <div className="text-[11px] font-mono text-[#7C9A8A] break-all pl-5 select-text">
                                    {fp.path}
                                  </div>

                                  <div className="pl-5">
                                    <input
                                      key={fp.id + '-notes-' + (fp.notes ?? '')}
                                      type="text"
                                      defaultValue={fp.notes ?? ''}
                                      onBlur={(e) => {
                                        const next = e.target.value.trim();
                                        if (next !== (fp.notes ?? '')) {
                                          void updateTaskFilePath(fp.id, { notes: next });
                                        }
                                      }}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Enter') e.currentTarget.blur();
                                      }}
                                      placeholder="Describe what this file/folder is or how it relates to the task..."
                                      className="w-full bg-[#070D0A] border border-[#192D23] focus:border-[#10B981]/50 rounded px-2 py-1 text-[11px] text-[#CBE2D6] placeholder-[#486355] focus:outline-none"
                                    />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })()}

                  {/* Task Attachments Card */}
                  {(() => {
                    const taskAtts = inspectedTask.attachments ?? [];
                    const imgAtts = taskAtts.filter((a) => a.kind === 'image');
                    const audioAtts = taskAtts.filter((a) => a.kind === 'audio');
                    const fileAtts = taskAtts.filter((a) => a.kind === 'file');
                    return (
                      <div className="rounded-xl bg-[#0A120E] border border-[#1B2E24] p-3.5 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-[#617D6E]">
                            <Paperclip className="w-3.5 h-3.5 text-[#34D399]" />
                            Attachments ({taskAtts.length})
                          </span>
                          <button
                            type="button"
                            disabled={uploadingTaskMedia}
                            onClick={() => taskFileInputRef.current?.click()}
                            className="h-7 px-2.5 rounded-md bg-[#14231B] hover:bg-[#1B3126] border border-[rgba(110,231,183,0.18)] text-[11px] text-[#A7F3D0] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            {uploadingTaskMedia ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <ImagePlus className="w-3.5 h-3.5" />
                            )}
                            <span>{uploadingTaskMedia ? 'Uploading...' : 'Attach File'}</span>
                          </button>
                        </div>

                        {attachmentError && (
                          <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-[11px] text-rose-200">
                            {attachmentError}
                          </div>
                        )}

                        {taskAtts.length === 0 ? (
                          <div className="rounded-lg border border-dashed border-[rgba(110,231,183,0.14)] bg-[#080E0B] px-3 py-2.5 text-[11px] text-[#5D796A] text-center select-none">
                            Press <span className="font-mono text-[#A7F3D0]">Ctrl+V</span> anywhere in this dialog to paste a screenshot, or drag and drop files here.
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            {imgAtts.length > 0 && (
                              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                                {imgAtts.map((att) => (
                                  <div
                                    key={att.id}
                                    onClick={() =>
                                      setLightbox({
                                        src: att.src,
                                        caption: `${att.name} · ${formatShortDateTime(att.createdAt)}`,
                                      })
                                    }
                                    className="group relative rounded-lg overflow-hidden border border-[rgba(110,231,183,0.14)] bg-[#080E0B] aspect-video cursor-pointer"
                                  >
                                    <StudioImage
                                      src={att.src}
                                      alt={att.name || 'Task attachment'}
                                      className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-150"
                                    />
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void removeTaskAttachment(att.id);
                                      }}
                                      className="opacity-0 group-hover:opacity-100 transition-opacity absolute top-1.5 right-1.5 w-6 h-6 rounded-md bg-black/75 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer"
                                      title="Remove attachment"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}

                            {audioAtts.length > 0 && (
                              <div className="space-y-2">
                                {audioAtts.map((att) => (
                                  <div key={att.id} className="flex items-start gap-2">
                                    <div className="flex-1 min-w-0">
                                      <StudioAudio src={att.src} name={att.name} />
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => void removeTaskAttachment(att.id)}
                                      className="mt-1 p-1.5 rounded-md text-[#678374] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                                      title="Remove audio attachment"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}

                            {fileAtts.length > 0 && (
                              <div className="space-y-2">
                                {fileAtts.map((att) => (
                                  <div key={att.id} className="flex items-start gap-2">
                                    <div className="flex-1 min-w-0">
                                      <StudioFile src={att.src} name={att.name} />
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => void removeTaskAttachment(att.id)}
                                      className="mt-1 p-1.5 rounded-md text-[#678374] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                                      title="Remove file attachment"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* Right Pane: Dedicated Live Task Discussion */}
                <div className="w-full lg:w-[390px] xl:w-[420px] shrink-0 border-t lg:border-t-0 lg:border-l border-[#1C3025] bg-[#0A110E] flex flex-col min-h-[260px] lg:min-h-0">
                  <div className="px-4 py-3 border-b border-[#182920] flex items-center justify-between shrink-0">
                    <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#D6EAE0]">
                      <MessageSquare className="w-3.5 h-3.5 text-[#34D399]" />
                      Discussion ({taskDiscussion.length})
                    </span>
                    <span className="text-[10.5px] font-mono text-[#5B7869]">
                      Live synced
                    </span>
                  </div>

                  <div
                    ref={taskDiscussionScrollRef}
                    onScroll={(e) => {
                      if (programmaticScrollRef.current) return;
                      const el = e.currentTarget;
                      stickToBottomRef.current =
                        el.scrollHeight - el.scrollTop - el.clientHeight <= 48;
                    }}
                    className="flex-1 min-h-0 overflow-y-auto px-4 py-3"
                  >
                    {taskDiscussion.length === 0 ? (
                      <div className="h-full min-h-[120px] flex flex-col items-center justify-center text-center text-[11.5px] text-[#557062] px-4">
                        <MessageSquare className="w-5 h-5 text-[#2C4638] mb-2" />
                        No comments yet. Start a thread or paste a screenshot below.
                      </div>
                    ) : (
                      <div ref={taskDiscussionContentRef} className="space-y-2.5">
                        {taskDiscussion.map((c) => {
                          const isOwnComment = Boolean(
                            (c.authorId && currentUserId && c.authorId === currentUserId) ||
                              c.author.trim().toLowerCase() === currentUserName.trim().toLowerCase()
                          );
                          const canEdit = isOwnComment;
                          const canDelete = isOwnComment || Boolean(isOwner);
                          const isEditing = editingCommentId === c.id;
                          return (
                            <div
                              key={c.id}
                              className="group rounded-lg bg-[#101A15] border border-[rgba(110,231,183,0.08)] px-3 py-2 text-xs"
                            >
                              <div className="flex items-center justify-between gap-2 text-[11px] text-[#6F8B7C]">
                                <span className="inline-flex items-center gap-1.5 font-medium text-[#CFE2D8]">
                                  <UserAvatar name={c.author} size="xs" />
                                  {c.author}
                                </span>
                                <div className="flex items-center gap-2">
                                  {(canEdit || canDelete) && !isEditing && (
                                    <div className="opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1">
                                      {canEdit && (
                                        <button
                                          type="button"
                                          title="Edit comment"
                                          onClick={() => {
                                            setEditingCommentId(c.id);
                                            setEditCommentDraft(c.body);
                                            setConfirmDeleteCommentId(null);
                                          }}
                                          className="p-0.5 rounded text-[#7F9B8C] hover:text-white hover:bg-[#1B2D24] cursor-pointer"
                                        >
                                          <Pencil className="w-3 h-3" />
                                        </button>
                                      )}
                                      {canDelete &&
                                        (confirmDeleteCommentId === c.id ? (
                                          <button
                                            type="button"
                                            onClick={() => void handleDeleteTaskComment(c.id)}
                                            className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-[10px] font-medium text-white cursor-pointer"
                                          >
                                            Delete?
                                          </button>
                                        ) : (
                                          <button
                                            type="button"
                                            title="Delete comment"
                                            onClick={() => setConfirmDeleteCommentId(c.id)}
                                            className="p-0.5 rounded text-[#7F9B8C] hover:text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                                          >
                                            <Trash2 className="w-3 h-3" />
                                          </button>
                                        ))}
                                    </div>
                                  )}
                                  <span className="text-[10.5px]">
                                    {formatShortDateTime(c.createdAt)}
                                    {c.editedAt ? ' (edited)' : ''}
                                  </span>
                                </div>
                              </div>
                              {isEditing ? (
                                <div className="space-y-1.5 mt-1.5">
                                  <AutoGrowTextarea
                                    autoFocus
                                    maxHeight={120}
                                    value={editCommentDraft}
                                    onChange={(e) => setEditCommentDraft(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter' && !e.shiftKey) {
                                        e.preventDefault();
                                        void handleSaveTaskCommentEdit(c.id);
                                      } else if (e.key === 'Escape') {
                                        setEditingCommentId(null);
                                      }
                                    }}
                                    className="w-full min-h-[30px] rounded-md ht-input px-2.5 pr-9 py-1.5 text-xs text-white leading-snug"
                                  />
                                  <div className="flex items-center gap-1.5 text-[10px]">
                                    <button
                                      type="button"
                                      onClick={() => void handleSaveTaskCommentEdit(c.id)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#10B981] text-[#05140C] font-semibold cursor-pointer"
                                    >
                                      <Check className="w-3 h-3" /> Save
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingCommentId(null)}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1A2B22] text-[#C8DDD2] cursor-pointer"
                                    >
                                      <X className="w-3 h-3" /> Cancel
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                c.body && (
                                  <p className="text-[#D7E8DF] mt-1.5 whitespace-pre-wrap break-words leading-relaxed">
                                    {c.body}
                                  </p>
                                )
                              )}
                              {c.imageUrl && (
                                <StudioImage
                                  src={c.imageUrl}
                                  alt="Comment screenshot"
                                  onClick={() =>
                                    setLightbox({
                                      src: c.imageUrl!,
                                      caption: `${c.author} · ${formatShortDateTime(c.createdAt)}`,
                                    })
                                  }
                                  className="mt-2 max-h-40 rounded-lg border border-[rgba(110,231,183,0.16)] cursor-pointer hover:opacity-90 transition-opacity"
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Pinned Comment Composer */}
                  <div className="p-3 border-t border-[#182920] bg-[#080E0B] space-y-2 shrink-0">
                    {pendingCommentImg && (
                      <div className="relative inline-block">
                        <StudioImage
                          src={pendingCommentImg}
                          alt="Pending attachment"
                          className="h-14 rounded-lg border border-emerald-400/40"
                        />
                        <button
                          type="button"
                          onClick={() => setPendingCommentImg(null)}
                          className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    )}

                    <form
                      data-task-comment-composer="true"
                      onSubmit={handleAddTaskComment}
                      className="flex items-end gap-2"
                    >
                      <AutoGrowTextarea
                        maxHeight={120}
                        value={taskCommentText}
                        onChange={(e) => setTaskCommentText(e.target.value)}
                        onPaste={handlePasteInTaskComment}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            void handleAddTaskComment(e as unknown as React.FormEvent);
                          }
                        }}
                        placeholder="Add a comment or Ctrl+V a screenshot..."
                        className="flex-1 min-h-[32px] rounded-lg ht-input px-3 pr-9 py-1.5 text-xs text-white placeholder-[#486355] leading-snug"
                      />
                      <button
                        type="submit"
                        disabled={(!taskCommentText.trim() && !pendingCommentImg) || uploadingCommentImg}
                        className="h-8 px-3 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] cursor-pointer pixel-btn shrink-0"
                        title="Send comment"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>
                    </form>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      <ImageLightbox
        src={lightbox?.src ?? null}
        caption={lightbox?.caption}
        onClose={() => setLightbox(null)}
      />
    </div>
  );
}
