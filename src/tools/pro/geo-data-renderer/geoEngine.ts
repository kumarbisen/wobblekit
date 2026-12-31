export interface GeoDataset {
  count: number;
  lats: Float32Array;
  lngs: Float32Array;
  mercX: Float32Array; // 0..1
  mercY: Float32Array; // 0..1
  metrics: Float32Array;
  metricZ: Float32Array;
  spatialZ: Float32Array;
  catIds: Uint16Array;
  categories: string[];
  labels: string[]; // capped to avoid bloating RAM on 25k+ rows
  flags: Uint8Array; // bit 1 = metric anomaly, bit 2 = geo outlier, bit 4 = hotspot
  metricName: string;
  minMetric: number;
  maxMetric: number;
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  ramBytes: number;
}

export function lngToMercX(lng: number): number {
  return (lng + 180) / 360;
}

export function latToMercY(lat: number): number {
  const clamped = Math.max(-85, Math.min(85, lat));
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

export function mercXToLng(mx: number): number {
  return mx * 360 - 180;
}

export function mercYToLat(my: number): number {
  const n = Math.PI - 2 * Math.PI * my;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

export interface RawGeoRow {
  lat: number;
  lng: number;
  metric: number;
  category: string;
  label: string;
}

export function buildGeoDataset(rows: RawGeoRow[], metricName = 'value'): GeoDataset {
  const n = rows.length;
  const lats = new Float32Array(n);
  const lngs = new Float32Array(n);
  const mercX = new Float32Array(n);
  const mercY = new Float32Array(n);
  const metrics = new Float32Array(n);
  const metricZ = new Float32Array(n);
  const spatialZ = new Float32Array(n);
  const catIds = new Uint16Array(n);
  const flags = new Uint8Array(n);

  const catMap = new Map<string, number>();
  const categories: string[] = [];
  const labels: string[] = [];

  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let minMetric = Infinity, maxMetric = -Infinity;
  let mSum = 0;

  for (let i = 0; i < n; i++) {
    const r = rows[i];
    lats[i] = r.lat;
    lngs[i] = r.lng;
    const mx = lngToMercX(r.lng);
    const my = latToMercY(r.lat);
    mercX[i] = mx;
    mercY[i] = my;
    metrics[i] = r.metric;
    mSum += r.metric;

    if (mx < minX) minX = mx;
    if (mx > maxX) maxX = mx;
    if (my < minY) minY = my;
    if (my > maxY) maxY = my;
    if (r.metric < minMetric) minMetric = r.metric;
    if (r.metric > maxMetric) maxMetric = r.metric;

    let cid = catMap.get(r.category);
    if (cid === undefined) {
      cid = categories.length;
      catMap.set(r.category, cid);
      categories.push(r.category);
    }
    catIds[i] = cid;
    if (n <= 5000) labels.push(r.label);
  }

  // Metric z-score & hotspot/anomaly flags
  const mMean = n > 0 ? mSum / n : 0;
  let mVar = 0;
  for (let i = 0; i < n; i++) {
    const d = metrics[i] - mMean;
    mVar += d * d;
  }
  const mStd = Math.sqrt(mVar / Math.max(1, n - 1)) || 1;
  for (let i = 0; i < n; i++) {
    const z = (metrics[i] - mMean) / mStd;
    metricZ[i] = z;
    if (Math.abs(z) >= 2.1) flags[i] |= 1; // metric anomaly
    if (z >= 1.5) flags[i] |= 4; // hotspot
  }

  // Fast spatial isolation score using grid density binning (O(n))
  const spanX = Math.max(0.002, maxX - minX);
  const spanY = Math.max(0.002, maxY - minY);
  const grid = 48;
  const density = new Uint32Array(grid * grid);
  const cellOf = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    const gx = Math.min(grid - 1, Math.max(0, Math.floor(((mercX[i] - minX) / spanX) * grid)));
    const gy = Math.min(grid - 1, Math.max(0, Math.floor(((mercY[i] - minY) / spanY) * grid)));
    const idx = gy * grid + gx;
    density[idx]++;
    cellOf[i] = idx;
  }

  // Neighborhood count (3x3) for each point
  const localCount = new Float32Array(n);
  let lcSum = 0;
  for (let i = 0; i < n; i++) {
    const idx = cellOf[i];
    const gx = idx % grid;
    const gy = Math.floor(idx / grid);
    let nb = 0;
    for (let dy = -1; dy <= 1; dy++) {
      const ny = gy + dy;
      if (ny < 0 || ny >= grid) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const nx = gx + dx;
        if (nx < 0 || nx >= grid) continue;
        nb += density[ny * grid + nx];
      }
    }
    localCount[i] = nb;
    lcSum += nb;
  }
  const lcMean = n > 0 ? lcSum / n : 1;
  let lcVar = 0;
  for (let i = 0; i < n; i++) {
    const d = localCount[i] - lcMean;
    lcVar += d * d;
  }
  const lcStd = Math.sqrt(lcVar / Math.max(1, n - 1)) || 1;
  for (let i = 0; i < n; i++) {
    // Low local count relative to average → geographic outlier
    const iso = (lcMean - localCount[i]) / lcStd;
    spatialZ[i] = Math.round(iso * 100) / 100;
    if (n >= 10 && localCount[i] <= Math.max(1, Math.floor(n * 0.0025))) {
      flags[i] |= 2;
    }
  }

  const ramBytes =
    lats.byteLength +
    lngs.byteLength +
    mercX.byteLength +
    mercY.byteLength +
    metrics.byteLength +
    metricZ.byteLength +
    spatialZ.byteLength +
    catIds.byteLength +
    flags.byteLength;

  if (!Number.isFinite(minX)) {
    minX = 0.68; maxX = 0.78; minY = 0.4; maxY = 0.5;
  }
  const padX = Math.max(0.004, (maxX - minX) * 0.08);
  const padY = Math.max(0.004, (maxY - minY) * 0.08);

  return {
    count: n,
    lats,
    lngs,
    mercX,
    mercY,
    metrics,
    metricZ,
    spatialZ,
    catIds,
    categories,
    labels,
    flags,
    metricName,
    minMetric: Number.isFinite(minMetric) ? minMetric : 0,
    maxMetric: Number.isFinite(maxMetric) ? maxMetric : 100,
    bounds: { minX: minX - padX, maxX: maxX + padX, minY: minY - padY, maxY: maxY + padY },
    ramBytes,
  };
}

