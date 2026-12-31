import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  Film,
  Image as ImageIcon,
  Music,
  Pause,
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
  StatCard,
  ToolShell,
  captureCanvasStreamToVideo,
  decodeAudioFile,
  detectBeatsAndOnsets,
  downloadBlob,
  encodeWav,
  fileToImage,
  generateSampleAudioBuffer,
  generateSampleImage,
  renderTimePitchShift,
  useToast,
} from '../../../core';

interface ReverbPreset {
  id: string;
  label: string;
  rate: number;
  reverb: number;
  lowpassHz: number;
  crackle: number;
  flutter: number;
  accent: string;
}

const PRESETS: ReverbPreset[] = [
  {
    id: 'slowed',
    label: 'Slowed + Reverb',
    rate: 0.82,
    reverb: 0.55,
    lowpassHz: 3200,
    crackle: 0.14,
    flutter: 0.22,
    accent: '#a78bfa',
  },
  {
    id: 'lofi',
    label: 'Deep Lo-Fi',
    rate: 0.72,
    reverb: 0.68,
    lowpassHz: 1850,
    crackle: 0.42,
    flutter: 0.48,
    accent: '#38bdf8',
  },
  {
    id: 'nightcore',
    label: 'Nightcore',
    rate: 1.28,
    reverb: 0.18,
    lowpassHz: 14500,
    crackle: 0.0,
    flutter: 0.04,
    accent: '#f472b6',
  },
  {
    id: 'vaporwave',
    label: 'Vaporwave',
    rate: 0.78,
    reverb: 0.78,
    lowpassHz: 2600,
    crackle: 0.28,
    flutter: 0.56,
    accent: '#2dd4bf',
  },
];

const DEFAULT_LYRICS = `late night neon fading slow
streetlights hum beneath the rain
every memory bends in reverb
drifting far beyond the frame`;

function createImpulseResponse(ctx: BaseAudioContext, seconds = 2.4, decay = 2.6): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const ir = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const ch = ir.getChannelData(c);
    for (let i = 0; i < length; i++) {
      ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  return ir;
}

function createVinylCrackleBuffer(ctx: BaseAudioContext, seconds = 4): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    // Soft warm hiss
    last = last * 0.92 + white * 0.08;
    let sample = last * 0.08;
    // Occasional vinyl dust pop
    if (Math.random() < 0.0007) {
      sample += (Math.random() * 2 - 1) * (0.28 + Math.random() * 0.32);
    }
    data[i] = sample;
  }
  return buf;
}

function createAmbientDemoAudioBuffer(durationSec = 10, sampleRate = 44100): AudioBuffer {
  const base = generateSampleAudioBuffer(durationSec, sampleRate);
  const out = base.getChannelData(0);
  // Layer warm nostalgic Rhodes-like seventh chords over the rhythmic beat
  const chords = [
    [220.0, 261.63, 329.63, 392.0], // Am7
    [174.61, 220.0, 261.63, 329.63], // Fmaj7
    [196.0, 246.94, 293.66, 392.0], // G6
    [164.81, 196.0, 246.94, 329.63], // Em7
  ];
  for (let i = 0; i < out.length; i++) {
    const t = i / sampleRate;
    const chordIdx = Math.floor(t / 2.5) % chords.length;
    const localT = t % 2.5;
    const env = Math.min(1, localT / 0.12) * Math.exp(-localT * 0.55);
    let pad = 0;
    for (const freq of chords[chordIdx]) {
      pad += Math.sin(2 * Math.PI * freq * t) * 0.09;
      pad += Math.sin(2 * Math.PI * freq * 2 * t) * 0.025;
    }
    out[i] = Math.max(-0.95, Math.min(0.95, out[i] * 0.32 + pad * env));
  }
  return base;
}

