import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  ExternalLink,
  FolderArchive,
  Lock,
  Save,
  Search,
} from 'lucide-react';
import { PDFDocument } from 'pdf-lib';
import {
  ActionButton,
  CopyButton,
  createZip,
  DataTable,
  DisposableRegistry,
  downloadBlob,
  downloadText,
  DropZone,
  formatBytes,
  ProgressBar,
  SectionCard,
  StatCard,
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

interface PageBoxInfo extends Record<string, unknown> {
  page: number;
  mediaBox: string;
  cropBox: string;
  rotation: number;
  sizePt: string;
  sizeMm: string;
}

interface LinkEntry extends Record<string, unknown> {
  page: number;
  url: string;
  subtype: string;
}

interface MetaFields {
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator: string;
  producer: string;
  creationDate: string;
  modDate: string;
  pdfVersion: string;
}

const EMPTY_META: MetaFields = {
  title: '',
  author: '',
  subject: '',
  keywords: '',
  creator: '',
  producer: '',
  creationDate: '',
  modDate: '',
  pdfVersion: '',
};

export default function PdfInspectorExtractTool() {
  const { toast } = useToast();
  const registryRef = useRef(new DisposableRegistry());

  const [sourceBytes, setSourceBytes] = useState<Uint8Array | null>(null);
  const [sourceName, setSourceName] = useState('');
  const [password, setPassword] = useState('');
  const [tab, setTab] = useState<'overview' | 'text' | 'links' | 'images'>('overview');

  const [meta, setMeta] = useState<MetaFields>(EMPTY_META);
  const [boxes, setBoxes] = useState<PageBoxInfo[]>([]);
  const [pageTexts, setPageTexts] = useState<{ page: number; text: string }[]>([]);
  const [links, setLinks] = useState<LinkEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState('');

  const [exportFormat, setExportFormat] = useState<'image/png' | 'image/jpeg'>('image/png');
  const [exportScale, setExportScale] = useState(2.0);
  const [renderedImages, setRenderedImages] = useState<{ page: number; dataUrl: string; blob: Blob }[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');

  useEffect(() => {
    const reg = registryRef.current;
    return () => reg.disposeAll();
  }, []);

  const inspectBytes = async (bytes: Uint8Array, name: string, pwd?: string) => {
    setBusy(true);
    setProgress(15);
    setStatus(`Inspecting ${name}…`);
    setRenderedImages([]);
    try {
      // Read pdfjs metadata, text, boxes & link annotations safely
      const result = await withPdfJsDocument(bytes, pwd, async (pdf) => {
        const metaObj = await pdf.getMetadata().catch(() => ({ info: {} as Record<string, unknown> }));
        const info = (metaObj.info ?? {}) as Record<string, unknown>;
        const nextBoxes: PageBoxInfo[] = [];
        const nextTexts: { page: number; text: string }[] = [];
        const nextLinks: LinkEntry[] = [];

        for (let p = 1; p <= pdf.numPages; p++) {
          const page = await pdf.getPage(p);
          try {
            const vp = page.getViewport({ scale: 1 });
            const mb = page.view ?? [0, 0, vp.width, vp.height];
            const wPt = Math.round(vp.width * 10) / 10;
            const hPt = Math.round(vp.height * 10) / 10;
            const wMm = Math.round(wPt * 0.3528);
            const hMm = Math.round(hPt * 0.3528);

            nextBoxes.push({
              page: p,
              mediaBox: `[${mb.map((n) => Math.round(n)).join(', ')}]`,
              cropBox: `[0, 0, ${Math.round(vp.width)}, ${Math.round(vp.height)}]`,
              rotation: page.rotate ?? 0,
              sizePt: `${wPt} × ${hPt}`,
              sizeMm: `${wMm} × ${hMm} mm`,
            });

            const tc = await page.getTextContent();
            const text = tc.items
              .map((it) => ('str' in it ? it.str : ''))
              .join(' ')
              .replace(/\s+/g, ' ')
              .trim();
            nextTexts.push({ page: p, text });

            const annots = await page.getAnnotations();
            for (const a of annots) {
              const url = (a.url ?? a.unsafeUrl ?? '') as string;
              if (url) {
                nextLinks.push({ page: p, url, subtype: String(a.subtype ?? 'Link') });
              }
            }
          } finally {
            try {
              page.cleanup();
            } catch {
              /* ignore */
            }
          }
          setProgress(Math.round((p / pdf.numPages) * 100));
        }

        const headerStr = new TextDecoder('latin1').decode(bytes.slice(0, 12));
        const verMatch = headerStr.match(/PDF-(\d\.\d)/);

        return {
          info,
          pdfVersion: verMatch?.[1] ?? String(info.PDFFormatVersion ?? '1.7'),
          nextBoxes,
          nextTexts,
          nextLinks,
        };
      });

      // Supplement exact MediaBox/CropBox from pdf-lib when unencrypted
      let libMeta: Partial<MetaFields> = {};
      try {
        const libDoc = await PDFDocument.load(bytes);
        libMeta = {
          title: libDoc.getTitle() ?? '',
          author: libDoc.getAuthor() ?? '',
          subject: libDoc.getSubject() ?? '',
          keywords: libDoc.getKeywords() ?? '',
          creator: libDoc.getCreator() ?? '',
          producer: libDoc.getProducer() ?? '',
          creationDate: libDoc.getCreationDate()?.toISOString() ?? '',
          modDate: libDoc.getModificationDate()?.toISOString() ?? '',
        };
        const libPages = libDoc.getPages();
        result.nextBoxes.forEach((b, i) => {
          const lp = libPages[i];
          if (!lp) return;
          const mb = lp.getMediaBox();
          const cb = lp.getCropBox();
          b.mediaBox = `[${Math.round(mb.x)}, ${Math.round(mb.y)}, ${Math.round(mb.width)}, ${Math.round(mb.height)}]`;
          b.cropBox = `[${Math.round(cb.x)}, ${Math.round(cb.y)}, ${Math.round(cb.width)}, ${Math.round(cb.height)}]`;
        });
      } catch {
        /* password-protected PDF: rely on pdfjs metadata */
      }

      setSourceBytes(bytes);
      setSourceName(name.replace(/\.pdf$/i, ''));
      setMeta({
        title: libMeta.title || String(result.info.Title ?? ''),
        author: libMeta.author || String(result.info.Author ?? ''),
        subject: libMeta.subject || String(result.info.Subject ?? ''),
        keywords: libMeta.keywords || String(result.info.Keywords ?? ''),
        creator: libMeta.creator || String(result.info.Creator ?? ''),
        producer: libMeta.producer || String(result.info.Producer ?? ''),
        creationDate: libMeta.creationDate || String(result.info.CreationDate ?? ''),
        modDate: libMeta.modDate || String(result.info.ModDate ?? ''),
        pdfVersion: result.pdfVersion,
      });
      setBoxes(result.nextBoxes);
      setPageTexts(result.nextTexts);
      setLinks(result.nextLinks);
      toast(`Inspected ${result.nextBoxes.length} page(s), found ${result.nextLinks.length} link(s)`, { kind: 'success' });
    } catch (err) {
      toast('Could not inspect PDF', {
        description: err instanceof Error ? err.message : 'Check password if PDF is encrypted.',
        kind: 'error',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleFiles = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const bytes = new Uint8Array(await f.arrayBuffer());
    await inspectBytes(bytes, f.name, password || undefined);
  };

  const handleLoadDemo = async () => {
    const bytes = await generateDemoContractPdf();
    await inspectBytes(bytes, 'mutual-nda-draft.pdf');
  };

  const handleSaveMetadata = async () => {
    if (!sourceBytes) return;
    try {
      const doc = await PDFDocument.load(sourceBytes);
      doc.setTitle(meta.title);
      doc.setAuthor(meta.author);
      doc.setSubject(meta.subject);
      doc.setKeywords(meta.keywords.split(',').map((s) => s.trim()).filter(Boolean));
      doc.setCreator(meta.creator);
      doc.setProducer(meta.producer);
      doc.setModificationDate(new Date());
      const saved = await doc.save();
      downloadBlob(pdfBytesToBlob(saved), `${sourceName || 'document'}-meta-updated.pdf`);
      toast('Saved PDF with updated metadata', { kind: 'success' });
    } catch (err) {
      toast('Cannot edit metadata on encrypted PDF', {
        description: err instanceof Error ? err.message : 'Decrypt first.',
        kind: 'error',
      });
    }
  };

  const handleRenderImages = async () => {
    if (!sourceBytes) return;
    setBusy(true);
    setProgress(5);
    setStatus('Rendering pages to raster images…');
    try {
      const list: { page: number; dataUrl: string; blob: Blob }[] = [];
      await withPdfJsDocument(sourceBytes, password || undefined, async (pdf) => {
        for (let p = 1; p <= pdf.numPages; p++) {
          setStatus(`Rendering page ${p} / ${pdf.numPages}…`);
          const { canvas } = await renderPdfPageToCanvas(pdf, p, exportScale);
          const blob = await new Promise<Blob>((resolve, reject) =>
            canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Encode failed'))), exportFormat, 0.92)
          );
          list.push({ page: p, dataUrl: canvas.toDataURL(exportFormat, 0.9), blob });
          setProgress(Math.round((p / pdf.numPages) * 100));
        }
      });
      setRenderedImages(list);
      toast(`Rendered ${list.length} page image(s)`, { kind: 'success' });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadImagesZip = async () => {
    if (renderedImages.length === 0) return;
    const ext = exportFormat === 'image/png' ? 'png' : 'jpg';
    const zip = await createZip(
      renderedImages.map((img) => ({
        name: `${sourceName || 'page'}-${String(img.page).padStart(2, '0')}.${ext}`,
        content: img.blob,
      }))
    );
    downloadBlob(zip, `${sourceName || 'pdf'}-pages.zip`);
    toast('Downloaded page images ZIP', { kind: 'success' });
  };

  const combinedText = useMemo(
    () => pageTexts.map((p) => `--- Page ${p.page} ---\n${p.text}`).join('\n\n'),
    [pageTexts]
  );

  const filteredTexts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return pageTexts;
    return pageTexts.filter((p) => p.text.toLowerCase().includes(q));
  }, [pageTexts, searchQuery]);

  return (
    <ToolShell
      title="PDF Inspector, Metadata & Asset Extractor"
      description="Inspect page boxes, rotations, PDF version, and metadata (password optional in RAM). Edit & re-save metadata tags, extract searchable text, audit clickable URI links, and export pages as PNG/JPG/ZIP."
      badge="RAM Only"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
    >
      <div className="space-y-4">
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <DropZone
              compact={Boolean(sourceBytes)}
              accept="application/pdf"
              onFiles={handleFiles}
              title={sourceBytes ? 'Inspect another PDF' : 'Drop PDF to inspect, extract text & audit links'}
              subtitle="Zero server upload — password stays in tab RAM only"
            />
          </div>
          <SectionCard title="Password (Optional, RAM Only)" className="lg:col-span-4">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0 text-[var(--text-primary)]" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="For encrypted PDFs"
                className="w-full rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-2 text-xs text-[var(--text-primary)]"
              />
            </div>
          </SectionCard>
        </div>

        {busy && <ProgressBar value={progress} label={status} />}

        <div className="grid gap-3 sm:grid-cols-4">
          <StatCard label="Pages" value={boxes.length || '—'} hint={meta.pdfVersion ? `PDF v${meta.pdfVersion}` : '—'} />
          <StatCard label="File Size" value={sourceBytes ? formatBytes(sourceBytes.byteLength) : '—'} />
          <StatCard label="Clickable Links" value={links.length} hint="URI annotations" />
          <StatCard
            label="Extracted Chars"
            value={pageTexts.reduce((s, p) => s + p.text.length, 0).toLocaleString()}
            hint="Selectable text"
          />
        </div>

        <Tabs
          tabs={[
            { id: 'overview', label: 'Metadata & Boxes', badge: boxes.length },
            { id: 'text', label: 'Extract Text', badge: pageTexts.length },
            { id: 'links', label: 'Link / URL Auditor', badge: links.length },
            { id: 'images', label: 'Export Pages', badge: renderedImages.length },
          ]}
          active={tab}
          onChange={setTab}
        />

        {tab === 'overview' && (
          <div className="grid gap-4 lg:grid-cols-12">
            <SectionCard
              title="Editable Metadata"
              subtitle="Edit fields and download an updated vector PDF"
              className="lg:col-span-5"
              actions={
                sourceBytes && (
                  <ActionButton size="sm" icon={<Save className="h-3.5 w-3.5" />} onClick={handleSaveMetadata}>
                    Save PDF
                  </ActionButton>
                )
              }
            >
              <div className="space-y-2.5">
                {(
                  [
                    ['title', 'Title'],
                    ['author', 'Author'],
                    ['subject', 'Subject'],
                    ['keywords', 'Keywords (comma-separated)'],
                    ['creator', 'Creator'],
                    ['producer', 'Producer'],
                  ] as [keyof MetaFields, string][]
                ).map(([key, label]) => (
                  <label key={key} className="block text-xs text-[var(--text-secondary)]">
                    {label}
                    <input
                      value={meta[key]}
                      onChange={(e) => setMeta((prev) => ({ ...prev, [key]: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                    />
                  </label>
                ))}
                <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] text-[var(--text-muted)]">
                  <div>Created: {meta.creationDate || '—'}</div>
                  <div>Modified: {meta.modDate || '—'}</div>
                </div>
              </div>
            </SectionCard>

            <SectionCard title="Page Boxes & Geometry" className="lg:col-span-7">
              <DataTable<PageBoxInfo>
                emptyText="Drop a PDF or click Load Demo Sample."
                rows={boxes}
                columns={[
                  { key: 'page', label: 'Page', align: 'right' },
                  { key: 'sizePt', label: 'Points' },
                  { key: 'sizeMm', label: 'Dimensions' },
                  { key: 'rotation', label: 'Rotate°', align: 'right' },
                  { key: 'mediaBox', label: 'MediaBox' },
                  { key: 'cropBox', label: 'CropBox' },
                ]}
              />
            </SectionCard>
          </div>
        )}

        {tab === 'text' && (
          <SectionCard
            title="Extracted Selectable Text"
            actions={
              combinedText && (
                <div className="flex gap-2">
                  <CopyButton text={combinedText} label="Copy All" />
                  <ActionButton
                    size="sm"
                    variant="secondary"
                    icon={<Download className="h-3.5 w-3.5" />}
                    onClick={() => downloadText(combinedText, `${sourceName || 'pdf'}-text.txt`)}
                  >
                    Download TXT
                  </ActionButton>
                </div>
              )
            }
          >
            <div className="mb-3 flex items-center gap-2">
              <Search className="h-4 w-4 text-[var(--text-muted)]" />
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter pages containing text…"
                className="w-full max-w-sm rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </div>
            {filteredTexts.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No matching selectable text extracted.</p>
            ) : (
              <div className="space-y-3">
                {filteredTexts.map((p) => (
                  <div key={p.page} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3">
                    <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-[var(--text-secondary)]">
                      <span>Page {p.page}</span>
                      <CopyButton text={p.text} label="Copy Page" />
                    </div>
                    <p className="whitespace-pre-wrap font-mono text-xs leading-relaxed text-[var(--text-primary)]">
                      {p.text || '(no embedded text — scanned image page)'}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        )}

        {tab === 'links' && (
          <SectionCard
            title="Clickable URI Link Auditor"
            subtitle="Extracted directly from PDF Link annotations via page.getAnnotations()"
            actions={
              links.length > 0 && (
                <CopyButton text={links.map((l) => `p.${l.page}: ${l.url}`).join('\n')} label="Copy URLs" />
              )
            }
          >
            <DataTable<LinkEntry>
              emptyText="No clickable URI link annotations detected."
              rows={links}
              columns={[
                { key: 'page', label: 'Page', align: 'right' },
                { key: 'subtype', label: 'Type' },
                {
                  key: 'url',
                  label: 'Destination URL',
                  render: (row) => (
                    <a
                      href={row.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-[var(--text-primary)] underline underline-offset-2"
                    >
                      <span>{row.url}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ),
                },
              ]}
            />
          </SectionCard>
        )}

        {tab === 'images' && (
          <SectionCard
            title="Render & Export Pages as Images"
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as 'image/png' | 'image/jpeg')}
                  className="rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="image/png">PNG (Lossless)</option>
                  <option value="image/jpeg">JPEG (Compact)</option>
                </select>
                <select
                  value={exportScale}
                  onChange={(e) => setExportScale(Number(e.target.value))}
                  className="rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value={1}>1× (72 DPI)</option>
                  <option value={1.5}>1.5× (108 DPI)</option>
                  <option value={2}>2× (144 DPI)</option>
                  <option value={3}>3× (216 DPI)</option>
                </select>
                <ActionButton size="sm" variant="secondary" loading={busy} disabled={!sourceBytes} onClick={handleRenderImages}>
                  Render Pages
                </ActionButton>
                {renderedImages.length > 0 && (
                  <ActionButton size="sm" icon={<FolderArchive className="h-3.5 w-3.5" />} onClick={handleDownloadImagesZip}>
                    Download ZIP
                  </ActionButton>
                )}
              </div>
            }
          >
            {renderedImages.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                Choose format &amp; resolution above, then click &ldquo;Render Pages&rdquo;.
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {renderedImages.map((img) => {
                  const ext = exportFormat === 'image/png' ? 'png' : 'jpg';
                  return (
                    <div key={img.page} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2">
                      <img src={img.dataUrl} alt={`Page ${img.page}`} className="mx-auto max-h-44 rounded bg-white shadow-sm" />
                      <div className="mt-2 flex items-center justify-between text-[11px]">
                        <span className="text-[var(--text-secondary)]">
                          p.{img.page} • {formatBytes(img.blob.size)}
                        </span>
                        <button
                          type="button"
                          onClick={() => downloadBlob(img.blob, `${sourceName || 'page'}-${img.page}.${ext}`)}
                          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-primary)] cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>
        )}
      </div>
    </ToolShell>
  );
}
