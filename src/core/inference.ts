import { detectDeviceCapabilities } from './device';
import { recordExternalModelCache } from './model-cache';
import type { ComputeBackend, ModelSpec, ProgressInfo } from './types';

export const RECOMMENDED_MODELS: Record<string, ModelSpec> = {
  whisperTiny: {
    id: 'whisper-tiny-en',
    label: 'Whisper Tiny (EN)',
    hfId: 'Xenova/whisper-tiny.en',
    sizeMB: 40,
    task: 'automatic-speech-recognition',
    license: 'MIT',
    fallbackNote: 'Uses Web Speech API / energy-based segmenter if offline or unavailable.',
  },
  whisperTinyMulti: {
    id: 'whisper-tiny-multi',
    label: 'Whisper Tiny (Multilingual)',
    hfId: 'Xenova/whisper-tiny',
    sizeMB: 42,
    task: 'automatic-speech-recognition',
    license: 'MIT',
    fallbackNote: 'Supports Hindi/Indian English + 90 languages; falls back to demo transcript offline.',
  },
  rmbg: {
    id: 'rmbg-1.4',
    label: 'RMBG-1.4 Background Removal',
    hfId: 'briaai/RMBG-1.4',
    sizeMB: 44,
    task: 'image-segmentation',
    license: 'CC-BY-NC-4.0',
    fallbackNote: 'Falls back to fast edge-aware chroma/grabcut segmentation offline.',
  },
  modnet: {
    id: 'modnet-portrait',
    label: 'MODNet Portrait Matting',
    hfId: 'Xenova/modnet',
    sizeMB: 25,
    task: 'image-segmentation',
    license: 'Apache-2.0',
    fallbackNote: 'Falls back to radial/edge portrait matte offline.',
  },
  depthSmall: {
    id: 'depth-anything-v2-small',
    label: 'Depth Anything V2 Small',
    hfId: 'onnx-community/depth-anything-v2-small',
    sizeMB: 28,
    task: 'depth-estimation',
    license: 'Apache-2.0',
    fallbackNote: 'Falls back to luminance + Sobel gradient pseudo-depth map offline.',
  },
  embeddings: {
    id: 'all-minilm-l6-v2',
    label: 'all-MiniLM-L6-v2 Embeddings',
    hfId: 'Xenova/all-MiniLM-L6-v2',
    sizeMB: 23,
    task: 'feature-extraction',
    license: 'Apache-2.0',
    fallbackNote: 'Falls back to local TF-IDF / BM25 cosine similarity offline.',
  },
  translateEnHi: {
    id: 'opus-mt-en-hi',
    label: 'OPUS-MT EN → HI',
    hfId: 'Xenova/opus-mt-en-hi',
    sizeMB: 78,
    task: 'translation',
    license: 'Apache-2.0',
    fallbackNote: 'Falls back to built-in phrasebook & glossary translation offline.',
  },
  translateMulti: {
    id: 'nllb-200-distilled-600m',
    label: 'NLLB-200 Distilled',
    hfId: 'Xenova/nllb-200-distilled-600M',
    sizeMB: 340,
    task: 'translation',
    license: 'CC-BY-NC-4.0',
    fallbackNote: 'Heavier multilingual model; use only on devices with >= 6 GB RAM.',
  },
  summarizer: {
    id: 'distilbart-cnn-6-6',
    label: 'DistilBART Summarizer',
    hfId: 'Xenova/distilbart-cnn-6-6',
    sizeMB: 120,
    task: 'summarization',
    license: 'Apache-2.0',
    fallbackNote: 'Falls back to extractive TextRank sentence scoring offline.',
  },
  flanT5: {
    id: 'flan-t5-small',
    label: 'Flan-T5 Small Instruct',
    hfId: 'Xenova/LaMini-Flan-T5-77M',
    sizeMB: 77,
    task: 'text2text-generation',
    license: 'CC-BY-NC-4.0',
    fallbackNote: 'Falls back to deterministic template/heuristic rewriting offline.',
  },
  sentiment: {
    id: 'distilbert-sentiment',
    label: 'DistilBERT Sentiment',
    hfId: 'Xenova/distilbert-base-uncased-finetuned-sst-2-english',
    sizeMB: 67,
    task: 'text-classification',
    license: 'Apache-2.0',
    fallbackNote: 'Falls back to fast lexicon-based sentiment scoring offline.',
  },
};

export const RECOMMENDED_MODEL_LIST: ModelSpec[] = Object.values(RECOMMENDED_MODELS);

export interface PipelineLoadOptions {
  dtype?: 'q8' | 'q4' | 'fp16' | 'fp32';
  preferredDevice?: ComputeBackend;
  onProgress?: (info: ProgressInfo) => void;
  modelSpec?: ModelSpec;
}

type TransformersModule = typeof import('@huggingface/transformers');
type PipelineInstance = (input: unknown, options?: Record<string, unknown>) => Promise<unknown>;

interface CachedPipelineEntry {
  pipeline: PipelineInstance & { dispose?: () => Promise<void> };
  backend: ComputeBackend;
  task: string;
  modelId: string;
  loadedAt: number;
}

const pipelineCache = new Map<string, CachedPipelineEntry>();
let transformersPromise: Promise<TransformersModule> | null = null;

export async function loadTransformers(): Promise<TransformersModule> {
  if (!transformersPromise) {
    transformersPromise = import('@huggingface/transformers').then((mod) => {
      try {
        if (mod.env) {
          mod.env.allowLocalModels = false;
          mod.env.useBrowserCache = true;
        }
      } catch {
        /* ignore env config errors */
      }
      return mod;
    });
  }
  return transformersPromise;
}

