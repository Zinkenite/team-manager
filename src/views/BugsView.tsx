import { StudioImage } from '../components/StudioImage';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BotOff,
  Bug,
  Check,
  CheckCircle2,
  Flag,
  ImagePlus,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { ApprovedProject, BugReport, TeamMemberProfile } from '../types';
import { InlineEditableText } from '../components/InlineEditableText';
import { AutoGrowTextarea } from '../components/AutoGrowTextarea';
import { SelectDropdown } from '../components/SelectDropdown';
import { UserAvatar } from '../components/UserAvatar';
import { ImageLightbox } from '../components/ImageLightbox';
import type { ContextMenuState } from '../components/ContextMenu';
import { formatShortDateTime } from '../lib/format';
import { extractImageFromClipboard, uploadStudioImage } from '../lib/media';

interface BugsViewProps {
  synced: boolean;
  focusItem?: string | null;

  bugs: BugReport[];
  projects: ApprovedProject[];
  roster: TeamMemberProfile[];
  currentUserId: string | null;
  currentUserName: string;
  isOwner?: boolean;
  teamId: string | null;
  unreadBugIds?: Set<string>;
  onMarkBugRead?: (bugId: string) => void;
  onSelectedBugChange?: (bugId: string | null) => void;
  onSaveBug: (bug: BugReport) => Promise<void>;
  onDeleteBug: (id: string) => Promise<void>;
  onOpenContextMenu: (menu: ContextMenuState) => void;
}

const SEVERITY_ORDER: BugReport['severity'][] = ['low', 'medium', 'high', 'critical'];

const SEVERITY_BADGE: Record<BugReport['severity'], string> = {
  critical: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  high: 'bg-orange-500/15 text-orange-300 border-orange-500/35',
  medium: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  low: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/35',
};

type BugFilter = 'open' | 'resolved' | 'all';

