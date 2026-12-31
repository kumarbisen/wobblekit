import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  Plus,
  ScanText,
  Trash2,
} from 'lucide-react';
import {
  ActionButton,
  DataTable,
  DisposableRegistry,
  downloadText,
  DropZone,
  exportCsv,
  exportXlsx,
  extractIndianEntities,
  fileToImageData,
  generateReceiptCanvas,
  ProgressBar,
  readPdfPages,
  SectionCard,
  StatCard,
  ToolShell,
  useToast,
} from '../../../core';
import { formatInr } from '../shared/gst';
import { runTesseractOcr } from '../shared/ocr';

interface BillLineItem extends Record<string, unknown> {
  id: string;
  description: string;
  qty: number;
  rate: number;
  amount: number;
}

interface ParsedBill {
  vendor: string;
  invoiceNo: string;
  date: string;
  gstin: string;
  subtotal: number;
  tax: number;
  total: number;
  items: BillLineItem[];
}

const DEMO_MIXED_TEXT = `भारत फ्रेश मार्ट / BHARAT FRESH MART
इंदिरानगर, बेंगलुरु 560038
GSTIN: 29ABCDE1234F1Z5
Bill No: INV-2026-8841  Date: 28/12/2026
-------------------------------------
बासमती चावल (Organic Rice) 5kg    1 x 480.00    ₹ 480.00
सरसों तेल (Cold Pressed Oil) 1L   1 x 320.00    ₹ 320.00
दार्जिलिंग चाय (Tea) 250g         1 x 245.00    ₹ 245.00
बादाम (Almonds) 500g              1 x 560.00    ₹ 560.00
A2 दूध (A2 Milk) 2L               2 x 80.00     ₹ 160.00
-------------------------------------
Subtotal / उप-योग                              ₹ 1,765.00
CGST (2.5%)                                      ₹ 44.13
SGST (2.5%)                                      ₹ 44.13
कुल राशि / TOTAL PAID (UPI)                    ₹ 1,853.26
UPI: mart@okicici`;

function parseAmount(raw: string): number {
  const n = parseFloat(raw.replace(/[₹,RsINR\s]/gi, ''));
  return Number.isFinite(n) ? n : 0;
}

