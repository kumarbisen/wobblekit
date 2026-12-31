import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns3,
  Download,
  FileSpreadsheet,
  FileText,
  Plus,
  Rows3,
  ScanLine,
  Trash2,
} from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  DataTable,
  DisposableRegistry,
  DropZone,
  PDFDocument,
  ProgressBar,
  SectionCard,
  Tabs,
  ToolShell,
  exportCsv,
  exportXlsx,
  fileToImageData,
  pdfjsLib,
  readPdfPages,
  useToast,
  type DataTableColumn,
} from '../../../core';

type SourceTab = 'upload' | 'paste';

interface DetectedGrid {
  rows: number[]; // y coordinates of row splits
  cols: number[]; // x coordinates of col splits
  width: number;
  height: number;
}

const DEMO_RAW_TEXT = `Item Description      | HSN    | Qty | Rate (INR) | GST % | Amount (INR)
Cloud GPU Inference   | 998314 | 2   | 18,500.00  | 18%   | 37,000.00
WebGPU Migration      | 998313 | 1   | 42,000.00  | 18%   | 42,000.00
Security Audit        | 998316 | 1   | 25,000.00  | 18%   | 25,000.00
Annual Support Plan   | 998315 | 12  | 4,500.00   | 18%   | 54,000.00`;

function parseRawTextToTable(raw: string): string[][] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return [];

  // Detect delimiter: pipe, tab, CSV, or multi-space columns
  const pipeCount = lines.filter((l) => l.includes('|')).length;
  if (pipeCount >= Math.max(1, lines.length * 0.6)) {
    return lines
      .filter((l) => !/^[\s|:-]+$/.test(l)) // drop markdown separator lines
      .map((l) =>
        l
          .replace(/^\||\|$/g, '')
          .split('|')
          .map((c) => c.trim())
      );
  }

  const tabCount = lines.filter((l) => l.includes('\t')).length;
  if (tabCount >= Math.max(1, lines.length * 0.5)) {
    return lines.map((l) => l.split('\t').map((c) => c.trim()));
  }

  const commaCount = lines.filter((l) => l.split(',').length >= 3).length;
  if (commaCount >= Math.max(1, lines.length * 0.6)) {
    return lines.map((l) => l.split(',').map((c) => c.trim().replace(/^"|"$/g, '')));
  }

  // Fallback: split on 2+ spaces
  return lines.map((l) => l.trim().split(/\s{2,}/).map((c) => c.trim()));
}

function normalizeMatrix(matrix: string[][]): string[][] {
  if (matrix.length === 0) return [];
  const maxCols = Math.max(...matrix.map((r) => r.length), 1);
  return matrix.map((r) => {
    const next = [...r];
    while (next.length < maxCols) next.push('');
    return next;
  });
}

function detectImageGrid(imageData: ImageData): DetectedGrid {
  const { width: w, height: h, data } = imageData;
  const hProj = new Float32Array(h);
  const vProj = new Float32Array(w);

  for (let y = 0; y < h; y++) {
    let dark = 0;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (lum < 195) dark++;
    }
    hProj[y] = dark / w;
  }

  for (let x = 0; x < w; x++) {
    let dark = 0;
    for (let y = 0; y < h; y++) {
      const i = (y * w + x) * 4;
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (lum < 195) dark++;
    }
    vProj[x] = dark / h;
  }

  // Find peaks corresponding to horizontal/vertical rule lines, or fall back to whitespace valleys
  const findSplits = (proj: Float32Array, minGap: number): number[] => {
    const lines: number[] = [];
    const maxVal = Math.max(...proj);
    const lineThresh = Math.max(0.28, maxVal * 0.55);
    let inRun = false;
    let runStart = 0;
    for (let i = 0; i < proj.length; i++) {
      if (proj[i] >= lineThresh && !inRun) {
        inRun = true;
        runStart = i;
      } else if (proj[i] < lineThresh && inRun) {
        inRun = false;
        const mid = Math.round((runStart + i) / 2);
        if (lines.length === 0 || mid - lines[lines.length - 1] >= minGap) {
          lines.push(mid);
        }
      }
    }
    return lines;
  };

  let rows = findSplits(hProj, 16);
  let cols = findSplits(vProj, 24);

  // Whitespace-gap fallback when table has no visible borders
  if (rows.length < 3) {
    rows = [0];
    let inBand = false;
    for (let y = 2; y < h - 2; y++) {
      const hasInk = hProj[y] > 0.015;
      if (hasInk && !inBand) {
        inBand = true;
        if (y - rows[rows.length - 1] >= 16) rows.push(Math.max(0, y - 3));
      } else if (!hasInk && inBand) {
        inBand = false;
      }
    }
    rows.push(h - 1);
  }
  if (cols.length < 2) {
    cols = [0, Math.round(w * 0.42), Math.round(w * 0.62), Math.round(w * 0.8), w - 1];
  }

  return { rows, cols, width: w, height: h };
}

