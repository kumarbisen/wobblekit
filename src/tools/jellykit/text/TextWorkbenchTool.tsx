import { useMemo, useState } from 'react';
import { Download, RotateCcw, Search, Type } from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  DataTable,
  DropZone,
  SectionCard,
  StatCard,
  Tabs,
  ToolShell,
  downloadText,
  exportCsv,
  useToast,
} from '../../../core';

type WorkbenchTab = 'keywords' | 'cases' | 'clean' | 'replace';

const STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'else', 'when', 'at', 'by', 'for', 'with',
  'about', 'against', 'between', 'into', 'through', 'during', 'before', 'after', 'above', 'below',
  'to', 'from', 'up', 'down', 'in', 'out', 'on', 'off', 'over', 'under', 'again', 'further',
  'once', 'of', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do',
  'does', 'did', 'it', 'its', 'this', 'that', 'these', 'those', 'as', 'so', 'not', 'no', 'can',
  'will', 'just', 'your', 'our', 'their', 'we', 'you', 'they', 'he', 'she',
]);

const DEMO_TEXT = `Local-first software keeps your documents private inside browser memory.
Local-first software keeps your documents private inside browser memory.

Modern browsers execute fast text analysis, regex replacement, and readability scoring   with zero server uploads.
Good writing is clear, concise, and direct. Short sentences raise readability! Longer convoluted sentences with multi-syllable terminology lower readability scores.

  Item A: quarterly review draft  
  Item B: launch checklist  
  item b: launch checklist  

Design systems benefit from consistent naming: camelCase for variables, PascalCase for components, snake_case for databases, and kebab-case for URLs.`;

function countSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!clean) return 0;
  if (clean.length <= 3) return 1;
  const trimmed = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

