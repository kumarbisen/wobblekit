export type CoachingNiche = 'squat' | 'pushup' | 'yoga' | 'guitar' | 'desk';

export interface JointPoint {
  x: number; // normalized 0..1
  y: number; // normalized 0..1
}

export type JointKey =
  | 'head'
  | 'neck'
  | 'lShoulder'
  | 'rShoulder'
  | 'lElbow'
  | 'rElbow'
  | 'lWrist'
  | 'rWrist'
  | 'hip'
  | 'knee'
  | 'ankle';

export type PoseSkeleton = Record<JointKey, JointPoint>;

export interface AngleMetric {
  id: string;
  label: string;
  value: number;
  targetMin: number;
  targetMax: number;
  status: 'good' | 'warn' | 'bad';
  cue: string;
}

export interface PoseEvaluation {
  score: number; // 0..100
  metrics: AngleMetric[];
  primaryCue: string;
  overallStatus: 'good' | 'warn' | 'bad';
  repSignal: number; // normalized angle/metric driving rep counter
}

export interface CoachSession {
  id: string;
  niche: CoachingNiche;
  timestamp: number;
  durationSec: number;
  reps: number;
  avgScore: number;
  bestScore: number;
  driftAlerts: number;
  notes: string;
}

export const NICHE_INFO: Record<
  CoachingNiche,
  {
    label: string;
    short: string;
    mode: 'reps' | 'hold';
    description: string;
    repThresholdLow: number;
    repThresholdHigh: number;
  }
> = {
  squat: {
    label: 'Squat Form',
    short: 'Squat',
    mode: 'reps',
    description: 'Tracks knee depth, torso lean & hip hinge with auto rep counting.',
    repThresholdLow: 105,
    repThresholdHigh: 155,
  },
  pushup: {
    label: 'Push-up / Plank',
    short: 'Push-up',
    mode: 'reps',
    description: 'Tracks elbow bend, spine-hip alignment & sagging hips.',
    repThresholdLow: 100,
    repThresholdHigh: 155,
  },
  yoga: {
    label: 'Yoga Tree / Warrior',
    short: 'Yoga',
    mode: 'hold',
    description: 'Monitors standing stability, shoulder level & hip alignment.',
    repThresholdLow: 0,
    repThresholdHigh: 0,
  },
  guitar: {
    label: 'Guitar Posture',
    short: 'Guitar',
    mode: 'hold',
    description: 'Detects forward neck slouch, shoulder hike & fretting elbow angle.',
    repThresholdLow: 0,
    repThresholdHigh: 0,
  },
  desk: {
    label: 'Desk / Neck Ergonomics',
    short: 'Desk',
    mode: 'hold',
    description: 'Watches craniovertebral head-forward angle, back uprightness & shrugs.',
    repThresholdLow: 0,
    repThresholdHigh: 0,
  },
};

export const BONE_CONNECTIONS: [JointKey, JointKey][] = [
  ['head', 'neck'],
  ['neck', 'lShoulder'],
  ['neck', 'rShoulder'],
  ['lShoulder', 'lElbow'],
  ['lElbow', 'lWrist'],
  ['rShoulder', 'rElbow'],
  ['rElbow', 'rWrist'],
  ['neck', 'hip'],
  ['hip', 'knee'],
  ['knee', 'ankle'],
];

export const JOINT_LABELS: Record<JointKey, string> = {
  head: 'Head',
  neck: 'Neck/C7',
  lShoulder: 'L Shoulder',
  rShoulder: 'R Shoulder',
  lElbow: 'L Elbow',
  rElbow: 'R Elbow',
  lWrist: 'L Wrist',
  rWrist: 'R Wrist',
  hip: 'Hip',
  knee: 'Knee',
  ankle: 'Ankle',
};

export function angleBetween(a: JointPoint, b: JointPoint, c: JointPoint): number {
  const v1x = a.x - b.x;
  const v1y = a.y - b.y;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const d1 = Math.hypot(v1x, v1y);
  const d2 = Math.hypot(v2x, v2y);
  if (d1 < 1e-5 || d2 < 1e-5) return 0;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (d1 * d2)));
  return Math.round((Math.acos(cos) * 180) / Math.PI);
}

