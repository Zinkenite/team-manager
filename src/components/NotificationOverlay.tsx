import { useCallback, useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import {
  Bug,
  CheckSquare,
  Download,
  GitBranch,
  MessageSquare,
  MessageSquarePlus,
  X,
  type LucideIcon,
} from 'lucide-react';
import { api } from '../lib/tauri';
import type { OverlayNotificationPayload } from '../types';
import { HackTrackIcon } from './HackTrackIcon';

const AUTO_DISMISS_MS = 6500;

interface KindVisual {
  label: string;
  icon: LucideIcon;
  stripeBg: string;
  badgeClass: string;
  pillClass: string;
  barBg: string;
}

const KIND_STYLE: Record<OverlayNotificationPayload['kind'], KindVisual> = {
  bug: {
    label: 'BUG',
    icon: Bug,
    stripeBg: 'bg-rose-400',
    badgeClass: 'bg-rose-500/12 border-rose-500/35 text-rose-300',
    pillClass: 'bg-rose-500/15 border-rose-500/30 text-rose-300',
    barBg: 'bg-rose-400',
  },
  task: {
    label: 'TASK',
    icon: CheckSquare,
    stripeBg: 'bg-emerald-400',
    badgeClass: 'bg-emerald-500/12 border-emerald-500/35 text-emerald-300',
    pillClass: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300',
    barBg: 'bg-emerald-400',
  },
  feedback: {
    label: 'FEEDBACK',
    icon: MessageSquarePlus,
    stripeBg: 'bg-amber-400',
    badgeClass: 'bg-amber-500/12 border-amber-500/35 text-amber-300',
    pillClass: 'bg-amber-500/15 border-amber-500/30 text-amber-300',
    barBg: 'bg-amber-400',
  },
  github: {
    label: 'GITHUB',
    icon: GitBranch,
    stripeBg: 'bg-sky-400',
    badgeClass: 'bg-sky-500/12 border-sky-500/35 text-sky-300',
    pillClass: 'bg-sky-500/15 border-sky-500/30 text-sky-300',
    barBg: 'bg-sky-400',
  },
  update: {
    label: 'UPDATE',
    icon: Download,
    stripeBg: 'bg-[#6EE7B7]',
    badgeClass: 'bg-[#10B981]/15 border-[#34D399]/40 text-[#6EE7B7]',
    pillClass: 'bg-[#10B981]/15 border-[#34D399]/35 text-[#A7F3D0]',
    barBg: 'bg-[#6EE7B7]',
  },
  chat: {
    label: 'CHAT',
    icon: MessageSquare,
    stripeBg: 'bg-[#34D399]',
    badgeClass: 'bg-[#10B981]/12 border-[#2E6B4F] text-[#34D399]',
    pillClass: 'bg-[#10B981]/15 border-[#2E6B4F] text-[#6EE7B7]',
    barBg: 'bg-[#34D399]',
  },
};

export function NotificationOverlay() {
  const [payload, setPayload] = useState<OverlayNotificationPayload | null>(null);
  const [paused, setPaused] = useState(false);

  const activeIdRef = useRef<string | null>(null);
  const pausedRef = useRef(false);
  const remainingMsRef = useRef<number>(AUTO_DISMISS_MS);
  const startedAtRef = useRef<number>(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const dismiss = useCallback(
    async (expectedId?: string) => {
      if (expectedId && activeIdRef.current !== expectedId) {
        return;
      }
      clearTimer();
      activeIdRef.current = null;
      pausedRef.current = false;
      setPaused(false);
      setPayload(null);
      await api.hideDesktopOverlay().catch(() => {});
    },
    [clearTimer]
  );

  const startTimer = useCallback(
    (id: string, ms: number) => {
      clearTimer();
      startedAtRef.current = Date.now();
      timerRef.current = setTimeout(() => {
        void dismiss(id);
      }, Math.max(250, ms));
    },
    [clearTimer, dismiss]
  );

  const showPayload = useCallback(
    (next: OverlayNotificationPayload) => {
      activeIdRef.current = next.id;
      remainingMsRef.current = AUTO_DISMISS_MS;
      pausedRef.current = false;
      setPaused(false);
      setPayload(next);
      startTimer(next.id, AUTO_DISMISS_MS);
    },
    [startTimer]
  );

  const resumeTimerOnLeave = useCallback(() => {
    const id = activeIdRef.current;
    if (!id || !pausedRef.current) return;
    pausedRef.current = false;
    setPaused(false);
    startTimer(id, remainingMsRef.current);
  }, [startTimer]);

  useEffect(() => {
    // Ensure completely transparent backdrop for the floating desktop overlay window
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';

    api
      .getPendingOverlayNotification()
      .then((initial) => {
        if (initial) {
          showPayload(initial);
        } else if (!activeIdRef.current) {
          void api.hideDesktopOverlay().catch(() => {});
        }
      })
      .catch(() => {});

    let unlisten: (() => void) | undefined;
    listen<OverlayNotificationPayload>('overlay:notify', (ev) => {
      if (ev.payload) showPayload(ev.payload);
    }).then((fn) => {
      unlisten = fn;
    });

    document.addEventListener('mouseleave', resumeTimerOnLeave);

    return () => {
      clearTimer();
      document.removeEventListener('mouseleave', resumeTimerOnLeave);
      if (unlisten) unlisten();
    };
  }, [showPayload, clearTimer, resumeTimerOnLeave]);

  const handleMouseEnter = () => {
    if (!payload) return;
    clearTimer();
    const elapsed = Date.now() - startedAtRef.current;
    remainingMsRef.current = Math.max(250, remainingMsRef.current - elapsed);
    pausedRef.current = true;
    setPaused(true);
  };

  const handleMouseLeave = () => {
    resumeTimerOnLeave();
  };

  if (!payload) return null;

  const style = KIND_STYLE[payload.kind] ?? KIND_STYLE.chat;
  const Icon = style.icon;
  const label =
    payload.kind === 'chat' && payload.title.startsWith('@Mention')
      ? 'MENTION'
      : style.label;

  return (
    <div className="w-screen h-screen p-2.5 flex items-center justify-center bg-transparent select-none">
      <div
        key={payload.id}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onClick={() => {
          clearTimer();
          activeIdRef.current = null;
          setPayload(null);
          void api.focusMainOnSection(payload.section);
        }}
        className="relative w-full h-full rounded-xl bg-[#0B1410]/96 border border-[#244234] hover:border-[#34D399]/75 shadow-[0_10px_24px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(167,243,208,0.08)] overflow-hidden flex flex-col cursor-pointer transition-colors ht-animate-overlay"
      >
        <div className={`absolute left-0 top-0 bottom-0 w-[3px] ${style.stripeBg}`} />

        {/* Compact Studio Header */}
        <div className="pl-3.5 pr-2.5 pt-2 pb-1 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5 min-w-0">
            <HackTrackIcon size={13} />
            <span className="text-[10px] font-mono text-[#7F9E8E] tracking-tight">
              HackTrack
            </span>
            <span
              className={`text-[9.5px] font-mono font-semibold uppercase tracking-wider px-1.5 py-0.2 rounded border ${style.pillClass}`}
            >
              {label}
            </span>
          </div>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void dismiss();
            }}
            title="Dismiss"
            className="p-0.5 rounded text-[#6E8A7B] hover:text-white hover:bg-[#1A2D23] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Main Content */}
        <div className="flex-1 pl-3.5 pr-3 pb-2.5 flex items-start gap-2.5 min-h-0">
          <div
            className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${style.badgeClass}`}
          >
            <Icon className="w-4 h-4" />
          </div>

          <div className="flex-1 min-w-0">
            <div className="text-[12.5px] font-semibold text-[#F1FAF5] truncate leading-tight">
              {payload.title}
            </div>
            <p className="text-[11.5px] text-[#9EB9AA] mt-0.5 line-clamp-2 leading-snug">
              {payload.body}
            </p>
          </div>
        </div>

        {/* Smooth GPU Auto-Dismiss Progress Track */}
        <div className="h-[2px] w-full bg-[#112018] shrink-0 overflow-hidden">
          <div
            className={`h-full w-full origin-left ${style.barBg}`}
            style={{
              animation: `ht-overlay-progress ${AUTO_DISMISS_MS}ms linear forwards`,
              animationPlayState: paused ? 'paused' : 'running',
            }}
          />
        </div>
      </div>
    </div>
  );
}
