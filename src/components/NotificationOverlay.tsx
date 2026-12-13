import { useCallback, useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Bug, CheckSquare, Download, GitBranch, MessageSquare, MessageSquarePlus, X } from 'lucide-react';
import { api } from '../lib/tauri';
import type { OverlayNotificationPayload } from '../types';
import { HackTrackIcon } from './HackTrackIcon';

const AUTO_DISMISS_MS = 6500;

export function NotificationOverlay() {
  const [payload, setPayload] = useState<OverlayNotificationPayload | null>(null);
  const [remainingMs, setRemainingMs] = useState(AUTO_DISMISS_MS);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  pausedRef.current = paused;

  const dismiss = useCallback(async () => {
    setPayload(null);
    await api.hideDesktopOverlay().catch(() => {});
  }, []);

  const showPayload = useCallback((next: OverlayNotificationPayload) => {
    setPayload(next);
    setRemainingMs(AUTO_DISMISS_MS);
    setPaused(false);
  }, []);

  useEffect(() => {
    // Ensure completely transparent backdrop for the floating desktop overlay window
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';

    api
      .getPendingOverlayNotification()
      .then((initial) => {
        if (initial) showPayload(initial);
      })
      .catch(() => {});

    let unlisten: (() => void) | undefined;
    listen<OverlayNotificationPayload>('overlay:notify', (ev) => {
      if (ev.payload) showPayload(ev.payload);
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      if (unlisten) unlisten();
    };
  }, [showPayload]);

  useEffect(() => {
    if (!payload) return;
    const interval = setInterval(() => {
      if (pausedRef.current) return;
      setRemainingMs((prev) => {
        if (prev <= 100) {
          clearInterval(interval);
          void dismiss();
          return 0;
        }
        return prev - 100;
      });
    }, 100);
    return () => clearInterval(interval);
  }, [payload, dismiss]);

  if (!payload) return null;

  const pct = Math.max(0, Math.min(100, (remainingMs / AUTO_DISMISS_MS) * 100));
  const Icon =
    payload.kind === 'bug'
      ? Bug
      : payload.kind === 'task'
        ? CheckSquare
        : payload.kind === 'feedback'
          ? MessageSquarePlus
          : payload.kind === 'github'
            ? GitBranch
            : payload.kind === 'update'
              ? Download
              : MessageSquare;

  const accentText =
    payload.kind === 'bug'
      ? 'text-rose-400'
      : payload.kind === 'task'
        ? 'text-emerald-300'
        : payload.kind === 'feedback'
          ? 'text-amber-300'
          : payload.kind === 'github'
            ? 'text-sky-300'
            : payload.kind === 'update'
              ? 'text-[#6EE7B7]'
              : 'text-[#34D399]';

  return (
    <div className="w-screen h-screen p-1.5 flex items-center justify-center bg-transparent select-none">
      <div
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onClick={() => void api.focusMainOnSection(payload.section)}
        className="w-full h-full rounded-xl bg-[#0B1410]/96 border border-[#2C5541] shadow-[0_12px_32px_rgba(0,0,0,0.8)] overflow-hidden flex flex-col cursor-pointer hover:border-[#34D399] transition-colors ht-animate-overlay"
      >
        <div className="h-[3px] w-full pixel-gradient-bar shrink-0" />

        <div className="flex-1 px-3.5 py-2.5 flex items-start gap-3 min-h-0">
          <div className="relative w-8 h-8 rounded-lg bg-[#13261D] border border-[#264938] flex items-center justify-center shrink-0 mt-0.5">
            <Icon className={`w-4 h-4 ${accentText}`} />
            <HackTrackIcon size={11} className="absolute -bottom-1 -right-1 rounded-[2px]" />
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-white truncate">{payload.title}</span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void dismiss();
                }}
                title="Dismiss"
                className="p-0.5 rounded text-[#6E8A7B] hover:text-white hover:bg-[#1A2D23] cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-[11px] text-[#A8C4B6] mt-0.5 line-clamp-2 leading-snug">
              {payload.body}
            </p>
          </div>
        </div>

        {/* Auto-dismiss progress bar */}
        <div className="h-[2px] w-full bg-[#122019] shrink-0">
          <div
            className="h-full bg-[#34D399] transition-[width] duration-100 ease-linear"
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>
    </div>
  );
}
