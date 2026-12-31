import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Eye,
  Image as ImageIcon,
  Layers,
  Trash2,
  Type,
  Upload,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  SectionCard,
  SliderField,
  Tabs,
  ToolShell,
  canvasToBlob,
  downloadBlob,
  formatBytes,
  useToast,
} from '../../../core';

type PresetId =
  | 'og'
  | 'yt-thumb'
  | 'yt-banner'
  | 'x-header'
  | 'linkedin-banner'
  | 'ig-square';

type LayoutId = 'minimal' | 'split' | 'bold' | 'corner';
type MockupPlatform = 'x' | 'slack' | 'whatsapp';
type BgPattern = 'none' | 'grid' | 'dots' | 'stripes';

interface SocialPreset {
  id: PresetId;
  label: string;
  shortLabel: string;
  width: number;
  height: number;
  ratio: string;
  note?: string;
}

const PRESETS: SocialPreset[] = [
  { id: 'og', label: 'Open Graph', shortLabel: 'OG Card', width: 1200, height: 630, ratio: '1.91:1' },
  { id: 'yt-thumb', label: 'YouTube Thumb', shortLabel: 'YT Thumb', width: 1280, height: 720, ratio: '16:9' },
  {
    id: 'yt-banner',
    label: 'YouTube Banner',
    shortLabel: 'YT Banner',
    width: 2560,
    height: 1440,
    ratio: '16:9',
    note: 'Text safe area: 1546 × 423 center band',
  },
  { id: 'x-header', label: 'X Header', shortLabel: 'X Header', width: 1500, height: 500, ratio: '3:1' },
  { id: 'linkedin-banner', label: 'LinkedIn Banner', shortLabel: 'LinkedIn', width: 1584, height: 396, ratio: '4:1' },
  { id: 'ig-square', label: 'IG Square', shortLabel: 'IG 1:1', width: 1080, height: 1080, ratio: '1:1' },
];

const LAYOUTS: { id: LayoutId; label: string; desc: string }[] = [
  { id: 'minimal', label: 'Minimal Centered', desc: 'Balanced editorial card' },
  { id: 'split', label: 'Split Editorial', desc: 'Text left, framed visual right' },
  { id: 'bold', label: 'Bold Thumbnail', desc: 'High-impact stacked display' },
  { id: 'corner', label: 'Corner Badge', desc: 'Anchored frame with eyebrow' },
];

interface BgTheme {
  id: string;
  label: string;
  bgStart: string;
  bgEnd: string;
  text: string;
  muted: string;
  accent: string;
  accentText: string;
  pattern: BgPattern;
}

