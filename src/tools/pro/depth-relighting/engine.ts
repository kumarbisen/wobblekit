export interface LightSource {
  id: string;
  label: string;
  x: number; // 0..1
  y: number; // 0..1
  z: number; // height 0.1..1.5
  color: string; // hex
  intensity: number; // 0..2.5
  radius: number; // 0.15..1.5
  enabled: boolean;
}

export interface RelightParams {
  ambient: number; // 0..1
  specular: number; // 0..2
  shininess: number; // 8..96
  shadowSoftness: number; // 0..1
  shadowStrength: number; // 0..1
  exposure: number; // 0.5..1.8
  preserveColor: number; // 0..1 (prevents crushing true unlit product colors)
  normalStrength: number; // 0.5..8
  dofEnabled: boolean;
  dofFocus: number; // 0..1 (0=far, 1=near)
  dofStrength: number; // 0..10
}

export interface DepthEstimateOptions {
  luminanceWeight: number;
  edgeWeight: number;
  radialWeight: number;
  smoothRadius: number;
  contrast: number;
  invert: boolean;
}

export type ViewMode = 'relit' | 'original' | 'split' | 'depth' | 'normals';

function hexToRgbNorm(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean, 16);
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

function boxBlurFloat(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(0, Math.min(18, Math.round(radius)));
  if (r === 0) return new Float32Array(src);
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    let sum = 0;
    const row = y * w;
    for (let x = -r; x <= r; x++) sum += src[row + Math.max(0, Math.min(w - 1, x))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = sum / (2 * r + 1);
      const outX = Math.max(0, x - r);
      const inX = Math.min(w - 1, x + r + 1);
      sum += src[row + inX] - src[row + outX];
    }
  }
  // Vertical pass
  for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let y = -r; y <= r; y++) sum += tmp[Math.max(0, Math.min(h - 1, y)) * w + x];
    for (let y = 0; y < h; y++) {
      dst[y * w + x] = sum / (2 * r + 1);
      const outY = Math.max(0, y - r);
      const inY = Math.min(h - 1, y + r + 1);
      sum += tmp[inY * w + x] - tmp[outY * w + x];
    }
  }
  return dst;
}

/**
 * Fast real-time offline pseudo-depth estimator combining luminance, Sobel edge energy,
 * background corner color distance (foreground salience), and radial prior.
 */
export function estimatePseudoDepth(imageData: ImageData, opts: DepthEstimateOptions): Float32Array {
  const { width: w, height: h, data } = imageData;
  const n = w * h;
  const luma = new Float32Array(n);

  // Estimate border/backdrop average color for foreground salience
  let br = 0, bg = 0, bb = 0, bCnt = 0;
  for (let x = 0; x < w; x += 4) {
    for (const y of [0, 1, h - 2, h - 1]) {
      const i = (y * w + x) * 4;
      br += data[i];
      bg += data[i + 1];
      bb += data[i + 2];
      bCnt++;
    }
  }
  br /= Math.max(1, bCnt);
  bg /= Math.max(1, bCnt);
  bb /= Math.max(1, bCnt);

  for (let i = 0; i < n; i++) {
    const o = i * 4;
    luma[i] = (0.299 * data[o] + 0.587 * data[o + 1] + 0.114 * data[o + 2]) / 255;
  }

  const edge = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const gx =
        -luma[(y - 1) * w + x - 1] +
        luma[(y - 1) * w + x + 1] -
        2 * luma[y * w + x - 1] +
        2 * luma[y * w + x + 1] -
        luma[(y + 1) * w + x - 1] +
        luma[(y + 1) * w + x + 1];
      const gy =
        -luma[(y - 1) * w + x - 1] -
        2 * luma[(y - 1) * w + x] -
        luma[(y - 1) * w + x + 1] +
        luma[(y + 1) * w + x - 1] +
        2 * luma[(y + 1) * w + x] +
        luma[(y + 1) * w + x + 1];
      edge[y * w + x] = Math.min(1, Math.sqrt(gx * gx + gy * gy) * 1.4);
    }
  }
  const smoothEdge = boxBlurFloat(edge, w, h, 8);

  const raw = new Float32Array(n);
  const wSum = Math.max(0.01, opts.luminanceWeight + opts.edgeWeight + opts.radialWeight);
  for (let y = 0; y < h; y++) {
    const ny = (y / Math.max(1, h - 1) - 0.5) * 2;
    for (let x = 0; x < w; x++) {
      const nx = (x / Math.max(1, w - 1) - 0.5) * 2;
      const i = y * w + x;
      const o = i * 4;
      const alpha = data[o + 3] / 255;

      // Color contrast vs backdrop acts as strong e-commerce subject mask
      const distBg = Math.min(1, Math.hypot(data[o] - br, data[o + 1] - bg, data[o + 2] - bb) / 140);
      const radial = Math.max(0, 1 - Math.sqrt(nx * nx * 1.15 + ny * ny * 0.9) * 0.85);
      const floorPrior = (y / h) * 0.16;

      let d =
        (luma[i] * 0.55 + distBg * 0.45) * opts.luminanceWeight +
        smoothEdge[i] * opts.edgeWeight +
        (radial * 0.84 + floorPrior) * opts.radialWeight;
      d = (d / wSum) * alpha;
      raw[i] = d;
    }
  }

  let smoothed = boxBlurFloat(raw, w, h, opts.smoothRadius);
  // Subtle detail retention from luminance
  for (let i = 0; i < n; i++) {
    smoothed[i] = smoothed[i] * 0.86 + luma[i] * 0.14;
  }

  return normalizeDepth(smoothed, opts.contrast, opts.invert);
}

