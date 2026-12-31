export interface Point2D {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function resizeImageData(src: ImageData, width: number, height: number): ImageData {
  const c1 = document.createElement('canvas');
  c1.width = src.width;
  c1.height = src.height;
  c1.getContext('2d')!.putImageData(src, 0, 0);

  const c2 = document.createElement('canvas');
  c2.width = Math.max(1, Math.round(width));
  c2.height = Math.max(1, Math.round(height));
  const ctx2 = c2.getContext('2d')!;
  ctx2.imageSmoothingEnabled = true;
  ctx2.imageSmoothingQuality = 'high';
  ctx2.drawImage(c1, 0, 0, c2.width, c2.height);
  return ctx2.getImageData(0, 0, c2.width, c2.height);
}

/**
 * 64-bit difference hash (dHash) returned as a 16-char hex string.
 */
export function computeDHash(imageData: ImageData): string {
  const small = resizeImageData(imageData, 9, 8);
  const d = small.data;
  const gray = new Float32Array(72);
  for (let i = 0; i < 72; i++) {
    gray[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  }

  let bits = '';
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      bits += gray[y * 9 + x] > gray[y * 9 + x + 1] ? '1' : '0';
    }
  }

  let hex = '';
  for (let i = 0; i < 64; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

export function hammingDistance(hexA: string, hexB: string): number {
  const len = Math.min(hexA.length, hexB.length);
  let dist = 0;
  for (let i = 0; i < len; i++) {
    let x = parseInt(hexA[i], 16) ^ parseInt(hexB[i], 16);
    while (x > 0) {
      dist += x & 1;
      x >>= 1;
    }
  }
  return dist + Math.abs(hexA.length - hexB.length) * 4;
}

export function sobelEdges(imageData: ImageData): Float32Array {
  const { width: w, height: h, data } = imageData;
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  }

  const mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const gx =
        -gray[(y - 1) * w + (x - 1)] +
        gray[(y - 1) * w + (x + 1)] -
        2 * gray[y * w + (x - 1)] +
        2 * gray[y * w + (x + 1)] -
        gray[(y + 1) * w + (x - 1)] +
        gray[(y + 1) * w + (x + 1)];
      const gy =
        -gray[(y - 1) * w + (x - 1)] -
        2 * gray[(y - 1) * w + x] -
        gray[(y - 1) * w + (x + 1)] +
        gray[(y + 1) * w + (x - 1)] +
        2 * gray[(y + 1) * w + x] +
        gray[(y + 1) * w + (x + 1)];
      mag[y * w + x] = Math.min(255, Math.sqrt(gx * gx + gy * gy));
    }
  }
  return mag;
}

/**
 * Heuristic document corner detection using Sobel edge energy projection
 * (finds strongest outer quad enclosing high-contrast document region).
 */
export function detectDocumentQuad(imageData: ImageData): [Point2D, Point2D, Point2D, Point2D] {
  const scale = Math.min(1, 240 / Math.max(imageData.width, imageData.height));
  const small = resizeImageData(imageData, imageData.width * scale, imageData.height * scale);
  const edges = sobelEdges(small);
  const { width: w, height: h } = small;
  const thresh = 55;

  const candidates: Point2D[] = [];
  for (let y = 2; y < h - 2; y += 2) {
    for (let x = 2; x < w - 2; x += 2) {
      if (edges[y * w + x] > thresh) {
        candidates.push({ x, y });
      }
    }
  }

  if (candidates.length < 16) {
    const padX = imageData.width * 0.06;
    const padY = imageData.height * 0.06;
    return [
      { x: padX, y: padY },
      { x: imageData.width - padX, y: padY },
      { x: imageData.width - padX, y: imageData.height - padY },
      { x: padX, y: imageData.height - padY },
    ];
  }

  let tl = candidates[0];
  let tr = candidates[0];
  let br = candidates[0];
  let bl = candidates[0];
  let minSum = Infinity;
  let maxSum = -Infinity;
  let minDiff = Infinity;
  let maxDiff = -Infinity;

  for (const p of candidates) {
    const sum = p.x + p.y;
    const diff = p.y - p.x;
    if (sum < minSum) { minSum = sum; tl = p; }
    if (sum > maxSum) { maxSum = sum; br = p; }
    if (diff < minDiff) { minDiff = diff; tr = p; }
    if (diff > maxDiff) { maxDiff = diff; bl = p; }
  }

  const inv = 1 / scale;
  return [
    { x: Math.round(tl.x * inv), y: Math.round(tl.y * inv) },
    { x: Math.round(tr.x * inv), y: Math.round(tr.y * inv) },
    { x: Math.round(br.x * inv), y: Math.round(br.y * inv) },
    { x: Math.round(bl.x * inv), y: Math.round(bl.y * inv) },
  ];
}

