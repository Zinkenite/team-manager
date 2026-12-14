import { StudioAudio, StudioFile, StudioImage } from '../components/StudioImage';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  Box,
  Clock3,
  AtSign,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Folder,
  FolderOpen,
  GitCommitHorizontal,
  Hash,
  Loader2,
  MessageSquare,
  Paperclip,
  Pencil,
  Reply,
  Send,
  ThumbsUp,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type { ChatMessage, ChatReplyTarget, LivePresenceMember, TeamMemberProfile } from '../types';
import type { ContextMenuState } from '../components/ContextMenu';
import { AutoGrowTextarea } from '../components/AutoGrowTextarea';
import { UserAvatar } from '../components/UserAvatar';
import { ImageLightbox } from '../components/ImageLightbox';
import { formatShortDateTime } from '../lib/format';
import { isMentionedInMessage } from '../lib/notifications';
import {
  extractImagesFromClipboard,
  isAudioFile,
  isBlendFile,
  isImageFile,
  uploadStudioAudio,
  uploadStudioFile,
  uploadStudioImage,
} from '../lib/media';

interface PendingAttachment {
  id: string;
  kind: 'image' | 'audio' | 'file';
  src: string;
  name: string;
}

interface ParsedFolderItem {
  kind: 'image' | 'audio' | 'file';
  name: string;
  src: string;
}

function parseFolderItems(inner: string): ParsedFolderItem[] {
  const items: ParsedFolderItem[] = [];
  for (const line of inner.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      items.push({ kind: 'image', name: imgMatch[1] || 'image', src: imgMatch[2] });
      continue;
    }
    const audioMatch = trimmed.match(/^\[audio:([^\]]*)\]\(([^)]+)\)$/);
    if (audioMatch) {
      items.push({ kind: 'audio', name: audioMatch[1] || 'audio', src: audioMatch[2] });
      continue;
    }
    const fileMatch = trimmed.match(/^\[file:([^\]]*)\]\(([^)]+)\)$/);
    if (fileMatch) {
      items.push({ kind: 'file', name: fileMatch[1] || 'file', src: fileMatch[2] });
    }
  }
  return items;
}