export function normalizeDepth(raw: Float32Array, contrast = 1, invert = false): Float32Array {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < raw.length; i++) {
    const v = raw[i];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  const span = Math.max(1e-5, max - min);
  const out = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    let t = (raw[i] - min) / span;
    t = Math.max(0, Math.min(1, (t - 0.5) * contrast + 0.5));
    out[i] = invert ? 1 - t : t;
  }
  return out;
}

export function resampleDepthToSize(
  src: Float32Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Float32Array {
  const out = new Float32Array(dstW * dstH);
  for (let y = 0; y < dstH; y++) {
    const sy = (y / Math.max(1, dstH - 1)) * (srcH - 1);
    const y0 = Math.floor(sy);
    const y1 = Math.min(srcH - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < dstW; x++) {
      const sx = (x / Math.max(1, dstW - 1)) * (srcW - 1);
      const x0 = Math.floor(sx);
      const x1 = Math.min(srcW - 1, x0 + 1);
      const fx = sx - x0;
      const v00 = src[y0 * srcW + x0];
      const v10 = src[y0 * srcW + x1];
      const v01 = src[y1 * srcW + x0];
      const v11 = src[y1 * srcW + x1];
      out[y * dstW + x] = (v00 * (1 - fx) + v10 * fx) * (1 - fy) + (v01 * (1 - fx) + v11 * fx) * fy;
    }
  }
  return out;
}

export function computeNormalsFromDepth(
  depth: Float32Array,
  w: number,
  h: number,
  strength: number
): Float32Array {
  const normals = new Float32Array(w * h * 3);
  const scale = strength * 6;
  for (let y = 0; y < h; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(w - 1, x + 1);
      const gx =
        -depth[ym * w + xm] +
        depth[ym * w + xp] -
        2 * depth[y * w + xm] +
        2 * depth[y * w + xp] -
        depth[yp * w + xm] +
        depth[yp * w + xp];
      const gy =
        -depth[ym * w + xm] -
        2 * depth[ym * w + x] -
        depth[ym * w + xp] +
        depth[yp * w + xm] +
        2 * depth[yp * w + x] +
        depth[yp * w + xp];
      const nx = -gx * scale;
      const ny = -gy * scale;
      const nz = 1;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      const o = (y * w + x) * 3;
      normals[o] = nx * invLen;
      normals[o + 1] = ny * invLen;
      normals[o + 2] = nz * invLen;
    }
  }
  return normals;
}

