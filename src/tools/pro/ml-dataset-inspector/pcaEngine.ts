import { computeDHash, hammingDistance, resizeImageData, sobelEdges } from '../../../core/image';
import { cosineSimilarity } from '../../../core/inference';

export type ItemStatus = 'unreviewed' | 'keep' | 'drop';

export interface DatasetItem {
  id: string;
  name: string;
  kind: 'image' | 'tabular';
  vector: number[];
  dhash?: string;
  thumbnailUrl?: string;
  blob?: Blob;
  rawRow?: Record<string, string | number>;
  pcaX: number;
  pcaY: number;
  centroidDist: number;
  knnDist: number;
  anomalyScore: number; // 0..100
  status: ItemStatus;
  label: string;
  width?: number;
  height?: number;
  edgeVar?: number;
  luminance?: number;
}

export interface DuplicatePair {
  aId: string;
  bId: string;
  aName: string;
  bName: string;
  metricLabel: string;
  distance: number; // hamming for image, 1-cosine for tabular
  similarity: number; // 0..1
}

export interface PcaResult {
  points: [number, number][];
  explainedVariance: [number, number];
}

export function extractImageFeatures(imageData: ImageData, name: string): {
  vector: number[];
  dhash: string;
  edgeVar: number;
  luminance: number;
} {
  const small = resizeImageData(imageData, 64, 64);
  const { data, width, height } = small;
  const n = width * height;

  // 4-bin histogram per RGB channel = 12 dims
  const hist = new Float32Array(12);
  let lumSum = 0;
  let lumSq = 0;
  for (let i = 0; i < n; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    hist[Math.min(3, r >> 6)] += 1 / n;
    hist[4 + Math.min(3, g >> 6)] += 1 / n;
    hist[8 + Math.min(3, b >> 6)] += 1 / n;
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    lumSum += lum;
    lumSq += lum * lum;
  }
  const lumMean = lumSum / n;
  const lumStd = Math.sqrt(Math.max(0, lumSq / n - lumMean * lumMean));

  // Mean RGB (3 dims)
  let mr = 0, mg = 0, mb = 0;
  for (let i = 0; i < n; i++) {
    mr += data[i * 4] / 255;
    mg += data[i * 4 + 1] / 255;
    mb += data[i * 4 + 2] / 255;
  }
  mr /= n; mg /= n; mb /= n;

  // Edge density & variance (2 dims)
  const edges = sobelEdges(small);
  let eSum = 0;
  let eSq = 0;
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i] / 255;
    eSum += e;
    eSq += e * e;
  }
  const eMean = eSum / edges.length;
  const eVar = Math.sqrt(Math.max(0, eSq / edges.length - eMean * eMean));

  const aspect = imageData.width / Math.max(1, imageData.height);
  const dhash = computeDHash(imageData);

  // Include name-free visual vector (19 dims)
  void name;
  const vector = [
    ...Array.from(hist),
    mr,
    mg,
    mb,
    lumMean,
    lumStd,
    eMean,
    eVar,
    Math.min(3, aspect) / 3,
  ];

  return {
    vector,
    dhash,
    edgeVar: Math.round(eVar * 1000) / 1000,
    luminance: Math.round(lumMean * 1000) / 1000,
  };
}

export function standardizeMatrix(rows: number[][]): number[][] {
  if (rows.length === 0) return [];
  const d = rows[0].length;
  const means = new Float64Array(d);
  const stds = new Float64Array(d);

  for (const r of rows) {
    for (let j = 0; j < d; j++) means[j] += r[j];
  }
  for (let j = 0; j < d; j++) means[j] /= rows.length;

  for (const r of rows) {
    for (let j = 0; j < d; j++) {
      const diff = r[j] - means[j];
      stds[j] += diff * diff;
    }
  }
  for (let j = 0; j < d; j++) {
    stds[j] = Math.sqrt(stds[j] / Math.max(1, rows.length - 1));
    if (stds[j] < 1e-8) stds[j] = 1;
  }

  return rows.map((r) => r.map((v, j) => (v - means[j]) / stds[j]));
}

function matVec(mat: number[][], vec: number[]): number[] {
  const n = mat.length;
  const out = new Array<number>(n).fill(0);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < n; j++) s += mat[i][j] * vec[j];
    out[i] = s;
  }
  return out;
}

