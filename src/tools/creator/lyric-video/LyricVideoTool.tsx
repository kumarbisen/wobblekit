import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileText,
  Music,
  Pause,
  Play,
  Plus,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  DropZone,
  ProgressBar,
  RECOMMENDED_MODELS,
  SectionCard,
  StatCard,
  ToolShell,
  captureCanvasStreamToVideo,
  decodeAudioFile,
  detectBeatsAndOnsets,
  disposeAllPipelines,
  downloadBlob,
  downloadText,
  drawWaveform,
  encodeWav,
  generateSampleAudioBuffer,
  transcribeWithWhisperOrFallback,
  useToast,
  type BeatAnalysisResult,
} from '../../../core';

type VisualStyle = 'neon' | 'minimal' | 'glitch' | 'sunset';
type AspectKey = '9:16' | '1:1' | '16:9';

interface LyricLine {
  id: string;
  text: string;
  start: number;
  end: number;
}

const ASPECT_DIMS: Record<AspectKey, { w: number; h: number }> = {
  '9:16': { w: 540, h: 960 },
  '1:1': { w: 720, h: 720 },
  '16:9': { w: 960, h: 540 },
};

const DEMO_LYRICS = `Turn the speakers up inside the browser
Zero uploads every beat feels closer
WebGPU lights up the midnight screen
Private studio keeping every track clean
Feel the bass drop on the neon line
Local AI making every lyric shine`;