/** Angle of segment a->b relative to straight vertical upward axis (0 = upright) */
export function tiltFromVerticalDeg(bottom: JointPoint, top: JointPoint): number {
  const dx = top.x - bottom.x;
  const dy = bottom.y - top.y; // positive upward
  return Math.round((Math.atan2(Math.abs(dx), Math.max(1e-4, dy)) * 180) / Math.PI);
}

/** Signed tilt angle of line a->b relative to horizontal axis */
export function shoulderSlopeDeg(a: JointPoint, b: JointPoint): number {
  const dx = Math.abs(b.x - a.x);
  const dy = Math.abs(b.y - a.y);
  return Math.round((Math.atan2(dy, Math.max(1e-4, dx)) * 180) / Math.PI);
}

function classifyRange(val: number, min: number, max: number, margin = 12): 'good' | 'warn' | 'bad' {
  if (val >= min && val <= max) return 'good';
  if (val >= min - margin && val <= max + margin) return 'warn';
  return 'bad';
}

export function evaluatePose(niche: CoachingNiche, pose: PoseSkeleton): PoseEvaluation {
  const metrics: AngleMetric[] = [];
  let repSignal = 180;

  if (niche === 'squat') {
    const kneeDeg = angleBetween(pose.hip, pose.knee, pose.ankle);
    const hipDeg = angleBetween(pose.neck, pose.hip, pose.knee);
    const torsoLean = tiltFromVerticalDeg(pose.hip, pose.neck);
    repSignal = kneeDeg;

    metrics.push({
      id: 'knee',
      label: 'Knee Angle',
      value: kneeDeg,
      targetMin: 75,
      targetMax: 175,
      status: kneeDeg < 70 ? 'warn' : kneeDeg <= 175 ? 'good' : 'warn',
      cue: kneeDeg < 70 ? 'Very deep squat — maintain knee control' : kneeDeg < 105 ? 'Great squat depth!' : 'Lower hips toward parallel',
    });
    metrics.push({
      id: 'hip',
      label: 'Hip Hinge',
      value: hipDeg,
      targetMin: 65,
      targetMax: 175,
      status: classifyRange(hipDeg, 65, 175, 15),
      cue: hipDeg < 65 ? 'Keep chest proud — hip hinge is collapsing' : 'Solid hip hinge',
    });
    metrics.push({
      id: 'torso',
      label: 'Torso Lean',
      value: torsoLean,
      targetMin: 0,
      targetMax: 35,
      status: classifyRange(torsoLean, 0, 35, 12),
      cue: torsoLean > 47 ? 'Excessive forward lean — brace core & lift chest' : torsoLean > 35 ? 'Slightly forward — keep weight mid-foot' : 'Upright balanced torso',
    });
  } else if (niche === 'pushup') {
    const elbowDeg = angleBetween(pose.lShoulder, pose.lElbow, pose.lWrist);
    const bodyLine = angleBetween(pose.neck, pose.hip, pose.ankle);
    const shoulderDeg = angleBetween(pose.hip, pose.lShoulder, pose.lElbow);
    repSignal = elbowDeg;

    metrics.push({
      id: 'elbow',
      label: 'Elbow Bend',
      value: elbowDeg,
      targetMin: 70,
      targetMax: 175,
      status: elbowDeg < 65 ? 'warn' : 'good',
      cue: elbowDeg <= 100 ? 'Full chest depth reached!' : 'Bend elbows smoothly to 90°',
    });
    metrics.push({
      id: 'bodyLine',
      label: 'Plank Line',
      value: bodyLine,
      targetMin: 162,
      targetMax: 180,
      status: classifyRange(bodyLine, 162, 180, 14),
      cue: bodyLine < 148 ? 'Hips sagging or piking — engage glutes & core!' : bodyLine < 162 ? 'Minor hip drift — tighten midline' : 'Laser-straight plank line',
    });
    metrics.push({
      id: 'flare',
      label: 'Elbow Tuck',
      value: shoulderDeg,
      targetMin: 18,
      targetMax: 68,
      status: classifyRange(shoulderDeg, 18, 68, 15),
      cue: shoulderDeg > 68 ? 'Tuck elbows closer to ~45° to protect shoulders' : 'Safe shoulder angle',
    });
  } else if (niche === 'yoga') {
    const spineTilt = tiltFromVerticalDeg(pose.hip, pose.neck);
    const shoulders = shoulderSlopeDeg(pose.lShoulder, pose.rShoulder);
    const kneeDeg = angleBetween(pose.hip, pose.knee, pose.ankle);
    const armRise = angleBetween(pose.hip, pose.lShoulder, pose.lElbow);
    repSignal = spineTilt;

    metrics.push({
      id: 'spine',
      label: 'Spine Balance',
      value: spineTilt,
      targetMin: 0,
      targetMax: 12,
      status: classifyRange(spineTilt, 0, 12, 8),
      cue: spineTilt > 20 ? 'Re-center crown over standing ankle' : spineTilt > 12 ? 'Slight sway — fix drishti gaze forward' : 'Centered & grounded alignment',
    });
    metrics.push({
      id: 'shoulders',
      label: 'Shoulder Level',
      value: shoulders,
      targetMin: 0,
      targetMax: 8,
      status: classifyRange(shoulders, 0, 8, 6),
      cue: shoulders > 14 ? 'Relax both shoulders evenly down' : 'Balanced shoulder girdle',
    });
    metrics.push({
      id: 'knee',
      label: 'Standing Knee',
      value: kneeDeg,
      targetMin: 158,
      targetMax: 180,
      status: classifyRange(kneeDeg, 158, 180, 14),
      cue: kneeDeg < 145 ? 'Avoid collapsing standing knee — soften & engage quad' : 'Strong standing leg',
    });
    metrics.push({
      id: 'arms',
      label: 'Arm Elevation',
      value: armRise,
      targetMin: 125,
      targetMax: 180,
      status: classifyRange(armRise, 125, 180, 20),
      cue: armRise < 110 ? 'Lengthen arms upward slightly more' : 'Open chest & lifted reach',
    });
  } else if (niche === 'guitar') {
    const neckTilt = tiltFromVerticalDeg(pose.neck, pose.head);
    const spineTilt = tiltFromVerticalDeg(pose.hip, pose.neck);
    const shoulders = shoulderSlopeDeg(pose.lShoulder, pose.rShoulder);
    const fretElbow = angleBetween(pose.lShoulder, pose.lElbow, pose.lWrist);
    repSignal = neckTilt;

    metrics.push({
      id: 'neck',
      label: 'Neck Forward',
      value: neckTilt,
      targetMin: 0,
      targetMax: 20,
      status: classifyRange(neckTilt, 0, 20, 10),
      cue: neckTilt > 30 ? 'Head crane alert! Glance down with eyes, not neck' : neckTilt > 20 ? 'Ease chin slightly back' : 'Relaxed neutral neck',
    });
    metrics.push({
      id: 'shoulders',
      label: 'Shoulder Asym',
      value: shoulders,
      targetMin: 0,
      targetMax: 9,
      status: classifyRange(shoulders, 0, 9, 6),
      cue: shoulders > 15 ? 'Drop fretting shoulder — release upper trap tension' : 'Even, relaxed shoulders',
    });
    metrics.push({
      id: 'elbow',
      label: 'Fret Elbow',
      value: fretElbow,
      targetMin: 75,
      targetMax: 125,
      status: classifyRange(fretElbow, 75, 125, 15),
      cue: fretElbow < 65 ? 'Elbow tucked too tight — let forearm breathe' : fretElbow > 135 ? 'Bring neck angle closer so arm relaxes' : 'Comfortable fretting leverage',
    });
    metrics.push({
      id: 'spine',
      label: 'Back Lean',
      value: spineTilt,
      targetMin: 0,
      targetMax: 16,
      status: classifyRange(spineTilt, 0, 16, 10),
      cue: spineTilt > 24 ? 'Sit tall on sit-bones — avoid hunching over body' : 'Balanced seated spine',
    });
  } else {
    // Desk / Neck Ergonomics
    const headForward = tiltFromVerticalDeg(pose.neck, pose.head);
    const backTilt = tiltFromVerticalDeg(pose.hip, pose.neck);
    const shoulders = shoulderSlopeDeg(pose.lShoulder, pose.rShoulder);
    const elbowDeg = angleBetween(pose.rShoulder, pose.rElbow, pose.rWrist);
    repSignal = headForward;

    metrics.push({
      id: 'headFwd',
      label: 'Head Forward',
      value: headForward,
      targetMin: 0,
      targetMax: 16,
      status: classifyRange(headForward, 0, 16, 9),
      cue: headForward > 25 ? 'Tech-neck alert! Tuck chin & raise monitor to eye level' : headForward > 16 ? 'Slight forward head drift' : 'Ear aligned over shoulder',
    });
    metrics.push({
      id: 'back',
      label: 'Back Upright',
      value: backTilt,
      targetMin: 0,
      targetMax: 15,
      status: classifyRange(backTilt, 0, 15, 10),
      cue: backTilt > 25 ? 'Slouch detected — engage lumbar support' : 'Upright ergonomic spine',
    });
    metrics.push({
      id: 'shrug',
      label: 'Shoulder Level',
      value: shoulders,
      targetMin: 0,
      targetMax: 7,
      status: classifyRange(shoulders, 0, 7, 5),
      cue: shoulders > 12 ? 'Un-shrug shoulders & lower armrests' : 'Relaxed shoulder line',
    });
    metrics.push({
      id: 'elbow',
      label: 'Desk Elbow',
      value: elbowDeg,
      targetMin: 82,
      targetMax: 112,
      status: classifyRange(elbowDeg, 82, 112, 14),
      cue: elbowDeg < 72 || elbowDeg > 126 ? 'Adjust chair height for ~90° elbow angle' : 'Ideal typing arm angle',
    });
  }

  let scoreTotal = 0;
  for (const m of metrics) {
    if (m.status === 'good') scoreTotal += 100;
    else if (m.status === 'warn') scoreTotal += 68;
    else scoreTotal += 28;
  }
  const score = Math.round(scoreTotal / Math.max(1, metrics.length));
  const worst = metrics.find((m) => m.status === 'bad') ?? metrics.find((m) => m.status === 'warn') ?? metrics[0];
  const overallStatus = metrics.some((m) => m.status === 'bad')
    ? 'bad'
    : metrics.some((m) => m.status === 'warn')
      ? 'warn'
      : 'good';

  return {
    score,
    metrics,
    primaryCue: worst.cue,
    overallStatus,
    repSignal,
  };
}

