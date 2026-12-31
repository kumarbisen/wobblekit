export interface GridTile {
  id: string;
  label: string;
  colSpan: number;
  rowSpan: number;
}

export interface LayoutConfig {
  mode: 'grid' | 'flex';
  cols: number;
  rows: number;
  gap: number;
  padding: number;
  flexDir: 'row' | 'row-reverse' | 'column' | 'column-reverse';
  flexWrap: 'nowrap' | 'wrap';
  justify: 'flex-start' | 'center' | 'flex-end' | 'space-between' | 'space-around' | 'space-evenly';
  align: 'stretch' | 'flex-start' | 'center' | 'flex-end';
  tiles: GridTile[];
}

export interface TypeScaleStep {
  token: string;
  sample: string;
  power: number;
  sizePx: number;
  sizeRem: number;
  lineHeight: number;
  letterSpacing: string;
  weight: number;
}

export interface BezierConfig {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  durationMs: number;
}

export const TYPE_RATIO_PRESETS: { label: string; ratio: number }[] = [
  { label: 'Minor 2nd (1.067)', ratio: 1.067 },
  { label: 'Major 2nd (1.125)', ratio: 1.125 },
  { label: 'Minor 3rd (1.200)', ratio: 1.2 },
  { label: 'Major 3rd (1.250)', ratio: 1.25 },
  { label: 'Perfect 4th (1.333)', ratio: 1.333 },
  { label: 'Aug. 4th (1.414)', ratio: 1.414 },
  { label: 'Perfect 5th (1.500)', ratio: 1.5 },
  { label: 'Golden (1.618)', ratio: 1.618 },
];

export const BEZIER_PRESETS: { name: string; x1: number; y1: number; x2: number; y2: number }[] = [
  { name: 'Ease', x1: 0.25, y1: 0.1, x2: 0.25, y2: 1 },
  { name: 'Ease In-Out', x1: 0.42, y1: 0, x2: 0.58, y2: 1 },
  { name: 'Smooth Out', x1: 0.16, y1: 1, x2: 0.3, y2: 1 },
  { name: 'Sharp Snap', x1: 0.85, y1: 0, x2: 0.15, y2: 1 },
  { name: 'Overshoot Pop', x1: 0.34, y1: 1.56, x2: 0.64, y2: 1 },
  { name: 'Anticipate', x1: 0.36, y1: 0, x2: 0.66, y2: -0.56 },
];

export function buildLayoutOutput(cfg: LayoutConfig): { css: string; tailwind: string } {
  const justifyTw: Record<LayoutConfig['justify'], string> = {
    'flex-start': 'justify-start',
    center: 'justify-center',
    'flex-end': 'justify-end',
    'space-between': 'justify-between',
    'space-around': 'justify-around',
    'space-evenly': 'justify-evenly',
  };
  const alignTw: Record<LayoutConfig['align'], string> = {
    stretch: 'items-stretch',
    'flex-start': 'items-start',
    center: 'items-center',
    'flex-end': 'items-end',
  };

  if (cfg.mode === 'grid') {
    const css = `.container {\n  display: grid;\n  grid-template-columns: repeat(${cfg.cols}, minmax(0, 1fr));\n  grid-template-rows: repeat(${cfg.rows}, minmax(64px, auto));\n  gap: ${cfg.gap}px;\n  padding: ${cfg.padding}px;\n  align-items: ${cfg.align};\n}`;
    const tailwind = `grid grid-cols-${cfg.cols} gap-[${cfg.gap}px] p-[${cfg.padding}px] ${alignTw[cfg.align]}`;
    return { css, tailwind };
  }

  const dirTw: Record<LayoutConfig['flexDir'], string> = {
    row: 'flex-row',
    'row-reverse': 'flex-row-reverse',
    column: 'flex-col',
    'column-reverse': 'flex-col-reverse',
  };
  const css = `.container {\n  display: flex;\n  flex-direction: ${cfg.flexDir};\n  flex-wrap: ${cfg.flexWrap};\n  justify-content: ${cfg.justify};\n  align-items: ${cfg.align};\n  gap: ${cfg.gap}px;\n  padding: ${cfg.padding}px;\n}`;
  const tailwind = `flex ${dirTw[cfg.flexDir]} ${cfg.flexWrap === 'wrap' ? 'flex-wrap' : 'flex-nowrap'} ${justifyTw[cfg.justify]} ${alignTw[cfg.align]} gap-[${cfg.gap}px] p-[${cfg.padding}px]`;
  return { css, tailwind };
}

export function computeTypeScale(basePx: number, ratio: number): TypeScaleStep[] {
  const defs: { token: string; power: number; sample: string; weight: number }[] = [
    { token: 'display', power: 5, sample: 'Design local, ship sharp.', weight: 700 },
    { token: 'h1', power: 4, sample: 'Modular Typography System', weight: 700 },
    { token: 'h2', power: 3, sample: 'Consistent Rhythm & Hierarchy', weight: 600 },
    { token: 'h3', power: 2, sample: 'Editorial Subheading Scale', weight: 600 },
    { token: 'h4', power: 1, sample: 'Section Lead & Card Title', weight: 500 },
    { token: 'body', power: 0, sample: 'Clear readable body copy built on a predictable mathematical ratio across screens.', weight: 400 },
    { token: 'small', power: -1, sample: 'Secondary helper text and interface metadata.', weight: 400 },
    { token: 'caption', power: -2, sample: 'CAPTION • TIMESTAMP • BADGE LABEL', weight: 500 },
  ];

  return defs.map((d) => {
    const sizePx = Math.round(basePx * Math.pow(ratio, d.power) * 100) / 100;
    const sizeRem = Math.round((sizePx / 16) * 1000) / 1000;
    const lineHeight = d.power >= 4 ? 1.08 : d.power >= 2 ? 1.2 : d.power >= 1 ? 1.32 : 1.5;
    const letterSpacing = d.power >= 4 ? '-0.03em' : d.power >= 2 ? '-0.02em' : d.power === -2 ? '0.06em' : '0em';
    return {
      ...d,
      sizePx,
      sizeRem,
      lineHeight,
      letterSpacing,
    };
  });
}

export function buildTypeScaleExports(steps: TypeScaleStep[], basePx: number, ratio: number) {
  const css = `:root {\n  --type-base: ${basePx}px;\n  --type-ratio: ${ratio};\n${steps
    .map((s) => `  --text-${s.token}: ${s.sizeRem}rem; /* ${s.sizePx}px */`)
    .join('\n')}\n}`;
  const tailwind = `@theme {\n${steps
    .map((s) => `  --text-${s.token}: ${s.sizeRem}rem;\n  --text-${s.token}--line-height: ${s.lineHeight};`)
    .join('\n')}\n}`;
  return { css, tailwind };
}

export function buildBezierOutputs(cfg: BezierConfig) {
  const fn = `cubic-bezier(${cfg.x1.toFixed(2)}, ${cfg.y1.toFixed(2)}, ${cfg.x2.toFixed(2)}, ${cfg.y2.toFixed(2)})`;
  return {
    fn,
    css: `transition: transform ${cfg.durationMs}ms ${fn};`,
    tailwind: `duration-[${cfg.durationMs}ms] ease-[${fn.replace(/\s+/g, '')}]`,
  };
}
