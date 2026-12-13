import { useEffect, useRef, useState } from 'react';
import { Clock, Check, Square } from 'lucide-react';

interface StillWorkingPopupProps {
  open: boolean;
  onConfirmYes: () => void;
  onConfirmNo: () => void;
}

const COUNTDOWN_SECONDS = 15;

export function StillWorkingPopup({
  open,
  onConfirmYes,
  onConfirmNo,
}: StillWorkingPopupProps) {
  const [remainingMs, setRemainingMs] = useState(COUNTDOWN_SECONDS * 1000);
  const onConfirmNoRef = useRef(onConfirmNo);
  onConfirmNoRef.current = onConfirmNo;

  useEffect(() => {
    if (!open) return;
    setRemainingMs(COUNTDOWN_SECONDS * 1000);

    let fired = false;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      const left = COUNTDOWN_SECONDS * 1000 - (Date.now() - startedAt);
      if (left <= 0) {
        clearInterval(timer);
        setRemainingMs(0);
        if (!fired) {
          fired = true;
          onConfirmNoRef.current();
        }
      } else {
        setRemainingMs(left);
      }
    }, 100);

    return () => clearInterval(timer);
  }, [open]);

  if (!open) return null;

  const pct = Math.max(0, Math.min(100, (remainingMs / (COUNTDOWN_SECONDS * 1000)) * 100));
  const secsDisplay = Math.ceil(remainingMs / 1000);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-sm rounded-xl bg-[#101814] border border-[#2A4A39] shadow-2xl overflow-hidden pixel-surface">
        <div className="h-[3px] w-full pixel-gradient-bar" />

        <div className="p-5 space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-md bg-[#10B981]/15 border border-[#10B981]/35 flex items-center justify-center shrink-0">
              <Clock className="w-4 h-4 text-[#34D399]" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">Are you still working?</h3>
              <p className="text-xs text-[#779384]">
                Manual session check-in · Ending in{' '}
                <span className="font-mono text-[#A7F3D0] tabular-nums">{secsDisplay}s</span>
              </p>
            </div>
          </div>

          {/* 15-second shrinking emerald pixel timer bar */}
          <div className="h-2.5 w-full rounded-[2px] bg-[#0A100D] border border-[#1E3127] overflow-hidden">
            <div
              className="h-full pixel-gradient-bar transition-[width] duration-100 ease-linear"
              style={{ width: `${pct}%` }}
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button
              onClick={onConfirmYes}
              className="flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#10B981] hover:bg-[#059669] text-[#05140C] text-xs font-semibold cursor-pointer pixel-btn"
            >
              <Check className="w-3.5 h-3.5" />
              Yes
            </button>
            <button
              onClick={onConfirmNo}
              className="flex items-center justify-center gap-1.5 py-2 rounded-lg bg-[#1A2B22] hover:bg-rose-500/20 border border-[#2A4637] hover:border-rose-500/40 text-[#CEE1D7] hover:text-rose-200 text-xs font-medium cursor-pointer transition-colors"
            >
              <Square className="w-3 h-3" />
              No
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
