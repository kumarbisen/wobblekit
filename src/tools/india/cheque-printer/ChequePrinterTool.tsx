import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Printer,
  ScanText,
} from 'lucide-react';
import { StandardFonts, rgb } from 'pdf-lib';
import {
  ActionButton,
  CopyButton,
  downloadBlob,
  DropZone,
  extractIndianEntities,
  fileToImageData,
  PDFDocument,
  ProgressBar,
  SectionCard,
  SliderField,
  toIndianWords,
  ToolShell,
  useToast,
} from '../../../core';
import { formatInr } from '../shared/gst';
import { runTesseractOcr } from '../shared/ocr';

interface ChequeTemplate {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
  dateX: number;
  dateY: number;
  dateBoxStep: number;
  payeeX: number;
  payeeY: number;
  words1X: number;
  words1Y: number;
  words2X: number;
  words2Y: number;
  amountX: number;
  amountY: number;
  acPayeeX: number;
  acPayeeY: number;
}

const BANK_TEMPLATES: ChequeTemplate[] = [
  { id: 'sbi', name: 'State Bank of India (SBI)', widthMm: 202, heightMm: 93, dateX: 155, dateY: 10, dateBoxStep: 5.1, payeeX: 22, payeeY: 24, words1X: 28, words1Y: 34, words2X: 18, words2Y: 43, amountX: 158, amountY: 38, acPayeeX: 10, acPayeeY: 14 },
  { id: 'hdfc', name: 'HDFC Bank', widthMm: 202, heightMm: 93, dateX: 154, dateY: 9.5, dateBoxStep: 5.2, payeeX: 20, payeeY: 25, words1X: 27, words1Y: 35, words2X: 16, words2Y: 44, amountX: 157, amountY: 39, acPayeeX: 9, acPayeeY: 13 },
  { id: 'icici', name: 'ICICI Bank', widthMm: 202, heightMm: 93, dateX: 156, dateY: 9, dateBoxStep: 5.0, payeeX: 21, payeeY: 24.5, words1X: 29, words1Y: 34.5, words2X: 17, words2Y: 43.5, amountX: 158, amountY: 38.5, acPayeeX: 9, acPayeeY: 14 },
  { id: 'pnb', name: 'Punjab National Bank (PNB)', widthMm: 202, heightMm: 93, dateX: 153, dateY: 10.5, dateBoxStep: 5.2, payeeX: 22, payeeY: 25.5, words1X: 28, words1Y: 35.5, words2X: 18, words2Y: 44.5, amountX: 156, amountY: 39, acPayeeX: 10, acPayeeY: 14 },
  { id: 'axis', name: 'Axis Bank', widthMm: 202, heightMm: 93, dateX: 155, dateY: 9.5, dateBoxStep: 5.1, payeeX: 21, payeeY: 24, words1X: 28, words1Y: 34, words2X: 18, words2Y: 43, amountX: 157, amountY: 38, acPayeeX: 10, acPayeeY: 14 },
  { id: 'custom', name: 'Custom CTS-2010 Layout', widthMm: 202, heightMm: 93, dateX: 155, dateY: 10, dateBoxStep: 5.1, payeeX: 22, payeeY: 24, words1X: 28, words1Y: 34, words2X: 18, words2Y: 43, amountX: 158, amountY: 38, acPayeeX: 10, acPayeeY: 14 },
];

const MM_TO_PT = 72 / 25.4;

function splitWordsTwoLines(text: string, maxChars = 54): [string, string] {
  if (text.length <= maxChars) return [text, ''];
  const cut = text.lastIndexOf(' ', maxChars);
  if (cut === -1) return [text.slice(0, maxChars), text.slice(maxChars)];
  return [text.slice(0, cut), text.slice(cut + 1)];
}

function formatDateDigits(isoDate: string): string[] {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return ['2', '8', '1', '2', '2', '0', '2', '6'];
  return `${m[3]}${m[2]}${m[1]}`.split('');
}