export function BugsView({
  focusItem, synced,
  bugs,
  projects,
  roster,
  currentUserId,
  currentUserName,
  isOwner,
  teamId,
  unreadBugIds,
  onMarkBugRead,
  onSelectedBugChange,
  onSaveBug,
  onDeleteBug,
  onOpenContextMenu,
}: BugsViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(bugs[0]?.id ?? null);
  const [filter, setFilter] = useState<BugFilter>('open');
  const [search, setSearch] = useState('');
  useEffect(() => {
    if (focusItem) { setFilter('all'); setSearch(''); setSelectedId(focusItem); }
  }, [focusItem]);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickSeverity, setQuickSeverity] = useState<BugReport['severity']>('high');
  const [quickAssignee, setQuickAssignee] = useState('All');
  const [commentText, setCommentText] = useState('');
  const [pendingCommentImg, setPendingCommentImg] = useState<string | null>(null);
  const [uploadingImg, setUploadingImg] = useState(false);
  const [dragOverBug, setDragOverBug] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editCommentDraft, setEditCommentDraft] = useState('');
  const [confirmDeleteCommentId, setConfirmDeleteCommentId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ src: string; caption?: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const discussionScrollRef = useRef<HTMLDivElement>(null);
  const discussionContentRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);
  const programmaticScrollRef = useRef(false);

  const assigneeOptions = useMemo(() => {
    const names = new Set<string>(['All', currentUserName]);
    for (const m of roster) {
      if (m.displayName) names.add(m.displayName);
    }
    for (const b of bugs) {
      if (b.assignee && b.assignee.toLowerCase() !== 'unassigned') names.add(b.assignee);
    }
    return Array.from(names);
  }, [roster, bugs, currentUserName]);

  const openBugs = bugs.filter((b) => b.status !== 'fixed' && b.status !== 'closed');
  const openCount = openBugs.length;
  const criticalCount = openBugs.filter((b) => b.severity === 'critical').length;
  const resolvedCount = bugs.length - openCount;

  const filteredBugs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bugs.filter((b) => {
      const isResolved = b.status === 'fixed' || b.status === 'closed';
      if (filter === 'open' && isResolved) return false;
      if (filter === 'resolved' && !isResolved) return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.description.toLowerCase().includes(q) ||
        b.assignee.toLowerCase().includes(q)
      );
    });
  }, [bugs, filter, search]);

  const selected = filteredBugs.find((b) => b.id === selectedId) ?? filteredBugs[0] ?? null;
  const selectedBugId = selected?.id ?? null;

  useEffect(() => {
    onSelectedBugChange?.(selectedBugId);
    if (selectedBugId && unreadBugIds?.has(selectedBugId)) {
      onMarkBugRead?.(selectedBugId);
    }
    return () => {
      onSelectedBugChange?.(null);
    };
  }, [selectedBugId, unreadBugIds, onMarkBugRead, onSelectedBugChange]);
  const selectedAttachments = selected
    ? selected.comments.filter((c) => c.isAttachment && c.imageUrl)
    : [];
  const selectedDiscussion = selected ? selected.comments.filter((c) => !c.isAttachment) : [];
  const lastDiscussionCommentId = selectedDiscussion[selectedDiscussion.length - 1]?.id ?? null;

  const scrollDiscussionToBottom = useCallback(() => {
    const el = discussionScrollRef.current;
    if (!el) return;
    programmaticScrollRef.current = true;
    el.scrollTop = el.scrollHeight;
    requestAnimationFrame(() => {
      const curr = discussionScrollRef.current;
      if (curr) {
        curr.scrollTop = curr.scrollHeight;
      }
      programmaticScrollRef.current = false;
    });
  }, []);

  useEffect(() => {
    setEditingCommentId(null);
    setEditCommentDraft('');
    setConfirmDeleteCommentId(null);
  }, [selectedBugId]);

  useLayoutEffect(() => {
    if (!selectedBugId) return;
    stickToBottomRef.current = true;
    scrollDiscussionToBottom();
  }, [selectedBugId, selectedDiscussion.length, lastDiscussionCommentId, scrollDiscussionToBottom]);

  useEffect(() => {
    if (!selectedBugId) return;
    const scrollEl = discussionScrollRef.current;
    const contentEl = discussionContentRef.current;
    if (!scrollEl) return;

    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            if (stickToBottomRef.current) {
              scrollDiscussionToBottom();
            }
          })
        : null;

    if (observer) {
      if (contentEl) observer.observe(contentEl);
      observer.observe(scrollEl);
    }

    const onMediaLoad = () => {
      if (stickToBottomRef.current) {
        scrollDiscussionToBottom();
      }
    };
    scrollEl.addEventListener('load', onMediaLoad, true);

    return () => {
      observer?.disconnect();
      scrollEl.removeEventListener('load', onMediaLoad, true);
    };
  }, [selectedBugId, scrollDiscussionToBottom]);

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickTitle.trim();
    if (!title) return;
    const assignedTo = quickAssignee || 'All';
    setQuickTitle('');
    setQuickAssignee('All');
    const newId = crypto.randomUUID();
    await onSaveBug({
      id: newId,
      projectId: projects[0]?.id ?? null,
      title,
      severity: quickSeverity,
      status: 'open',
      description: '',
      assignee: assignedTo,
      reporter: currentUserName,
      comments: [],
      createdAt: new Date().toISOString(),
    });
    if (filter === 'resolved') setFilter('open');
    setSelectedId(newId);
  };

  const attachScreenshotToBug = async (file: File) => {
    if (!selected || uploadingImg) return;
    setUploadingImg(true);
    try {
      const url = await uploadStudioImage(file, teamId, 'bugs');
      await onSaveBug({
        ...selected,
        comments: [
          ...selected.comments,
          {
            id: crypto.randomUUID(),
            author: currentUserName,
            body: file.name || 'Screenshot',
            imageUrl: url,
            isAttachment: true,
            createdAt: new Date().toISOString(),
          },
        ],
      });
    } finally {
      setUploadingImg(false);
    }
  };

  const removeAttachment = async (attachmentId: string) => {
    if (!selected) return;
    await onSaveBug({
      ...selected,
      comments: selected.comments.filter((c) => c.id !== attachmentId),
    });
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || (!commentText.trim() && !pendingCommentImg)) return;
    const body = commentText.trim();
    const imageUrl = pendingCommentImg ?? undefined;
    setCommentText('');
    setPendingCommentImg(null);
    await onSaveBug({
      ...selected,
      comments: [
        ...selected.comments,
        {
          id: crypto.randomUUID(),
          authorId: currentUserId ?? undefined,
          author: currentUserName,
          body,
          imageUrl,
          isAttachment: false,
          createdAt: new Date().toISOString(),
        },
      ],
    });
  };

  const handleSaveCommentEdit = async (commentId: string) => {
    if (!selected) return;
    const trimmed = editCommentDraft.trim();
    if (!trimmed) {
      setEditingCommentId(null);
      return;
    }
    const editedAt = new Date().toISOString();
    setEditingCommentId(null);
    await onSaveBug({
      ...selected,
      comments: selected.comments.map((c) =>
        c.id === commentId ? { ...c, body: trimmed, editedAt } : c
      ),
    });
  };

  const handleDeleteComment = async (commentId: string) => {
    if (!selected) return;
    setConfirmDeleteCommentId(null);
    await onSaveBug({
      ...selected,
      comments: selected.comments.filter((c) => c.id !== commentId),
    });
  };

  const attachScreenshotRef = useRef(attachScreenshotToBug);
  attachScreenshotRef.current = attachScreenshotToBug;

  const selectedIdForPaste = selected?.id ?? null;
  useEffect(() => {
    if (!selectedIdForPaste) return;
    const onWindowPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-comment-composer="true"]')) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          const file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
            void attachScreenshotRef.current(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, [selectedIdForPaste]);

  const handlePasteInComment = async (e: React.ClipboardEvent) => {
    const file = extractImageFromClipboard(e);
    if (!file || uploadingImg) return;
    e.preventDefault();
    setUploadingImg(true);
    try {
      const url = await uploadStudioImage(file, teamId, 'bugs');
      setPendingCommentImg(url);
    } finally {
      setUploadingImg(false);
    }
  };

  const cycleSeverity = (e: React.MouseEvent, bug: BugReport) => {
    e.stopPropagation();
    const next = SEVERITY_ORDER[(SEVERITY_ORDER.indexOf(bug.severity) + 1) % SEVERITY_ORDER.length];
    void onSaveBug({ ...bug, severity: next });
  };

  return (
    <div className="h-full min-h-[480px] max-w-6xl mx-auto w-full flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-baseline gap-3">
          <h1 className="text-xl font-semibold tracking-tight text-white">Bugs</h1>
          <span className="text-xs font-mono text-[#779384]">
            {openCount === 0
              ? synced ? 'All clear' : 'No open bugs loaded · awaiting sync'
              : `${openCount} open${criticalCount > 0 ? ` · ${criticalCount} critical` : ''}`}
          </span>
        </div>

        {/* Filter & Search */}
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#5D796A] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search bugs..."
              className="h-8 pl-8 pr-3 rounded-lg ht-input text-xs text-white placeholder-[#547061] w-44"
            />
          </div>
          <div className="h-8 flex items-center rounded-lg bg-[#0D1511] border border-[rgba(110,231,183,0.12)] p-0.5">
            {(
              [
                ['open', `Open (${openCount})`],
                ['resolved', `Resolved (${resolvedCount})`],
                ['all', 'All'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={`h-7 px-2.5 rounded-md text-xs cursor-pointer transition-colors ${
                  filter === k
                    ? 'ht-seg-active'
                    : 'text-[#779384] hover:text-white border border-transparent'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Zero-Modal Inline Quick-Report Bar */}
      <form
        onSubmit={handleQuickCreate}
        className="shrink-0 rounded-xl ht-bar px-3.5 py-2 flex items-center gap-2 pixel-surface"
      >
        <Plus className="w-4 h-4 text-[#34D399] shrink-0" />
        <input
          type="text"
          data-quick-add="true"
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder="Report a bug and press Enter (press N to focus)..."
          className="flex-1 h-7 bg-transparent text-xs text-white placeholder-[#547061]"
        />
        <SelectDropdown
          size="sm"
          value={quickSeverity}
          options={[
            { value: 'critical', label: 'Critical', dotColor: '#FB7185' },
            { value: 'high', label: 'High', dotColor: '#FB923C' },
            { value: 'medium', label: 'Medium', dotColor: '#FBBF24' },
            { value: 'low', label: 'Low', dotColor: '#71717A' },
          ]}
          onChange={(val) => setQuickSeverity(val as BugReport['severity'])}
          menuMinWidth={130}
        />
        <SelectDropdown
          size="sm"
          value={quickAssignee}
          options={assigneeOptions.map((name) => ({ value: name, label: name }))}
          onChange={setQuickAssignee}
          icon={<User className="w-3 h-3" />}
          title="Assign bug to team member"
          className="max-w-[140px]"
          menuMinWidth={150}
        />
        <button
          type="submit"
          disabled={!quickTitle.trim()}
          className="h-7 px-3.5 rounded-md bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
        >
          Report
        </button>
      </form>

      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-5 gap-4">
        {/* Bug list */}
        <div className="lg:col-span-2 rounded-xl ht-panel divide-y divide-[rgba(110,231,183,0.07)] h-full min-h-0 overflow-y-auto">
          {filteredBugs.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#607C6D]">
              {bugs.length === 0
                ? 'No bugs reported yet. Type above and hit Enter to log one.'
                : 'No bugs match this filter.'}
            </div>
          ) : (
            filteredBugs.map((b) => {
              const shotCount = b.comments.filter((c) => c.imageUrl).length;
              const discCount = b.comments.filter((c) => !c.isAttachment).length;
              const hasUnreadComment = Boolean(unreadBugIds?.has(b.id));
              return (
                <div
                  key={b.id}
                  onClick={() => {
                    setSelectedId(b.id);
                    setConfirmDeleteId(null);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const nextSev =
                      SEVERITY_ORDER[
                        (SEVERITY_ORDER.indexOf(b.severity) + 1) % SEVERITY_ORDER.length
                      ];
                    const isClosed = b.status === 'fixed' || b.status === 'closed';
                    onOpenContextMenu({
                      x: e.clientX,
                      y: e.clientY,
                      title: b.title,
                      items: [
                        {
                          id: 'sev',
                          label: `Cycle Severity (${nextSev})`,
                          icon: <Flag className="w-3.5 h-3.5" />,
                          onSelect: () => void onSaveBug({ ...b, severity: nextSev }),
                        },
                        {
                          id: 'toggle-status',
                          label: isClosed ? 'Reopen Bug' : 'Mark as Fixed',
                          icon: <CheckCircle2 className="w-3.5 h-3.5" />,
                          onSelect: () =>
                            void onSaveBug({ ...b, status: isClosed ? 'open' : 'fixed' }),
                        },
                        {
                          id: 'assign-me',
                          label:
                            b.assignee === currentUserName
                              ? 'Assign to All'
                              : `Assign to ${currentUserName}`,
                          icon: <User className="w-3.5 h-3.5" />,
                          onSelect: () =>
                            void onSaveBug({
                              ...b,
                              assignee:
                                b.assignee === currentUserName ? 'All' : currentUserName,
                            }),
                        },
                        {
                          id: 'ai-ignore',
                          label: b.aiIgnore ? 'Allow for AI' : 'Ignore for AI',
                          icon: <BotOff className="w-3.5 h-3.5" />,
                          dividerBefore: true,
                          onSelect: () => void onSaveBug({ ...b, aiIgnore: !b.aiIgnore }),
                        },
                        {
                          id: 'delete',
                          label: 'Delete Bug',
                          icon: <Trash2 className="w-3.5 h-3.5" />,
                          danger: true,
                          dividerBefore: true,
                          onSelect: () => void onDeleteBug(b.id),
                        },
                      ],
                    });
                  }}
                  className={`p-3 transition-colors cursor-pointer ${
                    selected?.id === b.id ? 'bg-[#16261E]' : 'hover:bg-[#121D17]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <button
                      onClick={(e) => cycleSeverity(e, b)}
                      className={`text-[10px] uppercase px-1.5 py-0.5 rounded border cursor-pointer ${SEVERITY_BADGE[b.severity]}`}
                    >
                      {b.severity}
                    </button>
                    <span className="text-[10px] uppercase font-mono text-[#6E8A7B]">
                      {b.status === 'fixed' || b.status === 'closed' ? 'FIXED' : 'OPEN'}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-white mt-2">
                    <InlineEditableText
                      value={b.title}
                      onSave={(next) => onSaveBug({ ...b, title: next })}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-[#627E6F] mt-2">
                    <span className="inline-flex items-center gap-1.5">
                      <UserAvatar name={b.assignee} size="xs" />
                      <span className="truncate max-w-[110px]">{b.assignee}</span>
                    </span>
                    <span className="inline-flex items-center gap-2.5">
                      {b.aiIgnore && (
                        <span title="Ignored by AI" className="text-amber-300">
                          <BotOff className="w-3 h-3" />
                        </span>
                      )}
                      {shotCount > 0 && (
                        <span className="inline-flex items-center gap-1 text-[#7BB89B]">
                          <ImagePlus className="w-3 h-3" /> {shotCount}
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 ${
                          hasUnreadComment ? 'text-rose-400 font-semibold' : ''
                        }`}
                        title={hasUnreadComment ? 'Unread bug comment' : undefined}
                      >
                        <MessageSquare
                          className={`w-3 h-3 ${
                            hasUnreadComment ? 'text-rose-400 fill-rose-400/20' : ''
                          }`}
                        />{' '}
                        {discCount}
                      </span>
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Bug Detail + Screenshots + Threaded Discussion */}
        <div
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
              setDragOverBug(true);
            }
          }}
          onDragLeave={() => setDragOverBug(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragOverBug(false);
            const file = Array.from(e.dataTransfer.files).find((f) =>
              f.type.startsWith('image/')
            );
            if (file) void attachScreenshotToBug(file);
          }}
          className={`lg:col-span-3 rounded-xl ht-panel p-4 flex flex-col h-full min-h-0 overflow-hidden transition-colors ${
            dragOverBug ? 'ring-2 ring-emerald-400/50 bg-[#12221A]' : ''
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void attachScreenshotToBug(file);
            }}
          />

          {selected ? (
            <div className="flex-1 min-h-0 flex flex-col gap-3.5">
              <div className="flex items-start justify-between gap-3 flex-wrap shrink-0">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      onClick={(e) => cycleSeverity(e, selected)}
                      className={`text-[10px] uppercase px-1.5 py-0.5 rounded border cursor-pointer ${SEVERITY_BADGE[selected.severity]}`}
                    >
                      {selected.severity}
                    </button>
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-[#6C8879]">
                      <UserAvatar name={selected.reporter} size="xs" />
                      <span>
                        {selected.reporter} · {formatShortDateTime(selected.createdAt)}
                      </span>
                    </span>
                  </div>
                  <h2 className="text-base font-semibold text-white mt-2">
                    <InlineEditableText
                      value={selected.title}
                      onSave={(next) => onSaveBug({ ...selected, title: next })}
                    />
                  </h2>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  <button
                    type="button"
                    onClick={() => void onSaveBug({ ...selected, aiIgnore: !selected.aiIgnore })}
                    title="When enabled, AI tools (MCP) will ignore this bug"
                    className={`h-7 px-2.5 rounded-md border text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                      selected.aiIgnore
                        ? 'bg-amber-500/15 border-amber-500/35 text-amber-200 hover:bg-amber-500/20'
                        : 'bg-[#14201A] border-[#243B2F] text-[#7D998A] hover:text-[#D5EAE0]'
                    }`}
                  >
                    <BotOff className="w-3.5 h-3.5" />
                    <span>{selected.aiIgnore ? 'AI Ignored' : 'AI Ignore'}</span>
                  </button>

                  <SelectDropdown
                    size="sm"
                    value={selected.assignee}
                    options={assigneeOptions.map((name) => ({ value: name, label: name }))}
                    onChange={(val) => void onSaveBug({ ...selected, assignee: val })}
                    icon={<User className="w-3 h-3" />}
                    menuMinWidth={145}
                  />

                  {selected.status === 'fixed' || selected.status === 'closed' ? (
                    <button
                      type="button"
                      onClick={() => void onSaveBug({ ...selected, status: 'open' })}
                      className="h-7 px-2.5 rounded-md bg-[#182B22] hover:bg-[#223C30] border border-[#2D503F] text-[11px] font-medium text-[#D5EAE0] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <RotateCcw className="w-3 h-3 text-sky-300" />
                      Open
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void onSaveBug({ ...selected, status: 'fixed' })}
                      className="h-7 px-2.5 rounded-md bg-[#10B981] hover:bg-[#059669] text-[11px] font-semibold text-[#05140C] inline-flex items-center gap-1.5 cursor-pointer pixel-btn"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Mark as Fixed
                    </button>
                  )}

                  {confirmDeleteId === selected.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          void onDeleteBug(selected.id);
                        }}
                        className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-[11px] font-medium text-white cursor-pointer"
                      >
                        Delete?
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1 rounded-md bg-[#1A2B22] text-[11px] text-[#C8DDD2] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(selected.id)}
                      className="p-1.5 rounded text-[#5D796A] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Description */}
              <div className="shrink-0">
                <label className="block text-[11px] uppercase tracking-wider text-[#617D6E] mb-1.5">
                  Description
                </label>
                <textarea
                  key={selected.id + '-desc'}
                  rows={3}
                  defaultValue={selected.description}
                  onBlur={(e) => {
                    if (e.target.value !== selected.description) {
                      void onSaveBug({ ...selected, description: e.target.value });
                    }
                  }}
                  placeholder="Describe the bug, paste Godot error logs, or press Ctrl+V to attach a screenshot..."
                  className="w-full rounded-lg ht-input p-3 text-xs text-[#C4DACF] placeholder-[#486355]"
                />
              </div>

              {/* Screenshots Gallery */}
              <div className="space-y-2 shrink-0">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] uppercase tracking-wider text-[#617D6E]">
                    Screenshots ({selectedAttachments.length})
                  </span>
                  <button
                    type="button"
                    disabled={uploadingImg}
                    onClick={() => fileInputRef.current?.click()}
                    className="h-6 px-2 rounded-md bg-[#14231B] hover:bg-[#1B3126] border border-[rgba(110,231,183,0.16)] text-[11px] text-[#A7F3D0] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {uploadingImg ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <ImagePlus className="w-3 h-3" />
                    )}
                    <span>{uploadingImg ? 'Uploading...' : 'Attach Screenshot'}</span>
                  </button>
                </div>

                {selectedAttachments.length > 0 ? (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-40 overflow-y-auto pr-1">
                    {selectedAttachments.map((att) => (
                      <div
                        key={att.id}
                        className="group relative rounded-lg overflow-hidden border border-[rgba(110,231,183,0.14)] bg-[#080E0B] aspect-video cursor-pointer"
                        onClick={() =>
                          setLightbox({
                            src: att.imageUrl!,
                            caption: `${att.author} · ${formatShortDateTime(att.createdAt)}`,
                          })
                        }
                      >
                        <StudioImage
                          src={att.imageUrl}
                          alt={att.body || 'Bug screenshot'}
                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-150"
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void removeAttachment(att.id);
                          }}
                          className="opacity-0 group-hover:opacity-100 transition-opacity absolute top-1.5 right-1.5 w-6 h-6 rounded-md bg-black/75 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed border-[rgba(110,231,183,0.14)] bg-[#0A110E]/60 px-3 py-2.5 text-[11px] text-[#5D796A] text-center select-none">
                    Press <span className="font-mono text-[#A7F3D0]">Ctrl+V</span> anywhere to paste a screenshot, or drag &amp; drop an image here.
                  </div>
                )}
              </div>

              {/* Thread */}
              <div className="flex-1 min-h-0 flex flex-col gap-2.5 pt-2.5 border-t border-[rgba(110,231,183,0.09)]">
                <div className="text-xs font-semibold text-[#BDD5C8] shrink-0">
                  Discussion ({selectedDiscussion.length})
                </div>
                <div
                  ref={discussionScrollRef}
                  onScroll={(e) => {
                    if (programmaticScrollRef.current) return;
                    const el = e.currentTarget;
                    stickToBottomRef.current =
                      el.scrollHeight - el.scrollTop - el.clientHeight <= 48;
                  }}
                  className="flex-1 min-h-[140px] overflow-y-auto pr-1"
                >
                  <div ref={discussionContentRef} className="space-y-2">
                  {selectedDiscussion.map((c) => {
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
                        className="group rounded-lg bg-[#111B16] border border-[rgba(110,231,183,0.08)] px-3 py-2 text-xs"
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
                                      onClick={() => void handleDeleteComment(c.id)}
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
                            <span>
                              {formatShortDateTime(c.createdAt)}
                              {c.editedAt ? ' (edited)' : ''}
                            </span>
                          </div>
                        </div>
                        {isEditing ? (
                          <div className="space-y-1.5 mt-1.5">
                            <AutoGrowTextarea
                              autoFocus
                              maxHeight={140}
                              value={editCommentDraft}
                              onChange={(e) => setEditCommentDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  void handleSaveCommentEdit(c.id);
                                } else if (e.key === 'Escape') {
                                  setEditingCommentId(null);
                                }
                              }}
                              className="w-full min-h-[30px] rounded-md ht-input px-2.5 pr-9 py-1.5 text-xs text-white leading-snug"
                            />
                            <div className="flex items-center gap-1.5 text-[10px]">
                              <button
                                type="button"
                                onClick={() => void handleSaveCommentEdit(c.id)}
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
                          c.body && <p className="text-[#D7E8DF] mt-1.5 whitespace-pre-wrap">{c.body}</p>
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
                            className="mt-2 max-h-36 rounded-lg border border-[rgba(110,231,183,0.16)] cursor-pointer hover:opacity-90 transition-opacity"
                          />
                        )}
                      </div>
                    );
                  })}
                  </div>
                </div>

                {pendingCommentImg && (
                  <div className="relative inline-block shrink-0 self-start">
                    <StudioImage
                      src={pendingCommentImg}
                      alt="Pending attachment"
                      className="h-16 rounded-lg border border-emerald-400/40"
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
                  data-comment-composer="true"
                  onSubmit={handleAddComment}
                  className="flex items-end gap-2 shrink-0"
                >
                  <AutoGrowTextarea
                    maxHeight={140}
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    onPaste={handlePasteInComment}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleAddComment(e as unknown as React.FormEvent);
                      }
                    }}
                    placeholder="Add a comment or Ctrl+V a screenshot..."
                    className="flex-1 min-h-[32px] rounded-lg ht-input px-3 pr-9 py-1.5 text-xs text-white placeholder-[#486355] leading-snug"
                  />
                  <button
                    type="submit"
                    disabled={!commentText.trim() && !pendingCommentImg}
                    className="h-8 px-3.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] cursor-pointer pixel-btn shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-xs text-[#5D796A] gap-2">
              <Bug className="w-6 h-6 text-[#334B3E]" />
              <span>Select a bug report or type one above</span>
            </div>
          )}
        </div>
      </div>

      <ImageLightbox
        src={lightbox?.src ?? null}
        caption={lightbox?.caption}
        onClose={() => setLightbox(null)}
      />
    </div>
  );
}
