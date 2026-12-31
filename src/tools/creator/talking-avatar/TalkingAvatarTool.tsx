import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Download,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  DropZone,
  ProgressBar,
  SectionCard,
  SliderField,
  ToolShell,
  canvasToBlob,
  captureCanvasStreamToVideo,
  decodeAudioFile,
  downloadBlob,
  fileToImage,
  generatePortraitCanvas,
  mixToMono,
  useToast,
} from '../../../core';

interface AnchorPoint {
  x: number; // normalized 0..1 on portrait image
  y: number;
}

interface AvatarAnchors {
  leftEye: AnchorPoint;
  rightEye: AnchorPoint;
  mouth: AnchorPoint;
  chin: AnchorPoint;
}

interface EnergyFrame {
  rms: number;
  low: number; // jaw openness
  high: number; // lip spread / brightness
}

type ExportAspect = '9:16' | '1:1';

const DEFAULT_ANCHORS: AvatarAnchors = {
  leftEye: { x: 0.43, y: 0.39 },
  rightEye: { x: 0.57, y: 0.39 },
  mouth: { x: 0.5, y: 0.48 },
  chin: { x: 0.5, y: 0.59 },
};

function generateDemoKaraokeBuffer(durationSec = 5.0, sampleRate = 44100): AudioBuffer {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const len = Math.floor(durationSec * sampleRate);
  const buf = ctx.createBuffer(1, len, sampleRate);
  const out = buf.getChannelData(0);
  void ctx.close().catch(() => undefined);

  const notes = [261.63, 329.63, 392.0, 440.0, 392.0, 329.63, 349.23, 293.66];
  const segDur = durationSec / notes.length;
  let phase = 0;

  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const idx = Math.min(notes.length - 1, Math.floor(t / segDur));
    const local = (t % segDur) / segDur;
    // Syllable gates for fun clear mouth bounce
    const env = Math.pow(Math.sin(local * Math.PI), 0.55) * (0.6 + 0.4 * Math.sin(t * 14));
    const f = notes[idx] * (1 + 0.025 * Math.sin(t * 28));
    phase += (2 * Math.PI * f) / sampleRate;
    const s =
      Math.sin(phase) * 0.48 +
      Math.sin(phase * 2) * 0.25 +
      Math.sin(phase * 3) * 0.12 +
      Math.sin(phase * 5) * 0.06;
    out[i] = Math.max(-0.9, Math.min(0.9, s * env * 0.5));
  }
  return buf;
}

function analyzeAudioEnvelope(buffer: AudioBuffer, fps = 30): EnergyFrame[] {
  const mono = mixToMono(buffer);
  const sr = buffer.sampleRate;
  const hop = Math.max(128, Math.floor(sr / fps));
  const frames: EnergyFrame[] = [];

  // Simple 1-pole low-pass & high-pass split for real-time jaw vs lip tracking
  const lpAlpha = 0.12;
  let lpState = 0;

  for (let start = 0; start < mono.length; start += hop) {
    const end = Math.min(mono.length, start + hop);
    let rmsSum = 0;
    let lowSum = 0;
    let highSum = 0;
    for (let i = start; i < end; i++) {
      const s = mono[i];
      lpState = lpState + lpAlpha * (s - lpState);
      const hp = s - lpState;
      rmsSum += s * s;
      lowSum += lpState * lpState;
      highSum += hp * hp;
    }
    const n = Math.max(1, end - start);
    frames.push({
      rms: Math.sqrt(rmsSum / n),
      low: Math.sqrt(lowSum / n),
      high: Math.sqrt(highSum / n),
    });
  }

  // Normalize cleanly so any mic volume drives crisp expressive animation
  const peakRms = Math.max(0.05, ...frames.map((f) => f.rms));
  const peakLow = Math.max(0.04, ...frames.map((f) => f.low));
  const peakHigh = Math.max(0.03, ...frames.map((f) => f.high));
  return frames.map((f) => ({
    rms: Math.min(1, f.rms / peakRms),
    low: Math.min(1, f.low / peakLow),
    high: Math.min(1, f.high / peakHigh),
  }));
}

