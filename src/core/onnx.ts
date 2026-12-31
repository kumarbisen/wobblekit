import { detectDeviceCapabilities } from './device';
import { getCachedModel, listCachedModels, putCachedModel } from './model-cache';
import type { CachedModelEntry, ProgressInfo } from './types';

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export type OnnxInpaintModelKind = 'migan' | 'lama' | 'custom';

export interface OnnxInpaintModelSpec {
  id: string;
  label: string;
  url: string;
  sizeMB: number;
  kind: 'migan' | 'lama';
  license: string;
  inputNote: string;
  filename: string;
}

export const ONNX_INPAINT_MODELS: OnnxInpaintModelSpec[] = [
  {
    id: 'migan-pipeline-v2',
    label: 'MI-GAN Pipeline v2 (WatermarkOut)',
    url: 'https://huggingface.co/andraniksargsyan/migan/resolve/main/migan_pipeline_v2.onnx',
    sizeMB: 28,
    kind: 'migan',
    license: 'MIT',
    inputNote: 'Dynamic uint8 NCHW (mask: 255=keep, 0=erase)',
    filename: 'migan_pipeline_v2.onnx',
  },
  {
    id: 'lama-fp32',
    label: 'LaMa Inpainting (FP32)',
    url: 'https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx',
    sizeMB: 208,
    kind: 'lama',
    license: 'Apache-2.0',
    inputNote: '512×512 float32 NCHW (mask: 0=keep, 1=erase)',
    filename: 'lama_fp32.onnx',
  },
];

export function getOnnxInpaintModelSpec(id: string): OnnxInpaintModelSpec | undefined {
  return ONNX_INPAINT_MODELS.find((m) => m.id === id);
}

type OrtModule = typeof import('onnxruntime-web');
export type OrtInferenceSession = import('onnxruntime-web').InferenceSession;

interface ActiveOnnxEntry {
  session: OrtInferenceSession;
  backend: 'webgpu' | 'wasm';
  cacheId: string;
  loadedAt: number;
}

const sessionCache = new Map<string, ActiveOnnxEntry>();
let ortPromise: Promise<OrtModule> | null = null;

async function loadOrt(): Promise<OrtModule> {
  if (!ortPromise) {
    ortPromise = import('onnxruntime-web').then((mod) => {
      try {
        // Static hosting often lacks COOP/COEP headers; keep threads=1 unless isolated.
        const isolated = typeof crossOriginIsolated !== 'undefined' && crossOriginIsolated;
        mod.env.wasm.numThreads = isolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
        mod.env.wasm.proxy = false;
      } catch {
        /* ignore env setup errors */
      }
      return mod;
    });
  }
  return ortPromise;
}

export async function isModelCached(cacheId: string): Promise<CachedModelEntry | null> {
  const entries = await listCachedModels();
  return entries.find((e) => e.id === cacheId) ?? null;
}

