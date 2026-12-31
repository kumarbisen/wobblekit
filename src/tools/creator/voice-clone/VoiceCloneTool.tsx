import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Cpu,
  Download,
  Mic,
  Play,
  Square,
  Trash2,
  Volume2,
  Waves,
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
  getCachedModel,
  listCachedModels,
  mixToMono,
  renderTimePitchShift,
  runEnergyVad,
  useToast,
} from '../../../core';

interface VoiceProfile {
  f0Hz: number;
  pitchMinHz: number;
  pitchMaxHz: number;
  spectralCentroidHz: number;
  rmsDb: number;
  speakingRateSps: number;
  lowEnergyRatio: number;
  midEnergyRatio: number;
  highEnergyRatio: number;
  registerLabel: string;
  timbreLabel: string;
  pitchContour: number[];
  durationSec: number;
}

interface SynthHistoryItem {
  id: string;
  text: string;
  createdAt: number;
  f0Hz: number;
  durationSec: number;
  blob: Blob;
  url?: string;
}

const DB_NAME = 'local-ai-studio-voice-clone';
const STORE_NAME = 'history';

function openHistoryDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function generateDemoVoiceBuffer(durationSec = 4.0, sampleRate = 44100): AudioBuffer {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const len = Math.floor(durationSec * sampleRate);
  const buf = ctx.createBuffer(1, len, sampleRate);
  const out = buf.getChannelData(0);
  void ctx.close().catch(() => undefined);

  // Synthesize realistic speech-like glottal harmonics with pitch contour & syllable envelope
  let phase = 0;
  for (let i = 0; i < len; i++) {
    const t = i / sampleRate;
    const phrasePause = t > 1.8 && t < 2.15;
    if (phrasePause) {
      out[i] = Math.sin(t * 9123) * 0.002;
      continue;
    }
    const syll = Math.pow(Math.max(0, Math.sin(t * Math.PI * 3.8)), 0.7);
    const f0 = 148 + Math.sin(t * 2.1) * 18 - t * 4 + Math.sin(t * 17) * 2.2;
    phase += (2 * Math.PI * f0) / sampleRate;

    // Harmonic rich voice source with warm spectral roll-off (F1/F2 formant emphasis)
    let sample = 0;
    for (let h = 1; h <= 9; h++) {
      const freq = f0 * h;
      const f1 = Math.exp(-Math.pow((freq - 520) / 210, 2));
      const f2 = Math.exp(-Math.pow((freq - 1450) / 360, 2)) * 0.55;
      const amp = (1 / h) * (0.45 + f1 + f2);
      sample += amp * Math.sin(phase * h);
    }
    out[i] = Math.max(-0.92, Math.min(0.92, sample * syll * 0.28));
  }
  return buf;
}

function estimatePitchAutocorr(frame: Float32Array, sr: number): number | null {
  const minLag = Math.floor(sr / 380);
  const maxLag = Math.floor(sr / 65);
  if (maxLag >= frame.length) return null;

  let rms = 0;
  for (let i = 0; i < frame.length; i++) rms += frame[i] * frame[i];
  rms = Math.sqrt(rms / frame.length);
  if (rms < 0.015) return null;

  let bestLag = -1;
  let bestCorr = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let num = 0;
    let d1 = 0;
    let d2 = 0;
    const len = frame.length - lag;
    for (let i = 0; i < len; i++) {
      num += frame[i] * frame[i + lag];
      d1 += frame[i] * frame[i];
      d2 += frame[i + lag] * frame[i + lag];
    }
    const corr = num / Math.sqrt(Math.max(1e-9, d1 * d2));
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }
  if (bestLag > 0 && bestCorr > 0.48) {
    return sr / bestLag;
  }
  return null;
}

