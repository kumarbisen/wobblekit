import { useMemo, useState } from 'react';
import { ArrowLeftRight, Download } from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  SectionCard,
  SliderField,
  StatCard,
  Tabs,
  ToolShell,
  downloadText,
  useToast,
} from '../../../../core';
import {
  COLOR_DEMO_PRESETS,
  CVD_META,
  buildPaletteExports,
  formatCmyk,
  formatHsl,
  formatHsv,
  formatOklch,
  formatRgb,
  generateHarmonies,
  generateShadeScale,
  getContrast,
  hexToRgb,
  hslToRgb,
  oklchToRgb,
  parseAnyColor,
  pickReadableText,
  rgbToCmyk,
  rgbToHex,
  rgbToHsl,
  rgbToHsv,
  rgbToOklch,
  simulateCvdHex,
  type CvdType,
} from './engine';

type DesignTab = 'palette' | 'contrast' | 'export';
type ExportFmt = 'css' | 'tailwind' | 'json';

export default function ColorPaletteWcagTool() {
  const { toast } = useToast();

  const [tab, setTab] = useState<DesignTab>('palette');
  const [brandHex, setBrandHex] = useState('#171717');
  const [colorInput, setColorInput] = useState('#171717');
  const [tokenName, setTokenName] = useState('brand');
  const [fgHex, setFgHex] = useState('#0A0A0A');
  const [bgHex, setBgHex] = useState('#FAFAFA');
  const [cvd, setCvd] = useState<CvdType>('normal');
  const [exportFmt, setExportFmt] = useState<ExportFmt>('css');

  const rgb = useMemo(() => hexToRgb(brandHex) ?? { r: 23, g: 23, b: 23 }, [brandHex]);
  const hsl = useMemo(() => rgbToHsl(rgb), [rgb]);
  const hsv = useMemo(() => rgbToHsv(rgb), [rgb]);
  const cmyk = useMemo(() => rgbToCmyk(rgb), [rgb]);
  const oklch = useMemo(() => rgbToOklch(rgb), [rgb]);

  const scale = useMemo(() => generateShadeScale(brandHex), [brandHex]);
  const harmonies = useMemo(() => generateHarmonies(brandHex), [brandHex]);
  const exportsObj = useMemo(() => buildPaletteExports(scale, tokenName), [scale, tokenName]);

  const simFg = useMemo(() => simulateCvdHex(fgHex, cvd), [fgHex, cvd]);
  const simBg = useMemo(() => simulateCvdHex(bgHex, cvd), [bgHex, cvd]);
  const ratio = useMemo(() => getContrast(fgHex, bgHex), [fgHex, bgHex]);
  const simRatio = useMemo(() => getContrast(simFg, simBg), [simFg, simBg]);

  const applyHex = (hex: string) => {
    const clean = hex.toUpperCase();
    setBrandHex(clean);
    setColorInput(clean);
  };

  const handleParseInput = (val: string) => {
    setColorInput(val);
    const parsed = parseAnyColor(val);
    if (parsed) {
      setBrandHex(rgbToHex(parsed));
    }
  };

  const handleLoadDemo = () => {
    const nextIdx = (COLOR_DEMO_PRESETS.findIndex((p) => p.brand.toUpperCase() === brandHex.toUpperCase()) + 1) % COLOR_DEMO_PRESETS.length;
    const preset = COLOR_DEMO_PRESETS[nextIdx];
    applyHex(preset.brand);
    setFgHex(preset.fg);
    setBgHex(preset.bg);
    toast(`Loaded preset: ${preset.name}`, { kind: 'info' });
  };

  const formats = [
    { label: 'HEX', value: brandHex.toUpperCase() },
    { label: 'RGB', value: formatRgb(rgb) },
    { label: 'HSL', value: formatHsl(hsl) },
    { label: 'HSV', value: formatHsv(hsv) },
    { label: 'CMYK', value: formatCmyk(cmyk) },
    { label: 'OKLCH', value: formatOklch(oklch) },
  ];

  const activeExportText =
    exportFmt === 'css'
      ? exportsObj.cssVars
      : exportFmt === 'tailwind'
        ? exportsObj.tailwindTheme
        : exportsObj.json;

  const badge = (pass: boolean, label: string) => (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
        pass
          ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)] line-through'
      }`}
    >
      {label} {pass ? 'PASS' : 'FAIL'}
    </span>
  );

  return (
    <ToolShell
      title="Color Converter, Palette & WCAG Lab"
      description="Convert live across HEX, RGB, HSL, HSV, CMYK & OKLCH, generate perceptual 50–950 scales and harmonies, check WCAG 2.1 AA/AAA contrast, and simulate color-blindness locally."
      badge="Design Suite"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Cycle Demo Preset"
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Active Token" value={brandHex.toUpperCase()} hint={formatOklch(oklch)} />
        <StatCard label="Contrast Ratio" value={`${ratio.toFixed(2)}:1`} hint={ratio >= 7 ? 'AAA Normal' : ratio >= 4.5 ? 'AA Normal' : ratio >= 3 ? 'AA Large only' : 'Below WCAG'} />
        <StatCard label="Scale Steps" value={scale.length} hint="OKLCH 50–950 ramp" />
        <StatCard label="Vision Mode" value={CVD_META.find((m) => m.id === cvd)?.label ?? 'Normal'} hint={`Sim ${simRatio.toFixed(2)}:1`} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs<DesignTab>
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'palette', label: 'Convert & Palette' },
            { id: 'contrast', label: 'WCAG & Vision Lab' },
            { id: 'export', label: 'Export Tokens' },
          ]}
        />
        <div className="flex flex-wrap gap-1.5">
          {COLOR_DEMO_PRESETS.map((p) => (
            <button
              key={p.name}
              type="button"
              onClick={() => {
                applyHex(p.brand);
                setFgHex(p.fg);
                setBgHex(p.bg);
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
            >
              <span className="h-3 w-3 rounded-sm border border-black/15" style={{ backgroundColor: p.brand }} />
              {p.name}
            </button>
          ))}
        </div>
      </div>

      {/* Color Picker & Smart Input */}
      <SectionCard title="Base Color Input" subtitle="Accepts #hex, rgb(...), hsl(...), or oklch(...)">
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="flex items-center gap-3">
            <input
              type="color"
              value={brandHex}
              onChange={(e) => applyHex(e.target.value)}
              className="h-14 w-16 shrink-0 cursor-pointer rounded-lg border border-[var(--border-subtle)] bg-transparent p-0.5"
              aria-label="Pick base color"
            />
            <div className="min-w-0 flex-1 space-y-1.5">
              <input
                value={colorInput}
                onChange={(e) => handleParseInput(e.target.value)}
                placeholder="#171717 or oklch(55% 0.16 250)"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
              />
              <div className="flex gap-1.5">
                <ActionButton variant="secondary" size="sm" onClick={() => setFgHex(brandHex)}>
                  Use as FG
                </ActionButton>
                <ActionButton variant="secondary" size="sm" onClick={() => setBgHex(brandHex)}>
                  Use as BG
                </ActionButton>
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <SliderField
              label="OKLCH Lightness"
              value={Math.round(oklch.l * 100)}
              min={10}
              max={98}
              unit="%"
              onChange={(v) => applyHex(rgbToHex(oklchToRgb({ ...oklch, l: v / 100 })))}
            />
            <SliderField
              label="OKLCH Chroma"
              value={Math.round(oklch.c * 1000) / 1000}
              min={0}
              max={0.34}
              step={0.005}
              onChange={(v) => applyHex(rgbToHex(oklchToRgb({ ...oklch, c: v })))}
            />
          </div>

          <div className="space-y-2">
            <SliderField
              label="Hue Angle"
              value={hsl.h}
              min={0}
              max={360}
              unit="°"
              onChange={(v) => applyHex(rgbToHex(hslToRgb({ ...hsl, h: v })))}
            />
            <SliderField
              label="HSL Saturation"
              value={hsl.s}
              min={0}
              max={100}
              unit="%"
              onChange={(v) => applyHex(rgbToHex(hslToRgb({ ...hsl, s: v })))}
            />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {formats.map((f) => (
            <div
              key={f.label}
              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2"
            >
              <div className="min-w-0">
                <div className="text-[10px] font-semibold text-[var(--text-muted)]">{f.label}</div>
                <div className="truncate font-mono text-xs text-[var(--text-primary)]">{f.value}</div>
              </div>
              <CopyButton text={f.value} label="Copy" />
            </div>
          ))}
        </div>
      </SectionCard>

      {tab === 'palette' && (
        <div className="space-y-4">
          <SectionCard
            title="Perceptual 50–950 Shade Scale (OKLCH)"
            subtitle="Click any swatch to copy its hex or inspect vision simulation below"
          >
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6 lg:grid-cols-11">
              {scale.map((s) => {
                const shownHex = simulateCvdHex(s.hex, cvd);
                return (
                  <button
                    key={s.step}
                    type="button"
                    onClick={() => {
                      applyHex(s.hex);
                      toast(`Selected ${s.step}: ${s.hex}`, { kind: 'info' });
                    }}
                    className="group cursor-pointer overflow-hidden rounded-lg border border-[var(--border-subtle)] text-left transition hover:border-[var(--border-strong)]"
                  >
                    <div
                      className="flex h-16 items-end justify-between p-1.5 text-[10px] font-semibold"
                      style={{ backgroundColor: shownHex, color: pickReadableText(shownHex) }}
                    >
                      <span>{s.step}</span>
                    </div>
                    <div className="bg-[var(--bg-surface)] px-1.5 py-1 font-mono text-[10px] text-[var(--text-secondary)]">
                      {s.hex}
                    </div>
                  </button>
                );
              })}
            </div>
          </SectionCard>

          <SectionCard title="Color Harmonies (OKLCH Hue Rotations)">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {harmonies.map((h) => (
                <div
                  key={h.name}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3"
                >
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[var(--text-primary)]">{h.name}</div>
                      <div className="text-[10px] text-[var(--text-muted)]">{h.description}</div>
                    </div>
                    <CopyButton text={h.colors.join(', ')} label="Copy" />
                  </div>
                  <div className="flex overflow-hidden rounded-lg border border-black/10">
                    {h.colors.map((hex, i) => (
                      <button
                        key={`${h.name}-${i}`}
                        type="button"
                        title={hex}
                        onClick={() => applyHex(hex)}
                        className="h-12 flex-1 cursor-pointer transition hover:opacity-90"
                        style={{ backgroundColor: simulateCvdHex(hex, cvd) }}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>
      )}

      {tab === 'contrast' && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard
              title="WCAG 2.1 Contrast Checker"
              actions={
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const tmp = fgHex;
                    setFgHex(bgHex);
                    setBgHex(tmp);
                  }}
                  icon={<ArrowLeftRight className="h-3.5 w-3.5" />}
                >
                  Swap
                </ActionButton>
              }
            >
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-[var(--text-secondary)]">Foreground</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={fgHex}
                      onChange={(e) => setFgHex(e.target.value.toUpperCase())}
                      className="h-9 w-10 cursor-pointer rounded border border-[var(--border-subtle)] bg-transparent p-0.5"
                    />
                    <input
                      value={fgHex}
                      onChange={(e) => {
                        const p = parseAnyColor(e.target.value);
                        if (p) setFgHex(rgbToHex(p));
                      }}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                </label>
                <label className="space-y-1 text-xs">
                  <span className="font-medium text-[var(--text-secondary)]">Background</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={bgHex}
                      onChange={(e) => setBgHex(e.target.value.toUpperCase())}
                      className="h-9 w-10 cursor-pointer rounded border border-[var(--border-subtle)] bg-transparent p-0.5"
                    />
                    <input
                      value={bgHex}
                      onChange={(e) => {
                        const p = parseAnyColor(e.target.value);
                        if (p) setBgHex(rgbToHex(p));
                      }}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                    />
                  </div>
                </label>
              </div>

              <div className="mt-4 flex flex-wrap gap-1.5">
                {badge(ratio >= 4.5, 'Normal AA (4.5:1)')}
                {badge(ratio >= 7, 'Normal AAA (7:1)')}
                {badge(ratio >= 3, 'Large AA (3:1)')}
                {badge(ratio >= 4.5, 'Large AAA (4.5:1)')}
                {badge(ratio >= 3, 'UI / Icons (3:1)')}
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => setFgHex(pickReadableText(bgHex))}
                >
                  Auto-Pick Safe Foreground
                </ActionButton>
              </div>
            </SectionCard>

            <SectionCard title="Live Accessibility Specimen" subtitle={`Active view: ${cvd}`}>
              <div
                className="rounded-xl border border-[var(--border-subtle)] p-5 transition-colors"
                style={{ backgroundColor: simBg, color: simFg }}
              >
                <div className="text-2xl font-bold tracking-tight">Large Heading Specimen (24px)</div>
                <p className="mt-2 text-sm leading-relaxed">
                  Readable interfaces depend on luminance contrast rather than hue alone. This specimen updates live as you adjust foreground, background, or vision deficiency simulations.
                </p>
                <div className="mt-4 inline-flex items-center rounded-lg border px-3 py-1.5 text-xs font-semibold" style={{ borderColor: simFg }}>
                  UI Button Control • {simRatio.toFixed(2)}:1
                </div>
              </div>
            </SectionCard>
          </div>

          <SectionCard title="Color-Blindness Simulation Strip" subtitle="Select any mode to simulate across swatches and specimens">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
              {CVD_META.map((m) => {
                const active = cvd === m.id;
                const sFg = simulateCvdHex(fgHex, m.id);
                const sBg = simulateCvdHex(bgHex, m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setCvd(m.id)}
                    className={`cursor-pointer rounded-xl border p-2.5 text-left transition ${
                      active
                        ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-muted)]'
                    }`}
                  >
                    <div className="flex h-8 overflow-hidden rounded-md border border-black/10">
                      <div className="flex-1" style={{ backgroundColor: simulateCvdHex(brandHex, m.id) }} />
                      <div className="flex-1" style={{ backgroundColor: sFg }} />
                      <div className="flex-1" style={{ backgroundColor: sBg }} />
                    </div>
                    <div className="mt-2 text-xs font-semibold text-[var(--text-primary)]">{m.label}</div>
                    <div className="text-[10px] text-[var(--text-muted)]">{m.note}</div>
                  </button>
                );
              })}
            </div>
          </SectionCard>
        </div>
      )}

      {tab === 'export' && (
        <SectionCard
          title="Export Design Tokens"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={tokenName}
                onChange={(e) => setTokenName(e.target.value)}
                placeholder="Token prefix"
                className="w-28 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1 text-xs font-mono text-[var(--text-primary)]"
              />
              <CopyButton text={activeExportText} label="Copy Code" />
              <ActionButton
                variant="primary"
                size="sm"
                icon={<Download className="h-3.5 w-3.5" />}
                onClick={() => {
                  const ext = exportFmt === 'json' ? 'json' : 'css';
                  downloadText(activeExportText, `${tokenName || 'brand'}-palette.${ext}`, exportFmt === 'json' ? 'application/json' : 'text/css');
                  toast(`Downloaded ${tokenName || 'brand'}-palette.${ext}`, { kind: 'success' });
                }}
              >
                Download
              </ActionButton>
            </div>
          }
        >
          <div className="mb-3 flex gap-1.5">
            {([
              ['css', 'CSS Variables'],
              ['tailwind', 'Tailwind v4 @theme'],
              ['json', 'JSON Tokens'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setExportFmt(id)}
                className={`cursor-pointer rounded-md border px-2.5 py-1 text-xs font-medium ${
                  exportFmt === id
                    ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <pre className="max-h-96 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 font-mono text-xs text-[var(--text-primary)] studio-scrollbar">
            {activeExportText}
          </pre>
        </SectionCard>
      )}
    </ToolShell>
  );
}
