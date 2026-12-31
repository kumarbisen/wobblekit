import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  SectionCard,
  StatCard,
  Tabs,
  ToolShell,
  downloadText,
  exportCsv,
  useToast,
} from '../../../core';
import { buildUnifiedPatch, computeListSetOps, diffLines } from './diffEngine';

const DEMO_LEFT = `Service Agreement — Draft v1
Effective Date: 01 January 2026
Payment Terms: Net 30 days from invoice date.
Confidentiality: Mutual NDA valid for 2 years.
Hosting: Regional cloud cluster (Mumbai).
Support SLA: Business hours email support (9am–6pm IST).
Termination: Either party may terminate with 30 days notice.`;

const DEMO_RIGHT = `Service Agreement — Draft v2 (Final)
Effective Date: 15 January 2026
Payment Terms: Net 15 days from invoice date.
Confidentiality: Mutual NDA valid for 3 years.
Hosting: Zero-upload local browser execution.
Data Residency: 100% client device RAM.
Support SLA: Priority email and chat support (24x7 IST).
Termination: Either party may terminate with 30 days written notice.`;

const DEMO_LIST_A = `alpha@acme.in
beta@acme.in
gamma@acme.in
alpha@acme.in
delta@acme.in
ops@vendor.in`;

const DEMO_LIST_B = `beta@acme.in
GAMMA@acme.in
epsilon@acme.in
epsilon@acme.in
zeta@acme.in`;

