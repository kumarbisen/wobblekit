import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cpu,
  Download,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Volume2,
  VolumeX,
  Wand2,
} from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  decodeAudioFile,
  DisposableRegistry,
  downloadBlob,
  downloadText,
  drawWaveform,
  DropZone,
  encodeWav,
  ProgressBar,
  RECOMMENDED_MODELS,
  SectionCard,
  SliderField,
  StatCard,
  ToolShell,
  transcribeWithWhisperOrFallback,
  useToast,
  type VadSegment,
} from '../../../core';
import {
  chaptersToSrt,
  chaptersToVtt,
  chaptersToYouTube,
  formatTimestamp,
  generateDemoPodcastTracks,
  generateOfflineChapters,
  mixTracksToBuffer,
  runPodcastMasterChain,
  type ChapterItem,
  type CleanupSettings,
  type CleanupStats,
  type PodcastTrack,
} from './podcastEngine';

const DEFAULT_SETTINGS: CleanupSettings = {
  denoiseStrength: 0.72,
  trimSilence: true,
  vadThresholdRatio: 2.3,
  minSilenceMs: 420,
  paddingMs: 80,
  voiceEq: true,
  compressorAmount: 0.55,
  normalizeTargetDb: -1.0,
};

export default function PodcastCleanupTool() {
  const { toast } = useToast();
  const waveRef = useRef<HTMLCanvasElement | null>(null);
  const registryRef = useRef<DisposableRegistry>(new DisposableRegistry());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const srcNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const rafRef = useRef(0);
  const startTimeRef = useRef(0);
  const offsetRef = useRef(0);
  const unmountedRef = useRef(false);

  const [tracks, setTracks] = useState<PodcastTrack[]>([]);
  const [rawMix, setRawMix] = useState<AudioBuffer | null>(null);
  const [cleaned, setCleaned] = useState<AudioBuffer | null>(null);
  const [segments, setSegments] = useState<VadSegment[]>([]);
  const [stats, setStats] = useState<CleanupStats | null>(null);
  const [settings, setSettings] = useState<CleanupSettings>(DEFAULT_SETTINGS);
  const [chapters, setChapters] = useState<ChapterItem[]>([]);

  const [processing, setProcessing] = useState(false);
  const [whisperLoading, setWhisperLoading] = useState(false);
  const [whisperProgress, setWhisperProgress] = useState({ value: 0, label: '' });

  const [abMode, setAbMode] = useState<'after' | 'before'>('after');
  const [isPlaying, setIsPlaying] = useState(false);
  const [playProgress, setPlayProgress] = useState(0);

  const activeBuffer = abMode === 'after' && cleaned ? cleaned : rawMix;

  useEffect(() => {
    unmountedRef.current = false;
    const reg = registryRef.current;
    return () => {
      unmountedRef.current = true;
      cancelAnimationFrame(rafRef.current);
      try { srcNodeRef.current?.stop(); } catch { /* noop */ }
      reg.disposeAll();
    };
  }, []);

  const stopPlayback = useCallback(() => {
    if (srcNodeRef.current) {
      try {
        srcNodeRef.current.onended = null;
        srcNodeRef.current.stop();
        srcNodeRef.current.disconnect();
      } catch {
        /* ignore */
      }
      srcNodeRef.current = null;
    }
    cancelAnimationFrame(rafRef.current);
    setIsPlaying(false);
  }, []);

  const startPlayback = useCallback(
    async (buf: AudioBuffer, offsetSec = 0) => {
      stopPlayback();
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new Ctx();
        registryRef.current.trackAudioContext(ctx);
        audioCtxRef.current = ctx;
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        try {
          await ctx.resume();
        } catch {
          return;
        }
      }
      if (unmountedRef.current || ctx.state === 'closed' || audioCtxRef.current !== ctx) return;

      const safeOffset = Math.max(0, Math.min(buf.duration - 0.05, offsetSec));
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.onended = () => {
        setIsPlaying(false);
        setPlayProgress(0);
        offsetRef.current = 0;
      };
      startTimeRef.current = ctx.currentTime;
      offsetRef.current = safeOffset;
      src.start(0, safeOffset);
      srcNodeRef.current = src;
      setIsPlaying(true);

      const update = () => {
        if (!audioCtxRef.current) return;
        const elapsed = offsetRef.current + (audioCtxRef.current.currentTime - startTimeRef.current);
        const pct = Math.min(1, elapsed / Math.max(0.01, buf.duration));
        setPlayProgress(pct);
        if (pct < 1) rafRef.current = requestAnimationFrame(update);
      };
      rafRef.current = requestAnimationFrame(update);
    },
    [stopPlayback]
  );

  // Instant A/B switch keeping relative timestamp
  const switchAb = (next: 'before' | 'after') => {
    setAbMode(next);
    const nextBuf = next === 'after' && cleaned ? cleaned : rawMix;
    if (isPlaying && nextBuf) {
      void startPlayback(nextBuf, playProgress * nextBuf.duration);
    }
  };

  const processAll = useCallback(
    async (trackList: PodcastTrack[], cfg: CleanupSettings) => {
      if (trackList.length === 0) return;
      setProcessing(true);
      try {
        const mix = await mixTracksToBuffer(trackList);
        const { cleaned: master, segments: segs, stats: st } = await runPodcastMasterChain(mix, cfg);
        setRawMix(mix);
        setCleaned(master);
        setSegments(segs);
        setStats(st);
        setChapters((prev) => (prev.length > 0 ? prev : generateOfflineChapters(master, segs)));
        toast('Cleanup chain complete', {
          description: `Removed ${st.removedPct}% silence · Peak ${st.peakBeforeDb} → ${st.peakAfterDb} dB`,
          kind: 'success',
        });
      } catch (err) {
        toast('Processing failed', {
          description: err instanceof Error ? err.message : 'DSP error',
          kind: 'error',
        });
      } finally {
        setProcessing(false);
      }
    },
    [toast]
  );

  const handleLoadDemo = useCallback(async () => {
    stopPlayback();
    const demoTracks = generateDemoPodcastTracks();
    setTracks(demoTracks);
    setChapters([]);
    await processAll(demoTracks, settings);
  }, [processAll, settings, stopPlayback]);

  const handleFiles = useCallback(
    async (files: File[]) => {
      try {
        const decoded: PodcastTrack[] = [];
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          const buf = await decodeAudioFile(f);
          decoded.push({
            id: `trk-${Date.now()}-${i}`,
            name: f.name,
            buffer: buf,
            gain: 0.9,
            pan: files.length === 2 ? (i === 0 ? -0.25 : 0.25) : 0,
            muted: false,
          });
        }
        const nextTracks = [...tracks, ...decoded];
        setTracks(nextTracks);
        setChapters([]);
        await processAll(nextTracks, settings);
      } catch (err) {
        toast('Could not decode audio/video file', {
          description: err instanceof Error ? err.message : 'Unsupported format',
          kind: 'error',
        });
      }
    },
    [processAll, settings, toast, tracks]
  );

  // Waveform draw
  useEffect(() => {
    const wc = waveRef.current;
    if (!wc || !activeBuffer) return;
    drawWaveform(wc, activeBuffer, {
      color: abMode === 'after' ? '#10b981' : '#818cf8',
      background: '#090d16',
      segments: abMode === 'before' ? segments : undefined,
      markers: chapters.map((c) => c.startSec),
      markerColor: '#f59e0b',
      progress: playProgress,
    });
  }, [abMode, activeBuffer, chapters, playProgress, segments]);

  const handleSeek = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!activeBuffer || !waveRef.current) return;
    const rect = waveRef.current.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setPlayProgress(frac);
    offsetRef.current = frac * activeBuffer.duration;
    if (isPlaying) void startPlayback(activeBuffer, offsetRef.current);
  };

  const handleWhisperChapters = async () => {
    const buf = cleaned ?? rawMix;
    if (!buf) return;
    setWhisperLoading(true);
    setWhisperProgress({ value: 5, label: 'Loading Whisper Tiny…' });
    try {
      const res = await transcribeWithWhisperOrFallback(buf, {
        useModel: true,
        onProgress: (info) => setWhisperProgress({ value: info.progress, label: info.label ?? '' }),
      });
      if (res.engine === 'whisper' && res.chunks.length > 0) {
        setChapters(
          res.chunks.slice(0, 12).map((c, i) => ({
            id: `wch-${i}`,
            startSec: Math.round(c.start * 10) / 10,
            title: c.text.slice(0, 52) || `Chapter ${i + 1}`,
            summary: c.text,
          }))
        );
        toast(`Whisper generated ${res.chunks.length} timestamped chapter(s)`, { kind: 'success' });
      } else {
        setChapters(generateOfflineChapters(buf, segments));
        toast('Whisper unavailable offline — used energy/pause segmentation', { kind: 'warning' });
      }
    } finally {
      setWhisperLoading(false);
    }
  };

  const youtubeText = useMemo(() => chaptersToYouTube(chapters), [chapters]);

  const handleExportWav = () => {
    if (!cleaned) return;
    const blob = encodeWav(cleaned);
    downloadBlob(blob, 'podcast-cleaned-master.wav');
    toast('Downloaded podcast-cleaned-master.wav', { kind: 'success' });
  };

  return (
    <ToolShell
      title="Multi-Track Podcast Cleanup & Chapter Engine"
      description="Mix multiple voice tracks, apply spectral denoising, energy-VAD silence trimming, broadcast EQ & compression, A/B preview before/after, auto-generate editable chapters, and export WAV/SRT/VTT/YouTube timestamps."
      badge="Pro #31"
      worksOfflineInstant
      models={[RECOMMENDED_MODELS.whisperTiny]}
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Multi-Track Demo"
      actions={
        cleaned ? (
          <ActionButton
            variant="primary"
            size="sm"
            onClick={handleExportWav}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            Export WAV
          </ActionButton>
        ) : undefined
      }
    >
      {tracks.length === 0 ? (
        <DropZone
          accept="audio/*,video/*"
          multiple
          onFiles={handleFiles}
          title="Drop 1 or more podcast/call audio or video tracks"
          subtitle="Or click Load Multi-Track Demo for instant Host + Guest voice cleanup"
        />
      ) : (
        <div className="space-y-5">
          {/* Stats */}
          {stats && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <StatCard
                label="Duration"
                value={`${stats.cleanedDuration.toFixed(1)}s`}
                hint={`from ${stats.originalDuration.toFixed(1)}s original`}
              />
              <StatCard
                label="Silence Trimmed"
                value={`${stats.removedPct}%`}
                hint={`${stats.removedSec.toFixed(1)}s cut`}
              />
              <StatCard
                label="Peak Loudness"
                value={`${stats.peakAfterDb} dB`}
                hint={`was ${stats.peakBeforeDb} dB`}
              />
              <StatCard
                label="Speech Segments"
                value={stats.speechSegments}
                hint={`${chapters.length} chapter(s)`}
              />
            </div>
          )}

          {/* Waveform + A/B Player */}
          <SectionCard
            title="Waveform Timeline & Instant A/B Player"
            subtitle={
              abMode === 'before'
                ? 'Original Mix (green = detected speech, amber lines = chapters)'
                : 'Cleaned Master (denoised, trimmed, EQ + compressed & normalized)'
            }
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => switchAb('before')}
                    className={`rounded-md px-3 py-1 font-medium cursor-pointer ${
                      abMode === 'before' ? 'bg-indigo-600 text-white' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    Before (Raw)
                  </button>
                  <button
                    type="button"
                    onClick={() => switchAb('after')}
                    className={`rounded-md px-3 py-1 font-medium cursor-pointer ${
                      abMode === 'after' ? 'bg-emerald-600 text-white' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    After (Clean)
                  </button>
                </div>
                <ActionButton
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    if (isPlaying) stopPlayback();
                    else if (activeBuffer) void startPlayback(activeBuffer, playProgress * activeBuffer.duration);
                  }}
                  icon={isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                >
                  {isPlaying ? 'Pause' : 'Play'}
                </ActionButton>
              </div>
            }
          >
            <canvas
              ref={waveRef}
              width={960}
              height={130}
              onClick={handleSeek}
              className="w-full cursor-pointer rounded-xl border border-[var(--border-subtle)]"
              title="Click waveform to seek"
            />
            {activeBuffer && (
              <div className="mt-1.5 flex justify-between font-mono text-[11px] text-[var(--text-muted)]">
                <span>{formatTimestamp(playProgress * activeBuffer.duration)}</span>
                <span>{formatTimestamp(activeBuffer.duration)}</span>
              </div>
            )}
          </SectionCard>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {/* Tracks */}
            <SectionCard
              className="lg:col-span-2"
              title={`Multi-Track Mixer (${tracks.length})`}
              actions={
                <DropZone
                  accept="audio/*,video/*"
                  multiple
                  onFiles={handleFiles}
                  compact
                  title="Add Track"
                  subtitle=""
                  className="!px-3 !py-1.5 !flex-row !gap-2 !rounded-lg"
                />
              }
            >
              <div className="space-y-3">
                {tracks.map((t) => (
                  <div
                    key={t.id}
                    className={`rounded-xl border p-3 transition-opacity ${
                      t.muted
                        ? 'border-[var(--border-subtle)] opacity-50'
                        : 'border-[var(--border-strong)] bg-[var(--bg-elevated)]/60'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={() =>
                            setTracks((prev) => prev.map((x) => (x.id === t.id ? { ...x, muted: !x.muted } : x)))
                          }
                          className="rounded-lg bg-[var(--bg-surface)] p-1.5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                        >
                          {t.muted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4 text-emerald-400" />}
                        </button>
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-[var(--text-primary)]">{t.name}</div>
                          <div className="text-[10px] text-[var(--text-muted)]">
                            {t.buffer.duration.toFixed(1)}s · {t.buffer.sampleRate} Hz · {t.buffer.numberOfChannels}ch
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setTracks((prev) => prev.filter((x) => x.id !== t.id))}
                        className="rounded p-1 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="mt-2.5 grid grid-cols-2 gap-4">
                      <SliderField
                        label="Gain"
                        value={t.gain}
                        min={0}
                        max={1.5}
                        step={0.05}
                        unit="x"
                        onChange={(v) =>
                          setTracks((prev) => prev.map((x) => (x.id === t.id ? { ...x, gain: v } : x)))
                        }
                      />
                      <SliderField
                        label="Pan (L/R)"
                        value={t.pan}
                        min={-1}
                        max={1}
                        step={0.05}
                        onChange={(v) =>
                          setTracks((prev) => prev.map((x) => (x.id === t.id ? { ...x, pan: v } : x)))
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>
            </SectionCard>

            {/* Cleanup Chain Controls */}
            <SectionCard title="DSP Cleanup & Mastering Chain">
              <div className="space-y-3">
                <SliderField
                  label="Spectral Denoise"
                  value={settings.denoiseStrength}
                  min={0}
                  max={1}
                  step={0.05}
                  onChange={(v) => setSettings((s) => ({ ...s, denoiseStrength: v }))}
                />
                <SliderField
                  label="Compressor Amount"
                  value={settings.compressorAmount}
                  min={0}
                  max={1}
                  step={0.05}
                  onChange={(v) => setSettings((s) => ({ ...s, compressorAmount: v }))}
                />
                <SliderField
                  label="Normalize Peak"
                  value={settings.normalizeTargetDb}
                  min={-6}
                  max={-0.5}
                  step={0.5}
                  unit=" dB"
                  onChange={(v) => setSettings((s) => ({ ...s, normalizeTargetDb: v }))}
                />
                <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.voiceEq}
                    onChange={(e) => setSettings((s) => ({ ...s, voiceEq: e.target.checked }))}
                  />
                  Broadcast Voice EQ (85Hz cut + warmth + presence)
                </label>
                <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.trimSilence}
                    onChange={(e) => setSettings((s) => ({ ...s, trimSilence: e.target.checked }))}
                  />
                  Auto-trim silences & long pauses (VAD)
                </label>
                {settings.trimSilence && (
                  <>
                    <SliderField
                      label="VAD Threshold Ratio"
                      value={settings.vadThresholdRatio}
                      min={1.4}
                      max={4.5}
                      step={0.1}
                      unit="x"
                      onChange={(v) => setSettings((s) => ({ ...s, vadThresholdRatio: v }))}
                    />
                    <SliderField
                      label="Min Silence Gap"
                      value={settings.minSilenceMs}
                      min={180}
                      max={1200}
                      step={30}
                      unit="ms"
                      onChange={(v) => setSettings((s) => ({ ...s, minSilenceMs: v }))}
                    />
                    <SliderField
                      label="Edge Padding"
                      value={settings.paddingMs}
                      min={20}
                      max={250}
                      step={10}
                      unit="ms"
                      onChange={(v) => setSettings((s) => ({ ...s, paddingMs: v }))}
                    />
                  </>
                )}
                <ActionButton
                  variant="primary"
                  size="sm"
                  className="w-full"
                  loading={processing}
                  onClick={() => void processAll(tracks, settings)}
                  icon={<Wand2 className="h-3.5 w-3.5" />}
                >
                  Re-Process Master
                </ActionButton>
              </div>
            </SectionCard>
          </div>

          {/* Chapters & Exports */}
          <SectionCard
            title="Chapters & Exports"
            subtitle="Edit chapter titles inline • Click timestamp to jump"
            actions={
              <div className="flex flex-wrap gap-2">
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                  onClick={() => {
                    if (cleaned) setChapters(generateOfflineChapters(cleaned, segments));
                  }}
                >
                  Auto-Segment
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  loading={whisperLoading}
                  icon={<Cpu className="h-3.5 w-3.5" />}
                  onClick={handleWhisperChapters}
                >
                  Whisper AI Chapters
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Plus className="h-3.5 w-3.5" />}
                  onClick={() =>
                    setChapters((prev) => [
                      ...prev,
                      {
                        id: `ch-${Date.now()}`,
                        startSec: Math.round((playProgress * (activeBuffer?.duration ?? 0)) * 10) / 10,
                        title: `Chapter ${prev.length + 1}`,
                        summary: 'Manual marker',
                      },
                    ])
                  }
                >
                  Add Marker
                </ActionButton>
              </div>
            }
          >
            {whisperLoading && (
              <ProgressBar value={whisperProgress.value} label={whisperProgress.label} className="mb-3" />
            )}
            <div className="space-y-2">
              {chapters.map((ch) => (
                <div
                  key={ch.id}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-2 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (!activeBuffer) return;
                      const frac = Math.max(0, Math.min(1, ch.startSec / activeBuffer.duration));
                      setPlayProgress(frac);
                      void startPlayback(activeBuffer, ch.startSec);
                    }}
                    className="rounded bg-amber-500/20 px-2 py-1 font-mono font-semibold text-amber-300 cursor-pointer hover:bg-amber-500/30"
                  >
                    {formatTimestamp(ch.startSec)}
                  </button>
                  <input
                    value={ch.title}
                    onChange={(e) =>
                      setChapters((prev) => prev.map((x) => (x.id === ch.id ? { ...x, title: e.target.value } : x)))
                    }
                    className="min-w-0 flex-1 bg-transparent font-medium text-[var(--text-primary)] outline-none focus:text-indigo-300"
                  />
                  <span className="hidden text-[11px] text-[var(--text-muted)] sm:inline">{ch.summary}</span>
                  <button
                    type="button"
                    onClick={() => setChapters((prev) => prev.filter((x) => x.id !== ch.id))}
                    className="rounded p-1 text-[var(--text-muted)] hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
              <div className="flex flex-wrap gap-2">
                <CopyButton text={youtubeText} label="Copy YouTube Timestamps" />
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => downloadText(JSON.stringify(chapters, null, 2), 'chapters.json', 'application/json')}
                >
                  Chapters JSON
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => downloadText(chaptersToSrt(chapters, cleaned?.duration ?? rawMix?.duration ?? 0), 'podcast-chapters.srt')}
                >
                  SRT
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => downloadText(chaptersToVtt(chapters, cleaned?.duration ?? rawMix?.duration ?? 0), 'podcast-chapters.vtt', 'text/vtt')}
                >
                  VTT
                </ActionButton>
              </div>
              {cleaned && (
                <ActionButton
                  variant="primary"
                  size="sm"
                  icon={<Download className="h-3.5 w-3.5" />}
                  onClick={handleExportWav}
                >
                  Download Cleaned WAV
                </ActionButton>
              )}
            </div>
          </SectionCard>
        </div>
      )}
    </ToolShell>
  );
}
