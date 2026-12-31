import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Crop,
  Download,
  RefreshCw,
  TriangleAlert,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  DropZone,
  SectionCard,
  StatCard,
  ToolShell,
  canvasToBlob,
  compressImageToTargetKB,
  createZip,
  downloadBlob,
  fileToImage,
  useToast,
} from '../../../core';

type FitMode = 'cover' | 'contain' | 'smart-pad';

interface OutputPreset {
  id: string;
  label: string;
  group: 'Social Posts' | 'Emotes & Stickers';
  width: number;
  height: number;
  preserveAspectMax?: number;
  format: 'image/jpeg' | 'image/png' | 'image/webp';
  ext: 'jpg' | 'png' | 'webp';
  targetKB?: number;
  note: string;
  transparentDefault?: boolean;
}

const PRESETS: OutputPreset[] = [
  {
    id: 'ig-square',
    label: 'IG Square',
    group: 'Social Posts',
    width: 1080,
    height: 1080,
    format: 'image/jpeg',
    ext: 'jpg',
    note: '1:1 Feed post',
  },
  {
    id: 'ig-portrait',
    label: 'IG Portrait',
    group: 'Social Posts',
    width: 1080,
    height: 1350,
    format: 'image/jpeg',
    ext: 'jpg',
    note: '4:5 Feed post',
  },
  {
    id: 'ig-story',
    label: 'IG Story / Reels',
    group: 'Social Posts',
    width: 1080,
    height: 1920,
    format: 'image/jpeg',
    ext: 'jpg',
    note: '9:16 Vertical',
  },
  {
    id: 'x-post',
    label: 'X Post',
    group: 'Social Posts',
    width: 1600,
    height: 900,
    format: 'image/jpeg',
    ext: 'jpg',
    note: '16:9 Landscape',
  },
  {
    id: 'linkedin-post',
    label: 'LinkedIn Post',
    group: 'Social Posts',
    width: 1200,
    height: 627,
    format: 'image/jpeg',
    ext: 'jpg',
    note: '1.91:1 Link / feed',
  },
  {
    id: 'discord-emote',
    label: 'Discord Emote',
    group: 'Emotes & Stickers',
    width: 128,
    height: 128,
    format: 'image/png',
    ext: 'png',
    targetKB: 256,
    note: '128×128, < 256 KB',
    transparentDefault: true,
  },
  {
    id: 'whatsapp-sticker',
    label: 'WhatsApp Sticker',
    group: 'Emotes & Stickers',
    width: 512,
    height: 512,
    format: 'image/webp',
    ext: 'webp',
    targetKB: 100,
    note: '512×512 WebP, < 100 KB',
    transparentDefault: true,
  },
  {
    id: 'telegram-sticker',
    label: 'Telegram Sticker',
    group: 'Emotes & Stickers',
    width: 512,
    height: 512,
    preserveAspectMax: 512,
    format: 'image/png',
    ext: 'png',
    targetKB: 512,
    note: '512px max PNG, < 512 KB',
    transparentDefault: true,
  },
];

interface GeneratedItem {
  preset: OutputPreset;
  url: string;
  blob: Blob;
  filename: string;
  width: number;
  height: number;
  sizeKB: number;
  actualMime: string;
  qualityNote: string;
  passTarget: boolean | null;
}

