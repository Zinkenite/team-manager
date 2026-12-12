import { useEffect, useRef, useState } from 'react';
import { ArrowRightCircle, CheckCircle2, GripVertical, Plus, Trash2 } from 'lucide-react';
import type { ApprovedProject, FeedbackItem } from '../types';
import { InlineEditableText } from '../components/InlineEditableText';

interface FeedbackViewProps {
  items: FeedbackItem[];
  projects: ApprovedProject[];
  currentUserName: string;
  onSaveItem: (item: FeedbackItem) => Promise<void>;
  onReorderItems: (reordered: FeedbackItem[]) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onConvertToTask: (item: FeedbackItem) => Promise<void>;
}

interface FeedbackPointerDrag {
  item: FeedbackItem;
  startX: number;
  startY: number;
  x: number;
  y: number;
  offsetX: number;
  offsetY: number;
  width: number;
  active: boolean;
}

export function FeedbackView({
  items,
  projects,
  currentUserName,
  onSaveItem,
  onReorderItems,
  onDeleteItem,
  onConvertToTask,
}: FeedbackViewProps) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<FeedbackItem['category']>('gameplay');

  const [drag, setDrag] = useState<FeedbackPointerDrag | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const dragRef = useRef<FeedbackPointerDrag | null>(null);
  const dropIndexRef = useRef<number | null>(null);

  useEffect(() => {
    if (!drag) return;

    const onMove = (e: PointerEvent) => {
      const curr = dragRef.current;
      if (!curr) return;
      const dist = Math.hypot(e.clientX - curr.startX, e.clientY - curr.startY);
      const isActive = curr.active || dist > 6;
      const next = { ...curr, x: e.clientX, y: e.clientY, active: isActive };
      dragRef.current = next;
      setDrag(next);

      if (isActive) {
        const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-feedback-index]'));
        let targetIdx = items.length;
        for (const row of rows) {
          const rect = row.getBoundingClientRect();
          const midY = rect.top + rect.height / 2;
          const idx = Number(row.getAttribute('data-feedback-index'));
          if (e.clientY < midY) {
            targetIdx = idx;
            break;
          }
        }
        dropIndexRef.current = targetIdx;
        setDropIndex(targetIdx);
      }
    };

    const onUp = () => {
      const curr = dragRef.current;
      const targetIdx = dropIndexRef.current;
      dragRef.current = null;
      dropIndexRef.current = null;
      setDrag(null);
      setDropIndex(null);

      if (curr?.active && targetIdx !== null) {
        const fromIdx = items.findIndex((x) => x.id === curr.item.id);
        if (fromIdx === -1) return;
        const copy = [...items];
        const [moved] = copy.splice(fromIdx, 1);
        const adjusted = targetIdx > fromIdx ? targetIdx - 1 : targetIdx;
        if (adjusted !== fromIdx) {
          copy.splice(adjusted, 0, moved);
          const updated = copy.map((f, idx) => ({ ...f, sortOrder: idx }));
          void onReorderItems(updated);
        }
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [Boolean(drag), items, onReorderItems]);

  const startDrag = (e: React.PointerEvent, item: FeedbackItem) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, select, textarea')) return;

    const rowEl = e.currentTarget as HTMLElement;
    const rect = rowEl.getBoundingClientRect();
    const initial: FeedbackPointerDrag = {
      item,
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
      sortOrder: items.length,
      author: currentUserName,
      convertedTaskId: null,
      createdAt: '',
    });
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">Feedback Channel</h1>
        <p className="text-xs text-[#779384] mt-0.5">
          Type a playtest idea below and hit Enter · Drag items up or down to prioritize · Double-click to rename
        </p>
      </div>

      {/* Zero-Modal Inline Quick-Post Bar */}
      <form
        onSubmit={handleQuickPost}
        className="rounded-xl bg-[#101814] border border-[#21362B] px-4 py-2.5 flex items-center gap-2.5 focus-within:border-[#10B981] transition-colors"
      >
        <Plus className="w-4 h-4 text-[#10B981] shrink-0" />
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Share gameplay feedback or idea — press Enter to post..."
          className="flex-1 bg-transparent text-xs text-white placeholder-[#547061] focus:outline-none"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as FeedbackItem['category'])}
          className="rounded-md bg-[#0A100D] border border-[#243B2F] px-2.5 py-1 text-xs text-white"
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
          className="px-3 py-1 rounded-md bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-white text-xs font-medium cursor-pointer"
        >
          Post
        </button>
      </form>

      <div className="space-y-2">
        {items.length === 0 ? (
          <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-10 text-center text-xs text-[#607C6D]">
            No gameplay feedback items yet.
          </div>
        ) : (
          <>
            {items.map((item, idx) => {
              const isDragged = drag?.active && drag.item.id === item.id;
              return (
                <div key={item.id} className="relative">
                  {drag?.active && dropIndex === idx && (
                    <div className="h-0.5 rounded-full bg-[#10B981] mb-2 shadow-[0_0_8px_#10B981]" />
                  )}
                  <div
                    data-feedback-index={idx}
                    onPointerDown={(e) => startDrag(e, item)}
                    className={`group rounded-xl bg-[#101814] hover:bg-[#15211B] border border-[#1F3228] px-4 py-3.5 flex items-center gap-3.5 select-none cursor-grab active:cursor-grabbing transition-colors ${
                      isDragged ? 'opacity-25 border-dashed border-[#10B981]' : ''
                    }`}
                  >
                    <GripVertical className="w-4 h-4 text-[#3E584A] group-hover:text-[#87A394] shrink-0" />

                    <span className="text-[11px] font-mono text-[#567263] w-5 shrink-0">
                      #{idx + 1}
                    </span>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-medium text-white">
                          <InlineEditableText
                            value={item.title}
                            onSave={(next) => onSaveItem({ ...item, title: next })}
                          />
                        </h3>
                        <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#1A2B22] text-[#8FAB9C]">
                          {item.category}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#5F7B6C] mt-0.5">
                        Suggested by {item.author}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {item.convertedTaskId ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/15 text-emerald-300 text-[11px]">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Task Created
                        </span>
                      ) : (
                        <button
                          onClick={() => onConvertToTask(item)}
                          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1A2B22] hover:bg-[#274033] border border-[#2D4B3B] text-xs text-[#CEE1D7] cursor-pointer"
                        >
                          <ArrowRightCircle className="w-3.5 h-3.5 text-[#34D399]" />
                          Convert to Task
                        </button>
                      )}
                      <button
                        onClick={() => onDeleteItem(item.id)}
                        className="p-1.5 text-[#5A7667] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
            {drag?.active && dropIndex === items.length && (
              <div className="h-0.5 rounded-full bg-[#10B981] mt-2 shadow-[0_0_8px_#10B981]" />
            )}
          </>
        )}
      </div>

      {/* Floating Drag Ghost */}
      {drag?.active && (
        <div
          style={{
            left: drag.x - drag.offsetX,
            top: drag.y - drag.offsetY,
            width: drag.width,
          }}
          className="fixed pointer-events-none z-50 rounded-xl bg-[#182A21] border border-[#10B981] px-4 py-3 shadow-2xl opacity-95 flex items-center gap-3"
        >
          <GripVertical className="w-4 h-4 text-[#6EE7B7]" />
          <span className="text-sm font-medium text-white truncate">{drag.item.title}</span>
          <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#233A2E] text-[#AEC8BA]">
            {drag.item.category}
          </span>
        </div>
      )}
    </div>
  );
}
