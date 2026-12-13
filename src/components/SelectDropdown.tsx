import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
  dotColor?: string;
}

interface SelectDropdownProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  icon?: ReactNode;
  placeholder?: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
  className?: string;
  menuMinWidth?: number;
  title?: string;
}

export function SelectDropdown({
  value,
  options,
  onChange,
  icon,
  placeholder = 'Select...',
  size = 'md',
  disabled = false,
  className = '',
  menuMinWidth = 156,
  title,
}: SelectDropdownProps) {
  const [open, setOpen] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number; width: number }>({
    left: 0,
    top: 0,
    width: menuMinWidth,
  });

  const selected = options.find((o) => o.value === value) ?? null;

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const width = Math.max(rect.width, menuMinWidth);
    const estHeight = Math.min(260, options.length * 30 + 12);
    const pad = 8;

    let left = rect.left;
    if (left + width > window.innerWidth - pad) {
      left = Math.max(pad, rect.right - width);
    }

    let top = rect.bottom + 4;
    if (top + estHeight > window.innerHeight - pad && rect.top - estHeight - 4 > pad) {
      top = rect.top - estHeight - 4;
    }

    setPos({ left, top, width });
    const idx = Math.max(
      0,
      options.findIndex((o) => o.value === value)
    );
    setHighlightIdx(idx);
  }, [open, options, value, menuMinWidth]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setHighlightIdx((i) => (i + 1) % Math.max(1, options.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setHighlightIdx((i) => (i - 1 + Math.max(1, options.length)) % Math.max(1, options.length));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const opt = options[highlightIdx];
        if (opt) {
          onChange(opt.value);
          setOpen(false);
          triggerRef.current?.focus();
        }
      }
    };
    const onScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setOpen(false);
    };

    const onResize = () => setOpen(false);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, options, highlightIdx, onChange]);

  const heightCls = size === 'sm' ? 'h-7 px-2 text-[11px] rounded-md' : 'h-8 px-2.5 text-xs rounded-lg';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        title={title}
        onClick={(e) => {
          e.stopPropagation();
          if (!disabled) setOpen((v) => !v);
        }}
        className={`inline-flex items-center justify-between gap-2 bg-[#0D1511] hover:bg-[#131F19] border text-[#D9EAE1] transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed select-none ${heightCls} ${
          open
            ? 'border-[#2E5442] shadow-[0_0_0_2px_rgba(52,211,153,0.12)] bg-[#131F19]'
            : 'border-[#21362B] hover:border-[#2B4638]'
        } ${className}`}
      >
        <span className="flex items-center gap-1.5 min-w-0 truncate">
          {icon && <span className="text-[#6E8A7B] shrink-0 flex items-center">{icon}</span>}
          {selected?.dotColor && (
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: selected.dotColor }}
            />
          )}
          <span className="truncate">{selected ? selected.label : placeholder}</span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-[#668273] shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-[#34D399]' : ''
          }`}
        />
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            data-ht-select-menu="true"
            style={{ left: pos.left, top: pos.top, minWidth: pos.width }}
            onMouseDown={(e) => e.preventDefault()}
            onPointerDown={(e) => e.stopPropagation()}
            className="fixed z-[120] max-h-64 overflow-y-auto rounded-lg py-1 ht-popover select-none"
          >
            {options.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === highlightIdx;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onMouseEnter={() => setHighlightIdx(idx)}
                  onClick={(e) => {
                    e.stopPropagation();
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs text-left transition-colors cursor-pointer ${
                    isHighlighted
                      ? 'bg-[#192B22] text-white'
                      : isSelected
                        ? 'text-[#A7F3D0]'
                        : 'text-[#CFE2D8]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0 truncate">
                    {opt.dotColor && (
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: opt.dotColor }}
                      />
                    )}
                    <span className="truncate">{opt.label}</span>
                  </span>
                  {isSelected && <Check className="w-3.5 h-3.5 text-[#34D399] shrink-0" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </>
  );
}