export function getPipelineCacheKey(task: string, modelId: string, device?: string): string {
  return `${task}::${modelId}::${device ?? 'auto'}`;
}

export async function selectBestDevice(preferred?: ComputeBackend): Promise<ComputeBackend> {
  const caps = await detectDeviceCapabilities();
  if (preferred === 'webgpu' && caps.webgpu) return 'webgpu';
  if (preferred === 'webgl' && caps.webgl2) return 'webgl';
  if (preferred === 'wasm' && caps.wasm) return 'wasm';
  return caps.preferredBackend;
}

export async function loadPipeline(
  task: string,
  modelId: string,
  options: PipelineLoadOptions = {}
): Promise<{ pipeline: PipelineInstance; backend: ComputeBackend; key: string }> {
  const backend = await selectBestDevice(options.preferredDevice);
  const key = getPipelineCacheKey(task, modelId, backend);
  const existing = pipelineCache.get(key);
  if (existing) {
    options.onProgress?.({ progress: 100, label: 'Loaded from RAM cache', stage: 'ready' });
    return { pipeline: existing.pipeline, backend: existing.backend, key };
  }

  options.onProgress?.({ progress: 5, label: 'Initializing Transformers.js runtime…', stage: 'init' });
  const mod = await loadTransformers();

  const deviceOrder: ComputeBackend[] =
    backend === 'webgpu'
      ? ['webgpu', 'wasm']
      : backend === 'webgl'
        ? ['wasm']
        : ['wasm'];

  let lastError: unknown = null;

  for (const device of deviceOrder) {
    try {
      const progressCallback = (event: {
        status?: string;
        file?: string;
        progress?: number;
        loaded?: number;
        total?: number;
      }) => {
        const pct = typeof event.progress === 'number' ? Math.max(5, Math.min(99, event.progress)) : 50;
        const stage = event.status ?? 'downloading';
        const label = event.file ? `${stage}: ${event.file}` : stage;
        options.onProgress?.({
          progress: pct,
          label,
          stage,
          loadedBytes: event.loaded,
          totalBytes: event.total,
        });
      };

      const dtype = options.dtype ?? (device === 'webgpu' ? 'fp16' : 'q8');

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const created = (await (mod.pipeline as any)(task, modelId, {
        device,
        dtype,
        progress_callback: progressCallback,
      })) as PipelineInstance & { dispose?: () => Promise<void> };

      const finalKey = getPipelineCacheKey(task, modelId, device);
      pipelineCache.set(finalKey, {
        pipeline: created,
        backend: device,
        task,
        modelId,
        loadedAt: Date.now(),
      });

      if (options.modelSpec) {
        void recordExternalModelCache({
          id: options.modelSpec.id,
          label: options.modelSpec.label,
          hfId: options.modelSpec.hfId,
          backend: 'indexeddb',
          sizeBytes: Math.round(options.modelSpec.sizeMB * 1024 * 1024),
          mimeType: 'application/octet-stream',
          task: options.modelSpec.task,
          metadata: { source: 'transformers-browser-cache', device },
        }).catch(() => undefined);
      }

      options.onProgress?.({ progress: 100, label: `Ready on ${device.toUpperCase()}`, stage: 'ready' });
      return { pipeline: created, backend: device, key: finalKey };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Failed to load ${task} pipeline for ${modelId}`);
}

export function listActivePipelines(): { key: string; task: string; modelId: string; backend: ComputeBackend; loadedAt: number }[] {
  return Array.from(pipelineCache.entries()).map(([key, v]) => ({
    key,
    task: v.task,
    modelId: v.modelId,
    backend: v.backend,
    loadedAt: v.loadedAt,
  }));
}

export async function disposePipeline(key: string): Promise<boolean> {
  const entry = pipelineCache.get(key);
  if (!entry) return false;
  pipelineCache.delete(key);
  try {
    await entry.pipeline.dispose?.();
  } catch {
    /* noop */
  }
  return true;
}

export async function disposeAllPipelines(): Promise<void> {
  const entries = Array.from(pipelineCache.values());
  pipelineCache.clear();
  await Promise.all(
    entries.map(async (e) => {
      try {
        await e.pipeline.dispose?.();
      } catch {
        /* noop */
      }
    })
  );
}

/**
 * Pure local cosine similarity helper for embeddings (works with number[] or Float32Array).
 */
export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Zero-network fallback text embedding via hashed n-gram TF vector (384 dims)
 * so semantic search / clustering works instantaneously offline.
 */
export function computeLocalTextEmbedding(text: string, dims = 384): Float32Array {
  const vec = new Float32Array(dims);
  const cleaned = text.toLowerCase().replace(/[^a-z0-9\u0900-\u097f\s]/g, ' ');
  const tokens = cleaned.split(/\s+/).filter((t) => t.length > 1);
  if (tokens.length === 0) return vec;

  const hashToken = (s: string, seed = 2166136261): number => {
    let h = seed >>> 0;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h;
  };

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const h1 = hashToken(tok) % dims;
    const sign1 = (hashToken(tok, 17) & 1) === 0 ? 1 : -1;
    vec[h1] += sign1 * 1.2;

    if (i < tokens.length - 1) {
      const bi = `${tok}_${tokens[i + 1]}`;
      const hb = hashToken(bi, 53) % dims;
      vec[hb] += 0.7;
    }
  }

  let norm = 0;
  for (let i = 0; i < dims; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < dims; i++) vec[i] /= norm;
  return vec;
}