function parseBillText(rawText: string): ParsedBill {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const entities = extractIndianEntities(rawText);

  const vendor =
    lines.find(
      (l) =>
        !/gstin|bill|inv|date|subtotal|total|cgst|sgst|igst|---/i.test(l) && l.length >= 3
    ) ?? '';

  const invMatch = rawText.match(/(?:bill|invoice|inv|रसीद|बिल)\s*(?:no\.?|#|संख्या)?\s*[:.-]?\s*([A-Z0-9/-]{3,24})/i);
  const invoiceNo = invMatch?.[1] ?? '';
  const date = entities.dates[0] ?? '';
  const gstin = entities.gstin[0] ?? '';

  let subtotal = 0;
  let tax = 0;
  let total = 0;
  const items: BillLineItem[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^[-=_*]{4,}$/.test(line)) continue;

    // Totals & taxes
    const amtMatch = line.match(/(?:₹|Rs\.?|INR)?\s*([\d,]+\.\d{1,2}|[\d,]+)\s*$/i);
    if (/grand\s*total|total\s*paid|कुल\s*राशि|\btotal\b/i.test(line) && !/sub\s*total/i.test(line)) {
      if (amtMatch) total = parseAmount(amtMatch[1]);
      continue;
    }
    if (/sub\s*total|उप[-\s]*योग/i.test(line)) {
      if (amtMatch) subtotal = parseAmount(amtMatch[1]);
      continue;
    }
    if (/\b(?:cgst|sgst|igst|gst|tax|कर)\b/i.test(line) && !/gstin/i.test(line)) {
      if (amtMatch) tax += parseAmount(amtMatch[1]);
      continue;
    }
    if (/gstin|invoice|bill\s*no|date:|upi:|thank|visit/i.test(line)) continue;

    // Qty x Rate Amount pattern
    const qxr = line.match(/^(.+?)\s+(\d+(?:\.\d+)?)\s*[x×*]\s*([\d,]+(?:\.\d{1,2})?)\s+(?:₹|Rs\.?)?\s*([\d,]+(?:\.\d{1,2})?)\s*$/i);
    if (qxr) {
      const qty = parseFloat(qxr[2]);
      const rate = parseAmount(qxr[3]);
      const amount = parseAmount(qxr[4]);
      items.push({
        id: `row-${i}-${Date.now()}`,
        description: qxr[1].trim(),
        qty: Number.isFinite(qty) ? qty : 1,
        rate,
        amount,
      });
      continue;
    }

    // Description + trailing price
    const simple = line.match(/^(.+?)\s{2,}(?:₹|Rs\.?|INR)?\s*([\d,]+(?:\.\d{1,2})?)\s*$/i)
      ?? line.match(/^(.+?)\s+(?:₹|Rs\.?)\s*([\d,]+(?:\.\d{1,2})?)\s*$/i);
    if (simple && simple[1].trim().length >= 2) {
      const amount = parseAmount(simple[2]);
      if (amount > 0) {
        items.push({
          id: `row-${i}-${Date.now()}`,
          description: simple[1].trim(),
          qty: 1,
          rate: amount,
          amount,
        });
      }
    }
  }

  const computedSub = items.reduce((s, r) => s + r.amount, 0);
  if (subtotal === 0) subtotal = Math.round(computedSub * 100) / 100;
  if (total === 0) total = Math.round((subtotal + tax) * 100) / 100;

  return { vendor, invoiceNo, date, gstin, subtotal, tax: Math.round(tax * 100) / 100, total, items };
}

export default function HindiBillOcrTool() {
  const { toast } = useToast();
  const registryRef = useRef(new DisposableRegistry());
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const [lang, setLang] = useState<'hin+eng' | 'eng' | 'hin'>('hin+eng');
  const [rawText, setRawText] = useState('');
  const [imageReady, setImageReady] = useState(false);
  const [sourceCanvas, setSourceCanvas] = useState<HTMLCanvasElement | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [warning, setWarning] = useState<string | null>(null);

  const [vendor, setVendor] = useState('');
  const [invoiceNo, setInvoiceNo] = useState('');
  const [date, setDate] = useState('');
  const [gstin, setGstin] = useState('');
  const [taxAmount, setTaxAmount] = useState(0);
  const [items, setItems] = useState<BillLineItem[]>([]);

  useEffect(() => {
    const reg = registryRef.current;
    return () => reg.disposeAll();
  }, []);

  useEffect(() => {
    if (previewCanvasRef.current && sourceCanvas) {
      previewCanvasRef.current.width = sourceCanvas.width;
      previewCanvasRef.current.height = sourceCanvas.height;
      previewCanvasRef.current.getContext('2d')!.drawImage(sourceCanvas, 0, 0);
    }
  }, [sourceCanvas]);

  const applyParsed = (text: string) => {
    const parsed = parseBillText(text);
    setVendor(parsed.vendor);
    setInvoiceNo(parsed.invoiceNo);
    setDate(parsed.date);
    setGstin(parsed.gstin);
    setTaxAmount(parsed.tax);
    setItems(parsed.items);
  };

  const subtotal = useMemo(
    () => Math.round(items.reduce((s, r) => s + r.amount, 0) * 100) / 100,
    [items]
  );
  const grandTotal = useMemo(() => Math.round((subtotal + taxAmount) * 100) / 100, [subtotal, taxAmount]);

  const handleLoadDemo = () => {
    const canvas = generateReceiptCanvas();
    setSourceCanvas(canvas);
    setImageReady(true);
    setWarning(null);
    setRawText(DEMO_MIXED_TEXT);
    applyParsed(DEMO_MIXED_TEXT);
    toast('Loaded bilingual Hindi + English receipt demo', { kind: 'success' });
  };

  const handleFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setWarning(null);
    try {
      if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
        const res = await readPdfPages(file, { maxPages: 3, renderScale: 1.8, renderCanvas: true });
        const firstCanvas = res.pages[0]?.canvas ?? null;
        if (firstCanvas) {
          setSourceCanvas(firstCanvas);
          setImageReady(true);
        }
        const embeddedText = res.pages.map((p) => p.text).join('\n').trim();
        if (embeddedText.length > 20) {
          setRawText(embeddedText);
          applyParsed(embeddedText);
          toast(`Extracted text from ${res.pages.length} PDF page(s)`, { kind: 'success' });
        } else if (firstCanvas) {
          await runOcrOnCanvas(firstCanvas);
        }
      } else {
        const { canvas } = await fileToImageData(file, 1600);
        setSourceCanvas(canvas);
        setImageReady(true);
        await runOcrOnCanvas(canvas);
      }
    } catch {
      toast('Could not read uploaded file', { kind: 'error' });
    }
  };

  const runOcrOnCanvas = async (canvas: HTMLCanvasElement) => {
    const ac = registryRef.current.createAbortController();
    setRunning(true);
    setProgress(5);
    setStatus(`Initializing Tesseract (${lang})…`);
    setWarning(null);
    try {
      const res = await runTesseractOcr(canvas, {
        lang,
        signal: ac.signal,
        onProgress: (p, s) => {
          setProgress(p);
          setStatus(s);
        },
      });
      if (res.warning) {
        setWarning(res.warning);
        toast('OCR language data unreachable', { description: 'You can edit/paste text manually and still parse to Excel.', kind: 'warning' });
        return;
      }
      setRawText(res.text);
      applyParsed(res.text);
      toast(`OCR complete (${res.confidence}% confidence)`, { kind: 'success' });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setWarning('OCR failed unexpectedly. Edit or paste raw bill text manually below.');
      }
    } finally {
      setRunning(false);
    }
  };

  const updateRow = (id: string, field: keyof BillLineItem, value: string) => {
    setItems((prev) =>
      prev.map((row) => {
        if (row.id !== id) return row;
        if (field === 'description') return { ...row, description: value };
        const n = parseFloat(value);
        const safe = Number.isFinite(n) ? n : 0;
        const next = { ...row, [field]: safe };
        if (field === 'qty' || field === 'rate') {
          next.amount = Math.round(next.qty * next.rate * 100) / 100;
        }
        return next;
      })
    );
  };

  const addRow = () => {
    setItems((prev) => [
      ...prev,
      { id: `row-${Date.now()}`, description: 'New Item / नया आइटम', qty: 1, rate: 0, amount: 0 },
    ]);
  };

  const handleExportCsv = () => {
    const rows = items.map((r, idx) => ({
      SrNo: idx + 1,
      Vendor: vendor,
      InvoiceNo: invoiceNo,
      Date: date,
      GSTIN: gstin,
      Description: r.description,
      Qty: r.qty,
      Rate_INR: r.rate,
      Amount_INR: r.amount,
    }));
    exportCsv(rows, `${invoiceNo || 'hindi-bill'}.csv`);
    toast('Exported CSV', { kind: 'success' });
  };

  const handleExportXlsx = () => {
    exportXlsx(
      [
        {
          name: 'Summary',
          rows: [
            { Field: 'Vendor / दुकान', Value: vendor },
            { Field: 'Invoice No', Value: invoiceNo },
            { Field: 'Date', Value: date },
            { Field: 'GSTIN', Value: gstin },
            { Field: 'Subtotal (INR)', Value: subtotal },
            { Field: 'GST / Tax (INR)', Value: taxAmount },
            { Field: 'Grand Total (INR)', Value: grandTotal },
            { Field: 'Line Item Count', Value: items.length },
          ],
        },
        {
          name: 'Line Items',
          rows: items.map((r, i) => ({
            SrNo: i + 1,
            Description: r.description,
            Qty: r.qty,
            Rate: r.rate,
            Amount: r.amount,
          })),
        },
        {
          name: 'Raw OCR',
          rows: rawText.split(/\r?\n/).map((line, i) => ({ LineNo: i + 1, Text: line })),
        },
      ],
      `${invoiceNo || 'hindi-bill'}.xlsx`
    );
    toast('Exported multi-sheet Excel workbook', { kind: 'success' });
  };

  const handleExportJson = () => {
    downloadText(
      JSON.stringify({ vendor, invoiceNo, date, gstin, subtotal, tax: taxAmount, total: grandTotal, items }, null, 2),
      `${invoiceNo || 'hindi-bill'}.json`,
      'application/json'
    );
    toast('Exported JSON', { kind: 'success' });
  };

  return (
    <ToolShell
      title="Mixed Hindi + English Bill OCR → Excel"
      description="Extract Devanagari + English thermal receipts, bills, or notices into structured editable tables and export multi-sheet Excel (.xlsx), CSV, or JSON."
      badge="हिन्दी + EN"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        items.length > 0 && (
          <>
            <ActionButton size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={handleExportCsv}>
              CSV
            </ActionButton>
            <ActionButton size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={handleExportJson}>
              JSON
            </ActionButton>
            <ActionButton size="sm" icon={<FileSpreadsheet className="h-3.5 w-3.5" />} onClick={handleExportXlsx}>
              Excel (.xlsx)
            </ActionButton>
          </>
        )
      }
    >
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <SectionCard title="Upload Bill / Notice">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-[var(--text-secondary)]">OCR Language</span>
              <div className="flex gap-1.5">
                {(['hin+eng', 'eng', 'hin'] as const).map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setLang(l)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                      lang === l
                        ? 'border-indigo-500 bg-indigo-500/15 text-indigo-300'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {l === 'hin+eng' ? 'Hindi+Eng' : l === 'hin' ? 'Hindi' : 'English'}
                  </button>
                ))}
              </div>
            </div>
            <DropZone
              compact
              accept="image/*,application/pdf"
              onFiles={handleFiles}
              title="Drop bill photo, thermal receipt, or PDF"
              subtitle="Supports Devanagari + English via local Tesseract.js"
            />
            {running && <ProgressBar value={progress} label={status} className="mt-3" />}
            {warning && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <span>{warning}</span>
              </div>
            )}
            {imageReady && (
              <div className="mt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[var(--text-secondary)]">Bill Preview</span>
                  <ActionButton
                    size="sm"
                    variant="secondary"
                    loading={running}
                    icon={<ScanText className="h-3.5 w-3.5" />}
                    onClick={() => sourceCanvas && runOcrOnCanvas(sourceCanvas)}
                  >
                    Re-Run OCR ({lang})
                  </ActionButton>
                </div>
                <div className="flex max-h-64 items-center justify-center overflow-auto rounded-lg border border-[var(--border-subtle)] bg-slate-950/60 p-2">
                  <canvas ref={previewCanvasRef} className="max-h-60 max-w-full rounded" />
                </div>
              </div>
            )}
          </SectionCard>

          <SectionCard
            title="Raw Bill Text (Editable)"
            actions={
              <ActionButton size="sm" variant="secondary" onClick={() => applyParsed(rawText)}>
                Parse to Table
              </ActionButton>
            }
          >
            <textarea
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              rows={9}
              placeholder="Paste or edit OCR text (Hindi / English / Hinglish)..."
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-primary)]"
            />
          </SectionCard>
        </div>

        <div className="space-y-4 lg:col-span-7">
          <div className="grid gap-3 sm:grid-cols-3">
            <StatCard label="Subtotal" value={formatInr(subtotal)} />
            <StatCard label="GST / Tax" value={formatInr(taxAmount)} />
            <StatCard label="Grand Total" value={formatInr(grandTotal)} hint={`${items.length} line items`} />
          </div>

          <SectionCard title="Structured Invoice Header">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-xs text-[var(--text-secondary)]">
                Vendor / Shop Name
                <input
                  value={vendor}
                  onChange={(e) => setVendor(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                />
              </label>
              <label className="text-xs text-[var(--text-secondary)]">
                GSTIN
                <input
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                />
              </label>
              <label className="text-xs text-[var(--text-secondary)]">
                Invoice / Bill No
                <input
                  value={invoiceNo}
                  onChange={(e) => setInvoiceNo(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-xs text-[var(--text-secondary)]">
                  Date
                  <input
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                  />
                </label>
                <label className="text-xs text-[var(--text-secondary)]">
                  GST / Tax (₹)
                  <input
                    type="number"
                    step="0.01"
                    value={taxAmount}
                    onChange={(e) => setTaxAmount(parseFloat(e.target.value) || 0)}
                    className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                  />
                </label>
              </div>
            </div>
          </SectionCard>

          <SectionCard
            title="Editable Line Items"
            actions={
              <ActionButton size="sm" variant="secondary" icon={<Plus className="h-3.5 w-3.5" />} onClick={addRow}>
                Add Row
              </ActionButton>
            }
          >
            <DataTable<BillLineItem>
              emptyText="Upload a bill or click Load Demo Sample to populate line items."
              rows={items}
              columns={[
                {
                  key: 'description',
                  label: 'Description / विवरण',
                  render: (row) => (
                    <input
                      value={row.description}
                      onChange={(e) => updateRow(row.id, 'description', e.target.value)}
                      className="w-48 rounded border border-transparent bg-transparent px-1.5 py-0.5 text-xs text-[var(--text-primary)] focus:border-indigo-500 focus:bg-[var(--bg-elevated)]"
                    />
                  ),
                },
                {
                  key: 'qty',
                  label: 'Qty',
                  align: 'right',
                  render: (row) => (
                    <input
                      type="number"
                      step="0.1"
                      value={row.qty}
                      onChange={(e) => updateRow(row.id, 'qty', e.target.value)}
                      className="w-16 rounded border border-transparent bg-transparent px-1.5 py-0.5 text-right text-xs tabular-nums text-[var(--text-primary)] focus:border-indigo-500 focus:bg-[var(--bg-elevated)]"
                    />
                  ),
                },
                {
                  key: 'rate',
                  label: 'Rate (₹)',
                  align: 'right',
                  render: (row) => (
                    <input
                      type="number"
                      step="0.01"
                      value={row.rate}
                      onChange={(e) => updateRow(row.id, 'rate', e.target.value)}
                      className="w-20 rounded border border-transparent bg-transparent px-1.5 py-0.5 text-right text-xs tabular-nums text-[var(--text-primary)] focus:border-indigo-500 focus:bg-[var(--bg-elevated)]"
                    />
                  ),
                },
                {
                  key: 'amount',
                  label: 'Amount (₹)',
                  align: 'right',
                  render: (row) => (
                    <input
                      type="number"
                      step="0.01"
                      value={row.amount}
                      onChange={(e) => updateRow(row.id, 'amount', e.target.value)}
                      className="w-24 rounded border border-transparent bg-transparent px-1.5 py-0.5 text-right text-xs font-medium tabular-nums text-[var(--text-primary)] focus:border-indigo-500 focus:bg-[var(--bg-elevated)]"
                    />
                  ),
                },
                {
                  key: 'actions',
                  label: '',
                  align: 'center',
                  render: (row) => (
                    <button
                      type="button"
                      onClick={() => setItems((prev) => prev.filter((r) => r.id !== row.id))}
                      className="rounded p-1 text-[var(--text-muted)] hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
                      aria-label="Delete row"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ),
                },
              ]}
            />
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
