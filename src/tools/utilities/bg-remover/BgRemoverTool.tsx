import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  Eraser,
  Paintbrush,
  RotateCcw,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  ActionButton,
  BeforeAfterSlider,
  DisposableRegistry,
  DropZone,
  ProgressBar,
  SectionCard,
  SliderField,
  ToolShell,
  canvasToBlob,
  disposePipeline,
  downloadBlob,
  fileToImage,
  fileToImageData,
  formatBytes,
  generatePortraitCanvas,
  loadPipeline,
  loadTransformers,
  RECOMMENDED_MODELS,
  sobelEdges,
  useToast,
} from '../../../core';

type BgMode = 'transparent' | 'white' | 'black' | 'gradient' | 'color' | 'image';
type EngineMode = 'offline' | 'ai';
type RefineMode = 'none' | 'keep' | 'erase';

function colorDistance(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const rMean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  // Redmean perceptual color distance (0..~765)
  return Math.sqrt(
    (2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db
  );
}

function collectBorderSeeds(imageData: ImageData): [number, number, number][] {
  const { width: w, height: h, data } = imageData;
  const seeds: [number, number, number][] = [];
  const stepX = Math.max(1, Math.floor(w / 18));
  const stepY = Math.max(1, Math.floor(h / 18));

  const pushIfUnique = (x: number, y: number) => {
    const idx = (y * w + x) * 4;
    const rgb: [number, number, number] = [data[idx], data[idx + 1], data[idx + 2]];
    for (const s of seeds) {
      if (colorDistance(rgb[0], rgb[1], rgb[2], s[0], s[1], s[2]) < 26) return;
    }
    seeds.push(rgb);
  };

  for (let x = 0; x < w; x += stepX) {
    pushIfUnique(x, 0);
    pushIfUnique(x, h - 1);
  }
  for (let y = 0; y < h; y += stepY) {
    pushIfUnique(0, y);
    pushIfUnique(w - 1, y);
  }
  return seeds;
}

function computeOfflineAlphaMask(
  imageData: ImageData,
  tolerance: number,
  edgeProtect: number
): Uint8Array {
  const { width: w, height: h, data } = imageData;
  const total = w * h;
  const alpha = new Uint8Array(total);
  alpha.fill(255);

  const seeds = collectBorderSeeds(imageData);
  const edges = sobelEdges(imageData);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const maxDist = 28 + tolerance * 2.1;
  const edgeThreshold = 25 + (100 - edgeProtect) * 1.4;

  const minSeedDist = (idx: number) => {
    const o = idx * 4;
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    let best = Infinity;
    for (let i = 0; i < seeds.length; i++) {
      const s = seeds[i];
      const d = colorDistance(r, g, b, s[0], s[1], s[2]);
      if (d < best) best = d;
    }
    return best;
  };

  // Seed flood fill from all border pixels
  for (let x = 0; x < w; x++) {
    const top = x;
    const bot = (h - 1) * w + x;
    if (!visited[top] && minSeedDist(top) <= maxDist * 1.15) {
      visited[top] = 1;
      queue[tail++] = top;
    }
    if (!visited[bot] && minSeedDist(bot) <= maxDist * 1.15) {
      visited[bot] = 1;
      queue[tail++] = bot;
    }
  }
  for (let y = 1; y < h - 1; y++) {
    const left = y * w;
    const right = y * w + (w - 1);
    if (!visited[left] && minSeedDist(left) <= maxDist * 1.15) {
      visited[left] = 1;
      queue[tail++] = left;
    }
    if (!visited[right] && minSeedDist(right) <= maxDist * 1.15) {
      visited[right] = 1;
      queue[tail++] = right;
    }
  }

  while (head < tail) {
    const idx = queue[head++];
    const dist = minSeedDist(idx);
    const softBand = maxDist * 0.35;
    if (dist <= maxDist - softBand) {
      alpha[idx] = 0;
    } else if (dist <= maxDist + softBand) {
      const t = (dist - (maxDist - softBand)) / Math.max(1, softBand * 2);
      alpha[idx] = Math.round(Math.max(0, Math.min(255, t * 255)));
    }

    const x = idx % w;
    const y = (idx - x) / w;
    const o = idx * 4;
    const cr = data[o];
    const cg = data[o + 1];
    const cb = data[o + 2];

    const neighbors = [
      x > 0 ? idx - 1 : -1,
      x < w - 1 ? idx + 1 : -1,
      y > 0 ? idx - w : -1,
      y < h - 1 ? idx + w : -1,
    ];

    for (let i = 0; i < 4; i++) {
      const ni = neighbors[i];
      if (ni < 0 || visited[ni]) continue;
      const e = edges[ni];
      const no = ni * 4;
      const stepDiff = colorDistance(cr, cg, cb, data[no], data[no + 1], data[no + 2]);
      const sd = minSeedDist(ni);
      const localMatch = stepDiff < 14 + tolerance * 0.55;
      if (e > edgeThreshold && !localMatch) continue;
      if (sd <= maxDist || (localMatch && sd <= maxDist * 1.35)) {
        visited[ni] = 1;
        queue[tail++] = ni;
      }
    }
  }

  // Secondary gentle matte for matching soft-background holes near hair/shoulders
  for (let i = 0; i < total; i++) {
    if (alpha[i] === 0) continue;
    const d = minSeedDist(i);
    if (d < maxDist * 0.48 && edges[i] < 38) {
      alpha[i] = Math.min(alpha[i], Math.round((d / Math.max(1, maxDist * 0.48)) * 90));
    }
  }

  return alpha;
}

function featherAlphaMask(alpha: Uint8Array, w: number, h: number, radius: number): Uint8Array {
  const r = Math.max(0, Math.min(6, Math.round(radius)));
  if (r === 0) return new Uint8Array(alpha);

  const tmp = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  const win = r * 2 + 1;

  for (let y = 0; y < h; y++) {
    let sum = 0;
    const row = y * w;
    for (let x = -r; x <= r; x++) {
      sum += alpha[row + Math.max(0, Math.min(w - 1, x))];
    }
    for (let x = 0; x < w; x++) {
      tmp[row + x] = Math.round(sum / win);
      const addX = Math.min(w - 1, x + r + 1);
      const subX = Math.max(0, x - r);
      sum += alpha[row + addX] - alpha[row + subX];
    }
  }

  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) {
      sum += tmp[Math.max(0, Math.min(h - 1, y)) * w + x];
    }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = Math.round(sum / win);
      const addY = Math.min(h - 1, y + r + 1);
      const subY = Math.max(0, y - r);
      sum += tmp[addY * w + x] - tmp[subY * w + x];
    }
  }

  return out;
}