function solveLinearSystem(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let i = 0; i < n; i++) {
    let maxRow = i;
    for (let k = i + 1; k < n; k++) {
      if (Math.abs(M[k][i]) > Math.abs(M[maxRow][i])) maxRow = k;
    }
    [M[i], M[maxRow]] = [M[maxRow], M[i]];
    const pivot = M[i][i] || 1e-10;
    for (let j = i; j <= n; j++) M[i][j] /= pivot;
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const factor = M[k][i];
      for (let j = i; j <= n; j++) M[k][j] -= factor * M[i][j];
    }
  }
  return M.map((row) => row[n]);
}

/**
 * Perspective homography warp from 4 source quad corners [TL, TR, BR, BL] into a rectangle.
 */
export function perspectiveWarp(
  src: ImageData,
  quad: [Point2D, Point2D, Point2D, Point2D],
  outWidth?: number,
  outHeight?: number
): ImageData {
  const [tl, tr, br, bl] = quad;
  const dist = (a: Point2D, b: Point2D) => Math.hypot(a.x - b.x, a.y - b.y);
  const w = Math.max(32, Math.round(outWidth ?? Math.max(dist(tl, tr), dist(bl, br))));
  const h = Math.max(32, Math.round(outHeight ?? Math.max(dist(tl, bl), dist(tr, br))));

  // Map destination (0,0),(w,0),(w,h),(0,h) -> source quad
  const dstPts: Point2D[] = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];

  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const dx = dstPts[i].x;
    const dy = dstPts[i].y;
    const sx = quad[i].x;
    const sy = quad[i].y;
    A.push([dx, dy, 1, 0, 0, 0, -dx * sx, -dy * sx]);
    b.push(sx);
    A.push([0, 0, 0, dx, dy, 1, -dx * sy, -dy * sy]);
    b.push(sy);
  }

  const H = solveLinearSystem(A, b);
  const out = new ImageData(w, h);
  const sd = src.data;
  const dd = out.data;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const denom = H[6] * x + H[7] * y + 1;
      const sx = (H[0] * x + H[1] * y + H[2]) / denom;
      const sy = (H[3] * x + H[4] * y + H[5]) / denom;
      const x0 = Math.max(0, Math.min(src.width - 1, Math.floor(sx)));
      const y0 = Math.max(0, Math.min(src.height - 1, Math.floor(sy)));
      const x1 = Math.min(src.width - 1, x0 + 1);
      const y1 = Math.min(src.height - 1, y0 + 1);
      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));

      const di = (y * w + x) * 4;
      for (let c = 0; c < 4; c++) {
        const v00 = sd[(y0 * src.width + x0) * 4 + c];
        const v10 = sd[(y0 * src.width + x1) * 4 + c];
        const v01 = sd[(y1 * src.width + x0) * 4 + c];
        const v11 = sd[(y1 * src.width + x1) * 4 + c];
        const top = v00 * (1 - fx) + v10 * fx;
        const bot = v01 * (1 - fx) + v11 * fx;
        dd[di + c] = Math.round(top * (1 - fy) + bot * fy);
      }
    }
  }
  return out;
}

