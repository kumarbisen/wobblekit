import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  Download,
  FileJson,
  FileText,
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
  SliderField,
  ToolShell,
  captureCanvasStreamToVideo,
  decodeAudioFile,
  disposeAllPipelines,
  downloadBlob,
  downloadText,
  generatePortraitCanvas,
  runEnergyVad,
  transcribeWithWhisperOrFallback,
  useToast,
} from '../../../core';

type CaptionPreset = 'hormozi' | 'karaoke' | 'boxed' | 'minimal';

interface WordTiming {
  word: string;
  start: number;
  end: number;
}

interface CaptionCue {
  id: string;
  start: number;
  end: number;
  text: string;
  words: WordTiming[];
}

function buildWords(text: string, start: number, end: number): WordTiming[] {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return [];
  const totalChars = parts.reduce((sum, w) => sum + Math.max(2, w.length), 0);
  const dur = Math.max(0.2, end - start);
  let cursor = start;
  return parts.map((w, i) => {
    const share = (Math.max(2, w.length) / totalChars) * dur;
    const wEnd = i === parts.length - 1 ? end : cursor + share;
    const entry = {
      word: w,
      start: Math.round(cursor * 1000) / 1000,
      end: Math.round(wEnd * 1000) / 1000,
    };
    cursor = wEnd;
    return entry;
  });
}