export async function downloadModelToCache(
  spec: OnnxInpaintModelSpec,
  onProgress?: (info: ProgressInfo) => void,
  signal?: AbortSignal
): Promise<CachedModelEntry> {
  onProgress?.({
    progress: 2,
    label: `Connecting to download ${spec.label}…`,
    stage: 'connecting',
  });

  let response: Response;
  try {
    response = await fetch(spec.url, { signal, mode: 'cors' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new Error(
      `Network or CORS blocked downloading ${spec.label}. You can download ${spec.filename} manually and use "Import Local .onnx" for 100% offline use.`
    );
  }

  if (!response.ok) {
    throw new Error(
      `Download failed (HTTP ${response.status} ${response.statusText}) for ${spec.label}. Try "Import Local .onnx" if offline or rate-limited.`
    );
  }

  const contentLengthHeader = response.headers.get('content-length');
  const expectedTotal = contentLengthHeader ? Number(contentLengthHeader) : Math.round(spec.sizeMB * 1024 * 1024);

  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let loadedBytes = 0;

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          const copy = new Uint8Array(value.byteLength);
          copy.set(value);
          chunks.push(copy);
          loadedBytes += value.byteLength;
          const pct = expectedTotal > 0 ? Math.min(97, (loadedBytes / expectedTotal) * 100) : 50;
          const loadedMB = (loadedBytes / (1024 * 1024)).toFixed(1);
          const totalMB = expectedTotal > 0 ? (expectedTotal / (1024 * 1024)).toFixed(0) : '?';
          onProgress?.({
            progress: pct,
            loadedBytes,
            totalBytes: expectedTotal,
            label: `Downloading ${spec.filename}: ${loadedMB} / ${totalMB} MB`,
            stage: 'downloading',
          });
        }
      }
    } finally {
      reader.releaseLock();
    }
  } else {
    const buf = await response.arrayBuffer();
    chunks.push(new Uint8Array(buf));
    loadedBytes = buf.byteLength;
  }

  onProgress?.({
    progress: 98,
    loadedBytes,
    totalBytes: loadedBytes,
    label: `Saving ${spec.filename} to browser storage (OPFS/IndexedDB)…`,
    stage: 'saving',
  });

  const blob = new Blob(chunks, { type: 'application/octet-stream' });
  const entry = await putCachedModel(spec.id, blob, {
    label: spec.label,
    task: 'inpainting',
    preferOpfs: true,
    metadata: {
      kind: spec.kind,
      url: spec.url,
      filename: spec.filename,
      license: spec.license,
      source: 'online-download',
    },
  });

  onProgress?.({
    progress: 100,
    loadedBytes: blob.size,
    totalBytes: blob.size,
    label: `Saved ${spec.label} (${entry.backend.toUpperCase()})`,
    stage: 'ready',
  });
  return entry;
}

export interface ImportLocalModelOptions {
  id?: string;
  label?: string;
  kind?: OnnxInpaintModelKind;
  task?: string;
}

export async function importLocalModelFile(
  file: File,
  specOrCustom?: OnnxInpaintModelSpec | ImportLocalModelOptions
): Promise<CachedModelEntry> {
  if (!file || file.size === 0) {
    throw new Error('Selected model file is empty.');
  }
  const lower = file.name.toLowerCase();
  if (!lower.endsWith('.onnx')) {
    throw new Error(`Expected a .onnx model file, got "${file.name}".`);
  }

  const isSpec =
    specOrCustom !== undefined && 'url' in specOrCustom && 'filename' in specOrCustom;

  const baseId =
    specOrCustom?.id ??
    `local-onnx-${file.name
      .toLowerCase()
      .replace(/\.onnx$/i, '')
      .replace(/[^a-z0-9._-]+/g, '-')
      .slice(0, 48)}`;

  const label = specOrCustom?.label ?? file.name.replace(/\.onnx$/i, '');
  const kind: OnnxInpaintModelKind =
    specOrCustom?.kind ??
    (lower.includes('lama') ? 'lama' : lower.includes('migan') ? 'migan' : 'custom');
  const task = isSpec ? 'inpainting' : (specOrCustom?.task ?? (kind === 'custom' ? 'onnx-custom' : 'inpainting'));

  const blob =
    file.type === 'application/octet-stream'
      ? file
      : new Blob([file], { type: 'application/octet-stream' });

  return await putCachedModel(baseId, blob, {
    label,
    task,
    preferOpfs: true,
    metadata: {
      kind,
      source: 'local-import',
      originalName: file.name,
      filename: isSpec ? specOrCustom.filename : file.name,
      ...(isSpec ? { url: specOrCustom.url, license: specOrCustom.license } : {}),
    },
  });
}

export async function exportCachedModelToDisk(cacheId: string, filename?: string): Promise<boolean> {
  const cached = await getCachedModel(cacheId);
  if (!cached) {
    throw new Error(`Model "${cacheId}" is not currently saved in OPFS/IndexedDB.`);
  }
  const meta = cached.meta.metadata ?? {};
  const metaName =
    (typeof meta.originalName === 'string' && meta.originalName) ||
    (typeof meta.filename === 'string' && meta.filename) ||
    `${cacheId}.onnx`;
  const outName = filename || metaName;
  triggerBlobDownload(cached.blob, outName.endsWith('.onnx') ? outName : `${outName}.onnx`);
  return true;
}

