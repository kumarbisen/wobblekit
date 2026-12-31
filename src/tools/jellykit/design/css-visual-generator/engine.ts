export type GradientType = 'linear' | 'radial' | 'conic';

export interface GradientStop {
  id: string;
  color: string;
  opacity: number; // 0..100
  position: number; // 0..100
}

export interface GradientConfig {
  type: GradientType;
  angle: number;
  centerX: number;
  centerY: number;
  repeating: boolean;
  stops: GradientStop[];
}

export interface ShadowLayer {
  id: string;
  x: number;
  y: number;
  blur: number;
  spread: number;
  color: string;
  opacity: number; // 0..100
  inset: boolean;
  enabled: boolean;
}

export interface GlassConfig {
  blur: number;
  opacity: number; // 0..100
  saturation: number; // 50..220
  borderOpacity: number; // 0..100
  borderWidth: number; // 0..4
  radius: number; // 0..40
  tintHex: string;
  backdrop: 'shapes' | 'grid' | 'typography';
}

export interface BlobConfig {
  mode: 'radius' | 'blob';
  tlH: number;
  trH: number;
  brH: number;
  blH: number;
  tlV: number;
  trV: number;
  brV: number;
  blV: number;
  linked: boolean;
  points: number;
  variance: number; // 5..45
  seed: number;
  fillHex: string;
  strokeOnly: boolean;
}

function hexToRgba(hex: string, opacityPct: number): string {
  const clean = hex.replace('#', '');
  const full = clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean.padEnd(6, '0').slice(0, 6);
  const r = parseInt(full.slice(0, 2), 16) || 0;
  const g = parseInt(full.slice(2, 4), 16) || 0;
  const b = parseInt(full.slice(4, 6), 16) || 0;
  const a = Math.max(0, Math.min(1, opacityPct / 100));
  return a >= 0.999 ? `#${full.toUpperCase()}` : `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(2))})`;
}

export const GRADIENT_PRESETS: { name: string; config: GradientConfig }[] = [
  {
    name: 'Monochrome Silk',
    config: {
      type: 'linear',
      angle: 135,
      centerX: 50,
      centerY: 50,
      repeating: false,
      stops: [
        { id: 's1', color: '#0a0a0a', opacity: 100, position: 0 },
        { id: 's2', color: '#404040', opacity: 100, position: 52 },
        { id: 's3', color: '#e5e5e5', opacity: 100, position: 100 },
      ],
    },
  },
  {
    name: 'Dusk Horizon',
    config: {
      type: 'linear',
      angle: 120,
      centerX: 50,
      centerY: 50,
      repeating: false,
      stops: [
        { id: 's1', color: '#0f172a', opacity: 100, position: 0 },
        { id: 's2', color: '#7c3aed', opacity: 100, position: 50 },
        { id: 's3', color: '#fb7185', opacity: 100, position: 100 },
      ],
    },
  },
  {
    name: 'Ocean Radial',
    config: {
      type: 'radial',
      angle: 90,
      centerX: 35,
      centerY: 30,
      repeating: false,
      stops: [
        { id: 's1', color: '#38bdf8', opacity: 100, position: 0 },
        { id: 's2', color: '#1d4ed8', opacity: 100, position: 55 },
        { id: 's3', color: '#09090b', opacity: 100, position: 100 },
      ],
    },
  },
  {
    name: 'Conic Prism',
    config: {
      type: 'conic',
      angle: 45,
      centerX: 50,
      centerY: 50,
      repeating: false,
      stops: [
        { id: 's1', color: '#111111', opacity: 100, position: 0 },
        { id: 's2', color: '#f59e0b', opacity: 100, position: 33 },
        { id: 's3', color: '#10b981', opacity: 100, position: 66 },
        { id: 's4', color: '#111111', opacity: 100, position: 100 },
      ],
    },
  },
];

export const SHADOW_PRESETS: { name: string; layers: ShadowLayer[] }[] = [
  {
    name: 'Crisp Layered',
    layers: [
      { id: 'l1', x: 0, y: 1, blur: 2, spread: 0, color: '#000000', opacity: 8, inset: false, enabled: true },
      { id: 'l2', x: 0, y: 6, blur: 16, spread: -2, color: '#000000', opacity: 12, inset: false, enabled: true },
      { id: 'l3', x: 0, y: 20, blur: 36, spread: -6, color: '#000000', opacity: 16, inset: false, enabled: true },
    ],
  },
  {
    name: 'Hard Brutalist',
    layers: [
      { id: 'l1', x: 6, y: 6, blur: 0, spread: 0, color: '#0a0a0a', opacity: 100, inset: false, enabled: true },
    ],
  },
  {
    name: 'Soft Float',
    layers: [
      { id: 'l1', x: 0, y: 24, blur: 48, spread: -12, color: '#000000', opacity: 28, inset: false, enabled: true },
    ],
  },
  {
    name: 'Recessed Inset',
    layers: [
      { id: 'l1', x: 0, y: 2, blur: 6, spread: 0, color: '#000000', opacity: 20, inset: true, enabled: true },
      { id: 'l2', x: 0, y: -1, blur: 0, spread: 0, color: '#ffffff', opacity: 60, inset: true, enabled: true },
    ],
  },
];

