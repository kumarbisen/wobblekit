import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Code2,
  Download,
  FolderOpen,
  GitFork,
  Layers,
  Unlink,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  SectionCard,
  StatCard,
  Tabs,
  ToolShell,
  downloadText,
  useToast,
} from '../../../core';
import {
  CLUSTER_COLORS,
  IGNORE_DIRS,
  SUPPORTED_EXT_RX,
  analyzeCodebase,
  buildDemoCodebaseFiles,
  exportGraphSvg,
  exportMermaidDiagram,
  layoutArchitectureGraph,
  type ParsedModule,
} from './engine';

type XrayTab = 'graph' | 'diagnostics' | 'table';

interface DirHandleLike {
  name: string;
  values: () => AsyncIterable<FileSystemHandleLike>;
}
interface FileSystemHandleLike {
  kind: 'file' | 'directory';
  name: string;
  getFile?: () => Promise<File>;
  values?: () => AsyncIterable<FileSystemHandleLike>;
}

const MAX_FILES = 220;

async function readDirectoryHandle(
  dir: DirHandleLike,
  prefix = '',
  out: { path: string; content: string }[] = []
): Promise<{ path: string; content: string }[]> {
  for await (const entry of dir.values()) {
    if (out.length >= MAX_FILES) break;
    if (entry.kind === 'directory') {
      if (IGNORE_DIRS.has(entry.name) || entry.name.startsWith('.')) continue;
      if (entry.values) {
        await readDirectoryHandle(
          entry as DirHandleLike,
          prefix ? `${prefix}/${entry.name}` : entry.name,
          out
        );
      }
    } else if (entry.kind === 'file' && SUPPORTED_EXT_RX.test(entry.name) && entry.getFile) {
      const file = await entry.getFile();
      if (file.size > 350_000) continue;
      const content = await file.text();
      out.push({ path: prefix ? `${prefix}/${entry.name}` : entry.name, content });
    }
  }
  return out;
}

