import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileArchive, Globe, Smartphone } from 'lucide-react';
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
  fileToImage,
  formatBytes,
  useToast,
} from '../../../core';
import { encodeIcoFromPngs } from './binaryFormats';

type SourceTab = 'monogram' | 'upload' | 'svg';

interface IconRenderItem {
  size: number;
  filename: string;
  label: string;
  blob: Blob;
  url: string;
}

const ICON_SPECS: { size: number; filename: string; label: string }[] = [
  { size: 16, filename: 'favicon-16x16.png', label: 'Browser Tab 16' },
  { size: 32, filename: 'favicon-32x32.png', label: 'Browser Tab 32' },
  { size: 48, filename: 'favicon-48x48.png', label: 'Windows Tile 48' },
  { size: 64, filename: 'favicon-64x64.png', label: 'Desktop 64' },
  { size: 180, filename: 'apple-touch-icon.png', label: 'Apple Touch 180' },
  { size: 192, filename: 'android-chrome-192x192.png', label: 'Android 192' },
  { size: 512, filename: 'android-chrome-512x512.png', label: 'PWA Splash 512' },
];

const DEFAULT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" rx="22" fill="#0a0a0a"/>
  <circle cx="50" cy="50" r="24" fill="none" stroke="#fafafa" stroke-width="10"/>
  <circle cx="50" cy="50" r="7" fill="#fafafa"/>
