import { loadPipeline, RECOMMENDED_MODELS } from './inference';
import type { ProgressInfo } from './types';

function getAudioContext(): AudioContext {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  return new Ctx();
}

export async function decodeAudioFile(file: Blob | ArrayBuffer): Promise<AudioBuffer> {
  const buf = file instanceof ArrayBuffer ? file.slice(0) : await file.arrayBuffer();
  const ctx = getAudioContext();
  try {
    return await ctx.decodeAudioData(buf);
  } finally {
    void ctx.close().catch(() => undefined);
  }
}

export function mixToMono(audioBuffer: AudioBuffer): Float32Array {
  const { numberOfChannels, length } = audioBuffer;
  const mono = new Float32Array(length);
  for (let c = 0; c < numberOfChannels; c++) {
    const ch = audioBuffer.getChannelData(c);
    for (let i = 0; i < length; i++) {
      mono[i] += ch[i] / numberOfChannels;
    }
  }
  return mono;
}

export interface BeatAnalysisResult {
  bpm: number;
  beatTimes: number[];
  onsets: number[];
  energyEnvelope: number[];
  hopSeconds: number;
}

export function detectBeatsAndOnsets(audioBuffer: AudioBuffer): BeatAnalysisResult {
  const mono = mixToMono(audioBuffer);
  const sr = audioBuffer.sampleRate;
  const frameSize = 1024;
  const hopSize = 512;
  const numFrames = Math.max(1, Math.floor((mono.length - frameSize) / hopSize));
  const energies = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSize;
    let sum = 0;
    for (let i = 0; i < frameSize; i++) {
      const s = mono[start + i];
      sum += s * s;
    }
    energies[f] = Math.sqrt(sum / frameSize);
  }

  // Positive energy flux (onset strength)
  const flux = new Float32Array(numFrames);
  let maxFlux = 0;
  for (let f = 1; f < numFrames; f++) {
    const diff = energies[f] - energies[f - 1];
    flux[f] = diff > 0 ? diff : 0;
    if (flux[f] > maxFlux) maxFlux = flux[f];
  }

  const normFlux = Array.from(flux, (v) => (maxFlux > 0 ? v / maxFlux : 0));
  const hopSeconds = hopSize / sr;

  // Adaptive peak picking for onsets
  const onsets: number[] = [];
  const minGapFrames = Math.round(0.18 / hopSeconds);
  let lastPeak = -minGapFrames;
  const win = 8;

  for (let f = win; f < numFrames - win; f++) {
    const v = normFlux[f];
    if (v < 0.22 || f - lastPeak < minGapFrames) continue;
    let mean = 0;
    for (let k = f - win; k <= f + win; k++) mean += normFlux[k];
    mean /= win * 2 + 1;
    if (v > mean * 1.65 && v >= normFlux[f - 1] && v >= normFlux[f + 1]) {
      onsets.push(Math.round(f * hopSeconds * 1000) / 1000);
      lastPeak = f;
    }
  }

  // Estimate BPM from inter-onset intervals histogram (60..190 BPM)
  const bpmBins = new Float32Array(200);
  for (let i = 0; i < onsets.length; i++) {
    for (let j = i + 1; j < Math.min(onsets.length, i + 6); j++) {
      const dt = onsets[j] - onsets[i];
      if (dt < 0.3 || dt > 1.2) continue;
      let bpm = 60 / dt;
      while (bpm < 70) bpm *= 2;
      while (bpm > 175) bpm /= 2;
      const bin = Math.round(bpm);
      if (bin >= 60 && bin < 190) {
        bpmBins[bin] += 1;
        bpmBins[bin - 1] += 0.4;
        bpmBins[bin + 1] += 0.4;
      }
    }
  }

  let bestBpm = 120;
  let bestScore = -1;
  for (let b = 60; b < 190; b++) {
    if (bpmBins[b] > bestScore) {
      bestScore = bpmBins[b];
      bestBpm = b;
    }
  }

  const beatInterval = 60 / bestBpm;
  const firstBeat = onsets[0] ?? 0;
  const beatTimes: number[] = [];
  for (let t = firstBeat; t < audioBuffer.duration; t += beatInterval) {
    beatTimes.push(Math.round(t * 1000) / 1000);
  }

  return {
    bpm: bestBpm,
    beatTimes,
    onsets,
    energyEnvelope: Array.from(energies),
    hopSeconds,
  };
}

export interface VadSegment {
  start: number;
  end: number;
  duration: number;
  isSpeech: boolean;
  rms: number;
}

export interface VadOptions {
  thresholdRatio?: number; // multiplier over noise floor (default 2.4)
  minSpeechMs?: number;
  minSilenceMs?: number;
  paddingMs?: number;
}

