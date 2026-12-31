import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  QrCode,
  Trash2,
} from 'lucide-react';
import {
  ActionButton,
  DataTable,
  DisposableRegistry,
  DropZone,
  exportCsv,
  exportXlsx,
  fileToImageData,
  generateGstInvoiceCanvas,
  ProgressBar,
  readPdfPages,
  SectionCard,
  StatCard,
  ToolShell,
  useToast,
} from '../../../core';
import {
  base64UrlEncode,
  buildGstTaxBreakdown,
  formatInr,
  makeValidDemoGstin,
  parseGstQrPayload,
  validateGstin,
} from '../shared/gst';
import { drawQrOnCanvas } from '../shared/qrEncoder';
import { decodeQrFromImageData } from '../../../core/media';

interface ScannedGstRow extends Record<string, unknown> {
  id: string;
  sourceFile: string;
  format: string;
  sellerGstin: string;
  sellerValid: boolean;
  sellerIssue: string;
  buyerGstin: string;
  buyerValid: boolean;
  docNo: string;
  docTyp: string;
  docDt: string;
  mainHsnCode: string;
  itemCnt: number;
  totInvVal: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  igst: number;
  supplyType: string;
  irn: string;
  ewayBillNo: string;
  isDuplicate: boolean;
  raw: string;
}

function makeDemoBatchCanvases(): { name: string; canvas: HTMLCanvasElement; previewUrl: string }[] {
  const buyer = makeValidDemoGstin('27AAACD9876K1Z'); // Maharashtra
  const sellerKA = makeValidDemoGstin('29AABCK1234M1Z'); // Karnataka (Inter-state -> IGST)
  const sellerMH = makeValidDemoGstin('27AABCM5544P1Z'); // Maharashtra (Intra-state -> CGST+SGST)
  const sellerGJ = makeValidDemoGstin('24AAACG4321Q1Z'); // Gujarat (Inter-state -> IGST)
  const sellerBad = '29AABCK1234M1Z9'; // Deliberately bad check digit!

  const mkJwt = (obj: Record<string, unknown>) =>
    `${base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64UrlEncode(
      JSON.stringify({ data: JSON.stringify(obj) })
    )}.SIGDEMO`;

  const specs: { name: string; payload: string }[] = [
    {
      name: 'INV-2026-0412_KaveriTech.png',
      payload: mkJwt({
        SellerGstin: sellerKA,
        BuyerGstin: buyer,
        DocNo: 'INV-2026-0412',
        DocTyp: 'INV',
        DocDt: '28/12/2026',
        TotInvVal: 218300,
        ItemCnt: 3,
        MainHsnCode: '998314',
        Irn: 'f91a2b3c4d5e6f708192a3b4c5d6e7f8',
      }),
    },
    {
      name: 'INV-2026-0413_SahyadriSupply.png',
      payload: mkJwt({
        SellerGstin: sellerMH,
        BuyerGstin: buyer,
        DocNo: 'INV-2026-0413',
        DocTyp: 'INV',
        DocDt: '27/12/2026',
        TotInvVal: 59000,
        ItemCnt: 5,
        MainHsnCode: '847130',
        Irn: 'a12b34c56d78e90f1234567890abcdef',
      }),
    },
    {
      name: 'INV-2026-0414_GujaratPlast.png',
      payload: JSON.stringify({
        SellerGstin: sellerGJ,
        BuyerGstin: buyer,
        DocNo: 'INV-2026-0414',
        DocTyp: 'INV',
        DocDt: '26/12/2026',
        TotInvVal: 94400,
        ItemCnt: 2,
        MainHsnCode: '392390',
      }),
    },
    {
      name: 'EWB-2026-8812_Dispatch.png',
      payload: `EWBNO:181920212223|GSTIN:${sellerMH}|BUYER:${buyer}|DOCNO:EWB-8812|DATE:25/12/2026|TOTAL:35400|HSN:730890|ITEMS:4`,
    },
    {
      name: 'INV-2026-0412_DUPLICATE.png',
      payload: mkJwt({
        SellerGstin: sellerKA,
        BuyerGstin: buyer,
        DocNo: 'INV-2026-0412',
        DocTyp: 'INV',
        DocDt: '28/12/2026',
        TotInvVal: 218300,
        ItemCnt: 3,
        MainHsnCode: '998314',
        Irn: 'f91a2b3c4d5e6f708192a3b4c5d6e7f8',
      }),
    },
    {
      name: 'INV-2026-0415_BadChecksum.png',
      payload: JSON.stringify({
        SellerGstin: sellerBad,
        BuyerGstin: buyer,
        DocNo: 'INV-2026-0415',
        DocTyp: 'INV',
        DocDt: '24/12/2026',
        TotInvVal: 11800,
        ItemCnt: 1,
        MainHsnCode: '998316',
      }),
    },
  ];

  return specs.map((spec) => {
    const canvas = generateGstInvoiceCanvas();
    const ctx = canvas.getContext('2d')!;
    // Draw a clear label & genuinely scannable QR code onto the invoice top-right
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(500, 125, 270, 270);
    drawQrOnCanvas(ctx, spec.payload, 515, 135, 240, 4);
    ctx.fillStyle = '#0f172a';
    ctx.font = 'bold 11px monospace';
    ctx.fillText(spec.name.slice(0, 32), 515, 392);
    return { name: spec.name, canvas, previewUrl: '' };
  });
}