function turboColor(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t));
  const r = Math.max(0, Math.min(1, 0.135 + x * (4.6 - x * (12.8 - x * (14.4 - x * 6.4)))));
  const g = Math.max(0, Math.min(1, 0.091 + x * (2.2 + x * (4.4 - x * (12.3 - x * 6.1)))));
  const b = Math.max(0, Math.min(1, 0.25 + x * (5.1 - x * (19.6 - x * (24.5 - x * 9.8)))));
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

export function renderDepthImageData(depth: Float32Array, w: number, h: number, colormap: 'turbo' | 'gray' = 'turbo'): ImageData {
  const out = new ImageData(w, h);
  const d = out.data;
  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    if (colormap === 'gray') {
      const v = Math.round(depth[i] * 255);
      d[o] = v;
      d[o + 1] = v;
      d[o + 2] = v;
    } else {
      const [r, g, b] = turboColor(depth[i]);
      d[o] = r;
      d[o + 1] = g;
      d[o + 2] = b;
    }
    d[o + 3] = 255;
  }
  return out;
}

export function renderNormalsImageData(normals: Float32Array, w: number, h: number): ImageData {
  const out = new ImageData(w, h);
  const d = out.data;
  for (let i = 0; i < w * h; i++) {
    const no = i * 3;
    const o = i * 4;
    d[o] = Math.round((normals[no] * 0.5 + 0.5) * 255);
    d[o + 1] = Math.round((normals[no + 1] * 0.5 + 0.5) * 255);
    d[o + 2] = Math.round((normals[no + 2] * 0.5 + 0.5) * 255);
    d[o + 3] = 255;
  }
  return out;
}

function applyDofBokeh(
  src: ImageData,
  depth: Float32Array,
  focus: number,
  strength: number
): ImageData {
  const { width: w, height: h, data } = src;
  const out = new ImageData(new Uint8ClampedArray(data), w, h);
  const dd = out.data;
  const maxR = Math.max(1, Math.min(8, Math.round(strength)));

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const coc = Math.min(1, Math.abs(depth[i] - focus) * 2.2);
      const r = Math.round(coc * maxR);
      if (r <= 0) continue;
      let rr = 0, gg = 0, bb = 0, cnt = 0;
      const step = r > 4 ? 2 : 1;
      for (let ky = -r; ky <= r; ky += step) {
        const ny = Math.max(0, Math.min(h - 1, y + ky));
        for (let kx = -r; kx <= r; kx += step) {
          if (kx * kx + ky * ky > r * r + 1) continue;
          const nx = Math.max(0, Math.min(w - 1, x + kx));
          const ni = (ny * w + nx) * 4;
          rr += data[ni];
          gg += data[ni + 1];
          bb += data[ni + 2];
          cnt++;
        }
      }
      const o = i * 4;
      dd[o] = Math.round(rr / cnt);
      dd[o + 1] = Math.round(gg / cnt);
      dd[o + 2] = Math.round(bb / cnt);
    }
  }
  return out;
}

