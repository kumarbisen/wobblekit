import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, FileJson } from 'lucide-react';
import {
  ActionButton,
  BeforeAfterSlider,
  DisposableRegistry,
  DropZone,
  SectionCard,
  SliderField,
  StatCard,
  Tabs,
  ToolShell,
  canvasToBlob,
  downloadBlob,
  downloadText,
  fileToImage,
  generateTextureCanvas,
  pixelateRegion,
  useToast,
} from '../../../core';

type ToolTab = 'diff' | 'mosaic' | 'seamless';

interface DiffMetrics {
  width: number;
  height: number;
  totalPixels: number;
  changedPixels: number;
  changedPct: number;
  meanDelta: number;
  rmse: number;
  psnrDb: number;
  ssimApprox: number;
}

function makeDemoUiPair(): { a: HTMLCanvasElement; b: HTMLCanvasElement } {
  const draw = (variantB: boolean) => {
    const w = 640;
    const h = 400;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fafafa';
    ctx.fillRect(0, 0, w, h);

    // Header
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(0, 0, w, 52);
    ctx.fillStyle = '#fafafa';
    ctx.font = '700 16px Inter, system-ui, sans-serif';
    ctx.fillText('wobblekit analytics', 24, 31);

    // Cards
    const vals = variantB ? ['14,820', '4.92%', '18 ms'] : ['12,480', '4.82%', '18 ms'];
    ['Active Users', 'Conversion', 'Median Latency'].forEach((label, i) => {
      const x = 24 + i * 202;
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = variantB && i === 0 ? '#0a0a0a' : '#e5e5e5';
      ctx.lineWidth = variantB && i === 0 ? 2 : 1;
      ctx.fillRect(x, 78, 186, 108);
      ctx.strokeRect(x, 78, 186, 108);
      ctx.fillStyle = '#737373';
      ctx.font = '500 12px Inter, system-ui, sans-serif';
      ctx.fillText(label, x + 16, 106);
      ctx.fillStyle = '#0a0a0a';
      ctx.font = '700 28px Inter, system-ui, sans-serif';
      ctx.fillText(vals[i], x + 16, 148);
    });

    // Main panel
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#e5e5e5';
    ctx.lineWidth = 1;
    ctx.fillRect(24, 210, 592, 166);
    ctx.strokeRect(24, 210, 592, 166);

    const bars = [44, 62, 50, 88, 72, variantB ? 104 : 84, 58];
    bars.forEach((bh, i) => {
      ctx.fillStyle = i === 5 ? '#0a0a0a' : '#d4d4d8';
      ctx.fillRect(58 + i * 76, 352 - bh, 42, bh);
    });

    // CTA button (slightly shifted in B)
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(variantB ? 482 : 468, 224, 128, 34);
    ctx.fillStyle = '#ffffff';
    ctx.font = '600 12px Inter, system-ui, sans-serif';
    ctx.fillText(variantB ? 'Save Report' : 'Export Report', variantB ? 508 : 492, 245);
    return c;
  };
  return { a: draw(false), b: draw(true) };
}

function computeSsimApprox(imgA: ImageData, imgB: ImageData): number {
  const { width, height, data: dA } = imgA;
  const dB = imgB.data;
  const c1 = (0.01 * 255) ** 2;
  const c2 = (0.03 * 255) ** 2;
  const block = 8;
  let ssimSum = 0;
  let count = 0;

  for (let by = 0; by + block <= height; by += block) {
    for (let bx = 0; bx + block <= width; bx += block) {
      let meanA = 0;
      let meanB = 0;
      const n = block * block;
      for (let y = 0; y < block; y++) {
        for (let x = 0; x < block; x++) {
          const i = ((by + y) * width + (bx + x)) * 4;
          meanA += 0.299 * dA[i] + 0.587 * dA[i + 1] + 0.114 * dA[i + 2];
          meanB += 0.299 * dB[i] + 0.587 * dB[i + 1] + 0.114 * dB[i + 2];
        }
      }
      meanA /= n;
      meanB /= n;

      let varA = 0;
      let varB = 0;
      let cov = 0;
      for (let y = 0; y < block; y++) {
        for (let x = 0; x < block; x++) {
          const i = ((by + y) * width + (bx + x)) * 4;
          const lA = 0.299 * dA[i] + 0.587 * dA[i + 1] + 0.114 * dA[i + 2] - meanA;
          const lB = 0.299 * dB[i] + 0.587 * dB[i + 1] + 0.114 * dB[i + 2] - meanB;
          varA += lA * lA;
          varB += lB * lB;
          cov += lA * lB;
        }
      }
      varA /= n;
      varB /= n;
      cov /= n;

      const ssim = ((2 * meanA * meanB + c1) * (2 * cov + c2)) / ((meanA ** 2 + meanB ** 2 + c1) * (varA + varB + c2));
      ssimSum += ssim;
      count++;
    }
  }
  return count > 0 ? Math.max(0, Math.min(1, ssimSum / count)) : 1;
}

