import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileArchive,
  FlipHorizontal,
  FlipVertical,
  RotateCw,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  DropZone,
  ProgressBar,
  SectionCard,
  SliderField,
  StatCard,
  ToolShell,
  canvasToBlob,
  compressImageToTargetKB,
  createZip,
  downloadBlob,
  fileToImage,
  formatBytes,
  useToast,
} from '../../../core';
import { encodeBmp, encodeIcoFromPngs, hexToRgbTuple } from './binaryFormats';

type OutputFormat = 'image/webp' | 'image/jpeg' | 'image/png' | 'image/bmp' | 'image/x-icon';
type ResizeMode = 'original' | 'maxWidth' | 'exact' | 'percent';

interface SourceImageItem {
  id: string;
  name: string;
  originalSize: number;
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
  previewUrl: string;
}

interface ConvertedItem {
  sourceId: string;
  name: string;
  outputName: string;
  originalSize: number;
  convertedSize: number;
  width: number;
  height: number;
  blob: Blob;
  url: string;
}

const FORMAT_EXT: Record<OutputFormat, string> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
};

function makeDemoGraphic(title: string, subtitle: string, w: number, h: number, dark: boolean): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = dark ? '#0a0a0a' : '#f4f4f5';
  ctx.fillRect(0, 0, w, h);

  // Clean Swiss grid background lines
  ctx.strokeStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
  ctx.lineWidth = 1;
  const step = Math.round(Math.min(w, h) / 8);
  for (let x = step; x < w; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = step; y < h; y += step) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Minimal geometric composition
  ctx.fillStyle = dark ? '#fafafa' : '#0a0a0a';
  ctx.beginPath();
  ctx.arc(w * 0.72, h * 0.45, Math.min(w, h) * 0.24, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = dark ? '#27272a' : '#d4d4d8';
  ctx.fillRect(w * 0.1, h * 0.62, w * 0.42, h * 0.18);

  ctx.fillStyle = dark ? '#fafafa' : '#0a0a0a';
  ctx.font = `700 ${Math.round(w * 0.055)}px Inter, system-ui, sans-serif`;
  ctx.fillText(title, w * 0.08, h * 0.34);

  ctx.fillStyle = dark ? '#a1a1aa' : '#525252';
  ctx.font = `500 ${Math.round(w * 0.025)}px Inter, system-ui, sans-serif`;
  ctx.fillText(subtitle, w * 0.08, h * 0.42);
  return c;
}

