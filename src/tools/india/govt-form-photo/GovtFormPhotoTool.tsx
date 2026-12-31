import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderArchive,
  XCircle,
} from 'lucide-react';
import {
  ActionButton,
  adaptiveThreshold,
  compressImageToTargetKB,
  createZip,
  DisposableRegistry,
  downloadBlob,
  DropZone,
  fileToImageData,
  generatePortraitCanvas,
  SectionCard,
  SliderField,
  Tabs,
  ToolShell,
  useToast,
} from '../../../core';

interface ExamPreset {
  id: string;
  label: string;
  photoW: number;
  photoH: number;
  photoMinKB: number;
  photoMaxKB: number;
  sigW: number;
  sigH: number;
  sigMinKB: number;
  sigMaxKB: number;
  defaultStrip: boolean;
}

const EXAM_PRESETS: ExamPreset[] = [
  { id: 'ssc', label: 'SSC CGL / CHSL', photoW: 413, photoH: 531, photoMinKB: 20, photoMaxKB: 50, sigW: 472, sigH: 236, sigMinKB: 10, sigMaxKB: 20, defaultStrip: true },
  { id: 'upsc', label: 'UPSC CSE / NDA', photoW: 550, photoH: 550, photoMinKB: 20, photoMaxKB: 300, sigW: 550, sigH: 550, sigMinKB: 20, sigMaxKB: 300, defaultStrip: true },
  { id: 'ibps', label: 'IBPS Bank PO', photoW: 200, photoH: 230, photoMinKB: 20, photoMaxKB: 50, sigW: 140, sigH: 60, sigMinKB: 10, sigMaxKB: 20, defaultStrip: false },
  { id: 'neet', label: 'NEET UG / JEE', photoW: 413, photoH: 531, photoMinKB: 10, photoMaxKB: 200, sigW: 350, sigH: 150, sigMinKB: 4, sigMaxKB: 30, defaultStrip: true },
  { id: 'passport', label: 'Passport / PAN', photoW: 413, photoH: 531, photoMinKB: 20, photoMaxKB: 100, sigW: 400, sigH: 200, sigMinKB: 10, sigMaxKB: 50, defaultStrip: false },
  { id: 'rrb', label: 'Railway RRB', photoW: 320, photoH: 400, photoMinKB: 30, photoMaxKB: 70, sigW: 320, sigH: 120, sigMinKB: 30, sigMaxKB: 70, defaultStrip: false },
];

type BgOption = 'original' | '#ffffff' | '#dbeafe' | '#e2e8f0';

function generateDemoSignatureCanvas(): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 480;
  c.height = 180;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#e8e4da';
  ctx.fillRect(0, 0, c.width, c.height);
  // Subtle paper shadow gradient
  const g = ctx.createLinearGradient(0, 0, c.width, c.height);
  g.addColorStop(0, 'rgba(0,0,0,0.06)');
  g.addColorStop(1, 'rgba(255,255,255,0.08)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = '#1e3a8a';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(45, 118);
  ctx.bezierCurveTo(60, 40, 108, 42, 104, 118);
  ctx.bezierCurveTo(100, 92, 140, 82, 152, 106);
  ctx.bezierCurveTo(165, 128, 185, 62, 205, 108);
  ctx.bezierCurveTo(222, 126, 250, 74, 285, 92);
  ctx.bezierCurveTo(320, 110, 355, 65, 425, 86);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(78, 134);
  ctx.quadraticCurveTo(220, 124, 385, 132);
  ctx.stroke();
  return c;
}

/**
 * Flood-fills border-connected background pixels matching average corner color within tolerance.
 */
