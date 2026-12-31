import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Film,
  Mic,
  Play,
  Square,
  Volume2,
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
  detectBeatsAndOnsets,
  downloadBlob,
  fileToImage,
  generatePortraitCanvas,
  generateSampleAudioBuffer,
  speakTextPreview,
  useToast,
} from '../../../core';

type ThemeId = 'birthday' | 'roast' | 'hype' | 'congrats';

interface CardTheme {
  id: ThemeId;
  label: string;
  defaultBadge: string;
  defaultScript: string;
  bgTop: string;
  bgBottom: string;
  primary: string;
  secondary: string;
  accent: string;
  confettiColors: string[];
}

const THEMES: CardTheme[] = [
  {
    id: 'birthday',
    label: 'Birthday Gold',
    defaultBadge: 'HAPPY BIRTHDAY!',
    defaultScript:
      'Another year older, zero bugs fixed.\nStill somehow carrying the entire group chat.\nHere is to big wins, free cake, and legendary vibes!\nHave the absolute best day ever.',
    bgTop: '#1a1204',
    bgBottom: '#09090d',
    primary: '#fbbf24',
    secondary: '#f59e0b',
    accent: '#fef3c7',
    confettiColors: ['#fbbf24', '#fef08a', '#f97316', '#ffffff', '#f472b6'],
  },
  {
    id: 'roast',
    label: 'Friendly Roast',
    defaultBadge: 'OFFICIALLY ROASTED',
    defaultScript:
      'Says "on my way" while literally still in bed.\nReplies to texts in 3–5 business days.\nSpends 4 hours picking a font for one slide.\nStill our favorite human on the planet!',
    bgTop: '#2a090d',
    bgBottom: '#0c0810',
    primary: '#fb7185',
    secondary: '#f97316',
    accent: '#ffe4e6',
    confettiColors: ['#fb7185', '#f97316', '#facc15', '#e11d48', '#ffffff'],
  },
  {
    id: 'hype',
    label: 'Hype Drop',
    defaultBadge: 'MAIN CHARACTER ENERGY',
    defaultScript:
      'Walks in and instantly raises the room IQ.\nTurns impossible deadlines into highlight reels.\nKeep cooking — the whole squad is watching you win!\nDrop the confetti, legend incoming.',
    bgTop: '#13103b',
    bgBottom: '#060a17',
    primary: '#818cf8',
    secondary: '#22d3ee',
    accent: '#e0e7ff',
    confettiColors: ['#818cf8', '#22d3ee', '#c084fc', '#34d399', '#ffffff'],
  },
  {
    id: 'congrats',
    label: 'Congrats Neon',
    defaultBadge: 'HUGE CONGRATS!',
    defaultScript:
      'All those late nights finally paid off big time.\nYou made it look completely effortless.\nSo proud of every milestone you just crushed!\nNext stop: celebrating loud and proud.',
    bgTop: '#05221d',
    bgBottom: '#060d12',
    primary: '#34d399',
    secondary: '#2dd4bf',
    accent: '#d1fae5',
    confettiColors: ['#34d399', '#2dd4bf', '#a7f3d0', '#facc15', '#ffffff'],
  },
];

interface ConfettiPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vrot: number;
  colorIdx: number;
}

function makeConfetti(count = 72): ConfettiPiece[] {
  const arr: ConfettiPiece[] = [];
  for (let i = 0; i < count; i++) {
    const fromLeft = i % 2 === 0;
    arr.push({
      x: fromLeft ? Math.random() * 0.15 : 0.85 + Math.random() * 0.15,
      y: 0.25 + Math.random() * 0.35,
      vx: (fromLeft ? 1 : -1) * (0.18 + Math.random() * 0.45),
      vy: -(0.35 + Math.random() * 0.55),
      size: 6 + Math.random() * 9,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 9,
      colorIdx: i % 5,
    });
  }
  return arr;
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string | undefined, maxWidth: number): string[] {
  if (!text) return [];
  const words = text.trim().split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && cur) {
      out.push(cur);
      cur = w;
    } else {
      cur = test;
    }
  }
  if (cur) out.push(cur);
  return out;
}

