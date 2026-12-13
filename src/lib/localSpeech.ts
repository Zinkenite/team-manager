export const VOICE_MODEL_ID = 'onnx-community/whisper-tiny.en';

type ProgressListener = (info: { percent: number; status: string }) => void;

interface WorkerResponse {
  type: 'progress' | 'ready' | 'result' | 'error';
  id?: number;
  percent?: number;
  status?: string;
  text?: string;
  backend?: 'webgpu' | 'wasm' | null;
  message?: string;
}

let speechWorker: Worker | null = null;
let currentBackend: 'webgpu' | 'wasm' | null = null;
let nextRequestId = 1;
const pendingRequests = new Map<
  number,
  { resolve: (text: string) => void; reject: (err: Error) => void }
>();
const progressListeners = new Set<ProgressListener>();

export function getSpeechBackend(): 'webgpu' | 'wasm' | null {
  return currentBackend;
}

function getSpeechWorker(): Worker {
  if (!speechWorker) {
    speechWorker = new Worker(new URL('./speechWorker.ts', import.meta.url), {
      type: 'module',
    });
    speechWorker.addEventListener('message', (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (!msg) return;
      if (msg.type === 'ready') {
        if (msg.backend === 'webgpu' || msg.backend === 'wasm') {
          currentBackend = msg.backend;
        }
        return;
      }
      if (msg.type === 'progress') {
        const payload = {
          percent: Number(msg.percent ?? 0),
          status: String(msg.status ?? 'loading'),
        };
        for (const fn of progressListeners) fn(payload);
        return;
      }
      if (typeof msg.id !== 'number') return;
      const pending = pendingRequests.get(msg.id);
      if (!pending) return;
      pendingRequests.delete(msg.id);
      if (msg.type === 'result') {
        if (msg.backend === 'webgpu' || msg.backend === 'wasm') {
          currentBackend = msg.backend;
        }
        pending.resolve(msg.text ?? '');
      } else {
        pending.reject(new Error(msg.message || 'Speech transcription failed.'));
      }
    });
    speechWorker.addEventListener('error', (err) => {
      const error = new Error(err.message || 'Local speech worker crashed.');
      for (const [, p] of pendingRequests) p.reject(error);
      pendingRequests.clear();
      speechWorker?.terminate();
      speechWorker = null;
      currentBackend = null;
    });
  }
  return speechWorker;
}

export function onSpeechProgress(listener: ProgressListener): () => void {
  progressListeners.add(listener);
  return () => {
    progressListeners.delete(listener);
  };
}

export async function preloadSpeechModel(): Promise<'webgpu' | 'wasm'> {
  const worker = getSpeechWorker();
  const id = nextRequestId++;
  await new Promise<string>((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject });
    worker.postMessage({ type: 'preload', id });
  });
  return currentBackend ?? 'wasm';
}

export async function isSpeechModelCached(): Promise<boolean> {
  if (typeof window === 'undefined' || !('caches' in window)) return false;
  try {
    const names = await window.caches.keys();
    for (const name of names) {
      const cache = await window.caches.open(name);
      const reqs = await cache.keys();
      if (reqs.some((r) => r.url.includes('whisper-tiny.en'))) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export async function clearSpeechModelCache(): Promise<void> {
  if (typeof window !== 'undefined' && 'caches' in window) {
    try {
      const names = await window.caches.keys();
      for (const name of names) {
        const cache = await window.caches.open(name);
        const reqs = await cache.keys();
        for (const r of reqs) {
          if (r.url.includes('whisper-tiny.en')) {
            await cache.delete(r);
          }
        }
      }
    } catch {
      // ignore cache errors
    }
  }
  if (speechWorker) {
    for (const [, p] of pendingRequests) {
      p.reject(new Error('Voice model cache cleared.'));
    }
    pendingRequests.clear();
    speechWorker.terminate();
    speechWorker = null;
  }
  currentBackend = null;
}

async function decodeTo16kMonoPcm(blob: Blob): Promise<Float32Array> {
  const arrayBuffer = await blob.arrayBuffer();
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is unavailable in this environment.');
  }

  let ctx: AudioContext;
  try {
    ctx = new AudioCtx({ sampleRate: 16000 });
  } catch {
    ctx = new AudioCtx();
  }

  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    if (decoded.sampleRate === 16000 && decoded.numberOfChannels === 1) {
      return new Float32Array(decoded.getChannelData(0));
    }
    const targetLen = Math.max(1, Math.ceil(decoded.duration * 16000));
    const offline = new OfflineAudioContext(1, targetLen, 16000);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    return new Float32Array(rendered.getChannelData(0));
  } finally {
    await ctx.close().catch(() => {});
  }
}

export function transcribePcm(audio: Float32Array): Promise<string> {
  const worker = getSpeechWorker();
  const id = nextRequestId++;
  return new Promise<string>((resolve, reject) => {
    pendingRequests.set(id, { resolve, reject });
    worker.postMessage({ type: 'transcribe', id, audio }, [audio.buffer]);
  });
}

export interface LocalRecorderOptions {
  deviceId?: string;
  autoStopOnSilence?: boolean;
  onLevel?: (level: number) => void;
  onAutoStop?: () => void;
}

export interface LocalRecorderSession {
  start: () => Promise<void>;
  stop: () => Promise<string>;
  cancel: () => void;
}

export async function openMicrophoneStream(deviceId?: string): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Microphone access is unavailable in this window.');
  }
  const baseConstraints: MediaTrackConstraints = {
    channelCount: 1,
    echoCancellation: true,
    noiseSuppression: true,
  };
  if (deviceId) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: { ...baseConstraints, deviceId: { exact: deviceId } },
      });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      if (name !== 'OverconstrainedError' && name !== 'NotFoundError') {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Microphone permission or device error: ${msg}`);
      }
    }
  }
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: baseConstraints });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Microphone permission or device error: ${msg}`);
  }
}

