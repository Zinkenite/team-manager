import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, Mic, Square, X } from 'lucide-react';
import {
  createLocalRecorder,
  MAX_DICTATION_MS,
  onSpeechProgress,
  type LocalRecorderSession,
} from '../lib/localSpeech';
import { loadVoiceSettings, subscribeVoiceSettings } from '../lib/voiceSettings';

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
  return rect.width >= 80 && rect.height >= 14;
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
  const [voiceSettings, setVoiceSettings] = useState(loadVoiceSettings);
  const voiceSettingsRef = useRef(voiceSettings);
  voiceSettingsRef.current = voiceSettings;

  const [targetEl, setTargetEl] = useState<EditableElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; isTextarea: boolean } | null>(null);
  const [phase, setPhase] = useState<'idle' | 'recording' | 'transcribing'>('idle');
  const [micLevel, setMicLevel] = useState(0);
  const [modelProgress, setModelProgress] = useState<number | null>(null);

  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const targetRef = useRef<EditableElement | null>(null);
  targetRef.current = targetEl;
  const paddedElRef = useRef<EditableElement | null>(null);
  const recorderRef = useRef<LocalRecorderSession | null>(null);
  const recordingAnchorRef = useRef<{
    el: EditableElement;
    start: number | null;
    end: number | null;
  } | null>(null);

  const clearPaddingAttr = useCallback(() => {
    if (paddedElRef.current) {
      paddedElRef.current.removeAttribute('data-ht-dictation-active');
      paddedElRef.current = null;
    }
  }, []);

  const cancelDictation = useCallback(() => {
    recorderRef.current?.cancel();
    recorderRef.current = null;
    recordingAnchorRef.current = null;
    setMicLevel(0);
    setPhase('idle');
  }, []);

  const stopAndTranscribe = useCallback(async () => {
    if (phaseRef.current !== 'recording') return;
    const session = recorderRef.current;
    const anchor = recordingAnchorRef.current;
    recorderRef.current = null;
    phaseRef.current = 'transcribing';
    setMicLevel(0);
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
      phaseRef.current = 'idle';
      setPhase('idle');
    }
  }, [onToast]);

  const startDictation = useCallback(
    async (explicitEl?: EditableElement) => {
      if (phaseRef.current !== 'idle' || !voiceSettingsRef.current.enabled) return;
      const el = explicitEl ?? targetRef.current;
      if (!el || !document.contains(el)) return;

      recordingAnchorRef.current = {
        el,
        start: el.selectionStart,
        end: el.selectionEnd,
      };
      const session = createLocalRecorder({
        deviceId: voiceSettingsRef.current.deviceId || undefined,
        maxDurationMs: MAX_DICTATION_MS,
        onLevel: setMicLevel,
        onAutoStop: () => {
          onToast('Stopped listening after 90s limit.');
          void stopAndTranscribe();
        },
      });
      recorderRef.current = session;
      try {
        await session.start();
        phaseRef.current = 'recording';
        setPhase('recording');
      } catch (err) {
        recorderRef.current = null;
        recordingAnchorRef.current = null;
        phaseRef.current = 'idle';
        setMicLevel(0);
        setPhase('idle');
        onToast(err instanceof Error ? err.message : String(err));
      }
    },
    [onToast, stopAndTranscribe]
  );

  useEffect(() => {
    return subscribeVoiceSettings((next) => {
      setVoiceSettings(next);
      if (!next.enabled) {
        cancelDictation();
        clearPaddingAttr();
        setTargetEl(null);
        setPos(null);
      }
    });
  }, [cancelDictation, clearPaddingAttr]);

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
    const active = phase !== 'idle' ? recordingAnchorRef.current?.el ?? targetEl : targetEl;
    if (paddedElRef.current && paddedElRef.current !== active) {
      paddedElRef.current.removeAttribute('data-ht-dictation-active');
      paddedElRef.current = null;
    }
    if (voiceSettings.enabled && active && document.contains(active)) {
      active.setAttribute('data-ht-dictation-active', 'true');
      paddedElRef.current = active;
    }
  }, [targetEl, phase, voiceSettings.enabled]);

  useEffect(() => {
    const syncPosition = () => {
      if (!voiceSettingsRef.current.enabled) {
        setPos(null);
        return;
      }
      const el =
        phaseRef.current !== 'idle' && recordingAnchorRef.current?.el
          ? recordingAnchorRef.current.el
          : targetRef.current;
      if (!el || !document.contains(el)) {
        setPos(null);
        return;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 14) {
        setPos(null);
        return;
      }
      const isTextarea = el instanceof HTMLTextAreaElement;
      const top = isTextarea ? rect.bottom - 30 : rect.top + (rect.height - 24) / 2;
      const left = Math.max(8, Math.min(window.innerWidth - 32, rect.right - 29));
      setPos({ top, left, isTextarea });
    };

    const onFocusIn = (e: FocusEvent) => {
      if (phaseRef.current !== 'idle' || !voiceSettingsRef.current.enabled) return;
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
        if (voiceSettingsRef.current.enabled && isDictationEligible(active)) {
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

    const onKeyDown = (e: KeyboardEvent) => {
      if (!voiceSettingsRef.current.enabled) return;
      if (phaseRef.current === 'recording' && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancelDictation();
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'm') {
        if (phaseRef.current === 'recording') {
          e.preventDefault();
          void stopAndTranscribe();
        } else if (phaseRef.current === 'idle') {
          const active = document.activeElement;
          if (isDictationEligible(active)) {
            e.preventDefault();
            setTargetEl(active);
            targetRef.current = active;
            requestAnimationFrame(syncPosition);
            void startDictation(active);
          }
        }
      }
    };

    window.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('focusout', onFocusOut, true);
    window.addEventListener('input', onInput, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', syncPosition, true);
    window.addEventListener('resize', syncPosition);
    return () => {
      window.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('focusout', onFocusOut, true);
      window.removeEventListener('input', onInput, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', syncPosition, true);
      window.removeEventListener('resize', syncPosition);
    };
  }, [cancelDictation, startDictation, stopAndTranscribe]);

  useEffect(() => {
    return () => {
      cancelDictation();
      clearPaddingAttr();
    };
  }, [cancelDictation, clearPaddingAttr]);

  if (!voiceSettings.enabled || !pos || typeof document === 'undefined') return null;

  const levelBars = [0.22, 0.42, 0.65, 0.85];

  return createPortal(
    <div
      style={{ top: pos.top, left: pos.left }}
      className="fixed z-[190] flex items-center"
      onMouseDown={(e) => e.preventDefault()}
    >
      {phase !== 'idle' && (
        <div
          className={`mr-1.5 h-6 px-2 rounded-md border text-[10.5px] font-mono whitespace-nowrap flex items-center gap-1.5 shadow-lg ${
            phase === 'recording'
              ? 'bg-[#251014]/95 border-rose-500/45 text-rose-200'
              : 'bg-[#0C1913]/95 border-[#295540] text-[#A7F3D0]'
          }`}
          style={{ position: 'absolute', right: '28px' }}
        >
          {phase === 'recording' ? (
            <>
              <div className="flex items-end gap-[2px] h-3" aria-hidden="true">
                {levelBars.map((threshold, i) => {
                  const active = micLevel >= threshold * 0.45;
                  return (
                    <span
                      key={i}
                      className={`w-[2.5px] rounded-full transition-all duration-75 ${
                        active ? 'bg-rose-400' : 'bg-rose-400/25'
                      }`}
                      style={{
                        height: `${Math.max(
                          3,
                          Math.round(4 + Math.min(1, micLevel) * (6 + i * 1.5))
                        )}px`,
                      }}
                    />
                  );
                })}
              </div>
              <span>Listening</span>
              <button
                type="button"
                onClick={cancelDictation}
                title="Cancel recording (Esc)"
                className="p-0.5 rounded hover:bg-rose-500/25 text-rose-300 hover:text-white cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </>
          ) : (
            <span className="pointer-events-none">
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
        onClick={() => {
          if (phase === 'idle') {
            void startDictation();
          } else if (phase === 'recording') {
            void stopAndTranscribe();
          }
        }}
        title={
          phase === 'recording'
            ? 'Stop & transcribe (Alt+M · Esc cancels)'
            : phase === 'transcribing'
              ? 'Transcribing locally...'
              : 'Dictate locally (Alt+M)'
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
            ? 'bg-rose-600 hover:bg-rose-500 border-rose-400 text-white'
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
