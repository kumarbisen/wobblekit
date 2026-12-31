import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  EyeOff,
  FileSearch,
  QrCode,
  ScanFace,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  DropZone,
  ProgressBar,
  SectionCard,
  SliderField,
  ToolShell,
  applyBlurRegion,
  canvasToBlob,
  decodeQrFromImageData,
  downloadBlob,
  extractIndianEntities,
  fileToImageData,
  formatBytes,
  generateIdCardCanvas,
  generatePortraitCanvas,
  pixelateRegion,
  useToast,
  type Rect,
} from '../../../core';

type RedactStyle = 'blur' | 'pixelate' | 'blackout' | 'emoji';
type BoxSource = 'face-native' | 'face-heuristic' | 'qr' | 'ocr-pii' | 'ocr-text' | 'manual';

interface RedactBox {
  id: string;
  rect: Rect;
  source: BoxSource;
  label: string;
  active: boolean;
  style?: RedactStyle;
}

const EMOJI_OPTIONS = ['🛡️', '🔒', '😎', '⬛', '🚫'];

function detectSkinRegions(imageData: ImageData): Rect[] {
  const { width: w, height: h, data } = imageData;
  const step = 4;
  const gw = Math.ceil(w / step);
  const gh = Math.ceil(h / step);
  const mask = new Uint8Array(gw * gh);

  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const i = (gy * step * w + gx * step) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      // YCbCr skin-tone heuristic
      const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
      const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      if (y > 60 && cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173) {
        mask[gy * gw + gx] = 1;
      }
    }
  }

  // Connected components
  const visited = new Uint8Array(gw * gh);
  const boxes: Rect[] = [];
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      const start = gy * gw + gx;
      if (!mask[start] || visited[start]) continue;
      let minX = gx;
      let maxX = gx;
      let minY = gy;
      let maxY = gy;
      let count = 0;
      const stack = [start];
      visited[start] = 1;

      while (stack.length > 0) {
        const cur = stack.pop()!;
        const cx = cur % gw;
        const cy = (cur - cx) / gw;
        count++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;

        const nbs = [
          cx > 0 ? cur - 1 : -1,
          cx < gw - 1 ? cur + 1 : -1,
          cy > 0 ? cur - gw : -1,
          cy < gh - 1 ? cur + gw : -1,
        ];
        for (const n of nbs) {
          if (n >= 0 && mask[n] && !visited[n]) {
            visited[n] = 1;
            stack.push(n);
          }
        }
      }

      const bw = (maxX - minX + 1) * step;
      const bh = (maxY - minY + 1) * step;
      const aspect = bw / Math.max(1, bh);
      if (count >= 45 && bw >= 36 && bh >= 36 && aspect >= 0.5 && aspect <= 1.65 && bh <= h * 0.7) {
        const pad = Math.round(Math.min(bw, bh) * 0.12);
        const rx = Math.max(0, minX * step - pad);
        const ry = Math.max(0, minY * step - pad);
        boxes.push({
          x: rx,
          y: ry,
          width: Math.min(w - rx, bw + pad * 2),
          height: Math.min(h - ry, bh + pad * 2),
        });
      }
    }
  }
  return boxes;
}

function isSensitiveText(token: string): boolean {
  const clean = token.trim();
  if (clean.length < 4) return false;
  const ents = extractIndianEntities(clean);
  if (
    ents.aadhaar.length ||
    ents.pan.length ||
    ents.gstin.length ||
    ents.ifsc.length ||
    ents.upi.length ||
    ents.phones.length ||
    ents.emails.length ||
    ents.dates.length
  ) {
    return true;
  }
  // Digit runs (ID cards, phone fragments, account numbers)
  const digits = (clean.match(/\d/g) ?? []).length;
  return digits >= 4 || /\b[A-Z]{5}\d{4}[A-Z]\b/.test(clean);
}

