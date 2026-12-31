import React, { useMemo, useRef, useState } from 'react';
import { Download, Play, Plus, Trash2 } from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  SectionCard,
  SliderField,
  Tabs,
  ToolShell,
  downloadText,
  useToast,
} from '../../../../core';
import {
  BEZIER_PRESETS,
  TYPE_RATIO_PRESETS,
  buildBezierOutputs,
  buildLayoutOutput,
  buildTypeScaleExports,
  computeTypeScale,
  type BezierConfig,
  type LayoutConfig,
} from './engine';

type LabTab = 'layout' | 'type' | 'easing';

const INITIAL_LAYOUT: LayoutConfig = {
  mode: 'grid',
  cols: 3,
  rows: 2,
  gap: 12,
  padding: 16,
  flexDir: 'row',
  flexWrap: 'wrap',
  justify: 'space-between',
  align: 'stretch',
  tiles: [
    { id: 't1', label: 'Hero', colSpan: 2, rowSpan: 1 },
    { id: 't2', label: 'Stats', colSpan: 1, rowSpan: 1 },
    { id: 't3', label: 'Nav', colSpan: 1, rowSpan: 1 },
    { id: 't4', label: 'Content', colSpan: 2, rowSpan: 1 },
  ],
};

export default function LayoutTypeScaleTool() {
  const { toast } = useToast();
  const [tab, setTab] = useState<LabTab>('layout');

  // Layout lab
  const [layout, setLayout] = useState<LayoutConfig>(INITIAL_LAYOUT);
  const [selectedTileId, setSelectedTileId] = useState<string>('t1');
  const layoutOut = useMemo(() => buildLayoutOutput(layout), [layout]);

  // Type scale lab
  const [basePx, setBasePx] = useState(16);
  const [ratio, setRatio] = useState(1.25);
  const typeSteps = useMemo(() => computeTypeScale(basePx, ratio), [basePx, ratio]);
  const typeExports = useMemo(() => buildTypeScaleExports(typeSteps, basePx, ratio), [typeSteps, basePx, ratio]);

  // Bezier lab
  const [bezier, setBezier] = useState<BezierConfig>({ x1: 0.34, y1: 1.56, x2: 0.64, y2: 1, durationMs: 700 });
  const [raceRun, setRaceRun] = useState(0);
  const [draggingHandle, setDraggingHandle] = useState<null | 'p1' | 'p2'>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const bezierOut = useMemo(() => buildBezierOutputs(bezier), [bezier]);

  const selectedTile = layout.tiles.find((t) => t.id === selectedTileId) ?? layout.tiles[0];

  const handleLoadDemo = () => {
    setLayout(INITIAL_LAYOUT);
    setBasePx(16);
    setRatio(1.333);
    setBezier({ x1: 0.34, y1: 1.56, x2: 0.64, y2: 1, durationMs: 700 });
    setRaceRun((r) => r + 1);
    toast('Loaded bento grid, Perfect 4th type scale & overshoot curve', { kind: 'info' });
  };

  // Bezier SVG coordinate helpers (0..1 mapped inside 240x240 padded box)
  const pad = 34;
  const size = 172;
  const toSvgX = (x: number) => pad + x * size;
  const toSvgY = (y: number) => pad + (1 - y) * size;

  const updateHandleFromPointer = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingHandle || !svgRef.current) return;
    const rect = svgRef.current.getBoundingClientRect();
    const viewX = ((e.clientX - rect.left) / rect.width) * 240;
    const viewY = ((e.clientY - rect.top) / rect.height) * 240;
    const nx = Math.max(0, Math.min(1, (viewX - pad) / size));
    const ny = Math.max(-0.5, Math.min(1.6, 1 - (viewY - pad) / size));
    if (draggingHandle === 'p1') setBezier((b) => ({ ...b, x1: Number(nx.toFixed(2)), y1: Number(ny.toFixed(2)) }));
    else setBezier((b) => ({ ...b, x2: Number(nx.toFixed(2)), y2: Number(ny.toFixed(2)) }));
  };

  return (
    <ToolShell
      title="CSS Grid, Flexbox, Type Scale & Easing Lab"
      description="Visually prototype bento grids and flexbox layouts, calculate modular typography scales, and drag cubic-bezier easing handles with live racing animation previews."
      badge="Design Suite"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Preset"
    >
      <Tabs<LabTab>
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'layout', label: 'Grid & Flexbox' },
          { id: 'type', label: 'Type Scale' },
          { id: 'easing', label: 'Cubic-Bezier' },
        ]}
      />

      {/* TAB 1: GRID & FLEXBOX */}
      {tab === 'layout' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <SectionCard
              title="Interactive Layout Canvas"
              subtitle="Click any tile to edit its span (in Grid mode)"
              actions={
                <div className="flex gap-1.5">
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    icon={<Plus className="h-3.5 w-3.5" />}
                    onClick={() =>
                      setLayout((l) => ({
                        ...l,
                        tiles: [...l.tiles, { id: `t-${Date.now()}`, label: `Item ${l.tiles.length + 1}`, colSpan: 1, rowSpan: 1 }],
                      }))
                    }
                  >
                    Tile
                  </ActionButton>
                </div>
              }
            >
              <div
                className="min-h-[260px] rounded-xl border border-dashed border-[var(--border-muted)] bg-[var(--bg-elevated)]"
                style={
                  layout.mode === 'grid'
                    ? {
                        display: 'grid',
                        gridTemplateColumns: `repeat(${layout.cols}, minmax(0, 1fr))`,
                        gridTemplateRows: `repeat(${layout.rows}, minmax(68px, auto))`,
                        gap: `${layout.gap}px`,
                        padding: `${layout.padding}px`,
                        alignItems: layout.align,
                      }
                    : {
                        display: 'flex',
                        flexDirection: layout.flexDir,
                        flexWrap: layout.flexWrap,
                        justifyContent: layout.justify,
                        alignItems: layout.align,
                        gap: `${layout.gap}px`,
                        padding: `${layout.padding}px`,
                      }
                }
              >
                {layout.tiles.map((t) => {
                  const isSel = t.id === selectedTileId;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setSelectedTileId(t.id)}
                      className={`flex min-h-[58px] min-w-[78px] cursor-pointer flex-col items-center justify-center rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                        isSel
                          ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                      }`}
                      style={
                        layout.mode === 'grid'
                          ? {
                              gridColumn: `span ${Math.min(t.colSpan, layout.cols)} / span ${Math.min(t.colSpan, layout.cols)}`,
                              gridRow: `span ${t.rowSpan} / span ${t.rowSpan}`,
                            }
                          : undefined
                      }
                    >
                      <span>{t.label}</span>
                      {layout.mode === 'grid' && (
                        <span className="mt-0.5 font-mono text-[10px] opacity-70">
                          {Math.min(t.colSpan, layout.cols)}×{t.rowSpan}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </SectionCard>

            <SectionCard title="Generated CSS & Tailwind" actions={<CopyButton text={layoutOut.css} label="Copy CSS" />}>
              <pre className="overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-primary)]">
                {layoutOut.css}
              </pre>
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2">
                <code className="truncate font-mono text-[11px] text-[var(--text-secondary)]">{layoutOut.tailwind}</code>
                <CopyButton text={layoutOut.tailwind} label="Copy TW" />
              </div>
            </SectionCard>
          </div>

          <SectionCard title="Container & Tile Controls">
            <div className="space-y-3">
              <div className="flex gap-1">
                {(['grid', 'flex'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setLayout((l) => ({ ...l, mode: m }))}
                    className={`flex-1 cursor-pointer rounded border py-1 text-xs font-medium uppercase ${
                      layout.mode === m
                        ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>

              {layout.mode === 'grid' ? (
                <>
                  <SliderField label="Columns" value={layout.cols} min={1} max={6} onChange={(v) => setLayout((l) => ({ ...l, cols: v }))} />
                  <SliderField label="Rows" value={layout.rows} min={1} max={6} onChange={(v) => setLayout((l) => ({ ...l, rows: v }))} />
                </>
              ) : (
                <>
                  <label className="block space-y-1 text-xs">
                    <span className="font-medium text-[var(--text-secondary)]">Direction</span>
                    <select
                      value={layout.flexDir}
                      onChange={(e) => setLayout((l) => ({ ...l, flexDir: e.target.value as LayoutConfig['flexDir'] }))}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                    >
                      <option value="row">row</option>
                      <option value="row-reverse">row-reverse</option>
                      <option value="column">column</option>
                      <option value="column-reverse">column-reverse</option>
                    </select>
                  </label>
                  <label className="block space-y-1 text-xs">
                    <span className="font-medium text-[var(--text-secondary)]">Justify Content</span>
                    <select
                      value={layout.justify}
                      onChange={(e) => setLayout((l) => ({ ...l, justify: e.target.value as LayoutConfig['justify'] }))}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                    >
                      <option value="flex-start">flex-start</option>
                      <option value="center">center</option>
                      <option value="flex-end">flex-end</option>
                      <option value="space-between">space-between</option>
                      <option value="space-around">space-around</option>
                      <option value="space-evenly">space-evenly</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={layout.flexWrap === 'wrap'}
                      onChange={(e) => setLayout((l) => ({ ...l, flexWrap: e.target.checked ? 'wrap' : 'nowrap' }))}
                    />
                    Allow flex-wrap
                  </label>
                </>
              )}

              <label className="block space-y-1 text-xs">
                <span className="font-medium text-[var(--text-secondary)]">Align Items</span>
                <select
                  value={layout.align}
                  onChange={(e) => setLayout((l) => ({ ...l, align: e.target.value as LayoutConfig['align'] }))}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="stretch">stretch</option>
                  <option value="flex-start">flex-start</option>
                  <option value="center">center</option>
                  <option value="flex-end">flex-end</option>
                </select>
              </label>

              <SliderField label="Gap" value={layout.gap} min={0} max={48} unit="px" onChange={(v) => setLayout((l) => ({ ...l, gap: v }))} />
              <SliderField label="Padding" value={layout.padding} min={0} max={48} unit="px" onChange={(v) => setLayout((l) => ({ ...l, padding: v }))} />

              {selectedTile && (
                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                  <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-primary)]">
                    <span>Selected: {selectedTile.label}</span>
                    {layout.tiles.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const rem = layout.tiles.filter((t) => t.id !== selectedTile.id);
                          setLayout((l) => ({ ...l, tiles: rem }));
                          setSelectedTileId(rem[0].id);
                        }}
                        className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        aria-label="Remove tile"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                  {layout.mode === 'grid' && (
                    <>
                      <SliderField
                        label="Col Span"
                        value={selectedTile.colSpan}
                        min={1}
                        max={layout.cols}
                        onChange={(v) => setLayout((l) => ({ ...l, tiles: l.tiles.map((t) => (t.id === selectedTile.id ? { ...t, colSpan: v } : t)) }))}
                      />
                      <SliderField
                        label="Row Span"
                        value={selectedTile.rowSpan}
                        min={1}
                        max={4}
                        onChange={(v) => setLayout((l) => ({ ...l, tiles: l.tiles.map((t) => (t.id === selectedTile.id ? { ...t, rowSpan: v } : t)) }))}
                      />
                    </>
                  )}
                </div>
              )}
            </div>
          </SectionCard>
        </div>
      )}

      {/* TAB 2: TYPE SCALE */}
      {tab === 'type' && (
        <div className="space-y-4">
          <SectionCard title="Modular Scale Parameters">
            <div className="grid gap-4 sm:grid-cols-2">
              <SliderField label="Base Body Size" value={basePx} min={12} max={24} step={0.5} unit="px" onChange={setBasePx} />
              <SliderField label="Scale Ratio" value={ratio} min={1.067} max={1.65} step={0.005} onChange={setRatio} />
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {TYPE_RATIO_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => setRatio(p.ratio)}
                  className={`cursor-pointer rounded border px-2 py-1 text-[11px] ${
                    Math.abs(ratio - p.ratio) < 0.002
                      ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </SectionCard>

          <SectionCard title="Editorial Specimen">
            <div className="divide-y divide-[var(--border-subtle)]">
              {typeSteps.map((s) => (
                <div key={s.token} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-baseline sm:justify-between">
                  <div className="shrink-0 font-mono text-[11px] text-[var(--text-muted)] sm:w-44">
                    <span className="font-semibold text-[var(--text-primary)]">--text-{s.token}</span>
                    <div>
                      {s.sizePx}px / {s.sizeRem}rem • lh {s.lineHeight}
                    </div>
                  </div>
                  <div
                    className="min-w-0 flex-1 truncate text-[var(--text-primary)]"
                    style={{
                      fontSize: `${Math.min(64, s.sizePx)}px`,
                      lineHeight: s.lineHeight,
                      letterSpacing: s.letterSpacing,
                      fontWeight: s.weight,
                    }}
                  >
                    {s.sample}
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>

          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard
              title="CSS Custom Properties"
              actions={
                <div className="flex gap-1.5">
                  <CopyButton text={typeExports.css} label="Copy" />
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    icon={<Download className="h-3.5 w-3.5" />}
                    onClick={() => downloadText(typeExports.css, 'type-scale.css', 'text/css')}
                  >
                    .css
                  </ActionButton>
                </div>
              }
            >
              <pre className="max-h-60 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-primary)] studio-scrollbar">
                {typeExports.css}
              </pre>
            </SectionCard>
            <SectionCard title="Tailwind v4 @theme" actions={<CopyButton text={typeExports.tailwind} label="Copy" />}>
              <pre className="max-h-60 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-primary)] studio-scrollbar">
                {typeExports.tailwind}
              </pre>
            </SectionCard>
          </div>
        </div>
      )}

      {/* TAB 3: CUBIC BEZIER */}
      {tab === 'easing' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <SectionCard title="Draggable Cubic-Bezier Editor" subtitle="Drag the black or outlined control handles">
            <div className="flex justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
              <svg
                ref={svgRef}
                viewBox="0 0 240 240"
                className="h-72 w-72 touch-none select-none"
                onPointerMove={updateHandleFromPointer}
                onPointerUp={() => setDraggingHandle(null)}
                onPointerLeave={() => setDraggingHandle(null)}
              >
                <rect x={pad} y={pad} width={size} height={size} fill="none" stroke="var(--border-muted)" strokeWidth={1} strokeDasharray="3 3" />
                {/* Linear reference diagonal */}
                <line x1={toSvgX(0)} y1={toSvgY(0)} x2={toSvgX(1)} y2={toSvgY(1)} stroke="var(--border-muted)" strokeWidth={1.5} strokeDasharray="4 4" />
                {/* Handle guide lines */}
                <line x1={toSvgX(0)} y1={toSvgY(0)} x2={toSvgX(bezier.x1)} y2={toSvgY(bezier.y1)} stroke="var(--text-muted)" strokeWidth={1.2} />
                <line x1={toSvgX(1)} y1={toSvgY(1)} x2={toSvgX(bezier.x2)} y2={toSvgY(bezier.y2)} stroke="var(--text-muted)" strokeWidth={1.2} />
                {/* Bezier curve */}
                <path
                  d={`M ${toSvgX(0)} ${toSvgY(0)} C ${toSvgX(bezier.x1)} ${toSvgY(bezier.y1)}, ${toSvgX(bezier.x2)} ${toSvgY(bezier.y2)}, ${toSvgX(1)} ${toSvgY(1)}`}
                  fill="none"
                  stroke="var(--text-primary)"
                  strokeWidth={3.2}
                />
                {/* Endpoints */}
                <circle cx={toSvgX(0)} cy={toSvgY(0)} r={4} fill="var(--text-muted)" />
                <circle cx={toSvgX(1)} cy={toSvgY(1)} r={4} fill="var(--text-muted)" />
                {/* P1 */}
                <circle
                  cx={toSvgX(bezier.x1)}
                  cy={toSvgY(bezier.y1)}
                  r={9}
                  fill="var(--text-primary)"
                  stroke="var(--bg-surface)"
                  strokeWidth={2}
                  className="cursor-grab active:cursor-grabbing"
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDraggingHandle('p1');
                  }}
                />
                {/* P2 */}
                <circle
                  cx={toSvgX(bezier.x2)}
                  cy={toSvgY(bezier.y2)}
                  r={9}
                  fill="var(--bg-surface)"
                  stroke="var(--text-primary)"
                  strokeWidth={2.5}
                  className="cursor-grab active:cursor-grabbing"
                  onPointerDown={(e) => {
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setDraggingHandle('p2');
                  }}
                />
              </svg>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {BEZIER_PRESETS.map((p) => (
                <button
                  key={p.name}
                  type="button"
                  onClick={() => {
                    setBezier((b) => ({ ...b, x1: p.x1, y1: p.y1, x2: p.x2, y2: p.y2 }));
                    setRaceRun((r) => r + 1);
                  }}
                  className="cursor-pointer rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                >
                  {p.name}
                </button>
              ))}
            </div>
          </SectionCard>

          <SectionCard
            title="Live Motion Race & Output"
            actions={
              <ActionButton
                variant="primary"
                size="sm"
                icon={<Play className="h-3.5 w-3.5" />}
                onClick={() => setRaceRun((r) => r + 1)}
              >
                Replay
              </ActionButton>
            }
          >
            <div className="space-y-4">
              <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
                <div>
                  <div className="mb-1 text-[11px] font-medium text-[var(--text-secondary)]">Custom Bezier</div>
                  <div className="relative h-9 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                    <div
                      key={`custom-${raceRun}`}
                      className="h-7 w-7 rounded-md bg-[var(--accent)]"
                      style={{
                        position: 'absolute',
                        top: 3,
                        left: 4,
                        animation: `wk-slide ${bezier.durationMs}ms ${bezierOut.fn} 1 both`,
                      }}
                    />
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-[11px] font-medium text-[var(--text-secondary)]">Linear Reference</div>
                  <div className="relative h-9 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                    <div
                      key={`lin-${raceRun}`}
                      className="h-7 w-7 rounded-md border border-[var(--border-strong)] bg-transparent"
                      style={{
                        position: 'absolute',
                        top: 3,
                        left: 4,
                        animation: `wk-slide ${bezier.durationMs}ms linear 1 both`,
                      }}
                    />
                  </div>
                </div>
                <style>{`@keyframes wk-slide { from { left: 4px; } to { left: calc(100% - 34px); } }`}</style>
              </div>

              <SliderField label="Duration" value={bezier.durationMs} min={150} max={2000} step={50} unit="ms" onChange={(v) => setBezier((b) => ({ ...b, durationMs: v }))} />

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2">
                  <code className="truncate font-mono text-xs text-[var(--text-primary)]">{bezierOut.css}</code>
                  <CopyButton text={bezierOut.css} label="Copy CSS" />
                </div>
                <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2">
                  <code className="truncate font-mono text-xs text-[var(--text-secondary)]">{bezierOut.tailwind}</code>
                  <CopyButton text={bezierOut.tailwind} label="Copy TW" />
                </div>
              </div>
            </div>
          </SectionCard>
        </div>
      )}
    </ToolShell>
  );
}
