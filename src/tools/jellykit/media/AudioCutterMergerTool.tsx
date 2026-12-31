import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Copy,
  Download,
  Music,
  Pause,
  Play,
  Plus,
  Scissors,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import {
  decodeAudioFile,
  DisposableRegistry,
  downloadBlob,
  drawWaveform,
  encodeWav,
  formatBytes,
  generateSampleAudioBuffer,
} from '../../../core';
import {
  ActionButton,
  DropZone,
  ProgressBar,
  SectionCard,
  SliderField,
  StatCard,
  ToolShell,
  useToast,
} from '../../../core/ui';

interface AudioClip {
  id: string;
  name: string;
  buffer: AudioBuffer;
  trimStart: number;
  trimEnd: number;
  fadeIn: number;
  fadeOut: number;
  gainDb: number;
  normalize: boolean;
  speed: number;
  peak: number;
}

function measurePeak(buffer: AudioBuffer): number {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    for (let i = 0; i < ch.length; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
    }
  }
  return peak;
}

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

function linearToDb(v: number): string {
  if (v <= 0.00001) return '-∞ dB';
  return `${(20 * Math.log10(v)).toFixed(1)} dB`;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.00s';
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  if (m > 0) return `${m}:${s.toFixed(2).padStart(5, '0')}`;
  return `${s.toFixed(2)}s`;
}

function effectiveClipDuration(clip: AudioClip): number {
  return Math.max(0.05, (clip.trimEnd - clip.trimStart) / Math.max(0.25, clip.speed));
}

function pickSupportedAudioMime(): { mimeType: string; ext: string } | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return null;
  }
  const candidates = [
    { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
    { mimeType: 'audio/webm', ext: 'webm' },
    { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
    { mimeType: 'audio/mp4', ext: 'm4a' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return null;
}

async function generateDemoChordBuffer(durationSec = 3.6, sampleRate = 44100): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, Math.floor(durationSec * sampleRate), sampleRate);
  const freqs = [220, 277.18, 329.63, 440, 554.37];
  freqs.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
    osc.frequency.value = freq;
    const start = idx * 0.14;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.14 / Math.sqrt(freqs.length), start + 0.18);
    gain.gain.exponentialRampToValueAtTime(0.08 / Math.sqrt(freqs.length), durationSec - 0.6);
    gain.gain.exponentialRampToValueAtTime(0.0001, durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(durationSec);
  });
  return await ctx.startRendering();
}