async function extractTableFromPdf(buf: ArrayBuffer): Promise<string[][]> {
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buf) });
  const doc = await loadingTask.promise;
  let content;
  try {
    const page = await doc.getPage(1);
    content = await page.getTextContent();
  } finally {
    void doc.destroy().catch(() => undefined);
  }

  interface TextCell {
    str: string;
    x: number;
    y: number;
  }

  const items: TextCell[] = [];
  for (const item of content.items) {
    if ('str' in item && item.str.trim().length > 0) {
      const t = item.transform as number[];
      items.push({ str: item.str.trim(), x: t[4], y: t[5] });
    }
  }
  if (items.length === 0) return [];

  // Cluster by Y coordinate (PDF Y grows upward, so sort descending)
  items.sort((a, b) => b.y - a.y || a.x - b.x);
  const rowGroups: TextCell[][] = [];
  for (const it of items) {
    const last = rowGroups[rowGroups.length - 1];
    if (!last || Math.abs(last[0].y - it.y) > 7) {
      rowGroups.push([it]);
    } else {
      last.push(it);
    }
  }

  // Cluster global X anchor positions into column buckets
  const xs = items.map((i) => i.x).sort((a, b) => a - b);
  const colAnchors: number[] = [];
  for (const x of xs) {
    if (colAnchors.length === 0 || x - colAnchors[colAnchors.length - 1] > 38) {
      colAnchors.push(x);
    }
  }

  const matrix = rowGroups.map((group) => {
    const row = new Array(colAnchors.length).fill('');
    group.sort((a, b) => a.x - b.x);
    for (const cell of group) {
      let bestCol = 0;
      let bestDist = Infinity;
      for (let c = 0; c < colAnchors.length; c++) {
        const d = Math.abs(colAnchors[c] - cell.x);
        if (d < bestDist) {
          bestDist = d;
          bestCol = c;
        }
      }
      row[bestCol] = row[bestCol] ? `${row[bestCol]} ${cell.str}` : cell.str;
    }
    return row;
  });

  // Drop empty trailing/leading columns
  const nonEmptyCols = colAnchors
    .map((_, ci) => ci)
    .filter((ci) => matrix.some((r) => r[ci].trim().length > 0));
  return matrix.map((r) => nonEmptyCols.map((ci) => r[ci]));
}

async function generateDemoInvoicePdfBlob(): Promise<Blob> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 420]);
  const rows = [
    ['Item Description', 'HSN/SAC', 'Qty', 'Rate (INR)', 'Amount (INR)'],
    ['WebGPU Inference Engine', '998314', '1', '65,000.00', '65,000.00'],
    ['Privacy Redaction Module', '998313', '2', '18,000.00', '36,000.00'],
    ['GST Reconciliation Suite', '998315', '1', '24,500.00', '24,500.00'],
    ['Studio Audio DSP Pack', '998316', '3', '7,200.00', '21,600.00'],
    ['Annual Support SLA', '998319', '1', '15,000.00', '15,000.00'],
  ];
  const colX = [42, 260, 345, 405, 495];
  let y = 340;

  page.drawText('LOCAL AI STUDIO — SAMPLE TAX INVOICE TABLE', { x: 42, y: 382, size: 14 });
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    for (let c = 0; c < row.length; c++) {
      page.drawText(row[c], { x: colX[c], y, size: r === 0 ? 11 : 10 });
    }
    page.drawLine({
      start: { x: 38, y: y - 8 },
      end: { x: 574, y: y - 8 },
      thickness: r === 0 ? 1.5 : 0.6,
    });
    y -= 32;
  }
  const bytes = await doc.save();
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

