import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Download,
  FolderArchive,
  Grid2x2,
  RotateCcw,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  DropZone,
  SectionCard,
  SliderField,
  ToolShell,
  canvasToBlob,
  createZip,
  downloadBlob,
  fileToImageData,
  useToast,
} from '../../../core';
import {
  bakePbrMaps,
  generatePresetTexture,
  renderPbrPreview,
  type PbrMapKey,
  type PbrParams,
  type SeamlessMode,
  type TexturePreset,
} from './engine';

const DEFAULT_PARAMS: PbrParams = {
  seamlessMode: 'crossfade',
  seamlessBlend: 0.22,
  delightStrength: 0.35,
  heightContrast: 1.35,
  heightInvert: false,
  heightSmooth: 1,
  normalStrength: 4.5,
  normalFlipY: false,
  roughnessInvert: false,
  roughnessContrast: 1.25,
  roughnessBias: 0.05,
  aoStrength: 0.85,
  aoRadius: 6,
};

const MAP_META: { key: PbrMapKey; label: string; hint: string }[] = [
  { key: 'albedo', label: 'Albedo (De-lit)', hint: 'Base color with flattened lighting' },
  { key: 'normal', label: 'Normal Map', hint: 'OpenGL +Y / DirectX -Y tangent space' },
  { key: 'height', label: 'Height / Displacement', hint: 'Grayscale surface elevation' },
  { key: 'roughness', label: 'Roughness', hint: 'Bright = matte, dark = glossy' },
  { key: 'ao', label: 'Ambient Occlusion', hint: 'Cavity & crevice self-shadowing' },
  { key: 'specular', label: 'Specular', hint: 'Dielectric reflection mask' },
];

const PRESETS: { id: TexturePreset; label: string }[] = [
  { id: 'brick', label: 'Brick' },
  { id: 'wood', label: 'Wood' },
  { id: 'stone', label: 'Stone' },
  { id: 'fabric', label: 'Fabric' },
  { id: 'noise', label: 'Noise' },
];

function imageDataToDataUrl(img: ImageData): string {
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  c.getContext('2d')!.putImageData(img, 0, 0);
  return c.toDataURL('image/png');
}