/**
 * Generates realistic animated demo poses so every niche can be exercised thoroughly without a camera.
 */
export function generateDemoPose(niche: CoachingNiche, timeSec: number, simulateDrift: boolean): PoseSkeleton {
  const wave = (Math.sin(timeSec * 1.9) + 1) * 0.5; // 0..1 smooth cycle
  const driftWave = simulateDrift ? 0.5 + 0.5 * Math.sin(timeSec * 0.85) : 0;

  if (niche === 'squat') {
    const drop = wave * 0.19;
    const lean = drop * 0.35 + driftWave * 0.13;
    const hipX = 0.45 - drop * 0.18;
    const hipY = 0.49 + drop;
    const neckX = hipX + lean;
    const neckY = hipY - 0.22 + drop * 0.12;
    return {
      head: { x: neckX + 0.02 + driftWave * 0.03, y: neckY - 0.08 },
      neck: { x: neckX, y: neckY },
      lShoulder: { x: neckX - 0.04, y: neckY + 0.03 },
      rShoulder: { x: neckX + 0.04, y: neckY + 0.03 },
      lElbow: { x: neckX + 0.08, y: neckY + 0.09 },
      rElbow: { x: neckX + 0.11, y: neckY + 0.1 },
      lWrist: { x: neckX + 0.15, y: neckY + 0.06 },
      rWrist: { x: neckX + 0.18, y: neckY + 0.07 },
      hip: { x: hipX, y: hipY },
      knee: { x: 0.52 + drop * 0.35, y: 0.67 + drop * 0.18 },
      ankle: { x: 0.49, y: 0.86 },
    };
  }

  if (niche === 'pushup') {
    const lower = wave * 0.14;
    const sag = driftWave * 0.12;
    const ankle = { x: 0.16, y: 0.68 };
    const wrist = { x: 0.72, y: 0.72 };
    const neck = { x: 0.7, y: 0.42 + lower };
    const hip = { x: 0.44, y: 0.55 + lower * 0.55 + sag };
    return {
      head: { x: 0.79, y: 0.39 + lower + sag * 0.15 },
      neck,
      lShoulder: { x: 0.69, y: 0.45 + lower },
      rShoulder: { x: 0.71, y: 0.45 + lower },
      lElbow: { x: 0.62 - lower * 0.35, y: 0.58 + lower * 0.45 },
      rElbow: { x: 0.64 - lower * 0.3, y: 0.59 + lower * 0.45 },
      lWrist: wrist,
      rWrist: { x: wrist.x + 0.02, y: wrist.y },
      hip,
      knee: { x: 0.3, y: 0.61 + sag * 0.45 + lower * 0.25 },
      ankle,
    };
  }

  if (niche === 'yoga') {
    const sway = Math.sin(timeSec * 1.1) * (0.015 + driftWave * 0.07);
    const tilt = driftWave * 0.055;
    return {
      head: { x: 0.5 + sway * 1.4, y: 0.18 },
      neck: { x: 0.5 + sway, y: 0.26 },
      lShoulder: { x: 0.43 + sway, y: 0.29 - tilt * 0.4 },
      rShoulder: { x: 0.57 + sway, y: 0.29 + tilt * 0.4 },
      lElbow: { x: 0.41 + sway, y: 0.18 - driftWave * 0.03 },
      rElbow: { x: 0.59 + sway, y: 0.18 + driftWave * 0.03 },
      lWrist: { x: 0.48 + sway, y: 0.1 },
      rWrist: { x: 0.52 + sway, y: 0.1 },
      hip: { x: 0.5 + sway * 0.35, y: 0.52 },
      knee: { x: 0.51 + driftWave * 0.04, y: 0.69 },
      ankle: { x: 0.5, y: 0.87 },
    };
  }

  if (niche === 'guitar') {
    const slouch = driftWave * 0.12;
    const hike = driftWave * 0.06;
    return {
      head: { x: 0.48 + slouch * 1.2, y: 0.2 + slouch * 0.3 },
      neck: { x: 0.46 + slouch * 0.55, y: 0.31 + slouch * 0.1 },
      lShoulder: { x: 0.36 + slouch * 0.3, y: 0.36 - hike },
      rShoulder: { x: 0.56 + slouch * 0.3, y: 0.36 + hike * 0.3 },
      lElbow: { x: 0.31, y: 0.53 - hike * 0.3 },
      rElbow: { x: 0.61, y: 0.52 },
      lWrist: { x: 0.42, y: 0.54 },
      rWrist: { x: 0.52, y: 0.58 },
      hip: { x: 0.45, y: 0.66 },
      knee: { x: 0.55, y: 0.72 },
      ankle: { x: 0.55, y: 0.89 },
    };
  }

  // Desk / Neck Ergonomics
  const fwd = driftWave * 0.13;
  const hunch = driftWave * 0.08;
  return {
    head: { x: 0.49 + fwd, y: 0.21 + hunch * 0.4 },
    neck: { x: 0.46 + hunch * 0.6, y: 0.32 + hunch * 0.2 },
    lShoulder: { x: 0.39 + hunch * 0.3, y: 0.37 - driftWave * 0.045 },
    rShoulder: { x: 0.52 + hunch * 0.3, y: 0.37 + driftWave * 0.02 },
    lElbow: { x: 0.42, y: 0.54 },
    rElbow: { x: 0.56, y: 0.54 },
    lWrist: { x: 0.62, y: 0.54 - driftWave * 0.05 },
    rWrist: { x: 0.71, y: 0.55 - driftWave * 0.04 },
    hip: { x: 0.43, y: 0.66 },
    knee: { x: 0.64, y: 0.67 },
    ankle: { x: 0.65, y: 0.89 },
  };
}

