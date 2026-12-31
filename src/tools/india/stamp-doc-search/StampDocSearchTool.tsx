import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  GitCompare,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  ActionButton,
  computeLocalTextEmbedding,
  cosineSimilarity,
  DisposableRegistry,
  downloadText,
  DropZone,
  exportCsv,
  fileToImageData,
  ProgressBar,
  readPdfPages,
  SectionCard,
  StatCard,
  Tabs,
  ToolShell,
  useToast,
} from '../../../core';
import { runTesseractOcr } from '../shared/ocr';

const DEMO_DOC_A = `LEAVE AND LICENSE AGREEMENT (DRAFT 1)
Date: 10/12/2026
Stamp Paper No: IN-KA44821930218492Y
Survey No: 142/3B, Indiranagar Stage 2, Bengaluru 560038

1. PARTIES
Licensor: Rajesh Kumar Gupta (S/o Mohan Lal Gupta)
Licensee: Priya Nair (D/o Suresh Nair)

2. TERM & RENT
Monthly License Fee: ₹ 38,000/- payable by the 5th of every calendar month.
Security Deposit: ₹ 2,00,000/- (interest-free refundable deposit).
Lock-in Period: 6 months from 01/01/2027.

3. BOUNDARIES
North: 40 Feet Main Road
South: Site No. 142/4 (Private Property)
East: Municipal Park
West: 20 Feet Cross Road

4. MAINTENANCE & NOTICE
Notice Period: 2 months written notice by either party.
Annual Escalation: 5% after completion of 11 months.
Late Payment Interest: 12% per annum after 10 days grace period.`;

const DEMO_DOC_B = `LEAVE AND LICENSE AGREEMENT (REVISED DRAFT 2)
Date: 18/12/2026
Stamp Paper No: IN-KA44821930218492Y
Survey No: 142/3B, Indiranagar Stage 2, Bengaluru 560038

1. PARTIES
Licensor: Rajesh Kumar Gupta (S/o Mohan Lal Gupta)
Licensee: Priya Nair (D/o Suresh Nair)

2. TERM & RENT
Monthly License Fee: ₹ 42,000/- payable by the 5th of every calendar month.
Security Deposit: ₹ 2,50,000/- (interest-free refundable deposit).
Lock-in Period: 11 months from 01/01/2027.

3. BOUNDARIES
North: 40 Feet Main Road
South: Site No. 142/4 (Private Property)
East: Site No. 142/2 (Commercial Building)
West: 20 Feet Cross Road

4. MAINTENANCE & NOTICE
Notice Period: 3 months written notice by either party.
Annual Escalation: 8% after completion of 11 months.
Late Payment Interest: 18% per annum after 5 days grace period.

5. PAINTING & DEDUCTION
One month rent shall be deducted towards deep cleaning and repainting at exit.`;

interface DiffLine {
  kind: 'same' | 'added' | 'removed' | 'modified';
  leftLineNo: number | null;
  rightLineNo: number | null;
  left: string;
  right: string;
  critical?: boolean;
}

const CRITICAL_RX = /(₹|rs\.?|inr|\d+%|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|survey\s*no|site\s*no|north:|south:|east:|west:|deposit|notice|lock-in|stamp|licensor|licensee)/i;

/**
 * Simple LCS line diff turning adjacent remove+add pairs into "modified" clauses.
 */
