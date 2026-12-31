import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CloudDownload,
  Cpu,
  Download,
  Eraser,
  FolderOpen,
  HardDrive,
  Paintbrush,
  Redo2,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Wand2,
  X,
} from 'lucide-react';
import {
  ActionButton,
  BeforeAfterSlider,
  DisposableRegistry,
  DropZone,
  ONNX_INPAINT_MODELS,
  ProgressBar,
  SectionCard,
  SliderField,
  ToolShell,
  canvasToBlob,
  deleteCachedModel,
  disposeOnnxSession,
  downloadBlob,
  downloadModelToCache,
  exportCachedModelToDisk,
  fileToImageData,
  formatBytes,
  generateSampleImage,
  importLocalModelFile,
  inpaintMask,
  listActiveOnnxSessions,
  listCachedModels,
  loadOnnxSessionFromCache,
  resizeImageData,
  runInpaintOnnx,
  sobelEdges,
  useToast,
  type CachedModelEntry,
  type OnnxInpaintModelSpec,
} from '../../../core';

type DrawTool = 'brush' | 'erase' | 'box';
type EraseEngine = 'offline' | 'migan-pipeline-v2' | 'lama-fp32';

function multiScaleInpaint(
  src: ImageData,
  mask: Uint8Array,
  iterations: number,
  grainAmount: number
): ImageData {
  const { width: w, height: h } = src;
  let hasMask = false;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) {
      hasMask = true;
      break;
    }
  }
  if (!hasMask) return new ImageData(new Uint8ClampedArray(src.data), w, h);

  // Coarse pyramid pass so large objects smoothly inherit surrounding color gradients
  const scale = Math.max(w, h) > 260 ? 0.5 : 1;
  let seedImg = new ImageData(new Uint8ClampedArray(src.data), w, h);

  if (scale < 1) {
    const cw = Math.max(32, Math.round(w * scale));
    const ch = Math.max(32, Math.round(h * scale));
    const coarseSrc = resizeImageData(src, cw, ch);
    const coarseMask = new Uint8Array(cw * ch);
    for (let y = 0; y < ch; y++) {
      const sy = Math.min(h - 1, Math.round(y / scale));
      for (let x = 0; x < cw; x++) {
        const sx = Math.min(w - 1, Math.round(x / scale));
        coarseMask[y * cw + x] = mask[sy * w + sx];
      }
    }
    const coarseFilled = inpaintMask(coarseSrc, coarseMask, Math.max(24, iterations));
    const upFilled = resizeImageData(coarseFilled, w, h);
    // Blend coarse fill inside mask before full-res boundary diffusion
    for (let i = 0; i < w * h; i++) {
      if (mask[i]) {
        const o = i * 4;
        seedImg.data[o] = upFilled.data[o];
        seedImg.data[o + 1] = upFilled.data[o + 1];
        seedImg.data[o + 2] = upFilled.data[o + 2];
        seedImg.data[o + 3] = 255;
      }
    }
  }

  const filled = inpaintMask(seedImg, mask, iterations);

  // Preserve original unmasked pixels pixel-perfectly + optional natural texture grain
  const grain = Math.max(0, grainAmount / 100) * 14;
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (!mask[i]) {
      filled.data[o] = src.data[o];
      filled.data[o + 1] = src.data[o + 1];
      filled.data[o + 2] = src.data[o + 2];
      filled.data[o + 3] = src.data[o + 3];
    } else if (grain > 0) {
      // Deterministic hash noise so re-renders stay flicker-free
      const n = (Math.sin(i * 12.9898) * 43758.5453) % 1;
      const g = (n - 0.5) * grain;
      filled.data[o] = Math.max(0, Math.min(255, Math.round(filled.data[o] + g)));
      filled.data[o + 1] = Math.max(0, Math.min(255, Math.round(filled.data[o + 1] + g)));
      filled.data[o + 2] = Math.max(0, Math.min(255, Math.round(filled.data[o + 2] + g)));
    }
  }

  return filled;
}

