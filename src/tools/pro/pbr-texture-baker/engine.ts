import { generateTextureCanvas } from '../../../core';

export type TexturePreset = 'brick' | 'wood' | 'stone' | 'fabric' | 'noise';
export type SeamlessMode = 'none' | 'crossfade' | 'mirror';
export type PbrMapKey = 'albedo' | 'height' | 'normal' | 'roughness' | 'ao' | 'specular';

export interface PbrParams {
  seamlessMode: SeamlessMode;
  seamlessBlend: number; // 0.05..0.48
  delightStrength: number; // 0..1
  heightContrast: number; // 0.5..3
  heightInvert: boolean;
  heightSmooth: number; // 0..4
  normalStrength: number; // 0.5..12
  normalFlipY: boolean; // false = OpenGL (+Y), true = DirectX (-Y)
  roughnessInvert: boolean;
  roughnessContrast: number; // 0.4..2.5
  roughnessBias: number; // -0.5..0.5
  aoStrength: number; // 0..1.5
  aoRadius: number; // 2..12
}

export interface PbrMapSet {
  size: number;
  albedo: ImageData;
  height: ImageData;
  normal: ImageData;
  roughness: ImageData;
  ao: ImageData;
  specular: ImageData;
}

function hash2d(x: number, y: number, seed = 1337): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) * 1274126177;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x: number, y: number, period: number, seed = 1337): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const wrap = (n: number) => ((n % period) + period) % period;
  const a = hash2d(wrap(xi), wrap(yi), seed);
  const b = hash2d(wrap(xi + 1), wrap(yi), seed);
  const c = hash2d(wrap(xi), wrap(yi + 1), seed);
  const d = hash2d(wrap(xi + 1), wrap(yi + 1), seed);
  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbmTileable(u: number, v: number, baseFreq: number, octaves = 4, seed = 1337): number {
  let sum = 0;
  let amp = 0.5;
  let freq = baseFreq;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += smoothNoise(u * freq, v * freq, freq, seed + o * 31) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

export function generatePresetTexture(preset: TexturePreset, size = 512): HTMLCanvasElement {
  if (preset === 'noise') {
    return generateTextureCanvas(size);
  }
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const d = img.data;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const o = (y * size + x) * 4;
      let r = 128, g = 128, b = 128;

      if (preset === 'brick') {
        const rows = 8;
        const cols = 4;
        const ry = v * rows;
        const rowIdx = Math.floor(ry);
        const offset = (rowIdx % 2) * 0.5;
        const cx = (u * cols + offset) % cols;
        const colIdx = Math.floor(cx);
        const fy = ry - rowIdx;
        const fx = cx - Math.floor(cx);
        const mortarX = 0.045;
        const mortarY = 0.09;
        const grain = fbmTileable(u, v, 16, 4, 11);
        const grit = (hash2d(x, y, 7) - 0.5) * 0.14;
        if (fx < mortarX || fx > 1 - mortarX || fy < mortarY || fy > 1 - mortarY) {
          const mv = 158 + (grain - 0.5) * 42 + grit * 45;
          r = mv + 4;
          g = mv + 2;
          b = mv - 4;
        } else {
          const varTone = hash2d(colIdx, rowIdx, 99);
          const edgeBevel = Math.min(
            1,
            Math.min(fx - mortarX, 1 - mortarX - fx) * 14,
            Math.min(fy - mortarY, 1 - mortarY - fy) * 10
          );
          const base = 0.72 + edgeBevel * 0.28 + (grain - 0.5) * 0.24 + grit;
          r = (142 + varTone * 44) * base;
          g = (68 + varTone * 28) * base;
          b = (50 + varTone * 20) * base;
        }
      } else if (preset === 'wood') {
        const planks = 4;
        const px = u * planks;
        const plankIdx = Math.floor(px);
        const fx = px - plankIdx;
        const seam = fx < 0.018 || fx > 0.982;
        const warp = fbmTileable(u, v, 6, 4, 21 + plankIdx * 13);
        const ring = Math.sin((fx * 10 + warp * 5.2) * Math.PI * 2) * 0.5 + 0.5;
        const micro = fbmTileable(u, v, 32, 2, 77) * 0.18;
        const tone = hash2d(plankIdx, 3, 55) * 0.18;
        const lum = seam ? 0.28 : 0.62 + ring * 0.26 + micro + tone;
        r = 166 * lum;
        g = 114 * lum;
        b = 68 * lum;
      } else if (preset === 'stone') {
        // Tileable cellular cobblestone pattern
        const cells = 5;
        let d1 = 10, d2 = 10, cellId = 0;
        const gx = u * cells;
        const gy = v * cells;
        for (let oy = -1; oy <= 1; oy++) {
          for (let ox = -1; ox <= 1; ox++) {
            const cx = Math.floor(gx) + ox;
            const cy = Math.floor(gy) + oy;
            const wc = ((cx % cells) + cells) % cells;
            const wr = ((cy % cells) + cells) % cells;
            const px = cx + 0.2 + hash2d(wc, wr, 41) * 0.6;
            const py = cy + 0.2 + hash2d(wc, wr, 83) * 0.6;
            const dist = Math.hypot(gx - px, gy - py);
            if (dist < d1) {
              d2 = d1;
              d1 = dist;
              cellId = hash2d(wc, wr, 19);
            } else if (dist < d2) {
              d2 = dist;
            }
          }
        }
        const edge = Math.min(1, (d2 - d1) * 5.5);
        const rock = fbmTileable(u, v, 14, 4, 63);
        const speck = (hash2d(x, y, 29) - 0.5) * 0.1;
        const hVal = Math.pow(edge, 0.55) * (0.72 + rock * 0.28) + speck;
        const shade = (92 + cellId * 52) * (0.45 + hVal * 0.65);
        r = shade + 6;
        g = shade + 3;
        b = shade + (cellId > 0.5 ? 10 : -2);
      } else {
        // Linen basket weave fabric
        const freq = 24;
        const fx = (u * freq) % 1;
        const fy = (v * freq) % 1;
        const ix = Math.floor(u * freq);
        const iy = Math.floor(v * freq);
        const over = (ix + iy) % 2 === 0;
        const threadX = Math.sin(fx * Math.PI);
        const threadY = Math.sin(fy * Math.PI);
        const weave = over
          ? threadX * (0.75 + 0.25 * threadY)
          : threadY * (0.75 + 0.25 * threadX);
        const soft = fbmTileable(u, v, 8, 3, 101) * 0.16;
        const lum = 0.52 + weave * 0.42 + soft;
        r = 104 * lum + 24;
        g = 118 * lum + 26;
        b = 148 * lum + 30;
      }

      d[o] = Math.max(0, Math.min(255, Math.round(r)));
      d[o + 1] = Math.max(0, Math.min(255, Math.round(g)));
      d[o + 2] = Math.max(0, Math.min(255, Math.round(b)));
      d[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export function makeSeamless(src: ImageData, mode: SeamlessMode, blendFrac = 0.22): ImageData {
  const { width: w, height: h, data } = src;
  if (mode === 'none') return new ImageData(new Uint8ClampedArray(data), w, h);

  const out = new ImageData(w, h);
  const dd = out.data;

  if (mode === 'mirror') {
    for (let y = 0; y < h; y++) {
      const sy = y < h / 2 ? y * 2 : (h - 1 - y) * 2;
      for (let x = 0; x < w; x++) {
        const sx = x < w / 2 ? x * 2 : (w - 1 - x) * 2;
        const si = (Math.min(h - 1, sy) * w + Math.min(w - 1, sx)) * 4;
        const di = (y * w + x) * 4;
        dd[di] = data[si];
        dd[di + 1] = data[si + 1];
        dd[di + 2] = data[si + 2];
        dd[di + 3] = 255;
      }
    }
    return out;
  }

  // Cosine crossfade with half-shifted copy (eliminates hard seams smoothly)
  const b = Math.max(0.05, Math.min(0.49, blendFrac));
  const smoothWeight = (t: number) => {
    const distEdge = Math.min(t, 1 - t);
    if (distEdge >= b) return 1;
    return 0.5 - 0.5 * Math.cos((distEdge / b) * Math.PI);
  };

  for (let y = 0; y < h; y++) {
    const wy = smoothWeight(y / Math.max(1, h - 1));
    const syShift = (y + Math.floor(h / 2)) % h;
    for (let x = 0; x < w; x++) {
      const wx = smoothWeight(x / Math.max(1, w - 1));
      const sxShift = (x + Math.floor(w / 2)) % w;
      const weight = wx * wy;
      const si = (y * w + x) * 4;
      const ti = (syShift * w + sxShift) * 4;
      const di = (y * w + x) * 4;
      dd[di] = Math.round(data[si] * weight + data[ti] * (1 - weight));
      dd[di + 1] = Math.round(data[si + 1] * weight + data[ti + 1] * (1 - weight));
      dd[di + 2] = Math.round(data[si + 2] * weight + data[ti + 2] * (1 - weight));
      dd[di + 3] = 255;
    }
  }
  return out;
}

function blurTileable(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const r = Math.max(0, Math.round(radius));
  if (r === 0) return new Float32Array(src);
  const tmp = new Float32Array(w * h);
  const dst = new Float32Array(w * h);
  const denom = 2 * r + 1;

  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += src[row + (((x + k) % w) + w) % w];
      tmp[row + x] = sum / denom;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = -r; k <= r; k++) sum += tmp[((((y + k) % h) + h) % h) * w + x];
      dst[y * w + x] = sum / denom;
    }
  }
  return dst;
}