/**
 * Lightweight browser-side silhouette/motion centroid pose estimator for live webcam/video frames.
 * Tracks high-motion / foreground regions against background to move skeleton landmarks smoothly.
 */
export function estimatePoseFromVideoFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  prevLuma: Float32Array | null,
  fallback: PoseSkeleton
): { pose: PoseSkeleton; luma: Float32Array; motionRatio: number } {
  const sw = 80;
  const sh = 60;
  const off = document.createElement('canvas');
  off.width = sw;
  off.height = sh;
  const octx = off.getContext('2d')!;
  octx.drawImage(ctx.canvas, 0, 0, w, h, 0, 0, sw, sh);
  const data = octx.getImageData(0, 0, sw, sh).data;
  const luma = new Float32Array(sw * sh);

  let sumX = 0, sumY = 0, weightSum = 0;
  let minY = sh, maxY = 0;
  let motionCount = 0;

  for (let y = 0; y < sh; y++) {
    for (let x = 0; x < sw; x++) {
      const i = y * sw + x;
      const g = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
      luma[i] = g;
      if (prevLuma) {
        const diff = Math.abs(g - prevLuma[i]);
        if (diff > 18) {
          sumX += x * diff;
          sumY += y * diff;
          weightSum += diff;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
          motionCount++;
        }
      }
    }
  }

  const motionRatio = motionCount / (sw * sh);
  if (!prevLuma || weightSum < 300 || motionRatio < 0.015) {
    return { pose: fallback, luma, motionRatio };
  }

  const cx = sumX / weightSum / sw;
  const cy = sumY / weightSum / sh;
  const topY = Math.max(0.08, minY / sh);
  const botY = Math.min(0.92, Math.max(topY + 0.35, maxY / sh));
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const t = 0.22;

  const target: PoseSkeleton = {
    head: { x: cx, y: topY },
    neck: { x: cx, y: lerp(topY, botY, 0.18) },
    lShoulder: { x: cx - 0.1, y: lerp(topY, botY, 0.24) },
    rShoulder: { x: cx + 0.1, y: lerp(topY, botY, 0.24) },
    lElbow: { x: cx - 0.15, y: lerp(topY, botY, 0.42) },
    rElbow: { x: cx + 0.15, y: lerp(topY, botY, 0.42) },
    lWrist: { x: cx - 0.18, y: lerp(topY, botY, 0.56) },
    rWrist: { x: cx + 0.18, y: lerp(topY, botY, 0.56) },
    hip: { x: cx, y: cy },
    knee: { x: cx + 0.05, y: lerp(cy, botY, 0.52) },
    ankle: { x: cx, y: botY },
  };

  const blended = { ...fallback };
  (Object.keys(fallback) as JointKey[]).forEach((k) => {
    blended[k] = {
      x: lerp(fallback[k].x, target[k].x, t),
      y: lerp(fallback[k].y, target[k].y, t),
    };
  });

  return { pose: blended, luma, motionRatio };
}