function dot(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

function normalize(v: number[]): number[] {
  const norm = Math.sqrt(dot(v, v)) || 1;
  return v.map((x) => x / norm);
}

/**
 * Pure TypeScript 2D PCA: covariance matrix + deflated Power Iteration.
 */
export function computePca2D(rawVectors: number[][]): PcaResult {
  const n = rawVectors.length;
  if (n === 0) return { points: [], explainedVariance: [0, 0] };
  const d = rawVectors[0].length;
  if (n === 1 || d === 0) return { points: rawVectors.map(() => [0, 0]), explainedVariance: [1, 0] };

  const X = standardizeMatrix(rawVectors);

  // Covariance matrix (d x d)
  const cov: number[][] = Array.from({ length: d }, () => new Array<number>(d).fill(0));
  const denom = Math.max(1, n - 1);
  for (let k = 0; k < n; k++) {
    const row = X[k];
    for (let i = 0; i < d; i++) {
      const ri = row[i];
      for (let j = i; j < d; j++) {
        cov[i][j] += ri * row[j];
      }
    }
  }
  for (let i = 0; i < d; i++) {
    for (let j = i; j < d; j++) {
      cov[i][j] /= denom;
      cov[j][i] = cov[i][j];
    }
  }

  let totalVar = 0;
  for (let i = 0; i < d; i++) totalVar += cov[i][i];
  if (totalVar < 1e-10) {
    return { points: rawVectors.map(() => [0, 0]), explainedVariance: [0, 0] };
  }

  // Deterministic initial vector
  let v1 = normalize(Array.from({ length: d }, (_, i) => Math.sin(i * 1.7 + 0.5) + 1.2));
  for (let iter = 0; iter < 50; iter++) {
    v1 = normalize(matVec(cov, v1));
  }
  const mv1 = matVec(cov, v1);
  const lambda1 = Math.max(0, dot(v1, mv1));

  // Deflate covariance matrix: C2 = C - lambda1 * v1 * v1^T
  const cov2 = cov.map((row, i) => row.map((val, j) => val - lambda1 * v1[i] * v1[j]));

  let v2 = normalize(Array.from({ length: d }, (_, i) => Math.cos(i * 2.3 + 0.9) + 0.7));
  // Orthogonalize against v1
  const p1 = dot(v2, v1);
  v2 = normalize(v2.map((x, i) => x - p1 * v1[i]));

  for (let iter = 0; iter < 50; iter++) {
    let next = matVec(cov2, v2);
    const proj = dot(next, v1);
    next = next.map((x, i) => x - proj * v1[i]);
    v2 = normalize(next);
  }
  const mv2 = matVec(cov2, v2);
  const lambda2 = Math.max(0, dot(v2, mv2));

  const points: [number, number][] = X.map((row) => [dot(row, v1), dot(row, v2)]);
  return {
    points,
    explainedVariance: [
      Math.round((lambda1 / totalVar) * 1000) / 10,
      Math.round((lambda2 / totalVar) * 1000) / 10,
    ],
  };
}

/**
 * Computes centroid distance + k-NN average distance hybrid outlier score (0..100).
 */
export function computeAnomalyScores(vectors: number[][]): {
  centroidDists: number[];
  knnDists: number[];
  scores: number[];
} {
  const n = vectors.length;
  if (n === 0) return { centroidDists: [], knnDists: [], scores: [] };
  const X = standardizeMatrix(vectors);
  const d = X[0].length;
  const centroid = new Array<number>(d).fill(0);

  const euclid = (a: number[], b: number[]) => {
    let s = 0;
    for (let i = 0; i < d; i++) {
      const diff = a[i] - b[i];
      s += diff * diff;
    }
    return Math.sqrt(s);
  };

  const centroidDists = X.map((row) => euclid(row, centroid));
  const k = Math.max(1, Math.min(5, n - 1));
  const knnDists = X.map((row, i) => {
    const dists: number[] = [];
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      dists.push(euclid(row, X[j]));
    }
    dists.sort((a, b) => a - b);
    let s = 0;
    for (let m = 0; m < k; m++) s += dists[m] ?? 0;
    return s / k;
  });

  const maxC = Math.max(...centroidDists, 1e-6);
  const maxK = Math.max(...knnDists, 1e-6);
  const raw = centroidDists.map((c, i) => 0.45 * (c / maxC) + 0.55 * (knnDists[i] / maxK));
  const minR = Math.min(...raw);
  const maxR = Math.max(...raw);
  const span = Math.max(1e-6, maxR - minR);
  const scores = raw.map((r) => Math.round(((r - minR) / span) * 100));

  return { centroidDists, knnDists, scores };
}