export function bakePbrMaps(rawSource: ImageData, params: PbrParams): PbrMapSet {
  const w = rawSource.width;
  const h = rawSource.height;
  const n = w * h;

  const seamless = makeSeamless(rawSource, params.seamlessMode, params.seamlessBlend);
  const sd = seamless.data;

  // 1. De-lit Albedo (soft high-pass shadow equalization)
  const albedo = new ImageData(new Uint8ClampedArray(sd), w, h);
  const luma = new Float32Array(n);
  let meanLuma = 0;
  for (let i = 0; i < n; i++) {
    const l = (0.299 * sd[i * 4] + 0.587 * sd[i * 4 + 1] + 0.114 * sd[i * 4 + 2]) / 255;
    luma[i] = l;
    meanLuma += l;
  }
  meanLuma /= Math.max(1, n);

  if (params.delightStrength > 0.01) {
    const lowFreq = blurTileable(luma, w, h, Math.max(6, Math.round(w * 0.04)));
    const ad = albedo.data;
    const s = params.delightStrength;
    for (let i = 0; i < n; i++) {
      const ratio = lowFreq[i] > 0.04 ? meanLuma / lowFreq[i] : 1;
      const clamped = Math.max(0.55, Math.min(1.65, 1 + (ratio - 1) * s));
      ad[i * 4] = Math.max(0, Math.min(255, Math.round(sd[i * 4] * clamped)));
      ad[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(sd[i * 4 + 1] * clamped)));
      ad[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(sd[i * 4 + 2] * clamped)));
    }
  }

  // 2. Height map
  let hArr: Float32Array = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let v = params.heightInvert ? 1 - luma[i] : luma[i];
    v = Math.max(0, Math.min(1, (v - 0.5) * params.heightContrast + 0.5));
    hArr[i] = v;
  }
  if (params.heightSmooth > 0) {
    hArr = blurTileable(hArr, w, h, params.heightSmooth);
  }
  const height = new ImageData(w, h);
  for (let i = 0; i < n; i++) {
    const g = Math.round(hArr[i] * 255);
    height.data[i * 4] = g;
    height.data[i * 4 + 1] = g;
    height.data[i * 4 + 2] = g;
    height.data[i * 4 + 3] = 255;
  }

  // 3. Seamless tileable Sobel Normal map
  const normal = new ImageData(w, h);
  const nd = normal.data;
  const flipY = params.normalFlipY ? -1 : 1;
  const s = params.normalStrength;
  const at = (x: number, y: number) => hArr[((((y % h) + h) % h) * w) + (((x % w) + w) % w)];

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);

      const gx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const gy = (bl + 2 * b + br) - (tl + 2 * t + tr);
      const nx = -gx * s;
      const ny = gy * s * flipY;
      const nz = 1;
      const invLen = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      const o = (y * w + x) * 4;
      nd[o] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      nd[o + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      nd[o + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      nd[o + 3] = 255;
    }
  }

  // 4. Roughness map (cavities rougher, smooth highlights shinier)
  const localMean = blurTileable(hArr, w, h, 3);
  const roughness = new ImageData(w, h);
  const rd = roughness.data;
  for (let i = 0; i < n; i++) {
    const microVar = Math.min(1, Math.abs(hArr[i] - localMean[i]) * 5.2);
    let rv = (1 - hArr[i]) * 0.65 + microVar * 0.35;
    if (params.roughnessInvert) rv = 1 - rv;
    rv = Math.max(0, Math.min(1, (rv - 0.5) * params.roughnessContrast + 0.5 + params.roughnessBias));
    const byte = Math.round(rv * 255);
    rd[i * 4] = byte;
    rd[i * 4 + 1] = byte;
    rd[i * 4 + 2] = byte;
    rd[i * 4 + 3] = 255;
  }

  // 5. Ambient Occlusion map (multi-radius height cavity occlusion)
  const aoBlur1 = blurTileable(hArr, w, h, Math.max(1, params.aoRadius * 0.5));
  const aoBlur2 = blurTileable(hArr, w, h, Math.max(2, params.aoRadius));
  const ao = new ImageData(w, h);
  const aod = ao.data;
  for (let i = 0; i < n; i++) {
    const occ1 = Math.max(0, aoBlur1[i] - hArr[i]);
    const occ2 = Math.max(0, aoBlur2[i] - hArr[i]);
    const val = Math.max(0, Math.min(1, 1 - (occ1 * 2.4 + occ2 * 1.8) * params.aoStrength));
    const byte = Math.round(val * 255);
    aod[i * 4] = byte;
    aod[i * 4 + 1] = byte;
    aod[i * 4 + 2] = byte;
    aod[i * 4 + 3] = 255;
  }

  // 6. Specular map (derived inversely from roughness)
  const specular = new ImageData(w, h);
  const spd = specular.data;
  for (let i = 0; i < n; i++) {
    const rVal = rd[i * 4] / 255;
    const sv = Math.round(Math.max(0, Math.min(1, 0.18 + (1 - rVal) * 0.82)) * 255);
    spd[i * 4] = sv;
    spd[i * 4 + 1] = sv;
    spd[i * 4 + 2] = sv;
    spd[i * 4 + 3] = 255;
  }

  return { size: w, albedo, height, normal, roughness, ao, specular };
}