/** Gentle Web Audio API tone cue for posture drift or rep completion */
export function playCueTone(audioCtx: AudioContext, kind: 'rep' | 'warn' | 'bad'): void {
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  const now = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.connect(gain);
  gain.connect(audioCtx.destination);

  if (kind === 'rep') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, now);
    osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.12);
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.start(now);
    osc.stop(now + 0.23);
  } else if (kind === 'warn') {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, now);
    gain.gain.setValueAtTime(0.07, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.start(now);
    osc.stop(now + 0.2);
  } else {
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.setValueAtTime(196, now + 0.11);
    gain.gain.setValueAtTime(0.05, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.start(now);
    osc.stop(now + 0.29);
  }
}

// IndexedDB persistence for workout/posture session history
const DB_NAME = 'local-ai-studio-body-coach';
const STORE_NAME = 'sessions';

function openCoachDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveCoachSession(session: CoachSession): Promise<void> {
  const db = await openCoachDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(session);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function listCoachSessions(): Promise<CoachSession[]> {
  const db = await openCoachDB();
  const rows = await new Promise<CoachSession[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve((req.result as CoachSession[]) ?? []);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return rows.sort((a, b) => b.timestamp - a.timestamp);
}

export async function deleteCoachSession(id: string): Promise<void> {
  const db = await openCoachDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function clearCoachSessions(): Promise<void> {
  const db = await openCoachDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