export async function loadOnnxSessionFromCache(
  cacheId: string,
  options: {
    preferredBackend?: 'webgpu' | 'wasm';
    onProgress?: (info: ProgressInfo) => void;
  } = {}
): Promise<{ session: OrtInferenceSession; backend: 'webgpu' | 'wasm'; key: string }> {
  const caps = await detectDeviceCapabilities();
  const tryOrder: ('webgpu' | 'wasm')[] =
    options.preferredBackend === 'wasm' || !caps.webgpu
      ? ['wasm']
      : ['webgpu', 'wasm'];

  // Return cached session if already loaded in RAM on any preferred provider
  for (const backend of tryOrder) {
    const key = `${cacheId}::${backend}`;
    const existing = sessionCache.get(key);
    if (existing) {
      options.onProgress?.({
        progress: 100,
        label: `Session ready in RAM (${backend.toUpperCase()})`,
        stage: 'ready',
      });
      return { session: existing.session, backend: existing.backend, key };
    }
  }

  options.onProgress?.({ progress: 10, label: 'Reading cached model from storage…', stage: 'reading' });
  const cached = await getCachedModel(cacheId);
  if (!cached) {
    throw new Error(
      `Model "${cacheId}" is not saved locally yet. Download it online or import a local .onnx file first.`
    );
  }

  options.onProgress?.({ progress: 35, label: 'Loading ONNX Runtime Web…', stage: 'init' });
  const ort = await loadOrt();
  const modelBytes = new Uint8Array(await cached.blob.arrayBuffer());

  let lastError: unknown = null;
  for (const backend of tryOrder) {
    try {
      options.onProgress?.({
        progress: backend === 'webgpu' ? 60 : 80,
        label: `Compiling ONNX graph on ${backend.toUpperCase()}…`,
        stage: 'compiling',
      });
      const session = await ort.InferenceSession.create(modelBytes, {
        executionProviders: [backend],
        graphOptimizationLevel: 'all',
      });
      const key = `${cacheId}::${backend}`;
      sessionCache.set(key, {
        session,
        backend,
        cacheId,
        loadedAt: Date.now(),
      });
      options.onProgress?.({
        progress: 100,
        label: `Model ready on ${backend.toUpperCase()}`,
        stage: 'ready',
      });
      return { session, backend, key };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`Failed to initialize ONNX session for "${cacheId}"`);
}

export function listActiveOnnxSessions(): {
  key: string;
  cacheId: string;
  backend: 'webgpu' | 'wasm';
  loadedAt: number;
}[] {
  return Array.from(sessionCache.entries()).map(([key, v]) => ({
    key,
    cacheId: v.cacheId,
    backend: v.backend,
    loadedAt: v.loadedAt,
  }));
}

export async function disposeOnnxSession(key: string): Promise<boolean> {
  const entry = sessionCache.get(key);
  if (!entry) return false;
  sessionCache.delete(key);
  try {
    await entry.session.release?.();
  } catch {
    /* noop */
  }
  return true;
}

export async function disposeAllOnnxSessions(): Promise<void> {
  const entries = Array.from(sessionCache.values());
  sessionCache.clear();
  await Promise.all(
    entries.map(async (e) => {
      try {
        await e.session.release?.();
      } catch {
        /* noop */
      }
    })
  );
}

function resolveInputNames(session: OrtInferenceSession): { imageName: string; maskName: string } {
  const names = session.inputNames;
  const maskName =
    names.find((n) => /mask/i.test(n)) ??
    names[1] ??
    'mask';
  const imageName =
    names.find((n) => n !== maskName && /img|image|input/i.test(n)) ??
    names.find((n) => n !== maskName) ??
    names[0] ??
    'image';
  return { imageName, maskName };
}

function resizeMaskNearest(
  mask: Uint8Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Uint8Array {
  const out = new Uint8Array(dstW * dstH);
  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y / dstH) * srcH));
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x / dstW) * srcW));
      out[y * dstW + x] = mask[sy * srcW + sx] > 0 ? 1 : 0;
    }
  }
  return out;
}

