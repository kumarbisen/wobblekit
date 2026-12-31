import { contrastRatio, hexFromRgb, quantizeColors, sobelEdges, type PaletteColor } from '../../../core/image';

export type SemanticRole =
  | 'background'
  | 'surface'
  | 'primary'
  | 'secondary'
  | 'accent'
  | 'text'
  | 'muted'
  | 'border';

export interface SemanticColorToken extends PaletteColor {
  id: string;
  role: SemanticRole;
  luminance: number;
  saturation: number;
}

export interface ContrastCell {
  fgHex: string;
  bgHex: string;
  fgRole: SemanticRole;
  bgRole: SemanticRole;
  ratio: number;
  level: 'AAA' | 'AA' | 'AA-Large' | 'Fail';
}

export type BandKind = 'header' | 'card' | 'panel' | 'band' | 'cta';

export interface LayoutRegion {
  id: string;
  label: string;
  kind: BandKind;
  x: number;
  y: number;
  w: number;
  h: number;
  parentId?: string;
  meanHex: string;
  edgeDensity: number;
}

export interface OcrLine {
  text: string;
  bbox?: { x0: number; y0: number; x1: number; y1: number };
  confidence?: number;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function quickLuminance(rgb: [number, number, number]): number {
  return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
}

export function extractSemanticPalette(imageData: ImageData, k = 7): SemanticColorToken[] {
  const raw = quantizeColors(imageData, k, 3200);
  if (raw.length === 0) return [];

  const enriched = raw.map((c, idx) => {
    const [, s, l] = rgbToHsl(c.rgb[0], c.rgb[1], c.rgb[2]);
    return {
      ...c,
      id: `tok-${idx}`,
      luminance: Math.round(quickLuminance(c.rgb) * 1000) / 1000,
      saturation: Math.round(s * 1000) / 1000,
      lightness: l,
      role: 'surface' as SemanticRole,
    };
  });

  // Assign roles heuristically using coverage ratio, saturation, and contrast
  const used = new Set<string>();
  const pick = (scoreFn: (c: (typeof enriched)[number]) => number, role: SemanticRole) => {
    let best: (typeof enriched)[number] | null = null;
    let bestScore = -Infinity;
    for (const c of enriched) {
      if (used.has(c.id)) continue;
      const sc = scoreFn(c);
      if (sc > bestScore) {
        bestScore = sc;
        best = c;
      }
    }
    if (best) {
      best.role = role;
      used.add(best.id);
    }
    return best;
  };

  // Background = highest coverage low-saturation color
  const bg = pick((c) => c.ratio * 1.4 - c.saturation * 28, 'background');
  const bgLum = bg?.luminance ?? 0.95;

  // Text = strongest luminance contrast against background
  pick((c) => Math.abs(c.luminance - bgLum) * 100 - c.saturation * 20, 'text');

  // Primary = most vibrant (saturated) color
  pick((c) => c.saturation * 120 + Math.min(c.ratio, 20) * 1.2, 'primary');

  // Surface = second highest coverage neutral
  pick((c) => c.ratio * 1.2 - Math.abs(c.luminance - bgLum) * 45 - c.saturation * 20, 'surface');

  // Accent = next most saturated color
  pick((c) => c.saturation * 110 + (c.luminance > 0.2 && c.luminance < 0.8 ? 15 : 0), 'accent');

  // Muted = mid-contrast neutral
  pick((c) => (1 - Math.abs(c.luminance - 0.5)) * 50 - c.saturation * 40, 'muted');

  // Border = close to background luminance, low saturation
  pick((c) => (1 - Math.abs(c.luminance - bgLum)) * 60 - c.saturation * 45, 'border');

  // Remaining → secondary
  for (const c of enriched) {
    if (!used.has(c.id)) {
      c.role = 'secondary';
    }
  }

  return enriched.map(({ lightness: _l, ...rest }) => rest);
}

export function computeContrastMatrix(palette: SemanticColorToken[]): ContrastCell[] {
  const cells: ContrastCell[] = [];
  for (const fg of palette) {
    for (const bg of palette) {
      const ratio = contrastRatio(fg.rgb, bg.rgb);
      const level: ContrastCell['level'] =
        ratio >= 7 ? 'AAA' : ratio >= 4.5 ? 'AA' : ratio >= 3 ? 'AA-Large' : 'Fail';
      cells.push({
        fgHex: fg.hex,
        bgHex: bg.hex,
        fgRole: fg.role,
        bgRole: bg.role,
        ratio,
        level,
      });
    }
  }
  return cells;
}

function sampleMeanHex(imageData: ImageData, x: number, y: number, w: number, h: number): string {
  const { width, height, data } = imageData;
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(width, Math.ceil(x + w));
  const y1 = Math.min(height, Math.ceil(y + h));
  const stepX = Math.max(1, Math.floor((x1 - x0) / 24));
  const stepY = Math.max(1, Math.floor((y1 - y0) / 24));
  let rr = 0, gg = 0, bb = 0, count = 0;
  for (let py = y0; py < y1; py += stepY) {
    for (let px = x0; px < x1; px += stepX) {
      const i = (py * width + px) * 4;
      rr += data[i];
      gg += data[i + 1];
      bb += data[i + 2];
      count++;
    }
  }
  if (count === 0) return '#FFFFFF';
  return hexFromRgb(rr / count, gg / count, bb / count);
}

function regionEdgeDensity(edges: Float32Array, width: number, x: number, y: number, w: number, h: number): number {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(width, Math.ceil(x + w));
  const y1 = Math.ceil(y + h);
  let strong = 0;
  let total = 0;
  for (let py = y0; py < y1; py++) {
    const rowOff = py * width;
    for (let px = x0; px < x1; px++) {
      if (edges[rowOff + px] > 38) strong++;
      total++;
    }
  }
  return total > 0 ? Math.round((strong / total) * 1000) / 1000 : 0;
}

/**
 * Detects horizontal layout bands and vertical card/column splits via
 * Sobel edge density and horizontal/vertical projection profiles.
 */
export function detectLayoutBands(imageData: ImageData): LayoutRegion[] {
  const { width: w, height: h, data } = imageData;
  const edges = sobelEdges(imageData);

  // Horizontal projection: combine edge energy + row color variance
  const rowEnergy = new Float32Array(h);
  const bgR = data[0];
  const bgG = data[1];
  const bgB = data[2];

  // Sample dominant bottom/side background color
  let sumR = 0, sumG = 0, sumB = 0, cnt = 0;
  const borderSample = (px: number, py: number) => {
    const i = (py * w + px) * 4;
    sumR += data[i]; sumG += data[i + 1]; sumB += data[i + 2]; cnt++;
  };
  for (let x = 0; x < w; x += Math.max(1, Math.floor(w / 60))) {
    borderSample(x, Math.min(h - 1, Math.floor(h * 0.98)));
    borderSample(x, Math.min(h - 1, Math.floor(h * 0.14)));
  }
  const refR = cnt ? sumR / cnt : bgR;
  const refG = cnt ? sumG / cnt : bgG;
  const refB = cnt ? sumB / cnt : bgB;

  for (let y = 0; y < h; y++) {
    let eSum = 0;
    let diffSum = 0;
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      eSum += edges[rowOff + x];
      const pi = (rowOff + x) * 4;
      const dr = data[pi] - refR;
      const dg = data[pi + 1] - refG;
      const db = data[pi + 2] - refB;
      diffSum += Math.min(1, Math.sqrt(dr * dr + dg * dg + db * db) / 140);
    }
    rowEnergy[y] = eSum / w / 40 + (diffSum / w) * 1.4;
  }