function sampleLocalColor(ctx: CanvasRenderingContext2D, x: number, y: number, fallback: string): string {
  try {
    const d = ctx.getImageData(Math.max(0, Math.round(x)), Math.max(0, Math.round(y)), 1, 1).data;
    return `rgb(${d[0]}, ${d[1]}, ${d[2]})`;
  } catch {
    return fallback;
  }
}

function renderAvatarFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  portrait: HTMLCanvasElement,
  anchors: AvatarAnchors,
  energy: EnergyFrame,
  timeSec: number,
  opts: {
    jawStrength: number;
    mouthWidth: number;
    headBob: number;
    topText: string;
    bottomText: string;
    captionSize: number;
    showGuides: boolean;
  }
) {
  // Backdrop gradient
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#0f172a');
  grad.addColorStop(0.5, '#1e1b4b');
  grad.addColorStop(1, '#0c4a6e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle stage pulse behind avatar
  const glow = ctx.createRadialGradient(w / 2, h * 0.48, 20, w / 2, h * 0.48, w * (0.48 + energy.rms * 0.14));
  glow.addColorStop(0, `rgba(129,140,248,${0.18 + energy.rms * 0.25})`);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // Fit portrait inside canvas
  const scale = Math.min((w * 0.92) / portrait.width, (h * 0.78) / portrait.height);
  const drawW = portrait.width * scale;
  const drawH = portrait.height * scale;
  const ox = (w - drawW) / 2;
  const oy = (h - drawH) / 2;

  const mouthY = anchors.mouth.y * drawH;
  const mouthX = anchors.mouth.x * drawW;
  const chinY = Math.max(mouthY + 18, anchors.chin.y * drawH);
  const jawOpenPx = Math.min(drawH * 0.085, energy.low * opts.jawStrength * 28);
  const bobY = Math.sin(timeSec * 5.2) * energy.rms * opts.headBob * 10;
  const tilt = Math.sin(timeSec * 3.1) * energy.rms * opts.headBob * 0.035;

  // Periodic natural eye blink
  const blinkCycle = timeSec % 3.8;
  const blinkAmt = blinkCycle > 3.55 ? Math.sin(((blinkCycle - 3.55) / 0.25) * Math.PI) : 0;

  ctx.save();
  ctx.translate(w / 2, h / 2 + bobY);
  ctx.rotate(tilt);
  ctx.translate(-w / 2, -h / 2);

  // 1. Draw upper portion above mouth line
  const srcMouthY = anchors.mouth.y * portrait.height;
  const srcChinY = Math.max(srcMouthY + 10, anchors.chin.y * portrait.height);
  const jawHeight = chinY - mouthY;

  ctx.drawImage(portrait, 0, 0, portrait.width, srcMouthY, ox, oy, drawW, mouthY);

  // 2. Draw interior oral cavity revealed as jaw drops
  if (jawOpenPx > 1.5) {
    const mW = drawW * opts.mouthWidth * (0.9 + energy.high * 0.22);
    ctx.fillStyle = '#2d0f14';
    ctx.beginPath();
    ctx.ellipse(ox + mouthX, oy + mouthY + jawOpenPx * 0.5, mW / 2, jawOpenPx * 0.62, 0, 0, Math.PI * 2);
    ctx.fill();

    // Upper teeth hint
    if (jawOpenPx > 5) {
      ctx.fillStyle = 'rgba(248,250,252,0.88)';
      ctx.beginPath();
      ctx.ellipse(ox + mouthX, oy + mouthY + jawOpenPx * 0.18, mW * 0.36, Math.min(6, jawOpenPx * 0.18), 0, 0, Math.PI);
      ctx.fill();
    }
    // Tongue hint
    if (jawOpenPx > 8) {
      ctx.fillStyle = '#d46373';
      ctx.beginPath();
      ctx.ellipse(ox + mouthX, oy + mouthY + jawOpenPx * 0.85, mW * 0.28, jawOpenPx * 0.22, 0, Math.PI, Math.PI * 2);
      ctx.fill();
    }
  }

  // 3. Draw jaw-dropped strip mesh below mouth down to chin
  const strips = 10;
  for (let s = 0; s < strips; s++) {
    const t0 = s / strips;
    const t1 = (s + 1) / strips;
    const sy = srcMouthY + t0 * (srcChinY - srcMouthY);
    const sh = Math.max(1, (t1 - t0) * (srcChinY - srcMouthY));
    const drop = jawOpenPx * Math.cos(t0 * Math.PI * 0.48);
    const dy = oy + mouthY + t0 * jawHeight + drop;
    const dh = Math.max(1, (t1 - t0) * jawHeight + 1.5);
    ctx.drawImage(portrait, 0, sy, portrait.width, sh, ox, dy, drawW, dh);
  }

  // 4. Draw remainder below chin
  const remSrcH = Math.max(1, portrait.height - srcChinY);
  const remDrawH = Math.max(1, drawH - chinY);
  ctx.drawImage(portrait, 0, srcChinY, portrait.width, remSrcH, ox, oy + chinY + jawOpenPx * 0.18, drawW, remDrawH);

  // 5. Natural eye blinks + eyebrow bounce
  const pCtx = portrait.getContext('2d');
  const eyes = [anchors.leftEye, anchors.rightEye];
  eyes.forEach((eye) => {
    const ex = ox + eye.x * drawW;
    const ey = oy + eye.y * drawH;
    const skin = pCtx
      ? sampleLocalColor(pCtx, eye.x * portrait.width, (eye.y - 0.045) * portrait.height, '#e0b08f')
      : '#e0b08f';
    if (blinkAmt > 0.08) {
      ctx.fillStyle = skin;
      ctx.beginPath();
      ctx.ellipse(ex, ey, drawW * 0.048, drawH * 0.022 * blinkAmt, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#1f2937';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ex - drawW * 0.042, ey + 1);
      ctx.lineTo(ex + drawW * 0.042, ey + 1);
      ctx.stroke();
    }

    // Subtle eyebrow lift arc on vocal energy peaks
    const browLift = energy.rms * 6;
    ctx.strokeStyle = 'rgba(31,41,55,0.68)';
    ctx.lineWidth = Math.max(2, drawW * 0.01);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - drawW * 0.04, ey - drawH * 0.045 - browLift);
    ctx.quadraticCurveTo(ex, ey - drawH * 0.062 - browLift, ex + drawW * 0.04, ey - drawH * 0.045 - browLift);
    ctx.stroke();
  });

  // Draggable anchor guides
  if (opts.showGuides) {
    const points: { label: string; pt: AnchorPoint; color: string }[] = [
      { label: 'L Eye', pt: anchors.leftEye, color: '#38bdf8' },
      { label: 'R Eye', pt: anchors.rightEye, color: '#38bdf8' },
      { label: 'Mouth', pt: anchors.mouth, color: '#f43f5e' },
      { label: 'Chin', pt: anchors.chin, color: '#facc15' },
    ];
    points.forEach(({ label, pt, color }) => {
      const px = ox + pt.x * drawW;
      const py = oy + pt.y * drawH;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(px, py, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = 'rgba(0,0,0,0.75)';
      ctx.fillRect(px + 11, py - 9, 44, 17);
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 10px Inter, system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, px + 14, py);
    });
  }

  ctx.restore();

  // Meme / Karaoke Top & Bottom Text
  const drawMemeText = (txt: string, y: number) => {
    const clean = txt.trim().toUpperCase();
    if (!clean) return;
    const fpx = Math.round(opts.captionSize * (w / 540));
    ctx.font = `900 ${fpx}px Impact, Inter, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = Math.max(4, Math.round(fpx * 0.16));
    ctx.strokeStyle = '#000000';
    ctx.strokeText(clean, w / 2, y, w * 0.9);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(clean, w / 2, y, w * 0.9);
  };

  drawMemeText(opts.topText, h * 0.08);
  drawMemeText(opts.bottomText, h * 0.92);
}

export default function TalkingAvatarTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const portraitCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const srcNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number>(0);
  const playStartPerfRef = useRef<number>(0);
  const draggingRef = useRef<keyof AvatarAnchors | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  const [hasPortrait, setHasPortrait] = useState(false);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [envelope, setEnvelope] = useState<EnergyFrame[]>([]);
  const [anchors, setAnchors] = useState<AvatarAnchors>(DEFAULT_ANCHORS);
  const [showGuides, setShowGuides] = useState(true);

  const [aspect, setAspect] = useState<ExportAspect>('9:16');
  const [jawStrength, setJawStrength] = useState(1.1);
  const [mouthWidth, setMouthWidth] = useState(0.16);
  const [headBob, setHeadBob] = useState(1.0);
  const [topText, setTopText] = useState('WHEN YOUR AI RUNS');
  const [bottomText, setBottomText] = useState('100% LOCALLY IN RAM');
  const [captionSize, setCaptionSize] = useState(34);

  const [isRecording, setIsRecording] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);

  const dims = aspect === '9:16' ? { w: 540, h: 960 } : { w: 640, h: 640 };

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    return () => {
      cancelAnimationFrame(rafRef.current);
      exportAbortRef.current?.abort();
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      try {
        srcNodeRef.current?.stop();
      } catch {
        /* ignore */
      }
      registryRef.current?.disposeAll();
    };
  }, []);

  const getEnergyAt = useCallback(
    (t: number): EnergyFrame => {
      if (envelope.length === 0) {
        return { rms: 0.35 * Math.abs(Math.sin(t * 4)), low: 0.35 * Math.abs(Math.sin(t * 4)), high: 0.2 };
      }
      const idx = Math.min(envelope.length - 1, Math.max(0, Math.floor(t * 30)));
      return envelope[idx];
    },
    [envelope]
  );

  useEffect(() => {
    const c = canvasRef.current;
    const p = portraitCanvasRef.current;
    if (!c || !p) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    renderAvatarFrame(ctx, c.width, c.height, p, anchors, getEnergyAt(currentTime), currentTime, {
      jawStrength,
      mouthWidth,
      headBob,
      topText,
      bottomText,
      captionSize,
      showGuides: showGuides && !isExporting,
    });
  }, [anchors, bottomText, captionSize, currentTime, dims.h, dims.w, getEnergyAt, hasPortrait, headBob, isExporting, jawStrength, mouthWidth, showGuides, topText]);

  const handleLoadDemo = () => {
    portraitCanvasRef.current = generatePortraitCanvas(480, 600);
    setHasPortrait(true);
    setAnchors(DEFAULT_ANCHORS);
    const buf = generateDemoKaraokeBuffer(5.0, 44100);
    setAudioBuffer(buf);
    setEnvelope(analyzeAudioEnvelope(buf, 30));
    setCurrentTime(0.6);
    toast('Demo avatar & 5s karaoke track loaded', {
      description: 'Drag the anchor dots to calibrate eyes, mouth, and chin, or press Play!',
      kind: 'success',
    });
  };

  const handleImageFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const img = await fileToImage(file);
      const scale = Math.min(1, 720 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(64, Math.round(img.naturalWidth * scale));
      c.height = Math.max(64, Math.round(img.naturalHeight * scale));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      portraitCanvasRef.current = c;
      setHasPortrait(true);
      if (!audioBuffer) {
        const buf = generateDemoKaraokeBuffer(5.0, 44100);
        setAudioBuffer(buf);
        setEnvelope(analyzeAudioEnvelope(buf, 30));
      }
      toast('Photo loaded', { description: 'Drag Mouth, Chin, and Eye anchors onto the face.', kind: 'info' });
    } catch {
      toast('Could not decode image', { kind: 'error' });
    }
  };

  const handleAudioFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const buf = await decodeAudioFile(file);
      setAudioBuffer(buf);
      setEnvelope(analyzeAudioEnvelope(buf, 30));
      setCurrentTime(0);
      toast('Audio analyzed', { description: `${buf.duration.toFixed(1)}s envelope ready.`, kind: 'success' });
    } catch {
      toast('Could not decode audio file', { kind: 'error' });
    }
  };

  const recordMic5s = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      toast('Microphone API unavailable', { kind: 'warning' });
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;
      const chunks: BlobPart[] = [];
      const rec = new MediaRecorder(stream);
      recorderRef.current = rec;
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
        setIsRecording(false);
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        try {
          const buf = await decodeAudioFile(blob);
          setAudioBuffer(buf);
          setEnvelope(analyzeAudioEnvelope(buf, 30));
          toast('Mic clip ready!', { description: `${buf.duration.toFixed(1)}s recorded locally.`, kind: 'success' });
        } catch {
          toast('Could not decode recording', { kind: 'error' });
        }
      };
      rec.start();
      setIsRecording(true);
      window.setTimeout(() => {
        if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
      }, 5000);
    } catch {
      toast('Microphone permission denied', { kind: 'warning' });
    }
  };

  const stopPlayback = () => {
    cancelAnimationFrame(rafRef.current);
    try {
      srcNodeRef.current?.stop();
    } catch {
      /* ignore */
    }
    srcNodeRef.current = null;
    setIsPlaying(false);
  };

  const togglePlay = () => {
    if (!audioBuffer) return;
    if (isPlaying) {
      stopPlayback();
      return;
    }
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!playbackCtxRef.current || playbackCtxRef.current.state === 'closed') {
      playbackCtxRef.current = registryRef.current!.trackAudioContext(new Ctx());
    }
    const ctx = playbackCtxRef.current;
    void ctx.resume();
    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(ctx.destination);
    srcNodeRef.current = src;
    playStartPerfRef.current = performance.now();
    setIsPlaying(true);
    src.start(0);

    const tick = () => {
      const elapsed = (performance.now() - playStartPerfRef.current) / 1000;
      if (elapsed >= audioBuffer.duration) {
        setCurrentTime(0);
        stopPlayback();
        return;
      }
      setCurrentTime(elapsed);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  // Drag anchors directly on canvas
  const pointerToPortraitNorm = (e: React.PointerEvent<HTMLCanvasElement>): AnchorPoint | null => {
    const c = canvasRef.current;
    const p = portraitCanvasRef.current;
    if (!c || !p) return null;
    const rect = c.getBoundingClientRect();
    const cx = ((e.clientX - rect.left) / rect.width) * c.width;
    const cy = ((e.clientY - rect.top) / rect.height) * c.height;
    const scale = Math.min((c.width * 0.92) / p.width, (c.height * 0.78) / p.height);
    const drawW = p.width * scale;
    const drawH = p.height * scale;
    const ox = (c.width - drawW) / 2;
    const oy = (c.height - drawH) / 2;
    return {
      x: Math.max(0.05, Math.min(0.95, (cx - ox) / drawW)),
      y: Math.max(0.05, Math.min(0.95, (cy - oy) / drawH)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!showGuides) return;
    const pt = pointerToPortraitNorm(e);
    if (!pt) return;
    let nearest: keyof AvatarAnchors | null = null;
    let bestD = 0.085;
    (Object.keys(anchors) as (keyof AvatarAnchors)[]).forEach((k) => {
      const d = Math.hypot(anchors[k].x - pt.x, anchors[k].y - pt.y);
      if (d < bestD) {
        bestD = d;
        nearest = k;
      }
    });
    if (nearest) {
      draggingRef.current = nearest;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current) return;
    const pt = pointerToPortraitNorm(e);
    if (!pt) return;
    const key = draggingRef.current;
    setAnchors((prev) => ({ ...prev, [key]: pt }));
  };

  const handlePointerUp = () => {
    draggingRef.current = null;
  };

  const handleExportVideo = async () => {
    if (!canvasRef.current || !portraitCanvasRef.current || !audioBuffer) return;
    stopPlayback();
    setIsExporting(true);
    setExportProgress(0);
    const ac = new AbortController();
    exportAbortRef.current = ac;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d')!;
    const p = portraitCanvasRef.current;
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const muxCtx = registryRef.current!.trackAudioContext(new Ctx());
    const dest = muxCtx.createMediaStreamDestination();
    const src = muxCtx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(dest);

    try {
      await muxCtx.resume();
      src.start(0);
      const res = await captureCanvasStreamToVideo(canvas, audioBuffer.duration * 1000, {
        fps: 30,
        audioStream: dest.stream,
        signal: ac.signal,
        onFrame: (elapsedMs) => {
          const t = Math.min(audioBuffer.duration, elapsedMs / 1000);
          renderAvatarFrame(ctx, canvas.width, canvas.height, p, anchors, getEnergyAt(t), t, {
            jawStrength,
            mouthWidth,
            headBob,
            topText,
            bottomText,
            captionSize,
            showGuides: false,
          });
        },
        onProgress: (prog) => setExportProgress(prog),
      });
      downloadBlob(res.blob, `talking-avatar-${aspect.replace(':', 'x')}.${res.extension}`);
      toast('Talking avatar exported!', {
        description: `${res.extension.toUpperCase()} (${(res.blob.size / (1024 * 1024)).toFixed(2)} MB) with synced audio.`,
        kind: 'success',
      });
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        toast('Export failed', { description: err instanceof Error ? err.message : 'Error', kind: 'error' });
      }
    } finally {
      try {
        src.stop();
      } catch {
        /* ignore */
      }
      void muxCtx.close().catch(() => undefined);
      setIsExporting(false);
    }
  };

  const exportSnapshotPng = async () => {
    if (!canvasRef.current || !portraitCanvasRef.current) return;
    const ctx = canvasRef.current.getContext('2d')!;
    renderAvatarFrame(ctx, canvasRef.current.width, canvasRef.current.height, portraitCanvasRef.current, anchors, { rms: 0.9, low: 0.95, high: 0.7 }, currentTime, {
      jawStrength,
      mouthWidth,
      headBob,
      topText,
      bottomText,
      captionSize,
      showGuides: false,
    });
    const blob = await canvasToBlob(canvasRef.current, 'image/png', 0.95);
    downloadBlob(blob, 'talking-avatar-meme.png');
  };

  return (
    <ToolShell
      title="Instant Talking-Avatar Karaoke & Meme Maker"
      description="Animate any selfie or pet photo with real-time formant-driven jaw drop, eye blinking, head bob, meme captions, and vertical 9:16 video export."
      badge="Creator #06"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Avatar"
      actions={
        isRecording ? (
          <ActionButton variant="danger" size="sm" onClick={() => recorderRef.current?.stop()} icon={<Square className="h-3.5 w-3.5" />}>
            Stop Mic
          </ActionButton>
        ) : (
          <ActionButton variant="secondary" size="sm" onClick={() => void recordMic5s()} icon={<Mic className="h-3.5 w-3.5" />}>
            Record 5s Voice
          </ActionButton>
        )
      }
    >
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-6 space-y-4">
          <SectionCard
            title="Avatar Stage"
            subtitle={hasPortrait ? 'Drag L Eye, R Eye, Mouth & Chin dots directly on the photo' : 'Upload a selfie/pet photo or load the demo avatar'}
            actions={
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showGuides}
                    onChange={(e) => setShowGuides(e.target.checked)}
                    className="accent-indigo-500"
                  />
                  Guides
                </label>
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => setAnchors(DEFAULT_ANCHORS)}
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                >
                  Reset
                </ActionButton>
              </div>
            }
          >
            {!hasPortrait ? (
              <DropZone
                accept="image/*"
                onFiles={(f) => void handleImageFiles(f)}
                title="Drop a selfie, portrait, or pet photo"
                subtitle="Or click Load Demo Avatar above for instant calibration & preview"
              />
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-black/50 p-2">
                  <canvas
                    ref={canvasRef}
                    width={dims.w}
                    height={dims.h}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                    className="max-h-[480px] max-w-full cursor-crosshair touch-none rounded-lg shadow-lg"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <ActionButton
                    variant="secondary"
                    className="flex-1"
                    disabled={!audioBuffer}
                    onClick={togglePlay}
                    icon={isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                  >
                    {isPlaying ? 'Stop' : 'Play Lip-Sync'}
                  </ActionButton>
                  {(['9:16', '1:1'] as ExportAspect[]).map((a) => (
                    <button
                      key={a}
                      type="button"
                      onClick={() => setAspect(a)}
                      className={`rounded-lg border px-2.5 py-2 text-xs font-medium cursor-pointer ${
                        aspect === a
                          ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                          : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {a}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </SectionCard>
        </div>

        <div className="lg:col-span-6 space-y-4">
          <SectionCard title="1. Media Inputs" subtitle="Replace avatar photo or upload your own audio track">
            <div className="grid gap-3 sm:grid-cols-2">
              <DropZone
                accept="image/*"
                onFiles={(f) => void handleImageFiles(f)}
                title="Swap Photo"
                subtitle="PNG / JPG / WebP"
                compact
              />
              <DropZone
                accept="audio/*,.wav,.mp3,.ogg,.m4a"
                onFiles={(f) => void handleAudioFiles(f)}
                title="Upload Audio"
                subtitle={audioBuffer ? `${audioBuffer.duration.toFixed(1)}s loaded` : 'MP3 / WAV / OGG'}
                compact
              />
            </div>
          </SectionCard>

          <SectionCard title="2. Animation & Meme Captions" subtitle="Tune jaw-drop mesh warp & expressive head motion">
            <div className="space-y-3">
              <SliderField label="Jaw-Drop Strength" value={jawStrength} min={0.4} max={2.0} step={0.1} unit="×" onChange={setJawStrength} />
              <SliderField label="Mouth Width" value={Math.round(mouthWidth * 100)} min={8} max={32} unit="%" onChange={(v) => setMouthWidth(v / 100)} />
              <SliderField label="Head Bob & Tilt" value={headBob} min={0} max={2.0} step={0.1} unit="×" onChange={setHeadBob} />
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={topText}
                  onChange={(e) => setTopText(e.target.value)}
                  placeholder="Top meme text…"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                />
                <input
                  type="text"
                  value={bottomText}
                  onChange={(e) => setBottomText(e.target.value)}
                  placeholder="Bottom meme text…"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                />
              </div>
              <SliderField label="Caption Font Size" value={captionSize} min={20} max={54} unit="px" onChange={setCaptionSize} />
            </div>
          </SectionCard>

          <SectionCard title="3. Export" subtitle="Export vertical 9:16 video with synced audio or a peak-frame PNG meme">
            {isExporting && (
              <div className="mb-3 space-y-2">
                <ProgressBar value={exportProgress} label="Rendering talking avatar video…" />
                <ActionButton
                  variant="danger"
                  size="sm"
                  onClick={() => exportAbortRef.current?.abort()}
                  icon={<Square className="h-3.5 w-3.5" />}
                >
                  Cancel
                </ActionButton>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <ActionButton
                className="flex-1"
                disabled={!hasPortrait || !audioBuffer || isExporting}
                loading={isExporting}
                onClick={() => void handleExportVideo()}
                icon={<Download className="h-4 w-4" />}
              >
                Export Video ({aspect})
              </ActionButton>
              <ActionButton
                variant="secondary"
                disabled={!hasPortrait}
                onClick={() => void exportSnapshotPng()}
                icon={<Camera className="h-4 w-4" />}
              >
                Meme PNG
              </ActionButton>
            </div>
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
