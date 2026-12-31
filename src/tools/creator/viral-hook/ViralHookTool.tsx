import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crop,
  Download,
  Film,
  Play,
  Scissors,
  Sparkles,
  Square,
  Volume2,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  DropZone,
  ProgressBar,
  RECOMMENDED_MODELS,
  SectionCard,
  SliderField,
  StatCard,
  ToolShell,
  captureCanvasStreamToVideo,
  decodeAudioFile,
  downloadBlob,
  downloadText,
  encodeWav,
  generatePortraitCanvas,
  generateSampleAudioBuffer,
  mixToMono,
  runEnergyVad,
  transcribeWithWhisperOrFallback,
  trimSilenceFromAudioBuffer,
  useToast,
  type TranscriptChunk,
  type VadSegment,
} from '../../../core';
import {
  buildEdl,
  buildHookSrt,
  findTopViralHooks,
  getDemoViralChunks,
  type ScoredHook,
} from './hookScoring';

interface BrowserFaceDetector {
  detect: (source: ImageBitmapSource) => Promise<{ boundingBox: DOMRectReadOnly }[]>;
}

function createLongDemoAudio(durationSec = 28, sr = 44100): AudioBuffer {
  const base = generateSampleAudioBuffer(durationSec, sr);
  const data = base.getChannelData(0);
  // Carve deliberate dead-air pauses to demonstrate VAD trimming clearly
  const silences: [number, number][] = [
    [3.35, 3.8],
    [7.3, 7.8],
    [11.3, 12.6],
    [15.9, 16.5],
    [19.5, 20.4],
    [23.7, 24.2],
  ];
  for (const [s, e] of silences) {
    const i0 = Math.max(0, Math.floor(s * sr));
    const i1 = Math.min(data.length, Math.floor(e * sr));
    for (let i = i0; i < i1; i++) {
      data[i] = (Math.random() * 2 - 1) * 0.002;
    }
  }
  return base;
}