async function applyWarmthAndCrackle(
  input: AudioBuffer,
  lowpassHz: number,
  crackleAmt: number,
  flutterAmt: number
): Promise<AudioBuffer> {
  const offline = new OfflineAudioContext(input.numberOfChannels, input.length, input.sampleRate);
  const src = offline.createBufferSource();
  src.buffer = input;

  if (flutterAmt > 0.01) {
    const lfo = offline.createOscillator();
    const lfoGain = offline.createGain();
    lfo.frequency.value = 1.65;
    lfoGain.gain.value = flutterAmt * 24; // cents
    lfo.connect(lfoGain);
    lfoGain.connect(src.detune);
    lfo.start(0);
  }

  const filter = offline.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = Math.max(400, Math.min(18000, lowpassHz));
  filter.Q.value = 0.7;

  src.connect(filter);
  filter.connect(offline.destination);
  src.start(0);

  if (crackleAmt > 0.01) {
    const crackleSrc = offline.createBufferSource();
    crackleSrc.buffer = createVinylCrackleBuffer(offline, 4);
    crackleSrc.loop = true;
    const cGain = offline.createGain();
    cGain.gain.value = crackleAmt * 0.45;
    crackleSrc.connect(cGain);
    cGain.connect(offline.destination);
    crackleSrc.start(0);
  }

  return await offline.startRendering();
}