export function findDuplicatePairs(
  items: DatasetItem[],
  imageHammingMax = 10,
  tabularCosineMin = 0.96
): DuplicatePair[] {
  const pairs: DuplicatePair[] = [];
  const cap = Math.min(items.length, 320);

  for (let i = 0; i < cap; i++) {
    const a = items[i];
    for (let j = i + 1; j < cap; j++) {
      const b = items[j];
      if (a.kind === 'image' && b.kind === 'image' && a.dhash && b.dhash) {
        const hd = hammingDistance(a.dhash, b.dhash);
        if (hd <= imageHammingMax) {
          pairs.push({
            aId: a.id,
            bId: b.id,
            aName: a.name,
            bName: b.name,
            metricLabel: `dHash Δ=${hd}`,
            distance: hd,
            similarity: Math.round((1 - hd / 64) * 1000) / 1000,
          });
        }
      } else {
        const sim = cosineSimilarity(a.vector, b.vector);
        if (sim >= tabularCosineMin) {
          pairs.push({
            aId: a.id,
            bId: b.id,
            aName: a.name,
            bName: b.name,
            metricLabel: `cos=${sim.toFixed(3)}`,
            distance: Math.round((1 - sim) * 1000) / 1000,
            similarity: Math.round(sim * 1000) / 1000,
          });
        }
      }
    }
  }
  return pairs.sort((a, b) => b.similarity - a.similarity);
}

/**
 * Ray-casting point-in-polygon test for click-and-drag lasso selection.
 */