  // Smooth horizontal projection
  const smoothRow = new Float32Array(h);
  const rWin = 4;
  for (let y = 0; y < h; y++) {
    let s = 0, n = 0;
    for (let k = Math.max(0, y - rWin); k <= Math.min(h - 1, y + rWin); k++) {
      s += rowEnergy[k];
      n++;
    }
    smoothRow[y] = s / n;
  }

  // Find active horizontal bands separated by low-energy gutters
  const activeThresh = 0.14;
  const rawBands: { y0: number; y1: number }[] = [];
  let inBand = false;
  let bStart = 0;
  for (let y = 0; y <= h; y++) {
    const active = y < h && smoothRow[y] >= activeThresh;
    if (active && !inBand) {
      inBand = true;
      bStart = y;
    } else if (!active && inBand) {
      inBand = false;
      if (y - bStart >= Math.max(18, Math.floor(h * 0.04))) {
        rawBands.push({ y0: bStart, y1: y });
      }
    }
  }

  // Fallback if image is very uniform
  if (rawBands.length === 0) {
    rawBands.push({ y0: 0, y1: Math.floor(h * 0.14) });
    rawBands.push({ y0: Math.floor(h * 0.18), y1: Math.floor(h * 0.45) });
    rawBands.push({ y0: Math.floor(h * 0.5), y1: Math.floor(h * 0.94) });
  }