function renderRedactedCanvas(
  src: ImageData,
  boxes: RedactBox[],
  globalStyle: RedactStyle,
  strength: number,
  emoji: string,
  drawOverlay: boolean,
  selectedId: string | null,
  draftRect: Rect | null
): HTMLCanvasElement {
  let working = new ImageData(new Uint8ClampedArray(src.data), src.width, src.height);
  const activeBoxes = boxes.filter((b) => b.active);

  for (const box of activeBoxes) {
    const style = box.style ?? globalStyle;
    if (style === 'blur') {
      working = applyBlurRegion(working, box.rect, Math.max(3, Math.round(strength * 0.24)));
    } else if (style === 'pixelate') {
      working = pixelateRegion(working, box.rect, Math.max(4, Math.round(strength * 0.35)));
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = src.width;
  canvas.height = src.height;
  const ctx = canvas.getContext('2d')!;
  ctx.putImageData(working, 0, 0);

  for (const box of activeBoxes) {
    const style = box.style ?? globalStyle;
    const { x, y, width, height } = box.rect;
    if (style === 'blackout') {
      ctx.fillStyle = '#090b10';
      ctx.fillRect(x, y, width, height);
    } else if (style === 'emoji') {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.beginPath();
      ctx.roundRect(x, y, width, height, Math.min(10, Math.min(width, height) * 0.2));
      ctx.fill();
      const size = Math.max(18, Math.min(width, height) * 0.72);
      ctx.font = `${Math.round(size)}px "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(emoji, x + width / 2, y + height / 2 + 2);
    }
  }

  if (drawOverlay) {
    for (const box of boxes) {
      const isSelected = box.id === selectedId;
      ctx.save();
      ctx.strokeStyle = !box.active
        ? 'rgba(148, 163, 184, 0.75)'
        : isSelected
          ? '#14b8a6'
          : box.source === 'manual'
            ? '#6366f1'
            : '#f59e0b';
      ctx.lineWidth = isSelected ? 3 : 2;
      if (!box.active) ctx.setLineDash([6, 4]);
      ctx.strokeRect(box.rect.x, box.rect.y, box.rect.width, box.rect.height);

      ctx.fillStyle = !box.active ? 'rgba(15, 23, 42, 0.65)' : isSelected ? '#14b8a6' : '#0f172a';
      ctx.font = 'bold 11px Inter, sans-serif';
      const tag = `${box.label}${box.active ? '' : ' (OFF)'}`;
      const tw = ctx.measureText(tag).width + 10;
      const ty = Math.max(0, box.rect.y - 18);
      ctx.fillRect(box.rect.x, ty, tw, 17);
      ctx.fillStyle = isSelected ? '#0f172a' : '#f8fafc';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag, box.rect.x + 5, ty + 8.5);
      ctx.restore();
    }

    if (draftRect) {
      ctx.save();
      ctx.strokeStyle = '#6366f1';
      ctx.fillStyle = 'rgba(99, 102, 241, 0.18)';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.fillRect(draftRect.x, draftRect.y, draftRect.width, draftRect.height);
      ctx.strokeRect(draftRect.x, draftRect.y, draftRect.width, draftRect.height);
      ctx.restore();
    }
  }

  return canvas;
}

export default function PrivacyRedactorTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const draggedRef = useRef(false);

  const [srcImage, setSrcImage] = useState<ImageData | null>(null);
  const [srcName, setSrcName] = useState('');
  const [boxes, setBoxes] = useState<RedactBox[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draftRect, setDraftRect] = useState<Rect | null>(null);

  const [globalStyle, setGlobalStyle] = useState<RedactStyle>('blur');
  const [strength, setStrength] = useState(50);
  const [emoji, setEmoji] = useState('🛡️');
  const [showGuides, setShowGuides] = useState(true);
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [nativeFaceSupported, setNativeFaceSupported] = useState(false);

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    setNativeFaceSupported(typeof window !== 'undefined' && 'FaceDetector' in window);
    return () => {
      registryRef.current?.disposeAll();
    };
  }, []);

  const loadFromCanvas = useCallback((canvas: HTMLCanvasElement, label: string, initialBoxes: RedactBox[] = []) => {
    const maxDim = 1100;
    const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
    const w = Math.max(1, Math.round(canvas.width * scale));
    const h = Math.max(1, Math.round(canvas.height * scale));
    const work = document.createElement('canvas');
    work.width = w;
    work.height = h;
    work.getContext('2d')!.drawImage(canvas, 0, 0, w, h);
    setSrcImage(work.getContext('2d')!.getImageData(0, 0, w, h));
    setSrcName(label);
    setBoxes(initialBoxes);
    setSelectedId(null);
  }, []);

  const handleLoadIdDemo = useCallback(() => {
    const c = generateIdCardCanvas();
    // Pre-mark the known avatar & PII text lines so users immediately see redaction in action
    const demoBoxes: RedactBox[] = [
      { id: 'demo-avatar', rect: { x: 30, y: 96, width: 134, height: 164 }, source: 'face-heuristic', label: 'Photo', active: true },
      { id: 'demo-id', rect: { x: 186, y: 146, width: 224, height: 28 }, source: 'ocr-pii', label: 'ID No', active: true },
      { id: 'demo-pan', rect: { x: 186, y: 178, width: 196, height: 28 }, source: 'ocr-pii', label: 'PAN', active: true },
      { id: 'demo-ph', rect: { x: 186, y: 242, width: 230, height: 28 }, source: 'ocr-pii', label: 'Phone', active: true },
      { id: 'demo-mail', rect: { x: 186, y: 274, width: 282, height: 28 }, source: 'ocr-pii', label: 'Email', active: true },
    ];
    loadFromCanvas(c, 'demo-id-card.png', demoBoxes);
    toast('Loaded synthetic ID card demo', { description: 'Click boxes to toggle, drag to draw new redactions, or export clean PNG.', kind: 'success' });
  }, [loadFromCanvas, toast]);

  const handleLoadPortraitDemo = useCallback(() => {
    const c = generatePortraitCanvas(540, 660);
    const id = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    const regions = detectSkinRegions(id);
    const initial: RedactBox[] = regions.map((rect, i) => ({
      id: `skin-${i}`,
      rect,
      source: 'face-heuristic',
      label: `Face ${i + 1}`,
      active: true,
    }));
    loadFromCanvas(c, 'demo-portrait.png', initial);
    toast(`Loaded portrait (${initial.length} face region detected)`, { kind: 'success' });
  }, [loadFromCanvas, toast]);

  const handleFiles = useCallback(async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const { canvas } = await fileToImageData(file, 1100);
      loadFromCanvas(canvas, file.name, []);
      toast('Image loaded — metadata will be stripped on export', { kind: 'success' });
    } catch (err) {
      toast('Failed to open image', { description: err instanceof Error ? err.message : undefined, kind: 'error' });
    }
  }, [loadFromCanvas, toast]);

  useEffect(() => {
    if (!srcImage || !canvasRef.current) return;
    const rendered = renderRedactedCanvas(
      srcImage,
      boxes,
      globalStyle,
      strength,
      emoji,
      showGuides,
      selectedId,
      draftRect
    );
    const canvas = canvasRef.current;
    canvas.width = rendered.width;
    canvas.height = rendered.height;
    canvas.getContext('2d')!.drawImage(rendered, 0, 0);
  }, [srcImage, boxes, globalStyle, strength, emoji, showGuides, selectedId, draftRect]);

  const runFaceDetect = useCallback(async () => {
    if (!srcImage) return;
    const tmp = document.createElement('canvas');
    tmp.width = srcImage.width;
    tmp.height = srcImage.height;
    tmp.getContext('2d')!.putImageData(srcImage, 0, 0);

    type NativeFaceDetectorCtor = new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => {
      detect: (input: HTMLCanvasElement) => Promise<{ boundingBox: DOMRectReadOnly }[]>;
    };

    if ('FaceDetector' in window) {
      try {
        const Detector = (window as unknown as { FaceDetector: NativeFaceDetectorCtor }).FaceDetector;
        const detector = new Detector({ fastMode: true, maxDetectedFaces: 20 });
        const faces = await detector.detect(tmp);
        if (faces.length > 0) {
          const added: RedactBox[] = faces.map((f, i) => ({
            id: `face-n-${Date.now()}-${i}`,
            rect: {
              x: Math.max(0, Math.floor(f.boundingBox.x)),
              y: Math.max(0, Math.floor(f.boundingBox.y)),
              width: Math.ceil(f.boundingBox.width),
              height: Math.ceil(f.boundingBox.height),
            },
            source: 'face-native',
            label: `Face ${i + 1}`,
            active: true,
          }));
          setBoxes((prev) => [...prev, ...added]);
          toast(`Detected ${added.length} face(s) via native FaceDetector`, { kind: 'success' });
          return;
        }
      } catch {
        // Fallback below
      }
    }

    const regions = detectSkinRegions(srcImage);
    if (regions.length === 0) {
      toast('No face/skin regions detected', { description: 'Drag directly on the image to add a box manually.', kind: 'info' });
      return;
    }
    const added: RedactBox[] = regions.map((rect, i) => ({
      id: `face-h-${Date.now()}-${i}`,
      rect,
      source: 'face-heuristic',
      label: `Face* ${i + 1}`,
      active: true,
    }));
    setBoxes((prev) => [...prev, ...added]);
    toast(`Found ${added.length} candidate face region(s) (skin heuristic)`, { kind: 'success' });
  }, [srcImage, toast]);

  const runQrDetect = useCallback(() => {
    if (!srcImage) return;
    const found: RedactBox[] = [];
    const checkRegion = (ox: number, oy: number, rw: number, rh: number) => {
      const tmp = document.createElement('canvas');
      tmp.width = rw;
      tmp.height = rh;
      const ctx = tmp.getContext('2d')!;
      ctx.putImageData(srcImage, -ox, -oy);
      const id = ctx.getImageData(0, 0, rw, rh);
      const qr = decodeQrFromImageData(id);
      if (!qr) return;
      const pts = [
        qr.location.topLeftCorner,
        qr.location.topRightCorner,
        qr.location.bottomRightCorner,
        qr.location.bottomLeftCorner,
      ];
      const minX = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.x)) + ox - 6));
      const minY = Math.max(0, Math.floor(Math.min(...pts.map((p) => p.y)) + oy - 6));
      const maxX = Math.min(srcImage.width, Math.ceil(Math.max(...pts.map((p) => p.x)) + ox + 6));
      const maxY = Math.min(srcImage.height, Math.ceil(Math.max(...pts.map((p) => p.y)) + oy + 6));
      const rect: Rect = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
      const dup = found.some((b) => Math.abs(b.rect.x - rect.x) < 16 && Math.abs(b.rect.y - rect.y) < 16);
      if (!dup) {
        found.push({
          id: `qr-${Date.now()}-${found.length}`,
          rect,
          source: 'qr',
          label: 'QR Code',
          active: true,
        });
      }
    };

    checkRegion(0, 0, srcImage.width, srcImage.height);
    if (found.length === 0) {
      // Check quadrants for smaller corner QR codes
      const hw = Math.floor(srcImage.width / 2);
      const hh = Math.floor(srcImage.height / 2);
      checkRegion(0, 0, hw, hh);
      checkRegion(hw, 0, srcImage.width - hw, hh);
      checkRegion(0, hh, hw, srcImage.height - hh);
      checkRegion(hw, hh, srcImage.width - hw, srcImage.height - hh);
    }

    if (found.length === 0) {
      toast('No QR code found in image', { kind: 'info' });
      return;
    }
    setBoxes((prev) => [...prev, ...found]);
    toast(`Detected ${found.length} QR code(s)`, { kind: 'success' });
  }, [srcImage, toast]);

  const runOcrPiiDetect = useCallback(async (allText = false) => {
    if (!srcImage) return;
    setOcrRunning(true);
    setOcrProgress(5);
    let worker: { recognize: (img: HTMLCanvasElement, opts?: Record<string, unknown>, out?: Record<string, boolean>) => Promise<{ data: { blocks: { paragraphs: { lines: { text: string; bbox: { x0: number; y0: number; x1: number; y1: number }; words: { text: string; bbox: { x0: number; y0: number; x1: number; y1: number } }[] }[] }[] }[] | null } }>; terminate: () => Promise<unknown> } | null = null;
    try {
      const Tesseract = await import('tesseract.js');
      worker = await Tesseract.createWorker('eng', 1, {
        logger: (m) => {
          if (typeof m.progress === 'number') setOcrProgress(Math.round(m.progress * 100));
        },
      });
      const tmp = document.createElement('canvas');
      tmp.width = srcImage.width;
      tmp.height = srcImage.height;
      tmp.getContext('2d')!.putImageData(srcImage, 0, 0);

      const res = await worker.recognize(tmp, {}, { blocks: true });
      const added: RedactBox[] = [];
      for (const block of res.data.blocks ?? []) {
        for (const para of block.paragraphs ?? []) {
          for (const line of para.lines ?? []) {
            if (allText) {
              added.push({
                id: `ocr-l-${Date.now()}-${added.length}`,
                rect: {
                  x: Math.max(0, line.bbox.x0 - 3),
                  y: Math.max(0, line.bbox.y0 - 3),
                  width: line.bbox.x1 - line.bbox.x0 + 6,
                  height: line.bbox.y1 - line.bbox.y0 + 6,
                },
                source: 'ocr-text',
                label: 'Text',
                active: true,
              });
            } else if (isSensitiveText(line.text)) {
              added.push({
                id: `ocr-p-${Date.now()}-${added.length}`,
                rect: {
                  x: Math.max(0, line.bbox.x0 - 4),
                  y: Math.max(0, line.bbox.y0 - 3),
                  width: line.bbox.x1 - line.bbox.x0 + 8,
                  height: line.bbox.y1 - line.bbox.y0 + 6,
                },
                source: 'ocr-pii',
                label: 'PII',
                active: true,
              });
            } else {
              for (const word of line.words ?? []) {
                if (isSensitiveText(word.text)) {
                  added.push({
                    id: `ocr-w-${Date.now()}-${added.length}`,
                    rect: {
                      x: Math.max(0, word.bbox.x0 - 3),
                      y: Math.max(0, word.bbox.y0 - 2),
                      width: word.bbox.x1 - word.bbox.x0 + 6,
                      height: word.bbox.y1 - word.bbox.y0 + 4,
                    },
                    source: 'ocr-pii',
                    label: 'PII',
                    active: true,
                  });
                }
              }
            }
          }
        }
      }

      if (added.length === 0) {
        toast('OCR finished — no matching PII found', { description: 'Try "Redact All OCR Text" or draw boxes manually.', kind: 'info' });
      } else {
        setBoxes((prev) => [...prev, ...added]);
        toast(`OCR detected ${added.length} sensitive box(es)`, { kind: 'success' });
      }
    } catch (err) {
      toast('OCR unavailable offline / blocked', {
        description: err instanceof Error ? err.message : 'Draw boxes manually over sensitive areas.',
        kind: 'warning',
      });
    } finally {
      if (worker) void worker.terminate().catch(() => undefined);
      setOcrRunning(false);
    }
  }, [srcImage, toast]);

  const toCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min((srcImage?.width ?? 1), ((e.clientX - rect.left) / rect.width) * (srcImage?.width ?? 1))),
      y: Math.max(0, Math.min((srcImage?.height ?? 1), ((e.clientY - rect.top) / rect.height) * (srcImage?.height ?? 1))),
    };
  };

  const handleExport = async (format: 'png' | 'jpg') => {
    if (!srcImage) return;
    // Render without guide outlines — clean re-encode strips all EXIF/GPS/camera metadata
    const clean = renderRedactedCanvas(srcImage, boxes, globalStyle, strength, emoji, false, null, null);
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    const blob = await canvasToBlob(clean, mime, 0.94);
    const stem = srcName.replace(/\.[^.]+$/, '') || 'redacted';
    downloadBlob(blob, `${stem}-redacted.${format}`);
    toast(`Exported metadata-free ${format.toUpperCase()} (${formatBytes(blob.size)})`, { kind: 'success' });
  };

  const selectedBox = boxes.find((b) => b.id === selectedId) ?? null;

  return (
    <ToolShell
      title="Auto-Blur Privacy Redactor"
      description="Auto-detect faces, QR codes, and OCR text/PII in browser RAM. Draw or click boxes to blur, pixelate, blackout, or cover with badges — exports clean PNG with EXIF metadata stripped."
      badge="Tool #34"
      worksOfflineInstant
      onLoadSample={handleLoadIdDemo}
      sampleLabel="Load Demo ID Card"
      actions={
        <ActionButton variant="ghost" size="sm" onClick={handleLoadPortraitDemo} icon={<ScanFace className="h-3.5 w-3.5" />}>
          Portrait Demo
        </ActionButton>
      }
    >
      {!srcImage ? (
        <DropZone
          accept="image/*"
          onFiles={handleFiles}
          title="Drop a photo, ID card, or screenshot to redact"
          subtitle="All detection & EXIF metadata stripping happen locally in browser RAM"
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
                <span>Drag to add a box • Click a box to select/toggle</span>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={showGuides}
                    onChange={(e) => setShowGuides(e.target.checked)}
                    className="h-3.5 w-3.5 accent-indigo-500"
                  />
                  Show boxes
                </label>
              </div>
              <div className="flex items-center justify-center bg-slate-950/60 p-2">
                <canvas
                  ref={canvasRef}
                  className="max-h-[540px] max-w-full cursor-crosshair touch-none rounded shadow"
                  onPointerDown={(e) => {
                    const pt = toCanvasPoint(e);
                    dragStartRef.current = pt;
                    draggedRef.current = false;
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerMove={(e) => {
                    if (!dragStartRef.current) return;
                    const pt = toCanvasPoint(e);
                    const dx = pt.x - dragStartRef.current.x;
                    const dy = pt.y - dragStartRef.current.y;
                    if (Math.hypot(dx, dy) > 8) {
                      draggedRef.current = true;
                      setDraftRect({
                        x: Math.round(Math.min(dragStartRef.current.x, pt.x)),
                        y: Math.round(Math.min(dragStartRef.current.y, pt.y)),
                        width: Math.round(Math.abs(dx)),
                        height: Math.round(Math.abs(dy)),
                      });
                    }
                  }}
                  onPointerUp={(e) => {
                    if (!dragStartRef.current) return;
                    if (draggedRef.current && draftRect && draftRect.width > 8 && draftRect.height > 8) {
                      const newBox: RedactBox = {
                        id: `manual-${Date.now()}`,
                        rect: draftRect,
                        source: 'manual',
                        label: 'Manual',
                        active: true,
                      };
                      setBoxes((prev) => [...prev, newBox]);
                      setSelectedId(newBox.id);
                    } else {
                      const pt = toCanvasPoint(e);
                      const hit = [...boxes].reverse().find(
                        (b) =>
                          pt.x >= b.rect.x &&
                          pt.x <= b.rect.x + b.rect.width &&
                          pt.y >= b.rect.y &&
                          pt.y <= b.rect.y + b.rect.height
                      );
                      if (hit) {
                        if (selectedId === hit.id) {
                          setBoxes((prev) => prev.map((b) => (b.id === hit.id ? { ...b, active: !b.active } : b)));
                        } else {
                          setSelectedId(hit.id);
                        }
                      } else {
                        setSelectedId(null);
                      }
                    }
                    dragStartRef.current = null;
                    setDraftRect(null);
                  }}
                  onPointerCancel={() => {
                    dragStartRef.current = null;
                    setDraftRect(null);
                  }}
                />
              </div>
            </div>

            {ocrRunning && (
              <SectionCard>
                <ProgressBar value={ocrProgress} label="Scanning OCR text & PII locally…" />
              </SectionCard>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
                <span>
                  <strong className="text-[var(--text-primary)]">{boxes.filter((b) => b.active).length}</strong>/{boxes.length} boxes active • EXIF/GPS metadata stripped on export
                </span>
              </div>
              <div className="flex gap-2">
                <ActionButton size="sm" onClick={() => handleExport('png')} icon={<Download className="h-3.5 w-3.5" />}>
                  Export Clean PNG
                </ActionButton>
                <ActionButton size="sm" variant="secondary" onClick={() => handleExport('jpg')}>
                  JPG
                </ActionButton>
              </div>
            </div>

            <DropZone compact accept="image/*" onFiles={handleFiles} title="Redact another image" subtitle="Drop photo or screenshot" />
          </div>

          <div className="space-y-4">
            <SectionCard title="Auto-Detect Targets">
              <div className="space-y-2">
                <ActionButton className="w-full" size="sm" variant="secondary" onClick={runFaceDetect} icon={<ScanFace className="h-3.5 w-3.5" />}>
                  Detect Faces ({nativeFaceSupported ? 'Native API' : 'Skin Heuristic'})
                </ActionButton>
                <ActionButton className="w-full" size="sm" variant="secondary" onClick={runQrDetect} icon={<QrCode className="h-3.5 w-3.5" />}>
                  Detect QR Codes
                </ActionButton>
                <ActionButton
                  className="w-full"
                  size="sm"
                  variant="secondary"
                  loading={ocrRunning}
                  onClick={() => runOcrPiiDetect(false)}
                  icon={<FileSearch className="h-3.5 w-3.5" />}
                >
                  Detect OCR PII (ID/PAN/Phone)
                </ActionButton>
                <ActionButton
                  className="w-full"
                  size="sm"
                  variant="ghost"
                  disabled={ocrRunning}
                  onClick={() => runOcrPiiDetect(true)}
                >
                  Redact All OCR Text Lines
                </ActionButton>
              </div>
            </SectionCard>

            <SectionCard title={selectedBox ? `Style: ${selectedBox.label}` : 'Global Redaction Style'}>
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['blur', 'Gaussian Blur'],
                      ['pixelate', 'Pixelate'],
                      ['blackout', 'Blackout'],
                      ['emoji', 'Badge Cover'],
                    ] as [RedactStyle, string][]
                  ).map(([id, label]) => {
                    const current = selectedBox ? (selectedBox.style ?? globalStyle) : globalStyle;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => {
                          if (selectedBox) {
                            setBoxes((prev) => prev.map((b) => (b.id === selectedBox.id ? { ...b, style: id } : b)));
                          } else {
                            setGlobalStyle(id);
                          }
                        }}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                          current === id
                            ? 'border-indigo-500 bg-[var(--accent-soft)] text-indigo-400'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>

                {(globalStyle === 'blur' || globalStyle === 'pixelate' || selectedBox?.style === 'blur' || selectedBox?.style === 'pixelate') && (
                  <SliderField label="Redaction Strength" value={strength} min={10} max={100} unit="%" onChange={setStrength} />
                )}

                {(globalStyle === 'emoji' || selectedBox?.style === 'emoji') && (
                  <div className="flex items-center gap-1.5">
                    {EMOJI_OPTIONS.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => setEmoji(em)}
                        className={`flex h-9 w-9 items-center justify-center rounded-lg border text-lg cursor-pointer ${
                          emoji === em ? 'border-indigo-500 bg-[var(--accent-soft)]' : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]'
                        }`}
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}

                {selectedBox && (
                  <div className="flex gap-2 pt-1">
                    <ActionButton
                      size="sm"
                      variant="secondary"
                      className="flex-1"
                      onClick={() => setBoxes((prev) => prev.map((b) => (b.id === selectedBox.id ? { ...b, active: !b.active } : b)))}
                      icon={<EyeOff className="h-3.5 w-3.5" />}
                    >
                      {selectedBox.active ? 'Disable' : 'Enable'}
                    </ActionButton>
                    <ActionButton
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        setBoxes((prev) => prev.filter((b) => b.id !== selectedBox.id));
                        setSelectedId(null);
                      }}
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                    />
                  </div>
                )}
              </div>
            </SectionCard>

            <SectionCard
              title={`Boxes (${boxes.length})`}
              actions={
                boxes.length > 0 ? (
                  <ActionButton variant="ghost" size="sm" onClick={() => { setBoxes([]); setSelectedId(null); }}>
                    Clear
                  </ActionButton>
                ) : undefined
              }
            >
              {boxes.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">No boxes yet. Run auto-detect or drag on the image.</p>
              ) : (
                <div className="max-h-56 space-y-1.5 overflow-auto studio-scrollbar pr-1">
                  {boxes.map((b) => (
                    <div
                      key={b.id}
                      className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-xs ${
                        selectedId === b.id
                          ? 'border-indigo-500 bg-[var(--accent-soft)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedId(b.id)}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={b.active}
                          onChange={(e) => {
                            e.stopPropagation();
                            setBoxes((prev) => prev.map((x) => (x.id === b.id ? { ...x, active: !x.active } : x)));
                          }}
                          className="h-3.5 w-3.5 accent-indigo-500"
                        />
                        <span className={`truncate font-medium ${b.active ? 'text-[var(--text-primary)]' : 'line-through text-[var(--text-muted)]'}`}>
                          {b.label}
                        </span>
                      </button>
                      <span className="ml-2 text-[10px] uppercase text-[var(--text-muted)]">{b.style ?? globalStyle}</span>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </div>
        </div>
      )}
    </ToolShell>
  );
}
