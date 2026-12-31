import React, { useEffect, useRef, useState } from 'react';
import { Download, Eraser, PenTool } from 'lucide-react';
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib';
import {
  ActionButton,
  DisposableRegistry,
  downloadBlob,
  DropZone,
  fileToImageData,
  formatBytes,
  SectionCard,
  SliderField,
  Tabs,
  ToolShell,
  useToast,
} from '../../../core';
import {
  generateDemoContractPdf,
  pdfBytesToBlob,
  renderPdfPageToCanvas,
  withPdfJsDocument,
} from './shared';

type PageNumPos = 'top-left' | 'top-center' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';
type SigMode = 'draw' | 'type' | 'upload';

export default function PdfWatermarkSignTool() {
  const { toast } = useToast();
  const registryRef = useRef(new DisposableRegistry());
  const sigCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const draggingSigRef = useRef(false);
  const previewWrapRef = useRef<HTMLDivElement | null>(null);

  const [sourceBytes, setSourceBytes] = useState<Uint8Array | null>(null);
  const [sourceName, setSourceName] = useState('');
  const [numPages, setNumPages] = useState(0);
  const [previewPage, setPreviewPage] = useState(1);
  const [previewImg, setPreviewImg] = useState<string | null>(null);
  const [pageDims, setPageDims] = useState<{ w: number; h: number }>({ w: 595, h: 842 });

  const [panel, setPanel] = useState<'watermark' | 'numbers' | 'sign'>('watermark');

  // Watermark settings
  const [wmEnabled, setWmEnabled] = useState(true);
  const [wmText, setWmText] = useState('CONFIDENTIAL — DRAFT');
  const [wmDiagonal, setWmDiagonal] = useState(true);
  const [wmTiled, setWmTiled] = useState(false);
  const [wmOpacity, setWmOpacity] = useState(0.18);
  const [wmSize, setWmSize] = useState(34);

  // Page numbers settings
  const [pnEnabled, setPnEnabled] = useState(true);
  const [pnPos, setPnPos] = useState<PageNumPos>('bottom-right');
  const [pnFormat, setPnFormat] = useState('Page {n} of {total}');
  const [pnStart, setPnStart] = useState(1);
  const [pnSize, setPnSize] = useState(10);

  // Signature settings
  const [sigEnabled, setSigEnabled] = useState(true);
  const [sigMode, setSigMode] = useState<SigMode>('draw');
  const [typedName, setTypedName] = useState('Aarav Sharma');
  const [uploadedSigUrl, setUploadedSigUrl] = useState<string | null>(null);
  const [sigDataUrl, setSigDataUrl] = useState<string | null>(null);
  const [sigPage, setSigPage] = useState(1);
  const [sigX, setSigX] = useState(0.12); // normalized 0..1 from left
  const [sigY, setSigY] = useState(0.45); // normalized 0..1 from top
  const [sigWidthPct, setSigWidthPct] = useState(0.26); // fraction of page width

  useEffect(() => {
    const reg = registryRef.current;
    return () => reg.disposeAll();
  }, []);

  // Re-render page preview whenever PDF or previewPage changes
  useEffect(() => {
    if (!sourceBytes || previewPage < 1) return;
    let cancelled = false;
    void withPdfJsDocument(sourceBytes, undefined, async (pdf) => {
      const safePage = Math.min(Math.max(1, previewPage), pdf.numPages);
      const { canvas, widthPt, heightPt } = await renderPdfPageToCanvas(pdf, safePage, 1.15);
      if (!cancelled) {
        setNumPages(pdf.numPages);
        setPageDims({ w: widthPt, h: heightPt });
        setPreviewImg(canvas.toDataURL('image/png'));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [sourceBytes, previewPage]);

  // Keep typed signature rendered as transparent PNG dataURL
  useEffect(() => {
    if (sigMode !== 'type') return;
    const c = document.createElement('canvas');
    c.width = 520;
    c.height = 160;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#0a0a0a';
    ctx.font = 'italic 64px Georgia, "Times New Roman", serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(typedName.trim() || 'Signature', 24, 84);
    setSigDataUrl(c.toDataURL('image/png'));
  }, [sigMode, typedName]);

  useEffect(() => {
    if (sigMode === 'upload') setSigDataUrl(uploadedSigUrl);
  }, [sigMode, uploadedSigUrl]);

  const drawCanvasPt = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = sigCanvasRef.current;
    if (!c) return { x: 0, y: 0 };
    const r = c.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * c.width,
      y: ((e.clientY - r.top) / r.height) * c.height,
    };
  };

  const handleSigPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = sigCanvasRef.current;
    if (!c) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const ctx = c.getContext('2d')!;
    const p = drawCanvasPt(e);
    ctx.strokeStyle = '#0a0a0a';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
  };

  const handleSigPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !sigCanvasRef.current) return;
    const ctx = sigCanvasRef.current.getContext('2d')!;
    const p = drawCanvasPt(e);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  };

  const handleSigPointerUp = () => {
    if (!drawingRef.current || !sigCanvasRef.current) return;
    drawingRef.current = false;
    setSigDataUrl(sigCanvasRef.current.toDataURL('image/png'));
  };

  const clearDrawnSig = () => {
    const c = sigCanvasRef.current;
    if (c) c.getContext('2d')!.clearRect(0, 0, c.width, c.height);
    if (sigMode === 'draw') setSigDataUrl(null);
  };

  const handleFiles = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      setSourceBytes(bytes);
      setSourceName(f.name.replace(/\.pdf$/i, ''));
      setPreviewPage(1);
      setSigPage(1);
      toast(`Loaded ${f.name}`, { kind: 'success' });
    } catch (err) {
      toast('Failed to read PDF', { description: err instanceof Error ? err.message : 'Unknown error', kind: 'error' });
    }
  };

  const handleLoadDemo = async () => {
    const bytes = await generateDemoContractPdf();
    setSourceBytes(bytes);
    setSourceName('mutual-nda-draft');
    setPreviewPage(2);
    setSigPage(2);
    setSigMode('type');
    setTypedName('Aarav Sharma');
    toast('Loaded 2-page NDA contract demo', { description: 'Drag the signature on Page 2 to place it above the line.', kind: 'success' });
  };

  const handleSigUpload = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const { canvas } = await fileToImageData(f, 800);
    setUploadedSigUrl(canvas.toDataURL('image/png'));
    setSigMode('upload');
    toast('Signature image loaded', { kind: 'success' });
  };

  const handleOverlayMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingSigRef.current || !previewWrapRef.current) return;
    const r = previewWrapRef.current.getBoundingClientRect();
    const nx = Math.max(0.02, Math.min(0.9 - sigWidthPct * 0.5, (e.clientX - r.left) / r.width - sigWidthPct / 2));
    const ny = Math.max(0.02, Math.min(0.92, (e.clientY - r.top) / r.height - 0.04));
    setSigX(nx);
    setSigY(ny);
  };

  const handleExport = async () => {
    if (!sourceBytes) return;
    try {
      const doc = await PDFDocument.load(sourceBytes);
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const bold = await doc.embedFont(StandardFonts.HelveticaBold);
      const allPages = doc.getPages();

      let sigEmbedded: Awaited<ReturnType<typeof doc.embedPng>> | null = null;
      if (sigEnabled && sigDataUrl) {
        const res = await fetch(sigDataUrl);
        const buf = new Uint8Array(await res.arrayBuffer());
        sigEmbedded = await doc.embedPng(buf);
      }

      for (let i = 0; i < allPages.length; i++) {
        const page = allPages[i];
        const { width, height } = page.getSize();

        // 1. Vector Watermark
        if (wmEnabled && wmText.trim()) {
          const textW = bold.widthOfTextAtSize(wmText, wmSize);
          const angle = wmDiagonal ? degrees(32) : degrees(0);
          if (wmTiled) {
            const stepX = Math.max(textW + 60, 220);
            const stepY = Math.max(wmSize * 3.8, 120);
            for (let y = 40; y < height + 80; y += stepY) {
              for (let x = -40; x < width + 80; x += stepX) {
                page.drawText(wmText, {
                  x,
                  y,
                  size: wmSize * 0.65,
                  font: bold,
                  color: rgb(0.15, 0.15, 0.15),
                  opacity: wmOpacity,
                  rotate: angle,
                });
              }
            }
          } else {
            page.drawText(wmText, {
              x: (width - textW * (wmDiagonal ? 0.8 : 1)) / 2,
              y: height / 2 - (wmDiagonal ? wmSize : 0),
              size: wmSize,
              font: bold,
              color: rgb(0.12, 0.12, 0.12),
              opacity: wmOpacity,
              rotate: angle,
            });
          }
        }

        // 2. Vector Page Numbers
        if (pnEnabled) {
          const label = pnFormat
            .replace(/\{n\}/gi, String(i + pnStart))
            .replace(/\{total\}/gi, String(allPages.length + pnStart - 1));
          const tw = font.widthOfTextAtSize(label, pnSize);
          const pad = 28;
          const x = pnPos.endsWith('left') ? pad : pnPos.endsWith('center') ? (width - tw) / 2 : width - tw - pad;
          const y = pnPos.startsWith('top') ? height - pad : pad - 6;
          page.drawText(label, { x, y, size: pnSize, font, color: rgb(0.22, 0.22, 0.22) });
        }

        // 3. Embedded Signature on chosen page
        if (sigEmbedded && i + 1 === Math.min(sigPage, allPages.length)) {
          const targetW = width * sigWidthPct;
          const aspect = sigEmbedded.height / Math.max(1, sigEmbedded.width);
          const targetH = targetW * aspect;
          const xPt = sigX * width;
          const yPt = height - sigY * height - targetH;
          page.drawImage(sigEmbedded, { x: xPt, y: Math.max(8, yPt), width: targetW, height: targetH });
        }
      }

      const out = await doc.save();
      downloadBlob(pdfBytesToBlob(out), `${sourceName || 'signed'}-stamped.pdf`);
      toast(`Exported vector PDF (${formatBytes(out.byteLength)})`, { kind: 'success' });
    } catch (err) {
      toast('Export failed', { description: err instanceof Error ? err.message : 'Unknown error', kind: 'error' });
    }
  };

  return (
    <ToolShell
      title="Watermark, Page Numbers & Sign PDF"
      description="Stamp crisp vector watermarks, customizable Page X of Y numbers, and drag-positioned drawn, typed, or uploaded signatures directly onto PDFs in browser RAM."
      badge="Vector Output"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        sourceBytes && (
          <ActionButton size="sm" icon={<Download className="h-3.5 w-3.5" />} onClick={handleExport}>
            Export PDF
          </ActionButton>
        )
      }
    >
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <DropZone
            compact={Boolean(sourceBytes)}
            accept="application/pdf"
            onFiles={handleFiles}
            title={sourceBytes ? 'Replace PDF' : 'Drop contract or PDF'}
            subtitle="Vector pdf-lib output keeps all selectable text intact"
          />

          <Tabs
            tabs={[
              { id: 'watermark', label: 'Watermark' },
              { id: 'numbers', label: 'Page Numbers' },
              { id: 'sign', label: 'Sign PDF' },
            ]}
            active={panel}
            onChange={setPanel}
            className="w-full"
          />

          {panel === 'watermark' && (
            <SectionCard title="Text Watermark">
              <div className="space-y-3">
                <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                  <input type="checkbox" checked={wmEnabled} onChange={(e) => setWmEnabled(e.target.checked)} />
                  <span>Enable watermark on all pages</span>
                </label>
                <input
                  value={wmText}
                  onChange={(e) => setWmText(e.target.value)}
                  placeholder="CONFIDENTIAL"
                  className="w-full rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)]"
                />
                <div className="flex gap-4 text-xs text-[var(--text-primary)]">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={wmDiagonal} onChange={(e) => setWmDiagonal(e.target.checked)} />
                    Diagonal
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={wmTiled} onChange={(e) => setWmTiled(e.target.checked)} />
                    Tiled pattern
                  </label>
                </div>
                <SliderField label="Opacity" value={Math.round(wmOpacity * 100)} min={5} max={60} unit="%" onChange={(v) => setWmOpacity(v / 100)} />
                <SliderField label="Font Size" value={wmSize} min={14} max={72} unit=" pt" onChange={setWmSize} />
              </div>
            </SectionCard>
          )}

          {panel === 'numbers' && (
            <SectionCard title="Page Numbering">
              <div className="space-y-3">
                <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                  <input type="checkbox" checked={pnEnabled} onChange={(e) => setPnEnabled(e.target.checked)} />
                  <span>Stamp page numbers</span>
                </label>
                <label className="block text-xs text-[var(--text-secondary)]">
                  Format ({`{n}`} and {`{total}`})
                  <input
                    value={pnFormat}
                    onChange={(e) => setPnFormat(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]"
                  />
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['top-left', 'top-center', 'top-right', 'bottom-left', 'bottom-center', 'bottom-right'] as PageNumPos[]).map((pos) => (
                    <button
                      key={pos}
                      type="button"
                      onClick={() => setPnPos(pos)}
                      className={`rounded-md border px-2 py-1.5 text-[10px] font-medium capitalize cursor-pointer ${
                        pnPos === pos
                          ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {pos.replace('-', ' ')}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <label className="text-xs text-[var(--text-secondary)]">
                    Start Number
                    <input
                      type="number"
                      min={1}
                      value={pnStart}
                      onChange={(e) => setPnStart(Math.max(1, Number(e.target.value) || 1))}
                      className="mt-1 w-full rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs tabular-nums text-[var(--text-primary)]"
                    />
                  </label>
                  <SliderField label="Font Size" value={pnSize} min={7} max={18} unit=" pt" onChange={setPnSize} />
                </div>
              </div>
            </SectionCard>
          )}

          {panel === 'sign' && (
            <SectionCard title="Signature Stamp">
              <div className="space-y-3">
                <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                  <input type="checkbox" checked={sigEnabled} onChange={(e) => setSigEnabled(e.target.checked)} />
                  <span>Place signature on page {sigPage}</span>
                </label>

                <div className="grid grid-cols-3 gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5">
                  {(['draw', 'type', 'upload'] as SigMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setSigMode(m)}
                      className={`rounded-md px-2 py-1.5 text-xs font-medium capitalize cursor-pointer ${
                        sigMode === m ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>

                {sigMode === 'draw' && (
                  <div className="space-y-2">
                    <div className="overflow-hidden rounded-lg border border-[var(--border-muted)] bg-white">
                      <canvas
                        ref={sigCanvasRef}
                        width={460}
                        height={150}
                        onPointerDown={handleSigPointerDown}
                        onPointerMove={handleSigPointerMove}
                        onPointerUp={handleSigPointerUp}
                        onPointerLeave={handleSigPointerUp}
                        className="h-28 w-full touch-none cursor-crosshair"
                      />
                    </div>
                    <ActionButton size="sm" variant="ghost" icon={<Eraser className="h-3.5 w-3.5" />} onClick={clearDrawnSig}>
                      Clear Pad
                    </ActionButton>
                  </div>
                )}

                {sigMode === 'type' && (
                  <input
                    value={typedName}
                    onChange={(e) => setTypedName(e.target.value)}
                    placeholder="Type full name"
                    className="w-full rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-2 font-serif italic text-base text-[var(--text-primary)]"
                  />
                )}

                {sigMode === 'upload' && (
                  <DropZone compact accept="image/png,image/jpeg,image/webp" onFiles={handleSigUpload} title="Upload transparent PNG signature" subtitle="Processed in RAM" />
                )}

                <div className="grid grid-cols-2 gap-3">
                  <label className="text-xs text-[var(--text-secondary)]">
                    Target Page
                    <input
                      type="number"
                      min={1}
                      max={Math.max(1, numPages)}
                      value={sigPage}
                      onChange={(e) => {
                        const p = Math.max(1, Math.min(Math.max(1, numPages), Number(e.target.value) || 1));
                        setSigPage(p);
                        setPreviewPage(p);
                      }}
                      className="mt-1 w-full rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs tabular-nums text-[var(--text-primary)]"
                    />
                  </label>
                  <SliderField label="Width" value={Math.round(sigWidthPct * 100)} min={10} max={55} unit="%" onChange={(v) => setSigWidthPct(v / 100)} />
                </div>
              </div>
            </SectionCard>
          )}
        </div>

        <SectionCard
          className="lg:col-span-7"
          title={`Live Page Preview${numPages ? ` (${previewPage} / ${numPages})` : ''}`}
          subtitle={sigEnabled && sigPage === previewPage ? 'Drag the signature box directly onto the document' : `${pageDims.w} × ${pageDims.h} pt`}
          actions={
            numPages > 1 && (
              <div className="flex items-center gap-1.5">
                <ActionButton size="sm" variant="secondary" disabled={previewPage <= 1} onClick={() => setPreviewPage((p) => p - 1)}>
                  Prev
                </ActionButton>
                <ActionButton size="sm" variant="secondary" disabled={previewPage >= numPages} onClick={() => setPreviewPage((p) => p + 1)}>
                  Next
                </ActionButton>
              </div>
            )
          }
        >
          {!previewImg ? (
            <div className="flex h-80 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs text-[var(--text-muted)]">
              <PenTool className="h-5 w-5" />
              <span>Drop a PDF or click &ldquo;Load Demo Sample&rdquo; to preview &amp; sign</span>
            </div>
          ) : (
            <div className="flex justify-center overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
              <div
                ref={previewWrapRef}
                onPointerMove={handleOverlayMove}
                onPointerUp={() => {
                  draggingSigRef.current = false;
                }}
                onPointerLeave={() => {
                  draggingSigRef.current = false;
                }}
                className="relative inline-block overflow-hidden bg-white shadow-md select-none"
              >
                <img src={previewImg} alt={`PDF page ${previewPage}`} draggable={false} className="block max-h-[600px] w-auto" />

                {/* Watermark preview overlay */}
                {wmEnabled && wmText.trim() && (
                  <div className="pointer-events-none absolute inset-0 overflow-hidden">
                    {wmTiled ? (
                      <div className="grid h-full w-full grid-cols-2 items-center justify-items-center">
                        {Array.from({ length: 6 }).map((_, idx) => (
                          <span
                            key={idx}
                            style={{ opacity: wmOpacity, transform: wmDiagonal ? 'rotate(-32deg)' : 'none' }}
                            className="whitespace-nowrap font-bold text-black text-xs sm:text-sm"
                          >
                            {wmText}
                          </span>
                        ))}
                      </div>
                    ) : (
                      <div className="flex h-full w-full items-center justify-center">
                        <span
                          style={{ opacity: wmOpacity, transform: wmDiagonal ? 'rotate(-32deg)' : 'none' }}
                          className="whitespace-nowrap text-center font-bold text-black text-xl sm:text-3xl"
                        >
                          {wmText}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Page number preview overlay */}
                {pnEnabled && (
                  <div
                    className={`pointer-events-none absolute px-3 py-2 text-[10px] font-medium text-black/80 ${
                      pnPos.startsWith('top') ? 'top-0' : 'bottom-0'
                    } ${pnPos.endsWith('left') ? 'left-0' : pnPos.endsWith('center') ? 'left-1/2 -translate-x-1/2' : 'right-0'}`}
                  >
                    {pnFormat
                      .replace(/\{n\}/gi, String(previewPage + pnStart - 1))
                      .replace(/\{total\}/gi, String(numPages + pnStart - 1))}
                  </div>
                )}

                {/* Draggable signature overlay */}
                {sigEnabled && sigDataUrl && previewPage === sigPage && (
                  <div
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      draggingSigRef.current = true;
                    }}
                    style={{
                      left: `${sigX * 100}%`,
                      top: `${sigY * 100}%`,
                      width: `${sigWidthPct * 100}%`,
                    }}
                    className="absolute cursor-move rounded border border-dashed border-black/70 bg-white/40 p-0.5 hover:bg-white/60"
                    title="Drag to position signature"
                  >
                    <img src={sigDataUrl} alt="Signature" draggable={false} className="block w-full" />
                  </div>
                )}
              </div>
            </div>
          )}
        </SectionCard>
      </div>
    </ToolShell>
  );
}
