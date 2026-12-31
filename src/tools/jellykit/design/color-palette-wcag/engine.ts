import { contrastRatio, hexFromRgb } from '../../../../core';

export interface RgbColor {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
}

export interface HslColor {
  h: number; // 0..360
  s: number; // 0..100
  l: number; // 0..100
}

export interface HsvColor {
  h: number; // 0..360
  s: number; // 0..100
  v: number; // 0..100
}

export interface CmykColor {
  c: number; // 0..100
  m: number; // 0..100
  y: number; // 0..100
  k: number; // 0..100
}

export interface OklchColor {
  l: number; // 0..1
  c: number; // 0..0.4
  h: number; // 0..360
}

export interface ShadeStep {
  step: number;
  hex: string;
  rgb: RgbColor;
  oklch: OklchColor;
  onHex: string;
}

export interface HarmonyGroup {
  name: string;
  description: string;
  colors: string[];
}

export type CvdType = 'normal' | 'protanopia' | 'deuteranopia' | 'tritanopia' | 'achromatopsia';

export interface DemoPreset {
  name: string;
  brand: string;
  fg: string;
  bg: string;
}

export const COLOR_DEMO_PRESETS: DemoPreset[] = [
  { name: 'Editorial Ink', brand: '#171717', fg: '#0a0a0a', bg: '#fafafa' },
  { name: 'Signal Cobalt', brand: '#2563eb', fg: '#0f172a', bg: '#f8fafc' },
  { name: 'Terracotta Craft', brand: '#c2410c', fg: '#1c1917', bg: '#fff7ed' },
  { name: 'Deep Botanical', brand: '#0f766e', fg: '#042f2e', bg: '#f0fdfa' },
];

export const CVD_META: { id: CvdType; label: string; note: string }[] = [
  { id: 'normal', label: 'Normal', note: 'Standard trichromatic vision' },
  { id: 'protanopia', label: 'Protanopia', note: 'Red-blind (~1% males)' },
  { id: 'deuteranopia', label: 'Deuteranopia', note: 'Green-blind (~5% males)' },
  { id: 'tritanopia', label: 'Tritanopia', note: 'Blue-yellow blind (rare)' },
  { id: 'achromatopsia', label: 'Achromatopsia', note: 'Full monochrome luminance' },
];

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(v: number): number {
  const c = clamp(v, 0, 1);
  return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255);
}

export function hexToRgb(hex: string): RgbColor | null {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
    };
  }
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  return null;
}

export function rgbToHex(rgb: RgbColor): string {
  return hexFromRgb(rgb.r, rgb.g, rgb.b);
}

export function rgbToHsl(rgb: RgbColor): HslColor {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r:
        h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        break;
      case g:
        h = ((b - r) / d + 2) / 6;
        break;
      case b:
        h = ((r - g) / d + 4) / 6;
        break;
    }
  }
  return {
    h: Math.round(h * 360) % 360,
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

export function hslToRgb(hsl: HslColor): RgbColor {
  const h = (((hsl.h % 360) + 360) % 360) / 360;
  const s = clamp(hsl.s / 100, 0, 1);
  const l = clamp(hsl.l / 100, 0, 1);
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return {
    r: Math.round(hue2rgb(h + 1 / 3) * 255),
    g: Math.round(hue2rgb(h) * 255),
    b: Math.round(hue2rgb(h - 1 / 3) * 255),
  };
}

export function rgbToHsv(rgb: RgbColor): HsvColor {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  const s = max === 0 ? 0 : d / max;
  if (d !== 0) {
    switch (max) {
      case r:
        h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        break;
      case g:
        h = ((b - r) / d + 2) / 6;
        break;
      case b:
        h = ((r - g) / d + 4) / 6;
        break;
    }
  }
  return {
    h: Math.round(h * 360) % 360,
    s: Math.round(s * 100),
    v: Math.round(max * 100),
  };
}

export function rgbToCmyk(rgb: RgbColor): CmykColor {
  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const k = 1 - Math.max(r, g, b);
  if (k >= 1 - 1e-6) return { c: 0, m: 0, y: 0, k: 100 };
  return {
    c: Math.round(((1 - r - k) / (1 - k)) * 100),
    m: Math.round(((1 - g - k) / (1 - k)) * 100),
    y: Math.round(((1 - b - k) / (1 - k)) * 100),
    k: Math.round(k * 100),
  };
}

// Exact Björn Ottosson OKLab / OKLCH <-> linear sRGB conversion
export function rgbToOklch(rgb: RgbColor): OklchColor {
  const r = srgbToLinear(rgb.r);
  const g = srgbToLinear(rgb.g);
  const b = srgbToLinear(rgb.b);

  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);

  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const bb = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;

  const C = Math.hypot(a, bb);
  let H = (Math.atan2(bb, a) * 180) / Math.PI;
  if (H < 0) H += 360;

  return {
    l: Math.round(clamp(L, 0, 1) * 1000) / 1000,
    c: Math.round(clamp(C, 0, 0.4) * 1000) / 1000,
    h: C < 0.0005 ? 0 : Math.round(H * 10) / 10,
  };
}

