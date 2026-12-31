export interface SvgOptimizeOptions {
  stripComments: boolean;
  stripProlog: boolean;
  stripMetadata: boolean;
  stripEmptyGroups: boolean;
  collapseWhitespace: boolean;
  roundNumbers: boolean;
  precision: number; // 0..4
  normalizeCurrentColor: boolean;
}

export interface SvgPathCommand {
  index: number;
  cmd: string;
  isRelative: boolean;
  label: string;
  args: number[];
  raw: string;
}

export interface SvgPathInfo {
  id: string;
  d: string;
  commands: SvgPathCommand[];
}

export interface SvgAnalysis {
  optimizedSvg: string;
  safePreviewSvg: string;
  originalBytes: number;
  optimizedBytes: number;
  savedBytes: number;
  savedPercent: number;
  securityStripped: string[];
  viewBox: string;
  width: string;
  height: string;
  elementCounts: { tag: string; count: number }[];
  colors: string[];
  paths: SvgPathInfo[];
}

const CMD_NAMES: Record<string, string> = {
  M: 'Move To',
  L: 'Line To',
  H: 'Horizontal Line',
  V: 'Vertical Line',
  C: 'Cubic Bezier',
  S: 'Smooth Cubic',
  Q: 'Quadratic Bezier',
  T: 'Smooth Quad',
  A: 'Elliptical Arc',
  Z: 'Close Path',
};

const DANGEROUS_TAGS = ['script', 'foreignObject', 'iframe', 'object', 'embed'];

export const DEMO_SVG_MARKUP = `<?xml version="1.0" encoding="UTF-8"?>
<!-- Generator: wobblekit SVG Studio Demo (contains comments & verbose decimals for optimizer testing) -->
<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240.0000 240.0000" width="240" height="240" fill="none">
  <metadata>
    <info>Editorial Vector Emblem — 100% Local Demo Asset</info>
  </metadata>
  <title>Wobblekit Emblem</title>
  <g id="empty-wrapper-group"></g>
  <rect x="20.0000" y="20.0000" width="200.0000" height="200.0000" rx="44.5000" fill="#0A0A0A" />
  <path id="orbit-arc" d="M 52.1234 148.5678 C 52.1234 90.4321, 98.8765 56.2345, 142.3456 64.8912 S 196.4321 122.1111, 168.7654 166.9876 Q 130.5000 202.2500, 74.1234 176.4321 Z" stroke="#FAFAFA" stroke-width="5.5000" stroke-linecap="round" fill="none" />
  <path id="inner-wave" d="M 68.0000 124.0000 Q 96.0000 84.0000, 120.0000 124.0000 T 172.0000 124.0000" stroke="#FAFAFA" stroke-width="9.0000" stroke-linecap="round" fill="none" />
  <circle cx="120.0000" cy="120.0000" r="10.2500" fill="#FAFAFA" />
</svg>`;

function byteLength(s: string): number {
  return new TextEncoder().encode(s).length;
}

function roundDecimalStrings(val: string, precision: number): string {
  const factor = Math.pow(10, precision);
  return val.replace(/-?\d+\.\d+/g, (num) => {
    const n = parseFloat(num);
    if (!Number.isFinite(n)) return num;
    const rounded = Math.round(n * factor) / factor;
    return String(rounded);
  });
}

export function parsePathCommands(d: string): SvgPathCommand[] {
  const rx = /([a-zA-Z])([^a-zA-Z]*)/g;
  const out: SvgPathCommand[] = [];
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = rx.exec(d)) !== null) {
    const cmd = m[1];
    const upper = cmd.toUpperCase();
    if (!CMD_NAMES[upper]) continue;
    const numMatches = m[2].match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? [];
    const args = numMatches.map((n) => Math.round(parseFloat(n) * 100) / 100);
    out.push({
      index: idx++,
      cmd,
      isRelative: cmd === cmd.toLowerCase(),
      label: CMD_NAMES[upper] + (cmd === cmd.toLowerCase() ? ' (rel)' : ''),
      args,
      raw: `${cmd}${m[2].trim()}`,
    });
  }
  return out;
}