function decodeRgbTensorToImageData(
  data: ArrayLike<number>,
  dims: readonly number[],
  fallbackW: number,
  fallbackH: number,
  isUint8: boolean
): ImageData {
  // Handle [1, 3, H, W], [3, H, W], [1, H, W, 3], or [H, W, 3]
  let w = fallbackW;
  let h = fallbackH;
  let layout: 'nchw' | 'nhwc' = 'nchw';

  if (dims.length === 4) {
    if (dims[1] === 3) {
      layout = 'nchw';
      h = dims[2];
      w = dims[3];
    } else if (dims[3] === 3) {
      layout = 'nhwc';
      h = dims[1];
      w = dims[2];
    }
  } else if (dims.length === 3) {
    if (dims[0] === 3) {
      layout = 'nchw';
      h = dims[1];
      w = dims[2];
    } else if (dims[2] === 3) {
      layout = 'nhwc';
      h = dims[0];
      w = dims[1];
    }
  }

  let scale = 1;
  if (!isUint8) {
    let maxVal = 0;
    const step = Math.max(1, Math.floor(data.length / 4096));
    for (let i = 0; i < data.length; i += step) {
      const v = data[i];
      if (v > maxVal) maxVal = v;
    }
    scale = maxVal <= 1.5 ? 255 : 1;
  }

  const out = new ImageData(w, h);
  const dst = out.data;
  const plane = w * h;

  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

  if (layout === 'nchw') {
    for (let i = 0; i < plane; i++) {
      dst[i * 4] = clampByte(data[i] * scale);
      dst[i * 4 + 1] = clampByte(data[plane + i] * scale);
      dst[i * 4 + 2] = clampByte(data[plane * 2 + i] * scale);
      dst[i * 4 + 3] = 255;
    }
  } else {
    for (let i = 0; i < plane; i++) {
      dst[i * 4] = clampByte(data[i * 3] * scale);
      dst[i * 4 + 1] = clampByte(data[i * 3 + 1] * scale);
      dst[i * 4 + 2] = clampByte(data[i * 3 + 2] * scale);
      dst[i * 4 + 3] = 255;
    }
  }
  return out;
}

export interface RunInpaintOnnxOptions {
  onProgress?: (info: ProgressInfo) => void;
}

/**
 * Runs WatermarkOut-style ONNX inpainting strictly on masked pixels (`mask[i] > 0` = erase).
 * Unmasked pixels stay bit-identical to `imageData`.
 */