function replaceBackgroundColor(canvas: HTMLCanvasElement, hex: string, tolerance: number): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = canvas.width;
  out.height = canvas.height;
  const ctx = out.getContext('2d')!;
  ctx.drawImage(canvas, 0, 0);
  const img = ctx.getImageData(0, 0, out.width, out.height);
  const { width: w, height: h, data } = img;

  const tr = parseInt(hex.slice(1, 3), 16);
  const tg = parseInt(hex.slice(3, 5), 16);
  const tb = parseInt(hex.slice(5, 7), 16);

  // Seed average from top corners & top edge
  let sr = 0, sg = 0, sb = 0, cnt = 0;
  for (let x = 0; x < w; x += Math.max(1, Math.floor(w / 24))) {
    const i = x * 4;
    sr += data[i]; sg += data[i + 1]; sb += data[i + 2]; cnt++;
  }
  sr /= cnt; sg /= cnt; sb /= cnt;

  const visited = new Uint8Array(w * h);
  const stack: number[] = [];
  const tolSq = tolerance * tolerance * 3;

  const pushIfMatch = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const idx = y * w + x;
    if (visited[idx]) return;
    const i = idx * 4;
    const dr = data[i] - sr;
    const dg = data[i + 1] - sg;
    const db = data[i + 2] - sb;
    if (dr * dr + dg * dg + db * db <= tolSq) {
      visited[idx] = 1;
      stack.push(idx);
    }
  };

  for (let x = 0; x < w; x++) {
    pushIfMatch(x, 0);
    pushIfMatch(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    pushIfMatch(0, y);
    pushIfMatch(w - 1, y);
  }

  while (stack.length > 0) {
    const idx = stack.pop()!;
    const i = idx * 4;
    data[i] = tr;
    data[i + 1] = tg;
    data[i + 2] = tb;
    data[i + 3] = 255;
    const x = idx % w;
    const y = Math.floor(idx / w);
    pushIfMatch(x + 1, y);
    pushIfMatch(x - 1, y);
    pushIfMatch(x, y + 1);
    pushIfMatch(x, y - 1);
  }

  ctx.putImageData(img, 0, 0);
  return out;
}

