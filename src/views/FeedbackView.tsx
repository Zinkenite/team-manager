import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  GripVertical,
  Plus,
  Trash2,
} from 'lucide-react';
import type { ApprovedProject, FeedbackItem } from '../types';
import { InlineEditableText } from '../components/InlineEditableText';
import { SelectDropdown } from '../components/SelectDropdown';
import type { ContextMenuState } from '../components/ContextMenu';

interface FeedbackViewProps {
  focusItem?: string | null;
  openTask: (id: string) => void;
  items: FeedbackItem[];
  projects: ApprovedProject[];
  currentUserName: string;
  onSaveItem: (item: FeedbackItem) => Promise<void>;
  onReorderItems: (reordered: FeedbackItem[]) => Promise<void>;
  onDeleteItem: (id: string) => Promise<void>;
  onConvertToTask: (item: FeedbackItem) => Promise<void>;
  onOpenContextMenu: (menu: ContextMenuState) => void;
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

type FeedbackFilter = 'open' | 'converted' | 'all';

export function FeedbackView({
  focusItem, openTask,
  items,
  projects,
  currentUserName,
  onSaveItem,
  onReorderItems,
  onDeleteItem,
  onConvertToTask,
  onOpenContextMenu,
}: FeedbackViewProps) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<FeedbackItem['category']>('gameplay');
  const [filter, setFilter] = useState<FeedbackFilter>('open');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  useEffect(() => { if (focusItem) { setFilter('all'); setExpandedId(focusItem); } }, [focusItem]);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [drag, setDrag] = useState<FeedbackPointerDrag | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const dragRef = useRef<FeedbackPointerDrag | null>(null);
  const dropIndexRef = useRef<number | null>(null);

  const openCount = items.filter((i) => !i.convertedTaskId).length;
  const convertedCount = items.length - openCount;

