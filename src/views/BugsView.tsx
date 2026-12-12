import { useState } from 'react';
import { Bug, MessageSquare, Plus, Send, Trash2 } from 'lucide-react';
import type { ApprovedProject, BugReport } from '../types';
import { InlineEditableText } from '../components/InlineEditableText';
import { formatShortDateTime } from '../lib/format';

interface BugsViewProps {
  bugs: BugReport[];
  projects: ApprovedProject[];
  currentUserName: string;
  onSaveBug: (bug: BugReport) => Promise<void>;
  onDeleteBug: (id: string) => Promise<void>;
}

const SEVERITY_ORDER: BugReport['severity'][] = ['low', 'medium', 'high', 'critical'];

const SEVERITY_BADGE: Record<BugReport['severity'], string> = {
  critical: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  high: 'bg-orange-500/15 text-orange-300 border-orange-500/35',
  medium: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  low: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/35',
};

export function BugsView({
  bugs,
  projects,
  currentUserName,
  onSaveBug,
  onDeleteBug,
}: BugsViewProps) {
  const [selectedId, setSelectedId] = useState<string | null>(bugs[0]?.id ?? null);
  const [quickTitle, setQuickTitle] = useState('');
  const [quickSeverity, setQuickSeverity] = useState<BugReport['severity']>('high');
  const [commentText, setCommentText] = useState('');

  const selected = bugs.find((b) => b.id === selectedId) ?? bugs[0] ?? null;

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = quickTitle.trim();
    if (!title) return;
    setQuickTitle('');
    const newId = crypto.randomUUID();
    await onSaveBug({
      id: newId,
      projectId: projects[0]?.id ?? null,
      title,
      severity: quickSeverity,
      status: 'open',
      reproSteps: '',
      expectedBehavior: '',
      assignee: 'Unassigned',
      reporter: currentUserName,
      comments: [],
      createdAt: new Date().toISOString(),
    });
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
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">Bugs Channel</h1>
        <p className="text-xs text-[#858CA3] mt-0.5">
          Type a bug below and press Enter · Double-click any title to rename · Click severity to cycle
        </p>
      </div>

      {/* Zero-Modal Inline Quick-Report Bar */}
      <form
        onSubmit={handleQuickCreate}
        className="rounded-xl bg-[#12151E] border border-[#222636] px-4 py-2.5 flex items-center gap-2.5 focus-within:border-[#7C6AF6] transition-colors"
      >
        <Plus className="w-4 h-4 text-[#7C6AF6] shrink-0" />
        <input
          type="text"
          value={quickTitle}
          onChange={(e) => setQuickTitle(e.target.value)}
          placeholder="Report a bug — type title and press Enter..."
          className="flex-1 bg-transparent text-xs text-white placeholder-[#626980] focus:outline-none"
        />
        <select
          value={quickSeverity}
          onChange={(e) => setQuickSeverity(e.target.value as BugReport['severity'])}
          className="rounded-md bg-[#0D0F16] border border-[#24293B] px-2.5 py-1 text-xs text-white"
        >
          <option value="critical">Critical</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <button
          type="submit"
          disabled={!quickTitle.trim()}
          className="px-3 py-1 rounded-md bg-[#7C6AF6] hover:bg-[#6B58EB] disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
        >
          Report
        </button>
      </form>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        {/* Bug list */}
        <div className="lg:col-span-2 rounded-xl bg-[#12151E] border border-[#202433] divide-y divide-[#1C202E] max-h-[600px] overflow-y-auto">
          {bugs.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#6E758C]">
              No bugs reported yet. Type above and hit Enter to log one.
            </div>
          ) : (
            bugs.map((b) => (
              <div
                key={b.id}
                onClick={() => setSelectedId(b.id)}
                className={`p-3.5 transition-colors cursor-pointer ${
                  selected?.id === b.id ? 'bg-[#191D2B]' : 'hover:bg-[#151822]'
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
                  <span className="text-[10px] uppercase font-mono text-[#7C839B]">{b.status}</span>
                </div>
                <div className="text-xs font-medium text-white mt-2">
                  <InlineEditableText
                    value={b.title}
                    onSave={(next) => onSaveBug({ ...b, title: next })}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#70778E] mt-2">
                  <span>{b.assignee}</span>
                  <span className="inline-flex items-center gap-1">
                    <MessageSquare className="w-3 h-3" /> {b.comments.length}
                  </span>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Inline-Editable Detail & Thread */}
        <div className="lg:col-span-3 rounded-xl bg-[#12151E] border border-[#202433] p-5 flex flex-col justify-between min-h-[440px]">
          {selected ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      onClick={(e) => cycleSeverity(e, selected)}
                      className={`text-[10px] uppercase px-1.5 py-0.5 rounded border cursor-pointer ${SEVERITY_BADGE[selected.severity]}`}
                    >
                      {selected.severity}
                    </button>
                    <span className="text-[11px] text-[#7A8199]">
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
                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={selected.status}
                    onChange={(e) =>
                      onSaveBug({
                        ...selected,
                        status: e.target.value as BugReport['status'],
                      })
                    }
                    className="rounded-lg bg-[#0D0F16] border border-[#24293B] px-2.5 py-1 text-xs text-white"
                  >
                    <option value="open">Open</option>
                    <option value="triaged">Triaged</option>
                    <option value="in_progress">In Progress</option>
                    <option value="fixed">Fixed</option>
                    <option value="closed">Closed</option>
                  </select>
                  <button
                    onClick={() => onDeleteBug(selected.id)}
                    className="p-1.5 rounded text-[#6B728A] hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] uppercase tracking-wider text-[#6F768E] mb-1">
                    Reproduction Steps (auto-saves)
                  </label>
                  <textarea
                    key={selected.id + '-repro'}
                    rows={3}
                    defaultValue={selected.reproSteps}
                    onBlur={(e) => {
                      if (e.target.value !== selected.reproSteps) {
                        void onSaveBug({ ...selected, reproSteps: e.target.value });
                      }
                    }}
                    placeholder="1. Cast spell near wall..."
                    className="w-full rounded-lg bg-[#0D0F16] border border-[#1E2231] p-2.5 text-xs text-[#CED3E6] placeholder-[#565D75] focus:outline-none focus:border-[#7C6AF6]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] uppercase tracking-wider text-[#6F768E] mb-1">
                    Expected Behavior (auto-saves)
                  </label>
                  <textarea
                    key={selected.id + '-exp'}
                    rows={3}
                    defaultValue={selected.expectedBehavior}
                    onBlur={(e) => {
                      if (e.target.value !== selected.expectedBehavior) {
                        void onSaveBug({ ...selected, expectedBehavior: e.target.value });
                      }
                    }}
                    placeholder="Player should stop cleanly at collision boundary..."
                    className="w-full rounded-lg bg-[#0D0F16] border border-[#1E2231] p-2.5 text-xs text-[#CED3E6] placeholder-[#565D75] focus:outline-none focus:border-[#7C6AF6]"
                  />
                </div>
              </div>

              {/* Thread */}
              <div className="space-y-2.5 pt-2 border-t border-[#1E2230]">
                <div className="text-xs font-semibold text-[#C8CEE2]">
                  Discussion ({selected.comments.length})
                </div>
                <div className="space-y-2 max-h-44 overflow-y-auto">
                  {selected.comments.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-lg bg-[#0E1118] border border-[#1D2130] px-3.5 py-2 text-xs"
                    >
                      <div className="flex items-center justify-between text-[11px] text-[#7D849C]">
                        <span className="font-medium text-[#B8BFE0]">{c.author}</span>
                        <span>{formatShortDateTime(c.createdAt)}</span>
                      </div>
                      <p className="text-[#DDE1EE] mt-1">{c.body}</p>
                    </div>
                  ))}
                </div>
                <form onSubmit={handleAddComment} className="flex gap-2">
                  <input
                    type="text"
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder="Add a comment or debug note..."
                    className="flex-1 rounded-lg bg-[#0D0F16] border border-[#24293B] px-3 py-2 text-xs text-white focus:outline-none focus:border-[#7C6AF6]"
                  />
                  <button
                    type="submit"
                    className="px-3 py-2 rounded-lg bg-[#7C6AF6] hover:bg-[#6B58EB] text-white cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-xs text-[#6B728A] gap-2">
              <Bug className="w-6 h-6 text-[#3E455C]" />
              <span>Select a bug report or type one above</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