export default function SlowedReverbTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  if (!registryRef.current) registryRef.current = new DisposableRegistry();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgImgRef = useRef<HTMLImageElement | HTMLCanvasElement | null>(null);
  const rafRef = useRef<number>(0);

  // Live audio graph refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const srcNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const filterRef = useRef<BiquadFilterNode | null>(null);
  const dryGainRef = useRef<GainNode | null>(null);
  const wetGainRef = useRef<GainNode | null>(null);
  const crackleGainRef = useRef<GainNode | null>(null);
  const lfoGainRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const playStartTimeRef = useRef<number>(0);

  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [audioName, setAudioName] = useState<string>('');
  const [bgName, setBgName] = useState<string>('');
  const [bpm, setBpm] = useState<number>(120);
  const [energyEnv, setEnergyEnv] = useState<number[]>([]);
  const [hopSec, setHopSec] = useState<number>(0.02);

  const [activePreset, setActivePreset] = useState<string>('slowed');
  const [rate, setRate] = useState<number>(0.82);
  const [reverb, setReverb] = useState<number>(0.55);
  const [lowpassHz, setLowpassHz] = useState<number>(3200);
  const [crackle, setCrackle] = useState<number>(0.14);
  const [flutter, setFlutter] = useState<number>(0.22);

  const [aspect, setAspect] = useState<'16:9' | '9:16'>('16:9');
  const [trackTitle, setTrackTitle] = useState<string>('midnight drive (slowed + reverb)');
  const [lyrics, setLyrics] = useState<string>(DEFAULT_LYRICS);
  const [showVhs, setShowVhs] = useState<boolean>(true);
  const [showAurora, setShowAurora] = useState<boolean>(true);
  const [showVinyl, setShowVinyl] = useState<boolean>(true);
  const [showPulse, setShowPulse] = useState<boolean>(true);
  const [showLyrics, setShowLyrics] = useState<boolean>(true);
  const [exportSec, setExportSec] = useState<number>(8);

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [exportingWav, setExportingWav] = useState<boolean>(false);
  const [exportingVideo, setExportingVideo] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);
  const [progressLabel, setProgressLabel] = useState<string>('');

  const stopPreview = useCallback(() => {
    try {
      srcNodeRef.current?.stop();
    } catch {
      /* noop */
    }
    srcNodeRef.current = null;
    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => undefined);
    }
    audioCtxRef.current = null;
    analyserRef.current = null;
    setIsPlaying(false);
  }, []);

  useEffect(() => {
    // Load aesthetic default background canvas immediately
    bgImgRef.current = generateSampleImage(960, 540, 'SLOWED + REVERB');
    setBgName('Generated Vapor Canvas');

    return () => {
      cancelAnimationFrame(rafRef.current);
      stopPreview();
      registryRef.current?.disposeAll();
    };
  }, [stopPreview]);

  // Live update audio graph params while playing
  useEffect(() => {
    const ctx = audioCtxRef.current;
    if (!ctx) return;
    const t = ctx.currentTime;
    if (srcNodeRef.current) srcNodeRef.current.playbackRate.setTargetAtTime(rate, t, 0.04);
    if (filterRef.current) filterRef.current.frequency.setTargetAtTime(lowpassHz, t, 0.05);
    if (dryGainRef.current) dryGainRef.current.gain.setTargetAtTime(1 - reverb * 0.35, t, 0.05);
    if (wetGainRef.current) wetGainRef.current.gain.setTargetAtTime(reverb * 0.78, t, 0.05);
    if (crackleGainRef.current) crackleGainRef.current.gain.setTargetAtTime(crackle * 0.45, t, 0.05);
    if (lfoGainRef.current) lfoGainRef.current.gain.setTargetAtTime(flutter * 24, t, 0.05);
  }, [rate, reverb, lowpassHz, crackle, flutter]);

  const drawFrame = useCallback(
    (timeSec: number, bassLevel: number, freqBins?: Uint8Array) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = canvas.width;
      const h = canvas.height;
      const accent = PRESETS.find((p) => p.id === activePreset)?.accent ?? '#a78bfa';

      // 1. Background image with slow Ken Burns + bass zoom
      ctx.fillStyle = '#070812';
      ctx.fillRect(0, 0, w, h);

      const bg = bgImgRef.current;
      if (bg) {
        const bw = bg instanceof HTMLImageElement ? bg.naturalWidth || w : bg.width;
        const bh = bg instanceof HTMLImageElement ? bg.naturalHeight || h : bg.height;
        const scaleBase = Math.max(w / bw, h / bh);
        const zoom = 1.04 + Math.sin(timeSec * 0.25) * 0.03 + bassLevel * 0.06;
        const dw = bw * scaleBase * zoom;
        const dh = bh * scaleBase * zoom;
        const dx = (w - dw) / 2 + Math.sin(timeSec * 0.18) * 14;
        const dy = (h - dh) / 2 + Math.cos(timeSec * 0.15) * 8;
        ctx.save();
        ctx.filter = `saturate(${0.85 + bassLevel * 0.35}) brightness(${0.62 + bassLevel * 0.16})`;
        ctx.drawImage(bg, dx, dy, dw, dh);
        ctx.restore();
      }

      // 2. Dark dreamy vignette overlay
      const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.18, w / 2, h / 2, Math.max(w, h) * 0.72);
      vig.addColorStop(0, 'rgba(10, 12, 26, 0.22)');
      vig.addColorStop(1, 'rgba(5, 6, 16, 0.82)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, w, h);

      // 3. Aurora fog drift
      if (showAurora) {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const gx1 = w * (0.28 + Math.sin(timeSec * 0.35) * 0.18);
        const gy1 = h * (0.3 + Math.cos(timeSec * 0.27) * 0.14);
        const a1 = ctx.createRadialGradient(gx1, gy1, 10, gx1, gy1, w * 0.42);
        a1.addColorStop(0, `${accent}44`);
        a1.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = a1;
        ctx.fillRect(0, 0, w, h);

        const gx2 = w * (0.72 + Math.cos(timeSec * 0.31) * 0.16);
        const gy2 = h * (0.68 + Math.sin(timeSec * 0.23) * 0.15);
        const a2 = ctx.createRadialGradient(gx2, gy2, 10, gx2, gy2, w * 0.38);
        a2.addColorStop(0, 'rgba(236, 72, 153, 0.24)');
        a2.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = a2;
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }

      const cx = w / 2;
      const cy = aspect === '9:16' ? h * 0.42 : h * 0.46;
      const baseR = Math.min(w, h) * (aspect === '9:16' ? 0.25 : 0.24);

      // 4. Bass pulse radial bars & ring
      if (showPulse) {
        const numBars = 48;
        ctx.save();
        ctx.translate(cx, cy);
        for (let i = 0; i < numBars; i++) {
          const angle = (i / numBars) * Math.PI * 2 + timeSec * 0.08;
          const binVal = freqBins
            ? freqBins[Math.floor((i / numBars) * Math.min(freqBins.length, 64))] / 255
            : Math.abs(Math.sin(timeSec * (bpm / 30) * rate + i * 0.42)) * bassLevel;
          const r0 = baseR * (1.14 + bassLevel * 0.09);
          const r1 = r0 + 8 + binVal * (baseR * 0.42);
          ctx.strokeStyle = i % 2 === 0 ? `${accent}cc` : 'rgba(244, 114, 182, 0.72)';
          ctx.lineWidth = Math.max(2, w / 260);
          ctx.beginPath();
          ctx.moveTo(Math.cos(angle) * r0, Math.sin(angle) * r0);
          ctx.lineTo(Math.cos(angle) * r1, Math.sin(angle) * r1);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 5. Spinning Vinyl Disc
      if (showVinyl) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(timeSec * 1.15 * rate);
        const r = baseR * (1 + bassLevel * 0.045);

        ctx.shadowColor = `${accent}88`;
        ctx.shadowBlur = 24 + bassLevel * 20;
        ctx.fillStyle = '#09090d';
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;

        // Grooves
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth = 1;
        for (let g = 0.42; g <= 0.94; g += 0.06) {
          ctx.beginPath();
          ctx.arc(0, 0, r * g, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Specular sheen arc
        ctx.strokeStyle = 'rgba(255,255,255,0.16)';
        ctx.lineWidth = r * 0.14;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.68, -0.5, 0.35);
        ctx.stroke();

        // Center label
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.31, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0b0c14';
        ctx.beginPath();
        ctx.arc(0, 0, r * 0.07, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 6. Track Title & rate badge
      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(248, 250, 252, 0.94)';
      ctx.font = `600 ${Math.round(w * (aspect === '9:16' ? 0.048 : 0.03))}px Inter, system-ui, sans-serif`;
      ctx.fillText(trackTitle || 'slowed + reverb', cx, aspect === '9:16' ? h * 0.11 : h * 0.1);

      ctx.fillStyle = 'rgba(203, 213, 225, 0.72)';
      ctx.font = `500 ${Math.round(w * (aspect === '9:16' ? 0.026 : 0.015))}px ui-monospace, monospace`;
      ctx.fillText(
        `${rate.toFixed(2)}x SPEED  •  ${Math.round(reverb * 100)}% REVERB  •  ${Math.round(lowpassHz)} Hz`,
        cx,
        aspect === '9:16' ? h * 0.145 : h * 0.14
      );
      ctx.restore();

      // 7. Floating Lyrics
      if (showLyrics && lyrics.trim()) {
        const lines = lyrics
          .split('\n')
          .map((l) => l.trim())
          .filter(Boolean);
        if (lines.length > 0) {
          const lineDur = 3.2;
          const idx = Math.floor(timeSec / lineDur) % lines.length;
          const local = (timeSec % lineDur) / lineDur;
          const alpha = local < 0.18 ? local / 0.18 : local > 0.82 ? (1 - local) / 0.18 : 1;
          const drift = (1 - local) * 14;
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
          ctx.textAlign = 'center';
          ctx.font = `italic 500 ${Math.round(w * (aspect === '9:16' ? 0.042 : 0.026))}px Georgia, serif`;
          ctx.fillStyle = '#f8fafc';
          ctx.shadowColor = 'rgba(0,0,0,0.85)';
          ctx.shadowBlur = 12;
          ctx.fillText(lines[idx], cx, h * 0.86 + drift);
          ctx.restore();
        }
      }

      // 8. VHS scanlines & timestamp HUD
      if (showVhs) {
        ctx.save();
        ctx.fillStyle = 'rgba(0, 0, 0, 0.16)';
        for (let y = 0; y < h; y += 4) {
          ctx.fillRect(0, y, w, 1);
        }
        // Subtle tracking bar
        const barY = ((timeSec * 36) % (h + 60)) - 30;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
        ctx.fillRect(0, barY, w, 14);

        const mm = String(Math.floor(timeSec / 60)).padStart(2, '0');
        const ss = String(Math.floor(timeSec % 60)).padStart(2, '0');
        ctx.fillStyle = 'rgba(248, 250, 252, 0.7)';
        ctx.font = `600 ${Math.round(w * (aspect === '9:16' ? 0.026 : 0.016))}px ui-monospace, monospace`;
        ctx.textAlign = 'left';
        ctx.fillText(`PLAY ▶  ${mm}:${ss}`, 22, h - 22);
        ctx.textAlign = 'right';
        ctx.fillText('SP • STEREO', w - 22, h - 22);
        ctx.restore();
      }
    },
    [activePreset, aspect, bpm, lowpassHz, lyrics, rate, reverb, showAurora, showLyrics, showPulse, showVhs, showVinyl, trackTitle]
  );

  // Continuous animation loop for live preview
  useEffect(() => {
    const freqBuf = new Uint8Array(64);
    const start = performance.now();

    const loop = (now: number) => {
      const elapsed = isPlaying && audioCtxRef.current ? audioCtxRef.current.currentTime - playStartTimeRef.current : (now - start) / 1000;
      let bass = 0.25 + 0.15 * Math.sin(elapsed * (bpm / 60) * Math.PI * 2 * rate);
      let bins: Uint8Array | undefined;

      if (isPlaying && analyserRef.current) {
        analyserRef.current.getByteFrequencyData(freqBuf);
        bins = freqBuf;
        let sum = 0;
        for (let i = 0; i < 8; i++) sum += freqBuf[i];
        bass = sum / (8 * 255);
      } else if (energyEnv.length > 0 && hopSec > 0) {
        const idx = Math.floor((elapsed * rate) / hopSec) % energyEnv.length;
        bass = Math.min(1, (energyEnv[idx] ?? 0) * 3.2);
      }

      if (!exportingVideo) {
        drawFrame(Math.max(0, elapsed), Math.max(0, Math.min(1, bass)), bins);
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [bpm, drawFrame, energyEnv, exportingVideo, hopSec, isPlaying, rate]);

  const loadAudioBuffer = (buf: AudioBuffer, name: string) => {
    stopPreview();
    setAudioBuffer(buf);
    setAudioName(name);
    const analysis = detectBeatsAndOnsets(buf);
    setBpm(analysis.bpm);
    setEnergyEnv(analysis.energyEnvelope);
    setHopSec(analysis.hopSeconds);
    setExportSec(Math.min(16, Math.max(4, Math.round(buf.duration / rate))));
  };

  const handleLoadSample = () => {
    const buf = createAmbientDemoAudioBuffer(10);
    loadAudioBuffer(buf, 'Demo Ambient Synth (10s)');
    bgImgRef.current = generateSampleImage(960, 540, 'MIDNIGHT TAPE');
    setBgName('Generated Vapor Canvas');
    toast('Loaded demo audio & aesthetic canvas', { kind: 'success' });
  };

  const handleAudioDrop = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const buf = await decodeAudioFile(file);
      loadAudioBuffer(buf, file.name);
      setTrackTitle(file.name.replace(/\.[^.]+$/, '') + ' (slowed + reverb)');
      toast(`Loaded ${file.name}`, { kind: 'success' });
    } catch (err) {
      toast('Could not decode audio file', {
        description: err instanceof Error ? err.message : 'Unsupported format',
        kind: 'error',
      });
    }
  };

  const handleBgDrop = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const img = await fileToImage(file);
      bgImgRef.current = img;
      setBgName(file.name);
      toast(`Loaded background ${file.name}`, { kind: 'success' });
    } catch (err) {
      toast('Could not decode background image', {
        description: err instanceof Error ? err.message : 'Invalid image',
        kind: 'error',
      });
    }
  };

  const applyPreset = (p: ReverbPreset) => {
    setActivePreset(p.id);
    setRate(p.rate);
    setReverb(p.reverb);
    setLowpassHz(p.lowpassHz);
    setCrackle(p.crackle);
    setFlutter(p.flutter);
  };

  const togglePlay = () => {
    if (isPlaying) {
      stopPreview();
      return;
    }
    if (!audioBuffer) {
      handleLoadSample();
      return;
    }
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = registryRef.current!.trackAudioContext(new Ctx());
    audioCtxRef.current = ctx;

    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.loop = true;
    src.playbackRate.value = rate;
    srcNodeRef.current = src;

    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 1.65;
    lfoGain.gain.value = flutter * 24;
    lfo.connect(lfoGain);
    lfoGain.connect(src.detune);
    lfo.start();
    lfoGainRef.current = lfoGain;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = lowpassHz;
    filter.Q.value = 0.7;
    filterRef.current = filter;

    const conv = ctx.createConvolver();
    conv.buffer = createImpulseResponse(ctx, 2.4, 2.6);

    const dry = ctx.createGain();
    dry.gain.value = 1 - reverb * 0.35;
    dryGainRef.current = dry;

    const wet = ctx.createGain();
    wet.gain.value = reverb * 0.78;
    wetGainRef.current = wet;

    const crackleSrc = ctx.createBufferSource();
    crackleSrc.buffer = createVinylCrackleBuffer(ctx, 4);
    crackleSrc.loop = true;
    const crackleGain = ctx.createGain();
    crackleGain.gain.value = crackle * 0.45;
    crackleGainRef.current = crackleGain;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 128;
    analyserRef.current = analyser;

    src.connect(filter);
    filter.connect(dry);
    filter.connect(conv);
    conv.connect(wet);
    dry.connect(analyser);
    wet.connect(analyser);
    crackleSrc.connect(crackleGain);
    crackleGain.connect(analyser);
    analyser.connect(ctx.destination);

    playStartTimeRef.current = ctx.currentTime;
    src.start(0);
    crackleSrc.start(0);
    setIsPlaying(true);
  };

  const renderProcessedBuffer = async (): Promise<AudioBuffer> => {
    if (!audioBuffer) throw new Error('Load an audio track first.');
    const shifted = await renderTimePitchShift(audioBuffer, rate, reverb);
    if (lowpassHz < 15000 || crackle > 0.01 || flutter > 0.01) {
      return await applyWarmthAndCrackle(shifted, lowpassHz, crackle, flutter);
    }
    return shifted;
  };

  const handleExportWav = async () => {
    if (!audioBuffer) {
      toast('Load an audio track or click Load Demo Sample first', { kind: 'warning' });
      return;
    }
    setExportingWav(true);
    setProgress(25);
    setProgressLabel('Rendering slowed + reverb AudioBuffer…');
    try {
      const processed = await renderProcessedBuffer();
      setProgress(85);
      setProgressLabel('Encoding 16-bit PCM WAV…');
      const blob = encodeWav(processed);
      downloadBlob(blob, `${activePreset}-${rate.toFixed(2)}x.wav`);
      setProgress(100);
      toast('Exported processed WAV', { kind: 'success' });
    } catch (err) {
      toast('WAV export failed', {
        description: err instanceof Error ? err.message : 'Unknown error',
        kind: 'error',
      });
    } finally {
      setExportingWav(false);
    }
  };

  const handleExportVideo = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    stopPreview();
    setExportingVideo(true);
    setProgress(5);
    setProgressLabel('Preparing audio stream…');

    let exportCtx: AudioContext | null = null;
    try {
      let audioStream: MediaStream | null = null;
      if (audioBuffer) {
        const processed = await renderProcessedBuffer();
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        exportCtx = registryRef.current!.trackAudioContext(new Ctx());
        const dest = exportCtx.createMediaStreamDestination();
        const src = exportCtx.createBufferSource();
        src.buffer = processed;
        src.loop = true;
        src.connect(dest);
        src.start(0);
        audioStream = dest.stream;
      }

      const ac = registryRef.current!.createAbortController();
      setProgressLabel('Recording visualizer video…');
      const durationMs = Math.max(2000, exportSec * 1000);
      const res = await captureCanvasStreamToVideo(canvas, durationMs, {
        fps: 30,
        audioStream,
        signal: ac.signal,
        onFrame: (elapsedMs) => {
          const tSec = elapsedMs / 1000;
          const idx = energyEnv.length > 0 && hopSec > 0 ? Math.floor((tSec * rate) / hopSec) % energyEnv.length : 0;
          const bass = energyEnv.length > 0 ? Math.min(1, (energyEnv[idx] ?? 0.25) * 3.2) : 0.28 + 0.16 * Math.sin(tSec * 3.2);
          drawFrame(tSec, bass);
        },
        onProgress: (p) => setProgress(p),
      });

      downloadBlob(res.blob, `slowed-reverb-${aspect.replace(':', 'x')}.${res.extension}`);
      toast(`Exported ${res.extension.toUpperCase()} aesthetic video`, { kind: 'success' });
    } catch (err) {
      if ((err as DOMException)?.name !== 'AbortError') {
        toast('Video export failed', {
          description: err instanceof Error ? err.message : 'Recording error',
          kind: 'error',
        });
      }
    } finally {
      if (exportCtx && exportCtx.state !== 'closed') {
        void exportCtx.close().catch(() => undefined);
      }
      setExportingVideo(false);
    }
  };

  const w = aspect === '16:9' ? 960 : 540;
  const h = aspect === '16:9' ? 540 : 960;

  return (
    <ToolShell
      title="Slowed + Reverb Video Factory"
      description="Transform any track into a dreamy slowed + reverb, deep lo-fi, vaporwave, or nightcore edit with bass-synced VHS/aurora canvas visuals and real WAV + video export."
      badge="Creator #07"
      worksOfflineInstant
      onLoadSample={handleLoadSample}
      sampleLabel="Load Demo Sample"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={togglePlay}
            icon={isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          >
            {isPlaying ? 'Pause' : 'Live Preview'}
          </ActionButton>
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={handleExportWav}
            loading={exportingWav}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            Export WAV
          </ActionButton>
          <ActionButton
            size="sm"
            onClick={handleExportVideo}
            loading={exportingVideo}
            icon={<Film className="h-3.5 w-3.5" />}
          >
            Export Video
          </ActionButton>
        </div>
      }
    >
      {(exportingWav || exportingVideo) && (
        <SectionCard>
          <ProgressBar value={progress} label={progressLabel} />
        </SectionCard>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Left Controls */}
        <div className="flex flex-col gap-4 lg:col-span-5">
          <SectionCard title="1. Media Inputs" subtitle="Everything runs in local browser RAM.">
            <div className="grid gap-3 sm:grid-cols-2">
              <DropZone
                compact
                accept="audio/*"
                onFiles={handleAudioDrop}
                title={audioName ? 'Replace Audio' : 'Drop MP3 / WAV'}
                subtitle={audioName || 'Or click Load Demo Sample'}
              />
              <DropZone
                compact
                accept="image/*"
                onFiles={handleBgDrop}
                title={bgName ? 'Replace Backdrop' : 'Looping Image'}
                subtitle={bgName || 'PNG / JPG / WebP'}
              />
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <StatCard label="Track" value={audioBuffer ? `${audioBuffer.duration.toFixed(1)}s` : '—'} icon={<Music className="h-3.5 w-3.5" />} />
              <StatCard label="Est. BPM" value={audioBuffer ? `${Math.round(bpm * rate)}` : '—'} hint={`Orig ${bpm}`} icon={<Volume2 className="h-3.5 w-3.5" />} />
              <StatCard label="Out Len" value={audioBuffer ? `${(audioBuffer.duration / rate).toFixed(1)}s` : '—'} icon={<ImageIcon className="h-3.5 w-3.5" />} />
            </div>
          </SectionCard>

          <SectionCard title="2. Aesthetic Presets & DSP">
            <div className="mb-4 grid grid-cols-2 gap-2">
              {PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={`rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors cursor-pointer ${
                    activePreset === p.id
                      ? 'border-indigo-400 bg-indigo-500/15 text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full" style={{ background: p.accent }} />
                    <span>{p.label}</span>
                  </div>
                  <div className="mt-0.5 text-[10px] opacity-75">
                    {p.rate}x • {Math.round(p.reverb * 100)}% reverb
                  </div>
                </button>
              ))}
            </div>
            <div className="space-y-3">
              <SliderField label="Playback Rate / Pitch" value={rate} min={0.55} max={1.5} step={0.01} unit="x" onChange={setRate} />
              <SliderField label="Convolution Reverb Wet" value={Math.round(reverb * 100)} min={0} max={100} unit="%" onChange={(v) => setReverb(v / 100)} />
              <SliderField label="Lowpass Warmth" value={lowpassHz} min={600} max={16000} step={100} unit=" Hz" onChange={setLowpassHz} />
              <SliderField label="Vinyl Crackle" value={Math.round(crackle * 100)} min={0} max={100} unit="%" onChange={(v) => setCrackle(v / 100)} />
              <SliderField label="Tape Flutter (LFO)" value={Math.round(flutter * 100)} min={0} max={100} unit="%" onChange={(v) => setFlutter(v / 100)} />
              <SliderField label="Export Duration" value={exportSec} min={3} max={30} unit="s" onChange={setExportSec} />
            </div>
          </SectionCard>

          <SectionCard title="3. Visuals & Floating Lyrics">
            <div className="mb-3 flex flex-wrap gap-2">
              {([
                ['VHS Scanlines', showVhs, setShowVhs],
                ['Aurora Fog', showAurora, setShowAurora],
                ['Vinyl Spin', showVinyl, setShowVinyl],
                ['Bass Pulse', showPulse, setShowPulse],
                ['Lyrics', showLyrics, setShowLyrics],
              ] as const).map(([label, val, setter]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setter(!val)}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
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
            <label className="mb-2 block text-xs">
              <span className="font-medium text-[var(--text-secondary)]">Title Overlay</span>
              <input
                type="text"
                value={trackTitle}
                onChange={(e) => setTrackTitle(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </label>
            <label className="block text-xs">
              <span className="font-medium text-[var(--text-secondary)]">Floating Lyrics (one line per cue)</span>
              <textarea
                rows={4}
                value={lyrics}
                onChange={(e) => setLyrics(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
              />
            </label>
          </SectionCard>
        </div>

        {/* Right Preview Stage */}
        <div className="flex flex-col gap-4 lg:col-span-7">
          <SectionCard
            title="Live Visualizer Canvas"
            subtitle={isPlaying ? 'Real-time Web Audio Analyser sync active' : 'Preview mode — click Live Preview for real-time audio'}
            actions={
              <div className="flex items-center gap-1.5">
                {(['16:9', '9:16'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setAspect(m)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium cursor-pointer ${
                      aspect === m
                        ? 'bg-indigo-600 text-white'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
                {isPlaying && (
                  <ActionButton variant="danger" size="sm" onClick={stopPreview} icon={<Square className="h-3 w-3" />}>
                    Stop
                  </ActionButton>
                )}
              </div>
            }
          >
            <div className="flex items-center justify-center rounded-xl bg-black/40 p-3">
              <canvas
                ref={canvasRef}
                width={w}
                height={h}
                className={`rounded-lg shadow-2xl ${aspect === '9:16' ? 'max-h-[560px] w-auto' : 'w-full h-auto'}`}
              />
            </div>
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