</svg>`;

export default function FaviconPackBuilderTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const uploadedImgRef = useRef<HTMLImageElement | null>(null);

  const [tab, setTab] = useState<SourceTab>('monogram');
  const [appName, setAppName] = useState('wobblekit');
  const [shortName, setShortName] = useState('wobble');
  const [monogram, setMonogram] = useState('W');
  const [bgColor, setBgColor] = useState('#0a0a0a');
  const [fgColor, setFgColor] = useState('#fafafa');
  const [radiusPct, setRadiusPct] = useState(22);
  const [paddingPct, setPaddingPct] = useState(14);
  const [fontScale, setFontScale] = useState(62);
  const [showBorder, setShowBorder] = useState(false);
  const [svgCode, setSvgCode] = useState(DEFAULT_SVG);
  const [hasUploadedImage, setHasUploadedImage] = useState(false);

  const [icons, setIcons] = useState<IconRenderItem[]>([]);
  const [icoBlob, setIcoBlob] = useState<Blob | null>(null);
  const [isBuilding, setIsBuilding] = useState(false);

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    return () => {
      registryRef.current?.disposeAll();
    };
  }, []);

  const clearIcons = useCallback(() => {
    setIcons((prev) => {
      prev.forEach((it) => registryRef.current?.revokeObjectURL(it.url));
      return [];
    });
  }, []);

  const drawMasterIcon = useCallback(
    async (size: number): Promise<HTMLCanvasElement> => {
      const c = document.createElement('canvas');
      c.width = size;
      c.height = size;
      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, size, size);

      const radius = (size * radiusPct) / 100;
      const pad = (size * paddingPct) / 100;

      ctx.save();
      ctx.beginPath();
      ctx.roundRect(0, 0, size, size, radius);
      ctx.clip();

      if (tab === 'svg') {
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, size, size);
        try {
          const svgBlob = new Blob([svgCode], { type: 'image/svg+xml;charset=utf-8' });
          const img = await fileToImage(svgBlob);
          ctx.drawImage(img, pad, pad, size - pad * 2, size - pad * 2);
        } catch {
          ctx.fillStyle = fgColor;
          ctx.font = `700 ${Math.round(size * 0.4)}px Inter, system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('?', size / 2, size / 2);
        }
      } else if (tab === 'upload' && uploadedImgRef.current) {
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, size, size);
        const img = uploadedImgRef.current;
        const avail = size - pad * 2;
        const scale = Math.min(avail / img.naturalWidth, avail / img.naturalHeight);
        const dw = img.naturalWidth * scale;
        const dh = img.naturalHeight * scale;
        ctx.drawImage(img, (size - dw) / 2, (size - dh) / 2, dw, dh);
      } else {
        ctx.fillStyle = bgColor;
        ctx.fillRect(0, 0, size, size);
        const glyph = (monogram.trim() || 'W').slice(0, 2);
        const px = Math.round(size * (fontScale / 100) * (glyph.length === 2 ? 0.72 : 1));
        ctx.fillStyle = fgColor;
        ctx.font = `700 ${px}px Inter, -apple-system, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(glyph, size / 2, size / 2 + size * 0.03);
      }

      ctx.restore();

      if (showBorder) {
        ctx.strokeStyle = fgColor;
        ctx.lineWidth = Math.max(1, size * 0.04);
        ctx.beginPath();
        ctx.roundRect(ctx.lineWidth / 2, ctx.lineWidth / 2, size - ctx.lineWidth, size - ctx.lineWidth, radius);
        ctx.stroke();
      }
      return c;
    },
    [bgColor, fgColor, fontScale, monogram, paddingPct, radiusPct, showBorder, svgCode, tab]
  );

  const buildPack = useCallback(async () => {
    setIsBuilding(true);
    clearIcons();
    try {
      const rendered: IconRenderItem[] = [];
      const icoFrames: { size: number; pngBytes: Uint8Array }[] = [];

      for (const spec of ICON_SPECS) {
        const c = await drawMasterIcon(spec.size);
        const blob = await canvasToBlob(c, 'image/png', 1);
        const url = registryRef.current!.createObjectURL(blob);
        rendered.push({ ...spec, blob, url });
        if (spec.size === 16 || spec.size === 32 || spec.size === 48) {
          icoFrames.push({ size: spec.size, pngBytes: new Uint8Array(await blob.arrayBuffer()) });
        }
      }

      const ico = encodeIcoFromPngs(icoFrames);
      setIcons(rendered);
      setIcoBlob(ico);
    } catch (err) {
      toast('Icon generation failed', { description: err instanceof Error ? err.message : 'Error', kind: 'error' });
    } finally {
      setIsBuilding(false);
    }
  }, [clearIcons, drawMasterIcon, toast]);

  // Rebuild automatically on settings changes with debounce
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void buildPack();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [buildPack]);

  const handleLoadDemo = () => {
    setTab('monogram');
    setAppName('wobblekit');
    setShortName('wobble');
    setMonogram('W');
    setBgColor('#0a0a0a');
    setFgColor('#fafafa');
    setRadiusPct(22);
    setPaddingPct(12);
    setFontScale(62);
    setShowBorder(false);
    toast('Demo monochrome icon loaded', { kind: 'success' });
  };

  const handleUpload = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const img = await fileToImage(file);
      uploadedImgRef.current = img;
      setHasUploadedImage(true);
      setTab('upload');
      toast('Logo loaded', { description: `${img.naturalWidth}×${img.naturalHeight} ready.`, kind: 'success' });
    } catch {
      toast('Could not decode image', { kind: 'error' });
    }
  };

  const manifestJson = useMemo(
    () =>
      JSON.stringify(
        {
          name: appName || 'My App',
          short_name: shortName || appName || 'App',
          icons: [
            { src: '/android-chrome-192x192.png', sizes: '192x192', type: 'image/png' },
            { src: '/android-chrome-512x512.png', sizes: '512x512', type: 'image/png' },
          ],
          theme_color: bgColor,
          background_color: bgColor,
          display: 'standalone',
        },
        null,
        2
      ),
    [appName, bgColor, shortName]
  );

  const htmlHeadSnippet = `<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32x32.png">
<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16x16.png">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="${bgColor}">`;

  const downloadZip = async () => {
    if (icons.length === 0 || !icoBlob) return;
    const files: { name: string; content: Blob | string }[] = icons.map((it) => ({
      name: it.filename,
      content: it.blob,
    }));
    files.push({ name: 'favicon.ico', content: icoBlob });
    files.push({ name: 'site.webmanifest', content: manifestJson });
    files.push({ name: 'head-tags.html', content: htmlHeadSnippet });
    const zip = await createZip(files);
    downloadBlob(zip, `${(shortName || 'favicon').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-icons.zip`);
    toast('Favicon pack downloaded', { description: `10 files (${formatBytes(zip.size)}).`, kind: 'success' });
  };

  const icon512 = icons.find((i) => i.size === 512);
  const icon32 = icons.find((i) => i.size === 32);
  const icon180 = icons.find((i) => i.size === 180);

  return (
    <ToolShell
      title="Favicon, App Icon & Manifest Builder"
      description="Create crisp 16–512px PNG icons, a real multi-size .ico binary (16+32+48 PNG-in-ICO), site.webmanifest, and HTML head tags locally."
      badge="Images #40"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Icon"
      actions={
        <ActionButton
          size="sm"
          disabled={!icoBlob || isBuilding}
          onClick={() => void downloadZip()}
          icon={<FileArchive className="h-3.5 w-3.5" />}
        >
          Export Full ZIP
        </ActionButton>
      }
    >
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-5 space-y-4">
          <SectionCard title="Icon Source" subtitle="Generate from monogram, upload a logo, or paste SVG markup">
            <Tabs<SourceTab>
              tabs={[
                { id: 'monogram', label: 'Monogram' },
                { id: 'upload', label: 'Upload Logo' },
                { id: 'svg', label: 'Custom SVG' },
              ]}
              active={tab}
              onChange={setTab}
              className="mb-4"
            />

            {tab === 'monogram' && (
              <div className="space-y-3 text-xs">
                <label className="block space-y-1">
                  <span className="font-medium text-[var(--text-secondary)]">Letters (1–2 chars)</span>
                  <input
                    type="text"
                    maxLength={2}
                    value={monogram}
                    onChange={(e) => setMonogram(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-sm font-semibold text-[var(--text-primary)]"
                  />
                </label>
                <SliderField label="Letter Scale" value={fontScale} min={30} max={85} unit="%" onChange={setFontScale} />
              </div>
            )}

            {tab === 'upload' && (
              <DropZone
                accept="image/*,.png,.jpg,.jpeg,.webp,.svg"
                onFiles={(f) => void handleUpload(f)}
                title={hasUploadedImage ? 'Replace uploaded logo' : 'Drop logo image (PNG, SVG, JPG)'}
                subtitle="Centered automatically inside your icon frame"
                compact
              />
            )}

            {tab === 'svg' && (
              <textarea
                value={svgCode}
                onChange={(e) => setSvgCode(e.target.value)}
                rows={5}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 font-mono text-xs text-[var(--text-primary)]"
              />
            )}

            <div className="mt-4 space-y-3 border-t border-[var(--border-subtle)] pt-4 text-xs">
              <div className="flex flex-wrap gap-2">
                {[
                  ['#0a0a0a', '#fafafa', 'Dark'],
                  ['#fafafa', '#0a0a0a', 'Light'],
                  ['#262626', '#f5f5f5', 'Graphite'],
                ].map(([bg, fg, label]) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      setBgColor(bg);
                      setFgColor(fg);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                  >
                    <span className="h-3 w-3 rounded-full border border-neutral-400" style={{ backgroundColor: bg }} />
                    {label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
                  <span className="text-[var(--text-secondary)]">Background</span>
                  <input type="color" value={bgColor} onChange={(e) => setBgColor(e.target.value)} className="h-5 w-7 cursor-pointer bg-transparent" />
                </label>
                <label className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
                  <span className="text-[var(--text-secondary)]">Foreground</span>
                  <input type="color" value={fgColor} onChange={(e) => setFgColor(e.target.value)} className="h-5 w-7 cursor-pointer bg-transparent" />
                </label>
              </div>
              <SliderField label="Corner Radius" value={radiusPct} min={0} max={50} unit="%" onChange={setRadiusPct} />
              <SliderField label="Inner Padding" value={paddingPct} min={0} max={35} unit="%" onChange={setPaddingPct} />
              <label className="flex items-center gap-2 cursor-pointer text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={showBorder}
                  onChange={(e) => setShowBorder(e.target.checked)}
                  className="accent-neutral-900 dark:accent-neutral-100"
                />
                Add crisp hairline border
              </label>
            </div>
          </SectionCard>

          <SectionCard title="Web Manifest Metadata" subtitle="Included in site.webmanifest inside the ZIP">
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-[var(--text-secondary)]">App Name</span>
                <input
                  type="text"
                  value={appName}
                  onChange={(e) => setAppName(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[var(--text-secondary)]">Short Name</span>
                <input
                  type="text"
                  value={shortName}
                  onChange={(e) => setShortName(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[var(--text-primary)]"
                />
              </label>
            </div>
          </SectionCard>
        </div>

        <div className="lg:col-span-7 space-y-4">
          <SectionCard title="Live Preview Mockups" subtitle="Browser tab (light/dark) and mobile home screen">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                  <Globe className="h-3.5 w-3.5" /> Browser Tabs
                </div>
                <div className="flex items-center gap-2 rounded-t-lg border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-900 shadow-sm">
                  {icon32 && <img src={icon32.url} alt="Tab light" className="h-4 w-4 rounded-sm" />}
                  <span className="truncate font-medium">{appName || 'App'} — Local AI</span>
                </div>
                <div className="flex items-center gap-2 rounded-t-lg border border-neutral-800 bg-neutral-950 px-3 py-2 text-xs text-neutral-100">
                  {icon32 && <img src={icon32.url} alt="Tab dark" className="h-4 w-4 rounded-sm" />}
                  <span className="truncate font-medium">{appName || 'App'} — Local AI</span>
                </div>
              </div>

              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
                <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-secondary)]">
                  <Smartphone className="h-3.5 w-3.5" /> Mobile Home Screen
                </div>
                <div className="flex items-center gap-5 pt-1">
                  {icon180 && (
                    <div className="flex flex-col items-center gap-1.5">
                      <img src={icon180.url} alt="iOS preview" className="h-14 w-14 shadow-md" />
                      <span className="text-[11px] font-medium text-[var(--text-primary)]">{shortName || 'App'}</span>
                    </div>
                  )}
                  {icon512 && (
                    <div className="flex flex-col items-center gap-1.5">
                      <img src={icon512.url} alt="Large preview" className="h-14 w-14 rounded-full shadow-md" />
                      <span className="text-[11px] text-[var(--text-muted)]">Circle Mask</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </SectionCard>

          <SectionCard
            title="Generated Icon Sizes"
            subtitle={icoBlob ? `Includes multi-size favicon.ico (${formatBytes(icoBlob.size)} • 16+32+48px)` : 'Generating…'}
            actions={
              icoBlob && (
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => downloadBlob(icoBlob, 'favicon.ico')}
                  icon={<Download className="h-3.5 w-3.5" />}
                >
                  favicon.ico
                </ActionButton>
              )
            }
          >
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {icons.map((it) => (
                <button
                  key={it.filename}
                  type="button"
                  onClick={() => downloadBlob(it.blob, it.filename)}
                  className="group flex flex-col items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-center transition-colors hover:border-[var(--border-strong)] cursor-pointer"
                >
                  <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-[var(--bg-surface)] studio-checkerboard">
                    <img
                      src={it.url}
                      alt={it.label}
                      style={{ width: Math.min(48, it.size), height: Math.min(48, it.size) }}
                      className="object-contain"
                    />
                  </div>
                  <div className="text-xs font-medium text-[var(--text-primary)]">{it.size}×{it.size}</div>
                  <div className="tabular-nums text-[11px] text-[var(--text-muted)]">{formatBytes(it.blob.size)}</div>
                </button>
              ))}
            </div>
          </SectionCard>

          <SectionCard
            title="HTML Head Tags & Manifest"
            actions={<CopyButton text={htmlHeadSnippet} label="Copy HTML" />}
          >
            <pre className="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-primary)]">
              {htmlHeadSnippet}
            </pre>
            <div className="mt-3 flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--text-secondary)]">site.webmanifest</span>
              <CopyButton text={manifestJson} label="Copy JSON" />
            </div>
            <pre className="mt-1.5 overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-primary)]">
              {manifestJson}
            </pre>
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
