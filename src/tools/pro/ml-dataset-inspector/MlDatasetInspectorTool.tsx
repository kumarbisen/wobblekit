import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Lasso,
  MousePointer2,
  Tag,
  Trash2,
} from 'lucide-react';
import {
  ActionButton,
  createZip,
  DataTable,
  DisposableRegistry,
  downloadBlob,
  downloadText,
  DropZone,
  exportCsv,
  fileToImageData,
  parseTabularFile,
  SectionCard,
  SliderField,
  StatCard,
  Tabs,
  ToolShell,
  useToast,
} from '../../../core';
import {
  computeAnomalyScores,
  computePca2D,
  extractImageFeatures,
  findDuplicatePairs,
  generateDemoImageDataset,
  generateDemoTabularRows,
  pointInPolygon,
  type DatasetItem,
  type ItemStatus,
} from './pcaEngine';

type ViewTab = 'scatter' | 'duplicates' | 'outliers' | 'table';
type ColorMode = 'status' | 'anomaly' | 'label';

const LABEL_COLORS = ['#6366f1', '#14b8a6', '#f59e0b', '#ec4899', '#38bdf8', '#a855f7', '#22c55e'];

function anomalyColor(score: number): string {
  if (score >= 75) return '#f43f5e';
  if (score >= 50) return '#f59e0b';
  if (score >= 25) return '#38bdf8';
  return '#10b981';
}

