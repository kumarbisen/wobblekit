import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileSpreadsheet, FileText, Plus, Trash2 } from 'lucide-react';
import {
  ActionButton,
  DataTable,
  PDFDocument,
  SectionCard,
  StatCard,
  ToolShell,
  downloadBlob,
  exportCsv,
  exportXlsx,
  formatBytes,
  parseTabularFile,
  useToast,
  type DataTableColumn,
} from '../../../../core';
import { rgb, StandardFonts } from 'pdf-lib';

type EntryType = 'expense' | 'income';
type EntryStatus = 'Approved' | 'Pending' | 'Reimbursed';

interface LedgerEntry {
  id: string;
  date: string;
  description: string;
  category: string;
  type: EntryType;
  amount: number;
  tax: number;
  mode: string;
  reimbursable: boolean;
  status: EntryStatus;
}

const STORAGE_KEY = 'wobblekit-expense-ledger-v1';

const CATEGORIES = [
  'Travel',
  'Meals',
  'Software',
  'Office',
  'Marketing',
  'Contractor',
  'Tax',
  'Sales',
  'Consulting',
  'Other',
];

const MODES = ['UPI', 'Card', 'Bank Transfer', 'Cash'];

const DEMO_ENTRIES: LedgerEntry[] = [
  { id: 'e1', date: '2026-12-01', description: 'Retainer - Deccan Retail', category: 'Consulting', type: 'income', amount: 145000, tax: 26100, mode: 'Bank Transfer', reimbursable: false, status: 'Approved' },
  { id: 'e2', date: '2026-12-03', description: 'Flight BLR to BOM (Client Visit)', category: 'Travel', type: 'expense', amount: 6840, tax: 342, mode: 'Card', reimbursable: true, status: 'Approved' },
  { id: 'e3', date: '2026-12-04', description: 'Figma & Cloud Hosting Annual', category: 'Software', type: 'expense', amount: 12400, tax: 2232, mode: 'Card', reimbursable: false, status: 'Approved' },
  { id: 'e4', date: '2026-12-07', description: 'Team Lunch - Launch Review', category: 'Meals', type: 'expense', amount: 3150, tax: 158, mode: 'UPI', reimbursable: true, status: 'Pending' },
  { id: 'e5', date: '2026-12-10', description: 'Freelance UI Illustration Pack', category: 'Contractor', type: 'expense', amount: 18000, tax: 0, mode: 'Bank Transfer', reimbursable: false, status: 'Approved' },
  { id: 'e6', date: '2026-12-12', description: 'Search Campaign Spend Dec', category: 'Marketing', type: 'expense', amount: 24500, tax: 4410, mode: 'Card', reimbursable: false, status: 'Approved' },
  { id: 'e7', date: '2026-12-15', description: 'Template License Revenue', category: 'Sales', type: 'income', amount: 42000, tax: 7560, mode: 'UPI', reimbursable: false, status: 'Approved' },
  { id: 'e8', date: '2026-12-18', description: 'Co-working Desk Monthly', category: 'Office', type: 'expense', amount: 14000, tax: 2520, mode: 'Bank Transfer', reimbursable: false, status: 'Approved' },
  { id: 'e9', date: '2026-12-20', description: 'Cab to Airport (Uber)', category: 'Travel', type: 'expense', amount: 980, tax: 49, mode: 'UPI', reimbursable: true, status: 'Reimbursed' },
  { id: 'e10', date: '2026-12-24', description: 'GST Filing Advisory Fee', category: 'Tax', type: 'expense', amount: 5500, tax: 990, mode: 'Bank Transfer', reimbursable: false, status: 'Pending' },
];

function pdfSafe(s: string): string {
  return s.replace(/[^\x20-\x7E]/g, '').slice(0, 48);
}

