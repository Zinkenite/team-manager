import { StudioImage } from '../components/StudioImage';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  Clock3,
  AtSign,
  Check,
  Copy,
  Hash,
  ImagePlus,
  Loader2,
  MessageSquare,
  Pencil,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type { ChatMessage, LivePresenceMember, TeamMemberProfile } from '../types';
import type { ContextMenuState } from '../components/ContextMenu';
import { UserAvatar } from '../components/UserAvatar';
import { ImageLightbox } from '../components/ImageLightbox';
import { formatShortDateTime } from '../lib/format';
import { isMentionedInMessage } from '../lib/notifications';
import { extractImageFromClipboard, uploadStudioImage } from '../lib/media';

interface ChatViewProps {
  focusItem?: string | null;
  retryMessage: (id: string) => void;
  delivery: (id: string) => string;
  projectName: string;
  teamId: string | null;
  messages: ChatMessage[];
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => Promise<void>;
  roster: TeamMemberProfile[];
  livePresence: LivePresenceMember[];
  currentUserId: string | null;
  currentUserName: string;
  onSendMessage: (body: string) => Promise<void>;
  onEditMessage: (id: string, body: string) => Promise<void>;
  onDeleteMessage: (id: string) => Promise<void>;
  onOpenContextMenu: (menu: ContextMenuState) => void;
  onToast: (msg: string) => void;
}

interface MentionCandidate {
  id: string;
  handle: string;
  label: string;
  sub: string;
}

