import type { ComputeBackend, DeviceCapabilities } from './types';

let cachedCapabilities: DeviceCapabilities | null = null;

interface NavigatorWithExtras extends Omit<Navigator, 'storage'> {
  gpu?: {
    requestAdapter: (opts?: { powerPreference?: string }) => Promise<{
      info?: { vendor?: string; architecture?: string; device?: string; description?: string };
      limits?: { maxBufferSize?: number };
    } | null>;
  };
  deviceMemory?: number;
  storage?: StorageManager & { getDirectory?: () => Promise<FileSystemDirectoryHandle> };
}

interface PerformanceWithMemory extends Performance {
  memory?: {
    usedJSHeapSize: number;
    totalJSHeapSize: number;
    jsHeapSizeLimit: number;
  };
}

function detectWebGL2(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

function detectWasmSimd(): boolean {
  try {
    // Minimal valid WASM module using a v128 const instruction (SIMD)
    const simdBytes = new Uint8Array([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b,
      0x03, 0x02, 0x01, 0x00, 0x0a, 0x0a, 0x01, 0x08, 0x00, 0x41, 0x00, 0xfd, 0x0f, 0x00, 0x00,
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x0b,
    ]);
    return WebAssembly.validate(simdBytes);
  } catch {
    return false;
  }
}

export async function detectDeviceCapabilities(force = false): Promise<DeviceCapabilities> {
  if (cachedCapabilities && !force) return cachedCapabilities;

  const nav = navigator as NavigatorWithExtras;
  let webgpu = false;
  let webgpuAdapterName: string | null = null;
  let webgpuMaxBufferMB: number | null = null;

  if (nav.gpu) {
    try {
      const adapter = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (adapter) {
        webgpu = true;
        const info = adapter.info;
        const parts = [info?.vendor, info?.architecture, info?.device, info?.description].filter(Boolean);
        webgpuAdapterName = parts.length > 0 ? parts.join(' ') : 'WebGPU Adapter';
        if (adapter.limits?.maxBufferSize) {
          webgpuMaxBufferMB = Math.round(adapter.limits.maxBufferSize / (1024 * 1024));
        }
      }
    } catch {
      webgpu = false;
    }
  }

  const webgl2 = detectWebGL2();
  const wasm = typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';
  const wasmSimd = wasm && detectWasmSimd();
  const sharedArrayBuffer = typeof SharedArrayBuffer !== 'undefined';
  const webcodecs = typeof window !== 'undefined' && ('VideoDecoder' in window || 'AudioDecoder' in window);
  const webcodecsEncoder = typeof window !== 'undefined' && 'VideoEncoder' in window;
  const opfs = Boolean(nav.storage && typeof nav.storage.getDirectory === 'function');
  const indexedDB = typeof window !== 'undefined' && 'indexedDB' in window;
  const faceDetector = typeof window !== 'undefined' && 'FaceDetector' in window;
  const speechSynthesis = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const fileSystemAccess = typeof window !== 'undefined' && 'showSaveFilePicker' in window;
  const deviceMemoryGB = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null;
  const hardwareConcurrency = nav.hardwareConcurrency || 4;

  const mem = (performance as PerformanceWithMemory).memory;
  const jsHeapUsedMB = mem ? Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10 : null;
  const jsHeapLimitMB = mem ? Math.round(mem.jsHeapSizeLimit / (1024 * 1024)) : null;

  const preferredBackend: ComputeBackend = webgpu
    ? 'webgpu'
    : webgl2
      ? 'webgl'
      : wasm
        ? 'wasm'
        : 'cpu';

  cachedCapabilities = {
    webgpu,
    webgpuAdapterName,
    webgpuMaxBufferMB,
    webgl2,
    wasm,
    wasmSimd,
    sharedArrayBuffer,
    webcodecs,
    webcodecsEncoder,
    opfs,
    indexedDB,
    faceDetector,
    speechSynthesis,
    fileSystemAccess,
    deviceMemoryGB,
    hardwareConcurrency,
    jsHeapUsedMB,
    jsHeapLimitMB,
    preferredBackend,
    userAgent: nav.userAgent,
  };

  return cachedCapabilities;
}

export function getHeapEstimate(): { usedMB: number | null; limitMB: number | null; deviceMemoryGB: number | null } {
  const nav = navigator as NavigatorWithExtras;
  const mem = (performance as PerformanceWithMemory).memory;
  return {
    usedMB: mem ? Math.round((mem.usedJSHeapSize / (1024 * 1024)) * 10) / 10 : null,
    limitMB: mem ? Math.round(mem.jsHeapSizeLimit / (1024 * 1024)) : null,
    deviceMemoryGB: typeof nav.deviceMemory === 'number' ? nav.deviceMemory : null,
  };
}

export async function getStorageQuotaEstimate(): Promise<{ usageMB: number; quotaMB: number } | null> {
  try {
    if (!navigator.storage?.estimate) return null;
    const est = await navigator.storage.estimate();
    return {
      usageMB: Math.round(((est.usage ?? 0) / (1024 * 1024)) * 100) / 100,
      quotaMB: Math.round(((est.quota ?? 0) / (1024 * 1024)) * 10) / 10,
    };
  } catch {
    return null;
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 100 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

export class DisposableRegistry {
  private cleanups = new Set<() => void>();
  private urls = new Set<string>();
  private audioContexts = new Set<AudioContext>();
  private workers = new Set<Worker>();
  private controllers = new Set<AbortController>();

  register(fn: () => void): () => void {
    this.cleanups.add(fn);
    return () => this.cleanups.delete(fn);
  }

  createObjectURL(blob: Blob | MediaSource): string {
    const url = URL.createObjectURL(blob);
    this.urls.add(url);
    return url;
  }

  revokeObjectURL(url: string): void {
    if (this.urls.delete(url)) {
      URL.revokeObjectURL(url);
    }
  }

  trackAudioContext(ctx: AudioContext): AudioContext {
    this.audioContexts.add(ctx);
    return ctx;
  }

  trackWorker(worker: Worker): Worker {
    this.workers.add(worker);
    return worker;
  }

  createAbortController(): AbortController {
    const ac = new AbortController();
    this.controllers.add(ac);
    return ac;
  }

  disposeAll(): void {
    for (const ac of this.controllers) {
      try {
        ac.abort();
      } catch {
        /* noop */
      }
    }
    this.controllers.clear();

    for (const worker of this.workers) {
      try {
        worker.terminate();
      } catch {
        /* noop */
      }
    }
    this.workers.clear();

    for (const ctx of this.audioContexts) {
      try {
        if (ctx.state !== 'closed') {
          void ctx.close();
        }
      } catch {
        /* noop */
      }
    }
    this.audioContexts.clear();

    for (const url of this.urls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* noop */
      }
    }
    this.urls.clear();

    for (const fn of this.cleanups) {
      try {
        fn();
      } catch {
        /* noop */
      }
    }
    this.cleanups.clear();
  }
}
