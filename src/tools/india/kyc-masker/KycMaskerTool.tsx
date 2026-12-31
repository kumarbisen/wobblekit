import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileDown,
  Plus,
  QrCode,
  ScanText,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import {
  ActionButton,
  applyBlurRegion,
  buildPdfFromImages,
  canvasToBlob,
  decodeQrFromImageData,
  DisposableRegistry,
  downloadBlob,
  downloadText,
  DropZone,
  fileToImageData,
  generateIdCardCanvas,
  pixelateRegion,
  ProgressBar,
  SectionCard,
  SliderField,
  StatCard,
  ToolShell,
  useToast,
} from '../../../core';
import { runTesseractOcr, type OcrLineBox } from '../shared/ocr';
import { drawQrOnCanvas } from '../shared/qrEncoder';

type RedactKind = 'aadhaar' | 'pan' | 'phone' | 'dob' | 'email' | 'address' | 'qr' | 'manual';
type RedactStyle = 'black' | 'blur' | 'pixelate' | 'whiteout';

interface RedactionBox {
  id: string;
  kind: RedactKind;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  enabled: boolean;
  detectedText?: string;
}

const KIND_COLORS: Record<RedactKind, string> = {
  aadhaar: '#ef4444',
  pan: '#f97316',
  phone: '#eab308',
  dob: '#a855f7',
  email: '#06b6d4',
  address: '#64748b',
  qr: '#ec4899',
  manual: '#22c55e',
};

const AADHAAR_RX = /\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/;
const PAN_RX = /\b[A-Z]{5}\d{4}[A-Z]\b/;
const PHONE_RX = /(?:\+91[\s-]?)?[6-9]\d{9}\b/;
const DOB_RX = /\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|DOB\s*[:.-]?\s*\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/i;
const EMAIL_RX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const ADDR_RX = /\b(address|addr|s\/o|d\/o|w\/o|c\/o|road|street|nagar|colony|pin\s*[:.-]?\s*\d{6}|bengaluru|mumbai|delhi|chennai|pune|hyderabad|kolkata)\b/i;

function makeDemoIdCardWithQr(): HTMLCanvasElement {
  const base = generateIdCardCanvas();
  const ctx = base.getContext('2d')!;
  // Stamp a genuinely scannable QR code on the bottom-right corner
  drawQrOnCanvas(ctx, 'UIDAI-DEMO|NAME:Aarav Sharma|DOB:14/08/1994|PIN:560038|REF:482173906124', 475, 118, 140, 3);
  ctx.fillStyle = '#334155';
  ctx.font = '13px monospace';
  ctx.fillText('ADDR: 42 MG Road, Indiranagar', 190, 326);
  ctx.fillText('Bengaluru, KA - 560038', 190, 344);
  return base;
}

function demoPresetBoxes(): RedactionBox[] {
  return [
    { id: 'demo-aadhaar', kind: 'aadhaar', label: 'Aadhaar Number', x: 224, y: 147, width: 176, height: 24, enabled: true, detectedText: '4821 7390 6124' },
    { id: 'demo-pan', kind: 'pan', label: 'PAN Number', x: 224, y: 179, width: 120, height: 24, enabled: true, detectedText: 'ABCDE1234F' },
    { id: 'demo-dob', kind: 'dob', label: 'Date of Birth', x: 224, y: 211, width: 120, height: 24, enabled: false, detectedText: '14/08/1994' },
    { id: 'demo-phone', kind: 'phone', label: 'Phone Number', x: 224, y: 243, width: 150, height: 24, enabled: true, detectedText: '+91 9876543210' },
    { id: 'demo-email', kind: 'email', label: 'Email', x: 235, y: 276, width: 225, height: 24, enabled: true, detectedText: 'aarav.demo@example.in' },
    { id: 'demo-addr', kind: 'address', label: 'Address Lines', x: 186, y: 310, width: 276, height: 42, enabled: true, detectedText: '42 MG Road, Indiranagar, Bengaluru 560038' },
  ];
}