export default function GovtFormPhotoTool() {
  const { toast } = useToast();
  const registryRef = useRef(new DisposableRegistry());
  const photoPreviewRef = useRef<HTMLCanvasElement | null>(null);
  const sigPreviewRef = useRef<HTMLCanvasElement | null>(null);

  const [tab, setTab] = useState<'photo' | 'signature'>('photo');
  const [presetId, setPresetId] = useState('ssc');
  const preset = useMemo(() => EXAM_PRESETS.find((p) => p.id === presetId) ?? EXAM_PRESETS[0], [presetId]);

  const [customW, setCustomW] = useState(preset.photoW);
  const [customH, setCustomH] = useState(preset.photoH);
  const [minKB, setMinKB] = useState(preset.photoMinKB);
  const [maxKB, setMaxKB] = useState(preset.photoMaxKB);

  const [photoSrc, setPhotoSrc] = useState<HTMLCanvasElement | null>(null);
  const [sigSrc, setSigSrc] = useState<HTMLCanvasElement | null>(null);

  const [zoom, setZoom] = useState(1.0);
  const [panX, setPanX] = useState(0);
  const [panY, setPanY] = useState(0);
  const [bgSwap, setBgSwap] = useState<BgOption>('#ffffff');
  const [bgTolerance, setBgTolerance] = useState(38);
  const [showGuides, setShowGuides] = useState(true);
  const [addStrip, setAddStrip] = useState(true);
  const [candidateName, setCandidateName] = useState('AARAV SHARMA');
  const [photoDate, setPhotoDate] = useState(new Date().toISOString().slice(0, 10));

  const [sigEnhance, setSigEnhance] = useState(true);
  const [sigBias, setSigBias] = useState(14);
  const [photoOut, setPhotoOut] = useState<{ blob: Blob; kb: number; w: number; h: number } | null>(null);
  const [sigOut, setSigOut] = useState<{ blob: Blob; kb: number; w: number; h: number } | null>(null);

  useEffect(() => {
    const reg = registryRef.current;
    return () => reg.disposeAll();
  }, []);

  const applyPreset = (p: ExamPreset) => {
    setPresetId(p.id);
    setAddStrip(p.defaultStrip);
    if (tab === 'photo') {
      setCustomW(p.photoW);
      setCustomH(p.photoH);
      setMinKB(p.photoMinKB);
      setMaxKB(p.photoMaxKB);
    } else {
      setCustomW(p.sigW);
      setCustomH(p.sigH);
      setMinKB(p.sigMinKB);
      setMaxKB(p.sigMaxKB);
    }
  };

  useEffect(() => {
    if (tab === 'photo') {
      setCustomW(preset.photoW);
      setCustomH(preset.photoH);
      setMinKB(preset.photoMinKB);
      setMaxKB(preset.photoMaxKB);
    } else {
      setCustomW(preset.sigW);
      setCustomH(preset.sigH);
      setMinKB(preset.sigMinKB);
      setMaxKB(preset.sigMaxKB);
    }
  }, [tab, preset]);

  const buildPhotoCanvas = useCallback(
    (withGuides: boolean): HTMLCanvasElement | null => {
      if (!photoSrc) return null;
      const w = Math.max(80, Math.round(tab === 'photo' ? customW : preset.photoW));
      const h = Math.max(80, Math.round(tab === 'photo' ? customH : preset.photoH));
      const processed = bgSwap === 'original' ? photoSrc : replaceBackgroundColor(photoSrc, bgSwap, bgTolerance);

      const out = document.createElement('canvas');
      out.width = w;
      out.height = h;
      const ctx = out.getContext('2d')!;
      ctx.fillStyle = bgSwap === 'original' ? '#ffffff' : bgSwap;
      ctx.fillRect(0, 0, w, h);

      const stripH = addStrip ? Math.round(h * 0.14) : 0;
      const drawH = h - stripH;
      const baseScale = Math.max(w / processed.width, drawH / processed.height) * zoom;
      const sw = processed.width * baseScale;
      const sh = processed.height * baseScale;
      const dx = (w - sw) / 2 + (panX / 100) * w;
      const dy = (drawH - sh) / 2 + (panY / 100) * drawH;
      ctx.drawImage(processed, dx, dy, sw, sh);

      if (addStrip) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, drawH, w, stripH);
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(0, drawH);
        ctx.lineTo(w, drawH);
        ctx.stroke();
        ctx.fillStyle = '#000000';
        ctx.textAlign = 'center';
        ctx.font = `bold ${Math.max(10, Math.round(stripH * 0.3))}px Inter, system-ui, sans-serif`;
        ctx.fillText(candidateName.trim().toUpperCase() || 'CANDIDATE NAME', w / 2, drawH + stripH * 0.42);
        const formattedDate = photoDate.split('-').reverse().join('-');
        ctx.font = `${Math.max(9, Math.round(stripH * 0.26))}px Inter, system-ui, sans-serif`;
        ctx.fillText(`DOP: ${formattedDate}`, w / 2, drawH + stripH * 0.8);
      }

      if (withGuides) {
        ctx.save();
        ctx.strokeStyle = 'rgba(99, 102, 241, 0.75)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.ellipse(w / 2, drawH * 0.44, w * 0.28, drawH * 0.31, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(w / 2, 0);
        ctx.lineTo(w / 2, drawH);
        ctx.stroke();
        ctx.restore();
      }
      return out;
    },
    [addStrip, bgSwap, bgTolerance, candidateName, customH, customW, panX, panY, photoDate, photoSrc, preset.photoH, preset.photoW, tab, zoom]
  );

  const buildSignatureCanvas = useCallback((): HTMLCanvasElement | null => {
    if (!sigSrc) return null;
    const w = Math.max(80, Math.round(tab === 'signature' ? customW : preset.sigW));
    const h = Math.max(40, Math.round(tab === 'signature' ? customH : preset.sigH));
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    const scale = Math.min((w * 0.92) / sigSrc.width, (h * 0.88) / sigSrc.height);
    const dw = sigSrc.width * scale;
    const dh = sigSrc.height * scale;
    ctx.drawImage(sigSrc, (w - dw) / 2, (h - dh) / 2, dw, dh);

    if (sigEnhance) {
      const img = ctx.getImageData(0, 0, w, h);
      const clean = adaptiveThreshold(img, 10, sigBias);
      ctx.putImageData(clean, 0, 0);
    }
    return out;
  }, [customH, customW, preset.sigH, preset.sigW, sigBias, sigEnhance, sigSrc, tab]);

  useEffect(() => {
    const clean = buildPhotoCanvas(false);
    const preview = buildPhotoCanvas(showGuides);
    if (preview && photoPreviewRef.current) {
      photoPreviewRef.current.width = preview.width;
      photoPreviewRef.current.height = preview.height;
      photoPreviewRef.current.getContext('2d')!.drawImage(preview, 0, 0);
    }
    if (!clean) return;
    let cancelled = false;
    const capKB = tab === 'photo' ? maxKB : preset.photoMaxKB;
    const target = Math.max(6, Math.round(capKB * 0.92));
    void compressImageToTargetKB(clean, target, 'image/jpeg').then((res) => {
      if (!cancelled) {
        setPhotoOut({ blob: res.blob, kb: res.achievedKB, w: res.width, h: res.height });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [buildPhotoCanvas, maxKB, preset.photoMaxKB, showGuides, tab]);

  useEffect(() => {
    const sigCanvas = buildSignatureCanvas();
    if (sigCanvas && sigPreviewRef.current) {
      sigPreviewRef.current.width = sigCanvas.width;
      sigPreviewRef.current.height = sigCanvas.height;
      sigPreviewRef.current.getContext('2d')!.drawImage(sigCanvas, 0, 0);
    }
    if (!sigCanvas) return;
    let cancelled = false;
    const capKB = tab === 'signature' ? maxKB : preset.sigMaxKB;
    const target = Math.max(5, Math.round(capKB * 0.9));
    void compressImageToTargetKB(sigCanvas, target, 'image/jpeg').then((res) => {
      if (!cancelled) {
        setSigOut({ blob: res.blob, kb: res.achievedKB, w: res.width, h: res.height });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [buildSignatureCanvas, maxKB, preset.sigMaxKB, tab]);

  const handleLoadDemo = () => {
    setPhotoSrc(generatePortraitCanvas(480, 600));
    setSigSrc(generateDemoSignatureCanvas());
    toast('Loaded demo portrait + signature', { kind: 'success' });
  };

  const handlePhotoFiles = async (files: File[]) => {
    if (!files[0]) return;
    const { canvas } = await fileToImageData(files[0], 1400);
    setPhotoSrc(canvas);
    toast('Photo loaded', { kind: 'success' });
  };

  const handleSigFiles = async (files: File[]) => {
    if (!files[0]) return;
    const { canvas } = await fileToImageData(files[0], 1200);
    setSigSrc(canvas);
    toast('Signature loaded', { kind: 'success' });
  };

  const handleDownloadZip = async () => {
    const entries: { name: string; content: Blob }[] = [];
    if (photoOut) entries.push({ name: `${preset.id}-photo.jpg`, content: photoOut.blob });
    if (sigOut) entries.push({ name: `${preset.id}-signature.jpg`, content: sigOut.blob });
    if (entries.length === 0) return;
    const zip = await createZip(entries);
    downloadBlob(zip, `${preset.id}-govt-form-pack.zip`);
    toast('Downloaded photo + signature ZIP pack', { kind: 'success' });
  };

  const activeOut = tab === 'photo' ? photoOut : sigOut;
  const activeMin = minKB;
  const activeMax = maxKB;
  const sizeOk = activeOut ? activeOut.kb <= activeMax && activeOut.kb >= Math.min(activeMin, activeMax) : false;

  return (
    <ToolShell
      title="Govt Form / Exam Portal Photo & Signature Studio"
      description="Auto-size passport photos and clean ink signatures to exact SSC, UPSC, IBPS, NEET, Passport/PAN, and Railway RRB portal limits using binary-search compression in browser RAM."
      badge="Exact KB Target"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        (photoOut || sigOut) && (
          <ActionButton size="sm" icon={<FolderArchive className="h-3.5 w-3.5" />} onClick={handleDownloadZip}>
            Download ZIP
          </ActionButton>
        )
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          tabs={[
            { id: 'photo', label: 'Passport Photo', badge: photoOut ? `${photoOut.kb} KB` : undefined },
            { id: 'signature', label: 'Signature Enhancer', badge: sigOut ? `${sigOut.kb} KB` : undefined },
          ]}
          active={tab}
          onChange={setTab}
        />
        <div className="flex flex-wrap gap-1.5">
          {EXAM_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p)}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                presetId === p.id
                  ? 'border-indigo-500 bg-indigo-500/15 text-indigo-300'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-7">
          <SectionCard
            title={`${preset.label} — ${tab === 'photo' ? 'Photo Preview' : 'Signature Preview'}`}
            subtitle={`Target: ${customW}×${customH} px • ${minKB}–${maxKB} KB JPEG`}
            actions={
              activeOut && (
                <ActionButton
                  size="sm"
                  icon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => downloadBlob(activeOut.blob, `${preset.id}-${tab}.jpg`)}
                >
                  Download {tab === 'photo' ? 'Photo' : 'Signature'}
                </ActionButton>
              )
            }
          >
            {tab === 'photo' ? (
              photoSrc ? (
                <div className="flex flex-col items-center gap-3">
                  <div className="rounded-xl border border-[var(--border-subtle)] bg-slate-950/50 p-4">
                    <canvas ref={photoPreviewRef} className="max-h-[380px] max-w-full rounded shadow" />
                  </div>
                  <DropZone compact accept="image/*" onFiles={handlePhotoFiles} title="Replace photo" subtitle="JPG/PNG/WebP" className="w-full" />
                </div>
              ) : (
                <DropZone accept="image/*" onFiles={handlePhotoFiles} title="Drop passport photo or selfie" subtitle="Face-guide centering + background swap + DOP strip" />
              )
            ) : sigSrc ? (
              <div className="flex flex-col items-center gap-3">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-slate-950/50 p-4">
                  <canvas ref={sigPreviewRef} className="max-h-[260px] max-w-full rounded bg-white shadow" />
                </div>
                <DropZone compact accept="image/*" onFiles={handleSigFiles} title="Replace signature scan" subtitle="Adaptive threshold cleans paper shadows" className="w-full" />
              </div>
            ) : (
              <DropZone accept="image/*" onFiles={handleSigFiles} title="Drop signature photo on white paper" subtitle="Removes shadows & yellow paper tint offline" />
            )}

            {activeOut && (
              <div className="mt-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                    {sizeOk ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                    ) : (
                      <XCircle className="h-4 w-4 text-amber-400" />
                    )}
                    Portal File Size Gauge: {activeOut.kb} KB ({activeOut.w}×{activeOut.h} px)
                  </span>
                  <span className={sizeOk ? 'text-emerald-400 font-semibold' : 'text-amber-400 font-semibold'}>
                    {sizeOk ? 'PASS' : activeOut.kb < activeMin ? 'BELOW MIN' : 'OVER MAX'}
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full transition-all ${sizeOk ? 'bg-emerald-500' : 'bg-amber-500'}`}
                    style={{ width: `${Math.min(100, (activeOut.kb / Math.max(1, activeMax)) * 100)}%` }}
                  />
                </div>
                <div className="mt-1 flex justify-between text-[10px] text-[var(--text-muted)]">
                  <span>0 KB</span>
                  <span>Min {activeMin} KB</span>
                  <span>Max {activeMax} KB</span>
                </div>
              </div>
            )}
          </SectionCard>
        </div>

        <div className="space-y-4 lg:col-span-5">
          <SectionCard title="Custom Dimensions & KB Target">
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-[var(--text-secondary)]">
                Width (px)
                <input
                  type="number"
                  min={80}
                  max={1600}
                  value={customW}
                  onChange={(e) => setCustomW(Math.max(80, Math.min(1600, Number(e.target.value) || 80)))}
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs tabular-nums text-[var(--text-primary)]"
                />
              </label>
              <label className="text-xs text-[var(--text-secondary)]">
                Height (px)
                <input
                  type="number"
                  min={40}
                  max={1600}
                  value={customH}
                  onChange={(e) => setCustomH(Math.max(40, Math.min(1600, Number(e.target.value) || 40)))}
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs tabular-nums text-[var(--text-primary)]"
                />
              </label>
              <label className="text-xs text-[var(--text-secondary)]">
                Min KB
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={minKB}
                  onChange={(e) => setMinKB(Math.max(1, Number(e.target.value) || 1))}
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs tabular-nums text-[var(--text-primary)]"
                />
              </label>
              <label className="text-xs text-[var(--text-secondary)]">
                Max KB
                <input
                  type="number"
                  min={5}
                  max={1000}
                  value={maxKB}
                  onChange={(e) => setMaxKB(Math.max(5, Number(e.target.value) || 5))}
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs tabular-nums text-[var(--text-primary)]"
                />
              </label>
            </div>
          </SectionCard>
          {tab === 'photo' ? (
            <>
              <SectionCard title="Crop, Zoom & Background">
                <div className="space-y-3">
                  <SliderField label="Zoom" value={Math.round(zoom * 100)} min={80} max={220} unit="%" onChange={(v) => setZoom(v / 100)} />
                  <SliderField label="Horizontal Pan" value={panX} min={-40} max={40} unit="%" onChange={setPanX} />
                  <SliderField label="Vertical Pan" value={panY} min={-40} max={40} unit="%" onChange={setPanY} />
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">Background Color Swap</span>
                    <div className="grid grid-cols-4 gap-2">
                      {(
                        [
                          { id: 'original', label: 'Keep', color: 'transparent' },
                          { id: '#ffffff', label: 'White', color: '#ffffff' },
                          { id: '#dbeafe', label: 'Sky', color: '#dbeafe' },
                          { id: '#e2e8f0', label: 'Grey', color: '#e2e8f0' },
                        ] as { id: BgOption; label: string; color: string }[]
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setBgSwap(opt.id)}
                          className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-xs cursor-pointer ${
                            bgSwap === opt.id ? 'border-indigo-500 bg-indigo-500/15 text-indigo-300' : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {opt.id !== 'original' && (
                            <span className="h-3 w-3 rounded-full border border-slate-500" style={{ backgroundColor: opt.color }} />
                          )}
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  {bgSwap !== 'original' && (
                    <SliderField label="Edge Tolerance" value={bgTolerance} min={12} max={85} onChange={setBgTolerance} />
                  )}
                  <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                    <input type="checkbox" checked={showGuides} onChange={(e) => setShowGuides(e.target.checked)} className="accent-indigo-500" />
                    <span>Show face-centering oval guide (not exported)</span>
                  </label>
                </div>
              </SectionCard>

              <SectionCard title="SSC / UPSC Name & Date Strip">
                <div className="space-y-3">
                  <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                    <input type="checkbox" checked={addStrip} onChange={(e) => setAddStrip(e.target.checked)} className="accent-indigo-500" />
                    <span>Add white Name + Date of Photo (DOP) footer strip</span>
                  </label>
                  <input
                    value={candidateName}
                    onChange={(e) => setCandidateName(e.target.value)}
                    placeholder="Candidate Name"
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                  />
                  <input
                    type="date"
                    value={photoDate}
                    onChange={(e) => setPhotoDate(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                  />
                </div>
              </SectionCard>
            </>
          ) : (
            <SectionCard title="Signature Ink Cleanup">
              <div className="space-y-3">
                <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                  <input type="checkbox" checked={sigEnhance} onChange={(e) => setSigEnhance(e.target.checked)} className="accent-indigo-500" />
                  <span>Adaptive threshold (pure white paper + dark crisp ink)</span>
                </label>
                {sigEnhance && (
                  <SliderField label="Threshold Sensitivity" value={sigBias} min={4} max={36} onChange={setSigBias} />
                )}
              </div>
            </SectionCard>
          )}
        </div>
      </div>
    </ToolShell>
  );
}