export function pointInPolygon(px: number, py: number, poly: { x: number; y: number }[]): boolean {
  if (poly.length < 3) return false;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y;
    const xj = poly[j].x, yj = poly[j].y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function drawSyntheticScene(
  theme: 'sunset' | 'ocean' | 'forest' | 'glitch-a' | 'glitch-b',
  variant: number
): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 120;
  const ctx = c.getContext('2d')!;

  if (theme === 'sunset') {
    const g = ctx.createLinearGradient(0, 0, 0, 120);
    g.addColorStop(0, `rgb(${230 + (variant % 3) * 8}, ${100 + variant * 6}, 60)`);
    g.addColorStop(1, `rgb(90, ${30 + variant * 4}, ${70 + variant * 5})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 160, 120);
    ctx.fillStyle = 'rgba(253, 224, 71, 0.9)';
    ctx.beginPath();
    ctx.arc(80 + (variant - 3) * 9, 52 + (variant % 3) * 4, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2e1065';
    ctx.fillRect(0, 88, 160, 32);
  } else if (theme === 'ocean') {
    const g = ctx.createLinearGradient(0, 0, 160, 120);
    g.addColorStop(0, `rgb(14, ${116 + variant * 7}, ${190 + (variant % 4) * 10})`);
    g.addColorStop(1, `rgb(15, 23, ${82 + variant * 6})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 160, 120);
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.55)';
    ctx.lineWidth = 3;
    for (let y = 58; y < 115; y += 14) {
      ctx.beginPath();
      ctx.moveTo(0, y + Math.sin(variant + y) * 3);
      ctx.quadraticCurveTo(80, y - 6, 160, y + 3);
      ctx.stroke();
    }
  } else if (theme === 'forest') {
    const g = ctx.createLinearGradient(0, 0, 0, 120);
    g.addColorStop(0, `rgb(20, ${83 + variant * 6}, 45)`);
    g.addColorStop(1, `rgb(6, ${50 + variant * 5}, 32)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 160, 120);
    ctx.fillStyle = 'rgba(74, 222, 128, 0.55)';
    for (let t = 0; t < 4; t++) {
      const tx = 20 + t * 38 + (variant % 3) * 3;
      ctx.beginPath();
      ctx.moveTo(tx, 96);
      ctx.lineTo(tx + 18, 28 + (t % 2) * 12);
      ctx.lineTo(tx + 36, 96);
      ctx.closePath();
      ctx.fill();
    }
  } else if (theme === 'glitch-a') {
    // High-contrast checkerboard outlier
    for (let y = 0; y < 120; y += 15) {
      for (let x = 0; x < 160; x += 15) {
        ctx.fillStyle = ((x + y) / 15) % 2 === 0 ? '#000000' : '#ffffff';
        ctx.fillRect(x, y, 15, 15);
      }
    }
    ctx.fillStyle = '#ff00ff';
    ctx.fillRect(45, 30, 70, 60);
  } else {
    // Inverted neon stripe outlier
    ctx.fillStyle = '#050505';
    ctx.fillRect(0, 0, 160, 120);
    for (let i = 0; i < 16; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#39ff14' : '#ff1493';
      ctx.fillRect(i * 10, (i * 17) % 80, 6, 48);
    }
  }
  return c;
}

export async function generateDemoImageDataset(): Promise<
  { name: string; blob: Blob; imageData: ImageData; label: string; width: number; height: number }[]
> {
  const specs: { theme: 'sunset' | 'ocean' | 'forest' | 'glitch-a' | 'glitch-b'; variant: number; name: string; label: string }[] = [];
  for (let i = 1; i <= 7; i++) specs.push({ theme: 'sunset', variant: i, name: `sunset_${i}.png`, label: 'sunset' });
  for (let i = 1; i <= 7; i++) specs.push({ theme: 'ocean', variant: i, name: `ocean_${i}.png`, label: 'ocean' });
  for (let i = 1; i <= 6; i++) specs.push({ theme: 'forest', variant: i, name: `forest_${i}.png`, label: 'forest' });
  // 2 deliberate near-duplicates
  specs.push({ theme: 'sunset', variant: 1, name: `sunset_1_copy.png`, label: 'sunset' });
  specs.push({ theme: 'ocean', variant: 2, name: `ocean_2_dup.png`, label: 'ocean' });
  // 2 deliberate extreme visual outliers
  specs.push({ theme: 'glitch-a', variant: 1, name: `corrupt_checkerboard.png`, label: 'outlier' });
  specs.push({ theme: 'glitch-b', variant: 1, name: `corrupt_neon_noise.png`, label: 'outlier' });

  const results = [];
  for (const s of specs) {
    const c = drawSyntheticScene(s.theme, s.variant);
    const ctx = c.getContext('2d')!;
    const imageData = ctx.getImageData(0, 0, c.width, c.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png')
    );
    results.push({ name: s.name, blob, imageData, label: s.label, width: c.width, height: c.height });
  }
  return results;
}

export function generateDemoTabularRows(): Record<string, string | number>[] {
  const rows: Record<string, string | number>[] = [];
  const clusters = [
    { label: 'enterprise', rev: 120, users: 420, churn: 1.2, nps: 74 },
    { label: 'growth', rev: 38, users: 85, churn: 3.8, nps: 62 },
    { label: 'starter', rev: 6, users: 14, churn: 7.5, nps: 48 },
  ];
  let idx = 1;
  for (const cl of clusters) {
    for (let i = 0; i < 10; i++) {
      const n = Math.sin(idx * 12.9) * 0.14;
      rows.push({
        account: `ACC-${1000 + idx}`,
        segment: cl.label,
        mrr_k: Math.round(cl.rev * (1 + n) * 10) / 10,
        active_users: Math.round(cl.users * (1 + n * 0.8)),
        churn_pct: Math.round(Math.max(0.2, cl.churn * (1 - n * 0.6)) * 10) / 10,
        nps: Math.round(cl.nps + n * 18),
      });
      idx++;
    }
  }
  // Deliberate duplicates
  rows.push({ ...rows[0], account: 'ACC-DUP-1' });
  rows.push({ ...rows[11], account: 'ACC-DUP-2' });
  // Deliberate anomalies
  rows.push({ account: 'ACC-ANOM-1', segment: 'unknown', mrr_k: 490, active_users: 4, churn_pct: 29.4, nps: 12 });
  rows.push({ account: 'ACC-ANOM-2', segment: 'unknown', mrr_k: 2, active_users: 1450, churn_pct: 0.1, nps: 98 });
  return rows;
}