export function renderRelitImageData(
  source: ImageData,
  depth: Float32Array,
  normals: Float32Array,
  lights: LightSource[],
  params: RelightParams
): ImageData {
  const { width: w, height: h, data: sd } = source;
  const out = new ImageData(w, h);
  const dd = out.data;
  const activeLights = lights
    .filter((l) => l.enabled && l.intensity > 0)
    .map((l) => ({
      ...l,
      rgb: hexToRgbNorm(l.color),
      px: l.x * w,
      py: l.y * h,
      pz: l.z * Math.max(w, h) * 0.55,
      radPx: Math.max(40, l.radius * Math.max(w, h)),
    }));

  const maxDim = Math.max(w, h);
  const doShadow = params.shadowStrength > 0.02;
  const steps = 6;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = i * 4;
      const no = i * 3;
      const nx = normals[no];
      const ny = normals[no + 1];
      const nz = normals[no + 2];
      const zHere = depth[i];

      const origR = sd[o] / 255;
      const origG = sd[o + 1] / 255;
      const origB = sd[o + 2] / 255;

      let lr = params.ambient;
      let lg = params.ambient;
      let lb = params.ambient;
      let sr = 0;
      let sg = 0;
      let sb = 0;

      for (const l of activeLights) {
        const dx = l.px - x;
        const dy = l.py - y;
        const dz = l.pz - zHere * maxDim * 0.28;
        const distSq = dx * dx + dy * dy + dz * dz;
        const dist = Math.sqrt(distSq) || 1;
        const lx = dx / dist;
        const ly = dy / dist;
        const lz = dz / dist;

        const atten = Math.max(0, 1 - dist / (l.radPx * 1.65));
        const smoothAtten = atten * atten * l.intensity;
        if (smoothAtten <= 0.002) continue;

        let shadow = 1;
        if (doShadow) {
          let occ = 0;
          const rayLen = Math.min(dist, maxDim * (0.14 + params.shadowSoftness * 0.12));
          for (let s = 1; s <= steps; s++) {
            const t = (s / steps) * rayLen;
            const sx = Math.round(x + lx * t);
            const sy = Math.round(y + ly * t);
            if (sx < 0 || sx >= w || sy < 0 || sy >= h) break;
            const sampleZ = depth[sy * w + sx];
            const rayZ = zHere + (s / steps) * 0.18 * (0.4 + l.z);
            const diff = sampleZ - rayZ;
            if (diff > 0.025) occ += Math.min(1, diff * 4.5);
          }
          shadow = 1 - Math.min(1, (occ / steps) * params.shadowStrength * 1.8);
        }

        const ndl = Math.max(0, nx * lx + ny * ly + nz * lz);
        const diffFactor = ndl * smoothAtten * shadow;
        lr += l.rgb[0] * diffFactor;
        lg += l.rgb[1] * diffFactor;
        lb += l.rgb[2] * diffFactor;

        if (params.specular > 0 && ndl > 0) {
          // Blinn-Phong half vector with view=(0,0,1)
          const hx = lx;
          const hy = ly;
          const hz = lz + 1;
          const hLen = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
          const ndh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen);
          const spec = Math.pow(ndh, params.shininess) * params.specular * smoothAtten * shadow * 0.55;
          sr += l.rgb[0] * spec;
          sg += l.rgb[1] * spec;
          sb += l.rgb[2] * spec;
        }
      }

      // Preserve true product color where unlit by blending lit color with original chroma
      const pMix = params.preserveColor;
      const litR = (origR * lr + sr) * params.exposure;
      const litG = (origG * lg + sg) * params.exposure;
      const litB = (origB * lb + sb) * params.exposure;

      const finalR = litR * (1 - pMix * 0.35) + Math.max(litR, origR * (0.55 + params.ambient * 0.45)) * (pMix * 0.35);
      const finalG = litG * (1 - pMix * 0.35) + Math.max(litG, origG * (0.55 + params.ambient * 0.45)) * (pMix * 0.35);
      const finalB = litB * (1 - pMix * 0.35) + Math.max(litB, origB * (0.55 + params.ambient * 0.45)) * (pMix * 0.35);

      dd[o] = Math.max(0, Math.min(255, Math.round(finalR * 255)));
      dd[o + 1] = Math.max(0, Math.min(255, Math.round(finalG * 255)));
      dd[o + 2] = Math.max(0, Math.min(255, Math.round(finalB * 255)));
      dd[o + 3] = sd[o + 3];
    }
  }

  if (params.dofEnabled && params.dofStrength > 0.2) {
    return applyDofBokeh(out, depth, params.dofFocus, params.dofStrength);
  }
  return out;
}

/**
 * Generates a realistic studio e-commerce product scene (matte ceramic serum bottle,
 * glass flacon, podium cylinder, backdrop gradient) so relighting shines instantly offline.
 */
