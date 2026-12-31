import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  Search,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  ActionButton,
  BeforeAfterSlider,
  DisposableRegistry,
  DropZone,
  ProgressBar,
  SectionCard,
  SliderField,
  StatCard,
  ToolShell,
  canvasToBlob,
  disposePipeline,
  downloadBlob,
  fileToImageData,
  formatBytes,
  generateUiMockupCanvas,
  loadPipeline,
  loadTransformers,
  resizeImageData,
  useToast,
} from '../../../core';

type UpscaleMode = 'crisp-photo' | 'pixel-art' | 'denoise-restore' | 'ai-sr';
type ExportFormat = 'png' | 'webp' | 'jpeg';

function applyUnsharpMask(imageData: ImageData, amount: number): ImageData {
  const k = Math.max(0, amount / 100) * 1.4;
  if (k <= 0.01) return imageData;

  const { width: w, height: h, data } = imageData;
  const out = new ImageData(new Uint8ClampedArray(data), w, h);
  const od = out.data;

  // Fast 3x3 separable-like Gaussian blur approximation
  const blur = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let rr = 0, gg = 0, bb = 0, wt = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = Math.max(0, Math.min(h - 1, y + dy));
        const wy = dy === 0 ? 2 : 1;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = Math.max(0, Math.min(w - 1, x + dx));
          const wxy = wy * (dx === 0 ? 2 : 1);
          const i = (ny * w + nx) * 4;
          rr += data[i] * wxy;
          gg += data[i + 1] * wxy;
          bb += data[i + 2] * wxy;
          wt += wxy;
        }
      }
      const o = (y * w + x) * 4;
      blur[o] = rr / wt;
      blur[o + 1] = gg / wt;
      blur[o + 2] = bb / wt;
      blur[o + 3] = 255;
    }
  }

  for (let i = 0; i < w * h * 4; i += 4) {
    od[i] = Math.max(0, Math.min(255, Math.round(data[i] + (data[i] - blur[i]) * k)));
    od[i + 1] = Math.max(0, Math.min(255, Math.round(data[i + 1] + (data[i + 1] - blur[i + 1]) * k)));
    od[i + 2] = Math.max(0, Math.min(255, Math.round(data[i + 2] + (data[i + 2] - blur[i + 2]) * k)));
    od[i + 3] = 255;
  }
  return out;
}

function applyBilateralLite(imageData: ImageData, strength: number): ImageData {
  const { width: w, height: h, data } = imageData;
  const out = new ImageData(new Uint8ClampedArray(data), w, h);
  const od = out.data;
  const sigmaColor = 14 + strength * 0.42;
  const inv2SigmaSq = 1 / (2 * sigmaColor * sigmaColor);

  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const ci = (y * w + x) * 4;
      const cr = data[ci];
      const cg = data[ci + 1];
      const cb = data[ci + 2];
      let sr = 0, sg = 0, sb = 0, sw = 0;

      for (let dy = -2; dy <= 2; dy++) {
        const ny = Math.max(0, Math.min(h - 1, y + dy));
        for (let dx = -2; dx <= 2; dx++) {
          const nx = Math.max(0, Math.min(w - 1, x + dx));
          const ni = (ny * w + nx) * 4;
          const dr = data[ni] - cr;
          const dg = data[ni + 1] - cg;
          const db = data[ni + 2] - cb;
          const colorDistSq = dr * dr + dg * dg + db * db;
          const spatial = Math.exp(-(dx * dx + dy * dy) / 6);
          const wt = spatial * Math.exp(-colorDistSq * inv2SigmaSq);
          sr += data[ni] * wt;
          sg += data[ni + 1] * wt;
          sb += data[ni + 2] * wt;
          sw += wt;
        }
      }
      od[ci] = Math.round(sr / sw);
      od[ci + 1] = Math.round(sg / sw);
      od[ci + 2] = Math.round(sb / sw);
      od[ci + 3] = 255;
    }
  }
  return out;
}