function sanitizeDom(doc: Document, securityStripped: string[]): Element | null {
  const svg = doc.querySelector('svg');
  if (!svg) return null;

  for (const tag of DANGEROUS_TAGS) {
    const found = Array.from(svg.getElementsByTagName(tag));
    if (found.length > 0) {
      securityStripped.push(`Removed <${tag}> (${found.length})`);
      for (const el of found) el.remove();
    }
  }

  const all = [svg, ...Array.from(svg.querySelectorAll('*'))];
  for (const el of all) {
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
        securityStripped.push(`Removed handler ${attr.name}`);
      } else if ((name === 'href' || name === 'xlink:href') && val.startsWith('javascript:')) {
        el.removeAttribute(attr.name);
        securityStripped.push(`Removed javascript: URL on ${attr.name}`);
      }
    }
  }
  return svg;
}

export function analyzeAndOptimizeSvg(rawInput: string, opts: SvgOptimizeOptions): SvgAnalysis {
  const originalBytes = byteLength(rawInput);
  const securityStripped: string[] = [];

  const parser = new DOMParser();
  const doc = parser.parseFromString(rawInput, 'image/svg+xml');
  const parseErr = doc.querySelector('parsererror');
  if (parseErr) {
    return {
      optimizedSvg: rawInput,
      safePreviewSvg: '',
      originalBytes,
      optimizedBytes: originalBytes,
      savedBytes: 0,
      savedPercent: 0,
      securityStripped: ['Invalid SVG XML syntax'],
      viewBox: '—',
      width: '—',
      height: '—',
      elementCounts: [],
      colors: [],
      paths: [],
    };
  }

  const svg = sanitizeDom(doc, securityStripped);
  if (!svg) {
    return {
      optimizedSvg: rawInput,
      safePreviewSvg: '',
      originalBytes,
      optimizedBytes: originalBytes,
      savedBytes: 0,
      savedPercent: 0,
      securityStripped: ['No root <svg> element found'],
      viewBox: '—',
      width: '—',
      height: '—',
      elementCounts: [],
      colors: [],
      paths: [],
    };
  }

  // Ensure xmlns for standalone img rendering & downloads
  if (!svg.getAttribute('xmlns')) {
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }

  // Inspect BEFORE destructive stripping for rich DOM stats
  const viewBox = svg.getAttribute('viewBox') ?? 'auto';
  const width = svg.getAttribute('width') ?? 'auto';
  const height = svg.getAttribute('height') ?? 'auto';

  const countMap = new Map<string, number>();
  const colorSet = new Set<string>();
  const paths: SvgPathInfo[] = [];

  Array.from(svg.querySelectorAll('*')).forEach((el, i) => {
    const tag = el.tagName.toLowerCase();
    countMap.set(tag, (countMap.get(tag) ?? 0) + 1);
    for (const ca of ['fill', 'stroke']) {
      const val = el.getAttribute(ca)?.trim();
      if (val && val !== 'none' && val !== 'transparent') colorSet.add(val);
    }
    if (tag === 'path') {
      const d = el.getAttribute('d') ?? '';
      paths.push({
        id: el.getAttribute('id') || `path-${i + 1}`,
        d,
        commands: parsePathCommands(d),
      });
    }
  });

  // Safe preview clone BEFORE stripping whitespace/colors (still sanitized!)
  const safePreviewSvg = new XMLSerializer().serializeToString(svg.cloneNode(true));

  // Optimize DOM tree
  if (opts.stripMetadata) {
    for (const tag of ['metadata', 'title', 'desc']) {
      Array.from(svg.getElementsByTagName(tag)).forEach((el) => el.remove());
    }
    Array.from(svg.querySelectorAll('*')).concat(svg).forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        if (/^(inkscape|sodipodi|sketch|xmlns:inkscape|xmlns:sodipodi|data-name):?/.test(attr.name)) {
          el.removeAttribute(attr.name);
        }
      }
    });
  }

  if (opts.stripComments) {
    const walker = doc.createTreeWalker(svg, NodeFilter.SHOW_COMMENT);
    const comments: Node[] = [];
    let cur = walker.nextNode();
    while (cur) {
      comments.push(cur);
      cur = walker.nextNode();
    }
    comments.forEach((n) => n.parentNode?.removeChild(n));
  }

  if (opts.stripEmptyGroups) {
    for (let pass = 0; pass < 3; pass++) {
      Array.from(svg.getElementsByTagName('g')).forEach((g) => {
        if (g.children.length === 0 && !g.textContent?.trim()) g.remove();
      });
    }
  }

  if (opts.roundNumbers || opts.normalizeCurrentColor) {
    const numAttrs = new Set(['d', 'points', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height', 'stroke-width', 'viewBox']);
    Array.from(svg.querySelectorAll('*')).concat(svg).forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        if (opts.roundNumbers && numAttrs.has(attr.name)) {
          el.setAttribute(attr.name, roundDecimalStrings(attr.value, opts.precision));
        }
        if (opts.normalizeCurrentColor && (attr.name === 'fill' || attr.name === 'stroke')) {
          const v = attr.value.trim().toLowerCase();
          if (v && v !== 'none' && v !== 'transparent') {
            el.setAttribute(attr.name, 'currentColor');
          }
        }
      }
    });
  }

  let optimizedSvg = new XMLSerializer().serializeToString(svg);
  if (opts.stripProlog) {
    optimizedSvg = optimizedSvg.replace(/<\?xml[\s\S]*?\?>/gi, '').replace(/<!DOCTYPE[\s\S]*?>/gi, '');
  }
  if (opts.collapseWhitespace) {
    optimizedSvg = optimizedSvg.replace(/>\s+</g, '><').replace(/\s{2,}/g, ' ').trim();
  }

  const optimizedBytes = byteLength(optimizedSvg);
  const savedBytes = Math.max(0, originalBytes - optimizedBytes);
  const savedPercent = originalBytes > 0 ? Math.round((savedBytes / originalBytes) * 1000) / 10 : 0;

  return {
    optimizedSvg,
    safePreviewSvg,
    originalBytes,
    optimizedBytes,
    savedBytes,
    savedPercent,
    securityStripped,
    viewBox,
    width,
    height,
    elementCounts: Array.from(countMap.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count),
    colors: Array.from(colorSet),
    paths,
  };
}