function computeLineDiff(aText: string, bText: string): DiffLine[] {
  const a = aText.split(/\r?\n/);
  const b = bText.split(/\r?\n/);
  const n = a.length;
  const m = b.length;

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? 1 + dp[i + 1][j + 1] : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const raw: { op: 'same' | 'rem' | 'add'; line: string; idx: number }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      raw.push({ op: 'same', line: a[i], idx: i + 1 });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      raw.push({ op: 'rem', line: a[i], idx: i + 1 });
      i++;
    } else {
      raw.push({ op: 'add', line: b[j], idx: j + 1 });
      j++;
    }
  }
  while (i < n) raw.push({ op: 'rem', line: a[i], idx: i++ + 1 });
  while (j < m) raw.push({ op: 'add', line: b[j], idx: j++ + 1 });

  const out: DiffLine[] = [];
  let k = 0;
  let rightCounter = 1;
  while (k < raw.length) {
    const cur = raw[k];
    if (cur.op === 'same') {
      out.push({ kind: 'same', leftLineNo: cur.idx, rightLineNo: rightCounter++, left: cur.line, right: cur.line });
      k++;
    } else if (cur.op === 'rem' && raw[k + 1]?.op === 'add') {
      const next = raw[k + 1];
      out.push({
        kind: 'modified',
        leftLineNo: cur.idx,
        rightLineNo: next.idx,
        left: cur.line,
        right: next.line,
        critical: CRITICAL_RX.test(cur.line) || CRITICAL_RX.test(next.line),
      });
      rightCounter = next.idx + 1;
      k += 2;
    } else if (cur.op === 'rem') {
      out.push({
        kind: 'removed',
        leftLineNo: cur.idx,
        rightLineNo: null,
        left: cur.line,
        right: '',
        critical: CRITICAL_RX.test(cur.line),
      });
      k++;
    } else {
      out.push({
        kind: 'added',
        leftLineNo: null,
        rightLineNo: cur.idx,
        left: '',
        right: cur.line,
        critical: CRITICAL_RX.test(cur.line),
      });
      rightCounter = cur.idx + 1;
      k++;
    }
  }
  return out;
}