function ChatFolderCard({
  title,
  items,
  onOpenImage,
}: {
  title: string;
  items: ParsedFolderItem[];
  onOpenImage: (src: string, caption?: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const imgCount = items.filter((i) => i.kind === 'image').length;
  const audioCount = items.filter((i) => i.kind === 'audio').length;
  const fileCount = items.filter((i) => i.kind === 'file').length;
  const summaryParts = [
    imgCount > 0 ? `${imgCount} image${imgCount === 1 ? '' : 's'}` : '',
    audioCount > 0 ? `${audioCount} audio` : '',
    fileCount > 0 ? `${fileCount} file${fileCount === 1 ? '' : 's'}` : '',
  ].filter(Boolean);

  return (
    <div className="my-1.5 rounded-xl bg-[#0B1510] border border-[#223E30] overflow-hidden max-w-xl">
      {/* Top Panel: Folder Name + Thumbnail Strip */}
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full text-left px-3 py-2.5 bg-[#0F1E17] hover:bg-[#13261D] transition-colors cursor-pointer"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {expanded ? (
              <FolderOpen className="w-4 h-4 text-[#34D399] shrink-0" />
            ) : (
              <Folder className="w-4 h-4 text-[#34D399] shrink-0" />
            )}
            <span className="text-xs font-semibold text-white truncate">{title}</span>
            <span className="text-[10px] font-mono text-[#789787] shrink-0">
              {summaryParts.join(' · ') || `${items.length} files`}
            </span>
          </div>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#789787] shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#789787] shrink-0" />
          )}
        </div>

        {/* Thumbnail preview strip in top panel */}
        <div className="mt-2 flex flex-wrap gap-1.5">
          {items.map((item, idx) =>
            item.kind === 'image' ? (
              <div
                key={`thumb-${idx}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenImage(item.src, item.name);
                }}
                title={item.name}
                className="h-12 w-12 rounded-md border border-[#2A4D3C] hover:border-[#34D399] overflow-hidden bg-[#070C0A] cursor-pointer shrink-0 transition-colors"
              >
                <StudioImage
                  src={item.src}
                  alt={item.name}
                  className="w-full h-full object-cover"
                />
              </div>
            ) : item.kind === 'audio' ? (
              <div
                key={`thumb-${idx}`}
                title={item.name}
                className="h-12 max-w-[160px] px-2.5 rounded-md border border-[#2A4D3C] bg-[#0A130F] flex items-center gap-1.5 shrink-0"
              >
                <Volume2 className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                <span className="text-[11px] text-[#CFE8DC] truncate">{item.name}</span>
              </div>
            ) : (
              <div
                key={`thumb-${idx}`}
                title={item.name}
                className="h-12 max-w-[170px] px-2.5 rounded-md border border-[#2A4D3C] bg-[#0A130F] flex items-center gap-1.5 shrink-0"
              >
                <Box
                  className={`w-3.5 h-3.5 shrink-0 ${
                    item.name.toLowerCase().endsWith('.blend') ? 'text-orange-400' : 'text-[#34D399]'
                  }`}
                />
                <span className="text-[11px] text-[#CFE8DC] truncate">{item.name}</span>
              </div>
            )
          )}
        </div>
      </button>

      {/* Expanded Full-Size Images, Playable Audio Clips & Files */}
      {expanded && (
        <div className="p-3 border-t border-[#1C3227] space-y-2.5 bg-[#09120E]">
          {imgCount > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {items
                .filter((i) => i.kind === 'image')
                .map((img, idx) => (
                  <div key={`exp-img-${idx}`} className="space-y-1">
                    <StudioImage
                      src={img.src}
                      alt={img.name}
                      onClick={() => onOpenImage(img.src, img.name)}
                      className="max-h-56 w-full object-contain rounded-lg border border-[rgba(110,231,183,0.18)] bg-[#070B09] cursor-pointer hover:opacity-90 transition-opacity"
                    />
                    <div className="text-[10px] font-mono text-[#6E8A7B] truncate px-0.5">
                      {img.name}
                    </div>
                  </div>
                ))}
            </div>
          )}
          {audioCount > 0 && (
            <div className="space-y-2">
              {items
                .filter((i) => i.kind === 'audio')
                .map((aud, idx) => (
                  <StudioAudio key={`exp-aud-${idx}`} src={aud.src} name={aud.name} />
                ))}
            </div>
          )}
          {fileCount > 0 && (
            <div className="space-y-2">
              {items
                .filter((i) => i.kind === 'file')
                .map((f, idx) => (
                  <StudioFile key={`exp-file-${idx}`} src={f.src} name={f.name} />
                ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function summarizeChatBody(body: string): string {
  const flat = body
    .replace(
      /:::commit\[([^|\]]+)\|([^|\]]+)\|([^\]]+)\]\r?\n([\s\S]*?)\r?\n:::/g,
      'Commit $1: $4'
    )
    .replace(/:::folder\[([^\]]+)\][\s\S]*?:::/g, 'Folder: $1')
    .replace(/\[audio:([^\]]*)\]\([^)]+\)/g, 'Audio: $1')
    .replace(/\[file:([^\]]*)\]\([^)]+\)/g, 'File: $1')
    .replace(/!\[[^\]]*\]\([^)]+\)/g, 'Screenshot')
    .replace(/\s+/g, ' ')
    .trim();
  if (!flat) return 'Attachment';
  return flat.length > 120 ? `${flat.slice(0, 117)}…` : flat;
}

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
  isOwner?: boolean;
  onSendMessage: (body: string, replyTo?: ChatReplyTarget | null) => Promise<void>;
  onEditMessage: (id: string, body: string) => Promise<void>;
  onDeleteMessage: (id: string) => Promise<void>;
  onToggleReaction: (id: string, emoji?: string) => Promise<void>;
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
  onOpenImage: (src: string, caption?: string) => void,
  onCopyCode: (code: string) => void
) {
  // Split fenced ```code``` blocks, :::folder[...] ... :::, and :::commit[...] ... ::: bundles first
  const blocks = body.split(
    /(```[\s\S]*?```|:::folder\[[^\]]+\]\r?\n[\s\S]*?\r?\n:::|:::commit\[[^\]]+\]\r?\n[\s\S]*?\r?\n:::)/g
  );
  return blocks.map((block, bIdx) => {
    const commitMatch = block.match(/^:::commit\[([^|\]]+)\|([^|\]]+)\|([^\]]+)\]\r?\n([\s\S]*?)\r?\n:::$/);
    if (commitMatch) {
      const [, shortHash, branch, author, subject] = commitMatch;
      return (
        <div
          key={`cmt-${bIdx}`}
          className="my-1 rounded-xl bg-[#0B1712] border border-[#234433] px-3 py-2 max-w-xl flex items-start gap-2.5"
        >
          <div className="w-7 h-7 rounded-lg bg-[#12281E] border border-[#27513D] flex items-center justify-center shrink-0 mt-0.5">
            <GitCommitHorizontal className="w-3.5 h-3.5 text-[#34D399]" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center flex-wrap gap-1.5 text-[10.5px]">
              <span className="font-mono font-semibold px-1.5 py-0.2 rounded bg-[#142B20] border border-[#295540] text-[#6EE7B7]">
                {shortHash}
              </span>
              <span className="font-mono px-1.5 py-0.2 rounded bg-[#0F2027] border border-sky-500/30 text-sky-300">
                {branch}
              </span>
              <span className="text-[#789787]">
                committed by <span className="text-[#D2E8DD] font-medium">{author}</span>
              </span>
            </div>
            <div className="text-[12.5px] text-[#ECF7F1] font-medium mt-1 break-words">
              {subject.trim()}
            </div>
          </div>
        </div>
      );
    }

    const folderMatch = block.match(/^:::folder\[([^\]]+)\]\r?\n([\s\S]*?)\r?\n:::$/);
    if (folderMatch) {
      const folderTitle = folderMatch[1].trim() || 'Attachments';
      const items = parseFolderItems(folderMatch[2]);
      if (items.length > 0) {
        return (
          <ChatFolderCard
            key={`fld-${bIdx}`}
            title={folderTitle}
            items={items}
            onOpenImage={onOpenImage}
          />
        );
      }
    }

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

    // Split embedded markdown images ![alt](src), audio [audio:name](src), and files [file:name](src)
    const mediaParts = block.split(
      /(!\[[^\]]*\]\([^)]+\)|\[audio:[^\]]*\]\([^)]+\)|\[file:[^\]]*\]\([^)]+\))/g
    );
    return mediaParts.map((part, pIdx) => {
      const imgMatch = part.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
      if (imgMatch) {
        const [, alt, src] = imgMatch;
        return (
          <div key={`img-${bIdx}-${pIdx}`} className="my-1.5">
            <StudioImage
              src={src}
              alt={alt || 'Shared image'}
              onClick={() => onOpenImage(src, alt || undefined)}
              className="max-h-60 max-w-full rounded-lg border border-[rgba(110,231,183,0.18)] bg-[#070B09] cursor-pointer hover:opacity-90 transition-opacity"
            />
          </div>
        );
      }
      const audioMatch = part.match(/^\[audio:([^\]]*)\]\(([^)]+)\)$/);
      if (audioMatch) {
        const [, name, src] = audioMatch;
        return (
          <div key={`aud-${bIdx}-${pIdx}`} className="my-1.5">
            <StudioAudio src={src} name={name || undefined} />
          </div>
        );
      }
      const fileMatch = part.match(/^\[file:([^\]]*)\]\(([^)]+)\)$/);
      if (fileMatch) {
        const [, name, src] = fileMatch;
        return (
          <div key={`file-${bIdx}-${pIdx}`} className="my-1.5">
            <StudioFile src={src} name={name || undefined} />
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
  isOwner,
  onSendMessage,
  onEditMessage,
  onDeleteMessage,
  onToggleReaction,
  onOpenContextMenu,
  onToast,
}: ChatViewProps) {
  useEffect(() => {
    if (focusItem) requestAnimationFrame(() => document.getElementById('chat-' + focusItem)?.scrollIntoView({block:'center'}));
  }, [focusItem]);
  const [draft, setDraft] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<PendingAttachment[]>([]);
  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [sending, setSending] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatReplyTarget | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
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
  const highlightTimerRef = useRef<number | null>(null);

  const messageById = useMemo(
    () => new Map(messages.map((m) => [m.id, m])),
    [messages]
  );

  useEffect(() => {
    setReplyingTo(null);
    setHighlightedId(null);
  }, [teamId]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const startReply = (msg: ChatMessage) => {
    setReplyingTo({
      id: msg.id,
      authorName: msg.authorName,
      preview: summarizeChatBody(msg.body),
    });
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const jumpToMessage = (id: string) => {
    const el = document.getElementById('chat-' + id);
    if (!el) {
      onToast('Original message is older — click "Load earlier messages" to view it.');
      return;
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedId(id);
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedId((curr) => (curr === id ? null : curr));
    }, 1500);
  };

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

  const handleAttachFiles = async (rawFiles: File[]) => {
    const supported = rawFiles.filter(
      (f) => isImageFile(f) || isAudioFile(f) || isBlendFile(f)
    );
    if (supported.length === 0) {
      onToast(
        'Supported attachments: images, audio (.mp3, .wav, .ogg, .flac, .m4a), and .blend files.'
      );
      return;
    }
    setUploadingFiles(true);
    try {
      const uploaded: PendingAttachment[] = [];
      for (const file of supported) {
        const audio = isAudioFile(file);
        const blend = !audio && isBlendFile(file);
        const kind: PendingAttachment['kind'] = audio ? 'audio' : blend ? 'file' : 'image';
        const src = audio
          ? await uploadStudioAudio(file, teamId, 'chat')
          : blend
            ? await uploadStudioFile(file, teamId, 'chat')
            : await uploadStudioImage(file, teamId, 'chat');
        uploaded.push({
          id: crypto.randomUUID(),
          kind,
          src,
          name: (file.name || (audio ? 'audio' : blend ? 'scene.blend' : 'image'))
            .replace(/[\[\]()\r\n]+/g, ' ')
            .trim(),
        });
      }
      setPendingAttachments((prev) => [...prev, ...uploaded]);
    } catch (e) {
      onToast(e instanceof Error ? e.message : String(e));
    } finally {
      setUploadingFiles(false);
    }
  };

  const formatAttachmentToken = (att: PendingAttachment) =>
    att.kind === 'audio'
      ? `[audio:${att.name}](${att.src})`
      : att.kind === 'file'
        ? `[file:${att.name}](${att.src})`
        : `![${att.name}](${att.src})`;

  const handleSend = async () => {
    const clean = draft.trim();
    if ((!clean && pendingAttachments.length === 0) || sending) return;

    let finalBody = clean;
    if (pendingAttachments.length === 1) {
      finalBody = [clean, formatAttachmentToken(pendingAttachments[0])].filter(Boolean).join('\n');
    } else if (pendingAttachments.length > 1) {
      const folderTitle = (clean || `Attachments (${pendingAttachments.length} files)`)
        .replace(/[\r\n\]]+/g, ' ')
        .trim();
      const lines = pendingAttachments.map(formatAttachmentToken).join('\n');
      finalBody = `:::folder[${folderTitle}]\n${lines}\n:::`;
    }

    const replyTarget = replyingTo;
    setSending(true);
    setDraft('');
    setPendingAttachments([]);
    setReplyingTo(null);
    setMentionQuery(null);
    try {
      await onSendMessage(finalBody, replyTarget);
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
        const files = Array.from(e.dataTransfer.files);
        if (files.length > 0) void handleAttachFiles(files);
      }}
      className="h-full max-w-4xl mx-auto w-full flex flex-col gap-3 min-h-0"
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/*,audio/*,.mp3,.wav,.ogg,.flac,.m4a,.aac,.opus,.blend"
        className="hidden"
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          if (files.length > 0) void handleAttachFiles(files);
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
              const hasReply = Boolean(msg.replyToId || msg.replyToAuthor || msg.replyToPreview);
              const replyTarget = msg.replyToId ? messageById.get(msg.replyToId) : undefined;
              const isGrouped =
                !hasReply &&
                Boolean(prev) &&
                prev!.userId === msg.userId &&
                new Date(msg.createdAt).getTime() - new Date(prev!.createdAt).getTime() <
                  5 * 60 * 1000 &&
                msg.id !== firstUnreadId;
              const isMine = Boolean(currentUserId && msg.userId === currentUserId);
              const canDelete = isMine || Boolean(isOwner);
              const deliveryState = isMine ? delivery(msg.id) : null;
              const isEditing = editingId === msg.id;
              const repliedToMe = Boolean(
                !isMine && currentUserId && replyTarget?.userId === currentUserId
              );
              const mentionsMe =
                (!isMine && isMentionedInMessage(msg.body, currentUserName)) || repliedToMe;
              const isHighlighted = focusItem === msg.id || highlightedId === msg.id;

              return (
                <div
                  key={msg.id}
                  id={'chat-' + msg.id}
                  className={`rounded-lg transition-colors duration-300 ${
                    isHighlighted ? 'bg-emerald-500/15 ring-1 ring-emerald-400/35' : ''
                  }`}
                >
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
                      if ((e.target as HTMLElement | null)?.closest('input, textarea, img')) return;
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenContextMenu({
                        x: e.clientX,
                        y: e.clientY,
                        title: msg.authorName,
                        items: [
                          {
                            id: 'reply',
                            label: 'Reply',
                            icon: <Reply className="w-3.5 h-3.5" />,
                            onSelect: () => startReply(msg),
                          },
                          {
                            id: 'copy',
                            label: 'Copy Message',
                            icon: <Copy className="w-3.5 h-3.5" />,
                            dividerBefore: true,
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
                              ]
                            : []),
                          ...(canDelete
                            ? [
                                {
                                  id: 'delete',
                                  label: 'Delete Message',
                                  icon: <Trash2 className="w-3.5 h-3.5" />,
                                  danger: true,
                                  dividerBefore: !isMine,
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
                    {hasReply && (() => {
                      const replyAuthor = replyTarget?.authorName ?? msg.replyToAuthor ?? 'Teammate';
                      const replyPreview = replyTarget
                        ? summarizeChatBody(replyTarget.body)
                        : msg.replyToPreview || 'Original message';
                      return msg.replyToId ? (
                        <button
                          type="button"
                          onClick={() => jumpToMessage(msg.replyToId!)}
                          title="Jump to original message"
                          className="flex items-center gap-1.5 pl-4 mb-1 max-w-full text-left text-[11px] text-[#7D9B8B] hover:text-white transition-colors cursor-pointer group/reply"
                        >
                          <span className="w-4 h-3 border-l-2 border-t-2 border-[#2A4D3C] group-hover/reply:border-[#34D399] rounded-tl-md shrink-0 mt-1 transition-colors" />
                          <Reply className="w-3 h-3 text-[#34D399] shrink-0" />
                          <span className="font-semibold text-[#A7F3D0] shrink-0">
                            {replyAuthor}
                          </span>
                          <span className="truncate opacity-85">{replyPreview}</span>
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5 pl-4 mb-1 max-w-full text-[11px] text-[#5F7B6D]">
                          <span className="w-4 h-3 border-l-2 border-t-2 border-[#223B2E] rounded-tl-md shrink-0 mt-1" />
                          <Reply className="w-3 h-3 shrink-0 opacity-70" />
                          <span className="font-medium shrink-0">{replyAuthor}</span>
                          <span className="truncate italic">{replyPreview}</span>
                          <span className="text-[10px] font-mono opacity-60 shrink-0">(deleted)</span>
                        </div>
                      );
                    })()}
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
                            <AutoGrowTextarea
                              autoFocus
                              maxHeight={144}
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape' && replyingTo) {
                  e.preventDefault();
                  setReplyingTo(null);
                  return;
                }

                if (e.key === 'Enter' && !e.shiftKey) {
                                  e.preventDefault();
                                  void handleSaveEdit(msg.id);
                                } else if (e.key === 'Escape') {
                                  setEditingId(null);
                                }
                              }}
                              className="w-full min-h-[32px] rounded-lg ht-input px-2.5 pr-9 py-1.5 text-xs text-white leading-snug"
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
                              (src, caption) =>
                                setLightbox({
                                  src,
                                  caption:
                                    caption ||
                                    `${msg.authorName} · ${formatShortDateTime(msg.createdAt)}`,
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

                        {!isEditing && (msg.reactions?.length ?? 0) > 0 && (() => {
                          const byEmoji = new Map<string, { userId: string; userName: string }[]>();
                          for (const r of msg.reactions ?? []) {
                            const list = byEmoji.get(r.emoji) ?? [];
                            list.push({ userId: r.userId, userName: r.userName });
                            byEmoji.set(r.emoji, list);
                          }
                          return (
                            <div className="flex flex-wrap items-center gap-1.5 mt-1">
                              {Array.from(byEmoji.entries()).map(([emoji, reactors]) => {
                                const mine = Boolean(
                                  currentUserId && reactors.some((r) => r.userId === currentUserId)
                                );
                                return (
                                  <button
                                    key={emoji}
                                    type="button"
                                    onClick={() => void onToggleReaction(msg.id, emoji)}
                                    title={reactors.map((r) => r.userName).join(', ')}
                                    className={`inline-flex items-center gap-1 h-5 px-2 rounded-full text-[11px] font-mono border cursor-pointer transition-colors ${
                                      mine
                                        ? 'bg-[#122D21] border-[#2E7D57] text-[#8CE6BD]'
                                        : 'bg-[#0F1A14] border-[#21362B] text-[#9EB9AA] hover:border-[#2E5440] hover:text-white'
                                    }`}
                                  >
                                    <span>{emoji}</span>
                                    <span>{reactors.length}</span>
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })()}
                      </div>

                      {/* Hover Reaction & Message Controls */}
                      {!isEditing && (() => {
                        const thumbsReacted = Boolean(
                          currentUserId &&
                            (msg.reactions ?? []).some(
                              (r) => r.emoji === '👍' && r.userId === currentUserId
                            )
                        );
                        return (
                          <div className="opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1 shrink-0 bg-[#111C16] border border-[rgba(110,231,183,0.16)] rounded-md px-1 py-0.5 shadow-lg">
                            <button
                              type="button"
                              title="Reply"
                              aria-label="Reply to message"
                              onClick={() => startReply(msg)}
                              className="p-1 rounded text-[#7F9B8C] hover:text-[#6EE7B7] hover:bg-[#1B2D24] transition-colors cursor-pointer"
                            >
                              <Reply className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              title="React 👍"
                              onClick={() => void onToggleReaction(msg.id, '👍')}
                              className={`p-1 rounded transition-colors cursor-pointer ${
                                thumbsReacted
                                  ? 'text-[#34D399] bg-[#163426]'
                                  : 'text-[#7F9B8C] hover:text-[#6EE7B7] hover:bg-[#1B2D24]'
                              }`}
                            >
                              <ThumbsUp className="w-3 h-3" />
                            </button>
                            {isMine && (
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
                            )}
                            {canDelete &&
                              (confirmDeleteId === msg.id ? (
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
                              ))}
                          </div>
                        );
                      })()}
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

        {uploadingFiles && <div role="status" className="px-4 py-1 text-xs text-emerald-200">Preparing and uploading attachments…</div>}
        {/* Bottom Composer with @Mention Autocomplete & Multi-Attachment Staging Panel */}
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

          {replyingTo && (
            <div className="rounded-lg bg-[#0E1A14] border border-[#223C2F] border-l-2 border-l-[#34D399] px-2.5 py-1.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 text-xs">
                <Reply className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                <span className="text-[#88A696] shrink-0">Replying to</span>
                <span className="font-semibold text-[#A7F3D0] shrink-0">
                  {replyingTo.authorName}
                </span>
                <span className="text-[#789787] truncate">{replyingTo.preview}</span>
              </div>
              <button
                type="button"
                aria-label="Cancel reply"
                title="Cancel reply (Esc)"
                onClick={() => setReplyingTo(null)}
                className="p-0.5 rounded text-[#789787] hover:text-white hover:bg-[#17281F] transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {pendingAttachments.length > 0 && (
            <div className="rounded-lg bg-[#0E1A14] border border-[#223C2F] p-2 space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px] px-1">
                <span className="flex items-center gap-1.5 text-[#A7F3D0] font-medium min-w-0">
                  {pendingAttachments.length >= 2 && (
                    <Folder className="w-3.5 h-3.5 text-[#34D399] shrink-0" />
                  )}
                  <span className="truncate">
                    {pendingAttachments.length === 1
                      ? '1 attachment ready'
                      : `${pendingAttachments.length} attachments · Typed message will be the folder name`}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setPendingAttachments([])}
                  className="text-[10.5px] text-[#789787] hover:text-rose-300 cursor-pointer shrink-0"
                >
                  Clear all
                </button>
              </div>
              <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                {pendingAttachments.map((att) => (
                  <div key={att.id} className="relative shrink-0 pt-1 pr-1">
                    {att.kind === 'image' ? (
                      <div className="h-14 w-14 rounded-md border border-emerald-400/35 bg-[#070B09] overflow-hidden">
                        <StudioImage
                          src={att.src}
                          alt={att.name}
                          className="w-full h-full object-cover"
                        />
                      </div>
                    ) : att.kind === 'audio' ? (
                      <div className="h-14 w-44 rounded-md border border-emerald-400/35 bg-[#070B09] px-2.5 flex items-center gap-2">
                        <Volume2 className="w-4 h-4 text-[#34D399] shrink-0" />
                        <div className="min-w-0">
                          <div className="text-[11px] text-[#E2F1E9] font-medium truncate">
                            {att.name}
                          </div>
                          <div className="text-[9.5px] font-mono text-[#6EE7B7]">AUDIO</div>
                        </div>
                      </div>
                    ) : (
                      <div className="h-14 w-44 rounded-md border border-orange-400/35 bg-[#070B09] px-2.5 flex items-center gap-2">
                        <Box className="w-4 h-4 text-orange-400 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-[11px] text-[#E2F1E9] font-medium truncate">
                            {att.name}
                          </div>
                          <div className="text-[9.5px] font-mono text-orange-300">
                            {att.name.toLowerCase().endsWith('.blend') ? '.BLEND' : 'FILE'}
                          </div>
                        </div>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setPendingAttachments((prev) => prev.filter((x) => x.id !== att.id))
                      }
                      title="Remove attachment"
                      className="absolute top-0 right-0 w-4 h-4 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-xl ht-bar px-2.5 py-2 flex items-end gap-1.5">
            <button
              type="button"
              aria-label={uploadingFiles ? 'Uploading attachments' : 'Attach images, audio, or .blend files'}
              title="Attach images, audio, or .blend files"
              disabled={uploadingFiles}
              onClick={() => fileInputRef.current?.click()}
              className="p-1.5 rounded-md text-[#6E8A7B] hover:text-[#34D399] hover:bg-[#17261E] transition-colors cursor-pointer shrink-0 disabled:opacity-40"
            >
              {uploadingFiles ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Paperclip className="w-4 h-4" />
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
            <AutoGrowTextarea
              ref={inputRef}
              maxHeight={144}
              data-quick-add="true"
              rows={1}
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value);
                updateMentionTrigger(e.target.value, e.target.selectionStart ?? e.target.value.length);
              }}
              onPaste={(e) => {
                const files = extractImagesFromClipboard(e);
                if (files.length > 0) {
                  e.preventDefault();
                  void handleAttachFiles(files);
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

                if (e.key === 'Escape' && replyingTo) {
                  e.preventDefault();
                  setReplyingTo(null);
                  return;
                }

                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={`Message #${projectName || 'team'} · Drop images, audio, or .blend · Ctrl+V · \`\`\` code`}
              className="flex-1 bg-transparent text-xs text-white placeholder-[#547061] pr-8 py-1.5 leading-snug"
            />
            <button
              type="button"
              disabled={(!draft.trim() && pendingAttachments.length === 0) || sending}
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
