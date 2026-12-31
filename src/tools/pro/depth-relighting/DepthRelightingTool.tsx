import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Cpu,
  Download,
  Eye,
  Plus,
  RotateCcw,
  Sun,
  Trash2,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  DropZone,
  ProgressBar,
  RECOMMENDED_MODELS,
  SectionCard,
  SliderField,
  ToolShell,
  canvasToBlob,
  disposePipeline,
  downloadBlob,
  fileToImageData,
  loadPipeline,
  useToast,
} from '../../../core';
import {
  computeNormalsFromDepth,
  estimatePseudoDepth,
  generateProductStudioCanvas,
  normalizeDepth,
  renderDepthImageData,
  renderNormalsImageData,
  renderRelitImageData,
  resampleDepthToSize,
  type DepthEstimateOptions,
  type LightSource,
  type RelightParams,
  type ViewMode,
} from './engine';

const DEFAULT_LIGHTS: LightSource[] = [
  { id: 'key', label: 'Key Light', x: 0.25, y: 0.24, z: 0.65, color: '#fff3d6', intensity: 1.45, radius: 0.85, enabled: true },
  { id: 'rim', label: 'Rim Accent', x: 0.8, y: 0.34, z: 0.45, color: '#38bdf8', intensity: 1.05, radius: 0.68, enabled: true },
];

const DEFAULT_RELIGHT: RelightParams = {
  ambient: 0.28,
  specular: 0.85,
  shininess: 38,
  shadowSoftness: 0.45,
  shadowStrength: 0.45,
  exposure: 1.05,
  preserveColor: 0.65,
  normalStrength: 3.2,
  dofEnabled: false,
  dofFocus: 0.62,
  dofStrength: 4,
};

const DEFAULT_DEPTH_OPTS: DepthEstimateOptions = {
  luminanceWeight: 0.45,
  edgeWeight: 0.25,
  radialWeight: 0.55,
  smoothRadius: 7,
  contrast: 1.25,
  invert: false,
};

const LIGHT_SWATCHES = ['#fff3d6', '#ffffff', '#38bdf8', '#f97316', '#f472b6', '#a78bfa', '#34d399'];

const MAX_DIM = 560;

