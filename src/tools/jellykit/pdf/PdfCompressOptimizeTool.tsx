import { useEffect, useRef, useState } from 'react';
import { Download, Info, Minimize2 } from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import {
  ActionButton,
  DisposableRegistry,
  downloadBlob,
  DropZone,
  formatBytes,
  ProgressBar,
  SectionCard,
  SliderField,
  StatCard,
  ToolShell,
  useToast,
} from '../../../core';
import {
  generateDemoHeavyPdf,
  pdfBytesToBlob,
  renderPdfPageToCanvas,
  withPdfJsDocument,
} from './shared';

type PresetId = 'screen' | 'balanced' | 'print' | 'custom';

const PRESETS: { id: PresetId; label: string; dpi: number; quality: number; hint: string }[] = [
  { id: 'screen', label: 'Screen (84 DPI)', dpi: 84, quality: 0.56, hint: 'Smallest file for email & WhatsApp' },
  { id: 'balanced', label: 'Balanced (130 DPI)', dpi: 130, quality: 0.72, hint: 'Crisp web reading & office sharing' },
  { id: 'print', label: 'Print (180 DPI)', dpi: 180, quality: 0.85, hint: 'Higher detail for desktop printing' },
  { id: 'custom', label: 'Custom', dpi: 120, quality: 0.68, hint: 'Set exact DPI & JPEG quality' },
];

