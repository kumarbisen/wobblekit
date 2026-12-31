import { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, FolderArchive } from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  DataTable,
  SectionCard,
  StatCard,
  Tabs,
  ToolShell,
  createZip,
  downloadBlob,
  downloadText,
  exportCsv,
  parseTabularFile,
  useToast,
  type DataTableColumn,
} from '../../../../core';

type CalcTab = 'emi' | 'sip' | 'merge';

const fmt = (n: number, dec = 0) =>
  Number.isFinite(n)
    ? n.toLocaleString('en-IN', { minimumFractionDigits: dec, maximumFractionDigits: dec })
    : '—';

const DEMO_LEADS: Record<string, string>[] = [
  { Name: 'Priya Nair', Company: 'Kochi Craft Co.', Amount: '₹45,000', DueDate: '2027-01-10', Plan: 'Annual Studio' },
  { Name: 'Rohan Mehta', Company: 'Mehta Logistics', Amount: '₹72,500', DueDate: '2027-01-12', Plan: 'Enterprise' },
  { Name: 'Ananya Verma', Company: 'Verma Advisory', Amount: '₹28,000', DueDate: '2027-01-15', Plan: 'Growth' },
  { Name: 'Vikram Singh', Company: 'Jaipur Textiles', Amount: '₹54,000', DueDate: '2027-01-18', Plan: 'Annual Studio' },
  { Name: 'Sneha Kulkarni', Company: 'Deccan Labs', Amount: '₹96,000', DueDate: '2027-01-20', Plan: 'Enterprise' },
];

const DEMO_TEMPLATE = `Hi {{Name}},

Just a quick reminder regarding your {{Plan}} invoice for {{Company}}.
Total amount due: {{Amount}} on or before {{DueDate}}.

Reply to this email if you need a revised GST PDF copy.

Best regards,
Accounts Team`;