/**
 * Integral-image adaptive thresholding (Bradley-Roth) for crisp document scans.
 */
export function adaptiveThreshold(imageData: ImageData, radius = 12, bias = 12): ImageData {
  const { width: w, height: h, data } = imageData;
  const integral = new Float64Array((w + 1) * (h + 1));
  const gray = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    let rowSum = 0;
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const g = Math.round(0.299 * data[idx * 4] + 0.587 * data[idx * 4 + 1] + 0.114 * data[idx * 4 + 2]);
      gray[idx] = g;
      rowSum += g;
      integral[(y + 1) * (w + 1) + (x + 1)] = integral[y * (w + 1) + (x + 1)] + rowSum;
    }
  }

  const out = new ImageData(w, h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const count = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * (w + 1) + (x1 + 1)] -
        integral[y0 * (w + 1) + (x1 + 1)] -
        integral[(y1 + 1) * (w + 1) + x0] +
        integral[y0 * (w + 1) + x0];
      const mean = sum / count;
      const val = gray[y * w + x] < mean - bias ? 18 : 252;
      const o = (y * w + x) * 4;
      out.data[o] = val;
      out.data[o + 1] = val;
      out.data[o + 2] = val;
      out.data[o + 3] = 255;
    }
  }
  return out;
}

export function applyBlurRegion(imageData: ImageData, rect: Rect, radius = 10): ImageData {
  const out = new ImageData(new Uint8ClampedArray(imageData.data), imageData.width, imageData.height);
  const { width: w, height: h, data } = out;
  const rx = Math.max(0, Math.floor(rect.x));
  const ry = Math.max(0, Math.floor(rect.y));
  const rw = Math.min(w - rx, Math.floor(rect.width));
  const rh = Math.min(h - ry, Math.floor(rect.height));
  if (rw <= 0 || rh <= 0) return out;

  const r = Math.max(1, Math.min(24, Math.floor(radius)));
  const srcCopy = new Uint8ClampedArray(data);

  for (let y = ry; y < ry + rh; y++) {
    for (let x = rx; x < rx + rw; x++) {
      let rr = 0, gg = 0, bb = 0, cnt = 0;
      const step = r > 8 ? 2 : 1;
      for (let ky = -r; ky <= r; ky += step) {
        const ny = Math.max(0, Math.min(h - 1, y + ky));
        for (let kx = -r; kx <= r; kx += step) {
          const nx = Math.max(0, Math.min(w - 1, x + kx));
          const i = (ny * w + nx) * 4;
          rr += srcCopy[i];
          gg += srcCopy[i + 1];
          bb += srcCopy[i + 2];
          cnt++;
        }
      }
      const o = (y * w + x) * 4;
      data[o] = rr / cnt;
      data[o + 1] = gg / cnt;
      data[o + 2] = bb / cnt;
    }
  }
  return out;
}

export function pixelateRegion(imageData: ImageData, rect: Rect, blockSize = 12): ImageData {
  const out = new ImageData(new Uint8ClampedArray(imageData.data), imageData.width, imageData.height);
  const { width: w, height: h, data } = out;
  const rx = Math.max(0, Math.floor(rect.x));
  const ry = Math.max(0, Math.floor(rect.y));
  const rw = Math.min(w - rx, Math.floor(rect.width));
  const rh = Math.min(h - ry, Math.floor(rect.height));
  const bs = Math.max(2, Math.floor(blockSize));

  for (let y = ry; y < ry + rh; y += bs) {
    for (let x = rx; x < rx + rw; x += bs) {
      let rr = 0, gg = 0, bb = 0, cnt = 0;
      const endY = Math.min(ry + rh, y + bs);
      const endX = Math.min(rx + rw, x + bs);
      for (let py = y; py < endY; py++) {
        for (let px = x; px < endX; px++) {
          const i = (py * w + px) * 4;
          rr += data[i];
          gg += data[i + 1];
          bb += data[i + 2];
          cnt++;
        }
      }
      const ar = Math.round(rr / cnt);
      const ag = Math.round(gg / cnt);
      const ab = Math.round(bb / cnt);
      for (let py = y; py < endY; py++) {
        for (let px = x; px < endX; px++) {
          const i = (py * w + px) * 4;
          data[i] = ar;
          data[i + 1] = ag;
          data[i + 2] = ab;
        }
      }
    }
  }
  return out;
}

