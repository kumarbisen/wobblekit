import { useMemo, useState } from 'react';
import { Download, Plus, Shuffle, Trash2 } from 'lucide-react';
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
  GRADIENT_PRESETS,
  SHADOW_PRESETS,
  buildBlobPath,
  buildBlobSvg,
  buildBorderRadiusValue,
  buildGlassCss,
  buildGradientValue,
  buildShadowValue,
  type BlobConfig,
  type GlassConfig,
  type GradientConfig,
  type GradientType,
  type ShadowLayer,
} from './engine';

type VisualTab = 'gradient' | 'shadow' | 'glass' | 'blob';

export default function CssVisualGeneratorTool() {
  const { toast } = useToast();
  const [tab, setTab] = useState<VisualTab>('gradient');

  const [gradient, setGradient] = useState<GradientConfig>(GRADIENT_PRESETS[0].config);
  const [shadows, setShadows] = useState<ShadowLayer[]>(SHADOW_PRESETS[0].layers);
  const [glass, setGlass] = useState<GlassConfig>({
    blur: 14,
    opacity: 22,
    saturation: 140,
    borderOpacity: 35,
    borderWidth: 1,
    radius: 20,
    tintHex: '#ffffff',
    backdrop: 'shapes',
  });
  const [blob, setBlob] = useState<BlobConfig>({
    mode: 'blob',
    tlH: 38,
    trH: 62,
    brH: 48,
    blH: 52,
    tlV: 60,
    trV: 36,
    brV: 64,
    blV: 40,
    linked: false,
    points: 8,
    variance: 24,
    seed: 42,
    fillHex: '#0a0a0a',
    strokeOnly: false,
  });

  const gradientVal = useMemo(() => buildGradientValue(gradient), [gradient]);
  const shadowVal = useMemo(() => buildShadowValue(shadows), [shadows]);
  const glassOut = useMemo(() => buildGlassCss(glass), [glass]);
  const radiusVal = useMemo(() => buildBorderRadiusValue(blob), [blob]);
  const blobPath = useMemo(() => buildBlobPath(blob.points, blob.variance, blob.seed), [blob.points, blob.variance, blob.seed]);
  const blobSvg = useMemo(() => buildBlobSvg(blob), [blob]);

  const handleLoadSample = () => {
    if (tab === 'gradient') {
      const idx = (GRADIENT_PRESETS.findIndex((p) => p.config.type === gradient.type && p.config.angle === gradient.angle) + 1) % GRADIENT_PRESETS.length;
      setGradient(GRADIENT_PRESETS[idx].config);
      toast(`Applied gradient: ${GRADIENT_PRESETS[idx].name}`, { kind: 'info' });
    } else if (tab === 'shadow') {
      setShadows(SHADOW_PRESETS[0].layers);
      toast('Loaded layered elevation shadows', { kind: 'info' });
    } else if (tab === 'glass') {
      setGlass({ blur: 16, opacity: 18, saturation: 160, borderOpacity: 40, borderWidth: 1, radius: 24, tintHex: '#ffffff', backdrop: 'shapes' });
      toast('Loaded frosted glass preset', { kind: 'info' });
    } else {
      setBlob((b) => ({ ...b, seed: Math.floor(Math.random() * 99999) + 1 }));
      toast('Randomized organic blob', { kind: 'info' });
    }
  };

  return (
    <ToolShell
      title="CSS Gradient, Shadow, Glass & Blob Lab"
      description="Build multi-stop gradients, layered box-shadows, frosted glassmorphism cards, asymmetric radii, and organic SVG blobs with instant CSS & Tailwind output."
      badge="Design Suite"
      worksOfflineInstant
      onLoadSample={handleLoadSample}
      sampleLabel="Load Demo Preset"
    >
      <Tabs<VisualTab>
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'gradient', label: 'Gradient' },
          { id: 'shadow', label: 'Box-Shadow' },
          { id: 'glass', label: 'Glassmorphism' },
          { id: 'blob', label: 'Radius & Blob' },
        ]}
      />

      {/* TAB 1: GRADIENT */}
      {tab === 'gradient' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <SectionCard title="Live Gradient Stage">
              <div
                className="h-64 w-full rounded-xl border border-[var(--border-subtle)]"
                style={{ backgroundImage: gradientVal }}
              />
              <div className="mt-3 flex flex-wrap gap-1.5">
                {GRADIENT_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => setGradient(p.config)}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    <span className="h-3 w-5 rounded-sm border border-black/15" style={{ backgroundImage: buildGradientValue(p.config) }} />
                    {p.name}
                  </button>
                ))}
              </div>
            </SectionCard>

            <SectionCard
              title="Generated CSS & Tailwind"
              actions={
                <CopyButton text={`background-image: ${gradientVal};`} label="Copy CSS" />
              }
            >
              <pre className="overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-primary)] studio-scrollbar">
                {`background-image: ${gradientVal};`}
              </pre>
            </SectionCard>
          </div>

          <SectionCard
            title="Gradient Controls"
            actions={
              <ActionButton
                variant="secondary"
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() =>
                  setGradient((g) => ({
                    ...g,
                    stops: [
                      ...g.stops,
                      { id: `s-${Date.now()}`, color: '#737373', opacity: 100, position: 50 },
                    ],
                  }))
                }
              >
                Stop
              </ActionButton>
            }
          >
            <div className="space-y-3">
              <div className="flex gap-1">
                {(['linear', 'radial', 'conic'] as GradientType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setGradient((g) => ({ ...g, type: t }))}
                    className={`flex-1 cursor-pointer rounded border py-1 text-xs font-medium capitalize ${
                      gradient.type === t
                        ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>

              {(gradient.type === 'linear' || gradient.type === 'conic') && (
                <SliderField
                  label="Angle"
                  value={gradient.angle}
                  min={0}
                  max={360}
                  unit="°"
                  onChange={(v) => setGradient((g) => ({ ...g, angle: v }))}
                />
              )}
              {(gradient.type === 'radial' || gradient.type === 'conic') && (
                <>
                  <SliderField
                    label="Center X"
                    value={gradient.centerX}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(v) => setGradient((g) => ({ ...g, centerX: v }))}
                  />
                  <SliderField
                    label="Center Y"
                    value={gradient.centerY}
                    min={0}
                    max={100}
                    unit="%"
                    onChange={(v) => setGradient((g) => ({ ...g, centerY: v }))}
                  />
                </>
              )}
              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={gradient.repeating}
                  onChange={(e) => setGradient((g) => ({ ...g, repeating: e.target.checked }))}
                />
                Repeating gradient
              </label>

              <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                {gradient.stops.map((st, idx) => (
                  <div key={st.id} className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="color"
                          value={st.color}
                          onChange={(e) =>
                            setGradient((g) => ({
                              ...g,
                              stops: g.stops.map((s) => (s.id === st.id ? { ...s, color: e.target.value } : s)),
                            }))
                          }
                          className="h-6 w-8 cursor-pointer rounded border border-[var(--border-subtle)] bg-transparent"
                        />
                        <span className="font-mono text-[11px] text-[var(--text-secondary)]">Stop {idx + 1}</span>
                      </div>
                      {gradient.stops.length > 2 && (
                        <button
                          type="button"
                          onClick={() => setGradient((g) => ({ ...g, stops: g.stops.filter((s) => s.id !== st.id) }))}
                          className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          aria-label="Remove stop"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    <SliderField
                      label="Position"
                      value={st.position}
                      min={0}
                      max={100}
                      unit="%"
                      onChange={(v) =>
                        setGradient((g) => ({
                          ...g,
                          stops: g.stops.map((s) => (s.id === st.id ? { ...s, position: v } : s)),
                        }))
                      }
                    />
                    <SliderField
                      label="Opacity"
                      value={st.opacity}
                      min={0}
                      max={100}
                      unit="%"
                      onChange={(v) =>
                        setGradient((g) => ({
                          ...g,
                          stops: g.stops.map((s) => (s.id === st.id ? { ...s, opacity: v } : s)),
                        }))
                      }
                    />
                  </div>
                ))}
              </div>
            </div>
          </SectionCard>
        </div>
      )}

      {/* TAB 2: BOX SHADOW */}
      {tab === 'shadow' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <SectionCard title="Shadow Preview Stage">
              <div className="flex h-64 items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[#f4f4f5] p-6">
                <div
                  className="flex h-32 w-56 items-center justify-center rounded-2xl border border-black/5 bg-white text-xs font-semibold text-neutral-900"
                  style={{ boxShadow: shadowVal }}
                >
                  Elevated Surface
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {SHADOW_PRESETS.map((p) => (
                  <button
                    key={p.name}
                    type="button"
                    onClick={() => setShadows(p.layers)}
                    className="cursor-pointer rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </SectionCard>

            <SectionCard
              title="Generated CSS"
              actions={<CopyButton text={`box-shadow: ${shadowVal};`} label="Copy CSS" />}
            >
              <pre className="overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-primary)] studio-scrollbar">
                {`box-shadow:\n    ${shadowVal};`}
              </pre>
            </SectionCard>
          </div>

          <SectionCard
            title="Shadow Layers"
            actions={
              <ActionButton
                variant="secondary"
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() =>
                  setShadows((prev) => [
                    ...prev,
                    { id: `l-${Date.now()}`, x: 0, y: 12, blur: 24, spread: -4, color: '#000000', opacity: 14, inset: false, enabled: true },
                  ])
                }
              >
                Layer
              </ActionButton>
            }
          >
            <div className="max-h-[480px] space-y-3 overflow-auto pr-1 studio-scrollbar">
              {shadows.map((layer, idx) => (
                <div key={layer.id} className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <label className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                      <input
                        type="checkbox"
                        checked={layer.enabled}
                        onChange={(e) => setShadows((s) => s.map((l) => (l.id === layer.id ? { ...l, enabled: e.target.checked } : l)))}
                      />
                      Layer {idx + 1}
                    </label>
                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={layer.inset}
                          onChange={(e) => setShadows((s) => s.map((l) => (l.id === layer.id ? { ...l, inset: e.target.checked } : l)))}
                        />
                        inset
                      </label>
                      <input
                        type="color"
                        value={layer.color}
                        onChange={(e) => setShadows((s) => s.map((l) => (l.id === layer.id ? { ...l, color: e.target.value } : l)))}
                        className="h-5 w-7 cursor-pointer rounded border border-[var(--border-subtle)] bg-transparent"
                      />
                      {shadows.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setShadows((s) => s.filter((l) => l.id !== layer.id))}
                          className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          aria-label="Remove layer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <SliderField label="Offset X" value={layer.x} min={-48} max={48} unit="px" onChange={(v) => setShadows((s) => s.map((l) => (l.id === layer.id ? { ...l, x: v } : l)))} />
                  <SliderField label="Offset Y" value={layer.y} min={-48} max={48} unit="px" onChange={(v) => setShadows((s) => s.map((l) => (l.id === layer.id ? { ...l, y: v } : l)))} />
                  <SliderField label="Blur" value={layer.blur} min={0} max={96} unit="px" onChange={(v) => setShadows((s) => s.map((l) => (l.id === layer.id ? { ...l, blur: v } : l)))} />
                  <SliderField label="Spread" value={layer.spread} min={-32} max={32} unit="px" onChange={(v) => setShadows((s) => s.map((l) => (l.id === layer.id ? { ...l, spread: v } : l)))} />
                  <SliderField label="Opacity" value={layer.opacity} min={0} max={100} unit="%" onChange={(v) => setShadows((s) => s.map((l) => (l.id === layer.id ? { ...l, opacity: v } : l)))} />
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      )}

      {/* TAB 3: GLASSMORPHISM */}
      {tab === 'glass' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <SectionCard title="Frosted Glass Stage">
              <div className="relative flex h-72 items-center justify-center overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[#0f0f11]">
                {glass.backdrop === 'shapes' && (
                  <>
                    <div className="absolute -left-8 top-6 h-40 w-40 rounded-full bg-white/80" />
                    <div className="absolute bottom-4 right-10 h-36 w-36 rounded-2xl bg-neutral-400/80 rotate-12" />
                    <div className="absolute left-1/2 top-1/2 h-44 w-44 -translate-x-1/2 -translate-y-1/2 rounded-full bg-indigo-500/75" />
                  </>
                )}
                {glass.backdrop === 'grid' && (
                  <div
                    className="absolute inset-0 opacity-60"
                    style={{
                      backgroundImage: 'linear-gradient(to right, rgba(255,255,255,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.22) 1px, transparent 1px)',
                      backgroundSize: '28px 28px',
                    }}
                  />
                )}
                {glass.backdrop === 'typography' && (
                  <div className="select-none text-center text-6xl font-black tracking-tighter text-white/75">
                    GLASS
                    <br />
                    SYSTEM
                  </div>
                )}

                <div
                  className="relative z-10 flex w-72 flex-col gap-1 p-6 text-white shadow-2xl"
                  style={glassOut.inlineStyle}
                >
                  <div className="text-sm font-semibold">Frosted Panel</div>
                  <div className="text-xs opacity-80">
                    backdrop-filter: blur({glass.blur}px) saturate({glass.saturation}%)
                  </div>
                </div>
              </div>
              <div className="mt-3 flex gap-1.5">
                {(['shapes', 'grid', 'typography'] as const).map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => setGlass((g) => ({ ...g, backdrop: b }))}
                    className={`cursor-pointer rounded border px-2.5 py-1 text-xs capitalize ${
                      glass.backdrop === b
                        ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </SectionCard>

            <SectionCard title="CSS & Tailwind Output" actions={<CopyButton text={glassOut.css} label="Copy CSS" />}>
              <pre className="overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-primary)]">
                {glassOut.css}
              </pre>
              <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2">
                <code className="truncate font-mono text-[11px] text-[var(--text-secondary)]">{glassOut.tailwind}</code>
                <CopyButton text={glassOut.tailwind} label="Copy TW" />
              </div>
            </SectionCard>
          </div>

          <SectionCard title="Glass Controls">
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--text-secondary)]">Tint Color</span>
                <input
                  type="color"
                  value={glass.tintHex}
                  onChange={(e) => setGlass((g) => ({ ...g, tintHex: e.target.value }))}
                  className="h-6 w-10 cursor-pointer rounded border border-[var(--border-subtle)] bg-transparent"
                />
              </div>
              <SliderField label="Backdrop Blur" value={glass.blur} min={0} max={40} unit="px" onChange={(v) => setGlass((g) => ({ ...g, blur: v }))} />
              <SliderField label="Surface Opacity" value={glass.opacity} min={0} max={80} unit="%" onChange={(v) => setGlass((g) => ({ ...g, opacity: v }))} />
              <SliderField label="Saturation" value={glass.saturation} min={50} max={220} unit="%" onChange={(v) => setGlass((g) => ({ ...g, saturation: v }))} />
              <SliderField label="Border Opacity" value={glass.borderOpacity} min={0} max={100} unit="%" onChange={(v) => setGlass((g) => ({ ...g, borderOpacity: v }))} />
              <SliderField label="Border Width" value={glass.borderWidth} min={0} max={4} unit="px" onChange={(v) => setGlass((g) => ({ ...g, borderWidth: v }))} />
              <SliderField label="Corner Radius" value={glass.radius} min={0} max={40} unit="px" onChange={(v) => setGlass((g) => ({ ...g, radius: v }))} />
            </div>
          </SectionCard>
        </div>
      )}

      {/* TAB 4: BORDER RADIUS & ORGANIC BLOB */}
      {tab === 'blob' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <SectionCard
              title={blob.mode === 'blob' ? 'Organic SVG Blob Preview' : 'Asymmetric Border-Radius Preview'}
              actions={
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBlob((b) => ({ ...b, mode: 'blob' }))}
                    className={`cursor-pointer rounded border px-2.5 py-1 text-xs ${
                      blob.mode === 'blob'
                        ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    SVG Blob
                  </button>
                  <button
                    type="button"
                    onClick={() => setBlob((b) => ({ ...b, mode: 'radius' }))}
                    className={`cursor-pointer rounded border px-2.5 py-1 text-xs ${
                      blob.mode === 'radius'
                        ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    CSS Radius
                  </button>
                </div>
              }
            >
              <div className="flex h-72 items-center justify-center rounded-xl border border-[var(--border-subtle)] studio-checkerboard">
                {blob.mode === 'blob' ? (
                  <svg viewBox="0 0 240 240" className="h-56 w-56">
                    <path
                      d={blobPath}
                      fill={blob.strokeOnly ? 'none' : blob.fillHex}
                      stroke={blob.strokeOnly ? blob.fillHex : 'none'}
                      strokeWidth={3}
                    />
                  </svg>
                ) : (
                  <div
                    className="h-52 w-52 border border-black/15"
                    style={{ backgroundColor: blob.fillHex, borderRadius: radiusVal }}
                  />
                )}
              </div>
            </SectionCard>

            <SectionCard
              title={blob.mode === 'blob' ? 'Export SVG Markup' : 'Generated border-radius CSS'}
              actions={
                <div className="flex gap-2">
                  <CopyButton
                    text={blob.mode === 'blob' ? blobSvg : `border-radius: ${radiusVal};`}
                    label={blob.mode === 'blob' ? 'Copy SVG' : 'Copy CSS'}
                  />
                  {blob.mode === 'blob' && (
                    <ActionButton
                      variant="primary"
                      size="sm"
                      icon={<Download className="h-3.5 w-3.5" />}
                      onClick={() => {
                        downloadText(blobSvg, `blob-${blob.seed}.svg`, 'image/svg+xml');
                        toast(`Downloaded blob-${blob.seed}.svg`, { kind: 'success' });
                      }}
                    >
                      .svg
                    </ActionButton>
                  )}
                </div>
              }
            >
              <pre className="max-h-48 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-primary)] studio-scrollbar">
                {blob.mode === 'blob' ? blobSvg : `border-radius: ${radiusVal};`}
              </pre>
            </SectionCard>
          </div>

          <SectionCard title="Shape Controls">
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[var(--text-secondary)]">Fill Color</span>
                <input
                  type="color"
                  value={blob.fillHex}
                  onChange={(e) => setBlob((b) => ({ ...b, fillHex: e.target.value }))}
                  className="h-6 w-10 cursor-pointer rounded border border-[var(--border-subtle)] bg-transparent"
                />
              </div>

              {blob.mode === 'blob' ? (
                <>
                  <SliderField label="Vertices" value={blob.points} min={4} max={14} onChange={(v) => setBlob((b) => ({ ...b, points: v }))} />
                  <SliderField label="Organic Variance" value={blob.variance} min={5} max={45} unit="%" onChange={(v) => setBlob((b) => ({ ...b, variance: v }))} />
                  <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={blob.strokeOnly}
                      onChange={(e) => setBlob((b) => ({ ...b, strokeOnly: e.target.checked }))}
                    />
                    Outline stroke only
                  </label>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    icon={<Shuffle className="h-3.5 w-3.5" />}
                    onClick={() => setBlob((b) => ({ ...b, seed: Math.floor(Math.random() * 99999) + 1 }))}
                  >
                    Randomize Shape
                  </ActionButton>
                </>
              ) : (
                <>
                  <SliderField label="Top-Left H" value={blob.tlH} min={0} max={100} unit="%" onChange={(v) => setBlob((b) => ({ ...b, tlH: v }))} />
                  <SliderField label="Top-Right H" value={blob.trH} min={0} max={100} unit="%" onChange={(v) => setBlob((b) => ({ ...b, trH: v }))} />
                  <SliderField label="Bottom-Right H" value={blob.brH} min={0} max={100} unit="%" onChange={(v) => setBlob((b) => ({ ...b, brH: v }))} />
                  <SliderField label="Bottom-Left H" value={blob.blH} min={0} max={100} unit="%" onChange={(v) => setBlob((b) => ({ ...b, blH: v }))} />
                  <div className="border-t border-[var(--border-subtle)] pt-2 space-y-2">
                    <SliderField label="Top-Left V" value={blob.tlV} min={0} max={100} unit="%" onChange={(v) => setBlob((b) => ({ ...b, tlV: v }))} />
                    <SliderField label="Top-Right V" value={blob.trV} min={0} max={100} unit="%" onChange={(v) => setBlob((b) => ({ ...b, trV: v }))} />
                    <SliderField label="Bottom-Right V" value={blob.brV} min={0} max={100} unit="%" onChange={(v) => setBlob((b) => ({ ...b, brV: v }))} />
                    <SliderField label="Bottom-Left V" value={blob.blV} min={0} max={100} unit="%" onChange={(v) => setBlob((b) => ({ ...b, blV: v }))} />
                  </div>
                </>
              )}
            </div>
          </SectionCard>
        </div>
      )}
    </ToolShell>
  );
}
