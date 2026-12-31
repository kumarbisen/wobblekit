import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Eye, FileCode, Layers, Palette, RefreshCw, ScanLine } from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  createZip,
  downloadBlob,
  downloadText,
  DropZone,
  fileToImageData,
  generateUiMockupCanvas,
  ProgressBar,
  SectionCard,
  SliderField,
  StatCard,
  Tabs,
  ToolShell,
  useToast,
} from '../../../core';
import {
  computeContrastMatrix,
  detectLayoutBands,
  extractSemanticPalette,
  generateComponentSkeleton,
  generateCssVariables,
  generateTailwindConfig,
  runLazyOcr,
  type LayoutRegion,
  type OcrLine,
  type SemanticColorToken,
  type SemanticRole,
} from './analysis';

const ROLE_OPTIONS: SemanticRole[] = [
  'background',
  'surface',
  'primary',
  'secondary',
  'accent',
  'text',
  'muted',
  'border',
];

const LEVEL_STYLES: Record<string, string> = {
  AAA: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30',
  AA: 'bg-sky-500/20 text-sky-300 border-sky-500/30',
  'AA-Large': 'bg-amber-500/20 text-amber-300 border-amber-500/30',
  Fail: 'bg-rose-500/15 text-rose-400/80 border-rose-500/20',
};

type CodeTab = 'tailwind' | 'css' | 'html' | 'preview';

