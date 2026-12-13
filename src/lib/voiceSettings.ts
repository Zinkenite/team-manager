export interface VoiceSettings {
  enabled: boolean;
  deviceId: string;
  autoStopOnSilence: boolean;
}

const STORAGE_KEY = 'hacktrack:voice-settings';
const CHANGE_EVENT = 'hacktrack:voice-settings-changed';

const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  enabled: true,
  deviceId: '',
  autoStopOnSilence: true,
};

export function loadVoiceSettings(): VoiceSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_VOICE_SETTINGS };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_VOICE_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<VoiceSettings>;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : true,
      deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : '',
      autoStopOnSilence:
        typeof parsed.autoStopOnSilence === 'boolean' ? parsed.autoStopOnSilence : true,
    };
  } catch {
    return { ...DEFAULT_VOICE_SETTINGS };
  }
}

export function saveVoiceSettings(patch: Partial<VoiceSettings>): VoiceSettings {
  const next: VoiceSettings = {
    ...loadVoiceSettings(),
    ...patch,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }
  return next;
}

export function subscribeVoiceSettings(
  listener: (next: VoiceSettings) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => listener(loadVoiceSettings());
  window.addEventListener(CHANGE_EVENT, handler);
  window.addEventListener('storage', handler);
  return () => {
    window.removeEventListener(CHANGE_EVENT, handler);
    window.removeEventListener('storage', handler);
  };
}