export default function MlDatasetInspectorTool() {
  const { toast } = useToast();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const registryRef = useRef<DisposableRegistry>(new DisposableRegistry());

  const [items, setItems] = useState<DatasetItem[]>([]);
  const [explainedVar, setExplainedVar] = useState<[number, number]>([0, 0]);
  const [datasetKind, setDatasetKind] = useState<'image' | 'tabular'>('image');
  const [tab, setTab] = useState<ViewTab>('scatter');

  const [anomalyThresh, setAnomalyThresh] = useState(65);
  const [hammingThresh, setHammingThresh] = useState(10);
  const [cosineThresh, setCosineThresh] = useState(0.98);
  const [colorMode, setColorMode] = useState<ColorMode>('label');
  const [showDupLines, setShowDupLines] = useState(true);
  const [toolMode, setToolMode] = useState<'lasso' | 'inspect'>('lasso');

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [lassoPoly, setLassoPoly] = useState<{ x: number; y: number }[]>([]);
  const [isLassoing, setIsLassoing] = useState(false);
  const [hoveredItem, setHoveredItem] = useState<{ item: DatasetItem; x: number; y: number } | null>(null);
  const [bulkLabel, setBulkLabel] = useState('clean');

  useEffect(() => {
    const reg = registryRef.current;
    return () => reg.disposeAll();
  }, []);

  const finalizeDataset = useCallback((rawItems: Omit<DatasetItem, 'pcaX' | 'pcaY' | 'centroidDist' | 'knnDist' | 'anomalyScore'>[], kind: 'image' | 'tabular') => {
    const vectors = rawItems.map((i) => i.vector);
    const pca = computePca2D(vectors);
    const anom = computeAnomalyScores(vectors);

    const enriched: DatasetItem[] = rawItems.map((item, idx) => ({
      ...item,
      pcaX: pca.points[idx]?.[0] ?? 0,
      pcaY: pca.points[idx]?.[1] ?? 0,
      centroidDist: Math.round((anom.centroidDists[idx] ?? 0) * 100) / 100,
      knnDist: Math.round((anom.knnDists[idx] ?? 0) * 100) / 100,
      anomalyScore: anom.scores[idx] ?? 0,
    }));

    setDatasetKind(kind);
    setExplainedVar(pca.explainedVariance);
    setItems(enriched);
    setSelectedIds(new Set());
    setHoveredItem(null);
  }, []);

  const handleLoadDemoImages = useCallback(async () => {
    registryRef.current.disposeAll();
    const demo = await generateDemoImageDataset();
    const raw = demo.map((d, idx) => {
      const feat = extractImageFeatures(d.imageData, d.name);
      const url = registryRef.current.createObjectURL(d.blob);
      return {
        id: `img-${idx}`,
        name: d.name,
        kind: 'image' as const,
        vector: feat.vector,
        dhash: feat.dhash,
        thumbnailUrl: url,
        blob: d.blob,
        status: 'unreviewed' as ItemStatus,
        label: d.label,
        width: d.width,
        height: d.height,
        edgeVar: feat.edgeVar,
        luminance: feat.luminance,
      };
    });
    finalizeDataset(raw, 'image');
    toast('Loaded 24 demo images', {
      description: 'Includes 2 deliberate near-duplicates & 2 visual outliers.',
      kind: 'success',
    });
  }, [finalizeDataset, toast]);

  const handleLoadDemoCsv = useCallback(() => {
    registryRef.current.disposeAll();
    const rows = generateDemoTabularRows();
    const numCols = ['mrr_k', 'active_users', 'churn_pct', 'nps'];
    const raw = rows.map((row, idx) => ({
      id: `row-${idx}`,
      name: String(row.account),
      kind: 'tabular' as const,
      vector: numCols.map((c) => Number(row[c]) || 0),
      rawRow: row,
      status: 'unreviewed' as ItemStatus,
      label: String(row.segment),
    }));
    finalizeDataset(raw, 'tabular');
    toast('Loaded 34-row SaaS demo dataset', {
      description: 'Includes 2 duplicates & 2 statistical anomalies.',
      kind: 'success',
    });
  }, [finalizeDataset, toast]);

  const handleFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      const first = files[0];
      const ext = first.name.split('.').pop()?.toLowerCase() ?? '';

      if (ext === 'csv' || ext === 'json' || ext === 'xlsx' || ext === 'tsv') {
        try {
          registryRef.current.disposeAll();
          let rows: Record<string, string | number>[] = [];
          if (ext === 'json') {
            const parsed = JSON.parse(await first.text()) as unknown;
            if (!Array.isArray(parsed)) throw new Error('JSON must be an array of objects');
            rows = parsed as Record<string, string | number>[];
          } else {
            const parsed = await parseTabularFile(first);
            rows = parsed.rows;
          }
          if (rows.length === 0) throw new Error('Dataset is empty');

          const headers = Object.keys(rows[0]);
          const numericCols = headers.filter((h) => {
            const vals = rows.slice(0, 30).map((r) => Number(r[h]));
            const finiteCount = vals.filter((v) => rNotEmpty(v)).length;
            return finiteCount >= Math.max(1, Math.floor(vals.length * 0.6));
          });
          if (numericCols.length < 2) throw new Error('Need at least 2 numeric columns for PCA');

          // Mean imputation
          const means: Record<string, number> = {};
          for (const col of numericCols) {
            const nums = rows.map((r) => Number(r[col])).filter((v) => Number.isFinite(v));
            means[col] = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
          }

          const labelCol = headers.find((h) => !numericCols.includes(h) && /label|class|cat|seg|type|group/i.test(h));
          const nameCol = headers.find((h) => !numericCols.includes(h) && /name|id|title|account/i.test(h));

          const raw = rows.slice(0, 800).map((row, idx) => ({
            id: `row-${idx}`,
            name: nameCol ? String(row[nameCol]) : `row_${idx + 1}`,
            kind: 'tabular' as const,
            vector: numericCols.map((c) => {
              const v = Number(row[c]);
              return Number.isFinite(v) ? v : means[c];
            }),
            rawRow: row,
            status: 'unreviewed' as ItemStatus,
            label: labelCol ? String(row[labelCol]) : 'unlabeled',
          }));
          finalizeDataset(raw, 'tabular');
          toast(`Parsed ${raw.length} rows (${numericCols.length} numeric features)`, { kind: 'success' });
        } catch (err) {
          toast('Failed to parse dataset', {
            description: err instanceof Error ? err.message : 'Invalid file',
            kind: 'error',
          });
        }
        return;
      }

      // Image batch mode
      const imgFiles = files.filter((f) => f.type.startsWith('image/'));
      if (imgFiles.length === 0) {
        toast('Drop images or a CSV/JSON/XLSX file', { kind: 'warning' });
        return;
      }

      try {
        registryRef.current.disposeAll();
        const raw = [];
        for (let i = 0; i < imgFiles.length; i++) {
          const f = imgFiles[i];
          const { imageData } = await fileToImageData(f, 512);
          const feat = extractImageFeatures(imageData, f.name);
          const url = registryRef.current.createObjectURL(f);
          raw.push({
            id: `img-${i}`,
            name: f.name,
            kind: 'image' as const,
            vector: feat.vector,
            dhash: feat.dhash,
            thumbnailUrl: url,
            blob: f,
            status: 'unreviewed' as ItemStatus,
            label: 'unlabeled',
            width: imageData.width,
            height: imageData.height,
            edgeVar: feat.edgeVar,
            luminance: feat.luminance,
          });
        }
        finalizeDataset(raw, 'image');
        toast(`Extracted features from ${raw.length} images`, { kind: 'success' });
      } catch (err) {
        toast('Image batch failed', {
          description: err instanceof Error ? err.message : 'Decode error',
          kind: 'error',
        });
      }
    },
    [finalizeDataset, toast]
  );

  const duplicatePairs = useMemo(
    () => findDuplicatePairs(items, hammingThresh, cosineThresh),
    [cosineThresh, hammingThresh, items]
  );

  const outliers = useMemo(
    () => items.filter((i) => i.anomalyScore >= anomalyThresh).sort((a, b) => b.anomalyScore - a.anomalyScore),
    [anomalyThresh, items]
  );

  const labelColorMap = useMemo(() => {
    const map = new Map<string, string>();
    let idx = 0;
    for (const item of items) {
      if (!map.has(item.label)) {
        map.set(item.label, LABEL_COLORS[idx % LABEL_COLORS.length]);
        idx++;
      }
    }
    return map;
  }, [items]);

  // Coordinate mapping for scatter canvas
  const plotBounds = useMemo(() => {
    const pad = 42;
    const w = 820;
    const h = 460;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const it of items) {
      if (it.pcaX < minX) minX = it.pcaX;
      if (it.pcaX > maxX) maxX = it.pcaX;
      if (it.pcaY < minY) minY = it.pcaY;
      if (it.pcaY > maxY) maxY = it.pcaY;
    }
    if (!Number.isFinite(minX)) return { w, h, pad, minX: -1, maxX: 1, minY: -1, maxY: 1 };
    const sx = Math.max(0.5, (maxX - minX) * 0.14);
    const sy = Math.max(0.5, (maxY - minY) * 0.14);
    return { w, h, pad, minX: minX - sx, maxX: maxX + sx, minY: minY - sy, maxY: maxY + sy };
  }, [items]);

  const toCanvas = useCallback(
    (pcaX: number, pcaY: number) => {
      const { w, h, pad, minX, maxX, minY, maxY } = plotBounds;
      const x = pad + ((pcaX - minX) / (maxX - minX)) * (w - pad * 2);
      const y = h - pad - ((pcaY - minY) / (maxY - minY)) * (h - pad * 2);
      return { x, y };
    },
    [plotBounds]
  );

  // Draw scatter canvas
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || tab !== 'scatter') return;
    const ctx = c.getContext('2d');
    if (!ctx) return;

    const { w, h, pad } = plotBounds;
    c.width = w;
    c.height = h;

    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, w, h);

    // Subtle grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 6; i++) {
      const gx = pad + (i / 6) * (w - pad * 2);
      const gy = pad + (i / 6) * (h - pad * 2);
      ctx.beginPath();
      ctx.moveTo(gx, pad);
      ctx.lineTo(gx, h - pad);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(pad, gy);
      ctx.lineTo(w - pad, gy);
      ctx.stroke();
    }

    // Zero axes
    const origin = toCanvas(0, 0);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
    ctx.setLineDash([4, 4]);
    if (origin.x > pad && origin.x < w - pad) {
      ctx.beginPath(); ctx.moveTo(origin.x, pad); ctx.lineTo(origin.x, h - pad); ctx.stroke();
    }
    if (origin.y > pad && origin.y < h - pad) {
      ctx.beginPath(); ctx.moveTo(pad, origin.y); ctx.lineTo(w - pad, origin.y); ctx.stroke();
    }
    ctx.setLineDash([]);

    // Axis labels
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px Inter, system-ui, sans-serif';
    ctx.fillText(`PC1 (${explainedVar[0]}% variance)`, w / 2 - 48, h - 14);
    ctx.save();
    ctx.translate(16, h / 2 + 40);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(`PC2 (${explainedVar[1]}% variance)`, 0, 0);
    ctx.restore();

    // Duplicate connector lines
    if (showDupLines && duplicatePairs.length > 0) {
      const byId = new Map(items.map((it) => [it.id, it]));
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.65)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 4]);
      for (const pair of duplicatePairs.slice(0, 80)) {
        const a = byId.get(pair.aId);
        const b = byId.get(pair.bId);
        if (!a || !b) continue;
        const pa = toCanvas(a.pcaX, a.pcaY);
        const pb = toCanvas(b.pcaX, b.pcaY);
        ctx.beginPath();
        ctx.moveTo(pa.x, pa.y);
        ctx.lineTo(pb.x, pb.y);
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // Plot points
    for (const it of items) {
      const pt = toCanvas(it.pcaX, it.pcaY);
      const isSelected = selectedIds.has(it.id);
      const isOutlier = it.anomalyScore >= anomalyThresh;

      let fill = '#6366f1';
      if (colorMode === 'status') {
        fill = it.status === 'keep' ? '#10b981' : it.status === 'drop' ? '#f43f5e' : '#64748b';
      } else if (colorMode === 'anomaly') {
        fill = anomalyColor(it.anomalyScore);
      } else {
        fill = labelColorMap.get(it.label) ?? '#6366f1';
      }

      if (isOutlier) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 12, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.65)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      ctx.globalAlpha = it.status === 'drop' ? 0.35 : 0.92;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, isSelected ? 8.5 : 6.5, 0, Math.PI * 2);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.globalAlpha = 1;

      if (isSelected || hoveredItem?.item.id === it.id) {
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();
      }
    }

    // Lasso polygon
    if (lassoPoly.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(lassoPoly[0].x, lassoPoly[0].y);
      for (let i = 1; i < lassoPoly.length; i++) ctx.lineTo(lassoPoly[i].x, lassoPoly[i].y);
      if (!isLassoing) ctx.closePath();
      ctx.fillStyle = 'rgba(99, 102, 241, 0.16)';
      ctx.fill();
      ctx.strokeStyle = '#818cf8';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }, [
    anomalyThresh,
    colorMode,
    duplicatePairs,
    explainedVar,
    hoveredItem,
    isLassoing,
    items,
    labelColorMap,
    lassoPoly,
    plotBounds,
    selectedIds,
    showDupLines,
    tab,
    toCanvas,
  ]);

  const getCanvasCoords = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const c = canvasRef.current!;
    const rect = c.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * c.width,
      y: ((e.clientY - rect.top) / rect.height) * c.height,
    };
  };

  const handlePointerDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pos = getCanvasCoords(e);
    if (toolMode === 'lasso') {
      setIsLassoing(true);
      setLassoPoly([pos]);
    } else {
      // Single click select nearest point
      let best: DatasetItem | null = null;
      let bestD = 16;
      for (const it of items) {
        const pt = toCanvas(it.pcaX, it.pcaY);
        const d = Math.hypot(pt.x - pos.x, pt.y - pos.y);
        if (d < bestD) { bestD = d; best = it; }
      }
      if (best) {
        setSelectedIds((prev) => {
          const next = new Set(e.shiftKey ? prev : []);
          if (next.has(best!.id)) next.delete(best!.id);
          else next.add(best!.id);
          return next;
        });
      }
    }
  };

  const handlePointerMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const pos = getCanvasCoords(e);
    if (isLassoing) {
      setLassoPoly((prev) => [...prev, pos]);
      return;
    }
    let best: DatasetItem | null = null;
    let bestD = 14;
    for (const it of items) {
      const pt = toCanvas(it.pcaX, it.pcaY);
      const d = Math.hypot(pt.x - pos.x, pt.y - pos.y);
      if (d < bestD) { bestD = d; best = it; }
    }
    setHoveredItem(best ? { item: best, x: pos.x / plotBounds.w, y: pos.y / plotBounds.h } : null);
  };

  const handlePointerUp = () => {
    if (!isLassoing) return;
    setIsLassoing(false);
    if (lassoPoly.length >= 3) {
      const next = new Set<string>();
      for (const it of items) {
        const pt = toCanvas(it.pcaX, it.pcaY);
        if (pointInPolygon(pt.x, pt.y, lassoPoly)) next.add(it.id);
      }
      setSelectedIds(next);
      toast(`Lasso selected ${next.size} item(s)`, { kind: 'info' });
    }
    setLassoPoly([]);
  };

  const applyBulkStatus = (status: ItemStatus) => {
    if (selectedIds.size === 0) return;
    setItems((prev) => prev.map((it) => (selectedIds.has(it.id) ? { ...it, status } : it)));
    toast(`Marked ${selectedIds.size} item(s) as ${status}`, { kind: 'success' });
  };

  const applyBulkLabel = () => {
    if (selectedIds.size === 0 || !bulkLabel.trim()) return;
    setItems((prev) => prev.map((it) => (selectedIds.has(it.id) ? { ...it, label: bulkLabel.trim() } : it)));
    toast(`Relabeled ${selectedIds.size} item(s) → "${bulkLabel.trim()}"`, { kind: 'success' });
  };

  const setItemStatus = (id: string, status: ItemStatus) => {
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, status } : it)));
  };

  const handleExportCsv = () => {
    const cleaned = items.filter((it) => it.status !== 'drop');
    const rows = cleaned.map((it) => ({
      name: it.name,
      label: it.label,
      status: it.status,
      pca_x: Math.round(it.pcaX * 1000) / 1000,
      pca_y: Math.round(it.pcaY * 1000) / 1000,
      anomaly_score: it.anomalyScore,
      dhash: it.dhash ?? '',
      ...(it.rawRow ?? {}),
    }));
    exportCsv(rows, 'cleaned-dataset.csv');
    toast(`Exported ${cleaned.length} cleaned row(s) to CSV`, { kind: 'success' });
  };

  const handleExportJson = () => {
    const cleaned = items
      .filter((it) => it.status !== 'drop')
      .map(({ thumbnailUrl: _t, blob: _b, ...rest }) => rest);
    downloadText(JSON.stringify(cleaned, null, 2), 'cleaned-dataset.json', 'application/json');
    toast(`Exported ${cleaned.length} cleaned item(s) to JSON`, { kind: 'success' });
  };

  const handleExportZip = async () => {
    const cleaned = items.filter((it) => it.status !== 'drop' && it.blob);
    if (cleaned.length === 0) {
      toast('No kept image blobs to zip', { kind: 'warning' });
      return;
    }
    const files = cleaned.map((it) => ({ name: `${it.label}/${it.name}`, content: it.blob! }));
    files.push({
      name: 'manifest.json',
      content: new Blob(
        [
          JSON.stringify(
            cleaned.map(({ name, label, status, anomalyScore, dhash, pcaX, pcaY }) => ({
              name,
              label,
              status,
              anomalyScore,
              dhash,
              pcaX,
              pcaY,
            })),
            null,
            2
          ),
        ],
        { type: 'application/json' }
      ),
    });
    const zip = await createZip(files);
    downloadBlob(zip, 'cleaned-images-dataset.zip');
    toast(`Exported ${cleaned.length} images + manifest.json`, { kind: 'success' });
  };

  const dropCount = items.filter((i) => i.status === 'drop').length;
  const keepCount = items.filter((i) => i.status === 'keep').length;

  return (
    <ToolShell
      title="Offline ML Dataset Inspector & Outlier Cleaner"
      description="Extract real image histograms/dHash/edge features or z-scored CSV columns, project via pure-TS 2D PCA, click-and-drag lasso select clusters, flag duplicate pairs & statistical outliers, and export clean CSV/JSON/ZIP."
      badge="Pro #28"
      worksOfflineInstant
      onLoadSample={handleLoadDemoImages}
      sampleLabel="Load Demo Images"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton variant="secondary" size="sm" onClick={handleLoadDemoCsv}>
            Load Demo CSV
          </ActionButton>
          {items.length > 0 && (
            <>
              <ActionButton variant="secondary" size="sm" onClick={handleExportCsv} icon={<Download className="h-3.5 w-3.5" />}>
                CSV
              </ActionButton>
              <ActionButton variant="secondary" size="sm" onClick={handleExportJson} icon={<Download className="h-3.5 w-3.5" />}>
                JSON
              </ActionButton>
              {datasetKind === 'image' && (
                <ActionButton variant="primary" size="sm" onClick={handleExportZip} icon={<Download className="h-3.5 w-3.5" />}>
                  Clean ZIP
                </ActionButton>
              )}
            </>
          )}
        </div>
      }
    >
      {items.length === 0 ? (
        <DropZone
          accept="image/*,.csv,.json,.xlsx,.tsv"
          multiple
          onFiles={handleFiles}
          title="Drop a batch of images OR a CSV / JSON / XLSX dataset"
          subtitle="Runs 100% locally in RAM with true 2D PCA, dHash dedup & lasso curation"
        />
      ) : (
        <div className="space-y-5">
          {/* KPIs */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard
              label="Total Items"
              value={items.length}
              hint={`${keepCount} keep · ${dropCount} drop`}
            />
            <StatCard
              label="PCA Variance"
              value={`${(explainedVar[0] + explainedVar[1]).toFixed(1)}%`}
              hint={`PC1 ${explainedVar[0]}% · PC2 ${explainedVar[1]}%`}
            />
            <StatCard
              label="Duplicate Pairs"
              value={duplicatePairs.length}
              hint={datasetKind === 'image' ? `dHash Δ ≤ ${hammingThresh}` : `cos ≥ ${cosineThresh}`}
              icon={<Copy className="h-4 w-4" />}
            />
            <StatCard
              label="Flagged Outliers"
              value={outliers.length}
              hint={`Anomaly score ≥ ${anomalyThresh}`}
              icon={<AlertTriangle className="h-4 w-4" />}
            />
          </div>

          {/* Navigation + Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Tabs<ViewTab>
              tabs={[
                { id: 'scatter', label: 'Scatter & Lasso' },
                { id: 'duplicates', label: 'Duplicates', badge: duplicatePairs.length },
                { id: 'outliers', label: 'Outliers', badge: outliers.length },
                { id: 'table', label: 'Table', badge: items.length },
              ]}
              active={tab}
              onChange={setTab}
            />
            <div className="flex flex-wrap items-center gap-2">
              <DropZone
                accept="image/*,.csv,.json,.xlsx,.tsv"
                multiple
                onFiles={handleFiles}
                compact
                title="Load New Batch"
                subtitle=""
                className="!px-3 !py-1.5 !flex-row !gap-2 !rounded-lg"
              />
            </div>
          </div>

          {tab === 'scatter' && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-4">
              <SectionCard className="lg:col-span-3" title="Interactive 2D PCA Embedding Map" subtitle={toolMode === 'lasso' ? 'Click and drag to lasso-select points in feature space' : 'Click any point to select (Shift+click for multi-select)'}
                actions={
                  <div className="flex flex-wrap items-center gap-1.5">
                    <ActionButton
                      variant={toolMode === 'lasso' ? 'primary' : 'secondary'}
                      size="sm"
                      icon={<Lasso className="h-3.5 w-3.5" />}
                      onClick={() => setToolMode('lasso')}
                    >
                      Lasso
                    </ActionButton>
                    <ActionButton
                      variant={toolMode === 'inspect' ? 'primary' : 'secondary'}
                      size="sm"
                      icon={<MousePointer2 className="h-3.5 w-3.5" />}
                      onClick={() => setToolMode('inspect')}
                    >
                      Inspect
                    </ActionButton>
                    <select
                      value={colorMode}
                      onChange={(e) => setColorMode(e.target.value as ColorMode)}
                      className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2 py-1.5 text-xs text-[var(--text-primary)]"
                    >
                      <option value="label">Color: Label</option>
                      <option value="anomaly">Color: Anomaly</option>
                      <option value="status">Color: Status</option>
                    </select>
                  </div>
                }
              >
                <div className="relative overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[#090d16]">
                  <canvas
                    ref={canvasRef}
                    onMouseDown={handlePointerDown}
                    onMouseMove={handlePointerMove}
                    onMouseUp={handlePointerUp}
                    onMouseLeave={handlePointerUp}
                    className={`block w-full select-none ${toolMode === 'lasso' ? 'cursor-crosshair' : 'cursor-pointer'}`}
                  />
                  {hoveredItem && !isLassoing && (
                    <div
                      className="pointer-events-none absolute z-20 w-48 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)]/95 p-2 text-[11px] shadow-xl backdrop-blur"
                      style={{
                        left: `${Math.min(72, Math.max(2, hoveredItem.x * 100 + 2))}%`,
                        top: `${Math.min(68, Math.max(2, hoveredItem.y * 100 - 4))}%`,
                      }}
                    >
                      {hoveredItem.item.thumbnailUrl && (
                        <img
                          src={hoveredItem.item.thumbnailUrl}
                          alt={hoveredItem.item.name}
                          className="mb-1.5 h-24 w-full rounded object-cover"
                        />
                      )}
                      <div className="truncate font-semibold text-[var(--text-primary)]">{hoveredItem.item.name}</div>
                      <div className="mt-0.5 flex justify-between text-[var(--text-muted)]">
                        <span>label: {hoveredItem.item.label}</span>
                        <span className={hoveredItem.item.anomalyScore >= anomalyThresh ? 'text-rose-400 font-semibold' : ''}>
                          anom: {hoveredItem.item.anomalyScore}
                        </span>
                      </div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        status: {hoveredItem.item.status}
                        {hoveredItem.item.dhash ? ` · ${hoveredItem.item.dhash}` : ''}
                      </div>
                    </div>
                  )}
                </div>
              </SectionCard>

              <SectionCard title="Selection & Thresholds">
                <div className="space-y-4">
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs">
                    <div className="font-semibold text-[var(--text-primary)]">
                      {selectedIds.size} Selected
                    </div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <ActionButton
                        size="sm"
                        variant="secondary"
                        disabled={selectedIds.size === 0}
                        onClick={() => applyBulkStatus('keep')}
                        icon={<CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />}
                      >
                        Keep
                      </ActionButton>
                      <ActionButton
                        size="sm"
                        variant="danger"
                        disabled={selectedIds.size === 0}
                        onClick={() => applyBulkStatus('drop')}
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                      >
                        Drop
                      </ActionButton>
                    </div>
                    <div className="mt-2 flex gap-1.5">
                      <input
                        value={bulkLabel}
                        onChange={(e) => setBulkLabel(e.target.value)}
                        placeholder="Label name"
                        className="w-full min-w-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--text-primary)]"
                      />
                      <ActionButton
                        size="sm"
                        variant="secondary"
                        disabled={selectedIds.size === 0}
                        onClick={applyBulkLabel}
                        icon={<Tag className="h-3 w-3" />}
                      >
                        Tag
                      </ActionButton>
                    </div>
                    {selectedIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelectedIds(new Set())}
                        className="mt-2 text-[11px] text-indigo-400 hover:underline cursor-pointer"
                      >
                        Clear selection
                      </button>
                    )}
                  </div>

                  <SliderField
                    label="Outlier Score Threshold"
                    value={anomalyThresh}
                    min={20}
                    max={95}
                    step={5}
                    onChange={setAnomalyThresh}
                  />
                  {datasetKind === 'image' ? (
                    <SliderField
                      label="Duplicate dHash Max Δ"
                      value={hammingThresh}
                      min={0}
                      max={20}
                      step={1}
                      unit=" bits"
                      onChange={setHammingThresh}
                    />
                  ) : (
                    <SliderField
                      label="Duplicate Cosine Min"
                      value={cosineThresh}
                      min={0.85}
                      max={1.0}
                      step={0.01}
                      onChange={setCosineThresh}
                    />
                  )}
                  <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showDupLines}
                      onChange={(e) => setShowDupLines(e.target.checked)}
                    />
                    Show duplicate link lines
                  </label>
                </div>
              </SectionCard>
            </div>
          )}

          {tab === 'duplicates' && (
            <SectionCard title="Detected Duplicate Pairs" subtitle="Side-by-side comparison with one-click duplicate dropping">
              {duplicatePairs.length === 0 ? (
                <p className="py-6 text-center text-sm text-[var(--text-muted)]">
                  No duplicates found at the current threshold.
                </p>
              ) : (
                <div className="space-y-3">
                  {duplicatePairs.map((pair, idx) => {
                    const a = items.find((i) => i.id === pair.aId);
                    const b = items.find((i) => i.id === pair.bId);
                    if (!a || !b) return null;
                    return (
                      <div key={idx} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 p-3">
                        <div className="flex items-center gap-3">
                          {a.thumbnailUrl && <img src={a.thumbnailUrl} alt={a.name} className="h-14 w-20 rounded object-cover" />}
                          <div>
                            <div className="text-xs font-semibold text-[var(--text-primary)]">{a.name}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">status: {a.status}</div>
                          </div>
                        </div>
                        <span className="rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                          {pair.metricLabel} · {(pair.similarity * 100).toFixed(1)}%
                        </span>
                        <div className="flex items-center gap-3">
                          {b.thumbnailUrl && <img src={b.thumbnailUrl} alt={b.name} className="h-14 w-20 rounded object-cover" />}
                          <div>
                            <div className="text-xs font-semibold text-[var(--text-primary)]">{b.name}</div>
                            <div className="text-[11px] text-[var(--text-muted)]">status: {b.status}</div>
                          </div>
                          <ActionButton
                            size="sm"
                            variant={b.status === 'drop' ? 'secondary' : 'danger'}
                            onClick={() => setItemStatus(b.id, b.status === 'drop' ? 'keep' : 'drop')}
                          >
                            {b.status === 'drop' ? 'Restore B' : 'Drop B'}
                          </ActionButton>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>
          )}

          {tab === 'outliers' && (
            <SectionCard title="Statistical Outliers" subtitle="Ranked by hybrid centroid + k-NN standardized distance score">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {outliers.map((it) => (
                  <div key={it.id} className="rounded-xl border border-rose-500/30 bg-[var(--bg-elevated)]/60 p-3">
                    {it.thumbnailUrl && (
                      <img src={it.thumbnailUrl} alt={it.name} className="mb-2 h-28 w-full rounded-lg object-cover" />
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-semibold text-[var(--text-primary)]">{it.name}</span>
                      <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                        score {it.anomalyScore}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] text-[var(--text-muted)]">
                      centroid {it.centroidDist} · k-NN {it.knnDist} · {it.label}
                    </div>
                    <div className="mt-2.5 flex gap-2">
                      <ActionButton size="sm" variant="secondary" onClick={() => setItemStatus(it.id, 'keep')}>
                        Keep
                      </ActionButton>
                      <ActionButton size="sm" variant="danger" onClick={() => setItemStatus(it.id, 'drop')}>
                        Drop
                      </ActionButton>
                    </div>
                  </div>
                ))}
              </div>
              {outliers.length === 0 && (
                <p className="py-6 text-center text-sm text-[var(--text-muted)]">
                  No outliers above threshold {anomalyThresh}.
                </p>
              )}
            </SectionCard>
          )}

          {tab === 'table' && (
            <DataTable
              columns={[
                { key: 'name', label: 'Name' },
                { key: 'label', label: 'Label' },
                {
                  key: 'anomalyScore',
                  label: 'Anomaly',
                  align: 'right',
                  render: (r) => (
                    <span className={Number(r.anomalyScore) >= anomalyThresh ? 'font-semibold text-rose-400' : ''}>
                      {String(r.anomalyScore)}
                    </span>
                  ),
                },
                { key: 'pcaX', label: 'PC1', align: 'right', render: (r) => Number(r.pcaX).toFixed(2) },
                { key: 'pcaY', label: 'PC2', align: 'right', render: (r) => Number(r.pcaY).toFixed(2) },
                {
                  key: 'status',
                  label: 'Status',
                  render: (r) => (
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setItemStatus(String(r.id), 'keep')}
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                          r.status === 'keep' ? 'bg-emerald-600 text-white' : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                        }`}
                      >
                        Keep
                      </button>
                      <button
                        type="button"
                        onClick={() => setItemStatus(String(r.id), 'drop')}
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold cursor-pointer ${
                          r.status === 'drop' ? 'bg-rose-600 text-white' : 'bg-[var(--bg-elevated)] text-[var(--text-muted)]'
                        }`}
                      >
                        Drop
                      </button>
                    </div>
                  ),
                },
              ]}
              rows={items as unknown as Record<string, unknown>[]}
              maxHeight="max-h-[460px]"
            />
          )}
        </div>
      )}
    </ToolShell>
  );
}

function rNotEmpty(v: number): boolean {
  return Number.isFinite(v);
}