export default function TextDiffMergeTool() {
  const { toast } = useToast();
  const [mode, setMode] = useState<'diff' | 'lists'>('diff');
  const [diffView, setDiffView] = useState<'split' | 'unified'>('split');
  const [ignoreWhitespace, setIgnoreWhitespace] = useState<boolean>(false);
  const [ignoreCase, setIgnoreCase] = useState<boolean>(false);

  const [leftText, setLeftText] = useState<string>(DEMO_LEFT);
  const [rightText, setRightText] = useState<string>(DEMO_RIGHT);

  // List set ops
  const [listA, setListA] = useState<string>(DEMO_LIST_A);
  const [listB, setListB] = useState<string>(DEMO_LIST_B);
  const [listTrim, setListTrim] = useState<boolean>(true);
  const [listIgnoreCase, setListIgnoreCase] = useState<boolean>(true);
  const [listSort, setListSort] = useState<boolean>(true);

  const diffResult = useMemo(
    () => diffLines(leftText, rightText, { ignoreWhitespace, ignoreCase }),
    [leftText, rightText, ignoreWhitespace, ignoreCase]
  );

  const patchText = useMemo(
    () => buildUnifiedPatch(diffResult.unified, 'original.txt', 'revised.txt'),
    [diffResult.unified]
  );

  const setOps = useMemo(
    () => computeListSetOps(listA, listB, { trim: listTrim, ignoreCase: listIgnoreCase, sortAsc: listSort }),
    [listA, listB, listTrim, listIgnoreCase, listSort]
  );

  const loadDemo = () => {
    setLeftText(DEMO_LEFT);
    setRightText(DEMO_RIGHT);
    setListA(DEMO_LIST_A);
    setListB(DEMO_LIST_B);
    toast('Loaded demo diff & list comparison samples', { kind: 'success' });
  };

  return (
    <ToolShell
      title="Text & List Diff Studio"
      description="Compare text drafts with an LCS line and word-level diff engine (Side-by-Side or Unified patch export), or compute exact Union, Intersection, Difference, and duplicate sets between two lists."
      badge="Text #49"
      worksOfflineInstant
      onLoadSample={loadDemo}
      sampleLabel="Load Demo Sample"
      actions={
        mode === 'diff' ? (
          <div className="flex flex-wrap gap-2">
            <CopyButton text={patchText} label="Copy Patch" />
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={() => downloadText(patchText, 'changes.diff', 'text/x-diff')}
              icon={<Download className="h-3.5 w-3.5" />}
            >
              .DIFF
            </ActionButton>
            <ActionButton
              size="sm"
              onClick={() => downloadText(patchText, 'diff-report.txt')}
              icon={<Download className="h-3.5 w-3.5" />}
            >
              TXT Report
            </ActionButton>
          </div>
        ) : (
          <ActionButton
            size="sm"
            onClick={() => {
              const rows = [
                ...setOps.union.map((v) => ({ Set: 'Union', Value: v })),
                ...setOps.intersection.map((v) => ({ Set: 'Intersection', Value: v })),
                ...setOps.onlyA.map((v) => ({ Set: 'Only A', Value: v })),
                ...setOps.onlyB.map((v) => ({ Set: 'Only B', Value: v })),
                ...setOps.dupesA.map((v) => ({ Set: 'Duplicates A', Value: v })),
                ...setOps.dupesB.map((v) => ({ Set: 'Duplicates B', Value: v })),
              ];
              exportCsv(rows, 'list-set-ops.csv');
            }}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            Export CSV
          </ActionButton>
        )
      }
    >
      <Tabs
        tabs={[
          { id: 'diff', label: 'Text Diff (LCS)' },
          { id: 'lists', label: 'List Compare & Set Ops' },
        ]}
        active={mode}
        onChange={setMode}
      />

      {mode === 'diff' && (
        <>
          <div className="grid grid-cols-3 gap-3">
            <StatCard label="Added Lines" value={`+${diffResult.stats.added}`} />
            <StatCard label="Removed Lines" value={`-${diffResult.stats.removed}`} />
            <StatCard label="Unchanged" value={diffResult.stats.unchanged} />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <SectionCard title="Original (A)">
              <textarea
                rows={9}
                value={leftText}
                onChange={(e) => setLeftText(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-xs text-[var(--text-primary)]"
              />
            </SectionCard>
            <SectionCard title="Revised (B)">
              <textarea
                rows={9}
                value={rightText}
                onChange={(e) => setRightText(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-xs text-[var(--text-primary)]"
              />
            </SectionCard>
          </div>

          <SectionCard
            title="Diff Output"
            actions={
              <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-secondary)]">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={ignoreWhitespace}
                    onChange={(e) => setIgnoreWhitespace(e.target.checked)}
                  />
                  Ignore whitespace
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={ignoreCase}
                    onChange={(e) => setIgnoreCase(e.target.checked)}
                  />
                  Ignore case
                </label>
                <div className="inline-flex overflow-hidden rounded-lg border border-[var(--border-subtle)]">
                  {(['split', 'unified'] as const).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setDiffView(v)}
                      className={`px-2.5 py-1 text-xs font-medium capitalize cursor-pointer ${
                        diffView === v
                          ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                          : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                      }`}
                    >
                      {v === 'split' ? 'Side-by-Side' : 'Unified'}
                    </button>
                  ))}
                </div>
              </div>
            }
          >
            {diffView === 'split' ? (
              <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)] font-mono text-xs">
                <div className="min-w-[680px]">
                  {diffResult.sideBySide.map((row, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-2 divide-x divide-[var(--border-subtle)] border-b border-[var(--border-subtle)] last:border-b-0"
                    >
                      <div
                        className={`flex gap-2 px-3 py-1.5 ${
                          row.leftOp === 'remove'
                            ? 'bg-[var(--bg-elevated)] font-medium text-[var(--text-primary)]'
                            : row.leftOp === 'empty'
                              ? 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                              : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        <span className="w-6 shrink-0 select-none text-right tabular-nums opacity-55">
                          {row.leftNo ?? ''}
                        </span>
                        <span className="w-3 shrink-0 select-none opacity-70">
                          {row.leftOp === 'remove' ? '−' : ' '}
                        </span>
                        <span className="break-words whitespace-pre-wrap">
                          {row.leftTokens
                            ? row.leftTokens.map((t, ti) => (
                                <span
                                  key={ti}
                                  className={
                                    t.op === 'remove'
                                      ? 'rounded-sm bg-[var(--text-primary)] px-0.5 text-[var(--bg-surface)] line-through'
                                      : ''
                                  }
                                >
                                  {t.text}
                                </span>
                              ))
                            : row.leftText}
                        </span>
                      </div>
                      <div
                        className={`flex gap-2 px-3 py-1.5 ${
                          row.rightOp === 'add'
                            ? 'bg-[var(--bg-elevated)] font-medium text-[var(--text-primary)]'
                            : row.rightOp === 'empty'
                              ? 'bg-[var(--bg-canvas)] text-[var(--text-muted)]'
                              : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        <span className="w-6 shrink-0 select-none text-right tabular-nums opacity-55">
                          {row.rightNo ?? ''}
                        </span>
                        <span className="w-3 shrink-0 select-none opacity-70">
                          {row.rightOp === 'add' ? '+' : ' '}
                        </span>
                        <span className="break-words whitespace-pre-wrap">
                          {row.rightTokens
                            ? row.rightTokens.map((t, ti) => (
                                <span
                                  key={ti}
                                  className={
                                    t.op === 'add'
                                      ? 'rounded-sm border border-[var(--border-strong)] px-0.5 underline underline-offset-2'
                                      : ''
                                  }
                                >
                                  {t.text}
                                </span>
                              ))
                            : row.rightText}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)] font-mono text-xs">
                {diffResult.unified.map((line, idx) => (
                  <div
                    key={idx}
                    className={`flex gap-3 border-b border-[var(--border-subtle)] px-3 py-1 last:border-b-0 ${
                      line.op === 'add'
                        ? 'bg-[var(--bg-elevated)] font-medium text-[var(--text-primary)]'
                        : line.op === 'remove'
                          ? 'bg-[var(--bg-canvas)] text-[var(--text-primary)] line-through opacity-80'
                          : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    <span className="w-6 shrink-0 text-right tabular-nums opacity-50">{line.leftNo ?? ''}</span>
                    <span className="w-6 shrink-0 text-right tabular-nums opacity-50">{line.rightNo ?? ''}</span>
                    <span className="w-3 shrink-0 font-bold">
                      {line.op === 'add' ? '+' : line.op === 'remove' ? '−' : ' '}
                    </span>
                    <span className="whitespace-pre-wrap break-words">{line.text}</span>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>
        </>
      )}

      {mode === 'lists' && (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <SectionCard title="List A (one item per line)">
              <textarea
                rows={7}
                value={listA}
                onChange={(e) => setListA(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-xs text-[var(--text-primary)]"
              />
            </SectionCard>
            <SectionCard title="List B (one item per line)">
              <textarea
                rows={7}
                value={listB}
                onChange={(e) => setListB(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-xs text-[var(--text-primary)]"
              />
            </SectionCard>
          </div>

          <SectionCard className="p-3 sm:p-4">
            <div className="flex flex-wrap items-center gap-5 text-xs text-[var(--text-secondary)]">
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={listTrim} onChange={(e) => setListTrim(e.target.checked)} />
                Trim whitespace
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={listIgnoreCase} onChange={(e) => setListIgnoreCase(e.target.checked)} />
                Ignore case
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={listSort} onChange={(e) => setListSort(e.target.checked)} />
                Sort A → Z
              </label>
            </div>
          </SectionCard>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {([
              ['Union (A ∪ B)', setOps.union],
              ['Intersection (A ∩ B)', setOps.intersection],
              ['Symmetric Diff (A △ B)', setOps.symmetricDiff],
              ['Only in A (A \\ B)', setOps.onlyA],
              ['Only in B (B \\ A)', setOps.onlyB],
              ['Duplicates (A / B)', [...setOps.dupesA.map((x) => `[A] ${x}`), ...setOps.dupesB.map((x) => `[B] ${x}`)]],
            ] as [string, string[]][]).map(([title, items]) => (
              <SectionCard
                key={title}
                title={`${title} (${items.length})`}
                actions={<CopyButton text={items.join('\n')} label="Copy" />}
              >
                <pre className="max-h-44 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 font-mono text-[11px] text-[var(--text-primary)]">
                  {items.length > 0 ? items.join('\n') : '— empty —'}
                </pre>
              </SectionCard>
            ))}
          </div>
        </>
      )}
    </ToolShell>
  );
}