function detectQrBox(canvas: HTMLCanvasElement): RedactionBox | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const qr = decodeQrFromImageData(imgData);
  if (!qr) return null;
  const xs = [
    qr.location.topLeftCorner.x,
    qr.location.topRightCorner.x,
    qr.location.bottomRightCorner.x,
    qr.location.bottomLeftCorner.x,
  ];
  const ys = [
    qr.location.topLeftCorner.y,
    qr.location.topRightCorner.y,
    qr.location.bottomRightCorner.y,
    qr.location.bottomLeftCorner.y,
  ];
  const pad = 10;
  const minX = Math.max(0, Math.min(...xs) - pad);
  const minY = Math.max(0, Math.min(...ys) - pad);
  const maxX = Math.min(canvas.width, Math.max(...xs) + pad);
  const maxY = Math.min(canvas.height, Math.max(...ys) + pad);
  return {
    id: `qr-${Date.now()}`,
    kind: 'qr',
    label: 'QR Code',
    x: Math.round(minX),
    y: Math.round(minY),
    width: Math.round(maxX - minX),
    height: Math.round(maxY - minY),
    enabled: true,
    detectedText: qr.data.slice(0, 48),
  };
}

function boxesFromOcrLines(lines: OcrLineBox[]): RedactionBox[] {
  const found: RedactionBox[] = [];
  let seq = 0;

  for (const line of lines) {
    const t = line.text;
    const pad = 3;
    const mk = (kind: RedactKind, label: string, b: { x0: number; y0: number; x1: number; y1: number }, detectedText: string): RedactionBox => ({
      id: `ocr-${kind}-${seq++}`,
      kind,
      label,
      x: Math.max(0, Math.round(b.x0 - pad)),
      y: Math.max(0, Math.round(b.y0 - pad)),
      width: Math.max(8, Math.round(b.x1 - b.x0 + pad * 2)),
      height: Math.max(8, Math.round(b.y1 - b.y0 + pad * 2)),
      enabled: true,
      detectedText,
    });

    if (AADHAAR_RX.test(t)) {
      const m = t.match(AADHAAR_RX)?.[0] ?? t;
      // Try tightening to the digit words
      const digitWords = line.words.filter((w) => /\d{4}/.test(w.text));
      if (digitWords.length >= 2) {
        const b = {
          x0: Math.min(...digitWords.map((w) => w.bbox.x0)),
          y0: Math.min(...digitWords.map((w) => w.bbox.y0)),
          x1: Math.max(...digitWords.map((w) => w.bbox.x1)),
          y1: Math.max(...digitWords.map((w) => w.bbox.y1)),
        };
        found.push(mk('aadhaar', 'Aadhaar Number', b, m));
      } else {
        found.push(mk('aadhaar', 'Aadhaar Number', line.bbox, m));
      }
      continue;
    }

    if (PAN_RX.test(t)) {
      const m = t.match(PAN_RX)?.[0] ?? t;
      const wMatch = line.words.find((w) => PAN_RX.test(w.text));
      found.push(mk('pan', 'PAN Number', wMatch ? wMatch.bbox : line.bbox, m));
    }
    if (PHONE_RX.test(t)) {
      const m = t.match(PHONE_RX)?.[0] ?? t;
      const wMatches = line.words.filter((w) => /\d{5,}/.test(w.text) || w.text.includes('+91'));
      if (wMatches.length > 0) {
        found.push(
          mk(
            'phone',
            'Phone Number',
            {
              x0: Math.min(...wMatches.map((w) => w.bbox.x0)),
              y0: Math.min(...wMatches.map((w) => w.bbox.y0)),
              x1: Math.max(...wMatches.map((w) => w.bbox.x1)),
              y1: Math.max(...wMatches.map((w) => w.bbox.y1)),
            },
            m
          )
        );
      } else {
        found.push(mk('phone', 'Phone Number', line.bbox, m));
      }
    }
    if (DOB_RX.test(t)) {
      const m = t.match(DOB_RX)?.[0] ?? t;
      found.push(mk('dob', 'Date of Birth', line.bbox, m));
    }
    if (EMAIL_RX.test(t)) {
      const m = t.match(EMAIL_RX)?.[0] ?? t;
      const wMatch = line.words.find((w) => w.text.includes('@'));
      found.push(mk('email', 'Email', wMatch ? wMatch.bbox : line.bbox, m));
    } else if (ADDR_RX.test(t)) {
      found.push(mk('address', 'Address Line', line.bbox, t.slice(0, 60)));
    }
  }
  return found;
}