function splitWordsForCase(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-./]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function toTitleCase(text: string): string {
  return text.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

function toSentenceCase(text: string): string {
  return text
    .toLowerCase()
    .replace(/(^\s*[a-z]|[.!?]\s+[a-z]|\n\s*[a-z])/g, (m) => m.toUpperCase());
}

function readingBand(score: number): string {
  if (score >= 90) return 'Very Easy (5th grade)';
  if (score >= 80) return 'Easy (6th grade)';
  if (score >= 70) return 'Fairly Easy (7th grade)';
  if (score >= 60) return 'Standard (8–9th grade)';
  if (score >= 50) return 'Fairly Difficult';
  if (score >= 30) return 'Difficult (College)';
  return 'Very Difficult (Pro)';
}

export default function TextWorkbenchTool() {
  const { toast } = useToast();
  const [text, setText] = useState<string>(DEMO_TEXT);
  const [history, setHistory] = useState<string[]>([]);
  const [tab, setTab] = useState<WorkbenchTab>('keywords');
  const [hideStopWords, setHideStopWords] = useState<boolean>(true);
  const [prefix, setPrefix] = useState<string>('• ');
  const [suffix, setSuffix] = useState<string>('');

  // Find & Replace
  const [findQuery, setFindQuery] = useState<string>('Local-first');
  const [replaceWith, setReplaceWith] = useState<string>('Privacy-first');
  const [useRegex, setUseRegex] = useState<boolean>(false);
  const [flagI, setFlagI] = useState<boolean>(true);
  const [flagM, setFlagM] = useState<boolean>(false);

  const commitText = (next: string) => {
    if (next === text) return;
    setHistory((prev) => [...prev.slice(-19), text]);
    setText(next);
  };

  const handleUndo = () => {
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setText(last);
      return prev.slice(0, -1);
    });
  };

  const metrics = useMemo(() => {
    const chars = text.length;
    const charsNoSpace = text.replace(/\s/g, '').length;
    const lines = text ? text.replace(/\r\n/g, '\n').split('\n').length : 0;
    const paragraphs = text.trim() ? text.trim().split(/\n\s*\n+/).length : 0;
    const wordsArr = text.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) ?? [];
    const words = wordsArr.length;
    const sentences = Math.max(words > 0 ? 1 : 0, (text.match(/[.!?]+(?:\s|$)/g) ?? []).length);
    const syllables = wordsArr.reduce((sum, w) => sum + countSyllables(w), 0);
    const fk =
      words > 0
        ? Math.max(0, Math.min(100, Math.round((206.835 - 1.015 * (words / sentences) - 84.6 * (syllables / words)) * 10) / 10))
        : 0;
    const readMin = Math.max(words > 0 ? 1 : 0, Math.ceil(words / 225));
    const speakMin = Math.max(words > 0 ? 1 : 0, Math.ceil(words / 140));
    return { chars, charsNoSpace, lines, paragraphs, words, sentences, fk, readMin, speakMin, wordsArr };
  }, [text]);

  const keywordRows = useMemo(() => {
    const counts = new Map<string, number>();
    let total = 0;
    for (const raw of metrics.wordsArr) {
      const w = raw.toLowerCase();
      if (w.length < 2) continue;
      if (hideStopWords && STOP_WORDS.has(w)) continue;
      counts.set(w, (counts.get(w) ?? 0) + 1);
      total++;
    }
    const maxCount = Math.max(1, ...Array.from(counts.values()));
    return Array.from(counts.entries())
      .map(([word, count]) => ({
        word,
        count,
        density: total > 0 ? Math.round((count / total) * 1000) / 10 : 0,
        rel: Math.round((count / maxCount) * 100),
      }))
      .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
      .slice(0, 60);
  }, [metrics.wordsArr, hideStopWords]);

  const casePreviews = useMemo(() => {
    const sample = text.trim() || 'sample text value';
    const tokens = splitWordsForCase(sample.slice(0, 500));
    const lowerTokens = tokens.map((t) => t.toLowerCase());
    const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : '');
    return [
      { label: 'UPPERCASE', value: sample.toUpperCase() },
      { label: 'lowercase', value: sample.toLowerCase() },
      { label: 'Title Case', value: toTitleCase(sample) },
      { label: 'Sentence case', value: toSentenceCase(sample) },
      { label: 'camelCase', value: lowerTokens.map((t, i) => (i === 0 ? t : cap(t))).join('') },
      { label: 'PascalCase', value: lowerTokens.map(cap).join('') },
      { label: 'snake_case', value: lowerTokens.join('_') },
      { label: 'kebab-case', value: lowerTokens.join('-') },
      { label: 'CONSTANT_CASE', value: lowerTokens.join('_').toUpperCase() },
      {
        label: 'URL Slug',
        value: lowerTokens
          .join('-')
          .replace(/[^a-z0-9-]/g, '')
          .replace(/-+/g, '-')
          .replace(/^-|-$/g, ''),
      },
    ];
  }, [text]);

  const replaceState = useMemo(() => {
    if (!findQuery) return { count: 0, error: '', regex: null as RegExp | null, preview: text };
    try {
      const flags = `g${flagI ? 'i' : ''}${flagM ? 'm' : ''}`;
      const pattern = useRegex ? findQuery : findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(pattern, flags);
      const matches = text.match(re);
      const count = matches ? matches.length : 0;
      const preview = text.replace(re, replaceWith);
      return { count, error: '', regex: re, preview };
    } catch (err) {
      return {
        count: 0,
        error: err instanceof Error ? err.message : 'Invalid regular expression',
        regex: null,
        preview: text,
      };
    }
  }, [findQuery, replaceWith, useRegex, flagI, flagM, text]);

  const applyClean = (kind: string) => {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    let next = text;
    switch (kind) {
      case 'trim':
        next = lines.map((l) => l.trim()).join('\n');
        break;
      case 'collapse':
        next = lines.map((l) => l.replace(/[ \t]{2,}/g, ' ')).join('\n');
        break;
      case 'empty':
        next = lines.filter((l) => l.trim().length > 0).join('\n');
        break;
      case 'dedupe-cs': {
        const seen = new Set<string>();
        next = lines
          .filter((l) => {
            if (seen.has(l)) return false;
            seen.add(l);
            return true;
          })
          .join('\n');
        break;
      }
      case 'dedupe-ci': {
        const seen = new Set<string>();
        next = lines
          .filter((l) => {
            const k = l.trim().toLowerCase();
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          })
          .join('\n');
        break;
      }
      case 'sort-az':
        next = [...lines].sort((a, b) => a.localeCompare(b)).join('\n');
        break;
      case 'sort-za':
        next = [...lines].sort((a, b) => b.localeCompare(a)).join('\n');
        break;
      case 'sort-len':
        next = [...lines].sort((a, b) => a.length - b.length).join('\n');
        break;
      case 'reverse':
        next = [...lines].reverse().join('\n');
        break;
      case 'shuffle': {
        const copy = [...lines];
        for (let i = copy.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [copy[i], copy[j]] = [copy[j], copy[i]];
        }
        next = copy.join('\n');
        break;
      }
      case 'number':
        next = lines.map((l, i) => `${i + 1}. ${l}`).join('\n');
        break;
      case 'wrap':
        next = lines.map((l) => `${prefix}${l}${suffix}`).join('\n');
        break;
      case 'strip-punct':
        next = text.replace(/[^\p{L}\p{N}\s]/gu, '');
        break;
      default:
        return;
    }
    commitText(next);
    toast('Applied transformation', { kind: 'success' });
  };

  const handleFile = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const content = await f.text();
    commitText(content);
    toast(`Loaded ${f.name}`, { kind: 'success' });
  };

  return (
    <ToolShell
      title="Text Workbench"
      description="Analyze readability & keyword density, convert cases and URL slugs, clean or deduplicate lines, and run regex find & replace entirely in browser memory."
      badge="Text #47"
      worksOfflineInstant
      onLoadSample={() => {
        commitText(DEMO_TEXT);
        toast('Loaded demo text sample', { kind: 'success' });
      }}
      sampleLabel="Load Demo Sample"
      actions={
        <div className="flex flex-wrap gap-2">
          <ActionButton
            variant="secondary"
            size="sm"
            disabled={history.length === 0}
            onClick={handleUndo}
            icon={<RotateCcw className="h-3.5 w-3.5" />}
          >
            Undo ({history.length})
          </ActionButton>
          <CopyButton text={text} label="Copy Text" />
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => downloadText(text, 'text-workbench.txt')}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            TXT
          </ActionButton>
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Words" value={metrics.words} icon={<Type className="h-3.5 w-3.5" />} />
        <StatCard label="Characters" value={metrics.chars} hint={`${metrics.charsNoSpace} no spaces`} />
        <StatCard label="Sentences" value={metrics.sentences} hint={`${metrics.paragraphs} paragraphs`} />
        <StatCard label="Lines" value={metrics.lines} />
        <StatCard label="Read / Speak" value={`${metrics.readMin}m / ${metrics.speakMin}m`} hint="225 / 140 wpm" />
        <StatCard label="Flesch-Kincaid" value={metrics.fk} hint={readingBand(metrics.fk)} />
      </div>

      <SectionCard
        title="Input Editor"
        subtitle="Paste text or drop a .txt / .md / .csv file."
        actions={
          <ActionButton variant="ghost" size="sm" onClick={() => commitText('')}>
            Clear
          </ActionButton>
        }
      >
        <DropZone
          compact
          accept=".txt,.md,.csv,.log,text/plain,text/markdown"
          onFiles={handleFile}
          title="Drop text file to load"
          subtitle="Processed locally — zero upload"
          className="mb-3"
        />
        <textarea
          rows={9}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste or type your text here…"
          className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
        />
      </SectionCard>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs
          tabs={[
            { id: 'keywords', label: 'Keywords & Density', badge: keywordRows.length },
            { id: 'cases', label: 'Case & Slug' },
            { id: 'clean', label: 'Line Cleaners' },
            { id: 'replace', label: 'Find & Replace', badge: findQuery ? replaceState.count : undefined },
          ]}
          active={tab}
          onChange={setTab}
        />
      </div>

      {tab === 'keywords' && (
        <SectionCard
          title="Keyword Frequency & Density"
          actions={
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={hideStopWords}
                  onChange={(e) => setHideStopWords(e.target.checked)}
                />
                Exclude stop words
              </label>
              <ActionButton
                variant="secondary"
                size="sm"
                onClick={() =>
                  exportCsv(
                    keywordRows.map((r) => ({ Keyword: r.word, Count: r.count, DensityPct: r.density })),
                    'keyword-density.csv'
                  )
                }
                icon={<Download className="h-3.5 w-3.5" />}
              >
                CSV
              </ActionButton>
            </div>
          }
        >
          <DataTable
            columns={[
              { key: 'word', label: 'Keyword' },
              { key: 'count', label: 'Count', align: 'right' },
              {
                key: 'density',
                label: 'Density',
                align: 'right',
                render: (row) => `${row.density}%`,
              },
              {
                key: 'rel',
                label: 'Distribution',
                render: (row) => (
                  <div className="h-2 w-36 overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                    <div
                      className="h-full rounded-full bg-[var(--text-primary)]"
                      style={{ width: `${Number(row.rel)}%` }}
                    />
                  </div>
                ),
              },
            ]}
            rows={keywordRows}
            emptyText="Enter some text to inspect keyword frequencies."
          />
        </SectionCard>
      )}

      {tab === 'cases' && (
        <SectionCard title="Case Converters & URL Slug" subtitle="Click Apply to replace the editor text, or Copy the preview.">
          <div className="grid gap-3 md:grid-cols-2">
            {casePreviews.map((c) => (
              <div
                key={c.label}
                className="flex flex-col gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">{c.label}</span>
                  <div className="flex items-center gap-1.5">
                    <ActionButton
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        commitText(c.value);
                        toast(`Applied ${c.label}`, { kind: 'success' });
                      }}
                    >
                      Apply
                    </ActionButton>
                    <CopyButton text={c.value} label="Copy" />
                  </div>
                </div>
                <div className="max-h-20 overflow-y-auto rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
                  {c.value}
                </div>
              </div>
            ))}
          </div>
        </SectionCard>
      )}

      {tab === 'clean' && (
        <SectionCard title="Line Cleaners & Sorters" subtitle="Every operation pushes to Undo history.">
          <div className="flex flex-wrap gap-2">
            {([
              ['trim', 'Trim Lines'],
              ['collapse', 'Collapse Spaces'],
              ['empty', 'Remove Empty Lines'],
              ['dedupe-cs', 'Dedupe (Exact)'],
              ['dedupe-ci', 'Dedupe (Ignore Case)'],
              ['sort-az', 'Sort A → Z'],
              ['sort-za', 'Sort Z → A'],
              ['sort-len', 'Sort by Length'],
              ['reverse', 'Reverse Lines'],
              ['shuffle', 'Shuffle Lines'],
              ['number', 'Add Line Numbers'],
              ['strip-punct', 'Strip Punctuation'],
            ] as const).map(([key, label]) => (
              <ActionButton key={key} variant="secondary" size="sm" onClick={() => applyClean(key)}>
                {label}
              </ActionButton>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-[var(--border-subtle)] pt-4">
            <label className="text-xs">
              <span className="font-medium text-[var(--text-secondary)]">Prefix</span>
              <input
                type="text"
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                className="mt-1 block w-36 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </label>
            <label className="text-xs">
              <span className="font-medium text-[var(--text-secondary)]">Suffix</span>
              <input
                type="text"
                value={suffix}
                onChange={(e) => setSuffix(e.target.value)}
                className="mt-1 block w-36 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              />
            </label>
            <ActionButton size="sm" onClick={() => applyClean('wrap')}>
              Wrap Every Line
            </ActionButton>
          </div>
        </SectionCard>
      )}

      {tab === 'replace' && (
        <SectionCard title="Batch Find & Replace" subtitle="Supports literal text or JavaScript regular expressions.">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs">
              <span className="font-medium text-[var(--text-secondary)]">Find</span>
              <input
                type="text"
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                placeholder="Pattern or literal text"
                className="mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)]"
              />
            </label>
            <label className="text-xs">
              <span className="font-medium text-[var(--text-secondary)]">Replace With</span>
              <input
                type="text"
                value={replaceWith}
                onChange={(e) => setReplaceWith(e.target.value)}
                placeholder="Replacement text ($1, $2 supported in regex)"
                className="mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)]"
              />
            </label>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--text-secondary)]">
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={useRegex} onChange={(e) => setUseRegex(e.target.checked)} />
                Regex
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={flagI} onChange={(e) => setFlagI(e.target.checked)} />
                Ignore case (i)
              </label>
              <label className="inline-flex items-center gap-1.5">
                <input type="checkbox" checked={flagM} onChange={(e) => setFlagM(e.target.checked)} />
                Multiline (m)
              </label>
              <span className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)]">
                <Search className="h-3.5 w-3.5" /> {replaceState.count} matches
              </span>
            </div>
            <ActionButton
              size="sm"
              disabled={!replaceState.regex || replaceState.count === 0}
              onClick={() => {
                commitText(replaceState.preview);
                toast(`Replaced ${replaceState.count} matches`, { kind: 'success' });
              }}
            >
              Replace All
            </ActionButton>
          </div>
          {replaceState.error && (
            <div className="mt-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-primary)]">
              Regex error: {replaceState.error}
            </div>
          )}
          <div className="mt-3">
            <div className="mb-1 text-xs font-medium text-[var(--text-secondary)]">Result Preview</div>
            <pre className="max-h-52 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-[11px] whitespace-pre-wrap text-[var(--text-primary)]">
              {replaceState.preview}
            </pre>
          </div>
        </SectionCard>
      )}
    </ToolShell>
  );
}