export default function BusinessDocCalculatorsTool() {
  const { toast } = useToast();
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const [tab, setTab] = useState<CalcTab>('emi');

  // EMI state
  const [principal, setPrincipal] = useState(2500000);
  const [annualRate, setAnnualRate] = useState(8.75);
  const [tenureYears, setTenureYears] = useState(15);
  const [extraMonthly, setExtraMonthly] = useState(0);

  // SIP state
  const [sipMonthly, setSipMonthly] = useState(25000);
  const [lumpSum, setLumpSum] = useState(200000);
  const [sipRate, setSipRate] = useState(12);
  const [sipYears, setSipYears] = useState(12);
  const [stepUpPct, setStepUpPct] = useState(10);

  // Mail merge state
  const [mergeRows, setMergeRows] = useState<Record<string, string>[]>(DEMO_LEADS);
  const [mergeHeaders, setMergeHeaders] = useState<string[]>(Object.keys(DEMO_LEADS[0]));
  const [template, setTemplate] = useState(DEMO_TEMPLATE);
  const [previewIdx, setPreviewIdx] = useState(0);

  const loadDemo = () => {
    setPrincipal(3500000);
    setAnnualRate(8.5);
    setTenureYears(20);
    setExtraMonthly(5000);
    setSipMonthly(30000);
    setLumpSum(250000);
    setSipRate(12);
    setSipYears(15);
    setStepUpPct(10);
    setMergeRows(DEMO_LEADS);
    setMergeHeaders(Object.keys(DEMO_LEADS[0]));
    setTemplate(DEMO_TEMPLATE);
    setPreviewIdx(0);
    toast('Loaded demo EMI, SIP & Mail Merge fixtures', { kind: 'success' });
  };

  // EMI calculation
  const emiData = useMemo(() => {
    const P = Math.max(0, principal);
    const r = Math.max(0, annualRate) / 12 / 100;
    const n = Math.max(1, Math.round(tenureYears * 12));
    const baseEmi = r === 0 ? P / n : (P * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1);

    let balance = P;
    let totalInterest = 0;
    const schedule: { month: number; emi: number; principal: number; interest: number; balance: number }[] = [];
    let m = 0;
    while (balance > 0.5 && m < 600) {
      m++;
      const interest = balance * r;
      const payment = Math.min(balance + interest, baseEmi + Math.max(0, extraMonthly));
      const prin = payment - interest;
      balance = Math.max(0, balance - prin);
      totalInterest += interest;
      schedule.push({ month: m, emi: payment, principal: prin, interest, balance });
    }

    const baseTotalInterest = Math.max(0, baseEmi * n - P);
    const savedInterest = Math.max(0, baseTotalInterest - totalInterest);
    const savedMonths = Math.max(0, n - m);
    return { baseEmi, totalInterest, totalPaid: P + totalInterest, actualMonths: m, savedInterest, savedMonths, schedule };
  }, [principal, annualRate, tenureYears, extraMonthly]);

  // SIP calculation
  const sipData = useMemo(() => {
    let corpus = Math.max(0, lumpSum);
    let invested = Math.max(0, lumpSum);
    let curSip = Math.max(0, sipMonthly);
    const rMonth = Math.max(0, sipRate) / 12 / 100;
    const yearly: { year: number; invested: number; gains: number; total: number }[] = [];

    for (let y = 1; y <= Math.max(1, Math.min(40, Math.round(sipYears))); y++) {
      for (let m = 0; m < 12; m++) {
        corpus = (corpus + curSip) * (1 + rMonth);
        invested += curSip;
      }
      yearly.push({ year: y, invested, gains: Math.max(0, corpus - invested), total: corpus });
      curSip *= 1 + Math.max(0, stepUpPct) / 100;
    }
    const last = yearly[yearly.length - 1] ?? { invested: 0, gains: 0, total: 0 };
    return { ...last, mult: last.invested > 0 ? last.total / last.invested : 0, yearly };
  }, [sipMonthly, lumpSum, sipRate, sipYears, stepUpPct]);

  // Mail merge render
  const renderRowText = (row: Record<string, string>) =>
    template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, key: string) => row[key.trim()] ?? `{{${key.trim()}}}`);

  const mergedDocs = useMemo(() => mergeRows.map((r) => renderRowText(r)), [mergeRows, template]);
  const safePreviewIdx = Math.min(Math.max(0, previewIdx), Math.max(0, mergeRows.length - 1));

  const handleImportMergeCsv = async (file: File) => {
    try {
      const parsed = await parseTabularFile(file);
      if (parsed.rows.length === 0) throw new Error('No rows found');
      setMergeHeaders(parsed.headers);
      setMergeRows(parsed.rows);
      setPreviewIdx(0);
      toast(`Loaded ${parsed.rows.length} rows for mail merge`, { kind: 'success' });
    } catch (err) {
      toast('Could not parse file', { description: err instanceof Error ? err.message : undefined, kind: 'error' });
    }
  };

  const handleExportMergeZip = async (ext: 'txt' | 'md') => {
    const files = mergeRows.map((row, idx) => {
      const label = (row.Name || row.name || row.Company || `doc-${idx + 1}`).toLowerCase().replace(/[^a-z0-9]+/g, '-');
      return { name: `${String(idx + 1).padStart(2, '0')}-${label}.${ext}`, content: mergedDocs[idx] };
    });
    const zip = await createZip(files);
    downloadBlob(zip, `mail-merge-${ext}.zip`);
    toast(`Exported ${files.length} ${ext.toUpperCase()} files in ZIP`, { kind: 'success' });
  };

  const inputCls =
    'w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-sm tabular-nums text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none';
  const labelCls = 'block text-xs font-medium text-[var(--text-secondary)] mb-1';

  const emiCols: DataTableColumn<Record<string, unknown>>[] = [
    { key: 'month', label: 'Month' },
    { key: 'emi', label: 'Payment', align: 'right', render: (r) => `₹${fmt(Number(r.emi), 0)}` },
    { key: 'principal', label: 'Principal', align: 'right', render: (r) => `₹${fmt(Number(r.principal), 0)}` },
    { key: 'interest', label: 'Interest', align: 'right', render: (r) => `₹${fmt(Number(r.interest), 0)}` },
    { key: 'balance', label: 'Remaining', align: 'right', render: (r) => `₹${fmt(Number(r.balance), 0)}` },
  ];

  const maxSip = Math.max(1, ...sipData.yearly.map((y) => y.total));

  return (
    <ToolShell
      title="EMI, SIP & CSV Mail Merge Suite"
      description="Calculate loan EMI & amortization with prepayment savings, model step-up SIP compounding, and batch-generate personalized docs or emails from CSV/XLSX templates — 100% private."
      badge="Tool #62"
      worksOfflineInstant
      onLoadSample={loadDemo}
      sampleLabel="Load Demo Data"
    >
      <div className="space-y-5">
        <Tabs
          tabs={[
            { id: 'emi', label: 'Loan EMI & Amortization' },
            { id: 'sip', label: 'SIP Compound Growth' },
            { id: 'merge', label: 'CSV Mail Merge', badge: mergeRows.length },
          ]}
          active={tab}
          onChange={setTab}
        />

        {tab === 'emi' && (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Monthly EMI" value={`₹${fmt(emiData.baseEmi)}`} hint={extraMonthly > 0 ? `+₹${fmt(extraMonthly)} prepay` : `${tenureYears * 12} mo base`} />
              <StatCard label="Total Interest" value={`₹${fmt(emiData.totalInterest)}`} hint={emiData.savedInterest > 0 ? `Saves ₹${fmt(emiData.savedInterest)}` : undefined} />
              <StatCard label="Total Payable" value={`₹${fmt(emiData.totalPaid)}`} />
              <StatCard label="Actual Tenure" value={`${emiData.actualMonths} mo`} hint={emiData.savedMonths > 0 ? `${emiData.savedMonths} mo cut` : `${tenureYears} yrs`} />
            </div>

            <div className="grid gap-5 lg:grid-cols-[340px_1fr]">
              <SectionCard title="Loan Terms">
                <div className="space-y-3">
                  <div>
                    <label className={labelCls}>Principal Amount</label>
                    <input type="number" value={principal} onChange={(e) => setPrincipal(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Annual Interest Rate %</label>
                    <input type="number" step={0.1} value={annualRate} onChange={(e) => setAnnualRate(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Tenure (Years)</label>
                    <input type="number" min={1} max={40} value={tenureYears} onChange={(e) => setTenureYears(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Extra Monthly Prepayment</label>
                    <input type="number" min={0} value={extraMonthly} onChange={(e) => setExtraMonthly(Number(e.target.value))} className={inputCls} />
                  </div>
                </div>
                <div className="mt-4 space-y-1.5">
                  <div className="flex justify-between text-xs text-[var(--text-secondary)]">
                    <span>Principal ({emiData.totalPaid > 0 ? ((principal / emiData.totalPaid) * 100).toFixed(0) : 0}%)</span>
                    <span>Interest ({emiData.totalPaid > 0 ? ((emiData.totalInterest / emiData.totalPaid) * 100).toFixed(0) : 0}%)</span>
                  </div>
                  <div className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      className="h-full bg-[var(--text-primary)]"
                      style={{ width: `${emiData.totalPaid > 0 ? (principal / emiData.totalPaid) * 100 : 0}%` }}
                    />
                    <div
                      className="h-full bg-[var(--text-muted)]"
                      style={{ width: `${emiData.totalPaid > 0 ? (emiData.totalInterest / emiData.totalPaid) * 100 : 0}%` }}
                    />
                  </div>
                </div>
              </SectionCard>

              <SectionCard
                title={`Amortization Schedule (showing first 36 of ${emiData.schedule.length} months)`}
                actions={
                  <ActionButton size="sm" variant="secondary" onClick={() => exportCsv(emiData.schedule, 'emi-schedule.csv')} icon={<Download className="h-3.5 w-3.5" />}>
                    Full CSV
                  </ActionButton>
                }
              >
                <DataTable columns={emiCols} rows={emiData.schedule.slice(0, 36)} maxHeight="max-h-80" />
              </SectionCard>
            </div>
          </div>
        )}

        {tab === 'sip' && (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Projected Corpus" value={`₹${fmt(sipData.total)}`} />
              <StatCard label="Total Invested" value={`₹${fmt(sipData.invested)}`} />
              <StatCard label="Wealth Gained" value={`₹${fmt(sipData.gains)}`} />
              <StatCard label="Growth Multiple" value={`${sipData.mult.toFixed(2)}×`} hint={`${sipYears} yrs @ ${sipRate}%`} />
            </div>

            <div className="grid gap-5 lg:grid-cols-[340px_1fr]">
              <SectionCard title="SIP Inputs">
                <div className="space-y-3">
                  <div>
                    <label className={labelCls}>Monthly SIP</label>
                    <input type="number" value={sipMonthly} onChange={(e) => setSipMonthly(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Initial Lump Sum</label>
                    <input type="number" value={lumpSum} onChange={(e) => setLumpSum(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Expected Return % (p.a.)</label>
                    <input type="number" step={0.5} value={sipRate} onChange={(e) => setSipRate(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Duration (Years)</label>
                    <input type="number" min={1} max={40} value={sipYears} onChange={(e) => setSipYears(Number(e.target.value))} className={inputCls} />
                  </div>
                  <div>
                    <label className={labelCls}>Annual Step-Up %</label>
                    <input type="number" min={0} max={50} value={stepUpPct} onChange={(e) => setStepUpPct(Number(e.target.value))} className={inputCls} />
                  </div>
                </div>
              </SectionCard>

              <SectionCard
                title="Yearly Invested vs Wealth Gained"
                actions={
                  <ActionButton size="sm" variant="secondary" onClick={() => exportCsv(sipData.yearly, 'sip-projection.csv')} icon={<Download className="h-3.5 w-3.5" />}>
                    Export CSV
                  </ActionButton>
                }
              >
                <svg viewBox="0 0 560 220" className="w-full">
                  {sipData.yearly.map((y, idx) => {
                    const barW = Math.max(6, Math.floor(500 / sipData.yearly.length) - 6);
                    const x = 36 + idx * (500 / sipData.yearly.length);
                    const totalH = (y.total / maxSip) * 175;
                    const invH = (y.invested / maxSip) * 175;
                    const gainH = Math.max(0, totalH - invH);
                    return (
                      <g key={y.year}>
                        <rect x={x} y={190 - totalH} width={barW} height={gainH} rx="2" fill="var(--text-primary)" />
                        <rect x={x} y={190 - invH} width={barW} height={invH} rx="2" fill="var(--text-muted)" />
                        <text x={x + barW / 2} y={206} textAnchor="middle" fontSize="9.5" fill="var(--text-muted)">
                          Y{y.year}
                        </text>
                      </g>
                    );
                  })}
                  <line x1="28" y1="190" x2="544" y2="190" stroke="var(--border-subtle)" strokeWidth="1" />
                </svg>
                <div className="mt-2 flex items-center gap-4 text-xs text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[var(--text-muted)]" /> Invested</span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-[var(--text-primary)]" /> Wealth Gained</span>
                </div>
              </SectionCard>
            </div>
          </div>
        )}

        {tab === 'merge' && (
          <div className="grid gap-5 lg:grid-cols-[1.05fr_0.95fr]">
            <SectionCard
              title="Template Editor"
              subtitle="Click any column pill to insert placeholder"
              actions={
                <div className="flex gap-1.5">
                  <input
                    ref={csvInputRef}
                    type="file"
                    accept=".csv,.xlsx,.xls"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleImportMergeCsv(f);
                      e.target.value = '';
                    }}
                  />
                  <ActionButton size="sm" variant="secondary" onClick={() => csvInputRef.current?.click()}>
                    Upload CSV/XLSX
                  </ActionButton>
                </div>
              }
            >
              <div className="mb-2.5 flex flex-wrap gap-1.5">
                {mergeHeaders.map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setTemplate((t) => `${t}{{${h}}}`)}
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-xs text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                  >
                    {`{{${h}}}`}
                  </button>
                ))}
              </div>
              <textarea
                rows={10}
                value={template}
                onChange={(e) => setTemplate(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
              />
              <div className="mt-3 flex flex-wrap gap-2">
                <ActionButton size="sm" onClick={() => void handleExportMergeZip('txt')} icon={<FolderArchive className="h-3.5 w-3.5" />}>
                  ZIP (.txt)
                </ActionButton>
                <ActionButton size="sm" variant="secondary" onClick={() => void handleExportMergeZip('md')}>
                  ZIP (.md)
                </ActionButton>
                <ActionButton
                  size="sm"
                  variant="secondary"
                  onClick={() => downloadText(mergedDocs.join('\n\n---\n\n'), 'mail-merge-combined.txt')}
                >
                  Combined TXT
                </ActionButton>
                <ActionButton
                  size="sm"
                  variant="secondary"
                  onClick={() => exportCsv(mergeRows.map((r, i) => ({ ...r, MergedOutput: mergedDocs[i] })), 'mail-merge-output.csv')}
                >
                  Export CSV
                </ActionButton>
              </div>
            </SectionCard>

            <SectionCard
              title={`Live Preview (${safePreviewIdx + 1} / ${mergeRows.length})`}
              actions={
                <div className="flex items-center gap-1.5">
                  <ActionButton size="sm" variant="ghost" disabled={safePreviewIdx <= 0} onClick={() => setPreviewIdx((i) => i - 1)} icon={<ChevronLeft className="h-4 w-4" />} />
                  <ActionButton size="sm" variant="ghost" disabled={safePreviewIdx >= mergeRows.length - 1} onClick={() => setPreviewIdx((i) => i + 1)} icon={<ChevronRight className="h-4 w-4" />} />
                  <CopyButton text={mergedDocs[safePreviewIdx] ?? ''} label="Copy" />
                </div>
              }
            >
              <pre className="whitespace-pre-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 font-sans text-sm leading-relaxed text-[var(--text-primary)]">
                {mergedDocs[safePreviewIdx] ?? ''}
              </pre>
            </SectionCard>
          </div>
        )}
      </div>
    </ToolShell>
  );
}