export default function ImageConverterSuiteTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);

  const [items, setItems] = useState<SourceImageItem[]>([]);
  const [results, setResults] = useState<ConvertedItem[]>([]);

  // Options
  const [format, setFormat] = useState<OutputFormat>('image/webp');
  const [quality, setQuality] = useState<number>(82);
  const [useTargetKB, setUseTargetKB] = useState<boolean>(false);
  const [targetKB, setTargetKB] = useState<number>(120);
  const [resizeMode, setResizeMode] = useState<ResizeMode>('original');
  const [maxWidth, setMaxWidth] = useState<number>(1200);
  const [exactW, setExactW] = useState<number>(800);
  const [exactH, setExactH] = useState<number>(600);
  const [scalePct, setScalePct] = useState<number>(75);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [flipH, setFlipH] = useState<boolean>(false);
  const [flipV, setFlipV] = useState<boolean>(false);
  const [bgFill, setBgFill] = useState<string>('#FFFFFF');

  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    return () => {
      registryRef.current?.disposeAll();
    };
  }, []);

  const clearResults = useCallback(() => {
    setResults((prev) => {
      prev.forEach((r) => registryRef.current?.revokeObjectURL(r.url));
      return [];
    });
  }, []);

  const clearAll = useCallback(() => {
    clearResults();
    setItems((prev) => {
      prev.forEach((it) => registryRef.current?.revokeObjectURL(it.previewUrl));
      return [];
    });
  }, [clearResults]);

  const handleLoadDemo = useCallback(async () => {
    clearAll();
    const specs: [string, string, number, number, boolean][] = [
      ['editorial-01.png', 'Monochrome Hero Grid', 1200, 800, true],
      ['product-card.png', 'Minimal Spec Sheet', 1000, 1000, false],
      ['poster-frame.png', 'Exhibition Print A4', 900, 1200, true],
      ['banner-wide.png', 'Documentation Cover', 1400, 600, false],
    ];
    const next: SourceImageItem[] = [];
    for (let i = 0; i < specs.length; i++) {
      const [name, sub, w, h, dark] = specs[i];
      const canvas = makeDemoGraphic(`0${i + 1} / ${name.split('.')[0].toUpperCase()}`, sub, w, h, dark);
      const blob = await canvasToBlob(canvas, 'image/png', 1);
      const previewUrl = registryRef.current!.createObjectURL(blob);
      next.push({
        id: `demo-${i}-${Date.now()}`,
        name,
        originalSize: blob.size,
        width: w,
        height: h,
        canvas,
        previewUrl,
      });
    }
    setItems(next);
    toast('Demo batch loaded', { description: '4 high-res sample images ready for batch conversion.', kind: 'success' });
  }, [clearAll, toast]);

  const handleFiles = useCallback(
    async (files: File[]) => {
      const valid = files.filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif|svg|ico)$/i.test(f.name));
      if (valid.length === 0) {
        toast('No image files detected', { kind: 'warning' });
        return;
      }
      clearResults();
      const loaded: SourceImageItem[] = [];
      for (const file of valid) {
        try {
          const img = await fileToImage(file);
          const c = document.createElement('canvas');
          c.width = Math.max(1, img.naturalWidth);
          c.height = Math.max(1, img.naturalHeight);
          c.getContext('2d')!.drawImage(img, 0, 0);
          const previewUrl = registryRef.current!.createObjectURL(file);
          loaded.push({
            id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            originalSize: file.size,
            width: c.width,
            height: c.height,
            canvas: c,
            previewUrl,
          });
        } catch {
          toast(`Skipped ${file.name}`, { description: 'Could not decode image file.', kind: 'warning' });
        }
      }
      setItems((prev) => [...prev, ...loaded]);
      if (loaded.length > 0) {
        toast(`Added ${loaded.length} image${loaded.length === 1 ? '' : 's'}`, { kind: 'success' });
      }
    },
    [clearResults, toast]
  );

  const transformCanvas = useCallback(
    (src: HTMLCanvasElement): HTMLCanvasElement => {
      const swapped = rotation === 90 || rotation === 270;
      const baseW = swapped ? src.height : src.width;
      const baseH = swapped ? src.width : src.height;

      let outW = baseW;
      let outH = baseH;
      if (resizeMode === 'maxWidth' && baseW > maxWidth) {
        const s = maxWidth / baseW;
        outW = Math.max(1, Math.round(baseW * s));
        outH = Math.max(1, Math.round(baseH * s));
      } else if (resizeMode === 'exact') {
        outW = Math.max(1, exactW);
        outH = Math.max(1, exactH);
      } else if (resizeMode === 'percent') {
        const s = Math.max(0.05, scalePct / 100);
        outW = Math.max(1, Math.round(baseW * s));
        outH = Math.max(1, Math.round(baseH * s));
      }

      if (format === 'image/x-icon') {
        const side = Math.min(256, Math.max(16, Math.min(outW, outH)));
        outW = side;
        outH = side;
      }

      const out = document.createElement('canvas');
      out.width = outW;
      out.height = outH;
      const ctx = out.getContext('2d')!;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';

      if (format === 'image/jpeg' || format === 'image/bmp') {
        ctx.fillStyle = bgFill;
        ctx.fillRect(0, 0, outW, outH);
      }

      ctx.save();
      ctx.translate(outW / 2, outH / 2);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
      const drawW = swapped ? outH : outW;
      const drawH = swapped ? outW : outH;
      ctx.drawImage(src, -drawW / 2, -drawH / 2, drawW, drawH);
      ctx.restore();
      return out;
    },
    [bgFill, exactH, exactW, flipH, flipV, format, maxWidth, resizeMode, rotation, scalePct]
  );

  const handleConvertBatch = useCallback(async () => {
    if (items.length === 0) return;
    clearResults();
    setIsProcessing(true);
    setProgress(0);

    try {
      const next: ConvertedItem[] = [];
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const work = transformCanvas(item.canvas);
        let blob: Blob;
        let finalW = work.width;
        let finalH = work.height;

        if (format === 'image/bmp') {
          const imgData = work.getContext('2d')!.getImageData(0, 0, work.width, work.height);
          blob = encodeBmp(imgData, hexToRgbTuple(bgFill));
        } else if (format === 'image/x-icon') {
          const pngBlob = await canvasToBlob(work, 'image/png', 1);
          const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
          blob = encodeIcoFromPngs([{ size: work.width, pngBytes }]);
        } else if (useTargetKB && (format === 'image/jpeg' || format === 'image/webp')) {
          const compressed = await compressImageToTargetKB(work, targetKB, format);
          blob = compressed.blob;
          finalW = compressed.width;
          finalH = compressed.height;
        } else {
          blob = await canvasToBlob(work, format, quality / 100);
        }

        const base = item.name.replace(/\.[^.]+$/, '');
        const outputName = `${base}.${FORMAT_EXT[format]}`;
        const url = registryRef.current!.createObjectURL(blob);
        next.push({
          sourceId: item.id,
          name: item.name,
          outputName,
          originalSize: item.originalSize,
          convertedSize: blob.size,
          width: finalW,
          height: finalH,
          blob,
          url,
        });
        setProgress(Math.round(((i + 1) / items.length) * 100));
      }
      setResults(next);
      toast(`Converted ${next.length} image${next.length === 1 ? '' : 's'}`, {
        description: `Metadata stripped cleanly via Canvas re-encode (${FORMAT_EXT[format].toUpperCase()}).`,
        kind: 'success',
      });
    } catch (err) {
      toast('Conversion failed', { description: err instanceof Error ? err.message : 'Error', kind: 'error' });
    } finally {
      setIsProcessing(false);
    }
  }, [bgFill, clearResults, format, items, quality, targetKB, toast, transformCanvas, useTargetKB]);

  const downloadZip = async () => {
    if (results.length === 0) return;
    const zip = await createZip(results.map((r) => ({ name: r.outputName, content: r.blob })));
    downloadBlob(zip, `wobblekit-converted-${results.length}.zip`);
    toast('ZIP exported', { description: `${results.length} files (${formatBytes(zip.size)}).`, kind: 'success' });
  };

  const totals = useMemo(() => {
    const orig = results.reduce((s, r) => s + r.originalSize, 0);
    const conv = results.reduce((s, r) => s + r.convertedSize, 0);
    const savingsPct = orig > 0 ? Math.round(((orig - conv) / orig) * 100) : 0;
    return { orig, conv, savingsPct };
  }, [results]);

  return (
    <ToolShell
      title="Batch Image Converter & Compressor"
      description="Convert PNG, JPEG, WebP, BMP, and ICO locally in browser RAM with exact target-KB compression, batch resizing, rotation, and EXIF stripping."
      badge="Images #39"
      worksOfflineInstant
      onLoadSample={() => void handleLoadDemo()}
      sampleLabel="Load Demo Batch"
      actions={
        items.length > 0 && (
          <ActionButton variant="ghost" size="sm" onClick={clearAll} icon={<Trash2 className="h-3.5 w-3.5" />}>
            Clear All
          </ActionButton>
        )
      }
    >
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-4">
          <SectionCard
            title={`Source Images (${items.length})`}
            subtitle="All images are re-encoded via offscreen Canvas — EXIF/GPS metadata is automatically stripped"
          >
            <DropZone
              accept="image/*,.png,.jpg,.jpeg,.webp,.bmp,.gif,.svg,.ico"
              multiple
              onFiles={(f) => void handleFiles(f)}
              title="Drop one or more images to convert"
              subtitle="PNG, JPEG, WebP, BMP, GIF, SVG, ICO — processed locally"
              compact={items.length > 0}
            />
            {items.length > 0 && (
              <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                {items.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 text-xs"
                  >
                    <img
                      src={item.previewUrl}
                      alt={item.name}
                      className="h-12 w-12 shrink-0 rounded border border-[var(--border-subtle)] object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-[var(--text-primary)]">{item.name}</div>
                      <div className="tabular-nums text-[var(--text-muted)]">
                        {item.width}×{item.height} • {formatBytes(item.originalSize)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        registryRef.current?.revokeObjectURL(item.previewUrl);
                        setItems((prev) => prev.filter((p) => p.id !== item.id));
                      }}
                      className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      aria-label={`Remove ${item.name}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </div>

        <div className="lg:col-span-5 space-y-4">
          <SectionCard title="Conversion Settings" subtitle="Configure format, target size, resize & transforms">
            <div className="space-y-4 text-xs">
              <div className="space-y-1.5">
                <div className="font-medium text-[var(--text-secondary)]">Output Format</div>
                <div className="grid grid-cols-5 gap-1.5">
                  {(
                    [
                      ['image/webp', 'WebP'],
                      ['image/jpeg', 'JPEG'],
                      ['image/png', 'PNG'],
                      ['image/bmp', 'BMP'],
                      ['image/x-icon', 'ICO'],
                    ] as [OutputFormat, string][]
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setFormat(val)}
                      className={`rounded-lg border px-2 py-2 font-medium transition-colors cursor-pointer ${
                        format === val
                          ? 'border-[var(--border-strong)] bg-[var(--text-primary)] text-[var(--bg-surface)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {(format === 'image/webp' || format === 'image/jpeg') && (
                <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="font-medium text-[var(--text-primary)]">Exact Target KB Mode</span>
                    <input
                      type="checkbox"
                      checked={useTargetKB}
                      onChange={(e) => setUseTargetKB(e.target.checked)}
                      className="accent-neutral-900 dark:accent-neutral-100"
                    />
                  </label>
                  {useTargetKB ? (
                    <SliderField label="Target Max Size" value={targetKB} min={10} max={1000} step={10} unit=" KB" onChange={setTargetKB} />
                  ) : (
                    <SliderField label="Compression Quality" value={quality} min={10} max={100} unit="%" onChange={setQuality} />
                  )}
                </div>
              )}

              {(format === 'image/jpeg' || format === 'image/bmp') && (
                <label className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2">
                  <span className="text-[var(--text-secondary)]">Transparency Fill</span>
                  <input type="color" value={bgFill} onChange={(e) => setBgFill(e.target.value)} className="h-5 w-8 cursor-pointer bg-transparent" />
                </label>
              )}

              <div className="space-y-2">
                <div className="font-medium text-[var(--text-secondary)]">Resize</div>
                <select
                  value={resizeMode}
                  onChange={(e) => setResizeMode(e.target.value as ResizeMode)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
                >
                  <option value="original">Keep Original Dimensions</option>
                  <option value="maxWidth">Fit Within Max Width (px)</option>
                  <option value="exact">Exact Width × Height (px)</option>
                  <option value="percent">Scale by Percentage (%)</option>
                </select>
                {resizeMode === 'maxWidth' && (
                  <SliderField label="Max Width" value={maxWidth} min={128} max={3840} step={32} unit="px" onChange={setMaxWidth} />
                )}
                {resizeMode === 'percent' && (
                  <SliderField label="Scale" value={scalePct} min={10} max={200} step={5} unit="%" onChange={setScalePct} />
                )}
                {resizeMode === 'exact' && (
                  <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="text-[var(--text-muted)]">Width (px)</span>
                      <input
                        type="number"
                        min={16}
                        max={4096}
                        value={exactW}
                        onChange={(e) => setExactW(Number(e.target.value))}
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 tabular-nums"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[var(--text-muted)]">Height (px)</span>
                      <input
                        type="number"
                        min={16}
                        max={4096}
                        value={exactH}
                        onChange={(e) => setExactH(Number(e.target.value))}
                        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 tabular-nums"
                      />
                    </label>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => setRotation((r) => ((r + 90) % 360) as 0 | 90 | 180 | 270)}
                  icon={<RotateCw className="h-3.5 w-3.5" />}
                >
                  Rotate {rotation}°
                </ActionButton>
                <ActionButton
                  variant={flipH ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => setFlipH((v) => !v)}
                  icon={<FlipHorizontal className="h-3.5 w-3.5" />}
                >
                  Flip H
                </ActionButton>
                <ActionButton
                  variant={flipV ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => setFlipV((v) => !v)}
                  icon={<FlipVertical className="h-3.5 w-3.5" />}
                >
                  Flip V
                </ActionButton>
              </div>

              <ActionButton
                className="w-full"
                disabled={items.length === 0}
                loading={isProcessing}
                onClick={() => void handleConvertBatch()}
                icon={<Zap className="h-4 w-4" />}
              >
                Convert {items.length > 0 ? `${items.length} Image${items.length === 1 ? '' : 's'}` : 'Batch'}
              </ActionButton>
              {isProcessing && <ProgressBar value={progress} label="Encoding images locally…" />}
            </div>
          </SectionCard>
        </div>
      </div>

      {results.length > 0 && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Files Converted" value={results.length} />
            <StatCard label="Original Total" value={formatBytes(totals.orig)} />
            <StatCard label="Output Total" value={formatBytes(totals.conv)} />
            <StatCard
              label="Space Saved"
              value={`${totals.savingsPct >= 0 ? '-' : '+'}${Math.abs(totals.savingsPct)}%`}
              hint={totals.savingsPct >= 0 ? 'Smaller than input' : 'Format overhead'}
            />
          </div>

          <SectionCard
            title="Converted Output"
            subtitle="Metadata stripped cleanly — download individual files or the entire ZIP"
            actions={
              <ActionButton size="sm" onClick={() => void downloadZip()} icon={<FileArchive className="h-3.5 w-3.5" />}>
                Download ZIP ({results.length})
              </ActionButton>
            }
          >
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {results.map((r) => {
                const deltaPct = r.originalSize > 0 ? Math.round(((r.originalSize - r.convertedSize) / r.originalSize) * 100) : 0;
                return (
                  <div
                    key={r.sourceId}
                    className="flex flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                  >
                    <div className="flex h-36 items-center justify-center bg-[var(--bg-surface)] p-2">
                      <img src={r.url} alt={r.outputName} className="max-h-full max-w-full rounded object-contain" />
                    </div>
                    <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-3 py-2 text-xs">
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[var(--text-primary)]">{r.outputName}</div>
                        <div className="tabular-nums text-[var(--text-muted)]">
                          {r.width}×{r.height} • {formatBytes(r.convertedSize)} ({deltaPct >= 0 ? `-${deltaPct}%` : `+${Math.abs(deltaPct)}%`})
                        </div>
                      </div>
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        onClick={() => downloadBlob(r.blob, r.outputName)}
                        icon={<Download className="h-3.5 w-3.5" />}
                      >
                        Save
                      </ActionButton>
                    </div>
                  </div>
                );
              })}
            </div>
          </SectionCard>
        </>
      )}
    </ToolShell>
  );
}