function applySpillSuppressionAndMask(
  src: ImageData,
  alpha: Uint8Array,
  spillStrength: number
): ImageData {
  const { width: w, height: h, data } = src;
  const out = new ImageData(new Uint8ClampedArray(data), w, h);
  const od = out.data;
  const seeds = collectBorderSeeds(src);
  const bg = seeds[0] ?? [30, 40, 60];
  const strength = Math.max(0, Math.min(1, spillStrength / 100));

  for (let i = 0; i < w * h; i++) {
    const a = alpha[i];
    const o = i * 4;
    od[o + 3] = a;
    if (a > 0 && a < 240 && strength > 0) {
      const af = a / 255;
      // Un-premultiply edge background bleed toward foreground
      const blend = (1 - af) * strength * 0.75;
      od[o] = Math.max(0, Math.min(255, Math.round((od[o] - bg[0] * blend) / Math.max(0.25, 1 - blend))));
      od[o + 1] = Math.max(0, Math.min(255, Math.round((od[o + 1] - bg[1] * blend) / Math.max(0.25, 1 - blend))));
      od[o + 2] = Math.max(0, Math.min(255, Math.round((od[o + 2] - bg[2] * blend) / Math.max(0.25, 1 - blend))));
    }
  }
  return out;
}

export default function BgRemoverTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const refineCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const paintingRef = useRef(false);

  const [srcImage, setSrcImage] = useState<ImageData | null>(null);
  const [srcName, setSrcName] = useState('');
  const [beforeUrl, setBeforeUrl] = useState('');
  const [afterUrl, setAfterUrl] = useState('');
  const [cutoutCanvas, setCutoutCanvas] = useState<HTMLCanvasElement | null>(null);

  const [baseAlpha, setBaseAlpha] = useState<Uint8Array | null>(null);
  const [manualDelta, setManualDelta] = useState<Int8Array | null>(null); // -1 erase, +1 keep, 0 untouched
  const [manualRev, setManualRev] = useState(0);

  const [engine, setEngine] = useState<EngineMode>('offline');
  const [tolerance, setTolerance] = useState(34);
  const [edgeProtect, setEdgeProtect] = useState(65);
  const [feather, setFeather] = useState(1);
  const [spill, setSpill] = useState(40);

  const [bgMode, setBgMode] = useState<BgMode>('transparent');
  const [bgColor, setBgColor] = useState('#1e293b');
  const [customBgImg, setCustomBgImg] = useState<HTMLImageElement | null>(null);

  const [refineMode, setRefineMode] = useState<RefineMode>('none');
  const [brushSize, setBrushSize] = useState(28);

  const [aiPipelineKey, setAiPipelineKey] = useState<string | null>(null);
  const [loadingAi, setLoadingAi] = useState(false);
  const [aiProgress, setAiProgress] = useState(0);
  const [aiLabel, setAiLabel] = useState('');
  const [outputBytes, setOutputBytes] = useState(0);

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    return () => {
      registryRef.current?.disposeAll();
    };
  }, []);

  const loadFromCanvas = useCallback(async (canvas: HTMLCanvasElement, label: string) => {
    const maxDim = 960;
    const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
    const w = Math.max(1, Math.round(canvas.width * scale));
    const h = Math.max(1, Math.round(canvas.height * scale));
    const work = document.createElement('canvas');
    work.width = w;
    work.height = h;
    const ctx = work.getContext('2d')!;
    ctx.drawImage(canvas, 0, 0, w, h);
    const id = ctx.getImageData(0, 0, w, h);

    const blob = await canvasToBlob(work, 'image/png');
    const url = registryRef.current!.createObjectURL(blob);

    setSrcName(label);
    setSrcImage(id);
    setManualDelta(new Int8Array(w * h));
    setManualRev((r) => r + 1);
    setEngine('offline');
    setBeforeUrl((prev) => {
      if (prev) registryRef.current?.revokeObjectURL(prev);
      return url;
    });
    const mask = computeOfflineAlphaMask(id, tolerance, edgeProtect);
    setBaseAlpha(mask);
  }, [tolerance, edgeProtect]);

  const handleLoadSample = useCallback(async () => {
    const c = generatePortraitCanvas(540, 660);
    await loadFromCanvas(c, 'studio-portrait-demo.png');
    toast('Loaded demo portrait', { description: 'Try edge tolerance, spill suppression, or the Refine brush.', kind: 'success' });
  }, [loadFromCanvas, toast]);

  const handleFiles = useCallback(async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const { canvas } = await fileToImageData(file, 960);
      await loadFromCanvas(canvas, file.name);
      toast('Image loaded', { description: `${canvas.width} × ${canvas.height} ready locally`, kind: 'success' });
    } catch (err) {
      toast('Could not decode image', { description: err instanceof Error ? err.message : undefined, kind: 'error' });
    }
  }, [loadFromCanvas, toast]);

  const handleCustomBg = useCallback(async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const img = await fileToImage(file);
      setCustomBgImg(img);
      setBgMode('image');
      toast('Custom backdrop loaded', { kind: 'success' });
    } catch {
      toast('Failed to load background image', { kind: 'error' });
    }
  }, [toast]);

  // Recompute offline alpha whenever slider parameters change in offline mode
  useEffect(() => {
    if (!srcImage || engine !== 'offline') return;
    const mask = computeOfflineAlphaMask(srcImage, tolerance, edgeProtect);
    setBaseAlpha(mask);
  }, [srcImage, engine, tolerance, edgeProtect]);

  // Build final cutout + backdrop preview canvas
  useEffect(() => {
    if (!srcImage || !baseAlpha) return;
    const { width: w, height: h } = srcImage;
    const combined = new Uint8Array(baseAlpha);
    if (manualDelta && manualDelta.length === combined.length) {
      for (let i = 0; i < combined.length; i++) {
        if (manualDelta[i] === 1) combined[i] = 255;
        else if (manualDelta[i] === -1) combined[i] = 0;
      }
    }
    const feathered = featherAlphaMask(combined, w, h, feather);
    const cleaned = applySpillSuppressionAndMask(srcImage, feathered, spill);

    const cut = document.createElement('canvas');
    cut.width = w;
    cut.height = h;
    cut.getContext('2d')!.putImageData(cleaned, 0, 0);
    setCutoutCanvas(cut);

    const comp = document.createElement('canvas');
    comp.width = w;
    comp.height = h;
    const cctx = comp.getContext('2d')!;
    if (bgMode === 'white') {
      cctx.fillStyle = '#ffffff';
      cctx.fillRect(0, 0, w, h);
    } else if (bgMode === 'black') {
      cctx.fillStyle = '#090b10';
      cctx.fillRect(0, 0, w, h);
    } else if (bgMode === 'gradient') {
      const grad = cctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, '#4f46e5');
      grad.addColorStop(1, '#0d9488');
      cctx.fillStyle = grad;
      cctx.fillRect(0, 0, w, h);
    } else if (bgMode === 'color') {
      cctx.fillStyle = bgColor;
      cctx.fillRect(0, 0, w, h);
    } else if (bgMode === 'image' && customBgImg) {
      const ratio = Math.max(w / customBgImg.naturalWidth, h / customBgImg.naturalHeight);
      const dw = customBgImg.naturalWidth * ratio;
      const dh = customBgImg.naturalHeight * ratio;
      cctx.drawImage(customBgImg, (w - dw) / 2, (h - dh) / 2, dw, dh);
    }
    cctx.drawImage(cut, 0, 0);

    // Draw refine canvas if open
    if (refineCanvasRef.current) {
      const rCanvas = refineCanvasRef.current;
      rCanvas.width = w;
      rCanvas.height = h;
      const rctx = rCanvas.getContext('2d')!;
      rctx.clearRect(0, 0, w, h);
      rctx.drawImage(comp, 0, 0);
    }

    let cancelled = false;
    void canvasToBlob(comp, 'image/png').then((blob) => {
      if (cancelled || !registryRef.current) return;
      const url = registryRef.current.createObjectURL(blob);
      setOutputBytes(blob.size);
      setAfterUrl((prev) => {
        if (prev) registryRef.current?.revokeObjectURL(prev);
        return url;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [srcImage, baseAlpha, manualDelta, manualRev, feather, spill, bgMode, bgColor, customBgImg]);

  const runAiSegmentation = useCallback(async () => {
    if (!srcImage) return;
    setLoadingAi(true);
    setAiProgress(5);
    setAiLabel('Loading RMBG-1.4 model…');
    try {
      const spec = RECOMMENDED_MODELS.rmbg;
      const { pipeline, key } = await loadPipeline(spec.task, spec.hfId, {
        modelSpec: spec,
        onProgress: (info) => {
          setAiProgress(info.progress);
          setAiLabel(info.label ?? 'Processing…');
        },
      });
      setAiPipelineKey(key);

      const transformers = await loadTransformers();
      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = srcImage.width;
      srcCanvas.height = srcImage.height;
      srcCanvas.getContext('2d')!.putImageData(srcImage, 0, 0);
      const dataUrl = srcCanvas.toDataURL('image/png');
      const rawImg = await transformers.RawImage.fromURL(dataUrl);

      setAiLabel('Running segmentation inference in RAM…');
      const output = await pipeline(rawImg);

      type RawMask = { data: Uint8Array | Uint8ClampedArray | Float32Array; width: number; height: number; channels?: number };
      let maskRaw: RawMask | null = null;
      if (Array.isArray(output) && output[0] && typeof output[0] === 'object' && 'mask' in output[0]) {
        maskRaw = (output[0] as { mask: RawMask }).mask;
      } else if (output && typeof output === 'object' && 'mask' in output) {
        maskRaw = (output as { mask: RawMask }).mask;
      } else if (output && typeof output === 'object' && 'data' in output && 'width' in output) {
        maskRaw = output as RawMask;
      }

      if (!maskRaw) {
        throw new Error('Unexpected segmentation mask output format.');
      }

      // Draw mask to temp canvas and resize to source dimensions
      const mCanvas = document.createElement('canvas');
      mCanvas.width = maskRaw.width;
      mCanvas.height = maskRaw.height;
      const mctx = mCanvas.getContext('2d')!;
      const mImg = mctx.createImageData(maskRaw.width, maskRaw.height);
      const channels = maskRaw.channels ?? Math.max(1, Math.round(maskRaw.data.length / (maskRaw.width * maskRaw.height)));
      const isFloat = maskRaw.data instanceof Float32Array;

      for (let i = 0; i < maskRaw.width * maskRaw.height; i++) {
        const rawVal = maskRaw.data[i * channels] ?? 0;
        const v = isFloat ? Math.round(Math.max(0, Math.min(1, rawVal)) * 255) : Math.round(rawVal);
        const o = i * 4;
        mImg.data[o] = v;
        mImg.data[o + 1] = v;
        mImg.data[o + 2] = v;
        mImg.data[o + 3] = 255;
      }
      mctx.putImageData(mImg, 0, 0);

      const resized = document.createElement('canvas');
      resized.width = srcImage.width;
      resized.height = srcImage.height;
      const rctx = resized.getContext('2d')!;
      rctx.drawImage(mCanvas, 0, 0, srcImage.width, srcImage.height);
      const rData = rctx.getImageData(0, 0, srcImage.width, srcImage.height).data;
      const nextAlpha = new Uint8Array(srcImage.width * srcImage.height);
      for (let i = 0; i < nextAlpha.length; i++) nextAlpha[i] = rData[i * 4];

      setEngine('ai');
      setBaseAlpha(nextAlpha);
      setAiProgress(100);
      setAiLabel('RMBG-1.4 complete');
      toast('AI segmentation complete', { description: 'You can still fine-tune feathering, spill, or brush.', kind: 'success' });
    } catch (err) {
      toast('AI model unavailable — using offline matte', {
        description: err instanceof Error ? err.message : 'Network or WebGPU unavailable.',
        kind: 'warning',
      });
      setEngine('offline');
    } finally {
      setLoadingAi(false);
    }
  }, [srcImage, toast]);

  const handleDisposeAi = useCallback(async () => {
    if (!aiPipelineKey) return;
    await disposePipeline(aiPipelineKey);
    setAiPipelineKey(null);
    toast('RMBG-1.4 disposed from RAM', { kind: 'info' });
  }, [aiPipelineKey, toast]);

  const applyBrushAt = useCallback((clientX: number, clientY: number) => {
    if (!refineCanvasRef.current || !manualDelta || !srcImage || refineMode === 'none') return;
    const rect = refineCanvasRef.current.getBoundingClientRect();
    const cx = Math.round(((clientX - rect.left) / rect.width) * srcImage.width);
    const cy = Math.round(((clientY - rect.top) / rect.height) * srcImage.height);
    const r = Math.max(2, Math.round(brushSize / 2));
    const rSq = r * r;
    const val = refineMode === 'keep' ? 1 : -1;
    const w = srcImage.width;
    const h = srcImage.height;

    const y0 = Math.max(0, cy - r);
    const y1 = Math.min(h - 1, cy + r);
    const x0 = Math.max(0, cx - r);
    const x1 = Math.min(w - 1, cx + r);
    for (let y = y0; y <= y1; y++) {
      const dy = y - cy;
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        if (dx * dx + dy * dy <= rSq) {
          manualDelta[y * w + x] = val;
        }
      }
    }
    setManualRev((n) => n + 1);
  }, [manualDelta, srcImage, refineMode, brushSize]);

  const handleExport = useCallback(async (format: 'png' | 'jpg' | 'webp') => {
    if (!cutoutCanvas) return;
    const { width: w, height: h } = cutoutCanvas;
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d')!;

    if (format === 'jpg' || bgMode !== 'transparent') {
      if (bgMode === 'white' || (bgMode === 'transparent' && format === 'jpg')) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
      } else if (bgMode === 'black') {
        ctx.fillStyle = '#090b10';
        ctx.fillRect(0, 0, w, h);
      } else if (bgMode === 'gradient') {
        const grad = ctx.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, '#4f46e5');
        grad.addColorStop(1, '#0d9488');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);
      } else if (bgMode === 'color') {
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, w, h);
      } else if (bgMode === 'image' && customBgImg) {
        const ratio = Math.max(w / customBgImg.naturalWidth, h / customBgImg.naturalHeight);
        const dw = customBgImg.naturalWidth * ratio;
        const dh = customBgImg.naturalHeight * ratio;
        ctx.drawImage(customBgImg, (w - dw) / 2, (h - dh) / 2, dw, dh);
      }
    }
    ctx.drawImage(cutoutCanvas, 0, 0);

    const mime = format === 'png' ? 'image/png' : format === 'jpg' ? 'image/jpeg' : 'image/webp';
    const blob = await canvasToBlob(out, mime, 0.94);
    const stem = srcName.replace(/\.[^.]+$/, '') || 'cutout';
    downloadBlob(blob, `${stem}-nobg.${format}`);
    toast(`Exported ${format.toUpperCase()} (${formatBytes(blob.size)})`, { kind: 'success' });
  }, [cutoutCanvas, bgMode, bgColor, customBgImg, srcName, toast]);

  return (
    <ToolShell
      title="Smart Background & Hair Remover"
      description="Instant edge-aware background matting in browser RAM with optional RMBG-1.4 AI upgrade, spill suppression, manual keep/erase refine brush, and custom backdrops."
      badge="Tool #32"
      usesWebGPU
      worksOfflineInstant
      models={[RECOMMENDED_MODELS.rmbg]}
      onLoadSample={handleLoadSample}
      sampleLabel="Load Demo Portrait"
      actions={
        aiPipelineKey ? (
          <ActionButton variant="ghost" size="sm" onClick={handleDisposeAi} icon={<Trash2 className="h-3.5 w-3.5" />}>
            Dispose AI RAM
          </ActionButton>
        ) : undefined
      }
    >
      {!srcImage ? (
        <DropZone
          accept="image/*"
          onFiles={handleFiles}
          title="Drop a photo to remove its background"
          subtitle="PNG, JPG, or WebP — or click 'Load Demo Portrait' above for instant preview"
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            {refineMode === 'none' ? (
              beforeUrl && afterUrl ? (
                <BeforeAfterSlider
                  beforeSrc={beforeUrl}
                  afterSrc={afterUrl}
                  beforeLabel="Original"
                  afterLabel={engine === 'ai' ? 'RMBG-1.4 Cutout' : 'Edge-Aware Cutout'}
                />
              ) : null
            ) : (
              <div className="overflow-hidden rounded-xl border border-indigo-500/40 bg-[var(--bg-surface)]">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2 text-xs">
                  <span className="font-medium text-indigo-400">
                    Refine Brush Active: {refineMode === 'keep' ? 'Keep Foreground (Paint)' : 'Erase Background (Paint)'}
                  </span>
                  <ActionButton variant="ghost" size="sm" onClick={() => setRefineMode('none')}>
                    Done Refining
                  </ActionButton>
                </div>
                <div className="studio-checkerboard flex justify-center p-2">
                  <canvas
                    ref={refineCanvasRef}
                    className="max-h-[520px] max-w-full cursor-crosshair touch-none rounded shadow-sm"
                    onPointerDown={(e) => {
                      paintingRef.current = true;
                      e.currentTarget.setPointerCapture(e.pointerId);
                      applyBrushAt(e.clientX, e.clientY);
                    }}
                    onPointerMove={(e) => {
                      if (!paintingRef.current) return;
                      applyBrushAt(e.clientX, e.clientY);
                    }}
                    onPointerUp={() => {
                      paintingRef.current = false;
                    }}
                    onPointerCancel={() => {
                      paintingRef.current = false;
                    }}
                  />
                </div>
              </div>
            )}

            {loadingAi && (
              <SectionCard>
                <ProgressBar value={aiProgress} label={aiLabel} />
              </SectionCard>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
              <div className="text-xs text-[var(--text-secondary)]">
                <span className="font-medium text-[var(--text-primary)]">{srcName}</span>
                {' · '}
                {srcImage.width} × {srcImage.height} px
                {' · '}
                Preview {formatBytes(outputBytes)}
                {' · '}
                Engine: <span className="font-medium text-indigo-400">{engine === 'ai' ? 'RMBG-1.4 AI' : 'Offline Matte'}</span>
              </div>
              <div className="flex flex-wrap gap-2">
                <ActionButton size="sm" onClick={() => handleExport('png')} icon={<Download className="h-3.5 w-3.5" />}>
                  PNG
                </ActionButton>
                <ActionButton size="sm" variant="secondary" onClick={() => handleExport('webp')}>
                  WebP
                </ActionButton>
                <ActionButton size="sm" variant="secondary" onClick={() => handleExport('jpg')}>
                  JPG
                </ActionButton>
              </div>
            </div>

            <DropZone
              compact
              accept="image/*"
              onFiles={handleFiles}
              title="Replace image"
              subtitle="Drop another photo to process"
            />
          </div>

          <div className="space-y-4">
            <SectionCard title="Segmentation Engine">
              <div className="space-y-2.5">
                <ActionButton
                  className="w-full"
                  variant={engine === 'ai' ? 'primary' : 'secondary'}
                  loading={loadingAi}
                  onClick={runAiSegmentation}
                  icon={<Sparkles className="h-4 w-4" />}
                >
                  {aiPipelineKey ? 'Re-run RMBG-1.4 AI' : 'Upgrade with RMBG-1.4 AI (~44 MB)'}
                </ActionButton>
                {engine === 'ai' && (
                  <ActionButton
                    className="w-full"
                    variant="ghost"
                    size="sm"
                    onClick={() => setEngine('offline')}
                  >
                    Switch Back to Instant Offline Matte
                  </ActionButton>
                )}
              </div>
            </SectionCard>

            <SectionCard title="Matte & Hair Edge Tuning">
              <div className="space-y-3">
                {engine === 'offline' && (
                  <>
                    <SliderField
                      label="Color Tolerance"
                      value={tolerance}
                      min={5}
                      max={85}
                      onChange={setTolerance}
                    />
                    <SliderField
                      label="Edge Protection"
                      value={edgeProtect}
                      min={0}
                      max={100}
                      unit="%"
                      onChange={setEdgeProtect}
                    />
                  </>
                )}
                <SliderField
                  label="Feather Radius"
                  value={feather}
                  min={0}
                  max={6}
                  unit=" px"
                  onChange={setFeather}
                />
                <SliderField
                  label="Spill Suppression"
                  value={spill}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={setSpill}
                />
              </div>
            </SectionCard>

            <SectionCard title="Manual Refine Brush">
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <ActionButton
                    size="sm"
                    variant={refineMode === 'keep' ? 'primary' : 'secondary'}
                    onClick={() => setRefineMode(refineMode === 'keep' ? 'none' : 'keep')}
                    icon={<Paintbrush className="h-3.5 w-3.5" />}
                  >
                    Keep
                  </ActionButton>
                  <ActionButton
                    size="sm"
                    variant={refineMode === 'erase' ? 'danger' : 'secondary'}
                    onClick={() => setRefineMode(refineMode === 'erase' ? 'none' : 'erase')}
                    icon={<Eraser className="h-3.5 w-3.5" />}
                  >
                    Erase
                  </ActionButton>
                </div>
                <SliderField
                  label="Brush Size"
                  value={brushSize}
                  min={8}
                  max={80}
                  unit=" px"
                  onChange={setBrushSize}
                />
                <ActionButton
                  size="sm"
                  variant="ghost"
                  className="w-full"
                  onClick={() => {
                    if (srcImage) {
                      setManualDelta(new Int8Array(srcImage.width * srcImage.height));
                      setManualRev((n) => n + 1);
                      toast('Cleared manual brush strokes', { kind: 'info' });
                    }
                  }}
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                >
                  Reset Brush Edits
                </ActionButton>
              </div>
            </SectionCard>

            <SectionCard title="Backdrop Preview & Export">
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['transparent', 'Clear'],
                      ['white', 'White'],
                      ['black', 'Dark'],
                      ['gradient', 'Gradient'],
                      ['color', 'Color'],
                      ['image', 'Photo'],
                    ] as [BgMode, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setBgMode(id)}
                      className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                        bgMode === id
                          ? 'border-indigo-500 bg-[var(--accent-soft)] text-indigo-400'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {bgMode === 'color' && (
                  <label className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                    <span>Solid Color</span>
                    <input
                      type="color"
                      value={bgColor}
                      onChange={(e) => setBgColor(e.target.value)}
                      className="h-7 w-14 cursor-pointer rounded border border-[var(--border-strong)] bg-transparent"
                    />
                  </label>
                )}
                {bgMode === 'image' && (
                  <DropZone
                    compact
                    accept="image/*"
                    onFiles={handleCustomBg}
                    title="Upload backdrop"
                    subtitle="JPG/PNG behind subject"
                  />
                )}
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                  <Wand2 className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                  Transparent PNG preserves full alpha channel.
                </div>
              </div>
            </SectionCard>
          </div>
        </div>
      )}
    </ToolShell>
  );
}
