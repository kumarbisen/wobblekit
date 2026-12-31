import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Copy,
  Download,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Plus,
  Save,
  Trash2,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  PDFDocument,
  SectionCard,
  StatCard,
  ToolShell,
  downloadBlob,
  downloadText,
  formatBytes,
  toIndianWords,
  useToast,
} from '../../../../core';
import { rgb, StandardFonts } from 'pdf-lib';

type DocType =
  | 'Tax Invoice'
  | 'Quote / Estimate'
  | 'Payment Receipt'
  | 'Purchase Order'
  | 'Packing Slip'
  | 'Credit Note';

type CurrencyCode = 'INR' | 'USD' | 'EUR' | 'GBP' | 'AED';
type TaxMode = 'none' | 'igst' | 'cgst_sgst' | 'vat';

interface LineItem {
  id: string;
  description: string;
  hsn: string;
  qty: number;
  rate: number;
  discountPct: number;
  taxPct: number;
}

interface InvoiceDoc {
  docType: DocType;
  docNumber: string;
  issueDate: string;
  dueDate: string;
  currency: CurrencyCode;
  taxMode: TaxMode;
  sellerName: string;
  sellerAddress: string;
  sellerTaxId: string;
  sellerEmail: string;
  clientName: string;
  clientAddress: string;
  clientTaxId: string;
  clientEmail: string;
  bankDetails: string;
  notes: string;
  items: LineItem[];
}

interface SavedInvoice {
  id: string;
  savedAt: string;
  totalLabel: string;
  doc: InvoiceDoc;
}

const STORAGE_KEY = 'wobblekit-invoice-history-v1';

const CURRENCY_UI: Record<CurrencyCode, string> = {
  INR: '₹',
  USD: '$',
  EUR: '€',
  GBP: '£',
  AED: 'AED ',
};

const CURRENCY_PDF: Record<CurrencyCode, string> = {
  INR: 'INR ',
  USD: 'USD ',
  EUR: 'EUR ',
  GBP: 'GBP ',
  AED: 'AED ',
};

const DOC_TYPES: DocType[] = [
  'Tax Invoice',
  'Quote / Estimate',
  'Payment Receipt',
  'Purchase Order',
  'Packing Slip',
  'Credit Note',
];

function pdfSafeText(s: string): string {
  return s
    .replace(/₹/g, 'INR ')
    .replace(/€/g, 'EUR ')
    .replace(/£/g, 'GBP ')
    .replace(/—/g, '-')
    .replace(/–/g, '-')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '');
}

