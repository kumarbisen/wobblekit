import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Circle,
  Download,
  Mic,
  MicOff,
  Monitor,
  Pause,
  Play,
  Square,
  Trash2,
  Video,
} from 'lucide-react';
import {
  captureCanvasStreamToVideo,
  decodeAudioFile,
  DisposableRegistry,
  downloadBlob,
  encodeWav,
  formatBytes,
  generateSampleAudioBuffer,
  pickSupportedVideoMime,
} from '../../../core';
import {
  ActionButton,
  SectionCard,
  SliderField,
  StatCard,
  Tabs,
  ToolShell,
  useToast,
} from '../../../core/ui';

type CaptureMode = 'screen-mic' | 'screen' | 'mic';
type RecStatus = 'idle' | 'recording' | 'paused' | 'ready';

function formatClock(ms: number): string {
  const totalSec = Math.max(0, ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const tenths = Math.floor((totalSec * 10) % 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function pickAudioRecorderMime(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
    const options = [
      { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
      { mimeType: 'audio/webm', ext: 'webm' },
      { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
      { mimeType: 'audio/mp4', ext: 'm4a' },
    ];
    for (const opt of options) {
      if (MediaRecorder.isTypeSupported(opt.mimeType)) return opt;
    }
  }
  return { mimeType: 'audio/webm', ext: 'webm' };
}

export default function ScreenMicRecorderTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  if (!registryRef.current) registryRef.current = new DisposableRegistry();

  const [mode, setMode] = useState<CaptureMode>('screen-mic');
  const [status, setStatus] = useState<RecStatus>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [includeSystemAudio, setIncludeSystemAudio] = useState(true);
  const [micMuted, setMicMuted] = useState(false);
  const [micGainVal, setMicGainVal] = useState(1);
  const [sysGainVal, setSysGainVal] = useState(0.8);
  const [frameRate, setFrameRate] = useState(30);
  const [bitrateMbps, setBitrateMbps] = useState(3.5);

  const [elapsedMs, setElapsedMs] = useState(0);
  const [liveBytes, setLiveBytes] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [peakLevel, setPeakLevel] = useState(0);

  // Recorded / demo output
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [recordedExt, setRecordedExt] = useState<string>('webm');
  const [recordedMime, setRecordedMime] = useState<string>('video/webm');
  const [recordedKind, setRecordedKind] = useState<'video' | 'audio'>('video');
  const [exportingWav, setExportingWav] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);

  // Live refs
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const displayStreamRef = useRef<MediaStream | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const mixedStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const micGainNodeRef = useRef<GainNode | null>(null);
  const sysGainNodeRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafRef = useRef<number>(0);
  const timerRef = useRef<number>(0);
  const startWallRef = useRef<number>(0);
  const accumulatedMsRef = useRef<number>(0);
  const meterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveVideoRef = useRef<HTMLVideoElement | null>(null);

  const capabilities = useMemo(() => {
    const hasMediaDevices = typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices);
    const hasDisplay = hasMediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function';
    const hasMic = hasMediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function';
    const hasRecorder = typeof MediaRecorder !== 'undefined';
    const videoMime = pickSupportedVideoMime();
    const audioMime = pickAudioRecorderMime();
    return { hasDisplay, hasMic, hasRecorder, videoMime, audioMime };
  }, []);

  const cleanupStreams = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    window.clearInterval(timerRef.current);

    for (const ref of [displayStreamRef, micStreamRef, mixedStreamRef]) {
      ref.current?.getTracks().forEach((t) => {
        try {
          t.onended = null;
          t.stop();
        } catch {
          /* ignore */
        }
      });
      ref.current = null;
    }

    if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
      void audioCtxRef.current.close().catch(() => undefined);
    }
    audioCtxRef.current = null;
    analyserRef.current = null;
    micGainNodeRef.current = null;
    sysGainNodeRef.current = null;

    if (liveVideoRef.current) {
      liveVideoRef.current.srcObject = null;
    }
    setAudioLevel(0);
  }, []);

  useEffect(() => {
    const reg = registryRef.current;
    return () => {
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {
        /* ignore */
      }
      cleanupStreams();
      reg?.disposeAll();
    };
  }, [cleanupStreams]);

  // Apply live gain changes while recording
  useEffect(() => {
    if (micGainNodeRef.current) {
      micGainNodeRef.current.gain.value = micMuted ? 0 : micGainVal;
    }
  }, [micGainVal, micMuted]);

  useEffect(() => {
    if (sysGainNodeRef.current) {
      sysGainNodeRef.current.gain.value = sysGainVal;
    }
  }, [sysGainVal]);

  const startWaveformLoop = useCallback(() => {
    const draw = () => {
      const analyser = analyserRef.current;
      const canvas = meterCanvasRef.current;
      if (!analyser || !canvas) {
        rafRef.current = requestAnimationFrame(draw);
        return;
      }

      const data = new Uint8Array(analyser.fftSize);
      analyser.getByteTimeDomainData(data);

      let sumSq = 0;
      let maxAbs = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sumSq += v * v;
        const a = Math.abs(v);
        if (a > maxAbs) maxAbs = a;
      }
      const rms = Math.sqrt(sumSq / data.length);
      setAudioLevel(Math.min(1, rms * 2.2));
      setPeakLevel((prev) => Math.max(maxAbs, prev * 0.96));

      const ctx = canvas.getContext('2d');
      if (ctx) {
        const w = canvas.width;
        const h = canvas.height;
        const mid = h / 2;
        ctx.fillStyle = '#09090b';
        ctx.fillRect(0, 0, w, h);

        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, mid);
        ctx.lineTo(w, mid);
        ctx.stroke();

        ctx.strokeStyle = '#fafafa';
        ctx.lineWidth = 2;
        ctx.beginPath();
        const step = w / data.length;
        for (let i = 0; i < data.length; i++) {
          const y = mid + ((data[i] - 128) / 128) * (mid * 0.85);
          if (i === 0) ctx.moveTo(0, y);
          else ctx.lineTo(i * step, y);
        }
        ctx.stroke();
      }

      rafRef.current = requestAnimationFrame(draw);
    };
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(draw);
  }, []);

  const stopRecording = useCallback(() => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
    } else {
      cleanupStreams();
    }
  }, [cleanupStreams]);

  const startRecording = async () => {
    setErrorMsg(null);
    if (!capabilities.hasRecorder) {
      setErrorMsg('MediaRecorder API is not supported in this browser. Try a recent Chromium, Firefox, or Safari release.');
      return;
    }
    if (mode !== 'mic' && !capabilities.hasDisplay) {
      setErrorMsg('Screen capture (getDisplayMedia) is unavailable in this browser or context (requires HTTPS or localhost).');
      return;
    }
    if ((mode === 'mic' || mode === 'screen-mic') && !capabilities.hasMic) {
      setErrorMsg('Microphone capture (getUserMedia) is unavailable in this browser or context (requires HTTPS or localhost).');
      return;
    }

    cleanupStreams();
    chunksRef.current = [];
    setLiveBytes(0);
    setElapsedMs(0);
    setPeakLevel(0);
    accumulatedMsRef.current = 0;

    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const audioCtx = new Ctx();
      registryRef.current?.trackAudioContext(audioCtx);
      audioCtxRef.current = audioCtx;
      const mixDest = audioCtx.createMediaStreamDestination();
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyserRef.current = analyser;

      let hasAudioTrack = false;
      const outTracks: MediaStreamTrack[] = [];

      if (mode === 'screen' || mode === 'screen-mic') {
        const displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: frameRate, max: 60 } },
          audio: includeSystemAudio,
        });
        displayStreamRef.current = displayStream;

        const videoTracks = displayStream.getVideoTracks();
        if (videoTracks.length === 0) {
          throw new Error('No video track returned from screen share.');
        }
        outTracks.push(videoTracks[0]);

        // Handle native browser "Stop sharing" button cleanly
        videoTracks[0].onended = () => {
          stopRecording();
        };

        if (liveVideoRef.current) {
          liveVideoRef.current.srcObject = displayStream;
          await liveVideoRef.current.play().catch(() => undefined);
        }

        const sysAudioTracks = displayStream.getAudioTracks();
        if (includeSystemAudio && sysAudioTracks.length > 0) {
          const sysSrc = audioCtx.createMediaStreamSource(new MediaStream(sysAudioTracks));
          const sysGain = audioCtx.createGain();
          sysGain.gain.value = sysGainVal;
          sysSrc.connect(sysGain);
          sysGain.connect(mixDest);
          sysGain.connect(analyser);
          sysGainNodeRef.current = sysGain;
          hasAudioTrack = true;
        }
      }

      if (mode === 'mic' || mode === 'screen-mic') {
        try {
          const micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          });
          micStreamRef.current = micStream;
          const micSrc = audioCtx.createMediaStreamSource(micStream);
          const micGain = audioCtx.createGain();
          micGain.gain.value = micMuted ? 0 : micGainVal;
          micSrc.connect(micGain);
          micGain.connect(mixDest);
          micGain.connect(analyser);
          micGainNodeRef.current = micGain;
          hasAudioTrack = true;
        } catch (micErr) {
          if (mode === 'mic') throw micErr;
          toast('Microphone denied — continuing with screen only', {
            description: micErr instanceof Error ? micErr.message : 'Check browser mic permissions.',
            kind: 'warning',
          });
        }
      }

      if (hasAudioTrack) {
        for (const t of mixDest.stream.getAudioTracks()) {
          outTracks.push(t);
        }
      }

      const mixed = new MediaStream(outTracks);
      mixedStreamRef.current = mixed;

      const isAudioOnly = mode === 'mic';
      const chosen = isAudioOnly ? capabilities.audioMime : capabilities.videoMime;
      const recorderOptions: MediaRecorderOptions = {};
      if (chosen.mimeType && MediaRecorder.isTypeSupported(chosen.mimeType)) {
        recorderOptions.mimeType = chosen.mimeType;
      }
      if (!isAudioOnly) {
        recorderOptions.videoBitsPerSecond = Math.round(bitrateMbps * 1_000_000);
      }

      const recorder = new MediaRecorder(mixed, recorderOptions);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
          const total = chunksRef.current.reduce((s, p) => s + (p instanceof Blob ? p.size : 0), 0);
          setLiveBytes(total);
        }
      };

      recorder.onerror = () => {
        setErrorMsg('MediaRecorder encountered an encoding error.');
        stopRecording();
      };

      recorder.onstop = () => {
        const mime = recorder.mimeType || chosen.mimeType || (isAudioOnly ? 'audio/webm' : 'video/webm');
        const blob = new Blob(chunksRef.current, { type: mime });
        const url = registryRef.current!.createObjectURL(blob);
        setRecordedBlob(blob);
        setRecordedUrl((prev) => {
          if (prev) registryRef.current?.revokeObjectURL(prev);
          return url;
        });
        setRecordedMime(mime);
        const chosenExt = 'extension' in chosen ? chosen.extension : chosen.ext;
        setRecordedExt(chosenExt || (mime.includes('mp4') ? 'mp4' : 'webm'));
        setRecordedKind(isAudioOnly ? 'audio' : 'video');
        setLiveBytes(blob.size);
        setStatus('ready');
        cleanupStreams();
        toast('Recording saved to browser RAM', {
          description: `${formatBytes(blob.size)} · Ready to preview or download`,
          kind: 'success',
        });
      };

      recorder.start(250);
      startWallRef.current = performance.now();
      setStatus('recording');
      timerRef.current = window.setInterval(() => {
        setElapsedMs(accumulatedMsRef.current + (performance.now() - startWallRef.current));
      }, 100);
      if (hasAudioTrack) {
        startWaveformLoop();
      }
    } catch (err) {
      cleanupStreams();
      setStatus('idle');
      const message = err instanceof Error ? err.message : 'Permission denied or capture cancelled.';
      setErrorMsg(message);
    }
  };

  const togglePause = () => {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording') {
      rec.pause();
      accumulatedMsRef.current += performance.now() - startWallRef.current;
      window.clearInterval(timerRef.current);
      setStatus('paused');
    } else if (rec.state === 'paused') {
      rec.resume();
      startWallRef.current = performance.now();
      timerRef.current = window.setInterval(() => {
        setElapsedMs(accumulatedMsRef.current + (performance.now() - startWallRef.current));
      }, 100);
      setStatus('recording');
    }
  };

  const handleLoadDemo = async () => {
    setErrorMsg(null);
    setDemoLoading(true);
    try {
      if (mode === 'mic') {
        const buf = generateSampleAudioBuffer(4, 44100);
        const wav = encodeWav(buf);
        const url = registryRef.current!.createObjectURL(wav);
        setRecordedBlob(wav);
        setRecordedUrl((prev) => {
          if (prev) registryRef.current?.revokeObjectURL(prev);
          return url;
        });
        setRecordedExt('wav');
        setRecordedMime('audio/wav');
        setRecordedKind('audio');
        setElapsedMs(4000);
        setLiveBytes(wav.size);
        setStatus('ready');
        toast('Loaded demo mic recording', { description: formatBytes(wav.size), kind: 'success' });
      } else {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = 360;
        const ctx = canvas.getContext('2d')!;
        const res = await captureCanvasStreamToVideo(canvas, 2500, {
          fps: 24,
          videoBitsPerSecond: 1_500_000,
          onFrame: (elapsed, pct) => {
            ctx.fillStyle = '#09090b';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            // Mock browser chrome
            ctx.fillStyle = '#18181b';
            ctx.fillRect(0, 0, canvas.width, 34);
            ctx.fillStyle = '#a1a1aa';
            ctx.font = '12px ui-monospace, monospace';
            ctx.fillText('DEMO WINDOW — LOCAL CAPTURE PREVIEW', 16, 21);

            const bx = 60 + (pct / 100) * 440;
            ctx.strokeStyle = '#3f3f46';
            ctx.strokeRect(40, 64, 560, 256);
            ctx.fillStyle = '#fafafa';
            ctx.fillRect(bx, 150, 72, 72);
            ctx.font = '700 22px ui-sans-serif, system-ui, sans-serif';
            ctx.fillText(`REC  ${formatClock(elapsed)}`, 60, 114);
            ctx.fillStyle = '#a1a1aa';
            ctx.font = '13px ui-monospace, monospace';
            ctx.fillText('100% browser RAM · Zero upload', 60, 290);
          },
        });
        const url = registryRef.current!.createObjectURL(res.blob);
        setRecordedBlob(res.blob);
        setRecordedUrl((prev) => {
          if (prev) registryRef.current?.revokeObjectURL(prev);
          return url;
        });
        setRecordedExt(res.extension);
        setRecordedMime(res.mimeType);
        setRecordedKind('video');
        setElapsedMs(2500);
        setLiveBytes(res.blob.size);
        setStatus('ready');
        toast('Generated demo screen capture', { description: `${res.extension.toUpperCase()} · ${formatBytes(res.blob.size)}`, kind: 'success' });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not synthesize demo recording.');
    } finally {
      setDemoLoading(false);
    }
  };

  const handleDownloadOriginal = () => {
    if (!recordedBlob) return;
    const prefix = recordedKind === 'audio' ? 'mic-recording' : 'screen-recording';
    downloadBlob(recordedBlob, `${prefix}-${Date.now()}.${recordedExt}`);
    toast(`Downloaded ${recordedExt.toUpperCase()}`, { description: formatBytes(recordedBlob.size), kind: 'success' });
  };

  const handleDownloadWav = async () => {
    if (!recordedBlob) return;
    setExportingWav(true);
    try {
      if (recordedMime.includes('wav')) {
        downloadBlob(recordedBlob, `mic-recording-${Date.now()}.wav`);
      } else {
        const audioBuf = await decodeAudioFile(recordedBlob);
        const wav = encodeWav(audioBuf);
        downloadBlob(wav, `mic-recording-${Date.now()}.wav`);
        toast('Exported lossless WAV', { description: formatBytes(wav.size), kind: 'success' });
      }
    } catch (err) {
      toast('Could not convert to WAV', {
        description: err instanceof Error ? err.message : 'Track may not contain decodable audio.',
        kind: 'error',
      });
    } finally {
      setExportingWav(false);
    }
  };

  const resetRecording = () => {
    setRecordedBlob(null);
    setRecordedUrl((prev) => {
      if (prev) registryRef.current?.revokeObjectURL(prev);
      return null;
    });
    setElapsedMs(0);
    setLiveBytes(0);
    setPeakLevel(0);
    setStatus('idle');
    setErrorMsg(null);
  };

  return (
    <ToolShell
      title="Screen, Window & Mic Recorder"
      description="Zero-upload screen/tab/window capture with Web Audio mic mixing, or mic-only voiceover recording. Live waveform meter, Pause/Resume, RAM counter, and local MP4/WebM/WAV export."
      badge="#69 Media"
      worksOfflineInstant
      onLoadSample={() => void handleLoadDemo()}
      sampleLabel={demoLoading ? 'Generating…' : mode === 'mic' ? 'Load Demo Audio' : 'Load Demo Capture'}
      actions={
        status === 'ready' ? (
          <ActionButton variant="ghost" size="sm" onClick={resetRecording} icon={<Trash2 className="h-3.5 w-3.5" />}>
            Discard
          </ActionButton>
        ) : undefined
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs<CaptureMode>
          tabs={[
            { id: 'screen-mic', label: 'Screen + Mic' },
            { id: 'screen', label: 'Screen Only' },
            { id: 'mic', label: 'Mic Only (Audio)' },
          ]}
          active={mode}
          onChange={(next) => {
            if (status === 'recording' || status === 'paused') return;
            setMode(next);
            setErrorMsg(null);
          }}
        />
        <div className="font-mono text-xs text-[var(--text-muted)]">
          Format: {mode === 'mic' ? capabilities.audioMime.ext.toUpperCase() : capabilities.videoMime.extension.toUpperCase()}
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-4 text-xs text-[var(--text-primary)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="space-y-1">
            <div className="font-semibold">Capture permission or device unavailable</div>
            <p className="text-[var(--text-secondary)]">{errorMsg}</p>
            <p className="text-[var(--text-muted)]">
              Tip: Screen and mic recording require HTTPS (or localhost), browser site permission allowed, and a desktop browser for tab/window capture. Click <strong>Load Demo Capture</strong> above to test preview & export offline.
            </p>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Status"
          value={status === 'recording' ? 'REC' : status === 'paused' ? 'PAUSED' : status === 'ready' ? 'READY' : 'IDLE'}
          hint={mode === 'mic' ? 'Audio-only' : 'Video + audio mix'}
          icon={
            <Circle
              className={`h-3.5 w-3.5 ${status === 'recording' ? 'fill-[var(--text-primary)] animate-pulse' : ''}`}
            />
          }
        />
        <StatCard label="Elapsed Time" value={formatClock(elapsedMs)} hint="Live capture clock" icon={<Video className="h-4 w-4" />} />
        <StatCard label="RAM Buffer Size" value={formatBytes(liveBytes)} hint="Stored strictly in memory" icon={<Download className="h-4 w-4" />} />
        <StatCard label="Audio Peak" value={`${Math.round(peakLevel * 100)}%`} hint={micMuted ? 'Mic muted' : 'RMS/Peak meter'} icon={<Mic className="h-4 w-4" />} />
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Controls */}
        <SectionCard
          className="lg:col-span-4"
          title="Capture Settings"
          subtitle="Adjust audio mix & encoder bitrate"
        >
          <div className="space-y-4">
            {mode !== 'mic' && (
              <>
                <SliderField label="Target Frame Rate" value={frameRate} min={15} max={60} step={5} unit=" fps" onChange={setFrameRate} />
                <SliderField label="Video Bitrate" value={bitrateMbps} min={1} max={10} step={0.5} unit=" Mbps" onChange={setBitrateMbps} />
                <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 px-3.5 py-2.5 text-xs font-medium text-[var(--text-primary)]">
                  <input
                    type="checkbox"
                    checked={includeSystemAudio}
                    onChange={(e) => setIncludeSystemAudio(e.target.checked)}
                    disabled={status === 'recording' || status === 'paused'}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                  Capture tab / system audio (when supported)
                </label>
              </>
            )}

            {(mode === 'mic' || mode === 'screen-mic') && (
              <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3.5">
                <SliderField label="Microphone Gain" value={micGainVal} min={0} max={2} step={0.05} unit="x" onChange={setMicGainVal} />
                <ActionButton
                  size="sm"
                  variant="secondary"
                  className="w-full"
                  onClick={() => setMicMuted((m) => !m)}
                  icon={micMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                >
                  {micMuted ? 'Unmute Mic' : 'Mute Mic'}
                </ActionButton>
              </div>
            )}

            {mode !== 'mic' && includeSystemAudio && (
              <SliderField label="System Audio Gain" value={sysGainVal} min={0} max={2} step={0.05} unit="x" onChange={setSysGainVal} />
            )}

            {/* Transport */}
            <div className="flex flex-col gap-2 pt-2">
              {status === 'idle' || status === 'ready' ? (
                <ActionButton
                  variant="primary"
                  size="lg"
                  className="w-full"
                  onClick={() => void startRecording()}
                  icon={mode === 'mic' ? <Mic className="h-4 w-4" /> : <Monitor className="h-4 w-4" />}
                >
                  {status === 'ready' ? 'Start New Recording' : mode === 'mic' ? 'Start Mic Recording' : 'Select Screen & Record'}
                </ActionButton>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <ActionButton
                    variant="secondary"
                    onClick={togglePause}
                    icon={status === 'paused' ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                  >
                    {status === 'paused' ? 'Resume' : 'Pause'}
                  </ActionButton>
                  <ActionButton
                    variant="danger"
                    onClick={stopRecording}
                    icon={<Square className="h-4 w-4" />}
                  >
                    Stop
                  </ActionButton>
                </div>
              )}
            </div>
          </div>
        </SectionCard>

        {/* Live Stage / Playback */}
        <SectionCard
          className="lg:col-span-8"
          title={status === 'ready' ? 'Playback Preview & Export' : 'Live Monitor & Audio Meter'}
          subtitle={
            status === 'recording'
              ? 'Recording directly into browser RAM — nothing leaves this tab'
              : status === 'ready'
                ? `Captured ${formatClock(elapsedMs)} · ${formatBytes(liveBytes)} (${recordedMime})`
                : 'Select a capture source or click Load Demo to preview'
          }
        >
          {/* Live capture feed */}
          {(status === 'recording' || status === 'paused') && mode !== 'mic' && (
            <div className="mb-4 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[#09090b]">
              <video ref={liveVideoRef} muted playsInline className="block max-h-[340px] w-full object-contain" />
            </div>
          )}

          {/* Recorded playback preview */}
          {status === 'ready' && recordedUrl && (
            <div className="mb-4 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[#09090b] p-3">
              {recordedKind === 'video' ? (
                <video src={recordedUrl} controls playsInline className="block max-h-[380px] w-full rounded object-contain" />
              ) : (
                <audio src={recordedUrl} controls className="w-full" />
              )}
            </div>
          )}

          {/* Live waveform & level bar */}
          <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[#09090b]">
            <canvas ref={meterCanvasRef} width={800} height={110} className="block h-[96px] w-full" />
            <div className="border-t border-neutral-800 px-3 py-2">
              <div className="mb-1 flex items-center justify-between font-mono text-[11px] text-neutral-400">
                <span>AUDIO INPUT LEVEL</span>
                <span>{Math.round(audioLevel * 100)}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-800">
                <div
                  className="h-full rounded-full bg-white transition-all duration-75"
                  style={{ width: `${Math.round(audioLevel * 100)}%` }}
                />
              </div>
            </div>
          </div>

          {status === 'idle' && (
            <p className="mt-4 text-xs text-[var(--text-secondary)]">
              Browser compatibility: Screen capture requires <code className="rounded bg-[var(--bg-elevated)] px-1 py-0.5 font-mono">getDisplayMedia</code> (Chrome, Edge, Firefox, Safari desktop). All tracks are mixed locally via <code className="rounded bg-[var(--bg-elevated)] px-1 py-0.5 font-mono">AudioContext</code>.
            </p>
          )}

          {status === 'ready' && recordedBlob && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <ActionButton
                variant="primary"
                onClick={handleDownloadOriginal}
                icon={<Download className="h-4 w-4" />}
              >
                Download .{recordedExt.toUpperCase()} ({formatBytes(recordedBlob.size)})
              </ActionButton>
              {recordedKind === 'audio' && !recordedMime.includes('wav') && (
                <ActionButton
                  variant="secondary"
                  loading={exportingWav}
                  onClick={() => void handleDownloadWav()}
                  icon={<Download className="h-4 w-4" />}
                >
                  Convert & Download Lossless WAV
                </ActionButton>
              )}
            </div>
          )}
        </SectionCard>
      </div>
    </ToolShell>
  );
}
