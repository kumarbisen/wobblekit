import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  FileText,
  Maximize2,
  RotateCcw,
  RotateCw,
  ScanLine,
  Wand2,
} from 'lucide-react';
import {
  ActionButton,
  BeforeAfterSlider,
  DisposableRegistry,
  DropZone,
  SectionCard,
  SliderField,
  ToolShell,
  adaptiveThreshold,
  buildPdfFromImages,
  canvasToBlob,
  detectDocumentQuad,
  downloadBlob,
  fileToImageData,
  formatBytes,
  generateReceiptCanvas,
  perspectiveWarp,
  sobelEdges,
  useToast,
  type Point2D,
} from '../../../core';

type EnhancePreset = 'original' | 'magic-color' | 'bw-scan' | 'shadow-remove' | 'high-contrast';

function rotateCanvas(src: HTMLCanvasElement, degrees: number): HTMLCanvasElement {
  const norm = ((degrees % 360) + 360) % 360;
  if (norm === 0) return src;
  const out = document.createElement('canvas');
  const swap = norm === 90 || norm === 270;
  out.width = swap ? src.height : src.width;
  out.height = swap ? src.width : src.height;
  const ctx = out.getContext('2d')!;
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((norm * Math.PI) / 180);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return out;
}

function removeShadows(imageData: ImageData): ImageData {
  const { width: w, height: h, data } = imageData;
  // Estimate smooth background illumination via coarse grid downscale/upscale
  const smallW = Math.max(8, Math.round(w / 24));
  const smallH = Math.max(8, Math.round(h / 24));
  const srcC = document.createElement('canvas');
  srcC.width = w;
  srcC.height = h;
  srcC.getContext('2d')!.putImageData(imageData, 0, 0);

  const lowC = document.createElement('canvas');
  lowC.width = smallW;
  lowC.height = smallH;
  const lctx = lowC.getContext('2d')!;
  lctx.drawImage(srcC, 0, 0, smallW, smallH);

  // Dilate local max on tiny grid to exclude dark ink from illumination estimate
  const lowData = lctx.getImageData(0, 0, smallW, smallH);
  const dilated = new Uint8ClampedArray(lowData.data);
  for (let y = 0; y < smallH; y++) {
    for (let x = 0; x < smallW; x++) {
      let maxR = 0, maxG = 0, maxB = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = Math.max(0, Math.min(smallW - 1, x + dx));
          const ny = Math.max(0, Math.min(smallH - 1, y + dy));
          const i = (ny * smallW + nx) * 4;
          if (lowData.data[i] > maxR) maxR = lowData.data[i];
          if (lowData.data[i + 1] > maxG) maxG = lowData.data[i + 1];
          if (lowData.data[i + 2] > maxB) maxB = lowData.data[i + 2];
        }
      }
      const o = (y * smallW + x) * 4;
      dilated[o] = maxR;
      dilated[o + 1] = maxG;
      dilated[o + 2] = maxB;
      dilated[o + 3] = 255;
    }
  }
  lctx.putImageData(new ImageData(dilated, smallW, smallH), 0, 0);

  const bgC = document.createElement('canvas');
  bgC.width = w;
  bgC.height = h;
  const bctx = bgC.getContext('2d')!;
  bctx.imageSmoothingEnabled = true;
  bctx.imageSmoothingQuality = 'high';
  bctx.drawImage(lowC, 0, 0, w, h);
  const bg = bctx.getImageData(0, 0, w, h).data;

  const out = new ImageData(w, h);
  const od = out.data;
  for (let i = 0; i < w * h * 4; i += 4) {
    od[i] = Math.min(255, Math.round((data[i] / Math.max(40, bg[i])) * 246));
    od[i + 1] = Math.min(255, Math.round((data[i + 1] / Math.max(40, bg[i + 1])) * 246));
    od[i + 2] = Math.min(255, Math.round((data[i + 2] / Math.max(40, bg[i + 2])) * 246));
    od[i + 3] = 255;
  }
  return out;
}