function autoDetectCornerWatermark(src: ImageData): Uint8Array {
  const { width: w, height: h, data } = src;
  const mask = new Uint8Array(w * h);
  const edges = sobelEdges(src);

  // Scan bottom strip & bottom-right / top-right corners where watermarks usually live
  const zones = [
    { x0: Math.floor(w * 0.58), y0: Math.floor(h * 0.72), x1: w - 2, y1: h - 2 },
    { x0: Math.floor(w * 0.68), y0: 2, x1: w - 2, y1: Math.floor(h * 0.22) },
    { x0: 2, y0: Math.floor(h * 0.78), x1: Math.floor(w * 0.42), y1: h - 2 },
  ];

  for (const z of zones) {
    // Average luma of zone background
    let sum = 0;
    let cnt = 0;
    for (let y = z.y0; y < z.y1; y += 2) {
      for (let x = z.x0; x < z.x1; x += 2) {
        const i = (y * w + x) * 4;
        sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        cnt++;
      }
    }
    const mean = cnt > 0 ? sum / cnt : 128;

    for (let y = z.y0; y < z.y1; y++) {
      for (let x = z.x0; x < z.x1; x++) {
        const idx = y * w + x;
        const o = idx * 4;
        const luma = 0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2];
        if (edges[idx] > 42 || Math.abs(luma - mean) > 58) {
          // Dilate slightly by 4px to cover anti-aliased glyph halo
          for (let dy = -4; dy <= 4; dy++) {
            const ny = Math.max(0, Math.min(h - 1, y + dy));
            for (let dx = -4; dx <= 4; dx++) {
              const nx = Math.max(0, Math.min(w - 1, x + dx));
              mask[ny * w + nx] = 1;
            }
          }
        }
      }
    }
  }
  return mask;
}