export default function CodebaseXrayTool() {
  const { toast } = useToast();
  const folderInputRef = useRef<HTMLInputElement>(null);

  const [tab, setTab] = useState<XrayTab>('graph');
  const [repoLabel, setRepoLabel] = useState('demo-saas-app');
  const [rawFiles, setRawFiles] = useState<{ path: string; content: string }[]>(() =>
    buildDemoCodebaseFiles()
  );
  const [layoutMode, setLayoutMode] = useState<'force' | 'layered'>('force');
  const [selectedPath, setSelectedPath] = useState<string | null>('src/core/engine.ts');
  const [clusterFilter, setClusterFilter] = useState<string>('all');
  const [tableSort, setTableSort] = useState<'complexity' | 'fanIn' | 'fanOut' | 'locCode'>('complexity');
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [draggingPan, setDraggingPan] = useState<{ sx: number; sy: number; ox: number; oy: number } | null>(null);
  const [scanning, setScanning] = useState(false);

  const analysis = useMemo(() => analyzeCodebase(rawFiles), [rawFiles]);

  const positions = useMemo(
    () => layoutArchitectureGraph(analysis, layoutMode),
    [analysis, layoutMode]
  );

  const posMap = useMemo(() => new Map(positions.map((p) => [p.path, p])), [positions]);
  const modMap = useMemo(() => new Map(analysis.modules.map((m) => [m.path, m])), [analysis]);
  const selectedMod = selectedPath ? modMap.get(selectedPath) ?? null : null;

  const mermaidText = useMemo(() => exportMermaidDiagram(analysis), [analysis]);

  const visibleModules = useMemo(
    () =>
      clusterFilter === 'all'
        ? analysis.modules
        : analysis.modules.filter((m) => m.cluster === clusterFilter),
    [analysis.modules, clusterFilter]
  );
  const visibleSet = useMemo(() => new Set(visibleModules.map((m) => m.path)), [visibleModules]);

  const sortedModules = useMemo(
    () => [...visibleModules].sort((a, b) => b[tableSort] - a[tableSort]),
    [visibleModules, tableSort]
  );

  useEffect(() => {
    if (selectedPath && !modMap.has(selectedPath)) {
      setSelectedPath(analysis.modules[0]?.path ?? null);
    }
  }, [analysis.modules, modMap, selectedPath]);

  const handleOpenFolderPicker = async () => {
    const win = window as unknown as { showDirectoryPicker?: () => Promise<DirHandleLike> };
    if (!win.showDirectoryPicker) {
      folderInputRef.current?.click();
      return;
    }
    try {
      const handle = await win.showDirectoryPicker();
      setScanning(true);
      const files = await readDirectoryHandle(handle);
      if (files.length === 0) {
        toast('No supported source files (JS/TS/PY/RS/GO) found in folder', { kind: 'info' });
      } else {
        setRepoLabel(handle.name);
        setRawFiles(files);
        setSelectedPath(files[0]?.path ?? null);
        setZoom(1);
        setPan({ x: 0, y: 0 });
        toast(`Scanned ${files.length} source files from ${handle.name}`, { kind: 'success' });
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        toast('Folder picker unavailable — use Select Files fallback', { kind: 'info' });
        folderInputRef.current?.click();
      }
    } finally {
      setScanning(false);
    }
  };

  const handleFallbackInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    e.target.value = '';
    if (!fileList || fileList.length === 0) return;
    setScanning(true);
    try {
      const out: { path: string; content: string }[] = [];
      let root = 'local-folder';
      for (const f of Array.from(fileList)) {
        if (out.length >= MAX_FILES) break;
        const rel = (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
        const parts = rel.split('/');
        if (parts.some((p) => IGNORE_DIRS.has(p))) continue;
        if (!SUPPORTED_EXT_RX.test(f.name) || f.size > 350_000) continue;
        if (parts.length > 1) root = parts[0];
        const content = await f.text();
        out.push({ path: parts.length > 1 ? parts.slice(1).join('/') : rel, content });
      }
      if (out.length === 0) {
        toast('No supported source files found', { kind: 'info' });
      } else {
        setRepoLabel(root);
        setRawFiles(out);
        setSelectedPath(out[0]?.path ?? null);
        toast(`Parsed ${out.length} files locally in RAM`, { kind: 'success' });
      }
    } finally {
      setScanning(false);
    }
  };

  const handleLoadDemo = () => {
    setRepoLabel('demo-saas-app');
    setRawFiles(buildDemoCodebaseFiles());
    setSelectedPath('src/core/engine.ts');
    setClusterFilter('all');
    setZoom(1);
    setPan({ x: 0, y: 0 });
    toast('Loaded interconnected demo architecture (includes cycle, god module & orphan)', { kind: 'info' });
  };

  const handleExportSvg = () => {
    const svg = exportGraphSvg(analysis, positions);
    downloadText(svg, `${repoLabel}-architecture.svg`, 'image/svg+xml');
    toast('Exported architecture SVG', { kind: 'success' });
  };

  const handleExportJson = () => {
    const json = JSON.stringify({ repo: repoLabel, analyzedAt: new Date().toISOString(), ...analysis }, null, 2);
    downloadText(json, `${repoLabel}-xray.json`, 'application/json');
    toast('Exported architecture JSON report', { kind: 'success' });
  };

  const renderBadge = (m: ParsedModule) => (
    <div className="flex flex-wrap gap-1">
      {m.inCycle && (
        <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-400">
          CYCLE
        </span>
      )}
      {m.isGodModule && (
        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-400">
          GOD
        </span>
      )}
      {m.isOrphan && (
        <span className="rounded bg-slate-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
          ORPHAN
        </span>
      )}
    </div>
  );

  return (
    <ToolShell
      title="Codebase Architecture X-Ray"
      description="Open any local folder (JS/TS/PY/RS/GO) inside browser RAM to map dependencies, detect circular imports, god modules & orphans, estimate cyclomatic complexity, and export Mermaid/SVG/JSON diagrams."
      badge="100% Local Repo Audit"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Repo"
      actions={
        <div className="flex flex-wrap gap-2">
          <ActionButton
            variant="secondary"
            size="sm"
            loading={scanning}
            onClick={() => void handleOpenFolderPicker()}
            icon={<FolderOpen className="h-3.5 w-3.5" />}
          >
            Open Folder
          </ActionButton>
          <input
            ref={folderInputRef}
            type="file"
            multiple
            webkitdirectory=""
            className="hidden"
            onChange={(e) => void handleFallbackInput(e)}
          />
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={handleExportSvg}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            SVG
          </ActionButton>
          <ActionButton
            variant="primary"
            size="sm"
            onClick={handleExportJson}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            JSON Report
          </ActionButton>
        </div>
      }
    >
      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <StatCard label="Source Modules" value={analysis.modules.length} hint={repoLabel} icon={<Code2 className="h-4 w-4" />} />
        <StatCard label="Lines of Code" value={analysis.totalLoc.toLocaleString()} hint={`Avg cc ${analysis.avgComplexity}`} icon={<Layers className="h-4 w-4" />} />
        <StatCard label="Import Edges" value={analysis.edges.length} hint={`${analysis.clusters.length} clusters`} icon={<GitFork className="h-4 w-4" />} />
        <StatCard
          label="Circular Deps"
          value={analysis.cycles.length}
          hint={analysis.cycles.length > 0 ? 'Cycles detected!' : 'Acyclic graph'}
          icon={<AlertTriangle className="h-4 w-4" />}
        />
        <StatCard
          label="Orphans / God"
          value={`${analysis.orphans.length} / ${analysis.godModules.length}`}
          hint="Unused / high-coupling"
          icon={<Unlink className="h-4 w-4" />}
        />
      </div>

      {/* Tabs & Cluster Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs<XrayTab>
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'graph', label: 'Dependency Graph', badge: analysis.edges.length },
            { id: 'diagnostics', label: 'Diagnostics & Mermaid', badge: analysis.cycles.length + analysis.godModules.length + analysis.orphans.length },
            { id: 'table', label: 'Files & Complexity', badge: analysis.modules.length },
          ]}
        />
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setClusterFilter('all')}
            className={`cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] ${
              clusterFilter === 'all'
                ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
            }`}
          >
            All ({analysis.modules.length})
          </button>
          {analysis.clusters.map((c) => (
            <button
              key={c.name}
              type="button"
              onClick={() => setClusterFilter(c.name)}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] capitalize ${
                clusterFilter === c.name
                  ? 'border-indigo-500 bg-indigo-500/15 text-[var(--text-primary)]'
                  : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
              }`}
            >
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: c.color }} />
              {c.name} ({c.count})
            </button>
          ))}
        </div>
      </div>

      {/* TAB 1: DEPENDENCY GRAPH */}
      {tab === 'graph' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <SectionCard
            title="Interactive Architecture Graph"
            subtitle="Red edges = circular dependencies • Amber ring = god module • Click node to inspect"
            className="lg:col-span-2"
            actions={
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setLayoutMode('force')}
                  className={`cursor-pointer rounded border px-2 py-1 text-[11px] font-medium ${
                    layoutMode === 'force'
                      ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  Force
                </button>
                <button
                  type="button"
                  onClick={() => setLayoutMode('layered')}
                  className={`cursor-pointer rounded border px-2 py-1 text-[11px] font-medium ${
                    layoutMode === 'layered'
                      ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  Layered
                </button>
                <ActionButton variant="ghost" size="sm" onClick={() => setZoom((z) => Math.max(0.4, z * 0.85))} icon={<ZoomOut className="h-3.5 w-3.5" />} />
                <ActionButton variant="ghost" size="sm" onClick={() => setZoom((z) => Math.min(2.6, z * 1.18))} icon={<ZoomIn className="h-3.5 w-3.5" />} />
              </div>
            }
          >
            <div className="h-[480px] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-slate-950">
              <svg
                viewBox="-390 -280 780 560"
                className="h-full w-full cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => {
                  if ((e.target as Element).tagName === 'svg') {
                    setDraggingPan({ sx: e.clientX, sy: e.clientY, ox: pan.x, oy: pan.y });
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }
                }}
                onPointerMove={(e) => {
                  if (!draggingPan) return;
                  setPan({
                    x: draggingPan.ox + (e.clientX - draggingPan.sx) / zoom,
                    y: draggingPan.oy + (e.clientY - draggingPan.sy) / zoom,
                  });
                }}
                onPointerUp={() => setDraggingPan(null)}
                onWheel={(e) => {
                  e.preventDefault();
                  setZoom((z) => Math.max(0.4, Math.min(2.6, z * (e.deltaY < 0 ? 1.1 : 0.9))));
                }}
              >
                <defs>
                  <marker id="xray-arrow" markerWidth="7" markerHeight="6" refX="19" refY="3" orient="auto">
                    <polygon points="0 0, 7 3, 0 6" fill="#64748b" />
                  </marker>
                  <marker id="xray-arrow-cycle" markerWidth="7" markerHeight="6" refX="19" refY="3" orient="auto">
                    <polygon points="0 0, 7 3, 0 6" fill="#f43f5e" />
                  </marker>
                </defs>
                <g transform={`scale(${zoom}) translate(${pan.x}, ${pan.y})`}>
                  {analysis.edges.map((e, i) => {
                    if (!visibleSet.has(e.source) || !visibleSet.has(e.target)) return null;
                    const a = posMap.get(e.source);
                    const b = posMap.get(e.target);
                    if (!a || !b) return null;
                    const active = selectedPath === e.source || selectedPath === e.target;
                    return (
                      <line
                        key={i}
                        x1={a.x}
                        y1={a.y}
                        x2={b.x}
                        y2={b.y}
                        stroke={e.isCycle ? '#f43f5e' : active ? '#818cf8' : '#475569'}
                        strokeWidth={e.isCycle ? 2.4 : active ? 2 : 1.1}
                        strokeOpacity={e.isCycle || active ? 0.95 : 0.45}
                        strokeDasharray={e.isCycle ? '5 3' : undefined}
                        markerEnd={e.isCycle ? 'url(#xray-arrow-cycle)' : 'url(#xray-arrow)'}
                      />
                    );
                  })}
                  {visibleModules.map((m) => {
                    const p = posMap.get(m.path);
                    if (!p) return null;
                    const isSel = m.path === selectedPath;
                    const r = Math.min(24, 11 + (m.fanIn + m.fanOut) * 1.7);
                    const fill = CLUSTER_COLORS[m.cluster] ?? '#94a3b8';
                    const stroke = isSel
                      ? '#ffffff'
                      : m.inCycle
                        ? '#f43f5e'
                        : m.isGodModule
                          ? '#f59e0b'
                          : '#0f172a';
                    return (
                      <g
                        key={m.path}
                        transform={`translate(${p.x}, ${p.y})`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setSelectedPath(m.path);
                        }}
                        className="cursor-pointer"
                      >
                        <circle
                          r={isSel ? r + 3 : r}
                          fill={fill}
                          stroke={stroke}
                          strokeWidth={isSel || m.inCycle || m.isGodModule ? 2.6 : 1.5}
                          fillOpacity={m.isOrphan ? 0.5 : 0.92}
                        />
                        <text
                          y={r + 13}
                          textAnchor="middle"
                          fontSize="10"
                          fill={isSel ? '#f8fafc' : '#cbd5e1'}
                          className="select-none"
                        >
                          {m.name}
                        </text>
                      </g>
                    );
                  })}
                </g>
              </svg>
            </div>
          </SectionCard>

          <SectionCard
            title={selectedMod ? selectedMod.name : 'Module Inspector'}
            subtitle={selectedMod ? selectedMod.path : 'Click any node to inspect'}
          >
            {selectedMod ? (
              <div className="space-y-3 text-xs">
                {renderBadge(selectedMod)}
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg bg-[var(--bg-elevated)] p-2.5">
                    <div className="text-[10px] text-[var(--text-muted)]">LOC (Code)</div>
                    <div className="text-base font-bold tabular-nums text-[var(--text-primary)]">{selectedMod.locCode}</div>
                  </div>
                  <div className="rounded-lg bg-[var(--bg-elevated)] p-2.5">
                    <div className="text-[10px] text-[var(--text-muted)]">Complexity</div>
                    <div className="text-base font-bold tabular-nums text-[var(--text-primary)]">{selectedMod.complexity}</div>
                  </div>
                  <div className="rounded-lg bg-[var(--bg-elevated)] p-2.5">
                    <div className="text-[10px] text-[var(--text-muted)]">Fan-In / Out</div>
                    <div className="text-base font-bold tabular-nums text-[var(--text-primary)]">
                      {selectedMod.fanIn} / {selectedMod.fanOut}
                    </div>
                  </div>
                  <div className="rounded-lg bg-[var(--bg-elevated)] p-2.5">
                    <div className="text-[10px] text-[var(--text-muted)]">Instability</div>
                    <div className="text-base font-bold tabular-nums text-[var(--text-primary)]">{selectedMod.instability}</div>
                  </div>
                </div>

                <div>
                  <div className="mb-1 font-semibold text-[var(--text-secondary)]">Exports ({selectedMod.exports.length})</div>
                  <div className="flex flex-wrap gap-1">
                    {selectedMod.exports.length === 0 ? (
                      <span className="text-[var(--text-muted)]">None detected</span>
                    ) : (
                      selectedMod.exports.map((ex) => (
                        <span key={ex} className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                          {ex}
                        </span>
                      ))
                    )}
                  </div>
                </div>

                <div>
                  <div className="mb-1 font-semibold text-[var(--text-secondary)]">Depends On ({selectedMod.resolvedDeps.length})</div>
                  <div className="space-y-1">
                    {selectedMod.resolvedDeps.length === 0 ? (
                      <span className="text-[var(--text-muted)]">Leaf module (no internal imports)</span>
                    ) : (
                      selectedMod.resolvedDeps.map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setSelectedPath(d)}
                          className="block w-full cursor-pointer truncate rounded bg-[var(--bg-elevated)] px-2 py-1 text-left font-mono text-[11px] text-sky-400 hover:bg-sky-500/10"
                        >
                          → {d}
                        </button>
                      ))
                    )}
                  </div>
                </div>

                <div>
                  <div className="mb-1 font-semibold text-[var(--text-secondary)]">Imported By ({selectedMod.dependents.length})</div>
                  <div className="space-y-1">
                    {selectedMod.dependents.length === 0 ? (
                      <span className="text-[var(--text-muted)]">No internal dependents</span>
                    ) : (
                      selectedMod.dependents.map((d) => (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setSelectedPath(d)}
                          className="block w-full cursor-pointer truncate rounded bg-[var(--bg-elevated)] px-2 py-1 text-left font-mono text-[11px] text-emerald-400 hover:bg-emerald-500/10"
                        >
                          ← {d}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-[var(--text-muted)]">Select a module node in the graph.</div>
            )}
          </SectionCard>
        </div>
      )}

      {/* TAB 2: DIAGNOSTICS & MERMAID */}
      {tab === 'diagnostics' && (
        <div className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <SectionCard title="Circular Dependencies" subtitle="Detected via Tarjan SCC">
              {analysis.cycles.length === 0 ? (
                <p className="text-xs text-emerald-400">Zero circular dependencies found.</p>
              ) : (
                <div className="space-y-2">
                  {analysis.cycles.map((cycle, i) => (
                    <div key={i} className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
                      <div className="mb-1 font-semibold">Cycle #{i + 1}</div>
                      <div className="font-mono text-[11px]">{cycle.join(' ⇄ ')}</div>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>

            <SectionCard title="God Modules / Hotspots" subtitle="High coupling or complexity">
              {analysis.godModules.length === 0 ? (
                <p className="text-xs text-emerald-400">No overloaded god modules flagged.</p>
              ) : (
                <div className="space-y-2">
                  {analysis.godModules.map((m) => (
                    <button
                      key={m.path}
                      type="button"
                      onClick={() => {
                        setSelectedPath(m.path);
                        setTab('graph');
                      }}
                      className="block w-full cursor-pointer rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-left text-xs text-amber-300"
                    >
                      <div className="font-semibold">{m.path}</div>
                      <div className="text-[11px] opacity-85">
                        Fan-in {m.fanIn} • Fan-out {m.fanOut} • CC {m.complexity}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </SectionCard>

            <SectionCard title="Orphan Files" subtitle="Zero imports & zero dependents">
              {analysis.orphans.length === 0 ? (
                <p className="text-xs text-emerald-400">No orphaned files detected.</p>
              ) : (
                <div className="space-y-2">
                  {analysis.orphans.map((m) => (
                    <div key={m.path} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-xs">
                      <div className="font-mono font-medium text-[var(--text-primary)]">{m.path}</div>
                      <div className="text-[11px] text-[var(--text-muted)]">{m.locCode} LOC • Exports: {m.exports.join(', ') || 'none'}</div>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </div>

          <SectionCard
            title="Mermaid Flowchart Export"
            subtitle="Paste into GitHub README, Notion, or Docs"
            actions={
              <div className="flex gap-2">
                <CopyButton text={mermaidText} label="Copy Mermaid" />
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    downloadText(mermaidText, `${repoLabel}-architecture.mmd`, 'text/plain');
                    toast('Downloaded Mermaid diagram', { kind: 'success' });
                  }}
                  icon={<Download className="h-3.5 w-3.5" />}
                >
                  .mmd
                </ActionButton>
              </div>
            }
          >
            <pre className="max-h-72 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-slate-950 p-3 font-mono text-[11px] text-slate-300 studio-scrollbar">
              {mermaidText}
            </pre>
          </SectionCard>
        </div>
      )}

      {/* TAB 3: FILES & HEATMAP TABLE */}
      {tab === 'table' && (
        <SectionCard
          title="Module Metrics & Complexity Heatmap"
          actions={
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-[var(--text-secondary)]">Sort:</span>
              {([
                ['complexity', 'Complexity'],
                ['fanIn', 'Fan-In'],
                ['fanOut', 'Fan-Out'],
                ['locCode', 'LOC'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTableSort(key)}
                  className={`cursor-pointer rounded border px-2 py-0.5 text-[11px] ${
                    tableSort === key
                      ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                      : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          }
        >
          <div className="max-h-[480px] overflow-auto rounded-xl border border-[var(--border-subtle)] studio-scrollbar">
            <table className="min-w-full divide-y divide-[var(--border-subtle)] text-left text-xs">
              <thead className="sticky top-0 bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                <tr>
                  <th className="px-3 py-2 font-semibold">File</th>
                  <th className="px-3 py-2 font-semibold">Cluster</th>
                  <th className="px-3 py-2 text-right font-semibold">LOC</th>
                  <th className="px-3 py-2 text-right font-semibold">Complexity</th>
                  <th className="px-3 py-2 text-right font-semibold">In / Out</th>
                  <th className="px-3 py-2 text-right font-semibold">Instab.</th>
                  <th className="px-3 py-2 font-semibold">Flags</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {sortedModules.map((m) => {
                  const heat = Math.min(1, m.complexity / 20);
                  return (
                    <tr
                      key={m.path}
                      onClick={() => {
                        setSelectedPath(m.path);
                        setTab('graph');
                      }}
                      className="cursor-pointer hover:bg-[var(--bg-elevated)]/60"
                    >
                      <td className="px-3 py-2 font-mono text-[var(--text-primary)]">{m.path}</td>
                      <td className="px-3 py-2">
                        <span className="inline-flex items-center gap-1.5 capitalize text-[var(--text-secondary)]">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: CLUSTER_COLORS[m.cluster] }} />
                          {m.cluster}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{m.locCode}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        <span
                          className="rounded px-1.5 py-0.5 font-mono font-semibold"
                          style={{
                            backgroundColor: `rgba(244, 63, 94, ${0.08 + heat * 0.32})`,
                            color: heat > 0.55 ? '#fda4af' : 'inherit',
                          }}
                        >
                          {m.complexity}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {m.fanIn} / {m.fanOut}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{m.instability}</td>
                      <td className="px-3 py-2">{renderBadge(m)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </SectionCard>
      )}
    </ToolShell>
  );
}