function highlightKeyword(text: string, query: string) {
  if (!query.trim()) return text;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return parts.map((part, idx) =>
    part.toLowerCase() === query.toLowerCase() ? (
      <mark key={idx} className="rounded bg-amber-400/40 px-0.5 text-amber-100">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export default function StampDocSearchTool() {
  const { toast } = useToast();
  const registryRef = useRef(new DisposableRegistry());

  const [docA, setDocA] = useState('');
  const [docB, setDocB] = useState('');
  const [tab, setTab] = useState<'compare' | 'search'>('compare');
  const [searchQuery, setSearchQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState('');

  useEffect(() => {
    const reg = registryRef.current;
    return () => reg.disposeAll();
  }, []);

  const diffRows = useMemo(() => (docA || docB ? computeLineDiff(docA, docB) : []), [docA, docB]);
  const counts = useMemo(
    () => ({
      added: diffRows.filter((r) => r.kind === 'added').length,
      removed: diffRows.filter((r) => r.kind === 'removed').length,
      modified: diffRows.filter((r) => r.kind === 'modified').length,
      critical: diffRows.filter((r) => r.critical).length,
    }),
    [diffRows]
  );

  // Local semantic search across clauses of both documents
  const searchResults = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return [];
    const qVec = computeLocalTextEmbedding(q, 384);
    const clauses: { source: 'Doc A' | 'Doc B'; lineNo: number; text: string }[] = [];
    docA.split(/\r?\n/).forEach((line, i) => {
      if (line.trim().length > 4) clauses.push({ source: 'Doc A', lineNo: i + 1, text: line.trim() });
    });
    docB.split(/\r?\n/).forEach((line, i) => {
      if (line.trim().length > 4) clauses.push({ source: 'Doc B', lineNo: i + 1, text: line.trim() });
    });

    return clauses
      .map((c) => {
        const sim = cosineSimilarity(qVec, computeLocalTextEmbedding(c.text, 384));
        const kwBoost = c.text.toLowerCase().includes(q.toLowerCase()) ? 0.5 : 0;
        return { ...c, score: Math.round((sim + kwBoost) * 100) / 100 };
      })
      .filter((c) => c.score > 0.14)
      .sort((a, b) => b.score - a.score)
      .slice(0, 18);
  }, [docA, docB, searchQuery]);

  const handleLoadDemo = () => {
    setDocA(DEMO_DOC_A);
    setDocB(DEMO_DOC_B);
    setSearchQuery('deposit');
    toast('Loaded 2 realistic property agreement drafts for comparison', { kind: 'success' });
  };

  const ingestFile = async (file: File, target: 'A' | 'B') => {
    setBusy(true);
    setProgress(8);
    setStatus(`Extracting ${file.name}…`);
    try {
      let extracted = '';
      if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
        const res = await readPdfPages(file, { maxPages: 8, renderScale: 1.6, renderCanvas: true });
        const text = res.pages.map((p) => p.text).join('\n\n').trim();
        if (text.length > 30) {
          extracted = text;
        } else if (res.pages[0]?.canvas) {
          const ocr = await runTesseractOcr(res.pages[0].canvas, {
            lang: 'eng',
            onProgress: (p, s) => {
              setProgress(p);
              setStatus(s);
            },
          });
          extracted = ocr.text;
          if (ocr.warning) toast('OCR offline fallback', { description: ocr.warning, kind: 'warning' });
        }
      } else if (file.type.startsWith('text/')) {
        extracted = await file.text();
      } else {
        const { canvas } = await fileToImageData(file, 1600);
        const ocr = await runTesseractOcr(canvas, {
          lang: 'eng',
          onProgress: (p, s) => {
            setProgress(p);
            setStatus(s);
          },
        });
        extracted = ocr.text;
        if (ocr.warning) toast('OCR offline fallback', { description: ocr.warning, kind: 'warning' });
      }
      if (extracted) {
        if (target === 'A') setDocA(extracted);
        else setDocB(extracted);
        toast(`Loaded Document ${target}`, { kind: 'success' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExportTxt = () => {
    const lines = diffRows
      .filter((r) => r.kind !== 'same')
      .map((r) => `[${r.kind.toUpperCase()}${r.critical ? ' !CRITICAL' : ''}] L${r.leftLineNo ?? '-'}→R${r.rightLineNo ?? '-'}\n  A: ${r.left}\n  B: ${r.right}`);
    downloadText(`Stamp Paper / Agreement Diff Report\n${'='.repeat(44)}\n\n${lines.join('\n\n')}`, 'agreement-diff-report.txt');
    toast('Exported TXT diff report', { kind: 'success' });
  };

  const handleExportCsv = () => {
    exportCsv(
      diffRows.map((r) => ({
        Status: r.kind.toUpperCase(),
        Critical: r.critical ? 'YES' : 'NO',
        DocA_Line: r.leftLineNo ?? '',
        DocA_Text: r.left,
        DocB_Line: r.rightLineNo ?? '',
        DocB_Text: r.right,
      })),
      'agreement-diff-report.csv'
    );
    toast('Exported CSV diff report', { kind: 'success' });
  };

  const handleExportJson = () => {
    downloadText(
      JSON.stringify({ generatedAt: new Date().toISOString(), summary: counts, changes: diffRows.filter((r) => r.kind !== 'same') }, null, 2),
      'agreement-diff-report.json',
      'application/json'
    );
    toast('Exported JSON diff report', { kind: 'success' });
  };

  const handleExportSearchable = () => {
    downloadText(
      `=== DOCUMENT A ===\n${docA}\n\n=== DOCUMENT B ===\n${docB}`,
      'searchable-agreement-text.txt'
    );
    toast('Exported searchable combined text', { kind: 'success' });
  };

  return (
    <ToolShell
      title='Scanned Stamp Paper / Property Doc "Search & Compare"'
      description="Compare two versions of agreements, sale deeds, or stamp paper scans offline. Instant keyword + local vector similarity search across clauses and side-by-side LCS diff highlighting critical amounts, dates, survey numbers, and boundaries."
      badge="Legal Diff"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        diffRows.length > 0 && (
          <>
            <ActionButton size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={handleExportSearchable}>
              Searchable TXT
            </ActionButton>
            <ActionButton size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={handleExportCsv}>
              CSV
            </ActionButton>
            <ActionButton size="sm" variant="secondary" icon={<Download className="h-3.5 w-3.5" />} onClick={handleExportJson}>
              JSON
            </ActionButton>
            <ActionButton size="sm" icon={<Download className="h-3.5 w-3.5" />} onClick={handleExportTxt}>
              Diff Report
            </ActionButton>
          </>
        )
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 lg:grid-cols-2">
          <SectionCard title="Document A (Original / Draft 1)">
            <DropZone compact accept="application/pdf,image/*,text/*" onFiles={(f) => f[0] && ingestFile(f[0], 'A')} title="Drop PDF, scan, or TXT" subtitle="Local PDF.js / Tesseract OCR" className="mb-2" />
            <textarea
              value={docA}
              onChange={(e) => setDocA(e.target.value)}
              rows={7}
              placeholder="Paste Document A clauses here..."
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2.5 font-mono text-xs text-[var(--text-primary)]"
            />
          </SectionCard>
          <SectionCard title="Document B (Revised / Draft 2)">
            <DropZone compact accept="application/pdf,image/*,text/*" onFiles={(f) => f[0] && ingestFile(f[0], 'B')} title="Drop PDF, scan, or TXT" subtitle="Local PDF.js / Tesseract OCR" className="mb-2" />
            <textarea
              value={docB}
              onChange={(e) => setDocB(e.target.value)}
              rows={7}
              placeholder="Paste Document B clauses here..."
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-2.5 font-mono text-xs text-[var(--text-primary)]"
            />
          </SectionCard>
        </div>

        {busy && <ProgressBar value={progress} label={status} />}

        <div className="grid gap-3 sm:grid-cols-4">
          <StatCard label="Modified Clauses" value={counts.modified} icon={<GitCompare className="h-4 w-4 text-amber-400" />} />
          <StatCard label="Added Lines" value={counts.added} hint="Green highlight" />
          <StatCard label="Removed Lines" value={counts.removed} hint="Red highlight" />
          <StatCard label="Critical Changes" value={counts.critical} hint="Amounts, dates, boundaries" icon={<Sparkles className="h-4 w-4 text-rose-400" />} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <Tabs
            tabs={[
              { id: 'compare', label: 'Side-by-Side Diff', badge: counts.modified + counts.added + counts.removed },
              { id: 'search', label: 'Keyword & Semantic Search', badge: searchResults.length },
            ]}
            active={tab}
            onChange={setTab}
          />
          <div className="flex items-center gap-2">
            <Search className="h-4 w-4 text-[var(--text-muted)]" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search deposit, boundary, survey no…"
              className="w-64 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
            />
          </div>
        </div>

        {tab === 'compare' ? (
          <SectionCard title="Side-by-Side Clause Diff">
            {diffRows.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Upload or paste two documents, or click Load Demo Sample.</p>
            ) : (
              <div className="max-h-[480px] overflow-auto rounded-lg border border-[var(--border-subtle)] font-mono text-xs studio-scrollbar">
                <div className="grid grid-cols-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 font-sans text-xs font-semibold text-[var(--text-secondary)]">
                  <span>Document A (Original)</span>
                  <span>Document B (Revised)</span>
                </div>
                {diffRows.map((row, idx) => {
                  const bgLeft =
                    row.kind === 'removed'
                      ? 'bg-rose-500/15 text-rose-200'
                      : row.kind === 'modified'
                        ? 'bg-amber-500/15 text-amber-100'
                        : 'text-[var(--text-secondary)]';
                  const bgRight =
                    row.kind === 'added'
                      ? 'bg-emerald-500/15 text-emerald-200'
                      : row.kind === 'modified'
                        ? 'bg-emerald-500/10 text-emerald-100'
                        : 'text-[var(--text-secondary)]';
                  return (
                    <div key={idx} className="grid grid-cols-2 border-b border-[var(--border-subtle)]/60">
                      <div className={`px-3 py-1.5 whitespace-pre-wrap break-words ${bgLeft}`}>
                        <span className="mr-2 inline-block w-6 select-none text-[10px] opacity-50">{row.leftLineNo ?? ''}</span>
                        {row.critical && row.kind !== 'same' && (
                          <span className="mr-1 rounded bg-rose-500/30 px-1 text-[9px] font-bold text-rose-200">!</span>
                        )}
                        {highlightKeyword(row.left, searchQuery)}
                      </div>
                      <div className={`border-l border-[var(--border-subtle)] px-3 py-1.5 whitespace-pre-wrap break-words ${bgRight}`}>
                        <span className="mr-2 inline-block w-6 select-none text-[10px] opacity-50">{row.rightLineNo ?? ''}</span>
                        {highlightKeyword(row.right, searchQuery)}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </SectionCard>
        ) : (
          <SectionCard title="Instant Keyword + Local Vector Similarity Matches">
            {searchResults.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Type a keyword or concept above (e.g. &ldquo;deposit&rdquo;, &ldquo;lock-in&rdquo;, &ldquo;east boundary&rdquo;).</p>
            ) : (
              <div className="space-y-2">
                {searchResults.map((res, i) => (
                  <div key={i} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-xs">
                    <div className="mb-1 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                      <span>
                        <strong className="text-indigo-300">{res.source}</strong> • Line {res.lineNo}
                      </span>
                      <span>Similarity: {Math.round(res.score * 100)}%</span>
                    </div>
                    <div className="text-[var(--text-primary)]">{highlightKeyword(res.text, searchQuery)}</div>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        )}
      </div>
    </ToolShell>
  );
}