export default function AudioCutterMergerTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  if (!registryRef.current) registryRef.current = new DisposableRegistry();

  const [clips, setClips] = useState<AudioClip[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [gapSeconds, setGapSeconds] = useState<number>(-0.35); // negative = crossfade overlap
  const [mergedBuffer, setMergedBuffer] = useState<AudioBuffer | null>(null);
  const [mergedWavUrl, setMergedWavUrl] = useState<string | null>(null);
  const [mergedWavBytes, setMergedWavBytes] = useState<number>(0);
  const [rendering, setRendering] = useState(false);

  // Per-clip preview playback
  const [isPlayingClip, setIsPlayingClip] = useState(false);
  const [clipPlayProgress, setClipPlayProgress] = useState(0);
  const clipPlaybackCtxRef = useRef<AudioContext | null>(null);
  const clipSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const clipRafRef = useRef<number>(0);

  // WebM/Opus export state
  const [exportingWebm, setExportingWebm] = useState(false);
  const [webmProgress, setWebmProgress] = useState(0);
  const supportedAudioMime = useMemo(() => pickSupportedAudioMime(), []);

  const waveformRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const reg = registryRef.current;
    return () => {
      cancelAnimationFrame(clipRafRef.current);
      try {
        clipSourceRef.current?.stop();
      } catch {
        /* ignore */
      }
      reg?.disposeAll();
    };
  }, []);

  const selectedClip = useMemo(
    () => clips.find((c) => c.id === selectedId) ?? clips[0] ?? null,
    [clips, selectedId]
  );

  const stopClipPreview = useCallback(() => {
    cancelAnimationFrame(clipRafRef.current);
    try {
      clipSourceRef.current?.stop();
    } catch {
      /* ignore */
    }
    clipSourceRef.current = null;
    if (clipPlaybackCtxRef.current && clipPlaybackCtxRef.current.state !== 'closed') {
      void clipPlaybackCtxRef.current.close().catch(() => undefined);
    }
    clipPlaybackCtxRef.current = null;
    setIsPlayingClip(false);
    setClipPlayProgress(0);
  }, []);

  const playClipPreview = useCallback(
    (clip: AudioClip, seekRatio?: number) => {
      stopClipPreview();
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      registryRef.current?.trackAudioContext(ctx);
      clipPlaybackCtxRef.current = ctx;

      const src = ctx.createBufferSource();
      src.buffer = clip.buffer;
      src.playbackRate.value = clip.speed;

      const gain = ctx.createGain();
      const normFactor = clip.normalize && clip.peak > 0.001 ? 0.95 / clip.peak : 1;
      const baseGain = Math.min(4, normFactor * dbToLinear(clip.gainDb));

      const rawStart =
        seekRatio !== undefined
          ? Math.max(clip.trimStart, Math.min(clip.trimEnd - 0.05, seekRatio * clip.buffer.duration))
          : clip.trimStart;
      const rawDur = Math.max(0.05, clip.trimEnd - rawStart);
      const playDur = rawDur / clip.speed;

      const now = ctx.currentTime;
      const fi = Math.min(clip.fadeIn, playDur * 0.45);
      const fo = Math.min(clip.fadeOut, playDur * 0.45);
      gain.gain.setValueAtTime(fi > 0.01 ? 0.0001 : baseGain, now);
      if (fi > 0.01) gain.gain.linearRampToValueAtTime(baseGain, now + fi);
      if (fo > 0.01) {
        gain.gain.setValueAtTime(baseGain, now + Math.max(fi, playDur - fo));
        gain.gain.linearRampToValueAtTime(0.0001, now + playDur);
      }

      src.connect(gain);
      gain.connect(ctx.destination);
      src.onended = () => {
        if (clipSourceRef.current === src) {
          stopClipPreview();
        }
      };

      clipSourceRef.current = src;
      src.start(now, rawStart, rawDur);
      setIsPlayingClip(true);

      const startedWall = performance.now();
      const tick = () => {
        const elapsed = (performance.now() - startedWall) / 1000;
        const posSec = rawStart + elapsed * clip.speed;
        const frac = Math.min(1, posSec / Math.max(0.01, clip.buffer.duration));
        setClipPlayProgress(frac);
        if (elapsed < playDur && clipSourceRef.current === src) {
          clipRafRef.current = requestAnimationFrame(tick);
        }
      };
      clipRafRef.current = requestAnimationFrame(tick);
    },
    [stopClipPreview]
  );

  // Draw waveform for selected clip
  useEffect(() => {
    const canvas = waveformRef.current;
    if (!canvas || !selectedClip) return;

    drawWaveform(canvas, selectedClip.buffer, {
      background: '#09090b',
      color: '#e4e4e7',
      progress: isPlayingClip ? clipPlayProgress : undefined,
    });

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const dur = Math.max(0.001, selectedClip.buffer.duration);
    const xStart = (selectedClip.trimStart / dur) * w;
    const xEnd = (selectedClip.trimEnd / dur) * w;

    // Dim trimmed-out regions
    ctx.fillStyle = 'rgba(9, 9, 11, 0.72)';
    if (xStart > 0) ctx.fillRect(0, 0, xStart, h);
    if (xEnd < w) ctx.fillRect(xEnd, 0, w - xEnd, h);

    // Fade-in / fade-out envelope lines
    const fiW = Math.min((selectedClip.fadeIn * selectedClip.speed) / dur, (selectedClip.trimEnd - selectedClip.trimStart) / dur) * w;
    const foW = Math.min((selectedClip.fadeOut * selectedClip.speed) / dur, (selectedClip.trimEnd - selectedClip.trimStart) / dur) * w;

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1.5;
    if (fiW > 2) {
      ctx.beginPath();
      ctx.moveTo(xStart, h);
      ctx.lineTo(xStart + fiW, 8);
      ctx.stroke();
    }
    if (foW > 2) {
      ctx.beginPath();
      ctx.moveTo(xEnd - foW, 8);
      ctx.lineTo(xEnd, h);
      ctx.stroke();
    }

    // Crisp trim markers
    ctx.fillStyle = '#fafafa';
    ctx.fillRect(Math.max(0, xStart - 1), 0, 2, h);
    ctx.fillRect(Math.min(w - 2, xEnd - 1), 0, 2, h);
  }, [selectedClip, isPlayingClip, clipPlayProgress]);

  const handleWaveformClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!selectedClip) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    playClipPreview(selectedClip, ratio);
  };

  const makeClipFromBuffer = (name: string, buffer: AudioBuffer): AudioClip => ({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    buffer,
    trimStart: 0,
    trimEnd: Math.round(buffer.duration * 100) / 100,
    fadeIn: 0.05,
    fadeOut: 0.08,
    gainDb: 0,
    normalize: false,
    speed: 1,
    peak: measurePeak(buffer),
  });

  const handleFiles = async (files: File[]) => {
    const loaded: AudioClip[] = [];
    for (const file of files) {
      try {
        const buffer = await decodeAudioFile(file);
        loaded.push(makeClipFromBuffer(file.name, buffer));
      } catch (err) {
        toast(`Could not decode ${file.name}`, {
          description: err instanceof Error ? err.message : 'Unsupported audio format.',
          kind: 'error',
        });
      }
    }
    if (loaded.length > 0) {
      setClips((prev) => {
        const next = [...prev, ...loaded];
        return next;
      });
      setSelectedId(loaded[0].id);
      toast(`Loaded ${loaded.length} audio clip${loaded.length > 1 ? 's' : ''}`, { kind: 'success' });
    }
  };

  const handleLoadDemo = async () => {
    stopClipPreview();
    try {
      const pulse = generateSampleAudioBuffer(4.5, 44100);
      const chord = await generateDemoChordBuffer(3.6, 44100);
      const c1 = makeClipFromBuffer('demo-beat-pulse.wav', pulse);
      c1.fadeOut = 0.25;
      const c2 = makeClipFromBuffer('demo-warm-chord.wav', chord);
      c2.fadeIn = 0.25;
      c2.fadeOut = 0.4;
      setClips([c1, c2]);
      setSelectedId(c1.id);
      setGapSeconds(-0.4);
      toast('Loaded 2 demo audio clips', {
        description: 'Ready to trim, adjust speed, crossfade, and export.',
        kind: 'success',
      });
    } catch (err) {
      toast('Failed to generate demo clips', {
        description: err instanceof Error ? err.message : 'Web Audio unavailable',
        kind: 'error',
      });
    }
  };

  const updateClip = (id: string, patch: Partial<AudioClip>) => {
    setClips((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const updated = { ...c, ...patch };
        if (updated.trimEnd <= updated.trimStart + 0.05) {
          updated.trimEnd = Math.min(updated.buffer.duration, updated.trimStart + 0.05);
        }
        return updated;
      })
    );
  };

  const moveClip = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= clips.length) return;
    setClips((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(target, 0, item);
      return copy;
    });
  };

  const duplicateClip = (clip: AudioClip) => {
    const clone: AudioClip = {
      ...clip,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: `${clip.name.replace(/\.[^.]+$/, '')} (copy)`,
    };
    setClips((prev) => [...prev, clone]);
    setSelectedId(clone.id);
  };

  const removeClip = (id: string) => {
    stopClipPreview();
    setClips((prev) => {
      const next = prev.filter((c) => c.id !== id);
      if (selectedId === id) {
        setSelectedId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  // Compute exact sequential timeline with crossfade / gap
  const timeline = useMemo(() => {
    const starts: number[] = [];
    const durations: number[] = [];
    let cursor = 0;

    for (let i = 0; i < clips.length; i++) {
      const dur = effectiveClipDuration(clips[i]);
      if (i > 0) {
        if (gapSeconds < 0) {
          const maxOverlap = Math.min(durations[i - 1], dur) * 0.45;
          const overlap = Math.min(Math.abs(gapSeconds), maxOverlap);
          cursor = Math.max(0, cursor - overlap);
        } else {
          cursor += gapSeconds;
        }
      }
      starts.push(cursor);
      durations.push(dur);
      cursor += dur;
    }

    return { starts, durations, totalDuration: cursor };
  }, [clips, gapSeconds]);

  const renderMergedAudio = useCallback(async () => {
    if (clips.length === 0) {
      setMergedBuffer(null);
      if (mergedWavUrl) {
        registryRef.current?.revokeObjectURL(mergedWavUrl);
        setMergedWavUrl(null);
      }
      setMergedWavBytes(0);
      return null;
    }

    setRendering(true);
    try {
      const sampleRate = Math.max(...clips.map((c) => c.buffer.sampleRate), 44100);
      const channels = Math.min(2, Math.max(...clips.map((c) => c.buffer.numberOfChannels), 1));
      const totalSec = Math.max(0.05, timeline.totalDuration);
      const totalFrames = Math.ceil(totalSec * sampleRate);

      const offline = new OfflineAudioContext(channels, totalFrames, sampleRate);

      for (let i = 0; i < clips.length; i++) {
        const clip = clips[i];
        const startAt = timeline.starts[i];
        const playDur = timeline.durations[i];
        const rawDur = Math.max(0.05, clip.trimEnd - clip.trimStart);

        const src = offline.createBufferSource();
        src.buffer = clip.buffer;
        src.playbackRate.value = clip.speed;

        const gainNode = offline.createGain();
        const normFactor = clip.normalize && clip.peak > 0.001 ? 0.95 / clip.peak : 1;
        const targetGain = Math.min(4, normFactor * dbToLinear(clip.gainDb));

        // Automatic crossfade when gapSeconds < 0
        let autoFadeIn = 0;
        let autoFadeOut = 0;
        if (gapSeconds < 0) {
          if (i > 0) {
            const overlap = Math.max(0, timeline.starts[i - 1] + timeline.durations[i - 1] - startAt);
            autoFadeIn = overlap;
          }
          if (i < clips.length - 1) {
            const overlap = Math.max(0, startAt + playDur - timeline.starts[i + 1]);
            autoFadeOut = overlap;
          }
        }

        const fi = Math.min(Math.max(clip.fadeIn, autoFadeIn), playDur * 0.48);
        const fo = Math.min(Math.max(clip.fadeOut, autoFadeOut), playDur * 0.48);

        if (fi > 0.005) {
          gainNode.gain.setValueAtTime(0.0001, startAt);
          gainNode.gain.linearRampToValueAtTime(targetGain, startAt + fi);
        } else {
          gainNode.gain.setValueAtTime(targetGain, startAt);
        }

        if (fo > 0.005) {
          gainNode.gain.setValueAtTime(targetGain, startAt + Math.max(fi, playDur - fo));
          gainNode.gain.linearRampToValueAtTime(0.0001, startAt + playDur);
        } else {
          gainNode.gain.setValueAtTime(targetGain, startAt + playDur);
        }

        src.connect(gainNode);
        gainNode.connect(offline.destination);
        src.start(startAt, clip.trimStart, rawDur);
      }

      const rendered = await offline.startRendering();
      const wavBlob = encodeWav(rendered);
      const nextUrl = registryRef.current!.createObjectURL(wavBlob);

      setMergedBuffer(rendered);
      setMergedWavBytes(wavBlob.size);
      setMergedWavUrl((prev) => {
        if (prev) registryRef.current?.revokeObjectURL(prev);
        return nextUrl;
      });
      return rendered;
    } catch (err) {
      toast('Audio merge failed', {
        description: err instanceof Error ? err.message : 'Unable to render audio graph.',
        kind: 'error',
      });
      return null;
    } finally {
      setRendering(false);
    }
  }, [clips, timeline, gapSeconds, mergedWavUrl, toast]);

  // Debounced auto-render whenever clips or gap change
  useEffect(() => {
    const timer = window.setTimeout(() => {
      void renderMergedAudio();
    }, 180);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clips, gapSeconds]);

  const handleDownloadWav = () => {
    if (!mergedBuffer) return;
    const blob = encodeWav(mergedBuffer);
    const stem = clips.length === 1 ? clips[0].name.replace(/\.[^.]+$/, '') : 'merged-audio';
    downloadBlob(blob, `${stem}.wav`);
    toast('Downloaded lossless WAV', { description: formatBytes(blob.size), kind: 'success' });
  };

  const handleDownloadWebm = async () => {
    if (!mergedBuffer || !supportedAudioMime) return;
    setExportingWebm(true);
    setWebmProgress(0);
    let ctx: AudioContext | null = null;

    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new Ctx({ sampleRate: mergedBuffer.sampleRate });
      registryRef.current?.trackAudioContext(ctx);
      const dest = ctx.createMediaStreamDestination();
      const src = ctx.createBufferSource();
      src.buffer = mergedBuffer;
      src.connect(dest);

      const recorder = new MediaRecorder(dest.stream, { mimeType: supportedAudioMime.mimeType });
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const durationMs = mergedBuffer.duration * 1000;
      const started = performance.now();
      const progressTimer = window.setInterval(() => {
        const pct = Math.min(99, ((performance.now() - started) / Math.max(100, durationMs)) * 100);
        setWebmProgress(pct);
      }, 100);

      const blob = await new Promise<Blob>((resolve, reject) => {
        recorder.onerror = () => reject(new Error('MediaRecorder error while encoding audio.'));
        recorder.onstop = () => {
          window.clearInterval(progressTimer);
          resolve(new Blob(chunks, { type: supportedAudioMime.mimeType }));
        };
        src.onended = () => {
          if (recorder.state !== 'inactive') recorder.stop();
        };
        recorder.start(150);
        src.start(0);
      });

      setWebmProgress(100);
      const stem = clips.length === 1 ? clips[0].name.replace(/\.[^.]+$/, '') : 'merged-audio';
      downloadBlob(blob, `${stem}.${supportedAudioMime.ext}`);
      toast(`Downloaded ${supportedAudioMime.ext.toUpperCase()} audio`, {
        description: formatBytes(blob.size),
        kind: 'success',
      });
    } catch (err) {
      toast('Compressed audio export failed', {
        description: err instanceof Error ? err.message : 'Try lossless WAV export instead.',
        kind: 'error',
      });
    } finally {
      if (ctx && ctx.state !== 'closed') {
        void ctx.close().catch(() => undefined);
      }
      setExportingWebm(false);
    }
  };

  const mergedPeak = useMemo(() => (mergedBuffer ? measurePeak(mergedBuffer) : 0), [mergedBuffer]);

  return (
    <ToolShell
      title="Audio Trimmer, Merger & Converter"
      description="Trim waveforms, apply fades, normalize gain, shift speed/pitch, reorder and merge multiple clips with crossfade via OfflineAudioContext, and export lossless WAV or WebM/Opus."
      badge="#67 Media"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load 2 Demo Clips"
      actions={
        clips.length > 0 ? (
          <ActionButton
            variant="ghost"
            size="sm"
            onClick={() => {
              stopClipPreview();
              setClips([]);
              setSelectedId(null);
            }}
            icon={<Trash2 className="h-3.5 w-3.5" />}
          >
            Clear All
          </ActionButton>
        ) : undefined
      }
    >
      <DropZone
        accept="audio/*"
        multiple
        compact={clips.length > 0}
        onFiles={handleFiles}
        title={clips.length > 0 ? 'Add more audio files to merge' : 'Drop 1 or multiple audio files (MP3, WAV, M4A, OGG, FLAC)'}
        subtitle="Decoded and merged 100% locally using Web Audio API & OfflineAudioContext"
      />

      {clips.length > 0 && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Clips" value={clips.length} hint="Merged sequentially" icon={<Music className="h-4 w-4" />} />
            <StatCard label="Output Duration" value={formatSec(timeline.totalDuration)} hint={gapSeconds < 0 ? `${Math.abs(gapSeconds).toFixed(2)}s crossfade` : `${gapSeconds.toFixed(2)}s gap`} icon={<Scissors className="h-4 w-4" />} />
            <StatCard label="Peak Level" value={linearToDb(mergedPeak)} hint={mergedBuffer ? `${mergedBuffer.sampleRate} Hz · ${mergedBuffer.numberOfChannels}ch` : 'Rendering…'} icon={<Volume2 className="h-4 w-4" />} />
            <StatCard label="WAV Size" value={mergedWavBytes > 0 ? formatBytes(mergedWavBytes) : '—'} hint="16-bit PCM lossless" icon={<Download className="h-4 w-4" />} />
          </div>

          <div className="grid gap-6 lg:grid-cols-12">
            {/* Clip list & merge sequence */}
            <SectionCard
              className="lg:col-span-5"
              title="Clip Sequence"
              subtitle="Reorder clips or tweak transition overlap"
              actions={
                <ActionButton
                  size="sm"
                  variant="secondary"
                  onClick={handleLoadDemo}
                  icon={<Plus className="h-3.5 w-3.5" />}
                >
                  Reset Demo
                </ActionButton>
              }
            >
              <div className="space-y-2">
                {clips.map((clip, idx) => {
                  const isActive = selectedClip?.id === clip.id;
                  return (
                    <div
                      key={clip.id}
                      onClick={() => {
                        stopClipPreview();
                        setSelectedId(clip.id);
                      }}
                      className={`cursor-pointer rounded-xl border p-3 transition-colors ${
                        isActive
                          ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-muted)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded bg-[var(--accent)] font-mono text-[11px] font-semibold text-[var(--accent-contrast)]">
                              {idx + 1}
                            </span>
                            <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                              {clip.name}
                            </span>
                          </div>
                          <div className="mt-1 font-mono text-[11px] text-[var(--text-muted)]">
                            {formatSec(clip.trimStart)} → {formatSec(clip.trimEnd)} ({formatSec(effectiveClipDuration(clip))}) · {clip.speed.toFixed(2)}x · {clip.normalize ? 'Norm' : `${clip.gainDb >= 0 ? '+' : ''}${clip.gainDb}dB`}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              moveClip(idx, -1);
                            }}
                            disabled={idx === 0}
                            className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                            aria-label="Move up"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              moveClip(idx, 1);
                            }}
                            disabled={idx === clips.length - 1}
                            className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                            aria-label="Move down"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              duplicateClip(clip);
                            }}
                            className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
                            aria-label="Duplicate clip"
                          >
                            <Copy className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeClip(clip.id);
                            }}
                            className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] cursor-pointer"
                            aria-label="Remove clip"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-4">
                <SliderField
                  label={gapSeconds < 0 ? 'Crossfade Overlap' : gapSeconds > 0 ? 'Silence Gap' : 'Transition (Flush Cut)'}
                  value={gapSeconds}
                  min={-2}
                  max={3}
                  step={0.05}
                  unit="s"
                  onChange={setGapSeconds}
                />
                <p className="mt-2 text-[11px] text-[var(--text-muted)]">
                  Negative values overlap adjacent clips with automatic linear crossfade.
                </p>
              </div>
            </SectionCard>

            {/* Selected clip waveform & inspector */}
            {selectedClip && (
              <SectionCard
                className="lg:col-span-7"
                title={`Clip Editor — ${selectedClip.name}`}
                subtitle="Click anywhere on the waveform to audition from that position"
                actions={
                  <ActionButton
                    size="sm"
                    variant="secondary"
                    onClick={() => (isPlayingClip ? stopClipPreview() : playClipPreview(selectedClip))}
                    icon={isPlayingClip ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  >
                    {isPlayingClip ? 'Stop' : 'Preview Clip'}
                  </ActionButton>
                }
              >
                <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[#09090b]">
                  <canvas
                    ref={waveformRef}
                    width={900}
                    height={190}
                    onClick={handleWaveformClick}
                    className="block h-[160px] w-full cursor-crosshair"
                  />
                  <div className="flex items-center justify-between border-t border-neutral-800 px-3 py-1.5 font-mono text-[11px] text-neutral-400">
                    <span>0.00s</span>
                    <span>
                      Trim: {formatSec(selectedClip.trimStart)} – {formatSec(selectedClip.trimEnd)}
                    </span>
                    <span>{formatSec(selectedClip.buffer.duration)}</span>
                  </div>
                </div>

                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  <SliderField
                    label="Trim Start"
                    value={selectedClip.trimStart}
                    min={0}
                    max={Math.max(0.05, Math.round((selectedClip.trimEnd - 0.05) * 100) / 100)}
                    step={0.01}
                    unit="s"
                    onChange={(v) => updateClip(selectedClip.id, { trimStart: v })}
                  />
                  <SliderField
                    label="Trim End"
                    value={selectedClip.trimEnd}
                    min={Math.min(selectedClip.buffer.duration, Math.round((selectedClip.trimStart + 0.05) * 100) / 100)}
                    max={Math.round(selectedClip.buffer.duration * 100) / 100}
                    step={0.01}
                    unit="s"
                    onChange={(v) => updateClip(selectedClip.id, { trimEnd: v })}
                  />
                  <SliderField
                    label="Fade In"
                    value={selectedClip.fadeIn}
                    min={0}
                    max={3}
                    step={0.05}
                    unit="s"
                    onChange={(v) => updateClip(selectedClip.id, { fadeIn: v })}
                  />
                  <SliderField
                    label="Fade Out"
                    value={selectedClip.fadeOut}
                    min={0}
                    max={3}
                    step={0.05}
                    unit="s"
                    onChange={(v) => updateClip(selectedClip.id, { fadeOut: v })}
                  />
                  <SliderField
                    label="Speed / Pitch"
                    value={selectedClip.speed}
                    min={0.5}
                    max={2}
                    step={0.05}
                    unit="x"
                    onChange={(v) => updateClip(selectedClip.id, { speed: v })}
                  />
                  <SliderField
                    label="Gain"
                    value={selectedClip.gainDb}
                    min={-18}
                    max={18}
                    step={0.5}
                    unit=" dB"
                    onChange={(v) => updateClip(selectedClip.id, { gainDb: v })}
                  />
                </div>

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-4 py-3">
                  <label className="flex cursor-pointer items-center gap-2.5 text-xs font-medium text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={selectedClip.normalize}
                      onChange={(e) => updateClip(selectedClip.id, { normalize: e.target.checked })}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                    Peak Normalize clip to -0.4 dBFS
                  </label>
                  <span className="font-mono text-[11px] text-[var(--text-muted)]">
                    Raw peak: {linearToDb(selectedClip.peak)}
                  </span>
                </div>
              </SectionCard>
            )}
          </div>

          {/* Merged preview & export */}
          <SectionCard
            title="Merged Output & Export"
            subtitle={rendering ? 'Rendering audio graph in OfflineAudioContext…' : 'Instant preview of the combined sequence'}
          >
            {mergedWavUrl && (
              <div className="mb-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                <audio controls src={mergedWavUrl} className="w-full" />
              </div>
            )}

            {exportingWebm && (
              <div className="mb-4">
                <ProgressBar
                  value={webmProgress}
                  label={`Encoding ${supportedAudioMime?.ext.toUpperCase() ?? 'WebM'} via MediaRecorder…`}
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <ActionButton
                variant="primary"
                onClick={handleDownloadWav}
                disabled={!mergedBuffer || rendering}
                icon={<Download className="h-4 w-4" />}
              >
                Export WAV ({mergedWavBytes > 0 ? formatBytes(mergedWavBytes) : 'Lossless'})
              </ActionButton>
              <ActionButton
                variant="secondary"
                onClick={handleDownloadWebm}
                disabled={!mergedBuffer || rendering || !supportedAudioMime || exportingWebm}
                loading={exportingWebm}
                icon={exportingWebm ? <Pause className="h-4 w-4" /> : <Download className="h-4 w-4" />}
              >
                {supportedAudioMime
                  ? `Export ${supportedAudioMime.ext.toUpperCase()}${supportedAudioMime.mimeType.includes('opus') ? '/Opus' : ''}`
                  : 'WebM/Opus Unsupported'}
              </ActionButton>
            </div>
            {!supportedAudioMime && (
              <p className="mt-2 text-xs text-[var(--text-muted)]">
                Your browser does not expose MediaRecorder audio compression. Use lossless WAV export above.
              </p>
            )}
            {supportedAudioMime && (
              <p className="mt-2 text-xs text-[var(--text-muted)]">
                Note: WebM/Opus encoding records real-time through AudioContext + MediaRecorder, so it takes about as long as the output duration ({formatSec(timeline.totalDuration)}). WAV exports instantly.
              </p>
            )}
          </SectionCard>
        </>
      )}
    </ToolShell>
  );
}