const ATTR_REACT_MAP: Record<string, string> = {
  class: 'className',
  'stroke-width': 'strokeWidth',
  'stroke-linecap': 'strokeLinecap',
  'stroke-linejoin': 'strokeLinejoin',
  'stroke-dasharray': 'strokeDasharray',
  'stroke-dashoffset': 'strokeDashoffset',
  'stroke-miterlimit': 'strokeMiterlimit',
  'stroke-opacity': 'strokeOpacity',
  'fill-rule': 'fillRule',
  'fill-opacity': 'fillOpacity',
  'clip-path': 'clipPath',
  'clip-rule': 'clipRule',
  'stop-color': 'stopColor',
  'stop-opacity': 'stopOpacity',
  'font-family': 'fontFamily',
  'font-size': 'fontSize',
  'font-weight': 'fontWeight',
  'text-anchor': 'textAnchor',
  'dominant-baseline': 'dominantBaseline',
  'xmlns:xlink': 'xmlnsXlink',
  'xlink:href': 'xlinkHref',
};

export function svgToReactTsx(svgMarkup: string, componentName = 'CustomIcon'): string {
  const safeName = componentName.replace(/[^A-Za-z0-9]/g, '') || 'CustomIcon';
  const name = safeName.charAt(0).toUpperCase() + safeName.slice(1);
  let body = svgMarkup
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();

  for (const [kebab, camel] of Object.entries(ATTR_REACT_MAP)) {
    body = body.replace(new RegExp(`\\b${kebab}=`, 'g'), `${camel}=`);
  }
  body = body.replace(/<svg\b([^>]*)>/, '<svg$1 {...props}>');

  return `import type { SVGProps } from 'react';\n\nexport function ${name}(props: SVGProps<SVGSVGElement>) {\n  return (\n    ${body}\n  );\n}\n`;
}

export async function rasterizeSvgToPng(svgMarkup: string, scale: 1 | 2 | 4, bgHex: string | null): Promise<Blob> {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgMarkup, 'image/svg+xml');
  const svg = doc.querySelector('svg');
  let baseW = 240;
  let baseH = 240;
  if (svg) {
    const vb = svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
    if (vb && vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
      baseW = vb[2];
      baseH = vb[3];
    } else {
      const pw = parseFloat(svg.getAttribute('width') ?? '');
      const ph = parseFloat(svg.getAttribute('height') ?? '');
      if (pw > 0 && ph > 0) {
        baseW = pw;
        baseH = ph;
      }
    }
    if (!svg.getAttribute('xmlns')) svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  }
  const finalSvg = new XMLSerializer().serializeToString(doc);
  const url = URL.createObjectURL(new Blob([finalSvg], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('Failed to rasterize SVG'));
      i.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(baseW * scale));
    canvas.height = Math.max(1, Math.round(baseH * scale));
    const ctx = canvas.getContext('2d')!;
    if (bgHex) {
      ctx.fillStyle = bgHex;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('PNG encode failed'))), 'image/png');
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