export function hexFromRgb(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return '#' + [clamp(r), clamp(g), clamp(b)].map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function relativeLuminance(rgb: [number, number, number]): number {
  const chan = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
}

export function contrastRatio(rgbA: [number, number, number], rgbB: [number, number, number]): number {
  const l1 = relativeLuminance(rgbA);
  const l2 = relativeLuminance(rgbB);
  const light = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return Math.round(((light + 0.05) / (dark + 0.05)) * 100) / 100;
}

export interface PaletteColor {
  rgb: [number, number, number];
  hex: string;
  count: number;
  ratio: number;
}

/**
 * Deterministic k-means color quantization.
 */
export function quantizeColors(imageData: ImageData, k = 6, maxSamples = 2500): PaletteColor[] {
  const { data, width, height } = imageData;
  const totalPixels = width * height;
  const stride = Math.max(1, Math.floor(totalPixels / maxSamples));
  const samples: [number, number, number][] = [];

  for (let i = 0; i < totalPixels; i += stride) {
    if (data[i * 4 + 3] < 64) continue;
    samples.push([data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]);
  }
  if (samples.length === 0) return [];

  const numC = Math.min(k, samples.length);
  const centroids: [number, number, number][] = [];
  for (let c = 0; c < numC; c++) {
    centroids.push([...samples[Math.floor((c * samples.length) / numC)]]);
  }

  const assigns = new Int32Array(samples.length);
  for (let iter = 0; iter < 10; iter++) {
    const sums = Array.from({ length: numC }, () => [0, 0, 0, 0]);
    for (let i = 0; i < samples.length; i++) {
      const s = samples[i];
      let best = 0;
      let bestDist = Infinity;
      for (let c = 0; c < numC; c++) {
        const dr = s[0] - centroids[c][0];
        const dg = s[1] - centroids[c][1];
        const db = s[2] - centroids[c][2];
        const d = dr * dr + dg * dg + db * db;
        if (d < bestDist) {
          bestDist = d;
          best = c;
        }
      }
      assigns[i] = best;
      sums[best][0] += s[0];
      sums[best][1] += s[1];
      sums[best][2] += s[2];
      sums[best][3] += 1;
    }
    for (let c = 0; c < numC; c++) {
      if (sums[c][3] > 0) {
        centroids[c] = [
          sums[c][0] / sums[c][3],
          sums[c][1] / sums[c][3],
          sums[c][2] / sums[c][3],
        ];
      }
    }
  }

  const counts = new Array(numC).fill(0);
  for (let i = 0; i < assigns.length; i++) counts[assigns[i]]++;

  return centroids
    .map((rgb, i) => {
      const rounded: [number, number, number] = [Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2])];
      return {
        rgb: rounded,
        hex: hexFromRgb(rounded[0], rounded[1], rounded[2]),
        count: counts[i],
        ratio: Math.round((counts[i] / samples.length) * 1000) / 10,
      };
    })
    .filter((p) => p.count > 0)
    .sort((a, b) => b.count - a.count);
}

/**
 * Fast iterative boundary-diffusion inpainting for object/watermark removal.
 * mask: Uint8Array of width*height where > 0 marks pixels to reconstruct.
 */
