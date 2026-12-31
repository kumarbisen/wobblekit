import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Fingerprint,
  Maximize2,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  DataTable,
  downloadBlob,
  downloadText,
  DropZone,
  exportCsv,
  formatBytes,
  SectionCard,
  StatCard,
  Tabs,
  ToolShell,
  useToast,
} from '../../../../core';
import { dxfToSvg, generateDemoFloorplanDxf, parseDxfAscii, type DxfDrawing } from './dxfParser';
import { findDuplicateGroups, hashBlobAll, type FileHashEntry } from './hashUtils';

type ToolTab = 'hash' | 'dxf';

export default function FileChecksumDxfTool() {
  const { toast } = useToast();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ active: boolean; x: number; y: number }>({ active: false, x: 0, y: 0 });

  const [tab, setTab] = useState<ToolTab>('hash');

  // Hash state
  const [entries, setEntries] = useState<FileHashEntry[]>([]);
  const [hashing, setHashing] = useState(false);
  const [expectedHash, setExpectedHash] = useState('');

  // DXF state
  const [drawing, setDrawing] = useState<DxfDrawing | null>(null);
  const [dxfName, setDxfName] = useState('');
  const [hiddenLayers, setHiddenLayers] = useState<Set<string>>(new Set());
  const [showGrid, setShowGrid] = useState(true);
  const [view, setView] = useState({ zoom: 1, panX: 0, panY: 0 });
  const [cursorWorld, setCursorWorld] = useState<{ x: number; y: number } | null>(null);

  const handleHashFiles = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setHashing(true);
      try {
        const next: FileHashEntry[] = [];
        for (let i = 0; i < files.length; i++) {
          const f = files[i];
          next.push(await hashBlobAll(f, f.name, `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`));
        }
        setEntries((prev) => [...prev, ...next]);
        toast(`Computed hashes for ${next.length} file${next.length === 1 ? '' : 's'}`, { kind: 'success' });
      } catch (err) {
        toast('Hashing failed', {
          description: err instanceof Error ? err.message : 'Web Crypto error',
          kind: 'error',
        });
      } finally {
        setHashing(false);
      }
    },
    [toast]
  );

  const loadDxfText = useCallback(
    (text: string, name: string) => {
      try {
        const parsed = parseDxfAscii(text);
        setDrawing(parsed);
        setDxfName(name);
        setHiddenLayers(new Set());
        setView({ zoom: 1, panX: 0, panY: 0 });
        setTab('dxf');
        toast(`Parsed ${parsed.entities.length} DXF entities`, {
          description: `${parsed.layers.length} layer(s) detected`,
          kind: 'success',
        });
      } catch (err) {
        toast('Could not parse DXF', {
          description: err instanceof Error ? err.message : 'Only ASCII DXF is supported',
          kind: 'error',
        });
      }
    },
    [toast]
  );

  const handleLoadDemo = useCallback(async () => {
    if (tab === 'hash') {
      const sharedContent = 'wobblekit duplicate integrity payload\n'.repeat(120);
      const uniqueContent = 'wobblekit unique release asset v2\n'.repeat(80);
      const files: [string, string][] = [
        ['release-bundle.txt', sharedContent],
        ['release-bundle-copy.txt', sharedContent],
        ['backup/release-bundle.txt', sharedContent],
        ['release-notes-v2.txt', uniqueContent],
      ];
      setHashing(true);
      try {
        const hashed = await Promise.all(
          files.map(([name, body], i) => hashBlobAll(new Blob([body], { type: 'text/plain' }), name, `demo-${i}`))
        );
        setEntries(hashed);
        setExpectedHash(hashed[0].sha256);
        toast('Loaded 4 demo files (3 byte-identical duplicates)', { kind: 'success' });
      } finally {
        setHashing(false);
      }
    } else {
      loadDxfText(generateDemoFloorplanDxf(), 'studio-floorplan-demo.dxf');
    }
  }, [loadDxfText, tab, toast]);

  const dupGroups = useMemo(() => findDuplicateGroups(entries), [entries]);
  const wastedBytes = useMemo(() => dupGroups.reduce((s, g) => s + g.wastedBytes, 0), [dupGroups]);

  const normalizedExpected = expectedHash.trim().toLowerCase().replace(/\s+/g, '');
  const detectedAlgo =
    normalizedExpected.length === 8
      ? 'CRC32'
      : normalizedExpected.length === 40
        ? 'SHA-1'
        : normalizedExpected.length === 64
          ? 'SHA-256'
          : normalizedExpected.length === 128
            ? 'SHA-512'
            : null;

  const verifyMatch = (entry: FileHashEntry): boolean | null => {
    if (!normalizedExpected) return null;
    if (detectedAlgo === 'CRC32') return entry.crc32 === normalizedExpected;
    if (detectedAlgo === 'SHA-1') return entry.sha1 === normalizedExpected;
    if (detectedAlgo === 'SHA-256') return entry.sha256 === normalizedExpected;
    if (detectedAlgo === 'SHA-512') return entry.sha512 === normalizedExpected;
    return null;
  };

  // DXF canvas renderer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !drawing || tab !== 'dxf') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const isDark = document.documentElement.classList.contains('dark');
    const bg = isDark ? '#09090b' : '#ffffff';
    const ink = isDark ? '#fafafa' : '#0a0a0a';
    const midInk = isDark ? '#a1a1aa' : '#525252';
    const gridInk = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.07)';

    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    const { minX, maxY, width, height } = drawing.bounds;
    const padPx = 48;
    const baseScale = Math.min(
      (w - padPx * 2) / Math.max(1, width),
      (h - padPx * 2) / Math.max(1, height)
    );
    const scale = baseScale * view.zoom;
    const cx = w / 2 + view.panX;
    const cy = h / 2 + view.panY;
    const worldCx = minX + width / 2;
    const worldCy = maxY - height / 2;

    const toPx = (wx: number, wy: number): [number, number] => [
      cx + (wx - worldCx) * scale,
      cy - (wy - worldCy) * scale,
    ];

    // Grid
    if (showGrid) {
      ctx.strokeStyle = gridInk;
      ctx.lineWidth = 1;
      const stepPx = Math.max(24, Math.min(80, 48 * view.zoom));
      for (let gx = ((cx % stepPx) + stepPx) % stepPx; gx < w; gx += stepPx) {
        ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
      }
      for (let gy = ((cy % stepPx) + stepPx) % stepPx; gy < h; gy += stepPx) {
        ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
      }
    }

    for (const e of drawing.entities) {
      if (hiddenLayers.has(e.layer)) continue;
      const upper = e.layer.toUpperCase();
      ctx.save();
      if (upper.includes('DIM')) {
        ctx.strokeStyle = midInk;
        ctx.lineWidth = 1;
        ctx.setLineDash([5, 4]);
      } else if (upper.includes('DOOR') || upper.includes('FURN')) {
        ctx.strokeStyle = midInk;
        ctx.lineWidth = 1.4;
      } else {
        ctx.strokeStyle = ink;
        ctx.lineWidth = 2;
      }

      if (e.type === 'LINE') {
        const [x1, y1] = toPx(e.x1, e.y1);
        const [x2, y2] = toPx(e.x2, e.y2);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      } else if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE') {
        ctx.beginPath();
        e.points.forEach(([px, py], idx) => {
          const [sx, sy] = toPx(px, py);
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        if (e.closed) ctx.closePath();
        ctx.stroke();
      } else if (e.type === 'CIRCLE') {
        const [sx, sy] = toPx(e.cx, e.cy);
        ctx.beginPath(); ctx.arc(sx, sy, Math.max(1, e.r * scale), 0, Math.PI * 2); ctx.stroke();
      } else if (e.type === 'ARC') {
        const [sx, sy] = toPx(e.cx, e.cy);
        // DXF angles are CCW from +X; canvas Y is inverted so flip angles
        ctx.beginPath();
        ctx.arc(
          sx,
          sy,
          Math.max(1, e.r * scale),
          (-e.endAngle * Math.PI) / 180,
          (-e.startAngle * Math.PI) / 180
        );
        ctx.stroke();
      } else if (e.type === 'POINT') {
        const [sx, sy] = toPx(e.x, e.y);
        ctx.fillStyle = ink;
        ctx.fillRect(sx - 2, sy - 2, 4, 4);
      } else if (e.type === 'TEXT') {
        const [sx, sy] = toPx(e.x, e.y);
        ctx.fillStyle = upper.includes('DIM') ? midInk : ink;
        ctx.font = `${Math.max(9, Math.min(28, e.height * scale))}px Inter, sans-serif`;
        ctx.fillText(e.text, sx, sy);
      }
      ctx.restore();
    }
  }, [drawing, hiddenLayers, showGrid, tab, view]);

  const handleCanvasMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || !drawing) return;
    const rect = canvas.getBoundingClientRect();

    if (dragRef.current.active) {
      const dx = (e.clientX - dragRef.current.x) * (canvas.width / rect.width);
      const dy = (e.clientY - dragRef.current.y) * (canvas.height / rect.height);
      dragRef.current.x = e.clientX;
      dragRef.current.y = e.clientY;
      setView((v) => ({ ...v, panX: v.panX + dx, panY: v.panY + dy }));
      return;
    }

    const px = ((e.clientX - rect.left) / rect.width) * canvas.width;
    const py = ((e.clientY - rect.top) / rect.height) * canvas.height;
    const baseScale = Math.min(
      (canvas.width - 96) / Math.max(1, drawing.bounds.width),
      (canvas.height - 96) / Math.max(1, drawing.bounds.height)
    );
    const scale = baseScale * view.zoom;
    const worldCx = drawing.bounds.minX + drawing.bounds.width / 2;
    const worldCy = drawing.bounds.maxY - drawing.bounds.height / 2;
    setCursorWorld({
      x: Math.round((worldCx + (px - canvas.width / 2 - view.panX) / scale) * 100) / 100,
      y: Math.round((worldCy - (py - canvas.height / 2 - view.panY) / scale) * 100) / 100,
    });
  };

  const handleExportPng = () => {
    const c = canvasRef.current;
    if (!c) return;
    c.toBlob((b) => {
      if (b) downloadBlob(b, `${dxfName || 'drawing'}.png`);
    }, 'image/png');
  };

  const sha256SumsTxt = useMemo(
    () => entries.map((e) => `${e.sha256}  ${e.name}`).join('\n'),
    [entries]
  );

  return (
    <ToolShell
      title="Hash Checksum, Duplicate Finder & DXF Viewer"
      description="Compute real SHA-256, SHA-512, SHA-1 & CRC32 checksums, verify downloads, group byte-identical duplicate files, and inspect 2D ASCII CAD .dxf drawings with layer toggles and SVG/PNG export."
      badge="Files #58"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel={tab === 'hash' ? 'Load Demo Batch' : 'Load Demo Floorplan'}
    >
      <Tabs<ToolTab>
        tabs={[
          { id: 'hash', label: 'Hash & Duplicates', badge: entries.length || undefined },
          { id: 'dxf', label: '2D CAD DXF Viewer', badge: drawing?.entities.length || undefined },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'hash' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Hashed Files" value={entries.length} icon={<Fingerprint className="h-4 w-4" />} />
            <StatCard label="Duplicate Groups" value={dupGroups.length} />
            <StatCard label="Wasted Space" value={formatBytes(wastedBytes)} />
            <StatCard label="Total Bytes" value={formatBytes(entries.reduce((s, e) => s + e.size, 0))} />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <DropZone
              multiple
              compact={entries.length > 0}
              onFiles={(files) => void handleHashFiles(files)}
              title={hashing ? 'Hashing files in browser RAM…' : 'Drop 1 or multiple files to hash & deduplicate'}
              subtitle="Uses native Web Crypto SHA-1 / SHA-256 / SHA-512 + CRC32"
              className="lg:col-span-2"
            />
            <SectionCard title="Verify Expected Checksum" subtitle={detectedAlgo ? `Auto-detected: ${detectedAlgo}` : 'Paste CRC32 / SHA-1 / SHA-256 / SHA-512'}>
              <input
                value={expectedHash}
                onChange={(e) => setExpectedHash(e.target.value)}
                placeholder="Paste expected hex hash..."
                className="w-full rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none"
              />
            </SectionCard>
          </div>

          {dupGroups.length > 0 && (
            <SectionCard
              title={`Byte-Identical Duplicate Groups (${dupGroups.length})`}
              subtitle={`Potential space savings: ${formatBytes(wastedBytes)}`}
            >
              <div className="space-y-2">
                {dupGroups.map((g) => (
                  <div
                    key={g.sha256}
                    className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-[11px] font-semibold text-[var(--text-primary)]">
                        SHA-256: {g.sha256.slice(0, 20)}…
                      </span>
                      <span className="rounded-full border border-[var(--border-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                        {g.entries.length} identical copies · {formatBytes(g.wastedBytes)} extra
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {g.entries.map((e) => (
                        <span key={e.id} className="inline-flex items-center gap-1 rounded bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[10px] text-[var(--text-primary)]">
                          <Copy className="h-2.5 w-2.5 text-[var(--text-muted)]" /> {e.name}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </SectionCard>
          )}

          {entries.length > 0 && (
            <SectionCard
              title="Checksum Manifest"
              actions={
                <div className="flex flex-wrap gap-2">
                  <CopyButton text={sha256SumsTxt} label="Copy SHA256SUMS" />
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    icon={<Download className="h-3.5 w-3.5" />}
                    onClick={() => downloadText(sha256SumsTxt, 'SHA256SUMS.txt')}
                  >
                    TXT
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    icon={<Download className="h-3.5 w-3.5" />}
                    onClick={() => exportCsv(entries as unknown as Record<string, unknown>[], 'checksums.csv')}
                  >
                    CSV
                  </ActionButton>
                  <ActionButton variant="ghost" size="sm" onClick={() => setEntries([])}>
                    Clear
                  </ActionButton>
                </div>
              }
            >
              <DataTable
                columns={[
                  { key: 'name', label: 'File' },
                  { key: 'size', label: 'Size', align: 'right', render: (r) => formatBytes(Number(r.size)) },
                  ...(normalizedExpected
                    ? [
                        {
                          key: 'verify',
                          label: 'Verify',
                          render: (r: Record<string, unknown>) => {
                            const ok = verifyMatch(r as unknown as FileHashEntry);
                            if (ok === null) return '—';
                            return ok ? (
                              <span className="inline-flex items-center gap-1 font-semibold text-[var(--text-primary)]">
                                <CheckCircle2 className="h-3.5 w-3.5" /> MATCH
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                                <XCircle className="h-3.5 w-3.5" /> MISS
                              </span>
                            );
                          },
                        },
                      ]
                    : []),
                  { key: 'crc32', label: 'CRC32', render: (r) => <span className="font-mono">{String(r.crc32)}</span> },
                  {
                    key: 'sha256',
                    label: 'SHA-256',
                    render: (r) => <span className="font-mono text-[10px]">{String(r.sha256).slice(0, 22)}…</span>,
                  },
                  {
                    key: 'remove',
                    label: '',
                    render: (r) => (
                      <button
                        type="button"
                        onClick={() => setEntries((prev) => prev.filter((x) => x.id !== String(r.id)))}
                        className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ),
                  },
                ]}
                rows={entries as unknown as Record<string, unknown>[]}
              />
            </SectionCard>
          )}
        </div>
      ) : (
        <div className="space-y-5">
          {!drawing ? (
            <DropZone
              accept=".dxf,.txt"
              onFiles={(files) => {
                const f = files[0];
                if (f) void f.text().then((t) => loadDxfText(t, f.name));
              }}
              title="Drop an ASCII AutoCAD .dxf drawing"
              subtitle="Supports LINE, LWPOLYLINE, POLYLINE, CIRCLE, ARC, POINT & TEXT/MTEXT"
            />
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatCard label="Entities" value={drawing.entities.length} hint={dxfName} />
                <StatCard label="Layers" value={drawing.layers.length} />
                <StatCard label="Width (units)" value={drawing.bounds.width} />
                <StatCard label="Height (units)" value={drawing.bounds.height} />
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-4">
                <SectionCard
                  className="lg:col-span-3 !p-3"
                  title="2D CAD Drafting Canvas"
                  subtitle={cursorWorld ? `Cursor: X ${cursorWorld.x}, Y ${cursorWorld.y}` : 'Drag to pan · Scroll to zoom'}
                  actions={
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer">
                        <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} />
                        Grid
                      </label>
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        icon={<Maximize2 className="h-3.5 w-3.5" />}
                        onClick={() => setView({ zoom: 1, panX: 0, panY: 0 })}
                      >
                        Fit
                      </ActionButton>
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        icon={<Download className="h-3.5 w-3.5" />}
                        onClick={handleExportPng}
                      >
                        PNG
                      </ActionButton>
                      <ActionButton
                        variant="primary"
                        size="sm"
                        icon={<Download className="h-3.5 w-3.5" />}
                        onClick={() =>
                          downloadText(dxfToSvg(drawing, hiddenLayers), `${dxfName || 'drawing'}.svg`, 'image/svg+xml')
                        }
                      >
                        SVG
                      </ActionButton>
                    </div>
                  }
                >
                  <canvas
                    ref={canvasRef}
                    width={960}
                    height={560}
                    onMouseDown={(e) => { dragRef.current = { active: true, x: e.clientX, y: e.clientY }; }}
                    onMouseMove={handleCanvasMove}
                    onMouseUp={() => { dragRef.current.active = false; }}
                    onMouseLeave={() => { dragRef.current.active = false; setCursorWorld(null); }}
                    onWheel={(e) => {
                      e.preventDefault();
                      setView((v) => ({
                        ...v,
                        zoom: Math.max(0.25, Math.min(10, v.zoom * (e.deltaY > 0 ? 0.85 : 1.18))),
                      }));
                    }}
                    className="block w-full cursor-grab rounded-xl border border-[var(--border-subtle)] active:cursor-grabbing"
                  />
                </SectionCard>

                <SectionCard title="Layers & Entities">
                  <div className="space-y-4">
                    <div className="space-y-1.5">
                      {drawing.layers.map((layer) => {
                        const visible = !hiddenLayers.has(layer);
                        return (
                          <label key={layer} className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                            <span className="flex items-center gap-2">
                              <input
                                type="checkbox"
                                checked={visible}
                                onChange={() =>
                                  setHiddenLayers((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(layer)) next.delete(layer);
                                    else next.add(layer);
                                    return next;
                                  })
                                }
                              />
                              <span className="font-mono text-[var(--text-primary)]">{layer}</span>
                            </span>
                            <span className="text-[10px] text-[var(--text-muted)]">
                              {drawing.entities.filter((e) => e.layer === layer).length}
                            </span>
                          </label>
                        );
                      })}
                    </div>

                    <div className="border-t border-[var(--border-subtle)] pt-3">
                      <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        Entity Breakdown
                      </div>
                      <div className="space-y-1 font-mono text-[11px] text-[var(--text-secondary)]">
                        {Object.entries(drawing.countsByType).map(([k, v]) => (
                          <div key={k} className="flex justify-between">
                            <span>{k}</span>
                            <span className="text-[var(--text-primary)]">{v}</span>
                          </div>
                        ))}
                      </div>
                    </div>

                    <DropZone
                      accept=".dxf,.txt"
                      compact
                      title="Open .dxf"
                      subtitle=""
                      onFiles={(files) => {
                        const f = files[0];
                        if (f) void f.text().then((t) => loadDxfText(t, f.name));
                      }}
                      className="!py-2 !rounded-lg"
                    />
                  </div>
                </SectionCard>
              </div>
            </div>
          )}
        </div>
      )}
    </ToolShell>
  );
}