export function generateProductStudioCanvas(w = 600, h = 480): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Studio cyclorama backdrop
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#1f2433');
  bg.addColorStop(0.68, '#2d3345');
  bg.addColorStop(1, '#1a1f2c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Studio floor plane
  const floor = ctx.createLinearGradient(0, h * 0.66, 0, h);
  floor.addColorStop(0, '#363d52');
  floor.addColorStop(1, '#1b1f2b');
  ctx.fillStyle = floor;
  ctx.fillRect(0, h * 0.66, w, h * 0.34);

  // Podium shadow
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.83, 145, 26, 0, 0, Math.PI * 2);
  ctx.fill();

  // Podium cylinder
  const podGrad = ctx.createLinearGradient(w * 0.3, 0, w * 0.7, 0);
  podGrad.addColorStop(0, '#475569');
  podGrad.addColorStop(0.45, '#94a3b8');
  podGrad.addColorStop(1, '#334155');
  ctx.fillStyle = podGrad;
  ctx.fillRect(w * 0.3, h * 0.72, w * 0.4, h * 0.11);
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.83, w * 0.2, 22, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#cbd5e1';
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.72, w * 0.2, 22, 0, 0, Math.PI * 2);
  ctx.fill();

  // Product shadow on podium
  ctx.fillStyle = 'rgba(15,23,42,0.4)';
  ctx.beginPath();
  ctx.ellipse(w * 0.46, h * 0.725, 62, 12, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(w * 0.6, h * 0.73, 36, 9, 0, 0, Math.PI * 2);
  ctx.fill();

  // Main ceramic bottle body
  const botGrad = ctx.createLinearGradient(w * 0.36, 0, w * 0.56, 0);
  botGrad.addColorStop(0, '#b56c4c');
  botGrad.addColorStop(0.32, '#e6b190');
  botGrad.addColorStop(0.68, '#d48d6b');
  botGrad.addColorStop(1, '#7c3f26');
  ctx.fillStyle = botGrad;
  ctx.beginPath();
  ctx.roundRect(w * 0.37, h * 0.36, 114, 174, [42, 42, 16, 16]);
  ctx.fill();

  // Minimalist cream label
  const lblGrad = ctx.createLinearGradient(w * 0.37, 0, w * 0.56, 0);
  lblGrad.addColorStop(0, '#cbd5e1');
  lblGrad.addColorStop(0.4, '#f8fafc');
  lblGrad.addColorStop(1, '#94a3b8');
  ctx.fillStyle = lblGrad;
  ctx.fillRect(w * 0.375, h * 0.48, 108, 74);

  ctx.fillStyle = '#1e293b';
  ctx.font = 'bold 14px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('SOLARIS', w * 0.465, h * 0.545);
  ctx.fillStyle = '#64748b';
  ctx.font = '10px Inter, system-ui, sans-serif';
  ctx.fillText('BOTANICAL SERUM', w * 0.465, h * 0.585);
  ctx.fillText('50 ML • STUDIO EDITION', w * 0.465, h * 0.61);

  // Bottle neck + metallic cap
  const capGrad = ctx.createLinearGradient(w * 0.425, 0, w * 0.505, 0);
  capGrad.addColorStop(0, '#0f172a');
  capGrad.addColorStop(0.35, '#64748b');
  capGrad.addColorStop(0.7, '#334155');
  capGrad.addColorStop(1, '#020617');
  ctx.fillStyle = capGrad;
  ctx.beginPath();
  ctx.roundRect(w * 0.425, h * 0.25, 48, 56, [10, 10, 3, 3]);
  ctx.fill();

  // Secondary sphere / jar accessory
  const jarGrad = ctx.createRadialGradient(w * 0.59, h * 0.62, 6, w * 0.61, h * 0.66, 46);
  jarGrad.addColorStop(0, '#5eead4');
  jarGrad.addColorStop(0.55, '#0f766e');
  jarGrad.addColorStop(1, '#042f2e');
  ctx.fillStyle = jarGrad;
  ctx.beginPath();
  ctx.arc(w * 0.61, h * 0.665, 36, 0, Math.PI * 2);
  ctx.fill();

  // Floating decorative ring backdrop element
  ctx.strokeStyle = 'rgba(148,163,184,0.22)';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(w * 0.5, h * 0.46, 172, 0, Math.PI * 2);
  ctx.stroke();

  return c;
}
