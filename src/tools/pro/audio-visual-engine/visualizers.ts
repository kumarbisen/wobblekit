export type VisualizerMode = 'radial' | 'synthwave' | 'nebula' | 'oscilloscope' | 'fluid';

export type PaletteId = 'cyber' | 'solar' | 'aurora' | 'ocean' | 'mono';

export interface VisualizerPalette {
  id: PaletteId;
  label: string;
  bg: string;
  primary: string;
  secondary: string;
  accent: string;
  glow: string;
}

export const VISUALIZER_PALETTES: Record<PaletteId, VisualizerPalette> = {
  cyber: {
    id: 'cyber',
    label: 'Cyber Neon',
    bg: '#060714',
    primary: '#a855f7',
    secondary: '#06b6d4',
    accent: '#f43f5e',
    glow: 'rgba(168, 85, 247, 0.7)',
  },
  solar: {
    id: 'solar',
    label: 'Solar Flare',
    bg: '#0d0605',
    primary: '#f97316',
    secondary: '#facc15',
    accent: '#ec4899',
    glow: 'rgba(249, 115, 22, 0.7)',
  },
  aurora: {
    id: 'aurora',
    label: 'Aurora Synth',
    bg: '#040d10',
    primary: '#10b981',
    secondary: '#6366f1',
    accent: '#2dd4bf',
    glow: 'rgba(16, 185, 129, 0.7)',
  },
  ocean: {
    id: 'ocean',
    label: 'Deep Ocean',
    bg: '#030816',
    primary: '#38bdf8',
    secondary: '#818cf8',
    accent: '#e0f2fe',
    glow: 'rgba(56, 189, 248, 0.7)',
  },
  mono: {
    id: 'mono',
    label: 'Mono Studio',
    bg: '#09090b',
    primary: '#f4f4f5',
    secondary: '#a1a1aa',
    accent: '#6366f1',
    glow: 'rgba(244, 244, 245, 0.55)',
  },
};

export interface AudioBands {
  subBass: number;
  mid: number;
  vocal: number;
  treble: number;
  rms: number;
  kickPulse: number;
}

export interface RenderParams {
  time: number;
  freq: Uint8Array;
  wave: Uint8Array;
  bands: AudioBands;
  palette: VisualizerPalette;
  sensitivity: number;
  glow: number;
  shake: number;
}

interface NebulaParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  hueShift: number;
  life: number;
}

export class VisualizerEngine {
  private particles: NebulaParticle[] = [];
  private shockwaves: { r: number; alpha: number }[] = [];
  private peaks: Float32Array = new Float32Array(64);
  private scrollOffset = 0;

  constructor() {
    for (let i = 0; i < 160; i++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = 0.08 + Math.random() * 0.44;
      this.particles.push({
        x: 0.5 + Math.cos(ang) * dist,
        y: 0.5 + Math.sin(ang) * dist,
        vx: (Math.random() - 0.5) * 0.002,
        vy: (Math.random() - 0.5) * 0.002,
        size: 1.5 + Math.random() * 2.8,
        hueShift: Math.random(),
        life: 0.5 + Math.random() * 0.5,
      });
    }
  }

  public render(ctx: CanvasRenderingContext2D, w: number, h: number, mode: VisualizerMode, p: RenderParams) {
    ctx.save();

    // Camera shake on kick
    if (p.shake > 0 && p.bands.kickPulse > 0.25) {
      const amp = p.shake * p.bands.kickPulse * 14;
      const ox = (Math.sin(p.time * 91.7) * 0.5 + (Math.random() - 0.5) * 0.5) * amp;
      const oy = (Math.cos(p.time * 73.3) * 0.5 + (Math.random() - 0.5) * 0.5) * amp;
      ctx.translate(ox, oy);
    }

    // Subtle trail clear
    const trailAlpha = mode === 'nebula' ? 0.22 : mode === 'oscilloscope' ? 0.26 : 0.42;
    ctx.fillStyle = this.hexToRgba(p.palette.bg, trailAlpha);
    ctx.fillRect(-30, -30, w + 60, h + 60);

    // Kick shockwave spawner
    if (p.bands.kickPulse > 0.72 && (this.shockwaves.length === 0 || this.shockwaves[this.shockwaves.length - 1].r > 40)) {
      this.shockwaves.push({ r: 10, alpha: 0.85 });
    }

    if (mode === 'radial') this.drawRadial(ctx, w, h, p);
    else if (mode === 'synthwave') this.drawSynthwave(ctx, w, h, p);
    else if (mode === 'nebula') this.drawNebula(ctx, w, h, p);
    else if (mode === 'oscilloscope') this.drawOscilloscope(ctx, w, h, p);
    else this.drawFluidBars(ctx, w, h, p);

    ctx.restore();
  }