export function runEnergyVad(audioBuffer: AudioBuffer, opts: VadOptions = {}): VadSegment[] {
  const mono = mixToMono(audioBuffer);
  const sr = audioBuffer.sampleRate;
  const frameMs = 30;
  const frameSize = Math.max(64, Math.floor((sr * frameMs) / 1000));
  const numFrames = Math.ceil(mono.length / frameSize);
  const rmsArr = new Float32Array(numFrames);

  for (let f = 0; f < numFrames; f++) {
    const start = f * frameSize;
    const end = Math.min(mono.length, start + frameSize);
    let sum = 0;
    for (let i = start; i < end; i++) sum += mono[i] * mono[i];
    rmsArr[f] = Math.sqrt(sum / Math.max(1, end - start));
  }

  const sorted = Array.from(rmsArr).sort((a, b) => a - b);
  const noiseFloor = sorted[Math.floor(sorted.length * 0.15)] || 0.003;
  const peak = sorted[Math.floor(sorted.length * 0.95)] || 0.1;
  const threshold = Math.max(noiseFloor * (opts.thresholdRatio ?? 2.4), peak * 0.06, 0.008);

  const rawSpeech = Array.from(rmsArr, (v) => v >= threshold);
  const minSilenceFrames = Math.max(1, Math.round((opts.minSilenceMs ?? 300) / frameMs));
  const minSpeechFrames = Math.max(1, Math.round((opts.minSpeechMs ?? 150) / frameMs));

  // Bridge short silences
  let runStart = -1;
  for (let i = 0; i < rawSpeech.length; i++) {
    if (!rawSpeech[i]) {
      if (runStart === -1) runStart = i;
    } else {
      if (runStart !== -1 && i - runStart < minSilenceFrames && runStart > 0) {
        for (let k = runStart; k < i; k++) rawSpeech[k] = true;
      }
      runStart = -1;
    }
  }

  // Group into segments
  const segments: VadSegment[] = [];
  let segStart = 0;
  let cur = rawSpeech[0] ?? false;

  for (let i = 1; i <= rawSpeech.length; i++) {
    const next = i < rawSpeech.length ? rawSpeech[i] : !cur;
    if (next !== cur) {
      const len = i - segStart;
      if (cur && len < minSpeechFrames) {
        // treat tiny blips as silence
        cur = next;
        segStart = i;
        continue;
      }
      let sum = 0;
      for (let k = segStart; k < i; k++) sum += rmsArr[k];
      const pad = (opts.paddingMs ?? 60) / 1000;
      const sTime = Math.max(0, (segStart * frameMs) / 1000 - (cur ? pad : 0));
      const eTime = Math.min(audioBuffer.duration, (i * frameMs) / 1000 + (cur ? pad : 0));
      segments.push({
        start: Math.round(sTime * 1000) / 1000,
        end: Math.round(eTime * 1000) / 1000,
        duration: Math.round((eTime - sTime) * 1000) / 1000,
        isSpeech: cur,
        rms: sum / Math.max(1, len),
      });
      cur = next;
      segStart = i;
    }
  }

  return segments;
}

export function trimSilenceFromAudioBuffer(
  audioBuffer: AudioBuffer,
  segments: VadSegment[]
): AudioBuffer {
  const speechSegs = segments.filter((s) => s.isSpeech && s.end > s.start);
  if (speechSegs.length === 0) return audioBuffer;

  const sr = audioBuffer.sampleRate;
  const totalSamples = speechSegs.reduce(
    (sum, s) => sum + Math.max(0, Math.floor((s.end - s.start) * sr)),
    0
  );
  const ctx = getAudioContext();
  const out = ctx.createBuffer(audioBuffer.numberOfChannels, Math.max(1, totalSamples), sr);
  void ctx.close().catch(() => undefined);

  for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
    const src = audioBuffer.getChannelData(c);
    const dst = out.getChannelData(c);
    let writeIdx = 0;
    for (const seg of speechSegs) {
      const start = Math.max(0, Math.floor(seg.start * sr));
      const end = Math.min(src.length, Math.floor(seg.end * sr));
      const fade = Math.min(Math.floor(sr * 0.008), Math.floor((end - start) / 4));
      for (let i = start; i < end && writeIdx < dst.length; i++, writeIdx++) {
        let gain = 1;
        if (fade > 0 && i - start < fade) gain = (i - start) / fade;
        else if (fade > 0 && end - i < fade) gain = (end - i) / fade;
        dst[writeIdx] = src[i] * gain;
      }
    }
  }
  return out;
}

