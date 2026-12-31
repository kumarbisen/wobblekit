import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  Film,
  Languages,
  Plus,
  Sparkles,
  Trash2,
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
  ToolShell,
  captureCanvasStreamToVideo,
  decodeAudioFile,
  downloadBlob,
  downloadText,
  encodeWav,
  generateSampleAudioBuffer,
  loadPipeline,
  speakTextPreview,
  transcribeWithWhisperOrFallback,
  useToast,
} from '../../../core';
import {
  TARGET_LANGUAGES,
  buildSrt,
  buildVtt,
  computeFittedSpeechRate,
  getDemoDubSegments,
  translateWithOfflinePhrasebook,
  type DubSegment,
  type TargetLangCode,
} from './translationData';

type SubtitleMode = 'bilingual' | 'target' | 'source';

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export default function VideoDubberTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  if (!registryRef.current) registryRef.current = new DisposableRegistry();

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const rafRef = useRef<number>(0);

  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [mediaName, setMediaName] = useState<string>('');
  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [durationSec, setDurationSec] = useState<number>(17.5);
  const [playheadSec, setPlayheadSec] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  const [targetLang, setTargetLang] = useState<TargetLangCode>('hi');
  const [subtitleMode, setSubtitleMode] = useState<SubtitleMode>('bilingual');
  const [useWhisper, setUseWhisper] = useState<boolean>(false);
  const [pitch, setPitch] = useState<number>(1.0);
  const [baseRate, setBaseRate] = useState<number>(1.0);
  const [autoFitTiming, setAutoFitTiming] = useState<boolean>(true);
  const [duckVolume, setDuckVolume] = useState<number>(0.18);

  const [segments, setSegments] = useState<DubSegment[]>(() =>
    getDemoDubSegments().map((s) => ({
      ...s,
      translatedText: translateWithOfflinePhrasebook(s.sourceText, 'hi'),
      engine: 'phrasebook',
    }))
  );

  const [modelStatus, setModelStatus] = useState<string>('Offline Phrasebook & Glossary (Instant)');
  const [busy, setBusy] = useState<boolean>(false);
  const [progress, setProgress] = useState<number>(0);
  const [progressLabel, setProgressLabel] = useState<string>('');

  const langSpec = TARGET_LANGUAGES.find((l) => l.code === targetLang) ?? TARGET_LANGUAGES[0];

  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafRef.current);
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      registryRef.current?.disposeAll();
    };
  }, []);

  const drawFrame = useCallback(
    (timeSec: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const w = canvas.width;
      const h = canvas.height;
      const vid = videoRef.current;

      if (videoUrl && vid && vid.readyState >= 2) {
        ctx.drawImage(vid, 0, 0, w, h);
      } else {
        // Clean animated demo studio presenter backdrop
        const grad = ctx.createLinearGradient(0, 0, w, h);
        grad.addColorStop(0, '#0f172a');
        grad.addColorStop(0.6, '#1e1b4b');
        grad.addColorStop(1, '#111827');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, w, h);

        // Ambient studio rings
        ctx.strokeStyle = 'rgba(129, 140, 248, 0.16)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(w * 0.5, h * 0.42, 130 + Math.sin(timeSec * 2) * 8, 0, Math.PI * 2);
        ctx.stroke();

        // Stylized speaker silhouette
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.ellipse(w * 0.5, h * 0.68, 120, 95, 0, Math.PI, Math.PI * 2);
        ctx.lineTo(w * 0.5 + 120, h * 0.8);
        ctx.lineTo(w * 0.5 - 120, h * 0.8);
        ctx.closePath();
        ctx.fill();

        ctx.fillStyle = '#d6a382';
        ctx.beginPath();
        ctx.ellipse(w * 0.5, h * 0.39, 54, 62, 0, 0, Math.PI * 2);
        ctx.fill();

        // Studio mic indicator bars
        const speaking = segments.some((s) => timeSec >= s.start && timeSec <= s.end);
        for (let i = 0; i < 16; i++) {
          const barH = speaking
            ? 8 + Math.abs(Math.sin(timeSec * 9 + i * 0.7)) * 28
            : 4;
          ctx.fillStyle = speaking ? '#34d399' : '#475569';
          ctx.fillRect(w * 0.5 - 64 + i * 8, h * 0.13 - barH / 2, 4, barH);
        }

        ctx.fillStyle = 'rgba(226,232,240,0.85)';
        ctx.font = '600 13px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`DEMO PRESENTER  •  ${langSpec.name.toUpperCase()} DUB`, 22, 30);
        ctx.textAlign = 'right';
        ctx.fillText(`${timeSec.toFixed(1)}s / ${durationSec.toFixed(1)}s`, w - 22, 30);
      }

      // Active subtitle segment
      const active = segments.find((s) => timeSec >= s.start && timeSec <= s.end);
      if (active) {
        ctx.save();
        const boxW = w - 64;
        const mainText = subtitleMode === 'source' ? active.sourceText : active.translatedText;
        const subText = subtitleMode === 'bilingual' ? active.sourceText : '';

        ctx.font = '700 22px Inter, system-ui, sans-serif';
        const mainLines = wrapText(ctx, mainText, boxW - 36).slice(0, 2);
        ctx.font = '500 14px Inter, system-ui, sans-serif';
        const subLines = subText ? wrapText(ctx, subText, boxW - 36).slice(0, 1) : [];

        const lineH = 28;
        const boxH = mainLines.length * lineH + (subLines.length ? 24 : 0) + 22;
        const boxY = h - boxH - 28;

        ctx.fillStyle = 'rgba(5, 8, 18, 0.78)';
        ctx.strokeStyle = 'rgba(129, 140, 248, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.roundRect(32, boxY, boxW, boxH, 12);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = 'center';
        ctx.fillStyle = '#f8fafc';
        ctx.font = '700 22px Inter, system-ui, sans-serif';
        mainLines.forEach((ln, idx) => {
          ctx.fillText(ln, w / 2, boxY + 30 + idx * lineH);
        });

        if (subLines.length > 0) {
          ctx.fillStyle = '#cbd5e1';
          ctx.font = '500 14px Inter, system-ui, sans-serif';
          ctx.fillText(subLines[0], w / 2, boxY + 30 + mainLines.length * lineH);
        }
        ctx.restore();
      }
    },
    [durationSec, langSpec.name, segments, subtitleMode, videoUrl]
  );

  useEffect(() => {
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      if (isPlaying) {
        if (videoRef.current && videoUrl && !videoRef.current.paused) {
          setPlayheadSec(videoRef.current.currentTime);
        } else {
          setPlayheadSec((prev) => {
            const next = prev + dt;
            if (next >= durationSec) {
              setIsPlaying(false);
              return 0;
            }
            return next;
          });
        }
      }
      drawFrame(playheadSec);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [drawFrame, durationSec, isPlaying, playheadSec, videoUrl]);

  const handleLoadDemo = () => {
    if (videoUrl) {
      registryRef.current?.revokeObjectURL(videoUrl);
      setVideoUrl(null);
    }
    const demoAudio = generateSampleAudioBuffer(17.5);
    setAudioBuffer(demoAudio);
    setDurationSec(17.5);
    setMediaName('Demo Presenter Clip (17.5s)');
    setPlayheadSec(0);
    setSegments(
      getDemoDubSegments().map((s) => ({
        ...s,
        translatedText: translateWithOfflinePhrasebook(s.sourceText, targetLang),
        engine: 'phrasebook',
      }))
    );
    setModelStatus('Offline Phrasebook & Glossary (Instant)');
    toast('Loaded demo video dubbing clip', { kind: 'success' });
  };

  const handleFileDrop = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    const isVideo = file.type.startsWith('video/');
    if (videoUrl) registryRef.current?.revokeObjectURL(videoUrl);
    if (isVideo) {
      const url = registryRef.current!.createObjectURL(file);
      setVideoUrl(url);
    } else {
      setVideoUrl(null);
    }
    setMediaName(file.name);
    setPlayheadSec(0);
    try {
      const buf = await decodeAudioFile(file);
      setAudioBuffer(buf);
      setDurationSec(Math.max(2, buf.duration));
      toast(`Decoded audio from ${file.name} (${buf.duration.toFixed(1)}s)`, { kind: 'success' });
    } catch {
      toast('Loaded video without separable audio track', {
        description: 'You can still edit segments and burn bilingual subtitles.',
        kind: 'warning',
      });
    }
  };

  const handleTranscribe = async () => {
    if (!audioBuffer) {
      toast('Load a video/audio file or click Load Demo Clip first', { kind: 'warning' });
      return;
    }
    setBusy(true);
    setProgress(10);
    setProgressLabel(useWhisper ? 'Loading Whisper Tiny Multilingual…' : 'Running offline energy VAD…');
    try {
      const res = await transcribeWithWhisperOrFallback(audioBuffer, {
        multilingual: true,
        useModel: useWhisper,
        onProgress: (info) => {
          setProgress(info.progress);
          setProgressLabel(info.label ?? 'Transcribing…');
        },
      });
      const nextSegs: DubSegment[] = res.chunks.map((c, idx) => ({
        id: `seg-${Date.now()}-${idx}`,
        start: Math.round(c.start * 100) / 100,
        end: Math.round(Math.max(c.start + 0.5, c.end) * 100) / 100,
        sourceText: c.text,
        translatedText: translateWithOfflinePhrasebook(c.text, targetLang),
        engine: 'phrasebook',
      }));
      setSegments(nextSegs);
      toast(
        res.engine === 'whisper'
          ? `Transcribed ${nextSegs.length} segments with Whisper`
          : `Detected ${nextSegs.length} speech segments offline (edit text directly)`,
        { kind: 'success' }
      );
    } catch (err) {
      toast('Transcription failed', {
        description: err instanceof Error ? err.message : 'Unknown error',
        kind: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const retranslateOffline = (lang: TargetLangCode) => {
    setTargetLang(lang);
    setSegments((prev) =>
      prev.map((s) => ({
        ...s,
        translatedText: translateWithOfflinePhrasebook(s.sourceText, lang),
        engine: 'phrasebook',
      }))
    );
    setModelStatus('Offline Phrasebook & Glossary (Instant)');
  };

  const handleNeuralTranslateHi = async () => {
    if (targetLang !== 'hi') {
      toast('Local OPUS-MT neural model currently targets EN → HI', {
        description: 'Switching to Hindi or edit translations manually for other languages.',
        kind: 'info',
      });
      setTargetLang('hi');
    }
    setBusy(true);
    setProgress(5);
    setProgressLabel('Loading Xenova/opus-mt-en-hi (~78 MB)…');
    try {
      const { pipeline, backend } = await loadPipeline(
        'translation',
        RECOMMENDED_MODELS.translateEnHi.hfId,
        {
          modelSpec: RECOMMENDED_MODELS.translateEnHi,
          onProgress: (info) => {
            setProgress(info.progress);
            setProgressLabel(info.label ?? 'Downloading model…');
          },
        }
      );

      const updated: DubSegment[] = [];
      for (let i = 0; i < segments.length; i++) {
        const s = segments[i];
        setProgressLabel(`Translating segment ${i + 1}/${segments.length}…`);
        setProgress(Math.round(((i + 1) / segments.length) * 100));
        const out = (await pipeline(s.sourceText)) as { translation_text?: string }[];
        const text = out?.[0]?.translation_text?.trim() || translateWithOfflinePhrasebook(s.sourceText, 'hi');
        updated.push({ ...s, translatedText: text, engine: 'opus-mt' });
      }
      setSegments(updated);
      setModelStatus(`OPUS-MT EN→HI Neural (${backend.toUpperCase()})`);
      toast(`Translated ${updated.length} segments locally with OPUS-MT`, { kind: 'success' });
    } catch (err) {
      setModelStatus('Offline Phrasebook & Glossary (Fallback)');
      toast('Could not load neural translation model offline', {
        description: err instanceof Error ? err.message : 'Using instant offline phrasebook instead.',
        kind: 'warning',
      });
    } finally {
      setBusy(false);
    }
  };

  const previewSegmentSpeech = (seg: DubSegment) => {
    const rate = autoFitTiming
      ? computeFittedSpeechRate(seg.sourceText, seg.translatedText, seg.end - seg.start) * baseRate
      : baseRate;
    setPlayheadSec(seg.start);
    speakTextPreview(seg.translatedText, {
      lang: langSpec.speechLang,
      rate: Math.max(0.6, Math.min(1.8, rate)),
      pitch,
    });
  };

  const handleExportGuideWav = async () => {
    const sr = 44100;
    const totalLen = Math.max(sr, Math.ceil(durationSec * sr));
    const offline = new OfflineAudioContext(1, totalLen, sr);

    // Ducked original track if loaded
    if (audioBuffer) {
      const orig = offline.createBufferSource();
      orig.buffer = audioBuffer;
      const g = offline.createGain();
      g.gain.value = duckVolume;
      orig.connect(g);
      g.connect(offline.destination);
      orig.start(0);
    }

    // Subtle cue tones at segment boundaries to verify dub timeline alignment
    for (const seg of segments) {
      const osc = offline.createOscillator();
      const gain = offline.createGain();
      osc.type = 'sine';
      osc.frequency.value = 520;
      const start = Math.max(0, Math.min(durationSec - 0.1, seg.start));
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.06, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
      osc.connect(gain);
      gain.connect(offline.destination);
      osc.start(start);
      osc.stop(start + 0.18);
    }

    const rendered = await offline.startRendering();
    downloadBlob(encodeWav(rendered), `dub-timeline-${targetLang}.wav`);
    toast('Exported ducked audio + cue timeline WAV', { kind: 'success' });
  };

  const handleExportVideo = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setBusy(true);
    setIsPlaying(false);
    setProgress(0);
    setProgressLabel('Rendering dubbed video with burned-in subtitles…');

    let exportCtx: AudioContext | null = null;
    try {
      let audioStream: MediaStream | null = null;
      if (audioBuffer && duckVolume > 0) {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        exportCtx = registryRef.current!.trackAudioContext(new Ctx());
        const dest = exportCtx.createMediaStreamDestination();
        const src = exportCtx.createBufferSource();
        src.buffer = audioBuffer;
        const gain = exportCtx.createGain();
        gain.gain.value = duckVolume;
        src.connect(gain);
        gain.connect(dest);
        src.start(0);
        audioStream = dest.stream;
      }

      if (videoRef.current && videoUrl) {
        videoRef.current.currentTime = 0;
        void videoRef.current.play().catch(() => undefined);
      }

      const captureMs = Math.min(25000, Math.max(3000, durationSec * 1000));
      const ac = registryRef.current!.createAbortController();
      const res = await captureCanvasStreamToVideo(canvas, captureMs, {
        fps: 25,
        audioStream,
        signal: ac.signal,
        onFrame: (elapsedMs) => drawFrame(elapsedMs / 1000),
        onProgress: (p) => setProgress(p),
      });
      if (videoRef.current) videoRef.current.pause();
      downloadBlob(res.blob, `dubbed-${targetLang}.${res.extension}`);
      toast(`Exported dubbed ${res.extension.toUpperCase()} video`, { kind: 'success' });
    } catch (err) {
      toast('Dubbed video export failed', {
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

  const updateSegment = (id: string, patch: Partial<DubSegment>) => {
    setSegments((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const addSegment = () => {
    const lastEnd = segments[segments.length - 1]?.end ?? 0;
    const start = Math.round(lastEnd * 10) / 10;
    const end = Math.round((start + 2.5) * 10) / 10;
    const sourceText = 'New dialogue line here.';
    setSegments((prev) => [
      ...prev,
      {
        id: `seg-${Date.now()}`,
        start,
        end,
        sourceText,
        translatedText: translateWithOfflinePhrasebook(sourceText, targetLang),
        engine: 'manual',
      },
    ]);
    setDurationSec((d) => Math.max(d, end));
  };

  const removeSegment = (id: string) => {
    setSegments((prev) => prev.filter((s) => s.id !== id));
  };

  const exportTracks = (fmt: 'srt' | 'vtt' | 'json') => {
    if (fmt === 'json') {
      downloadText(
        JSON.stringify({ targetLang, modelStatus, segments }, null, 2),
        `dubbed-${targetLang}.json`,
        'application/json'
      );
      return;
    }
    const items = segments.map((s) => ({
      start: s.start,
      end: s.end,
      text: subtitleMode === 'bilingual' ? `${s.translatedText}\n${s.sourceText}` : subtitleMode === 'source' ? s.sourceText : s.translatedText,
    }));
    if (fmt === 'srt') downloadText(buildSrt(items), `dubbed-${targetLang}.srt`);
    else downloadText(buildVtt(items), `dubbed-${targetLang}.vtt`, 'text/vtt');
  };

  return (
    <ToolShell
      title="Multi-Language Video Dubber"
      description="Transcribe clips locally, translate to 6 languages with honest offline/neural status, preview timing-matched speech synthesis, and export dubbed video with burned-in bilingual subtitles plus SRT/VTT/JSON."
      badge="Creator #08"
      usesWebGPU
      worksOfflineInstant
      models={[RECOMMENDED_MODELS.whisperTinyMulti, RECOMMENDED_MODELS.translateEnHi]}
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Clip"
      actions={
        <div className="flex flex-wrap gap-2">
          <ActionButton variant="secondary" size="sm" onClick={() => exportTracks('srt')} icon={<Download className="h-3.5 w-3.5" />}>
            SRT
          </ActionButton>
          <ActionButton variant="secondary" size="sm" onClick={() => exportTracks('vtt')} icon={<Download className="h-3.5 w-3.5" />}>
            VTT
          </ActionButton>
          <ActionButton variant="secondary" size="sm" onClick={handleExportGuideWav} icon={<Volume2 className="h-3.5 w-3.5" />}>
            Timeline WAV
          </ActionButton>
          <ActionButton size="sm" onClick={handleExportVideo} loading={busy} icon={<Film className="h-3.5 w-3.5" />}>
            Export Video
          </ActionButton>
        </div>
      }
    >
      {busy && (
        <SectionCard>
          <ProgressBar value={progress} label={progressLabel} />
        </SectionCard>
      )}

      {videoUrl && (
        <video
          ref={videoRef}
          src={videoUrl}
          className="hidden"
          muted
          playsInline
          onLoadedMetadata={(e) => setDurationSec(Math.max(2, e.currentTarget.duration || 10))}
        />
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        <div className="flex flex-col gap-4 lg:col-span-5">
          <SectionCard title="1. Source Video / Audio">
            <DropZone
              compact
              accept="video/*,audio/*"
              onFiles={handleFileDrop}
              title={mediaName ? 'Replace Clip' : 'Drop Video or Audio'}
              subtitle={mediaName || 'MP4 / WebM / MP3 / WAV'}
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={useWhisper}
                  onChange={(e) => setUseWhisper(e.target.checked)}
                />
                Use Whisper Tiny (~42 MB)
              </label>
              <ActionButton variant="secondary" size="sm" onClick={handleTranscribe} loading={busy} icon={<Sparkles className="h-3.5 w-3.5" />}>
                Transcribe
              </ActionButton>
            </div>
          </SectionCard>

          <SectionCard
            title="2. Target Language & Translation"
            subtitle={`Active engine: ${modelStatus}`}
          >
            <div className="grid grid-cols-3 gap-2">
              {TARGET_LANGUAGES.map((lang) => (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => retranslateOffline(lang.code)}
                  className={`rounded-lg border px-2.5 py-2 text-left text-xs cursor-pointer transition-colors ${
                    targetLang === lang.code
                      ? 'border-indigo-400 bg-indigo-500/15 text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                  }`}
                >
                  <div className="font-semibold">{lang.name}</div>
                  <div className="text-[10px] opacity-75">{lang.nativeName}</div>
                </button>
              ))}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <ActionButton
                variant="secondary"
                size="sm"
                onClick={handleNeuralTranslateHi}
                loading={busy}
                icon={<Languages className="h-3.5 w-3.5" />}
              >
                Load OPUS-MT EN→HI (~78 MB)
              </ActionButton>
              <span className="text-[11px] text-[var(--text-muted)]">
                ES/FR/DE/JA/TA use instant glossary + editable text.
              </span>
            </div>
          </SectionCard>

          <SectionCard title="3. Voice & Subtitle Settings">
            <div className="space-y-3">
              <div className="flex flex-wrap gap-1.5">
                {(['bilingual', 'target', 'source'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setSubtitleMode(m)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize cursor-pointer ${
                      subtitleMode === m
                        ? 'bg-indigo-600 text-white'
                        : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <SliderField label="Voice Pitch" value={pitch} min={0.6} max={1.5} step={0.05} onChange={setPitch} />
              <SliderField label="Base Speech Rate" value={baseRate} min={0.7} max={1.5} step={0.05} unit="x" onChange={setBaseRate} />
              <SliderField label="Original Audio Ducking" value={Math.round(duckVolume * 100)} min={0} max={80} unit="%" onChange={(v) => setDuckVolume(v / 100)} />
              <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={autoFitTiming}
                  onChange={(e) => setAutoFitTiming(e.target.checked)}
                />
                Auto-fit speech rate to original segment duration
              </label>
            </div>
          </SectionCard>
        </div>

        <div className="flex flex-col gap-4 lg:col-span-7">
          <SectionCard
            title="Live Burned-In Subtitle Preview"
            actions={
              <div className="flex items-center gap-2">
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    if (videoRef.current && videoUrl) {
                      if (isPlaying) videoRef.current.pause();
                      else {
                        videoRef.current.currentTime = playheadSec;
                        void videoRef.current.play().catch(() => undefined);
                      }
                    }
                    setIsPlaying((p) => !p);
                  }}
                >
                  {isPlaying ? 'Pause' : 'Play'}
                </ActionButton>
                <ActionButton variant="secondary" size="sm" onClick={() => exportTracks('json')}>
                  JSON
                </ActionButton>
              </div>
            }
          >
            <canvas ref={canvasRef} width={800} height={450} className="w-full rounded-lg border border-[var(--border-subtle)] bg-black" />
            <input
              type="range"
              min={0}
              max={durationSec}
              step={0.1}
              value={Math.min(playheadSec, durationSec)}
              onChange={(e) => {
                const v = Number(e.target.value);
                setPlayheadSec(v);
                if (videoRef.current && videoUrl) videoRef.current.currentTime = v;
              }}
              className="mt-2 w-full cursor-pointer"
            />
          </SectionCard>

          <SectionCard
            title={`Dubbed Script Timeline (${segments.length} segments)`}
            actions={
              <ActionButton variant="secondary" size="sm" onClick={addSegment} icon={<Plus className="h-3.5 w-3.5" />}>
                Add Line
              </ActionButton>
            }
          >
            <div className="max-h-[420px] space-y-2.5 overflow-y-auto pr-1 studio-scrollbar">
              {segments.map((seg) => {
                const fitRate = computeFittedSpeechRate(seg.sourceText, seg.translatedText, seg.end - seg.start);
                return (
                  <div
                    key={seg.id}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3"
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5 tabular-nums text-[var(--text-secondary)]">
                        <input
                          type="number"
                          step={0.1}
                          value={seg.start}
                          onChange={(e) => updateSegment(seg.id, { start: Number(e.target.value) })}
                          className="w-16 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-primary)]"
                        />
                        <span>→</span>
                        <input
                          type="number"
                          step={0.1}
                          value={seg.end}
                          onChange={(e) => updateSegment(seg.id, { end: Number(e.target.value) })}
                          className="w-16 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-primary)]"
                        />
                        <span>s • fit {fitRate}x</span>
                        <span className="rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] text-indigo-400">
                          {seg.engine}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => previewSegmentSpeech(seg)}
                          className="inline-flex items-center gap-1 rounded bg-indigo-600/20 px-2 py-0.5 text-indigo-300 hover:bg-indigo-600/35 cursor-pointer"
                        >
                          <Volume2 className="h-3 w-3" /> Speak
                        </button>
                        <button
                          type="button"
                          onClick={() => removeSegment(seg.id)}
                          className="rounded p-1 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                          aria-label="Delete segment"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <input
                      type="text"
                      value={seg.sourceText}
                      onChange={(e) => updateSegment(seg.id, { sourceText: e.target.value })}
                      placeholder="Source text"
                      className="mb-1.5 w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs text-[var(--text-secondary)]"
                    />
                    <input
                      type="text"
                      value={seg.translatedText}
                      onChange={(e) => updateSegment(seg.id, { translatedText: e.target.value, engine: 'manual' })}
                      placeholder="Translated dub text"
                      className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)]"
                    />
                  </div>
                );
              })}
            </div>
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