function generateDemoStickerEmblem(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const ctx = c.getContext('2d')!;

  // Clean transparent background around bold monochrome studio badge
  ctx.clearRect(0, 0, 1024, 1024);

  // Outer sticker ring
  ctx.beginPath();
  ctx.arc(512, 512, 430, 0, Math.PI * 2);
  ctx.fillStyle = '#0a0a0a';
  ctx.fill();
  ctx.lineWidth = 28;
  ctx.strokeStyle = '#fafafa';
  ctx.stroke();

  // Inner concentric stroke
  ctx.beginPath();
  ctx.arc(512, 512, 360, 0, Math.PI * 2);
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.stroke();

  // Geometric emblem mark
  ctx.fillStyle = '#fafafa';
  ctx.beginPath();
  ctx.moveTo(512, 230);
  ctx.lineTo(740, 620);
  ctx.lineTo(284, 620);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#0a0a0a';
  ctx.beginPath();
  ctx.arc(512, 495, 76, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#fafafa';
  ctx.font = '800 72px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('WKIT', 512, 720);

  return c;
}

function drawResizedCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  srcW: number,
  srcH: number,
  outW: number,
  outH: number,
  fitMode: FitMode,
  bgColor: string,
  allowTransparent: boolean
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = outW;
  c.height = outH;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (fitMode === 'cover') {
    if (!allowTransparent) {
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, outW, outH);
    }
    const scale = Math.max(outW / srcW, outH / srcH);
    const sw = outW / scale;
    const sh = outH / scale;
    ctx.drawImage(source, (srcW - sw) / 2, (srcH - sh) / 2, sw, sh, 0, 0, outW, outH);
  } else if (fitMode === 'contain') {
    if (!allowTransparent) {
      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, outW, outH);
    }
    const scale = Math.min(outW / srcW, outH / srcH);
    const rw = srcW * scale;
    const rh = srcH * scale;
    ctx.drawImage(source, (outW - rw) / 2, (outH - rh) / 2, rw, rh);
  } else {
    // smart-pad: soft blurred cover fill for opaque targets, clean centered matte for transparent stickers
    if (!allowTransparent) {
      ctx.save();
      ctx.filter = `blur(${Math.max(12, Math.round(Math.min(outW, outH) * 0.035))}px)`;
      const coverScale = Math.max(outW / srcW, outH / srcH) * 1.1;
      const cw = srcW * coverScale;
      const ch = srcH * coverScale;
      ctx.drawImage(source, (outW - cw) / 2, (outH - ch) / 2, cw, ch);
      ctx.restore();
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(0, 0, outW, outH);
    }
    const padRatio = allowTransparent ? 0.92 : 0.94;
    const scale = Math.min((outW * padRatio) / srcW, (outH * padRatio) / srcH);
    const rw = srcW * scale;
    const rh = srcH * scale;
    ctx.drawImage(source, (outW - rw) / 2, (outH - rh) / 2, rw, rh);
  }

  return c;
}

/**
 * Lightly quantize RGB channels on a PNG canvas so Telegram 512px PNG stickers
 * can compress strictly under 512 KB while preserving clean transparency.
 */
async function compressPngUnderKB(
  sourceCanvas: HTMLCanvasElement,
  targetKB: number
): Promise<{ blob: Blob; qualityNote: string }> {
  const targetBytes = targetKB * 1024;
  let blob = await canvasToBlob(sourceCanvas, 'image/png', 1);
  if (blob.size <= targetBytes) {
    return { blob, qualityNote: 'Lossless PNG' };
  }

  const levelsList = [64, 32, 24, 16, 12];
  for (const levels of levelsList) {
    const work = document.createElement('canvas');
    work.width = sourceCanvas.width;
    work.height = sourceCanvas.height;
    const ctx = work.getContext('2d')!;
    ctx.drawImage(sourceCanvas, 0, 0);
    const img = ctx.getImageData(0, 0, work.width, work.height);
    const data = img.data;
    const step = 255 / (levels - 1);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] === 0) continue;
      data[i] = Math.round(Math.round(data[i] / step) * step);
      data[i + 1] = Math.round(Math.round(data[i + 1] / step) * step);
      data[i + 2] = Math.round(Math.round(data[i + 2] / step) * step);
    }
    ctx.putImageData(img, 0, 0);
    blob = await canvasToBlob(work, 'image/png', 1);
    if (blob.size <= targetBytes) {
      return { blob, qualityNote: `PNG quantized (${levels} lv)` };
    }
  }

  return { blob, qualityNote: 'PNG min size' };
}

