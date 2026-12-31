import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Cpu,
  Download,
  FileUp,
  HardDrive,
  Minus,
  RefreshCw,
  Save,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  detectDeviceCapabilities,
  formatBytes,
  getHeapEstimate,
  getStorageQuotaEstimate,
} from '../core/device';
import {
  clearAllCachedModels,
  deleteCachedModel,
  getTotalCachedBytes,
  inspectTransformersCache,
  listCachedModels,
} from '../core/model-cache';
import {
  disposeAllPipelines,
  listActivePipelines,
  loadPipeline,
  RECOMMENDED_MODEL_LIST,
} from '../core/inference';
import {
  disposeAllOnnxSessions,
  downloadModelToCache,
  exportCachedModelToDisk,
  importLocalModelFile,
  listActiveOnnxSessions,
  ONNX_INPAINT_MODELS,
  type OnnxInpaintModelSpec,
} from '../core/onnx';
import type { CachedModelEntry, DeviceCapabilities, ModelSpec, ProgressInfo } from '../core/types';
import { ActionButton, ProgressBar, SectionCard, StatCard, ToolShell, useToast } from '../core/ui';

export function ModelManager() {
  const { toast } = useToast();
  const [caps, setCaps] = useState<DeviceCapabilities | null>(null);
  const [entries, setEntries] = useState<CachedModelEntry[]>([]);
  const [tfCaches, setTfCaches] = useState<{ cacheName: string; entryCount: number; estimatedMB: number }[]>([]);
  const [activePipes, setActivePipes] = useState<ReturnType<typeof listActivePipelines>>([]);
  const [activeOnnx, setActiveOnnx] = useState<ReturnType<typeof listActiveOnnxSessions>>([]);
  const [totalBytes, setTotalBytes] = useState(0);
  const [quota, setQuota] = useState<{ usageMB: number; quotaMB: number } | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [progress, setProgress] = useState<ProgressInfo | null>(null);
  const importTargetRef = useRef<OnnxInpaintModelSpec | 'custom' | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const [c, list, bytes, q, tf] = await Promise.all([
      detectDeviceCapabilities(true),
      listCachedModels(),
      getTotalCachedBytes(),
      getStorageQuotaEstimate(),
      inspectTransformersCache(),
    ]);
    setCaps(c);
    setEntries(list);
    setTotalBytes(bytes);
    setQuota(q);
    setTfCaches(tf);
    setActivePipes(listActivePipelines());
    setActiveOnnx(listActiveOnnxSessions());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleWarmModel = async (spec: ModelSpec) => {
    setLoadingId(spec.id);
    setProgress({ progress: 5, label: `Preparing ${spec.label}…` });
    try {
      await loadPipeline(spec.task, spec.hfId, {
        modelSpec: spec,
        onProgress: (info) => setProgress(info),
      });
      toast(`${spec.label} warmed in cache`, { kind: 'success' });
      await refresh();
    } catch (err) {
      toast(`Could not download ${spec.label}`, {
        kind: 'error',
        description: err instanceof Error ? err.message : 'Check network connectivity or retry later.',
      });
    } finally {
      setLoadingId(null);
      setProgress(null);
    }
  };

  const handleDownloadOnnx = async (spec: OnnxInpaintModelSpec) => {
    setLoadingId(spec.id);
    setProgress({ progress: 2, label: `Downloading ${spec.label}…` });
    try {
      await downloadModelToCache(spec, (info) => setProgress(info));
      toast(`${spec.label} saved locally`, { kind: 'success', description: 'Ready for offline WebGPU/WASM inference.' });
      await refresh();
    } catch (err) {
      toast(`Could not download ${spec.label}`, {
        kind: 'error',
        description: err instanceof Error ? err.message : 'Download failed or blocked by CORS.',
      });
    } finally {
      setLoadingId(null);
      setProgress(null);
    }
  };

  const triggerImportOnnx = (target: OnnxInpaintModelSpec | 'custom') => {
    importTargetRef.current = target;
    fileInputRef.current?.click();
  };

  const handleFileSelected = async (file: File | undefined) => {
    if (!file) return;
    const target = importTargetRef.current;
    importTargetRef.current = null;
    try {
      const saved = await importLocalModelFile(
        file,
        target && target !== 'custom' ? target : undefined
      );
      toast(`Imported ${saved.label}`, {
        kind: 'success',
        description: `Saved to ${saved.backend.toUpperCase()} (${formatBytes(saved.sizeBytes)})`,
      });
      await refresh();
    } catch (err) {
      toast('Could not import .onnx file', {
        kind: 'error',
        description: err instanceof Error ? err.message : 'Invalid file.',
      });
    }
  };

  const handleExportEntry = async (id: string, filename?: string) => {
    try {
      await exportCachedModelToDisk(id, filename);
      toast('Exported cached model to disk', { kind: 'success' });
    } catch (err) {
      toast('Export failed', {
        kind: 'error',
        description: err instanceof Error ? err.message : 'Model blob not found in OPFS/IndexedDB.',
      });
    }
  };

  const handleDelete = async (id: string) => {
    await deleteCachedModel(id);
    toast('Removed cached entry', { kind: 'info' });
    await refresh();
  };

  const handleClearAll = async () => {
    await disposeAllPipelines();
    await disposeAllOnnxSessions();
    await clearAllCachedModels();
    toast('Cleared all cached models & RAM pipelines', { kind: 'success' });
    await refresh();
  };

  const handleDisposeRam = async () => {
    await disposeAllPipelines();
    toast('Disposed all active RAM pipelines', { kind: 'success' });
    await refresh();
  };

  const handleDisposeOnnxRam = async () => {
    await disposeAllOnnxSessions();
    toast('Freed all active ONNX RAM sessions', { kind: 'success' });
    await refresh();
  };

  const heap = getHeapEstimate();
  const entryMap = new Map(entries.map((e) => [e.id, e]));

  const capRow = (label: string, ok: boolean, detail?: string) => (
    <div className="flex items-center justify-between border-b border-[var(--border-subtle)] py-2.5 text-xs last:border-0">
      <span className="text-[var(--text-secondary)]">{label}</span>
      <span className="inline-flex items-center gap-2 font-medium text-[var(--text-primary)]">
        {detail && <span className="font-normal text-[var(--text-muted)] tabular-nums">{detail}</span>}
        {ok ? (
          <Check className="h-3.5 w-3.5 text-[var(--text-primary)]" />
        ) : (
          <Minus className="h-3.5 w-3.5 text-[var(--text-muted)]" />
        )}
      </span>
    </div>
  );

  return (
    <ToolShell
      title="Model Cache & Hardware Diagnostics"
      description="Inspect WebGPU, RAM, and browser storage; download online models or import local .onnx files into OPFS/IndexedDB for offline execution."
      badge="System"
      actions={
        <>
          <ActionButton variant="secondary" size="sm" onClick={() => void refresh()} icon={<RefreshCw className="h-3.5 w-3.5" />}>
            Refresh
          </ActionButton>
          <ActionButton variant="danger" size="sm" onClick={() => void handleClearAll()} icon={<Trash2 className="h-3.5 w-3.5" />}>
            Clear Cache
          </ActionButton>
        </>
      }
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".onnx"
        className="hidden"
        onChange={(e) => {
          void handleFileSelected(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      {/* Top KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Preferred Compute"
          value={caps ? caps.preferredBackend.toUpperCase() : 'Detecting…'}
          hint={caps?.webgpuAdapterName ?? (caps?.webgl2 ? 'WebGL2 available' : 'WASM CPU fallback')}
          icon={<Zap className="h-4 w-4" />}
        />
        <StatCard
          label="Device / Heap Memory"
          value={heap.deviceMemoryGB ? `${heap.deviceMemoryGB} GB` : heap.limitMB ? `${heap.limitMB} MB` : 'Unknown'}
          hint={heap.usedMB !== null ? `JS heap used: ${heap.usedMB} MB` : `${caps?.hardwareConcurrency ?? 4} CPU threads`}
          icon={<Cpu className="h-4 w-4" />}
        />
        <StatCard
          label="Cached Models"
          value={formatBytes(totalBytes)}
          hint={`${entries.length} registry entries · ${tfCaches.length} Cache API stores`}
          icon={<HardDrive className="h-4 w-4" />}
        />
        <StatCard
          label="Browser Storage Quota"
          value={quota ? `${(quota.quotaMB / 1024).toFixed(1)} GB` : 'Available'}
          hint={quota ? `${quota.usageMB} MB currently used` : 'OPFS / IndexedDB ready'}
          icon={<HardDrive className="h-4 w-4" />}
        />
      </div>

      {progress && (
        <SectionCard>
          <ProgressBar value={progress.progress} label={progress.label} />
        </SectionCard>
      )}

      {/* ONNX Local & Offline Models (WatermarkOut Inpainting) */}
      <SectionCard
        title="ONNX Local & Offline Models (WatermarkOut Inpainting)"
        subtitle="Download once when online or import a saved local .onnx file from disk for 100% offline WebGPU/WASM inpainting."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {activeOnnx.length > 0 && (
              <ActionButton variant="secondary" size="sm" onClick={() => void handleDisposeOnnxRam()}>
                Free ONNX RAM ({activeOnnx.length})
              </ActionButton>
            )}
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={() => triggerImportOnnx('custom')}
              icon={<FileUp className="h-3.5 w-3.5" />}
            >
              Import Custom .onnx
            </ActionButton>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {ONNX_INPAINT_MODELS.map((spec) => {
            const saved = entryMap.get(spec.id);
            const isLoading = loadingId === spec.id;
            const statusLabel = saved ? saved.backend.toUpperCase() : 'Not Saved';
            return (
              <div
                key={spec.id}
                className="flex flex-col justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-5"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
                        {spec.label}
                      </div>
                      <div className="mt-1 truncate font-mono text-xs text-[var(--text-muted)]">
                        {spec.filename}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-md px-2.5 py-0.5 text-xs font-medium ${
                        saved
                          ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                          : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2 text-xs text-[var(--text-secondary)] tabular-nums">
                    <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5">
                      ~{saved ? formatBytes(saved.sizeBytes) : `${spec.sizeMB} MB`}
                    </span>
                    <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5">
                      {spec.license}
                    </span>
                    <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5">
                      {spec.kind.toUpperCase()}
                    </span>
                  </div>
                  <p className="mt-3 text-[13px] leading-relaxed text-[var(--text-secondary)]">{spec.inputNote}</p>
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <ActionButton
                    variant={saved ? 'secondary' : 'primary'}
                    size="sm"
                    loading={isLoading}
                    disabled={loadingId !== null && !isLoading}
                    onClick={() => void handleDownloadOnnx(spec)}
                    icon={<Download className="h-3.5 w-3.5" />}
                  >
                    {saved ? 'Re-download' : 'Download Online & Save'}
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    disabled={loadingId !== null}
                    onClick={() => triggerImportOnnx(spec)}
                    icon={<FileUp className="h-3.5 w-3.5" />}
                  >
                    Import .onnx
                  </ActionButton>
                  {saved && (
                    <>
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        onClick={() => void handleExportEntry(spec.id, spec.filename)}
                        icon={<Save className="h-3.5 w-3.5" />}
                      >
                        Export
                      </ActionButton>
                      <ActionButton
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleDelete(spec.id)}
                        aria-label={`Delete ${spec.label}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </ActionButton>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </SectionCard>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        {/* Hardware capabilities */}
        <SectionCard title="Browser Capabilities" subtitle="Detected locally with zero telemetry">
          {caps ? (
            <div>
              {capRow('WebGPU', caps.webgpu, caps.webgpuMaxBufferMB ? `max ${caps.webgpuMaxBufferMB} MB` : undefined)}
              {capRow('WebGL2', caps.webgl2)}
              {capRow('WebAssembly + SIMD', caps.wasmSimd, caps.wasm ? 'WASM OK' : 'Unavailable')}
              {capRow('SharedArrayBuffer', caps.sharedArrayBuffer, caps.sharedArrayBuffer ? 'COOP/COEP' : 'Single-thread')}
              {capRow('WebCodecs VideoEncoder', caps.webcodecsEncoder)}
              {capRow('OPFS Storage', caps.opfs)}
              {capRow('IndexedDB', caps.indexedDB)}
              {capRow('FaceDetector API', caps.faceDetector)}
              {capRow('SpeechSynthesis', caps.speechSynthesis)}
              {capRow('File System Access', caps.fileSystemAccess)}
            </div>
          ) : (
            <div className="text-xs text-[var(--text-muted)]">Probing browser APIs…</div>
          )}
        </SectionCard>

        {/* Cached entries & RAM pipelines */}
        <SectionCard
          title="Cached Entries & Active RAM"
          subtitle="Manage downloaded blobs, export local weights, and free memory immediately"
          className="lg:col-span-2"
          actions={
            <div className="flex flex-wrap gap-2">
              {activeOnnx.length > 0 && (
                <ActionButton variant="secondary" size="sm" onClick={() => void handleDisposeOnnxRam()}>
                  Free ONNX RAM
                </ActionButton>
              )}
              {activePipes.length > 0 && (
                <ActionButton variant="secondary" size="sm" onClick={() => void handleDisposeRam()}>
                  Dispose {activePipes.length} RAM Pipeline{activePipes.length > 1 ? 's' : ''}
                </ActionButton>
              )}
            </div>
          }
        >
          {(activePipes.length > 0 || activeOnnx.length > 0) && (
            <div className="mb-4 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3.5">
              <div className="text-xs font-semibold text-[var(--text-primary)]">Loaded in RAM right now</div>
              <div className="mt-2 flex flex-wrap gap-2">
                {activePipes.map((p) => (
                  <span key={p.key} className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-mono text-[var(--text-primary)]">
                    {p.modelId} ({p.backend.toUpperCase()})
                  </span>
                ))}
                {activeOnnx.map((s) => (
                  <span key={s.key} className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-xs font-mono text-[var(--text-primary)]">
                    ONNX: {s.cacheId} ({s.backend.toUpperCase()})
                  </span>
                ))}
              </div>
            </div>
          )}

          {entries.length === 0 && tfCaches.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-10 text-center text-sm text-[var(--text-secondary)]">
              No models cached yet. All instant offline tools work immediately; optional AI models download only when requested, imported from disk, or pre-warmed below.
            </div>
          ) : (
            <div className="space-y-2.5">
              {entries.map((entry) => {
                const canExport = entry.metadata?.source !== 'transformers-browser-cache';
                return (
                  <div
                    key={entry.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-[var(--text-primary)]">{entry.label}</div>
                      <div className="mt-0.5 text-xs text-[var(--text-secondary)] tabular-nums">
                        {entry.backend.toUpperCase()} · {formatBytes(entry.sizeBytes)}
                        {entry.hfId ? ` · ${entry.hfId}` : ''}
                        {typeof entry.metadata?.source === 'string' ? ` · ${entry.metadata.source}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {canExport && (
                        <ActionButton
                          variant="ghost"
                          size="sm"
                          onClick={() => void handleExportEntry(entry.id)}
                          title="Export cached model to disk"
                        >
                          <Save className="h-3.5 w-3.5" />
                        </ActionButton>
                      )}
                      <ActionButton variant="ghost" size="sm" onClick={() => void handleDelete(entry.id)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </ActionButton>
                    </div>
                  </div>
                );
              })}
              {tfCaches.map((c) => (
                <div
                  key={c.cacheName}
                  className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-2.5 text-xs"
                >
                  <span className="truncate font-mono text-[var(--text-secondary)]">{c.cacheName}</span>
                  <span className="tabular-nums text-[var(--text-muted)]">
                    {c.entryCount} files · ~{c.estimatedMB} MB
                  </span>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>

      {/* Recommended Model Catalog */}
      <SectionCard
        title="Recommended Compact Models (23–120 MB)"
        subtitle="Quantized ONNX weights compatible with @huggingface/transformers WebGPU/WASM"
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {RECOMMENDED_MODEL_LIST.map((spec) => {
            const isCached = entryMap.has(spec.id);
            const isLoading = loadingId === spec.id;
            return (
              <div
                key={spec.id}
                className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">{spec.label}</div>
                      <div className="mt-0.5 font-mono text-xs text-[var(--text-muted)]">{spec.hfId}</div>
                    </div>
                    <span className="shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                      ~{spec.sizeMB} MB
                    </span>
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-1.5 text-xs">
                    <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)]">
                      {spec.task}
                    </span>
                    <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[var(--text-secondary)]">
                      {spec.license}
                    </span>
                    {isCached && (
                      <span className="rounded-md bg-[var(--accent)] px-2 py-0.5 font-medium text-[var(--accent-contrast)]">
                        Cached
                      </span>
                    )}
                  </div>
                  <p className="mt-2.5 text-[13px] leading-relaxed text-[var(--text-secondary)]">{spec.fallbackNote}</p>
                </div>
                <div className="flex justify-end">
                  <ActionButton
                    variant={isCached ? 'secondary' : 'primary'}
                    size="sm"
                    loading={isLoading}
                    disabled={loadingId !== null && !isLoading}
                    onClick={() => void handleWarmModel(spec)}
                    icon={<Download className="h-3.5 w-3.5" />}
                  >
                    {isCached ? 'Reload' : 'Pre-warm'}
                  </ActionButton>
                </div>
              </div>
            );
          })}
        </div>
      </SectionCard>
    </ToolShell>
  );
}