export default function KycMaskerTool() {
  const { toast } = useToast();
  const registryRef = useRef(new DisposableRegistry());
  const sourceCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);

  const [hasImage, setHasImage] = useState(false);
  const [imgSize, setImgSize] = useState<{ w: number; h: number }>({ w: 640, h: 400 });
  const [fileName, setFileName] = useState('kyc-document');
  const [boxes, setBoxes] = useState<RedactionBox[]>([]);
  const [keepLast4, setKeepLast4] = useState(true);
  const [style, setStyle] = useState<RedactStyle>('black');
  const [blurRadius, setBlurRadius] = useState(12);
  const [showGuides, setShowGuides] = useState(true);
  const [drawMode, setDrawMode] = useState(false);
  const [draftBox, setDraftBox] = useState<{ x: number; y: number; width: number; height: number } | null>(null);

  const today = useMemo(() => new Date().toLocaleDateString('en-IN'), []);
  const [watermarkText, setWatermarkText] = useState(`FOR RENTAL VERIFICATION ONLY — ${today}`);
  const [wmEnabled, setWmEnabled] = useState(true);
  const [wmOpacity, setWmOpacity] = useState(0.26);
  const [wmAngle, setWmAngle] = useState(-28);
  const [wmColor, setWmColor] = useState('#dc2626');
  const [wmFontSize, setWmFontSize] = useState(18);

  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrStatus, setOcrStatus] = useState('');
  const [ocrWarning, setOcrWarning] = useState<string | null>(null);
  const [ocrText, setOcrText] = useState('');

  useEffect(() => {
    const reg = registryRef.current;
    return () => reg.disposeAll();
  }, []);

  const renderComposite = useCallback(
    (includeGuides: boolean): HTMLCanvasElement | null => {
      const src = sourceCanvasRef.current;
      if (!src) return null;
      const out = document.createElement('canvas');
      out.width = src.width;
      out.height = src.height;
      const ctx = out.getContext('2d')!;
      ctx.drawImage(src, 0, 0);

      let imgData: ImageData | null = null;
      const activeBoxes = boxes.filter((b) => b.enabled);

      // Compute effective rect (UIDAI masked Aadhaar keeps last 4 digits uncovered!)
      const effectiveRect = (b: RedactionBox) => {
        if (b.kind === 'aadhaar' && keepLast4) {
          return { x: b.x, y: b.y, width: Math.round(b.width * 0.66), height: b.height };
        }
        return { x: b.x, y: b.y, width: b.width, height: b.height };
      };

      if (style === 'blur' || style === 'pixelate') {
        imgData = ctx.getImageData(0, 0, out.width, out.height);
        for (const b of activeBoxes) {
          const r = effectiveRect(b);
          imgData =
            style === 'blur'
              ? applyBlurRegion(imgData, r, blurRadius)
              : pixelateRegion(imgData, r, Math.max(6, Math.round(blurRadius)));
        }
        ctx.putImageData(imgData, 0, 0);
      } else {
        for (const b of activeBoxes) {
          const r = effectiveRect(b);
          ctx.fillStyle = style === 'black' ? '#0a0a0a' : '#ffffff';
          ctx.fillRect(r.x, r.y, r.width, r.height);
          if (style === 'black' && b.kind === 'aadhaar' && keepLast4) {
            ctx.fillStyle = '#e2e8f0';
            ctx.font = `bold ${Math.max(10, Math.round(r.height * 0.6))}px monospace`;
            ctx.textBaseline = 'middle';
            ctx.fillText('XXXX XXXX', r.x + 4, r.y + r.height / 2);
          }
        }
      }

      // Diagonal repeating purpose watermark
      if (wmEnabled && watermarkText.trim()) {
        ctx.save();
        ctx.globalAlpha = wmOpacity;
        ctx.fillStyle = wmColor;
        ctx.font = `bold ${wmFontSize}px Inter, system-ui, sans-serif`;
        const rad = (wmAngle * Math.PI) / 180;
        const diag = Math.hypot(out.width, out.height);
        ctx.translate(out.width / 2, out.height / 2);
        ctx.rotate(rad);
        const textW = ctx.measureText(watermarkText).width;
        const stepX = Math.max(textW + 64, 240);
        const stepY = Math.max(wmFontSize * 4.5, 76);
        for (let y = -diag; y <= diag; y += stepY) {
          const shift = ((Math.round(y / stepY) % 2) * stepX) / 2;
          for (let x = -diag; x <= diag; x += stepX) {
            ctx.fillText(watermarkText, x + shift, y);
          }
        }
        ctx.restore();
      }

      // Optional non-exported editing guides
      if (includeGuides) {
        for (const b of boxes) {
          ctx.save();
          ctx.strokeStyle = b.enabled ? KIND_COLORS[b.kind] : 'rgba(148,163,184,0.5)';
          ctx.lineWidth = b.enabled ? 2 : 1;
          ctx.setLineDash(b.enabled ? [] : [4, 4]);
          ctx.strokeRect(b.x, b.y, b.width, b.height);
          ctx.fillStyle = b.enabled ? KIND_COLORS[b.kind] : 'rgba(100,116,139,0.8)';
          ctx.fillRect(b.x, Math.max(0, b.y - 14), Math.min(120, b.width + 40), 14);
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 9px Inter, system-ui, sans-serif';
          ctx.textBaseline = 'top';
          ctx.fillText(b.kind === 'aadhaar' && keepLast4 ? 'AADHAAR (MASKED)' : b.kind.toUpperCase(), b.x + 3, Math.max(0, b.y - 12));
          ctx.restore();
        }
        if (draftBox) {
          ctx.save();
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = 2;
          ctx.setLineDash([5, 3]);
          ctx.strokeRect(draftBox.x, draftBox.y, draftBox.width, draftBox.height);
          ctx.restore();
        }
      }

      return out;
    },
    [boxes, blurRadius, draftBox, keepLast4, style, watermarkText, wmAngle, wmColor, wmEnabled, wmFontSize, wmOpacity]
  );

  useEffect(() => {
    if (!hasImage) return;
    const dst = previewCanvasRef.current;
    const comp = renderComposite(showGuides);
    if (!dst || !comp) return;
    dst.width = comp.width;
    dst.height = comp.height;
    dst.getContext('2d')!.drawImage(comp, 0, 0);
  }, [hasImage, renderComposite, showGuides]);

  const loadSourceCanvas = (canvas: HTMLCanvasElement, name: string, presetBoxes: RedactionBox[] = []) => {
    sourceCanvasRef.current = canvas;
    setImgSize({ w: canvas.width, h: canvas.height });
    setFileName(name);
    setHasImage(true);
    setOcrWarning(null);
    setOcrText('');

    const qrBox = detectQrBox(canvas);
    setBoxes(qrBox ? [...presetBoxes, qrBox] : presetBoxes);
  };

  const handleLoadDemo = () => {
    const demo = makeDemoIdCardWithQr();
    loadSourceCanvas(demo, 'demo-kyc-card', demoPresetBoxes());
    toast('Demo ID card loaded with live QR detection', {
      description: 'First 8 Aadhaar digits masked per UIDAI norms; toggle any box or draw custom ones.',
      kind: 'success',
    });
  };

  const handleFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const { canvas } = await fileToImageData(file, 1600);
      loadSourceCanvas(canvas, file.name.replace(/\.[^.]+$/, ''), []);
      toast(`Loaded ${file.name}`, { description: 'Running QR scan; click Auto-Detect OCR to locate Aadhaar/PAN/Phone.', kind: 'info' });
    } catch {
      toast('Could not decode image', { kind: 'error' });
    }
  };

  const handleRunOcr = async () => {
    const src = sourceCanvasRef.current;
    if (!src) return;
    const ac = registryRef.current.createAbortController();
    setOcrRunning(true);
    setOcrProgress(5);
    setOcrStatus('Starting local Tesseract.js worker…');
    setOcrWarning(null);

    try {
      const res = await runTesseractOcr(src, {
        lang: 'eng',
        wantBoxes: true,
        signal: ac.signal,
        onProgress: (p, s) => {
          setOcrProgress(p);
          setOcrStatus(s);
        },
      });
      if (res.warning) {
        setOcrWarning(res.warning);
        toast('OCR offline fallback', { description: 'Draw boxes manually or click Load Demo Sample.', kind: 'warning' });
        return;
      }
      setOcrText(res.text);
      const detected = boxesFromOcrLines(res.lines);
      const qrBox = detectQrBox(src);
      setBoxes((prev) => {
        const manual = prev.filter((b) => b.kind === 'manual');
        const next = [...manual, ...detected];
        if (qrBox && !next.some((b) => b.kind === 'qr')) next.push(qrBox);
        return next;
      });
      toast(`Detected ${detected.length} sensitive region(s)`, { kind: 'success' });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setOcrWarning('OCR failed unexpectedly. Use manual box drawing to redact safely.');
      }
    } finally {
      setOcrRunning(false);
    }
  };

  const canvasCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const c = previewCanvasRef.current;
    if (!c) return { x: 0, y: 0 };
    const r = c.getBoundingClientRect();
    return {
      x: Math.round(((e.clientX - r.left) / r.width) * c.width),
      y: Math.round(((e.clientY - r.top) / r.height) * c.height),
    };
  };

  const handlePointerDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!drawMode || !hasImage) return;
    const pt = canvasCoords(e);
    dragStartRef.current = pt;
    setDraftBox({ x: pt.x, y: pt.y, width: 0, height: 0 });
  };

  const handlePointerMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!dragStartRef.current) return;
    const pt = canvasCoords(e);
    const s = dragStartRef.current;
    setDraftBox({
      x: Math.min(s.x, pt.x),
      y: Math.min(s.y, pt.y),
      width: Math.abs(pt.x - s.x),
      height: Math.abs(pt.y - s.y),
    });
  };

  const handlePointerUp = () => {
    if (!dragStartRef.current || !draftBox) {
      dragStartRef.current = null;
      return;
    }
    dragStartRef.current = null;
    if (draftBox.width > 8 && draftBox.height > 8) {
      setBoxes((prev) => [
        ...prev,
        {
          id: `manual-${Date.now()}`,
          kind: 'manual',
          label: `Manual Box #${prev.filter((b) => b.kind === 'manual').length + 1}`,
          ...draftBox,
          enabled: true,
        },
      ]);
    }
    setDraftBox(null);
  };

  const buildRedactionLog = () => {
    const enabled = boxes.filter((b) => b.enabled);
    return JSON.stringify(
      {
        tool: 'Aadhaar / PAN / KYC Privacy Masker (Local AI Studio)',
        timestamp: new Date().toISOString(),
        sourceFile: fileName,
        uidaiKeepLast4: keepLast4,
        redactionStyle: style,
        watermark: wmEnabled ? watermarkText : null,
        totalRedactions: enabled.length,
        regions: enabled.map((b) => ({
          kind: b.kind,
          label: b.label,
          bbox: { x: b.x, y: b.y, width: b.width, height: b.height },
          note: b.kind === 'aadhaar' && keepLast4 ? 'First 8 digits masked (last 4 visible per UIDAI)' : 'Fully redacted',
        })),
      },
      null,
      2
    );
  };

  const handleExportPng = async () => {
    const comp = renderComposite(false);
    if (!comp) return;
    const blob = await canvasToBlob(comp, 'image/png', 1);
    downloadBlob(blob, `${fileName}-masked.png`);
    toast('Exported clean masked PNG', { kind: 'success' });
  };

  const handleExportPdf = async () => {
    const comp = renderComposite(false);
    if (!comp) return;
    const blob = await buildPdfFromImages([comp], { pageSize: 'A4', margin: 24, title: `Masked KYC — ${fileName}` });
    downloadBlob(blob, `${fileName}-masked.pdf`);
    toast('Exported print-ready masked PDF', { kind: 'success' });
  };

  const enabledCount = boxes.filter((b) => b.enabled).length;

  return (
    <ToolShell
      title="Aadhaar / PAN / KYC Privacy Masker"
      description="Redact Aadhaar (keep last 4 digits per UIDAI norms), PAN, phone, DOB, address, and QR codes entirely inside browser RAM. Stamp purpose watermarks and export clean PNG or PDF."
      badge="UIDAI Safe"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        hasImage && (
          <>
            <ActionButton size="sm" variant="secondary" icon={<FileDown className="h-3.5 w-3.5" />} onClick={handleExportPdf}>
              Export PDF
            </ActionButton>
            <ActionButton size="sm" icon={<Download className="h-3.5 w-3.5" />} onClick={handleExportPng}>
              Export PNG
            </ActionButton>
          </>
        )
      }
    >
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-8">
          {!hasImage ? (
            <DropZone
              accept="image/*"
              onFiles={handleFiles}
              title="Drop Aadhaar, PAN, Driving License, or Passport scan"
              subtitle="Zero server upload — OCR, QR detection, redaction, and watermarking run in local memory"
            />
          ) : (
            <SectionCard
              title="Redaction Canvas"
              subtitle={drawMode ? 'Drag on the image to draw a custom redaction box' : `${imgSize.w} × ${imgSize.h} px • ${enabledCount} active redactions`}
              actions={
                <div className="flex flex-wrap gap-2">
                  <ActionButton
                    size="sm"
                    variant={drawMode ? 'primary' : 'secondary'}
                    icon={<Plus className="h-3.5 w-3.5" />}
                    onClick={() => setDrawMode((v) => !v)}
                  >
                    {drawMode ? 'Drawing Box…' : 'Draw Box'}
                  </ActionButton>
                  <ActionButton
                    size="sm"
                    variant="secondary"
                    loading={ocrRunning}
                    icon={<ScanText className="h-3.5 w-3.5" />}
                    onClick={handleRunOcr}
                  >
                    Auto-Detect OCR
                  </ActionButton>
                  <ActionButton
                    size="sm"
                    variant="ghost"
                    onClick={() => setShowGuides((v) => !v)}
                  >
                    {showGuides ? 'Hide Guides' : 'Show Guides'}
                  </ActionButton>
                </div>
              }
            >
              {ocrRunning && (
                <ProgressBar value={ocrProgress} label={ocrStatus} className="mb-3" />
              )}
              {ocrWarning && (
                <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <span>{ocrWarning}</span>
                </div>
              )}
              <div className="flex items-center justify-center overflow-auto rounded-lg border border-[var(--border-subtle)] bg-slate-950/60 p-2">
                <canvas
                  ref={previewCanvasRef}
                  onMouseDown={handlePointerDown}
                  onMouseMove={handlePointerMove}
                  onMouseUp={handlePointerUp}
                  onMouseLeave={handlePointerUp}
                  className={`max-h-[520px] max-w-full rounded shadow-md ${drawMode ? 'cursor-crosshair' : 'cursor-default'}`}
                />
              </div>
              <div className="mt-3">
                <DropZone
                  compact
                  accept="image/*"
                  onFiles={handleFiles}
                  title="Replace with another ID image"
                  subtitle="Local RAM only"
                />
              </div>
            </SectionCard>
          )}

          {hasImage && (
            <div className="grid gap-3 sm:grid-cols-3">
              <StatCard label="Detected Regions" value={boxes.length} icon={<ShieldAlert className="h-4 w-4" />} />
              <StatCard label="Active Masks" value={enabledCount} hint={keepLast4 ? 'UIDAI last-4 visible' : 'Full Aadhaar mask'} />
              <StatCard
                label="QR Codes Found"
                value={boxes.filter((b) => b.kind === 'qr').length}
                hint="Auto-detected via jsQR"
                icon={<QrCode className="h-4 w-4" />}
              />
            </div>
          )}

          {ocrText && (
            <SectionCard title="Extracted OCR Text (Local)">
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-secondary)]">
                {ocrText}
              </pre>
            </SectionCard>
          )}
        </div>

        <div className="space-y-4 lg:col-span-4">
          <SectionCard title="Redaction Style">
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-2">
                {(['black', 'blur', 'pixelate', 'whiteout'] as RedactStyle[]).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setStyle(s)}
                    className={`rounded-lg border px-3 py-2 text-xs font-medium capitalize transition-colors cursor-pointer ${
                      style === s
                        ? 'border-indigo-500 bg-indigo-500/15 text-indigo-300'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {s}
                  </button>
                ))}
              </div>
              {(style === 'blur' || style === 'pixelate') && (
                <SliderField
                  label={style === 'blur' ? 'Blur Radius' : 'Pixel Block Size'}
                  value={blurRadius}
                  min={4}
                  max={24}
                  unit=" px"
                  onChange={setBlurRadius}
                />
              )}
              <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={keepLast4}
                  onChange={(e) => setKeepLast4(e.target.checked)}
                  className="accent-indigo-500"
                />
                <span>Keep last 4 Aadhaar digits (UIDAI Masked Aadhaar norm)</span>
              </label>
            </div>
          </SectionCard>

          <SectionCard title="Purpose Watermark">
            <div className="space-y-3">
              <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={wmEnabled}
                  onChange={(e) => setWmEnabled(e.target.checked)}
                  className="accent-indigo-500"
                />
                <span>Stamp repeating diagonal watermark</span>
              </label>
              <input
                type="text"
                value={watermarkText}
                onChange={(e) => setWatermarkText(e.target.value)}
                placeholder="FOR RENTAL VERIFICATION ONLY"
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
              />
              <div className="flex flex-wrap gap-1.5">
                {[
                  `FOR RENTAL VERIFICATION ONLY — ${today}`,
                  `FOR SIM KYC ONLY — ${today}`,
                  `FOR BANK ACCOUNT OPENING — ${today}`,
                  `FOR HR ONBOARDING ONLY — ${today}`,
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setWatermarkText(preset)}
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    {preset.split('—')[0].trim()}
                  </button>
                ))}
              </div>
              <SliderField label="Opacity" value={Math.round(wmOpacity * 100)} min={5} max={70} unit="%" onChange={(v) => setWmOpacity(v / 100)} />
              <SliderField label="Angle" value={wmAngle} min={-60} max={60} unit="°" onChange={setWmAngle} />
              <SliderField label="Font Size" value={wmFontSize} min={10} max={36} unit=" px" onChange={setWmFontSize} />
              <label className="flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span>Watermark Color</span>
                <input type="color" value={wmColor} onChange={(e) => setWmColor(e.target.value)} className="h-7 w-12 cursor-pointer rounded border-0 bg-transparent" />
              </label>
            </div>
          </SectionCard>

          <SectionCard
            title={`Redaction Regions (${boxes.length})`}
            actions={
              boxes.length > 0 && (
                <ActionButton
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    downloadText(buildRedactionLog(), `${fileName}-redaction-log.json`, 'application/json');
                    toast('Downloaded redaction audit log', { kind: 'success' });
                  }}
                >
                  Log JSON
                </ActionButton>
              )
            }
          >
            {boxes.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                Load the demo sample, run Auto-Detect OCR, or toggle Draw Box to add regions.
              </p>
            ) : (
              <div className="max-h-64 space-y-1.5 overflow-auto pr-1 studio-scrollbar">
                {boxes.map((b) => (
                  <div
                    key={b.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs"
                  >
                    <label className="flex min-w-0 flex-1 items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={b.enabled}
                        onChange={() =>
                          setBoxes((prev) =>
                            prev.map((item) => (item.id === b.id ? { ...item, enabled: !item.enabled } : item))
                          )
                        }
                        className="accent-indigo-500"
                      />
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: KIND_COLORS[b.kind] }} />
                      <div className="min-w-0">
                        <div className="truncate font-medium text-[var(--text-primary)]">{b.label}</div>
                        {b.detectedText && (
                          <div className="truncate text-[10px] text-[var(--text-muted)]">{b.detectedText}</div>
                        )}
                      </div>
                    </label>
                    <button
                      type="button"
                      onClick={() => setBoxes((prev) => prev.filter((item) => item.id !== b.id))}
                      className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
                      aria-label={`Remove ${b.label}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