export default function SocialResizerStickers() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  if (!registryRef.current) registryRef.current = new DisposableRegistry();

  const [sourceEl, setSourceEl] = useState<HTMLImageElement | HTMLCanvasElement | null>(null);
  const [sourceDims, setSourceDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [sourceName, setSourceName] = useState('demo-studio-emblem.png');

  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(PRESETS.map((p) => [p.id, true]))
  );
  const [fitMode, setFitMode] = useState<FitMode>('smart-pad');
  const [bgColor, setBgColor] = useState('#ffffff');
  const [transparentStickers, setTransparentStickers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<GeneratedItem[]>([]);

  useEffect(() => {
    const demo = generateDemoStickerEmblem();
    setSourceEl(demo);
    setSourceDims({ w: demo.width, h: demo.height });
    const reg = registryRef.current!;
    return () => reg.disposeAll();
  }, []);

  const selectedPresets = useMemo(
    () => PRESETS.filter((p) => selectedIds[p.id]),
    [selectedIds]
  );

  const generateAll = useCallback(async () => {
    if (!sourceEl || !sourceDims.w || !sourceDims.h) return;
    setBusy(true);
    try {
      const reg = registryRef.current!;
      // Revoke previous batch URLs cleanly
      setResults((prev) => {
        for (const item of prev) reg.revokeObjectURL(item.url);
        return [];
      });

      const next: GeneratedItem[] = [];
      for (const preset of selectedPresets) {
        let outW = preset.width;
        let outH = preset.height;
        if (preset.preserveAspectMax) {
          const maxSide = preset.preserveAspectMax;
          if (sourceDims.w >= sourceDims.h) {
            outW = maxSide;
            outH = Math.max(1, Math.round((sourceDims.h / sourceDims.w) * maxSide));
          } else {
            outH = maxSide;
            outW = Math.max(1, Math.round((sourceDims.w / sourceDims.h) * maxSide));
          }
        }

        const allowTrans = Boolean(preset.transparentDefault && transparentStickers);
        const canvas = drawResizedCanvas(
          sourceEl,
          sourceDims.w,
          sourceDims.h,
          outW,
          outH,
          fitMode,
          bgColor,
          allowTrans
        );

        let blob: Blob;
        let qualityNote = '92%';
        let ext = preset.ext;
        let actualMime: string = preset.format;

        if (preset.id === 'whatsapp-sticker') {
          const res = await compressImageToTargetKB(canvas, 98, 'image/webp');
          blob = res.blob;
          actualMime = blob.type || 'image/webp';
          ext = actualMime.includes('webp') ? 'webp' : 'png';
          qualityNote = `q=${Math.round(res.quality * 100)}%`;
        } else if (preset.id === 'discord-emote') {
          const rawPng = await canvasToBlob(canvas, 'image/png', 1);
          if (rawPng.size <= 255 * 1024) {
            blob = rawPng;
            qualityNote = 'Lossless PNG';
          } else {
            const res = await compressImageToTargetKB(canvas, 254, 'image/webp');
            blob = res.blob;
            actualMime = blob.type || 'image/webp';
            ext = 'webp';
            qualityNote = `WebP q=${Math.round(res.quality * 100)}%`;
          }
        } else if (preset.id === 'telegram-sticker') {
          const res = await compressPngUnderKB(canvas, 510);
          blob = res.blob;
          qualityNote = res.qualityNote;
        } else {
          blob = await canvasToBlob(canvas, preset.format, 0.92);
          qualityNote = preset.format === 'image/jpeg' ? 'JPG 92%' : 'PNG';
        }

        const sizeKB = Math.round((blob.size / 1024) * 10) / 10;
        const passTarget = preset.targetKB ? sizeKB <= preset.targetKB : null;
        const url = reg.createObjectURL(blob);
        const filename = `${preset.id}-${outW}x${outH}.${ext}`;

        next.push({
          preset,
          url,
          blob,
          filename,
          width: outW,
          height: outH,
          sizeKB,
          actualMime,
          qualityNote,
          passTarget,
        });
      }

      setResults(next);
    } catch (err) {
      toast('Resize batch failed', { description: (err as Error).message, kind: 'error' });
    } finally {
      setBusy(false);
    }
  }, [bgColor, fitMode, selectedPresets, sourceDims.h, sourceDims.w, sourceEl, toast, transparentStickers]);

  // Auto-generate when source or settings change
  useEffect(() => {
    if (!sourceEl || selectedPresets.length === 0) return;
    const t = window.setTimeout(() => {
      void generateAll();
    }, 100);
    return () => window.clearTimeout(t);
  }, [generateAll, selectedPresets.length, sourceEl]);

  const handleFiles = useCallback(
    async (files: File[]) => {
      const file = files[0];
      if (!file) return;
      try {
        const img = await fileToImage(file);
        setSourceEl(img);
        setSourceDims({ w: img.naturalWidth, h: img.naturalHeight });
        setSourceName(file.name);
        toast('Image loaded', { description: `${img.naturalWidth} × ${img.naturalHeight}px`, kind: 'success' });
      } catch {
        toast('Could not decode image', { kind: 'error' });
      }
    },
    [toast]
  );

  const handleLoadDemo = useCallback(() => {
    const demo = generateDemoStickerEmblem();
    setSourceEl(demo);
    setSourceDims({ w: demo.width, h: demo.height });
    setSourceName('demo-studio-emblem.png');
    setSelectedIds(Object.fromEntries(PRESETS.map((p) => [p.id, true])));
    setFitMode('smart-pad');
    setTransparentStickers(true);
    toast('Demo emblem loaded', { description: '1024 × 1024 transparent PNG badge', kind: 'success' });
  }, [toast]);

  const handleDownloadZip = useCallback(async () => {
    if (results.length === 0) return;
    const zipBlob = await createZip(
      results.map((r) => ({ name: r.filename, content: r.blob }))
    );
    const zipName = `social-resizer-pack-${results.length}-assets.zip`;
    downloadBlob(zipBlob, zipName);
    toast(`Downloaded ${zipName}`, { description: `${results.length} resized assets`, kind: 'success' });
  }, [results, toast]);

  const totalZipKB = useMemo(
    () => Math.round(results.reduce((acc, r) => acc + r.sizeKB, 0) * 10) / 10,
    [results]
  );

  const targetCount = results.filter((r) => r.passTarget !== null).length;
  const passCount = results.filter((r) => r.passTarget === true).length;

  return (
    <ToolShell
      title="Social Resizer Pack, Discord Emotes & Stickers"
      description="Drop one image to batch-generate Instagram, X, LinkedIn sizes plus Discord emotes (<256 KB), WhatsApp WebP stickers (<100 KB), and Telegram PNG stickers (<512 KB) with live KB pass/fail checks."
      badge="#65 · Social"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        <ActionButton
          onClick={handleDownloadZip}
          disabled={results.length === 0 || busy}
          icon={<Archive className="h-4 w-4" />}
        >
          Download ZIP ({results.length})
        </ActionButton>
      }
    >
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Source Image"
          value={sourceDims.w ? `${sourceDims.w}×${sourceDims.h}` : '—'}
          hint={sourceName}
          icon={<Crop className="h-4 w-4" />}
        />
        <StatCard
          label="Selected Outputs"
          value={selectedPresets.length}
          hint={`of ${PRESETS.length} presets`}
        />
        <StatCard
          label="KB Target Checks"
          value={targetCount > 0 ? `${passCount} / ${targetCount} PASS` : 'N/A'}
          hint="Discord, WhatsApp & Telegram"
        />
        <StatCard
          label="Combined Size"
          value={`${totalZipKB.toFixed(1)} KB`}
          hint="Before ZIP compression"
        />
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="flex flex-col gap-5 lg:col-span-4">
          <SectionCard title="Source Image">
            <DropZone
              compact
              accept="image/*"
              onFiles={handleFiles}
              title="Drop portrait, logo or graphic"
              subtitle="PNG, JPG, WebP, SVG — transparent PNGs stay transparent"
            />
          </SectionCard>

          <SectionCard title="Fit & Background">
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-2">
                {([
                  { id: 'cover', label: 'Cover' },
                  { id: 'contain', label: 'Contain' },
                  { id: 'smart-pad', label: 'Smart Pad' },
                ] as const).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setFitMode(m.id)}
                    className={`rounded-lg border px-2.5 py-2 text-xs font-medium cursor-pointer ${
                      fitMode === m.id
                        ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <label className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span className="font-medium">Matte / Background Color</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px]">{bgColor}</span>
                  <input
                    type="color"
                    value={bgColor}
                    onChange={(e) => setBgColor(e.target.value)}
                    className="h-7 w-10 cursor-pointer rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5"
                  />
                </div>
              </label>

              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={transparentStickers}
                  onChange={(e) => setTransparentStickers(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Keep transparent background for emotes & stickers
              </label>

              <ActionButton
                variant="secondary"
                size="sm"
                loading={busy}
                onClick={generateAll}
                icon={<RefreshCw className="h-3.5 w-3.5" />}
                className="w-full"
              >
                Regenerate Pack
              </ActionButton>
            </div>
          </SectionCard>

          <SectionCard
            title="Select Presets"
            actions={
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedIds(Object.fromEntries(PRESETS.map((p) => [p.id, true])))}
                  className="text-xs font-medium text-[var(--text-secondary)] underline hover:text-[var(--text-primary)] cursor-pointer"
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds({})}
                  className="text-xs font-medium text-[var(--text-secondary)] underline hover:text-[var(--text-primary)] cursor-pointer"
                >
                  None
                </button>
              </div>
            }
          >
            <div className="space-y-4">
              {(['Social Posts', 'Emotes & Stickers'] as const).map((group) => (
                <div key={group}>
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    {group}
                  </div>
                  <div className="space-y-1.5">
                    {PRESETS.filter((p) => p.group === group).map((p) => (
                      <label
                        key={p.id}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs hover:bg-[var(--bg-elevated)]"
                      >
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={Boolean(selectedIds[p.id])}
                            onChange={(e) =>
                              setSelectedIds((prev) => ({ ...prev, [p.id]: e.target.checked }))
                            }
                            className="accent-[var(--accent)]"
                          />
                          <div>
                            <div className="font-semibold text-[var(--text-primary)]">{p.label}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">{p.note}</div>
                          </div>
                        </div>
                        <span className="font-mono text-[11px] tabular-nums text-[var(--text-secondary)]">
                          {p.preserveAspectMax ? `≤${p.preserveAspectMax}px` : `${p.width}×${p.height}`}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>

        {/* Output Pack Grid */}
        <div className="lg:col-span-8">
          <SectionCard
            title="Generated Asset Pack"
            subtitle={busy ? 'Compressing & encoding presets in local RAM…' : `${results.length} ready for single or ZIP download`}
            actions={
              <ActionButton
                size="sm"
                onClick={handleDownloadZip}
                disabled={results.length === 0 || busy}
                icon={<Download className="h-3.5 w-3.5" />}
              >
                Download All ZIP
              </ActionButton>
            }
          >
            {results.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-muted)] px-6 py-16 text-center text-sm text-[var(--text-muted)]">
                Select at least one preset to generate resized social assets and stickers.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {results.map((item) => (
                  <div
                    key={item.preset.id}
                    className="flex flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                  >
                    <div className="studio-checkerboard flex h-48 items-center justify-center border-b border-[var(--border-subtle)] p-4">
                      <img
                        src={item.url}
                        alt={item.preset.label}
                        className="max-h-full max-w-full rounded object-contain shadow-sm"
                      />
                    </div>
                    <div className="flex flex-1 flex-col gap-3 p-4">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-[var(--text-primary)]">
                            {item.preset.label}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                            {item.width} × {item.height}px · {item.qualityNote}
                          </div>
                        </div>

                        {item.passTarget !== null && (
                          <span
                            className={`inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-0.5 font-mono text-[11px] font-semibold ${
                              item.passTarget
                                ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                                : 'border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                            }`}
                          >
                            {item.passTarget ? (
                              <>
                                <Check className="h-3 w-3" /> PASS
                              </>
                            ) : (
                              <>
                                <TriangleAlert className="h-3 w-3" /> OVER
                              </>
                            )}
                          </span>
                        )}
                      </div>

                      <div className="mt-auto flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
                        <span className="font-mono text-xs font-medium tabular-nums text-[var(--text-primary)]">
                          {item.sizeKB.toFixed(1)} KB
                          {item.preset.targetKB ? (
                            <span className="text-[var(--text-muted)]"> / {item.preset.targetKB} KB</span>
                          ) : null}
                        </span>
                        <ActionButton
                          variant="secondary"
                          size="sm"
                          onClick={() => downloadBlob(item.blob, item.filename)}
                          icon={<Download className="h-3.5 w-3.5" />}
                        >
                          Save
                        </ActionButton>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