export function parseCsvToGeo(csvText: string): GeoDataset {
  const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) throw new Error('CSV needs header + at least 1 row');

  const splitLine = (line: string) => {
    const out: string[] = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') inQ = !inQ;
      else if (ch === ',' && !inQ) {
        out.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitLine(lines[0]).map((h) => h.replace(/^"|"$/g, '').trim());
  const latIdx = headers.findIndex((h) => /^(lat|latitude|y)$/i.test(h));
  const lngIdx = headers.findIndex((h) => /^(lng|lon|long|longitude|x)$/i.test(h));
  if (latIdx === -1 || lngIdx === -1) {
    throw new Error('Could not find lat/lng columns in CSV');
  }

  const sampleCells = splitLine(lines[1]);
  const metricIdx = headers.findIndex(
    (_h, i) => i !== latIdx && i !== lngIdx && Number.isFinite(Number(sampleCells[i]))
  );
  const catIdx = headers.findIndex(
    (h, i) => i !== latIdx && i !== lngIdx && i !== metricIdx && /state|cat|type|group|region|zone/i.test(h)
  );
  const labelIdx = headers.findIndex(
    (h, i) => i !== latIdx && i !== lngIdx && /city|name|id|title|place/i.test(h)
  );

  const rows: RawGeoRow[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = splitLine(lines[i]);
    const lat = parseFloat(cells[latIdx]);
    const lng = parseFloat(cells[lngIdx]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const metric = metricIdx >= 0 ? parseFloat(cells[metricIdx]) : 1;
    rows.push({
      lat,
      lng,
      metric: Number.isFinite(metric) ? metric : 0,
      category: catIdx >= 0 && cells[catIdx] ? cells[catIdx] : 'Default',
      label: labelIdx >= 0 && cells[labelIdx] ? cells[labelIdx] : `Pt ${i}`,
    });
  }
  return buildGeoDataset(rows, metricIdx >= 0 ? headers[metricIdx] : 'count');
}

export function parseGeoJsonToGeo(jsonText: string): GeoDataset {
  const obj = JSON.parse(jsonText) as {
    type?: string;
    features?: { geometry?: { type?: string; coordinates?: number[] }; properties?: Record<string, unknown> }[];
  };
  const features = obj.features ?? [];
  const rows: RawGeoRow[] = [];
  let metricName = 'value';
  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    if (!f.geometry || f.geometry.type !== 'Point' || !Array.isArray(f.geometry.coordinates)) continue;
    const [lng, lat] = f.geometry.coordinates;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const props = f.properties ?? {};
    let metric = 1;
    for (const [k, v] of Object.entries(props)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        metric = v;
        if (i === 0) metricName = k;
        break;
      }
    }
    const category = String(props.category ?? props.state ?? props.type ?? 'Point');
    const label = String(props.name ?? props.city ?? props.id ?? `Pt ${i + 1}`);
    rows.push({ lat, lng, metric, category, label });
  }
  return buildGeoDataset(rows, metricName);
}