function scanCanvasForGst(canvas: HTMLCanvasElement, sourceFile: string, gstRate: number, idx: number): ScannedGstRow | null {
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  // First scan full canvas; if missed, try top-right quadrant where Indian e-Invoice QRs commonly sit
  let qr = decodeQrFromImageData(ctx.getImageData(0, 0, canvas.width, canvas.height));
  if (!qr) {
    const qw = Math.round(canvas.width * 0.5);
    const qh = Math.round(canvas.height * 0.5);
    qr = decodeQrFromImageData(ctx.getImageData(canvas.width - qw, 0, qw, qh));
  }
  if (!qr) {
    const qw = Math.round(canvas.width * 0.5);
    const qh = Math.round(canvas.height * 0.5);
    qr = decodeQrFromImageData(ctx.getImageData(0, 0, qw, qh));
  }
  if (!qr) return null;

  const parsed = parseGstQrPayload(qr.data);
  const sellerCheck = validateGstin(parsed.sellerGstin);
  const buyerCheck = parsed.buyerGstin ? validateGstin(parsed.buyerGstin) : { valid: true, reason: '' };
  const tax = buildGstTaxBreakdown(parsed.totInvVal, gstRate, parsed.sellerGstin, parsed.buyerGstin);

  return {
    id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    sourceFile,
    format: parsed.format,
    sellerGstin: parsed.sellerGstin,
    sellerValid: sellerCheck.valid,
    sellerIssue: sellerCheck.reason ?? '',
    buyerGstin: parsed.buyerGstin,
    buyerValid: buyerCheck.valid,
    docNo: parsed.docNo || '(missing)',
    docTyp: parsed.docTyp,
    docDt: parsed.docDt,
    mainHsnCode: parsed.mainHsnCode,
    itemCnt: parsed.itemCnt,
    totInvVal: parsed.totInvVal,
    taxableValue: tax.taxableValue,
    cgst: tax.cgst,
    sgst: tax.sgst,
    igst: tax.igst,
    supplyType: tax.supplyType,
    irn: parsed.irn,
    ewayBillNo: parsed.ewayBillNo,
    isDuplicate: false,
    raw: parsed.raw,
  };
}