function computeEdgeSeamScore(imgData: ImageData): number {
  const { width: w, height: h, data } = imgData;
  let diffSum = 0;
  let count = 0;
  for (let y = 0; y < h; y++) {
    const l = (y * w) * 4;
    const r = (y * w + (w - 1)) * 4;
    diffSum += Math.abs(data[l] - data[r]) + Math.abs(data[l + 1] - data[r + 1]) + Math.abs(data[l + 2] - data[r + 2]);
    count += 3;
  }
  for (let x = 0; x < w; x++) {
    const t = x * 4;
    const b = ((h - 1) * w + x) * 4;
    diffSum += Math.abs(data[t] - data[b]) + Math.abs(data[t + 1] - data[b + 1]) + Math.abs(data[t + 2] - data[b + 2]);
    count += 3;
  }
  return count > 0 ? Math.round((diffSum / count) * 10) / 10 : 0;
}

export default function ImagePixelDiffTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const diffCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const mosaicCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const seamlessCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const seamlessTileRef = useRef<HTMLCanvasElement | null>(null);

  const [tab, setTab] = useState<ToolTab>('diff');

  // Diff state
  const [canvasA, setCanvasA] = useState<HTMLCanvasElement | null>(null);
  const [canvasB, setCanvasB] = useState<HTMLCanvasElement | null>(null);
  const [urlA, setUrlA] = useState<string | null>(null);
  const [urlB, setUrlB] = useState<string | null>(null);
  const [threshold, setThreshold] = useState(12);
  const [metrics, setMetrics] = useState<DiffMetrics | null>(null);

  // Mosaic state
  const [mosaicSource, setMosaicSource] = useState<HTMLCanvasElement | null>(null);
  const [blockSize, setBlockSize] = useState(16);
  const [mosaicGrayscale, setMosaicGrayscale] = useState(false);
  const [mosaicGrid, setMosaicGrid] = useState(false);

  // Seamless tester state
  const [texSource, setTexSource] = useState<HTMLCanvasElement | null>(null);
  const [offsetX, setOffsetX] = useState(50);
  const [offsetY, setOffsetY] = useState(50);
  const [blendSeamless, setBlendSeamless] = useState(false);
  const [seamScoreBefore, setSeamScoreBefore] = useState(0);
  const [seamScoreAfter, setSeamScoreAfter] = useState(0);

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    return () => {
      registryRef.current?.disposeAll();
    };
  }, []);

  const loadDemoForAll = useCallback(async () => {
    const { a, b } = makeDemoUiPair();
    if (urlA) registryRef.current?.revokeObjectURL(urlA);
    if (urlB) registryRef.current?.revokeObjectURL(urlB);
    const blobA = await canvasToBlob(a, 'image/png', 1);
    const blobB = await canvasToBlob(b, 'image/png', 1);
    setCanvasA(a);
    setCanvasB(b);
    setUrlA(registryRef.current!.createObjectURL(blobA));
    setUrlB(registryRef.current!.createObjectURL(blobB));
    setMosaicSource(a);
    setTexSource(generateTextureCanvas(256));
    toast('Demo A/B pair & texture loaded', { description: 'Switch tabs to test Diff, Mosaic, or Seamless 3×3.', kind: 'success' });
  }, [toast, urlA, urlB]);

  const handleLoadImage = async (files: File[], target: 'A' | 'B' | 'mosaic' | 'seamless') => {
    const file = files[0];
    if (!file) return;
    try {
      const img = await fileToImage(file);
      const scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(16, Math.round(img.naturalWidth * scale));
      c.height = Math.max(16, Math.round(img.naturalHeight * scale));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);

      if (target === 'A') {
        if (urlA) registryRef.current?.revokeObjectURL(urlA);
        setCanvasA(c);
        setUrlA(registryRef.current!.createObjectURL(file));
        if (!mosaicSource) setMosaicSource(c);
      } else if (target === 'B') {
        if (urlB) registryRef.current?.revokeObjectURL(urlB);
        setCanvasB(c);
        setUrlB(registryRef.current!.createObjectURL(file));
      } else if (target === 'mosaic') {
        setMosaicSource(c);
      } else {
        setTexSource(c);
      }
    } catch {
      toast('Could not decode image', { kind: 'error' });
    }
  };

  // Compute Pixel Diff Heatmap & Metrics
  useEffect(() => {
    const outCanvas = diffCanvasRef.current;
    if (!outCanvas || !canvasA || !canvasB) return;

    const w = canvasA.width;
    const h = canvasA.height;
    outCanvas.width = w;
    outCanvas.height = h;
    const ctx = outCanvas.getContext('2d')!;

    const tmpA = document.createElement('canvas');
    tmpA.width = w;
    tmpA.height = h;
    tmpA.getContext('2d')!.drawImage(canvasA, 0, 0, w, h);
    const dataA = tmpA.getContext('2d')!.getImageData(0, 0, w, h);

    const tmpB = document.createElement('canvas');
    tmpB.width = w;
    tmpB.height = h;
    tmpB.getContext('2d')!.drawImage(canvasB, 0, 0, w, h);
    const dataB = tmpB.getContext('2d')!.getImageData(0, 0, w, h);

    const heat = ctx.createImageData(w, h);
    let changed = 0;
    let sumAbs = 0;
    let sumSq = 0;
    const total = w * h;

    for (let i = 0; i < total; i++) {
      const o = i * 4;
      const dr = Math.abs(dataA.data[o] - dataB.data[o]);
      const dg = Math.abs(dataA.data[o + 1] - dataB.data[o + 1]);
      const db = Math.abs(dataA.data[o + 2] - dataB.data[o + 2]);
      const maxD = Math.max(dr, dg, db);
      const meanD = (dr + dg + db) / 3;
      sumAbs += meanD;
      sumSq += (dr * dr + dg * dg + db * db) / 3;

      if (maxD > threshold) {
        changed++;
        // Crisp high-contrast monochrome inversion highlight
        heat.data[o] = 255;
        heat.data[o + 1] = Math.max(0, 220 - maxD);
        heat.data[o + 2] = Math.max(0, 220 - maxD);
        heat.data[o + 3] = 255;
      } else {
        const lum = Math.round(0.299 * dataA.data[o] + 0.587 * dataA.data[o + 1] + 0.114 * dataA.data[o + 2]);
        const dimmed = Math.round(lum * 0.25 + 22);
        heat.data[o] = dimmed;
        heat.data[o + 1] = dimmed;
        heat.data[o + 2] = dimmed;
        heat.data[o + 3] = 255;
      }
    }

    ctx.putImageData(heat, 0, 0);
    const mse = sumSq / Math.max(1, total);
    const rmse = Math.sqrt(mse);
    const psnrDb = mse > 0.0001 ? Math.round(10 * Math.log10((255 * 255) / mse) * 100) / 100 : 99;
    const ssimApprox = Math.round(computeSsimApprox(dataA, dataB) * 10000) / 10000;

    setMetrics({
      width: w,
      height: h,
      totalPixels: total,
      changedPixels: changed,
      changedPct: Math.round((changed / Math.max(1, total)) * 10000) / 100,
      meanDelta: Math.round((sumAbs / Math.max(1, total)) * 100) / 100,
      rmse: Math.round(rmse * 100) / 100,
      psnrDb,
      ssimApprox,
    });
  }, [canvasA, canvasB, tab, threshold]);

  // Render Photo Mosaic
  useEffect(() => {
    const out = mosaicCanvasRef.current;
    if (!out || !mosaicSource) return;
    const w = mosaicSource.width;
    const h = mosaicSource.height;
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d')!;
    const srcData = mosaicSource.getContext('2d')!.getImageData(0, 0, w, h);
    const pix = pixelateRegion(srcData, { x: 0, y: 0, width: w, height: h }, blockSize);

    if (mosaicGrayscale) {
      for (let i = 0; i < pix.data.length; i += 4) {
        const g = Math.round(0.299 * pix.data[i] + 0.587 * pix.data[i + 1] + 0.114 * pix.data[i + 2]);
        pix.data[i] = g;
        pix.data[i + 1] = g;
        pix.data[i + 2] = g;
      }
    }
    ctx.putImageData(pix, 0, 0);

    if (mosaicGrid) {
      ctx.strokeStyle = 'rgba(0,0,0,0.22)';
      ctx.lineWidth = 1;
      for (let x = blockSize; x < w; x += blockSize) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = blockSize; y < h; y += blockSize) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
    }
  }, [blockSize, mosaicGrayscale, mosaicGrid, mosaicSource, tab]);

  // Render Seamless 3×3 Tile Tester
  useEffect(() => {
    const out = seamlessCanvasRef.current;
    if (!out || !texSource) return;
    const tw = Math.min(256, texSource.width);
    const th = Math.min(256, texSource.height);

    const tile = document.createElement('canvas');
    tile.width = tw;
    tile.height = th;
    const tCtx = tile.getContext('2d')!;
    tCtx.drawImage(texSource, 0, 0, tw, th);
    const origData = tCtx.getImageData(0, 0, tw, th);
    setSeamScoreBefore(computeEdgeSeamScore(origData));

    // Apply offset wrap shift
    const shiftX = Math.round((offsetX / 100) * tw) % tw;
    const shiftY = Math.round((offsetY / 100) * th) % th;
    const shifted = document.createElement('canvas');
    shifted.width = tw;
    shifted.height = th;
    const sCtx = shifted.getContext('2d')!;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        sCtx.drawImage(tile, dx * tw + shiftX, dy * th + shiftY);
      }
    }

    if (blendSeamless) {
      // Cosine crossfade blend between original & shifted center
      const a = origData.data;
      const bData = sCtx.getImageData(0, 0, tw, th);
      const b = bData.data;
      const res = new ImageData(tw, th);
      for (let y = 0; y < th; y++) {
        const wy = Math.sin((y / (th - 1)) * Math.PI);
        for (let x = 0; x < tw; x++) {
          const wx = Math.sin((x / (tw - 1)) * Math.PI);
          const w = Math.pow(wx * wy, 0.7);
          const i = (y * tw + x) * 4;
          res.data[i] = Math.round(b[i] * (1 - w) + a[i] * w);
          res.data[i + 1] = Math.round(b[i + 1] * (1 - w) + a[i + 1] * w);
          res.data[i + 2] = Math.round(b[i + 2] * (1 - w) + a[i + 2] * w);
          res.data[i + 3] = 255;
        }
      }
      sCtx.putImageData(res, 0, 0);
    }

    const finalData = sCtx.getImageData(0, 0, tw, th);
    setSeamScoreAfter(computeEdgeSeamScore(finalData));
    seamlessTileRef.current = shifted;

    // Draw 3×3 tiled preview
    out.width = tw * 3;
    out.height = th * 3;
    const oCtx = out.getContext('2d')!;
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        oCtx.drawImage(shifted, c * tw, r * th);
      }
    }
    oCtx.strokeStyle = 'rgba(255,255,255,0.28)';
    oCtx.setLineDash([6, 6]);
    oCtx.lineWidth = 1;
    oCtx.strokeRect(tw, th, tw, th);
    oCtx.setLineDash([]);
  }, [blendSeamless, offsetX, offsetY, tab, texSource]);

  return (
    <ToolShell
      title="Image Pixel Diff, Mosaic & Seamless Tester"
      description="Compare two images with PSNR/SSIM & diff heatmaps, pixelate photos into mosaics, or verify seamless 3×3 texture tiling."
      badge="Images #42"
      worksOfflineInstant
      onLoadSample={() => void loadDemoForAll()}
      sampleLabel="Load Demo Pair"
    >
      <Tabs<ToolTab>
        tabs={[
          { id: 'diff', label: 'Pixel Diff (A/B)' },
          { id: 'mosaic', label: 'Photo Mosaic / Pixelate' },
          { id: 'seamless', label: 'Seamless 3×3 Tester' },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'diff' && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <DropZone
              accept="image/*"
              onFiles={(f) => void handleLoadImage(f, 'A')}
              title={canvasA ? 'Replace Image A (Baseline)' : 'Drop Image A (Baseline)'}
              subtitle="PNG, JPG, WebP"
              compact
            />
            <DropZone
              accept="image/*"
              onFiles={(f) => void handleLoadImage(f, 'B')}
              title={canvasB ? 'Replace Image B (Candidate)' : 'Drop Image B (Candidate)'}
              subtitle="PNG, JPG, WebP"
              compact
            />
          </div>

          {metrics && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCard label="Changed Pixels" value={`${metrics.changedPct}%`} hint={`${metrics.changedPixels.toLocaleString()} px`} />
              <StatCard label="PSNR" value={`${metrics.psnrDb} dB`} hint={metrics.psnrDb > 35 ? 'Near identical' : 'Visible diff'} />
              <StatCard label="Approx. SSIM" value={metrics.ssimApprox} hint="1.0 = exact match" />
              <StatCard label="Mean Delta" value={metrics.meanDelta} hint={`RMSE: ${metrics.rmse}`} />
            </div>
          )}

          {canvasA && canvasB && urlA && urlB && (
            <div className="grid gap-4 lg:grid-cols-2">
              <SectionCard title="A / B Wipe Compare" subtitle="Drag handle to compare Image A vs Image B">
                <BeforeAfterSlider beforeSrc={urlA} afterSrc={urlB} beforeLabel="Image A" afterLabel="Image B" />
              </SectionCard>
              <SectionCard
                title="Pixel Diff Heatmap"
                subtitle={`Threshold: >${threshold} channel delta`}
                actions={
                  <div className="flex gap-2">
                    <ActionButton
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        metrics &&
                        downloadText(JSON.stringify(metrics, null, 2), 'pixel-diff-report.json', 'application/json')
                      }
                      icon={<FileJson className="h-3.5 w-3.5" />}
                    >
                      JSON
                    </ActionButton>
                    <ActionButton
                      size="sm"
                      onClick={async () => {
                        if (!diffCanvasRef.current) return;
                        downloadBlob(await canvasToBlob(diffCanvasRef.current, 'image/png', 1), 'pixel-diff-heatmap.png');
                      }}
                      icon={<Download className="h-3.5 w-3.5" />}
                    >
                      PNG
                    </ActionButton>
                  </div>
                }
              >
                <div className="mb-3">
                  <SliderField label="Sensitivity Threshold" value={threshold} min={0} max={64} onChange={setThreshold} />
                </div>
                <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-black">
                  <canvas ref={diffCanvasRef} className="block max-h-[420px] w-full object-contain" />
                </div>
              </SectionCard>
            </div>
          )}
        </div>
      )}

      {tab === 'mosaic' && (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="lg:col-span-4 space-y-4">
            <SectionCard title="Mosaic Controls">
              <DropZone
                accept="image/*"
                onFiles={(f) => void handleLoadImage(f, 'mosaic')}
                title={mosaicSource ? 'Replace Image' : 'Drop Image to Pixelate'}
                subtitle="Processed locally"
                compact
              />
              <div className="mt-4 space-y-3 text-xs">
                <SliderField label="Block Size" value={blockSize} min={4} max={48} step={2} unit="px" onChange={setBlockSize} />
                <label className="flex items-center gap-2 cursor-pointer text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={mosaicGrayscale}
                    onChange={(e) => setMosaicGrayscale(e.target.checked)}
                    className="accent-neutral-900 dark:accent-neutral-100"
                  />
                  Monochrome Halftone
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={mosaicGrid}
                    onChange={(e) => setMosaicGrid(e.target.checked)}
                    className="accent-neutral-900 dark:accent-neutral-100"
                  />
                  Show Cell Grid Lines
                </label>
                <ActionButton
                  className="w-full"
                  disabled={!mosaicSource}
                  onClick={async () => {
                    if (!mosaicCanvasRef.current) return;
                    downloadBlob(await canvasToBlob(mosaicCanvasRef.current, 'image/png', 1), 'photo-mosaic.png');
                  }}
                  icon={<Download className="h-4 w-4" />}
                >
                  Download Mosaic PNG
                </ActionButton>
              </div>
            </SectionCard>
          </div>
          <div className="lg:col-span-8">
            <SectionCard title="Mosaic Preview">
              {mosaicSource ? (
                <div className="flex items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2">
                  <canvas ref={mosaicCanvasRef} className="max-h-[480px] max-w-full rounded object-contain" />
                </div>
              ) : (
                <p className="py-12 text-center text-sm text-[var(--text-muted)]">
                  Drop an image or click <strong>Load Demo Pair</strong> above.
                </p>
              )}
            </SectionCard>
          </div>
        </div>
      )}

      {tab === 'seamless' && (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="lg:col-span-4 space-y-4">
            <SectionCard title="Seamless Tile Controls">
              <DropZone
                accept="image/*"
                onFiles={(f) => void handleLoadImage(f, 'seamless')}
                title={texSource ? 'Replace Texture' : 'Drop Texture Image'}
                subtitle="Rendered as a 3×3 tiled grid"
                compact
              />
              <div className="mt-4 space-y-3 text-xs">
                <SliderField label="Offset X Shift" value={offsetX} min={0} max={100} unit="%" onChange={setOffsetX} />
                <SliderField label="Offset Y Shift" value={offsetY} min={0} max={100} unit="%" onChange={setOffsetY} />
                <label className="flex items-center gap-2 cursor-pointer text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={blendSeamless}
                    onChange={(e) => setBlendSeamless(e.target.checked)}
                    className="accent-neutral-900 dark:accent-neutral-100"
                  />
                  Apply Cosine Seamless Blend
                </label>
                {texSource && (
                  <div className="grid grid-cols-2 gap-2">
                    <StatCard label="Raw Seam" value={seamScoreBefore} hint="Edge delta" />
                    <StatCard label="Active Seam" value={seamScoreAfter} hint="Lower is better" />
                  </div>
                )}
                <div className="flex flex-col gap-2">
                  <ActionButton
                    disabled={!texSource}
                    onClick={async () => {
                      if (!seamlessTileRef.current) return;
                      downloadBlob(await canvasToBlob(seamlessTileRef.current, 'image/png', 1), 'seamless-tile.png');
                    }}
                    icon={<Download className="h-4 w-4" />}
                  >
                    Download Single Tile PNG
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    disabled={!texSource}
                    onClick={async () => {
                      if (!seamlessCanvasRef.current) return;
                      downloadBlob(await canvasToBlob(seamlessCanvasRef.current, 'image/png', 1), 'seamless-3x3.png');
                    }}
                    icon={<Download className="h-4 w-4" />}
                  >
                    Download 3×3 Sheet PNG
                  </ActionButton>
                </div>
              </div>
            </SectionCard>
          </div>
          <div className="lg:col-span-8">
            <SectionCard title="3×3 Tile Preview" subtitle="Dashed border highlights the center tile">
              {texSource ? (
                <div className="flex items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2">
                  <canvas ref={seamlessCanvasRef} className="max-h-[520px] max-w-full rounded object-contain" />
                </div>
              ) : (
                <p className="py-12 text-center text-sm text-[var(--text-muted)]">
                  Drop a texture or click <strong>Load Demo Pair</strong> above.
                </p>
              )}
            </SectionCard>
          </div>
        </div>
      )}
    </ToolShell>
  );
}