export default function PdfCompressOptimizeTool() {
  const { toast } = useToast();
  const registryRef = useRef(new DisposableRegistry());

  const [sourceBytes, setSourceBytes] = useState<Uint8Array | null>(null);
  const [sourceName, setSourceName] = useState('');
  const [pageCount, setPageCount] = useState(0);

  const [preset, setPreset] = useState<PresetId>('balanced');
  const [dpi, setDpi] = useState(130);
  const [quality, setQuality] = useState(0.72);
  const [grayscale, setGrayscale] = useState(false);
  const [highContrast, setHighContrast] = useState(false);
  const [stripMetadata, setStripMetadata] = useState(true);

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');

  const [beforePreview, setBeforePreview] = useState<string | null>(null);
  const [afterPreview, setAfterPreview] = useState<string | null>(null);
  const [outputBytes, setOutputBytes] = useState<Uint8Array | null>(null);

  useEffect(() => {
    const reg = registryRef.current;
    return () => reg.disposeAll();
  }, []);

  const selectPreset = (id: PresetId) => {
    setPreset(id);
    const found = PRESETS.find((p) => p.id === id);
    if (found && id !== 'custom') {
      setDpi(found.dpi);
      setQuality(found.quality);
    }
  };

  const loadSource = async (bytes: Uint8Array, name: string) => {
    setSourceBytes(bytes);
    setSourceName(name);
    setOutputBytes(null);
    setAfterPreview(null);
    const preview = await withPdfJsDocument(bytes, undefined, async (pdf) => {
      const rendered = await renderPdfPageToCanvas(pdf, 1, 1.0);
      return { count: pdf.numPages, dataUrl: rendered.canvas.toDataURL('image/png') };
    });
    setPageCount(preview.count);
    setBeforePreview(preview.dataUrl);
  };

  const handleFiles = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    setBusy(true);
    setProgress(25);
    setStatus(`Inspecting ${f.name}…`);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      await loadSource(bytes, f.name.replace(/\.pdf$/i, ''));
      toast(`Loaded ${f.name} (${formatBytes(bytes.byteLength)})`, { kind: 'success' });
    } catch (err) {
      toast('Could not open PDF', { description: err instanceof Error ? err.message : 'Ensure PDF is unencrypted.', kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const handleLoadDemo = async () => {
    setBusy(true);
    setProgress(20);
    setStatus('Generating image-heavy 3-page brochure PDF in RAM…');
    try {
      const bytes = await generateDemoHeavyPdf();
      setProgress(70);
      await loadSource(bytes, 'heavy-monochrome-brochure');
      toast(`Demo brochure ready (${formatBytes(bytes.byteLength)}) — click Compress PDF`, { kind: 'success' });
    } finally {
      setBusy(false);
    }
  };

  const handleCompress = async () => {
    if (!sourceBytes) return;
    setBusy(true);
    setProgress(5);
    setStatus('Rendering & recompressing pages locally…');
    try {
      const scale = Math.max(0.5, dpi / 72);
      const outDoc = await PDFDocument.create();
      if (!stripMetadata) {
        try {
          const orig = await PDFDocument.load(sourceBytes);
          const t = orig.getTitle();
          if (t) outDoc.setTitle(t);
          const a = orig.getAuthor();
          if (a) outDoc.setAuthor(a);
          const s = orig.getSubject();
          if (s) outDoc.setSubject(s);
        } catch {
          /* ignore metadata read errors */
        }
      }

      let firstAfterUrl: string | null = null;
      await withPdfJsDocument(sourceBytes, undefined, async (pdf) => {
        for (let p = 1; p <= pdf.numPages; p++) {
          setStatus(`Compressing page ${p} / ${pdf.numPages} (${dpi} DPI, Q${Math.round(quality * 100)})…`);
          const { canvas, widthPt, heightPt } = await renderPdfPageToCanvas(pdf, p, scale);

          if (grayscale || highContrast) {
            const ctx = canvas.getContext('2d')!;
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const d = img.data;
            for (let i = 0; i < d.length; i += 4) {
              let lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
              if (highContrast) {
                lum = lum < 165 ? Math.max(0, (lum - 45) * 0.7) : 255;
              }
              d[i] = lum;
              d[i + 1] = lum;
              d[i + 2] = lum;
            }
            ctx.putImageData(img, 0, 0);
          }

          const jpgBlob = await new Promise<Blob>((resolve, reject) =>
            canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('JPEG encode failed'))), 'image/jpeg', quality)
          );
          if (p === 1) {
            firstAfterUrl = await new Promise<string>((resolve) => {
              const r = new FileReader();
              r.onload = () => resolve(String(r.result));
              r.readAsDataURL(jpgBlob);
            });
          }

          const jpgBytes = new Uint8Array(await jpgBlob.arrayBuffer());
          const embedded = await outDoc.embedJpg(jpgBytes);
          const page = outDoc.addPage([widthPt, heightPt]);
          page.drawImage(embedded, { x: 0, y: 0, width: widthPt, height: heightPt });
          setProgress(Math.round((p / pdf.numPages) * 100));
        }
      });

      const saved = await outDoc.save({ useObjectStreams: true });
      setOutputBytes(saved);
      setAfterPreview(firstAfterUrl);

      const diffPct = Math.round(((sourceBytes.byteLength - saved.byteLength) / Math.max(1, sourceBytes.byteLength)) * 100);
      toast(
        diffPct > 0
          ? `Compressed PDF by ${diffPct}% (${formatBytes(saved.byteLength)})`
          : `Output ready (${formatBytes(saved.byteLength)}) — try lower DPI/quality`,
        { kind: diffPct > 0 ? 'success' : 'info' }
      );
    } catch (err) {
      toast('Compression failed', { description: err instanceof Error ? err.message : 'Unknown error', kind: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const beforeSize = sourceBytes?.byteLength ?? 0;
  const afterSize = outputBytes?.byteLength ?? 0;
  const savedBytes = beforeSize - afterSize;
  const savedPct = beforeSize > 0 && outputBytes ? Math.round((savedBytes / beforeSize) * 100) : 0;

  return (
    <ToolShell
      title="Compress & Optimize PDF"
      description="Shrink oversized PDFs strictly in browser RAM using DPI scaling, JPEG quality tuning, optional grayscale/B&W scan cleanup, and metadata stripping with live before/after comparison."
      badge="Offline"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        sourceBytes && (
          <>
            <ActionButton
              size="sm"
              variant="secondary"
              loading={busy}
              icon={<Minimize2 className="h-3.5 w-3.5" />}
              onClick={handleCompress}
            >
              Compress PDF
            </ActionButton>
            {outputBytes && (
              <ActionButton
                size="sm"
                icon={<Download className="h-3.5 w-3.5" />}
                onClick={() => downloadBlob(pdfBytesToBlob(outputBytes), `${sourceName || 'optimized'}-compressed.pdf`)}
              >
                Download ({formatBytes(afterSize)})
              </ActionButton>
            )}
          </>
        )
      }
    >
      <div className="space-y-4">
        <DropZone
          compact={Boolean(sourceBytes)}
          accept="application/pdf"
          onFiles={handleFiles}
          title={sourceBytes ? 'Replace with another PDF' : 'Drop PDF to compress & optimize'}
          subtitle="Rendered locally via pdfjs-dist and re-encoded with pdf-lib — zero upload"
        />

        <div className="flex items-start gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-primary)]" />
          <span>
            <strong className="text-[var(--text-primary)]">Rasterization note:</strong> Client-side compression re-renders each page at the chosen DPI into JPEG before re-embedding in PDF. This yields major savings on scanned/image-heavy PDFs, and flattens selectable text into crisp page images.
          </span>
        </div>

        {busy && <ProgressBar value={progress} label={status} />}

        <div className="grid gap-4 lg:grid-cols-12">
          <SectionCard title="Optimization Controls" className="lg:col-span-5">
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                {PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => selectPreset(p.id)}
                    className={`rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer ${
                      preset === p.id
                        ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-muted)]'
                    }`}
                  >
                    <div className="text-xs font-semibold">{p.label}</div>
                    <div className={`text-[10px] ${preset === p.id ? 'opacity-80' : 'text-[var(--text-muted)]'}`}>
                      {p.hint}
                    </div>
                  </button>
                ))}
              </div>

              <SliderField
                label="Target Resolution"
                value={dpi}
                min={60}
                max={240}
                step={6}
                unit=" DPI"
                onChange={(v) => {
                  setDpi(v);
                  setPreset('custom');
                }}
              />

              <SliderField
                label="JPEG Quality"
                value={Math.round(quality * 100)}
                min={20}
                max={95}
                unit="%"
                onChange={(v) => {
                  setQuality(v / 100);
                  setPreset('custom');
                }}
              />

              <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                  <input type="checkbox" checked={grayscale} onChange={(e) => setGrayscale(e.target.checked)} />
                  <span>Convert to grayscale (great for text scans)</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={highContrast}
                    onChange={(e) => {
                      setHighContrast(e.target.checked);
                      if (e.target.checked) setGrayscale(true);
                    }}
                  />
                  <span>High-contrast B&amp;W scan cleanup</span>
                </label>
                <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                  <input type="checkbox" checked={stripMetadata} onChange={(e) => setStripMetadata(e.target.checked)} />
                  <span>Strip PDF metadata (title, author, creator)</span>
                </label>
              </div>
            </div>
          </SectionCard>

          <div className="space-y-4 lg:col-span-7">
            <div className="grid gap-3 sm:grid-cols-3">
              <StatCard label="Original Size" value={beforeSize ? formatBytes(beforeSize) : '—'} hint={pageCount ? `${pageCount} page(s)` : 'No PDF'} />
              <StatCard label="Compressed Size" value={afterSize ? formatBytes(afterSize) : '—'} hint={outputBytes ? `${dpi} DPI • Q${Math.round(quality * 100)}` : 'Run compress'} />
              <StatCard
                label="Size Change"
                value={outputBytes ? (savedPct >= 0 ? `-${savedPct}%` : `+${Math.abs(savedPct)}%`) : '—'}
                hint={outputBytes ? (savedBytes >= 0 ? `Saved ${formatBytes(savedBytes)}` : `Larger by ${formatBytes(-savedBytes)}`) : '—'}
              />
            </div>

            {outputBytes && (
              <SectionCard title="Size Savings Bar">
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between text-[var(--text-secondary)]">
                    <span>Original ({formatBytes(beforeSize)})</span>
                    <span>100%</span>
                  </div>
                  <div className="h-3 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div className="h-full w-full rounded-full bg-[var(--border-muted)]" />
                  </div>
                  <div className="flex justify-between font-medium text-[var(--text-primary)]">
                    <span>Compressed ({formatBytes(afterSize)})</span>
                    <span className="tabular-nums">{Math.min(200, Math.round((afterSize / Math.max(1, beforeSize)) * 100))}%</span>
                  </div>
                  <div className="h-3 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent)] transition-all"
                      style={{ width: `${Math.min(100, Math.max(2, (afterSize / Math.max(1, beforeSize)) * 100))}%` }}
                    />
                  </div>
                </div>
              </SectionCard>
            )}

            {(beforePreview || afterPreview) && (
              <SectionCard title="Page 1 Preview (Before vs After)">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2">
                    <div className="mb-1.5 text-[11px] font-medium text-[var(--text-secondary)]">Before</div>
                    {beforePreview && <img src={beforePreview} alt="Original page 1" className="mx-auto max-h-64 rounded bg-white shadow-sm" />}
                  </div>
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2">
                    <div className="mb-1.5 text-[11px] font-medium text-[var(--text-secondary)]">After</div>
                    {afterPreview ? (
                      <img src={afterPreview} alt="Compressed page 1" className="mx-auto max-h-64 rounded bg-white shadow-sm" />
                    ) : (
                      <div className="flex h-48 items-center justify-center text-xs text-[var(--text-muted)]">
                        Click &ldquo;Compress PDF&rdquo; to preview
                      </div>
                    )}
                  </div>
                </div>
              </SectionCard>
            )}
          </div>
        </div>
      </div>
    </ToolShell>
  );
}