export default function GstQrScannerTool() {
  const { toast } = useToast();
  const registryRef = useRef(new DisposableRegistry());
  const [gstRate, setGstRate] = useState(18);
  const [rows, setRows] = useState<ScannedGstRow[]>([]);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');
  const [misses, setMisses] = useState<string[]>([]);
  const [manualQr, setManualQr] = useState('');

  useEffect(() => {
    const reg = registryRef.current;
    return () => reg.disposeAll();
  }, []);

  // Recompute duplicate flags & GST split whenever rows or rate change
  const enrichedRows = useMemo(() => {
    const seen = new Set<string>();
    return rows.map((r) => {
      const key = `${r.sellerGstin}|${r.docNo}|${r.totInvVal}`.toUpperCase();
      const isDuplicate = seen.has(key);
      seen.add(key);
      const tax = buildGstTaxBreakdown(r.totInvVal, gstRate, r.sellerGstin, r.buyerGstin);
      return {
        ...r,
        taxableValue: tax.taxableValue,
        cgst: tax.cgst,
        sgst: tax.sgst,
        igst: tax.igst,
        supplyType: tax.supplyType,
        isDuplicate,
      };
    });
  }, [rows, gstRate]);

  const stats = useMemo(() => {
    const validRows = enrichedRows.filter((r) => !r.isDuplicate);
    return {
      count: enrichedRows.length,
      duplicates: enrichedRows.filter((r) => r.isDuplicate).length,
      invalidGstin: enrichedRows.filter((r) => !r.sellerValid || !r.buyerValid).length,
      totalVal: validRows.reduce((s, r) => s + r.totInvVal, 0),
      taxable: validRows.reduce((s, r) => s + r.taxableValue, 0),
      cgst: validRows.reduce((s, r) => s + r.cgst, 0),
      sgst: validRows.reduce((s, r) => s + r.sgst, 0),
      igst: validRows.reduce((s, r) => s + r.igst, 0),
    };
  }, [enrichedRows]);

  const handleLoadDemo = async () => {
    setScanning(true);
    setProgress(10);
    setStatus('Generating 6 synthetic GST e-Invoice & e-Way Bill canvases with real QR codes…');
    setMisses([]);
    const demos = makeDemoBatchCanvases();
    const scanned: ScannedGstRow[] = [];
    const missed: string[] = [];

    for (let i = 0; i < demos.length; i++) {
      await new Promise((r) => setTimeout(r, 40));
      setProgress(Math.round(((i + 1) / demos.length) * 100));
      setStatus(`Decoding QR ${i + 1}/${demos.length}: ${demos[i].name}`);
      const res = scanCanvasForGst(demos[i].canvas, demos[i].name, gstRate, i);
      if (res) scanned.push(res);
      else missed.push(demos[i].name);
    }

    setRows(scanned);
    setMisses(missed);
    setScanning(false);
    toast(`Decoded ${scanned.length}/${demos.length} demo GST QR invoices`, {
      description: 'Includes IGST, CGST+SGST, e-Way Bill KV, 1 duplicate, and 1 invalid checksum.',
      kind: 'success',
    });
  };

  const handleFiles = async (files: File[]) => {
    const batch = files.slice(0, 50);
    setScanning(true);
    setProgress(0);
    setMisses([]);
    const nextRows: ScannedGstRow[] = [];
    const missed: string[] = [];

    for (let i = 0; i < batch.length; i++) {
      const f = batch[i];
      setStatus(`Scanning ${i + 1}/${batch.length}: ${f.name}`);
      setProgress(Math.round(((i + 1) / batch.length) * 100));
      try {
        if (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) {
          const pdf = await readPdfPages(f, { maxPages: 5, renderScale: 2.0, renderCanvas: true });
          let foundAny = false;
          for (const page of pdf.pages) {
            if (!page.canvas) continue;
            const res = scanCanvasForGst(page.canvas, `${f.name}#p${page.pageNumber}`, gstRate, i * 10 + page.pageNumber);
            if (res) {
              nextRows.push(res);
              foundAny = true;
            }
          }
          if (!foundAny) missed.push(f.name);
        } else {
          const { canvas } = await fileToImageData(f, 2000);
          const res = scanCanvasForGst(canvas, f.name, gstRate, i);
          if (res) nextRows.push(res);
          else missed.push(f.name);
        }
      } catch {
        missed.push(f.name);
      }
    }

    setRows((prev) => [...prev, ...nextRows]);
    setMisses((prev) => [...prev, ...missed]);
    setScanning(false);
    toast(`Scanned ${nextRows.length} QR invoice(s)`, {
      description: missed.length > 0 ? `${missed.length} file(s) had no readable QR.` : undefined,
      kind: nextRows.length > 0 ? 'success' : 'warning',
    });
  };

  const handleDecodeManual = () => {
    const trimmed = manualQr.trim();
    if (!trimmed) return;
    const parsed = parseGstQrPayload(trimmed);
    const sellerCheck = validateGstin(parsed.sellerGstin);
    const buyerCheck = parsed.buyerGstin ? validateGstin(parsed.buyerGstin) : { valid: true, reason: '' };
    const tax = buildGstTaxBreakdown(parsed.totInvVal, gstRate, parsed.sellerGstin, parsed.buyerGstin);
    setRows((prev) => [
      ...prev,
      {
        id: `manual-${Date.now()}`,
        sourceFile: 'manual-paste',
        format: parsed.format,
        sellerGstin: parsed.sellerGstin,
        sellerValid: sellerCheck.valid,
        sellerIssue: sellerCheck.reason ?? '',
        buyerGstin: parsed.buyerGstin,
        buyerValid: buyerCheck.valid,
        docNo: parsed.docNo || '(missing)',
        docTyp: parsed.docTyp,
        docDt: parsed.docDt,
        mainHsnCode: parsed.mainHsnCode,
        itemCnt: parsed.itemCnt,
        totInvVal: parsed.totInvVal,
        taxableValue: tax.taxableValue,
        cgst: tax.cgst,
        sgst: tax.sgst,
        igst: tax.igst,
        supplyType: tax.supplyType,
        irn: parsed.irn,
        ewayBillNo: parsed.ewayBillNo,
        isDuplicate: false,
        raw: parsed.raw,
      },
    ]);
    setManualQr('');
    toast('Decoded manual QR payload', { kind: 'success' });
  };

  const registerExportRows = () =>
    enrichedRows.map((r) => ({
      Date: r.docDt,
      VoucherNo: r.docNo,
      DocType: r.docTyp,
      SupplierGSTIN: r.sellerGstin,
      GSTIN_Status: r.sellerValid ? 'VALID' : `INVALID: ${r.sellerIssue}`,
      BuyerGSTIN: r.buyerGstin,
      SupplyType: r.supplyType,
      HSN: r.mainHsnCode,
      Items: r.itemCnt,
      TaxableValue: r.taxableValue,
      CGST: r.cgst,
      SGST: r.sgst,
      IGST: r.igst,
      InvoiceTotal: r.totInvVal,
      DuplicateFlag: r.isDuplicate ? 'DUPLICATE' : 'UNIQUE',
      IRN: r.irn,
      EWayBillNo: r.ewayBillNo,
      Format: r.format,
      SourceFile: r.sourceFile,
    }));

  const handleExportCsv = () => {
    exportCsv(registerExportRows(), 'gst-purchase-register-tally.csv');
    toast('Exported Tally/CA Purchase Register CSV', { kind: 'success' });
  };

  const handleExportXlsx = () => {
    exportXlsx(
      [
        { name: 'Purchase Register', rows: registerExportRows() },
        {
          name: 'Summary',
          rows: [
            { Metric: 'Total Invoices Scanned', Value: stats.count },
            { Metric: 'Unique Invoices', Value: stats.count - stats.duplicates },
            { Metric: 'Duplicate Flags', Value: stats.duplicates },
            { Metric: 'Invalid GSTIN Flags', Value: stats.invalidGstin },
            { Metric: 'Assumed GST Rate (%)', Value: gstRate },
            { Metric: 'Total Taxable (INR)', Value: Math.round(stats.taxable * 100) / 100 },
            { Metric: 'Total CGST (INR)', Value: Math.round(stats.cgst * 100) / 100 },
            { Metric: 'Total SGST (INR)', Value: Math.round(stats.sgst * 100) / 100 },
            { Metric: 'Total IGST (INR)', Value: Math.round(stats.igst * 100) / 100 },
            { Metric: 'Grand Total Value (INR)', Value: Math.round(stats.totalVal * 100) / 100 },
          ],
        },
        {
          name: 'Flags & Issues',
          rows: enrichedRows
            .filter((r) => r.isDuplicate || !r.sellerValid || !r.buyerValid)
            .map((r) => ({
              SourceFile: r.sourceFile,
              DocNo: r.docNo,
              SellerGSTIN: r.sellerGstin,
              Issue: [r.isDuplicate ? 'Duplicate invoice' : '', !r.sellerValid ? r.sellerIssue : '', !r.buyerValid ? 'Invalid buyer GSTIN' : '']
                .filter(Boolean)
                .join(' | '),
            })),
        },
      ],
      'gst-purchase-register-tally.xlsx'
    );
    toast('Exported multi-sheet CA/Tally XLSX', { kind: 'success' });
  };

  return (
    <ToolShell
      title="Batch GST e-Invoice & e-Way Bill QR Scanner"
      description="Drop up to 50 invoice images or PDFs. Decodes signed e-Invoice JWT QRs & e-Way Bill key-value QRs, verifies mod-36 GSTIN checksums, splits IGST vs CGST+SGST, flags duplicates, and exports Tally/CA registers."
      badge="Mod-36 Verified"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        enrichedRows.length > 0 && (
          <>
            <ActionButton size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={handleExportCsv}>
              Tally CSV
            </ActionButton>
            <ActionButton size="sm" icon={<FileSpreadsheet className="h-3.5 w-3.5" />} onClick={handleExportXlsx}>
              CA Register (.xlsx)
            </ActionButton>
          </>
        )
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <DropZone
              compact
              multiple
              accept="image/*,application/pdf"
              onFiles={handleFiles}
              title="Drop up to 50 GST invoice images or PDFs"
              subtitle="Decodes JWT e-Invoice QRs, JSON QRs, and e-Way Bill key-value QRs locally via jsQR"
            />
            {scanning && <ProgressBar value={progress} label={status} className="mt-3" />}
          </div>
          <SectionCard title="GST Split Assumption" className="lg:col-span-4">
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                {[5, 12, 18, 28].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setGstRate(r)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium cursor-pointer ${
                      gstRate === r
                        ? 'border-indigo-500 bg-indigo-500/15 text-indigo-300'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {r}% GST
                  </button>
                ))}
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Signed QR payloads carry gross invoice total; tax split uses first 2 digits of Supplier vs Buyer GSTIN (inter-state → IGST, intra-state → CGST+SGST).
              </p>
            </div>
          </SectionCard>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <StatCard label="Unique Taxable" value={formatInr(stats.taxable)} icon={<QrCode className="h-4 w-4" />} />
          <StatCard label="CGST" value={formatInr(stats.cgst)} />
          <StatCard label="SGST" value={formatInr(stats.sgst)} />
          <StatCard label="IGST" value={formatInr(stats.igst)} />
          <StatCard
            label="Flags Found"
            value={`${stats.duplicates + stats.invalidGstin}`}
            hint={`${stats.duplicates} dup • ${stats.invalidGstin} bad GSTIN`}
            icon={<AlertTriangle className="h-4 w-4" />}
          />
        </div>

        <SectionCard
          title={`Decoded Register (${enrichedRows.length})`}
          actions={
            enrichedRows.length > 0 && (
              <ActionButton size="sm" variant="ghost" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setRows([])}>
                Clear All
              </ActionButton>
            )
          }
        >
          <DataTable<ScannedGstRow>
            emptyText="Drop invoice images/PDFs or click Load Demo Sample to generate & decode 6 real GST QR invoices."
            rows={enrichedRows}
            columns={[
              { key: 'docNo', label: 'Doc No' },
              { key: 'docDt', label: 'Date' },
              {
                key: 'sellerGstin',
                label: 'Supplier GSTIN',
                render: (row) => (
                  <div className="flex items-center gap-1.5 font-mono">
                    {row.sellerValid ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                    )}
                    <span className={row.sellerValid ? '' : 'text-rose-400'} title={row.sellerIssue || 'Valid mod-36 check digit'}>
                      {row.sellerGstin || '—'}
                    </span>
                  </div>
                ),
              },
              { key: 'supplyType', label: 'Supply' },
              { key: 'mainHsnCode', label: 'HSN' },
              { key: 'taxableValue', label: 'Taxable', align: 'right', render: (r) => formatInr(r.taxableValue) },
              { key: 'cgst', label: 'CGST', align: 'right', render: (r) => (r.cgst ? formatInr(r.cgst) : '—') },
              { key: 'sgst', label: 'SGST', align: 'right', render: (r) => (r.sgst ? formatInr(r.sgst) : '—') },
              { key: 'igst', label: 'IGST', align: 'right', render: (r) => (r.igst ? formatInr(r.igst) : '—') },
              { key: 'totInvVal', label: 'Total', align: 'right', render: (r) => <span className="font-semibold">{formatInr(r.totInvVal)}</span> },
              {
                key: 'flags',
                label: 'Status',
                render: (r) => (
                  <div className="flex gap-1">
                    {r.isDuplicate && (
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">DUP</span>
                    )}
                    {!r.sellerValid && (
                      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">BAD GSTIN</span>
                    )}
                    {!r.isDuplicate && r.sellerValid && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">OK</span>
                    )}
                  </div>
                ),
              },
            ]}
          />
          {misses.length > 0 && (
            <div className="mt-3 text-xs text-amber-300">
              No readable QR found in: {misses.join(', ')}
            </div>
          )}
        </SectionCard>

        <SectionCard title="Paste Raw QR String (e-Invoice JWT / JSON / e-Way Bill)">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={manualQr}
              onChange={(e) => setManualQr(e.target.value)}
              placeholder="Paste eyJhbGciOi... JWT or EWBNO:...|GSTIN:... string"
              className="flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 font-mono text-xs text-[var(--text-primary)]"
            />
            <ActionButton size="sm" onClick={handleDecodeManual}>
              Decode & Add
            </ActionButton>
          </div>
        </SectionCard>
      </div>
    </ToolShell>
  );
}