export function buildGradientValue(cfg: GradientConfig): string {
  const sorted = [...cfg.stops].sort((a, b) => a.position - b.position);
  const stopsStr = sorted
    .map((s) => `${hexToRgba(s.color, s.opacity)} ${s.position}${cfg.type === 'conic' ? '%' : '%'}`)
    .join(', ');
  const prefix = cfg.repeating ? 'repeating-' : '';
  if (cfg.type === 'linear') {
    return `${prefix}linear-gradient(${cfg.angle}deg, ${stopsStr})`;
  }
  if (cfg.type === 'radial') {
    return `${prefix}radial-gradient(circle at ${cfg.centerX}% ${cfg.centerY}%, ${stopsStr})`;
  }
  return `${prefix}conic-gradient(from ${cfg.angle}deg at ${cfg.centerX}% ${cfg.centerY}%, ${stopsStr})`;
}

export function buildShadowValue(layers: ShadowLayer[]): string {
  const active = layers.filter((l) => l.enabled);
  if (active.length === 0) return 'none';
  return active
    .map((l) => `${l.inset ? 'inset ' : ''}${l.x}px ${l.y}px ${l.blur}px ${l.spread}px ${hexToRgba(l.color, l.opacity)}`)
    .join(',\n    ');
}

export function buildGlassCss(cfg: GlassConfig): { css: string; tailwind: string; inlineStyle: Record<string, string> } {
  const bg = hexToRgba(cfg.tintHex, cfg.opacity);
  const border = `${cfg.borderWidth}px solid rgba(255, 255, 255, ${Number((cfg.borderOpacity / 100).toFixed(2))})`;
  const backdrop = `blur(${cfg.blur}px) saturate(${cfg.saturation}%)`;
  const css = `.glass-card {\n  background: ${bg};\n  backdrop-filter: ${backdrop};\n  -webkit-backdrop-filter: ${backdrop};\n  border: ${border};\n  border-radius: ${cfg.radius}px;\n}`;
  const tailwind = `rounded-[${cfg.radius}px] bg-[${bg.replace(/\s+/g, '')}] backdrop-blur-[${cfg.blur}px] backdrop-saturate-[${cfg.saturation}%] border border-white/${Math.round(cfg.borderOpacity / 5) * 5}`;
  return {
    css,
    tailwind,
    inlineStyle: {
      background: bg,
      backdropFilter: backdrop,
      WebkitBackdropFilter: backdrop,
      border,
      borderRadius: `${cfg.radius}px`,
    },
  };
}

export function buildBorderRadiusValue(cfg: BlobConfig): string {
  const h = `${cfg.tlH}% ${cfg.trH}% ${cfg.brH}% ${cfg.blH}%`;
  const v = `${cfg.tlV}% ${cfg.trV}% ${cfg.brV}% ${cfg.blV}%`;
  return cfg.linked && h === v ? h : `${h} / ${v}`;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967295;
  };
}

/** Generates a smooth closed organic SVG blob path centered in a 240×240 viewBox */
export function buildBlobPath(pointsCount: number, variance: number, seed: number): string {
  const n = Math.max(4, Math.min(16, Math.round(pointsCount)));
  const rng = seededRand(seed);
  const cx = 120;
  const cy = 120;
  const baseR = 82;
  const maxOffset = (variance / 100) * 65;

  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < n; i++) {
    const angle = (i / n) * Math.PI * 2;
    const r = baseR + (rng() * 2 - 1) * maxOffset;
    pts.push({
      x: cx + Math.cos(angle) * r,
      y: cy + Math.sin(angle) * r,
    });
  }

  // Smooth closed quadratic curve connecting midpoints (guaranteed C1 continuous!)
  const mid = (a: { x: number; y: number }, b: { x: number; y: number }) => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  });

  const start = mid(pts[n - 1], pts[0]);
  const parts = [`M ${start.x.toFixed(1)} ${start.y.toFixed(1)}`];
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const nextMid = mid(p, pts[(i + 1) % n]);
    parts.push(`Q ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${nextMid.x.toFixed(1)} ${nextMid.y.toFixed(1)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

export function buildBlobSvg(cfg: BlobConfig): string {
  const d = buildBlobPath(cfg.points, cfg.variance, cfg.seed);
  const fill = cfg.strokeOnly ? 'none' : cfg.fillHex;
  const stroke = cfg.strokeOnly ? ` stroke="${cfg.fillHex}" stroke-width="3"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="240" height="240">\n  <path d="${d}" fill="${fill}"${stroke} />\n</svg>`;
}
