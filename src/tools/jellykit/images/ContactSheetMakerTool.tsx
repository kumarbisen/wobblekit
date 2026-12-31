import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Download,
  FileArchive,
  FileJson,
  Trash2,
} from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  DisposableRegistry,
  DropZone,
  SectionCard,
  SliderField,
  Tabs,
  ToolShell,
  canvasToBlob,
  createZip,
  downloadBlob,
  downloadText,
  fileToImage,
  formatBytes,
  useToast,
} from '../../../core';

type SheetMode = 'grid' | 'sprite' | 'panorama';
type StitchDir = 'horizontal' | 'vertical';
type MatchMode = 'first' | 'max' | 'min';

interface SourceFrame {
  id: string;
  name: string;
  width: number;
  height: number;
  canvas: HTMLCanvasElement;
  previewUrl: string;
}

interface SpriteEntry {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function slugClass(name: string): string {
  return name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'sprite';
}

function makeDemoTile(label: string, w: number, h: number, variant: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const dark = variant % 2 === 0;
  ctx.fillStyle = dark ? '#111113' : '#f4f4f5';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = dark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.14)';
  ctx.lineWidth = 2;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  // Distinct geometric badge
  ctx.fillStyle = dark ? '#fafafa' : '#0a0a0a';
  const cx = w / 2;
  const cy = h * 0.44;
  const r = Math.min(w, h) * 0.2;
  if (variant % 3 === 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  } else if (variant % 3 === 1) {
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  } else {
    ctx.beginPath();
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy + r);
    ctx.lineTo(cx - r, cy + r);
    ctx.closePath();
    ctx.fill();
  }

  ctx.fillStyle = dark ? '#e4e4e7' : '#27272a';
  ctx.font = `700 ${Math.max(16, Math.round(Math.min(w, h) * 0.08))}px Inter, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, h * 0.8);
  return c;
}

export default function ContactSheetMakerTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [mode, setMode] = useState<SheetMode>('grid');
  const [frames, setFrames] = useState<SourceFrame[]>([]);

  // Shared
  const [gap, setGap] = useState(16);
  const [padding, setPadding] = useState(24);
  const [bgColor, setBgColor] = useState('#ffffff');

  // Grid options
  const [columns, setColumns] = useState(3);
  const [cellWidth, setCellWidth] = useState(320);
  const [showCaptions, setShowCaptions] = useState(true);
  const [sheetTitle, setSheetTitle] = useState('CONTACT SHEET');

  // Sprite options
  const [maxAtlasWidth, setMaxAtlasWidth] = useState(1024);
  const [powerOfTwo, setPowerOfTwo] = useState(false);
  const [spriteEntries, setSpriteEntries] = useState<SpriteEntry[]>([]);

  // Panorama options
  const [stitchDir, setStitchDir] = useState<StitchDir>('horizontal');
  const [matchMode, setMatchMode] = useState<MatchMode>('min');

  const [outputDims, setOutputDims] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    return () => {
      registryRef.current?.disposeAll();
    };
  }, []);

  const clearFrames = useCallback(() => {
    setFrames((prev) => {
      prev.forEach((f) => registryRef.current?.revokeObjectURL(f.previewUrl));
      return [];
    });
    setSpriteEntries([]);
    setOutputDims({ w: 0, h: 0 });
  }, []);

  const handleLoadDemo = useCallback(async () => {
    clearFrames();
    const specs: [string, number, number][] = [
      ['frame-01.png', 320, 220],
      ['frame-02.png', 280, 280],
      ['frame-03.png', 360, 200],
      ['frame-04.png', 260, 300],
      ['frame-05.png', 320, 240],
      ['frame-06.png', 300, 220],
    ];
    const next: SourceFrame[] = [];
    for (let i = 0; i < specs.length; i++) {
      const [name, w, h] = specs[i];
      const canvas = makeDemoTile(`0${i + 1}`, w, h, i);
      const blob = await canvasToBlob(canvas, 'image/png', 1);
      const previewUrl = registryRef.current!.createObjectURL(blob);
      next.push({
        id: `demo-${i}-${Date.now()}`,
        name,
        width: w,
        height: h,
        canvas,
        previewUrl,
      });
    }
    setFrames(next);
    toast('Demo frames loaded', { description: '6 sample frames ready for Grid, Sprite Atlas, or Panorama.', kind: 'success' });
  }, [clearFrames, toast]);

  const handleFiles = useCallback(
    async (files: File[]) => {
      const valid = files.filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif|svg)$/i.test(f.name));
      if (valid.length === 0) return;
      const loaded: SourceFrame[] = [];
      for (const file of valid) {
        try {
          const img = await fileToImage(file);
          const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
          const w = Math.max(1, Math.round(img.naturalWidth * scale));
          const h = Math.max(1, Math.round(img.naturalHeight * scale));
          const c = document.createElement('canvas');
          c.width = w;
          c.height = h;
          c.getContext('2d')!.drawImage(img, 0, 0, w, h);
          const previewUrl = registryRef.current!.createObjectURL(file);
          loaded.push({
            id: `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            width: w,
            height: h,
            canvas: c,
            previewUrl,
          });
        } catch {
          toast(`Skipped ${file.name}`, { kind: 'warning' });
        }
      }
      setFrames((prev) => [...prev, ...loaded]);
    },
    [toast]
  );

  // Render live output whenever mode/frames/settings change
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas || frames.length === 0) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isDarkBg = (() => {
      const hex = bgColor.replace('#', '');
      const full = hex.length === 3 ? hex.split('').map((ch) => ch + ch).join('') : hex;
      const n = parseInt(full, 16);
      const r = (n >> 16) & 255;
      const g = (n >> 8) & 255;
      const b = n & 255;
      return r * 0.299 + g * 0.587 + b * 0.114 < 128;
    })();

    if (mode === 'grid') {
      const cols = Math.max(1, Math.min(frames.length, columns));
      const rows = Math.ceil(frames.length / cols);
      const cellH = Math.round(cellWidth * 0.68);
      const captionH = showCaptions ? 28 : 0;
      const headerH = sheetTitle.trim() ? 48 : 0;

      const w = padding * 2 + cols * cellWidth + (cols - 1) * gap;
      const h = padding * 2 + headerH + rows * (cellH + captionH) + (rows - 1) * gap;
      canvas.width = w;
      canvas.height = h;
      setOutputDims({ w, h });
      setSpriteEntries([]);

      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, w, h);

      if (headerH > 0) {
        ctx.fillStyle = isDarkBg ? '#fafafa' : '#0a0a0a';
        ctx.font = '700 18px Inter, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(sheetTitle.trim(), padding, padding + 18);
        ctx.fillStyle = isDarkBg ? '#a1a1aa' : '#525252';
        ctx.font = '500 12px Inter, system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(`${frames.length} frames • ${cols}×${rows}`, w - padding, padding + 18);
      }

      frames.forEach((f, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = padding + col * (cellWidth + gap);
        const y = padding + headerH + row * (cellH + captionH + gap);

        // Fit inside cell preserving aspect ratio
        ctx.fillStyle = isDarkBg ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)';
        ctx.fillRect(x, y, cellWidth, cellH);
        const scale = Math.min(cellWidth / f.width, cellH / f.height);
        const dw = f.width * scale;
        const dh = f.height * scale;
        ctx.drawImage(f.canvas, x + (cellWidth - dw) / 2, y + (cellH - dh) / 2, dw, dh);

        if (showCaptions) {
          ctx.fillStyle = isDarkBg ? '#d4d4d8' : '#262626';
          ctx.font = '500 11px ui-monospace, SFMono-Regular, monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(`${f.name.slice(0, 22)} (${f.width}×${f.height})`, x + 2, y + cellH + 14, cellWidth - 4);
        }
      });
    } else if (mode === 'sprite') {
      // Shelf-packing algorithm (sorted tallest first)
      const sorted = [...frames].sort((a, b) => b.height - a.height);
      const maxRowW = Math.max(maxAtlasWidth, ...sorted.map((s) => s.width + padding * 2));
      let cursorX = padding;
      let cursorY = padding;
      let shelfH = 0;
      let usedW = 0;
      const placements: (SpriteEntry & { canvas: HTMLCanvasElement })[] = [];

      for (const s of sorted) {
        if (cursorX > padding && cursorX + s.width + padding > maxRowW) {
          cursorX = padding;
          cursorY += shelfH + gap;
          shelfH = 0;
        }
        placements.push({
          name: s.name,
          x: cursorX,
          y: cursorY,
          w: s.width,
          h: s.height,
          canvas: s.canvas,
        });
        cursorX += s.width + gap;
        shelfH = Math.max(shelfH, s.height);
        usedW = Math.max(usedW, cursorX - gap + padding);
      }
      let atlasW = Math.max(64, usedW);
      let atlasH = Math.max(64, cursorY + shelfH + padding);

      if (powerOfTwo) {
        const nextPow2 = (v: number) => Math.pow(2, Math.ceil(Math.log2(Math.max(16, v))));
        atlasW = nextPow2(atlasW);
        atlasH = nextPow2(atlasH);
      }

      canvas.width = atlasW;
      canvas.height = atlasH;
      setOutputDims({ w: atlasW, h: atlasH });
      setSpriteEntries(placements.map(({ name, x, y, w, h }) => ({ name, x, y, w, h })));

      ctx.clearRect(0, 0, atlasW, atlasH);
      if (bgColor !== 'transparent') {
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, atlasW, atlasH);
      }
      placements.forEach((p) => {
        ctx.drawImage(p.canvas, p.x, p.y, p.w, p.h);
      });
    } else {
      // Panorama / Strip stitch
      const isH = stitchDir === 'horizontal';
      const refSizes = frames.map((f) => (isH ? f.height : f.width));
      const targetCross =
        matchMode === 'first'
          ? refSizes[0]
          : matchMode === 'max'
            ? Math.max(...refSizes)
            : Math.min(...refSizes);

      const scaled = frames.map((f) => {
        const scale = isH ? targetCross / f.height : targetCross / f.width;
        return {
          canvas: f.canvas,
          w: Math.max(1, Math.round(f.width * scale)),
          h: Math.max(1, Math.round(f.height * scale)),
        };
      });

      const totalW = isH
        ? padding * 2 + scaled.reduce((s, it) => s + it.w, 0) + (scaled.length - 1) * gap
        : padding * 2 + targetCross;
      const totalH = isH
        ? padding * 2 + targetCross
        : padding * 2 + scaled.reduce((s, it) => s + it.h, 0) + (scaled.length - 1) * gap;

      canvas.width = totalW;
      canvas.height = totalH;
      setOutputDims({ w: totalW, h: totalH });
      setSpriteEntries([]);

      ctx.fillStyle = bgColor;
      ctx.fillRect(0, 0, totalW, totalH);

      let cursor = padding;
      for (const s of scaled) {
        if (isH) {
          ctx.drawImage(s.canvas, cursor, padding, s.w, s.h);
          cursor += s.w + gap;
        } else {
          ctx.drawImage(s.canvas, padding, cursor, s.w, s.h);
          cursor += s.h + gap;
        }
      }
    }
  }, [bgColor, cellWidth, columns, frames, gap, matchMode, maxAtlasWidth, mode, padding, powerOfTwo, sheetTitle, showCaptions, stitchDir]);

  const spriteJson = useMemo(() => {
    const frameMap: Record<string, { x: number; y: number; w: number; h: number }> = {};
    spriteEntries.forEach((e) => {
      frameMap[e.name] = { x: e.x, y: e.y, w: e.w, h: e.h };
    });
    return JSON.stringify(
      {
        meta: { app: 'wobblekit', width: outputDims.w, height: outputDims.h, count: spriteEntries.length },
        frames: frameMap,
      },
      null,
      2
    );
  }, [outputDims.h, outputDims.w, spriteEntries]);

  const spriteCss = useMemo(() => {
    const lines = [
      `.sprite { background-image: url("sprite-atlas.png"); background-repeat: no-repeat; display: inline-block; }`,
      ...spriteEntries.map(
        (e) =>
          `.sprite-${slugClass(e.name)} { width: ${e.w}px; height: ${e.h}px; background-position: -${e.x}px -${e.y}px; }`
      ),
    ];
    return lines.join('\n');
  }, [spriteEntries]);

  const moveFrame = (idx: number, dir: -1 | 1) => {
    const target = idx + dir;
    if (target < 0 || target >= frames.length) return;
    setFrames((prev) => {
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  };

  const exportImage = async (mime: 'image/png' | 'image/jpeg') => {
    const c = previewCanvasRef.current;
    if (!c || frames.length === 0) return;
    const blob = await canvasToBlob(c, mime, 0.94);
    downloadBlob(blob, `${mode}-sheet.${mime === 'image/png' ? 'png' : 'jpg'}`);
    toast('Image exported', { description: `${outputDims.w}×${outputDims.h} (${formatBytes(blob.size)}).`, kind: 'success' });
  };

  const exportZipBundle = async () => {
    const c = previewCanvasRef.current;
    if (!c || frames.length === 0) return;
    const pngBlob = await canvasToBlob(c, 'image/png', 1);
    const files: { name: string; content: Blob | string }[] = [
      { name: mode === 'sprite' ? 'sprite-atlas.png' : `${mode}-sheet.png`, content: pngBlob },
    ];
    if (mode === 'sprite') {
      files.push({ name: 'sprite-atlas.json', content: spriteJson });
      files.push({ name: 'sprite-atlas.css', content: spriteCss });
    }
    const zip = await createZip(files);
    downloadBlob(zip, `wobblekit-${mode}-bundle.zip`);
    toast('ZIP bundle exported', { kind: 'success' });
  };

  return (
    <ToolShell
      title="Contact Sheet, Sprite Atlas & Panorama Maker"
      description="Combine multiple images into a crisp contact sheet grid, shelf-packed sprite atlas with JSON/CSS coordinates, or stitched panorama strip."
      badge="Images #41"
      worksOfflineInstant
      onLoadSample={() => void handleLoadDemo()}
      sampleLabel="Load Demo Frames"
      actions={
        frames.length > 0 && (
          <ActionButton variant="ghost" size="sm" onClick={clearFrames} icon={<Trash2 className="h-3.5 w-3.5" />}>
            Clear
          </ActionButton>
        )
      }
    >
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-4 space-y-4">
          <SectionCard title="Layout Mode">
            <Tabs<SheetMode>
              tabs={[
                { id: 'grid', label: 'Contact Sheet' },
                { id: 'sprite', label: 'Sprite Atlas' },
                { id: 'panorama', label: 'Panorama' },
              ]}
              active={mode}
              onChange={setMode}
            />

            <div className="mt-4 space-y-3 text-xs">
              <SliderField label="Gap" value={gap} min={0} max={64} step={2} unit="px" onChange={setGap} />
              <SliderField label="Padding" value={padding} min={0} max={80} step={2} unit="px" onChange={setPadding} />
              <label className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2">
                <span className="text-[var(--text-secondary)]">Canvas Background</span>
                <input type="color" value={bgColor} onChange={(e) => setBgColor(e.target.value)} className="h-5 w-8 cursor-pointer bg-transparent" />
              </label>

              {mode === 'grid' && (
                <>
                  <SliderField label="Columns" value={columns} min={1} max={8} onChange={setColumns} />
                  <SliderField label="Cell Width" value={cellWidth} min={160} max={640} step={20} unit="px" onChange={setCellWidth} />
                  <input
                    type="text"
                    value={sheetTitle}
                    onChange={(e) => setSheetTitle(e.target.value)}
                    placeholder="Optional header title…"
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                  />
                  <label className="flex items-center gap-2 cursor-pointer text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={showCaptions}
                      onChange={(e) => setShowCaptions(e.target.checked)}
                      className="accent-neutral-900 dark:accent-neutral-100"
                    />
                    Show filename &amp; size captions
                  </label>
                </>
              )}

              {mode === 'sprite' && (
                <>
                  <SliderField label="Max Atlas Width" value={maxAtlasWidth} min={256} max={2048} step={64} unit="px" onChange={setMaxAtlasWidth} />
                  <label className="flex items-center gap-2 cursor-pointer text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={powerOfTwo}
                      onChange={(e) => setPowerOfTwo(e.target.checked)}
                      className="accent-neutral-900 dark:accent-neutral-100"
                    />
                    Round dimensions to Power of Two
                  </label>
                </>
              )}

              {mode === 'panorama' && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    {(['horizontal', 'vertical'] as StitchDir[]).map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => setStitchDir(d)}
                        className={`rounded-lg border px-2.5 py-2 capitalize cursor-pointer ${
                          stitchDir === d
                            ? 'border-[var(--border-strong)] bg-[var(--text-primary)] text-[var(--bg-surface)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                  <label className="block space-y-1">
                    <span className="text-[var(--text-secondary)]">Match Cross-Axis Size</span>
                    <select
                      value={matchMode}
                      onChange={(e) => setMatchMode(e.target.value as MatchMode)}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
                    >
                      <option value="min">Match Smallest Image</option>
                      <option value="max">Match Largest Image</option>
                      <option value="first">Match First Image</option>
                    </select>
                  </label>
                </>
              )}
            </div>
          </SectionCard>

          <SectionCard title={`Frames (${frames.length})`} subtitle="Reorder with arrows">
            <DropZone
              accept="image/*"
              multiple
              onFiles={(f) => void handleFiles(f)}
              title="Add images"
              subtitle="PNG, JPG, WebP, SVG"
              compact
            />
            {frames.length > 0 && (
              <div className="mt-3 max-h-[260px] space-y-2 overflow-auto pr-1 studio-scrollbar">
                {frames.map((f, idx) => (
                  <div
                    key={f.id}
                    className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1.5 text-xs"
                  >
                    <img src={f.previewUrl} alt={f.name} className="h-9 w-9 shrink-0 rounded object-cover" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium text-[var(--text-primary)]">{f.name}</div>
                      <div className="tabular-nums text-[11px] text-[var(--text-muted)]">{f.width}×{f.height}</div>
                    </div>
                    <button type="button" onClick={() => moveFrame(idx, -1)} className="rounded p-1 hover:bg-[var(--bg-surface)] cursor-pointer" aria-label="Move earlier">
                      <ArrowLeft className="h-3 w-3" />
                    </button>
                    <button type="button" onClick={() => moveFrame(idx, 1)} className="rounded p-1 hover:bg-[var(--bg-surface)] cursor-pointer" aria-label="Move later">
                      <ArrowRight className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        registryRef.current?.revokeObjectURL(f.previewUrl);
                        setFrames((prev) => prev.filter((p) => p.id !== f.id));
                      }}
                      className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      aria-label="Remove frame"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </div>

        <div className="lg:col-span-8 space-y-4">
          <SectionCard
            title="Live Output Preview"
            subtitle={outputDims.w > 0 ? `${outputDims.w} × ${outputDims.h} px` : 'Add images or load demo frames'}
            actions={
              frames.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  <ActionButton variant="secondary" size="sm" onClick={() => void exportImage('image/jpeg')} icon={<Download className="h-3.5 w-3.5" />}>
                    JPG
                  </ActionButton>
                  <ActionButton variant="secondary" size="sm" onClick={() => void exportImage('image/png')} icon={<Download className="h-3.5 w-3.5" />}>
                    PNG
                  </ActionButton>
                  <ActionButton size="sm" onClick={() => void exportZipBundle()} icon={<FileArchive className="h-3.5 w-3.5" />}>
                    ZIP
                  </ActionButton>
                </div>
              )
            }
          >
            {frames.length === 0 ? (
              <DropZone
                accept="image/*"
                multiple
                onFiles={(f) => void handleFiles(f)}
                title="Drop multiple images to build a grid, sprite atlas, or panorama"
                subtitle="Or click Load Demo Frames above to preview instantly"
              />
            ) : (
              <div className="flex max-h-[520px] items-center justify-center overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 studio-checkerboard">
                <canvas ref={previewCanvasRef} className="max-w-full rounded shadow-sm" />
              </div>
            )}
          </SectionCard>

          {mode === 'sprite' && spriteEntries.length > 0 && (
            <div className="grid gap-4 md:grid-cols-2">
              <SectionCard
                title="Sprite Atlas JSON"
                actions={
                  <div className="flex gap-1.5">
                    <CopyButton text={spriteJson} label="Copy" />
                    <ActionButton
                      variant="secondary"
                      size="sm"
                      onClick={() => downloadText(spriteJson, 'sprite-atlas.json', 'application/json')}
                      icon={<FileJson className="h-3.5 w-3.5" />}
                    >
                      Save
                    </ActionButton>
                  </div>
                }
              >
                <pre className="max-h-56 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-[11px] text-[var(--text-primary)] studio-scrollbar">
                  {spriteJson}
                </pre>
              </SectionCard>
              <SectionCard
                title="Sprite Atlas CSS"
                actions={<CopyButton text={spriteCss} label="Copy CSS" />}
              >
                <pre className="max-h-56 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-[11px] text-[var(--text-primary)] studio-scrollbar">
                  {spriteCss}
                </pre>
              </SectionCard>
            </div>
          )}
        </div>
      </div>
    </ToolShell>
  );
}