export function attachLiveLevelMeter(
  stream: MediaStream,
  onLevel: (level: number) => void,
  vad?: { enabled?: boolean; onSilence?: () => void }
): () => void {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return () => {};

  const ctx = new AudioCtx();
  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 256;
  source.connect(analyser);

  const data = new Uint8Array(analyser.frequencyBinCount);
  let rafId = 0;
  let disposed = false;
  let speechDetected = false;
  let silenceStartedAt = 0;
  let silenceFired = false;

  const tick = () => {
    if (disposed) return;
    analyser.getByteTimeDomainData(data);
    let sumSq = 0;
    for (let i = 0; i < data.length; i++) {
      const v = (data[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / data.length);
    const normalized = Math.min(1, rms * 5.5);
    onLevel(normalized);

    if (vad?.enabled && !silenceFired) {
      const now = Date.now();
      if (rms > 0.024) {
        speechDetected = true;
        silenceStartedAt = 0;
      } else if (speechDetected && rms < 0.015) {
        if (!silenceStartedAt) {
          silenceStartedAt = now;
        } else if (now - silenceStartedAt >= 2200) {
          silenceFired = true;
          vad.onSilence?.();
        }
      }
    }

    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);

  return () => {
    disposed = true;
    cancelAnimationFrame(rafId);
    try {
      source.disconnect();
      analyser.disconnect();
    } catch {
      // ignore
    }
    void ctx.close().catch(() => {});
  };
}

export function createLocalRecorder(options?: LocalRecorderOptions): LocalRecorderSession {
  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  let chunks: BlobPart[] = [];
  let stopMeter: (() => void) | null = null;

  const cleanup = () => {
    if (stopMeter) {
      stopMeter();
      stopMeter = null;
    }
    if (stream) {
      for (const t of stream.getTracks()) t.stop();
      stream = null;
    }
    options?.onLevel?.(0);
  };

  return {
    async start() {
      stream = await openMicrophoneStream(options?.deviceId);
      chunks = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorder.addEventListener('dataavailable', (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      });

      if (options?.onLevel || options?.autoStopOnSilence) {
        stopMeter = attachLiveLevelMeter(
          stream,
          (lvl) => options?.onLevel?.(lvl),
          {
            enabled: options?.autoStopOnSilence,
            onSilence: () => options?.onAutoStop?.(),
          }
        );
      }

      recorder.start(250);
    },

    async stop() {
      const rec = recorder;
      if (!rec) {
        cleanup();
        return '';
      }
      const blob = await new Promise<Blob>((resolve) => {
        rec.addEventListener(
          'stop',
          () => {
            resolve(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }));
          },
          { once: true }
        );
        if (rec.state !== 'inactive') {
          rec.stop();
        } else {
          resolve(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }));
        }
      });
      recorder = null;
      cleanup();
      if (blob.size < 200) return '';
      const pcm = await decodeTo16kMonoPcm(blob);
      if (pcm.length < 1600) return '';
      return transcribePcm(pcm);
    },

    cancel() {
      try {
        if (recorder && recorder.state !== 'inactive') {
          recorder.stop();
        }
      } catch {
        // ignore
      }
      recorder = null;
      chunks = [];
      cleanup();
    },
  };
}