  const visibleItems = useMemo(() => {
    if (filter === 'open') return items.filter((i) => !i.convertedTaskId);
    if (filter === 'converted') return items.filter((i) => Boolean(i.convertedTaskId));
    return items;
  }, [items, filter]);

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
        let targetIdx = visibleItems.length;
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
        const fromVisibleIdx = visibleItems.findIndex((x) => x.id === curr.item.id);
        if (fromVisibleIdx === -1) return;
        const copyVisible = [...visibleItems];
        const [moved] = copyVisible.splice(fromVisibleIdx, 1);
        const adjusted = targetIdx > fromVisibleIdx ? targetIdx - 1 : targetIdx;
        if (adjusted !== fromVisibleIdx) {
          copyVisible.splice(adjusted, 0, moved);
          const visibleIds = new Set(copyVisible.map((x) => x.id));
          const others = items.filter((x) => !visibleIds.has(x.id));
          const merged = [...copyVisible, ...others].map((f, idx) => ({ ...f, sortOrder: idx }));
          void onReorderItems(merged);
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
  }, [Boolean(drag), items, visibleItems, onReorderItems]);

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
    if (filter === 'converted') setFilter('open');
  };

  return (
    <div className="space-y-4 max-w-4xl mx-auto w-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="text-xl font-semibold tracking-tight text-white">Feedback</h1>
          <span className="text-xs font-mono text-[#779384]">
            {openCount} open · {convertedCount} converted
          </span>
        </div>

        <div className="h-8 flex items-center rounded-lg bg-[#0D1511] border border-[#21362B] p-0.5">
          {(
            [
              ['open', `Open (${openCount})`],
              ['converted', `Converted (${convertedCount})`],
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

      {/* Zero-Modal Inline Quick-Post Bar */}
      <form
        onSubmit={handleQuickPost}
        className="rounded-xl ht-bar px-3.5 py-2 flex items-center gap-2 pixel-surface"
      >
        <Plus className="w-4 h-4 text-[#34D399] shrink-0" />
        <input
          type="text"
          data-quick-add="true"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Share gameplay feedback or idea — press Enter to post..."
          className="flex-1 bg-transparent text-xs text-white placeholder-[#547061]"
        />
        <SelectDropdown
          size="sm"
          value={category}
          options={[
            { value: 'gameplay', label: 'Gameplay', dotColor: '#34D399' },
            { value: 'art', label: 'Art & 3D', dotColor: '#FBBF24' },
            { value: 'audio', label: 'Audio', dotColor: '#A78BFA' },
            { value: 'ux', label: 'UI / UX', dotColor: '#38BDF8' },
            { value: 'performance', label: 'Performance', dotColor: '#FB7185' },
            { value: 'other', label: 'Other', dotColor: '#71717A' },
          ]}
          onChange={(val) => setCategory(val as FeedbackItem['category'])}
          menuMinWidth={140}
        />
        <button
          type="submit"
          disabled={!title.trim()}
          className="h-7 px-3.5 rounded-md bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
        >
          Post
        </button>
      </form>

      <div className="space-y-2">
        {visibleItems.length === 0 ? (
          <div className="rounded-xl bg-[#101814] border border-[#1F3228] p-10 text-center text-xs text-[#607C6D] pixel-surface">
            {items.length === 0
              ? 'No gameplay feedback items yet.'
              : 'No feedback items in this filter.'}
          </div>
        ) : (
          <>
            {visibleItems.map((item, idx) => {
              const isDragged = drag?.active && drag.item.id === item.id;
              const isExpanded = expandedId === item.id;
              return (
                <div key={item.id} className="relative">
                  {drag?.active && dropIndex === idx && (
                    <div className="h-0.5 rounded-full bg-[#10B981] mb-2 shadow-[0_0_8px_#10B981]" />
                  )}
                  <div
                    data-feedback-index={idx}
                    className={`rounded-xl bg-[#101814] border border-[#1F3228] overflow-hidden transition-colors pixel-surface ${
                      isDragged ? 'opacity-25 border-dashed border-[#10B981]' : ''
                    }`}
                  >
                    <div
                      onPointerDown={(e) => startDrag(e, item)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenContextMenu({
                          x: e.clientX,
                          y: e.clientY,
                          title: item.title,
                          items: [
                            {
                              id: 'notes',
                              label: isExpanded ? 'Hide Notes' : 'Add / Edit Notes',
                              icon: <FileText className="w-3.5 h-3.5" />,
                              onSelect: () => setExpandedId(isExpanded ? null : item.id),
                            },
                            ...(!item.convertedTaskId
                              ? [
                                  {
                                    id: 'convert',
                                    label: 'Convert to Task',
                                    icon: <ArrowRightCircle className="w-3.5 h-3.5" />,
                                    onSelect: () => void onConvertToTask(item),
                                  },
                                ]
                              : []),
                            {
                              id: 'delete',
                              label: 'Delete Feedback',
                              icon: <Trash2 className="w-3.5 h-3.5" />,
                              danger: true,
                              dividerBefore: true,
                              onSelect: () => void onDeleteItem(item.id),
                            },
                          ],
                        });
                      }}
                      className="group hover:bg-[#15211B] px-3.5 py-2.5 flex items-center gap-3 select-none cursor-grab active:cursor-grabbing transition-colors"
                    >
                      <GripVertical className="w-4 h-4 text-[#3E584A] group-hover:text-[#87A394] shrink-0" />

                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : item.id)}
                        title={isExpanded ? 'Hide notes' : 'Show / edit notes'}
                        className="p-0.5 rounded text-[#5D796A] hover:text-white cursor-pointer shrink-0"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </button>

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
                        <div className="text-[11px] text-[#5F7B6C] mt-0.5 truncate">
                          Suggested by {item.author}
                          {!isExpanded && item.body.trim() && (
                            <span className="text-[#7E9A8B]"> · {item.body.trim()}</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {item.convertedTaskId ? (
                          <button onClick={() => openTask(item.convertedTaskId!)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/15 text-emerald-300 text-[11px]">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Open task
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onConvertToTask(item)}
                            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1A2B22] hover:bg-[#274033] border border-[#2D4B3B] text-xs text-[#CEE1D7] cursor-pointer"
                          >
                            <ArrowRightCircle className="w-3.5 h-3.5 text-[#34D399]" />
                            Convert to Task
                          </button>
                        )}

                        {confirmDeleteId === item.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                void onDeleteItem(item.id);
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
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(item.id)}
                            title="Delete feedback"
                            className="p-1.5 rounded text-[#5A7667] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="px-11 pb-3.5 pt-2 border-t border-[#18271F] bg-[#0B120E]">
                        <textarea
                          key={item.id + '-body'}
                          rows={3}
                          defaultValue={item.body}
                          onBlur={(e) => {
                            if (e.target.value !== item.body) {
                              void onSaveItem({ ...item, body: e.target.value });
                            }
                          }}
                          placeholder="Add playtest notes, details, or ideas..."
                          className="w-full rounded-lg ht-input p-2.5 text-xs text-[#C4DACF] placeholder-[#486355] resize-none"
                        />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            {drag?.active && dropIndex === visibleItems.length && (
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