export default function ChequePrinterTool() {
  const { toast } = useToast();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [bankId, setBankId] = useState('sbi');
  const template = useMemo(() => BANK_TEMPLATES.find((b) => b.id === bankId) ?? BANK_TEMPLATES[0], [bankId]);

  const [payee, setPayee] = useState('Kaveri Tech Solutions Pvt Ltd');
  const [date, setDate] = useState('2026-12-28');
  const [amount, setAmount] = useState<string>('218300');
  const [acPayee, setAcPayee] = useState(true);
  const [offsetX, setOffsetX] = useState(0);
  const [offsetY, setOffsetY] = useState(0);
  const [showGrid, setShowGrid] = useState(true);
  const [beneficiaryIfsc, setBeneficiaryIfsc] = useState('HDFC0001234');
  const [beneficiaryAcct, setBeneficiaryAcct] = useState('50200048192731');
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrPct, setOcrPct] = useState(0);

  const numericAmount = useMemo(() => {
    const n = parseFloat(amount.replace(/[,\s]/g, ''));
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }, [amount]);

  const words = useMemo(() => toIndianWords(numericAmount, true), [numericAmount]);
  const [line1, line2] = useMemo(() => splitWordsTwoLines(words, 52), [words]);
  const formattedDigits = useMemo(() => formatDateDigits(date), [date]);
  const numericDisplay = useMemo(
    () =>
      `₹ ${numericAmount.toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}/-`,
    [numericAmount]
  );

  // Live millimeter-grid preview canvas
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const scale = 4; // 4 px per mm for crisp preview
    c.width = Math.round(template.widthMm * scale);
    c.height = Math.round(template.heightMm * scale);
    const ctx = c.getContext('2d')!;

    ctx.fillStyle = '#fefce8';
    ctx.fillRect(0, 0, c.width, c.height);

    // Optional 5mm/10mm calibration grid
    if (showGrid) {
      for (let x = 0; x <= template.widthMm; x += 5) {
        ctx.strokeStyle = x % 10 === 0 ? 'rgba(99,102,241,0.22)' : 'rgba(99,102,241,0.08)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x * scale, 0);
        ctx.lineTo(x * scale, c.height);
        ctx.stroke();
      }
      for (let y = 0; y <= template.heightMm; y += 5) {
        ctx.strokeStyle = y % 10 === 0 ? 'rgba(99,102,241,0.22)' : 'rgba(99,102,241,0.08)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, y * scale);
        ctx.lineTo(c.width, y * scale);
        ctx.stroke();
      }
    }

    // Subtle CTS-2010 guide borders
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 2;
    ctx.strokeRect(2, 2, c.width - 4, c.height - 4);
    ctx.fillStyle = '#64748b';
    ctx.font = 'bold 14px Inter, system-ui, sans-serif';
    ctx.fillText(template.name.toUpperCase(), 12 * scale, 10 * scale);

    // Date boxes
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    for (let i = 0; i < 8; i++) {
      ctx.strokeRect((template.dateX + i * template.dateBoxStep - 1) * scale, (template.dateY - 4.5) * scale, 4.8 * scale, 6.5 * scale);
    }

    // Amount box
    ctx.strokeRect((template.amountX - 3) * scale, (template.amountY - 5.5) * scale, 42 * scale, 9 * scale);

    // Draw calibrated text in dark ink
    ctx.fillStyle = '#0f172a';
    const ox = offsetX * scale;
    const oy = offsetY * scale;

    if (acPayee) {
      ctx.save();
      ctx.translate((template.acPayeeX + offsetX) * scale, (template.acPayeeY + offsetY) * scale);
      ctx.rotate(-Math.PI / 5);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-24, -10);
      ctx.lineTo(78, -10);
      ctx.moveTo(-24, 10);
      ctx.lineTo(78, 10);
      ctx.stroke();
      ctx.font = 'bold 12px monospace';
      ctx.fillText('A/C PAYEE ONLY', -10, 4);
      ctx.restore();
    }

    // Date digits
    ctx.font = 'bold 17px monospace';
    formattedDigits.forEach((d, i) => {
      ctx.fillText(d, (template.dateX + i * template.dateBoxStep) * scale + ox, template.dateY * scale + oy);
    });

    // Payee line
    ctx.font = 'bold 17px Georgia, serif';
    ctx.fillText(payee, template.payeeX * scale + ox, template.payeeY * scale + oy);

    // Words lines
    ctx.font = '15px Georgia, serif';
    ctx.fillText(line1, template.words1X * scale + ox, template.words1Y * scale + oy);
    if (line2) ctx.fillText(line2, template.words2X * scale + ox, template.words2Y * scale + oy);

    // Numeric amount
    ctx.font = 'bold 18px monospace';
    ctx.fillText(numericDisplay, template.amountX * scale + ox, template.amountY * scale + oy);

    // Bottom MICR band placeholder
    ctx.fillStyle = 'rgba(15,23,42,0.06)';
    ctx.fillRect(0, (template.heightMm - 14) * scale, c.width, 14 * scale);
    ctx.fillStyle = '#475569';
    ctx.font = '13px monospace';
    ctx.fillText('⑆ 004821 ⑆  560002014 ⑈  001420  ⑇ 29', 38 * scale, (template.heightMm - 5) * scale);
  }, [acPayee, formattedDigits, line1, line2, numericDisplay, offsetX, offsetY, payee, showGrid, template]);

  const handleLoadDemo = () => {
    setBankId('hdfc');
    setPayee('Deccan Retail Ventures LLP');
    setDate('2026-12-28');
    setAmount('148750.50');
    setAcPayee(true);
    setBeneficiaryIfsc('ICIC0000412');
    setBeneficiaryAcct('041205009182');
    toast('Loaded demo cheque & NEFT slip data', { kind: 'success' });
  };

  const handleInvoiceOcr = async (files: File[]) => {
    if (!files[0]) return;
    setOcrBusy(true);
    setOcrPct(10);
    try {
      const { canvas } = await fileToImageData(files[0], 1400);
      const res = await runTesseractOcr(canvas, {
        lang: 'eng',
        onProgress: (p) => setOcrPct(p),
      });
      if (res.warning) {
        toast('OCR offline — fill payee & amount manually', { kind: 'warning' });
        return;
      }
      const ents = extractIndianEntities(res.text);
      if (ents.ifsc[0]) setBeneficiaryIfsc(ents.ifsc[0]);
      if (ents.amounts.length > 0) {
        const lastAmt = ents.amounts[ents.amounts.length - 1].replace(/[^\d.]/g, '');
        if (lastAmt) setAmount(lastAmt);
      }
      const firstLine = res.text.split(/\r?\n/).find((l) => l.trim().length > 4 && !/invoice|tax/i.test(l));
      if (firstLine) setPayee(firstLine.trim().slice(0, 46));
      toast('Auto-filled fields from invoice OCR', { kind: 'success' });
    } finally {
      setOcrBusy(false);
    }
  };

  const exportVectorPdf = async (calibrationOnly: boolean) => {
    const doc = await PDFDocument.create();
    const pageW = template.widthMm * MM_TO_PT;
    const pageH = template.heightMm * MM_TO_PT;
    const page = doc.addPage([pageW, pageH]);
    const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
    const fontMono = await doc.embedFont(StandardFonts.CourierBold);

    const mmX = (xMm: number) => (xMm + offsetX) * MM_TO_PT;
    const mmY = (yMmTop: number) => pageH - (yMmTop + offsetY) * MM_TO_PT;

    if (calibrationOnly) {
      for (let x = 0; x <= template.widthMm; x += 10) {
        page.drawLine({
          start: { x: x * MM_TO_PT, y: 0 },
          end: { x: x * MM_TO_PT, y: pageH },
          thickness: 0.4,
          color: rgb(0.55, 0.55, 0.8),
        });
        page.drawText(`${x}`, { x: x * MM_TO_PT + 1, y: pageH - 8, size: 5.5, font: fontMono, color: rgb(0.3, 0.3, 0.6) });
      }
      for (let y = 0; y <= template.heightMm; y += 10) {
        page.drawLine({
          start: { x: 0, y: pageH - y * MM_TO_PT },
          end: { x: pageW, y: pageH - y * MM_TO_PT },
          thickness: 0.4,
          color: rgb(0.55, 0.55, 0.8),
        });
      }
      page.drawText(`CALIBRATION TEST — ${template.name} (${template.widthMm}x${template.heightMm}mm) Offset X=${offsetX}mm Y=${offsetY}mm`, {
        x: 12 * MM_TO_PT,
        y: pageH - 18 * MM_TO_PT,
        size: 8,
        font: fontBold,
        color: rgb(0.1, 0.1, 0.1),
      });
      page.drawText('PAYEE ANCHOR (+)', { x: mmX(template.payeeX), y: mmY(template.payeeY), size: 9, font: fontBold, color: rgb(0.8, 0.1, 0.1) });
      page.drawText('AMOUNT ANCHOR (+)', { x: mmX(template.amountX), y: mmY(template.amountY), size: 9, font: fontBold, color: rgb(0.8, 0.1, 0.1) });
      page.drawText('DDMMYYYY', { x: mmX(template.dateX), y: mmY(template.dateY), size: 9, font: fontMono, color: rgb(0.8, 0.1, 0.1) });
    } else {
      if (acPayee) {
        page.drawLine({ start: { x: mmX(template.acPayeeX - 2), y: mmY(template.acPayeeY + 6) }, end: { x: mmX(template.acPayeeX + 20), y: mmY(template.acPayeeY - 6) }, thickness: 1, color: rgb(0, 0, 0) });
        page.drawLine({ start: { x: mmX(template.acPayeeX - 2), y: mmY(template.acPayeeY + 11) }, end: { x: mmX(template.acPayeeX + 20), y: mmY(template.acPayeeY - 1) }, thickness: 1, color: rgb(0, 0, 0) });
        page.drawText('A/C PAYEE', { x: mmX(template.acPayeeX + 2), y: mmY(template.acPayeeY + 4), size: 7, font: fontBold, color: rgb(0, 0, 0) });
      }
      formattedDigits.forEach((d, i) => {
        page.drawText(d, {
          x: mmX(template.dateX + i * template.dateBoxStep),
          y: mmY(template.dateY),
          size: 11,
          font: fontMono,
          color: rgb(0, 0, 0),
        });
      });
      page.drawText(payee, { x: mmX(template.payeeX), y: mmY(template.payeeY), size: 11, font: fontBold, color: rgb(0, 0, 0) });
      page.drawText(line1, { x: mmX(template.words1X), y: mmY(template.words1Y), size: 10, font: fontBold, color: rgb(0, 0, 0) });
      if (line2) page.drawText(line2, { x: mmX(template.words2X), y: mmY(template.words2Y), size: 10, font: fontBold, color: rgb(0, 0, 0) });
      page.drawText(`**${numericAmount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}/-`, {
        x: mmX(template.amountX),
        y: mmY(template.amountY),
        size: 11,
        font: fontMono,
        color: rgb(0, 0, 0),
      });
    }

    const bytes = await doc.save();
    downloadBlob(
      new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }),
      calibrationOnly ? `cheque-calibration-${bankId}.pdf` : `cheque-${bankId}-${numericAmount}.pdf`
    );
    toast(calibrationOnly ? 'Downloaded calibration PDF' : 'Downloaded exact-mm vector cheque PDF', { kind: 'success' });
  };

  const neftSummary = `NEFT / RTGS Transfer Slip (${numericAmount >= 200000 ? 'RTGS Eligible' : 'NEFT'})\nDate: ${date}\nBeneficiary Name: ${payee}\nAccount No: ${beneficiaryAcct}\nIFSC: ${beneficiaryIfsc}\nAmount: ${formatInr(numericAmount)}\nIn Words: ${words}`;

  return (
    <ToolShell
      title="Cheque / NEFT / RTGS Print Helper & Name-to-Words"
      description="Exact CTS-2010 millimeter templates for SBI, HDFC, ICICI, PNB, Axis, and Custom offset calibration. Converts amounts to Indian Rupees words (Crores/Lakhs/Paise) and exports vector print-ready PDFs."
      badge="Exact mm PDF"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        <>
          <ActionButton size="sm" variant="secondary" icon={<Printer className="h-3.5 w-3.5" />} onClick={() => exportVectorPdf(true)}>
            Calibration Sheet
          </ActionButton>
          <ActionButton size="sm" icon={<Download className="h-3.5 w-3.5" />} onClick={() => exportVectorPdf(false)}>
            Export Cheque PDF
          </ActionButton>
        </>
      }
    >
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-4">
          <SectionCard title="Bank Template & Details">
            <div className="space-y-3">
              <label className="block text-xs text-[var(--text-secondary)]">
                Bank Template
                <select
                  value={bankId}
                  onChange={(e) => setBankId(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                >
                  {BANK_TEMPLATES.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-[var(--text-secondary)]">
                Payee Name
                <input
                  value={payee}
                  onChange={(e) => setPayee(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-xs text-[var(--text-secondary)]">
                  Date
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
                  />
                </label>
                <label className="block text-xs text-[var(--text-secondary)]">
                  Amount (₹)
                  <input
                    type="number"
                    step="0.01"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-2 text-xs tabular-nums text-[var(--text-primary)]"
                  />
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                <input type="checkbox" checked={acPayee} onChange={(e) => setAcPayee(e.target.checked)} className="accent-indigo-500" />
                <span>Stamp &ldquo;A/C PAYEE ONLY&rdquo; double line</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-[var(--text-primary)] cursor-pointer">
                <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} className="accent-indigo-500" />
                <span>Show 5mm calibration grid in preview</span>
              </label>
            </div>
          </SectionCard>

          <SectionCard title="Printer Offset Calibration (mm)">
            <div className="space-y-3">
              <SliderField label="Horizontal Offset X" value={offsetX} min={-15} max={15} step={0.5} unit=" mm" onChange={setOffsetX} />
              <SliderField label="Vertical Offset Y" value={offsetY} min={-15} max={15} step={0.5} unit=" mm" onChange={setOffsetY} />
            </div>
          </SectionCard>

          <SectionCard title="Optional Invoice OCR Auto-Fill">
            <DropZone compact accept="image/*" onFiles={handleInvoiceOcr} title="Drop invoice photo to extract payee/amount" subtitle="Runs local Tesseract.js OCR" />
            {ocrBusy && <ProgressBar value={ocrPct} label="Reading invoice…" className="mt-2" />}
            {!ocrBusy && (
              <div className="mt-2 flex items-center gap-1 text-[10px] text-[var(--text-muted)]">
                <ScanText className="h-3 w-3" /> Auto-extracts IFSC, amount &amp; vendor line
              </div>
            )}
          </SectionCard>
        </div>

        <div className="space-y-4 lg:col-span-8">
          <SectionCard
            title={`Live Millimeter Preview — ${template.widthMm} × ${template.heightMm} mm`}
            subtitle={`Amount in Words: ${words}`}
            actions={<CopyButton text={words} label="Copy Words" />}
          >
            <div className="overflow-auto rounded-lg border border-[var(--border-subtle)] bg-slate-950/60 p-3">
              <canvas ref={canvasRef} className="mx-auto max-w-full rounded shadow-lg" />
            </div>
          </SectionCard>

          <SectionCard
            title="NEFT / RTGS Transfer Slip Summary"
            subtitle={numericAmount >= 200000 ? 'Eligible for RTGS (≥ ₹2 Lakh)' : 'NEFT / IMPS (< ₹2 Lakh)'}
            actions={<CopyButton text={neftSummary} label="Copy Slip" />}
          >
            <div className="grid gap-3 sm:grid-cols-2 mb-3">
              <label className="block text-xs text-[var(--text-secondary)]">
                Beneficiary Account No
                <input
                  value={beneficiaryAcct}
                  onChange={(e) => setBeneficiaryAcct(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                />
              </label>
              <label className="block text-xs text-[var(--text-secondary)]">
                IFSC Code
                <input
                  value={beneficiaryIfsc}
                  onChange={(e) => setBeneficiaryIfsc(e.target.value.toUpperCase())}
                  className="mt-1 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                />
              </label>
            </div>
            <pre className="whitespace-pre-wrap rounded-lg bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-primary)]">
              {neftSummary}
            </pre>
          </SectionCard>
        </div>
      </div>
    </ToolShell>
  );
}