const BG_THEMES: BgTheme[] = [
  {
    id: 'noir',
    label: 'Noir',
    bgStart: '#09090b',
    bgEnd: '#18181b',
    text: '#fafafa',
    muted: '#a1a1aa',
    accent: '#fafafa',
    accentText: '#09090b',
    pattern: 'grid',
  },
  {
    id: 'paper',
    label: 'Paper',
    bgStart: '#fafafa',
    bgEnd: '#f4f4f5',
    text: '#0a0a0a',
    muted: '#525252',
    accent: '#0a0a0a',
    accentText: '#fafafa',
    pattern: 'grid',
  },
  {
    id: 'ink',
    label: 'Pure Ink',
    bgStart: '#000000',
    bgEnd: '#09090b',
    text: '#ffffff',
    muted: '#a1a1aa',
    accent: '#ffffff',
    accentText: '#000000',
    pattern: 'none',
  },
  {
    id: 'stone',
    label: 'Editorial',
    bgStart: '#ffffff',
    bgEnd: '#e4e4e7',
    text: '#111113',
    muted: '#525252',
    accent: '#18181b',
    accentText: '#ffffff',
    pattern: 'dots',
  },
  {
    id: 'charcoal',
    label: 'Charcoal',
    bgStart: '#18181b',
    bgEnd: '#27272a',
    text: '#fafafa',
    muted: '#d4d4d8',
    accent: '#e4e4e7',
    accentText: '#09090b',
    pattern: 'stripes',
  },
];

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      if (lines.length < maxLines) lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
        if (lines.length >= maxLines) break;
      }
    }
    if (current && lines.length < maxLines) lines.push(current);
    if (lines.length >= maxLines) break;
  }

  if (lines.length === maxLines && text.trim().length > 0) {
    const last = lines[maxLines - 1];
    if (ctx.measureText(last).width > maxWidth) {
      let truncated = last;
      while (truncated.length > 1 && ctx.measureText(`${truncated}…`).width > maxWidth) {
        truncated = truncated.slice(0, -1);
      }
      lines[maxLines - 1] = `${truncated}…`;
    }
  }
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) {
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const scale = Math.max(dw / iw, dh / ih);
  const sw = dw / scale;
  const sh = dh / scale;
  const sx = (iw - sw) / 2;
  const sy = (ih - sh) / 2;
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

function drawImageContain(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  dx: number,
  dy: number,
  dw: number,
  dh: number
) {
  const iw = img.naturalWidth || img.width || 1;
  const ih = img.naturalHeight || img.height || 1;
  const scale = Math.min(dw / iw, dh / ih);
  const rw = iw * scale;
  const rh = ih * scale;
  ctx.drawImage(img, dx + (dw - rw) / 2, dy + (dh - rh) / 2, rw, rh);
}

function generateDemoBackdropDataUrl(): string {
  const c = document.createElement('canvas');
  c.width = 1280;
  c.height = 720;
  const ctx = c.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 1280, 720);
  grad.addColorStop(0, '#09090b');
  grad.addColorStop(0.55, '#18181b');
  grad.addColorStop(1, '#27272a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1280, 720);

  // Subtle architectural arcs
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 1.5;
  for (let r = 140; r <= 780; r += 80) {
    ctx.beginPath();
    ctx.arc(980, 360, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Diagonal hairline accents
  ctx.strokeStyle = 'rgba(255,255,255,0.045)';
  for (let x = -400; x < 1600; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 360, 720);
    ctx.stroke();
  }

  // Abstract monochrome prism bars
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  ctx.fillRect(880, 120, 120, 480);
  ctx.fillStyle = 'rgba(255,255,255,0.11)';
  ctx.fillRect(1020, 190, 88, 410);
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  ctx.fillRect(760, 240, 96, 360);

  return c.toDataURL('image/png');
}

function generateDemoLogoDataUrl(): string {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  drawRoundedRect(ctx, 8, 8, 240, 240, 56);
  ctx.fillStyle = '#fafafa';
  ctx.fill();
  ctx.fillStyle = '#09090b';
  ctx.font = '800 132px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('W', 128, 134);
  return c.toDataURL('image/png');
}

function isDarkHex(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return true;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 < 140;
}

export default function OgThumbnailStudio() {
  const { toast } = useToast();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgInputRef = useRef<HTMLInputElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const registryRef = useRef<DisposableRegistry | null>(null);
  if (!registryRef.current) registryRef.current = new DisposableRegistry();

  const [presetId, setPresetId] = useState<PresetId>('og');
  const [layout, setLayout] = useState<LayoutId>('split');
  const [mockupTab, setMockupTab] = useState<MockupPlatform>('x');

  const [title, setTitle] = useState('Local AI workflows without cloud latency');
  const [subtitle, setSubtitle] = useState('Run private tools straight in browser RAM — zero uploads, zero signup, instant export.');
  const [badge, setBadge] = useState('ENGINEERING NOTE');
  const [author, setAuthor] = useState('wobblekit studio');
  const [domain, setDomain] = useState('wobblekit.app/social');

  const [bgStart, setBgStart] = useState('#09090b');
  const [bgEnd, setBgEnd] = useState('#18181b');
  const [textColor, setTextColor] = useState('#fafafa');
  const [mutedColor, setMutedColor] = useState('#a1a1aa');
  const [accentColor, setAccentColor] = useState('#fafafa');
  const [accentTextColor, setAccentTextColor] = useState('#09090b');
  const [pattern, setPattern] = useState<BgPattern>('grid');
  const [showFrame, setShowFrame] = useState(true);
  const [showSafeGuide, setShowSafeGuide] = useState(false);

  const [fontScale, setFontScale] = useState(100);
  const [scrimOpacity, setScrimOpacity] = useState(52);
  const [bgBlur, setBgBlur] = useState(0);
  const [bgFit, setBgFit] = useState<'cover' | 'contain'>('cover');
  const [exportFormat, setExportFormat] = useState<'png' | 'jpg'>('png');
  const [jpgQuality, setJpgQuality] = useState(92);

  const [bgImg, setBgImg] = useState<HTMLImageElement | null>(null);
  const [bgName, setBgName] = useState<string>('');
  const [logoImg, setLogoImg] = useState<HTMLImageElement | null>(null);
  const [logoName, setLogoName] = useState<string>('');
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [lastSize, setLastSize] = useState<number>(0);

  const preset = useMemo(
    () => PRESETS.find((p) => p.id === presetId) ?? PRESETS[0],
    [presetId]
  );

  useEffect(() => {
    const reg = registryRef.current!;
    return () => reg.disposeAll();
  }, []);

  const loadImageFromSrc = useCallback((src: string, onDone: (img: HTMLImageElement) => void) => {
    const img = new Image();
    img.onload = () => onDone(img);
    img.src = src;
  }, []);

  const handleUploadBg = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      const url = registryRef.current!.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        setBgImg(img);
        setBgName(file.name);
        toast('Background image loaded', { description: `${img.naturalWidth} × ${img.naturalHeight}px`, kind: 'success' });
      };
      img.onerror = () => {
        registryRef.current!.revokeObjectURL(url);
        toast('Could not decode image', { kind: 'error' });
      };
      img.src = url;
    },
    [toast]
  );

  const handleUploadLogo = useCallback(
    (file: File | undefined) => {
      if (!file) return;
      const url = registryRef.current!.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        setLogoImg(img);
        setLogoName(file.name);
        toast('Logo uploaded', { kind: 'success' });
      };
      img.onerror = () => {
        registryRef.current!.revokeObjectURL(url);
        toast('Could not decode logo', { kind: 'error' });
      };
      img.src = url;
    },
    [toast]
  );

  const applyTheme = useCallback((theme: BgTheme) => {
    setBgStart(theme.bgStart);
    setBgEnd(theme.bgEnd);
    setTextColor(theme.text);
    setMutedColor(theme.muted);
    setAccentColor(theme.accent);
    setAccentTextColor(theme.accentText);
    setPattern(theme.pattern);
  }, []);

  const handleLoadDemo = useCallback(() => {
    setPresetId('yt-thumb');
    setLayout('bold');
    setTitle('BUILD 70 OFFLINE\nWEB TOOLS');
    setSubtitle('Zero servers. Zero subscriptions. Pure browser engineering.');
    setBadge('NEW GUIDE · 2026');
    setAuthor('wobblekit');
    setDomain('wobblekit.app/social/og-thumbnail-studio');
    setBgStart('#09090b');
    setBgEnd('#18181b');
    setTextColor('#fafafa');
    setMutedColor('#d4d4d8');
    setAccentColor('#fafafa');
    setAccentTextColor('#09090b');
    setPattern('grid');
    setScrimOpacity(38);
    setBgBlur(0);
    setShowFrame(true);
    setFontScale(105);

    loadImageFromSrc(generateDemoBackdropDataUrl(), (img) => {
      setBgImg(img);
      setBgName('demo-architectural-noir.png');
    });
    loadImageFromSrc(generateDemoLogoDataUrl(), (img) => {
      setLogoImg(img);
      setLogoName('demo-wobblekit-mark.png');
    });
    toast('Demo sample loaded', { description: 'YouTube Thumbnail 1280×720 with custom backdrop & mark', kind: 'success' });
  }, [loadImageFromSrc, toast]);

  const drawCanvas = useCallback(
    (target: HTMLCanvasElement, includeGuide: boolean) => {
      const { width: W, height: H } = preset;
      target.width = W;
      target.height = H;
      const ctx = target.getContext('2d')!;
      const scale = Math.min(W / 1200, H / 630);
      const pad = Math.round(Math.min(W, H) * (H / W < 0.35 ? 0.14 : 0.085));
      const darkBg = isDarkHex(bgStart);

      ctx.save();
      // Base gradient background
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, bgStart);
      grad.addColorStop(1, bgEnd);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);

      // Subtle monochrome pattern
      if (pattern === 'grid') {
        const step = Math.max(28, Math.round(44 * scale));
        ctx.strokeStyle = darkBg ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.055)';
        ctx.lineWidth = Math.max(1, Math.round(scale));
        for (let x = step; x < W; x += step) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, H);
          ctx.stroke();
        }
        for (let y = step; y < H; y += step) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(W, y);
          ctx.stroke();
        }
      } else if (pattern === 'dots') {
        const step = Math.max(22, Math.round(32 * scale));
        const r = Math.max(1.2, 1.8 * scale);
        ctx.fillStyle = darkBg ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.1)';
        for (let x = step; x < W; x += step) {
          for (let y = step; y < H; y += step) {
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else if (pattern === 'stripes') {
        const step = Math.max(24, Math.round(36 * scale));
        ctx.strokeStyle = darkBg ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.045)';
        ctx.lineWidth = Math.max(1, 2 * scale);
        for (let x = -H; x < W + H; x += step) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x + H * 0.65, H);
          ctx.stroke();
        }
      }

      // Uploaded background image
      if (bgImg && layout !== 'split') {
        ctx.save();
        if (bgBlur > 0) ctx.filter = `blur(${Math.round(bgBlur * scale)}px)`;
        if (bgFit === 'cover') {
          drawImageCover(ctx, bgImg, 0, 0, W, H);
        } else {
          drawImageContain(ctx, bgImg, 0, 0, W, H);
        }
        ctx.restore();

        // Scrim overlay for text legibility
        const alpha = Math.max(0, Math.min(0.95, scrimOpacity / 100));
        ctx.fillStyle = darkBg ? `rgba(9,9,11,${alpha})` : `rgba(250,250,250,${alpha})`;
        ctx.fillRect(0, 0, W, H);
      }

      // Outer hairline editorial frame
      if (showFrame) {
        const inset = Math.round(Math.min(W, H) * 0.038);
        ctx.strokeStyle = darkBg ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.14)';
        ctx.lineWidth = Math.max(1, Math.round(1.5 * scale));
        drawRoundedRect(ctx, inset, inset, W - inset * 2, H - inset * 2, Math.max(8, Math.round(16 * scale)));
        ctx.stroke();
      }

      const fontFactor = fontScale / 100;
      const isUltraWide = W / H >= 2.8;
      const fontFamily = 'ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif';

      const drawBadge = (x: number, y: number, align: 'left' | 'center') => {
        if (!badge.trim()) return 0;
        const size = Math.max(14, Math.round((isUltraWide ? 18 : 20) * scale * fontFactor));
        ctx.font = `700 ${size}px ${fontFamily}`;
        const label = badge.trim().toUpperCase();
        const tw = ctx.measureText(label).width;
        const px = Math.round(size * 0.9);
        const py = Math.round(size * 0.5);
        const bh = size + py * 2;
        const bw = tw + px * 2;
        const bx = align === 'center' ? x - bw / 2 : x;
        drawRoundedRect(ctx, bx, y, bw, bh, Math.round(bh * 0.28));
        ctx.fillStyle = accentColor;
        ctx.fill();
        ctx.fillStyle = accentTextColor;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, bx + px, y + bh / 2 + 1);
        return bh;
      };

      const drawBrandRow = (x: number, y: number, align: 'left' | 'center') => {
        const logoSize = logoImg ? Math.round((isUltraWide ? 36 : 44) * scale) : 0;
        const textSize = Math.max(15, Math.round((isUltraWide ? 20 : 22) * scale));
        const labelParts = [author.trim(), domain.trim()].filter(Boolean);
        const metaText = labelParts.join('  ·  ');
        ctx.font = `600 ${textSize}px ${fontFamily}`;
        const tw = metaText ? ctx.measureText(metaText).width : 0;
        const gap = logoImg && metaText ? Math.round(14 * scale) : 0;
        const totalW = logoSize + gap + tw;
        let cursorX = align === 'center' ? x - totalW / 2 : x;

        if (logoImg) {
          ctx.save();
          drawRoundedRect(ctx, cursorX, y - logoSize / 2, logoSize, logoSize, Math.round(logoSize * 0.22));
          ctx.clip();
          drawImageCover(ctx, logoImg, cursorX, y - logoSize / 2, logoSize, logoSize);
          ctx.restore();
          cursorX += logoSize + gap;
        }
        if (metaText) {
          ctx.fillStyle = mutedColor;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(metaText, cursorX, y + 1);
        }
      };

      // Layout implementations
      if (layout === 'minimal') {
        const contentW = W - pad * 2.4;
        const titleSize = Math.max(28, Math.round((isUltraWide ? 48 : 66) * scale * fontFactor));
        const subSize = Math.max(16, Math.round((isUltraWide ? 22 : 26) * scale * fontFactor));
        const maxLines = isUltraWide ? 2 : 3;

        ctx.font = `800 ${titleSize}px ${fontFamily}`;
        const tLines = wrapTextLines(ctx, title || 'Your headline here', contentW, maxLines);
        ctx.font = `400 ${subSize}px ${fontFamily}`;
        const sLines = subtitle.trim() ? wrapTextLines(ctx, subtitle, contentW * 0.85, isUltraWide ? 1 : 2) : [];

        const titleH = tLines.length * titleSize * 1.12;
        const subH = sLines.length * subSize * 1.4;
        const badgeH = badge.trim() ? Math.round(40 * scale * fontFactor) + Math.round(24 * scale) : 0;
        const gapTitleSub = sLines.length ? Math.round(22 * scale) : 0;
        const brandH = author.trim() || domain.trim() || logoImg ? Math.round(64 * scale) : 0;
        const totalH = badgeH + titleH + gapTitleSub + subH + brandH;
        let y = Math.round((H - totalH) / 2);

        if (badge.trim()) {
          const bh = drawBadge(W / 2, y, 'center');
          y += bh + Math.round(26 * scale);
        }

        ctx.font = `800 ${titleSize}px ${fontFamily}`;
        ctx.fillStyle = textColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        for (const line of tLines) {
          ctx.fillText(line, W / 2, y);
          y += titleSize * 1.12;
        }

        if (sLines.length > 0) {
          y += gapTitleSub;
          ctx.font = `400 ${subSize}px ${fontFamily}`;
          ctx.fillStyle = mutedColor;
          for (const line of sLines) {
            ctx.fillText(line, W / 2, y);
            y += subSize * 1.4;
          }
        }

        if (brandH > 0) {
          y += Math.round(28 * scale);
          ctx.strokeStyle = darkBg ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.16)';
          ctx.lineWidth = Math.max(1, scale);
          ctx.beginPath();
          ctx.moveTo(W / 2 - 42 * scale, y);
          ctx.lineTo(W / 2 + 42 * scale, y);
          ctx.stroke();
          drawBrandRow(W / 2, y + Math.round(34 * scale), 'center');
        }
      } else if (layout === 'split') {
        const splitX = Math.round(W * (isUltraWide ? 0.64 : 0.58));
        const leftW = splitX - pad * 1.6;
        const titleSize = Math.max(26, Math.round((isUltraWide ? 44 : 58) * scale * fontFactor));
        const subSize = Math.max(15, Math.round((isUltraWide ? 20 : 24) * scale * fontFactor));

        let y = pad;
        if (badge.trim()) {
          const bh = drawBadge(pad, y, 'left');
          y += bh + Math.round(26 * scale);
        }

        ctx.font = `800 ${titleSize}px ${fontFamily}`;
        const tLines = wrapTextLines(ctx, title || 'Your headline here', leftW, isUltraWide ? 2 : 4);
        ctx.fillStyle = textColor;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        for (const line of tLines) {
          ctx.fillText(line, pad, y);
          y += titleSize * 1.12;
        }

        if (subtitle.trim()) {
          y += Math.round(20 * scale);
          ctx.font = `400 ${subSize}px ${fontFamily}`;
          const sLines = wrapTextLines(ctx, subtitle, leftW, isUltraWide ? 2 : 3);
          ctx.fillStyle = mutedColor;
          for (const line of sLines) {
            ctx.fillText(line, pad, y);
            y += subSize * 1.38;
          }
        }

        drawBrandRow(pad, H - pad - Math.round(14 * scale), 'left');

        // Right visual frame
        const rx = splitX;
        const ry = pad;
        const rw = W - splitX - pad;
        const rh = H - pad * 2;
        ctx.save();
        drawRoundedRect(ctx, rx, ry, rw, rh, Math.max(10, Math.round(20 * scale)));
        ctx.fillStyle = darkBg ? '#18181b' : '#e4e4e7';
        ctx.fill();
        ctx.clip();

        if (bgImg) {
          if (bgBlur > 0) ctx.filter = `blur(${Math.round(bgBlur * scale)}px)`;
          if (bgFit === 'cover') drawImageCover(ctx, bgImg, rx, ry, rw, rh);
          else drawImageContain(ctx, bgImg, rx, ry, rw, rh);
          ctx.filter = 'none';
          const alpha = Math.max(0, Math.min(0.8, (scrimOpacity / 100) * 0.45));
          ctx.fillStyle = darkBg ? `rgba(9,9,11,${alpha})` : `rgba(255,255,255,${alpha})`;
          ctx.fillRect(rx, ry, rw, rh);
        } else {
          // Crisp monochrome geometric placeholder graphic
          ctx.strokeStyle = darkBg ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.12)';
          ctx.lineWidth = Math.max(1, 1.5 * scale);
          const cx = rx + rw / 2;
          const cy = ry + rh / 2;
          const maxR = Math.min(rw, rh) * 0.42;
          for (let i = 1; i <= 4; i++) {
            ctx.beginPath();
            ctx.arc(cx, cy, (maxR * i) / 4, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.fillStyle = textColor;
          ctx.font = `700 ${Math.round(Math.min(rw, rh) * 0.19)}px ${fontFamily}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const initials = (author.trim() || 'WK')
            .split(/\s+/)
            .map((w) => w[0])
            .join('')
            .slice(0, 2)
            .toUpperCase();
          ctx.fillText(initials, cx, cy);
          ctx.font = `500 ${Math.max(12, Math.round(16 * scale))}px ui-monospace, monospace`;
          ctx.fillStyle = mutedColor;
          ctx.fillText(`${W} × ${H}`, cx, ry + rh - Math.round(28 * scale));
        }
        ctx.restore();

        ctx.strokeStyle = darkBg ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.16)';
        ctx.lineWidth = Math.max(1, 1.5 * scale);
        drawRoundedRect(ctx, rx, ry, rw, rh, Math.max(10, Math.round(20 * scale)));
        ctx.stroke();
      } else if (layout === 'bold') {
        const contentW = W - pad * 2;
        const titleSize = Math.max(36, Math.round((isUltraWide ? 62 : 94) * scale * fontFactor));
        const subSize = Math.max(18, Math.round((isUltraWide ? 24 : 30) * scale * fontFactor));

        let topY = pad;
        if (badge.trim()) {
          const bh = drawBadge(pad, topY, 'left');
          topY += bh + Math.round(24 * scale);
        }

        // Logo top-right
        if (logoImg) {
          const ls = Math.round((isUltraWide ? 54 : 74) * scale);
          ctx.save();
          drawRoundedRect(ctx, W - pad - ls, pad, ls, ls, Math.round(ls * 0.22));
          ctx.clip();
          drawImageCover(ctx, logoImg, W - pad - ls, pad, ls, ls);
          ctx.restore();
        }

        ctx.font = `900 ${titleSize}px ${fontFamily}`;
        const tLines = wrapTextLines(ctx, (title || 'BOLD HEADLINE').toUpperCase(), contentW, isUltraWide ? 2 : 3);
        const lineH = titleSize * 1.02;
        const blockH = tLines.length * lineH;
        const subBlockH = subtitle.trim() ? subSize * 1.5 + Math.round(18 * scale) : 0;
        let y = Math.max(topY, H - pad - Math.round(52 * scale) - subBlockH - blockH);

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        tLines.forEach((line, idx) => {
          // Highlight bar on last line for thumbnail punch
          if (idx === tLines.length - 1) {
            const lw = ctx.measureText(line).width;
            const px = Math.round(18 * scale);
            const py = Math.round(6 * scale);
            ctx.fillStyle = accentColor;
            drawRoundedRect(ctx, pad - px * 0.4, y - py * 0.4, lw + px * 1.2, titleSize * 1.02, Math.round(10 * scale));
            ctx.fill();
            ctx.fillStyle = accentTextColor;
          } else {
            ctx.fillStyle = textColor;
          }
          ctx.fillText(line, pad, y);
          y += lineH + Math.round(8 * scale);
        });

        if (subtitle.trim()) {
          y += Math.round(10 * scale);
          ctx.font = `500 ${subSize}px ${fontFamily}`;
          ctx.fillStyle = mutedColor;
          const sLines = wrapTextLines(ctx, subtitle, contentW * 0.85, 1);
          if (sLines[0]) ctx.fillText(sLines[0], pad, y);
        }

        // Bottom hairline + domain
        ctx.fillStyle = mutedColor;
        ctx.font = `600 ${Math.max(14, Math.round(20 * scale))}px ui-monospace, monospace`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        if (author.trim() || domain.trim()) {
          ctx.fillText([author.trim(), domain.trim()].filter(Boolean).join(' / '), W - pad, H - pad);
        }
      } else {
        // Corner Badge editorial layout
        const contentW = W - pad * 2.1;
        const titleSize = Math.max(28, Math.round((isUltraWide ? 48 : 64) * scale * fontFactor));
        const subSize = Math.max(16, Math.round((isUltraWide ? 21 : 25) * scale * fontFactor));

        // Top row: badge left, logo/meta right
        if (badge.trim()) {
          drawBadge(pad, pad, 'left');
        }
        if (logoImg) {
          const ls = Math.round((isUltraWide ? 48 : 62) * scale);
          ctx.save();
          drawRoundedRect(ctx, W - pad - ls, pad, ls, ls, Math.round(ls * 0.22));
          ctx.clip();
          drawImageCover(ctx, logoImg, W - pad - ls, pad, ls, ls);
          ctx.restore();
        } else {
          ctx.font = `600 ${Math.max(13, Math.round(18 * scale))}px ui-monospace, monospace`;
          ctx.fillStyle = mutedColor;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          ctx.fillText(preset.ratio, W - pad, pad + Math.round(8 * scale));
        }

        // Bottom anchored headline block
        ctx.font = `800 ${titleSize}px ${fontFamily}`;
        const tLines = wrapTextLines(ctx, title || 'Your headline here', contentW, isUltraWide ? 2 : 3);
        ctx.font = `400 ${subSize}px ${fontFamily}`;
        const sLines = subtitle.trim() ? wrapTextLines(ctx, subtitle, contentW * 0.8, 2) : [];

        const footH = Math.round(64 * scale);
        const subH = sLines.length * subSize * 1.38 + (sLines.length ? Math.round(16 * scale) : 0);
        const titleH = tLines.length * titleSize * 1.12;
        let y = H - pad - footH - subH - titleH;

        ctx.font = `800 ${titleSize}px ${fontFamily}`;
        ctx.fillStyle = textColor;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        for (const line of tLines) {
          ctx.fillText(line, pad, y);
          y += titleSize * 1.12;
        }

        if (sLines.length > 0) {
          y += Math.round(16 * scale);
          ctx.font = `400 ${subSize}px ${fontFamily}`;
          ctx.fillStyle = mutedColor;
          for (const line of sLines) {
            ctx.fillText(line, pad, y);
            y += subSize * 1.38;
          }
        }

        const lineY = H - pad - Math.round(42 * scale);
        ctx.strokeStyle = darkBg ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.16)';
        ctx.lineWidth = Math.max(1, scale);
        ctx.beginPath();
        ctx.moveTo(pad, lineY);
        ctx.lineTo(W - pad, lineY);
        ctx.stroke();

        ctx.font = `600 ${Math.max(14, Math.round(20 * scale))}px ${fontFamily}`;
        ctx.fillStyle = textColor;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(author.trim(), pad, H - pad);

        ctx.fillStyle = mutedColor;
        ctx.font = `500 ${Math.max(13, Math.round(18 * scale))}px ui-monospace, monospace`;
        ctx.textAlign = 'right';
        ctx.fillText(domain.trim(), W - pad, H - pad);
      }

      // Optional YouTube Banner safe-area guide (preview only)
      if (includeGuide && preset.id === 'yt-banner') {
        const safeW = 1546;
        const safeH = 423;
        const sx = (W - safeW) / 2;
        const sy = (H - safeH) / 2;
        ctx.save();
        ctx.strokeStyle = darkBg ? 'rgba(255,255,255,0.75)' : 'rgba(0,0,0,0.75)';
        ctx.lineWidth = 4;
        ctx.setLineDash([16, 10]);
        ctx.strokeRect(sx, sy, safeW, safeH);
        ctx.setLineDash([]);
        ctx.fillStyle = darkBg ? 'rgba(0,0,0,0.7)' : 'rgba(255,255,255,0.85)';
        ctx.fillRect(sx + 16, sy + 16, 360, 44);
        ctx.fillStyle = darkBg ? '#fafafa' : '#09090b';
        ctx.font = `700 22px ui-monospace, monospace`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('SAFE ALL DEVICES: 1546×423', sx + 28, sy + 38);
        ctx.restore();
      }

      ctx.restore();
    },
    [
      accentColor,
      accentTextColor,
      author,
      badge,
      bgBlur,
      bgEnd,
      bgFit,
      bgImg,
      bgStart,
      domain,
      fontScale,
      layout,
      logoImg,
      mutedColor,
      pattern,
      preset,
      scrimOpacity,
      showFrame,
      subtitle,
      textColor,
      title,
    ]
  );

  // Re-render preview canvas + update live mockup image URL
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    drawCanvas(canvas, showSafeGuide);

    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const mime = exportFormat === 'png' ? 'image/png' : 'image/jpeg';
        const blob = await canvasToBlob(canvas, mime, jpgQuality / 100);
        if (!active) return;
        setLastSize(blob.size);
        // Generate preview URL from clean canvas (without safe guide if enabled)
        if (showSafeGuide && preset.id === 'yt-banner') {
          const clean = document.createElement('canvas');
          drawCanvas(clean, false);
          setPreviewUrl(clean.toDataURL('image/jpeg', 0.8));
        } else {
          setPreviewUrl(canvas.toDataURL('image/jpeg', 0.8));
        }
      } catch {
        // ignore transient errors
      }
    }, 60);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [drawCanvas, exportFormat, jpgQuality, preset.id, showSafeGuide]);

  const handleExport = useCallback(async () => {
    const off = document.createElement('canvas');
    drawCanvas(off, false);
    const mime = exportFormat === 'png' ? 'image/png' : 'image/jpeg';
    const blob = await canvasToBlob(off, mime, jpgQuality / 100);
    const ext = exportFormat === 'png' ? 'png' : 'jpg';
    const filename = `${preset.id}-${preset.width}x${preset.height}.${ext}`;
    downloadBlob(blob, filename);
    toast(`Exported ${filename}`, { description: `${formatBytes(blob.size)} · ${preset.width} × ${preset.height}px`, kind: 'success' });
  }, [drawCanvas, exportFormat, jpgQuality, preset, toast]);

  const cleanDomainHost = useMemo(() => {
    const stripped = domain.trim().replace(/^https?:\/\//i, '');
    return stripped.split('/')[0] || 'wobblekit.app';
  }, [domain]);

  return (
    <ToolShell
      title="OG Card, YouTube Thumbnail & Banner Studio"
      description="Design crisp monochrome or custom social cards, thumbnails, and channel banners with live X, Slack, and WhatsApp link-preview mockups. Export exact pixel PNG or JPG locally."
      badge="#63 · Social"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        <ActionButton onClick={handleExport} icon={<Download className="h-4 w-4" />}>
          Export {exportFormat.toUpperCase()}
        </ActionButton>
      }
    >
      {/* Preset Bar */}
      <SectionCard
        title="Canvas Preset"
        subtitle={preset.note ?? `Output dimensions: ${preset.width} × ${preset.height} px (${preset.ratio})`}
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {PRESETS.map((p) => {
            const active = p.id === presetId;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => setPresetId(p.id)}
                className={`rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                  active
                    ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="text-xs font-semibold">{p.shortLabel}</div>
                <div
                  className={`mt-0.5 font-mono text-[11px] tabular-nums ${
                    active ? 'text-[var(--accent-contrast)]/80' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {p.width}×{p.height}
                </div>
              </button>
            );
          })}
        </div>
      </SectionCard>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Controls Column */}
        <div className="flex flex-col gap-5 lg:col-span-5">
          <SectionCard
            title="Layout Template"
            actions={<Layers className="h-4 w-4 text-[var(--text-muted)]" />}
          >
            <div className="grid grid-cols-2 gap-2">
              {LAYOUTS.map((l) => {
                const active = l.id === layout;
                return (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => setLayout(l.id)}
                    className={`rounded-lg border p-2.5 text-left transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)]'
                    }`}
                  >
                    <div className="text-xs font-semibold">{l.label}</div>
                    <div
                      className={`mt-0.5 text-[11px] ${
                        active ? 'text-[var(--accent-contrast)]/75' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {l.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </SectionCard>

          <SectionCard title="Content & Overlays" actions={<Type className="h-4 w-4 text-[var(--text-muted)]" />}>
            <div className="space-y-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Headline Title</span>
                <textarea
                  rows={2}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  placeholder="Enter bold title…"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Subtitle</span>
                <textarea
                  rows={2}
                  value={subtitle}
                  onChange={(e) => setSubtitle(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  placeholder="Optional supporting copy…"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Eyebrow Badge</span>
                  <input
                    type="text"
                    value={badge}
                    onChange={(e) => setBadge(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    placeholder="CASE STUDY"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Author / Brand</span>
                  <input
                    type="text"
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    placeholder="wobblekit"
                  />
                </label>
              </div>

              <label className="block">
                <span className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Domain / Handle</span>
                <input
                  type="text"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-xs font-mono text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                  placeholder="wobblekit.app"
                />
              </label>

              <SliderField label="Typography Scale" value={fontScale} min={75} max={135} unit="%" onChange={setFontScale} />
            </div>
          </SectionCard>

          <SectionCard title="Background, Colors & Media" actions={<ImageIcon className="h-4 w-4 text-[var(--text-muted)]" />}>
            <div className="space-y-4">
              {/* Monochrome presets */}
              <div className="flex flex-wrap gap-2">
                {BG_THEMES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => applyTheme(t)}
                    className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                  >
                    <span
                      className="h-3 w-3 rounded-full border border-[var(--border-muted)]"
                      style={{ background: `linear-gradient(135deg, ${t.bgStart}, ${t.bgEnd})` }}
                    />
                    {t.label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                  BG Start
                  <input
                    type="color"
                    value={bgStart}
                    onChange={(e) => setBgStart(e.target.value)}
                    className="mt-1 h-8 w-full cursor-pointer rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5"
                  />
                </label>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                  BG End
                  <input
                    type="color"
                    value={bgEnd}
                    onChange={(e) => setBgEnd(e.target.value)}
                    className="mt-1 h-8 w-full cursor-pointer rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5"
                  />
                </label>
                <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                  Text
                  <input
                    type="color"
                    value={textColor}
                    onChange={(e) => setTextColor(e.target.value)}
                    className="mt-1 h-8 w-full cursor-pointer rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] p-0.5"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-[var(--text-secondary)]">Pattern:</span>
                {(['none', 'grid', 'dots', 'stripes'] as BgPattern[]).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPattern(p)}
                    className={`rounded-md border px-2.5 py-1 text-xs capitalize cursor-pointer ${
                      pattern === p
                        ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>

              {/* Image uploads */}
              <div className="grid grid-cols-2 gap-2">
                <input
                  ref={bgInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    handleUploadBg(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    handleUploadLogo(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => bgInputRef.current?.click()}
                  icon={<Upload className="h-3.5 w-3.5" />}
                >
                  {bgImg ? 'Replace BG' : 'Upload BG'}
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => logoInputRef.current?.click()}
                  icon={<Upload className="h-3.5 w-3.5" />}
                >
                  {logoImg ? 'Replace Logo' : 'Upload Logo'}
                </ActionButton>
              </div>

              {(bgImg || logoImg) && (
                <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-xs">
                  {bgImg && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[var(--text-secondary)]">BG: {bgName}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setBgImg(null);
                          setBgName('');
                        }}
                        className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        aria-label="Remove background image"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                  {logoImg && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-[var(--text-secondary)]">Logo: {logoName}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setLogoImg(null);
                          setLogoName('');
                        }}
                        className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                        aria-label="Remove logo"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {bgImg && (
                <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">Image Fit:</span>
                    {(['cover', 'contain'] as const).map((fit) => (
                      <button
                        key={fit}
                        type="button"
                        onClick={() => setBgFit(fit)}
                        className={`rounded-md border px-2.5 py-1 text-xs capitalize cursor-pointer ${
                          bgFit === fit
                            ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                            : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {fit}
                      </button>
                    ))}
                  </div>
                  <SliderField label="Overlay Scrim" value={scrimOpacity} min={0} max={90} unit="%" onChange={setScrimOpacity} />
                  <SliderField label="Background Blur" value={bgBlur} min={0} max={24} unit="px" onChange={setBgBlur} />
                </div>
              )}

              <div className="flex flex-wrap gap-4 border-t border-[var(--border-subtle)] pt-3 text-xs">
                <label className="inline-flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={showFrame}
                    onChange={(e) => setShowFrame(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  Editorial border frame
                </label>
                {preset.id === 'yt-banner' && (
                  <label className="inline-flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={showSafeGuide}
                      onChange={(e) => setShowSafeGuide(e.target.checked)}
                      className="accent-[var(--accent)]"
                    />
                    Show 1546×423 safe guide
                  </label>
                )}
              </div>
            </div>
          </SectionCard>
        </div>

        {/* Live Canvas + Mockup Preview Column */}
        <div className="flex flex-col gap-5 lg:col-span-7">
          <SectionCard
            title="Live Canvas Output"
            subtitle={`${preset.label} · ${preset.width} × ${preset.height} px · Est. ${formatBytes(lastSize)}`}
            actions={
              <div className="flex items-center gap-2">
                <select
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as 'png' | 'jpg')}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)]"
                >
                  <option value="png">PNG (Lossless)</option>
                  <option value="jpg">JPG (Compressed)</option>
                </select>
                <ActionButton size="sm" onClick={handleExport} icon={<Download className="h-3.5 w-3.5" />}>
                  Download
                </ActionButton>
              </div>
            }
          >
            <div className="flex items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
              <canvas
                ref={canvasRef}
                className="max-h-[440px] w-full rounded-lg border border-[var(--border-subtle)] object-contain shadow-sm"
              />
            </div>
            {exportFormat === 'jpg' && (
              <div className="mt-4 max-w-xs">
                <SliderField label="JPG Quality" value={jpgQuality} min={50} max={100} unit="%" onChange={setJpgQuality} />
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Link-Preview Card Mockup"
            subtitle="Inspect how your card appears when shared in social feeds and messaging apps."
            actions={<Eye className="h-4 w-4 text-[var(--text-muted)]" />}
          >
            <Tabs
              active={mockupTab}
              onChange={setMockupTab}
              tabs={[
                { id: 'x', label: 'X / Twitter' },
                { id: 'slack', label: 'Slack' },
                { id: 'whatsapp', label: 'WhatsApp' },
              ]}
              className="mb-4"
            />

            {mockupTab === 'x' && (
              <div className="mx-auto max-w-lg overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                <div className="relative aspect-[1.91/1] w-full bg-[var(--bg-elevated)]">
                  {previewUrl && (
                    <img src={previewUrl} alt="X card preview" className="h-full w-full object-cover" />
                  )}
                  <span className="absolute bottom-2.5 left-2.5 rounded bg-black/75 px-2 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm">
                    {title.split('\n')[0]?.slice(0, 48) || 'Link Title'}
                  </span>
                </div>
                <div className="px-3.5 py-2 text-xs text-[var(--text-muted)]">From {cleanDomainHost}</div>
              </div>
            )}

            {mockupTab === 'slack' && (
              <div className="mx-auto max-w-lg rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                <div className="flex gap-3">
                  <div className="w-1 shrink-0 rounded-full bg-[var(--text-primary)]" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-[var(--text-primary)]">{author || cleanDomainHost}</div>
                    <div className="mt-0.5 text-sm font-semibold underline decoration-[var(--border-muted)] underline-offset-2 text-[var(--text-primary)]">
                      {title.replace(/\n/g, ' ')}
                    </div>
                    <div className="mt-1 line-clamp-2 text-xs text-[var(--text-secondary)]">
                      {subtitle}
                    </div>
                    {previewUrl && (
                      <img
                        src={previewUrl}
                        alt="Slack preview"
                        className="mt-2.5 aspect-[1.91/1] w-full max-w-sm rounded-lg border border-[var(--border-subtle)] object-cover"
                      />
                    )}
                  </div>
                </div>
              </div>
            )}

            {mockupTab === 'whatsapp' && (
              <div className="mx-auto max-w-sm rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                  {previewUrl && (
                    <img src={previewUrl} alt="WhatsApp preview" className="aspect-[1.91/1] w-full object-cover" />
                  )}
                  <div className="p-2.5">
                    <div className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {title.replace(/\n/g, ' ')}
                    </div>
                    <div className="mt-0.5 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                      {subtitle}
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-[var(--text-muted)]">{cleanDomainHost}</div>
                  </div>
                </div>
                <div className="mt-1.5 text-right text-[10px] text-[var(--text-muted)]">
                  {`https://${domain || 'wobblekit.app'}`} · 14:02
                </div>
              </div>
            )}
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