  const regions: LayoutRegion[] = [];
  let bandIdx = 1;

  for (const b of rawBands) {
    const bh = b.y1 - b.y0;
    const isHeader = b.y0 < h * 0.08 && bh < h * 0.22;
    const bandId = `band-${bandIdx}`;
    const bandMean = sampleMeanHex(imageData, 0, b.y0, w, bh);
    const bandEdge = regionEdgeDensity(edges, w, 0, b.y0, w, bh);

    // Vertical projection inside band to detect columns/cards
    const colEnergy = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      let cEdge = 0;
      let cDiff = 0;
      for (let y = b.y0 + 1; y < b.y1 - 1; y++) {
        cEdge += edges[y * w + x];
        const pi = (y * w + x) * 4;
        const dr = Math.abs(data[pi] - refR);
        const dg = Math.abs(data[pi + 1] - refG);
        const db = Math.abs(data[pi + 2] - refB);
        // Detect filled white/card areas separated by subtle border lines
        const isEdge = edges[y * w + x] > 32 ? 1 : 0;
        const isDiff = dr + dg + db > 28 ? 0.55 : 0;
        cDiff += Math.max(isEdge, isDiff);
      }
      colEnergy[x] = (cEdge / Math.max(1, bh)) / 42 + cDiff / Math.max(1, bh);
    }

    const cards: { x0: number; x1: number }[] = [];
    if (!isHeader) {
      let inCol = false;
      let cStart = 0;
      const cThresh = 0.22;
      // Check for vertical gutter valleys between cards
      for (let x = 0; x <= w; x++) {
        const active = x < w && colEnergy[x] >= cThresh;
        if (active && !inCol) {
          inCol = true;
          cStart = x;
        } else if (!active && inCol) {
          inCol = false;
          const cw = x - cStart;
          if (cw >= Math.max(36, Math.floor(w * 0.08))) {
            cards.push({ x0: cStart, x1: x });
          }
        }
      }
    }

    const kind: BandKind = isHeader ? 'header' : cards.length >= 2 ? 'band' : 'panel';
    const label = isHeader
      ? `Header Bar`
      : cards.length >= 2
        ? `Row ${bandIdx} (${cards.length} Columns)`
        : `Content Panel ${bandIdx}`;

    regions.push({
      id: bandId,
      label,
      kind,
      x: 0,
      y: b.y0,
      w,
      h: bh,
      meanHex: bandMean,
      edgeDensity: bandEdge,
    });

    if (cards.length >= 2 && cards.length <= 6) {
      cards.forEach((c, ci) => {
        const cw = c.x1 - c.x0;
        const meanHex = sampleMeanHex(imageData, c.x0, b.y0, cw, bh);
        const edgeDensity = regionEdgeDensity(edges, w, c.x0, b.y0, cw, bh);
        regions.push({
          id: `${bandId}-col-${ci + 1}`,
          label: `Card ${bandIdx}.${ci + 1}`,
          kind: 'card',
          x: c.x0,
          y: b.y0,
          w: cw,
          h: bh,
          parentId: bandId,
          meanHex,
          edgeDensity,
        });
      });
    }

    bandIdx++;
  }

  return regions;
}