function chromaDeblock(imageData: ImageData, strength: number): ImageData {
  if (strength <= 0) return imageData;
  const blend = Math.min(0.65, strength / 120);
  const { width: w, height: h, data } = imageData;
  const out = new ImageData(new Uint8ClampedArray(data), w, h);
  const od = out.data;

  // Gentle 3x3 smoothing applied only to Cb/Cr chroma channels to eliminate JPEG color ringing
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const ci = (y * w + x) * 4;
      const r0 = data[ci];
      const g0 = data[ci + 1];
      const b0 = data[ci + 2];
      const luma0 = 0.299 * r0 + 0.587 * g0 + 0.114 * b0;
      const cb0 = -0.1687 * r0 - 0.3313 * g0 + 0.5 * b0;
      const cr0 = 0.5 * r0 - 0.4187 * g0 - 0.0813 * b0;

      let cbS = 0, crS = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const i = ((y + dy) * w + (x + dx)) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          cbS += -0.1687 * r - 0.3313 * g + 0.5 * b;
          crS += 0.5 * r - 0.4187 * g - 0.0813 * b;
        }
      }
      const cb = cb0 * (1 - blend) + (cbS / 9) * blend;
      const cr = cr0 * (1 - blend) + (crS / 9) * blend;
      od[ci] = Math.max(0, Math.min(255, Math.round(luma0 + 1.402 * cr)));
      od[ci + 1] = Math.max(0, Math.min(255, Math.round(luma0 - 0.34414 * cb - 0.71414 * cr)));
      od[ci + 2] = Math.max(0, Math.min(255, Math.round(luma0 + 1.772 * cb)));
    }
  }
  return out;
}

function nearestNeighborScale(src: ImageData, outW: number, outH: number): ImageData {
  const c1 = document.createElement('canvas');
  c1.width = src.width;
  c1.height = src.height;
  c1.getContext('2d')!.putImageData(src, 0, 0);

  const c2 = document.createElement('canvas');
  c2.width = outW;
  c2.height = outH;
  const ctx = c2.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(c1, 0, 0, outW, outH);
  return ctx.getImageData(0, 0, outW, outH);
}

function progressiveResize(src: ImageData, outW: number, outH: number): ImageData {
  let cur = src;
  while (cur.width * 2 < outW && cur.height * 2 < outH) {
    cur = resizeImageData(cur, cur.width * 2, cur.height * 2);
  }
  return resizeImageData(cur, outW, outH);
}