  private hexToRgba(hex: string, alpha: number): string {
    const clean = hex.replace('#', '');
    const r = parseInt(clean.slice(0, 2), 16) || 0;
    const g = parseInt(clean.slice(2, 4), 16) || 0;
    const b = parseInt(clean.slice(4, 6), 16) || 0;
    return `rgba(${r},${g},${b},${alpha})`;
  }

  private drawRadial(ctx: CanvasRenderingContext2D, w: number, h: number, p: RenderParams) {
    const cx = w / 2;
    const cy = h / 2;
    const minDim = Math.min(w, h);
    const baseR = minDim * 0.21 + p.bands.subBass * minDim * 0.06 * p.sensitivity;

    // Ambient radial glow
    const bgGlow = ctx.createRadialGradient(cx, cy, baseR * 0.1, cx, cy, minDim * 0.55);
    bgGlow.addColorStop(0, this.hexToRgba(p.palette.primary, 0.28 * (0.5 + p.bands.kickPulse * 0.8)));
    bgGlow.addColorStop(0.5, this.hexToRgba(p.palette.secondary, 0.09));
    bgGlow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = bgGlow;
    ctx.fillRect(0, 0, w, h);

    // Shockwaves
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.r += 5 + p.bands.subBass * 9;
      sw.alpha -= 0.025;
      if (sw.alpha <= 0) {
        this.shockwaves.splice(i, 1);
        continue;
      }
      ctx.beginPath();
      ctx.arc(cx, cy, baseR + sw.r, 0, Math.PI * 2);
      ctx.strokeStyle = this.hexToRgba(p.palette.accent, sw.alpha * 0.65);
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Mirror bars around ring
    const bars = 96;
    ctx.shadowBlur = p.glow * 18;
    ctx.shadowColor = p.palette.primary;

    for (let i = 0; i < bars; i++) {
      const idx = Math.floor((i / bars) * (p.freq.length * 0.65));
      const v = Math.min(1, (p.freq[idx] / 255) * p.sensitivity);
      const ang = (i / bars) * Math.PI * 2 - Math.PI / 2 + p.time * 0.25;
      const barLen = 10 + v * minDim * 0.24;
      const x1 = cx + Math.cos(ang) * baseR;
      const y1 = cy + Math.sin(ang) * baseR;
      const x2 = cx + Math.cos(ang) * (baseR + barLen);
      const y2 = cy + Math.sin(ang) * (baseR + barLen);

      const grad = ctx.createLinearGradient(x1, y1, x2, y2);
      grad.addColorStop(0, p.palette.secondary);
      grad.addColorStop(0.65, p.palette.primary);
      grad.addColorStop(1, p.palette.accent);

      ctx.strokeStyle = grad;
      ctx.lineWidth = Math.max(2, (minDim / 260) * 1.9);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Inner mirror tick
      if (i % 2 === 0) {
        const ix = cx + Math.cos(ang) * (baseR - v * minDim * 0.055);
        const iy = cy + Math.sin(ang) * (baseR - v * minDim * 0.055);
        ctx.strokeStyle = this.hexToRgba(p.palette.secondary, 0.55);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(ix, iy);
        ctx.stroke();
      }
    }

    // Center pulsing orb
    ctx.shadowBlur = p.glow * 28;
    ctx.shadowColor = p.palette.secondary;
    ctx.beginPath();
    ctx.arc(cx, cy, baseR * 0.62, 0, Math.PI * 2);
    const orb = ctx.createRadialGradient(cx, cy, 4, cx, cy, baseR * 0.72);
    orb.addColorStop(0, p.palette.accent);
    orb.addColorStop(0.5, this.hexToRgba(p.palette.primary, 0.65));
    orb.addColorStop(1, this.hexToRgba(p.palette.bg, 0.1));
    ctx.fillStyle = orb;
    ctx.fill();
    ctx.shadowBlur = 0;

    // Waveform circle inside orb
    ctx.beginPath();
    const steps = 64;
    for (let i = 0; i <= steps; i++) {
      const ang = (i / steps) * Math.PI * 2;
      const wIdx = Math.floor((i / steps) * p.wave.length);
      const amp = ((p.wave[wIdx] ?? 128) - 128) / 128;
      const rr = baseR * 0.42 + amp * baseR * 0.25 * p.sensitivity;
      const x = cx + Math.cos(ang) * rr;
      const y = cy + Math.sin(ang) * rr;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  private drawSynthwave(ctx: CanvasRenderingContext2D, w: number, h: number, p: RenderParams) {
    const horizon = h * 0.52;
    const sky = ctx.createLinearGradient(0, 0, 0, horizon);
    sky.addColorStop(0, p.palette.bg);
    sky.addColorStop(0.65, this.hexToRgba(p.palette.primary, 0.28));
    sky.addColorStop(1, this.hexToRgba(p.palette.accent, 0.35));
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, horizon);

    // Retro striped sun
    const sunR = Math.min(w, h) * (0.17 + p.bands.kickPulse * 0.035 * p.sensitivity);
    const sunY = horizon - sunR * 0.32;
    ctx.save();
    ctx.beginPath();
    ctx.arc(w / 2, sunY, sunR, 0, Math.PI * 2);
    ctx.clip();
    const sunGrad = ctx.createLinearGradient(0, sunY - sunR, 0, sunY + sunR);
    sunGrad.addColorStop(0, p.palette.secondary);
    sunGrad.addColorStop(0.55, p.palette.accent);
    sunGrad.addColorStop(1, p.palette.primary);
    ctx.shadowBlur = p.glow * 30;
    ctx.shadowColor = p.palette.accent;
    ctx.fillStyle = sunGrad;
    ctx.fillRect(w / 2 - sunR, sunY - sunR, sunR * 2, sunR * 2);
    // Horizontal cutout bands
    ctx.shadowBlur = 0;
    ctx.fillStyle = p.palette.bg;
    for (let i = 0; i < 6; i++) {
      const sy = sunY + i * (sunR * 0.16);
      ctx.fillRect(w / 2 - sunR, sy, sunR * 2, 2 + i * 2.1);
    }
    ctx.restore();

    // Horizon mountain ridge driven by FFT
    ctx.beginPath();
    ctx.moveTo(0, horizon);
    const segs = 64;
    for (let i = 0; i <= segs; i++) {
      const x = (i / segs) * w;
      const distFromCenter = Math.abs(i / segs - 0.5) * 2;
      const idx = Math.floor(Math.abs(i - segs / 2) * 2.2);
      const energy = ((p.freq[idx] ?? 0) / 255) * p.sensitivity;
      const ridge = (distFromCenter * 0.65 + 0.12) * (18 + energy * h * 0.24);
      ctx.lineTo(x, horizon - ridge);
    }
    ctx.lineTo(w, horizon);
    ctx.closePath();
    ctx.fillStyle = this.hexToRgba(p.palette.bg, 0.92);
    ctx.fill();
    ctx.strokeStyle = p.palette.secondary;
    ctx.lineWidth = 2;
    ctx.shadowBlur = p.glow * 14;
    ctx.shadowColor = p.palette.secondary;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Ground glow
    ctx.fillStyle = p.palette.bg;
    ctx.fillRect(0, horizon, w, h - horizon);

    // Perspective moving grid
    this.scrollOffset = (this.scrollOffset + 0.015 + p.bands.subBass * 0.045 * p.sensitivity) % 1;
    ctx.strokeStyle = this.hexToRgba(p.palette.primary, 0.85);
    ctx.shadowBlur = p.glow * 10;
    ctx.shadowColor = p.palette.primary;
    ctx.lineWidth = 1.6;

    // Radial perspective lines
    const cols = 18;
    for (let i = -cols; i <= cols; i++) {
      ctx.beginPath();
      ctx.moveTo(w / 2 + i * 16, horizon);
      ctx.lineTo(w / 2 + i * (w * 0.14), h);
      ctx.stroke();
    }

    // Horizontal scrolling lines
    const rows = 14;
    for (let i = 0; i < rows; i++) {
      const z = (i + this.scrollOffset) / rows;
      const y = horizon + Math.pow(z, 2.35) * (h - horizon);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.strokeStyle = this.hexToRgba(
        i % 2 === 0 ? p.palette.primary : p.palette.secondary,
        0.25 + z * 0.75
      );
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
  }

  private drawNebula(ctx: CanvasRenderingContext2D, w: number, h: number, p: RenderParams) {
    const cx = w / 2;
    const cy = h / 2;
    const boost = 1 + p.bands.kickPulse * 3.8 * p.sensitivity;

    // Core glow
    const core = ctx.createRadialGradient(cx, cy, 4, cx, cy, Math.min(w, h) * (0.35 + p.bands.subBass * 0.25));
    core.addColorStop(0, this.hexToRgba(p.palette.accent, 0.45));
    core.addColorStop(0.45, this.hexToRgba(p.palette.primary, 0.22));
    core.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = core;
    ctx.fillRect(0, 0, w, h);

    // Update particles
    for (const pt of this.particles) {
      const dx = pt.x - 0.5;
      const dy = pt.y - 0.5;
      const dist = Math.hypot(dx, dy) || 0.001;
      const tx = -dy / dist;
      const ty = dx / dist;

      const swirl = (0.0007 + p.bands.vocal * 0.003 * p.sensitivity);
      const radialPush = p.bands.kickPulse > 0.45 ? p.bands.kickPulse * 0.0035 * p.sensitivity : -0.0005 * (dist - 0.2);

      pt.vx = pt.vx * 0.92 + tx * swirl + (dx / dist) * radialPush;
      pt.vy = pt.vy * 0.92 + ty * swirl + (dy / dist) * radialPush;
      pt.x += pt.vx * boost;
      pt.y += pt.vy * boost;

      if (pt.x < -0.05 || pt.x > 1.05 || pt.y < -0.05 || pt.y > 1.05) {
        const a = Math.random() * Math.PI * 2;
        pt.x = 0.5 + Math.cos(a) * 0.06;
        pt.y = 0.5 + Math.sin(a) * 0.06;
        pt.vx = 0;
        pt.vy = 0;
      }
    }

    // Constellation connections
    ctx.lineWidth = 1;
    const maxD = 88 + p.bands.mid * 36;
    for (let i = 0; i < this.particles.length; i += 2) {
      const a = this.particles[i];
      const ax = a.x * w;
      const ay = a.y * h;
      for (let j = i + 2; j < Math.min(this.particles.length, i + 22); j += 2) {
        const b = this.particles[j];
        const bx = b.x * w;
        const by = b.y * h;
        const d = Math.hypot(ax - bx, ay - by);
        if (d < maxD) {
          ctx.strokeStyle = this.hexToRgba(p.palette.secondary, (1 - d / maxD) * 0.28 * (0.6 + p.bands.treble));
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
          ctx.stroke();
        }
      }
    }

    // Draw particles
    ctx.shadowBlur = p.glow * 14;
    for (const pt of this.particles) {
      const color =
        pt.hueShift > 0.66
          ? p.palette.accent
          : pt.hueShift > 0.33
            ? p.palette.primary
            : p.palette.secondary;
      ctx.shadowColor = color;
      ctx.fillStyle = color;
      const r = pt.size * (0.8 + p.bands.rms * 1.4 * p.sensitivity);
      ctx.beginPath();
      ctx.arc(pt.x * w, pt.y * h, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.shadowBlur = 0;
  }

  private drawOscilloscope(ctx: CanvasRenderingContext2D, w: number, h: number, p: RenderParams) {
    const midY = h / 2;

    // Subtle grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 64) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    const layers = [
      { color: p.palette.accent, phase: 1.6, amp: 0.65, width: 1.8, alpha: 0.5 },
      { color: p.palette.secondary, phase: 0.8, amp: 0.9, width: 2.2, alpha: 0.7 },
      { color: p.palette.primary, phase: 0, amp: 1.2, width: 3.2, alpha: 1.0 },
    ];

    for (const layer of layers) {
      ctx.beginPath();
      ctx.strokeStyle = this.hexToRgba(layer.color, layer.alpha);
      ctx.lineWidth = layer.width;
      ctx.shadowBlur = p.glow * 20;
      ctx.shadowColor = layer.color;

      const slice = w / (p.wave.length - 1);
      for (let i = 0; i < p.wave.length; i++) {
        const raw = ((p.wave[i] ?? 128) - 128) / 128;
        const mod = Math.sin(i * 0.08 + p.time * 4 + layer.phase) * p.bands.vocal * 0.14;
        const y = midY + (raw + mod) * (h * 0.34) * layer.amp * p.sensitivity;
        const x = i * slice;
        if (i === 0) ctx.moveTo(x, y);
        else {
          const px = (i - 1) * slice;
          const prevRaw = ((p.wave[i - 1] ?? 128) - 128) / 128;
          const py = midY + prevRaw * (h * 0.34) * layer.amp * p.sensitivity;
          ctx.quadraticCurveTo(px, py, (px + x) / 2, (py + y) / 2);
        }
      }
      ctx.stroke();
    }
    ctx.shadowBlur = 0;
  }

  private drawFluidBars(ctx: CanvasRenderingContext2D, w: number, h: number, p: RenderParams) {
    const count = 48;
    const gap = 4;
    const barW = (w - gap * (count + 1)) / count;
    const baseY = h * 0.66;

    const bg = ctx.createLinearGradient(0, baseY, 0, h);
    bg.addColorStop(0, this.hexToRgba(p.palette.primary, 0.12));
    bg.addColorStop(1, this.hexToRgba(p.palette.bg, 0.95));
    ctx.fillStyle = bg;
    ctx.fillRect(0, baseY, w, h - baseY);

    ctx.shadowBlur = p.glow * 16;

    for (let i = 0; i < count; i++) {
      const idx = Math.floor((i / count) * (p.freq.length * 0.68));
      const raw = (p.freq[idx] / 255) * p.sensitivity;
      const fluidWave = Math.sin(i * 0.35 + p.time * 3.8) * 0.08 * (0.4 + p.bands.mid);
      const v = Math.max(0.02, Math.min(1, raw + fluidWave));
      const bh = v * (h * 0.52);

      // Peak hold decay
      if (bh > this.peaks[i]) this.peaks[i] = bh;
      else this.peaks[i] = Math.max(0, this.peaks[i] - 2.4);

      const x = gap + i * (barW + gap);
      const grad = ctx.createLinearGradient(x, baseY - bh, x, baseY);
      grad.addColorStop(0, p.palette.accent);
      grad.addColorStop(0.45, p.palette.primary);
      grad.addColorStop(1, p.palette.secondary);

      ctx.shadowColor = p.palette.primary;
      ctx.fillStyle = grad;
      const rad = Math.min(barW / 2, 6);
      ctx.beginPath();
      ctx.roundRect(x, baseY - bh, barW, bh, [rad, rad, 0, 0]);
      ctx.fill();

      // Peak cap
      ctx.fillStyle = p.palette.accent;
      ctx.fillRect(x, baseY - this.peaks[i] - 5, barW, 3);

      // Mirror reflection
      ctx.shadowBlur = 0;
      const reflGrad = ctx.createLinearGradient(x, baseY + 2, x, baseY + bh * 0.45);
      reflGrad.addColorStop(0, this.hexToRgba(p.palette.secondary, 0.38));
      reflGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = reflGrad;
      ctx.fillRect(x, baseY + 3, barW, bh * 0.45);
      ctx.shadowBlur = p.glow * 16;
    }

    ctx.shadowBlur = 0;
    // Glossy horizon divider
    ctx.fillStyle = this.hexToRgba(p.palette.secondary, 0.35);
    ctx.fillRect(0, baseY, w, 1.5);
  }
}

export function extractBands(freq: Uint8Array): AudioBands {
  const avgRange = (startPct: number, endPct: number) => {
    const s = Math.floor(freq.length * startPct);
    const e = Math.max(s + 1, Math.floor(freq.length * endPct));
    let sum = 0;
    for (let i = s; i < e; i++) sum += freq[i];
    return sum / ((e - s) * 255);
  };
  const subBass = avgRange(0, 0.06);
  const mid = avgRange(0.06, 0.25);
  const vocal = avgRange(0.25, 0.5);
  const treble = avgRange(0.5, 0.85);
  const rms = (subBass * 0.45 + mid * 0.28 + vocal * 0.17 + treble * 0.1);
  return { subBass, mid, vocal, treble, rms, kickPulse: 0 };
}