function applyEnhancement(
  input: ImageData,
  preset: EnhancePreset,
  brightness: number,
  contrast: number,
  bwBias: number
): ImageData {
  let out: ImageData;
  if (preset === 'bw-scan') {
    const clean = removeShadows(input);
    out = adaptiveThreshold(clean, 14, bwBias);
  } else if (preset === 'shadow-remove') {
    out = removeShadows(input);
  } else if (preset === 'magic-color') {
    const clean = removeShadows(input);
    out = new ImageData(new Uint8ClampedArray(clean.data), clean.width, clean.height);
    const d = out.data;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      // Boost saturation + crisp contrast
      const sat = 1.32;
      const rr = (gray + (r - gray) * sat - 128) * 1.18 + 128;
      const gg = (gray + (g - gray) * sat - 128) * 1.18 + 128;
      const bb = (gray + (b - gray) * sat - 128) * 1.18 + 128;
      d[i] = Math.max(0, Math.min(255, Math.round(rr)));
      d[i + 1] = Math.max(0, Math.min(255, Math.round(gg)));
      d[i + 2] = Math.max(0, Math.min(255, Math.round(bb)));
    }
  } else if (preset === 'high-contrast') {
    const d = input.data;
    const hist = new Uint32Array(256);
    const total = input.width * input.height;
    for (let i = 0; i < d.length; i += 4) {
      const l = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      hist[l]++;
    }
    let lo = 0;
    let hi = 255;
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= total * 0.02) {
        lo = i;
        break;
      }
    }
    acc = 0;
    for (let i = 255; i >= 0; i--) {
      acc += hist[i];
      if (acc >= total * 0.02) {
        hi = i;
        break;
      }
    }
    const span = Math.max(20, hi - lo);
    out = new ImageData(input.width, input.height);
    for (let i = 0; i < d.length; i += 4) {
      const g = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      const stretched = Math.max(0, Math.min(255, Math.round(((g - lo) / span) * 255)));
      out.data[i] = stretched;
      out.data[i + 1] = stretched;
      out.data[i + 2] = stretched;
      out.data[i + 3] = 255;
    }
  } else {
    out = new ImageData(new Uint8ClampedArray(input.data), input.width, input.height);
  }

  if (brightness !== 0 || contrast !== 0) {
    const factor = (259 * (contrast + 255)) / (255 * (259 - contrast));
    const d = out.data;
    for (let i = 0; i < d.length; i += 4) {
      d[i] = Math.max(0, Math.min(255, Math.round(factor * (d[i] - 128) + 128 + brightness)));
      d[i + 1] = Math.max(0, Math.min(255, Math.round(factor * (d[i + 1] - 128) + 128 + brightness)));
      d[i + 2] = Math.max(0, Math.min(255, Math.round(factor * (d[i + 2] - 128) + 128 + brightness)));
    }
  }
  return out;
}

const CORNER_LABELS = ['TL', 'TR', 'BR', 'BL'];

