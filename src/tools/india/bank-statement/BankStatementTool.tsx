import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileSpreadsheet,
  Lock,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  ActionButton,
  DataTable,
  DropZone,
  exportCsv,
  exportXlsx,
  generateSampleBankTransactions,
  parseTabularFile,
  readPdfPages,
  SectionCard,
  StatCard,
  Tabs,
  ToolShell,
  useToast,
} from '../../../core';
import { formatInr } from '../shared/gst';

interface BankTxn extends Record<string, unknown> {
  id: string;
  date: string;
  timestamp: number;
  narration: string;
  party: string;
  mode: string;
  debit: number;
  credit: number;
  balance: number;
  flags: string[];
}

interface PartySummary extends Record<string, unknown> {
  party: string;
  count: number;
  totalCredit: number;
  totalDebit: number;
  net: number;
  modes: string;
}

function parseDateMs(raw: string): number {
  const s = raw.trim();
  const iso = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (iso) return Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (dmy) {
    const y = Number(dmy[3]) < 100 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    return Date.UTC(y, Number(dmy[2]) - 1, Number(dmy[1]));
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : 0;
}

function parseMoney(v: unknown): number {
  const s = String(v ?? '').replace(/[₹,RsINR\s]/gi, '');
  const n = parseFloat(s);
  return Number.isFinite(n) ? Math.abs(n) : 0;
}

function detectMode(narration: string): string {
  const u = narration.toUpperCase();
  if (u.includes('UPI')) return 'UPI';
  if (u.includes('NEFT')) return 'NEFT';
  if (u.includes('RTGS')) return 'RTGS';
  if (u.includes('IMPS')) return 'IMPS';
  if (u.includes('ATM') || u.includes('CASH WDL')) return 'ATM/Cash';
  if (u.includes('POS') || u.includes('CARD')) return 'POS/Card';
  if (u.includes('ACH') || u.includes('ECS') || u.includes('NACH') || u.includes('SIP')) return 'ACH/Mandate';
  return 'Other';
}

function normalizeParty(narration: string): string {
  const clean = narration.trim();
  // UPI/ref/PARTY/vpa pattern
  const upiParts = clean.split('/');
  if (upiParts[0]?.toUpperCase().includes('UPI') && upiParts.length >= 3) {
    const candidate = upiParts[2].replace(/@.*$/, '').replace(/\d{4,}/g, '').trim();
    if (candidate.length >= 2) return candidate.toUpperCase();
  }
  // NEFT/RTGS/IMPS CR-PARTY
  const dashMatch = clean.match(/(?:NEFT|RTGS|IMPS)[\s/-]*(?:CR|DR)?[\s/-]*([A-Za-z][A-Za-z0-9 &.,-]{2,32})/i);
  if (dashMatch?.[1]) {
    return dashMatch[1].replace(/\b(DEC|JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|202\d|#\d+)\b/gi, '').trim().toUpperCase();
  }
  return clean
    .replace(/\b\d{4,}\b/g, '')
    .replace(/[^A-Za-z0-9 &]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 28)
    .toUpperCase() || 'UNKNOWN PARTY';
}

interface RawBankTxn {
  id: string;
  date: string;
  narration: string;
  debit: number;
  credit: number;
  balance: number;
}

function analyzeTransactions(raw: RawBankTxn[]): BankTxn[] {
  const txns: BankTxn[] = raw.map((t) => ({
    ...t,
    timestamp: parseDateMs(t.date),
    mode: detectMode(t.narration),
    party: normalizeParty(t.narration),
    flags: [],
  }));

  // Compute mean & std dev of non-zero amounts for z-score anomaly detection
  const amts = txns.map((t) => Math.max(t.debit, t.credit)).filter((a) => a > 0);
  const mean = amts.length > 0 ? amts.reduce((s, a) => s + a, 0) / amts.length : 0;
  const variance = amts.length > 0 ? amts.reduce((s, a) => s + (a - mean) ** 2, 0) / amts.length : 0;
  const std = Math.sqrt(variance) || 1;

  const exactSeen = new Map<string, number>();

  for (let i = 0; i < txns.length; i++) {
    const t = txns[i];
    const amt = Math.max(t.debit, t.credit);
    const exactKey = `${t.date}|${t.debit}|${t.credit}|${t.narration.toLowerCase().trim()}`;
    if (exactSeen.has(exactKey)) {
      t.flags.push('EXACT DUP');
    } else {
      exactSeen.set(exactKey, i);
    }

    // Near-duplicate: same non-zero amount & direction within 3 days
    if (amt > 0 && t.timestamp > 0) {
      for (let j = 0; j < i; j++) {
        const p = txns[j];
        if (p.timestamp === 0) continue;
        const dayDiff = Math.abs(t.timestamp - p.timestamp) / 86_400_000;
        if (dayDiff <= 3 && t.debit === p.debit && t.credit === p.credit && !t.flags.includes('EXACT DUP')) {
          t.flags.push('NEAR DUP (≤3d)');
          break;
        }
      }
    }

    // Round-number large transfer/cash flag
    if (amt >= 10000 && amt % 5000 === 0 && (t.mode === 'ATM/Cash' || amt >= 25000)) {
      t.flags.push('ROUND LARGE');
    }

    // Statistical z-score anomaly (> 2.2σ)
    if (amts.length >= 5 && (amt - mean) / std > 2.2) {
      t.flags.push('ANOMALY (Z>2.2)');
    }
  }

  return txns;
}

function parsePdfLinesToTxns(text: string): RawBankTxn[] {
  const out: RawBankTxn[] = [];
  const lineRx = /(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}[/-]\d{1,2}[/-]\d{1,2})\s+(.+?)\s+([\d,]+\.\d{2})(?:\s+([\d,]+\.\d{2}))?(?:\s+([\d,]+\.\d{2}))?/g;
  let m: RegExpExecArray | null;
  let idx = 0;
  while ((m = lineRx.exec(text)) !== null) {
    const narration = m[2].trim();
    const a1 = parseMoney(m[3]);
    const a2 = m[4] ? parseMoney(m[4]) : 0;
    const a3 = m[5] ? parseMoney(m[5]) : 0;
    const isCr = /\bCR\b|CREDIT|SALARY|DEPOSIT|REFUND/i.test(narration);
    out.push({
      id: `pdf-${idx++}`,
      date: m[1],
      narration,
      debit: isCr ? 0 : a1,
      credit: isCr ? a1 : a3 > 0 ? a2 : 0,
      balance: a3 > 0 ? a3 : a2,
    });
  }
  return out;
}

export default function BankStatementTool() {
  const { toast } = useToast();
  const [pdfPassword, setPdfPassword] = useState('');
  const [tab, setTab] = useState<'parties' | 'anomalies' | 'ledger'>('parties');
  const [txns, setTxns] = useState<BankTxn[]>([]);
  const [search, setSearch] = useState('');

  const filteredTxns = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return txns;
    return txns.filter((t) => t.party.toLowerCase().includes(q) || t.narration.toLowerCase().includes(q) || t.mode.toLowerCase().includes(q));
  }, [txns, search]);

  const parties = useMemo<PartySummary[]>(() => {
    const map = new Map<string, { count: number; cr: number; dr: number; modes: Set<string> }>();
    for (const t of txns) {
      const entry = map.get(t.party) ?? { count: 0, cr: 0, dr: 0, modes: new Set<string>() };
      entry.count++;
      entry.cr += t.credit;
      entry.dr += t.debit;
      entry.modes.add(t.mode);
      map.set(t.party, entry);
    }
    return Array.from(map.entries())
      .map(([party, v]) => ({
        party,
        count: v.count,
        totalCredit: Math.round(v.cr * 100) / 100,
        totalDebit: Math.round(v.dr * 100) / 100,
        net: Math.round((v.cr - v.dr) * 100) / 100,
        modes: Array.from(v.modes).join(', '),
      }))
      .sort((a, b) => Math.abs(b.totalDebit + b.totalCredit) - Math.abs(a.totalDebit + a.totalCredit));
  }, [txns]);

  const anomalies = useMemo(() => txns.filter((t) => t.flags.length > 0), [txns]);

  const totals = useMemo(() => {
    const cr = txns.reduce((s, t) => s + t.credit, 0);
    const dr = txns.reduce((s, t) => s + t.debit, 0);
    return { cr, dr, net: cr - dr };
  }, [txns]);

  const handleLoadDemo = () => {
    const base = generateSampleBankTransactions();
    // Inject 1 exact duplicate + 1 near-duplicate + 1 round ATM withdrawal for real testing
    const enriched = [
      ...base.map((t, i) => ({
        id: `demo-${i}`,
        date: t.date,
        narration: t.description,
        debit: t.debit,
        credit: t.credit,
        balance: t.balance,
      })),
      { id: 'demo-dup', date: '2026-12-01', narration: 'UPI/433519/SWIGGY BANGALORE/swiggy@icici', debit: 485, credit: 0, balance: 171027 },
      { id: 'demo-near', date: '2026-12-09', narration: 'UPI/434412/AMAZON PAY INDIA/amazon@apl', debit: 3299, credit: 0, balance: 167728 },
      { id: 'demo-cash', date: '2026-12-22', narration: 'ATM CASH WDL INDIRANAGAR 560038', debit: 25000, credit: 0, balance: 142728 },
    ];
    setTxns(analyzeTransactions(enriched));
    toast('Loaded 15 demo HDFC/ICICI/UPI transactions with anomalies', { kind: 'success' });
  };

  const handleFiles = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    try {
      if (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) {
        const res = await readPdfPages(f, {
          password: pdfPassword || undefined,
          renderCanvas: false,
          maxPages: 30,
        });
        const fullText = res.pages.map((p) => p.text).join('\n');
        const parsed = parsePdfLinesToTxns(fullText);
        if (parsed.length === 0) {
          toast('No structured transaction lines detected in PDF', { description: 'Try exporting CSV/XLSX from netbanking or load demo sample.', kind: 'warning' });
          return;
        }
        setTxns(analyzeTransactions(parsed));
        toast(`Parsed ${parsed.length} transactions from ${res.numPages} PDF page(s)`, { kind: 'success' });
      } else {
        const tbl = await parseTabularFile(f);
        const findCol = (pats: RegExp) => tbl.headers.find((h) => pats.test(h)) ?? '';
        const dateCol = findCol(/date|txn\s*dt|value\s*dt/i);
        const descCol = findCol(/desc|narration|particular|detail|remark/i);
        const drCol = findCol(/debit|withdrawal|dr\b/i);
        const crCol = findCol(/credit|deposit|cr\b/i);
        const amtCol = findCol(/^amount$|amt/i);
        const typeCol = findCol(/type|dr\/cr/i);
        const balCol = findCol(/balance|closing/i);

        const parsed = tbl.rows
          .map((row, idx) => {
            const desc = row[descCol] ?? Object.values(row).join(' ');
            let debit = drCol ? parseMoney(row[drCol]) : 0;
            let credit = crCol ? parseMoney(row[crCol]) : 0;
            if (!drCol && !crCol && amtCol) {
              const rawAmt = row[amtCol];
              const isCr = (typeCol && /cr/i.test(row[typeCol])) || (rawAmt.startsWith('+') && !rawAmt.startsWith('-'));
              if (isCr) credit = parseMoney(rawAmt);
              else debit = parseMoney(rawAmt);
            }
            return {
              id: `row-${idx}`,
              date: row[dateCol] ?? '',
              narration: desc,
              debit,
              credit,
              balance: balCol ? parseMoney(row[balCol]) : 0,
            };
          })
          .filter((r) => r.debit > 0 || r.credit > 0 || r.narration.length > 3);

        setTxns(analyzeTransactions(parsed));
        toast(`Imported ${parsed.length} transactions from ${f.name}`, { kind: 'success' });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to parse statement';
      toast('Could not open statement', {
        description: /password/i.test(msg) ? 'Enter the PDF password strictly in RAM and drop again.' : msg,
        kind: 'error',
      });
    }
  };

  const handleExportXlsx = () => {
    exportXlsx(
      [
        {
          name: 'Party Summary',
          rows: parties.map((p) => ({
            Party: p.party,
            Transactions: p.count,
            TotalCredit_INR: p.totalCredit,
            TotalDebit_INR: p.totalDebit,
            Net_INR: p.net,
            Modes: p.modes,
          })),
        },
        {
          name: 'Anomalies & Flags',
          rows: anomalies.map((t) => ({
            Date: t.date,
            Party: t.party,
            Mode: t.mode,
            Debit: t.debit,
            Credit: t.credit,
            Flags: t.flags.join(', '),
            Narration: t.narration,
          })),
        },
        {
          name: 'Clean Ledger',
          rows: txns.map((t) => ({
            Date: t.date,
            Party: t.party,
            Mode: t.mode,
            Debit: t.debit,
            Credit: t.credit,
            Balance: t.balance,
            Flags: t.flags.join(', '),
            Narration: t.narration,
          })),
        },
      ],
      'bank-statement-analysis.xlsx'
    );
    toast('Exported multi-sheet Excel analysis', { kind: 'success' });
  };

  return (
    <ToolShell
      title="Bank Statement PDF → Party-Wise Summary & Duplicate Checker"
      description="Analyze password-protected bank PDFs (HDFC/ICICI/SBI/Axis/Kotak) or CSV/XLSX strictly in browser RAM. Normalizes UPI/NEFT/IMPS party names and flags exact duplicates, near-duplicates, round cash, and anomalies."
      badge="Zero Upload"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        txns.length > 0 && (
          <>
            <ActionButton
              size="sm"
              variant="secondary"
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={() => exportCsv(parties, 'party-summary.csv')}
            >
              CSV
            </ActionButton>
            <ActionButton size="sm" icon={<FileSpreadsheet className="h-3.5 w-3.5" />} onClick={handleExportXlsx}>
              Export XLSX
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
              accept="application/pdf,.csv,.xlsx,.xls"
              onFiles={handleFiles}
              title="Drop Bank Statement PDF, CSV, or Excel file"
              subtitle="Password-protected PDFs decrypt strictly inside browser RAM via pdf.js"
            />
          </div>
          <SectionCard title="PDF Password (RAM Only)" className="lg:col-span-4">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 shrink-0 text-emerald-400" />
              <input
                type="password"
                value={pdfPassword}
                onChange={(e) => setPdfPassword(e.target.value)}
                placeholder="Optional statement password"
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]"
              />
            </div>
            <p className="mt-1.5 text-[10px] text-[var(--text-muted)]">Never stored, never logged, cleared on tab close.</p>
          </SectionCard>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <StatCard label="Total Credits" value={formatInr(totals.cr)} icon={<TrendingUp className="h-4 w-4 text-emerald-400" />} />
          <StatCard label="Total Debits" value={formatInr(totals.dr)} icon={<TrendingDown className="h-4 w-4 text-rose-400" />} />
          <StatCard label="Net Cashflow" value={formatInr(totals.net)} hint={`${parties.length} counterparties`} />
          <StatCard label="Flagged Entries" value={anomalies.length} hint="Duplicates & anomalies" icon={<AlertTriangle className="h-4 w-4 text-amber-400" />} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs
            tabs={[
              { id: 'parties', label: 'Party-Wise Summary', badge: parties.length },
              { id: 'anomalies', label: 'Flagged Anomalies', badge: anomalies.length },
              { id: 'ledger', label: 'Full Clean Ledger', badge: txns.length },
            ]}
            active={tab}
            onChange={setTab}
          />
          {tab === 'ledger' && (
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter party / UPI / mode…"
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
            />
          )}
        </div>

        {tab === 'parties' && (
          <DataTable<PartySummary>
            emptyText="Drop a bank statement or click Load Demo Sample."
            rows={parties}
            columns={[
              { key: 'party', label: 'Normalized Party / Counterparty' },
              { key: 'count', label: 'Txns', align: 'right' },
              { key: 'totalCredit', label: 'Credits (₹)', align: 'right', render: (r) => <span className="text-emerald-400">{r.totalCredit ? formatInr(r.totalCredit) : '—'}</span> },
              { key: 'totalDebit', label: 'Debits (₹)', align: 'right', render: (r) => <span className="text-rose-400">{r.totalDebit ? formatInr(r.totalDebit) : '—'}</span> },
              { key: 'net', label: 'Net (₹)', align: 'right', render: (r) => <span className="font-semibold">{formatInr(r.net)}</span> },
              { key: 'modes', label: 'Modes' },
            ]}
          />
        )}

        {tab === 'anomalies' && (
          <DataTable<BankTxn>
            emptyText="No duplicate or anomalous transactions flagged."
            rows={anomalies}
            columns={[
              { key: 'date', label: 'Date' },
              { key: 'party', label: 'Party' },
              { key: 'mode', label: 'Mode' },
              { key: 'debit', label: 'Debit', align: 'right', render: (r) => (r.debit ? formatInr(r.debit) : '—') },
              { key: 'credit', label: 'Credit', align: 'right', render: (r) => (r.credit ? formatInr(r.credit) : '—') },
              {
                key: 'flags',
                label: 'Flags',
                render: (r) => (
                  <div className="flex flex-wrap gap-1">
                    {r.flags.map((fl) => (
                      <span
                        key={fl}
                        className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          fl.includes('EXACT') ? 'bg-rose-500/20 text-rose-300' : 'bg-amber-500/20 text-amber-300'
                        }`}
                      >
                        {fl}
                      </span>
                    ))}
                  </div>
                ),
              },
              { key: 'narration', label: 'Narration' },
            ]}
          />
        )}

        {tab === 'ledger' && (
          <DataTable<BankTxn>
            emptyText="No transactions loaded."
            rows={filteredTxns}
            columns={[
              { key: 'date', label: 'Date' },
              { key: 'party', label: 'Party' },
              { key: 'mode', label: 'Mode' },
              { key: 'debit', label: 'Debit', align: 'right', render: (r) => (r.debit ? formatInr(r.debit) : '—') },
              { key: 'credit', label: 'Credit', align: 'right', render: (r) => (r.credit ? formatInr(r.credit) : '—') },
              { key: 'balance', label: 'Balance', align: 'right', render: (r) => (r.balance ? formatInr(r.balance) : '—') },
              { key: 'narration', label: 'Narration' },
            ]}
          />
        )}
      </div>
    </ToolShell>
  );
}
