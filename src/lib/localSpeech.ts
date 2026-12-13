type ProgressListener = (info: { percent: number; status: string }) => void;

interface WorkerResponse {
  type: 'progress' | 'result' | 'error';
  id?: number;
  percent?: number;
  status?: string;
  text?: string;
  message?: string;
}

let speechWorker: Worker | null = null;
let nextRequestId = 1;
const pendingRequests = new Map<
  number,
  { resolve: (text: string) => void; reject: (err: Error) => void }
>();
const progressListeners = new Set<ProgressListener>();

function getSpeechWorker(): Worker {
  if (!speechWorker) {
    speechWorker = new Worker(new URL('./speechWorker.ts', import.meta.url), {
      type: 'module',
    });
    speechWorker.addEventListener('message', (ev: MessageEvent<WorkerResponse>) => {
      const msg = ev.data;
      if (!msg) return;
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

export interface LocalRecorderSession {
  start: () => Promise<void>;
  stop: () => Promise<string>;
  cancel: () => void;
}

export function createLocalRecorder(): LocalRecorderSession {
  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  let chunks: BlobPart[] = [];

  const cleanupTracks = () => {
    if (stream) {
      for (const t of stream.getTracks()) t.stop();
      stream = null;
    }
  };

  return {
    async start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Microphone access is unavailable in this window.');
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Microphone permission or device error: ${msg}`);
      }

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
      recorder.start(250);
    },

    async stop() {
      const rec = recorder;
      if (!rec) {
        cleanupTracks();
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
      cleanupTracks();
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
      cleanupTracks();
    },
  };
}