export default function ScreenToComponentTool() {
  const { toast } = useToast();
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [sourceImageData, setSourceImageData] = useState<ImageData | null>(null);
  const [sourceName, setSourceName] = useState<string>('');
  const [kColors, setKColors] = useState(7);
  const [palette, setPalette] = useState<SemanticColorToken[]>([]);
  const [regions, setRegions] = useState<LayoutRegion[]>([]);
  const [showOverlay, setShowOverlay] = useState(true);
  const [hoveredRegionId, setHoveredRegionId] = useState<string | null>(null);
  const [ocrLines, setOcrLines] = useState<OcrLine[]>([]);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrProgress, setOcrProgress] = useState({ value: 0, label: '' });
  const [codeTab, setCodeTab] = useState<CodeTab>('html');

  const analyzeImageData = useCallback(
    (imgData: ImageData, colorsCount: number, name: string) => {
      setSourceImageData(imgData);
      setSourceName(name);
      const nextPalette = extractSemanticPalette(imgData, colorsCount);
      const nextRegions = detectLayoutBands(imgData);
      setPalette(nextPalette);
      setRegions(nextRegions);
    },
    []
  );

  const handleLoadDemo = useCallback(() => {
    const demo = generateUiMockupCanvas();
    sourceCanvasRef.current = demo;
    const ctx = demo.getContext('2d')!;
    const imgData = ctx.getImageData(0, 0, demo.width, demo.height);
    setOcrLines([
      { text: 'Acme Studio', confidence: 99 },
      { text: 'Dashboard · Analytics · Billing · Settings', confidence: 98 },
      { text: 'Active Users', confidence: 99 },
      { text: '12,480', confidence: 99 },
      { text: 'Conversion', confidence: 99 },
      { text: '4.82%', confidence: 98 },
      { text: 'Revenue', confidence: 99 },
      { text: '₹ 8.4L', confidence: 97 },
      { text: 'Weekly Throughput', confidence: 99 },
      { text: 'Export Report', confidence: 99 },
    ]);
    analyzeImageData(imgData, kColors, 'acme-dashboard-demo.png');
    toast('Demo UI mockup analyzed', {
      description: 'Extracted palette, WCAG contrast matrix, and layout bands.',
      kind: 'success',
    });
  }, [analyzeImageData, kColors, toast]);

  const handleFiles = useCallback(
    async (files: File[]) => {
      const file = files[0];
      if (!file) return;
      try {
        const { imageData, canvas } = await fileToImageData(file, 1100);
        sourceCanvasRef.current = canvas;
        setOcrLines([]);
        analyzeImageData(imageData, kColors, file.name);
        toast(`Analyzed ${file.name}`, {
          description: `${imageData.width}×${imageData.height}px parsed locally.`,
          kind: 'success',
        });
      } catch (err) {
        toast('Could not decode screenshot', {
          description: err instanceof Error ? err.message : 'Unsupported image file',
          kind: 'error',
        });
      }
    },
    [analyzeImageData, kColors, toast]
  );

  // Re-quantize when k slider changes
  useEffect(() => {
    if (!sourceImageData) return;
    setPalette(extractSemanticPalette(sourceImageData, kColors));
  }, [kColors, sourceImageData]);

  // Draw screenshot + region overlays
  useEffect(() => {
    const canvas = overlayRef.current;
    if (!canvas || !sourceImageData) return;
    canvas.width = sourceImageData.width;
    canvas.height = sourceImageData.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.putImageData(sourceImageData, 0, 0);

    if (!showOverlay) return;

    for (const r of regions) {
      const isHovered = r.id === hoveredRegionId;
      const isCard = r.kind === 'card';
      const isHeader = r.kind === 'header';

      const stroke = isHeader
        ? '#38bdf8'
        : isCard
          ? '#10b981'
          : '#818cf8';

      ctx.save();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = isHovered ? 3.5 : isCard ? 2 : 1.75;
      if (!isCard && !isHeader) ctx.setLineDash([7, 5]);
      ctx.strokeRect(r.x + 1, r.y + 1, Math.max(1, r.w - 2), Math.max(1, r.h - 2));

      if (isHovered || isCard || isHeader) {
        ctx.fillStyle = isHovered
          ? 'rgba(99, 102, 241, 0.20)'
          : isCard
            ? 'rgba(16, 185, 129, 0.08)'
            : 'rgba(56, 189, 248, 0.08)';
        ctx.fillRect(r.x, r.y, r.w, r.h);
      }

      ctx.setLineDash([]);
      const badge = `${r.label}`;
      ctx.font = 'bold 11px Inter, system-ui, sans-serif';
      const tw = ctx.measureText(badge).width + 10;
      const by = Math.max(2, r.y + 4);
      const bx = Math.max(2, r.x + 4);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.fillRect(bx, by, tw, 18);
      ctx.fillStyle = stroke;
      ctx.fillText(badge, bx + 5, by + 13);
      ctx.restore();
    }
  }, [hoveredRegionId, regions, showOverlay, sourceImageData]);

  const handleRunOcr = useCallback(async () => {
    if (!sourceCanvasRef.current) return;
    setOcrLoading(true);
    setOcrProgress({ value: 5, label: 'Initializing Tesseract.js…' });
    try {
      const { lines, note } = await runLazyOcr(sourceCanvasRef.current, (pct, label) => {
        setOcrProgress({ value: pct, label });
      });
      setOcrLines(lines);
      toast('OCR complete', { description: note, kind: 'success' });
    } catch (err) {
      toast('OCR unavailable offline', {
        description:
          err instanceof Error
            ? `${err.message} — design tokens & layout detection remain fully available.`
            : 'Could not reach Tesseract worker data offline.',
        kind: 'warning',
      });
    } finally {
      setOcrLoading(false);
    }
  }, [toast]);

  const handleRoleChange = (id: string, role: SemanticRole) => {
    setPalette((prev) => prev.map((c) => (c.id === id ? { ...c, role } : c)));
  };

  const handleRegionLabelChange = (id: string, label: string) => {
    setRegions((prev) => prev.map((r) => (r.id === id ? { ...r, label } : r)));
  };

  const contrastMatrix = useMemo(() => computeContrastMatrix(palette), [palette]);
  const aaPassCount = useMemo(
    () => contrastMatrix.filter((c) => c.fgHex !== c.bgHex && (c.level === 'AA' || c.level === 'AAA')).length,
    [contrastMatrix]
  );
  const totalPairs = useMemo(
    () => contrastMatrix.filter((c) => c.fgHex !== c.bgHex).length,
    [contrastMatrix]
  );

  const tailwindCode = useMemo(() => generateTailwindConfig(palette), [palette]);
  const cssCode = useMemo(() => generateCssVariables(palette), [palette]);
  const htmlCode = useMemo(
    () => generateComponentSkeleton(palette, regions, ocrLines),
    [ocrLines, palette, regions]
  );

  const activeCode = codeTab === 'tailwind' ? tailwindCode : codeTab === 'css' ? cssCode : htmlCode;
  const activeFilename =
    codeTab === 'tailwind' ? 'theme.tailwind.css' : codeTab === 'css' ? 'design-tokens.css' : 'component-skeleton.html';

  const handleDownloadBundle = async () => {
    const zip = await createZip([
      { name: 'design-tokens.css', content: cssCode },
      { name: 'theme.tailwind.css', content: tailwindCode },
      { name: 'component-skeleton.html', content: htmlCode },
      {
        name: 'analysis.json',
        content: JSON.stringify({ source: sourceName, palette, regions, ocrLines }, null, 2),
      },
    ]);
    downloadBlob(zip, 'screen-to-component-kit.zip');
    toast('Downloaded token & component kit (.zip)', { kind: 'success' });
  };

  return (
    <ToolShell
      title="Screen-to-Component Design Extractor"
      description="Drop any UI screenshot to extract semantic color palettes, full WCAG 2.1 AA/AAA contrast matrices, projection-profile layout bands, optional OCR copy, and clean Tailwind/CSS/HTML starter code."
      badge="Pro #26"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        sourceImageData ? (
          <ActionButton
            variant="primary"
            size="sm"
            onClick={handleDownloadBundle}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            Export Kit (.zip)
          </ActionButton>
        ) : undefined
      }
    >
      {!sourceImageData && (
        <DropZone
          accept="image/*"
          onFiles={handleFiles}
          title="Drop a UI screenshot (PNG, JPG, WebP) or click Load Demo Sample"
          subtitle="Extracts design tokens, contrast ratios & layout bands 100% in browser RAM"
        />
      )}

      {sourceImageData && (
        <div className="space-y-5">
          {/* KPIs */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard
              label="Extracted Colors"
              value={palette.length}
              hint={`${kColors}-color k-means quantization`}
              icon={<Palette className="h-4 w-4" />}
            />
            <StatCard
              label="WCAG AA/AAA Pairs"
              value={`${aaPassCount} / ${totalPairs}`}
              hint="Non-identical color pairings"
              icon={<Eye className="h-4 w-4" />}
            />
            <StatCard
              label="Layout Regions"
              value={regions.length}
              hint={`${regions.filter((r) => r.kind === 'card').length} detected card/columns`}
              icon={<Layers className="h-4 w-4" />}
            />
            <StatCard
              label="OCR Lines"
              value={ocrLines.length}
              hint={sourceName || 'Ready to scan'}
              icon={<ScanLine className="h-4 w-4" />}
            />
          </div>

          {/* Annotated Screenshot & Controls */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <SectionCard
              className="lg:col-span-2"
              title="Detected Layout Geometry"
              subtitle="Projection-profile bands (dashed indigo), header (sky), and vertical card columns (emerald)"
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    onClick={() => setShowOverlay((v) => !v)}
                  >
                    {showOverlay ? 'Hide Overlay' : 'Show Overlay'}
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    loading={ocrLoading}
                    onClick={handleRunOcr}
                    icon={<ScanLine className="h-3.5 w-3.5" />}
                  >
                    Run OCR Copy
                  </ActionButton>
                  <DropZone
                    accept="image/*"
                    onFiles={handleFiles}
                    compact
                    title="Replace"
                    subtitle=""
                    className="!px-3 !py-1.5 !flex-row !gap-2 !rounded-lg"
                  />
                </div>
              }
            >
              {ocrLoading && (
                <ProgressBar value={ocrProgress.value} label={ocrProgress.label} className="mb-3" />
              )}
              <div className="flex items-center justify-center overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-slate-950/60 p-2">
                <canvas
                  ref={overlayRef}
                  className="max-h-[460px] max-w-full rounded object-contain"
                />
              </div>
            </SectionCard>

            <SectionCard
              title="Layout Tree"
              subtitle="Hover to highlight • Edit names to customize generated HTML"
            >
              <div className="max-h-[380px] space-y-2 overflow-auto pr-1 studio-scrollbar">
                {regions.map((r) => (
                  <div
                    key={r.id}
                    onMouseEnter={() => setHoveredRegionId(r.id)}
                    onMouseLeave={() => setHoveredRegionId(null)}
                    className={`rounded-lg border p-2.5 text-xs transition-colors ${
                      r.parentId ? 'ml-4' : ''
                    } ${
                      hoveredRegionId === r.id
                        ? 'border-indigo-400 bg-indigo-500/10'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        className="h-3.5 w-3.5 shrink-0 rounded border border-white/20"
                        style={{ backgroundColor: r.meanHex }}
                        title={`Mean color ${r.meanHex}`}
                      />
                      <input
                        value={r.label}
                        onChange={(e) => handleRegionLabelChange(r.id, e.target.value)}
                        className="w-full min-w-0 bg-transparent font-medium text-[var(--text-primary)] outline-none focus:text-indigo-300"
                      />
                      <span className="shrink-0 rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--text-muted)]">
                        {r.kind}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] tabular-nums text-[var(--text-muted)]">
                      <span>
                        {r.x},{r.y} · {r.w}×{r.h}px
                      </span>
                      <span>edge {(r.edgeDensity * 100).toFixed(1)}%</span>
                    </div>
                  </div>
                ))}
              </div>
            </SectionCard>
          </div>

          {/* Semantic Palette */}
          <SectionCard
            title="Semantic Color Tokens"
            subtitle="Override any semantic role to immediately update exported Tailwind, CSS, and HTML tokens"
            actions={
              <div className="w-44">
                <SliderField
                  label="Clusters (k)"
                  value={kColors}
                  min={4}
                  max={10}
                  step={1}
                  onChange={setKColors}
                />
              </div>
            }
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {palette.map((tok) => (
                <div
                  key={tok.id}
                  className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3"
                >
                  <div className="flex items-center gap-3">
                    <div
                      className="h-11 w-11 shrink-0 rounded-lg border border-white/15 shadow-inner"
                      style={{ backgroundColor: tok.hex }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                          {tok.hex}
                        </span>
                        <CopyButton text={tok.hex} label="" className="!px-1.5 !py-1" />
                      </div>
                      <div className="text-[11px] tabular-nums text-[var(--text-muted)]">
                        {tok.ratio}% · L {(tok.luminance * 100).toFixed(0)}% · S{' '}
                        {(tok.saturation * 100).toFixed(0)}%
                      </div>
                    </div>
                  </div>
                  <select
                    value={tok.role}
                    onChange={(e) => handleRoleChange(tok.id, e.target.value as SemanticRole)}
                    aria-label={`Semantic role for ${tok.hex}`}
                    className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] outline-none"
                  >
                    {ROLE_OPTIONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </SectionCard>

          {/* WCAG Contrast Matrix */}
          <SectionCard
            title="WCAG 2.1 AA / AAA Contrast Matrix"
            subtitle="Pairwise foreground (row) vs background (column) luminance ratios — AA ≥ 4.5:1, AAA ≥ 7.0:1, AA-Large ≥ 3.0:1"
          >
            <div className="overflow-auto rounded-xl border border-[var(--border-subtle)] studio-scrollbar">
              <table className="min-w-full border-collapse text-center text-[11px]">
                <thead>
                  <tr className="bg-[var(--bg-elevated)]">
                    <th className="sticky left-0 z-10 border-b border-r border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-left font-semibold text-[var(--text-secondary)]">
                      FG \ BG
                    </th>
                    {palette.map((bg) => (
                      <th
                        key={`h-${bg.id}`}
                        className="border-b border-[var(--border-subtle)] px-2.5 py-2 font-mono font-medium text-[var(--text-primary)]"
                      >
                        <div className="flex flex-col items-center gap-1">
                          <span
                            className="h-4 w-4 rounded border border-white/20"
                            style={{ backgroundColor: bg.hex }}
                          />
                          <span>{bg.hex}</span>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {palette.map((fg) => (
                    <tr key={`r-${fg.id}`} className="border-b border-[var(--border-subtle)] last:border-b-0">
                      <td className="sticky left-0 z-10 border-r border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-left font-mono font-medium text-[var(--text-primary)]">
                        <div className="flex items-center gap-2">
                          <span
                            className="h-3.5 w-3.5 rounded border border-white/20"
                            style={{ backgroundColor: fg.hex }}
                          />
                          <span>{fg.hex}</span>
                        </div>
                      </td>
                      {palette.map((bg) => {
                        const cell = contrastMatrix.find(
                          (c) => c.fgHex === fg.hex && c.bgHex === bg.hex
                        );
                        if (!cell) return <td key={`c-${fg.id}-${bg.id}`} />;
                        if (fg.id === bg.id) {
                          return (
                            <td
                              key={`c-${fg.id}-${bg.id}`}
                              className="bg-[var(--bg-surface)] px-2 py-2 text-[var(--text-muted)]"
                            >
                              1.00
                            </td>
                          );
                        }
                        return (
                          <td key={`c-${fg.id}-${bg.id}`} className="p-1.5">
                            <div
                              className={`flex flex-col items-center rounded-md border px-2 py-1 ${LEVEL_STYLES[cell.level]}`}
                            >
                              <span className="font-mono font-semibold tabular-nums">
                                {cell.ratio.toFixed(2)}
                              </span>
                              <span className="text-[9px] font-bold uppercase tracking-wide">
                                {cell.level}
                              </span>
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SectionCard>

          {/* Code Exports & Live Preview */}
          <SectionCard
            title="Generated Tokens & Starter Component"
            subtitle="Clean semantic output ready to paste into your codebase"
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <Tabs<CodeTab>
                  tabs={[
                    { id: 'html', label: 'HTML + Tailwind' },
                    { id: 'tailwind', label: 'Tailwind Theme' },
                    { id: 'css', label: 'CSS Variables' },
                    { id: 'preview', label: 'Live Preview' },
                  ]}
                  active={codeTab}
                  onChange={setCodeTab}
                />
                {codeTab !== 'preview' && (
                  <>
                    <CopyButton text={activeCode} label="Copy" />
                    <ActionButton
                      variant="secondary"
                      size="sm"
                      icon={<FileCode className="h-3.5 w-3.5" />}
                      onClick={() => downloadText(activeCode, activeFilename)}
                    >
                      Download
                    </ActionButton>
                  </>
                )}
                {sourceImageData && (
                  <ActionButton
                    variant="ghost"
                    size="sm"
                    icon={<RefreshCw className="h-3.5 w-3.5" />}
                    onClick={() => analyzeImageData(sourceImageData, kColors, sourceName)}
                  >
                    Re-Analyze
                  </ActionButton>
                )}
              </div>
            }
          >
            {codeTab === 'preview' ? (
              <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-white">
                <iframe
                  title="Generated component preview"
                  sandbox=""
                  className="h-[420px] w-full border-0"
                  srcDoc={`<!doctype html><html><head><meta charset="utf-8"/><style>*{box-sizing:border-box;font-family:Inter,system-ui,sans-serif;}body{margin:0;}.min-h-screen{min-height:100vh;}.mx-auto{margin:0 auto;}.max-w-5xl{max-width:64rem;}.space-y-5>*+*{margin-top:1.25rem;}.p-6{padding:1.5rem;}.p-5{padding:1.25rem;}.px-6{padding:0 1.5rem;}.py-4{padding:1rem 0;}.px-4{padding:0 1rem;}.py-2{padding:.5rem 1rem;}.px-3\\.5{padding:0 .875rem;}.py-1\\.5{padding:.375rem 0;}.flex{display:flex;}.flex-wrap{flex-wrap:wrap;}.items-center{align-items:center;}.items-end{align-items:flex-end;}.justify-between{justify-content:space-between;}.gap-2{gap:.5rem;}.gap-3{gap:.75rem;}.gap-4{gap:1rem;}.gap-5{gap:1.25rem;}.grid{display:grid;}.grid-cols-1{grid-template-columns:repeat(1,minmax(0,1fr));}.grid-cols-7{grid-template-columns:repeat(7,minmax(0,1fr));}@media(min-width:640px){.md\\:grid-cols-2{grid-template-columns:repeat(2,minmax(0,1fr));}.md\\:grid-cols-3{grid-template-columns:repeat(3,minmax(0,1fr));}.md\\:grid-cols-4{grid-template-columns:repeat(4,minmax(0,1fr));}}.rounded-xl{border-radius:.75rem;}.rounded-lg{border-radius:.5rem;}.rounded-t{border-radius:.25rem .25rem 0 0;}.rounded-full{border-radius:9999px;}.border{border:1px solid #e2e8f0;}.h-1{height:4px;}.w-12{width:48px;}.h-36{height:9rem;}.mt-1{margin-top:.25rem;}.mt-2{margin-top:.5rem;}.mt-5{margin-top:1.25rem;}.mb-3{margin-bottom:.75rem;}.text-lg{font-size:1.125rem;}.text-2xl{font-size:1.5rem;}.text-base{font-size:1rem;}.text-sm{font-size:.875rem;}.text-xs{font-size:.75rem;}.font-bold{font-weight:700;}.font-semibold{font-weight:600;}.font-medium{font-weight:500;}.uppercase{text-transform:uppercase;}.text-white{color:#fff;}.opacity-80{opacity:.8;}.h-\\[42\\%\\]{height:42%;}.h-\\[68\\%\\]{height:68%;}.h-\\[54\\%\\]{height:54%;}.h-\\[88\\%\\]{height:88%;}.h-\\[76\\%\\]{height:76%;}.h-\\[95\\%\\]{height:95%;}.h-\\[62\\%\\]{height:62%;}</style></head><body>${htmlCode}</body></html>`}
                />
              </div>
            ) : (
              <pre className="max-h-[420px] overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[#0b0f19] p-4 font-mono text-xs leading-relaxed text-slate-200 studio-scrollbar">
                <code>{activeCode}</code>
              </pre>
            )}
          </SectionCard>
        </div>
      )}
    </ToolShell>
  );
}
