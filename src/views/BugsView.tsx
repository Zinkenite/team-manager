import { useMemo, useState } from 'react';
import { Bug, CheckCircle2, Flag, MessageSquare, Plus, Search, Send, Trash2, User } from 'lucide-react';
import type { ApprovedProject, BugReport, TeamMemberProfile } from '../types';
import { InlineEditableText } from '../components/InlineEditableText';
import { SelectDropdown } from '../components/SelectDropdown';
import type { ContextMenuState } from '../components/ContextMenu';
import { formatShortDateTime } from '../lib/format';

interface BugsViewProps {
  bugs: BugReport[];
  projects: ApprovedProject[];
  roster: TeamMemberProfile[];
  currentUserName: string;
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
  bugs,
  projects,
  roster,
  currentUserName,
  onSaveBug,
  onDeleteBug,
  onOpenContextMenu,
}: BugsViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(bugs[0]?.id ?? null);
  const [filter, setFilter] = useState<BugFilter>('open');
  const [search, setSearch] = useState('');
  const [quickTitle, setQuickTitle] = useState('');
  const [quickSeverity, setQuickSeverity] = useState<BugReport['severity']>('high');
  const [quickAssignee, setQuickAssignee] = useState('All');
  const [commentText, setCommentText] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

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

  const openCount = bugs.filter((b) => b.status !== 'fixed' && b.status !== 'closed').length;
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

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected || !commentText.trim()) return;
    await onSaveBug({
      ...selected,
      comments: [
        ...selected.comments,
        {
          id: crypto.randomUUID(),
          author: currentUserName,
          body: commentText.trim(),
          createdAt: new Date().toISOString(),
        },
      ],
    });
    setCommentText('');
  };

  const cycleSeverity = (e: React.MouseEvent, bug: BugReport) => {
    e.stopPropagation();
    const next = SEVERITY_ORDER[(SEVERITY_ORDER.indexOf(bug.severity) + 1) % SEVERITY_ORDER.length];
    void onSaveBug({ ...bug, severity: next });
  };

  return (
    <div className="h-full min-h-[480px] max-w-6xl mx-auto w-full flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">Bugs Channel</h1>
          <p className="text-xs text-[#779384] mt-0.5">
            Type a bug below and press Enter · Double-click any title to rename · Click severity to cycle
          </p>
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
          <div className="h-8 flex items-center rounded-lg bg-[#0D1511] border border-[#21362B] p-0.5">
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
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder="Report a bug — type title and press Enter..."
          className="flex-1 bg-transparent text-xs text-white placeholder-[#547061]"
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
        <div className="lg:col-span-2 rounded-xl bg-[#101814] border border-[#1F3228] divide-y divide-[#1A2B22] h-full min-h-0 overflow-y-auto pixel-surface">
          {filteredBugs.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#607C6D]">
              {bugs.length === 0
                ? 'No bugs reported yet. Type above and hit Enter to log one.'
                : 'No bugs match this filter.'}
            </div>
          ) : (
            filteredBugs.map((b) => (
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
                  selected?.id === b.id ? 'bg-[#17261E]' : 'hover:bg-[#131D18]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    onClick={(e) => cycleSeverity(e, b)}
                    title="Click to cycle severity"
                    className={`text-[10px] uppercase px-1.5 py-0.5 rounded border cursor-pointer ${SEVERITY_BADGE[b.severity]}`}
                  >
                    {b.severity}
                  </button>
                  <span className="text-[10px] uppercase font-mono text-[#6E8A7B]">
                    {b.status.replace('_', ' ')}
                  </span>
                </div>
                <div className="text-xs font-medium text-white mt-2">
                  <InlineEditableText
                    value={b.title}
                    onSave={(next) => onSaveBug({ ...b, title: next })}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#627E6F] mt-2">
                  <span>{b.assignee}</span>
                  <span className="inline-flex items-center gap-1">
                    <MessageSquare className="w-3 h-3" /> {b.comments.length}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Clean Single Description + Threaded Discussion */}
        <div className="lg:col-span-3 rounded-xl bg-[#101814] border border-[#1F3228] p-4 flex flex-col justify-between h-full min-h-0 overflow-y-auto pixel-surface">
          {selected ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      onClick={(e) => cycleSeverity(e, selected)}
                      className={`text-[10px] uppercase px-1.5 py-0.5 rounded border cursor-pointer ${SEVERITY_BADGE[selected.severity]}`}
                    >
                      {selected.severity}
                    </button>
                    <span className="text-[11px] text-[#6C8879]">
                      Reported by {selected.reporter} · {formatShortDateTime(selected.createdAt)}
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
                  {/* Assignee Picker */}
                  <SelectDropdown
                    size="sm"
                    value={selected.assignee}
                    options={assigneeOptions.map((name) => ({ value: name, label: name }))}
                    onChange={(val) => void onSaveBug({ ...selected, assignee: val })}
                    icon={<User className="w-3 h-3" />}
                    menuMinWidth={145}
                  />

                  {/* Status Picker */}
                  <SelectDropdown
                    size="sm"
                    value={selected.status}
                    options={[
                      { value: 'open', label: 'Open', dotColor: '#38BDF8' },
                      { value: 'triaged', label: 'Triaged', dotColor: '#A78BFA' },
                      { value: 'in_progress', label: 'In Progress', dotColor: '#FBBF24' },
                      { value: 'fixed', label: 'Fixed', dotColor: '#34D399' },
                      { value: 'closed', label: 'Closed', dotColor: '#71717A' },
                    ]}
                    onChange={(val) =>
                      void onSaveBug({
                        ...selected,
                        status: val as BugReport['status'],
                      })
                    }
                    menuMinWidth={135}
                  />

                  {/* Safe 2-Click Delete */}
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
                      title="Delete bug"
                      className="p-1.5 rounded text-[#5D796A] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-[11px] uppercase tracking-wider text-[#617D6E] mb-1.5">
                  Description
                </label>
                <textarea
                  key={selected.id + '-desc'}
                  rows={5}
                  defaultValue={selected.description}
                  onBlur={(e) => {
                    if (e.target.value !== selected.description) {
                      void onSaveBug({ ...selected, description: e.target.value });
                    }
                  }}
                  placeholder="Describe the bug, what happened, or paste error logs..."
                  className="w-full rounded-lg ht-input p-3 text-xs text-[#C4DACF] placeholder-[#486355]"
                />
              </div>

              {/* Thread */}
              <div className="space-y-2.5 pt-2 border-t border-[#1D2F25]">
                <div className="text-xs font-semibold text-[#BDD5C8]">
                  Discussion ({selected.comments.length})
                </div>
                <div className="space-y-2 max-h-44 overflow-y-auto">
                  {selected.comments.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-lg bg-[#0B120E] border border-[#1B2D24] px-3.5 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between text-[11px] text-[#6F8B7C]">
                        <span className="font-medium text-[#A9C4B6]">{c.author}</span>
                        <span>{formatShortDateTime(c.createdAt)}</span>
                      </div>
                      <p className="text-[#D7E8DF] mt-1">{c.body}</p>
                    </div>
                  ))}
                </div>
                <form onSubmit={handleAddComment} className="flex gap-2">
                  <input
                    type="text"
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder="Add a comment or debug note..."
                    className="flex-1 h-8 rounded-lg ht-input px-3 text-xs text-white placeholder-[#486355]"
                  />
                  <button
                    type="submit"
                    disabled={!commentText.trim()}
                    className="h-8 px-3.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] cursor-pointer pixel-btn"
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
    </div>
  );
}
