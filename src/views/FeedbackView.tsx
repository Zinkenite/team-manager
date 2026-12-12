import { useState } from 'react';
import { ArrowRightCircle, CheckCircle2, ChevronUp, Plus, Trash2 } from 'lucide-react';
import type { ApprovedProject, FeedbackItem } from '../types';
import { InlineEditableText } from '../components/InlineEditableText';

interface FeedbackViewProps {
  items: FeedbackItem[];
  projects: ApprovedProject[];
  currentUserName: string;
  onSaveItem: (item: FeedbackItem) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onConvertToTask: (item: FeedbackItem) => Promise<void>;
}

export function FeedbackView({
  items,
  projects,
  currentUserName,
  onSaveItem,
  onDeleteItem,
  onConvertToTask,
}: FeedbackViewProps) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<FeedbackItem['category']>('gameplay');

  const handleQuickPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    const clean = title.trim();
    setTitle('');
    await onSaveItem({
      id: '',
      projectId: projects[0]?.id ?? null,
      title: clean,
      body: '',
      category,
      status: 'open',
      upvotes: 1,
      author: currentUserName,
      convertedTaskId: null,
      createdAt: '',
    });
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">Feedback Channel</h1>
        <p className="text-xs text-[#858CA3] mt-0.5">
          Type a playtest idea below and hit Enter · Double-click to rename · Convert accepted ideas to tasks in 1 click
        </p>
      </div>

      {/* Zero-Modal Inline Quick-Post Bar */}
      <form
        onSubmit={handleQuickPost}
        className="rounded-xl bg-[#12151E] border border-[#222636] px-4 py-2.5 flex items-center gap-2.5 focus-within:border-[#7C6AF6] transition-colors"
      >
        <Plus className="w-4 h-4 text-[#7C6AF6] shrink-0" />
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Share gameplay feedback or idea — press Enter to post..."
          className="flex-1 bg-transparent text-xs text-white placeholder-[#626980] focus:outline-none"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as FeedbackItem['category'])}
          className="rounded-md bg-[#0D0F16] border border-[#24293B] px-2.5 py-1 text-xs text-white"
        >
          <option value="gameplay">Gameplay</option>
          <option value="art">Art &amp; 3D</option>
          <option value="audio">Audio</option>
          <option value="ux">UI / UX</option>
          <option value="performance">Performance</option>
          <option value="other">Other</option>
        </select>
        <button
          type="submit"
          disabled={!title.trim()}
          className="px-3 py-1 rounded-md bg-[#7C6AF6] hover:bg-[#6B58EB] disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
        >
          Post
        </button>
      </form>

      <div className="space-y-2.5">
        {items.length === 0 ? (
          <div className="rounded-xl bg-[#12151E] border border-[#202433] p-10 text-center text-xs text-[#6E758C]">
            No gameplay feedback items yet.
          </div>
        ) : (
          items.map((item) => (
            <div
              key={item.id}
              className="rounded-xl bg-[#12151E] border border-[#202433] p-4 flex items-start gap-4"
            >
              <button
                onClick={() => onSaveItem({ ...item, upvotes: item.upvotes + 1 })}
                className="flex flex-col items-center justify-center w-12 py-1.5 rounded-lg bg-[#171B26] hover:bg-[#22273A] border border-[#252A3D] text-[#C6CCE0] cursor-pointer shrink-0"
              >
                <ChevronUp className="w-4 h-4 text-[#9B8CFF]" />
                <span className="text-xs font-mono font-semibold tabular-nums">{item.upvotes}</span>
              </button>

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-sm font-medium text-white">
                    <InlineEditableText
                      value={item.title}
                      onSave={(next) => onSaveItem({ ...item, title: next })}
                    />
                  </h3>
                  <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#1B2030] text-[#9EA6BE]">
                    {item.category}
                  </span>
                </div>
                <div className="text-[11px] text-[#6D748B] mt-1">Suggested by {item.author}</div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {item.convertedTaskId ? (
                  <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/15 text-emerald-300 text-[11px]">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Task Created
                  </span>
                ) : (
                  <button
                    onClick={() => onConvertToTask(item)}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1C2030] hover:bg-[#262B42] border border-[#2C324B] text-xs text-[#D5DAF0] cursor-pointer"
                  >
                    <ArrowRightCircle className="w-3.5 h-3.5 text-[#9B8CFF]" />
                    Convert to Task
                  </button>
                )}
                <button
                  onClick={() => onDeleteItem(item.id)}
                  className="p-1.5 text-[#687089] hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
