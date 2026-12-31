import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Download,
  Hand,
  Pause,
  Play,
  RotateCcw,
  Save,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  DropZone,
  SectionCard,
  StatCard,
  ToolShell,
  downloadText,
  exportCsv,
  speakTextPreview,
  useToast,
} from '../../../core';
import {
  BONE_CONNECTIONS,
  JOINT_LABELS,
  NICHE_INFO,
  clearCoachSessions,
  deleteCoachSession,
  evaluatePose,
  generateDemoPose,
  estimatePoseFromVideoFrame,
  listCoachSessions,
  playCueTone,
  saveCoachSession,
  type CoachSession,
  type CoachingNiche,
  type JointKey,
  type PoseEvaluation,
  type PoseSkeleton,
} from './engine';

type InputMode = 'demo' | 'webcam' | 'upload';

const NICHES: CoachingNiche[] = ['squat', 'pushup', 'yoga', 'guitar', 'desk'];

export default function BodyFormCoachTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const uploadedImgRef = useRef<HTMLImageElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const prevLumaRef = useRef<Float32Array | null>(null);
  const rafRef = useRef<number | null>(null);

  const [mode, setMode] = useState<InputMode>('demo');
  const [niche, setNiche] = useState<CoachingNiche>('squat');
  const [running, setRunning] = useState(true);
  const [simulateDrift, setSimulateDrift] = useState(false);
  const [manualCalibrate, setManualCalibrate] = useState(false);
  const [toneEnabled, setToneEnabled] = useState(true);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [uploadKind, setUploadKind] = useState<'none' | 'video' | 'image'>('none');

  const poseRef = useRef<PoseSkeleton>(generateDemoPose('squat', 0, false));
  const draggingJointRef = useRef<JointKey | null>(null);
  const startTimeRef = useRef<number>(performance.now());
  const sessionStartRef = useRef<number>(Date.now());
  const repPhaseRef = useRef<'up' | 'down'>('up');
  const repsRef = useRef<number>(0);
  const scoreSamplesRef = useRef<number[]>([]);
  const driftAlertsRef = useRef<number>(0);
  const lastCueRef = useRef<number>(0);
  const lastUiSyncRef = useRef<number>(0);

  const [evaluation, setEvaluation] = useState<PoseEvaluation>(() =>
    evaluatePose('squat', generateDemoPose('squat', 0, false))
  );
  const [reps, setReps] = useState(0);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [avgScore, setAvgScore] = useState(100);
  const [driftAlerts, setDriftAlerts] = useState(0);
  const [sessions, setSessions] = useState<CoachSession[]>([]);

  const ensureAudioCtx = useCallback(() => {
    if (!audioCtxRef.current) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        const ctx = new Ctx();
        audioCtxRef.current = ctx;
        registryRef.current?.trackAudioContext(ctx);
      }
    }
    return audioCtxRef.current;
  }, []);

  const stopWebcam = useCallback(() => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (videoRef.current && mode === 'webcam') {
      videoRef.current.srcObject = null;
    }
  }, [mode]);

  const loadSessions = useCallback(async () => {
    try {
      const list = await listCoachSessions();
      setSessions(list);
    } catch {
      /* ignore IDB unavailable */
    }
  }, []);

  useEffect(() => {
    const reg = new DisposableRegistry();
    registryRef.current = reg;
    void loadSessions();
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      if (mediaStreamRef.current) mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      reg.disposeAll();
    };
  }, [loadSessions]);

  const resetMetrics = useCallback(
    (nextNiche: CoachingNiche = niche) => {
      repsRef.current = 0;
      repPhaseRef.current = 'up';
      scoreSamplesRef.current = [];
      driftAlertsRef.current = 0;
      sessionStartRef.current = Date.now();
      startTimeRef.current = performance.now();
      setReps(0);
      setElapsedSec(0);
      setAvgScore(100);
      setDriftAlerts(0);
      const initial = generateDemoPose(nextNiche, 0, false);
      poseRef.current = initial;
      setEvaluation(evaluatePose(nextNiche, initial));
    },
    [niche]
  );

  const handleSelectNiche = (next: CoachingNiche) => {
    setNiche(next);
    resetMetrics(next);
  };

  const handleStartWebcam = async () => {
    try {
      stopWebcam();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      mediaStreamRef.current = stream;
      if (!videoRef.current) {
        const v = document.createElement('video');
        v.muted = true;
        v.playsInline = true;
        videoRef.current = v;
      }
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      prevLumaRef.current = null;
      setMode('webcam');
      setRunning(true);
      setManualCalibrate(false);
      toast('Webcam connected locally (zero video uploaded)', { kind: 'success' });
    } catch (err) {
      toast(
        `Camera unavailable (${err instanceof Error ? err.message : 'permission denied'}). Use Demo Simulation or upload video.`,
        { kind: 'error' }
      );
    }
  };

  const handleUploadFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    stopWebcam();
    const url = registryRef.current?.createObjectURL(file) ?? URL.createObjectURL(file);
    if (file.type.startsWith('image/')) {
      const img = new Image();
      img.onload = () => {
        uploadedImgRef.current = img;
        setUploadKind('image');
        setMode('upload');
        setRunning(true);
        setManualCalibrate(true);
        poseRef.current = generateDemoPose(niche, 0, false);
        toast('Image loaded — drag skeleton joints to calibrate exact angles!', { kind: 'info' });
      };
      img.src = url;
    } else {
      if (!videoRef.current) {
        const v = document.createElement('video');
        v.muted = true;
        v.loop = true;
        v.playsInline = true;
        videoRef.current = v;
      }
      videoRef.current.srcObject = null;
      videoRef.current.src = url;
      await videoRef.current.play().catch(() => undefined);
      prevLumaRef.current = null;
      setUploadKind('video');
      setMode('upload');
      setRunning(true);
      setManualCalibrate(false);
      toast(`Loaded ${file.name} — toggle Manual Calibrate to fine-tune joints`, { kind: 'success' });
    }
  };

  // Main real-time pose rendering & analysis loop
  useEffect(() => {
    const loop = (now: number) => {
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;

          // 1. Background frame
          if (mode === 'demo') {
            const bg = ctx.createLinearGradient(0, 0, 0, h);
            bg.addColorStop(0, '#0f172a');
            bg.addColorStop(1, '#1e293b');
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, w, h);

            // Subtle biomechanics grid
            ctx.strokeStyle = 'rgba(148,163,184,0.09)';
            ctx.lineWidth = 1;
            for (let gx = 40; gx < w; gx += 40) {
              ctx.beginPath();
              ctx.moveTo(gx, 0);
              ctx.lineTo(gx, h);
              ctx.stroke();
            }
            for (let gy = 40; gy < h; gy += 40) {
              ctx.beginPath();
              ctx.moveTo(0, gy);
              ctx.lineTo(w, gy);
              ctx.stroke();
            }
            // Floor line
            ctx.strokeStyle = 'rgba(99,102,241,0.35)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(40, h * 0.89);
            ctx.lineTo(w - 40, h * 0.89);
            ctx.stroke();

            // Subtle desk silhouette for guitar/desk mode
            if (niche === 'desk') {
              ctx.fillStyle = 'rgba(51,65,85,0.55)';
              ctx.fillRect(w * 0.58, h * 0.56, w * 0.34, 12);
              ctx.fillStyle = 'rgba(99,102,241,0.22)';
              ctx.fillRect(w * 0.78, h * 0.24, 12, h * 0.24);
              ctx.fillRect(w * 0.75, h * 0.48, 42, 8);
            } else if (niche === 'guitar') {
              ctx.save();
              ctx.translate(w * 0.49, h * 0.55);
              ctx.rotate(-0.18);
              ctx.fillStyle = 'rgba(217,119,6,0.25)';
              ctx.strokeStyle = 'rgba(251,191,36,0.45)';
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.ellipse(0, 0, 56, 36, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.stroke();
              ctx.fillRect(-130, -6, 95, 12);
              ctx.restore();
            }

            if (running && !manualCalibrate) {
              const t = (now - startTimeRef.current) / 1000;
              poseRef.current = generateDemoPose(niche, t, simulateDrift);
            }
          } else if (mode === 'webcam' && videoRef.current && videoRef.current.readyState >= 2) {
            ctx.save();
            ctx.translate(w, 0);
            ctx.scale(-1, 1);
            ctx.drawImage(videoRef.current, 0, 0, w, h);
            ctx.restore();
            if (running && !manualCalibrate) {
              const est = estimatePoseFromVideoFrame(ctx, w, h, prevLumaRef.current, poseRef.current);
              poseRef.current = est.pose;
              prevLumaRef.current = est.luma;
            }
          } else if (mode === 'upload' && uploadKind === 'image' && uploadedImgRef.current) {
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(0, 0, w, h);
            const img = uploadedImgRef.current;
            const scale = Math.min(w / img.naturalWidth, h / img.naturalHeight);
            const dw = img.naturalWidth * scale;
            const dh = img.naturalHeight * scale;
            ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
          } else if (mode === 'upload' && uploadKind === 'video' && videoRef.current && videoRef.current.readyState >= 2) {
            ctx.drawImage(videoRef.current, 0, 0, w, h);
            if (running && !manualCalibrate) {
              const est = estimatePoseFromVideoFrame(ctx, w, h, prevLumaRef.current, poseRef.current);
              poseRef.current = est.pose;
              prevLumaRef.current = est.luma;
            }
          } else {
            ctx.fillStyle = '#0f172a';
            ctx.fillRect(0, 0, w, h);
          }

          // 2. Evaluate posture
          const pose = poseRef.current;
          const ev = evaluatePose(niche, pose);

          // 3. Draw skeleton overlay
          const strokeColor =
            ev.overallStatus === 'good'
              ? '#34d399'
              : ev.overallStatus === 'warn'
                ? '#fbbf24'
                : '#fb7185';

          ctx.lineCap = 'round';
          ctx.lineWidth = 5;
          ctx.strokeStyle = strokeColor;
          for (const [aKey, bKey] of BONE_CONNECTIONS) {
            const a = pose[aKey];
            const b = pose[bKey];
            ctx.beginPath();
            ctx.moveTo(a.x * w, a.y * h);
            ctx.lineTo(b.x * w, b.y * h);
            ctx.stroke();
          }

          // Head circle
          const head = pose.head;
          ctx.fillStyle = strokeColor;
          ctx.globalAlpha = 0.22;
          ctx.beginPath();
          ctx.arc(head.x * w, head.y * h, 24, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = 1;
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = strokeColor;
          ctx.stroke();

          // Joints
          (Object.keys(pose) as JointKey[]).forEach((k) => {
            const pt = pose[k];
            ctx.beginPath();
            ctx.arc(pt.x * w, pt.y * h, manualCalibrate ? 8 : 5.5, 0, Math.PI * 2);
            ctx.fillStyle = manualCalibrate ? '#818cf8' : '#f8fafc';
            ctx.fill();
            ctx.lineWidth = 2;
            ctx.strokeStyle = strokeColor;
            ctx.stroke();
            if (manualCalibrate) {
              ctx.fillStyle = 'rgba(248,250,252,0.85)';
              ctx.font = '10px Inter, sans-serif';
              ctx.fillText(JOINT_LABELS[k], pt.x * w + 10, pt.y * h + 3);
            }
          });

          // Angle label badge on primary vertex
          const primaryMetric = ev.metrics[0];
          const badgeJoint = niche === 'squat' ? pose.knee : niche === 'pushup' ? pose.lElbow : pose.neck;
          ctx.fillStyle = 'rgba(15,23,42,0.82)';
          ctx.beginPath();
          ctx.roundRect(badgeJoint.x * w + 14, badgeJoint.y * h - 16, 62, 24, 6);
          ctx.fill();
          ctx.fillStyle = strokeColor;
          ctx.font = 'bold 12px monospace';
          ctx.fillText(`${primaryMetric.value}°`, badgeJoint.x * w + 24, badgeJoint.y * h);

          // HUD Score overlay
          ctx.fillStyle = 'rgba(15,23,42,0.78)';
          ctx.beginPath();
          ctx.roundRect(14, 14, 134, 48, 10);
          ctx.fill();
          ctx.fillStyle = strokeColor;
          ctx.font = 'bold 20px Inter, sans-serif';
          ctx.fillText(`${ev.score}`, 26, 44);
          ctx.fillStyle = '#94a3b8';
          ctx.font = '11px Inter, sans-serif';
          ctx.fillText('/ 100 FORM', 66, 43);

          // Rep counting (for squat / pushup)
          const info = NICHE_INFO[niche];
          if (running && info.mode === 'reps') {
            if (repPhaseRef.current === 'up' && ev.repSignal <= info.repThresholdLow) {
              repPhaseRef.current = 'down';
            } else if (repPhaseRef.current === 'down' && ev.repSignal >= info.repThresholdHigh) {
              repPhaseRef.current = 'up';
              repsRef.current += 1;
              if (toneEnabled) {
                const actx = ensureAudioCtx();
                if (actx) playCueTone(actx, 'rep');
              }
            }
          }

          // Audio / Voice cue throttle on drift
          if (running && ev.overallStatus === 'bad' && now - lastCueRef.current > 3200) {
            lastCueRef.current = now;
            driftAlertsRef.current += 1;
            if (toneEnabled) {
              const actx = ensureAudioCtx();
              if (actx) playCueTone(actx, 'bad');
            }
            if (voiceEnabled) {
              speakTextPreview(ev.primaryCue, { rate: 1.05 });
            }
          }

          // Sync UI state at ~10Hz
          if (now - lastUiSyncRef.current > 110) {
            lastUiSyncRef.current = now;
            if (running) {
              scoreSamplesRef.current.push(ev.score);
              if (scoreSamplesRef.current.length > 600) scoreSamplesRef.current.shift();
              const avg = Math.round(
                scoreSamplesRef.current.reduce((a, b) => a + b, 0) / scoreSamplesRef.current.length
              );
              setAvgScore(avg);
              setElapsedSec(Math.floor((Date.now() - sessionStartRef.current) / 1000));
            }
            setReps(repsRef.current);
            setDriftAlerts(driftAlertsRef.current);
            setEvaluation(ev);
          }
        }
      }
      rafRef.current = requestAnimationFrame(loop);
    };
    rafRef.current = requestAnimationFrame(loop);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [mode, niche, running, simulateDrift, manualCalibrate, toneEnabled, voiceEnabled, uploadKind, ensureAudioCtx]);

  const pointerToNorm = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0.03, Math.min(0.97, (e.clientX - r.left) / r.width)),
      y: Math.max(0.03, Math.min(0.97, (e.clientY - r.top) / r.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!manualCalibrate) return;
    const pt = pointerToNorm(e);
    let best: JointKey | null = null;
    let bestDist = 0.06;
    (Object.keys(poseRef.current) as JointKey[]).forEach((k) => {
      const d = Math.hypot(poseRef.current[k].x - pt.x, poseRef.current[k].y - pt.y);
      if (d < bestDist) {
        bestDist = d;
        best = k;
      }
    });
    if (best) {
      draggingJointRef.current = best;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingJointRef.current) return;
    const pt = pointerToNorm(e);
    poseRef.current = { ...poseRef.current, [draggingJointRef.current]: pt };
  };

  const handlePointerUp = () => {
    draggingJointRef.current = null;
  };

  const handleSaveSession = async () => {
    const samples = scoreSamplesRef.current;
    const session: CoachSession = {
      id: `sess-${Date.now()}`,
      niche,
      timestamp: Date.now(),
      durationSec: Math.max(1, elapsedSec),
      reps: repsRef.current,
      avgScore: samples.length > 0 ? Math.round(samples.reduce((a, b) => a + b, 0) / samples.length) : evaluation.score,
      bestScore: samples.length > 0 ? Math.max(...samples) : evaluation.score,
      driftAlerts: driftAlertsRef.current,
      notes: mode === 'demo' ? 'Demo simulation' : mode === 'webcam' ? 'Live webcam' : 'Uploaded media',
    };
    try {
      await saveCoachSession(session);
      await loadSessions();
      toast('Saved session to local IndexedDB', { kind: 'success' });
    } catch {
      setSessions((prev) => [session, ...prev]);
      toast('Saved session in RAM (IndexedDB unavailable)', { kind: 'info' });
    }
  };

  const handleDeleteSession = async (id: string) => {
    await deleteCoachSession(id).catch(() => undefined);
    setSessions((prev) => prev.filter((s) => s.id !== id));
  };

  const handleExportSessions = (fmt: 'json' | 'csv') => {
    if (sessions.length === 0) {
      toast('No saved sessions to export yet', { kind: 'info' });
      return;
    }
    if (fmt === 'json') {
      downloadText(JSON.stringify(sessions, null, 2), 'body-form-sessions.json', 'application/json');
    } else {
      exportCsv(
        sessions.map((s) => ({
          date: new Date(s.timestamp).toISOString(),
          niche: NICHE_INFO[s.niche].label,
          duration_sec: s.durationSec,
          reps: s.reps,
          avg_score: s.avgScore,
          best_score: s.bestScore,
          drift_alerts: s.driftAlerts,
          notes: s.notes,
        })),
        'body-form-sessions.csv'
      );
    }
    toast(`Exported ${sessions.length} session(s) as ${fmt.toUpperCase()}`, { kind: 'success' });
  };

  const statusColorClass =
    evaluation.overallStatus === 'good'
      ? 'text-emerald-400 border-emerald-500/40 bg-emerald-500/10'
      : evaluation.overallStatus === 'warn'
        ? 'text-amber-400 border-amber-500/40 bg-amber-500/10'
        : 'text-rose-400 border-rose-500/40 bg-rose-500/10';

  return (
    <ToolShell
      title="Offline Body & Form Coach"
      description="Real-time posture & biomechanics coaching for squats, push-ups, yoga, guitar & desk ergonomics — with live webcam, video/image manual joint calibration, audio/voice cues & IndexedDB history."
      badge="Privacy-First Pose AI"
      worksOfflineInstant
      onLoadSample={() => {
        stopWebcam();
        setMode('demo');
        setManualCalibrate(false);
        setRunning(true);
        resetMetrics(niche);
        toast('Started animated Demo Pose Simulation', { kind: 'info' });
      }}
      sampleLabel="Load Demo Pose"
      actions={
        <div className="flex flex-wrap gap-2">
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => setToneEnabled((v) => !v)}
            icon={toneEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          >
            {toneEnabled ? 'Tone On' : 'Muted'}
          </ActionButton>
          <ActionButton
            variant="primary"
            size="sm"
            onClick={() => void handleSaveSession()}
            icon={<Save className="h-3.5 w-3.5" />}
          >
            Save Session
          </ActionButton>
        </div>
      }
    >
      {/* Niche selector */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {NICHES.map((id) => {
          const info = NICHE_INFO[id];
          const active = id === niche;
          return (
            <button
              key={id}
              type="button"
              onClick={() => handleSelectNiche(id)}
              className={`cursor-pointer rounded-xl border p-3 text-left transition ${
                active
                  ? 'border-indigo-500 bg-indigo-500/15 shadow-sm'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="text-xs font-semibold text-[var(--text-primary)]">{info.short}</div>
              <div className="mt-0.5 line-clamp-2 text-[10px] text-[var(--text-muted)]">
                {info.mode === 'reps' ? 'Rep Counter' : 'Posture Hold'}
              </div>
            </button>
          );
        })}
      </div>

      {/* Live metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Form Score" value={`${evaluation.score}/100`} hint={`Avg ${avgScore} this session`} />
        <StatCard
          label={NICHE_INFO[niche].mode === 'reps' ? 'Reps Counted' : 'Hold Duration'}
          value={NICHE_INFO[niche].mode === 'reps' ? reps : `${elapsedSec}s`}
          hint={NICHE_INFO[niche].label}
        />
        <StatCard label="Elapsed Time" value={`${elapsedSec}s`} hint={running ? 'Tracking live' : 'Paused'} />
        <StatCard label="Drift Alerts" value={driftAlerts} hint={voiceEnabled ? 'Tone + Voice' : 'Tone cue'} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Main Stage */}
        <div className="space-y-3 lg:col-span-2">
          <SectionCard
            title={`${NICHE_INFO[niche].label} — ${mode === 'demo' ? 'Animated Demo' : mode === 'webcam' ? 'Live Webcam' : 'Uploaded Media'}`}
            subtitle={manualCalibrate ? 'Drag any purple joint handle to calibrate pose exactly' : NICHE_INFO[niche].description}
            actions={
              <div className="flex flex-wrap gap-1.5">
                <ActionButton
                  variant={mode === 'webcam' ? 'danger' : 'secondary'}
                  size="sm"
                  onClick={() => {
                    if (mode === 'webcam') {
                      stopWebcam();
                      setMode('demo');
                    } else {
                      void handleStartWebcam();
                    }
                  }}
                  icon={mode === 'webcam' ? <CameraOff className="h-3.5 w-3.5" /> : <Camera className="h-3.5 w-3.5" />}
                >
                  {mode === 'webcam' ? 'Stop Cam' : 'Webcam'}
                </ActionButton>
                <ActionButton
                  variant={manualCalibrate ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => setManualCalibrate((v) => !v)}
                  icon={<Hand className="h-3.5 w-3.5" />}
                >
                  {manualCalibrate ? 'Calibrating' : 'Calibrate'}
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => setRunning((v) => !v)}
                  icon={running ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                >
                  {running ? 'Pause' : 'Resume'}
                </ActionButton>
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => resetMetrics(niche)}
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                >
                  Reset
                </ActionButton>
              </div>
            }
          >
            <div className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-slate-950">
              <canvas
                ref={canvasRef}
                width={640}
                height={420}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className={`block w-full touch-none ${manualCalibrate ? 'cursor-grab active:cursor-grabbing' : ''}`}
              />
            </div>

            <div className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${statusColorClass}`}>
              Coach cue: {evaluation.primaryCue}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-[var(--text-secondary)]">
              {mode === 'demo' && (
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={simulateDrift}
                    onChange={(e) => setSimulateDrift(e.target.checked)}
                  />
                  Simulate Form Drift (triggers warnings & cues)
                </label>
              )}
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={voiceEnabled}
                  onChange={(e) => setVoiceEnabled(e.target.checked)}
                />
                Voice Coaching (Web Speech API)
              </label>
            </div>
          </SectionCard>

          <DropZone
            compact
            accept="video/*,image/*"
            onFiles={handleUploadFile}
            title="Upload workout video or posture photo"
            subtitle="Analyzed locally in browser RAM — drag joint markers on still frames"
          />
        </div>

        {/* Right: Live Angle Gauges */}
        <div className="space-y-4">
          <SectionCard title="Live Biomechanical Gauges" subtitle="Real-time joint angles vs ideal range">
            <div className="space-y-3">
              {evaluation.metrics.map((m) => {
                const pct = Math.max(0, Math.min(100, (m.value / 180) * 100));
                const barColor =
                  m.status === 'good'
                    ? 'bg-emerald-400'
                    : m.status === 'warn'
                      ? 'bg-amber-400'
                      : 'bg-rose-400';
                return (
                  <div key={m.id} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-[var(--text-primary)]">{m.label}</span>
                      <span className="font-mono font-bold tabular-nums text-[var(--text-primary)]">
                        {m.value}°
                      </span>
                    </div>
                    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
                      <div className={`h-full rounded-full transition-all duration-100 ${barColor}`} style={{ width: `${pct}%` }} />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                      <span>Target: {m.targetMin}°–{m.targetMax}°</span>
                      <span className="capitalize">{m.status}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </SectionCard>
        </div>
      </div>

      {/* Session History */}
      <SectionCard
        title="Session History (Local IndexedDB)"
        subtitle={`${sessions.length} saved session(s) stored privately on this device`}
        actions={
          <div className="flex flex-wrap gap-2">
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={() => handleExportSessions('csv')}
              icon={<Download className="h-3.5 w-3.5" />}
            >
              Export CSV
            </ActionButton>
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={() => handleExportSessions('json')}
              icon={<Download className="h-3.5 w-3.5" />}
            >
              Export JSON
            </ActionButton>
            {sessions.length > 0 && (
              <ActionButton
                variant="ghost"
                size="sm"
                onClick={async () => {
                  await clearCoachSessions().catch(() => undefined);
                  setSessions([]);
                  toast('Cleared session history', { kind: 'info' });
                }}
                icon={<Trash2 className="h-3.5 w-3.5" />}
              >
                Clear
              </ActionButton>
            )}
          </div>
        }
      >
        <div className="max-h-64 overflow-auto rounded-xl border border-[var(--border-subtle)] studio-scrollbar">
          <table className="min-w-full divide-y divide-[var(--border-subtle)] text-left text-xs">
            <thead className="sticky top-0 bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
              <tr>
                <th className="px-3 py-2 font-semibold">Date</th>
                <th className="px-3 py-2 font-semibold">Focus</th>
                <th className="px-3 py-2 text-right font-semibold">Duration</th>
                <th className="px-3 py-2 text-right font-semibold">Reps</th>
                <th className="px-3 py-2 text-right font-semibold">Avg Score</th>
                <th className="px-3 py-2 text-right font-semibold">Drift Alerts</th>
                <th className="px-3 py-2 font-semibold">Source</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {sessions.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-[var(--text-muted)]">
                    Click “Save Session” to log your first workout/posture benchmark.
                  </td>
                </tr>
              ) : (
                sessions.map((s) => (
                  <tr key={s.id} className="hover:bg-[var(--bg-elevated)]/60">
                    <td className="px-3 py-2 text-[var(--text-secondary)]">
                      {new Date(s.timestamp).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 font-medium text-[var(--text-primary)]">{NICHE_INFO[s.niche].short}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{s.durationSec}s</td>
                    <td className="px-3 py-2 text-right tabular-nums">{s.reps}</td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold text-emerald-400">{s.avgScore}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{s.driftAlerts}</td>
                    <td className="px-3 py-2 text-[var(--text-muted)]">{s.notes}</td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => void handleDeleteSession(s.id)}
                        className="cursor-pointer text-[var(--text-muted)] hover:text-rose-400"
                        title="Delete session"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </SectionCard>
    </ToolShell>
  );
}
