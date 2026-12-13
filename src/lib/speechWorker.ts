import { env, pipeline } from '@huggingface/transformers';

env.allowLocalModels = false;
env.useBrowserCache = true;

interface TranscribeRequest {
  type: 'transcribe';
  id: number;
  audio: Float32Array;
}

type TranscriberFn = (
  audio: Float32Array,
  options?: {
    chunk_length_s?: number;
    stride_length_s?: number;
    return_timestamps?: boolean;
  }
) => Promise<{ text?: string } | Array<{ text?: string }>>;

const workerScope = self as unknown as {
  postMessage: (msg: unknown) => void;
  addEventListener: (
    type: 'message',
    listener: (ev: MessageEvent<TranscribeRequest>) => void
  ) => void;
};

const MODEL_ID = 'onnx-community/whisper-tiny.en';
let transcriberPromise: Promise<TranscriberFn> | null = null;

async function hasWebGpu(): Promise<boolean> {
  try {
    const nav = navigator as unknown as {
      gpu?: { requestAdapter?: () => Promise<unknown> };
    };
    if (!nav?.gpu?.requestAdapter) return false;
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function getTranscriber(): Promise<TranscriberFn> {
  if (!transcriberPromise) {
    transcriberPromise = (async () => {
      const onProgress = (info: { status?: string; progress?: number }) => {
        if (typeof info.progress === 'number') {
          workerScope.postMessage({
            type: 'progress',
            percent: Math.round(info.progress),
            status: info.status || 'loading',
          });
        } else if (info.status) {
          workerScope.postMessage({
            type: 'progress',
            percent: 0,
            status: info.status,
          });
        }
      };

      const useGpu = await hasWebGpu();
      if (useGpu) {
        try {
          const fn = await pipeline('automatic-speech-recognition', MODEL_ID, {
            device: 'webgpu',
            dtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
            progress_callback: onProgress,
          } as Parameters<typeof pipeline>[2]);
          return fn as unknown as TranscriberFn;
        } catch {
          // Fall back seamlessly to local CPU WASM backend
        }
      }

      const fn = await pipeline('automatic-speech-recognition', MODEL_ID, {
        device: 'wasm',
        dtype: 'q8',
        progress_callback: onProgress,
      } as Parameters<typeof pipeline>[2]);
      return fn as unknown as TranscriberFn;
    })().catch((err) => {
      transcriberPromise = null;
      throw err;
    });
  }
  return transcriberPromise;
}

workerScope.addEventListener('message', async (ev) => {
  const msg = ev.data;
  if (!msg || msg.type !== 'transcribe') return;
  try {
    const transcriber = await getTranscriber();
    const output = await transcriber(msg.audio, {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: false,
    });
    const text = Array.isArray(output) ? output.map((o) => o.text || '').join(' ') : output?.text || '';
    workerScope.postMessage({
      type: 'result',
      id: msg.id,
      text: text.trim(),
    });
  } catch (err) {
    workerScope.postMessage({
      type: 'error',
      id: msg.id,
      message: err instanceof Error ? err.message : String(err),
    });
  }
});