function renderInlineText(text: string, myName: string, keyPrefix: string) {
  // Split inline `code` first, then @mentions
  const codeParts = text.split(/(`[^`\n]+`)/g);
  const myLower = myName.trim().toLowerCase();
  const myFirst = myLower.split(/\s+/)[0];

  return codeParts.map((seg, i) => {
    if (seg.startsWith('`') && seg.endsWith('`') && seg.length >= 2) {
      return (
        <code
          key={`${keyPrefix}-c-${i}`}
          className="px-1.5 py-0.5 mx-0.5 rounded bg-[#08100C] border border-[rgba(110,231,183,0.16)] font-mono text-[11.5px] text-[#A7F3D0]"
        >
          {seg.slice(1, -1)}
        </code>
      );
    }

    const mentionParts = seg.split(/(@[A-Za-z0-9_.-]+)/g);
    return mentionParts.map((part, j) => {
      if (!part.startsWith('@') || part.length < 2) {
        return <span key={`${keyPrefix}-t-${i}-${j}`}>{part}</span>;
      }
      const token = part.slice(1).toLowerCase();
      const isMeOrAll =
        token === 'all' || token === 'everyone' || token === myLower || token === myFirst;
      return (
        <span
          key={`${keyPrefix}-m-${i}-${j}`}
          className={`inline-block px-1 py-0.2 rounded font-medium ${
            isMeOrAll
              ? 'bg-emerald-400/20 text-[#6EE7B7] border border-emerald-400/35'
              : 'bg-[#172B21] text-[#A7F3D0]'
          }`}
        >
          {part}
        </span>
      );
    });
  });
}

function renderRichMessage(
  body: string,
  myName: string,
  onOpenImage: (src: string) => void,
  onCopyCode: (code: string) => void
) {
  // Split fenced ```code``` blocks first
  const blocks = body.split(/(```[\s\S]*?```)/g);
  return blocks.map((block, bIdx) => {
    if (block.startsWith('```') && block.endsWith('```') && block.length >= 6) {
      const inner = block.slice(3, -3);
      const nlIdx = inner.indexOf('\n');
      const lang = nlIdx > 0 && nlIdx < 16 ? inner.slice(0, nlIdx).trim() : '';
      const code = nlIdx > 0 && nlIdx < 16 ? inner.slice(nlIdx + 1) : inner.replace(/^\n/, '');
      return (
        <div
          key={`blk-${bIdx}`}
          className="my-1.5 rounded-lg bg-[#070D0A] border border-[rgba(110,231,183,0.14)] overflow-hidden"
        >
          <div className="flex items-center justify-between px-2.5 py-1 bg-[#0C1611] border-b border-[rgba(110,231,183,0.08)] text-[10px] font-mono text-[#6E8A7B]">
            <span>{lang || 'code'}</span>
            <button
              type="button"
              onClick={() => onCopyCode(code)}
              className="inline-flex items-center gap-1 hover:text-[#A7F3D0] cursor-pointer"
            >
              <Copy className="w-3 h-3" /> Copy
            </button>
          </div>
          <pre className="p-2.5 text-[11.5px] font-mono text-[#CFE8DC] overflow-x-auto leading-relaxed">
            <code>{code}</code>
          </pre>
        </div>
      );
    }

    // Split embedded markdown images ![alt](src)
    const imgParts = block.split(/(!\[[^\]]*\]\([^)]+\))/g);
    return imgParts.map((part, pIdx) => {
      const imgMatch = part.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      if (imgMatch) {
        const [, alt, src] = imgMatch;
        return (
          <div key={`img-${bIdx}-${pIdx}`} className="my-1.5">
            <StudioImage
              src={src}
              alt={alt || 'Shared image'}
              onClick={() => onOpenImage(src)}
              className="max-h-60 max-w-full rounded-lg border border-[rgba(110,231,183,0.18)] bg-[#070B09] cursor-pointer hover:opacity-90 transition-opacity"
            />
          </div>
        );
      }
      if (!part) return null;
      return <span key={`txt-${bIdx}-${pIdx}`}>{renderInlineText(part, myName, `${bIdx}-${pIdx}`)}</span>;
    });
  });
}

export function ChatView({
  focusItem, delivery, retryMessage,
  projectName,
  teamId,
  messages,
  hasOlder, loadingOlder, onLoadOlder,
  roster,
  livePresence,
  currentUserId,
  currentUserName,
  onSendMessage,
  onEditMessage,
  onDeleteMessage,
  onOpenContextMenu,
  onToast,
}: ChatViewProps) {
  useEffect(() => {
    if (focusItem) requestAnimationFrame(() => document.getElementById('chat-' + focusItem)?.scrollIntoView({block:'center'}));
  }, [focusItem]);
  const [draft, setDraft] = useState('');
  const [pendingImg, setPendingImg] = useState<string | null>(null);
  const [uploadingImg, setUploadingImg] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [sending, setSending] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ src: string; caption?: string } | null>(null);

  // Smart scroll & unread divider state
  const [isAtBottom, setIsAtBottom] = useState(true);
  const [unreadCount, setUnreadCount] = useState(0);
  const [firstUnreadId, setFirstUnreadId] = useState<string | null>(null);

  // @mention autocomplete state
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIdx, setMentionIdx] = useState(0);

  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastId = useRef<string | undefined>(undefined);
  const isAtBottomRef = useRef(true);

  const scrollToBottom = (smooth = false) => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    setIsAtBottom(true);
    isAtBottomRef.current = true;
    setUnreadCount(0);
    setFirstUnreadId(null);
  };

  // Initial scroll + smart auto-scroll on new messages
  useEffect(() => {
    const previous = lastId.current;
    lastId.current = messages.at(-1)?.id;
    if (!previous && messages.length) {
      requestAnimationFrame(() => scrollToBottom(false));
      return;
    }
    const index = messages.findIndex(message => message.id === previous);
    if (index >= 0 && index < messages.length - 1) {
      const added = messages.slice(index + 1);
      const lastMsg = added[added.length - 1];
      const sentByMe = Boolean(currentUserId && lastMsg?.userId === currentUserId);

      if (isAtBottomRef.current || sentByMe) {
        requestAnimationFrame(() => scrollToBottom(false));
      } else {
        setUnreadCount((c) => c + added.length);
        setFirstUnreadId((prev) => prev ?? added[0]?.id ?? null);
      }
    }
  }, [messages, currentUserId]);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const atBottom = distFromBottom < 48;
    isAtBottomRef.current = atBottom;
    setIsAtBottom(atBottom);
    if (atBottom && unreadCount > 0) {
      setUnreadCount(0);
    }
  };

  const onlineUserIds = useMemo(() => {
    const set = new Set<string>();
    const now = Date.now();
    for (const p of livePresence) {
      const age = now - new Date(p.updatedAt).getTime();
      if (age < 65000) {
        set.add(p.userId);
      }
    }
    if (currentUserId) set.add(currentUserId);
    return set;
  }, [livePresence, currentUserId]);

  const onlineMembers = useMemo(() => {
    const byId = new Map<string, { id: string; name: string; online: boolean }>();
    for (const m of roster) {
      byId.set(m.userId, {
        id: m.userId,
        name: m.displayName,
        online: onlineUserIds.has(m.userId),
      });
    }
    if (currentUserId && !byId.has(currentUserId)) {
      byId.set(currentUserId, { id: currentUserId, name: currentUserName, online: true });
    }
    return Array.from(byId.values()).sort((a, b) => Number(b.online) - Number(a.online));
  }, [roster, onlineUserIds, currentUserId, currentUserName]);

  const mentionCandidates = useMemo<MentionCandidate[]>(() => {
    const base: MentionCandidate[] = [
      { id: 'all', handle: 'all', label: '@all', sub: 'Notify everyone in project' },
    ];
    for (const m of roster) {
      const handle = m.displayName.replace(/\s+/g, '');
      base.push({
        id: m.userId,
        handle: m.displayName.includes(' ') ? handle : m.displayName,
        label: m.displayName,
        sub: m.role,
      });
    }
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return base.filter(
      (c) => c.label.toLowerCase().includes(q) || c.handle.toLowerCase().includes(q)
    );
  }, [roster, mentionQuery]);

  const updateMentionTrigger = (value: string, cursorPos: number) => {
    const before = value.slice(0, cursorPos);
    const match = before.match(/(?:^|\s)@([^\s@]*)$/);
    if (match) {
      setMentionQuery(match[1]);
      setMentionIdx(0);
    } else {
      setMentionQuery(null);
    }
  };

  const insertMention = (candidate: MentionCandidate) => {
    const el = inputRef.current;
    const cursor = el?.selectionStart ?? draft.length;
    const before = draft.slice(0, cursor);
    const after = draft.slice(cursor);
    const replacedBefore = before.replace(/@([^\s@]*)$/, `@${candidate.handle} `);
    const next = replacedBefore + after;
    setDraft(next);
    setMentionQuery(null);
    requestAnimationFrame(() => {
      if (el) {
        el.focus();
        const pos = replacedBefore.length;
        el.setSelectionRange(pos, pos);
      }
    });
  };

  const handleAttachImage = async (file: File) => {
    if (uploadingImg) return;
    setUploadingImg(true);
    try {
      const url = await uploadStudioImage(file, teamId, 'chat');
      setPendingImg(url);
    } catch (e) { onToast(String(e));
    } finally {
      setUploadingImg(false);
    }
  };

  const handleSend = async () => {
    const clean = draft.trim();
    if ((!clean && !pendingImg) || sending) return;
    const finalBody = [clean, pendingImg ? `![image](${pendingImg})` : '']
      .filter(Boolean)
      .join('\n');
    setSending(true);
    setDraft('');
    setPendingImg(null);
    setMentionQuery(null);
    try {
      await onSendMessage(finalBody);
    } finally {
      setSending(false);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  const handleSaveEdit = async (id: string) => {
    const clean = editDraft.trim();
    if (!clean) {
      setEditingId(null);
      return;
    }
    setEditingId(null);
    await onEditMessage(id, clean);
  };

  const onlineCount = onlineMembers.filter((m) => m.online).length;

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const file = Array.from(e.dataTransfer.files).find((f) => f.type.startsWith('image/'));
        if (file) void handleAttachImage(file);
      }}
      className="h-full max-w-4xl mx-auto w-full flex flex-col gap-3 min-h-0"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void handleAttachImage(file);
        }}
      />

      {/* Header + Online Roster Strip */}
      <div className="flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#12241B] border border-[rgba(110,231,183,0.18)] flex items-center justify-center shrink-0">
            <Hash className="w-4 h-4 text-[#34D399]" />
          </div>
          <div className="flex items-baseline gap-2.5 min-w-0">
            <h1 className="text-lg font-semibold tracking-tight text-white truncate">
              {projectName || 'Team'} Chat
            </h1>
            <span className="text-xs font-mono text-[#779384] shrink-0">
              {onlineCount} online · {onlineMembers.length} member
              {onlineMembers.length === 1 ? '' : 's'}
            </span>
          </div>
        </div>

        {/* Live Online Avatar Strip */}
        <div className="flex items-center gap-1 shrink-0">
          {onlineMembers.slice(0, 7).map((m) => (
            <UserAvatar key={m.id} name={m.name} size="sm" online={m.online} />
          ))}
        </div>
      </div>

      {/* Main Message Container */}
      <div
        className={`relative flex-1 min-h-0 rounded-xl ht-panel flex flex-col overflow-hidden transition-colors ${
          dragOver ? 'ring-2 ring-emerald-400/50' : ''
        }`}
      >
        {/* Scrollable Message Feed */}
        <div
          ref={listRef}
          onScroll={handleScroll}
          className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-1"
        >
          {hasOlder && (
            <button
              className="block mx-auto py-2 text-xs text-emerald-300 hover:underline disabled:opacity-60"
              disabled={loadingOlder}
              onClick={async () => {
                const list = listRef.current;
                if (!list) return;
                const offset = list.scrollHeight - list.scrollTop;
                await onLoadOlder();
                requestAnimationFrame(() => { list.scrollTop = list.scrollHeight - offset; });
              }}
            >
              {loadingOlder ? 'Loading…' : 'Load earlier messages'}
            </button>
          )}
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center gap-2 py-10">
              <div className="w-10 h-10 rounded-xl bg-[#13251C] border border-[rgba(110,231,183,0.16)] flex items-center justify-center">
                <MessageSquare className="w-5 h-5 text-[#34D399]" />
              </div>
              <div className="text-sm font-medium text-white">Welcome to #{projectName || 'team'}</div>
              <p className="text-xs text-[#6E8A7B] max-w-sm">
                Use <span className="font-mono text-[#A7F3D0]">@name</span> to ping teammates,{' '}
                <span className="font-mono text-[#A7F3D0]">Ctrl+V</span> to paste screenshots, or{' '}
                <span className="font-mono text-[#A7F3D0]">```</span> for Godot logs.
              </p>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const prev = idx > 0 ? messages[idx - 1] : null;
              const isGrouped =
                Boolean(prev) &&
                prev!.userId === msg.userId &&
                new Date(msg.createdAt).getTime() - new Date(prev!.createdAt).getTime() <
                  5 * 60 * 1000 &&
                msg.id !== firstUnreadId;
              const isMine = Boolean(currentUserId && msg.userId === currentUserId);
              const deliveryState = isMine ? delivery(msg.id) : null;
              const isEditing = editingId === msg.id;
              const mentionsMe = !isMine && isMentionedInMessage(msg.body, currentUserName);

              return (
                <div key={msg.id} id={'chat-' + msg.id} className={focusItem === msg.id ? 'bg-emerald-800/20' : ''}>
                  {firstUnreadId === msg.id && (
                    <div className="flex items-center gap-2 my-2">
                      <div className="flex-1 h-px bg-emerald-400/40" />
                      <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-300 px-1.5">
                        New messages
                      </span>
                      <div className="flex-1 h-px bg-emerald-400/40" />
                    </div>
                  )}

                  <div
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenContextMenu({
                        x: e.clientX,
                        y: e.clientY,
                        title: msg.authorName,
                        items: [
                          {
                            id: 'copy',
                            label: 'Copy Message',
                            icon: <Copy className="w-3.5 h-3.5" />,
                            onSelect: () => {
                              void navigator.clipboard.writeText(msg.body);
                              onToast('Copied message');
                            },
                          },
                          ...(isMine
                            ? [
                                {
                                  id: 'edit',
                                  label: 'Edit Message',
                                  icon: <Pencil className="w-3.5 h-3.5" />,
                                  dividerBefore: true,
                                  onSelect: () => {
                                    setEditingId(msg.id);
                                    setEditDraft(msg.body);
                                  },
                                },
                                {
                                  id: 'delete',
                                  label: 'Delete Message',
                                  icon: <Trash2 className="w-3.5 h-3.5" />,
                                  danger: true,
                                  onSelect: () => void onDeleteMessage(msg.id),
                                },
                              ]
                            : []),
                        ],
                      });
                    }}
                    className={`group relative rounded-lg px-2.5 transition-colors ${
                      isGrouped ? 'py-0.5' : 'pt-2 pb-1 mt-1'
                    } ${
                      mentionsMe
                        ? 'bg-emerald-500/[0.07] border-l-2 border-emerald-400 hover:bg-emerald-500/[0.11]'
                        : 'hover:bg-[#131E18]'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      {isGrouped ? (
                        <div className="w-8 shrink-0 text-[10px] font-mono text-transparent group-hover:text-[#4F6B5D] text-right pt-0.5 select-none">
                          {new Date(msg.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      ) : (
                        <UserAvatar
                          name={msg.authorName}
                          size="md"
                          online={onlineUserIds.has(msg.userId)}
                          className="mt-0.5"
                        />
                      )}

                      <div className="flex-1 min-w-0">
                        {!isGrouped && (
                          <div className="flex items-baseline gap-2 mb-0.5">
                            <span
                              className={`text-xs font-semibold ${
                                isMine ? 'text-[#6EE7B7]' : 'text-white'
                              }`}
                            >
                              {msg.authorName}
                            </span>
                            <span className="text-[10px] text-[#5C7869] font-mono">
                              {formatShortDateTime(msg.createdAt)}
                            </span>
                          </div>
                        )}

                        {isEditing ? (
                          <div className="space-y-1.5 mt-1">
                            <input
                              autoFocus
                              type="text"
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void handleSaveEdit(msg.id);
                                } else if (e.key === 'Escape') {
                                  setEditingId(null);
                                }
                              }}
                              className="w-full h-8 rounded-lg ht-input px-2.5 text-xs text-white"
                            />
                            <div className="flex items-center gap-2 text-[10px] text-[#6E8A7B]">
                              <button
                                type="button"
                                onClick={() => void handleSaveEdit(msg.id)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#10B981] text-[#05140C] font-semibold cursor-pointer"
                              >
                                <Check className="w-3 h-3" /> Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#1A2B22] text-[#C8DDD2] cursor-pointer"
                              >
                                <X className="w-3 h-3" /> Cancel
                              </button>
                              <span>Enter to save · Esc to cancel</span>
                            </div>
                          </div>
                        ) : (
                          <div className="text-[13px] text-[#D8EAE1] leading-relaxed whitespace-pre-wrap break-words select-text">
                            {renderRichMessage(
                              msg.body,
                              currentUserName,
                              (src) =>
                                setLightbox({
                                  src,
                                  caption: `${msg.authorName} · ${formatShortDateTime(msg.createdAt)}`,
                                }),
                              (code) => {
                                void navigator.clipboard.writeText(code);
                                onToast('Copied code block');
                              }
                            )}
                            {deliveryState === 'pending' && (
                              <span className="delivery-clock inline-flex align-middle ml-1.5 text-[#8CA69A]" title="Waiting to send" role="status" aria-label="Waiting to send">
                                <Clock3 size={12} />
                              </span>
                            )}
                            {deliveryState === 'failed' && (
                              <button type="button" className="ml-2 text-[11px] text-rose-300 hover:underline" onClick={() => retryMessage(msg.id)}>
                                Failed · Retry
                              </button>
                            )}
                            {msg.editedAt && (
                              <span className="text-[10px] text-[#5B7768] ml-1.5">(edited)</span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Hover Edit / Delete controls for own messages */}
                      {isMine && !isEditing && (
                        <div className="opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1 shrink-0 bg-[#111C16] border border-[rgba(110,231,183,0.16)] rounded-md px-1 py-0.5 shadow-lg">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(msg.id);
                              setEditDraft(msg.body);
                              setConfirmDeleteId(null);
                            }}
                            className="p-1 rounded text-[#7F9B8C] hover:text-white hover:bg-[#1B2D24] cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          {confirmDeleteId === msg.id ? (
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                void onDeleteMessage(msg.id);
                              }}
                              className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-[10px] font-medium text-white cursor-pointer"
                            >
                              Delete?
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(msg.id)}
                              className="p-1 rounded text-[#7F9B8C] hover:text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Floating Jump-to-Bottom / Unread Pill */}
        {(!isAtBottom || unreadCount > 0) && (
          <div className="pointer-events-none absolute bottom-[74px] left-1/2 -translate-x-1/2 z-20">
            <button
              type="button"
              onClick={() => scrollToBottom(true)}
              className="pointer-events-auto h-7 px-3 rounded-full bg-[#13261D] hover:bg-[#1A3528] border border-emerald-400/40 text-xs font-medium text-[#A7F3D0] shadow-[0_8px_24px_rgba(0,0,0,0.6)] inline-flex items-center gap-1.5 cursor-pointer ht-popover"
            >
              <ArrowDown className="w-3.5 h-3.5 text-[#34D399]" />
              <span>
                {unreadCount > 0
                  ? `${unreadCount} new message${unreadCount === 1 ? '' : 's'}`
                  : 'Jump to latest'}
              </span>
            </button>
          </div>
        )}

        {uploadingImg && <div role="status" className="px-4 text-xs text-emerald-200">Preparing and uploading attachment…</div>}
        {/* Bottom Composer with @Mention Autocomplete & Image Paste */}
        <div className="relative p-3 border-t border-[rgba(110,231,183,0.08)] bg-[#0A100D] shrink-0 space-y-2">
          {mentionQuery !== null && mentionCandidates.length > 0 && (
            <div className="absolute bottom-full left-3 right-3 mb-1.5 max-w-xs rounded-lg py-1 z-30 ht-popover">
              <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-[#5C7A6B] border-b border-[rgba(110,231,183,0.08)] mb-1">
                Mention Teammate
              </div>
              {mentionCandidates.map((cand, idx) => (
                <button
                  key={cand.id}
                  type="button"
                  onMouseEnter={() => setMentionIdx(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertMention(cand);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs text-left cursor-pointer ${
                    idx === mentionIdx ? 'bg-[#192B22] text-white' : 'text-[#CFE2D8]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 font-medium truncate">
                    <AtSign className="w-3 h-3 text-[#34D399] shrink-0" />
                    {cand.label}
                  </span>
                  <span className="text-[10px] text-[#668273] truncate">{cand.sub}</span>
                </button>
              ))}
            </div>
          )}

          {pendingImg && (
            <div className="relative inline-block">
              <StudioImage
                src={pendingImg}
                alt="Pending attachment"
                className="h-20 rounded-lg border border-emerald-400/40 bg-[#070B09]"
              />
              <button
                type="button"
                onClick={() => setPendingImg(null)}
                className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          <div className="rounded-xl ht-bar px-2.5 py-2 flex items-end gap-1.5">
            <button
              type="button"
              aria-label={uploadingImg ? 'Uploading image' : 'Attach image'}
              disabled={uploadingImg}
              onClick={() => fileInputRef.current?.click()}
              className="p-1.5 rounded-md text-[#6E8A7B] hover:text-[#34D399] hover:bg-[#17261E] transition-colors cursor-pointer shrink-0 disabled:opacity-40"
            >
              {uploadingImg ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ImagePlus className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                const next = draft ? `${draft} @` : '@';
                setDraft(next);
                setMentionQuery('');
                setMentionIdx(0);
                inputRef.current?.focus();
              }}
              className="p-1.5 rounded-md text-[#6E8A7B] hover:text-[#34D399] hover:bg-[#17261E] transition-colors cursor-pointer shrink-0"
            >
              <AtSign className="w-4 h-4" />
            </button>
            <textarea
              ref={inputRef}
              data-quick-add="true"
              rows={1}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                updateMentionTrigger(e.target.value, e.target.selectionStart ?? e.target.value.length);
              }}
              onPaste={(e) => {
                const file = extractImageFromClipboard(e);
                if (file) {
                  e.preventDefault();
                  void handleAttachImage(file);
                }
              }}
              onKeyDown={(e) => {
                if (mentionQuery !== null && mentionCandidates.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setMentionIdx((i) => (i + 1) % mentionCandidates.length);
                    return;
                  }
                  if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setMentionIdx(
                      (i) => (i - 1 + mentionCandidates.length) % mentionCandidates.length
                    );
                    return;
                  }
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    insertMention(mentionCandidates[mentionIdx]);
                    return;
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setMentionQuery(null);
                    return;
                  }
                }

                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={`Message #${projectName || 'team'} · Ctrl+V image · \`\`\` code`}
              className="flex-1 bg-transparent text-xs text-white placeholder-[#547061] resize-none max-h-28 py-1.5 leading-snug"
            />
            <button
              type="button"
              disabled={(!draft.trim() && !pendingImg) || sending}
              onClick={() => void handleSend()}
              className="h-8 px-3 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold flex items-center gap-1.5 cursor-pointer pixel-btn shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              Send
            </button>
          </div>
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