export default function VoiceCardTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  if (!registryRef.current) registryRef.current = new DisposableRegistry();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const photoRef = useRef<HTMLImageElement | HTMLCanvasElement | null>(null);
  const confettiRef = useRef<ConfettiPiece[]>(makeConfetti(80));
  const rafRef = useRef<number>(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordChunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSrcRef = useRef<AudioBufferSourceNode | null>(null);

  const [themeId, setThemeId] = useState<ThemeId>('birthday');
  const [friendName, setFriendName] = useState<string>('Aarav');
  const [badgeText, setBadgeText] = useState<string>(THEMES[0].defaultBadge);
  const [script, setScript] = useState<string>(THEMES[0].defaultScript);
  const [photoName, setPhotoName] = useState<string>('Demo Portrait');
  const [durationSec, setDurationSec] = useState<number>(8);

  // Effects
  const [confettiOn, setConfettiOn] = useState<boolean>(true);
  const [glitchOn, setGlitchOn] = useState<boolean>(false);
  const [grainOn, setGrainOn] = useState<boolean>(true);
  const [raysOn, setRaysOn] = useState<boolean>(true);
  const [pulseOn, setPulseOn] = useState<boolean>(true);
  const [fxIntensity, setFxIntensity] = useState<number>(0.7);

  // Audio
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [audioLabel, setAudioLabel] = useState<string>('No voice clip yet');
  const [energyEnv, setEnergyEnv] = useState<number[]>([]);
  const [hopSec, setHopSec] = useState<number>(0.02);
  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [exporting, setExporting] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);

  const theme = THEMES.find((t) => t.id === themeId) ?? THEMES[0];

  const stopAudio = useCallback(() => {
    try {
      audioSrcRef.current?.stop();
    } catch {
      /* noop */
    }
    audioSrcRef.current = null;
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => undefined);
    }
    audioCtxRef.current = null;
    setIsPlaying(false);
  }, []);

  useEffect(() => {
    photoRef.current = generatePortraitCanvas(540, 660);
    return () => {
      cancelAnimationFrame(rafRef.current);
      stopAudio();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      registryRef.current?.disposeAll();
    };
  }, [stopAudio]);

  const drawCardFrame = useCallback(
    (canvas: HTMLCanvasElement, rawTimeSec: number) => {
      const timeSec = Math.max(0, Number.isFinite(rawTimeSec) ? rawTimeSec : 0);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      const scaleFactor = w / 540;

      // Audio beat pulse
      let beat = 0.22 + 0.16 * Math.sin(timeSec * 4.2);
      if (energyEnv.length > 0 && hopSec > 0) {
        const idx = Math.floor(timeSec / hopSec) % energyEnv.length;
        beat = Math.min(1, (energyEnv[idx] ?? 0.2) * 3.4);
      }
      const pulse = pulseOn ? beat * fxIntensity : 0;

      // 1. Gradient backdrop
      const bg = ctx.createLinearGradient(0, 0, 0, h);
      bg.addColorStop(0, theme.bgTop);
      bg.addColorStop(1, theme.bgBottom);
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // 2. Spotlight rays
      if (raysOn) {
        ctx.save();
        ctx.translate(w / 2, h * 0.36);
        ctx.rotate(timeSec * 0.18);
        const rays = 10;
        for (let i = 0; i < rays; i++) {
          const a = (i / rays) * Math.PI * 2;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.arc(0, 0, h * 0.9, a, a + 0.18);
          ctx.closePath();
          ctx.fillStyle = `${theme.primary}${Math.round((0.06 + pulse * 0.08) * 255).toString(16).padStart(2, '0')}`;
          ctx.fill();
        }
        ctx.restore();
      }

      // 3. Glow aura behind portrait
      const aura = ctx.createRadialGradient(w / 2, h * 0.36, 20 * scaleFactor, w / 2, h * 0.36, 230 * scaleFactor * (1 + pulse * 0.18));
      aura.addColorStop(0, `${theme.primary}66`);
      aura.addColorStop(0.6, `${theme.secondary}22`);
      aura.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = aura;
      ctx.fillRect(0, 0, w, h);

      // 4. Top badge pill
      ctx.save();
      ctx.textAlign = 'center';
      const badgeW = Math.min(w - 50 * scaleFactor, (badgeText.length * 14 + 58) * scaleFactor);
      ctx.fillStyle = theme.primary;
      ctx.beginPath();
      ctx.roundRect((w - badgeW) / 2, 46 * scaleFactor, badgeW, 38 * scaleFactor, 20 * scaleFactor);
      ctx.fill();
      ctx.fillStyle = '#09090d';
      ctx.font = `800 ${Math.round(16 * scaleFactor)}px Inter, system-ui, sans-serif`;
      ctx.fillText(badgeText.toUpperCase(), w / 2, 71 * scaleFactor);
      ctx.restore();

      // 5. Portrait photo inside circular/rounded frame with beat scale + optional chromatic glitch
      const cx = w / 2;
      const cy = h * 0.37;
      const r = 132 * scaleFactor * (1 + pulse * 0.07);
      const photo = photoRef.current;

      if (glitchOn && (beat > 0.35 || Math.sin(timeSec * 14) > 0.78)) {
        const off = 8 * scaleFactor * fxIntensity;
        ctx.save();
        ctx.globalAlpha = 0.45;
        ctx.strokeStyle = '#ff004c';
        ctx.lineWidth = 6 * scaleFactor;
        ctx.beginPath();
        ctx.arc(cx - off, cy, r + 4 * scaleFactor, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = '#00e5ff';
        ctx.beginPath();
        ctx.arc(cx + off, cy, r + 4 * scaleFactor, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      if (photo) {
        const pw = photo instanceof HTMLImageElement ? photo.naturalWidth || 1 : photo.width;
        const ph = photo instanceof HTMLImageElement ? photo.naturalHeight || 1 : photo.height;
        const sc = Math.max((r * 2) / pw, (r * 2) / ph);
        const dw = pw * sc;
        const dh = ph * sc;
        ctx.drawImage(photo, cx - dw / 2, cy - dh / 2, dw, dh);
      }
      ctx.restore();

      // Metallic ring border
      ctx.save();
      ctx.strokeStyle = theme.primary;
      ctx.lineWidth = 6 * scaleFactor;
      ctx.shadowColor = theme.primary;
      ctx.shadowBlur = (16 + pulse * 24) * scaleFactor;
      ctx.beginPath();
      ctx.arc(cx, cy, r + 3 * scaleFactor, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();

      // 6. Friend Name
      ctx.save();
      ctx.textAlign = 'center';
      ctx.font = `900 ${Math.round(52 * scaleFactor)}px Inter, system-ui, sans-serif`;
      ctx.fillStyle = theme.accent;
      ctx.shadowColor = `${theme.primary}88`;
      ctx.shadowBlur = 18 * scaleFactor;
      ctx.fillText(friendName || 'Legend', cx, h * 0.605);
      ctx.restore();

      // 7. Kinetic Inside-Joke Script Line
      const lines = script
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length > 0) {
        const slotDur = Math.max(1.6, durationSec / lines.length);
        const rawIdx = Math.floor(timeSec / slotDur);
        const idx = ((rawIdx % lines.length) + lines.length) % lines.length;
        const local = (timeSec % slotDur) / slotDur;
        const popScale = local < 0.14 ? 0.85 + (local / 0.14) * 0.18 : 1;
        const alpha = local > 0.9 ? Math.max(0.2, (1 - local) / 0.1) : 1;

        ctx.save();
        ctx.translate(cx, h * 0.725);
        ctx.scale(popScale, popScale);
        ctx.globalAlpha = alpha;
        ctx.font = `700 ${Math.round(24 * scaleFactor)}px Inter, system-ui, sans-serif`;
        const wrapped = wrapLines(ctx, lines[idx], w - 76 * scaleFactor).slice(0, 3);
        ctx.textAlign = 'center';
        wrapped.forEach((ln, li) => {
          const y = li * 34 * scaleFactor;
          ctx.fillStyle = 'rgba(0,0,0,0.45)';
          ctx.fillText(ln, 2 * scaleFactor, y + 2 * scaleFactor);
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(ln, 0, y);
        });
        ctx.restore();
      }

      // 8. Audio equalizer strip at bottom
      const bars = 24;
      const barSpan = 260 * scaleFactor;
      for (let i = 0; i < bars; i++) {
        const bh = (6 + Math.abs(Math.sin(timeSec * 8 + i * 0.55)) * 28 * (0.4 + pulse)) * scaleFactor;
        const bx = (w - barSpan) / 2 + i * (barSpan / bars);
        ctx.fillStyle = i % 2 === 0 ? theme.primary : theme.secondary;
        ctx.beginPath();
        ctx.roundRect(bx, h * 0.89 - bh / 2, 6 * scaleFactor, bh, 3 * scaleFactor);
        ctx.fill();
      }

      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.font = `600 ${Math.round(12 * scaleFactor)}px ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.fillText('LOCAL AI STUDIO  •  VOICE CARD', cx, h - 26 * scaleFactor);

      // 9. Confetti Cannon Physics
      if (confettiOn) {
        const t = timeSec % 4.5;
        for (const p of confettiRef.current) {
          const px = ((p.x + p.vx * t) % 1 + 1) % 1 * w;
          const py = (p.y + p.vy * t + 0.5 * 0.65 * t * t) * h;
          if (py < -20 || py > h + 20) continue;
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(p.rot + p.vrot * t);
          ctx.fillStyle = theme.confettiColors[p.colorIdx % theme.confettiColors.length];
          const sz = p.size * scaleFactor * (0.7 + fxIntensity * 0.4);
          ctx.fillRect(-sz / 2, -sz * 0.35, sz, sz * 0.7);
          ctx.restore();
        }
      }

      // 10. Subtle Film Grain
      if (grainOn) {
        ctx.save();
        ctx.fillStyle = 'rgba(255,255,255,0.03)';
        const dots = Math.round(90 * fxIntensity);
        for (let i = 0; i < dots; i++) {
          const gx = ((Math.sin(i * 78.233 + timeSec * 41.3) * 43758.5453) % 1 + 1) % 1 * w;
          const gy = ((Math.sin(i * 12.9898 + timeSec * 19.7) * 29483.123) % 1 + 1) % 1 * h;
          ctx.fillRect(gx, gy, 2 * scaleFactor, 2 * scaleFactor);
        }
        ctx.restore();
      }
    },
    [badgeText, confettiOn, durationSec, energyEnv, friendName, fxIntensity, glitchOn, grainOn, hopSec, pulseOn, raysOn, script, theme]
  );

  useEffect(() => {
    const start = performance.now();
    const loop = (now: number) => {
      if (!exporting && canvasRef.current) {
        drawCardFrame(canvasRef.current, Math.max(0, (now - start) / 1000));
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [drawCardFrame, exporting]);

  const selectTheme = (t: CardTheme) => {
    setThemeId(t.id);
    setBadgeText(t.defaultBadge);
    setScript(t.defaultScript);
    setGlitchOn(t.id === 'roast');
    setConfettiOn(t.id !== 'roast');
    confettiRef.current = makeConfetti(80);
  };

  const handleLoadDemo = () => {
    photoRef.current = generatePortraitCanvas(540, 660);
    setPhotoName('Demo Portrait');
    const demoAudio = generateSampleAudioBuffer(8);
    setAudioBuffer(demoAudio);
    const analysis = detectBeatsAndOnsets(demoAudio);
    setEnergyEnv(analysis.energyEnvelope);
    setHopSec(analysis.hopSeconds);
    setDurationSec(Math.round(demoAudio.duration));
    setAudioLabel('Demo Beat Audio (8.0s)');
    confettiRef.current = makeConfetti(80);
    toast('Loaded demo portrait & audio track', { kind: 'success' });
  };

  const handlePhotoDrop = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      photoRef.current = await fileToImage(file);
      setPhotoName(file.name);
      toast(`Loaded photo ${file.name}`, { kind: 'success' });
    } catch (err) {
      toast('Could not decode photo', {
        description: err instanceof Error ? err.message : 'Invalid image',
        kind: 'error',
      });
    }
  };

  const handleAudioDrop = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const buf = await decodeAudioFile(file);
      setAudioBuffer(buf);
      const analysis = detectBeatsAndOnsets(buf);
      setEnergyEnv(analysis.energyEnvelope);
      setHopSec(analysis.hopSeconds);
      setDurationSec(Math.min(20, Math.max(4, Math.round(buf.duration))));
      setAudioLabel(`${file.name} (${buf.duration.toFixed(1)}s)`);
      toast(`Loaded voice clip ${file.name}`, { kind: 'success' });
    } catch (err) {
      toast('Could not decode audio file', {
        description: err instanceof Error ? err.message : 'Unsupported format',
        kind: 'error',
      });
    }
  };

  const toggleMicRecord = async () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      setIsRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      recordChunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) recordChunksRef.current.push(e.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        try {
          const buf = await decodeAudioFile(blob);
          setAudioBuffer(buf);
          const analysis = detectBeatsAndOnsets(buf);
          setEnergyEnv(analysis.energyEnvelope);
          setHopSec(analysis.hopSeconds);
          setDurationSec(Math.min(20, Math.max(4, Math.round(buf.duration))));
          setAudioLabel(`Recorded Voice (${buf.duration.toFixed(1)}s)`);
          toast('Voice recording ready!', { kind: 'success' });
        } catch {
          toast('Could not decode recorded clip', { kind: 'error' });
        }
      };
      mediaRecorderRef.current = rec;
      rec.start();
      setIsRecording(true);
    } catch (err) {
      toast('Microphone permission unavailable', {
        description: err instanceof Error ? err.message : 'Upload an audio file or load demo sample.',
        kind: 'warning',
      });
    }
  };

  const togglePlayback = () => {
    if (isPlaying) {
      stopAudio();
      return;
    }
    if (!audioBuffer) {
      speakTextPreview(`${badgeText}. ${friendName}. ${script.replace(/\n/g, '. ')}`, { rate: 1.02 });
      return;
    }
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = registryRef.current!.trackAudioContext(new Ctx());
    audioCtxRef.current = ctx;
    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(ctx.destination);
    src.onended = () => setIsPlaying(false);
    src.start(0);
    audioSrcRef.current = src;
    setIsPlaying(true);
  };

  const handleExportPng = async () => {
    const hiRes = document.createElement('canvas');
    hiRes.width = 1080;
    hiRes.height = 1920;
    drawCardFrame(hiRes, 1.2);
    const blob = await canvasToBlob(hiRes, 'image/png');
    downloadBlob(blob, `voice-card-${friendName.toLowerCase().replace(/\s+/g, '-') || 'card'}.png`);
    toast('Exported 1080×1920 PNG voice card', { kind: 'success' });
  };

  const handleExportVideo = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    stopAudio();
    setExporting(true);
    setProgress(0);

    let exportCtx: AudioContext | null = null;
    try {
      let audioStream: MediaStream | null = null;
      if (audioBuffer) {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        exportCtx = registryRef.current!.trackAudioContext(new Ctx());
        const dest = exportCtx.createMediaStreamDestination();
        const src = exportCtx.createBufferSource();
        src.buffer = audioBuffer;
        src.connect(dest);
        src.start(0);
        audioStream = dest.stream;
      }

      const ac = registryRef.current!.createAbortController();
      const res = await captureCanvasStreamToVideo(canvas, durationSec * 1000, {
        fps: 30,
        audioStream,
        signal: ac.signal,
        onFrame: (elapsedMs) => drawCardFrame(canvas, elapsedMs / 1000),
        onProgress: (p) => setProgress(p),
      });
      downloadBlob(res.blob, `voice-card-${themeId}.${res.extension}`);
      toast(`Exported 9:16 ${res.extension.toUpperCase()} voice card video`, { kind: 'success' });
    } catch (err) {
      toast('Video export failed', {
        description: err instanceof Error ? err.message : 'Recording error',
        kind: 'error',
      });
    } finally {
      if (exportCtx && exportCtx.state !== 'closed') {
        void exportCtx.close().catch(() => undefined);
      }
      setExporting(false);
    }
  };

  return (
    <ToolShell
      title='Personalized "Roast / Birthday / Hype" Voice Card'
      description="Create vertical 9:16 shareable shoutout cards with themed particle effects, chromatic glitch, beat pulse, live mic recording or uploaded voice audio, kinetic captions, and PNG/Video export."
      badge="Creator #10"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        <div className="flex flex-wrap gap-2">
          <ActionButton variant="secondary" size="sm" onClick={togglePlayback} icon={isPlaying ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}>
            {isPlaying ? 'Stop Audio' : audioBuffer ? 'Play Voice' : 'Speak Script'}
          </ActionButton>
          <ActionButton variant="secondary" size="sm" onClick={handleExportPng} icon={<Camera className="h-3.5 w-3.5" />}>
            High-Res PNG
          </ActionButton>
          <ActionButton size="sm" onClick={handleExportVideo} loading={exporting} icon={<Film className="h-3.5 w-3.5" />}>
            Export 9:16 Video
          </ActionButton>
        </div>
      }
    >
      {exporting && (
        <SectionCard>
          <ProgressBar value={progress} label="Recording 9:16 voice card video…" />
        </SectionCard>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="flex flex-col gap-4 lg:col-span-6">
          <SectionCard title="1. Choose Card Theme">
            <div className="grid grid-cols-2 gap-2">
              {THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => selectTheme(t)}
                  className={`rounded-lg border px-3 py-2.5 text-left text-xs font-medium cursor-pointer transition-colors ${
                    themeId === t.id
                      ? 'border-indigo-400 bg-indigo-500/15 text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: t.primary }} />
                    <span>{t.label}</span>
                  </div>
                </button>
              ))}
            </div>
          </SectionCard>

          <SectionCard title="2. Friend Details & Script">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs">
                <span className="font-medium text-[var(--text-secondary)]">Friend's Name</span>
                <input
                  type="text"
                  value={friendName}
                  onChange={(e) => setFriendName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                />
              </label>
              <label className="text-xs">
                <span className="font-medium text-[var(--text-secondary)]">Headline Badge</span>
                <input
                  type="text"
                  value={badgeText}
                  onChange={(e) => setBadgeText(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                />
              </label>
            </div>
            <label className="mt-3 block text-xs">
              <span className="font-medium text-[var(--text-secondary)]">Inside-Joke Script (one kinetic beat per line)</span>
              <textarea
                rows={4}
                value={script}
                onChange={(e) => setScript(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
              />
            </label>
          </SectionCard>

          <SectionCard title="3. Photo & Voice Clip">
            <div className="grid gap-3 sm:grid-cols-2">
              <DropZone
                compact
                accept="image/*"
                onFiles={handlePhotoDrop}
                title="Upload Friend Photo"
                subtitle={photoName}
              />
              <DropZone
                compact
                accept="audio/*"
                onFiles={handleAudioDrop}
                title="Upload Voice Clip"
                subtitle={audioLabel}
              />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <ActionButton
                variant={isRecording ? 'danger' : 'secondary'}
                size="sm"
                onClick={toggleMicRecord}
                icon={isRecording ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
              >
                {isRecording ? 'Stop Recording' : 'Record Voice (Mic)'}
              </ActionButton>
              <ActionButton
                variant="secondary"
                size="sm"
                onClick={() => speakTextPreview(`${badgeText} ${friendName}. ${script.replace(/\n/g, '. ')}`)}
                icon={<Volume2 className="h-3.5 w-3.5" />}
              >
                Preview TTS
              </ActionButton>
            </div>
          </SectionCard>

          <SectionCard title="4. Particle & Shader Effects">
            <div className="mb-3 flex flex-wrap gap-2">
              {([
                ['Confetti Cannon', confettiOn, setConfettiOn],
                ['Glitch Split', glitchOn, setGlitchOn],
                ['Film Grain', grainOn, setGrainOn],
                ['Spotlight Rays', raysOn, setRaysOn],
                ['Beat Pulse', pulseOn, setPulseOn],
              ] as const).map(([label, val, setter]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setter(!val)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                    val
                      ? 'border-indigo-400/60 bg-indigo-500/15 text-indigo-300'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                  }`}
                >
                  {val ? '● ' : '○ '}
                  {label}
                </button>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <SliderField label="FX Intensity" value={Math.round(fxIntensity * 100)} min={10} max={100} unit="%" onChange={(v) => setFxIntensity(v / 100)} />
              <SliderField label="Card Duration" value={durationSec} min={4} max={20} unit="s" onChange={setDurationSec} />
            </div>
          </SectionCard>
        </div>

        <div className="lg:col-span-6">
          <SectionCard title="Live 9:16 Voice Card Stage" subtitle="Exports at crisp 1080×1920 PNG or animated MP4/WebM.">
            <div className="flex justify-center rounded-xl bg-black/40 p-4">
              <canvas
                ref={canvasRef}
                width={540}
                height={960}
                className="max-h-[600px] w-auto rounded-2xl border border-[var(--border-subtle)] shadow-2xl"
              />
            </div>
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