export default function ObjectEraserTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const paintCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintingRef = useRef(false);
  const boxStartRef = useRef<{ x: number; y: number } | null>(null);
  const boxEndRef = useRef<{ x: number; y: number } | null>(null);
  const onnxInputRef = useRef<HTMLInputElement | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const unmountedRef = useRef(false);

  const [srcImage, setSrcImage] = useState<ImageData | null>(null);
  const [workingImage, setWorkingImage] = useState<ImageData | null>(null);
  const [srcName, setSrcName] = useState('');
  const [mask, setMask] = useState<Uint8Array | null>(null);
  const [history, setHistory] = useState<Uint8Array[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [maskRev, setMaskRev] = useState(0);
  const [overlayRev, setOverlayRev] = useState(0);

  const [tool, setTool] = useState<DrawTool>('brush');
  const [brushSize, setBrushSize] = useState(28);
  const [iterations, setIterations] = useState(24);
  const [grain, setGrain] = useState(20);
  const [showOverlay, setShowOverlay] = useState(true);

  const [beforeUrl, setBeforeUrl] = useState('');
  const [afterUrl, setAfterUrl] = useState('');
  const [resultCanvas, setResultCanvas] = useState<HTMLCanvasElement | null>(null);
  const [viewMode, setViewMode] = useState<'paint' | 'compare'>('paint');
  const [outBytes, setOutBytes] = useState(0);

  // Hybrid ONNX (WatermarkOut-style) state
  const [engine, setEngine] = useState<EraseEngine>('offline');
  const [cachedModels, setCachedModels] = useState<Record<string, CachedModelEntry>>({});
  const [activeSessions, setActiveSessions] = useState<Record<string, { key: string; backend: 'webgpu' | 'wasm' }>>({});
  const [modelBusy, setModelBusy] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [aiRunning, setAiRunning] = useState(false);
  const [aiProgress, setAiProgress] = useState(0);
  const [aiLabel, setAiLabel] = useState('');
  const [lastAiMeta, setLastAiMeta] = useState<{ label: string; backend: string; ms: number } | null>(null);

  const activeSpec: OnnxInpaintModelSpec | null =
    engine === 'offline' ? null : (ONNX_INPAINT_MODELS.find((m) => m.id === engine) ?? null);
  const activeCached = activeSpec ? (cachedModels[activeSpec.id] ?? null) : null;
  const activeSession = activeSpec ? (activeSessions[activeSpec.id] ?? null) : null;

  const refreshModelState = useCallback(async () => {
    try {
      const entries = await listCachedModels();
      if (unmountedRef.current) return;
      const map: Record<string, CachedModelEntry> = {};
      for (const e of entries) map[e.id] = e;
      setCachedModels(map);
    } catch {
      /* ignore storage errors */
    }
    const sessions = listActiveOnnxSessions();
    if (unmountedRef.current) return;
    const sMap: Record<string, { key: string; backend: 'webgpu' | 'wasm' }> = {};
    for (const s of sessions) sMap[s.cacheId] = { key: s.key, backend: s.backend };
    setActiveSessions(sMap);
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    registryRef.current = new DisposableRegistry();
    void refreshModelState();
    return () => {
      unmountedRef.current = true;
      try { downloadAbortRef.current?.abort(); } catch { /* noop */ }
      registryRef.current?.disposeAll();
    };
  }, [refreshModelState]);

  const pushHistory = useCallback((nextMask: Uint8Array) => {
    const snap = new Uint8Array(nextMask);
    setHistory((prev) => {
      const sliced = prev.slice(0, historyIdx + 1);
      const merged = [...sliced, snap];
      return merged.slice(-20);
    });
    setHistoryIdx((prev) => Math.min(19, prev + 1));
  }, [historyIdx]);

  const loadFromCanvas = useCallback(async (canvas: HTMLCanvasElement, label: string, initialMask?: Uint8Array) => {
    const maxDim = 920;
    const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
    const w = Math.max(1, Math.round(canvas.width * scale));
    const h = Math.max(1, Math.round(canvas.height * scale));
    const work = document.createElement('canvas');
    work.width = w;
    work.height = h;
    work.getContext('2d')!.drawImage(canvas, 0, 0, w, h);
    const id = work.getContext('2d')!.getImageData(0, 0, w, h);

    const startMask = initialMask ?? new Uint8Array(w * h);
    const blob = await canvasToBlob(work, 'image/png');
    const url = registryRef.current!.createObjectURL(blob);

    setSrcName(label);
    setSrcImage(id);
    setWorkingImage(id);
    setMask(startMask);
    setHistory([new Uint8Array(startMask)]);
    setHistoryIdx(0);
    setMaskRev((r) => r + 1);
    setViewMode('paint');
    setBeforeUrl((prev) => {
      if (prev) registryRef.current?.revokeObjectURL(prev);
      return url;
    });
  }, []);

  const handleLoadSample = useCallback(async () => {
    const c = generateSampleImage(720, 460, 'Mountain Sunset');
    const ctx = c.getContext('2d')!;
    // Stamp obvious watermark badge & distracting dot for instant erasing demo
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.font = 'bold 20px monospace';
    ctx.textAlign = 'right';
    ctx.fillText('© DEMO WATERMARK', 700, 434);
    ctx.fillStyle = 'rgba(244,63,94,0.92)';
    ctx.beginPath();
    ctx.roundRect(560, 22, 136, 36, 8);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 14px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('SAMPLE STAMP', 628, 45);
    ctx.restore();

    await loadFromCanvas(c, 'watermarked-demo.png');
    toast('Loaded watermarked demo image', { description: 'Brush over the stamp or click "Auto-Detect Corner Watermark".', kind: 'success' });
  }, [loadFromCanvas, toast]);

  const handleFiles = useCallback(async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const { canvas } = await fileToImageData(file, 920);
      await loadFromCanvas(canvas, file.name);
      toast('Image loaded', { description: 'Paint over objects, text, or watermarks to remove.', kind: 'success' });
    } catch (err) {
      toast('Failed to open image', { description: err instanceof Error ? err.message : undefined, kind: 'error' });
    }
  }, [loadFromCanvas, toast]);

  const updateResultCanvas = useCallback(async (canvas: HTMLCanvasElement) => {
    if (unmountedRef.current) return;
    setResultCanvas(canvas);
    const blob = await canvasToBlob(canvas, 'image/png');
    if (unmountedRef.current || !registryRef.current) return;
    setOutBytes(blob.size);
    const url = registryRef.current.createObjectURL(blob);
    setAfterUrl((prev) => {
      if (prev) registryRef.current?.revokeObjectURL(prev);
      return url;
    });
  }, []);

  // Run instant multi-scale diffusion inpaint automatically in offline mode
  useEffect(() => {
    if (!workingImage || !mask || engine !== 'offline') return;
    const cleaned = multiScaleInpaint(workingImage, mask, iterations, grain);
    const out = document.createElement('canvas');
    out.width = cleaned.width;
    out.height = cleaned.height;
    out.getContext('2d')!.putImageData(cleaned, 0, 0);
    setLastAiMeta(null);

    let cancelled = false;
    setResultCanvas(out);
    void canvasToBlob(out, 'image/png').then((blob) => {
      if (cancelled || unmountedRef.current || !registryRef.current) return;
      setOutBytes(blob.size);
      const url = registryRef.current.createObjectURL(blob);
      setAfterUrl((prev) => {
        if (prev) registryRef.current?.revokeObjectURL(prev);
        return url;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [workingImage, mask, maskRev, iterations, grain, engine]);

  const handleDownloadModel = useCallback(async () => {
    if (!activeSpec) return;
    const ac = new AbortController();
    downloadAbortRef.current = ac;
    setDownloading(true);
    setModelBusy(true);
    setAiProgress(2);
    setAiLabel(`Preparing ${activeSpec.label}…`);
    try {
      const entry = await downloadModelToCache(
        activeSpec,
        (info) => {
          if (unmountedRef.current) return;
          setAiProgress(info.progress);
          setAiLabel(info.label ?? 'Downloading…');
        },
        ac.signal
      );
      if (unmountedRef.current) return;
      await refreshModelState();
      toast(`Saved ${activeSpec.label} (${formatBytes(entry.sizeBytes)})`, {
        description: `Cached in ${entry.backend.toUpperCase()} — works 100% offline from now on.`,
        kind: 'success',
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        toast('Download cancelled', { kind: 'info' });
      } else {
        toast('Online download failed', {
          description: err instanceof Error ? err.message : 'Try Import Local .onnx for offline use.',
          kind: 'warning',
        });
      }
    } finally {
      downloadAbortRef.current = null;
      if (!unmountedRef.current) {
        setDownloading(false);
        setModelBusy(false);
        setAiProgress(0);
        setAiLabel('');
      }
    }
  }, [activeSpec, refreshModelState, toast]);

  const handleImportLocalOnnx = useCallback(async (file: File) => {
    if (!activeSpec) return;
    setModelBusy(true);
    setAiProgress(50);
    setAiLabel(`Saving ${file.name} to browser storage…`);
    try {
      const entry = await importLocalModelFile(file, activeSpec);
      if (unmountedRef.current) return;
      await refreshModelState();
      toast(`Imported ${file.name} (${formatBytes(entry.sizeBytes)})`, {
        description: `Saved in ${entry.backend.toUpperCase()} for offline use.`,
        kind: 'success',
      });
    } catch (err) {
      toast('Could not import .onnx file', {
        description: err instanceof Error ? err.message : undefined,
        kind: 'error',
      });
    } finally {
      if (!unmountedRef.current) {
        setModelBusy(false);
        setAiProgress(0);
        setAiLabel('');
      }
    }
  }, [activeSpec, refreshModelState, toast]);

  const handleExportOnnx = useCallback(async () => {
    if (!activeSpec) return;
    try {
      await exportCachedModelToDisk(activeSpec.id, activeSpec.filename);
      toast(`Exported ${activeSpec.filename}`, { kind: 'success' });
    } catch (err) {
      toast('Export failed', { description: err instanceof Error ? err.message : undefined, kind: 'error' });
    }
  }, [activeSpec, toast]);

  const handleDeleteCached = useCallback(async () => {
    if (!activeSpec) return;
    if (activeSession) {
      await disposeOnnxSession(activeSession.key);
    }
    await deleteCachedModel(activeSpec.id);
    await refreshModelState();
    toast(`Removed ${activeSpec.label} from storage`, { kind: 'info' });
  }, [activeSpec, activeSession, refreshModelState, toast]);

  const handleDisposeSession = useCallback(async () => {
    if (!activeSession) return;
    await disposeOnnxSession(activeSession.key);
    await refreshModelState();
    toast('Released ONNX session from RAM', { kind: 'info' });
  }, [activeSession, refreshModelState, toast]);

  const handleRunAiInpaint = useCallback(async () => {
    if (!activeSpec || !workingImage || !mask) return;
    let hasMask = false;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] > 0) { hasMask = true; break; }
    }
    if (!hasMask) {
      toast('Paint or box-select a watermark/object first', { kind: 'info' });
      return;
    }
    if (!activeCached) {
      toast(`${activeSpec.label} is not cached yet`, {
        description: 'Click "Download Online" or "Import Local .onnx" first.',
        kind: 'warning',
      });
      return;
    }

    setAiRunning(true);
    setAiProgress(8);
    setAiLabel(`Loading ${activeSpec.label}…`);
    const t0 = performance.now();
    try {
      const { session, backend } = await loadOnnxSessionFromCache(activeSpec.id, {
        onProgress: (info) => {
          if (unmountedRef.current) return;
          setAiProgress(info.progress);
          setAiLabel(info.label ?? 'Compiling graph…');
        },
      });
      if (unmountedRef.current) return;
      await refreshModelState();

      const cleaned = await runInpaintOnnx(session, activeSpec.kind, workingImage, mask, {
        onProgress: (info) => {
          if (unmountedRef.current) return;
          setAiProgress(info.progress);
          setAiLabel(info.label ?? 'Running inference…');
        },
      });
      if (unmountedRef.current) return;

      const out = document.createElement('canvas');
      out.width = cleaned.width;
      out.height = cleaned.height;
      out.getContext('2d')!.putImageData(cleaned, 0, 0);
      await updateResultCanvas(out);

      const ms = Math.round(performance.now() - t0);
      setLastAiMeta({ label: activeSpec.kind === 'migan' ? 'MI-GAN v2' : 'LaMa FP32', backend: backend.toUpperCase(), ms });
      setViewMode('compare');
      toast(`${activeSpec.kind === 'migan' ? 'MI-GAN v2' : 'LaMa'} erased mask in ${ms} ms (${backend.toUpperCase()})`, {
        kind: 'success',
      });
    } catch (err) {
      toast('ONNX inference failed', {
        description: err instanceof Error ? err.message : 'Check model compatibility or try Instant Offline.',
        kind: 'error',
      });
    } finally {
      if (!unmountedRef.current) {
        setAiRunning(false);
        setAiProgress(0);
        setAiLabel('');
      }
    }
  }, [activeSpec, activeCached, workingImage, mask, refreshModelState, updateResultCanvas, toast]);

  // Render paint canvas with mask highlight
  useEffect(() => {
    if (!workingImage || !mask || !paintCanvasRef.current || viewMode !== 'paint') return;
    const canvas = paintCanvasRef.current;
    canvas.width = workingImage.width;
    canvas.height = workingImage.height;
    const ctx = canvas.getContext('2d')!;
    const frame = new ImageData(new Uint8ClampedArray(workingImage.data), workingImage.width, workingImage.height);

    if (showOverlay) {
      for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        const o = i * 4;
        frame.data[o] = Math.round(frame.data[o] * 0.45 + 244 * 0.55);
        frame.data[o + 1] = Math.round(frame.data[o + 1] * 0.45 + 63 * 0.55);
        frame.data[o + 2] = Math.round(frame.data[o + 2] * 0.45 + 94 * 0.55);
      }
    }
    ctx.putImageData(frame, 0, 0);

    if (tool === 'box' && boxStartRef.current && boxEndRef.current) {
      const x = Math.min(boxStartRef.current.x, boxEndRef.current.x);
      const y = Math.min(boxStartRef.current.y, boxEndRef.current.y);
      const w = Math.abs(boxEndRef.current.x - boxStartRef.current.x);
      const h = Math.abs(boxEndRef.current.y - boxStartRef.current.y);
      ctx.strokeStyle = '#f43f5e';
      ctx.fillStyle = 'rgba(244, 63, 94, 0.25)';
      ctx.lineWidth = 2;
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
    }
  }, [workingImage, mask, maskRev, overlayRev, showOverlay, tool, viewMode]);

  const toImgCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min((workingImage?.width ?? 1) - 1, Math.round(((e.clientX - rect.left) / rect.width) * (workingImage?.width ?? 1)))),
      y: Math.max(0, Math.min((workingImage?.height ?? 1) - 1, Math.round(((e.clientY - rect.top) / rect.height) * (workingImage?.height ?? 1)))),
    };
  };

  const paintCircle = (cx: number, cy: number) => {
    if (!mask || !workingImage) return;
    const w = workingImage.width;
    const h = workingImage.height;
    const r = Math.max(2, Math.round(brushSize / 2));
    const rSq = r * r;
    const val = tool === 'erase' ? 0 : 1;
    const y0 = Math.max(0, cy - r);
    const y1 = Math.min(h - 1, cy + r);
    const x0 = Math.max(0, cx - r);
    const x1 = Math.min(w - 1, cx + r);
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= rSq) mask[y * w + x] = val;
      }
    }
    setOverlayRev((n) => n + 1);
  };

  const handleUndo = () => {
    if (historyIdx <= 0) return;
    const nextIdx = historyIdx - 1;
    setHistoryIdx(nextIdx);
    setMask(new Uint8Array(history[nextIdx]));
    setMaskRev((n) => n + 1);
  };

  const handleRedo = () => {
    if (historyIdx >= history.length - 1) return;
    const nextIdx = historyIdx + 1;
    setHistoryIdx(nextIdx);
    setMask(new Uint8Array(history[nextIdx]));
    setMaskRev((n) => n + 1);
  };

  const handleRefinePass = () => {
    if (!resultCanvas || !workingImage) return;
    const next = resultCanvas.getContext('2d')!.getImageData(0, 0, resultCanvas.width, resultCanvas.height);
    setWorkingImage(next);
    const empty = new Uint8Array(next.width * next.height);
    setMask(empty);
    pushHistory(empty);
    setMaskRev((n) => n + 1);
    toast('Applied erase pass — paint any remaining speckles to refine', { kind: 'success' });
  };

  const handleAutoDetect = () => {
    if (!workingImage) return;
    const detected = autoDetectCornerWatermark(workingImage);
    setMask(detected);
    pushHistory(detected);
    setMaskRev((n) => n + 1);
    const count = detected.reduce((a, b) => a + b, 0);
    toast(
      count > 0 ? 'Auto-masked corner watermark regions' : 'No high-contrast corner watermark detected',
      { description: count > 0 ? 'Switch to Before / After or refine the mask.' : 'Paint directly over the object.', kind: count > 0 ? 'success' : 'info' }
    );
  };

  const handleExport = async (format: 'png' | 'jpg') => {
    if (!resultCanvas) return;
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    const blob = await canvasToBlob(resultCanvas, mime, 0.94);
    const stem = srcName.replace(/\.[^.]+$/, '') || 'erased';
    downloadBlob(blob, `${stem}-clean.${format}`);
    toast(`Exported ${format.toUpperCase()} (${formatBytes(blob.size)})`, { kind: 'success' });
  };

  const maskedPixels = mask ? mask.reduce((acc, v) => acc + (v ? 1 : 0), 0) : 0;

  return (
    <ToolShell
      title="Smart Object & Watermark Eraser"
      description="Paint or box-select watermarks, timestamps, or objects. Run instant offline diffusion OR WatermarkOut-style ONNX AI (MI-GAN v2 / LaMa) — download once online or import a local .onnx model for offline use."
      badge="Tool #36"
      usesWebGPU
      worksOfflineInstant
      onLoadSample={handleLoadSample}
      sampleLabel="Load Demo Watermarked Image"
      actions={
        activeSession ? (
          <ActionButton variant="ghost" size="sm" onClick={handleDisposeSession} icon={<Cpu className="h-3.5 w-3.5" />}>
            Free ONNX RAM
          </ActionButton>
        ) : undefined
      }
    >
      {!srcImage || !workingImage ? (
        <DropZone
          accept="image/*"
          onFiles={handleFiles}
          title="Drop a photo with watermarks, dates, or distracting objects"
          subtitle="Click 'Load Demo Watermarked Image' to try one-click watermark detection & removal"
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1">
                <button
                  type="button"
                  onClick={() => setViewMode('paint')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    viewMode === 'paint' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Paint Mask
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('compare')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    viewMode === 'compare' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Before / After Result
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <ActionButton size="sm" variant="ghost" disabled={historyIdx <= 0} onClick={handleUndo} icon={<Undo2 className="h-3.5 w-3.5" />} title="Undo mask" />
                <ActionButton size="sm" variant="ghost" disabled={historyIdx >= history.length - 1} onClick={handleRedo} icon={<Redo2 className="h-3.5 w-3.5" />} title="Redo mask" />
                <ActionButton
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const empty = new Uint8Array(workingImage.width * workingImage.height);
                    setMask(empty);
                    pushHistory(empty);
                    setMaskRev((n) => n + 1);
                  }}
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                >
                  Clear
                </ActionButton>
              </div>
            </div>

            {viewMode === 'paint' ? (
              <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]">
                  <span>{tool === 'box' ? 'Drag a rectangle over object/watermark' : tool === 'brush' ? 'Brush over region to erase' : 'Erase mask highlight'}</span>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={showOverlay}
                      onChange={(e) => setShowOverlay(e.target.checked)}
                      className="h-3.5 w-3.5 accent-rose-500"
                    />
                    Mask tint
                  </label>
                </div>
                <div className="flex justify-center bg-slate-950/60 p-2">
                  <canvas
                    ref={paintCanvasRef}
                    className="max-h-[520px] max-w-full cursor-crosshair touch-none rounded"
                    onPointerDown={(e) => {
                      const pt = toImgCoords(e);
                      paintingRef.current = true;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      if (tool === 'box') {
                        boxStartRef.current = pt;
                        boxEndRef.current = pt;
                        setOverlayRev((n) => n + 1);
                      } else {
                        paintCircle(pt.x, pt.y);
                      }
                    }}
                    onPointerMove={(e) => {
                      if (!paintingRef.current) return;
                      const pt = toImgCoords(e);
                      if (tool === 'box') {
                        boxEndRef.current = pt;
                        setOverlayRev((n) => n + 1);
                      } else {
                        paintCircle(pt.x, pt.y);
                      }
                    }}
                    onPointerUp={() => {
                      if (!paintingRef.current) return;
                      paintingRef.current = false;
                      if (tool === 'box' && boxStartRef.current && boxEndRef.current && mask) {
                        const x0 = Math.min(boxStartRef.current.x, boxEndRef.current.x);
                        const y0 = Math.min(boxStartRef.current.y, boxEndRef.current.y);
                        const x1 = Math.max(boxStartRef.current.x, boxEndRef.current.x);
                        const y1 = Math.max(boxStartRef.current.y, boxEndRef.current.y);
                        for (let y = y0; y <= y1; y++) {
                          for (let x = x0; x <= x1; x++) mask[y * workingImage.width + x] = 1;
                        }
                        boxStartRef.current = null;
                        boxEndRef.current = null;
                        pushHistory(mask);
                        setMaskRev((n) => n + 1);
                      } else if (mask) {
                        pushHistory(mask);
                        setMaskRev((n) => n + 1);
                      }
                    }}
                    onPointerCancel={() => {
                      paintingRef.current = false;
                      boxStartRef.current = null;
                      boxEndRef.current = null;
                    }}
                  />
                </div>
              </div>
            ) : (
              beforeUrl && afterUrl ? (
                <BeforeAfterSlider
                  beforeSrc={beforeUrl}
                  afterSrc={afterUrl}
                  beforeLabel="Original"
                  afterLabel={lastAiMeta ? `${lastAiMeta.label} (${lastAiMeta.backend})` : 'Offline Diffusion Clean'}
                />
              ) : null
            )}

            {(downloading || aiRunning || modelBusy) && (
              <SectionCard>
                <div className="flex items-center gap-3">
                  <div className="flex-1">
                    <ProgressBar value={aiProgress} label={aiLabel || 'Working…'} />
                  </div>
                  {downloading && (
                    <ActionButton
                      size="sm"
                      variant="ghost"
                      onClick={() => downloadAbortRef.current?.abort()}
                      icon={<X className="h-3.5 w-3.5" />}
                    >
                      Cancel
                    </ActionButton>
                  )}
                </div>
              </SectionCard>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
              <div className="text-xs text-[var(--text-secondary)]">
                Masked: <strong className="text-[var(--text-primary)]">{maskedPixels.toLocaleString()}</strong> px
                {' · '}
                Output: {formatBytes(outBytes)}
                {' · '}
                {lastAiMeta ? (
                  <span className="font-medium text-emerald-400">
                    {lastAiMeta.label} ({lastAiMeta.backend}, {lastAiMeta.ms} ms)
                  </span>
                ) : (
                  <span className="font-medium text-indigo-400">
                    {engine === 'offline' ? 'Instant Offline' : 'Ready to run AI'}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {engine !== 'offline' && (
                  <ActionButton
                    size="sm"
                    variant="primary"
                    loading={aiRunning}
                    disabled={maskedPixels === 0 || !activeCached || modelBusy}
                    onClick={handleRunAiInpaint}
                    icon={<Sparkles className="h-3.5 w-3.5" />}
                  >
                    Run {activeSpec?.kind === 'migan' ? 'MI-GAN v2' : 'LaMa'}
                  </ActionButton>
                )}
                <ActionButton size="sm" variant="secondary" disabled={maskedPixels === 0 || aiRunning} onClick={handleRefinePass} icon={<Sparkles className="h-3.5 w-3.5" />}>
                  Commit & Refine Pass
                </ActionButton>
                <ActionButton size="sm" variant={engine === 'offline' ? 'primary' : 'secondary'} onClick={() => handleExport('png')} icon={<Download className="h-3.5 w-3.5" />}>
                  PNG
                </ActionButton>
                <ActionButton size="sm" variant="secondary" onClick={() => handleExport('jpg')}>
                  JPG
                </ActionButton>
              </div>
            </div>

            <DropZone compact accept="image/*" onFiles={handleFiles} title="Load another image" subtitle="Drop PNG, JPG, or WebP" />
          </div>

          <div className="space-y-4">
            <SectionCard title="AI Engine (WatermarkOut Hybrid)">
              <div className="space-y-2.5">
                <input
                  ref={onnxInputRef}
                  type="file"
                  accept=".onnx"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImportLocalOnnx(f);
                    e.target.value = '';
                  }}
                />
                <div className="space-y-1.5">
                  <button
                    type="button"
                    onClick={() => setEngine('offline')}
                    className={`w-full rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer ${
                      engine === 'offline'
                        ? 'border-indigo-500 bg-[var(--accent-soft)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-medium text-[var(--text-primary)]">
                      <span>Instant Offline Diffusion</span>
                      <span className="rounded-full bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-400">0 MB</span>
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">Multi-scale live preview • zero downloads</div>
                  </button>

                  {ONNX_INPAINT_MODELS.map((spec) => {
                    const cached = cachedModels[spec.id];
                    const live = activeSessions[spec.id];
                    const isSelected = engine === spec.id;
                    return (
                      <button
                        key={spec.id}
                        type="button"
                        onClick={() => setEngine(spec.id as EraseEngine)}
                        className={`w-full rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer ${
                          isSelected
                            ? 'border-indigo-500 bg-[var(--accent-soft)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--text-primary)]">
                          <span className="truncate">{spec.kind === 'migan' ? 'MI-GAN v2 (WatermarkOut)' : 'LaMa FP32'}</span>
                          <span className="shrink-0 rounded-full bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] tabular-nums text-[var(--text-secondary)]">
                            ~{spec.sizeMB} MB
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                          {cached ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-1.5 py-0.5 font-medium text-emerald-400">
                              <HardDrive className="h-2.5 w-2.5" />
                              Saved ({cached.backend.toUpperCase()} • {formatBytes(cached.sizeBytes)})
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-400">
                              Not Saved
                            </span>
                          )}
                          {live && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/15 px-1.5 py-0.5 font-medium text-indigo-400">
                              <Cpu className="h-2.5 w-2.5" />
                              RAM: {live.backend.toUpperCase()}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {activeSpec && (
                  <div className="space-y-2 border-t border-[var(--border-subtle)] pt-2.5">
                    <p className="text-[11px] text-[var(--text-muted)]">{activeSpec.inputNote} • {activeSpec.license}</p>

                    <ActionButton
                      className="w-full"
                      size="sm"
                      variant={activeCached ? 'primary' : 'secondary'}
                      loading={aiRunning}
                      disabled={!activeCached || maskedPixels === 0 || modelBusy}
                      onClick={handleRunAiInpaint}
                      icon={<Sparkles className="h-3.5 w-3.5" />}
                    >
                      Run AI Erase ({activeSpec.kind === 'migan' ? 'MI-GAN v2' : 'LaMa'})
                    </ActionButton>

                    <div className="grid grid-cols-2 gap-1.5">
                      <ActionButton
                        size="sm"
                        variant="secondary"
                        loading={downloading}
                        disabled={aiRunning || (modelBusy && !downloading)}
                        onClick={handleDownloadModel}
                        icon={<CloudDownload className="h-3.5 w-3.5" />}
                      >
                        {activeCached ? 'Re-download' : 'Download'}
                      </ActionButton>
                      <ActionButton
                        size="sm"
                        variant="secondary"
                        disabled={modelBusy || aiRunning}
                        onClick={() => onnxInputRef.current?.click()}
                        icon={<FolderOpen className="h-3.5 w-3.5" />}
                      >
                        Import .onnx
                      </ActionButton>
                    </div>

                    {activeCached && (
                      <div className="flex flex-wrap gap-1.5">
                        <ActionButton
                          size="sm"
                          variant="ghost"
                          className="flex-1"
                          onClick={handleExportOnnx}
                          icon={<Download className="h-3.5 w-3.5" />}
                        >
                          Export .onnx
                        </ActionButton>
                        <ActionButton
                          size="sm"
                          variant="ghost"
                          className="text-rose-400 hover:text-rose-300"
                          onClick={handleDeleteCached}
                          icon={<Trash2 className="h-3.5 w-3.5" />}
                          title="Delete saved model from OPFS/IndexedDB"
                        >
                          Delete
                        </ActionButton>
                      </div>
                    )}
                    {activeSession && (
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        className="w-full"
                        onClick={handleDisposeSession}
                        icon={<Cpu className="h-3.5 w-3.5" />}
                      >
                        Free ONNX RAM ({activeSession.backend.toUpperCase()})
                      </ActionButton>
                    )}
                  </div>
                )}
              </div>
            </SectionCard>

            <SectionCard title="Mask Tools">
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-1.5">
                  <ActionButton size="sm" variant={tool === 'brush' ? 'primary' : 'secondary'} onClick={() => setTool('brush')} icon={<Paintbrush className="h-3.5 w-3.5" />}>
                    Brush
                  </ActionButton>
                  <ActionButton size="sm" variant={tool === 'box' ? 'primary' : 'secondary'} onClick={() => setTool('box')} icon={<Square className="h-3.5 w-3.5" />}>
                    Box
                  </ActionButton>
                  <ActionButton size="sm" variant={tool === 'erase' ? 'primary' : 'secondary'} onClick={() => setTool('erase')} icon={<Eraser className="h-3.5 w-3.5" />}>
                    Unmask
                  </ActionButton>
                </div>
                <SliderField label="Brush Size" value={brushSize} min={8} max={90} unit=" px" onChange={setBrushSize} />
                <ActionButton className="w-full" size="sm" variant="secondary" onClick={handleAutoDetect} icon={<Wand2 className="h-3.5 w-3.5" />}>
                  Auto-Detect Corner Watermark
                </ActionButton>
              </div>
            </SectionCard>

            {engine === 'offline' && (
              <SectionCard title="Diffusion Settings">
                <div className="space-y-3">
                  <SliderField label="Diffusion Radius / Passes" value={iterations} min={8} max={48} onChange={setIterations} />
                  <SliderField label="Texture Grain Blend" value={grain} min={0} max={100} unit="%" onChange={setGrain} />
                  <ActionButton
                    className="w-full"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setWorkingImage(srcImage);
                      setLastAiMeta(null);
                      toast('Restored original image pixels', { kind: 'info' });
                    }}
                  >
                    Revert All Committed Passes
                  </ActionButton>
                </div>
              </SectionCard>
            )}
            {engine !== 'offline' && (
              <SectionCard title="Pass History">
                <ActionButton
                  className="w-full"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setWorkingImage(srcImage);
                    setLastAiMeta(null);
                    toast('Restored original image pixels', { kind: 'info' });
                  }}
                >
                  Revert All Committed Passes
                </ActionButton>
              </SectionCard>
            )}

            {afterUrl && viewMode === 'paint' && (
              <SectionCard title="Live Clean Preview">
                <img
                  src={afterUrl}
                  alt="Inpainted live preview"
                  className="w-full cursor-pointer rounded-lg border border-[var(--border-subtle)]"
                  onClick={() => setViewMode('compare')}
                />
                <p className="mt-1.5 text-center text-[11px] text-[var(--text-muted)]">Click preview to open Before / After slider</p>
              </SectionCard>
            )}
          </div>
        </div>
      )}
    </ToolShell>
  );
}
