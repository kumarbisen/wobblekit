import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Download, Globe, Maximize2, Flame, MapPin, Zap } from 'lucide-react';
import {
  ActionButton,
  downloadText,
  DropZone,
  exportCsv,
  formatBytes,
  generateSampleGeoCsv,
  SectionCard,
  SliderField,
  StatCard,
  ToolShell,
  useToast,
} from '../../../core';
import {
  CATEGORY_COLORS,
  generateStressTestDataset,
  heatmapColorLut,
  INDIA_REFERENCE_CITIES,
  latToMercY,
  lngToMercX,
  mercXToLng,
  mercYToLat,
  parseCsvToGeo,
  parseGeoJsonToGeo,
  type GeoDataset,
} from './geoEngine';

type RenderMode = 'points' | 'clusters' | 'heatmap';

interface Viewport {
  centerX: number; // mercator 0..1
  centerY: number;
  spanX: number; // visible mercator width
}

interface HoverInfo {
  x: number;
  y: number;
  title: string;
  subtitle: string;
  metric: string;
  zInfo: string;
  isOutlier: boolean;
}

export default function GeoDataRendererTool() {
  const { toast } = useToast();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef<{ active: boolean; lastX: number; lastY: number }>({
    active: false,
    lastX: 0,
    lastY: 0,
  });

  const [dataset, setDataset] = useState<GeoDataset | null>(null);
  const [sourceName, setSourceName] = useState('');
  const [mode, setMode] = useState<RenderMode>('clusters');
  const [viewport, setViewport] = useState<Viewport>({ centerX: 0.715, centerY: 0.445, spanX: 0.14 });
  const [clusterCellPx, setClusterCellPx] = useState(44);
  const [heatRadius, setHeatRadius] = useState(3);
  const [onlyAnomalies, setOnlyAnomalies] = useState(false);
  const [hiddenCats, setHiddenCats] = useState<Set<string>>(new Set());
  const [metricMinPct, setMetricMinPct] = useState(0);
  const [fps, setFps] = useState(60);
  const [visibleCount, setVisibleCount] = useState(0);
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);

  const fitDataset = useCallback((ds: GeoDataset) => {
    const cx = (ds.bounds.minX + ds.bounds.maxX) / 2;
    const cy = (ds.bounds.minY + ds.bounds.maxY) / 2;
    const sx = Math.max(0.015, ds.bounds.maxX - ds.bounds.minX, (ds.bounds.maxY - ds.bounds.minY) * 1.65);
    setViewport({ centerX: cx, centerY: cy, spanX: Math.min(1, sx) });
    setHiddenCats(new Set());
    setMetricMinPct(0);
    setOnlyAnomalies(false);
  }, []);

  const handleLoadDemo = useCallback(() => {
    const ds = parseCsvToGeo(generateSampleGeoCsv());
    setDataset(ds);
    setSourceName('india-metros-demo.csv');
    fitDataset(ds);
    setMode('points');
    toast(`Loaded ${ds.count} cities from demo CSV`, { kind: 'success' });
  }, [fitDataset, toast]);

  const handleLoadStressTest = useCallback(() => {
    const t0 = performance.now();
    const ds = generateStressTestDataset(25000);
    const ms = Math.round(performance.now() - t0);
    setDataset(ds);
    setSourceName('india-25k-stress-test.typedarray');
    fitDataset(ds);
    setMode('clusters');
    toast(`Generated 25,000 points in ${ms}ms`, {
      description: `Float32Array RAM footprint: ${formatBytes(ds.ramBytes)}`,
      kind: 'success',
    });
  }, [fitDataset, toast]);

  const handleFiles = useCallback(
    async (files: File[]) => {
      const f = files[0];
      if (!f) return;
      try {
        const text = await f.text();
        const ds = f.name.toLowerCase().endsWith('.json') || f.name.toLowerCase().endsWith('.geojson')
          ? parseGeoJsonToGeo(text)
          : parseCsvToGeo(text);
        setDataset(ds);
        setSourceName(f.name);
        fitDataset(ds);
        setMode(ds.count > 2000 ? 'clusters' : 'points');
        toast(`Parsed ${ds.count.toLocaleString()} geo points`, {
          description: `RAM: ${formatBytes(ds.ramBytes)}`,
          kind: 'success',
        });
      } catch (err) {
        toast('Could not parse geo file', {
          description: err instanceof Error ? err.message : 'Invalid CSV/GeoJSON',
          kind: 'error',
        });
      }
    },
    [fitDataset, toast]
  );

  const metricCutoff = useMemo(() => {
    if (!dataset) return -Infinity;
    return dataset.minMetric + ((dataset.maxMetric - dataset.minMetric) * metricMinPct) / 100;
  }, [dataset, metricMinPct]);

  const anomalyCount = useMemo(() => {
    if (!dataset) return 0;
    let c = 0;
    for (let i = 0; i < dataset.count; i++) if (dataset.flags[i] & 3) c++;
    return c;
  }, [dataset]);

  // Helper: project Mercator -> canvas pixels
  const mercToPx = useCallback(
    (mx: number, my: number, w: number, h: number) => {
      const spanY = viewport.spanX * (h / w);
      return {
        x: ((mx - (viewport.centerX - viewport.spanX / 2)) / viewport.spanX) * w,
        y: ((my - (viewport.centerY - spanY / 2)) / spanY) * h,
      };
    },
    [viewport]
  );

  // Main renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !dataset) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const tStart = performance.now();
    const w = canvas.width;
    const h = canvas.height;
    const spanY = viewport.spanX * (h / w);
    const minX = viewport.centerX - viewport.spanX / 2;
    const maxX = viewport.centerX + viewport.spanX / 2;
    const minY = viewport.centerY - spanY / 2;
    const maxY = viewport.centerY + spanY / 2;

    // Dark basemap gradient
    const bg = ctx.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#070b14');
    bg.addColorStop(1, '#0c1322');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Lat/Lng graticule
    const stepDeg = viewport.spanX > 0.35 ? 20 : viewport.spanX > 0.14 ? 10 : viewport.spanX > 0.05 ? 4 : 1;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.09)';
    ctx.lineWidth = 1;
    ctx.font = '10px monospace';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.42)';

    const minLng = Math.floor(mercXToLng(minX) / stepDeg) * stepDeg;
    const maxLng = Math.ceil(mercXToLng(maxX) / stepDeg) * stepDeg;
    for (let lng = minLng; lng <= maxLng; lng += stepDeg) {
      const px = ((lngToMercX(lng) - minX) / viewport.spanX) * w;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
      ctx.fillText(`${lng}°E`, px + 4, h - 8);
    }

    const minLat = Math.max(-80, Math.floor(mercYToLat(maxY) / stepDeg) * stepDeg);
    const maxLat = Math.min(80, Math.ceil(mercYToLat(minY) / stepDeg) * stepDeg);
    for (let lat = minLat; lat <= maxLat; lat += stepDeg) {
      const py = ((latToMercY(lat) - minY) / spanY) * h;
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(w, py);
      ctx.stroke();
      ctx.fillText(`${lat}°N`, 6, py - 4);
    }

    // Filter predicate using fast typed arrays
    const hiddenMask = new Uint8Array(dataset.categories.length);
    dataset.categories.forEach((c, idx) => {
      if (hiddenCats.has(c)) hiddenMask[idx] = 1;
    });

    let vis = 0;

    if (mode === 'points') {
      const invSpanX = w / viewport.spanX;
      const invSpanY = h / spanY;
      for (let i = 0; i < dataset.count; i++) {
        if (hiddenMask[dataset.catIds[i]]) continue;
        if (dataset.metrics[i] < metricCutoff) continue;
        const fl = dataset.flags[i];
        if (onlyAnomalies && !(fl & 3)) continue;

        const mx = dataset.mercX[i];
        const my = dataset.mercY[i];
        if (mx < minX || mx > maxX || my < minY || my > maxY) continue;
        vis++;

        const px = (mx - minX) * invSpanX;
        const py = (my - minY) * invSpanY;
        const isAnom = (fl & 3) !== 0;
        const color = isAnom
          ? '#f43f5e'
          : CATEGORY_COLORS[dataset.catIds[i] % CATEGORY_COLORS.length];

        ctx.fillStyle = color;
        const rad = dataset.count > 2000 ? (isAnom ? 4.5 : 2.1) : (isAnom ? 8 : 5.5);
        ctx.globalAlpha = dataset.count > 2000 ? (isAnom ? 0.95 : 0.62) : 0.9;
        ctx.beginPath();
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fill();

        if (isAnom) {
          ctx.strokeStyle = 'rgba(244, 63, 94, 0.5)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(px, py, rad + 4, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    } else if (mode === 'clusters') {
      const cols = Math.max(4, Math.ceil(w / clusterCellPx));
      const rows = Math.max(4, Math.ceil(h / clusterCellPx));
      const totalCells = cols * rows;
      const counts = new Uint32Array(totalCells);
      const sumX = new Float64Array(totalCells);
      const sumY = new Float64Array(totalCells);
      const anomCnt = new Uint32Array(totalCells);
      const catPick = new Int32Array(totalCells).fill(-1);

      const invSpanX = w / viewport.spanX;
      const invSpanY = h / spanY;

      for (let i = 0; i < dataset.count; i++) {
        if (hiddenMask[dataset.catIds[i]]) continue;
        if (dataset.metrics[i] < metricCutoff) continue;
        const fl = dataset.flags[i];
        if (onlyAnomalies && !(fl & 3)) continue;

        const mx = dataset.mercX[i];
        const my = dataset.mercY[i];
        if (mx < minX || mx > maxX || my < minY || my > maxY) continue;
        vis++;

        const px = (mx - minX) * invSpanX;
        const py = (my - minY) * invSpanY;
        const cx = Math.min(cols - 1, Math.max(0, Math.floor(px / clusterCellPx)));
        const cy = Math.min(rows - 1, Math.max(0, Math.floor(py / clusterCellPx)));
        const cell = cy * cols + cx;
        counts[cell]++;
        sumX[cell] += px;
        sumY[cell] += py;
        if (fl & 3) anomCnt[cell]++;
        if (catPick[cell] === -1) catPick[cell] = dataset.catIds[i];
      }

      let maxCnt = 1;
      for (let i = 0; i < totalCells; i++) if (counts[i] > maxCnt) maxCnt = counts[i];

      for (let i = 0; i < totalCells; i++) {
        const cnt = counts[i];
        if (cnt === 0) continue;
        const px = sumX[i] / cnt;
        const py = sumY[i] / cnt;
        const r = Math.min(clusterCellPx * 0.62, 6 + Math.sqrt(cnt / maxCnt) * (clusterCellPx * 0.55));
        const hasAnom = anomCnt[i] > 0;
        const baseColor =
          hasAnom && onlyAnomalies
            ? '#f43f5e'
            : CATEGORY_COLORS[Math.max(0, catPick[i]) % CATEGORY_COLORS.length];

        ctx.beginPath();
        ctx.arc(px, py, r + 4, 0, Math.PI * 2);
        ctx.fillStyle = hasAnom ? 'rgba(244, 63, 94, 0.22)' : 'rgba(56, 189, 248, 0.14)';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fillStyle = baseColor;
        ctx.globalAlpha = 0.85;
        ctx.fill();
        ctx.globalAlpha = 1;

        if (cnt >= 2) {
          ctx.fillStyle = '#090d16';
          ctx.font = 'bold 11px Inter, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(cnt >= 1000 ? `${(cnt / 1000).toFixed(1)}k` : String(cnt), px, py);
        }
      }
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
    } else {
      // Density Heatmap using offscreen grid splat + LUT
      const gw = 160;
      const gh = Math.round(gw * (h / w));
      const field = new Float32Array(gw * gh);

      for (let i = 0; i < dataset.count; i++) {
        if (hiddenMask[dataset.catIds[i]]) continue;
        if (dataset.metrics[i] < metricCutoff) continue;
        const fl = dataset.flags[i];
        if (onlyAnomalies && !(fl & 3)) continue;

        const mx = dataset.mercX[i];
        const my = dataset.mercY[i];
        if (mx < minX || mx > maxX || my < minY || my > maxY) continue;
        vis++;

        const gx = Math.floor(((mx - minX) / viewport.spanX) * gw);
        const gy = Math.floor(((my - minY) / spanY) * gh);
        const weight = 1 + Math.max(0, dataset.metricZ[i]) * 0.4;
        for (let dy = -heatRadius; dy <= heatRadius; dy++) {
          const ny = gy + dy;
          if (ny < 0 || ny >= gh) continue;
          for (let dx = -heatRadius; dx <= heatRadius; dx++) {
            const nx = gx + dx;
            if (nx < 0 || nx >= gw) continue;
            const d2 = dx * dx + dy * dy;
            if (d2 > heatRadius * heatRadius) continue;
            field[ny * gw + nx] += weight * Math.exp(-d2 / (heatRadius * heatRadius * 0.45));
          }
        }
      }

      let maxF = 1e-6;
      for (let i = 0; i < field.length; i++) if (field[i] > maxF) maxF = field[i];

      const off = document.createElement('canvas');
      off.width = gw;
      off.height = gh;
      const octx = off.getContext('2d')!;
      const img = octx.createImageData(gw, gh);
      for (let i = 0; i < field.length; i++) {
        const norm = Math.pow(field[i] / maxF, 0.52);
        const [r, g, b, a] = heatmapColorLut(norm);
        const p = i * 4;
        img.data[p] = r;
        img.data[p + 1] = g;
        img.data[p + 2] = b;
        img.data[p + 3] = a;
      }
      octx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(off, 0, 0, w, h);
    }

    // Subtle city reference labels
    ctx.font = '10px Inter, system-ui, sans-serif';
    for (const city of INDIA_REFERENCE_CITIES) {
      const mx = lngToMercX(city.lng);
      const my = latToMercY(city.lat);
      if (mx < minX || mx > maxX || my < minY || my > maxY) continue;
      const pt = mercToPx(mx, my, w, h);
      ctx.fillStyle = 'rgba(255,255,255,0.6)';
      ctx.fillRect(pt.x - 1, pt.y - 1, 2, 2);
      ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
      ctx.fillText(city.name, pt.x + 5, pt.y + 3);
    }

    const elapsed = Math.max(0.5, performance.now() - tStart);
    setFps(Math.min(120, Math.round(1000 / Math.max(elapsed, 16.6))));
    setVisibleCount(vis);
  }, [clusterCellPx, dataset, heatRadius, hiddenCats, mercToPx, metricCutoff, mode, onlyAnomalies, viewport]);

  // Pan & Zoom handlers
  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    draggingRef.current = { active: true, lastX: e.clientX, lastY: e.clientY };
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !dataset) return;
    const rect = canvas.getBoundingClientRect();

    if (draggingRef.current.active) {
      const dx = (e.clientX - draggingRef.current.lastX) / rect.width;
      const dy = (e.clientY - draggingRef.current.lastY) / rect.height;
      draggingRef.current.lastX = e.clientX;
      draggingRef.current.lastY = e.clientY;
      setViewport((v) => ({
        ...v,
        centerX: Math.max(0, Math.min(1, v.centerX - dx * v.spanX)),
        centerY: Math.max(0, Math.min(1, v.centerY - dy * v.spanX * (canvas.height / canvas.width))),
      }));
      setHoverInfo(null);
      return;
    }

    // Hover inspector (sample stride if huge)
    const mxPx = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const myPx = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const spanY = viewport.spanX * (canvas.height / canvas.width);
    const minX = viewport.centerX - viewport.spanX / 2;
    const minY = viewport.centerY - spanY / 2;

    let bestIdx = -1;
    let bestD = 16;
    const stride = dataset.count > 8000 ? 3 : 1;
    for (let i = 0; i < dataset.count; i += stride) {
      if (hiddenCats.has(dataset.categories[dataset.catIds[i]])) continue;
      if (dataset.metrics[i] < metricCutoff) continue;
      if (onlyAnomalies && !(dataset.flags[i] & 3)) continue;
      const px = ((dataset.mercX[i] - minX) / viewport.spanX) * canvas.width;
      const py = ((dataset.mercY[i] - minY) / spanY) * canvas.height;
      const d = Math.hypot(px - mxPx, py - myPx);
      if (d < bestD) { bestD = d; bestIdx = i; }
    }

    if (bestIdx >= 0) {
      const fl = dataset.flags[bestIdx];
      setHoverInfo({
        x: mxPx / canvas.width,
        y: myPx / canvas.height,
        title: dataset.labels[bestIdx] || `Point #${bestIdx + 1}`,
        subtitle: `${dataset.categories[dataset.catIds[bestIdx]]} · ${dataset.lats[bestIdx].toFixed(4)}, ${dataset.lngs[bestIdx].toFixed(4)}`,
        metric: `${dataset.metricName}: ${dataset.metrics[bestIdx].toLocaleString()}`,
        zInfo: `metric z=${dataset.metricZ[bestIdx].toFixed(2)} · spatial iso=${dataset.spatialZ[bestIdx].toFixed(2)}`,
        isOutlier: (fl & 3) !== 0,
      });
    } else {
      setHoverInfo(null);
    }
  };

  const handleMouseUp = () => {
    draggingRef.current.active = false;
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY > 0 ? 1.2 : 0.82;
    setViewport((v) => ({
      ...v,
      spanX: Math.max(0.008, Math.min(1, v.spanX * factor)),
    }));
  };

  const toggleCategory = (cat: string) => {
    setHiddenCats((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const collectFilteredIndices = (anomaliesOnly = false): number[] => {
    if (!dataset) return [];
    const spanY = viewport.spanX * (540 / 960);
    const minX = viewport.centerX - viewport.spanX / 2;
    const maxX = viewport.centerX + viewport.spanX / 2;
    const minY = viewport.centerY - spanY / 2;
    const maxY = viewport.centerY + spanY / 2;
    const out: number[] = [];
    for (let i = 0; i < dataset.count; i++) {
      if (hiddenCats.has(dataset.categories[dataset.catIds[i]])) continue;
      if (dataset.metrics[i] < metricCutoff) continue;
      const fl = dataset.flags[i];
      if ((onlyAnomalies || anomaliesOnly) && !(fl & 3)) continue;
      const mx = dataset.mercX[i];
      const my = dataset.mercY[i];
      if (mx < minX || mx > maxX || my < minY || my > maxY) continue;
      out.push(i);
    }
    return out;
  };

  const handleExportCsv = (anomaliesOnly: boolean) => {
    if (!dataset) return;
    const idxs = collectFilteredIndices(anomaliesOnly);
    const rows = idxs.slice(0, 25000).map((i) => ({
      label: dataset.labels[i] || `pt_${i}`,
      category: dataset.categories[dataset.catIds[i]],
      lat: dataset.lats[i].toFixed(5),
      lng: dataset.lngs[i].toFixed(5),
      [dataset.metricName]: dataset.metrics[i],
      metric_z: dataset.metricZ[i].toFixed(2),
      spatial_isolation: dataset.spatialZ[i].toFixed(2),
      anomaly: (dataset.flags[i] & 3) !== 0,
    }));
    exportCsv(rows, anomaliesOnly ? 'geo-anomalies.csv' : 'geo-filtered.csv');
    toast(`Exported ${rows.length.toLocaleString()} row(s)`, { kind: 'success' });
  };

  const handleExportGeoJson = () => {
    if (!dataset) return;
    const idxs = collectFilteredIndices(false).slice(0, 10000);
    const geojson = {
      type: 'FeatureCollection',
      features: idxs.map((i) => ({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [Number(dataset.lngs[i].toFixed(5)), Number(dataset.lats[i].toFixed(5))],
        },
        properties: {
          label: dataset.labels[i] || `pt_${i}`,
          category: dataset.categories[dataset.catIds[i]],
          [dataset.metricName]: dataset.metrics[i],
          metric_z: Number(dataset.metricZ[i].toFixed(2)),
          anomaly: (dataset.flags[i] & 3) !== 0,
        },
      })),
    };
    downloadText(JSON.stringify(geojson), 'geo-filtered.geojson', 'application/geo+json');
    toast(`Exported ${idxs.length.toLocaleString()} GeoJSON features`, { kind: 'success' });
  };

  return (
    <ToolShell
      title="Client-Side Geo-Data Renderer & Smart Clustering"
      description="Zero-backend Web Mercator renderer powered by Float32Array typed arrays. Stream 25,000+ coordinates at 60fps with Points, Grid-Cluster Bubbles, Density Heatmap, hotspot/outlier detection & GeoJSON/CSV exports."
      badge="Pro #29"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        <ActionButton
          variant="primary"
          size="sm"
          onClick={handleLoadStressTest}
          icon={<Zap className="h-3.5 w-3.5" />}
        >
          25,000-Pt Stress Test
        </ActionButton>
      }
    >
      {!dataset ? (
        <DropZone
          accept=".csv,.geojson,.json"
          onFiles={handleFiles}
          title="Drop a CSV (lat/lng columns) or GeoJSON Point FeatureCollection"
          subtitle="Or click Load Demo Sample / 25,000-Pt Stress Test above"
        />
      ) : (
        <div className="space-y-5">
          {/* Stats */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard
              label="Loaded Points"
              value={dataset.count.toLocaleString()}
              hint={`${visibleCount.toLocaleString()} in viewport`}
              icon={<MapPin className="h-4 w-4" />}
            />
            <StatCard
              label="Typed-Array RAM"
              value={formatBytes(dataset.ramBytes)}
              hint={sourceName}
              icon={<Activity className="h-4 w-4" />}
            />
            <StatCard
              label="Detected Anomalies"
              value={anomalyCount.toLocaleString()}
              hint="Metric z ≥ 2.1 or spatial outlier"
              icon={<Flame className="h-4 w-4" />}
            />
            <StatCard
              label="Render Speed"
              value={`${fps} FPS`}
              hint={`Mode: ${mode}`}
              icon={<Globe className="h-4 w-4" />}
            />
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-4">
            {/* Map Canvas */}
            <SectionCard
              className="lg:col-span-3 !p-3"
              title="Web Mercator Canvas"
              subtitle="Drag to pan · Scroll to zoom · Hover to inspect"
              actions={
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['points', 'clusters', 'heatmap'] as RenderMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setMode(m)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium capitalize cursor-pointer ${
                        mode === m
                          ? 'border-indigo-400 bg-indigo-600 text-white'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    onClick={() => fitDataset(dataset)}
                    icon={<Maximize2 className="h-3.5 w-3.5" />}
                  >
                    Fit
                  </ActionButton>
                </div>
              }
            >
              <div className="relative overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[#070b14]">
                <canvas
                  ref={canvasRef}
                  width={960}
                  height={540}
                  onMouseDown={handleMouseDown}
                  onMouseMove={handleMouseMove}
                  onMouseUp={handleMouseUp}
                  onMouseLeave={() => { handleMouseUp(); setHoverInfo(null); }}
                  onWheel={handleWheel}
                  className="block w-full cursor-grab active:cursor-grabbing"
                />
                {hoverInfo && (
                  <div
                    className={`pointer-events-none absolute z-20 w-56 rounded-lg border p-2.5 text-xs shadow-xl backdrop-blur ${
                      hoverInfo.isOutlier
                        ? 'border-rose-500/60 bg-slate-950/95'
                        : 'border-[var(--border-strong)] bg-slate-950/92'
                    }`}
                    style={{
                      left: `${Math.min(72, Math.max(2, hoverInfo.x * 100 + 2))}%`,
                      top: `${Math.min(74, Math.max(2, hoverInfo.y * 100 - 4))}%`,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">{hoverInfo.title}</span>
                      {hoverInfo.isOutlier && (
                        <span className="rounded bg-rose-500/25 px-1.5 py-0.5 text-[9px] font-bold text-rose-300">
                          ANOMALY
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-300">{hoverInfo.subtitle}</div>
                    <div className="mt-1 font-mono text-[11px] text-sky-300">{hoverInfo.metric}</div>
                    <div className="font-mono text-[10px] text-slate-400">{hoverInfo.zInfo}</div>
                  </div>
                )}
              </div>
            </SectionCard>

            {/* Controls */}
            <SectionCard title="Filters & Exports">
              <div className="space-y-4">
                {mode === 'clusters' && (
                  <SliderField
                    label="Cluster Grid Size"
                    value={clusterCellPx}
                    min={20}
                    max={80}
                    step={4}
                    unit="px"
                    onChange={setClusterCellPx}
                  />
                )}
                {mode === 'heatmap' && (
                  <SliderField
                    label="Heat Kernel Radius"
                    value={heatRadius}
                    min={1}
                    max={7}
                    step={1}
                    onChange={setHeatRadius}
                  />
                )}
                <SliderField
                  label={`Min ${dataset.metricName}`}
                  value={metricMinPct}
                  min={0}
                  max={95}
                  step={5}
                  unit="%"
                  onChange={setMetricMinPct}
                />
                <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyAnomalies}
                    onChange={(e) => setOnlyAnomalies(e.target.checked)}
                  />
                  Show anomalies / outliers only
                </label>

                <div>
                  <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Categories
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {dataset.categories.slice(0, 12).map((cat, idx) => {
                      const active = !hiddenCats.has(cat);
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => toggleCategory(cat)}
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium cursor-pointer ${
                            active
                              ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                              : 'border-[var(--border-subtle)] opacity-40 text-[var(--text-muted)]'
                          }`}
                        >
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: CATEGORY_COLORS[idx % CATEGORY_COLORS.length] }}
                          />
                          {cat}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                  <ActionButton variant="secondary" size="sm" className="w-full" onClick={() => handleExportCsv(false)} icon={<Download className="h-3.5 w-3.5" />}>
                    Export Viewport CSV
                  </ActionButton>
                  <ActionButton variant="secondary" size="sm" className="w-full" onClick={() => handleExportCsv(true)} icon={<Flame className="h-3.5 w-3.5" />}>
                    Export Anomalies CSV
                  </ActionButton>
                  <ActionButton variant="primary" size="sm" className="w-full" onClick={handleExportGeoJson} icon={<Download className="h-3.5 w-3.5" />}>
                    Export GeoJSON
                  </ActionButton>
                  <DropZone
                    accept=".csv,.geojson,.json"
                    onFiles={handleFiles}
                    compact
                    title="Load CSV/GeoJSON"
                    subtitle=""
                    className="!py-2 !rounded-lg"
                  />
                </div>
              </div>
            </SectionCard>
          </div>
        </div>
      )}
    </ToolShell>
  );
}