function formatLrcTime(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec - Math.floor(sec)) * 100);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function formatSrtTime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.floor((sec - Math.floor(sec)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function alignLyricsToBeats(text: string, duration: number, beatTimes: number[]): LyricLine[] {
  const rawLines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (rawLines.length === 0) return [];
  const safeDur = Math.max(2, duration);

  return rawLines.map((line, idx) => {
    const idealStart = (idx / rawLines.length) * safeDur;
    // Snap to closest beat within 0.45s if available
    let snappedStart = idealStart;
    if (beatTimes.length > 0 && idx > 0) {
      let best = beatTimes[0];
      let bestDist = Math.abs(beatTimes[0] - idealStart);
      for (const bt of beatTimes) {
        const d = Math.abs(bt - idealStart);
        if (d < bestDist) {
          bestDist = d;
          best = bt;
        }
      }
      if (bestDist <= 0.45 && best < safeDur - 0.5) snappedStart = best;
    }
    const nextIdeal = ((idx + 1) / rawLines.length) * safeDur;
    const end = Math.min(safeDur, Math.max(snappedStart + 0.4, nextIdeal));
    return {
      id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      text: line,
      start: Math.round(snappedStart * 100) / 100,
      end: Math.round(end * 100) / 100,
    };
  });
}

function renderLyricFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  timeSec: number,
  duration: number,
  lines: LyricLine[],
  beats: BeatAnalysisResult | null,
  style: VisualStyle,
  trackTitle: string
) {
  // Compute instantaneous energy & beat pulse
  let energy = 0.2;
  let beatPulse = 0;
  if (beats && beats.energyEnvelope.length > 0) {
    const frameIdx = Math.min(
      beats.energyEnvelope.length - 1,
      Math.max(0, Math.floor(timeSec / beats.hopSeconds))
    );
    energy = Math.min(1, beats.energyEnvelope[frameIdx] * 2.4);
    for (const bt of beats.beatTimes) {
      const diff = timeSec - bt;
      if (diff >= -0.02 && diff < 0.28) {
        beatPulse = Math.max(beatPulse, Math.exp(-Math.max(0, diff) * 10));
      }
    }
  }

  // Background
  const grad = ctx.createLinearGradient(0, 0, w, h);
  if (style === 'neon') {
    grad.addColorStop(0, '#09071a');
    grad.addColorStop(0.5, '#190f3b');
    grad.addColorStop(1, '#081e2c');
  } else if (style === 'sunset') {
    grad.addColorStop(0, '#1f0b2e');
    grad.addColorStop(0.5, '#7c2d12');
    grad.addColorStop(1, '#be185d');
  } else if (style === 'glitch') {
    grad.addColorStop(0, '#05080f');
    grad.addColorStop(1, '#0f172a');
  } else {
    grad.addColorStop(0, '#f8fafc');
    grad.addColorStop(1, '#e2e8f0');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Beat-reactive ambient glow
  const glowR = Math.max(w, h) * (0.45 + beatPulse * 0.22);
  const rad = ctx.createRadialGradient(w / 2, h / 2, 10, w / 2, h / 2, glowR);
  if (style === 'neon') {
    rad.addColorStop(0, `rgba(99, 102, 241, ${0.28 + beatPulse * 0.28})`);
    rad.addColorStop(1, 'rgba(0,0,0,0)');
  } else if (style === 'sunset') {
    rad.addColorStop(0, `rgba(251, 191, 36, ${0.25 + beatPulse * 0.25})`);
    rad.addColorStop(1, 'rgba(0,0,0,0)');
  } else if (style === 'glitch') {
    rad.addColorStop(0, `rgba(6, 182, 212, ${0.22 + beatPulse * 0.26})`);
    rad.addColorStop(1, 'rgba(0,0,0,0)');
  } else {
    rad.addColorStop(0, `rgba(99, 102, 241, ${0.08 + beatPulse * 0.1})`);
    rad.addColorStop(1, 'rgba(255,255,255,0)');
  }
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, w, h);

  // Floating subtle particles
  const particleCount = style === 'minimal' ? 12 : 24;
  for (let i = 0; i < particleCount; i++) {
    const px = ((Math.sin(i * 19.7 + timeSec * 0.35) * 0.5 + 0.5) * w);
    const py = ((Math.cos(i * 11.3 + timeSec * (0.25 + (i % 3) * 0.08)) * 0.5 + 0.5) * h);
    const r = 1.5 + (i % 4) + beatPulse * 2.5;
    ctx.fillStyle =
      style === 'minimal'
        ? 'rgba(15,23,42,0.08)'
        : style === 'sunset'
          ? 'rgba(254,240,138,0.28)'
          : 'rgba(165,180,252,0.32)';
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Spectrum equalizer bars at bottom
  const numBars = 28;
  const barAreaW = w * 0.72;
  const startX = (w - barAreaW) / 2;
  const barStep = barAreaW / numBars;
  const baseY = h * 0.86;
  for (let i = 0; i < numBars; i++) {
    const wave = Math.abs(Math.sin(timeSec * 5.2 + i * 0.55));
    const centerBias = 1 - Math.abs(i - numBars / 2) / (numBars / 2) * 0.5;
    const bh = Math.max(6, (wave * energy * 72 + beatPulse * 34) * centerBias);
    ctx.fillStyle =
      style === 'neon'
        ? `rgba(56, 189, 248, ${0.45 + beatPulse * 0.4})`
        : style === 'sunset'
          ? `rgba(253, 224, 71, ${0.5 + beatPulse * 0.35})`
          : style === 'glitch'
            ? i % 2 === 0
              ? 'rgba(244, 63, 94, 0.75)'
              : 'rgba(34, 211, 238, 0.75)'
            : 'rgba(79, 70, 229, 0.35)';
    ctx.fillRect(startX + i * barStep + 2, baseY - bh, Math.max(3, barStep - 4), bh);
  }

  // Track badge header
  ctx.textAlign = 'center';
  ctx.font = `600 ${Math.round(Math.min(w, h) * 0.026)}px Inter, system-ui, sans-serif`;
  ctx.fillStyle = style === 'minimal' ? 'rgba(15,23,42,0.65)' : 'rgba(226,232,240,0.72)';
  ctx.fillText(trackTitle.toUpperCase().slice(0, 32), w / 2, h * 0.09);

  // Active lyric cue
  const activeIdx = lines.findIndex((l) => timeSec >= l.start && timeSec <= l.end);
  const activeLine = activeIdx >= 0 ? lines[activeIdx] : null;
  const nextLine = activeIdx >= 0 && activeIdx + 1 < lines.length ? lines[activeIdx + 1] : null;

  if (activeLine) {
    const lineDur = Math.max(0.2, activeLine.end - activeLine.start);
    const lineProg = Math.max(0, Math.min(1, (timeSec - activeLine.start) / lineDur));
    const words = activeLine.text.split(/\s+/).filter(Boolean);
    const activeWordIdx = Math.min(words.length - 1, Math.floor(lineProg * words.length));

    const fontSize = Math.round(Math.min(w * 0.088, 62));
    ctx.font = `900 ${fontSize}px Inter, system-ui, sans-serif`;

    // Wrap into lines
    const maxLineW = w * 0.82;
    const rows: { text: string; wordIndices: number[] }[] = [];
    let curRow = '';
    let curIdx: number[] = [];
    words.forEach((word, wi) => {
      const candidate = curRow ? `${curRow} ${word}` : word;
      if (ctx.measureText(candidate).width > maxLineW && curRow) {
        rows.push({ text: curRow, wordIndices: curIdx });
        curRow = word;
        curIdx = [wi];
      } else {
        curRow = candidate;
        curIdx.push(wi);
      }
    });
    if (curRow) rows.push({ text: curRow, wordIndices: curIdx });

    const lineHeight = fontSize * 1.24;
    const blockStartY = h / 2 - ((rows.length - 1) * lineHeight) / 2;

    const scale = 1 + beatPulse * 0.055;
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(scale, scale);
    ctx.translate(-w / 2, -h / 2);

    rows.forEach((row, rIdx) => {
      const y = blockStartY + rIdx * lineHeight;
      const rowWords = row.wordIndices.map((wi) => words[wi]);
      const fullWidth = ctx.measureText(row.text).width;
      let cursorX = (w - fullWidth) / 2;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      rowWords.forEach((word, idxInRow) => {
        const wi = row.wordIndices[idxInRow];
        const isCurrent = wi === activeWordIdx;
        const isPast = wi < activeWordIdx;
        const wordW = ctx.measureText(word).width;
        const spaceW = ctx.measureText(' ').width;

        if (style === 'glitch' && (beatPulse > 0.35 || isCurrent)) {
          ctx.fillStyle = 'rgba(244,63,94,0.85)';
          ctx.fillText(word, cursorX - 3, y);
          ctx.fillStyle = 'rgba(34,211,238,0.85)';
          ctx.fillText(word, cursorX + 3, y);
        }

        if (style === 'neon' && isCurrent) {
          ctx.shadowColor = '#38bdf8';
          ctx.shadowBlur = 24;
        } else if (style === 'sunset' && isCurrent) {
          ctx.shadowColor = '#fbbf24';
          ctx.shadowBlur = 20;
        } else {
          ctx.shadowBlur = 0;
        }

        if (style === 'minimal') {
          ctx.fillStyle = isCurrent ? '#4f46e5' : isPast ? '#0f172a' : 'rgba(15,23,42,0.35)';
        } else if (style === 'sunset') {
          ctx.fillStyle = isCurrent ? '#fde047' : isPast ? '#ffffff' : 'rgba(255,255,255,0.48)';
        } else {
          ctx.fillStyle = isCurrent ? '#38bdf8' : isPast ? '#f8fafc' : 'rgba(248,250,252,0.42)';
        }

        const popOffset = isCurrent ? -6 : 0;
        ctx.fillText(word, cursorX, y + popOffset);
        ctx.shadowBlur = 0;
        cursorX += wordW + spaceW;
      });
    });
    ctx.restore();

    if (nextLine) {
      ctx.textAlign = 'center';
      ctx.font = `500 ${Math.round(fontSize * 0.38)}px Inter, system-ui, sans-serif`;
      ctx.fillStyle = style === 'minimal' ? 'rgba(15,23,42,0.42)' : 'rgba(226,232,240,0.42)';
      ctx.fillText(nextLine.text, w / 2, h * 0.72);
    }
  } else {
    ctx.textAlign = 'center';
    ctx.font = `700 ${Math.round(Math.min(w, h) * 0.05)}px Inter, system-ui, sans-serif`;
    ctx.fillStyle = style === 'minimal' ? '#334155' : 'rgba(226,232,240,0.75)';
    ctx.fillText(lines.length === 0 ? 'Add lyrics to preview' : '♪', w / 2, h / 2);
  }

  // Timeline progress bar
  const barW = w * 0.72;
  const bx = (w - barW) / 2;
  const by = h * 0.92;
  ctx.fillStyle = style === 'minimal' ? 'rgba(15,23,42,0.12)' : 'rgba(255,255,255,0.18)';
  ctx.fillRect(bx, by, barW, 4);
  ctx.fillStyle = style === 'sunset' ? '#fbbf24' : style === 'minimal' ? '#4f46e5' : '#38bdf8';
  ctx.fillRect(bx, by, barW * (duration > 0 ? Math.min(1, timeSec / duration) : 0), 4);
}

export default function LyricVideoTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const rafRef = useRef<number>(0);
  const playStartPerfRef = useRef<number>(0);
  const playOffsetRef = useRef<number>(0);
  const exportAbortRef = useRef<AbortController | null>(null);

  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [trackName, setTrackName] = useState<string>('');
  const [beatData, setBeatData] = useState<BeatAnalysisResult | null>(null);
  const [rawLyrics, setRawLyrics] = useState<string>(DEMO_LYRICS);
  const [lines, setLines] = useState<LyricLine[]>([]);

  const [visualStyle, setVisualStyle] = useState<VisualStyle>('neon');
  const [aspect, setAspect] = useState<AspectKey>('9:16');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);

  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeProgress, setTranscribeProgress] = useState(0);
  const [transcribeLabel, setTranscribeLabel] = useState('');
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);

  const dims = ASPECT_DIMS[aspect];
  const duration = audioBuffer?.duration ?? 0;

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    return () => {
      cancelAnimationFrame(rafRef.current);
      exportAbortRef.current?.abort();
      try {
        sourceNodeRef.current?.stop();
      } catch {
        /* ignore */
      }
      registryRef.current?.disposeAll();
    };
  }, []);

  const stopPlayback = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    try {
      sourceNodeRef.current?.stop();
    } catch {
      /* ignore */
    }
    sourceNodeRef.current = null;
    setIsPlaying(false);
  }, []);

  const loadAudioBuffer = useCallback(
    (buf: AudioBuffer, name: string, lyricsText?: string) => {
      stopPlayback();
      setAudioBuffer(buf);
      setTrackName(name);
      const beats = detectBeatsAndOnsets(buf);
      setBeatData(beats);
      setCurrentTime(0);
      playOffsetRef.current = 0;
      const textToAlign = lyricsText ?? rawLyrics;
      if (lyricsText !== undefined) setRawLyrics(lyricsText);
      setLines(alignLyricsToBeats(textToAlign, buf.duration, beats.beatTimes));
    },
    [rawLyrics, stopPlayback]
  );

  const handleLoadDemo = useCallback(() => {
    const buf = generateSampleAudioBuffer(12, 44100);
    loadAudioBuffer(buf, 'midnight-local-beat.wav', DEMO_LYRICS);
    toast('Demo track loaded', { description: '12s 120-BPM synth beat with auto-aligned lyrics.', kind: 'success' });
  }, [loadAudioBuffer, toast]);

  const handleFiles = useCallback(
    async (files: File[]) => {
      const file = files[0];
      if (!file) return;
      try {
        const buf = await decodeAudioFile(file);
        loadAudioBuffer(buf, file.name);
        toast('Audio decoded', {
          description: `${buf.duration.toFixed(1)}s • ${buf.sampleRate} Hz ready.`,
          kind: 'success',
        });
      } catch (err) {
        toast('Could not decode audio', {
          description: err instanceof Error ? err.message : 'Unsupported format',
          kind: 'error',
        });
      }
    },
    [loadAudioBuffer, toast]
  );

  // Draw waveform whenever audio, beatData, or currentTime changes
  useEffect(() => {
    const wc = waveCanvasRef.current;
    if (!wc || !audioBuffer) return;
    drawWaveform(wc, audioBuffer, {
      color: '#818cf8',
      background: '#0b101b',
      markers: beatData?.beatTimes ?? [],
      markerColor: 'rgba(245, 158, 11, 0.45)',
      progress: duration > 0 ? currentTime / duration : 0,
    });
  }, [audioBuffer, beatData, currentTime, duration]);

  // Draw preview canvas whenever frame parameters change
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    renderLyricFrame(ctx, c.width, c.height, currentTime, duration, lines, beatData, visualStyle, trackName || 'LYRIC STUDIO');
  }, [beatData, currentTime, dims.h, dims.w, duration, lines, trackName, visualStyle]);

  const startPlayback = useCallback(
    (fromSec = currentTime) => {
      if (!audioBuffer) return;
      stopPlayback();
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!playbackCtxRef.current || playbackCtxRef.current.state === 'closed') {
        playbackCtxRef.current = registryRef.current!.trackAudioContext(new Ctx());
      }
      const ctx = playbackCtxRef.current;
      void ctx.resume();

      const offset = fromSec >= audioBuffer.duration - 0.05 ? 0 : Math.max(0, fromSec);
      const src = ctx.createBufferSource();
      src.buffer = audioBuffer;
      src.connect(ctx.destination);
      src.onended = () => {
        if (sourceNodeRef.current === src) {
          setIsPlaying(false);
          sourceNodeRef.current = null;
        }
      };
      sourceNodeRef.current = src;
      playStartPerfRef.current = performance.now();
      playOffsetRef.current = offset;
      setIsPlaying(true);
      src.start(0, offset);

      const loop = () => {
        const elapsed = playOffsetRef.current + (performance.now() - playStartPerfRef.current) / 1000;
        if (elapsed >= audioBuffer.duration) {
          setCurrentTime(audioBuffer.duration);
          stopPlayback();
          return;
        }
        setCurrentTime(elapsed);
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    },
    [audioBuffer, currentTime, stopPlayback]
  );

  const handleAutoTranscribe = async () => {
    if (!audioBuffer) return;
    setIsTranscribing(true);
    setTranscribeProgress(0);
    setTranscribeLabel('Loading Whisper Tiny EN…');
    try {
      const res = await transcribeWithWhisperOrFallback(audioBuffer, {
        onProgress: (info) => {
          setTranscribeProgress(info.progress);
          setTranscribeLabel(info.label ?? 'Transcribing…');
        },
      });
      if (res.chunks.length > 0) {
        setLines(
          res.chunks.map((c, idx) => ({
            id: `w-${idx}-${Date.now()}`,
            text: c.text,
            start: Math.round(c.start * 100) / 100,
            end: Math.round(c.end * 100) / 100,
          }))
        );
        setRawLyrics(res.chunks.map((c) => c.text).join('\n'));
      }
      toast(res.engine === 'whisper' ? 'Whisper transcription complete' : 'Offline VAD segments generated', {
        description:
          res.engine === 'whisper'
            ? `${res.chunks.length} timed lines ready.`
            : 'Whisper unavailable offline — energy-based segments created for manual editing.',
        kind: res.engine === 'whisper' ? 'success' : 'info',
      });
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleExportVideo = async () => {
    if (!audioBuffer || !canvasRef.current) return;
    stopPlayback();
    setIsExporting(true);
    setExportProgress(0);
    const ac = new AbortController();
    exportAbortRef.current = ac;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d')!;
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
          renderLyricFrame(ctx, canvas.width, canvas.height, t, audioBuffer.duration, lines, beatData, visualStyle, trackName || 'LYRIC STUDIO');
        },
        onProgress: (p) => setExportProgress(p),
      });
      const baseName = (trackName || 'lyric-video').replace(/\.[^.]+$/, '');
      downloadBlob(res.blob, `${baseName}-${visualStyle}-${aspect.replace(':', 'x')}.${res.extension}`);
      toast('Lyric video exported!', {
        description: `${res.extension.toUpperCase()} (${(res.blob.size / (1024 * 1024)).toFixed(2)} MB) with muxed audio track.`,
        kind: 'success',
      });
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        toast('Video export failed', {
          description: err instanceof Error ? err.message : 'Recording error',
          kind: 'error',
        });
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

  const exportLrc = () => {
    const body = lines.map((l) => `[${formatLrcTime(l.start)}]${l.text}`).join('\n');
    downloadText(body, `${(trackName || 'lyrics').replace(/\.[^.]+$/, '')}.lrc`);
  };

  const exportSrt = () => {
    const body = lines
      .map((l, i) => `${i + 1}\n${formatSrtTime(l.start)} --> ${formatSrtTime(l.end)}\n${l.text}\n`)
      .join('\n');
    downloadText(body, `${(trackName || 'lyrics').replace(/\.[^.]+$/, '')}.srt`);
  };

  const exportWav = () => {
    if (!audioBuffer) return;
    downloadBlob(encodeWav(audioBuffer), `${(trackName || 'track').replace(/\.[^.]+$/, '')}.wav`);
  };

  const styleOptions: { id: VisualStyle; label: string; swatch: string }[] = [
    { id: 'neon', label: 'Neon Pulse', swatch: 'from-indigo-600 to-cyan-400' },
    { id: 'minimal', label: 'Clean Minimal', swatch: 'from-slate-200 to-indigo-500' },
    { id: 'glitch', label: 'Cyber Glitch', swatch: 'from-rose-500 to-cyan-400' },
    { id: 'sunset', label: 'Sunset Gradient', swatch: 'from-orange-500 to-pink-600' },
  ];

  const statsReady = useMemo(() => Boolean(audioBuffer && beatData), [audioBuffer, beatData]);

  return (
    <ToolShell
      title="Kinetic Lyric Video Maker"
      description="Turn any MP3/WAV into a beat-reactive kinetic lyric video with automatic BPM detection, optional Whisper transcription, and local video export."
      badge="Creator #02"
      usesWebGPU
      worksOfflineInstant
      models={[RECOMMENDED_MODELS.whisperTiny]}
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Audio"
    >
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-4">
          <SectionCard
            title="Audio & Beat Map"
            subtitle={trackName ? `${trackName} • ${duration.toFixed(1)}s` : 'Drop an MP3/WAV file or click Load Demo Audio'}
            actions={
              audioBuffer && (
                <div className="flex items-center gap-2">
                  <ActionButton variant="ghost" size="sm" onClick={exportWav} icon={<Music className="h-3.5 w-3.5" />}>
                    WAV
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    onClick={() => (isPlaying ? stopPlayback() : startPlayback())}
                    icon={isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  >
                    {isPlaying ? 'Pause' : 'Play'}
                  </ActionButton>
                </div>
              )
            }
          >
            {!audioBuffer ? (
              <DropZone
                accept="audio/*,.mp3,.wav,.ogg,.m4a"
                onFiles={(f) => void handleFiles(f)}
                title="Drop MP3 / WAV / OGG audio file"
                subtitle="Runs real onset + BPM beat detection entirely inside browser RAM"
              />
            ) : (
              <div className="space-y-3">
                <canvas
                  ref={waveCanvasRef}
                  width={760}
                  height={110}
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    const seekTo = frac * duration;
                    setCurrentTime(seekTo);
                    if (isPlaying) startPlayback(seekTo);
                  }}
                  className="h-[110px] w-full cursor-pointer rounded-lg border border-[var(--border-subtle)]"
                />
                {statsReady && beatData && (
                  <div className="grid grid-cols-3 gap-2">
                    <StatCard label="Detected BPM" value={beatData.bpm} />
                    <StatCard label="Beats Found" value={beatData.beatTimes.length} />
                    <StatCard label="Playhead" value={`${currentTime.toFixed(1)}s`} />
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2">
                  <DropZone
                    accept="audio/*,.mp3,.wav,.ogg,.m4a"
                    onFiles={(f) => void handleFiles(f)}
                    title="Replace audio track"
                    subtitle="MP3 / WAV / OGG"
                    compact
                    className="flex-1 min-w-[200px] py-3"
                  />
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    loading={isTranscribing}
                    onClick={() => void handleAutoTranscribe()}
                    icon={<Wand2 className="h-3.5 w-3.5" />}
                  >
                    Auto-Transcribe (Whisper)
                  </ActionButton>
                  <ActionButton
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      void disposeAllPipelines();
                      toast('AI model pipelines disposed', { kind: 'info' });
                    }}
                  >
                    Dispose Model
                  </ActionButton>
                </div>
                {isTranscribing && <ProgressBar value={transcribeProgress} label={transcribeLabel} />}
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Lyrics & Beat Alignment"
            subtitle="Paste lines below and click Align to Beats, or edit individual timestamps"
            actions={
              <ActionButton
                variant="secondary"
                size="sm"
                disabled={!audioBuffer}
                onClick={() => {
                  if (!audioBuffer) return;
                  setLines(alignLyricsToBeats(rawLyrics, audioBuffer.duration, beatData?.beatTimes ?? []));
                  toast('Lyrics snapped to detected beats', { kind: 'success' });
                }}
                icon={<Sparkles className="h-3.5 w-3.5" />}
              >
                Align to Beats
              </ActionButton>
            }
          >
            <textarea
              value={rawLyrics}
              onChange={(e) => setRawLyrics(e.target.value)}
              rows={5}
              placeholder="Paste lyrics, one line per beat phrase…"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-indigo-500 focus:outline-none"
            />

            {lines.length > 0 && (
              <div className="mt-3 max-h-[260px] space-y-2 overflow-auto pr-1 studio-scrollbar">
                {lines.map((line, idx) => (
                  <div
                    key={line.id}
                    className={`flex flex-wrap items-center gap-2 rounded-lg border p-2 text-xs ${
                      currentTime >= line.start && currentTime <= line.end
                        ? 'border-indigo-500/60 bg-indigo-500/10'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60'
                    }`}
                  >
                    <span className="w-5 text-center font-semibold text-[var(--text-muted)]">{idx + 1}</span>
                    <input
                      type="text"
                      value={line.text}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((p) => (p.id === line.id ? { ...p, text: e.target.value } : p))
                        )
                      }
                      className="min-w-[160px] flex-1 rounded bg-transparent px-1.5 py-1 text-[var(--text-primary)] focus:bg-[var(--bg-surface)] focus:outline-none"
                    />
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      value={line.start}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((p) => (p.id === line.id ? { ...p, start: Number(e.target.value) } : p))
                        )
                      }
                      className="w-16 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1 text-right tabular-nums"
                      aria-label="Start seconds"
                    />
                    <span className="text-[var(--text-muted)]">→</span>
                    <input
                      type="number"
                      step={0.1}
                      min={0}
                      value={line.end}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((p) => (p.id === line.id ? { ...p, end: Number(e.target.value) } : p))
                        )
                      }
                      className="w-16 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1 text-right tabular-nums"
                      aria-label="End seconds"
                    />
                    <button
                      type="button"
                      onClick={() => setLines((prev) => prev.filter((p) => p.id !== line.id))}
                      className="rounded p-1 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                      aria-label="Remove line"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setLines((prev) => {
                      const lastEnd = prev[prev.length - 1]?.end ?? 0;
                      return [
                        ...prev,
                        {
                          id: `add-${Date.now()}`,
                          text: 'New lyric line',
                          start: Math.round(lastEnd * 100) / 100,
                          end: Math.round(Math.min(duration || lastEnd + 2, lastEnd + 2) * 100) / 100,
                        },
                      ];
                    })
                  }
                  icon={<Plus className="h-3.5 w-3.5" />}
                >
                  Add Line
                </ActionButton>
              </div>
            )}
          </SectionCard>
        </div>

        <div className="lg:col-span-5 space-y-4">
          <SectionCard
            title="Live Canvas Preview"
            subtitle={`${dims.w}×${dims.h} • Real-time beat-reactive render`}
          >
            <div className="mb-3 flex flex-wrap gap-2">
              {(['9:16', '1:1', '16:9'] as AspectKey[]).map((a) => (
                <button
                  key={a}
                  type="button"
                  onClick={() => setAspect(a)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                    aspect === a
                      ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  {a}
                </button>
              ))}
            </div>

            <div className="mb-3 grid grid-cols-2 gap-2">
              {styleOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setVisualStyle(opt.id)}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-medium cursor-pointer ${
                    visualStyle === opt.id
                      ? 'border-indigo-500 bg-indigo-500/10 text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  <span className={`h-3.5 w-3.5 rounded-full bg-gradient-to-br ${opt.swatch}`} />
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-black/50 p-2">
              <canvas
                ref={canvasRef}
                width={dims.w}
                height={dims.h}
                className="max-h-[460px] max-w-full rounded-lg shadow-lg"
              />
            </div>

            {isExporting && (
              <div className="mt-3 space-y-2">
                <ProgressBar value={exportProgress} label="Rendering & muxing video stream…" />
                <ActionButton
                  variant="danger"
                  size="sm"
                  onClick={() => exportAbortRef.current?.abort()}
                  icon={<Square className="h-3.5 w-3.5" />}
                >
                  Cancel Export
                </ActionButton>
              </div>
            )}

            <div className="mt-3 flex flex-wrap gap-2">
              <ActionButton
                className="flex-1"
                disabled={!audioBuffer || isExporting}
                loading={isExporting}
                onClick={() => void handleExportVideo()}
                icon={<Download className="h-4 w-4" />}
              >
                Export Video + Audio
              </ActionButton>
              <ActionButton
                variant="secondary"
                disabled={lines.length === 0}
                onClick={exportLrc}
                icon={<FileText className="h-3.5 w-3.5" />}
              >
                LRC
              </ActionButton>
              <ActionButton
                variant="secondary"
                disabled={lines.length === 0}
                onClick={exportSrt}
                icon={<FileText className="h-3.5 w-3.5" />}
              >
                SRT
              </ActionButton>
            </div>
            <p className="mt-2 text-[11px] text-[var(--text-muted)]">
              Uses browser MediaRecorder (prefers MP4/H.264, falls back to WebM) with your real audio track mixed into the stream.
            </p>
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