/**
 * Interactive real-time 3D-shaded PBR Sphere or Tiled Plane renderer.
 */
export function renderPbrPreview(
  canvas: HTMLCanvasElement,
  maps: PbrMapSet,
  shape: 'sphere' | 'plane',
  tileCount: 1 | 2 | 3,
  lightDir: { x: number; y: number }
): void {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const out = ctx.createImageData(w, h);
  const dd = out.data;

  const s = maps.size;
  const ad = maps.albedo.data;
  const nd = maps.normal.data;
  const rd = maps.roughness.data;
  const aod = maps.ao.data;

  const lxRaw = (lightDir.x - 0.5) * 2.2;
  const lyRaw = (lightDir.y - 0.5) * 2.2;
  const lzRaw = 1.15;
  const lLen = Math.hypot(lxRaw, lyRaw, lzRaw) || 1;
  const lx = lxRaw / lLen;
  const ly = -lyRaw / lLen;
  const lz = lzRaw / lLen;

  const sampleIdx = (u: number, v: number) => {
    const px = (((Math.floor(u * s) % s) + s) % s);
    const py = (((Math.floor(v * s) % s) + s) % s);
    return (py * s + px) * 4;
  };

  if (shape === 'plane') {
    for (let y = 0; y < h; y++) {
      const v = (y / h) * tileCount;
      for (let x = 0; x < w; x++) {
        const u = (x / w) * tileCount;
        const si = sampleIdx(u, v);
        const nx = (nd[si] / 255) * 2 - 1;
        const ny = (nd[si + 1] / 255) * 2 - 1;
        const nz = (nd[si + 2] / 255) * 2 - 1;
        const rough = Math.max(0.08, rd[si] / 255);
        const ao = aod[si] / 255;

        const ndl = Math.max(0, nx * lx + ny * ly + nz * lz);
        const hx = lx;
        const hy = ly;
        const hz = lz + 1;
        const hLen = Math.hypot(hx, hy, hz) || 1;
        const ndh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen);
        const shininess = 4 + (1 - rough) * (1 - rough) * 96;
        const spec = Math.pow(ndh, shininess) * (1 - rough * 0.72) * 0.7;
        const light = 0.24 * ao + ndl * 0.92 * (0.45 + 0.55 * ao);

        const di = (y * w + x) * 4;
        dd[di] = Math.min(255, Math.round(ad[si] * light + spec * 255));
        dd[di + 1] = Math.min(255, Math.round(ad[si + 1] * light + spec * 255));
        dd[di + 2] = Math.min(255, Math.round(ad[si + 2] * light + spec * 255));
        dd[di + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
    return;
  }

  // Lit 3D PBR Sphere
  const cx = w / 2;
  const cy = h / 2;
  const rad = Math.min(w, h) * 0.42;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const di = (y * w + x) * 4;
      const sx = (x - cx) / rad;
      const sy = -(y - cy) / rad;
      const r2 = sx * sx + sy * sy;
      if (r2 > 1) {
        // Subtle studio radial background
        const bg = Math.round(14 + Math.max(0, 1 - Math.sqrt(r2) * 0.55) * 18);
        dd[di] = bg;
        dd[di + 1] = bg + 3;
        dd[di + 2] = bg + 12;
        dd[di + 3] = 255;
        continue;
      }
      const sz = Math.sqrt(1 - r2);
      const u = (0.5 + Math.atan2(sx, sz) / (Math.PI * 2)) * tileCount;
      const v = (0.5 - Math.asin(Math.max(-1, Math.min(1, sy))) / Math.PI) * tileCount;
      const si = sampleIdx(u, v);

      // Perturb sphere normal with tangent-space normal map
      const mnx = (nd[si] / 255) * 2 - 1;
      const mny = (nd[si + 1] / 255) * 2 - 1;
      const mnz = (nd[si + 2] / 255) * 2 - 1;
      // Tangent basis (approx)
      let tx = sz, ty = 0, tz = -sx;
      const tLen = Math.hypot(tx, ty, tz) || 1;
      tx /= tLen; tz /= tLen;
      const bx = sy * tz - sz * ty;
      const by = sz * tx - sx * tz;
      const bz = sx * ty - sy * tx;
      const nx = tx * mnx + bx * mny + sx * mnz;
      const ny = ty * mnx + by * mny + sy * mnz;
      const nz = tz * mnx + bz * mny + sz * mnz;
      const nLen = Math.hypot(nx, ny, nz) || 1;
      const fnx = nx / nLen, fny = ny / nLen, fnz = nz / nLen;

      const rough = Math.max(0.08, rd[si] / 255);
      const ao = aod[si] / 255;
      const ndl = Math.max(0, fnx * lx + fny * ly + fnz * lz);
      const rim = Math.pow(1 - Math.max(0, sz), 3) * 0.25;

      const hx = lx;
      const hy = ly;
      const hz = lz + 1;
      const hLen = Math.hypot(hx, hy, hz) || 1;
      const ndh = Math.max(0, (fnx * hx + fny * hy + fnz * hz) / hLen);
      const shininess = 6 + (1 - rough) * (1 - rough) * 110;
      const spec = Math.pow(ndh, shininess) * (1 - rough * 0.72) * 0.85;

      const light = 0.18 * ao + ndl * 0.98 * (0.4 + 0.6 * ao) + rim;
      dd[di] = Math.min(255, Math.round(ad[si] * light + spec * 255 + rim * 90));
      dd[di + 1] = Math.min(255, Math.round(ad[si + 1] * light + spec * 255 + rim * 120));
      dd[di + 2] = Math.min(255, Math.round(ad[si + 2] * light + spec * 255 + rim * 180));
      dd[di + 3] = 255;
    }
  }
  ctx.putImageData(out, 0, 0);
}