export async function runInpaintOnnx(
  session: OrtInferenceSession,
  kind: 'migan' | 'lama',
  imageData: ImageData,
  mask: Uint8Array,
  options: RunInpaintOnnxOptions = {}
): Promise<ImageData> {
  const { width: origW, height: origH, data: src } = imageData;
  if (mask.length !== origW * origH) {
    throw new Error(`Mask length (${mask.length}) does not match image pixels (${origW * origH}).`);
  }

  const ort = await loadOrt();
  const { resizeImageData } = await import('./image');
  const { imageName, maskName } = resolveInputNames(session);

  let imageTensor: import('onnxruntime-web').Tensor | null = null;
  let maskTensor: import('onnxruntime-web').Tensor | null = null;
  let outputTensor: import('onnxruntime-web').Tensor | null = null;

  try {
    let rawOutput: ImageData;

    if (kind === 'migan') {
      options.onProgress?.({ progress: 15, label: 'Packing MI-GAN uint8 tensors…', stage: 'preprocess' });
      const plane = origW * origH;
      const imgBuf = new Uint8Array(3 * plane);
      const mskBuf = new Uint8Array(plane);

      for (let i = 0; i < plane; i++) {
        imgBuf[i] = src[i * 4];
        imgBuf[plane + i] = src[i * 4 + 1];
        imgBuf[plane * 2 + i] = src[i * 4 + 2];
        // MI-GAN convention: 255 = known pixel to KEEP, 0 = hole to ERASE
        mskBuf[i] = mask[i] > 0 ? 0 : 255;
      }

      imageTensor = new ort.Tensor('uint8', imgBuf, [1, 3, origH, origW]);
      maskTensor = new ort.Tensor('uint8', mskBuf, [1, 1, origH, origW]);

      options.onProgress?.({ progress: 45, label: 'Running MI-GAN v2 inference…', stage: 'inference' });
      const feeds: Record<string, import('onnxruntime-web').Tensor> = {
        [imageName]: imageTensor,
        [maskName]: maskTensor,
      };
      const results = await session.run(feeds);
      const outName = session.outputNames[0] ?? Object.keys(results)[0];
      outputTensor = results[outName];
      if (!outputTensor) {
        throw new Error('MI-GAN session returned no output tensor.');
      }

      const outData = outputTensor.data as Uint8Array | Float32Array;
      const isU8 = outData instanceof Uint8Array || outputTensor.type === 'uint8';
      rawOutput = decodeRgbTensorToImageData(outData, outputTensor.dims, origW, origH, isU8);
    } else {
      // LaMa FP32: strictly 512x512 float32 NCHW, mask 1 = erase, 0 = keep
      const size = 512;
      options.onProgress?.({ progress: 15, label: 'Resizing image & mask to 512×512 for LaMa…', stage: 'preprocess' });
      const resizedImg = resizeImageData(imageData, size, size);
      const resizedMask = resizeMaskNearest(mask, origW, origH, size, size);
      const plane = size * size;
      const imgBuf = new Float32Array(3 * plane);
      const mskBuf = new Float32Array(plane);

      for (let i = 0; i < plane; i++) {
        imgBuf[i] = resizedImg.data[i * 4] / 255;
        imgBuf[plane + i] = resizedImg.data[i * 4 + 1] / 255;
        imgBuf[plane * 2 + i] = resizedImg.data[i * 4 + 2] / 255;
        // LaMa convention: 1 = erase, 0 = keep
        mskBuf[i] = resizedMask[i] > 0 ? 1 : 0;
      }

      imageTensor = new ort.Tensor('float32', imgBuf, [1, 3, size, size]);
      maskTensor = new ort.Tensor('float32', mskBuf, [1, 1, size, size]);

      options.onProgress?.({ progress: 45, label: 'Running LaMa FP32 inference…', stage: 'inference' });
      const feeds: Record<string, import('onnxruntime-web').Tensor> = {
        [imageName]: imageTensor,
        [maskName]: maskTensor,
      };
      const results = await session.run(feeds);
      const outName = session.outputNames[0] ?? Object.keys(results)[0];
      outputTensor = results[outName];
      if (!outputTensor) {
        throw new Error('LaMa session returned no output tensor.');
      }

      const outData = outputTensor.data as Float32Array | Uint8Array;
      const isU8 = outData instanceof Uint8Array || outputTensor.type === 'uint8';
      const pred512 = decodeRgbTensorToImageData(outData, outputTensor.dims, size, size, isU8);
      rawOutput = origW === size && origH === size ? pred512 : resizeImageData(pred512, origW, origH);
    }

    options.onProgress?.({ progress: 90, label: 'Compositing masked region…', stage: 'composite' });
    const fitted =
      rawOutput.width === origW && rawOutput.height === origH
        ? rawOutput
        : resizeImageData(rawOutput, origW, origH);

    // Preserve unmasked pixels bit-identically
    const finalOut = new ImageData(new Uint8ClampedArray(src), origW, origH);
    const fd = finalOut.data;
    const pd = fitted.data;
    const total = origW * origH;
    for (let i = 0; i < total; i++) {
      if (mask[i] > 0) {
        const o = i * 4;
        fd[o] = pd[o];
        fd[o + 1] = pd[o + 1];
        fd[o + 2] = pd[o + 2];
        fd[o + 3] = src[o + 3];
      }
    }

    options.onProgress?.({ progress: 100, label: 'ONNX inpainting complete', stage: 'ready' });
    return finalOut;
  } finally {
    try {
      (imageTensor as { dispose?: () => void } | null)?.dispose?.();
    } catch {
      /* noop */
    }
    try {
      (maskTensor as { dispose?: () => void } | null)?.dispose?.();
    } catch {
      /* noop */
    }
    try {
      (outputTensor as { dispose?: () => void } | null)?.dispose?.();
    } catch {
      /* noop */
    }
  }
}