function fmtMoney(val: number, code: CurrencyCode, forPdf = false): string {
  const num = val.toLocaleString(code === 'INR' ? 'en-IN' : 'en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${forPdf ? CURRENCY_PDF[code] : CURRENCY_UI[code]}${num}`;
}

const EN_ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const EN_TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function under1000(n: number): string {
  const parts: string[] = [];
  if (n >= 100) {
    parts.push(`${EN_ONES[Math.floor(n / 100)]} Hundred`);
    n %= 100;
  }
  if (n >= 20) {
    parts.push(EN_TENS[Math.floor(n / 10)] + (n % 10 ? ` ${EN_ONES[n % 10]}` : ''));
  } else if (n > 0) {
    parts.push(EN_ONES[n]);
  }
  return parts.join(' ');
}

function internationalWords(amount: number, currency: CurrencyCode): string {
  if (currency === 'INR') return toIndianWords(amount, true);
  const abs = Math.abs(amount);
  let whole = Math.floor(abs);
  const cents = Math.round((abs - whole) * 100);
  const unitName: Record<CurrencyCode, [string, string]> = {
    INR: ['Rupees', 'Paise'],
    USD: ['Dollars', 'Cents'],
    EUR: ['Euros', 'Cents'],
    GBP: ['Pounds', 'Pence'],
    AED: ['Dirhams', 'Fils'],
  };
  const [major, minor] = unitName[currency];
  if (whole === 0 && cents === 0) return `${major} Zero Only`;
  const scales: [number, string][] = [
    [1_000_000_000, 'Billion'],
    [1_000_000, 'Million'],
    [1_000, 'Thousand'],
    [1, ''],
  ];
  const parts: string[] = [];
  for (const [div, label] of scales) {
    if (whole >= div) {
      parts.push(`${under1000(Math.floor(whole / div))}${label ? ` ${label}` : ''}`);
      whole %= div;
    }
  }
  const main = parts.join(' ');
  const tail = cents > 0 ? ` and ${under1000(cents)} ${minor}` : '';
  return `${main ? `${major} ${main}` : ''}${tail} Only`.trim();
}

function createEmptyDoc(): InvoiceDoc {
  const today = new Date().toISOString().slice(0, 10);
  const due = new Date(Date.now() + 14 * 86400_000).toISOString().slice(0, 10);
  return {
    docType: 'Tax Invoice',
    docNumber: 'INV-2026-001',
    issueDate: today,
    dueDate: due,
    currency: 'INR',
    taxMode: 'cgst_sgst',
    sellerName: '',
    sellerAddress: '',
    sellerTaxId: '',
    sellerEmail: '',
    clientName: '',
    clientAddress: '',
    clientTaxId: '',
    clientEmail: '',
    bankDetails: '',
    notes: 'Payment due within 14 days. Thank you for your business.',
    items: [
      { id: 'item-1', description: '', hsn: '', qty: 1, rate: 0, discountPct: 0, taxPct: 18 },
    ],
  };
}

function createDemoDoc(): InvoiceDoc {
  return {
    docType: 'Tax Invoice',
    docNumber: 'WK-2026-0412',
    issueDate: '2026-12-31',
    dueDate: '2027-01-14',
    currency: 'INR',
    taxMode: 'cgst_sgst',
    sellerName: 'Kaveri Digital Studio LLP',
    sellerAddress: '42 Indiranagar 100ft Rd, Bengaluru, KA 560038',
    sellerTaxId: 'GSTIN: 29AABCK1234M1Z2',
    sellerEmail: 'billing@kaveristudio.in',
    clientName: 'Deccan Retail Ventures Pvt Ltd',
    clientAddress: '18 Baner Road, Pune, MH 411045',
    clientTaxId: 'GSTIN: 27AAACD9876K1Z8',
    clientEmail: 'accounts@deccanretail.in',
    bankDetails: 'HDFC Bank • A/C 5020004819201 • IFSC HDFC0001234 • UPI: kaveri@okhdfcbank',
    notes: 'Please reference invoice WK-2026-0412 on payment transfer. Generated locally via wobblekit.',
    items: [
      { id: 'd1', description: 'Brand System & Typography Audit', hsn: '998314', qty: 1, rate: 45000, discountPct: 0, taxPct: 18 },
      { id: 'd2', description: 'Local WebGPU Workflow Implementation', hsn: '998313', qty: 2, rate: 32500, discountPct: 5, taxPct: 18 },
      { id: 'd3', description: 'Quarterly Security Review & SLA', hsn: '998316', qty: 1, rate: 20000, discountPct: 0, taxPct: 18 },
    ],
  };
}

function computeTotals(doc: InvoiceDoc) {
  let subtotal = 0;
  let totalDiscount = 0;
  let totalTax = 0;
  const lineBreakdowns = doc.items.map((it) => {
    const gross = Math.max(0, it.qty) * Math.max(0, it.rate);
    const disc = gross * (Math.max(0, Math.min(100, it.discountPct)) / 100);
    const taxable = gross - disc;
    const tax = doc.taxMode === 'none' ? 0 : taxable * (Math.max(0, it.taxPct) / 100);
    subtotal += gross;
    totalDiscount += disc;
    totalTax += tax;
    return { gross, disc, taxable, tax, total: taxable + tax };
  });
  const grandTotal = subtotal - totalDiscount + totalTax;
  return { subtotal, totalDiscount, taxableTotal: subtotal - totalDiscount, totalTax, grandTotal, lineBreakdowns };
}

function wrapTextLines(text: string, maxChars: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += ` ${w}`;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines.length > 0 ? lines : [''];
}

export default function InvoicePdfStudioTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const jsonInputRef = useRef<HTMLInputElement | null>(null);

  const [doc, setDoc] = useState<InvoiceDoc>(createDemoDoc);
  const [logoData, setLogoData] = useState<{ bytes: Uint8Array; mime: string; url: string } | null>(null);
  const [savedList, setSavedList] = useState<SavedInvoice[]>([]);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    registryRef.current = new DisposableRegistry();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) setSavedList(JSON.parse(raw) as SavedInvoice[]);
    } catch {
      /* ignore corrupt storage */
    }
    return () => {
      registryRef.current?.disposeAll();
    };
  }, []);

  const persistHistory = useCallback((next: SavedInvoice[]) => {
    setSavedList(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore quota errors */
    }
  }, []);

  const totals = useMemo(() => computeTotals(doc), [doc]);
  const words = useMemo(() => internationalWords(totals.grandTotal, doc.currency), [totals.grandTotal, doc.currency]);

  const updateField = <K extends keyof InvoiceDoc>(key: K, value: InvoiceDoc[K]) => {
    setDoc((prev) => ({ ...prev, [key]: value }));
  };

  const updateItem = (id: string, patch: Partial<LineItem>) => {
    setDoc((prev) => ({
      ...prev,
      items: prev.items.map((it) => (it.id === id ? { ...it, ...patch } : it)),
    }));
  };

  const handleLogoUpload = async (file: File) => {
    if (!file.type.startsWith('image/png') && !file.type.startsWith('image/jpeg')) {
      toast('Please upload a PNG or JPEG logo', { kind: 'warning' });
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const url = registryRef.current!.createObjectURL(file);
    if (logoData?.url) registryRef.current?.revokeObjectURL(logoData.url);
    setLogoData({ bytes, mime: file.type, url });
    toast('Logo embedded for preview & vector PDF', { kind: 'success' });
  };

  const handleSaveSnapshot = () => {
    const entry: SavedInvoice = {
      id: `${Date.now()}`,
      savedAt: new Date().toLocaleString(),
      totalLabel: fmtMoney(totals.grandTotal, doc.currency),
      doc,
    };
    const next = [entry, ...savedList.slice(0, 19)];
    persistHistory(next);
    toast(`Saved ${doc.docNumber || doc.docType} to local history`, { kind: 'success' });
  };

  const handleExportPdf = async () => {
    setExporting(true);
    try {
      const pdf = await PDFDocument.create();
      pdf.setTitle(pdfSafeText(`${doc.docType} ${doc.docNumber}`));
      pdf.setProducer('wobblekit Invoice PDF Studio');
      const regular = await pdf.embedFont(StandardFonts.Helvetica);
      const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

      const pageW = 595.28; // A4 pt
      const pageH = 841.89;
      const m = 42;
      const contentW = pageW - m * 2;
      let page = pdf.addPage([pageW, pageH]);
      let y = pageH - m;

      const ink = rgb(0.04, 0.04, 0.04);
      const muted = rgb(0.35, 0.35, 0.35);
      const rule = rgb(0.86, 0.86, 0.86);
      const fill = rgb(0.95, 0.95, 0.95);

      // Header bar: optional logo + Seller + Doc Title
      let sellerX = m;
      if (logoData) {
        try {
          const emb = logoData.mime.includes('png')
            ? await pdf.embedPng(logoData.bytes)
            : await pdf.embedJpg(logoData.bytes);
          const scale = Math.min(48 / emb.height, 110 / emb.width);
          const lw = emb.width * scale;
          const lh = emb.height * scale;
          page.drawImage(emb, { x: m, y: y - lh, width: lw, height: lh });
          sellerX = m + lw + 12;
        } catch {
          /* skip invalid logo bytes */
        }
      }

      page.drawText(pdfSafeText(doc.sellerName || 'Your Business Name'), { x: sellerX, y: y - 14, size: 15, font: bold, color: ink });
      const sellerMeta = [doc.sellerAddress, doc.sellerTaxId, doc.sellerEmail].filter(Boolean);
      let sy = y - 29;
      for (const line of sellerMeta) {
        for (const wl of wrapTextLines(pdfSafeText(line), 48)) {
          page.drawText(wl, { x: sellerX, y: sy, size: 8.5, font: regular, color: muted });
          sy -= 11;
        }
      }

      const titleText = pdfSafeText(doc.docType.toUpperCase());
      const titleW = bold.widthOfTextAtSize(titleText, 18);
      page.drawText(titleText, { x: pageW - m - titleW, y: y - 16, size: 18, font: bold, color: ink });

      const metaRows = [
        `No: ${doc.docNumber || '-'}`,
        `Issue: ${doc.issueDate || '-'}`,
        doc.dueDate ? `Due: ${doc.dueDate}` : '',
      ].filter(Boolean);
      let my = y - 32;
      for (const mr of metaRows) {
        const safe = pdfSafeText(mr);
        const w = regular.widthOfTextAtSize(safe, 9);
        page.drawText(safe, { x: pageW - m - w, y: my, size: 9, font: regular, color: muted });
        my -= 12;
      }

      y = Math.min(sy, my) - 18;
      page.drawLine({ start: { x: m, y }, end: { x: pageW - m, y }, thickness: 1.2, color: ink });
      y -= 20;

      // Bill To section
      const partyLabel = doc.docType === 'Purchase Order' ? 'VENDOR' : 'BILL TO';
      page.drawText(partyLabel, { x: m, y, size: 8, font: bold, color: muted });
      y -= 14;
      page.drawText(pdfSafeText(doc.clientName || 'Client Name'), { x: m, y, size: 11, font: bold, color: ink });
      y -= 13;
      for (const line of [doc.clientAddress, doc.clientTaxId, doc.clientEmail].filter(Boolean)) {
        for (const wl of wrapTextLines(pdfSafeText(line), 64)) {
          page.drawText(wl, { x: m, y, size: 8.8, font: regular, color: muted });
          y -= 11;
        }
      }
      y -= 16;

      // Table Header
      const colX = {
        desc: m + 6,
        hsn: m + 225,
        qty: m + 286,
        rate: m + 332,
        disc: m + 402,
        total: pageW - m - 6,
      };
      const drawTableHeader = () => {
        page.drawRectangle({ x: m, y: y - 16, width: contentW, height: 22, color: fill, borderColor: rule, borderWidth: 0.7 });
        page.drawText('DESCRIPTION', { x: colX.desc, y: y - 8, size: 7.5, font: bold, color: ink });
        page.drawText('HSN', { x: colX.hsn, y: y - 8, size: 7.5, font: bold, color: ink });
        page.drawText('QTY', { x: colX.qty, y: y - 8, size: 7.5, font: bold, color: ink });
        page.drawText('RATE', { x: colX.rate, y: y - 8, size: 7.5, font: bold, color: ink });
        page.drawText('TAX', { x: colX.disc, y: y - 8, size: 7.5, font: bold, color: ink });
        const amtLbl = 'AMOUNT';
        page.drawText(amtLbl, { x: colX.total - bold.widthOfTextAtSize(amtLbl, 7.5), y: y - 8, size: 7.5, font: bold, color: ink });
        y -= 28;
      };
      drawTableHeader();

      doc.items.forEach((it, idx) => {
        const b = totals.lineBreakdowns[idx];
        const descLines = wrapTextLines(pdfSafeText(it.description || 'Line item'), 40);
        const rowH = Math.max(20, descLines.length * 11 + 8);
        if (y - rowH < 150) {
          page = pdf.addPage([pageW, pageH]);
          y = pageH - m;
          drawTableHeader();
        }
        let dy = y;
        for (const dl of descLines) {
          page.drawText(dl, { x: colX.desc, y: dy, size: 8.8, font: regular, color: ink });
          dy -= 11;
        }
        page.drawText(pdfSafeText(it.hsn || '-'), { x: colX.hsn, y, size: 8.5, font: regular, color: muted });
        page.drawText(String(it.qty), { x: colX.qty, y, size: 8.5, font: regular, color: ink });
        page.drawText(pdfSafeText(fmtMoney(it.rate, doc.currency, true)), { x: colX.rate, y, size: 8.2, font: regular, color: ink });
        page.drawText(doc.taxMode === 'none' ? '-' : `${it.taxPct}%`, { x: colX.disc, y, size: 8.2, font: regular, color: muted });
        const amtStr = pdfSafeText(fmtMoney(b.total, doc.currency, true));
        page.drawText(amtStr, { x: colX.total - bold.widthOfTextAtSize(amtStr, 8.5), y, size: 8.5, font: bold, color: ink });

        if (it.discountPct > 0) {
          page.drawText(`Discount: -${it.discountPct}%`, { x: colX.desc, y: dy, size: 7.5, font: regular, color: muted });
        }

        y -= rowH;
        page.drawLine({ start: { x: m, y: y + 6 }, end: { x: pageW - m, y: y + 6 }, thickness: 0.5, color: rule });
      });

      y -= 10;
      const totX = pageW - m - 220;
      const valRight = pageW - m - 6;
      const drawTotRow = (label: string, value: string, strong = false) => {
        const f = strong ? bold : regular;
        const sz = strong ? 11 : 9;
        page.drawText(pdfSafeText(label), { x: totX, y, size: sz, font: f, color: strong ? ink : muted });
        const safeVal = pdfSafeText(value);
        page.drawText(safeVal, { x: valRight - f.widthOfTextAtSize(safeVal, sz), y, size: sz, font: f, color: ink });
        y -= strong ? 20 : 14;
      };

      drawTotRow('Subtotal', fmtMoney(totals.subtotal, doc.currency, true));
      if (totals.totalDiscount > 0) {
        drawTotRow('Discounts', `- ${fmtMoney(totals.totalDiscount, doc.currency, true)}`);
      }
      if (doc.taxMode === 'cgst_sgst') {
        drawTotRow('CGST', fmtMoney(totals.totalTax / 2, doc.currency, true));
        drawTotRow('SGST', fmtMoney(totals.totalTax / 2, doc.currency, true));
      } else if (doc.taxMode === 'igst') {
        drawTotRow('IGST', fmtMoney(totals.totalTax, doc.currency, true));
      } else if (doc.taxMode === 'vat') {
        drawTotRow('VAT / Sales Tax', fmtMoney(totals.totalTax, doc.currency, true));
      }

      page.drawRectangle({ x: totX - 8, y: y - 5, width: 228, height: 26, color: ink });
      const totalLbl = 'TOTAL DUE';
      const totalVal = pdfSafeText(fmtMoney(totals.grandTotal, doc.currency, true));
      page.drawText(totalLbl, { x: totX, y: y + 4, size: 9.5, font: bold, color: rgb(1, 1, 1) });
      page.drawText(totalVal, { x: valRight - bold.widthOfTextAtSize(totalVal, 11), y: y + 4, size: 11, font: bold, color: rgb(1, 1, 1) });
      y -= 30;

      // Amount in words
      page.drawText('AMOUNT IN WORDS', { x: m, y, size: 7.5, font: bold, color: muted });
      y -= 12;
      for (const wl of wrapTextLines(pdfSafeText(words), 90)) {
        page.drawText(wl, { x: m, y, size: 8.8, font: bold, color: ink });
        y -= 11;
      }

      if (doc.bankDetails) {
        y -= 12;
        page.drawText('PAYMENT DETAILS', { x: m, y, size: 7.5, font: bold, color: muted });
        y -= 12;
        for (const wl of wrapTextLines(pdfSafeText(doc.bankDetails), 92)) {
          page.drawText(wl, { x: m, y, size: 8.4, font: regular, color: ink });
          y -= 11;
        }
      }

      if (doc.notes) {
        y -= 12;
        page.drawText('NOTES & TERMS', { x: m, y, size: 7.5, font: bold, color: muted });
        y -= 12;
        for (const wl of wrapTextLines(pdfSafeText(doc.notes), 92)) {
          page.drawText(wl, { x: m, y, size: 8.4, font: regular, color: muted });
          y -= 11;
        }
      }

      const footerText = 'Generated privately in browser RAM with wobblekit - Zero watermarks';
      page.drawText(footerText, { x: m, y: 26, size: 7.5, font: regular, color: muted });

      const bytes = await pdf.save();
      const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
      const slug = (doc.docNumber || doc.docType).toLowerCase().replace(/[^a-z0-9]+/g, '-');
      downloadBlob(blob, `${slug}.pdf`);
      toast(`Exported vector PDF (${formatBytes(blob.size)})`, { kind: 'success' });
    } catch (err) {
      toast('PDF export failed', { description: err instanceof Error ? err.message : undefined, kind: 'error' });
    } finally {
      setExporting(false);
    }
  };

  const handleImportJson = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as Partial<InvoiceDoc>;
      if (!parsed.items || !Array.isArray(parsed.items)) throw new Error('Invalid invoice JSON');
      setDoc({ ...createEmptyDoc(), ...parsed });
      toast(`Loaded ${file.name}`, { kind: 'success' });
    } catch (err) {
      toast('Could not import JSON', { description: err instanceof Error ? err.message : undefined, kind: 'error' });
    }
  };

  const inputCls =
    'w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-sm text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none';
  const labelCls = 'block text-xs font-medium text-[var(--text-secondary)] mb-1';

  return (
    <ToolShell
      title="Vector PDF Invoice, Quote & Receipt Studio"
      description="Create watermark-free vector PDF invoices, quotes, receipts, purchase orders, packing slips, and credit notes. Multi-currency with GST IGST/CGST+SGST split and automatic amount-in-words."
      badge="Tool #59"
      worksOfflineInstant
      onLoadSample={() => {
        setDoc(createDemoDoc());
        toast('Loaded sample GST invoice', { kind: 'success' });
      }}
      sampleLabel="Load Demo Invoice"
      actions={
        <ActionButton
          loading={exporting}
          onClick={handleExportPdf}
          icon={<Download className="h-4 w-4" />}
        >
          Export Vector PDF
        </ActionButton>
      }
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Subtotal" value={fmtMoney(totals.subtotal, doc.currency)} />
        <StatCard label="Tax Total" value={fmtMoney(totals.totalTax, doc.currency)} hint={doc.taxMode === 'none' ? 'Tax off' : doc.taxMode.toUpperCase()} />
        <StatCard label="Grand Total" value={fmtMoney(totals.grandTotal, doc.currency)} />
        <StatCard label="Line Items" value={doc.items.length} hint={`${savedList.length} saved locally`} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.05fr_0.95fr]">
        {/* Editor Column */}
        <div className="space-y-5">
          <SectionCard
            title="Document Setup"
            actions={
              <div className="flex flex-wrap gap-1.5">
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleLogoUpload(f);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={jsonInputRef}
                  type="file"
                  accept="application/json"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleImportJson(f);
                    e.target.value = '';
                  }}
                />
                <ActionButton size="sm" variant="secondary" onClick={() => logoInputRef.current?.click()} icon={<ImageIcon className="h-3.5 w-3.5" />}>
                  {logoData ? 'Change Logo' : 'Add Logo'}
                </ActionButton>
                <ActionButton size="sm" variant="ghost" onClick={handleSaveSnapshot} icon={<Save className="h-3.5 w-3.5" />}>
                  Save
                </ActionButton>
                <ActionButton
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDoc(createEmptyDoc());
                    toast('Cleared invoice form', { kind: 'info' });
                  }}
                >
                  Blank
                </ActionButton>
              </div>
            }
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className={labelCls}>Document Type</label>
                <select value={doc.docType} onChange={(e) => updateField('docType', e.target.value as DocType)} className={inputCls}>
                  {DOC_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Document Number</label>
                <input value={doc.docNumber} onChange={(e) => updateField('docNumber', e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Issue Date</label>
                <input type="date" value={doc.issueDate} onChange={(e) => updateField('issueDate', e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Due Date</label>
                <input type="date" value={doc.dueDate} onChange={(e) => updateField('dueDate', e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Currency</label>
                <select value={doc.currency} onChange={(e) => updateField('currency', e.target.value as CurrencyCode)} className={inputCls}>
                  {(['INR', 'USD', 'EUR', 'GBP', 'AED'] as CurrencyCode[]).map((c) => (
                    <option key={c} value={c}>{c} ({CURRENCY_UI[c].trim()})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelCls}>Tax Split Mode</label>
                <select value={doc.taxMode} onChange={(e) => updateField('taxMode', e.target.value as TaxMode)} className={inputCls}>
                  <option value="cgst_sgst">GST: CGST + SGST (Intra-state)</option>
                  <option value="igst">GST: IGST (Inter-state)</option>
                  <option value="vat">VAT / Sales Tax</option>
                  <option value="none">No Tax</option>
                </select>
              </div>
            </div>
          </SectionCard>

          <div className="grid gap-4 md:grid-cols-2">
            <SectionCard title="From (Seller)">
              <div className="space-y-2.5">
                <input placeholder="Business / Your Name" value={doc.sellerName} onChange={(e) => updateField('sellerName', e.target.value)} className={inputCls} />
                <textarea rows={2} placeholder="Street, City, State, ZIP" value={doc.sellerAddress} onChange={(e) => updateField('sellerAddress', e.target.value)} className={inputCls} />
                <input placeholder="GSTIN / Tax ID" value={doc.sellerTaxId} onChange={(e) => updateField('sellerTaxId', e.target.value)} className={inputCls} />
                <input placeholder="Email / Phone" value={doc.sellerEmail} onChange={(e) => updateField('sellerEmail', e.target.value)} className={inputCls} />
              </div>
            </SectionCard>
            <SectionCard title={doc.docType === 'Purchase Order' ? 'Vendor' : 'Bill To (Client)'}>
              <div className="space-y-2.5">
                <input placeholder="Client / Company Name" value={doc.clientName} onChange={(e) => updateField('clientName', e.target.value)} className={inputCls} />
                <textarea rows={2} placeholder="Street, City, State, ZIP" value={doc.clientAddress} onChange={(e) => updateField('clientAddress', e.target.value)} className={inputCls} />
                <input placeholder="GSTIN / Tax ID" value={doc.clientTaxId} onChange={(e) => updateField('clientTaxId', e.target.value)} className={inputCls} />
                <input placeholder="Email / Phone" value={doc.clientEmail} onChange={(e) => updateField('clientEmail', e.target.value)} className={inputCls} />
              </div>
            </SectionCard>
          </div>

          <SectionCard
            title="Line Items"
            actions={
              <ActionButton
                size="sm"
                variant="secondary"
                onClick={() =>
                  updateField('items', [
                    ...doc.items,
                    { id: `item-${Date.now()}`, description: '', hsn: '', qty: 1, rate: 0, discountPct: 0, taxPct: 18 },
                  ])
                }
                icon={<Plus className="h-3.5 w-3.5" />}
              >
                Add Item
              </ActionButton>
            }
          >
            <div className="space-y-3">
              {doc.items.map((it, idx) => (
                <div key={it.id} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 space-y-2">
                  <div className="flex items-center gap-2">
                    <input
                      placeholder="Item description"
                      value={it.description}
                      onChange={(e) => updateItem(it.id, { description: e.target.value })}
                      className={inputCls}
                    />
                    <ActionButton
                      size="sm"
                      variant="ghost"
                      title="Duplicate row"
                      onClick={() =>
                        updateField('items', [
                          ...doc.items.slice(0, idx + 1),
                          { ...it, id: `item-${Date.now()}-${idx}` },
                          ...doc.items.slice(idx + 1),
                        ])
                      }
                      icon={<Copy className="h-3.5 w-3.5" />}
                    />
                    <ActionButton
                      size="sm"
                      variant="ghost"
                      disabled={doc.items.length <= 1}
                      title="Delete row"
                      onClick={() => updateField('items', doc.items.filter((x) => x.id !== it.id))}
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                    <div>
                      <label className={labelCls}>HSN/SAC</label>
                      <input value={it.hsn} onChange={(e) => updateItem(it.id, { hsn: e.target.value })} className={inputCls} />
                    </div>
                    <div>
                      <label className={labelCls}>Qty</label>
                      <input type="number" min={0} value={it.qty} onChange={(e) => updateItem(it.id, { qty: Number(e.target.value) })} className={inputCls} />
                    </div>
                    <div>
                      <label className={labelCls}>Rate</label>
                      <input type="number" min={0} value={it.rate} onChange={(e) => updateItem(it.id, { rate: Number(e.target.value) })} className={inputCls} />
                    </div>
                    <div>
                      <label className={labelCls}>Disc %</label>
                      <input type="number" min={0} max={100} value={it.discountPct} onChange={(e) => updateItem(it.id, { discountPct: Number(e.target.value) })} className={inputCls} />
                    </div>
                    <div>
                      <label className={labelCls}>Tax %</label>
                      <input type="number" min={0} max={100} disabled={doc.taxMode === 'none'} value={it.taxPct} onChange={(e) => updateItem(it.id, { taxPct: Number(e.target.value) })} className={inputCls} />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </SectionCard>

          <SectionCard title="Payment Details & Notes">
            <div className="space-y-3">
              <div>
                <label className={labelCls}>Bank / UPI / Wire Details</label>
                <input value={doc.bankDetails} onChange={(e) => updateField('bankDetails', e.target.value)} className={inputCls} />
              </div>
              <div>
                <label className={labelCls}>Notes & Terms</label>
                <textarea rows={2} value={doc.notes} onChange={(e) => updateField('notes', e.target.value)} className={inputCls} />
              </div>
              <div className="flex flex-wrap gap-2 pt-1">
                <ActionButton
                  size="sm"
                  variant="secondary"
                  onClick={() => downloadText(JSON.stringify(doc, null, 2), `${doc.docNumber || 'invoice'}.json`, 'application/json')}
                  icon={<FileText className="h-3.5 w-3.5" />}
                >
                  Export JSON
                </ActionButton>
                <ActionButton
                  size="sm"
                  variant="secondary"
                  onClick={() => jsonInputRef.current?.click()}
                  icon={<FolderOpen className="h-3.5 w-3.5" />}
                >
                  Import JSON
                </ActionButton>
              </div>
            </div>
          </SectionCard>

          {savedList.length > 0 && (
            <SectionCard title={`Saved Local Templates (${savedList.length})`}>
              <div className="max-h-48 space-y-1.5 overflow-auto studio-scrollbar pr-1">
                {savedList.map((entry) => (
                  <div key={entry.id} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[var(--text-primary)]">
                        {entry.doc.docType} • {entry.doc.docNumber}
                      </div>
                      <div className="truncate text-[var(--text-muted)]">
                        {entry.doc.clientName || 'Untitled'} • {entry.totalLabel} • {entry.savedAt}
                      </div>
                    </div>
                    <div className="flex shrink-0 gap-1">
                      <ActionButton size="sm" variant="ghost" onClick={() => setDoc(entry.doc)}>Load</ActionButton>
                      <ActionButton
                        size="sm"
                        variant="ghost"
                        onClick={() => persistHistory(savedList.filter((x) => x.id !== entry.id))}
                        icon={<Trash2 className="h-3.5 w-3.5" />}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </SectionCard>
          )}
        </div>

        {/* Live Crisp A4 Preview */}
        <div className="xl:sticky xl:top-20 xl:self-start">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-white p-6 text-neutral-900 shadow-sm sm:p-8">
            <div className="flex items-start justify-between gap-4 border-b border-neutral-900 pb-5">
              <div className="flex items-start gap-3">
                {logoData && (
                  <img src={logoData.url} alt="Business logo" className="h-12 w-auto max-w-[100px] object-contain" />
                )}
                <div className="min-w-0">
                  <div className="text-base font-semibold text-neutral-950">{doc.sellerName || 'Your Business Name'}</div>
                  {doc.sellerAddress && <div className="mt-0.5 text-xs text-neutral-600">{doc.sellerAddress}</div>}
                  {doc.sellerTaxId && <div className="text-xs font-mono text-neutral-700">{doc.sellerTaxId}</div>}
                  {doc.sellerEmail && <div className="text-xs text-neutral-600">{doc.sellerEmail}</div>}
                </div>
              </div>
              <div className="text-right shrink-0">
                <div className="text-lg font-semibold tracking-tight uppercase text-neutral-950">{doc.docType}</div>
                <div className="mt-1 space-y-0.5 text-xs tabular-nums text-neutral-600">
                  <div>No: <span className="font-medium text-neutral-900">{doc.docNumber || '-'}</span></div>
                  <div>Issue: {doc.issueDate || '-'}</div>
                  {doc.dueDate && <div>Due: {doc.dueDate}</div>}
                </div>
              </div>
            </div>

            <div className="py-4 text-xs">
              <div className="font-semibold uppercase tracking-wide text-neutral-500">
                {doc.docType === 'Purchase Order' ? 'Vendor' : 'Bill To'}
              </div>
              <div className="mt-1 text-sm font-semibold text-neutral-950">{doc.clientName || 'Client Name'}</div>
              {doc.clientAddress && <div className="text-neutral-600">{doc.clientAddress}</div>}
              {doc.clientTaxId && <div className="font-mono text-neutral-700">{doc.clientTaxId}</div>}
              {doc.clientEmail && <div className="text-neutral-600">{doc.clientEmail}</div>}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="border-y border-neutral-300 bg-neutral-100 text-left text-neutral-700">
                    <th className="py-2 px-2 font-semibold">Description</th>
                    <th className="py-2 px-1.5 text-right font-semibold">Qty</th>
                    <th className="py-2 px-1.5 text-right font-semibold">Rate</th>
                    {doc.taxMode !== 'none' && <th className="py-2 px-1.5 text-right font-semibold">Tax</th>}
                    <th className="py-2 px-2 text-right font-semibold">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-200">
                  {doc.items.map((it, idx) => (
                    <tr key={it.id}>
                      <td className="py-2.5 px-2 align-top">
                        <div className="font-medium text-neutral-900">{it.description || 'Line item'}</div>
                        <div className="text-[11px] text-neutral-500">
                          {it.hsn ? `HSN ${it.hsn}` : ''}{it.discountPct > 0 ? `${it.hsn ? ' • ' : ''}Disc -${it.discountPct}%` : ''}
                        </div>
                      </td>
                      <td className="py-2.5 px-1.5 text-right tabular-nums">{it.qty}</td>
                      <td className="py-2.5 px-1.5 text-right tabular-nums">{fmtMoney(it.rate, doc.currency)}</td>
                      {doc.taxMode !== 'none' && <td className="py-2.5 px-1.5 text-right tabular-nums text-neutral-600">{it.taxPct}%</td>}
                      <td className="py-2.5 px-2 text-right font-medium tabular-nums">
                        {fmtMoney(totals.lineBreakdowns[idx].total, doc.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex justify-end">
              <div className="w-full max-w-[260px] space-y-1.5 text-xs">
                <div className="flex justify-between text-neutral-600">
                  <span>Subtotal</span>
                  <span className="tabular-nums">{fmtMoney(totals.subtotal, doc.currency)}</span>
                </div>
                {totals.totalDiscount > 0 && (
                  <div className="flex justify-between text-neutral-600">
                    <span>Discount</span>
                    <span className="tabular-nums">-{fmtMoney(totals.totalDiscount, doc.currency)}</span>
                  </div>
                )}
                {doc.taxMode === 'cgst_sgst' && (
                  <>
                    <div className="flex justify-between text-neutral-600">
                      <span>CGST</span>
                      <span className="tabular-nums">{fmtMoney(totals.totalTax / 2, doc.currency)}</span>
                    </div>
                    <div className="flex justify-between text-neutral-600">
                      <span>SGST</span>
                      <span className="tabular-nums">{fmtMoney(totals.totalTax / 2, doc.currency)}</span>
                    </div>
                  </>
                )}
                {doc.taxMode === 'igst' && (
                  <div className="flex justify-between text-neutral-600">
                    <span>IGST</span>
                    <span className="tabular-nums">{fmtMoney(totals.totalTax, doc.currency)}</span>
                  </div>
                )}
                {doc.taxMode === 'vat' && (
                  <div className="flex justify-between text-neutral-600">
                    <span>VAT / Sales Tax</span>
                    <span className="tabular-nums">{fmtMoney(totals.totalTax, doc.currency)}</span>
                  </div>
                )}
                <div className="mt-2 flex items-center justify-between rounded-md bg-neutral-950 px-3 py-2 text-sm font-semibold text-white">
                  <span>Total</span>
                  <span className="tabular-nums">{fmtMoney(totals.grandTotal, doc.currency)}</span>
                </div>
              </div>
            </div>

            <div className="mt-5 border-t border-neutral-200 pt-3 text-xs space-y-2">
              <div>
                <div className="font-semibold uppercase tracking-wide text-neutral-500">Amount in Words</div>
                <div className="font-medium text-neutral-900">{words}</div>
              </div>
              {doc.bankDetails && (
                <div>
                  <div className="font-semibold uppercase tracking-wide text-neutral-500">Payment Details</div>
                  <div className="text-neutral-700">{doc.bankDetails}</div>
                </div>
              )}
              {doc.notes && <div className="text-neutral-600">{doc.notes}</div>}
            </div>
          </div>
        </div>
      </div>
    </ToolShell>
  );
}