export function oklchToLinearSrgb(oklch: OklchColor): [number, number, number] {
  const hr = (oklch.h * Math.PI) / 180;
  const a = oklch.c * Math.cos(hr);
  const b = oklch.c * Math.sin(hr);

  const l_ = oklch.l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = oklch.l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = oklch.l - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function oklchToRgb(oklch: OklchColor): RgbColor {
  // Binary search chroma gamut-mapping into sRGB [0,1]
  const inGamut = (c: number) => {
    const [r, g, b] = oklchToLinearSrgb({ ...oklch, c });
    return r >= -0.0005 && r <= 1.0005 && g >= -0.0005 && g <= 1.0005 && b >= -0.0005 && b <= 1.0005;
  };

  let mappedC = clamp(oklch.c, 0, 0.4);
  if (!inGamut(mappedC)) {
    let lo = 0;
    let hi = mappedC;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) * 0.5;
      if (inGamut(mid)) lo = mid;
      else hi = mid;
    }
    mappedC = lo;
  }

  const [r, g, b] = oklchToLinearSrgb({ l: clamp(oklch.l, 0, 1), c: mappedC, h: oklch.h });
  return { r: linearToSrgb(r), g: linearToSrgb(g), b: linearToSrgb(b) };
}

export function parseAnyColor(input: string): RgbColor | null {
  const s = input.trim();
  const fromHex = hexToRgb(s);
  if (fromHex) return fromHex;

  const rgbMatch = s.match(/^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i);
  if (rgbMatch) {
    return {
      r: Math.round(clamp(Number(rgbMatch[1]), 0, 255)),
      g: Math.round(clamp(Number(rgbMatch[2]), 0, 255)),
      b: Math.round(clamp(Number(rgbMatch[3]), 0, 255)),
    };
  }

  const hslMatch = s.match(/^hsla?\(\s*([\d.]+)[,\s]+([\d.]+)%?[,\s]+([\d.]+)%?/i);
  if (hslMatch) {
    return hslToRgb({ h: Number(hslMatch[1]), s: Number(hslMatch[2]), l: Number(hslMatch[3]) });
  }

  const oklchMatch = s.match(/^oklch\(\s*([\d.]+)(%)?\s+([\d.]+)\s+([\d.]+)/i);
  if (oklchMatch) {
    const lRaw = Number(oklchMatch[1]);
    const l = oklchMatch[2] === '%' ? lRaw / 100 : lRaw;
    return oklchToRgb({ l, c: Number(oklchMatch[3]), h: Number(oklchMatch[4]) });
  }

  return null;
}

export function pickReadableText(hex: string): string {
  const rgb = hexToRgb(hex) ?? { r: 128, g: 128, b: 128 };
  const onWhite = contrastRatio([rgb.r, rgb.g, rgb.b], [255, 255, 255]);
  const onBlack = contrastRatio([rgb.r, rgb.g, rgb.b], [10, 10, 10]);
  return onWhite >= onBlack ? '#FFFFFF' : '#0A0A0A';
}

export function getContrast(hexA: string, hexB: string): number {
  const a = hexToRgb(hexA) ?? { r: 10, g: 10, b: 10 };
  const b = hexToRgb(hexB) ?? { r: 250, g: 250, b: 250 };
  return contrastRatio([a.r, a.g, a.b], [b.r, b.g, b.b]);
}

const SCALE_TARGETS: { step: number; l: number; cMult: number }[] = [
  { step: 50, l: 0.975, cMult: 0.12 },
  { step: 100, l: 0.935, cMult: 0.25 },
  { step: 200, l: 0.865, cMult: 0.45 },
  { step: 300, l: 0.77, cMult: 0.72 },
  { step: 400, l: 0.65, cMult: 0.94 },
  { step: 500, l: 0.54, cMult: 1.0 },
  { step: 600, l: 0.45, cMult: 0.95 },
  { step: 700, l: 0.365, cMult: 0.84 },
  { step: 800, l: 0.285, cMult: 0.7 },
  { step: 900, l: 0.21, cMult: 0.56 },
  { step: 950, l: 0.145, cMult: 0.42 },
];

export function generateShadeScale(baseHex: string): ShadeStep[] {
  const rgb = hexToRgb(baseHex) ?? { r: 23, g: 23, b: 23 };
  const base = rgbToOklch(rgb);
  return SCALE_TARGETS.map(({ step, l, cMult }) => {
    const ok: OklchColor = { l, c: base.c * cMult, h: base.h };
    const outRgb = oklchToRgb(ok);
    const hex = rgbToHex(outRgb);
    return {
      step,
      hex,
      rgb: outRgb,
      oklch: rgbToOklch(outRgb),
      onHex: pickReadableText(hex),
    };
  });
}

export function generateHarmonies(baseHex: string): HarmonyGroup[] {
  const rgb = hexToRgb(baseHex) ?? { r: 37, g: 99, b: 235 };
  const base = rgbToOklch(rgb);
  const shift = (dh: number, dl = 0, cm = 1) => {
    const c = oklchToRgb({
      l: clamp(base.l + dl, 0.14, 0.94),
      c: Math.max(base.c < 0.01 ? 0 : 0.04, base.c * cm),
      h: (((base.h + dh) % 360) + 360) % 360,
    });
    return rgbToHex(c);
  };

  return [
    { name: 'Complementary', description: 'Opposite hues (180°)', colors: [baseHex.toUpperCase(), shift(180)] },
    { name: 'Analogous', description: 'Adjacent hues (±30°)', colors: [shift(-30), baseHex.toUpperCase(), shift(30)] },
    { name: 'Triadic', description: 'Balanced triangle (120°)', colors: [baseHex.toUpperCase(), shift(120), shift(240)] },
    { name: 'Split-Comp', description: 'Base + ±150° pair', colors: [baseHex.toUpperCase(), shift(150), shift(210)] },
    { name: 'Tetradic', description: 'Four-corner rectangle', colors: [baseHex.toUpperCase(), shift(90), shift(180), shift(270)] },
    { name: 'Monochrome', description: 'Single hue, varied lightness', colors: [shift(0, 0.3, 0.4), shift(0, 0.15, 0.75), baseHex.toUpperCase(), shift(0, -0.15, 0.9), shift(0, -0.28, 0.7)] },
  ];
}

// Machado/Viénot linear-RGB matrices for color-vision deficiency simulation
const CVD_MATRICES: Record<Exclude<CvdType, 'normal'>, number[]> = {
  protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
  achromatopsia: [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722],
};

export function simulateCvdHex(hex: string, type: CvdType): string {
  if (type === 'normal') return hex.toUpperCase();
  const rgb = hexToRgb(hex);
  if (!rgb) return hex;
  const lr = srgbToLinear(rgb.r);
  const lg = srgbToLinear(rgb.g);
  const lb = srgbToLinear(rgb.b);
  const m = CVD_MATRICES[type];
  const r = linearToSrgb(m[0] * lr + m[1] * lg + m[2] * lb);
  const g = linearToSrgb(m[3] * lr + m[4] * lg + m[5] * lb);
  const b = linearToSrgb(m[6] * lr + m[7] * lg + m[8] * lb);
  return hexFromRgb(r, g, b);
}

export function formatRgb(rgb: RgbColor): string {
  return `rgb(${rgb.r}, ${rgb.g}, ${rgb.b})`;
}

export function formatHsl(hsl: HslColor): string {
  return `hsl(${hsl.h}, ${hsl.s}%, ${hsl.l}%)`;
}

export function formatHsv(hsv: HsvColor): string {
  return `hsv(${hsv.h}, ${hsv.s}%, ${hsv.v}%)`;
}

export function formatCmyk(cmyk: CmykColor): string {
  return `cmyk(${cmyk.c}%, ${cmyk.m}%, ${cmyk.y}%, ${cmyk.k}%)`;
}

export function formatOklch(ok: OklchColor): string {
  return `oklch(${(ok.l * 100).toFixed(1)}% ${ok.c.toFixed(3)} ${ok.h.toFixed(1)})`;
}

export function buildPaletteExports(scale: ShadeStep[], tokenName: string) {
  const slug = tokenName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'brand';
  const cssVars = `:root {\n${scale.map((s) => `  --color-${slug}-${s.step}: ${s.hex}; /* ${formatOklch(s.oklch)} */`).join('\n')}\n}`;
  const tailwindTheme = `@theme {\n${scale.map((s) => `  --color-${slug}-${s.step}: ${formatOklch(s.oklch)};`).join('\n')}\n}`;
  const json = JSON.stringify(
    {
      name: slug,
      scale: Object.fromEntries(
        scale.map((s) => [String(s.step), { hex: s.hex, rgb: formatRgb(s.rgb), oklch: formatOklch(s.oklch) }])
      ),
    },
    null,
    2
  );
  return { cssVars, tailwindTheme, json };
}