export default function DocDewarperTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const editorCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingIdxRef = useRef<number | null>(null);
  const edgeMapRef = useRef<Float32Array | null>(null);

  const [srcImage, setSrcImage] = useState<ImageData | null>(null);
  const [srcName, setSrcName] = useState('');
  const [quad, setQuad] = useState<[Point2D, Point2D, Point2D, Point2D] | null>(null);
  const [activeCorner, setActiveCorner] = useState<number | null>(null);
  const [snapToEdges, setSnapToEdges] = useState(true);

  const [preset, setPreset] = useState<EnhancePreset>('magic-color');
  const [rotation, setRotation] = useState(0);
  const [brightness, setBrightness] = useState(0);
  const [contrast, setContrast] = useState(0);
  const [bwBias, setBwBias] = useState(11);

  const [beforeUrl, setBeforeUrl] = useState('');
  const [afterUrl, setAfterUrl] = useState('');
  const [outCanvas, setOutCanvas] = useState<HTMLCanvasElement | null>(null);
  const [outSize, setOutSize] = useState({ w: 0, h: 0, bytes: 0 });
  const [viewTab, setViewTab] = useState<'corners' | 'compare'>('corners');

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    return () => {
      registryRef.current?.disposeAll();
    };
  }, []);

  const loadFromCanvas = useCallback(async (canvas: HTMLCanvasElement, label: string, presetQuad?: [Point2D, Point2D, Point2D, Point2D]) => {
    const maxDim = 1100;
    const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
    const w = Math.max(1, Math.round(canvas.width * scale));
    const h = Math.max(1, Math.round(canvas.height * scale));
    const work = document.createElement('canvas');
    work.width = w;
    work.height = h;
    const ctx = work.getContext('2d')!;
    ctx.drawImage(canvas, 0, 0, w, h);
    const id = ctx.getImageData(0, 0, w, h);

    edgeMapRef.current = sobelEdges(id);
    const detected = presetQuad ?? detectDocumentQuad(id);

    const blob = await canvasToBlob(work, 'image/png');
    const url = registryRef.current!.createObjectURL(blob);

    setSrcName(label);
    setSrcImage(id);
    setQuad(detected);
    setRotation(0);
    setViewTab('corners');
    setBeforeUrl((prev) => {
      if (prev) registryRef.current?.revokeObjectURL(prev);
      return url;
    });
  }, []);

  const handleLoadSample = useCallback(async () => {
    const receipt = generateReceiptCanvas();
    // Place receipt onto a wooden/desk-like backdrop with real perspective skew
    const scene = document.createElement('canvas');
    scene.width = 720;
    scene.height = 820;
    const ctx = scene.getContext('2d')!;
    const bg = ctx.createLinearGradient(0, 0, 720, 820);
    bg.addColorStop(0, '#3f3f46');
    bg.addColorStop(1, '#18181b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 720, 820);

    // Subtle desk grain lines
    ctx.strokeStyle = 'rgba(255,255,255,0.03)';
    for (let y = 0; y < 820; y += 14) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(720, y);
      ctx.stroke();
    }

    // Draw skewed quad manually via row-strips from clean receipt region
    const rCtx = receipt.getContext('2d')!;
    const clean = rCtx.getImageData(70, 58, 380, 624);
    const targetQuad: [Point2D, Point2D, Point2D, Point2D] = [
      { x: 165, y: 88 },
      { x: 545, y: 122 },
      { x: 615, y: 735 },
      { x: 96, y: 690 },
    ];
    // Draw paper shadow
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.moveTo(targetQuad[0].x + 14, targetQuad[0].y + 18);
    ctx.lineTo(targetQuad[1].x + 14, targetQuad[1].y + 18);
    ctx.lineTo(targetQuad[2].x + 14, targetQuad[2].y + 18);
    ctx.lineTo(targetQuad[3].x + 14, targetQuad[3].y + 18);
    ctx.closePath();
    ctx.fill();

    // Exact inverse perspective render for crisp skewed demo photo
    const sceneImg = ctx.getImageData(0, 0, 720, 820);
    const sd = clean.data;
    const dd = sceneImg.data;
    const [tl, tr, br, bl] = targetQuad;
    // Map normalized (u,v) in receipt to targetQuad via bilinear-projected approximation using shadow-safe homography
    for (let v = 0; v < 624; v++) {
      const ty = v / 623;
      const lx = tl.x + (bl.x - tl.x) * ty;
      const ly = tl.y + (bl.y - tl.y) * ty;
      const rx = tr.x + (br.x - tr.x) * ty;
      const ry = tr.y + (br.y - tr.y) * ty;
      for (let u = 0; u < 380; u++) {
        const tx = u / 379;
        const px = Math.round(lx + (rx - lx) * tx);
        const py = Math.round(ly + (ry - ly) * tx);
        if (px < 0 || py < 0 || px >= 720 || py >= 820) continue;
        const si = (v * 380 + u) * 4;
        const di = (py * 720 + px) * 4;
        // Soft shadow gradient across lower-right corner to showcase shadow removal!
        const shade = 1 - Math.max(0, (tx + ty - 1.1) * 0.38);
        const rr = Math.round(sd[si] * shade);
        const gg = Math.round(sd[si + 1] * shade);
        const bb = Math.round(sd[si + 2] * shade);
        dd[di] = rr;
        dd[di + 1] = gg;
        dd[di + 2] = bb;
        dd[di + 3] = 255;
        if (px + 1 < 720) {
          const di2 = di + 4;
          dd[di2] = rr; dd[di2 + 1] = gg; dd[di2 + 2] = bb; dd[di2 + 3] = 255;
        }
        if (py + 1 < 820) {
          const di3 = di + 720 * 4;
          dd[di3] = rr; dd[di3 + 1] = gg; dd[di3 + 2] = bb; dd[di3 + 3] = 255;
        }
      }
    }
    ctx.putImageData(sceneImg, 0, 0);

    await loadFromCanvas(scene, 'skewed-receipt-demo.png', targetQuad);
    toast('Loaded skewed receipt with shadow', { description: 'Drag the 4 corners or switch to Before/After view.', kind: 'success' });
  }, [loadFromCanvas, toast]);

  const handleFiles = useCallback(async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const { canvas } = await fileToImageData(file, 1100);
      await loadFromCanvas(canvas, file.name);
      toast('Document loaded — corners auto-detected', { kind: 'success' });
    } catch (err) {
      toast('Failed to open image', { description: err instanceof Error ? err.message : undefined, kind: 'error' });
    }
  }, [loadFromCanvas, toast]);

  // Draw interactive quad editor canvas with magnifier loupe while dragging
  useEffect(() => {
    if (!srcImage || !quad || !editorCanvasRef.current) return;
    const canvas = editorCanvasRef.current;
    canvas.width = srcImage.width;
    canvas.height = srcImage.height;
    const ctx = canvas.getContext('2d')!;
    ctx.putImageData(srcImage, 0, 0);

    // Dim outside quad
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.48)';
    ctx.beginPath();
    ctx.rect(0, 0, srcImage.width, srcImage.height);
    ctx.moveTo(quad[0].x, quad[0].y);
    ctx.lineTo(quad[3].x, quad[3].y);
    ctx.lineTo(quad[2].x, quad[2].y);
    ctx.lineTo(quad[1].x, quad[1].y);
    ctx.closePath();
    ctx.fill('evenodd');
    ctx.restore();

    // Quad outline
    ctx.strokeStyle = '#6366f1';
    ctx.lineWidth = Math.max(2, srcImage.width * 0.004);
    ctx.beginPath();
    ctx.moveTo(quad[0].x, quad[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(quad[i].x, quad[i].y);
    ctx.closePath();
    ctx.stroke();

    // Mid-edge ticks
    ctx.fillStyle = 'rgba(99, 102, 241, 0.8)';
    for (let i = 0; i < 4; i++) {
      const a = quad[i];
      const b = quad[(i + 1) % 4];
      ctx.beginPath();
      ctx.arc((a.x + b.x) / 2, (a.y + b.y) / 2, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Corner handles
    const handleR = Math.max(11, Math.round(srcImage.width * 0.018));
    quad.forEach((p, idx) => {
      const isAct = activeCorner === idx;
      ctx.fillStyle = isAct ? '#14b8a6' : '#ffffff';
      ctx.strokeStyle = isAct ? '#0f172a' : '#4f46e5';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(p.x, p.y, handleR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = `bold ${Math.max(10, Math.round(handleR * 0.78))}px Inter, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(CORNER_LABELS[idx], p.x, p.y);
    });

    // Live magnifier loupe when dragging a corner
    if (activeCorner !== null) {
      const pt = quad[activeCorner];
      const loupeR = 64;
      const zoom = 2.6;
      const lx = pt.x > srcImage.width * 0.5 ? loupeR + 18 : srcImage.width - loupeR - 18;
      const ly = pt.y > srcImage.height * 0.5 ? loupeR + 18 : srcImage.height - loupeR - 18;

      const tmp = document.createElement('canvas');
      tmp.width = srcImage.width;
      tmp.height = srcImage.height;
      tmp.getContext('2d')!.putImageData(srcImage, 0, 0);

      ctx.save();
      ctx.beginPath();
      ctx.arc(lx, ly, loupeR, 0, Math.PI * 2);
      ctx.clip();
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(lx - loupeR, ly - loupeR, loupeR * 2, loupeR * 2);
      ctx.drawImage(
        tmp,
        pt.x - loupeR / zoom,
        pt.y - loupeR / zoom,
        (loupeR * 2) / zoom,
        (loupeR * 2) / zoom,
        lx - loupeR,
        ly - loupeR,
        loupeR * 2,
        loupeR * 2
      );
      ctx.strokeStyle = '#14b8a6';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(lx - 14, ly);
      ctx.lineTo(lx + 14, ly);
      ctx.moveTo(lx, ly - 14);
      ctx.lineTo(lx, ly + 14);
      ctx.stroke();
      ctx.restore();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(lx, ly, loupeR, 0, Math.PI * 2);
      ctx.stroke();
    }
  }, [srcImage, quad, activeCorner, viewTab]);

  // Compute real homography perspectiveWarp + enhancement
  useEffect(() => {
    if (!srcImage || !quad) return;
    const warped = perspectiveWarp(srcImage, quad);
    const enhanced = applyEnhancement(warped, preset, brightness, contrast, bwBias);

    const tmp = document.createElement('canvas');
    tmp.width = enhanced.width;
    tmp.height = enhanced.height;
    tmp.getContext('2d')!.putImageData(enhanced, 0, 0);
    const rotated = rotateCanvas(tmp, rotation);
    setOutCanvas(rotated);

    let cancelled = false;
    void canvasToBlob(rotated, 'image/png').then((blob) => {
      if (cancelled || !registryRef.current) return;
      const url = registryRef.current.createObjectURL(blob);
      setOutSize({ w: rotated.width, h: rotated.height, bytes: blob.size });
      setAfterUrl((prev) => {
        if (prev) registryRef.current?.revokeObjectURL(prev);
        return url;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [srcImage, quad, preset, rotation, brightness, contrast, bwBias]);

  const canvasCoords = (e: React.PointerEvent<HTMLCanvasElement>): Point2D => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * (srcImage?.width ?? 1);
    const y = ((e.clientY - rect.top) / rect.height) * (srcImage?.height ?? 1);
    return {
      x: Math.max(0, Math.min((srcImage?.width ?? 1) - 1, x)),
      y: Math.max(0, Math.min((srcImage?.height ?? 1) - 1, y)),
    };
  };

  const maybeSnapToEdge = (pt: Point2D): Point2D => {
    if (!snapToEdges || !edgeMapRef.current || !srcImage) return pt;
    const edges = edgeMapRef.current;
    const w = srcImage.width;
    const h = srcImage.height;
    const r = 10;
    let best = pt;
    let bestVal = 70;
    for (let dy = -r; dy <= r; dy++) {
      const y = Math.round(pt.y + dy);
      if (y < 0 || y >= h) continue;
      for (let dx = -r; dx <= r; dx++) {
        const x = Math.round(pt.x + dx);
        if (x < 0 || x >= w) continue;
        const val = edges[y * w + x];
        if (val > bestVal) {
          bestVal = val;
          best = { x, y };
        }
      }
    }
    return best;
  };

  const handleExportImage = async (format: 'png' | 'jpg') => {
    if (!outCanvas) return;
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    const blob = await canvasToBlob(outCanvas, mime, 0.94);
    const stem = srcName.replace(/\.[^.]+$/, '') || 'scan';
    downloadBlob(blob, `${stem}-dewarped.${format}`);
    toast(`Saved ${format.toUpperCase()} (${formatBytes(blob.size)})`, { kind: 'success' });
  };

  const handleExportPdf = async () => {
    if (!outCanvas) return;
    try {
      const blob = await buildPdfFromImages([outCanvas], { pageSize: 'A4', margin: 20, title: srcName || 'Scanned Document' });
      const stem = srcName.replace(/\.[^.]+$/, '') || 'scan';
      downloadBlob(blob, `${stem}-scanned.pdf`);
      toast(`Exported A4 PDF (${formatBytes(blob.size)})`, { kind: 'success' });
    } catch (err) {
      toast('PDF export failed', { description: err instanceof Error ? err.message : undefined, kind: 'error' });
    }
  };

  return (
    <ToolShell
      title="Document & Receipt Dewarper"
      description="Auto-detect 4 corners of tilted receipts or pages, refine with a magnifier loupe, apply real homography perspective warp, remove shadows, and export crisp PNG or PDF scans."
      badge="Tool #33"
      worksOfflineInstant
      onLoadSample={handleLoadSample}
      sampleLabel="Load Demo Skewed Receipt"
    >
      {!srcImage || !quad ? (
        <DropZone
          accept="image/*"
          onFiles={handleFiles}
          title="Drop an angled photo of a receipt, page, or whiteboard"
          subtitle="Click 'Load Demo Skewed Receipt' to test corner detection + shadow removal immediately"
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-1">
                <button
                  type="button"
                  onClick={() => setViewTab('corners')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    viewTab === 'corners' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Adjust 4 Corners
                </button>
                <button
                  type="button"
                  onClick={() => setViewTab('compare')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium cursor-pointer ${
                    viewTab === 'compare' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Before / After Scan
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <ActionButton
                  size="sm"
                  variant="secondary"
                  onClick={() => setRotation((r) => r - 90)}
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                  title="Rotate 90° CCW"
                >
                  90°
                </ActionButton>
                <ActionButton
                  size="sm"
                  variant="secondary"
                  onClick={() => setRotation((r) => r + 90)}
                  icon={<RotateCw className="h-3.5 w-3.5" />}
                  title="Rotate 90° CW"
                >
                  90°
                </ActionButton>
              </div>
            </div>

            {viewTab === 'corners' ? (
              <div className="grid gap-4 md:grid-cols-2">
                <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]">
                    <span>Drag TL / TR / BR / BL handles</span>
                    <span className="tabular-nums">{srcImage.width} × {srcImage.height}</span>
                  </div>
                  <div className="flex items-center justify-center bg-slate-950/60 p-2">
                    <canvas
                      ref={editorCanvasRef}
                      className="max-h-[480px] max-w-full cursor-move touch-none rounded"
                      onPointerDown={(e) => {
                        const pt = canvasCoords(e);
                        let nearest = 0;
                        let best = Infinity;
                        quad.forEach((p, idx) => {
                          const d = Math.hypot(p.x - pt.x, p.y - pt.y);
                          if (d < best) {
                            best = d;
                            nearest = idx;
                          }
                        });
                        if (best <= Math.max(42, srcImage.width * 0.08)) {
                          draggingIdxRef.current = nearest;
                          setActiveCorner(nearest);
                          e.currentTarget.setPointerCapture(e.pointerId);
                        }
                      }}
                      onPointerMove={(e) => {
                        if (draggingIdxRef.current === null) return;
                        const pt = maybeSnapToEdge(canvasCoords(e));
                        const idx = draggingIdxRef.current;
                        setQuad((prev) => {
                          if (!prev) return prev;
                          const next: [Point2D, Point2D, Point2D, Point2D] = [...prev] as [Point2D, Point2D, Point2D, Point2D];
                          next[idx] = { x: Math.round(pt.x), y: Math.round(pt.y) };
                          return next;
                        });
                      }}
                      onPointerUp={() => {
                        draggingIdxRef.current = null;
                        setActiveCorner(null);
                      }}
                      onPointerCancel={() => {
                        draggingIdxRef.current = null;
                        setActiveCorner(null);
                      }}
                    />
                  </div>
                </div>

                <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-1.5 text-xs text-[var(--text-secondary)]">
                    <span>Live Dewarped Preview</span>
                    <span className="tabular-nums">{outSize.w} × {outSize.h}</span>
                  </div>
                  <div className="flex min-h-[280px] items-center justify-center bg-slate-950/60 p-2">
                    {afterUrl && (
                      <img src={afterUrl} alt="Dewarped scan preview" className="max-h-[480px] max-w-full rounded shadow" />
                    )}
                  </div>
                </div>
              </div>
            ) : (
              beforeUrl && afterUrl ? (
                <BeforeAfterSlider
                  beforeSrc={beforeUrl}
                  afterSrc={afterUrl}
                  beforeLabel="Original Photo"
                  afterLabel="Dewarped Scan"
                />
              ) : null
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
              <div className="text-xs text-[var(--text-secondary)]">
                <span className="font-medium text-[var(--text-primary)]">{srcName}</span>
                {' · '}
                Output {outSize.w} × {outSize.h} px ({formatBytes(outSize.bytes)})
                {' · '}
                Rotation {((rotation % 360) + 360) % 360}°
              </div>
              <div className="flex flex-wrap gap-2">
                <ActionButton size="sm" onClick={handleExportPdf} icon={<FileText className="h-3.5 w-3.5" />}>
                  Export PDF
                </ActionButton>
                <ActionButton size="sm" variant="secondary" onClick={() => handleExportImage('png')} icon={<Download className="h-3.5 w-3.5" />}>
                  PNG
                </ActionButton>
                <ActionButton size="sm" variant="secondary" onClick={() => handleExportImage('jpg')}>
                  JPG
                </ActionButton>
              </div>
            </div>

            <DropZone compact accept="image/*" onFiles={handleFiles} title="Scan another photo" subtitle="Auto-detects corners locally" />
          </div>

          <div className="space-y-4">
            <SectionCard title="Corner Helpers">
              <div className="space-y-2.5">
                <ActionButton
                  className="w-full"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const detected = detectDocumentQuad(srcImage);
                    setQuad(detected);
                    toast('Re-ran edge corner detection', { kind: 'info' });
                  }}
                  icon={<ScanLine className="h-3.5 w-3.5" />}
                >
                  Auto-Detect Corners
                </ActionButton>
                <ActionButton
                  className="w-full"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setQuad([
                      { x: 0, y: 0 },
                      { x: srcImage.width - 1, y: 0 },
                      { x: srcImage.width - 1, y: srcImage.height - 1 },
                      { x: 0, y: srcImage.height - 1 },
                    ])
                  }
                  icon={<Maximize2 className="h-3.5 w-3.5" />}
                >
                  Reset to Full Frame
                </ActionButton>
                <label className="flex cursor-pointer items-center justify-between pt-1 text-xs text-[var(--text-secondary)]">
                  <span>Snap corners to Sobel edges</span>
                  <input
                    type="checkbox"
                    checked={snapToEdges}
                    onChange={(e) => setSnapToEdges(e.target.checked)}
                    className="h-4 w-4 accent-indigo-500"
                  />
                </label>
              </div>
            </SectionCard>

            <SectionCard title="Enhancement Preset">
              <div className="grid grid-cols-1 gap-1.5">
                {(
                  [
                    ['original', 'Original Warp', 'Pure perspective correction'],
                    ['magic-color', 'Magic Color', 'Shadow cut + vivid ink'],
                    ['bw-scan', 'Clean B&W Scan', 'Adaptive Bradley-Roth threshold'],
                    ['shadow-remove', 'Shadow Removal', 'White-balance illumination'],
                    ['high-contrast', 'High-Contrast Gray', '2%–98% histogram stretch'],
                  ] as [EnhancePreset, string, string][]
                ).map(([id, title, desc]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPreset(id)}
                    className={`rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer ${
                      preset === id
                        ? 'border-indigo-500 bg-[var(--accent-soft)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="text-xs font-medium text-[var(--text-primary)]">{title}</div>
                    <div className="text-[11px] text-[var(--text-muted)]">{desc}</div>
                  </button>
                ))}
              </div>
            </SectionCard>

            <SectionCard title="Fine Tuning">
              <div className="space-y-3">
                {preset === 'bw-scan' && (
                  <SliderField label="Threshold Bias" value={bwBias} min={2} max={28} onChange={setBwBias} />
                )}
                <SliderField label="Brightness" value={brightness} min={-60} max={60} onChange={setBrightness} />
                <SliderField label="Contrast" value={contrast} min={-60} max={80} onChange={setContrast} />
                <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                  <Wand2 className="h-3.5 w-3.5 shrink-0 text-indigo-400" />
                  Shadow division runs live in browser RAM.
                </div>
              </div>
            </SectionCard>
          </div>
        </div>
      )}
    </ToolShell>
  );
}
