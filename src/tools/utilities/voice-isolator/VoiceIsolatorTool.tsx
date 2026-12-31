import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines,
  Download,
  Pause,
  Play,
  Volume2,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  DropZone,
  SectionCard,
  SliderField,
  StatCard,
  ToolShell,
  decodeAudioFile,
  downloadBlob,
  drawWaveform,
  encodeWav,
  formatBytes,
  mixToMono,
  spectralDenoise,
  useToast,
} from '../../../core';

type HumNotch = 0 | 50 | 60;

// Fast in-place radix-2 Cooley-Tukey FFT for spectrogram rendering
function fftMagnitude(real: Float32Array, imag: Float32Array, out: Float32Array): void {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = real[i]; real[i] = real[j]; real[j] = tr;
      const ti = imag[i]; imag[i] = imag[j]; imag[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenR = Math.cos(ang);
    const wlenI = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wr = 1;
      let wi = 0;
      const half = len >> 1;
      for (let j = 0; j < half; j++) {
        const uR = real[i + j];
        const uI = imag[i + j];
        const vR = real[i + j + half] * wr - imag[i + j + half] * wi;
        const vI = real[i + j + half] * wi + imag[i + j + half] * wr;
        real[i + j] = uR + vR;
        imag[i + j] = uI + vI;
        real[i + j + half] = uR - vR;
        imag[i + j + half] = uI - vI;
        const nextWr = wr * wlenR - wi * wlenI;
        wi = wr * wlenI + wi * wlenR;
        wr = nextWr;
      }
    }
  }
  const bins = n >> 1;
  for (let i = 0; i < bins; i++) {
    out[i] = Math.hypot(real[i], imag[i]) / bins;
  }
}

