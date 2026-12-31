import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, ShieldCheck } from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  DisposableRegistry,
  DropZone,
  SectionCard,
  SliderField,
  StatCard,
  Tabs,
  ToolShell,
  downloadBlob,
  downloadText,
  formatBytes,
  useToast,
} from '../../../../core';
import {
  DEMO_SVG_MARKUP,
  analyzeAndOptimizeSvg,
  rasterizeSvgToPng,
  svgToReactTsx,
  type SvgOptimizeOptions,
} from './engine';

type SvgTab = 'optimize' | 'paths' | 'export';
type PreviewBg = 'light' | 'dark' | 'checker';

const DEFAULT_OPTS: SvgOptimizeOptions = {
  stripComments: true,
  stripProlog: true,
  stripMetadata: true,
  stripEmptyGroups: true,
  collapseWhitespace: true,
  roundNumbers: true,
  precision: 1,
  normalizeCurrentColor: false,
};

export default function SvgStudioTool() {
  const { toast } = useToast();
  const regRef = useRef<DisposableRegistry | null>(null);

  const [tab, setTab] = useState<SvgTab>('optimize');
  const [rawSvg, setRawSvg] = useState(DEMO_SVG_MARKUP);
  const [fileName, setFileName] = useState('wobblekit-emblem');
  const [opts, setOpts] = useState<SvgOptimizeOptions>(DEFAULT_OPTS);
  const [previewBg, setPreviewBg] = useState<PreviewBg>('checker');
  const [selectedPathIdx, setSelectedPathIdx] = useState(0);
  const [selectedCmdIdx, setSelectedCmdIdx] = useState<number | null>(null);
  const [componentName, setComponentName] = useState('WobblekitEmblem');
  const [pngScale, setPngScale] = useState<1 | 2 | 4>(2);
  const [pngBg, setPngBg] = useState<string>('#ffffff');
  const [pngTransparent, setPngTransparent] = useState(true);
  const [previewUrl, setPreviewUrl] = useState<string>('');

  const analysis = useMemo(() => analyzeAndOptimizeSvg(rawSvg, opts), [rawSvg, opts]);
  const reactCode = useMemo(() => svgToReactTsx(analysis.optimizedSvg, componentName), [analysis.optimizedSvg, componentName]);

  useEffect(() => {
    const reg = new DisposableRegistry();
    regRef.current = reg;
    return () => reg.disposeAll();
  }, []);

  // Safe isolated preview via Blob URL rendered inside <img> (never executes scripts/event handlers!)
  useEffect(() => {
    const markup = analysis.safePreviewSvg;
    if (!markup) {
      setPreviewUrl('');
      return;
    }
    const blob = new Blob([markup], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [analysis.safePreviewSvg]);

  const handleFiles = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const text = await f.text();
    setRawSvg(text);
    const base = f.name.replace(/\.svg$/i, '');
    setFileName(base);
    setComponentName(
      base
        .split(/[^a-zA-Z0-9]+/)
        .filter(Boolean)
        .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
        .join('') || 'CustomIcon'
    );
    setSelectedPathIdx(0);
    setSelectedCmdIdx(null);
    toast(`Loaded ${f.name} (${formatBytes(f.size)})`, { kind: 'success' });
  };

  const handleDownloadPng = async () => {
    try {
      const blob = await rasterizeSvgToPng(
        analysis.optimizedSvg,
        pngScale,
        pngTransparent ? null : pngBg
      );
      downloadBlob(blob, `${fileName}-${pngScale}x.png`);
      toast(`Exported ${fileName}-${pngScale}x.png (${formatBytes(blob.size)})`, { kind: 'success' });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'PNG export failed', { kind: 'error' });
    }
  };

  const activePath = analysis.paths[selectedPathIdx] ?? null;

  const previewBgClass =
    previewBg === 'light'
      ? 'bg-white'
      : previewBg === 'dark'
        ? 'bg-[#09090b]'
        : 'studio-checkerboard';

  return (
    <ToolShell
      title="SVG Optimizer, Inspector & Path Visualizer"
      description="Sanitize and minify SVG files locally, inspect viewBox/elements/colors and path commands, and export clean .svg, 1×/2×/4× PNG, or typed React TSX components."
      badge="Design Suite"
      worksOfflineInstant
      onLoadSample={() => {
        setRawSvg(DEMO_SVG_MARKUP);
        setFileName('wobblekit-emblem');
        setComponentName('WobblekitEmblem');
        setSelectedPathIdx(0);
        toast('Loaded demo SVG with comments, metadata & verbose decimals', { kind: 'info' });
      }}
      sampleLabel="Load Demo SVG"
      actions={
        <ActionButton
          variant="primary"
          size="sm"
          icon={<Download className="h-3.5 w-3.5" />}
          onClick={() => {
            downloadText(analysis.optimizedSvg, `${fileName}.min.svg`, 'image/svg+xml');
            toast(`Downloaded ${fileName}.min.svg`, { kind: 'success' });
          }}
        >
          Export .svg
        </ActionButton>
      }
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Original Size" value={formatBytes(analysis.originalBytes)} hint={`viewBox ${analysis.viewBox}`} />
        <StatCard label="Optimized Size" value={formatBytes(analysis.optimizedBytes)} hint={`Saved ${formatBytes(analysis.savedBytes)}`} />
        <StatCard label="Compression" value={`${analysis.savedPercent}%`} hint="Zero external uploads" />
        <StatCard label="Paths Found" value={analysis.paths.length} hint={`${analysis.colors.length} color(s)`} />
      </div>

      {analysis.securityStripped.length > 0 && (
        <div className="flex items-start gap-2 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-xs text-[var(--text-primary)]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <strong>Security note:</strong> {analysis.securityStripped.join(' • ')}
          </div>
        </div>
      )}

      <Tabs<SvgTab>
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'optimize', label: 'Preview & Optimize' },
          { id: 'paths', label: 'Path & DOM Inspector', badge: analysis.paths.length },
          { id: 'export', label: 'React TSX & PNG Export' },
        ]}
      />

      {tab === 'optimize' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <SectionCard
              title="Safe Sandboxed Preview"
              subtitle="Rendered via isolated blob <img> — scripts and event handlers never execute"
              actions={
                <div className="flex gap-1">
                  {(['checker', 'light', 'dark'] as PreviewBg[]).map((bg) => (
                    <button
                      key={bg}
                      type="button"
                      onClick={() => setPreviewBg(bg)}
                      className={`cursor-pointer rounded border px-2 py-0.5 text-[11px] capitalize ${
                        previewBg === bg
                          ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                          : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {bg}
                    </button>
                  ))}
                </div>
              }
            >
              <div className={`flex h-64 items-center justify-center rounded-xl border border-[var(--border-subtle)] p-4 ${previewBgClass}`}>
                {previewUrl ? (
                  <img src={previewUrl} alt="Sanitized SVG preview" className="max-h-full max-w-full object-contain" />
                ) : (
                  <span className="text-xs text-[var(--text-muted)]">Invalid or empty SVG</span>
                )}
              </div>
            </SectionCard>

            <SectionCard title="Source SVG Input">
              <textarea
                value={rawSvg}
                onChange={(e) => setRawSvg(e.target.value)}
                rows={7}
                spellCheck={false}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] studio-scrollbar"
              />
              <div className="mt-3">
                <DropZone
                  compact
                  accept=".svg,image/svg+xml"
                  onFiles={handleFiles}
                  title="Drop an .svg file to sanitize & optimize"
                  subtitle="100% client-side DOMParser — zero upload"
                />
              </div>
            </SectionCard>
          </div>

          <SectionCard title="Optimizer Rules">
            <div className="space-y-2.5 text-xs">
              {([
                ['stripProlog', 'Strip XML prolog & DOCTYPE'],
                ['stripComments', 'Remove XML comments'],
                ['stripMetadata', 'Strip <metadata>, <title>, <desc> & editor attrs'],
                ['stripEmptyGroups', 'Remove empty <g> groups'],
                ['collapseWhitespace', 'Collapse redundant whitespace'],
                ['roundNumbers', 'Round decimal coordinates'],
                ['normalizeCurrentColor', 'Convert fills/strokes → currentColor'],
              ] as const).map(([key, label]) => (
                <label key={key} className="flex cursor-pointer items-center gap-2 text-[var(--text-primary)]">
                  <input
                    type="checkbox"
                    checked={opts[key]}
                    onChange={(e) => setOpts((o) => ({ ...o, [key]: e.target.checked }))}
                  />
                  <span>{label}</span>
                </label>
              ))}
              {opts.roundNumbers && (
                <div className="pt-2">
                  <SliderField
                    label="Decimal Precision"
                    value={opts.precision}
                    min={0}
                    max={4}
                    onChange={(v) => setOpts((o) => ({ ...o, precision: v }))}
                  />
                </div>
              )}

              <div className="border-t border-[var(--border-subtle)] pt-3">
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)]">Minified Output</span>
                  <CopyButton text={analysis.optimizedSvg} label="Copy" />
                </div>
                <pre className="max-h-40 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 font-mono text-[10px] text-[var(--text-secondary)] studio-scrollbar">
                  {analysis.optimizedSvg}
                </pre>
              </div>
            </div>
          </SectionCard>
        </div>
      )}

      {tab === 'paths' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <SectionCard title="DOM Structure & Colors">
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg bg-[var(--bg-elevated)] p-2.5">
                  <div className="text-[10px] text-[var(--text-muted)]">ViewBox</div>
                  <div className="font-mono font-semibold text-[var(--text-primary)]">{analysis.viewBox}</div>
                </div>
                <div className="rounded-lg bg-[var(--bg-elevated)] p-2.5">
                  <div className="text-[10px] text-[var(--text-muted)]">Size Attr</div>
                  <div className="font-mono font-semibold text-[var(--text-primary)]">
                    {analysis.width} × {analysis.height}
                  </div>
                </div>
              </div>
              <div>
                <div className="mb-1.5 font-semibold text-[var(--text-secondary)]">Elements</div>
                <div className="flex flex-wrap gap-1.5">
                  {analysis.elementCounts.map((e) => (
                    <span key={e.tag} className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px]">
                      &lt;{e.tag}&gt; ×{e.count}
                    </span>
                  ))}
                </div>
              </div>
              <div>
                <div className="mb-1.5 font-semibold text-[var(--text-secondary)]">Detected Colors</div>
                <div className="flex flex-wrap gap-1.5">
                  {analysis.colors.length === 0 ? (
                    <span className="text-[var(--text-muted)]">None</span>
                  ) : (
                    analysis.colors.map((c) => (
                      <span
                        key={c}
                        className="inline-flex items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px]"
                      >
                        <span className="h-3 w-3 rounded-sm border border-black/15" style={{ backgroundColor: c }} />
                        {c}
                      </span>
                    ))
                  )}
                </div>
              </div>
            </div>
          </SectionCard>

          <SectionCard
            title="Path Command Breakdown"
            subtitle="Structured M/L/H/V/C/S/Q/T/A/Z parser"
            className="lg:col-span-2"
          >
            {analysis.paths.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No &lt;path&gt; elements found in this SVG.</p>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5">
                  {analysis.paths.map((p, idx) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedPathIdx(idx);
                        setSelectedCmdIdx(null);
                      }}
                      className={`cursor-pointer rounded-md border px-2.5 py-1 font-mono text-xs ${
                        selectedPathIdx === idx
                          ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                          : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      #{p.id} ({p.commands.length})
                    </button>
                  ))}
                </div>

                {activePath && (
                  <div className="max-h-72 overflow-auto rounded-lg border border-[var(--border-subtle)] studio-scrollbar">
                    <table className="min-w-full divide-y divide-[var(--border-subtle)] text-left text-xs">
                      <thead className="sticky top-0 bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                        <tr>
                          <th className="px-3 py-2 font-semibold">#</th>
                          <th className="px-3 py-2 font-semibold">Cmd</th>
                          <th className="px-3 py-2 font-semibold">Operation</th>
                          <th className="px-3 py-2 font-semibold">Coordinates</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {activePath.commands.map((c) => (
                          <tr
                            key={c.index}
                            onClick={() => setSelectedCmdIdx(c.index)}
                            className={`cursor-pointer ${
                              selectedCmdIdx === c.index
                                ? 'bg-[var(--bg-elevated)] font-semibold'
                                : 'hover:bg-[var(--bg-elevated)]/60'
                            }`}
                          >
                            <td className="px-3 py-1.5 tabular-nums text-[var(--text-muted)]">{c.index + 1}</td>
                            <td className="px-3 py-1.5 font-mono font-bold text-[var(--text-primary)]">{c.cmd}</td>
                            <td className="px-3 py-1.5 text-[var(--text-secondary)]">{c.label}</td>
                            <td className="px-3 py-1.5 font-mono text-[11px] text-[var(--text-primary)]">
                              {c.args.length > 0 ? c.args.join(', ') : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {tab === 'export' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <SectionCard
            title="React TSX Component"
            className="lg:col-span-2"
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={componentName}
                  onChange={(e) => setComponentName(e.target.value)}
                  className="w-40 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1 font-mono text-xs text-[var(--text-primary)]"
                />
                <CopyButton text={reactCode} label="Copy TSX" />
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => {
                    downloadText(reactCode, `${componentName || 'CustomIcon'}.tsx`, 'text/plain');
                    toast(`Downloaded ${componentName || 'CustomIcon'}.tsx`, { kind: 'success' });
                  }}
                >
                  .tsx
                </ActionButton>
              </div>
            }
          >
            <pre className="max-h-80 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-primary)] studio-scrollbar">
              {reactCode}
            </pre>
          </SectionCard>

          <SectionCard title="Rasterize to PNG">
            <div className="space-y-3 text-xs">
              <div>
                <div className="mb-1.5 font-medium text-[var(--text-secondary)]">Resolution Scale</div>
                <div className="flex gap-1.5">
                  {([1, 2, 4] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setPngScale(s)}
                      className={`flex-1 cursor-pointer rounded border py-1 font-mono ${
                        pngScale === s
                          ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                          : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {s}×
                    </button>
                  ))}
                </div>
              </div>
              <label className="flex items-center gap-2 text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={pngTransparent}
                  onChange={(e) => setPngTransparent(e.target.checked)}
                />
                Transparent background
              </label>
              {!pngTransparent && (
                <div className="flex items-center justify-between">
                  <span className="text-[var(--text-secondary)]">Fill Color</span>
                  <input
                    type="color"
                    value={pngBg}
                    onChange={(e) => setPngBg(e.target.value)}
                    className="h-7 w-10 cursor-pointer rounded border border-[var(--border-subtle)] bg-transparent"
                  />
                </div>
              )}
              <ActionButton
                variant="primary"
                size="md"
                className="w-full"
                icon={<Download className="h-4 w-4" />}
                onClick={() => void handleDownloadPng()}
              >
                Download {pngScale}× PNG
              </ActionButton>
            </div>
          </SectionCard>
        </div>
      )}
    </ToolShell>
  );
}