/**
 * Generates a realistic 25,000-point synthetic dataset across major Indian metros
 * with deliberate category distributions, hotspots, and remote geographic outliers.
 */
export function generateStressTestDataset(total = 25000): GeoDataset {
  const hubs = [
    { name: 'Bengaluru', cat: 'South', lat: 12.9716, lng: 77.5946, weight: 0.22, spread: 0.85, baseMetric: 180 },
    { name: 'Mumbai', cat: 'West', lat: 19.076, lng: 72.8777, weight: 0.2, spread: 0.72, baseMetric: 220 },
    { name: 'Delhi NCR', cat: 'North', lat: 28.6139, lng: 77.209, weight: 0.18, spread: 0.95, baseMetric: 195 },
    { name: 'Hyderabad', cat: 'South', lat: 17.385, lng: 78.4867, weight: 0.12, spread: 0.7, baseMetric: 145 },
    { name: 'Chennai', cat: 'South', lat: 13.0827, lng: 80.2707, weight: 0.09, spread: 0.65, baseMetric: 130 },
    { name: 'Pune', cat: 'West', lat: 18.5204, lng: 73.8567, weight: 0.07, spread: 0.55, baseMetric: 125 },
    { name: 'Kolkata', cat: 'East', lat: 22.5726, lng: 88.3639, weight: 0.06, spread: 0.6, baseMetric: 115 },
    { name: 'Ahmedabad', cat: 'West', lat: 23.0225, lng: 72.5714, weight: 0.04, spread: 0.55, baseMetric: 105 },
  ];

  // Fast Box-Muller PRNG
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const gauss = () => {
    const u = Math.max(1e-6, rand());
    const v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };

  const rows: RawGeoRow[] = new Array(total);
  const anomaliesCount = 35;

  for (let i = 0; i < total; i++) {
    if (i >= total - anomaliesCount) {
      // Deliberate remote outliers / anomalies
      rows[i] = {
        lat: 6.5 + rand() * 29,
        lng: 66.5 + rand() * 29,
        metric: 650 + rand() * 450,
        category: 'Outlier',
        label: `Anomaly-${i}`,
      };
      continue;
    }

    let pick = rand();
    let hub = hubs[0];
    for (const h of hubs) {
      pick -= h.weight;
      if (pick <= 0) { hub = h; break; }
    }
    const r = gauss() * hub.spread * 0.52;
    const c = gauss() * hub.spread * 0.52;
    const isHotspot = Math.hypot(r, c) < 0.14;
    const metric = Math.max(10, Math.round(hub.baseMetric * (isHotspot ? 2.4 : 1) + gauss() * 45));
    rows[i] = {
      lat: hub.lat + r,
      lng: hub.lng + c,
      metric,
      category: hub.cat,
      label: hub.name,
    };
  }

  return buildGeoDataset(rows, 'orders_per_hr');
}

export const INDIA_REFERENCE_CITIES: { name: string; lat: number; lng: number }[] = [
  { name: 'Delhi', lat: 28.61, lng: 77.21 },
  { name: 'Mumbai', lat: 19.08, lng: 72.88 },
  { name: 'Bengaluru', lat: 12.97, lng: 77.59 },
  { name: 'Hyderabad', lat: 17.39, lng: 78.49 },
  { name: 'Chennai', lat: 13.08, lng: 80.27 },
  { name: 'Kolkata', lat: 22.57, lng: 88.36 },
  { name: 'Ahmedabad', lat: 23.02, lng: 72.57 },
  { name: 'Jaipur', lat: 26.91, lng: 75.79 },
  { name: 'Kochi', lat: 9.93, lng: 76.27 },
];

export const CATEGORY_COLORS = ['#38bdf8', '#a855f7', '#10b981', '#f59e0b', '#f43f5e', '#2dd4bf', '#818cf8', '#fb923c'];

export function heatmapColorLut(t: number): [number, number, number, number] {
  const c = Math.max(0, Math.min(1, t));
  if (c < 0.02) return [0, 0, 0, 0];
  if (c < 0.25) {
    const k = c / 0.25;
    return [25, Math.round(60 + k * 110), Math.round(160 + k * 90), Math.round(60 + k * 110)];
  }
  if (c < 0.55) {
    const k = (c - 0.25) / 0.3;
    return [Math.round(25 + k * 215), Math.round(170 + k * 60), Math.round(250 - k * 190), Math.round(170 + k * 55)];
  }
  if (c < 0.8) {
    const k = (c - 0.55) / 0.25;
    return [250, Math.round(230 - k * 120), Math.round(60 - k * 45), 235];
  }
  const k = (c - 0.8) / 0.2;
  return [255, Math.round(110 + k * 135), Math.round(15 + k * 185), 250];
}