function drawSpectrogram(canvas: HTMLCanvasElement, buffer: AudioBuffer): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.fillStyle = '#090b10';
  ctx.fillRect(0, 0, w, h);

  const mono = mixToMono(buffer);
  const fftSize = 256;
  const bins = fftSize >> 1;
  const windowFn = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    windowFn[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const img = ctx.createImageData(w, h);
  const real = new Float32Array(fftSize);
  const imag = new Float32Array(fftSize);
  const mag = new Float32Array(bins);
  const maxStart = Math.max(1, mono.length - fftSize);

  for (let x = 0; x < w; x++) {
    const start = Math.floor((x / w) * maxStart);
    for (let i = 0; i < fftSize; i++) {
      real[i] = (mono[start + i] ?? 0) * windowFn[i];
      imag[i] = 0;
    }
    fftMagnitude(real, imag, mag);

    for (let y = 0; y < h; y++) {
      // Log-like vertical frequency mapping to highlight 50/60 Hz hum & speech formants
      const norm = 1 - y / h;
      const bin = Math.min(bins - 1, Math.floor(Math.pow(norm, 1.55) * bins));
      const db = 20 * Math.log10(Math.max(1e-5, mag[bin]));
      const val = Math.max(0, Math.min(1, (db + 78) / 60));

      const r = Math.round(val < 0.5 ? val * 2 * 70 : 70 + (val - 0.5) * 2 * 185);
      const g = Math.round(val < 0.4 ? val * 2.5 * 40 : 40 + (val - 0.4) * 1.66 * 190);
      const b = Math.round(val < 0.5 ? 20 + val * 2 * 170 : 190 - (val - 0.5) * 2 * 110);
      const o = (y * w + x) * 4;
      img.data[o] = r;
      img.data[o + 1] = g;
      img.data[o + 2] = b;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

function applyBiquadInPlace(
  data: Float32Array,
  b0: number,
  b1: number,
  b2: number,
  a1: number,
  a2: number
): void {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < data.length; i++) {
    const x0 = data[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x0;
    y2 = y1; y1 = y0;
    data[i] = y0;
  }
}

function notchFilter(data: Float32Array, sr: number, freq: number, Q = 18): void {
  const w0 = (2 * Math.PI * freq) / sr;
  const alpha = Math.sin(w0) / (2 * Q);
  const cos = Math.cos(w0);
  const a0 = 1 + alpha;
  applyBiquadInPlace(data, 1 / a0, (-2 * cos) / a0, 1 / a0, (-2 * cos) / a0, (1 - alpha) / a0);
}

function highPassFilter(data: Float32Array, sr: number, freq: number, Q = 0.707): void {
  const w0 = (2 * Math.PI * freq) / sr;
  const alpha = Math.sin(w0) / (2 * Q);
  const cos = Math.cos(w0);
  const a0 = 1 + alpha;
  applyBiquadInPlace(
    data,
    ((1 + cos) / 2) / a0,
    (-(1 + cos)) / a0,
    ((1 + cos) / 2) / a0,
    (-2 * cos) / a0,
    (1 - alpha) / a0
  );
}

function peakingEqFilter(data: Float32Array, sr: number, freq: number, gainDb: number, Q = 1.2): void {
  if (Math.abs(gainDb) < 0.1) return;
  const A = Math.pow(10, gainDb / 40);
  const w0 = (2 * Math.PI * freq) / sr;
  const alpha = Math.sin(w0) / (2 * Q);
  const cos = Math.cos(w0);
  const a0 = 1 + alpha / A;
  applyBiquadInPlace(
    data,
    (1 + alpha * A) / a0,
    (-2 * cos) / a0,
    (1 - alpha * A) / a0,
    (-2 * cos) / a0,
    (1 - alpha / A) / a0
  );
}

function estimateNoiseFloorDb(buf: AudioBuffer): { floorDb: number; signalDb: number; peakDb: number } {
  const mono = mixToMono(buf);
  const frameSize = Math.max(256, Math.floor(buf.sampleRate * 0.025));
  const rms: number[] = [];
  let peak = 1e-6;
  for (let i = 0; i < mono.length; i += frameSize) {
    let s = 0;
    const end = Math.min(mono.length, i + frameSize);
    for (let k = i; k < end; k++) {
      const a = Math.abs(mono[k]);
      if (a > peak) peak = a;
      s += mono[k] * mono[k];
    }
    rms.push(Math.sqrt(s / Math.max(1, end - i)));
  }
  const sorted = rms.sort((a, b) => a - b);
  const floor = Math.max(1e-6, sorted[Math.floor(sorted.length * 0.15)] ?? 1e-5);
  const sig = Math.max(1e-6, sorted[Math.floor(sorted.length * 0.85)] ?? 1e-3);
  return {
    floorDb: Math.round(20 * Math.log10(floor) * 10) / 10,
    signalDb: Math.round(20 * Math.log10(sig) * 10) / 10,
    peakDb: Math.round(20 * Math.log10(peak) * 10) / 10,
  };
}

function generateNoisyVoiceDemo(durationSec = 6, sampleRate = 44100): AudioBuffer {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const len = Math.floor(durationSec * sampleRate);
  const buf = ctx.createBuffer(1, len, sampleRate);
  const d = buf.getChannelData(0);
  void ctx.close().catch(() => undefined);

  // Synthetic formant speech-like syllables + real 50 Hz mains hum + 28 Hz rumble + white hiss
  const phrases = [
    [0.4, 1.5],
    [2.1, 3.3],
    [3.9, 5.4],
  ];

  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const hum50 = 0.08 * Math.sin(2 * Math.PI * 50 * t) + 0.03 * Math.sin(2 * Math.PI * 100 * t);
    const rumble = 0.06 * Math.sin(2 * Math.PI * 28 * t);
    const hiss = (Math.random() * 2 - 1) * 0.045;

    let voice = 0;
    for (const [s, e] of phrases) {
      if (t >= s && t <= e) {
        const lt = t - s;
        const env = Math.sin(Math.PI * Math.min(1, lt / (e - s))) * (0.65 + 0.35 * Math.sin(2 * Math.PI * 4.2 * lt));
        const f0 = 145 + 22 * Math.sin(2 * Math.PI * 1.6 * lt);
        // Vowel-like formants
        const glottal =
          0.5 * Math.sin(2 * Math.PI * f0 * t) +
          0.35 * Math.sin(2 * Math.PI * f0 * 3 * t) +
          0.25 * Math.sin(2 * Math.PI * 1150 * t) * Math.sin(2 * Math.PI * 2.1 * lt) +
          0.18 * Math.sin(2 * Math.PI * 2650 * t) * Math.cos(2 * Math.PI * 3.0 * lt);
        voice += glottal * env * 0.55;
      }
    }
    d[i] = Math.max(-0.98, Math.min(0.98, voice + hum50 + rumble + hiss));
  }
  return buf;
}

export default function VoiceIsolatorTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const playCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const playStartWallRef = useRef(0);
  const playOffsetRef = useRef(0);
  const rafRef = useRef(0);

  const origWaveRef = useRef<HTMLCanvasElement | null>(null);
  const cleanWaveRef = useRef<HTMLCanvasElement | null>(null);
  const origSpecRef = useRef<HTMLCanvasElement | null>(null);
  const cleanSpecRef = useRef<HTMLCanvasElement | null>(null);

  const [origBuf, setOrigBuf] = useState<AudioBuffer | null>(null);
  const [cleanBuf, setCleanBuf] = useState<AudioBuffer | null>(null);
  const [fileName, setFileName] = useState('');

  const [strength, setStrength] = useState(65);
  const [highPass, setHighPass] = useState(true);
  const [humNotch, setHumNotch] = useState<HumNotch>(50);
  const [clarityDb, setClarityDb] = useState(4);
  const [normalize, setNormalize] = useState(true);

  const [playing, setPlaying] = useState<'none' | 'orig' | 'clean'>('none');
  const [progress, setProgress] = useState(0);
  const [wavBytes, setWavBytes] = useState(0);

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    return () => {
      cancelAnimationFrame(rafRef.current);
      try { sourceNodeRef.current?.stop(); } catch { /* noop */ }
      registryRef.current?.disposeAll();
    };
  }, []);

  const stopPlayback = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.onended = null;
        sourceNodeRef.current.stop();
      } catch {
        /* noop */
      }
      sourceNodeRef.current = null;
    }
    setPlaying('none');
  }, []);

  const playMode = useCallback((mode: 'orig' | 'clean', startOffset = 0) => {
    const buf = mode === 'orig' ? origBuf : cleanBuf;
    if (!buf) return;
    stopPlayback();

    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!playCtxRef.current || playCtxRef.current.state === 'closed') {
      playCtxRef.current = registryRef.current!.trackAudioContext(new Ctx());
    }
    const ctx = playCtxRef.current;
    if (ctx.state === 'suspended') void ctx.resume();

    const node = ctx.createBufferSource();
    node.buffer = buf;
    node.connect(ctx.destination);
    const safeOffset = Math.max(0, Math.min(buf.duration - 0.05, startOffset));
    playOffsetRef.current = safeOffset;
    playStartWallRef.current = ctx.currentTime;
    node.onended = () => {
      setPlaying('none');
      setProgress(0);
      playOffsetRef.current = 0;
    };
    node.start(0, safeOffset);
    sourceNodeRef.current = node;
    setPlaying(mode);

    const tick = () => {
      if (!playCtxRef.current || !sourceNodeRef.current) return;
      const elapsed = playOffsetRef.current + (playCtxRef.current.currentTime - playStartWallRef.current);
      setProgress(Math.max(0, Math.min(1, elapsed / buf.duration)));
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [origBuf, cleanBuf, stopPlayback]);

  const handleTogglePlay = (mode: 'orig' | 'clean') => {
    if (playing === mode) {
      stopPlayback();
      return;
    }
    const curOffset =
      playing !== 'none' && origBuf ? progress * origBuf.duration : 0;
    playMode(mode, curOffset);
  };

  const handleLoadSample = useCallback(() => {
    stopPlayback();
    const demo = generateNoisyVoiceDemo(6, 44100);
    setOrigBuf(demo);
    setFileName('noisy-voice-50hz-hum-demo.wav');
    setProgress(0);
    toast('Loaded synthetic voice + 50Hz hum + hiss demo', { description: 'Press Play Original vs Play Cleaned to hear the difference!', kind: 'success' });
  }, [stopPlayback, toast]);

  const handleFiles = useCallback(async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    stopPlayback();
    try {
      const buf = await decodeAudioFile(file);
      setOrigBuf(buf);
      setFileName(file.name);
      setProgress(0);
      toast(`Decoded ${file.name} (${buf.duration.toFixed(1)}s, ${buf.sampleRate} Hz)`, { kind: 'success' });
    } catch (err) {
      toast('Could not decode audio/video file', { description: err instanceof Error ? err.message : undefined, kind: 'error' });
    }
  }, [stopPlayback, toast]);

  // DSP chain
  useEffect(() => {
    if (!origBuf) return;
    const denoised = spectralDenoise(origBuf, strength / 100);
    const sr = denoised.sampleRate;

    let globalPeak = 1e-6;
    for (let c = 0; c < denoised.numberOfChannels; c++) {
      const ch = denoised.getChannelData(c);
      if (highPass) highPassFilter(ch, sr, 80);
      if (humNotch === 50) {
        notchFilter(ch, sr, 50, 16);
        notchFilter(ch, sr, 100, 20);
      } else if (humNotch === 60) {
        notchFilter(ch, sr, 60, 16);
        notchFilter(ch, sr, 120, 20);
      }
      if (clarityDb > 0) {
        peakingEqFilter(ch, sr, 2800, clarityDb, 1.1);
      }
      for (let i = 0; i < ch.length; i++) {
        const a = Math.abs(ch[i]);
        if (a > globalPeak) globalPeak = a;
      }
    }

    if (normalize) {
      const target = Math.pow(10, -1 / 20); // -1 dBFS limiter/normalizer
      const gain = Math.min(4, target / globalPeak);
      for (let c = 0; c < denoised.numberOfChannels; c++) {
        const ch = denoised.getChannelData(c);
        for (let i = 0; i < ch.length; i++) {
          ch[i] = Math.max(-0.99, Math.min(0.99, ch[i] * gain));
        }
      }
    }

    setCleanBuf(denoised);
    setWavBytes(denoised.length * denoised.numberOfChannels * 2 + 44);
  }, [origBuf, strength, highPass, humNotch, clarityDb, normalize]);

  // Draw waveforms + spectrograms
  useEffect(() => {
    if (origBuf && origWaveRef.current) {
      drawWaveform(origWaveRef.current, origBuf, { color: '#f59e0b', progress: playing === 'orig' ? progress : undefined });
    }
    if (cleanBuf && cleanWaveRef.current) {
      drawWaveform(cleanWaveRef.current, cleanBuf, { color: '#10b981', progress: playing === 'clean' ? progress : undefined });
    }
  }, [origBuf, cleanBuf, playing, progress]);

  useEffect(() => {
    if (origBuf && origSpecRef.current) drawSpectrogram(origSpecRef.current, origBuf);
  }, [origBuf]);

  useEffect(() => {
    if (cleanBuf && cleanSpecRef.current) drawSpectrogram(cleanSpecRef.current, cleanBuf);
  }, [cleanBuf]);

  const origStats = useMemo(() => (origBuf ? estimateNoiseFloorDb(origBuf) : null), [origBuf]);
  const cleanStats = useMemo(() => (cleanBuf ? estimateNoiseFloorDb(cleanBuf) : null), [cleanBuf]);
  const snrGain =
    origStats && cleanStats
      ? Math.round(((cleanStats.signalDb - cleanStats.floorDb) - (origStats.signalDb - origStats.floorDb)) * 10) / 10
      : 0;

  const handleExportWav = () => {
    if (!cleanBuf) return;
    const blob = encodeWav(cleanBuf);
    const stem = fileName.replace(/\.[^.]+$/, '') || 'voice-isolated';
    downloadBlob(blob, `${stem}-clean.wav`);
    toast(`Exported studio WAV (${formatBytes(blob.size)})`, { kind: 'success' });
  };

  return (
    <ToolShell
      title="Studio Voice Isolator & Noise Remover"
      description="Remove hiss, 50/60 Hz mains hum, and low rumble completely offline. Real biquad DSP chain with live A/B player, dual waveform + FFT spectrogram, and studio WAV export."
      badge="Tool #37"
      worksOfflineInstant
      onLoadSample={handleLoadSample}
      sampleLabel="Load Demo Noisy Voice"
    >
      {!origBuf ? (
        <DropZone
          accept="audio/*,video/*"
          onFiles={handleFiles}
          title="Drop a noisy audio or video recording"
          subtitle="Click 'Load Demo Noisy Voice' to hear instant 50Hz hum & hiss removal"
        />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          <div className="space-y-4">
            <SectionCard
              title="Live A/B Comparison"
              subtitle={`${fileName} • ${origBuf.duration.toFixed(1)}s • ${origBuf.sampleRate} Hz`}
              actions={
                <div className="flex gap-2">
                  <ActionButton
                    size="sm"
                    variant={playing === 'orig' ? 'danger' : 'secondary'}
                    onClick={() => handleTogglePlay('orig')}
                    icon={playing === 'orig' ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  >
                    {playing === 'orig' ? 'Stop' : 'Play Original'}
                  </ActionButton>
                  <ActionButton
                    size="sm"
                    variant={playing === 'clean' ? 'danger' : 'primary'}
                    onClick={() => handleTogglePlay('clean')}
                    icon={playing === 'clean' ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  >
                    {playing === 'clean' ? 'Stop' : 'Play Cleaned'}
                  </ActionButton>
                </div>
              }
            >
              <div className="space-y-3">
                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-amber-400">
                    <span>Original Waveform</span>
                    <span>Noise floor {origStats?.floorDb} dB</span>
                  </div>
                  <canvas ref={origWaveRef} width={760} height={88} className="w-full rounded-lg border border-[var(--border-subtle)]" />
                </div>
                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-emerald-400">
                    <span>Isolated Voice Waveform</span>
                    <span>Noise floor {cleanStats?.floorDb} dB</span>
                  </div>
                  <canvas ref={cleanWaveRef} width={760} height={88} className="w-full rounded-lg border border-[var(--border-subtle)]" />
                </div>
              </div>
            </SectionCard>

            <div className="grid gap-4 md:grid-cols-2">
              <SectionCard title="Original FFT Spectrogram" subtitle="Notice hum bar & high-freq hiss">
                <canvas ref={origSpecRef} width={360} height={140} className="w-full rounded-lg border border-[var(--border-subtle)]" />
              </SectionCard>
              <SectionCard title="Cleaned FFT Spectrogram" subtitle="Quiet black floor between phrases">
                <canvas ref={cleanSpecRef} width={360} height={140} className="w-full rounded-lg border border-[var(--border-subtle)]" />
              </SectionCard>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCard
                label="Est. SNR Gain"
                value={`${snrGain >= 0 ? '+' : ''}${snrGain} dB`}
                hint="Signal-to-noise delta"
                icon={<AudioLines className="h-3.5 w-3.5" />}
              />
              <StatCard label="Floor Drop" value={`${origStats && cleanStats ? (cleanStats.floorDb - origStats.floorDb).toFixed(1) : 0} dB`} hint="Lower is quieter" />
              <StatCard label="Output Peak" value={`${cleanStats?.peakDb ?? 0} dBFS`} hint={normalize ? 'Limited -1 dB' : 'Raw peak'} icon={<Volume2 className="h-3.5 w-3.5" />} />
              <StatCard label="WAV Export" value={formatBytes(wavBytes)} hint="16-bit PCM" />
            </div>

            <DropZone compact accept="audio/*,video/*" onFiles={handleFiles} title="Replace audio / video" subtitle="Processed privately in browser RAM" />
          </div>

          <div className="space-y-4">
            <SectionCard title="Voice Isolation DSP">
              <div className="space-y-4">
                <SliderField label="Spectral Denoise / Gate" value={strength} min={0} max={100} unit="%" onChange={setStrength} />

                <label className="flex cursor-pointer items-center justify-between text-xs text-[var(--text-secondary)]">
                  <span>High-Pass Rumble Cut (80 Hz)</span>
                  <input
                    type="checkbox"
                    checked={highPass}
                    onChange={(e) => setHighPass(e.target.checked)}
                    className="h-4 w-4 accent-indigo-500"
                  />
                </label>

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-[var(--text-secondary)]">Mains Hum Notch Filter</div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {([0, 50, 60] as HumNotch[]).map((hz) => (
                      <button
                        key={hz}
                        type="button"
                        onClick={() => setHumNotch(hz)}
                        className={`rounded-lg border py-1.5 text-xs font-medium cursor-pointer ${
                          humNotch === hz
                            ? 'border-indigo-500 bg-[var(--accent-soft)] text-indigo-400'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                        }`}
                      >
                        {hz === 0 ? 'Off' : `${hz} Hz`}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">50 Hz for India/EU/UK • 60 Hz for US/CA (+ 2nd harmonic).</p>
                </div>

                <SliderField label="Voice Clarity EQ (2.8 kHz)" value={clarityDb} min={0} max={8} step={0.5} unit=" dB" onChange={setClarityDb} />

                <label className="flex cursor-pointer items-center justify-between text-xs text-[var(--text-secondary)]">
                  <span>Normalize / Peak Limiter (-1 dBFS)</span>
                  <input
                    type="checkbox"
                    checked={normalize}
                    onChange={(e) => setNormalize(e.target.checked)}
                    className="h-4 w-4 accent-indigo-500"
                  />
                </label>
              </div>
            </SectionCard>

            <SectionCard title="Export Studio Audio">
              <div className="space-y-2">
                <ActionButton className="w-full" onClick={handleExportWav} icon={<Download className="h-4 w-4" />}>
                  Download Clean WAV ({formatBytes(wavBytes)})
                </ActionButton>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Switching Play Original ↔ Play Cleaned jumps seamlessly at the current playhead!
                </p>
              </div>
            </SectionCard>
          </div>
        </div>
      )}
    </ToolShell>
  );
}