export default function PbrTextureBakerTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);

  const [resolution, setResolution] = useState<256 | 512 | 1024>(256);
  const [activePreset, setActivePreset] = useState<TexturePreset>('brick');
  const [sourceName, setSourceName] = useState('brick-material');
  const [sourceData, setSourceData] = useState<ImageData | null>(null);
  const [params, setParams] = useState<PbrParams>(DEFAULT_PARAMS);

  const [shape, setShape] = useState<'sphere' | 'plane'>('sphere');
  const [tileCount, setTileCount] = useState<1 | 2 | 3>(2);
  const [lightDir, setLightDir] = useState({ x: 0.34, y: 0.3 });
  const [draggingLight, setDraggingLight] = useState(false);
  const [selectedMap, setSelectedMap] = useState<PbrMapKey>('normal');
  const [zipping, setZipping] = useState(false);

  const loadPreset = useCallback(
    (preset: TexturePreset, size = resolution) => {
      const c = generatePresetTexture(preset, size);
      const data = c.getContext('2d')!.getImageData(0, 0, size, size);
      setActivePreset(preset);
      setSourceName(`${preset}-pbr`);
      setSourceData(data);
    },
    [resolution]
  );

  useEffect(() => {
    const reg = new DisposableRegistry();
    registryRef.current = reg;
    loadPreset('brick', 256);
    return () => reg.disposeAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const maps = useMemo(() => {
    if (!sourceData) return null;
    return bakePbrMaps(sourceData, params);
  }, [sourceData, params]);

  const mapThumbUrls = useMemo(() => {
    if (!maps) return null;
    return {
      albedo: imageDataToDataUrl(maps.albedo),
      normal: imageDataToDataUrl(maps.normal),
      height: imageDataToDataUrl(maps.height),
      roughness: imageDataToDataUrl(maps.roughness),
      ao: imageDataToDataUrl(maps.ao),
      specular: imageDataToDataUrl(maps.specular),
    };
  }, [maps]);

  useEffect(() => {
    const canvas = previewRef.current;
    if (!canvas || !maps) return;
    renderPbrPreview(canvas, maps, shape, tileCount, lightDir);
  }, [maps, shape, tileCount, lightDir]);

  const handleFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    try {
      const { imageData } = await fileToImageData(file, resolution);
      // Crop center square for seamless tiling
      const side = Math.min(imageData.width, imageData.height);
      const c = document.createElement('canvas');
      c.width = resolution;
      c.height = resolution;
      const tmp = document.createElement('canvas');
      tmp.width = imageData.width;
      tmp.height = imageData.height;
      tmp.getContext('2d')!.putImageData(imageData, 0, 0);
      c.getContext('2d')!.drawImage(
        tmp,
        (imageData.width - side) / 2,
        (imageData.height - side) / 2,
        side,
        side,
        0,
        0,
        resolution,
        resolution
      );
      setSourceName(file.name.replace(/\.[^.]+$/, ''));
      setSourceData(c.getContext('2d')!.getImageData(0, 0, resolution, resolution));
      toast(`Loaded ${file.name} (${resolution}×${resolution} square)`, { kind: 'success' });
    } catch (err) {
      toast(`Failed to load texture: ${err instanceof Error ? err.message : 'invalid file'}`, { kind: 'error' });
    }
  };

  const handleChangeResolution = (nextRes: 256 | 512 | 1024) => {
    setResolution(nextRes);
    loadPreset(activePreset, nextRes);
  };

  const mapToBlob = async (key: PbrMapKey): Promise<Blob | null> => {
    if (!maps) return null;
    const c = document.createElement('canvas');
    c.width = maps.size;
    c.height = maps.size;
    c.getContext('2d')!.putImageData(maps[key], 0, 0);
    return await canvasToBlob(c, 'image/png');
  };

  const handleDownloadSingle = async (key: PbrMapKey) => {
    const blob = await mapToBlob(key);
    if (!blob) return;
    downloadBlob(blob, `${sourceName}_${key}.png`);
    toast(`Downloaded ${sourceName}_${key}.png`, { kind: 'success' });
  };

  const handleDownloadZip = async () => {
    if (!maps) return;
    setZipping(true);
    try {
      const files: { name: string; content: Blob | string }[] = [];
      for (const m of MAP_META) {
        const blob = await mapToBlob(m.key);
        if (blob) files.push({ name: `${sourceName}_${m.key}.png`, content: blob });
      }
      files.push({
        name: 'material.json',
        content: JSON.stringify(
          {
            name: sourceName,
            resolution: maps.size,
            tiling: { seamlessMode: params.seamlessMode, recommendedRepeat: [tileCount, tileCount] },
            normalConvention: params.normalFlipY ? 'DirectX (-Y)' : 'OpenGL (+Y)',
            maps: {
              albedo: `${sourceName}_albedo.png`,
              normal: `${sourceName}_normal.png`,
              height: `${sourceName}_height.png`,
              roughness: `${sourceName}_roughness.png`,
              ao: `${sourceName}_ao.png`,
              specular: `${sourceName}_specular.png`,
            },
            metallic: 0.0,
            roughnessScale: 1.0,
            aoStrength: params.aoStrength,
          },
          null,
          2
        ),
      });
      const zipBlob = await createZip(files);
      downloadBlob(zipBlob, `${sourceName}-pbr-bundle.zip`);
      toast(`Exported PBR ZIP bundle (${maps.size}px + material.json)`, { kind: 'success' });
    } catch (err) {
      toast(`ZIP export failed: ${err instanceof Error ? err.message : 'unknown error'}`, { kind: 'error' });
    } finally {
      setZipping(false);
    }
  };

  const updateLight = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setLightDir({
      x: Math.max(0.05, Math.min(0.95, (e.clientX - r.left) / r.width)),
      y: Math.max(0.05, Math.min(0.95, (e.clientY - r.top) / r.height)),
    });
  };

  return (
    <ToolShell
      title="Live PBR Texture Baker"
      description="Turn any photo of brick, wood, stone or fabric into seamless, game-ready PBR maps (Albedo, Normal, Height, Roughness, AO, Specular) with an interactive 3D-lit sphere & plane preview and ZIP bundle export."
      badge="3D & Game Dev"
      worksOfflineInstant
      onLoadSample={() => {
        loadPreset('brick', resolution);
        toast('Loaded procedural terracotta brick preset', { kind: 'info' });
      }}
      sampleLabel="Load Demo Brick"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => void handleDownloadSingle(selectedMap)}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            Export {selectedMap.toUpperCase()}
          </ActionButton>
          <ActionButton
            variant="primary"
            size="sm"
            loading={zipping}
            onClick={() => void handleDownloadZip()}
            icon={<FolderArchive className="h-3.5 w-3.5" />}
          >
            Export PBR ZIP
          </ActionButton>
        </div>
      }
    >
      {/* Presets & resolution */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-xs text-[var(--text-secondary)]">Presets:</span>
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => loadPreset(p.id)}
              className={`cursor-pointer rounded-lg border px-3 py-1 text-xs font-medium transition ${
                activePreset === p.id
                  ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5 text-xs">
          <span className="text-[var(--text-secondary)]">Bake Size:</span>
          {([256, 512, 1024] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => handleChangeResolution(r)}
              className={`cursor-pointer rounded border px-2 py-0.5 font-mono text-[11px] ${
                resolution === r
                  ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                  : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
              }`}
            >
              {r}px
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Left: 3D Preview + Map Grid */}
        <div className="space-y-4 lg:col-span-2">
          <SectionCard
            title="Real-Time Lit Material Preview"
            subtitle="Drag across the preview to aim the directional studio light"
            actions={
              <div className="flex flex-wrap items-center gap-1.5">
                <ActionButton
                  variant={shape === 'sphere' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => setShape('sphere')}
                  icon={<Box className="h-3.5 w-3.5" />}
                >
                  Sphere
                </ActionButton>
                <ActionButton
                  variant={shape === 'plane' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() => setShape('plane')}
                  icon={<Grid2x2 className="h-3.5 w-3.5" />}
                >
                  Tiled Plane
                </ActionButton>
                {([1, 2, 3] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTileCount(t)}
                    className={`cursor-pointer rounded border px-2 py-1 font-mono text-[11px] ${
                      tileCount === t
                        ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {t}×{t}
                  </button>
                ))}
              </div>
            }
          >
            <div className="flex items-center justify-center overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-slate-950 p-3">
              <canvas
                ref={previewRef}
                width={380}
                height={320}
                onPointerDown={(e) => {
                  setDraggingLight(true);
                  updateLight(e);
                  e.currentTarget.setPointerCapture(e.pointerId);
                }}
                onPointerMove={(e) => draggingLight && updateLight(e)}
                onPointerUp={() => setDraggingLight(false)}
                onPointerCancel={() => setDraggingLight(false)}
                className="max-w-full cursor-grab touch-none rounded-lg active:cursor-grabbing"
              />
            </div>
          </SectionCard>

          <SectionCard title="Baked PBR Maps" subtitle="Click any map card to select it for single-PNG download">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {MAP_META.map((m) => {
                const isSel = selectedMap === m.key;
                return (
                  <div
                    key={m.key}
                    onClick={() => setSelectedMap(m.key)}
                    className={`cursor-pointer overflow-hidden rounded-xl border transition ${
                      isSel
                        ? 'border-indigo-500 ring-1 ring-indigo-500/50'
                        : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="aspect-square bg-slate-900">
                      {mapThumbUrls && (
                        <img src={mapThumbUrls[m.key]} alt={m.label} className="h-full w-full object-cover" />
                      )}
                    </div>
                    <div className="flex items-center justify-between bg-[var(--bg-elevated)] px-2.5 py-2">
                      <div className="min-w-0">
                        <div className="truncate text-[11px] font-semibold text-[var(--text-primary)]">{m.label}</div>
                        <div className="truncate text-[9px] text-[var(--text-muted)]">{m.hint}</div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDownloadSingle(m.key);
                        }}
                        className="ml-1 shrink-0 cursor-pointer rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-indigo-400"
                        title={`Download ${m.label}`}
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </SectionCard>

          <DropZone
            compact
            accept="image/*"
            onFiles={handleFiles}
            title="Drop any surface photo (brick, wood, stone, fabric, plaster)"
            subtitle="Auto center-cropped to square & tiled seamlessly inside browser RAM"
          />
        </div>

        {/* Right: Baking Parameters */}
        <div className="space-y-4">
          <SectionCard
            title="Seamless & Albedo"
            actions={
              <ActionButton
                variant="ghost"
                size="sm"
                onClick={() => setParams(DEFAULT_PARAMS)}
                icon={<RotateCcw className="h-3 w-3" />}
              >
                Reset
              </ActionButton>
            }
          >
            <div className="space-y-3">
              <div className="flex gap-1">
                {(['none', 'crossfade', 'mirror'] as SeamlessMode[]).map((sm) => (
                  <button
                    key={sm}
                    type="button"
                    onClick={() => setParams((p) => ({ ...p, seamlessMode: sm }))}
                    className={`flex-1 cursor-pointer rounded border py-1 text-[11px] font-medium capitalize ${
                      params.seamlessMode === sm
                        ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                        : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {sm}
                  </button>
                ))}
              </div>
              {params.seamlessMode === 'crossfade' && (
                <SliderField
                  label="Seam Blend Width"
                  value={params.seamlessBlend}
                  min={0.05}
                  max={0.45}
                  step={0.02}
                  onChange={(v) => setParams((p) => ({ ...p, seamlessBlend: v }))}
                />
              )}
              <SliderField
                label="Albedo De-light"
                value={params.delightStrength}
                min={0}
                max={1}
                step={0.05}
                onChange={(v) => setParams((p) => ({ ...p, delightStrength: v }))}
              />
            </div>
          </SectionCard>

          <SectionCard title="Height & Normal Map">
            <div className="space-y-3">
              <SliderField
                label="Normal Strength"
                value={params.normalStrength}
                min={0.5}
                max={10}
                step={0.25}
                onChange={(v) => setParams((p) => ({ ...p, normalStrength: v }))}
              />
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-secondary)]">Convention</span>
                <button
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, normalFlipY: !p.normalFlipY }))}
                  className="cursor-pointer rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-[11px] text-indigo-400"
                >
                  {params.normalFlipY ? 'DirectX (-Y)' : 'OpenGL (+Y)'}
                </button>
              </div>
              <SliderField
                label="Height Contrast"
                value={params.heightContrast}
                min={0.5}
                max={2.6}
                step={0.05}
                onChange={(v) => setParams((p) => ({ ...p, heightContrast: v }))}
              />
              <SliderField
                label="Height Smooth"
                value={params.heightSmooth}
                min={0}
                max={4}
                step={1}
                unit="px"
                onChange={(v) => setParams((p) => ({ ...p, heightSmooth: v }))}
              />
              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={params.heightInvert}
                  onChange={(e) => setParams((p) => ({ ...p, heightInvert: e.target.checked }))}
                />
                Invert Height Map
              </label>
            </div>
          </SectionCard>

          <SectionCard title="Roughness & AO">
            <div className="space-y-3">
              <SliderField
                label="Roughness Contrast"
                value={params.roughnessContrast}
                min={0.4}
                max={2.5}
                step={0.05}
                onChange={(v) => setParams((p) => ({ ...p, roughnessContrast: v }))}
              />
              <SliderField
                label="Roughness Bias"
                value={params.roughnessBias}
                min={-0.4}
                max={0.4}
                step={0.02}
                onChange={(v) => setParams((p) => ({ ...p, roughnessBias: v }))}
              />
              <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={params.roughnessInvert}
                  onChange={(e) => setParams((p) => ({ ...p, roughnessInvert: e.target.checked }))}
                />
                Invert Roughness
              </label>
              <div className="border-t border-[var(--border-subtle)] pt-2">
                <SliderField
                  label="AO Strength"
                  value={params.aoStrength}
                  min={0}
                  max={1.5}
                  step={0.05}
                  onChange={(v) => setParams((p) => ({ ...p, aoStrength: v }))}
                />
                <SliderField
                  label="AO Radius"
                  value={params.aoRadius}
                  min={2}
                  max={12}
                  step={1}
                  unit="px"
                  onChange={(v) => setParams((p) => ({ ...p, aoRadius: v }))}
                />
              </div>
            </div>
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
