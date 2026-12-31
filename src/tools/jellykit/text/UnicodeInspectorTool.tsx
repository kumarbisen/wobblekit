import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  DataTable,
  SectionCard,
  StatCard,
  Tabs,
  ToolShell,
  downloadText,
  exportCsv,
  useToast,
} from '../../../core';
import {
  brailleToText,
  extractAcronyms,
  formatCitations,
  inspectUnicodeString,
  stripSuspiciousUnicode,
  textToBraille,
  toSmartQuotes,
  toStraightQuotes,
  unwrapParagraphs,
  wrapToColumn,
  type CitationInput,
} from './unicodeUtils';

type LabTab = 'inspect' | 'reflow' | 'braille' | 'citation';

// Contains deliberate ZWSP (\u200B), NBSP (\u00A0), BiDi RLO (\u202E), and Cyrillic 'а' (\u0430)
const DEMO_INSPECT = `Hello\u200Bworld!\u00A0Check this \u0430ccount and API/SDK docs -- "wobblekit"...`;

const DEMO_REFLOW = `Modern web browsers can execute complete document pipelines, cryptography, and Unicode analysis locally in RAM. When you paste PDF text into an editor, hard line breaks often split single sentences across multiple lines.

"Smart quotes" and em-dashes---like this one---improve readability, while acronyms such as API, PDF, HTML, CSS, UTF, and JSON can be indexed automatically...`;

const DEFAULT_CITATION: CitationInput = {
  type: 'article',
  authors: 'Rao, Ananya; Mehta, Vikram',
  title: 'Zero-Upload Document Processing in Modern Web Browsers',
  container: 'Journal of Local-First Computing',
  year: '2026',
  volume: '4',
  issue: '2',
  pages: '112–128',
  publisher: 'Open Press',
  url: 'https://wobblekit.app',
  doi: '10.1234/jlfc.2026.0402',
  accessDate: '31 Dec 2026',
};

