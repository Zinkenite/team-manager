import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Mic, Square } from 'lucide-react';
import {
  createLocalRecorder,
  onSpeechProgress,
  type LocalRecorderSession,
} from '../lib/localSpeech';

type EditableElement = HTMLInputElement | HTMLTextAreaElement;

const ALLOWED_INPUT_TYPES = new Set(['', 'text', 'search', 'url']);

function isDictationEligible(el: Element | null): el is EditableElement {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) {
    if (el.disabled || el.readOnly) return false;
  } else if (el instanceof HTMLInputElement) {
    if (el.disabled || el.readOnly) return false;
    const t = (el.type || 'text').toLowerCase();
    if (!ALLOWED_INPUT_TYPES.has(t)) return false;
  } else {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width >= 80 && rect.height >= 20;
}

function insertTranscriptIntoElement(
  el: EditableElement,
  spokenText: string,
  selStart: number | null,
  selEnd: number | null
) {
  const clean = spokenText.trim();
  if (!clean || !document.contains(el)) return;

  const value = el.value ?? '';
  const start =
    typeof selStart === 'number' && selStart >= 0 && selStart <= value.length
      ? selStart
      : value.length;
  const end =
    typeof selEnd === 'number' && selEnd >= start && selEnd <= value.length ? selEnd : start;

  const before = value.slice(0, start);
  const after = value.slice(end);
  const needsLeadingSpace = before.length > 0 && !/[\s\n(\["']$/.test(before);
  const needsTrailingSpace = after.length > 0 && !/^[\s\n.,!?;:)\]"']/.test(after);
  const insertion = `${needsLeadingSpace ? ' ' : ''}${clean}${needsTrailingSpace ? ' ' : ''}`;
  const nextValue = `${before}${insertion}${after}`;
  const nextCursor = before.length + insertion.length;

  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) {
    setter.call(el, nextValue);
  } else {
    el.value = nextValue;
  }

  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.focus();
  try {
    el.setSelectionRange(nextCursor, nextCursor);
  } catch {
    // Ignore elements that disallow selection ranges
  }
}

export function VoiceDictationOverlay({
  onToast,
}: {
  onToast: (message: string) => void;
}) {
  const [targetEl, setTargetEl] = useState<EditableElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; isTextarea: boolean } | null>(null);
  const [phase, setPhase] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [modelProgress, setModelProgress] = useState<number | null>(null);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const targetRef = useRef<EditableElement | null>(null);
  targetRef.current = targetEl;
  const recorderRef = useRef<LocalRecorderSession | null>(null);
  const recordingAnchorRef = useRef<{
    el: EditableElement;
    start: number | null;
    end: number | null;
  } | null>(null);

  useEffect(() => {
    return onSpeechProgress(({ percent, status }) => {
      if (status === 'ready' || status === 'done' || percent >= 100) {
        setModelProgress(null);
      } else if (percent > 0) {
        setModelProgress(percent);
      }
    });
  }, []);

  useEffect(() => {
    const syncPosition = () => {
      const el =
        phaseRef.current !== 'idle' && recordingAnchorRef.current?.el
          ? recordingAnchorRef.current.el
          : targetRef.current;
      if (!el || !document.contains(el)) {
        setPos(null);
        return;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 20) {
        setPos(null);
        return;
      }
      const isTextarea = el instanceof HTMLTextAreaElement;
      const top = isTextarea ? rect.bottom - 30 : rect.top + (rect.height - 24) / 2;
      const left = Math.max(8, Math.min(window.innerWidth - 32, rect.right - 29));
      setPos({ top, left, isTextarea });
    };

    const onFocusIn = (e: FocusEvent) => {
      if (phaseRef.current !== 'idle') return;
      const candidate = e.target as Element | null;
      if (isDictationEligible(candidate)) {
        setTargetEl(candidate);
        targetRef.current = candidate;
        requestAnimationFrame(syncPosition);
      } else {
        setTargetEl(null);
        targetRef.current = null;
        setPos(null);
      }
    };

    const onFocusOut = () => {
      if (phaseRef.current !== 'idle') return;
      requestAnimationFrame(() => {
        if (phaseRef.current !== 'idle') return;
        const active = document.activeElement;
        if (isDictationEligible(active)) {
          setTargetEl(active);
          targetRef.current = active;
          syncPosition();
        } else {
          setTargetEl(null);
          targetRef.current = null;
          setPos(null);
        }
      });
    };

    const onInput = () => {
      requestAnimationFrame(syncPosition);
    };

    window.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('focusout', onFocusOut, true);
    window.addEventListener('input', onInput, true);
    window.addEventListener('scroll', syncPosition, true);
    window.addEventListener('resize', syncPosition);
    return () => {
      window.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('focusout', onFocusOut, true);
      window.removeEventListener('input', onInput, true);
      window.removeEventListener('scroll', syncPosition, true);
      window.removeEventListener('resize', syncPosition);
    };
  }, []);

  useEffect(() => {
    return () => {
      recorderRef.current?.cancel();
      recorderRef.current = null;
    };
  }, []);

  const handleToggleDictation = async () => {
    if (phase === 'transcribing') return;

    if (phase === 'idle') {
      const el = targetRef.current;
      if (!el || !document.contains(el)) return;
      recordingAnchorRef.current = {
        el,
        start: el.selectionStart,
        end: el.selectionEnd,
      };
      const session = createLocalRecorder();
      recorderRef.current = session;
      try {
        await session.start();
        setPhase('recording');
      } catch (err) {
        recorderRef.current = null;
        recordingAnchorRef.current = null;
        setPhase('idle');
        onToast(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    // Stop recording and run local Whisper transcription
    const session = recorderRef.current;
    const anchor = recordingAnchorRef.current;
    recorderRef.current = null;
    setPhase('transcribing');
    try {
      const transcript = session ? await session.stop() : '';
      if (transcript && anchor?.el && document.contains(anchor.el)) {
        insertTranscriptIntoElement(anchor.el, transcript, anchor.start, anchor.end);
      } else if (!transcript) {
        onToast('No speech detected.');
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : String(err));
    } finally {
      recordingAnchorRef.current = null;
      setModelProgress(null);
      setPhase('idle');
    }
  };

  if (!pos || typeof document === 'undefined') return null;

  return createPortal(
    <div
      style={{ top: pos.top, left: pos.left }}
      className="fixed z-[190] flex items-center"
      onMouseDown={(e) => e.preventDefault()}
    >
      {phase !== 'idle' && (
        <div
          className={`pointer-events-none mr-1.5 h-6 px-2 rounded-md border text-[10.5px] font-mono whitespace-nowrap flex items-center gap-1.5 shadow-lg ${
            phase === 'recording'
              ? 'bg-[#251014]/95 border-rose-500/45 text-rose-200'
              : 'bg-[#0C1913]/95 border-[#295540] text-[#A7F3D0]'
          }`}
          style={{ position: 'absolute', right: '28px' }}
        >
          {phase === 'recording' ? (
            <>
              <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
              <span>Listening · Click to insert</span>
            </>
          ) : (
            <span>
              {modelProgress !== null
                ? `Loading local model ${modelProgress}%…`
                : 'Transcribing locally…'}
            </span>
          )}
        </div>
      )}

      <button
        type="button"
        disabled={phase === 'transcribing'}
        onClick={() => void handleToggleDictation()}
        title={
          phase === 'recording'
            ? 'Stop recording & transcribe locally'
            : phase === 'transcribing'
              ? 'Transcribing locally...'
              : 'Dictate with local Whisper'
        }
        aria-label={
          phase === 'recording'
            ? 'Stop voice dictation'
            : phase === 'transcribing'
              ? 'Transcribing voice dictation'
              : 'Start voice dictation'
        }
        className={`w-6 h-6 rounded-md border flex items-center justify-center transition-all cursor-pointer shadow-sm ${
          phase === 'recording'
            ? 'bg-rose-600 hover:bg-rose-500 border-rose-400 text-white animate-pulse'
            : phase === 'transcribing'
              ? 'bg-[#12261C] border-[#2C5A43] text-[#6EE7B7] cursor-wait'
              : 'bg-[#0E1A14]/90 hover:bg-[#173023] border-[#233E30] hover:border-[#34D399]/60 text-[#729282] hover:text-[#6EE7B7]'
        }`}
      >
        {phase === 'recording' ? (
          <Square className="w-2.5 h-2.5 fill-current" />
        ) : phase === 'transcribing' ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
        ) : (
          <Mic className="w-3.5 h-3.5" />
        )}
      </button>
    </div>,
    document.body
  );
}