export function inpaintMask(imageData: ImageData, mask: Uint8Array, iterations = 18): ImageData {
  const { width: w, height: h } = imageData;
  const out = new ImageData(new Uint8ClampedArray(imageData.data), w, h);
  const d = out.data;
  let remaining = new Uint8Array(mask);

  // Initialize masked pixels from rough average of unmasked image to avoid dark bleed
  let ar = 0, ag = 0, ab = 0, cnt = 0;
  for (let i = 0; i < w * h; i++) {
    if (!remaining[i]) {
      ar += d[i * 4];
      ag += d[i * 4 + 1];
      ab += d[i * 4 + 2];
      cnt++;
    }
  }
  const fillR = cnt > 0 ? Math.round(ar / cnt) : 128;
  const fillG = cnt > 0 ? Math.round(ag / cnt) : 128;
  const fillB = cnt > 0 ? Math.round(ab / cnt) : 128;
  for (let i = 0; i < w * h; i++) {
    if (remaining[i]) {
      d[i * 4] = fillR;
      d[i * 4 + 1] = fillG;
      d[i * 4 + 2] = fillB;
    }
  }

  for (let iter = 0; iter < iterations; iter++) {
    const nextRemaining = new Uint8Array(remaining);
    const updates: [number, number, number, number][] = [];

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        if (!remaining[idx]) continue;
        let rr = 0, gg = 0, bb = 0, n = 0;
        const neighbors = [idx - 1, idx + 1, idx - w, idx + w, idx - w - 1, idx - w + 1, idx + w - 1, idx + w + 1];
        for (const ni of neighbors) {
          if (!remaining[ni]) {
            rr += d[ni * 4];
            gg += d[ni * 4 + 1];
            bb += d[ni * 4 + 2];
            n++;
          }
        }
        if (n > 0) {
          updates.push([idx, Math.round(rr / n), Math.round(gg / n), Math.round(bb / n)]);
          nextRemaining[idx] = 0;
        }
      }
    }

    for (const [idx, r, g, b] of updates) {
      d[idx * 4] = r;
      d[idx * 4 + 1] = g;
      d[idx * 4 + 2] = b;
      d[idx * 4 + 3] = 255;
    }
    remaining = nextRemaining;
    if (updates.length === 0) break;
  }

  // Smooth pass inside original mask
  const tmp = new Uint8ClampedArray(d);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (!mask[idx]) continue;
      let rr = 0, gg = 0, bb = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ni = ((y + dy) * w + (x + dx)) * 4;
          rr += tmp[ni];
          gg += tmp[ni + 1];
          bb += tmp[ni + 2];
        }
      }
      d[idx * 4] = Math.round(rr / 9);
      d[idx * 4 + 1] = Math.round(gg / 9);
      d[idx * 4 + 2] = Math.round(bb / 9);
    }
  }
  return out;
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function belowThousand(n: number): string {
  const parts: string[] = [];
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} Hundred`);
    n %= 100;
  }
  if (n >= 20) {
    parts.push(TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : ''));
  } else if (n > 0) {
    parts.push(ONES[n]);
  }
  return parts.join(' ');
}

/**
 * Exact Indian numbering system (Crores / Lakhs / Thousands / Rupees / Paise).
 */
export function toIndianWords(amount: number, includeCurrency = true): string {
  if (!Number.isFinite(amount)) return '';
  const neg = amount < 0;
  const abs = Math.abs(amount);
  const rupees = Math.floor(abs);
  const paise = Math.round((abs - rupees) * 100);

  if (rupees === 0 && paise === 0) {
    return includeCurrency ? 'Rupees Zero Only' : 'Zero';
  }

  let rem = rupees;
  const parts: string[] = [];
  const crores = Math.floor(rem / 10_000_000);
  rem %= 10_000_000;
  const lakhs = Math.floor(rem / 100_000);
  rem %= 100_000;
  const thousands = Math.floor(rem / 1000);
  rem %= 1000;

  if (crores > 0) parts.push(`${belowThousand(crores)} Crore`);
  if (lakhs > 0) parts.push(`${belowThousand(lakhs)} Lakh`);
  if (thousands > 0) parts.push(`${belowThousand(thousands)} Thousand`);
  if (rem > 0) parts.push(belowThousand(rem));

  const main = parts.join(' ');
  const prefix = neg ? 'Minus ' : '';
  if (!includeCurrency) {
    return `${prefix}${main}${paise > 0 ? ` Point ${belowThousand(paise)}` : ''}`.trim();
  }
  const rupeePart = main ? `Rupees ${main}` : '';
  const paisePart = paise > 0 ? `${main ? ' and ' : ''}${belowThousand(paise)} Paise` : '';
  return `${prefix}${rupeePart}${paisePart} Only`.replace(/\s+/g, ' ').trim();
}

export interface IndianEntities {
  aadhaar: string[];
  pan: string[];
  gstin: string[];
  ifsc: string[];
  upi: string[];
  phones: string[];
  emails: string[];
  amounts: string[];
  dates: string[];
}

export function extractIndianEntities(text: string): IndianEntities {
  const uniq = (matches: RegExpMatchArray | null) =>
    Array.from(new Set((matches ?? []).map((m) => m.trim())));

  return {
    aadhaar: uniq(text.match(/\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/g)),
    pan: uniq(text.match(/\b[A-Z]{5}\d{4}[A-Z]\b/g)),
    gstin: uniq(text.match(/\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g)),
    ifsc: uniq(text.match(/\b[A-Z]{4}0[A-Z0-9]{6}\b/g)),
    upi: uniq(text.match(/\b[a-zA-Z0-9._-]{2,}@(okaxis|okhdfcbank|okicici|oksbi|ybl|ibl|axl|paytm|upi|apl|fbl)\b/gi)),
    phones: uniq(text.match(/(?:\+91[\s-]?)?[6-9]\d{9}\b/g)),
    emails: uniq(text.match(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[A-Za-z]{2,}\b/g)),
    amounts: uniq(text.match(/(?:₹|Rs\.?|INR)\s*[\d,]+(?:\.\d{1,2})?/gi)),
    dates: uniq(text.match(/\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}[/-]\d{1,2}[/-]\d{1,2}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*[\s,]+\d{2,4})\b/gi)),
  };
}

export function redactRegex(
  text: string,
  patterns: {
    aadhaar?: boolean;
    pan?: boolean;
    gstin?: boolean;
    ifsc?: boolean;
    upi?: boolean;
    phone?: boolean;
    email?: boolean;
    custom?: RegExp[];
  } = { aadhaar: true, pan: true, gstin: true, ifsc: true, upi: true, phone: true, email: true },
  replacement = (label: string) => `[REDACTED ${label}]`
): { text: string; count: number } {
  let out = text;
  let count = 0;

  const apply = (regex: RegExp, label: string) => {
    out = out.replace(regex, () => {
      count++;
      return replacement(label);
    });
  };

  if (patterns.gstin) apply(/\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g, 'GSTIN');
  if (patterns.pan) apply(/\b[A-Z]{5}\d{4}[A-Z]\b/g, 'PAN');
  if (patterns.aadhaar) apply(/\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/g, 'AADHAAR');
  if (patterns.ifsc) apply(/\b[A-Z]{4}0[A-Z0-9]{6}\b/g, 'IFSC');
  if (patterns.upi) apply(/\b[a-zA-Z0-9._-]{2,}@(okaxis|okhdfcbank|okicici|oksbi|ybl|ibl|axl|paytm|upi|apl|fbl)\b/gi, 'UPI');
  if (patterns.email) apply(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[A-Za-z]{2,}\b/g, 'EMAIL');
  if (patterns.phone) apply(/(?:\+91[\s-]?)?[6-9]\d{9}\b/g, 'PHONE');
  if (patterns.custom) {
    for (const rx of patterns.custom) apply(rx, 'CUSTOM');
  }

  return { text: out, count };
}