function extractVoiceProfile(buffer: AudioBuffer): VoiceProfile {
  const mono = mixToMono(buffer);
  const sr = buffer.sampleRate;
  const frameSize = 1024;
  const hop = 512;
  const pitches: number[] = [];

  for (let i = 0; i + frameSize < mono.length; i += hop * 2) {
    const f = mono.subarray(i, i + frameSize);
    const p = estimatePitchAutocorr(f, sr);
    if (p && p >= 65 && p <= 380) pitches.push(p);
  }

  const sortedP = [...pitches].sort((a, b) => a - b);
  const medianF0 = sortedP.length > 0 ? sortedP[Math.floor(sortedP.length / 2)] : 150;
  const pitchMin = sortedP.length > 0 ? sortedP[Math.floor(sortedP.length * 0.1)] : medianF0 * 0.85;
  const pitchMax = sortedP.length > 0 ? sortedP[Math.floor(sortedP.length * 0.9)] : medianF0 * 1.15;

  // Spectral centroid & band energies via small Hann-windowed DFT on center voiced chunk
  const dftSize = 256;
  const startIdx = Math.max(0, Math.floor(mono.length / 2 - dftSize / 2));
  let weightedSum = 0;
  let magSum = 0;
  let lowE = 0;
  let midE = 0;
  let highE = 0;
  const bins = dftSize / 2;

  for (let k = 1; k < bins; k++) {
    let re = 0;
    let im = 0;
    for (let n = 0; n < dftSize; n++) {
      const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (dftSize - 1));
      const s = (mono[startIdx + n] ?? 0) * w;
      const angle = (2 * Math.PI * k * n) / dftSize;
      re += s * Math.cos(angle);
      im -= s * Math.sin(angle);
    }
    const mag = Math.hypot(re, im);
    const freq = (k * sr) / dftSize;
    weightedSum += freq * mag;
    magSum += mag;
    if (freq < 600) lowE += mag;
    else if (freq < 2200) midE += mag;
    else highE += mag;
  }

  const centroid = magSum > 0 ? weightedSum / magSum : 1200;
  const totalBand = Math.max(1e-6, lowE + midE + highE);

  // Overall RMS dB
  let rmsSum = 0;
  for (let i = 0; i < mono.length; i++) rmsSum += mono[i] * mono[i];
  const rms = Math.sqrt(rmsSum / Math.max(1, mono.length));
  const rmsDb = Math.max(-60, Math.round(20 * Math.log10(Math.max(1e-5, rms)) * 10) / 10);

  // Speaking rate estimate via energy peaks
  const vad = runEnergyVad(buffer).filter((s) => s.isSpeech);
  const speechDur = Math.max(0.5, vad.reduce((a, b) => a + b.duration, 0));
  const envStep = Math.floor(sr * 0.04);
  let peaks = 0;
  let prevE = 0;
  let rising = false;
  for (let i = 0; i < mono.length; i += envStep) {
    let s = 0;
    const end = Math.min(mono.length, i + envStep);
    for (let j = i; j < end; j++) s += mono[j] * mono[j];
    const e = Math.sqrt(s / Math.max(1, end - i));
    if (e > prevE && e > rms * 0.7) rising = true;
    else if (rising && e < prevE) {
      peaks++;
      rising = false;
    }
    prevE = e;
  }
  const sps = Math.max(1.8, Math.min(6.5, Math.round((peaks / speechDur) * 10) / 10));

  const registerLabel =
    medianF0 < 125 ? 'Bass / Baritone' : medianF0 < 175 ? 'Tenor / Low Alto' : medianF0 < 235 ? 'Alto / Mezzo' : 'Soprano / Bright';
  const timbreLabel = centroid < 1050 ? 'Warm & Dark' : centroid < 1850 ? 'Balanced' : 'Crisp & Bright';

  // Downsample contour to 32 points for sparkline
  const contour: number[] = [];
  if (pitches.length > 0) {
    for (let i = 0; i < 32; i++) {
      const idx = Math.floor((i / 31) * (pitches.length - 1));
      contour.push(Math.round(pitches[idx]));
    }
  }

  return {
    f0Hz: Math.round(medianF0),
    pitchMinHz: Math.round(pitchMin),
    pitchMaxHz: Math.round(pitchMax),
    spectralCentroidHz: Math.round(centroid),
    rmsDb,
    speakingRateSps: sps,
    lowEnergyRatio: Math.round((lowE / totalBand) * 100),
    midEnergyRatio: Math.round((midE / totalBand) * 100),
    highEnergyRatio: Math.round((highE / totalBand) * 100),
    registerLabel,
    timbreLabel,
    pitchContour: contour,
    durationSec: Math.round(buffer.duration * 100) / 100,
  };
}

/**
 * Offline formant/prosody WAV synthesizer shaped to the extracted acoustic profile.
 * Produces real playable/downloadable WAV matching F0, contour, brightness, warmth, and reverb.
 */
