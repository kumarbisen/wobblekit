import {
  mixToMono,
  runEnergyVad,
  spectralDenoise,
  trimSilenceFromAudioBuffer,
  type VadSegment,
} from '../../../core/audio';

export interface PodcastTrack {
  id: string;
  name: string;
  buffer: AudioBuffer;
  gain: number;
  pan: number;
  muted: boolean;
}

export interface ChapterItem {
  id: string;
  startSec: number;
  title: string;
  summary: string;
}

export interface CleanupSettings {
  denoiseStrength: number; // 0..1
  trimSilence: boolean;
  vadThresholdRatio: number;
  minSilenceMs: number;
  paddingMs: number;
  voiceEq: boolean;
  compressorAmount: number; // 0..1
  normalizeTargetDb: number; // -6..-0.5
}

export interface CleanupStats {
  originalDuration: number;
  cleanedDuration: number;
  removedSec: number;
  removedPct: number;
  peakBeforeDb: number;
  peakAfterDb: number;
  speechSegments: number;
}

export function formatTimestamp(sec: number, style: 'yt' | 'srt' | 'vtt' = 'yt'): string {
  const s = Math.max(0, sec);
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = Math.floor(s % 60);
  const ms = Math.floor((s - Math.floor(s)) * 1000);
  const pad = (n: number, l = 2) => String(n).padStart(l, '0');
  if (style === 'yt') {
    return hh > 0 ? `${hh}:${pad(mm)}:${pad(ss)}` : `${pad(mm)}:${pad(ss)}`;
  }
  const sep = style === 'srt' ? ',' : '.';
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}${sep}${pad(ms, 3)}`;
}

function measurePeakDb(buf: AudioBuffer): number {
  let peak = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
    }
  }
  if (peak < 1e-6) return -96;
  return Math.round(20 * Math.log10(peak) * 10) / 10;
}

function normalizeBuffer(buf: AudioBuffer, targetDb: number): AudioBuffer {
  let peak = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i]);
      if (a > peak) peak = a;
    }
  }
  if (peak < 1e-5) return buf;
  const targetLin = Math.pow(10, targetDb / 20);
  const gain = Math.min(8, targetLin / peak);

  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const tmpCtx = new Ctx();
  const out = tmpCtx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
  void tmpCtx.close().catch(() => undefined);

  for (let c = 0; c < buf.numberOfChannels; c++) {
    const src = buf.getChannelData(c);
    const dst = out.getChannelData(c);
    for (let i = 0; i < src.length; i++) {
      dst[i] = Math.max(-1, Math.min(1, src[i] * gain));
    }
  }
  return out;
}

export async function mixTracksToBuffer(tracks: PodcastTrack[]): Promise<AudioBuffer> {
  const active = tracks.filter((t) => !t.muted);
  if (active.length === 0) throw new Error('All tracks are muted');

  const sampleRate = active[0].buffer.sampleRate;
  const maxDur = Math.max(...active.map((t) => t.buffer.duration));
  const length = Math.max(1, Math.ceil(maxDur * sampleRate));

  const offline = new OfflineAudioContext(2, length, sampleRate);
  for (const t of active) {
    const src = offline.createBufferSource();
    src.buffer = t.buffer;
    const gain = offline.createGain();
    gain.gain.value = t.gain;
    const pan = offline.createStereoPanner();
    pan.pan.value = Math.max(-1, Math.min(1, t.pan));
    src.connect(gain);
    gain.connect(pan);
    pan.connect(offline.destination);
    src.start(0);
  }
  return await offline.startRendering();
}

export async function runPodcastMasterChain(
  rawMix: AudioBuffer,
  settings: CleanupSettings
): Promise<{ cleaned: AudioBuffer; segments: VadSegment[]; stats: CleanupStats }> {
  const peakBeforeDb = measurePeakDb(rawMix);

  // 1. Spectral denoise + 80Hz rumble cut
  let working = settings.denoiseStrength > 0.01 ? spectralDenoise(rawMix, settings.denoiseStrength) : rawMix;

  // 2. Energy VAD
  const segments = runEnergyVad(working, {
    thresholdRatio: settings.vadThresholdRatio,
    minSilenceMs: settings.minSilenceMs,
    paddingMs: settings.paddingMs,
  });

  if (settings.trimSilence) {
    working = trimSilenceFromAudioBuffer(working, segments);
  }

  // 3. OfflineAudioContext Broadcast EQ + Compressor chain
  const offline = new OfflineAudioContext(
    working.numberOfChannels,
    Math.max(1, working.length),
    working.sampleRate
  );
  const src = offline.createBufferSource();
  src.buffer = working;
  let tail: AudioNode = src;

  if (settings.voiceEq) {
    const hp = offline.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 85;
    hp.Q.value = 0.7;

    const presence = offline.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 3200;
    presence.gain.value = 3.2;
    presence.Q.value = 1.1;

    const warmth = offline.createBiquadFilter();
    warmth.type = 'peaking';
    warmth.frequency.value = 210;
    warmth.gain.value = 1.8;
    warmth.Q.value = 0.9;

    tail.connect(hp);
    hp.connect(warmth);
    warmth.connect(presence);
    tail = presence;
  }

  if (settings.compressorAmount > 0.02) {
    const comp = offline.createDynamicsCompressor();
    comp.threshold.value = -10 - settings.compressorAmount * 22;
    comp.ratio.value = 1.5 + settings.compressorAmount * 4.5;
    comp.knee.value = 16;
    comp.attack.value = 0.006;
    comp.release.value = 0.16;
    tail.connect(comp);
    tail = comp;
  }

  tail.connect(offline.destination);
  src.start(0);
  let mastered = await offline.startRendering();

  // 4. Normalize to target peak dBFS
  mastered = normalizeBuffer(mastered, settings.normalizeTargetDb);
  const peakAfterDb = measurePeakDb(mastered);

  const removedSec = Math.max(0, rawMix.duration - mastered.duration);
  return {
    cleaned: mastered,
    segments,
    stats: {
      originalDuration: Math.round(rawMix.duration * 100) / 100,
      cleanedDuration: Math.round(mastered.duration * 100) / 100,
      removedSec: Math.round(removedSec * 100) / 100,
      removedPct: Math.round((removedSec / Math.max(0.01, rawMix.duration)) * 1000) / 10,
      peakBeforeDb,
      peakAfterDb,
      speechSegments: segments.filter((s) => s.isSpeech).length,
    },
  };
}

/**
 * Generates a realistic 2-track synthetic podcast dialogue (Host + Guest)
 * with room hum noise floor, long pauses, and 3 clear topical segments (~16s).
 */
export function generateDemoPodcastTracks(): PodcastTrack[] {
  const sr = 44100;
  const dur = 16;
  const len = sr * dur;
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const hostBuf = ctx.createBuffer(1, len, sr);
  const guestBuf = ctx.createBuffer(1, len, sr);
  void ctx.close().catch(() => undefined);

  const synthesizeVoice = (
    dst: Float32Array,
    baseFreq: number,
    windows: [number, number][]
  ) => {
    for (let i = 0; i < len; i++) {
      const t = i / sr;
      // Subtle 60Hz room hum + hiss so denoise A/B is unmistakably audible
      let sample = Math.sin(2 * Math.PI * 60 * t) * 0.018 + (Math.random() * 2 - 1) * 0.012;

      for (const [s, e] of windows) {
        if (t >= s && t <= e) {
          const syll = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4.2 * (t - s));
          const pitch = baseFreq * (1 + 0.09 * Math.sin(2 * Math.PI * 2.1 * (t - s)));
          const envIn = Math.min(1, (t - s) / 0.08);
          const envOut = Math.min(1, (e - t) / 0.08);
          const tone =
            0.35 * Math.sin(2 * Math.PI * pitch * t) +
            0.18 * Math.sin(2 * Math.PI * pitch * 2 * t) +
            0.09 * Math.sin(2 * Math.PI * pitch * 3 * t);
          sample += tone * syll * Math.min(envIn, envOut) * 0.52;
        }
      }
      dst[i] = Math.max(-0.95, Math.min(0.95, sample));
    }
  };

  synthesizeVoice(hostBuf.getChannelData(0), 132, [
    [0.5, 3.2],
    [6.6, 8.9],
    [12.1, 13.8],
  ]);
  synthesizeVoice(guestBuf.getChannelData(0), 215, [
    [3.5, 5.7],
    [9.2, 11.4],
    [14.0, 15.6],
  ]);

  return [
    { id: 'track-host', name: 'Host_Mic_RoomNoise.wav', buffer: hostBuf, gain: 0.95, pan: -0.25, muted: false },
    { id: 'track-guest', name: 'Guest_Remote_Track.wav', buffer: guestBuf, gain: 0.85, pan: 0.25, muted: false },
  ];
}

/**
 * Offline energy/pause-gap chapter detector.
 */
export function generateOfflineChapters(buf: AudioBuffer, segments: VadSegment[]): ChapterItem[] {
  const defaultTitles = [
    'Intro & Opening Hook',
    'Core Topic Deep Dive',
    'Key Takeaways & Next Steps',
    'Audience Q&A',
    'Closing Remarks',
    'Bonus Discussion',
  ];

  const pauses = segments.filter((s) => !s.isSpeech && s.duration >= 0.45 && s.start > 1.2 && s.end < buf.duration - 1.2);
  const splits: number[] = [0];
  for (const p of pauses) {
    const mid = Math.round(((p.start + p.end) / 2) * 10) / 10;
    if (mid - splits[splits.length - 1] >= Math.max(3, buf.duration / 6)) {
      splits.push(mid);
    }
  }

  // Ensure at least 2 chapters for usability
  if (splits.length === 1 && buf.duration >= 6) {
    splits.push(Math.round((buf.duration * 0.36) * 10) / 10);
    splits.push(Math.round((buf.duration * 0.72) * 10) / 10);
  }

  const mono = mixToMono(buf);
  return splits.slice(0, 8).map((startSec, i) => {
    const endSec = splits[i + 1] ?? buf.duration;
    const sIdx = Math.floor(startSec * buf.sampleRate);
    const eIdx = Math.min(mono.length, Math.floor(endSec * buf.sampleRate));
    let sum = 0;
    for (let k = sIdx; k < eIdx; k += 8) sum += mono[k] * mono[k];
    const rms = Math.sqrt(sum / Math.max(1, (eIdx - sIdx) / 8));
    return {
      id: `ch-${i + 1}`,
      startSec,
      title: defaultTitles[i] ?? `Section ${i + 1}`,
      summary: `${formatTimestamp(startSec)} – ${formatTimestamp(endSec)} (RMS ${(20 * Math.log10(Math.max(1e-4, rms))).toFixed(1)} dB)`,
    };
  });
}

export function chaptersToYouTube(chapters: ChapterItem[]): string {
  return chapters
    .sort((a, b) => a.startSec - b.startSec)
    .map((c) => `${formatTimestamp(c.startSec, 'yt')} ${c.title}`)
    .join('\n');
}

export function chaptersToSrt(chapters: ChapterItem[], totalDuration: number): string {
  const sorted = [...chapters].sort((a, b) => a.startSec - b.startSec);
  return sorted
    .map((c, idx) => {
      const end = sorted[idx + 1]?.startSec ?? totalDuration;
      return `${idx + 1}\n${formatTimestamp(c.startSec, 'srt')} --> ${formatTimestamp(end, 'srt')}\n${c.title}\n`;
    })
    .join('\n');
}

export function chaptersToVtt(chapters: ChapterItem[], totalDuration: number): string {
  const sorted = [...chapters].sort((a, b) => a.startSec - b.startSec);
  const cues = sorted
    .map((c, idx) => {
      const end = sorted[idx + 1]?.startSec ?? totalDuration;
      return `${formatTimestamp(c.startSec, 'vtt')} --> ${formatTimestamp(end, 'vtt')}\n${c.title}`;
    })
    .join('\n\n');
  return `WEBVTT\n\n${cues}\n`;
}
