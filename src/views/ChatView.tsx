import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AtSign,
  Check,
  Copy,
  Hash,
  MessageSquare,
  Pencil,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type { ChatMessage, TeamMemberProfile } from '../types';
import type { ContextMenuState } from '../components/ContextMenu';
import { formatShortDateTime } from '../lib/format';
import { isMentionedInMessage } from '../lib/notifications';

interface ChatViewProps {
  projectName: string;
  messages: ChatMessage[];
  roster: TeamMemberProfile[];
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

function renderMessageWithMentions(body: string, myName: string) {
  const parts = body.split(/(@[A-Za-z0-9_.-]+)/g);
  const myLower = myName.trim().toLowerCase();
  const myFirst = myLower.split(/\s+/)[0];

  return parts.map((part, idx) => {
    if (!part.startsWith('@') || part.length < 2) {
      return <span key={idx}>{part}</span>;
    }
    const token = part.slice(1).toLowerCase();
    const isMeOrAll =
      token === 'all' || token === 'everyone' || token === myLower || token === myFirst;
    return (
      <span
        key={idx}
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
}

export function ChatView({
  projectName,
  messages,
  roster,
  currentUserId,
  currentUserName,
  onSendMessage,
  onEditMessage,
  onDeleteMessage,
  onOpenContextMenu,
  onToast,
}: ChatViewProps) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // @mention autocomplete state
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionIdx, setMentionIdx] = useState(0);

  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const prevLenRef = useRef(0);

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    if (messages.length !== prevLenRef.current) {
      prevLenRef.current = messages.length;
      requestAnimationFrame(() => {
        if (listRef.current) {
          listRef.current.scrollTop = listRef.current.scrollHeight;
        }
      });
    }
  }, [messages.length]);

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

  const handleSend = async () => {
    const clean = draft.trim();
    if (!clean || sending) return;
    setSending(true);
    setDraft('');
    setMentionQuery(null);
    try {
      await onSendMessage(clean);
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

  return (
    <div className="h-full max-w-4xl mx-auto w-full flex flex-col gap-3 min-h-0">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#12241B] border border-[#244434] flex items-center justify-center shrink-0">
            <Hash className="w-4 h-4 text-[#34D399]" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-semibold tracking-tight text-white truncate">
              {projectName || 'Team'} Chat
            </h1>
            <p className="text-[11px] text-[#779384]">
              Live studio chat · Type <span className="font-mono text-[#A7F3D0]">@</span> to mention a teammate
            </p>
          </div>
        </div>
        <span className="text-[11px] font-mono text-[#6E8A7B] shrink-0">
          {roster.length || 1} member{(roster.length || 1) === 1 ? '' : 's'}
        </span>
      </div>

      {/* Main Message Container (fills remaining height cleanly) */}
      <div className="flex-1 min-h-0 rounded-xl bg-[#0D1411] border border-[#1F3228] flex flex-col overflow-hidden pixel-surface">
        {/* Scrollable Message Feed */}
        <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-1">
          {messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center gap-2 py-10">
              <div className="w-10 h-10 rounded-xl bg-[#13251C] border border-[#223C2F] flex items-center justify-center">
                <MessageSquare className="w-5 h-5 text-[#34D399]" />
              </div>
              <div className="text-sm font-medium text-white">Welcome to #{projectName || 'team'}</div>
              <p className="text-xs text-[#6E8A7B] max-w-sm">
                Start chatting with your team. Use <span className="font-mono text-[#A7F3D0]">@name</span> or{' '}
                <span className="font-mono text-[#A7F3D0]">@all</span> to ping teammates directly.
              </p>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const prev = idx > 0 ? messages[idx - 1] : null;
              const isGrouped =
                Boolean(prev) &&
                prev!.userId === msg.userId &&
                new Date(msg.createdAt).getTime() - new Date(prev!.createdAt).getTime() <
                  5 * 60 * 1000;
              const isMine = Boolean(currentUserId && msg.userId === currentUserId);
              const isEditing = editingId === msg.id;
              const mentionsMe = !isMine && isMentionedInMessage(msg.body, currentUserName);

              return (
                <div
                  key={msg.id}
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
                      <div className="w-8 h-8 rounded-md bg-[#1A2D23] border border-[#294537] flex items-center justify-center text-[11px] font-mono font-semibold text-[#A7F3D0] shrink-0 mt-0.5">
                        {msg.authorName.slice(0, 2).toUpperCase()}
                      </div>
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
                          {renderMessageWithMentions(msg.body, currentUserName)}
                          {msg.editedAt && (
                            <span className="text-[10px] text-[#5B7768] ml-1.5">(edited)</span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Hover Edit / Delete controls for own messages */}
                    {isMine && !isEditing && (
                      <div className="opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1 shrink-0 bg-[#0E1713] border border-[#22382C] rounded-md px-1 py-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(msg.id);
                            setEditDraft(msg.body);
                            setConfirmDeleteId(null);
                          }}
                          title="Edit message"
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
                            title="Delete message"
                            className="p-1 rounded text-[#7F9B8C] hover:text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Bottom Composer with @Mention Autocomplete */}
        <div className="relative p-3 border-t border-[#1A2B22] bg-[#0A100D] shrink-0">
          {mentionQuery !== null && mentionCandidates.length > 0 && (
            <div className="absolute bottom-full left-3 right-3 mb-1.5 max-w-xs rounded-lg bg-[#0E1713] border border-[#253F31] shadow-2xl py-1 z-30 pixel-surface">
              <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-[#5C7A6B] border-b border-[#1A2C23] mb-1">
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

          <div className="rounded-xl ht-bar px-3 py-2 flex items-end gap-2">
            <button
              type="button"
              onClick={() => {
                const next = draft ? `${draft} @` : '@';
                setDraft(next);
                setMentionQuery('');
                setMentionIdx(0);
                inputRef.current?.focus();
              }}
              title="Mention a teammate (@)"
              className="p-1.5 rounded-md text-[#6E8A7B] hover:text-[#34D399] hover:bg-[#17261E] transition-colors cursor-pointer shrink-0"
            >
              <AtSign className="w-4 h-4" />
            </button>
            <textarea
              ref={inputRef}
              rows={1}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                updateMentionTrigger(e.target.value, e.target.selectionStart ?? e.target.value.length);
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
              placeholder={`Message #${projectName || 'team'}... (Enter to send, Shift+Enter for newline)`}
              className="flex-1 bg-transparent text-xs text-white placeholder-[#547061] resize-none max-h-28 py-1.5 leading-snug"
            />
            <button
              type="button"
              disabled={!draft.trim() || sending}
              onClick={() => void handleSend()}
              className="h-8 px-3 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold flex items-center gap-1.5 cursor-pointer pixel-btn shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              Send
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