export default function DepthRelightingTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number | null>(null);

  const [sourceData, setSourceData] = useState<ImageData | null>(null);
  const [aiRawDepth, setAiRawDepth] = useState<{ data: Float32Array; w: number; h: number } | null>(null);
  const [depthSource, setDepthSource] = useState<'instant' | 'ai'>('instant');
  const [depthOpts, setDepthOpts] = useState<DepthEstimateOptions>(DEFAULT_DEPTH_OPTS);
  const [lights, setLights] = useState<LightSource[]>(DEFAULT_LIGHTS);
  const [selectedLightId, setSelectedLightId] = useState<string>('key');
  const [params, setParams] = useState<RelightParams>(DEFAULT_RELIGHT);
  const [viewMode, setViewMode] = useState<ViewMode>('relit');
  const [depthColormap, setDepthColormap] = useState<'turbo' | 'gray'>('turbo');
  const [splitPos, setSplitPos] = useState(0.5);

  const [draggingLightId, setDraggingLightId] = useState<string | null>(null);
  const [modelLoading, setModelLoading] = useState(false);
  const [modelProgress, setModelProgress] = useState(0);
  const [modelLabel, setModelLabel] = useState('');
  const [activePipelineKey, setActivePipelineKey] = useState<string | null>(null);

  const depthRef = useRef<Float32Array | null>(null);
  const normalsRef = useRef<Float32Array | null>(null);

  const loadDemoStudio = useCallback(() => {
    const c = generateProductStudioCanvas(MAX_DIM, 448);
    const ctx = c.getContext('2d')!;
    const imgData = ctx.getImageData(0, 0, c.width, c.height);
    setAiRawDepth(null);
    setDepthSource('instant');
    setSourceData(imgData);
    setLights(DEFAULT_LIGHTS);
    setSelectedLightId('key');
    toast('Loaded studio ceramic serum product demo', { kind: 'info' });
  }, [toast]);

  useEffect(() => {
    const reg = new DisposableRegistry();
    registryRef.current = reg;
    loadDemoStudio();
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      reg.disposeAll();
    };
  }, [loadDemoStudio]);

  // Compute depth map whenever source/options/AI map change
  useEffect(() => {
    if (!sourceData) {
      depthRef.current = null;
      return;
    }
    if (depthSource === 'ai' && aiRawDepth) {
      const resampled = resampleDepthToSize(aiRawDepth.data, aiRawDepth.w, aiRawDepth.h, sourceData.width, sourceData.height);
      depthRef.current = normalizeDepth(resampled, depthOpts.contrast, depthOpts.invert);
    } else {
      depthRef.current = estimatePseudoDepth(sourceData, depthOpts);
    }
    normalsRef.current = computeNormalsFromDepth(
      depthRef.current,
      sourceData.width,
      sourceData.height,
      params.normalStrength
    );
  }, [sourceData, aiRawDepth, depthSource, depthOpts, params.normalStrength]);

  // Draw canvas smoothly via requestAnimationFrame
  const drawFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || !sourceData || !depthRef.current || !normalsRef.current) return;
    if (canvas.width !== sourceData.width || canvas.height !== sourceData.height) {
      canvas.width = sourceData.width;
      canvas.height = sourceData.height;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const depth = depthRef.current;
    const normals = normalsRef.current;

    if (viewMode === 'original') {
      ctx.putImageData(sourceData, 0, 0);
    } else if (viewMode === 'depth') {
      ctx.putImageData(renderDepthImageData(depth, sourceData.width, sourceData.height, depthColormap), 0, 0);
    } else if (viewMode === 'normals') {
      ctx.putImageData(renderNormalsImageData(normals, sourceData.width, sourceData.height), 0, 0);
    } else if (viewMode === 'split') {
      const relit = renderRelitImageData(sourceData, depth, normals, lights, params);
      ctx.putImageData(relit, 0, 0);
      const cutX = Math.round(sourceData.width * splitPos);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, cutX, sourceData.height);
      ctx.clip();
      ctx.putImageData(sourceData, 0, 0);
      ctx.restore();
      ctx.strokeStyle = 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cutX, 0);
      ctx.lineTo(cutX, sourceData.height);
      ctx.stroke();
    } else {
      const relit = renderRelitImageData(sourceData, depth, normals, lights, params);
      ctx.putImageData(relit, 0, 0);
    }

    // Draw interactive light gizmos on relit/split view
    if (viewMode === 'relit' || viewMode === 'split') {
      for (const l of lights) {
        if (!l.enabled) continue;
        const lx = l.x * sourceData.width;
        const ly = l.y * sourceData.height;
        const isSel = l.id === selectedLightId;
        ctx.save();
        ctx.beginPath();
        ctx.arc(lx, ly, isSel ? 13 : 9, 0, Math.PI * 2);
        ctx.fillStyle = l.color;
        ctx.globalAlpha = 0.25;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(lx, ly, isSel ? 7 : 5, 0, Math.PI * 2);
        ctx.fillStyle = l.color;
        ctx.fill();
        ctx.lineWidth = isSel ? 2.5 : 1.5;
        ctx.strokeStyle = isSel ? '#ffffff' : 'rgba(15,23,42,0.8)';
        ctx.stroke();
        ctx.restore();
      }
    }
  }, [sourceData, lights, params, viewMode, depthColormap, splitPos, selectedLightId]);

  useEffect(() => {
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(drawFrame);
  }, [drawFrame, depthOpts, depthSource, aiRawDepth]);

  const handleFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const { imageData } = await fileToImageData(file, MAX_DIM);
      setAiRawDepth(null);
      setDepthSource('instant');
      setSourceData(imageData);
      toast(`Loaded ${file.name} (${imageData.width}×${imageData.height})`, { kind: 'success' });
    } catch (err) {
      toast(`Failed to load image: ${err instanceof Error ? err.message : 'invalid file'}`, { kind: 'error' });
    }
  };

  const handleRunAiDepth = async () => {
    if (!sourceData) return;
    setModelLoading(true);
    setModelProgress(5);
    setModelLabel('Initializing Depth Anything V2…');
    try {
      const { pipeline, backend, key } = await loadPipeline(
        'depth-estimation',
        RECOMMENDED_MODELS.depthSmall.hfId,
        {
          modelSpec: RECOMMENDED_MODELS.depthSmall,
          onProgress: (info) => {
            setModelProgress(info.progress);
            setModelLabel(info.label ?? 'Loading model…');
          },
        }
      );
      setActivePipelineKey(key);
      setModelLabel(`Estimating depth on ${backend.toUpperCase()}…`);

      const off = document.createElement('canvas');
      off.width = sourceData.width;
      off.height = sourceData.height;
      off.getContext('2d')!.putImageData(sourceData, 0, 0);
      const dataUrl = off.toDataURL('image/png');

      const out = (await pipeline(dataUrl)) as {
        depth?: { data: Uint8Array | Uint8ClampedArray | Float32Array; width: number; height: number; channels?: number };
      };
      const dObj = out?.depth;
      if (!dObj || !dObj.data || !dObj.width || !dObj.height) {
        throw new Error('Unexpected depth model output shape');
      }
      const channels = dObj.channels ?? Math.max(1, Math.round(dObj.data.length / (dObj.width * dObj.height)));
      const floats = new Float32Array(dObj.width * dObj.height);
      for (let i = 0; i < floats.length; i++) {
        floats[i] = Number(dObj.data[i * channels]);
      }
      setAiRawDepth({ data: floats, w: dObj.width, h: dObj.height });
      setDepthSource('ai');
      toast(`AI depth map ready (${backend.toUpperCase()})`, { kind: 'success' });
    } catch (err) {
      toast(
        `AI depth model unavailable (${err instanceof Error ? err.message : 'offline'}). Using instant estimator.`,
        { kind: 'error' }
      );
    } finally {
      setModelLoading(false);
    }
  };

  const handleDisposeModel = async () => {
    if (activePipelineKey) {
      await disposePipeline(activePipelineKey);
      setActivePipelineKey(null);
      toast('Disposed Depth Anything V2 pipeline from RAM', { kind: 'info' });
    }
  };

  const pointerToCanvasNorm = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (viewMode !== 'relit' && viewMode !== 'split') return;
    const pt = pointerToCanvasNorm(e);
    let nearest: LightSource | null = null;
    let bestD = 0.08;
    for (const l of lights) {
      if (!l.enabled) continue;
      const d = Math.hypot(l.x - pt.x, l.y - pt.y);
      if (d < bestD) {
        bestD = d;
        nearest = l;
      }
    }
    if (nearest) {
      setSelectedLightId(nearest.id);
      setDraggingLightId(nearest.id);
    } else {
      setDraggingLightId(selectedLightId);
      setLights((prev) =>
        prev.map((l) => (l.id === selectedLightId ? { ...l, x: pt.x, y: pt.y, enabled: true } : l))
      );
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingLightId) return;
    const pt = pointerToCanvasNorm(e);
    setLights((prev) =>
      prev.map((l) => (l.id === draggingLightId ? { ...l, x: pt.x, y: pt.y } : l))
    );
  };

  const handlePointerUp = () => setDraggingLightId(null);

  const selectedLight = lights.find((l) => l.id === selectedLightId) ?? lights[0];

  const addLight = () => {
    if (lights.length >= 4) {
      toast('Maximum 4 simultaneous virtual spotlights', { kind: 'info' });
      return;
    }
    const id = `light-${Date.now()}`;
    const color = LIGHT_SWATCHES[lights.length % LIGHT_SWATCHES.length];
    const next: LightSource = {
      id,
      label: `Spot ${lights.length + 1}`,
      x: 0.5 + (lights.length % 2 === 0 ? -0.2 : 0.2),
      y: 0.3,
      z: 0.55,
      color,
      intensity: 1.0,
      radius: 0.65,
      enabled: true,
    };
    setLights((prev) => [...prev, next]);
    setSelectedLightId(id);
  };

  const exportMap = async (kind: 'relit' | 'depth' | 'normals') => {
    if (!sourceData || !depthRef.current || !normalsRef.current) return;
    const c = document.createElement('canvas');
    c.width = sourceData.width;
    c.height = sourceData.height;
    const ctx = c.getContext('2d')!;
    if (kind === 'relit') {
      ctx.putImageData(renderRelitImageData(sourceData, depthRef.current, normalsRef.current, lights, params), 0, 0);
    } else if (kind === 'depth') {
      ctx.putImageData(renderDepthImageData(depthRef.current, sourceData.width, sourceData.height, depthColormap), 0, 0);
    } else {
      ctx.putImageData(renderNormalsImageData(normalsRef.current, sourceData.width, sourceData.height), 0, 0);
    }
    const blob = await canvasToBlob(c, 'image/png');
    downloadBlob(blob, `product-${kind}.png`);
    toast(`Exported product-${kind}.png`, { kind: 'success' });
  };

  return (
    <ToolShell
      title="Depth & Relighting Studio"
      description="Estimate depth & surface normals locally, drag virtual spotlights around any e-commerce product photo at 60fps, add depth-of-field bokeh, and export relit PNG, depth map, and normal map."
      badge="E-Commerce Relight"
      usesWebGPU
      worksOfflineInstant
      models={[RECOMMENDED_MODELS.depthSmall]}
      onLoadSample={loadDemoStudio}
      sampleLabel="Load Demo Product"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => void exportMap('depth')}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            Depth PNG
          </ActionButton>
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => void exportMap('normals')}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            Normal PNG
          </ActionButton>
          <ActionButton
            variant="primary"
            size="sm"
            onClick={() => void exportMap('relit')}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            Relit PNG
          </ActionButton>
        </div>
      }
    >
      {/* Model bar */}
      <SectionCard className="py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 font-medium text-emerald-400">
              <Eye className="h-3 w-3" />
              Active depth: {depthSource === 'ai' ? 'Depth Anything V2 (AI)' : 'Instant Offline Estimator'}
            </span>
            {aiRawDepth && (
              <button
                type="button"
                onClick={() => setDepthSource((s) => (s === 'ai' ? 'instant' : 'ai'))}
                className="cursor-pointer rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                Switch to {depthSource === 'ai' ? 'Instant' : 'AI'} Depth
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ActionButton
              variant="secondary"
              size="sm"
              loading={modelLoading}
              onClick={() => void handleRunAiDepth()}
              icon={<Cpu className="h-3.5 w-3.5" />}
            >
              {aiRawDepth ? 'Re-run AI Depth' : 'Upgrade: Depth Anything V2'}
            </ActionButton>
            {activePipelineKey && (
              <ActionButton variant="ghost" size="sm" onClick={() => void handleDisposeModel()}>
                Dispose Model
              </ActionButton>
            )}
          </div>
        </div>
        {modelLoading && (
          <div className="mt-3">
            <ProgressBar value={modelProgress} label={modelLabel} />
          </div>
        )}
      </SectionCard>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Left: Interactive Canvas Stage */}
        <div className="space-y-4 lg:col-span-2">
          <SectionCard
            title="Live Relighting Canvas"
            subtitle="Click & drag directly on the canvas to aim the selected spotlight"
            actions={
              <div className="flex flex-wrap gap-1">
                {(['relit', 'split', 'original', 'depth', 'normals'] as ViewMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setViewMode(m)}
                    className={`cursor-pointer rounded-md border px-2 py-1 text-[11px] font-medium capitalize transition ${
                      viewMode === m
                        ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-400'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {m === 'split' ? 'Before/After' : m}
                  </button>
                ))}
              </div>
            }
          >
            <div className="relative flex items-center justify-center overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-slate-950 p-2">
              <canvas
                ref={canvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                className="max-h-[480px] max-w-full cursor-crosshair touch-none rounded shadow-lg"
              />
            </div>

            {viewMode === 'split' && (
              <div className="mt-3">
                <SliderField
                  label="Before / After Split"
                  value={Math.round(splitPos * 100)}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => setSplitPos(v / 100)}
                />
              </div>
            )}

            {viewMode === 'depth' && (
              <div className="mt-3 flex items-center gap-2 text-xs">
                <span className="text-[var(--text-secondary)]">Colormap:</span>
                {(['turbo', 'gray'] as const).map((cm) => (
                  <button
                    key={cm}
                    type="button"
                    onClick={() => setDepthColormap(cm)}
                    className={`cursor-pointer rounded border px-2 py-0.5 capitalize ${
                      depthColormap === cm
                        ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {cm}
                  </button>
                ))}
              </div>
            )}
          </SectionCard>

          <DropZone
            compact
            accept="image/*"
            onFiles={handleFiles}
            title="Drop a product photo (PNG, JPG, WebP)"
            subtitle="Works offline immediately with shape-from-shading depth fallback"
          />
        </div>

        {/* Right: Lighting & Depth Controls */}
        <div className="space-y-4">
          <SectionCard
            title="Virtual Spotlights"
            actions={
              <div className="flex gap-1">
                <ActionButton variant="secondary" size="sm" onClick={addLight} icon={<Plus className="h-3 w-3" />}>
                  Add
                </ActionButton>
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setLights(DEFAULT_LIGHTS);
                    setParams(DEFAULT_RELIGHT);
                    setSelectedLightId('key');
                  }}
                  icon={<RotateCcw className="h-3 w-3" />}
                >
                  Reset
                </ActionButton>
              </div>
            }
          >
            <div className="mb-3 flex flex-wrap gap-1.5">
              {lights.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => setSelectedLightId(l.id)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                    selectedLight?.id === l.id
                      ? 'border-indigo-500 bg-indigo-500/15 text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 rounded-full border border-white/40"
                    style={{ backgroundColor: l.enabled ? l.color : '#475569' }}
                  />
                  {l.label}
                </button>
              ))}
            </div>

            {selectedLight && (
              <div className="space-y-3 border-t border-[var(--border-subtle)] pt-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={selectedLight.enabled}
                      onChange={(e) =>
                        setLights((prev) =>
                          prev.map((l) => (l.id === selectedLight.id ? { ...l, enabled: e.target.checked } : l))
                        )
                      }
                    />
                    <Sun className="h-3.5 w-3.5 text-amber-400" /> Enabled
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={selectedLight.color}
                      onChange={(e) =>
                        setLights((prev) =>
                          prev.map((l) => (l.id === selectedLight.id ? { ...l, color: e.target.value } : l))
                        )
                      }
                      className="h-6 w-8 cursor-pointer rounded border border-[var(--border-subtle)] bg-transparent"
                    />
                    {lights.length > 1 && (
                      <button
                        type="button"
                        onClick={() => {
                          const rem = lights.filter((l) => l.id !== selectedLight.id);
                          setLights(rem);
                          setSelectedLightId(rem[0].id);
                        }}
                        className="cursor-pointer rounded p-1 text-[var(--text-muted)] hover:text-rose-400"
                        title="Delete light"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {LIGHT_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() =>
                        setLights((prev) =>
                          prev.map((l) => (l.id === selectedLight.id ? { ...l, color: hex } : l))
                        )
                      }
                      className="h-5 w-5 cursor-pointer rounded-full border border-white/30"
                      style={{ backgroundColor: hex }}
                      aria-label={`Set light color ${hex}`}
                    />
                  ))}
                </div>

                <SliderField
                  label="Intensity"
                  value={selectedLight.intensity}
                  min={0}
                  max={2.4}
                  step={0.05}
                  onChange={(v) =>
                    setLights((prev) => prev.map((l) => (l.id === selectedLight.id ? { ...l, intensity: v } : l)))
                  }
                />
                <SliderField
                  label="Radius"
                  value={selectedLight.radius}
                  min={0.2}
                  max={1.4}
                  step={0.05}
                  onChange={(v) =>
                    setLights((prev) => prev.map((l) => (l.id === selectedLight.id ? { ...l, radius: v } : l)))
                  }
                />
                <SliderField
                  label="Height (Z)"
                  value={selectedLight.z}
                  min={0.1}
                  max={1.5}
                  step={0.05}
                  onChange={(v) =>
                    setLights((prev) => prev.map((l) => (l.id === selectedLight.id ? { ...l, z: v } : l)))
                  }
                />
              </div>
            )}
          </SectionCard>

          <SectionCard title="Material, Shadows & Bokeh">
            <div className="space-y-2.5">
              <SliderField
                label="Ambient Fill"
                value={params.ambient}
                min={0.05}
                max={1}
                step={0.02}
                onChange={(v) => setParams((p) => ({ ...p, ambient: v }))}
              />
              <SliderField
                label="Preserve Original Color"
                value={params.preserveColor}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => setParams((p) => ({ ...p, preserveColor: v }))}
              />
              <SliderField
                label="Specular Gloss"
                value={params.specular}
                min={0}
                max={2}
                step={0.05}
                onChange={(v) => setParams((p) => ({ ...p, specular: v }))}
              />
              <SliderField
                label="Shadow Strength"
                value={params.shadowStrength}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => setParams((p) => ({ ...p, shadowStrength: v }))}
              />
              <SliderField
                label="Normal Strength"
                value={params.normalStrength}
                min={0.5}
                max={7}
                step={0.1}
                onChange={(v) => setParams((p) => ({ ...p, normalStrength: v }))}
              />
              <div className="border-t border-[var(--border-subtle)] pt-2">
                <label className="mb-2 flex items-center gap-2 text-xs font-medium text-[var(--text-primary)]">
                  <input
                    type="checkbox"
                    checked={params.dofEnabled}
                    onChange={(e) => setParams((p) => ({ ...p, dofEnabled: e.target.checked }))}
                  />
                  Depth-of-Field Bokeh
                </label>
                {params.dofEnabled && (
                  <div className="space-y-2">
                    <SliderField
                      label="Focus Depth"
                      value={params.dofFocus}
                      min={0}
                      max={1}
                      step={0.02}
                      onChange={(v) => setParams((p) => ({ ...p, dofFocus: v }))}
                    />
                    <SliderField
                      label="Bokeh Blur"
                      value={params.dofStrength}
                      min={1}
                      max={8}
                      step={0.5}
                      unit="px"
                      onChange={(v) => setParams((p) => ({ ...p, dofStrength: v }))}
                    />
                  </div>
                )}
              </div>
            </div>
          </SectionCard>

          <SectionCard title="Depth Map Tuning">
            <div className="space-y-2.5">
              <SliderField
                label="Contrast"
                value={depthOpts.contrast}
                min={0.6}
                max={2.4}
                step={0.05}
                onChange={(v) => setDepthOpts((o) => ({ ...o, contrast: v }))}
              />
              <SliderField
                label="Smooth Radius"
                value={depthOpts.smoothRadius}
                min={0}
                max={16}
                step={1}
                unit="px"
                onChange={(v) => setDepthOpts((o) => ({ ...o, smoothRadius: v }))}
              />
              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={depthOpts.invert}
                  onChange={(e) => setDepthOpts((o) => ({ ...o, invert: e.target.checked }))}
                />
                Invert Depth (Swap Near/Far)
              </label>
            </div>
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
