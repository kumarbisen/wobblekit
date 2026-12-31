import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Download,
  FolderArchive,
  RotateCcw,
  RotateCw,
  Scissors,
  Trash2,
} from 'lucide-react';
import { PDFDocument, degrees } from 'pdf-lib';
import {
  ActionButton,
  createZip,
  DisposableRegistry,
  downloadBlob,
  DropZone,
  fileToImageData,
  formatBytes,
  ProgressBar,
  SectionCard,
  StatCard,
  ToolShell,
  useToast,
} from '../../../core';
import {
  generateDemoMultiPagePdf,
  parseSplitRanges,
  pdfBytesToBlob,
  renderPdfThumbnails,
} from './shared';

interface SourceDoc {
  id: string;
  name: string;
  kind: 'pdf' | 'image';
  bytes: Uint8Array;
  imageMime?: string;
}

interface PageItem {
  id: string;
  sourceId: string;
  sourceName: string;
  pageIndex: number; // 0-indexed inside source PDF (always 0 for image)
  rotation: number; // additional degrees added by user (0/90/180/270)
  baseRotation: number;
  thumbUrl: string;
  widthPt: number;
  heightPt: number;
}

export default function PdfMergeSplitTool() {
  const { toast } = useToast();
  const registryRef = useRef(new DisposableRegistry());

  const [sources, setSources] = useState<Map<string, SourceDoc>>(new Map());
  const [pages, setPages] = useState<PageItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [dragOverIdx, setDragOverIdx] = useState<number | null>(null);

  const [splitMode, setSplitMode] = useState<'ranges' | 'every'>('ranges');
  const [rangeText, setRangeText] = useState('1-2, 3-5');
  const [everyN, setEveryN] = useState(2);
  const [outputName, setOutputName] = useState('merged-document');

  useEffect(() => {
    const reg = registryRef.current;
    return () => reg.disposeAll();
  }, []);

  const ingestPdfBytes = async (bytes: Uint8Array, name: string) => {
    const sourceId = `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const { thumbs } = await renderPdfThumbnails(bytes, 220);
    setSources((prev) => {
      const next = new Map(prev);
      next.set(sourceId, { id: sourceId, name, kind: 'pdf', bytes });
      return next;
    });
    const added: PageItem[] = thumbs.map((t, idx) => ({
      id: `${sourceId}-p${idx}-${Math.random().toString(36).slice(2, 6)}`,
      sourceId,
      sourceName: name,
      pageIndex: idx,
      rotation: 0,
      baseRotation: t.rotation,
      thumbUrl: t.dataUrl,
      widthPt: t.widthPt,
      heightPt: t.heightPt,
    }));
    setPages((prev) => [...prev, ...added]);
    return added.length;
  };

  const ingestImageFile = async (file: File) => {
    const { canvas, width, height } = await fileToImageData(file, 2000);
    const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Image encode failed'))), mime, 0.92)
    );
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const thumbCanvas = document.createElement('canvas');
    const sc = Math.min(1, 220 / Math.max(1, width));
    thumbCanvas.width = Math.max(1, Math.round(width * sc));
    thumbCanvas.height = Math.max(1, Math.round(height * sc));
    thumbCanvas.getContext('2d')!.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);

    const sourceId = `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setSources((prev) => {
      const next = new Map(prev);
      next.set(sourceId, { id: sourceId, name: file.name, kind: 'image', bytes, imageMime: mime });
      return next;
    });
    setPages((prev) => [
      ...prev,
      {
        id: `${sourceId}-p0`,
        sourceId,
        sourceName: file.name,
        pageIndex: 0,
        rotation: 0,
        baseRotation: 0,
        thumbUrl: thumbCanvas.toDataURL('image/jpeg', 0.8),
        widthPt: Math.round(width * 0.75),
        heightPt: Math.round(height * 0.75),
      },
    ]);
  };

  const handleFiles = async (files: File[]) => {
    setBusy(true);
    setProgress(5);
    let totalAdded = 0;
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        setStatus(`Loading ${f.name} (${i + 1}/${files.length})…`);
        setProgress(Math.round(((i + 0.5) / files.length) * 100));
        if (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) {
          const bytes = new Uint8Array(await f.arrayBuffer());
          totalAdded += await ingestPdfBytes(bytes, f.name);
        } else if (f.type.startsWith('image/')) {
          await ingestImageFile(f);
          totalAdded += 1;
        }
        setProgress(Math.round(((i + 1) / files.length) * 100));
      }
      toast(`Added ${totalAdded} page(s) locally`, { kind: 'success' });
    } catch (err) {
      toast('Failed to read file', {
        description: err instanceof Error ? err.message : 'Ensure the PDF is not encrypted.',
        kind: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleLoadDemo = async () => {
    setBusy(true);
    setProgress(30);
    setStatus('Generating 5-page demo PDF in browser RAM…');
    try {
      const bytes = await generateDemoMultiPagePdf();
      setProgress(70);
      setStatus('Rendering page thumbnails…');
      await ingestPdfBytes(bytes, 'quarterly-operations-brief.pdf');
      setRangeText('1-2, 3, 4-5');
      setProgress(100);
      toast('Loaded 5-page demo PDF', { kind: 'success' });
    } finally {
      setBusy(false);
    }
  };

  const movePage = (from: number, to: number) => {
    if (from === to || to < 0 || to >= pages.length) return;
    setPages((prev) => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  };

  const rotatePage = (id: string, delta: number) => {
    setPages((prev) =>
      prev.map((p) => (p.id === id ? { ...p, rotation: (p.rotation + delta + 360) % 360 } : p))
    );
  };

  const rotateAll = (delta: number) => {
    setPages((prev) => prev.map((p) => ({ ...p, rotation: (p.rotation + delta + 360) % 360 })));
  };

  const duplicatePage = (idx: number) => {
    setPages((prev) => {
      const src = prev[idx];
      if (!src) return prev;
      const copy: PageItem = { ...src, id: `${src.id}-dup-${Date.now()}` };
      const next = [...prev];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  };

  const deletePage = (id: string) => {
    setPages((prev) => prev.filter((p) => p.id !== id));
  };

  const buildPdfFromSubset = async (subset: PageItem[]): Promise<Uint8Array> => {
    const outDoc = await PDFDocument.create();
    const loadedCache = new Map<string, PDFDocument>();

    for (const item of subset) {
      const src = sources.get(item.sourceId);
      if (!src) continue;
      if (src.kind === 'pdf') {
        let srcPdf = loadedCache.get(src.id);
        if (!srcPdf) {
          srcPdf = await PDFDocument.load(src.bytes);
          loadedCache.set(src.id, srcPdf);
        }
        const [copied] = await outDoc.copyPages(srcPdf, [item.pageIndex]);
        if (item.rotation !== 0) {
          const cur = copied.getRotation().angle;
          copied.setRotation(degrees((cur + item.rotation) % 360));
        }
        outDoc.addPage(copied);
      } else {
        const embedded =
          src.imageMime === 'image/png'
            ? await outDoc.embedPng(src.bytes)
            : await outDoc.embedJpg(src.bytes);
        const scaled = embedded.scale(0.75);
        const page = outDoc.addPage([scaled.width, scaled.height]);
        page.drawImage(embedded, { x: 0, y: 0, width: scaled.width, height: scaled.height });
        if (item.rotation !== 0) page.setRotation(degrees(item.rotation));
      }
    }
    return await outDoc.save();
  };

  const handleExportMerged = async () => {
    if (pages.length === 0) return;
    setBusy(true);
    setProgress(40);
    setStatus('Assembling merged PDF in RAM…');
    try {
      const bytes = await buildPdfFromSubset(pages);
      downloadBlob(pdfBytesToBlob(bytes), `${outputName || 'merged'}.pdf`);
      toast(`Exported ${pages.length}-page PDF (${formatBytes(bytes.byteLength)})`, { kind: 'success' });
    } catch (err) {
      toast('Export failed', { description: err instanceof Error ? err.message : 'Unknown error', kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleExportSplitZip = async () => {
    if (pages.length === 0) return;
    let groups: number[][] = [];
    if (splitMode === 'ranges') {
      const parsed = parseSplitRanges(rangeText, pages.length);
      if (parsed.error) {
        toast('Invalid split range', { description: parsed.error, kind: 'warning' });
        return;
      }
      groups = parsed.groups;
    } else {
      const step = Math.max(1, Math.round(everyN));
      for (let i = 1; i <= pages.length; i += step) {
        const g: number[] = [];
        for (let p = i; p < i + step && p <= pages.length; p++) g.push(p);
        groups.push(g);
      }
    }

    setBusy(true);
    setProgress(10);
    setStatus(`Splitting into ${groups.length} PDF files…`);
    try {
      const files: { name: string; content: Blob }[] = [];
      for (let gIdx = 0; gIdx < groups.length; gIdx++) {
        const groupNums = groups[gIdx];
        const subset = groupNums.map((n) => pages[n - 1]).filter(Boolean);
        const bytes = await buildPdfFromSubset(subset);
        const label =
          groupNums.length === 1
            ? `p${groupNums[0]}`
            : `p${groupNums[0]}-${groupNums[groupNums.length - 1]}`;
        files.push({
          name: `${outputName || 'split'}-${String(gIdx + 1).padStart(2, '0')}_${label}.pdf`,
          content: pdfBytesToBlob(bytes),
        });
        setProgress(Math.round(((gIdx + 1) / groups.length) * 100));
      }
      const zip = await createZip(files);
      downloadBlob(zip, `${outputName || 'split'}-parts.zip`);
      toast(`Exported ${files.length} split PDFs as ZIP`, { kind: 'success' });
    } catch (err) {
      toast('Split failed', { description: err instanceof Error ? err.message : 'Unknown error', kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const totalSourceBytes = Array.from(sources.values()).reduce((s, d) => s + d.bytes.byteLength, 0);

  return (
    <ToolShell
      title="Merge, Split & Organize PDF"
      description="Drop multiple PDFs or images, drag-and-drop to reorder pages, rotate 90°/180°/270°, duplicate or remove pages, and split by range or interval — 100% in browser RAM."
      badge="Vector Safe"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        pages.length > 0 && (
          <>
            <ActionButton
              size="sm"
              variant="secondary"
              loading={busy}
              icon={<FolderArchive className="h-3.5 w-3.5" />}
              onClick={handleExportSplitZip}
            >
              Split ZIP
            </ActionButton>
            <ActionButton
              size="sm"
              loading={busy}
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={handleExportMerged}
            >
              Download PDF
            </ActionButton>
          </>
        )
      }
    >
      <div className="space-y-4">
        <DropZone
          multiple
          compact={pages.length > 0}
          accept="application/pdf,image/png,image/jpeg,image/webp"
          onFiles={handleFiles}
          title={pages.length > 0 ? 'Add more PDFs or images to merge' : 'Drop PDFs or images here to organize'}
          subtitle="All pages render locally via pdfjs-dist and assemble losslessly with pdf-lib"
        />

        {busy && <ProgressBar value={progress} label={status} />}

        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard label="Total Pages" value={pages.length} hint="Ready to export" />
          <StatCard label="Source Files" value={sources.size} hint={formatBytes(totalSourceBytes)} />
          <StatCard
            label="Split Groups"
            value={
              pages.length === 0
                ? 0
                : splitMode === 'ranges'
                  ? parseSplitRanges(rangeText, pages.length).groups.length
                  : Math.ceil(pages.length / Math.max(1, everyN))
            }
            hint={splitMode === 'ranges' ? rangeText || '—' : `Every ${everyN} page(s)`}
          />
        </div>

        {pages.length > 0 && (
          <>
            <SectionCard
              title="Output & Split Controls"
              actions={
                <div className="flex flex-wrap gap-1.5">
                  <ActionButton size="sm" variant="secondary" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => rotateAll(-90)}>
                    Rotate All Left
                  </ActionButton>
                  <ActionButton size="sm" variant="secondary" icon={<RotateCw className="h-3.5 w-3.5" />} onClick={() => rotateAll(90)}>
                    Rotate All Right
                  </ActionButton>
                  <ActionButton
                    size="sm"
                    variant="ghost"
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={() => {
                      setPages([]);
                      setSources(new Map());
                    }}
                  >
                    Clear
                  </ActionButton>
                </div>
              }
            >
              <div className="grid gap-3 sm:grid-cols-12">
                <label className="text-xs text-[var(--text-secondary)] sm:col-span-4">
                  Output Filename
                  <input
                    value={outputName}
                    onChange={(e) => setOutputName(e.target.value)}
                    placeholder="merged-document"
                    className="mt-1 w-full rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)]"
                  />
                </label>
                <div className="sm:col-span-3">
                  <span className="block text-xs text-[var(--text-secondary)]">Split Mode</span>
                  <div className="mt-1 grid grid-cols-2 gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
                    {(['ranges', 'every'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setSplitMode(m)}
                        className={`rounded-md px-2 py-1.5 text-xs font-medium capitalize cursor-pointer ${
                          splitMode === m
                            ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                            : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        {m === 'ranges' ? 'By Range' : 'Every N'}
                      </button>
                    ))}
                  </div>
                </div>
                {splitMode === 'ranges' ? (
                  <label className="text-xs text-[var(--text-secondary)] sm:col-span-5">
                    Page Ranges (comma-separated, 1–{pages.length})
                    <div className="mt-1 flex gap-2">
                      <input
                        value={rangeText}
                        onChange={(e) => setRangeText(e.target.value)}
                        placeholder="1-3, 4, 5-7"
                        className="w-full rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]"
                      />
                      <ActionButton size="sm" variant="secondary" icon={<Scissors className="h-3.5 w-3.5" />} onClick={handleExportSplitZip}>
                        Split
                      </ActionButton>
                    </div>
                  </label>
                ) : (
                  <label className="text-xs text-[var(--text-secondary)] sm:col-span-5">
                    Pages per Split PDF
                    <div className="mt-1 flex gap-2">
                      <input
                        type="number"
                        min={1}
                        max={pages.length}
                        value={everyN}
                        onChange={(e) => setEveryN(Math.max(1, Number(e.target.value) || 1))}
                        className="w-28 rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-2 text-xs tabular-nums text-[var(--text-primary)]"
                      />
                      <ActionButton size="sm" variant="secondary" icon={<Scissors className="h-3.5 w-3.5" />} onClick={handleExportSplitZip}>
                        Split Every {everyN}
                      </ActionButton>
                    </div>
                  </label>
                )}
              </div>
            </SectionCard>

            <SectionCard title={`Pages (${pages.length})`} subtitle="Drag cards to reorder, or use arrows & quick actions">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
                {pages.map((p, idx) => (
                  <div
                    key={p.id}
                    draggable
                    onDragStart={() => setDragIdx(idx)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverIdx(idx);
                    }}
                    onDragLeave={() => setDragOverIdx(null)}
                    onDrop={() => {
                      if (dragIdx !== null) movePage(dragIdx, idx);
                      setDragIdx(null);
                      setDragOverIdx(null);
                    }}
                    onDragEnd={() => {
                      setDragIdx(null);
                      setDragOverIdx(null);
                    }}
                    className={`flex flex-col rounded-xl border bg-[var(--bg-elevated)] p-2.5 transition-all cursor-grab active:cursor-grabbing ${
                      dragOverIdx === idx
                        ? 'border-[var(--border-strong)] ring-2 ring-[var(--border-strong)]'
                        : 'border-[var(--border-subtle)]'
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
                      <span className="tabular-nums text-[var(--text-primary)]">#{idx + 1}</span>
                      <span className="truncate max-w-[100px] text-[10px]" title={p.sourceName}>
                        {p.rotation ? `${p.rotation}°` : `p.${p.pageIndex + 1}`}
                      </span>
                    </div>
                    <div className="flex h-36 items-center justify-center overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-white p-1">
                      <img
                        src={p.thumbUrl}
                        alt={`Page ${idx + 1}`}
                        draggable={false}
                        style={{ transform: `rotate(${p.rotation}deg)` }}
                        className="max-h-full max-w-full object-contain transition-transform"
                      />
                    </div>
                    <div className="mt-2 grid grid-cols-5 gap-1">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => movePage(idx, idx - 1)}
                        title="Move left"
                        className="flex h-7 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowLeft className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === pages.length - 1}
                        onClick={() => movePage(idx, idx + 1)}
                        title="Move right"
                        className="flex h-7 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] disabled:opacity-30 cursor-pointer"
                      >
                        <ArrowRight className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => rotatePage(p.id, 90)}
                        title="Rotate 90°"
                        className="flex h-7 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] cursor-pointer"
                      >
                        <RotateCw className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => duplicatePage(idx)}
                        title="Duplicate"
                        className="flex h-7 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] cursor-pointer"
                      >
                        <Copy className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deletePage(p.id)}
                        title="Delete"
                        className="flex h-7 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:bg-[var(--accent)] hover:text-[var(--accent-contrast)] cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </SectionCard>
          </>
        )}
      </div>
    </ToolShell>
  );
}
