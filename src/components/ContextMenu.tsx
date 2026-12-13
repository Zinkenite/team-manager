import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export interface ContextMenuItem {
  id: string;
  label: string;
  icon?: ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  dividerBefore?: boolean;
  onSelect: () => void;
}

export interface ContextMenuState {
  x: number;
  y: number;
  title?: string;
  items: ContextMenuItem[];
}

interface ContextMenuProps {
  menu: ContextMenuState | null;
  onClose: () => void;
}

export function ContextMenu({ menu, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  useLayoutEffect(() => {
    if (!menu) return;
    const el = ref.current;
    const width = el?.offsetWidth ?? 200;
    const height = el?.offsetHeight ?? 200;
    const pad = 8;
    const left = Math.min(menu.x, window.innerWidth - width - pad);
    const top = Math.min(menu.y, window.innerHeight - height - pad);
    setPos({ left: Math.max(pad, left), top: Math.max(pad, top) });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onScroll = () => onClose();

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onClose);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onClose);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const content = (
    <div
      ref={ref}
      style={{ left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-[210] min-w-[184px] rounded-lg py-1 ht-popover select-none"
    >
      {menu.title && (
        <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-[#5C7A6B] border-b border-[#1A2C23] mb-1 truncate max-w-[220px]">
          {menu.title}
        </div>
      )}
      {menu.items.map((item) => (
        <div key={item.id}>
          {item.dividerBefore && <div className="my-1 border-t border-[#1A2C23]" />}
          <button
            type="button"
            disabled={item.disabled}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (item.disabled) return;
              onClose();
              item.onSelect();
            }}
            className={`w-full flex items-center gap-2 px-2.5 py-1.5 text-xs text-left transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
              item.danger
                ? 'text-rose-300 hover:bg-rose-500/15 hover:text-rose-200'
                : 'text-[#CFE2D8] hover:bg-[#192B22] hover:text-white'
            }`}
          >
            {item.icon && <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0">{item.icon}</span>}
            <span className="truncate">{item.label}</span>
            {item.shortcut && (
              <span className="ml-auto pl-4 text-[10px] font-mono text-[#5B7869] shrink-0">
                {item.shortcut}
              </span>
            )}
          </button>
        </div>
      ))}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
}