export function getRoleMap(palette: SemanticColorToken[]): Record<SemanticRole, string> {
  const defaults: Record<SemanticRole, string> = {
    background: '#F8FAFC',
    surface: '#FFFFFF',
    primary: '#4F46E5',
    secondary: '#0D9488',
    accent: '#D97706',
    text: '#0F172A',
    muted: '#64748B',
    border: '#E2E8F0',
  };
  const seen = new Set<SemanticRole>();
  for (const tok of palette) {
    if (!seen.has(tok.role)) {
      defaults[tok.role] = tok.hex;
      seen.add(tok.role);
    }
  }
  return defaults;
}

export function generateCssVariables(palette: SemanticColorToken[]): string {
  const roles = getRoleMap(palette);
  const swatchLines = palette
    .map((p, i) => `  --palette-${i + 1}: ${p.hex}; /* ${p.role}, ${p.ratio}% coverage */`)
    .join('\n');

  return `:root {
  /* Semantic UI Tokens */
  --color-bg: ${roles.background};
  --color-surface: ${roles.surface};
  --color-primary: ${roles.primary};
  --color-secondary: ${roles.secondary};
  --color-accent: ${roles.accent};
  --color-text: ${roles.text};
  --color-muted: ${roles.muted};
  --color-border: ${roles.border};

  /* Extracted Palette Scale */
${swatchLines}

  /* Recommended Layout & Radii */
  --radius-card: 0.75rem;
  --radius-button: 0.5rem;
  --space-grid: 1.25rem;
  --font-sans: "Inter", system-ui, -apple-system, sans-serif;
}`;
}

