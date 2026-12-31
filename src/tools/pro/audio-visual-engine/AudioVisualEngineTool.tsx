import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Mic, MicOff, Pause, Play, Radio, Square, Video } from 'lucide-react';
import {
  ActionButton,
  captureCanvasStreamToVideo,
  decodeAudioFile,
  detectBeatsAndOnsets,
  DisposableRegistry,
  downloadBlob,
  downloadText,
  drawWaveform,
  DropZone,
  generateSampleAudioBuffer,
  ProgressBar,
  SectionCard,
  SliderField,
  StatCard,
  ToolShell,
  useToast,
  type BeatAnalysisResult,
} from '../../../core';
import {
  extractBands,
  VISUALIZER_PALETTES,
  VisualizerEngine,
  type AudioBands,
  type PaletteId,
  type VisualizerMode,
} from './visualizers';

const MODES: { id: VisualizerMode; label: string }[] = [
  { id: 'radial', label: 'Radial Spectrum' },
  { id: 'synthwave', label: 'Synthwave Grid' },
  { id: 'nebula', label: 'Particle Nebula' },
  { id: 'oscilloscope', label: 'Oscilloscope' },
  { id: 'fluid', label: 'Fluid Bars' },
];

export default function AudioVisualEngineTool() {
  const { toast } = useToast();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const waveRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<VisualizerEngine>(new VisualizerEngine());
  const registryRef = useRef<DisposableRegistry>(new DisposableRegistry());

  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const destRef = useRef<MediaStreamAudioDestinationNode | null>(null);
  const rafRef = useRef<number>(0);
  const playStartCtxTimeRef = useRef(0);
  const playOffsetRef = useRef(0);
  const prevBassRef = useRef(0);
  const kickPulseRef = useRef(0);
  const exportAbortRef = useRef<AbortController | null>(null);
  const unmountedRef = useRef(false);

  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [sourceLabel, setSourceLabel] = useState('');
  const [beats, setBeats] = useState<BeatAnalysisResult | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMic, setIsMic] = useState(false);
  const [progress, setProgress] = useState(0);

  const [mode, setMode] = useState<VisualizerMode>('radial');
  const [paletteId, setPaletteId] = useState<PaletteId>('cyber');
  const [sensitivity, setSensitivity] = useState(1.25);
  const [smoothing, setSmoothing] = useState(0.8);
  const [glow, setGlow] = useState(0.9);
  const [shake, setShake] = useState(0.5);
  const [exportDuration, setExportDuration] = useState(6);
  const [recording, setRecording] = useState(false);
  const [recordPct, setRecordPct] = useState(0);
  const [liveBands, setLiveBands] = useState<AudioBands>({
    subBass: 0,
    mid: 0,
    vocal: 0,
    treble: 0,
    rms: 0,
    kickPulse: 0,
  });

  // Refs for smooth 60fps loop reads
  const paramsRef = useRef({ mode, paletteId, sensitivity, smoothing, glow, shake });
  useEffect(() => {
    paramsRef.current = { mode, paletteId, sensitivity, smoothing, glow, shake };
    if (analyserRef.current) {
      analyserRef.current.smoothingTimeConstant = smoothing;
    }
  }, [glow, mode, paletteId, sensitivity, shake, smoothing]);

  const ensureAudioContext = useCallback(() => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx();
      registryRef.current.trackAudioContext(ctx);
      audioCtxRef.current = ctx;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = paramsRef.current.smoothing;
      analyserRef.current = analyser;

      const dest = ctx.createMediaStreamDestination();
      destRef.current = dest;
    }
    return audioCtxRef.current;
  }, []);

  const stopPlayback = useCallback(() => {
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.onended = null;
        sourceNodeRef.current.stop();
        sourceNodeRef.current.disconnect();
      } catch {
        /* ignore */
      }
      sourceNodeRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    setIsPlaying(false);
    setIsMic(false);
  }, []);

  // Main 60fps render loop
  useEffect(() => {
    const freq = new Uint8Array(512);
    const wave = new Uint8Array(512);
    let lastHudUpdate = 0;

    const tick = (now: number) => {
      rafRef.current = requestAnimationFrame(tick);
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const t = now / 1000;
      const analyser = analyserRef.current;
      if (analyser && (isPlaying || isMic)) {
        analyser.getByteFrequencyData(freq);
        analyser.getByteTimeDomainData(wave);
      } else {
        // Gentle idle breathing spectrum when stopped so stage always looks alive
        for (let i = 0; i < freq.length; i++) {
          const id = i / freq.length;
          const v =
            Math.max(
              0,
              Math.sin(t * 2.2 - id * 10) * 0.5 + 0.5
            ) *
            Math.exp(-id * 3.5) *
            95;
          freq[i] = Math.round(v);
        }
        for (let i = 0; i < wave.length; i++) {
          wave[i] = Math.round(
            128 + Math.sin(i * 0.08 + t * 3) * 18 * Math.sin(t * 1.3 + i * 0.02)
          );
        }
      }

      const bands = extractBands(freq);
      const deltaBass = bands.subBass - prevBassRef.current;
      prevBassRef.current = bands.subBass;
      if (deltaBass > 0.065 && bands.subBass > 0.28) {
        kickPulseRef.current = Math.min(1, deltaBass * 6.5);
      } else {
        kickPulseRef.current = Math.max(0, kickPulseRef.current * 0.84);
      }
      bands.kickPulse = kickPulseRef.current;

      const { mode: m, paletteId: pid, sensitivity: sens, glow: gl, shake: sh } = paramsRef.current;
      engineRef.current.render(ctx, canvas.width, canvas.height, m, {
        time: t,
        freq,
        wave,
        bands,
        palette: VISUALIZER_PALETTES[pid],
        sensitivity: sens,
        glow: gl,
        shake: sh,
      });

      if (now - lastHudUpdate > 75) {
        lastHudUpdate = now;
        setLiveBands({ ...bands });
        if (isPlaying && audioBuffer && audioCtxRef.current) {
          const elapsed = playOffsetRef.current + (audioCtxRef.current.currentTime - playStartCtxTimeRef.current);
          const pct = Math.max(0, Math.min(1, elapsed / Math.max(0.01, audioBuffer.duration)));
          setProgress(pct);
        }
      }
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [audioBuffer, isMic, isPlaying]);

  // Draw waveform with beat markers
  useEffect(() => {
    const wc = waveRef.current;
    if (!wc || !audioBuffer) return;
    drawWaveform(wc, audioBuffer, {
      color: VISUALIZER_PALETTES[paletteId].secondary,
      background: '#090d16',
      markers: beats?.beatTimes,
      markerColor: 'rgba(245, 158, 11, 0.55)',
      progress,
    });
  }, [audioBuffer, beats, paletteId, progress]);

  // Dispose on unmount
  useEffect(() => {
    unmountedRef.current = false;
    const reg = registryRef.current;
    return () => {
      unmountedRef.current = true;
      cancelAnimationFrame(rafRef.current);
      exportAbortRef.current?.abort();
      stopPlayback();
      reg.disposeAll();
    };
  }, [stopPlayback]);

  const startPlayback = useCallback(
    async (buf: AudioBuffer, offsetSec = 0) => {
      stopPlayback();
      if (unmountedRef.current) return;
      const ctx = ensureAudioContext();
      if (ctx.state === 'suspended') {
        try {
          await ctx.resume();
        } catch {
          return;
        }
      }
      if (unmountedRef.current || ctx.state === 'closed' || audioCtxRef.current !== ctx) return;
      const analyser = analyserRef.current;
      const dest = destRef.current;
      if (!analyser || !dest) return;

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;

      src.connect(analyser);
      analyser.connect(ctx.destination);
      analyser.connect(dest);

      playStartCtxTimeRef.current = ctx.currentTime;
      playOffsetRef.current = offsetSec % buf.duration;
      src.start(0, playOffsetRef.current);
      sourceNodeRef.current = src;
      setIsPlaying(true);
    },
    [ensureAudioContext, stopPlayback]
  );

  const handleLoadDemo = useCallback(() => {
    stopPlayback();
    const buf = generateSampleAudioBuffer(8);
    const analysis = detectBeatsAndOnsets(buf);
    setAudioBuffer(buf);
    setBeats(analysis);
    setSourceLabel('synth-120bpm-demo.wav');
    setProgress(0);
    playOffsetRef.current = 0;
    toast(`Demo loaded: ${analysis.bpm} BPM`, {
      description: `${analysis.beatTimes.length} beats & ${analysis.onsets.length} onsets detected.`,
      kind: 'success',
    });
    void startPlayback(buf, 0);
  }, [startPlayback, stopPlayback, toast]);

  const handleFiles = useCallback(
    async (files: File[]) => {
      const file = files[0];
      if (!file) return;
      try {
        stopPlayback();
        const buf = await decodeAudioFile(file);
        const analysis = detectBeatsAndOnsets(buf);
        setAudioBuffer(buf);
        setBeats(analysis);
        setSourceLabel(file.name);
        setProgress(0);
        playOffsetRef.current = 0;
        toast(`Loaded ${file.name} (${analysis.bpm} BPM)`, {
          description: `${buf.duration.toFixed(1)}s • ${analysis.onsets.length} onsets detected.`,
          kind: 'success',
        });
        void startPlayback(buf, 0);
      } catch (err) {
        toast('Could not decode audio file', {
          description: err instanceof Error ? err.message : 'Unsupported format',
          kind: 'error',
        });
      }
    },
    [startPlayback, stopPlayback, toast]
  );

  const handleToggleMic = useCallback(async () => {
    if (isMic) {
      stopPlayback();
      return;
    }
    try {
      stopPlayback();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (unmountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      micStreamRef.current = stream;
      const ctx = ensureAudioContext();
      if (ctx.state === 'suspended') {
        try {
          await ctx.resume();
        } catch {
          stream.getTracks().forEach((t) => t.stop());
          if (micStreamRef.current === stream) micStreamRef.current = null;
          return;
        }
      }
      if (unmountedRef.current || ctx.state === 'closed' || audioCtxRef.current !== ctx || !analyserRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        if (micStreamRef.current === stream) micStreamRef.current = null;
        return;
      }
      const micSrc = ctx.createMediaStreamSource(stream);
      // Connect only to analyser to avoid feedback screech!
      micSrc.connect(analyserRef.current);
      setIsMic(true);
      setSourceLabel('Live Microphone');
      toast('Microphone reactive mode active', { kind: 'info' });
    } catch (err) {
      toast('Microphone access denied', {
        description: err instanceof Error ? err.message : 'Permission required',
        kind: 'warning',
      });
    }
  }, [ensureAudioContext, isMic, stopPlayback, toast]);

  const handleSeek = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!audioBuffer || !waveRef.current) return;
    const rect = waveRef.current.getBoundingClientRect();
    const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    setProgress(frac);
    playOffsetRef.current = frac * audioBuffer.duration;
    if (isPlaying) void startPlayback(audioBuffer, playOffsetRef.current);
  };

  const handleExportVideo = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setRecording(true);
    setRecordPct(0);
    const ac = new AbortController();
    exportAbortRef.current = ac;

    try {
      if (audioBuffer && !isPlaying && !isMic) {
        await startPlayback(audioBuffer, 0);
      }
      const res = await captureCanvasStreamToVideo(canvas, exportDuration * 1000, {
        fps: 30,
        audioStream: destRef.current?.stream ?? null,
        signal: ac.signal,
        onProgress: (p) => setRecordPct(p),
      });
      downloadBlob(res.blob, `audio-visual-${mode}.${res.extension}`);
      toast(`Exported ${exportDuration}s ${res.extension.toUpperCase()} video`, {
        description: `${(res.blob.size / (1024 * 1024)).toFixed(2)} MB`,
        kind: 'success',
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        toast('Video export cancelled', { kind: 'info' });
      } else {
        toast('Video export failed', {
          description: err instanceof Error ? err.message : 'MediaRecorder error',
          kind: 'error',
        });
      }
    } finally {
      setRecording(false);
      setRecordPct(0);
      exportAbortRef.current = null;
    }
  };

  const handleExportBeats = () => {
    if (!beats) return;
    downloadText(
      JSON.stringify({ source: sourceLabel, ...beats }, null, 2),
      'beat-markers.json',
      'application/json'
    );
    toast('Exported beat-markers.json', { kind: 'success' });
  };

  return (
    <ToolShell
      title="Audio-Reactive Visual Engine"
      description="Real-time 60fps FFT & kick-onset visual synthesizer with 5 reactive canvas engines, live mic mode, interactive waveform beat seeking, MP4/WebM capture, and beat marker JSON export."
      badge="Pro #27"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
            variant={isMic ? 'danger' : 'secondary'}
            size="sm"
            onClick={handleToggleMic}
            icon={isMic ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
          >
            {isMic ? 'Stop Mic' : 'Mic Input'}
          </ActionButton>
          {beats && (
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={handleExportBeats}
              icon={<Download className="h-3.5 w-3.5" />}
            >
              Beats JSON
            </ActionButton>
          )}
        </div>
      }
    >
      {/* Main Stage */}
      <SectionCard className="!p-3">
        <div className="relative overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[#060714]">
          <canvas
            ref={canvasRef}
            width={1024}
            height={576}
            className="block aspect-video w-full object-contain"
          />
          <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-medium text-white backdrop-blur">
              <Radio className={`h-3 w-3 ${isPlaying || isMic ? 'text-emerald-400 animate-pulse' : 'text-slate-400'}`} />
              {isMic ? 'LIVE MIC' : isPlaying ? sourceLabel : 'IDLE PREVIEW'}
            </span>
            {beats && (
              <span className="rounded-full bg-black/60 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-amber-300 backdrop-blur">
                {beats.bpm} BPM
              </span>
            )}
          </div>
          {liveBands.kickPulse > 0.35 && (
            <div className="pointer-events-none absolute right-3 top-3 rounded-full bg-rose-500/80 px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-white">
              KICK
            </div>
          )}
        </div>

        {/* Mode bar */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  mode === m.id
                    ? 'border-indigo-400 bg-indigo-600 text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {Object.values(VISUALIZER_PALETTES).map((pal) => (
              <button
                key={pal.id}
                type="button"
                onClick={() => setPaletteId(pal.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium cursor-pointer ${
                  paletteId === pal.id
                    ? 'border-white/60 bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] bg-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: pal.primary }} />
                {pal.label}
              </button>
            ))}
          </div>
        </div>
      </SectionCard>

      {/* Audio Upload + Transport */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <SectionCard title="Audio Source & Beat Timeline" className="lg:col-span-2">
          {!audioBuffer ? (
            <DropZone
              accept="audio/*"
              onFiles={handleFiles}
              compact
              title="Drop MP3, WAV, OGG or M4A track"
              subtitle="Or click Load Demo Sample / Mic Input above"
            />
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ActionButton
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      if (isPlaying) stopPlayback();
                      else void startPlayback(audioBuffer, playOffsetRef.current);
                    }}
                    icon={isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  >
                    {isPlaying ? 'Pause' : 'Play'}
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      stopPlayback();
                      playOffsetRef.current = 0;
                      setProgress(0);
                    }}
                    icon={<Square className="h-3.5 w-3.5" />}
                  >
                    Reset
                  </ActionButton>
                  <span className="text-xs font-medium text-[var(--text-secondary)]">
                    {sourceLabel} · {(progress * audioBuffer.duration).toFixed(1)}s /{' '}
                    {audioBuffer.duration.toFixed(1)}s
                  </span>
                </div>
                <DropZone
                  accept="audio/*"
                  onFiles={handleFiles}
                  compact
                  title="Change Track"
                  subtitle=""
                  className="!px-3 !py-1.5 !flex-row !gap-2 !rounded-lg"
                />
              </div>
              <canvas
                ref={waveRef}
                width={900}
                height={110}
                onClick={handleSeek}
                className="w-full cursor-pointer rounded-lg border border-[var(--border-subtle)]"
                title="Click to seek"
              />
              {beats && (
                <div className="grid grid-cols-3 gap-2">
                  <StatCard label="Estimated BPM" value={beats.bpm} />
                  <StatCard label="Beat Markers" value={beats.beatTimes.length} />
                  <StatCard label="Detected Onsets" value={beats.onsets.length} />
                </div>
              )}
            </div>
          )}

          {/* Live FFT Bands */}
          <div className="mt-4 grid grid-cols-4 gap-3">
            {[
              { label: 'Sub-Bass / Kick', val: liveBands.subBass, color: 'bg-rose-500' },
              { label: 'Mid Energy', val: liveBands.mid, color: 'bg-indigo-500' },
              { label: 'Vocal Presence', val: liveBands.vocal, color: 'bg-teal-400' },
              { label: 'Treble / Air', val: liveBands.treble, color: 'bg-amber-400' },
            ].map((b) => (
              <div key={b.label} className="space-y-1">
                <div className="flex justify-between text-[10px] text-[var(--text-muted)]">
                  <span>{b.label}</span>
                  <span className="tabular-nums">{Math.round(b.val * 100)}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                  <div
                    className={`h-full rounded-full transition-all duration-75 ${b.color}`}
                    style={{ width: `${Math.min(100, Math.round(b.val * 100))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </SectionCard>

        {/* Parameters & Video Export */}
        <SectionCard title="Visual Controls & Export">
          <div className="space-y-3.5">
            <SliderField label="Sensitivity" value={sensitivity} min={0.4} max={2.4} step={0.05} unit="x" onChange={setSensitivity} />
            <SliderField label="FFT Smoothing" value={smoothing} min={0.2} max={0.95} step={0.05} onChange={setSmoothing} />
            <SliderField label="Bloom / Glow" value={glow} min={0} max={1.6} step={0.1} onChange={setGlow} />
            <SliderField label="Kick Camera Shake" value={shake} min={0} max={1.2} step={0.1} onChange={setShake} />

            <div className="border-t border-[var(--border-subtle)] pt-3">
              <SliderField
                label="Export Duration"
                value={exportDuration}
                min={3}
                max={15}
                step={1}
                unit="s"
                onChange={setExportDuration}
              />
              {recording ? (
                <div className="mt-3 space-y-2">
                  <ProgressBar value={recordPct} label="Recording canvas stream…" />
                  <ActionButton
                    variant="danger"
                    size="sm"
                    className="w-full"
                    onClick={() => exportAbortRef.current?.abort()}
                  >
                    Cancel Export
                  </ActionButton>
                </div>
              ) : (
                <ActionButton
                  variant="primary"
                  size="sm"
                  className="mt-3 w-full"
                  onClick={handleExportVideo}
                  icon={<Video className="h-3.5 w-3.5" />}
                >
                  Record {exportDuration}s Video
                </ActionButton>
              )}
            </div>
          </div>
        </SectionCard>
      </div>
    </ToolShell>
  );
}