/**
 * Simple spectral gate / soft-threshold denoiser using overlapping time-domain frames
 * with adaptive noise floor estimation + light high-pass rumble removal.
 */
export function spectralDenoise(audioBuffer: AudioBuffer, strength = 0.65): AudioBuffer {
  const clamped = Math.max(0, Math.min(1, strength));
  const sr = audioBuffer.sampleRate;
  const ctx = getAudioContext();
  const out = ctx.createBuffer(audioBuffer.numberOfChannels, audioBuffer.length, sr);
  void ctx.close().catch(() => undefined);

  // High-pass alpha (~80 Hz)
  const rc = 1 / (2 * Math.PI * 80);
  const dt = 1 / sr;
  const hpAlpha = rc / (rc + dt);

  for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
    const src = audioBuffer.getChannelData(c);
    const dst = out.getChannelData(c);

    // 1. High-pass filter to remove DC & rumble
    const hp = new Float32Array(src.length);
    let prevIn = 0;
    let prevOut = 0;
    for (let i = 0; i < src.length; i++) {
      const y = hpAlpha * (prevOut + src[i] - prevIn);
      prevIn = src[i];
      prevOut = y;
      hp[i] = y;
    }

    // 2. Estimate noise floor from quietest 20% of 20ms frames
    const frameSize = Math.max(128, Math.floor(sr * 0.02));
    const rmsFrames: number[] = [];
    for (let i = 0; i < hp.length; i += frameSize) {
      let sum = 0;
      const end = Math.min(hp.length, i + frameSize);
      for (let k = i; k < end; k++) sum += hp[k] * hp[k];
      rmsFrames.push(Math.sqrt(sum / Math.max(1, end - i)));
    }
    const sorted = [...rmsFrames].sort((a, b) => a - b);
    const noiseFloor = sorted[Math.floor(sorted.length * 0.18)] || 0.005;
    const gateThresh = noiseFloor * (1.2 + clamped * 2.5);

    // 3. Smooth gain envelope (soft expander)
    let env = 0;
    const att = 0.04;
    const rel = 0.004;
    for (let i = 0; i < hp.length; i++) {
      const a = Math.abs(hp[i]);
      env = a > env ? env + att * (a - env) : env + rel * (a - env);
      let gain = 1;
      if (env < gateThresh) {
        const ratio = env / Math.max(gateThresh, 1e-6);
        const floor = 1 - clamped * 0.88;
        gain = Math.max(floor, ratio * ratio);
      }
      dst[i] = Math.max(-1, Math.min(1, hp[i] * gain));
    }
  }

  return out;
}

export async function renderTimePitchShift(
  audioBuffer: AudioBuffer,
  rate = 1.0,
  reverbAmount = 0.2
): Promise<AudioBuffer> {
  const safeRate = Math.max(0.4, Math.min(2.2, rate));
  const tailSec = reverbAmount > 0.02 ? 1.4 : 0.1;
  const outLength = Math.max(1, Math.ceil((audioBuffer.duration / safeRate + tailSec) * audioBuffer.sampleRate));

  const offline = new OfflineAudioContext(audioBuffer.numberOfChannels, outLength, audioBuffer.sampleRate);
  const src = offline.createBufferSource();
  src.buffer = audioBuffer;
  src.playbackRate.value = safeRate;

  const dryGain = offline.createGain();
  dryGain.gain.value = 1 - reverbAmount * 0.35;
  src.connect(dryGain);
  dryGain.connect(offline.destination);

  if (reverbAmount > 0.01) {
    const conv = offline.createConvolver();
    const irLen = Math.floor(audioBuffer.sampleRate * 1.4);
    const ir = offline.createBuffer(2, irLen, audioBuffer.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < irLen; i++) {
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 2.8);
      }
    }
    conv.buffer = ir;

    const wetGain = offline.createGain();
    wetGain.gain.value = reverbAmount * 0.65;
    src.connect(conv);
    conv.connect(wetGain);
    wetGain.connect(offline.destination);
  }

  src.start(0);
  return await offline.startRendering();
}