function makeCue(start: number, end: number, text: string, idPrefix = 'c'): CaptionCue {
  const s = Math.round(Math.max(0, start) * 100) / 100;
  const e = Math.round(Math.max(s + 0.3, end) * 100) / 100;
  return {
    id: `${idPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    start: s,
    end: e,
    text: text.trim(),
    words: buildWords(text, s, e),
  };
}

function formatSrtTime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const ms = Math.floor((sec - Math.floor(sec)) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

function formatVttTime(sec: number): string {
  return formatSrtTime(sec).replace(',', '.');
}

const DEMO_CUES_SOURCE: [number, number, string][] = [
  [0.2, 2.8, 'Stop paying monthly just to add clean captions'],
  [2.8, 5.6, 'This studio burns subtitles right in your browser'],
  [5.6, 8.2, 'Zero watermarks zero uploads total privacy'],
  [8.2, 10.8, 'Export SRT VTT JSON or burned in video'],
];

function drawCaptionOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  cue: CaptionCue | null,
  timeSec: number,
  opts: {
    preset: CaptionPreset;
    fontSize: number;
    yPercent: number;
    textColor: string;
    accentColor: string;
    uppercase: boolean;
    maxWords: number;
    showShadow: boolean;
  }
) {
  if (!cue || cue.words.length === 0) return;

  // Pick sliding window of up to maxWords around active word
  const activeIdxRaw = cue.words.findIndex((wt) => timeSec >= wt.start && timeSec <= wt.end);
  const activeIdx = activeIdxRaw >= 0 ? activeIdxRaw : timeSec >= cue.end ? cue.words.length - 1 : 0;
  const pageSize = Math.max(2, opts.maxWords);
  const pageStart = Math.floor(activeIdx / pageSize) * pageSize;
  const visible = cue.words.slice(pageStart, pageStart + pageSize);

  const fontPx = Math.round(opts.fontSize * (w / 640));
  const weight = opts.preset === 'minimal' ? 700 : 900;
  ctx.font = `${weight} ${fontPx}px Inter, system-ui, sans-serif`;
  ctx.textBaseline = 'middle';

  const displayWords = visible.map((wt) => ({
    ...wt,
    label: opts.uppercase ? wt.word.toUpperCase() : wt.word,
    isActive: timeSec >= wt.start && timeSec <= wt.end,
    isPast: timeSec > wt.end,
  }));

  // Wrap lines cleanly within 88% width
  const maxW = w * 0.88;
  const lines: (typeof displayWords)[] = [];
  let cur: typeof displayWords = [];
  let curW = 0;
  const spaceW = ctx.measureText(' ').width * 1.15;

  for (const item of displayWords) {
    const ww = ctx.measureText(item.label).width;
    if (cur.length > 0 && curW + spaceW + ww > maxW) {
      lines.push(cur);
      cur = [item];
      curW = ww;
    } else {
      curW += (cur.length > 0 ? spaceW : 0) + ww;
      cur.push(item);
    }
  }
  if (cur.length > 0) lines.push(cur);

  const lineH = fontPx * 1.32;
  const centerY = (h * opts.yPercent) / 100;
  const startY = centerY - ((lines.length - 1) * lineH) / 2;

  // Boxed preset backdrop
  if (opts.preset === 'boxed') {
    let maxLineWidth = 0;
    for (const line of lines) {
      const lw =
        line.reduce((s, it) => s + ctx.measureText(it.label).width, 0) +
        Math.max(0, line.length - 1) * spaceW;
      if (lw > maxLineWidth) maxLineWidth = lw;
    }
    const padX = fontPx * 0.55;
    const padY = fontPx * 0.36;
    const boxW = maxLineWidth + padX * 2;
    const boxH = lines.length * lineH + padY;
    ctx.fillStyle = 'rgba(10, 12, 20, 0.84)';
    ctx.beginPath();
    ctx.roundRect((w - boxW) / 2, centerY - boxH / 2, boxW, boxH, Math.round(fontPx * 0.28));
    ctx.fill();
  }

  lines.forEach((line, lIdx) => {
    const y = startY + lIdx * lineH;
    const lineW =
      line.reduce((s, it) => s + ctx.measureText(it.label).width, 0) +
      Math.max(0, line.length - 1) * spaceW;
    let x = (w - lineW) / 2;

    for (const item of line) {
      const ww = ctx.measureText(item.label).width;

      if (opts.preset === 'hormozi' && item.isActive) {
        // Bouncy pill behind active word
        ctx.save();
        ctx.translate(x + ww / 2, y);
        ctx.scale(1.08, 1.08);
        ctx.fillStyle = opts.accentColor;
        ctx.beginPath();
        ctx.roundRect(-ww / 2 - 8, -fontPx * 0.58, ww + 16, fontPx * 1.16, 10);
        ctx.fill();
        ctx.fillStyle = '#09090b';
        ctx.textAlign = 'center';
        ctx.fillText(item.label, 0, 1);
        ctx.restore();
      } else {
        ctx.save();
        ctx.textAlign = 'left';
        if (opts.showShadow || opts.preset === 'hormozi' || opts.preset === 'minimal') {
          ctx.lineJoin = 'round';
          ctx.lineWidth = Math.max(2, Math.round(fontPx * 0.14));
          ctx.strokeStyle = 'rgba(0,0,0,0.88)';
          ctx.strokeText(item.label, x, y);
        }
        if (opts.preset === 'karaoke') {
          ctx.fillStyle = item.isActive || item.isPast ? opts.accentColor : opts.textColor;
        } else if (opts.preset === 'boxed') {
          ctx.fillStyle = item.isActive ? opts.accentColor : opts.textColor;
        } else {
          ctx.fillStyle = opts.textColor;
        }
        ctx.fillText(item.label, x, y);
        ctx.restore();
      }
      x += ww + spaceW;
    }
  });
}

function drawDemoTalkingHeadFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  portrait: HTMLCanvasElement,
  timeSec: number,
  isSpeaking: boolean
) {
  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, '#0f172a');
  grad.addColorStop(1, '#1e1b4b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Studio rim light
  const glow = ctx.createRadialGradient(w * 0.5, h * 0.42, 40, w * 0.5, h * 0.42, w * 0.58);
  glow.addColorStop(0, isSpeaking ? 'rgba(99,102,241,0.34)' : 'rgba(99,102,241,0.16)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  const bob = isSpeaking ? Math.sin(timeSec * 8) * 3 : Math.sin(timeSec * 2) * 1.5;
  const drawH = h * 0.92;
  const drawW = (portrait.width / portrait.height) * drawH;
  ctx.drawImage(portrait, (w - drawW) / 2, h - drawH + bob, drawW, drawH);

  // Subtle animated talking mouth indicator for demo clarity
  if (isSpeaking) {
    const open = (Math.sin(timeSec * 16) * 0.5 + 0.5) * 9 + 3;
    ctx.fillStyle = '#5c261c';
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h - drawH * 0.54 + bob, 14, open, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Recording badge
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.beginPath();
  ctx.roundRect(18, 18, 160, 30, 8);
  ctx.fill();
  ctx.fillStyle = '#f43f5e';
  ctx.beginPath();
  ctx.arc(34, 33, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '600 12px Inter, system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('DEMO STUDIO CLIP', 46, 33);
}

export default function AutoCaptionTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const portraitRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number>(0);
  const exportAbortRef = useRef<AbortController | null>(null);
  const demoStartPerfRef = useRef<number>(0);

  const [mode, setMode] = useState<'none' | 'demo' | 'video'>('none');
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [duration, setDuration] = useState<number>(11);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  const [cues, setCues] = useState<CaptionCue[]>([]);
  const [pasteTranscript, setPasteTranscript] = useState<string>('');
  const [multilingual, setMultilingual] = useState<boolean>(false);

  // Styling
  const [preset, setPreset] = useState<CaptionPreset>('hormozi');
  const [fontSize, setFontSize] = useState<number>(38);
  const [yPercent, setYPercent] = useState<number>(78);
  const [textColor, setTextColor] = useState<string>('#FFFFFF');
  const [accentColor, setAccentColor] = useState<string>('#FACC15');
  const [maxWords, setMaxWords] = useState<number>(4);
  const [uppercase, setUppercase] = useState<boolean>(true);
  const [showShadow, setShowShadow] = useState<boolean>(true);

  // Progress
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [transcribeProgress, setTranscribeProgress] = useState(0);
  const [transcribeLabel, setTranscribeLabel] = useState('');
  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    portraitRef.current = generatePortraitCanvas(480, 600);
    return () => {
      cancelAnimationFrame(rafRef.current);
      exportAbortRef.current?.abort();
      registryRef.current?.disposeAll();
    };
  }, []);

  const activeCue = useMemo(
    () => cues.find((c) => currentTime >= c.start && currentTime <= c.end) ?? null,
    [cues, currentTime]
  );

  // Render single frame onto preview canvas
  const renderFrame = useCallback(
    (timeSec: number) => {
      const c = canvasRef.current;
      if (!c) return;
      const ctx = c.getContext('2d');
      if (!ctx) return;

      const cue = cues.find((item) => timeSec >= item.start && timeSec <= item.end) ?? null;

      if (mode === 'video' && videoRef.current && videoRef.current.readyState >= 2) {
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(videoRef.current, 0, 0, c.width, c.height);
      } else if (portraitRef.current) {
        drawDemoTalkingHeadFrame(ctx, c.width, c.height, portraitRef.current, timeSec, Boolean(cue));
      } else {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, c.width, c.height);
      }

      drawCaptionOverlay(ctx, c.width, c.height, cue, timeSec, {
        preset,
        fontSize,
        yPercent,
        textColor,
        accentColor,
        uppercase,
        maxWords,
        showShadow,
      });
    },
    [accentColor, cues, fontSize, maxWords, mode, preset, showShadow, textColor, uppercase, yPercent]
  );

  useEffect(() => {
    renderFrame(currentTime);
  }, [currentTime, renderFrame]);

  // Playback animation loop
  useEffect(() => {
    if (!isPlaying) return;
    let alive = true;
    const tick = () => {
      if (!alive) return;
      if (mode === 'video' && videoRef.current) {
        const t = videoRef.current.currentTime;
        setCurrentTime(t);
        renderFrame(t);
        if (videoRef.current.ended) {
          setIsPlaying(false);
          return;
        }
      } else if (mode === 'demo') {
        const t = (performance.now() - demoStartPerfRef.current) / 1000;
        if (t >= duration) {
          setCurrentTime(0);
          setIsPlaying(false);
          renderFrame(0);
          return;
        }
        setCurrentTime(t);
        renderFrame(t);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(rafRef.current);
    };
  }, [duration, isPlaying, mode, renderFrame]);

  const handleLoadDemo = () => {
    if (videoUrl) registryRef.current?.revokeObjectURL(videoUrl);
    setVideoUrl(null);
    setVideoFile(null);
    setAudioBuffer(null);
    setMode('demo');
    setDuration(11);
    setCurrentTime(1.2);
    setIsPlaying(false);
    const demoCues = DEMO_CUES_SOURCE.map(([s, e, t], i) => makeCue(s, e, t, `demo-${i}`));
    setCues(demoCues);
    setPasteTranscript(DEMO_CUES_SOURCE.map((d) => d[2]).join('\n'));
    toast('Demo talking-head loaded', {
      description: 'Press Play to preview live word-highlighted burn-in captions.',
      kind: 'success',
    });
  };

  const handleVideoFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    if (videoUrl) registryRef.current?.revokeObjectURL(videoUrl);
    const url = registryRef.current!.createObjectURL(file);
    setVideoFile(file);
    setVideoUrl(url);
    setMode('video');
    setIsPlaying(false);
    setCurrentTime(0);
    setAudioBuffer(null);

    try {
      const buf = await decodeAudioFile(file);
      setAudioBuffer(buf);
      setDuration(buf.duration);
      const vad = runEnergyVad(buf).filter((s) => s.isSpeech);
      if (vad.length > 0 && cues.length === 0) {
        setCues(vad.map((s, i) => makeCue(s.start, s.end, `Speech segment ${i + 1}`, `vad-${i}`)));
      }
      toast('Video & audio track decoded', {
        description: `${buf.duration.toFixed(1)}s ready — run Whisper or paste transcript.`,
        kind: 'success',
      });
    } catch {
      toast('Video loaded (audio track could not be decoded)', {
        description: 'You can still add/edit captions and export burned-in video.',
        kind: 'warning',
      });
    }
  };

  const togglePlay = () => {
    if (mode === 'video' && videoRef.current) {
      if (isPlaying) {
        videoRef.current.pause();
        setIsPlaying(false);
      } else {
        void videoRef.current.play();
        setIsPlaying(true);
      }
    } else if (mode === 'demo') {
      if (isPlaying) {
        setIsPlaying(false);
      } else {
        demoStartPerfRef.current = performance.now() - (currentTime >= duration - 0.1 ? 0 : currentTime) * 1000;
        setIsPlaying(true);
      }
    }
  };

  const handleWhisperTranscribe = async () => {
    if (!audioBuffer) {
      toast('Audio buffer required', {
        description: 'Drop a video with an audio track to run Whisper transcription.',
        kind: 'warning',
      });
      return;
    }
    setIsTranscribing(true);
    setTranscribeProgress(0);
    setTranscribeLabel('Loading Whisper Tiny…');
    try {
      const res = await transcribeWithWhisperOrFallback(audioBuffer, {
        multilingual,
        onProgress: (info) => {
          setTranscribeProgress(info.progress);
          setTranscribeLabel(info.label ?? 'Transcribing…');
        },
      });
      const built = res.chunks.map((ch, i) => makeCue(ch.start, ch.end, ch.text, `wh-${i}`));
      setCues(built);
      setPasteTranscript(built.map((c) => c.text).join('\n'));
      toast(res.engine === 'whisper' ? 'Whisper transcription complete' : 'Offline VAD fallback ready', {
        description: `${built.length} editable cues generated.`,
        kind: res.engine === 'whisper' ? 'success' : 'info',
      });
    } finally {
      setIsTranscribing(false);
    }
  };

  const autoSegmentFromTranscript = () => {
    const rawLines = pasteTranscript
      .split(/(?<=[.!?])\s+|\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (rawLines.length === 0) return;
    const totalDur = Math.max(2, duration);
    const step = totalDur / rawLines.length;
    setCues(rawLines.map((line, idx) => makeCue(idx * step, (idx + 1) * step, line, `seg-${idx}`)));
    toast('Transcript auto-segmented', { description: `Created ${rawLines.length} timed cues.`, kind: 'success' });
  };

  const handleExportBurnedVideo = async () => {
    const canvas = canvasRef.current;
    if (!canvas || mode === 'none') return;
    setIsPlaying(false);
    setIsExporting(true);
    setExportProgress(0);

    const ac = new AbortController();
    exportAbortRef.current = ac;

    let muxCtx: AudioContext | null = null;
    let audioStream: MediaStream | null = null;
    let bufSrc: AudioBufferSourceNode | null = null;

    if (mode === 'video' && videoRef.current) {
      const v = videoRef.current;
      v.pause();
      v.currentTime = 0;
      await new Promise<void>((res) => {
        const t = window.setTimeout(res, 600);
        v.addEventListener(
          'seeked',
          () => {
            window.clearTimeout(t);
            res();
          },
          { once: true }
        );
      });
      if (audioBuffer) {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        muxCtx = registryRef.current!.trackAudioContext(new Ctx());
        const dest = muxCtx.createMediaStreamDestination();
        bufSrc = muxCtx.createBufferSource();
        bufSrc.buffer = audioBuffer;
        bufSrc.connect(dest);
        audioStream = dest.stream;
        await muxCtx.resume();
        bufSrc.start(0);
      }
      void v.play();
    }

    try {
      const res = await captureCanvasStreamToVideo(canvas, duration * 1000, {
        fps: 30,
        audioStream,
        signal: ac.signal,
        onFrame: (elapsedMs) => {
          const t =
            mode === 'video' && videoRef.current
              ? videoRef.current.currentTime
              : Math.min(duration, elapsedMs / 1000);
          renderFrame(t);
        },
        onProgress: (p) => setExportProgress(p),
      });
      const base = (videoFile?.name ?? 'captioned-demo').replace(/\.[^.]+$/, '');
      downloadBlob(res.blob, `${base}-captioned.${res.extension}`);
      toast('Burned-in video exported!', {
        description: `${res.extension.toUpperCase()} (${(res.blob.size / (1024 * 1024)).toFixed(2)} MB)`,
        kind: 'success',
      });
    } catch (err) {
      if ((err as Error).name !== 'AbortError') {
        toast('Export failed', { description: err instanceof Error ? err.message : 'Error', kind: 'error' });
      }
    } finally {
      try {
        bufSrc?.stop();
      } catch {
        /* ignore */
      }
      if (videoRef.current) videoRef.current.pause();
      if (muxCtx) void muxCtx.close().catch(() => undefined);
      setIsExporting(false);
    }
  };

  const exportSrt = () => {
    const out = cues
      .map((c, i) => `${i + 1}\n${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}\n${c.text}\n`)
      .join('\n');
    downloadText(out, 'captions.srt');
  };

  const exportVtt = () => {
    const out =
      'WEBVTT\n\n' +
      cues.map((c) => `${formatVttTime(c.start)} --> ${formatVttTime(c.end)}\n${c.text}\n`).join('\n');
    downloadText(out, 'captions.vtt', 'text/vtt;charset=utf-8');
  };

  const exportJson = () => {
    downloadText(JSON.stringify({ preset, cues }, null, 2), 'captions.json', 'application/json');
  };

  const applyPreset = (p: CaptionPreset) => {
    setPreset(p);
    if (p === 'hormozi') {
      setUppercase(true);
      setTextColor('#FFFFFF');
      setAccentColor('#FACC15');
      setMaxWords(4);
      setShowShadow(true);
    } else if (p === 'karaoke') {
      setUppercase(false);
      setTextColor('#E2E8F0');
      setAccentColor('#38BDF8');
      setMaxWords(6);
      setShowShadow(true);
    } else if (p === 'boxed') {
      setUppercase(false);
      setTextColor('#FFFFFF');
      setAccentColor('#4ADE80');
      setMaxWords(6);
      setShowShadow(false);
    } else {
      setUppercase(false);
      setTextColor('#FFFFFF');
      setAccentColor('#FFFFFF');
      setMaxWords(7);
      setShowShadow(true);
    }
  };

  return (
    <ToolShell
      title="Zero-Watermark Auto-Caption Studio"
      description="Create Hormozi-style pop, karaoke, or boxed captions locally with Whisper Tiny, edit word timings, and export burned-in video + SRT/VTT/JSON."
      badge="Creator #03"
      usesWebGPU
      worksOfflineInstant
      models={[RECOMMENDED_MODELS.whisperTiny, RECOMMENDED_MODELS.whisperTinyMulti]}
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Clip"
    >
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-7 space-y-4">
          <SectionCard
            title="Live Burn-In Preview"
            subtitle={mode === 'none' ? 'Drop a video or load the demo talking-head clip' : `${currentTime.toFixed(1)}s / ${duration.toFixed(1)}s`}
            actions={
              mode !== 'none' && (
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={togglePlay}
                  icon={isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                >
                  {isPlaying ? 'Pause' : 'Play'}
                </ActionButton>
              )
            }
          >
            {mode === 'none' ? (
              <DropZone
                accept="video/*,.mp4,.webm,.mov"
                onFiles={(f) => void handleVideoFiles(f)}
                title="Drop MP4 / WebM / MOV video"
                subtitle="Or click Load Demo Clip above to test Hormozi & Karaoke captions immediately"
              />
            ) : (
              <div className="space-y-3">
                {videoUrl && (
                  <video
                    ref={videoRef}
                    src={videoUrl}
                    onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || duration)}
                    className="hidden"
                    playsInline
                    crossOrigin="anonymous"
                  />
                )}
                <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-black">
                  <canvas
                    ref={canvasRef}
                    width={640}
                    height={360}
                    className="block max-h-[380px] w-full object-contain"
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0.1, duration)}
                  step={0.05}
                  value={currentTime}
                  onChange={(e) => {
                    const t = Number(e.target.value);
                    setCurrentTime(t);
                    if (videoRef.current) videoRef.current.currentTime = t;
                  }}
                  className="w-full cursor-pointer"
                  aria-label="Video timeline"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <DropZone
                    accept="video/*,.mp4,.webm,.mov"
                    onFiles={(f) => void handleVideoFiles(f)}
                    title="Replace video"
                    subtitle="MP4 / WebM"
                    compact
                    className="flex-1 min-w-[160px] py-2.5"
                  />
                  <label className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      checked={multilingual}
                      onChange={(e) => setMultilingual(e.target.checked)}
                      className="accent-indigo-500"
                    />
                    Multilingual
                  </label>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    loading={isTranscribing}
                    disabled={!audioBuffer}
                    onClick={() => void handleWhisperTranscribe()}
                    icon={<Wand2 className="h-3.5 w-3.5" />}
                  >
                    Run Whisper
                  </ActionButton>
                  <ActionButton
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      void disposeAllPipelines();
                      toast('Whisper pipeline cleared from RAM', { kind: 'info' });
                    }}
                  >
                    Dispose
                  </ActionButton>
                </div>
                {isTranscribing && <ProgressBar value={transcribeProgress} label={transcribeLabel} />}
              </div>
            )}
          </SectionCard>

          <SectionCard
            title={`Caption Cues (${cues.length})`}
            subtitle="Paste a transcript to auto-segment, or click timestamps to jump the playhead"
            actions={
              <ActionButton
                variant="secondary"
                size="sm"
                onClick={() =>
                  setCues((prev) => {
                    const s = prev[prev.length - 1]?.end ?? 0;
                    return [...prev, makeCue(s, Math.min(duration || s + 2.5, s + 2.5), 'New caption cue')];
                  })
                }
                icon={<Plus className="h-3.5 w-3.5" />}
              >
                Add Cue
              </ActionButton>
            }
          >
            <div className="mb-3 flex gap-2">
              <textarea
                value={pasteTranscript}
                onChange={(e) => setPasteTranscript(e.target.value)}
                rows={2}
                placeholder="Paste raw transcript lines to auto-segment across video duration…"
                className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2 text-xs text-[var(--text-primary)]"
              />
              <ActionButton
                variant="secondary"
                size="sm"
                disabled={!pasteTranscript.trim()}
                onClick={autoSegmentFromTranscript}
                icon={<Sparkles className="h-3.5 w-3.5" />}
              >
                Segment
              </ActionButton>
            </div>

            <div className="max-h-[260px] space-y-2 overflow-auto pr-1 studio-scrollbar">
              {cues.map((cue) => (
                <div
                  key={cue.id}
                  className={`flex flex-wrap items-center gap-2 rounded-lg border p-2 text-xs ${
                    activeCue?.id === cue.id
                      ? 'border-indigo-500/70 bg-indigo-500/10'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setCurrentTime(cue.start + 0.05);
                      if (videoRef.current) videoRef.current.currentTime = cue.start + 0.05;
                    }}
                    className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-indigo-400 hover:bg-indigo-500/20 cursor-pointer"
                  >
                    {cue.start.toFixed(1)}s
                  </button>
                  <input
                    type="text"
                    value={cue.text}
                    onChange={(e) =>
                      setCues((prev) =>
                        prev.map((p) =>
                          p.id === cue.id
                            ? { ...p, text: e.target.value, words: buildWords(e.target.value, p.start, p.end) }
                            : p
                        )
                      )
                    }
                    className="min-w-[160px] flex-1 bg-transparent px-1 py-0.5 text-[var(--text-primary)] focus:outline-none"
                  />
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    value={cue.start}
                    onChange={(e) =>
                      setCues((prev) =>
                        prev.map((p) => {
                          if (p.id !== cue.id) return p;
                          const s = Number(e.target.value);
                          return { ...p, start: s, words: buildWords(p.text, s, p.end) };
                        })
                      )
                    }
                    className="w-14 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1 py-0.5 text-right tabular-nums"
                  />
                  <input
                    type="number"
                    step={0.1}
                    min={0}
                    value={cue.end}
                    onChange={(e) =>
                      setCues((prev) =>
                        prev.map((p) => {
                          if (p.id !== cue.id) return p;
                          const endVal = Number(e.target.value);
                          return { ...p, end: endVal, words: buildWords(p.text, p.start, endVal) };
                        })
                      )
                    }
                    className="w-14 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1 py-0.5 text-right tabular-nums"
                  />
                  <button
                    type="button"
                    onClick={() => setCues((prev) => prev.filter((p) => p.id !== cue.id))}
                    className="rounded p-1 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                    aria-label="Delete cue"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </SectionCard>
        </div>

        <div className="lg:col-span-5 space-y-4">
          <SectionCard title="Creator Style Presets" subtitle="Customize burned-in typography & active-word animation">
            <div className="mb-4 grid grid-cols-2 gap-2">
              {(
                [
                  { id: 'hormozi', label: 'Hormozi Pop' },
                  { id: 'karaoke', label: 'Karaoke Highlight' },
                  { id: 'boxed', label: 'Boxed Subtitle' },
                  { id: 'minimal', label: 'Minimal Clean' },
                ] as { id: CaptionPreset; label: string }[]
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium cursor-pointer ${
                    preset === p.id
                      ? 'border-indigo-500 bg-indigo-500/15 text-indigo-300'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                  }`}
                >
                  <Captions className="h-3.5 w-3.5" />
                  {p.label}
                </button>
              ))}
            </div>

            <div className="space-y-3">
              <SliderField label="Font Size" value={fontSize} min={18} max={64} unit="px" onChange={setFontSize} />
              <SliderField label="Vertical Position" value={yPercent} min={15} max={90} unit="%" onChange={setYPercent} />
              <SliderField label="Max Words Per Line" value={maxWords} min={2} max={8} onChange={setMaxWords} />

              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
                  <span className="text-[var(--text-secondary)]">Text Color</span>
                  <input type="color" value={textColor} onChange={(e) => setTextColor(e.target.value)} className="h-5 w-8 cursor-pointer bg-transparent" />
                </label>
                <label className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
                  <span className="text-[var(--text-secondary)]">Accent</span>
                  <input type="color" value={accentColor} onChange={(e) => setAccentColor(e.target.value)} className="h-5 w-8 cursor-pointer bg-transparent" />
                </label>
              </div>

              <div className="flex flex-wrap gap-4 text-xs text-[var(--text-secondary)]">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={uppercase} onChange={(e) => setUppercase(e.target.checked)} className="accent-indigo-500" />
                  UPPERCASE
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={showShadow} onChange={(e) => setShowShadow(e.target.checked)} className="accent-indigo-500" />
                  Outline / Shadow
                </label>
              </div>
            </div>
          </SectionCard>

          <SectionCard title="Export" subtitle="Zero watermarks, zero server processing">
            {isExporting && (
              <div className="mb-3 space-y-2">
                <ProgressBar value={exportProgress} label="Burning captions into video…" />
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
            <div className="space-y-2">
              <ActionButton
                className="w-full"
                disabled={mode === 'none' || isExporting}
                loading={isExporting}
                onClick={() => void handleExportBurnedVideo()}
                icon={<Download className="h-4 w-4" />}
              >
                Export Burned-In Video
              </ActionButton>
              <div className="grid grid-cols-3 gap-2">
                <ActionButton
                  variant="secondary"
                  size="sm"
                  disabled={cues.length === 0}
                  onClick={exportSrt}
                  icon={<FileText className="h-3.5 w-3.5" />}
                >
                  SRT
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  disabled={cues.length === 0}
                  onClick={exportVtt}
                  icon={<FileText className="h-3.5 w-3.5" />}
                >
                  VTT
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  disabled={cues.length === 0}
                  onClick={exportJson}
                  icon={<FileJson className="h-3.5 w-3.5" />}
                >
                  JSON
                </ActionButton>
              </div>
            </div>
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