const fmt = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export default function ExpenseLedgerStudioTool() {
  const { toast } = useToast();
  const importRef = useRef<HTMLInputElement | null>(null);

  const [entries, setEntries] = useState<LedgerEntry[]>(DEMO_ENTRIES);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | EntryType>('all');
  const [catFilter, setCatFilter] = useState('All');
  const [reimbOnly, setReimbOnly] = useState(false);

  // Add entry draft
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Office');
  const [type, setType] = useState<EntryType>('expense');
  const [amount, setAmount] = useState('');
  const [tax, setTax] = useState('0');
  const [mode, setMode] = useState('UPI');
  const [reimbursable, setReimbursable] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as LedgerEntry[];
        if (Array.isArray(parsed) && parsed.length > 0) setEntries(parsed);
      }
    } catch {
      /* ignore */
    }
  }, []);

  const saveEntries = (next: LedgerEntry[]) => {
    setEntries(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      if (typeFilter !== 'all' && e.type !== typeFilter) return false;
      if (catFilter !== 'All' && e.category !== catFilter) return false;
      if (reimbOnly && !e.reimbursable) return false;
      if (q && !`${e.description} ${e.category} ${e.mode}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [entries, search, typeFilter, catFilter, reimbOnly]);

  const stats = useMemo(() => {
    let income = 0;
    let expense = 0;
    let reimbDue = 0;
    let taxTotal = 0;
    const catTotals = new Map<string, number>();

    for (const e of filtered) {
      if (e.type === 'income') income += e.amount;
      else {
        expense += e.amount;
        catTotals.set(e.category, (catTotals.get(e.category) ?? 0) + e.amount);
        if (e.reimbursable && e.status !== 'Reimbursed') reimbDue += e.amount;
      }
      taxTotal += e.tax;
    }

    const breakdown = Array.from(catTotals.entries())
      .map(([cat, total]) => ({ category: cat, total }))
      .sort((a, b) => b.total - a.total);
    return { income, expense, net: income - expense, reimbDue, taxTotal, breakdown };
  }, [filtered]);

  const handleAdd = () => {
    const amt = Number(amount);
    if (!description.trim() || !Number.isFinite(amt) || amt <= 0) {
      toast('Enter a description and positive amount', { kind: 'warning' });
      return;
    }
    const next: LedgerEntry[] = [
      {
        id: `${Date.now()}`,
        date,
        description: description.trim(),
        category,
        type,
        amount: amt,
        tax: Math.max(0, Number(tax) || 0),
        mode,
        reimbursable: type === 'expense' ? reimbursable : false,
        status: 'Pending',
      },
      ...entries,
    ];
    saveEntries(next);
    setDescription('');
    setAmount('');
    setTax('0');
    toast('Added ledger entry', { kind: 'success' });
  };

  const handleImportFile = async (file: File) => {
    try {
      const parsed = await parseTabularFile(file);
      const imported: LedgerEntry[] = [];
      for (const r of parsed.rows) {
        const lower = Object.fromEntries(Object.entries(r).map(([k, v]) => [k.toLowerCase(), v]));
        const rawAmt = Number(String(lower.amount ?? lower.total ?? lower.debit ?? lower.credit ?? 0).replace(/[^0-9.-]/g, ''));
        if (!Number.isFinite(rawAmt) || rawAmt === 0) continue;
        const isInc = String(lower.type ?? '').toLowerCase().includes('inc') || Number(lower.credit ?? 0) > 0;
        imported.push({
          id: `imp-${Date.now()}-${imported.length}`,
          date: lower.date || new Date().toISOString().slice(0, 10),
          description: lower.description || lower.memo || lower.item || 'Imported Entry',
          category: lower.category || 'Other',
          type: isInc ? 'income' : 'expense',
          amount: Math.abs(rawAmt),
          tax: Math.max(0, Number(String(lower.tax ?? lower.gst ?? 0).replace(/[^0-9.-]/g, '')) || 0),
          mode: lower.mode || lower.payment || 'Bank Transfer',
          reimbursable: String(lower.reimbursable ?? '').toLowerCase() === 'true' || String(lower.reimbursable ?? '').toLowerCase() === 'yes',
          status: 'Approved',
        });
      }
      if (imported.length === 0) throw new Error('No valid amount rows found');
      saveEntries([...imported, ...entries]);
      toast(`Imported ${imported.length} entries from ${file.name}`, { kind: 'success' });
    } catch (err) {
      toast('Import failed', { description: err instanceof Error ? err.message : undefined, kind: 'error' });
    }
  };

  const handleExportPdf = async () => {
    const pdf = await PDFDocument.create();
    pdf.setTitle('Expense Report & Ledger');
    const reg = await pdf.embedFont(StandardFonts.Helvetica);
    const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
    const pageW = 595.28;
    const pageH = 841.89;
    const m = 38;
    let page = pdf.addPage([pageW, pageH]);
    let y = pageH - m;
    const ink = rgb(0.05, 0.05, 0.05);
    const muted = rgb(0.38, 0.38, 0.38);
    const rule = rgb(0.85, 0.85, 0.85);

    page.drawText('EXPENSE REPORT & SIMPLE LEDGER', { x: m, y, size: 16, font: bold, color: ink });
    y -= 16;
    page.drawText(`Entries: ${filtered.length}   |   Income: INR ${fmt(stats.income)}   |   Expense: INR ${fmt(stats.expense)}   |   Net: INR ${fmt(stats.net)}`, {
      x: m, y, size: 8.5, font: regularOrBold(reg), color: muted,
    });
    y -= 20;
    page.drawLine({ start: { x: m, y }, end: { x: pageW - m, y }, thickness: 1, color: ink });
    y -= 18;

    const drawHeader = () => {
      page.drawText('DATE', { x: m, y, size: 7.5, font: bold, color: muted });
      page.drawText('DESCRIPTION', { x: m + 64, y, size: 7.5, font: bold, color: muted });
      page.drawText('CATEGORY', { x: m + 258, y, size: 7.5, font: bold, color: muted });
      page.drawText('TYPE', { x: m + 332, y, size: 7.5, font: bold, color: muted });
      page.drawText('STATUS', { x: m + 382, y, size: 7.5, font: bold, color: muted });
      page.drawText('AMOUNT (INR)', { x: pageW - m - 64, y, size: 7.5, font: bold, color: muted });
      y -= 14;
      page.drawLine({ start: { x: m, y: y + 4 }, end: { x: pageW - m, y: y + 4 }, thickness: 0.6, color: rule });
    };
    drawHeader();

    for (const e of filtered) {
      if (y < 48) {
        page = pdf.addPage([pageW, pageH]);
        y = pageH - m;
        drawHeader();
      }
      page.drawText(e.date, { x: m, y, size: 8, font: reg, color: muted });
      page.drawText(pdfSafe(e.description).slice(0, 34), { x: m + 64, y, size: 8, font: reg, color: ink });
      page.drawText(pdfSafe(e.category).slice(0, 14), { x: m + 258, y, size: 8, font: reg, color: muted });
      page.drawText(e.type.toUpperCase(), { x: m + 332, y, size: 7.5, font: bold, color: ink });
      page.drawText(e.status, { x: m + 382, y, size: 7.5, font: reg, color: muted });
      const amtStr = `${e.type === 'income' ? '+' : '-'}${fmt(e.amount)}`;
      page.drawText(amtStr, { x: pageW - m - bold.widthOfTextAtSize(amtStr, 8), y, size: 8, font: bold, color: ink });
      y -= 15;
    }

    const bytes = await pdf.save();
    const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
    downloadBlob(blob, 'expense-ledger-report.pdf');
    toast(`Exported PDF report (${formatBytes(blob.size)})`, { kind: 'success' });
  };

  function regularOrBold(font: Awaited<ReturnType<PDFDocument['embedFont']>>) {
    return font;
  }

  const handleExportXlsx = () => {
    exportXlsx(
      [
        {
          name: 'Ledger',
          rows: filtered.map((e) => ({
            Date: e.date,
            Description: e.description,
            Category: e.category,
            Type: e.type,
            Amount: e.amount,
            Tax: e.tax,
            Mode: e.mode,
            Reimbursable: e.reimbursable ? 'Yes' : 'No',
            Status: e.status,
          })),
        },
        {
          name: 'Category Summary',
          rows: stats.breakdown.map((b) => ({ Category: b.category, TotalExpense: b.total })),
        },
      ],
      'expense-ledger.xlsx'
    );
    toast('Exported multi-sheet Excel (.xlsx)', { kind: 'success' });
  };

  const handleExportCsv = () => {
    exportCsv(
      filtered.map((e) => ({
        date: e.date,
        description: e.description,
        category: e.category,
        type: e.type,
        amount: e.amount,
        tax: e.tax,
        mode: e.mode,
        reimbursable: e.reimbursable,
        status: e.status,
      })),
      'expense-ledger.csv'
    );
    toast('Exported CSV', { kind: 'success' });
  };

  const cols: DataTableColumn<Record<string, unknown>>[] = [
    { key: 'date', label: 'Date' },
    { key: 'description', label: 'Description' },
    { key: 'category', label: 'Category' },
    {
      key: 'type',
      label: 'Type',
      render: (r) => <span className="uppercase font-medium">{String(r.type)}</span>,
    },
    { key: 'mode', label: 'Mode' },
    {
      key: 'amount',
      label: 'Amount',
      align: 'right',
      render: (r) => (
        <span className="tabular-nums font-semibold">
          {r.type === 'income' ? '+' : '-'}₹{fmt(Number(r.amount))}
        </span>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      render: (r) => (
        <select
          value={String(r.status)}
          onChange={(e) =>
            saveEntries(entries.map((x) => (x.id === r.id ? { ...x, status: e.target.value as EntryStatus } : x)))
          }
          className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-1.5 py-0.5 text-xs"
        >
          <option value="Pending">Pending</option>
          <option value="Approved">Approved</option>
          <option value="Reimbursed">Reimbursed</option>
        </select>
      ),
    },
    {
      key: 'actions',
      label: '',
      align: 'center',
      render: (r) => (
        <button
          type="button"
          onClick={() => saveEntries(entries.filter((x) => x.id !== r.id))}
          className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          title="Delete entry"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      ),
    },
  ];

  const maxCatTotal = Math.max(1, ...stats.breakdown.map((b) => b.total));
  const inputCls =
    'w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none';

  return (
    <ToolShell
      title="Expense Report & Simple Ledger Builder"
      description="Track expenses and income, filter categories and reimbursables, import CSV/XLSX sheets, and export clean vector PDF reports, multi-sheet Excel (.xlsx), or CSV — persisted locally."
      badge="Tool #61"
      worksOfflineInstant
      onLoadSample={() => {
        saveEntries(DEMO_ENTRIES);
        toast('Loaded 10 demo ledger entries', { kind: 'success' });
      }}
      sampleLabel="Load Demo Ledger"
      actions={
        <div className="flex flex-wrap gap-1.5">
          <input
            ref={importRef}
            type="file"
            accept=".csv,.xlsx,.xls"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportFile(f);
              e.target.value = '';
            }}
          />
          <ActionButton size="sm" variant="secondary" onClick={() => importRef.current?.click()}>
            Import CSV/XLSX
          </ActionButton>
          <ActionButton size="sm" onClick={handleExportPdf} icon={<FileText className="h-3.5 w-3.5" />}>
            PDF Report
          </ActionButton>
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Net Balance" value={`₹${fmt(stats.net)}`} />
        <StatCard label="Total Income" value={`₹${fmt(stats.income)}`} />
        <StatCard label="Total Expense" value={`₹${fmt(stats.expense)}`} />
        <StatCard label="Reimbursable Due" value={`₹${fmt(stats.reimbDue)}`} />
        <StatCard label="Tax / GST Total" value={`₹${fmt(stats.taxTotal)}`} />
      </div>

      <SectionCard title="Quick Add Entry">
        <div className="grid gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          <input placeholder="Description" value={description} onChange={(e) => setDescription(e.target.value)} className={`${inputCls} sm:col-span-2`} />
          <select value={category} onChange={(e) => setCategory(e.target.value)} className={inputCls}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={type} onChange={(e) => setType(e.target.value as EntryType)} className={inputCls}>
            <option value="expense">Expense</option>
            <option value="income">Income</option>
          </select>
          <input type="number" placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputCls} />
          <input type="number" placeholder="Tax" value={tax} onChange={(e) => setTax(e.target.value)} className={inputCls} />
          <ActionButton size="sm" onClick={handleAdd} icon={<Plus className="h-3.5 w-3.5" />}>
            Add
          </ActionButton>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-4 text-xs text-[var(--text-secondary)]">
          <label className="flex items-center gap-1.5">
            Mode:
            <select value={mode} onChange={(e) => setMode(e.target.value)} className="rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-0.5 text-xs">
              {MODES.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          </label>
          <label className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" checked={reimbursable} onChange={(e) => setReimbursable(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--accent)]" />
            Mark reimbursable
          </label>
        </div>
      </SectionCard>

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <SectionCard
          title={`Ledger Entries (${filtered.length})`}
          actions={
            <div className="flex flex-wrap gap-1.5">
              <ActionButton size="sm" variant="secondary" onClick={handleExportXlsx} icon={<FileSpreadsheet className="h-3.5 w-3.5" />}>
                XLSX
              </ActionButton>
              <ActionButton size="sm" variant="secondary" onClick={handleExportCsv} icon={<Download className="h-3.5 w-3.5" />}>
                CSV
              </ActionButton>
            </div>
          }
        >
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <input placeholder="Search description/category…" value={search} onChange={(e) => setSearch(e.target.value)} className={`${inputCls} max-w-[220px]`} />
            <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as 'all' | EntryType)} className={`${inputCls} max-w-[120px]`}>
              <option value="all">All Types</option>
              <option value="expense">Expenses</option>
              <option value="income">Income</option>
            </select>
            <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} className={`${inputCls} max-w-[140px]`}>
              <option value="All">All Categories</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <label className="flex cursor-pointer items-center gap-1.5 text-xs text-[var(--text-secondary)]">
              <input type="checkbox" checked={reimbOnly} onChange={(e) => setReimbOnly(e.target.checked)} className="h-3.5 w-3.5 accent-[var(--accent)]" />
              Reimbursable only
            </label>
          </div>
          <DataTable
            columns={cols}
            rows={filtered as unknown as Record<string, unknown>[]}
            maxHeight="max-h-[420px]"
            emptyText="No matching entries."
          />
        </SectionCard>

        <SectionCard title="Expense Breakdown" subtitle="By category (filtered view)">
          {stats.breakdown.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">No expenses in current filter.</p>
          ) : (
            <div className="space-y-3">
              {stats.breakdown.map((b) => (
                <div key={b.category} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-[var(--text-primary)]">{b.category}</span>
                    <span className="tabular-nums text-[var(--text-secondary)]">₹{fmt(b.total)}</span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      className="h-full rounded-full bg-[var(--text-primary)] transition-all"
                      style={{ width: `${Math.max(2, (b.total / maxCatTotal) * 100)}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </SectionCard>
      </div>
    </ToolShell>
  );
}