export default function ViralHookTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  if (!registryRef.current) registryRef.current = new DisposableRegistry();

  const timelineCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const portraitRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSrcRef = useRef<AudioBufferSourceNode | null>(null);
  const rafRef = useRef<number>(0);

  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [mediaName, setMediaName] = useState<string>('');
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [thresholdRatio, setThresholdRatio] = useState<number>(2.4);
  const [minSilenceMs, setMinSilenceMs] = useState<number>(300);

  const [chunks, setChunks] = useState<TranscriptChunk[]>(() => getDemoViralChunks());
  const [selectedHookId, setSelectedHookId] = useState<string | null>(null);
  const [focusX, setFocusX] = useState<number>(0.5);
  const [faceStatus, setFaceStatus] = useState<string>('Manual / Center');
  const [useWhisper, setUseWhisper] = useState<boolean>(false);

  const [playheadSec, setPlayheadSec] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [busy, setBusy] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);
  const [progressLabel, setProgressLabel] = useState<string>('');

  const vadSegments: VadSegment[] = useMemo(() => {
    if (!audioBuffer) return [];
    return runEnergyVad(audioBuffer, { thresholdRatio, minSilenceMs });
  }, [audioBuffer, thresholdRatio, minSilenceMs]);

  const hooks: ScoredHook[] = useMemo(() => {
    return findTopViralHooks(chunks, vadSegments, { minSec: 6, maxSec: 45, topK: 5 });
  }, [chunks, vadSegments]);

  const activeHook = hooks.find((h) => h.id === selectedHookId) ?? hooks[0] ?? null;

  const speechDuration = useMemo(
    () => vadSegments.filter((s) => s.isSpeech).reduce((sum, s) => sum + s.duration, 0),
    [vadSegments]
  );
  const totalDuration = audioBuffer?.duration ?? (chunks[chunks.length - 1]?.end ?? 28);
  const deadAirPct = totalDuration > 0 ? Math.max(0, Math.round((1 - speechDuration / totalDuration) * 100)) : 0;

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
    // Generate crisp landscape studio frame for demo vertical crop preview
    const c = document.createElement('canvas');
    c.width = 1280;
    c.height = 720;
    const ctx = c.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 1280, 720);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(0.55, '#1e1b4b');
    grad.addColorStop(1, '#115e59');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1280, 720);

    // Subtle studio grid
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let x = 0; x < 1280; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 720);
      ctx.stroke();
    }

    const portrait = generatePortraitCanvas(440, 580);
    ctx.drawImage(portrait, 420, 110);
    portraitRef.current = c;

    // Seed demo audio immediately so VAD timeline is live on arrival
    const demoBuf = createLongDemoAudio(28);
    setAudioBuffer(demoBuf);
    setMediaName('Demo Podcast Raw (28s)');

    return () => {
      cancelAnimationFrame(rafRef.current);
      stopAudio();
      registryRef.current?.disposeAll();
    };
  }, [stopAudio]);

  // Draw interactive VAD timeline
  useEffect(() => {
    const canvas = timelineCanvasRef.current;
    if (!canvas || !audioBuffer) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const dur = audioBuffer.duration;

    ctx.fillStyle = '#0b1020';
    ctx.fillRect(0, 0, w, h);

    // Kept (green) vs Cut (dark red) regions
    for (const seg of vadSegments) {
      const x1 = (seg.start / dur) * w;
      const x2 = (seg.end / dur) * w;
      ctx.fillStyle = seg.isSpeech ? 'rgba(16, 185, 129, 0.22)' : 'rgba(244, 63, 94, 0.16)';
      ctx.fillRect(x1, 0, Math.max(1, x2 - x1), h);
    }

    // Active hook highlight window
    if (activeHook) {
      const hx1 = (activeHook.start / dur) * w;
      const hx2 = (activeHook.end / dur) * w;
      ctx.fillStyle = 'rgba(99, 102, 241, 0.18)';
      ctx.fillRect(hx1, 0, Math.max(2, hx2 - hx1), h);
      ctx.strokeStyle = '#818cf8';
      ctx.lineWidth = 2;
      ctx.strokeRect(hx1, 1, Math.max(2, hx2 - hx1), h - 2);
    }

    // Waveform bars
    const mono = mixToMono(audioBuffer);
    const step = Math.max(1, Math.floor(mono.length / w));
    const mid = h / 2;
    for (let x = 0; x < w; x++) {
      let peak = 0;
      const s = x * step;
      for (let i = s; i < Math.min(mono.length, s + step); i += 4) {
        const a = Math.abs(mono[i]);
        if (a > peak) peak = a;
      }
      const barH = Math.max(2, peak * h * 0.85);
      const t = (x / w) * dur;
      const inSpeech = vadSegments.some((seg) => seg.isSpeech && t >= seg.start && t <= seg.end);
      ctx.fillStyle = inSpeech ? '#34d399' : '#64748b';
      ctx.fillRect(x, mid - barH / 2, 1, barH);
    }

    // Playhead
    const px = Math.min(w - 1, Math.max(0, (playheadSec / dur) * w));
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
    ctx.stroke();
  }, [activeHook, audioBuffer, playheadSec, vadSegments]);

  const drawVerticalPreview = useCallback(
    (timeSec: number) => {
      const canvas = previewCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const cw = canvas.width; // 360
      const ch = canvas.height; // 640
      ctx.fillStyle = '#090c18';
      ctx.fillRect(0, 0, cw, ch);

      const vid = videoRef.current;
      const srcEl: HTMLVideoElement | HTMLCanvasElement | null =
        videoUrl && vid && vid.readyState >= 2 ? vid : portraitRef.current;

      if (srcEl) {
        const sw = srcEl instanceof HTMLVideoElement ? srcEl.videoWidth || 1280 : srcEl.width;
        const sh = srcEl instanceof HTMLVideoElement ? srcEl.videoHeight || 720 : srcEl.height;
        const targetAspect = cw / ch;
        const cropW = Math.min(sw, sh * targetAspect);
        const maxOffset = Math.max(0, sw - cropW);
        const sx = maxOffset * focusX;
        ctx.drawImage(srcEl, sx, 0, cropW, sh, 0, 0, cw, ch);
      }

      // Subtle bottom gradient for captions
      const g = ctx.createLinearGradient(0, ch * 0.55, 0, ch);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, 'rgba(5,8,18,0.88)');
      ctx.fillStyle = g;
      ctx.fillRect(0, ch * 0.55, cw, ch * 0.45);

      // Top hook score badge
      if (activeHook) {
        ctx.fillStyle = 'rgba(79, 70, 229, 0.9)';
        ctx.beginPath();
        ctx.roundRect(18, 22, 146, 30, 15);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = '700 12px Inter, system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(`🔥 HOOK SCORE ${activeHook.score}`, 30, 41);
      }

      // Burned-in animated word-highlight caption
      const curChunk = chunks.find((c) => timeSec >= c.start && timeSec <= c.end) ??
        (activeHook ? { start: activeHook.start, end: activeHook.end, text: activeHook.text.slice(0, 110) } : null);
      if (curChunk) {
        const words = curChunk.text.split(/\s+/).filter(Boolean).slice(0, 16);
        const frac = Math.max(0, Math.min(0.999, (timeSec - curChunk.start) / Math.max(0.4, curChunk.end - curChunk.start)));
        const activeIdx = Math.floor(frac * words.length);

        ctx.font = '800 24px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        const lines: { word: string; idx: number }[][] = [];
        let line: { word: string; idx: number }[] = [];
        let widthAcc = 0;
        words.forEach((word, idx) => {
          const ww = ctx.measureText(word + ' ').width;
          if (widthAcc + ww > cw - 44 && line.length > 0) {
            lines.push(line);
            line = [];
            widthAcc = 0;
          }
          line.push({ word, idx });
          widthAcc += ww;
        });
        if (line.length > 0) lines.push(line);

        const shown = lines.slice(-3);
        const baseY = ch - 96 - (shown.length - 1) * 32;
        shown.forEach((ln, li) => {
          const fullLine = ln.map((x) => x.word).join(' ');
          const totalW = ctx.measureText(fullLine).width;
          let xCursor = (cw - totalW) / 2;
          ctx.textAlign = 'left';
          ln.forEach(({ word, idx }) => {
            const isCur = idx === activeIdx;
            if (isCur) {
              const ww = ctx.measureText(word).width;
              ctx.fillStyle = '#facc15';
              ctx.beginPath();
              ctx.roundRect(xCursor - 5, baseY + li * 32 - 22, ww + 10, 29, 6);
              ctx.fill();
              ctx.fillStyle = '#0f172a';
            } else {
              ctx.fillStyle = '#f8fafc';
              ctx.shadowColor = 'rgba(0,0,0,0.85)';
              ctx.shadowBlur = 8;
            }
            ctx.fillText(word, xCursor, baseY + li * 32);
            ctx.shadowBlur = 0;
            xCursor += ctx.measureText(word + ' ').width;
          });
        });
      }

      // Vertical focus guide marker
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.font = '500 10px ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(`9:16 CROP X: ${Math.round(focusX * 100)}% • ${timeSec.toFixed(1)}s`, cw / 2, ch - 18);
    },
    [activeHook, chunks, focusX, videoUrl]
  );

  useEffect(() => {
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      if (isPlaying) {
        setPlayheadSec((prev) => {
          const endBound = activeHook ? activeHook.end : totalDuration;
          const next = prev + dt;
          if (next >= endBound) {
            stopAudio();
            return activeHook ? activeHook.start : 0;
          }
          return next;
        });
      }
      drawVerticalPreview(playheadSec);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [activeHook, drawVerticalPreview, isPlaying, playheadSec, stopAudio, totalDuration]);

  const handleLoadDemo = () => {
    stopAudio();
    if (videoUrl) {
      registryRef.current?.revokeObjectURL(videoUrl);
      setVideoUrl(null);
    }
    const buf = createLongDemoAudio(28);
    setAudioBuffer(buf);
    setMediaName('Demo Podcast Raw (28s)');
    setChunks(getDemoViralChunks());
    setSelectedHookId(null);
    setPlayheadSec(3.8);
    toast('Loaded demo podcast with dead air & transcript', { kind: 'success' });
  };

  const handleFileDrop = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    stopAudio();
    if (videoUrl) registryRef.current?.revokeObjectURL(videoUrl);
    if (file.type.startsWith('video/')) {
      setVideoUrl(registryRef.current!.createObjectURL(file));
    } else {
      setVideoUrl(null);
    }
    setMediaName(file.name);
    try {
      const buf = await decodeAudioFile(file);
      setAudioBuffer(buf);
      const vadChunks = runEnergyVad(buf, { thresholdRatio, minSilenceMs })
        .filter((s) => s.isSpeech)
        .map((s, i) => ({
          start: s.start,
          end: s.end,
          text: `Speech segment ${i + 1} (${s.duration.toFixed(1)}s) — edit or run Whisper.`,
        }));
      setChunks(vadChunks);
      setPlayheadSec(0);
      toast(`Decoded ${file.name} — found ${vadChunks.length} speech segments`, { kind: 'success' });
    } catch (err) {
      toast('Could not decode audio stream', {
        description: err instanceof Error ? err.message : 'Unsupported format',
        kind: 'error',
      });
    }
  };

  const handleTranscribe = async () => {
    if (!audioBuffer) return;
    setBusy(true);
    setProgress(10);
    setProgressLabel(useWhisper ? 'Loading Whisper Tiny…' : 'Running offline VAD segmentation…');
    try {
      const res = await transcribeWithWhisperOrFallback(audioBuffer, {
        useModel: useWhisper,
        onProgress: (info) => {
          setProgress(info.progress);
          setProgressLabel(info.label ?? 'Transcribing…');
        },
      });
      setChunks(res.chunks);
      setSelectedHookId(null);
      toast(
        res.engine === 'whisper'
          ? `Transcribed ${res.chunks.length} chunks with Whisper`
          : `Detected ${res.chunks.length} speech chunks offline`,
        { kind: 'success' }
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAutoCenterFace = async () => {
    const win = window as unknown as { FaceDetector?: new () => BrowserFaceDetector };
    const srcEl = videoUrl && videoRef.current && videoRef.current.readyState >= 2 ? videoRef.current : portraitRef.current;
    if (!srcEl) return;

    if (typeof win.FaceDetector === 'function') {
      try {
        const detector = new win.FaceDetector();
        const faces = await detector.detect(srcEl);
        if (faces.length > 0) {
          const box = faces[0].boundingBox;
          const sw = srcEl instanceof HTMLVideoElement ? srcEl.videoWidth || 1 : srcEl.width;
          const cx = Math.max(0, Math.min(1, (box.x + box.width / 2) / sw));
          setFocusX(cx);
          setFaceStatus(`FaceDetector (${Math.round(cx * 100)}%)`);
          toast('Auto-centered vertical crop on detected face', { kind: 'success' });
          return;
        }
      } catch {
        /* fallback below */
      }
    }
    setFocusX(0.5);
    setFaceStatus('Center Heuristic (FaceDetector unavailable)');
    toast('Centered crop at 50%', {
      description: 'Browser FaceDetector API is not available here — drag preview or slider to adjust.',
      kind: 'info',
    });
  };

  const togglePlayHook = () => {
    if (isPlaying) {
      stopAudio();
      return;
    }
    if (!audioBuffer) return;
    const startAt = activeHook ? activeHook.start : playheadSec;
    const dur = activeHook ? activeHook.duration : Math.max(1, audioBuffer.duration - startAt);
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = registryRef.current!.trackAudioContext(new Ctx());
    audioCtxRef.current = ctx;
    const src = ctx.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(ctx.destination);
    src.start(0, startAt, dur);
    audioSrcRef.current = src;
    setPlayheadSec(startAt);
    setIsPlaying(true);
  };

  const handleExportTrimmedWav = () => {
    if (!audioBuffer) return;
    const trimmed = trimSilenceFromAudioBuffer(audioBuffer, vadSegments);
    downloadBlob(encodeWav(trimmed), 'viral-hook-no-silence.wav');
    toast(`Exported silence-trimmed WAV (${trimmed.duration.toFixed(1)}s)`, { kind: 'success' });
  };

  const handleExportVerticalVideo = async () => {
    const canvas = previewCanvasRef.current;
    if (!canvas || !activeHook) return;
    stopAudio();
    setBusy(true);
    setProgress(0);
    setProgressLabel('Recording 9:16 vertical hook video…');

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
        src.start(0, activeHook.start, activeHook.duration);
        audioStream = dest.stream;
      }

      if (videoRef.current && videoUrl) {
        videoRef.current.currentTime = activeHook.start;
        void videoRef.current.play().catch(() => undefined);
      }

      const durMs = Math.min(20000, Math.max(3000, activeHook.duration * 1000));
      const ac = registryRef.current!.createAbortController();
      const res = await captureCanvasStreamToVideo(canvas, durMs, {
        fps: 30,
        audioStream,
        signal: ac.signal,
        onFrame: (elapsedMs) => {
          drawVerticalPreview(activeHook.start + elapsedMs / 1000);
        },
        onProgress: (p) => setProgress(p),
      });
      if (videoRef.current) videoRef.current.pause();
      downloadBlob(res.blob, `viral-hook-rank${activeHook.rank}.${res.extension}`);
      toast(`Exported 9:16 hook video (${res.extension.toUpperCase()})`, { kind: 'success' });
    } catch (err) {
      toast('Video export failed', {
        description: err instanceof Error ? err.message : 'Recording error',
        kind: 'error',
      });
    } finally {
      if (exportCtx && exportCtx.state !== 'closed') {
        void exportCtx.close().catch(() => undefined);
      }
      setBusy(false);
    }
  };

  const handleExportData = (fmt: 'edl' | 'srt' | 'json') => {
    if (fmt === 'edl') {
      const kept = vadSegments.filter((s) => s.isSpeech).map((s, i) => ({ start: s.start, end: s.end, label: `SPEECH_${i + 1}` }));
      downloadText(buildEdl('VIRAL_HOOK_CUT', kept), 'viral-hooks.edl');
    } else if (fmt === 'srt') {
      const start = activeHook?.start ?? 0;
      const end = activeHook?.end ?? totalDuration;
      downloadText(buildHookSrt(chunks, start, end), 'viral-hook.srt');
    } else {
      downloadText(
        JSON.stringify({ mediaName, thresholdRatio, minSilenceMs, deadAirPct, hooks, vadSegments }, null, 2),
        'viral-hooks.json',
        'application/json'
      );
    }
  };

  const handleTimelineClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!audioBuffer) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setPlayheadSec(frac * audioBuffer.duration);
  };

  return (
    <ToolShell
      title='Auto-Cut "Viral Hook" Clip Finder'
      description="Detect dead air with live energy VAD, rank your top 3–5 viral hook moments using transparent linguistic & pacing scores, auto-crop to 9:16 vertical with burned-in captions, and export video, trimmed WAV, EDL, SRT & JSON."
      badge="Creator #09"
      usesWebGPU
      worksOfflineInstant
      models={[RECOMMENDED_MODELS.whisperTiny]}
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Clip"
      actions={
        <div className="flex flex-wrap gap-2">
          <ActionButton variant="secondary" size="sm" onClick={handleExportTrimmedWav} icon={<Volume2 className="h-3.5 w-3.5" />}>
            Trimmed WAV
          </ActionButton>
          <ActionButton variant="secondary" size="sm" onClick={() => handleExportData('edl')} icon={<Download className="h-3.5 w-3.5" />}>
            EDL
          </ActionButton>
          <ActionButton variant="secondary" size="sm" onClick={() => handleExportData('srt')} icon={<Download className="h-3.5 w-3.5" />}>
            SRT
          </ActionButton>
          <ActionButton size="sm" onClick={handleExportVerticalVideo} loading={busy} icon={<Film className="h-3.5 w-3.5" />}>
            Export 9:16 Video
          </ActionButton>
        </div>
      }
    >
      {busy && (
        <SectionCard>
          <ProgressBar value={progress} label={progressLabel} />
        </SectionCard>
      )}

      {videoUrl && <video ref={videoRef} src={videoUrl} className="hidden" muted playsInline />}

      <SectionCard
        title="Interactive Dead-Air & Speech VAD Timeline"
        subtitle="Green = kept speech • Red = cut dead air • Indigo box = selected viral hook (click waveform to seek)"
        actions={
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
              <input type="checkbox" checked={useWhisper} onChange={(e) => setUseWhisper(e.target.checked)} />
              Whisper Tiny
            </label>
            <ActionButton variant="secondary" size="sm" onClick={handleTranscribe} loading={busy} icon={<Sparkles className="h-3.5 w-3.5" />}>
              Run Transcript
            </ActionButton>
          </div>
        }
      >
        <div className="grid gap-3 sm:grid-cols-4 mb-3">
          <StatCard label="Original" value={`${totalDuration.toFixed(1)}s`} icon={<Scissors className="h-3.5 w-3.5" />} />
          <StatCard label="Speech Kept" value={`${speechDuration.toFixed(1)}s`} icon={<Volume2 className="h-3.5 w-3.5" />} />
          <StatCard label="Dead Air Cut" value={`${deadAirPct}%`} icon={<Scissors className="h-3.5 w-3.5" />} />
          <StatCard label="Segments" value={vadSegments.filter((s) => s.isSpeech).length} icon={<Sparkles className="h-3.5 w-3.5" />} />
        </div>
        <canvas
          ref={timelineCanvasRef}
          width={980}
          height={110}
          onClick={handleTimelineClick}
          className="w-full cursor-pointer rounded-lg border border-[var(--border-subtle)]"
        />
        <div className="mt-3 grid gap-4 sm:grid-cols-3">
          <DropZone
            compact
            accept="video/*,audio/*"
            onFiles={handleFileDrop}
            title={mediaName ? 'Replace Raw Clip' : 'Drop Video / Audio'}
            subtitle={mediaName || 'MP4 / WebM / MP3 / WAV'}
          />
          <div className="flex flex-col justify-center">
            <SliderField label="VAD Threshold Ratio" value={thresholdRatio} min={1.2} max={5.0} step={0.1} unit="x" onChange={setThresholdRatio} />
          </div>
          <div className="flex flex-col justify-center">
            <SliderField label="Min Silence Cut" value={minSilenceMs} min={150} max={1200} step={50} unit=" ms" onChange={setMinSilenceMs} />
          </div>
        </div>
      </SectionCard>

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="flex flex-col gap-4 lg:col-span-7">
          <SectionCard
            title={`Ranked Viral Hooks (${hooks.length})`}
            subtitle="Scored offline across curiosity, numbers, power verbs, density, contrast & pacing."
            actions={
              <ActionButton variant="secondary" size="sm" onClick={() => handleExportData('json')}>
                Export JSON
              </ActionButton>
            }
          >
            <div className="space-y-3">
              {hooks.map((hook) => {
                const selected = activeHook?.id === hook.id;
                return (
                  <button
                    key={hook.id}
                    type="button"
                    onClick={() => {
                      setSelectedHookId(hook.id);
                      setPlayheadSec(hook.start);
                    }}
                    className={`w-full rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-indigo-400 bg-indigo-500/10'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-indigo-400/50'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded-md bg-indigo-600 px-2 py-0.5 text-xs font-bold text-white">
                          #{hook.rank}
                        </span>
                        <span className="text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                          {hook.start.toFixed(1)}s → {hook.end.toFixed(1)}s ({hook.duration.toFixed(1)}s)
                        </span>
                        <span className="text-[11px] text-[var(--text-muted)]">{hook.wordsPerSec} wps</span>
                      </div>
                      <span className="rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-bold text-amber-400">
                        {hook.score} / 100
                      </span>
                    </div>
                    <p className="mt-2 line-clamp-2 text-xs text-[var(--text-secondary)]">“{hook.text}”</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {hook.tags.map((t) => (
                        <span key={t} className="rounded-full bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] text-indigo-300">
                          {t}
                        </span>
                      ))}
                    </div>
                    <div className="mt-2.5 grid grid-cols-3 gap-x-3 gap-y-1 text-[10px] text-[var(--text-muted)] sm:grid-cols-6">
                      <span>Curiosity {hook.breakdown.curiosity}/25</span>
                      <span>Nums {hook.breakdown.numbers}/15</span>
                      <span>Verbs {hook.breakdown.powerVerbs}/20</span>
                      <span>Dense {hook.breakdown.density}/15</span>
                      <span>Punch {hook.breakdown.emphasis}/10</span>
                      <span>Pace {hook.breakdown.pacing}/15</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </SectionCard>

          <SectionCard title="Editable Transcript Chunks">
            <div className="max-h-64 space-y-2 overflow-y-auto pr-1 studio-scrollbar">
              {chunks.map((c, idx) => (
                <div key={idx} className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2">
                  <span className="mt-1 shrink-0 text-[11px] tabular-nums text-[var(--text-muted)]">
                    {c.start.toFixed(1)}s
                  </span>
                  <input
                    type="text"
                    value={c.text}
                    onChange={(e) => {
                      const val = e.target.value;
                      setChunks((prev) => prev.map((it, i) => (i === idx ? { ...it, text: val } : it)));
                    }}
                    className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--text-primary)]"
                  />
                </div>
              ))}
            </div>
          </SectionCard>
        </div>

        <div className="flex flex-col gap-4 lg:col-span-5">
          <SectionCard
            title="Smart 9:16 Vertical Preview"
            subtitle={faceStatus}
            actions={
              <div className="flex items-center gap-1.5">
                <ActionButton variant="secondary" size="sm" onClick={handleAutoCenterFace} icon={<Crop className="h-3.5 w-3.5" />}>
                  Auto-Center
                </ActionButton>
                <ActionButton
                  size="sm"
                  onClick={togglePlayHook}
                  icon={isPlaying ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                >
                  {isPlaying ? 'Stop' : 'Play Hook'}
                </ActionButton>
              </div>
            }
          >
            <div className="flex flex-col items-center gap-3">
              <canvas
                ref={previewCanvasRef}
                width={360}
                height={640}
                onPointerMove={(e) => {
                  if (e.buttons !== 1) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  setFocusX(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)));
                  setFaceStatus('Manual Drag Crop');
                }}
                className="max-h-[520px] w-auto cursor-ew-resize rounded-xl border border-[var(--border-subtle)] shadow-xl"
              />
              <div className="w-full">
                <SliderField
                  label="Crop Focus X (or drag preview)"
                  value={Math.round(focusX * 100)}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => {
                    setFocusX(v / 100);
                    setFaceStatus(`Manual (${v}%)`);
                  }}
                />
              </div>
            </div>
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