export default function UnicodeInspectorTool() {
  const { toast } = useToast();
  const [tab, setTab] = useState<LabTab>('inspect');

  // Tab 1: Inspector
  const [input, setInput] = useState<string>(DEMO_INSPECT);

  // Tab 2: Reflow & Smart Quotes
  const [reflowText, setReflowText] = useState<string>(DEMO_REFLOW);
  const [wrapCol, setWrapCol] = useState<number>(64);

  // Tab 3: Braille
  const [plainForBraille, setPlainForBraille] = useState<string>('Hello World 2026!');
  const [brailleInput, setBrailleInput] = useState<string>(() => textToBraille('Hello World 2026!'));

  // Tab 4: Citations
  const [citation, setCitation] = useState<CitationInput>(DEFAULT_CITATION);

  const inspection = useMemo(() => inspectUnicodeString(input, 400), [input]);
  const acronyms = useMemo(() => extractAcronyms(reflowText), [reflowText]);
  const citations = useMemo(() => formatCitations(citation), [citation]);

  const handleLoadDemo = () => {
    setInput(DEMO_INSPECT);
    setReflowText(DEMO_REFLOW);
    setPlainForBraille('Hello World 2026!');
    setBrailleInput(textToBraille('Hello World 2026!'));
    setCitation(DEFAULT_CITATION);
    toast('Loaded demo Unicode, Braille & citation samples', { kind: 'success' });
  };

  const handleStrip = () => {
    const res = stripSuspiciousUnicode(input);
    setInput(res.cleaned);
    toast(`Removed ${res.removed} hidden chars & normalized ${res.normalized} lookalikes`, {
      kind: 'success',
    });
  };

  return (
    <ToolShell
      title="Unicode Inspector, Braille & Citation Lab"
      description="Inspect exact Unicode codepoints & UTF-8 bytes, detect/strip zero-width, BiDi, and homoglyph characters, reflow prose with smart quotes, transcribe English Grade-1 Braille, and generate APA/MLA/Chicago/BibTeX citations."
      badge="Text #50"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
    >
      <Tabs
        tabs={[
          {
            id: 'inspect',
            label: 'Unicode Inspector',
            badge: inspection.suspiciousCount > 0 ? inspection.suspiciousCount : undefined,
          },
          { id: 'reflow', label: 'Reflow & Quotes' },
          { id: 'braille', label: 'Braille (Grade 1)' },
          { id: 'citation', label: 'Citation Builder' },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === 'inspect' && (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Codepoints" value={Array.from(input).length} />
            <StatCard label="UTF-8 Bytes" value={inspection.utf8BytesTotal} />
            <StatCard label="Flagged Chars" value={inspection.suspiciousCount} hint="Invisible / BiDi / Homoglyph" />
            <StatCard label="Showing" value={inspection.items.length} hint={inspection.truncated ? 'Capped at 400' : 'All chars'} />
          </div>

          <SectionCard
            title="Input Text"
            actions={
              <div className="flex flex-wrap gap-2">
                <ActionButton size="sm" onClick={handleStrip} disabled={inspection.suspiciousCount === 0}>
                  Strip Hidden & Normalize
                </ActionButton>
                <CopyButton text={input} label="Copy Clean" />
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    exportCsv(
                      inspection.items.map((x) => ({
                        Index: x.index,
                        Display: x.display,
                        Codepoint: x.codePointHex,
                        UTF8: x.utf8Hex,
                        Entity: x.htmlEntity,
                        Category: x.category,
                        Flag: x.flag,
                        Note: x.note ?? '',
                      })),
                      'unicode-inspection.csv'
                    )
                  }
                  icon={<Download className="h-3.5 w-3.5" />}
                >
                  CSV
                </ActionButton>
              </div>
            }
          >
            <textarea
              rows={3}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-sm text-[var(--text-primary)]"
            />
            <div className="mt-3 flex flex-wrap gap-1.5">
              {inspection.items.map((item) => (
                <span
                  key={item.index}
                  title={`${item.codePointHex} • ${item.category}${item.note ? ` • ${item.note}` : ''}`}
                  className={`inline-flex min-w-[26px] items-center justify-center rounded border px-1.5 py-0.5 font-mono text-xs ${
                    item.flag !== 'normal'
                      ? 'border-[var(--border-strong)] bg-[var(--text-primary)] font-semibold text-[var(--bg-surface)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                  }`}
                >
                  {item.display}
                </span>
              ))}
            </div>
          </SectionCard>

          <SectionCard title="Codepoint Table">
            <DataTable
              columns={[
                { key: 'index', label: '#', align: 'right' },
                { key: 'display', label: 'Glyph' },
                { key: 'codePointHex', label: 'Codepoint' },
                { key: 'utf8Hex', label: 'UTF-8 Bytes' },
                { key: 'htmlEntity', label: 'HTML Entity' },
                { key: 'category', label: 'Category' },
                {
                  key: 'flag',
                  label: 'Status',
                  render: (row) =>
                    row.flag === 'normal' ? (
                      <span className="text-[var(--text-muted)]">normal</span>
                    ) : (
                      <span className="rounded bg-[var(--text-primary)] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[var(--bg-surface)]">
                        {String(row.flag)}
                      </span>
                    ),
                },
                { key: 'note', label: 'Note' },
              ]}
              rows={inspection.items as unknown as Record<string, unknown>[]}
            />
          </SectionCard>
        </>
      )}

      {tab === 'reflow' && (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <SectionCard
              title="Text Reflow & Typography"
              actions={
                <div className="flex flex-wrap gap-2">
                  <CopyButton text={reflowText} label="Copy" />
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    onClick={() => downloadText(reflowText, 'reflowed.txt')}
                    icon={<Download className="h-3.5 w-3.5" />}
                  >
                    TXT
                  </ActionButton>
                </div>
              }
            >
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                  Width:
                  <input
                    type="number"
                    min={20}
                    max={140}
                    value={wrapCol}
                    onChange={(e) => setWrapCol(Number(e.target.value))}
                    className="w-16 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs text-[var(--text-primary)]"
                  />
                </label>
                <ActionButton variant="secondary" size="sm" onClick={() => setReflowText(wrapToColumn(reflowText, wrapCol))}>
                  Wrap Lines
                </ActionButton>
                <ActionButton variant="secondary" size="sm" onClick={() => setReflowText(unwrapParagraphs(reflowText))}>
                  Unwrap Paragraphs
                </ActionButton>
                <ActionButton variant="secondary" size="sm" onClick={() => setReflowText(toSmartQuotes(reflowText))}>
                  Smart Quotes
                </ActionButton>
                <ActionButton variant="secondary" size="sm" onClick={() => setReflowText(toStraightQuotes(reflowText))}>
                  Straight Quotes
                </ActionButton>
              </div>
              <textarea
                rows={12}
                value={reflowText}
                onChange={(e) => setReflowText(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)]"
              />
            </SectionCard>
          </div>
          <div className="lg:col-span-4">
            <SectionCard title={`Acronyms & Glossary (${acronyms.length})`}>
              {acronyms.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">No uppercase acronyms detected.</p>
              ) : (
                <div className="space-y-1.5">
                  {acronyms.map((a) => (
                    <div
                      key={a.term}
                      className="flex items-center justify-between rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs"
                    >
                      <span className="font-mono font-semibold text-[var(--text-primary)]">{a.term}</span>
                      <span className="tabular-nums text-[var(--text-muted)]">×{a.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </SectionCard>
          </div>
        </div>
      )}

      {tab === 'braille' && (
        <div className="grid gap-4 md:grid-cols-2">
          <SectionCard
            title="Plain English (Grade 1)"
            actions={
              <div className="flex gap-2">
                <CopyButton text={plainForBraille} label="Copy" />
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => downloadText(plainForBraille, 'braille-decoded.txt')}
                >
                  TXT
                </ActionButton>
              </div>
            }
          >
            <textarea
              rows={8}
              value={plainForBraille}
              onChange={(e) => {
                setPlainForBraille(e.target.value);
                setBrailleInput(textToBraille(e.target.value));
              }}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-sm text-[var(--text-primary)]"
            />
          </SectionCard>
          <SectionCard
            title="Unicode Braille (⠀–⣿)"
            subtitle="Edit either side to transcribe bidirectionally."
            actions={
              <div className="flex gap-2">
                <CopyButton text={brailleInput} label="Copy" />
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => downloadText(brailleInput, 'braille-unicode.txt')}
                >
                  TXT
                </ActionButton>
              </div>
            }
          >
            <textarea
              rows={8}
              value={brailleInput}
              onChange={(e) => {
                setBrailleInput(e.target.value);
                setPlainForBraille(brailleToText(e.target.value));
              }}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-xl leading-relaxed tracking-wider text-[var(--text-primary)]"
            />
          </SectionCard>
        </div>
      )}

      {tab === 'citation' && (
        <div className="grid gap-4 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <SectionCard title="Source Metadata">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs sm:col-span-2">
                  <span className="font-medium text-[var(--text-secondary)]">Source Type</span>
                  <select
                    value={citation.type}
                    onChange={(e) =>
                      setCitation((prev) => ({ ...prev, type: e.target.value as CitationInput['type'] }))
                    }
                    className="mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="article">Journal Article</option>
                    <option value="book">Book</option>
                    <option value="website">Website</option>
                    <option value="video">Video</option>
                  </select>
                </label>
                {([
                  ['authors', 'Authors (separate with ;)', true],
                  ['title', 'Title', true],
                  ['container', 'Journal / Site / Book', false],
                  ['year', 'Year', false],
                  ['volume', 'Volume', false],
                  ['issue', 'Issue', false],
                  ['pages', 'Pages', false],
                  ['publisher', 'Publisher', false],
                  ['doi', 'DOI', false],
                  ['url', 'URL', false],
                  ['accessDate', 'Access Date', false],
                ] as const).map(([field, label, full]) => (
                  <label key={field} className={`text-xs ${full ? 'sm:col-span-2' : ''}`}>
                    <span className="font-medium text-[var(--text-secondary)]">{label}</span>
                    <input
                      type="text"
                      value={citation[field]}
                      onChange={(e) => setCitation((prev) => ({ ...prev, [field]: e.target.value }))}
                      className="mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                    />
                  </label>
                ))}
              </div>
            </SectionCard>
          </div>
          <div className="space-y-3 lg:col-span-6">
            {([
              ['APA 7', citations.apa],
              ['MLA 9', citations.mla],
              ['Chicago', citations.chicago],
              ['BibTeX', citations.bibtex],
            ] as const).map(([style, value]) => (
              <SectionCard
                key={style}
                title={style}
                actions={
                  <div className="flex gap-2">
                    <CopyButton text={value} label="Copy" />
                    {style === 'BibTeX' && (
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        onClick={() => downloadText(value, 'reference.bib', 'application/x-bibtex')}
                        icon={<Download className="h-3.5 w-3.5" />}
                      >
                        .BIB
                      </ActionButton>
                    )}
                  </div>
                }
              >
                <pre className="whitespace-pre-wrap break-words rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-primary)]">
                  {value}
                </pre>
              </SectionCard>
            ))}
          </div>
        </div>
      )}
    </ToolShell>
  );
}