export function generateTailwindConfig(palette: SemanticColorToken[]): string {
  const roles = getRoleMap(palette);
  return `// Tailwind CSS v4 (@theme)
@import "tailwindcss";

@theme {
  --color-brand-bg: ${roles.background};
  --color-brand-surface: ${roles.surface};
  --color-brand-primary: ${roles.primary};
  --color-brand-secondary: ${roles.secondary};
  --color-brand-accent: ${roles.accent};
  --color-brand-text: ${roles.text};
  --color-brand-muted: ${roles.muted};
  --color-brand-border: ${roles.border};
}

/* --- Tailwind v3 tailwind.config.js equivalent ---
export default {
  theme: {
    extend: {
      colors: {
        brand: {
          bg: '${roles.background}',
          surface: '${roles.surface}',
          primary: '${roles.primary}',
          secondary: '${roles.secondary}',
          accent: '${roles.accent}',
          text: '${roles.text}',
          muted: '${roles.muted}',
          border: '${roles.border}',
        },
      },
    },
  },
};
*/`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function generateComponentSkeleton(
  palette: SemanticColorToken[],
  regions: LayoutRegion[],
  ocrLines: OcrLine[]
): string {
  const roles = getRoleMap(palette);
  const topBands = regions.filter((r) => !r.parentId);
  const textPool = ocrLines.map((l) => l.text.trim()).filter(Boolean);
  let textCursor = 0;
  const takeText = (fallback: string) => {
    if (textCursor < textPool.length) return escapeHtml(textPool[textCursor++]);
    return fallback;
  };

  const sections = topBands
    .map((band, idx) => {
      const children = regions.filter((r) => r.parentId === band.id);
      if (band.kind === 'header') {
        const brand = takeText('Brand Studio');
        const nav = takeText('Dashboard · Analytics · Billing · Settings');
        return `  <!-- ${escapeHtml(band.label)} -->
  <header class="flex items-center justify-between px-6 py-4" style="background:${band.meanHex}; color:${roles.background}">
    <div class="text-lg font-bold tracking-tight">${brand}</div>
    <nav class="hidden sm:flex items-center gap-5 text-sm opacity-80">${escapeHtml(nav)}</nav>
    <button class="rounded-lg px-3.5 py-1.5 text-xs font-semibold text-white" style="background:${roles.primary}">
      Get Started
    </button>
  </header>`;
      }

      if (children.length >= 2) {
        const gridCols =
          children.length === 2 ? 'md:grid-cols-2' : children.length === 4 ? 'md:grid-cols-4' : 'md:grid-cols-3';
        const cardMarkup = children
          .map((card, ci) => {
            const accent = ci === 0 ? roles.primary : ci === 1 ? roles.secondary : roles.accent;
            return `      <article class="rounded-xl border p-5 shadow-sm" style="background:${roles.surface}; border-color:${roles.border}">
        <div class="mb-3 h-1 w-12 rounded-full" style="background:${accent}"></div>
        <p class="text-xs font-medium uppercase tracking-wide" style="color:${roles.muted}">${takeText(escapeHtml(card.label))}</p>
        <p class="mt-2 text-2xl font-bold tabular-nums" style="color:${roles.text}">${takeText(`${(ci + 1) * 4},280`)}</p>
      </article>`;
          })
          .join('\n');

        return `  <!-- ${escapeHtml(band.label)} -->
  <section class="grid grid-cols-1 gap-4 ${gridCols}">
${cardMarkup}
  </section>`;
      }

      return `  <!-- ${escapeHtml(band.label)} -->
  <section class="rounded-xl border p-6 shadow-sm" style="background:${roles.surface}; border-color:${roles.border}">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 class="text-base font-semibold" style="color:${roles.text}">${takeText(escapeHtml(band.label))}</h2>
        <p class="mt-1 text-xs" style="color:${roles.muted}">Detected panel #${idx + 1} (${band.w}×${band.h}px, edge density ${(band.edgeDensity * 100).toFixed(1)}%)</p>
      </div>
      <button class="rounded-lg px-4 py-2 text-xs font-semibold text-white" style="background:${roles.primary}">
        ${takeText('Export Report')}
      </button>
    </div>
    <div class="mt-5 grid h-36 grid-cols-7 items-end gap-2">
      <div class="h-[42%] rounded-t" style="background:${roles.border}"></div>
      <div class="h-[68%] rounded-t" style="background:${roles.border}"></div>
      <div class="h-[54%] rounded-t" style="background:${roles.border}"></div>
      <div class="h-[88%] rounded-t" style="background:${roles.border}"></div>
      <div class="h-[76%] rounded-t" style="background:${roles.border}"></div>
      <div class="h-[95%] rounded-t" style="background:${roles.primary}"></div>
      <div class="h-[62%] rounded-t" style="background:${roles.border}"></div>
    </div>
  </section>`;
    })
    .join('\n\n');

  return `<!-- Generated by Local AI Studio — Screen-to-Component -->
<div class="min-h-screen" style="background:${roles.background}; color:${roles.text}">
  <main class="mx-auto max-w-5xl space-y-5 p-6">
${sections}
  </main>
</div>`;
}

export async function runLazyOcr(
  canvas: HTMLCanvasElement,
  onProgress?: (pct: number, label: string) => void
): Promise<{ lines: OcrLine[]; note: string }> {
  onProgress?.(10, 'Loading Tesseract.js OCR worker…');
  const mod = await import('tesseract.js');
  const worker = await mod.createWorker('eng', 1, {
    logger: (m: { status?: string; progress?: number }) => {
      if (typeof m.progress === 'number') {
        onProgress?.(Math.round(15 + m.progress * 80), m.status ?? 'Recognizing text…');
      }
    },
  });
  try {
    const res = await worker.recognize(canvas, {}, { text: true, blocks: true });
    const data = res.data as {
      text?: string;
      blocks?: Array<{
        paragraphs?: Array<{
          lines?: Array<{
            text?: string;
            bbox?: { x0: number; y0: number; x1: number; y1: number };
            confidence?: number;
          }>;
        }>;
      }> | null;
    };
    const extracted: OcrLine[] = [];
    for (const block of data.blocks ?? []) {
      for (const para of block.paragraphs ?? []) {
        for (const l of para.lines ?? []) {
          const text = (l.text ?? '').trim();
          if (text.length > 0) {
            extracted.push({
              text,
              bbox: l.bbox,
              confidence: Math.round(l.confidence ?? 0),
            });
          }
        }
      }
    }
    const lines: OcrLine[] =
      extracted.length > 0
        ? extracted
        : (data.text ?? '')
            .split(/\r?\n/)
            .map((t) => t.trim())
            .filter(Boolean)
            .map((text) => ({ text, confidence: Math.round(res.data.confidence ?? 0) }));
    onProgress?.(100, `Extracted ${lines.length} line(s)`);
    return {
      lines,
      note: `Tesseract OCR extracted ${lines.length} text line(s).`,
    };
  } finally {
    await worker.terminate();
  }
}