export default function TableExtractorTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [sourceTab, setSourceTab] = useState<SourceTab>('upload');
  const [rawText, setRawText] = useState(DEMO_RAW_TEXT);
  const [sourceName, setSourceName] = useState('');
  const [previewImg, setPreviewImg] = useState<ImageData | null>(null);
  const [grid, setGrid] = useState<DetectedGrid | null>(null);
  const [matrix, setMatrix] = useState<string[][]>([]);
  const [hasHeader, setHasHeader] = useState(true);

  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    return () => {
      registryRef.current?.disposeAll();
    };
  }, []);

  // Draw preview canvas with detected grid overlay
  useEffect(() => {
    if (!previewImg || !overlayCanvasRef.current) return;
    const c = overlayCanvasRef.current;
    c.width = previewImg.width;
    c.height = previewImg.height;
    const ctx = c.getContext('2d')!;
    ctx.putImageData(previewImg, 0, 0);

    if (grid) {
      ctx.save();
      ctx.strokeStyle = 'rgba(99, 102, 241, 0.85)';
      ctx.lineWidth = 2;
      for (const y of grid.rows) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(grid.width, y);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(20, 184, 166, 0.85)';
      for (const x of grid.cols) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, grid.height);
        ctx.stroke();
      }
      ctx.restore();
    }
  }, [previewImg, grid]);

  const handleLoadDemoPdf = useCallback(async () => {
    try {
      const pdfBlob = await generateDemoInvoicePdfBlob();
      const buf = await pdfBlob.arrayBuffer();
      const extracted = normalizeMatrix(await extractTableFromPdf(buf));
      const rendered = await readPdfPages(buf, { maxPages: 1, renderScale: 1.3 });
      const pageCanvas = rendered.pages[0]?.canvas;
      if (pageCanvas) {
        const id = pageCanvas.getContext('2d')!.getImageData(0, 0, pageCanvas.width, pageCanvas.height);
        setPreviewImg(id);
        setGrid(detectImageGrid(id));
      }
      setSourceTab('upload');
      setSourceName('sample-invoice-table.pdf');
      setMatrix(extracted);
      setHasHeader(true);
      toast(`Extracted ${extracted.length} rows × ${extracted[0]?.length ?? 0} columns from real PDF!`, { kind: 'success' });
    } catch (err) {
      toast('Demo PDF extraction failed', { description: err instanceof Error ? err.message : undefined, kind: 'error' });
    }
  }, [toast]);

  const handleFiles = useCallback(async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setSourceName(file.name);

    try {
      if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
        const buf = await file.arrayBuffer();
        const extracted = normalizeMatrix(await extractTableFromPdf(buf));
        const rendered = await readPdfPages(buf, { maxPages: 1, renderScale: 1.3 });
        const pageCanvas = rendered.pages[0]?.canvas;
        if (pageCanvas) {
          const id = pageCanvas.getContext('2d')!.getImageData(0, 0, pageCanvas.width, pageCanvas.height);
          setPreviewImg(id);
          setGrid(detectImageGrid(id));
        }
        setMatrix(extracted);
        toast(
          extracted.length > 0
            ? `Extracted ${extracted.length} rows from PDF text coordinates`
            : 'Scanned PDF detected — click "Run OCR Table Extraction"',
          { kind: extracted.length > 0 ? 'success' : 'info' }
        );
      } else {
        const { imageData } = await fileToImageData(file, 1024);
        setPreviewImg(imageData);
        const g = detectImageGrid(imageData);
        setGrid(g);
        toast(`Detected ${Math.max(1, g.rows.length - 1)} row bands × ${Math.max(1, g.cols.length - 1)} cols`, {
          description: 'Click "Run OCR Table Extraction" to read cell text locally.',
          kind: 'info',
        });
      }
    } catch (err) {
      toast('Failed to read file', { description: err instanceof Error ? err.message : undefined, kind: 'error' });
    }
  }, [toast]);

  const runOcrExtraction = useCallback(async () => {
    if (!previewImg) return;
    setOcrRunning(true);
    setOcrProgress(5);
    let worker: { recognize: (img: HTMLCanvasElement, opts?: Record<string, unknown>, out?: Record<string, boolean>) => Promise<{ data: { blocks: { paragraphs: { lines: { words: { text: string; bbox: { x0: number; y0: number; x1: number; y1: number } }[] }[] }[] }[] | null; text: string } }>; terminate: () => Promise<unknown> } | null = null;

    try {
      const Tesseract = await import('tesseract.js');
      worker = await Tesseract.createWorker('eng', 1, {
        logger: (m) => {
          if (typeof m.progress === 'number') setOcrProgress(Math.round(m.progress * 100));
        },
      });
      const c = document.createElement('canvas');
      c.width = previewImg.width;
      c.height = previewImg.height;
      c.getContext('2d')!.putImageData(previewImg, 0, 0);

      const res = await worker.recognize(c, {}, { blocks: true, text: true });
      const activeGrid = grid ?? detectImageGrid(previewImg);

      const words: { text: string; cx: number; cy: number }[] = [];
      for (const b of res.data.blocks ?? []) {
        for (const p of b.paragraphs ?? []) {
          for (const l of p.lines ?? []) {
            for (const w of l.words ?? []) {
              const t = w.text.trim();
              if (!t) continue;
              words.push({
                text: t,
                cx: (w.bbox.x0 + w.bbox.x1) / 2,
                cy: (w.bbox.y0 + w.bbox.y1) / 2,
              });
            }
          }
        }
      }

      if (words.length > 0 && activeGrid.rows.length >= 2 && activeGrid.cols.length >= 2) {
        const rCount = activeGrid.rows.length - 1;
        const cCount = activeGrid.cols.length - 1;
        const built: string[][] = Array.from({ length: rCount }, () => new Array(cCount).fill(''));
        for (const w of words) {
          let ri = 0;
          for (let r = 0; r < rCount; r++) {
            if (w.cy >= activeGrid.rows[r] && w.cy <= activeGrid.rows[r + 1]) {
              ri = r;
              break;
            }
          }
          let ci = 0;
          for (let col = 0; col < cCount; col++) {
            if (w.cx >= activeGrid.cols[col] && w.cx <= activeGrid.cols[col + 1]) {
              ci = col;
              break;
            }
          }
          built[ri][ci] = built[ri][ci] ? `${built[ri][ci]} ${w.text}` : w.text;
        }
        const filtered = built.filter((r) => r.some((cell) => cell.trim().length > 0));
        setMatrix(normalizeMatrix(filtered));
        toast(`OCR populated ${filtered.length} table rows`, { kind: 'success' });
      } else {
        const parsed = normalizeMatrix(parseRawTextToTable(res.data.text));
        setMatrix(parsed);
        toast(`OCR extracted ${parsed.length} rows`, { kind: 'success' });
      }
    } catch (err) {
      toast('OCR unavailable offline / blocked', {
        description: err instanceof Error ? err.message : 'Switch to Paste Raw Text or drop a selectable PDF.',
        kind: 'warning',
      });
    } finally {
      if (worker) void worker.terminate().catch(() => undefined);
      setOcrRunning(false);
    }
  }, [previewImg, grid, toast]);

  const handleParseText = () => {
    const parsed = normalizeMatrix(parseRawTextToTable(rawText));
    if (parsed.length === 0) {
      toast('Nothing to parse — paste tab, pipe, comma, or spaced columns', { kind: 'warning' });
      return;
    }
    setMatrix(parsed);
    setSourceName('pasted-table');
    toast(`Parsed ${parsed.length} rows × ${parsed[0].length} columns`, { kind: 'success' });
  };

  const headers = useMemo(() => {
    if (matrix.length === 0) return [];
    const colCount = matrix[0].length;
    if (hasHeader) return matrix[0].map((h, i) => h || `Column ${i + 1}`);
    return Array.from({ length: colCount }, (_, i) => `Col ${i + 1}`);
  }, [matrix, hasHeader]);

  const bodyRows = useMemo(() => (hasHeader ? matrix.slice(1) : matrix), [matrix, hasHeader]);

  const updateCell = (rowIndex: number, colIndex: number, value: string) => {
    setMatrix((prev) =>
      prev.map((r, ri) =>
        ri === rowIndex ? r.map((c, ci) => (ci === colIndex ? value : c)) : r
      )
    );
  };

  const tableRows: Record<string, unknown>[] = useMemo(
    () =>
      bodyRows.map((row, idx) => {
        const obj: Record<string, unknown> = { __idx: hasHeader ? idx + 1 : idx };
        headers.forEach((h, ci) => {
          obj[`c${ci}`] = row[ci] ?? '';
          obj[h] = row[ci] ?? '';
        });
        return obj;
      }),
    [bodyRows, headers, hasHeader]
  );

  const tableColumns: DataTableColumn<Record<string, unknown>>[] = useMemo(() => {
    const cols: DataTableColumn<Record<string, unknown>>[] = headers.map((h, ci) => ({
      key: `c${ci}`,
      label: h,
      render: (row) => {
        const realRowIdx = Number(row.__idx);
        return (
          <input
            type="text"
            value={String(matrix[realRowIdx]?.[ci] ?? '')}
            onChange={(e) => updateCell(realRowIdx, ci, e.target.value)}
            className="w-full min-w-[96px] rounded border border-transparent bg-transparent px-1.5 py-0.5 text-xs text-[var(--text-primary)] focus:border-indigo-500 focus:bg-[var(--bg-input)] focus:outline-none"
          />
        );
      },
    }));
    cols.push({
      key: '__actions',
      label: '',
      align: 'center',
      render: (row) => {
        const realRowIdx = Number(row.__idx);
        return (
          <button
            type="button"
            onClick={() => setMatrix((prev) => prev.filter((_, i) => i !== realRowIdx))}
            className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
            title="Delete row"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        );
      },
    });
    return cols;
  }, [headers, matrix]);

  const structuredJson = useMemo(() => {
    const records = bodyRows.map((row) =>
      Object.fromEntries(headers.map((h, i) => [h, row[i] ?? '']))
    );
    return JSON.stringify(records, null, 2);
  }, [bodyRows, headers]);

  const markdownTable = useMemo(() => {
    if (headers.length === 0) return '';
    const line = (cells: string[]) => `| ${cells.map((c) => c.replace(/\|/g, '\\|')).join(' | ')} |`;
    const sep = `| ${headers.map(() => '---').join(' | ')} |`;
    return [line(headers), sep, ...bodyRows.map(line)].join('\n');
  }, [headers, bodyRows]);

  const handleExportCsv = () => {
    if (matrix.length === 0) return;
    exportCsv(matrix, `${sourceName.replace(/\.[^.]+$/, '') || 'table'}.csv`);
    toast('Exported CSV', { kind: 'success' });
  };

  const handleExportXlsx = () => {
    if (headers.length === 0) return;
    const records = bodyRows.map((row) =>
      Object.fromEntries(headers.map((h, i) => [h, row[i] ?? '']))
    );
    exportXlsx([{ name: 'Extracted Table', rows: records }], `${sourceName.replace(/\.[^.]+$/, '') || 'table'}.xlsx`);
    toast('Exported Excel (.xlsx)', { kind: 'success' });
  };

  const handleExportJson = () => {
    const blob = new Blob([structuredJson], { type: 'application/json' });
    const url = registryRef.current!.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sourceName.replace(/\.[^.]+$/, '') || 'table'}.json`;
    a.click();
    setTimeout(() => registryRef.current?.revokeObjectURL(url), 1000);
    toast('Exported JSON', { kind: 'success' });
  };

  return (
    <ToolShell
      title="Auto-Table Extractor (PDF / Image → CSV)"
      description="Extract structured tables from PDFs (exact X/Y text coordinates), images (grid projection lines + optional Tesseract OCR), or raw aligned text. Edit cells inline and export CSV, XLSX, JSON, or Markdown."
      badge="Tool #38"
      worksOfflineInstant
      onLoadSample={handleLoadDemoPdf}
      sampleLabel="Load Demo Invoice PDF"
    >
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Tabs
            tabs={[
              { id: 'upload', label: 'PDF / Image File' },
              { id: 'paste', label: 'Paste Raw Text' },
            ]}
            active={sourceTab}
            onChange={setSourceTab}
          />
        </div>

        {sourceTab === 'upload' ? (
          <div className="grid gap-5 lg:grid-cols-[1fr_1fr]">
            <DropZone
              accept="application/pdf,image/*"
              onFiles={handleFiles}
              title="Drop a PDF invoice/report or table screenshot"
              subtitle="Selectable PDFs extract losslessly via X/Y coordinates; images show live detected grid"
            />
            {previewImg ? (
              <SectionCard
                title="Detected Grid Overlay"
                subtitle={`Horizontal rows: ${Math.max(0, (grid?.rows.length ?? 1) - 1)} • Columns: ${Math.max(0, (grid?.cols.length ?? 1) - 1)}`}
                actions={
                  <ActionButton
                    size="sm"
                    variant="secondary"
                    loading={ocrRunning}
                    onClick={runOcrExtraction}
                    icon={<ScanLine className="h-3.5 w-3.5" />}
                  >
                    Run OCR Extraction
                  </ActionButton>
                }
              >
                <canvas ref={overlayCanvasRef} className="max-h-72 w-full rounded-lg border border-[var(--border-subtle)] bg-white object-contain" />
                {ocrRunning && (
                  <div className="mt-3">
                    <ProgressBar value={ocrProgress} label="Running Tesseract.js cell OCR…" />
                  </div>
                )}
              </SectionCard>
            ) : (
              <SectionCard title="How it works">
                <ul className="space-y-2 text-xs text-[var(--text-secondary)]">
                  <li>• <strong>PDF files:</strong> Reads exact glyph X/Y coordinates locally with pdf.js — instant & zero OCR errors.</li>
                  <li>• <strong>Images:</strong> Detects horizontal & vertical projection lines and maps OCR word boxes into cells.</li>
                  <li>• <strong>Raw text:</strong> Auto-parses pipe, tab, CSV, or multi-space aligned tables.</li>
                </ul>
              </SectionCard>
            )}
          </div>
        ) : (
          <SectionCard
            title="Paste Aligned Text / TSV / Pipe / CSV"
            actions={
              <ActionButton size="sm" onClick={handleParseText} icon={<FileText className="h-3.5 w-3.5" />}>
                Extract Table
              </ActionButton>
            }
          >
            <textarea
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              rows={6}
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-input)] p-3 font-mono text-xs text-[var(--text-primary)] focus:border-indigo-500 focus:outline-none"
              placeholder="Paste rows separated by |, tab, comma, or spaces…"
            />
          </SectionCard>
        )}

        {matrix.length > 0 && (
          <SectionCard
            title={`Editable Extracted Grid (${bodyRows.length} rows × ${headers.length} columns)`}
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <label className="mr-1 flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={hasHeader}
                    onChange={(e) => setHasHeader(e.target.checked)}
                    className="h-3.5 w-3.5 accent-indigo-500"
                  />
                  First row is header
                </label>
                <ActionButton
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setMatrix((prev) => [...prev, new Array(prev[0]?.length ?? 1).fill('')])
                  }
                  icon={<Rows3 className="h-3.5 w-3.5" />}
                >
                  + Row
                </ActionButton>
                <ActionButton
                  size="sm"
                  variant="ghost"
                  onClick={() => setMatrix((prev) => prev.map((r) => [...r, '']))}
                  icon={<Columns3 className="h-3.5 w-3.5" />}
                >
                  + Col
                </ActionButton>
                <ActionButton
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    setMatrix((prev) =>
                      prev.filter((r) => r.some((cell) => cell.trim().length > 0)).map((r) => r.map((c) => c.trim()))
                    )
                  }
                  icon={<Plus className="h-3.5 w-3.5 rotate-45" />}
                >
                  Clean Empty
                </ActionButton>
              </div>
            }
          >
            <DataTable columns={tableColumns} rows={tableRows} maxHeight="max-h-[400px]" />

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-4">
              <div className="flex flex-wrap gap-2">
                <ActionButton size="sm" onClick={handleExportCsv} icon={<Download className="h-3.5 w-3.5" />}>
                  Export CSV
                </ActionButton>
                <ActionButton size="sm" variant="secondary" onClick={handleExportXlsx} icon={<FileSpreadsheet className="h-3.5 w-3.5" />}>
                  Export Excel (.xlsx)
                </ActionButton>
                <ActionButton size="sm" variant="secondary" onClick={handleExportJson}>
                  JSON
                </ActionButton>
              </div>
              <div className="flex flex-wrap gap-2">
                <CopyButton text={markdownTable} label="Copy Markdown" />
                <CopyButton text={structuredJson} label="Copy JSON" />
              </div>
            </div>
          </SectionCard>
        )}
      </div>
    </ToolShell>
  );
}