export default function ImageUpscalerTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [srcImage, setSrcImage] = useState<ImageData | null>(null);
  const [srcName, setSrcName] = useState('');
  const [srcBytes, setSrcBytes] = useState(0);
  const [beforeUrl, setBeforeUrl] = useState('');
  const [afterUrl, setAfterUrl] = useState('');
  const [outCanvas, setOutCanvas] = useState<HTMLCanvasElement | null>(null);

  const [scale, setScale] = useState<2 | 4>(2);
  const [mode, setMode] = useState<UpscaleMode>('crisp-photo');
  const [sharpen, setSharpen] = useState(45);
  const [denoise, setDenoise] = useState(35);
  const [format, setFormat] = useState<ExportFormat>('png');
  const [quality, setQuality] = useState(92);
  const [outBytes, setOutBytes] = useState(0);

  const [showLoupe, setShowLoupe] = useState(false);
  const [loupePos, setLoupePos] = useState({ x: 0.5, y: 0.5 });

  const [aiModelId, setAiModelId] = useState('Xenova/swin2SR-classical-sr-x2-64');
  const [aiKey, setAiKey] = useState<string | null>(null);
  const [aiRunning, setAiRunning] = useState(false);
  const [aiProgress, setAiProgress] = useState(0);
  const [aiLabel, setAiLabel] = useState('');
  const [aiResult, setAiResult] = useState<ImageData | null>(null);

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    return () => {
      registryRef.current?.disposeAll();
    };
  }, []);

  const loadFromCanvas = useCallback(async (canvas: HTMLCanvasElement, label: string, origSize = 0) => {
    const id = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const blob = await canvasToBlob(canvas, 'image/png');
    const url = registryRef.current!.createObjectURL(blob);

    setSrcName(label);
    setSrcImage(id);
    setSrcBytes(origSize || blob.size);
    setAiResult(null);
    setBeforeUrl((prev) => {
      if (prev) registryRef.current?.revokeObjectURL(prev);
      return url;
    });
  }, []);

  const handleLoadSample = useCallback(async () => {
    // Generate a genuinely low-res, JPEG-compressed mockup image so repair & upscale shine!
    const crisp = generateUiMockupCanvas();
    const lowW = 240;
    const lowH = Math.round((crisp.height / crisp.width) * lowW);
    const low = document.createElement('canvas');
    low.width = lowW;
    low.height = lowH;
    low.getContext('2d')!.drawImage(crisp, 0, 0, lowW, lowH);

    // Apply real JPEG lossy compression artifacts
    const jpegBlob = await canvasToBlob(low, 'image/jpeg', 0.34);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const u = URL.createObjectURL(jpegBlob);
      const im = new Image();
      im.onload = () => { URL.revokeObjectURL(u); resolve(im); };
      im.onerror = () => { URL.revokeObjectURL(u); reject(new Error('Decode error')); };
      im.src = u;
    });
    const decoded = document.createElement('canvas');
    decoded.width = lowW;
    decoded.height = lowH;
    decoded.getContext('2d')!.drawImage(img, 0, 0);

    await loadFromCanvas(decoded, 'compressed-ui-240px.jpg', jpegBlob.size);
    toast('Loaded low-res compressed JPEG demo (240px)', { description: 'Switch modes or toggle the 4× Zoom Loupe to inspect sharpness.', kind: 'success' });
  }, [loadFromCanvas, toast]);

  const handleFiles = useCallback(async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const { canvas } = await fileToImageData(file, 1024);
      await loadFromCanvas(canvas, file.name, file.size);
      toast(`Loaded ${canvas.width} × ${canvas.height}`, { kind: 'success' });
    } catch (err) {
      toast('Could not decode image', { description: err instanceof Error ? err.message : undefined, kind: 'error' });
    }
  }, [loadFromCanvas, toast]);

  // Recompute offline upscale result
  useEffect(() => {
    if (!srcImage) return;
    if (mode === 'ai-sr' && aiResult) {
      const c = document.createElement('canvas');
      c.width = aiResult.width;
      c.height = aiResult.height;
      c.getContext('2d')!.putImageData(aiResult, 0, 0);
      setOutCanvas(c);
      return;
    }

    const maxDim = 2560;
    const rawW = srcImage.width * scale;
    const rawH = srcImage.height * scale;
    const cap = Math.min(1, maxDim / Math.max(rawW, rawH));
    const outW = Math.max(1, Math.round(rawW * cap));
    const outH = Math.max(1, Math.round(rawH * cap));

    let res: ImageData;
    if (mode === 'pixel-art') {
      res = nearestNeighborScale(srcImage, outW, outH);
    } else if (mode === 'denoise-restore') {
      const denoised = applyBilateralLite(srcImage, denoise);
      const deblocked = chromaDeblock(denoised, denoise);
      const up = progressiveResize(deblocked, outW, outH);
      res = applyUnsharpMask(up, sharpen);
    } else {
      const deblocked = chromaDeblock(srcImage, denoise * 0.65);
      const up = progressiveResize(deblocked, outW, outH);
      res = applyUnsharpMask(up, sharpen);
    }

    const c = document.createElement('canvas');
    c.width = res.width;
    c.height = res.height;
    c.getContext('2d')!.putImageData(res, 0, 0);
    setOutCanvas(c);
  }, [srcImage, scale, mode, sharpen, denoise, aiResult]);

  // Encode preview URL and live KB estimate whenever output or format changes
  useEffect(() => {
    if (!outCanvas) return;
    let cancelled = false;
    const mime = format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
    void canvasToBlob(outCanvas, mime, quality / 100).then((blob) => {
      if (cancelled || !registryRef.current) return;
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
  }, [outCanvas, format, quality]);

  // Draw side-by-side zoom loupe comparison
  useEffect(() => {
    if (!showLoupe || !srcImage || !outCanvas || !loupeCanvasRef.current) return;
    const lc = loupeCanvasRef.current;
    const ctx = lc.getContext('2d')!;
    const W = lc.width;
    const H = lc.height;
    const half = W / 2;

    const srcC = document.createElement('canvas');
    srcC.width = srcImage.width;
    srcC.height = srcImage.height;
    srcC.getContext('2d')!.putImageData(srcImage, 0, 0);

    const patchSrc = Math.max(24, Math.min(srcImage.width, srcImage.height) * 0.22);
    const sx = Math.max(0, Math.min(srcImage.width - patchSrc, loupePos.x * srcImage.width - patchSrc / 2));
    const sy = Math.max(0, Math.min(srcImage.height - patchSrc, loupePos.y * srcImage.height - patchSrc / 2));

    const rxScale = outCanvas.width / srcImage.width;
    const ryScale = outCanvas.height / srcImage.height;

    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(srcC, sx, sy, patchSrc, patchSrc, 0, 0, half, H);
    ctx.imageSmoothingEnabled = mode !== 'pixel-art';
    ctx.drawImage(outCanvas, sx * rxScale, sy * ryScale, patchSrc * rxScale, patchSrc * ryScale, half, 0, half, H);

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(half, 0);
    ctx.lineTo(half, H);
    ctx.stroke();

    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(6, 6, 68, 20);
    ctx.fillRect(half + 6, 6, 76, 20);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 11px Inter, sans-serif';
    ctx.fillText('ORIGINAL', 12, 20);
    ctx.fillText('UPSCALED', half + 12, 20);
  }, [showLoupe, srcImage, outCanvas, loupePos, mode]);

  const runAiSuperRes = async () => {
    if (!srcImage) return;
    setAiRunning(true);
    setAiProgress(5);
    setAiLabel(`Loading ${aiModelId}…`);
    try {
      const { pipeline, key } = await loadPipeline('image-to-image', aiModelId, {
        onProgress: (info) => {
          setAiProgress(info.progress);
          setAiLabel(info.label ?? 'Downloading…');
        },
      });
      setAiKey(key);
      const transformers = await loadTransformers();

      const c = document.createElement('canvas');
      c.width = srcImage.width;
      c.height = srcImage.height;
      c.getContext('2d')!.putImageData(srcImage, 0, 0);
      const raw = await transformers.RawImage.fromURL(c.toDataURL('image/png'));

      setAiLabel('Running super-resolution in RAM…');
      const output = await pipeline(raw) as { data: Uint8Array | Uint8ClampedArray; width: number; height: number; channels?: number };

      if (!output || !output.data || !output.width) {
        throw new Error('Model returned an unsupported output format.');
      }

      const ch = output.channels ?? Math.max(3, Math.round(output.data.length / (output.width * output.height)));
      const out = new ImageData(output.width, output.height);
      for (let i = 0; i < output.width * output.height; i++) {
        const si = i * ch;
        const di = i * 4;
        out.data[di] = output.data[si];
        out.data[di + 1] = output.data[si + 1] ?? output.data[si];
        out.data[di + 2] = output.data[si + 2] ?? output.data[si];
        out.data[di + 3] = ch >= 4 ? output.data[si + 3] : 255;
      }

      setAiResult(out);
      setMode('ai-sr');
      setAiProgress(100);
      setAiLabel('AI Super-Res complete');
      toast(`AI upscaled to ${out.width} × ${out.height}`, { kind: 'success' });
    } catch (err) {
      toast('AI super-res model unavailable — using Crisp Photo mode', {
        description: err instanceof Error ? err.message : 'Check network or model ID.',
        kind: 'warning',
      });
      setMode('crisp-photo');
    } finally {
      setAiRunning(false);
    }
  };

  const handleDisposeAi = async () => {
    if (!aiKey) return;
    await disposePipeline(aiKey);
    setAiKey(null);
    toast('AI super-res model disposed from RAM', { kind: 'info' });
  };

  const handleExport = async () => {
    if (!outCanvas) return;
    const mime = format === 'png' ? 'image/png' : format === 'webp' ? 'image/webp' : 'image/jpeg';
    const blob = await canvasToBlob(outCanvas, mime, quality / 100);
    const stem = srcName.replace(/\.[^.]+$/, '') || 'upscaled';
    const ext = format === 'jpeg' ? 'jpg' : format;
    downloadBlob(blob, `${stem}-${scale}x.${ext}`);
    toast(`Exported ${ext.toUpperCase()} (${formatBytes(blob.size)})`, { kind: 'success' });
  };

  return (
    <ToolShell
      title="Lightweight Upscaler & Compression Repair"
      description="Upscale 2× or 4× with progressive bicubic resampling, chroma deblocking, bilateral JPEG denoising, nearest-neighbor pixel art, or an optional lazy Transformers.js super-resolution model."
      badge="Tool #35"
      usesWebGPU
      worksOfflineInstant
      onLoadSample={handleLoadSample}
      sampleLabel="Load Demo Compressed JPEG"
      actions={
        aiKey ? (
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
          title="Drop a low-res photo, logo, screenshot, or pixel art"
          subtitle="Click 'Load Demo Compressed JPEG' to test deblocking & sharpening instantly"
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            <div
              className="relative"
              onMouseMove={(e) => {
                if (!showLoupe) return;
                const rect = e.currentTarget.getBoundingClientRect();
                setLoupePos({
                  x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
                  y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
                });
              }}
            >
              {beforeUrl && afterUrl && (
                <BeforeAfterSlider
                  beforeSrc={beforeUrl}
                  afterSrc={afterUrl}
                  beforeLabel={`Original (${srcImage.width}×${srcImage.height})`}
                  afterLabel={`Upscaled (${outCanvas?.width ?? 0}×${outCanvas?.height ?? 0})`}
                />
              )}
            </div>

            {showLoupe && (
              <SectionCard title="Zoom Loupe Inspector (Hover image above to pan)">
                <canvas
                  ref={loupeCanvasRef}
                  width={640}
                  height={210}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-slate-950"
                />
              </SectionCard>
            )}

            {aiRunning && (
              <SectionCard>
                <ProgressBar value={aiProgress} label={aiLabel} />
              </SectionCard>
            )}

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCard label="Input Size" value={`${srcImage.width}×${srcImage.height}`} hint={formatBytes(srcBytes)} />
              <StatCard
                label="Output Size"
                value={`${outCanvas?.width ?? 0}×${outCanvas?.height ?? 0}`}
                hint={`${scale}× ${mode === 'pixel-art' ? 'nearest' : 'restored'}`}
              />
              <StatCard label="Encoded File" value={formatBytes(outBytes)} hint={format.toUpperCase()} />
              <StatCard
                label="Pixel Gain"
                value={`${Math.round(((outCanvas?.width ?? 1) * (outCanvas?.height ?? 1)) / Math.max(1, srcImage.width * srcImage.height))}×`}
                hint="Total resolution"
                icon={<Zap className="h-3.5 w-3.5" />}
              />
            </div>

            <DropZone compact accept="image/*" onFiles={handleFiles} title="Upscale another image" subtitle="Drop PNG, JPG, or WebP" />
          </div>

          <div className="space-y-4">
            <SectionCard title="Scale Factor">
              <div className="grid grid-cols-2 gap-2">
                {([2, 4] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setScale(s)}
                    className={`rounded-lg border py-2 text-sm font-semibold cursor-pointer ${
                      scale === s
                        ? 'border-indigo-500 bg-[var(--accent-soft)] text-indigo-400'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {s}× Upscale
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-[var(--text-muted)]">Safe RAM guard caps max edge at 2560 px.</p>
            </SectionCard>

            <SectionCard title="Repair Mode">
              <div className="space-y-1.5">
                {(
                  [
                    ['crisp-photo', 'Crisp Photo', 'Progressive bicubic + chroma deblock + unsharp'],
                    ['pixel-art', 'Pixel Art', 'Exact nearest-neighbor hard edges'],
                    ['denoise-restore', 'Denoise + Restore', 'Edge-preserving bilateral + adaptive sharpen'],
                  ] as [UpscaleMode, string, string][]
                ).map(([id, title, desc]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setMode(id)}
                    className={`w-full rounded-lg border px-3 py-2 text-left cursor-pointer ${
                      mode === id
                        ? 'border-indigo-500 bg-[var(--accent-soft)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <div className="text-xs font-medium text-[var(--text-primary)]">{title}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">{desc}</div>
                  </button>
                ))}
              </div>

              {mode !== 'pixel-art' && mode !== 'ai-sr' && (
                <div className="mt-3 space-y-3 border-t border-[var(--border-subtle)] pt-3">
                  <SliderField label="Sharpness (Unsharp)" value={sharpen} min={0} max={100} unit="%" onChange={setSharpen} />
                  <SliderField label="JPEG Deblock / Denoise" value={denoise} min={0} max={100} unit="%" onChange={setDenoise} />
                </div>
              )}

              <div className="mt-3 border-t border-[var(--border-subtle)] pt-3">
                <ActionButton
                  className="w-full"
                  size="sm"
                  variant={showLoupe ? 'primary' : 'secondary'}
                  onClick={() => setShowLoupe((v) => !v)}
                  icon={<Search className="h-3.5 w-3.5" />}
                >
                  {showLoupe ? 'Hide Zoom Loupe' : 'Show Side-by-Side Zoom Loupe'}
                </ActionButton>
              </div>
            </SectionCard>

            <SectionCard title="Optional AI Super-Res Slot">
              <div className="space-y-2.5">
                <p className="text-[11px] text-[var(--text-muted)]">
                  Experimental Transformers.js <code className="rounded bg-[var(--bg-elevated)] px-1">image-to-image</code> pipeline (downloads model on demand).
                </p>
                <input
                  type="text"
                  value={aiModelId}
                  onChange={(e) => setAiModelId(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  placeholder="Hugging Face ONNX model ID"
                />
                <ActionButton
                  className="w-full"
                  size="sm"
                  variant="secondary"
                  loading={aiRunning}
                  onClick={runAiSuperRes}
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                >
                  Run AI Super-Resolution
                </ActionButton>
              </div>
            </SectionCard>

            <SectionCard title="Export Format">
              <div className="space-y-3">
                <div className="grid grid-cols-3 gap-1.5">
                  {(['png', 'webp', 'jpeg'] as ExportFormat[]).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setFormat(f)}
                      className={`rounded-lg border py-1.5 text-xs font-medium uppercase cursor-pointer ${
                        format === f
                          ? 'border-indigo-500 bg-[var(--accent-soft)] text-indigo-400'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {f === 'jpeg' ? 'JPG' : f}
                    </button>
                  ))}
                </div>
                {format !== 'png' && (
                  <SliderField label="Quality" value={quality} min={40} max={100} unit="%" onChange={setQuality} />
                )}
                <ActionButton className="w-full" onClick={handleExport} icon={<Download className="h-4 w-4" />}>
                  Export {format === 'jpeg' ? 'JPG' : format.toUpperCase()} ({formatBytes(outBytes)})
                </ActionButton>
              </div>
            </SectionCard>
          </div>
        </div>
      )}
    </ToolShell>
  );
}