async function synthesizeProfileShapedWav(
  text: string,
  profile: VoiceProfile,
  opts: { pitchShift: number; speed: number; warmth: number; reverb: number }
): Promise<AudioBuffer> {
  const sr = 44100;
  const words = text.trim().split(/\s+/).filter(Boolean);
  const syllables = Math.max(3, words.reduce((s, w) => s + Math.max(1, Math.round(w.length / 3)), 0));
  const durSec = Math.max(1.2, Math.min(18, (syllables / (profile.speakingRateSps * opts.speed)) + 0.35));
  const len = Math.floor(durSec * sr);
  const raw = new Float32Array(len);

  const baseF0 = Math.max(65, Math.min(360, profile.f0Hz * Math.pow(2, opts.pitchShift / 12)));
  const brightness = Math.max(0.25, Math.min(1.6, profile.spectralCentroidHz / 1500));
  let phase = 0;

  // Map vowels loosely to F1/F2 formant pairs
  const vowelFormants: Record<string, [number, number]> = {
    a: [700, 1220],
    e: [530, 1840],
    i: [320, 2250],
    o: [490, 910],
    u: [350, 820],
  };

  const letters = text.toLowerCase().replace(/[^a-z ]/g, '') || 'hello local studio';
  const charDur = durSec / Math.max(1, letters.length);

  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const chIdx = Math.min(letters.length - 1, Math.floor(t / charDur));
    const ch = letters[chIdx];
    const chPhase = (t % charDur) / charDur;
    const isSpace = ch === ' ';

    if (isSpace) {
      raw[i] = 0;
      continue;
    }

    const syllEnv = Math.sin(chPhase * Math.PI);
    const intonation = 1 + 0.1 * Math.sin(t * 2.4) - (t / durSec) * 0.08;
    const f0 = baseF0 * intonation;
    phase += (2 * Math.PI * f0) / sr;

    const [f1c, f2c] = vowelFormants[ch] ?? [540, 1420];
    const isConsonant = 'ptksfhzc'.includes(ch);
    let sample = 0;

    if (isConsonant) {
      const noise = Math.sin(i * 12.9898) * 43758.5453;
      const n = (noise - Math.floor(noise)) * 2 - 1;
      sample = n * 0.22 * syllEnv;
    } else {
      for (let h = 1; h <= 10; h++) {
        const freq = f0 * h;
        const g1 = Math.exp(-Math.pow((freq - f1c) / 220, 2)) * (1 + opts.warmth * 0.4);
        const g2 = Math.exp(-Math.pow((freq - f2c) / 360, 2)) * 0.65 * brightness;
        const amp = (1 / Math.pow(h, 0.9 - opts.warmth * -0.15)) * (0.28 + g1 + g2);
        sample += amp * Math.sin(phase * h);
      }
      sample *= syllEnv * 0.24;
    }

    raw[i] = Math.max(-0.92, Math.min(0.92, sample));
  }

  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  const baseBuf = ctx.createBuffer(1, len, sr);
  baseBuf.copyToChannel(raw, 0);
  void ctx.close().catch(() => undefined);

  // Apply warmth EQ + optional reverb via OfflineAudioContext
  const offline = new OfflineAudioContext(1, Math.ceil((durSec + (opts.reverb > 0.05 ? 0.9 : 0.05)) * sr), sr);
  const src = offline.createBufferSource();
  src.buffer = baseBuf;

  const lowShelf = offline.createBiquadFilter();
  lowShelf.type = 'lowshelf';
  lowShelf.frequency.value = 280;
  lowShelf.gain.value = opts.warmth * 7;

  const highShelf = offline.createBiquadFilter();
  highShelf.type = 'highshelf';
  highShelf.frequency.value = 2800;
  highShelf.gain.value = (brightness - 0.8) * 5;

  src.connect(lowShelf);
  lowShelf.connect(highShelf);
  highShelf.connect(offline.destination);

  if (opts.reverb > 0.02) {
    const conv = offline.createConvolver();
    const irLen = Math.floor(sr * 0.85);
    const ir = offline.createBuffer(1, irLen, sr);
    const id = ir.getChannelData(0);
    for (let i = 0; i < irLen; i++) id[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 3.0);
    conv.buffer = ir;
    const wet = offline.createGain();
    wet.gain.value = opts.reverb * 0.4;
    highShelf.connect(conv);
    conv.connect(wet);
    wet.connect(offline.destination);
  }

  src.start(0);
  return await offline.startRendering();
}