export function drawWaveform(
  canvas: HTMLCanvasElement,
  audioBuffer: AudioBuffer,
  opts: {
    color?: string;
    background?: string;
    markers?: number[];
    markerColor?: string;
    segments?: VadSegment[];
    progress?: number;
  } = {}
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  const mid = h / 2;

  ctx.fillStyle = opts.background ?? '#0e121b';
  ctx.fillRect(0, 0, w, h);

  // VAD highlights
  if (opts.segments) {
    for (const seg of opts.segments) {
      if (!seg.isSpeech) continue;
      const x1 = (seg.start / audioBuffer.duration) * w;
      const x2 = (seg.end / audioBuffer.duration) * w;
      ctx.fillStyle = 'rgba(16, 185, 129, 0.14)';
      ctx.fillRect(x1, 0, Math.max(1, x2 - x1), h);
    }
  }

  // Center line
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.2)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, mid);
  ctx.lineTo(w, mid);
  ctx.stroke();

  const mono = mixToMono(audioBuffer);
  const step = Math.max(1, Math.ceil(mono.length / w));
  ctx.fillStyle = opts.color ?? '#818cf8';

  for (let x = 0; x < w; x++) {
    let min = 1;
    let max = -1;
    const start = x * step;
    const end = Math.min(mono.length, start + step);
    for (let i = start; i < end; i++) {
      const s = mono[i];
      if (s < min) min = s;
      if (s > max) max = s;
    }
    const yTop = mid - max * (mid * 0.9);
    const barH = Math.max(1, (max - min) * (mid * 0.9));
    ctx.fillRect(x, yTop, 1, barH);
  }

  // Beat/onset markers
  if (opts.markers) {
    ctx.strokeStyle = opts.markerColor ?? '#f59e0b';
    ctx.lineWidth = 1;
    for (const t of opts.markers) {
      const x = (t / audioBuffer.duration) * w;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
  }

  // Playhead
  if (typeof opts.progress === 'number' && opts.progress >= 0 && opts.progress <= 1) {
    const x = opts.progress * w;
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
}

export function speakTextPreview(
  text: string,
  opts: { lang?: string; rate?: number; pitch?: number; onEnd?: () => void } = {}
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  if (opts.lang) utter.lang = opts.lang;
  utter.rate = opts.rate ?? 1.0;
  utter.pitch = opts.pitch ?? 1.0;
  if (opts.onEnd) utter.onend = opts.onEnd;
  window.speechSynthesis.speak(utter);
}

export interface TranscriptChunk {
  text: string;
  start: number;
  end: number;
}

export async function transcribeWithWhisperOrFallback(
  audioBuffer: AudioBuffer,
  opts: {
    multilingual?: boolean;
    onProgress?: (info: ProgressInfo) => void;
    useModel?: boolean;
  } = {}
): Promise<{ text: string; chunks: TranscriptChunk[]; engine: 'whisper' | 'vad-fallback' }> {
  if (opts.useModel !== false) {
    try {
      const spec = opts.multilingual ? RECOMMENDED_MODELS.whisperTinyMulti : RECOMMENDED_MODELS.whisperTiny;
      const { pipeline } = await loadPipeline(spec.task, spec.hfId, {
        modelSpec: spec,
        onProgress: opts.onProgress,
      });

      // Resample to 16 kHz mono for Whisper
      const mono = mixToMono(audioBuffer);
      let input16k = mono;
      if (audioBuffer.sampleRate !== 16000) {
        const offline = new OfflineAudioContext(
          1,
          Math.ceil(audioBuffer.duration * 16000),
          16000
        );
        const buf = offline.createBuffer(1, mono.length, audioBuffer.sampleRate);
        buf.copyToChannel(new Float32Array(mono), 0);
        const src = offline.createBufferSource();
        src.buffer = buf;
        src.connect(offline.destination);
        src.start();
        const resampled = await offline.startRendering();
        input16k = resampled.getChannelData(0);
      }

      const result = (await pipeline(input16k, {
        return_timestamps: true,
        chunk_length_s: 30,
        stride_length_s: 5,
      })) as {
        text?: string;
        chunks?: { text: string; timestamp: [number, number | null] }[];
      };

      const chunks: TranscriptChunk[] = (result.chunks ?? []).map((c) => ({
        text: c.text.trim(),
        start: c.timestamp?.[0] ?? 0,
        end: c.timestamp?.[1] ?? audioBuffer.duration,
      }));
      return {
        text: (result.text ?? '').trim(),
        chunks: chunks.length > 0 ? chunks : [{ text: (result.text ?? '').trim(), start: 0, end: audioBuffer.duration }],
        engine: 'whisper',
      };
    } catch {
      opts.onProgress?.({ progress: 100, label: 'Using instant offline VAD fallback', stage: 'fallback' });
    }
  }

  // Deterministic offline VAD fallback so tool remains immediately usable without network
  const segs = runEnergyVad(audioBuffer).filter((s) => s.isSpeech);
  const chunks: TranscriptChunk[] = segs.map((s, i) => ({
    text: `[Speech segment ${i + 1} — ${s.duration.toFixed(1)}s — enable Whisper model to transcribe]`,
    start: s.start,
    end: s.end,
  }));
  return {
    text: chunks.map((c) => c.text).join(' '),
    chunks,
    engine: 'vad-fallback',
  };
}