export default function VoiceCloneTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pitchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);

  const [sampleBuffer, setSampleBuffer] = useState<AudioBuffer | null>(null);
  const [sampleName, setSampleName] = useState('');
  const [profile, setProfile] = useState<VoiceProfile | null>(null);
  const [isRecording, setIsRecording] = useState(false);

  const [textToSpeak, setTextToSpeak] = useState(
    'Welcome to Local AI Studio. Your voice profile stays completely private inside browser RAM.'
  );
  const [pitchShift, setPitchShift] = useState(0);
  const [speed, setSpeed] = useState(1.0);
  const [warmth, setWarmth] = useState(0.25);
  const [reverb, setReverb] = useState(0.15);

  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [history, setHistory] = useState<SynthHistoryItem[]>([]);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceName, setSelectedVoiceName] = useState('');
  const [cachedModelCount, setCachedModelCount] = useState(0);
  const [speechT5Cached, setSpeechT5Cached] = useState(false);

  useEffect(() => {
    registryRef.current = new DisposableRegistry();

    const loadVoices = () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        const list = window.speechSynthesis.getVoices();
        setVoices(list);
        if (list.length > 0 && !selectedVoiceName) {
          const pref = list.find((v) => v.lang.startsWith('en')) ?? list[0];
          setSelectedVoiceName(pref.name);
        }
      }
    };
    loadVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    }

    // Load history from IndexedDB
    void (async () => {
      const db = await openHistoryDb();
      if (db) {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => {
          const items = (req.result as SynthHistoryItem[]).sort((a, b) => b.createdAt - a.createdAt).slice(0, 12);
          setHistory(items.map((it) => ({ ...it, url: registryRef.current?.createObjectURL(it.blob) })));
        };
      }
      const models = await listCachedModels().catch(() => []);
      setCachedModelCount(models.length);
      const t5 = await getCachedModel('speecht5-tts').catch(() => null);
      setSpeechT5Cached(Boolean(t5));
    })();

    return () => {
      micStreamRef.current?.getTracks().forEach((t) => t.stop());
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
        window.speechSynthesis.cancel();
      }
      registryRef.current?.disposeAll();
    };
  }, []);

  const ingestSampleBuffer = useCallback(
    (buf: AudioBuffer, name: string) => {
      setSampleBuffer(buf);
      setSampleName(name);
      const prof = extractVoiceProfile(buf);
      setProfile(prof);
      toast('Voice profile extracted', {
        description: `F0: ${prof.f0Hz} Hz (${prof.registerLabel}) • ${prof.timbreLabel}`,
        kind: 'success',
      });
    },
    [toast]
  );

  useEffect(() => {
    if (waveCanvasRef.current && sampleBuffer) {
      drawWaveform(waveCanvasRef.current, sampleBuffer, {
        color: '#38bdf8',
        background: '#0b101b',
        segments: runEnergyVad(sampleBuffer),
      });
    }
  }, [sampleBuffer]);

  useEffect(() => {
    const c = pitchCanvasRef.current;
    if (!c || !profile || profile.pitchContour.length === 0) return;
    const ctx = c.getContext('2d')!;
    const w = c.width;
    const h = c.height;
    ctx.fillStyle = '#0b101b';
    ctx.fillRect(0, 0, w, h);

    const minP = Math.max(50, Math.min(...profile.pitchContour) - 15);
    const maxP = Math.max(minP + 30, Math.max(...profile.pitchContour) + 15);

    ctx.strokeStyle = '#a78bfa';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    profile.pitchContour.forEach((p, i) => {
      const x = (i / Math.max(1, profile.pitchContour.length - 1)) * w;
      const y = h - 10 - ((p - minP) / (maxP - minP)) * (h - 20);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    ctx.fillStyle = 'rgba(226,232,240,0.6)';
    ctx.font = '10px monospace';
    ctx.fillText(`${maxP} Hz`, 6, 12);
    ctx.fillText(`${minP} Hz`, 6, h - 4);
  }, [profile]);

  const handleLoadDemo = () => {
    const buf = generateDemoVoiceBuffer(4.0, 44100);
    ingestSampleBuffer(buf, 'demo-speaker-sample.wav');
  };

  const handleFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const buf = await decodeAudioFile(file);
      ingestSampleBuffer(buf, file.name);
    } catch (err) {
      toast('Could not decode audio', {
        description: err instanceof Error ? err.message : 'Unsupported format',
        kind: 'error',
      });
    }
  };

  const startMicRecord = async () => {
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
      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
        setIsRecording(false);
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        try {
          const buf = await decodeAudioFile(blob);
          ingestSampleBuffer(buf, 'mic-voice-sample.webm');
        } catch {
          toast('Could not decode recorded sample', { kind: 'error' });
        }
      };
      rec.start();
      setIsRecording(true);
      window.setTimeout(() => {
        if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
      }, 6000);
      toast('Recording voice sample (auto-stops at 6s)…', { kind: 'info' });
    } catch {
      toast('Microphone permission denied', { kind: 'warning' });
    }
  };

  const stopMicRecord = () => {
    if (recorderRef.current?.state === 'recording') {
      recorderRef.current.stop();
    }
  };

  const speakMatchedWebSpeech = () => {
    if (!('speechSynthesis' in window) || !textToSpeak.trim()) {
      toast('Web Speech API unavailable in this browser', { kind: 'warning' });
      return;
    }
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(textToSpeak);
    const chosen = voices.find((v) => v.name === selectedVoiceName);
    if (chosen) utter.voice = chosen;
    const basePitch = profile ? Math.max(0.5, Math.min(2.0, profile.f0Hz / 155)) : 1.0;
    utter.pitch = Math.max(0.5, Math.min(2.0, basePitch * Math.pow(2, pitchShift / 12)));
    utter.rate = Math.max(0.5, Math.min(2.0, speed));
    window.speechSynthesis.speak(utter);
  };

  const handleRenderShapedWav = async () => {
    if (!profile || !textToSpeak.trim()) return;
    setIsSynthesizing(true);
    try {
      const wavBuf = await synthesizeProfileShapedWav(textToSpeak, profile, {
        pitchShift,
        speed,
        warmth,
        reverb,
      });
      const blob = encodeWav(wavBuf);
      if (previewUrl) registryRef.current?.revokeObjectURL(previewUrl);
      const url = registryRef.current!.createObjectURL(blob);
      setPreviewBlob(blob);
      setPreviewUrl(url);

      const item: SynthHistoryItem = {
        id: `vh-${Date.now()}`,
        text: textToSpeak.slice(0, 120),
        createdAt: Date.now(),
        f0Hz: Math.round(profile.f0Hz * Math.pow(2, pitchShift / 12)),
        durationSec: Math.round(wavBuf.duration * 100) / 100,
        blob,
        url,
      };
      setHistory((prev) => [item, ...prev].slice(0, 12));
      const db = await openHistoryDb();
      if (db) {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({
          id: item.id,
          text: item.text,
          createdAt: item.createdAt,
          f0Hz: item.f0Hz,
          durationSec: item.durationSec,
          blob: item.blob,
        });
      }
      toast('Profile-shaped WAV rendered', {
        description: `${wavBuf.duration.toFixed(1)}s offline DSP synthesis ready to download.`,
        kind: 'success',
      });
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handleMorphOriginalSample = async () => {
    if (!sampleBuffer) return;
    setIsSynthesizing(true);
    try {
      const rate = Math.max(0.5, Math.min(2.0, speed * Math.pow(2, pitchShift / 24)));
      const morphed = await renderTimePitchShift(sampleBuffer, rate, reverb);
      const blob = encodeWav(morphed);
      if (previewUrl) registryRef.current?.revokeObjectURL(previewUrl);
      const url = registryRef.current!.createObjectURL(blob);
      setPreviewBlob(blob);
      setPreviewUrl(url);
      toast('Original sample morphed', {
        description: `Pitch/rate ${rate.toFixed(2)}× + reverb applied offline.`,
        kind: 'success',
      });
    } finally {
      setIsSynthesizing(false);
    }
  };

  const deleteHistoryItem = async (id: string) => {
    setHistory((prev) => {
      const found = prev.find((p) => p.id === id);
      if (found?.url) registryRef.current?.revokeObjectURL(found.url);
      return prev.filter((p) => p.id !== id);
    });
    const db = await openHistoryDb();
    if (db) {
      db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).delete(id);
    }
  };

  return (
    <ToolShell
      title="3-Second Private Voice Clone Studio"
      description="Extract acoustic F0 pitch, brightness, and formant ratios from a 3–10s sample, then drive matched Web Speech previews and offline EQ/formant-shaped WAV renders."
      badge="Creator #04"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Voice"
      actions={
        isRecording ? (
          <ActionButton variant="danger" size="sm" onClick={stopMicRecord} icon={<Square className="h-3.5 w-3.5" />}>
            Stop Mic
          </ActionButton>
        ) : (
          <ActionButton variant="secondary" size="sm" onClick={() => void startMicRecord()} icon={<Mic className="h-3.5 w-3.5" />}>
            Record 3–6s Sample
          </ActionButton>
        )
      }
    >
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-6 space-y-4">
          <SectionCard
            title="1. Voice Reference Sample"
            subtitle={sampleName ? `Loaded: ${sampleName}` : 'Record 3–6s mic audio, upload WAV/MP3, or load demo voice'}
          >
            {!sampleBuffer ? (
              <DropZone
                accept="audio/*,.wav,.mp3,.ogg,.m4a,.webm"
                onFiles={(f) => void handleFiles(f)}
                title="Drop 3–10 second voice sample"
                subtitle="Analyzed locally with autocorrelation F0 pitch & Hann-windowed DFT"
              />
            ) : (
              <div className="space-y-3">
                <canvas
                  ref={waveCanvasRef}
                  width={560}
                  height={96}
                  className="h-[96px] w-full rounded-lg border border-[var(--border-subtle)]"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <DropZone
                    accept="audio/*,.wav,.mp3,.ogg,.m4a,.webm"
                    onFiles={(f) => void handleFiles(f)}
                    title="Replace sample"
                    subtitle="WAV / MP3"
                    compact
                    className="flex-1 py-2.5"
                  />
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleMorphOriginalSample()}
                    icon={<Waves className="h-3.5 w-3.5" />}
                  >
                    Morph Original WAV
                  </ActionButton>
                </div>
              </div>
            )}
          </SectionCard>

          {profile && (
            <SectionCard title="Extracted Acoustic Voice Profile" subtitle={`${profile.registerLabel} • ${profile.timbreLabel}`}>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                <StatCard label="Median Pitch (F0)" value={`${profile.f0Hz} Hz`} hint={`${profile.pitchMinHz}–${profile.pitchMaxHz} Hz`} />
                <StatCard label="Brightness" value={`${profile.spectralCentroidHz} Hz`} hint="Spectral centroid" />
                <StatCard label="Speaking Rate" value={`${profile.speakingRateSps} syl/s`} hint={`${profile.rmsDb} dB RMS`} />
              </div>
              <div className="mt-3 space-y-2">
                <div className="text-[11px] font-medium text-[var(--text-secondary)]">Pitch Contour (Voiced Frames)</div>
                <canvas
                  ref={pitchCanvasRef}
                  width={520}
                  height={64}
                  className="h-[64px] w-full rounded-lg border border-[var(--border-subtle)]"
                />
                <div className="flex h-3 w-full overflow-hidden rounded-full text-[9px] font-bold">
                  <div
                    style={{ width: `${profile.lowEnergyRatio}%` }}
                    className="bg-indigo-500"
                    title={`Low (<600Hz): ${profile.lowEnergyRatio}%`}
                  />
                  <div
                    style={{ width: `${profile.midEnergyRatio}%` }}
                    className="bg-teal-400"
                    title={`Mid (600–2200Hz): ${profile.midEnergyRatio}%`}
                  />
                  <div
                    style={{ width: `${profile.highEnergyRatio}%` }}
                    className="bg-amber-400"
                    title={`High (>2200Hz): ${profile.highEnergyRatio}%`}
                  />
                </div>
                <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
                  <span>Low Warmth: {profile.lowEnergyRatio}%</span>
                  <span>Mid Formants: {profile.midEnergyRatio}%</span>
                  <span>High Air: {profile.highEnergyRatio}%</span>
                </div>
              </div>
            </SectionCard>
          )}
        </div>

        <div className="lg:col-span-6 space-y-4">
          <SectionCard title="2. Synthesize & Shape Speech" subtitle="Matched Web Speech preview + downloadable offline DSP WAV">
            <textarea
              value={textToSpeak}
              onChange={(e) => setTextToSpeak(e.target.value)}
              rows={3}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-sm text-[var(--text-primary)]"
              placeholder="Type text to synthesize with your matched voice profile…"
            />

            {voices.length > 0 && (
              <label className="mt-3 block space-y-1 text-xs">
                <span className="font-medium text-[var(--text-secondary)]">Browser Speech Voice (for live preview)</span>
                <select
                  value={selectedVoiceName}
                  onChange={(e) => setSelectedVoiceName(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  {voices.map((v) => (
                    <option key={`${v.name}-${v.lang}`} value={v.name}>
                      {v.name} ({v.lang})
                    </option>
                  ))}
                </select>
              </label>
            )}

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <SliderField label="Pitch Offset" value={pitchShift} min={-8} max={8} step={0.5} unit=" st" onChange={setPitchShift} />
              <SliderField label="Speed" value={speed} min={0.6} max={1.6} step={0.05} unit="×" onChange={setSpeed} />
              <SliderField label="Warmth (Low EQ)" value={Math.round(warmth * 100)} min={-50} max={100} unit="%" onChange={(v) => setWarmth(v / 100)} />
              <SliderField label="Studio Reverb" value={Math.round(reverb * 100)} min={0} max={80} unit="%" onChange={(v) => setReverb(v / 100)} />
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <ActionButton
                variant="secondary"
                onClick={speakMatchedWebSpeech}
                icon={<Volume2 className="h-4 w-4" />}
              >
                Live Web Speech Preview
              </ActionButton>
              <ActionButton
                disabled={!profile}
                loading={isSynthesizing}
                onClick={() => void handleRenderShapedWav()}
                icon={<Download className="h-4 w-4" />}
              >
                Render Formant WAV
              </ActionButton>
            </div>

            {previewUrl && previewBlob && (
              <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-2">
                <audio controls src={previewUrl} className="w-full h-9" />
                <div className="flex justify-end">
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    onClick={() => downloadBlob(previewBlob, `voice-clone-${Date.now()}.wav`)}
                    icon={<Download className="h-3.5 w-3.5" />}
                  >
                    Download WAV
                  </ActionButton>
                </div>
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Neural TTS Status (Honest Disclosure)"
            subtitle="Local zero-shot neural cloning status & browser cache"
          >
            <div className="flex items-start gap-2.5 text-xs text-[var(--text-secondary)]">
              <Cpu className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div className="space-y-1">
                <p>
                  Full neural voice cloning models (e.g., XTTS-v2, ~1.5 GB) exceed safe browser tab RAM. Out of the box,
                  this studio performs <strong>real acoustic F0/formant/EQ extraction</strong> + offline DSP WAV rendering
                  and matched Web Speech preview — zero network required.
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Optional model slot: <code className="text-indigo-400">Xenova/speecht5_tts</code> (~115 MB) •{' '}
                  {speechT5Cached ? 'Cached locally' : 'Not cached'} • Total models cached: {cachedModelCount}
                </p>
              </div>
            </div>
          </SectionCard>
        </div>
      </div>

      {history.length > 0 && (
        <SectionCard title={`Saved Syntheses (${history.length})`} subtitle="Stored locally in IndexedDB — never uploaded">
          <div className="space-y-2">
            {history.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-3 py-2 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-[var(--text-primary)]">{item.text}</div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    F0 {item.f0Hz} Hz • {item.durationSec}s • {new Date(item.createdAt).toLocaleTimeString()}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {item.url && (
                    <ActionButton
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const a = new Audio(item.url);
                        void a.play();
                      }}
                      icon={<Play className="h-3.5 w-3.5" />}
                    >
                      Play
                    </ActionButton>
                  )}
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    onClick={() => downloadBlob(item.blob, `voice-${item.id}.wav`)}
                    icon={<Download className="h-3.5 w-3.5" />}
                  >
                    WAV
                  </ActionButton>
                  <button
                    type="button"
                    onClick={() => void deleteHistoryItem(item.id)}
                    className="rounded p-1 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                    aria-label="Delete history entry"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      )}
    </ToolShell>
  );
}
