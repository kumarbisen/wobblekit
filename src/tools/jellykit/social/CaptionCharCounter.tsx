import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Hash,
  Scissors,
  Sparkles,
  Trash2,
  Type,
} from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  SectionCard,
  SliderField,
  StatCard,
  Tabs,
  ToolShell,
  downloadText,
  useToast,
} from '../../../core';

type UnicodeStyle = 'bold' | 'italic' | 'bold-italic' | 'mono' | 'plain';
type ThreadNumbering = 'slash' | 'parens' | 'dot' | 'none';

interface PlatformLimit {
  id: string;
  label: string;
  limit: number;
  foldAt?: number;
  note?: string;
}

const PLATFORM_LIMITS: PlatformLimit[] = [
  { id: 'x', label: 'X / Twitter', limit: 280, note: 'URLs count as 23 chars when enabled' },
  { id: 'threads', label: 'Threads', limit: 500 },
  { id: 'bluesky', label: 'Bluesky', limit: 300 },
  { id: 'linkedin', label: 'LinkedIn', limit: 3000, foldAt: 210, note: 'Folded around 210 chars' },
  { id: 'instagram', label: 'Instagram', limit: 2200, foldAt: 125, note: 'Truncated around 125 chars' },
  { id: 'tiktok', label: 'TikTok', limit: 2200 },
  { id: 'yt-title', label: 'YouTube Title', limit: 100 },
  { id: 'yt-desc', label: 'YouTube Desc', limit: 5000 },
  { id: 'sms', label: 'SMS', limit: 160, note: 'GSM-7 single segment' },
];

const URL_REGEX = /https?:\/\/[^\s]+/gi;
const HASHTAG_REGEX = /#[A-Za-z0-9_]+/g;
const MENTION_REGEX = /@[A-Za-z0-9_.]+/g;

function countChars(text: string, xUrlWeight: boolean): number {
  const normalized = xUrlWeight ? text.replace(URL_REGEX, 'x'.repeat(23)) : text;
  return Array.from(normalized).length;
}

function isGsm7Compatible(text: string): boolean {
  // Basic GSM-7 range check (ASCII printable + newlines)
  return /^[\n\r\x20-\x7E]*$/.test(text);
}

// Unicode Mathematical Alphanumeric converters (reversible back to ASCII!)
const STYLE_OFFSETS: Record<Exclude<UnicodeStyle, 'plain'>, { upper: number; lower: number; digit?: number }> = {
  bold: { upper: 0x1d5d4, lower: 0x1d5ee, digit: 0x1d7ec }, // Sans-Serif Bold
  italic: { upper: 0x1d608, lower: 0x1d622 }, // Sans-Serif Italic
  'bold-italic': { upper: 0x1d63c, lower: 0x1d656 }, // Sans-Serif Bold Italic
  mono: { upper: 0x1d670, lower: 0x1d68a, digit: 0x1d7f6 }, // Monospace
};

function toPlainAscii(str: string): string {
  let out = '';
  for (const ch of Array.from(str)) {
    const cp = ch.codePointAt(0) ?? 0;
    let mapped = ch;
    for (const off of Object.values(STYLE_OFFSETS)) {
      if (cp >= off.upper && cp < off.upper + 26) {
        mapped = String.fromCodePoint(0x41 + (cp - off.upper));
        break;
      }
      if (cp >= off.lower && cp < off.lower + 26) {
        mapped = String.fromCodePoint(0x61 + (cp - off.lower));
        break;
      }
      if (off.digit !== undefined && cp >= off.digit && cp < off.digit + 10) {
        mapped = String.fromCodePoint(0x30 + (cp - off.digit));
        break;
      }
    }
    out += mapped;
  }
  return out;
}

function applyUnicodeStyle(input: string, style: UnicodeStyle): string {
  const plain = toPlainAscii(input);
  if (style === 'plain') return plain;
  const off = STYLE_OFFSETS[style];
  let out = '';
  for (const ch of Array.from(plain)) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0x41 && cp <= 0x5a) {
      out += String.fromCodePoint(off.upper + (cp - 0x41));
    } else if (cp >= 0x61 && cp <= 0x7a) {
      out += String.fromCodePoint(off.lower + (cp - 0x61));
    } else if (off.digit !== undefined && cp >= 0x30 && cp <= 0x39) {
      out += String.fromCodePoint(off.digit + (cp - 0x30));
    } else {
      out += ch;
    }
  }
  return out;
}

function formatIgInvisibleBreaks(text: string): { result: string; added: number } {
  const INVISIBLE = '\u2063';
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let added = 0;
  const out = lines.map((line) => {
    if (line.trim() === '' && !line.includes(INVISIBLE)) {
      added++;
      return INVISIBLE;
    }
    return line;
  });
  return { result: out.join('\n'), added };
}

function stripInvisibleBreaks(text: string): string {
  return text.replace(/\u2063/g, '');
}

function formatNumberSuffix(index: number, total: number, mode: ThreadNumbering): string {
  if (mode === 'none') return '';
  if (mode === 'slash') return ` ${index}/${total}`;
  if (mode === 'parens') return ` (${index}/${total})`;
  return `${index}. `;
}

function splitIntoThread(
  rawText: string,
  maxChars: number,
  numbering: ThreadNumbering,
  xUrlWeight: boolean
): string[] {
  const cleaned = rawText.replace(/\u2063/g, '').trim();
  if (!cleaned) return [];

  // Reserve room for numbering suffix/prefix (e.g., " (12/12)" = 8 chars)
  const reserve = numbering === 'none' ? 0 : numbering === 'dot' ? 5 : numbering === 'parens' ? 9 : 7;
  const budget = Math.max(24, maxChars - reserve);

  const units: string[] = [];
  const paragraphs = cleaned.split(/\n{2,}/);
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) continue;
    if (countChars(trimmed, xUrlWeight) <= budget) {
      units.push(trimmed);
    } else {
      // Split by sentences first
      const sentences = trimmed.match(/[^.!?\n]+[.!?]*/g) ?? [trimmed];
      for (const s of sentences) {
        const st = s.trim();
        if (!st) continue;
        if (countChars(st, xUrlWeight) <= budget) {
          units.push(st);
        } else {
          // Split by words
          const words = st.split(/\s+/);
          let cur = '';
          for (const w of words) {
            const cand = cur ? `${cur} ${w}` : w;
            if (countChars(cand, xUrlWeight) <= budget) {
              cur = cand;
            } else {
              if (cur) units.push(cur);
              if (countChars(w, xUrlWeight) <= budget) {
                cur = w;
              } else {
                // Hard slice oversized token
                const chars = Array.from(w);
                for (let i = 0; i < chars.length; i += budget) {
                  units.push(chars.slice(i, i + budget).join(''));
                }
                cur = '';
              }
            }
          }
          if (cur) units.push(cur);
        }
      }
    }
    units.push('\n\n'); // paragraph marker
  }

  const chunks: string[] = [];
  let current = '';

  for (const u of units) {
    if (u === '\n\n') {
      continue;
    }
    const separator = current ? (countChars(current, xUrlWeight) > 0 ? '\n\n' : '') : '';
    const candidate = current ? `${current}${separator}${u}` : u;
    if (countChars(candidate, xUrlWeight) <= budget) {
      current = candidate;
    } else {
      if (current) chunks.push(current.trim());
      current = u;
    }
  }
  if (current.trim()) chunks.push(current.trim());

  const total = chunks.length;
  return chunks.map((chunk, i) => {
    if (total <= 1 || numbering === 'none') return chunk;
    const tag = formatNumberSuffix(i + 1, total, numbering);
    return numbering === 'dot' ? `${tag}${chunk}` : `${chunk}${tag}`;
  });
}

const DEMO_CAPTION = `We just shipped 32 new offline browser tools inside wobblekit — and every single one runs locally in RAM.

No servers. No tracking pixels. No surprise paywalls when you hit "Export".

Here's why local-first creator utilities matter:
1. Instant feedback even on flaky Wi-Fi.
2. Client assets never leave your laptop.
3. Clean exports (PNG, WebP, JPG, ZIP, TXT) in one click.

Try the Social Suite right now: https://wobblekit.app/social

Built with @wobblekit — drop your feedback below!

#buildinpublic #webdev #indiehacker #localfirst #productivity #creatortools #design #ux #typescript #opensource #buildinpublic #webdev #socialmedia #marketing #contentcreator`;

export default function CaptionCharCounter() {
  const { toast } = useToast();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [text, setText] = useState(
    'Shipping fast feels great, but shipping private tools feels even better.\n\nNo uploads. No signup. Just local browser RAM.\n\n#localfirst #buildinpublic #wobblekit'
  );
  const [xUrlWeight, setXUrlWeight] = useState(true);
  const [toolTab, setToolTab] = useState<'thread' | 'hashtags' | 'style'>('thread');

  const [threadMax, setThreadMax] = useState(280);
  const [threadNumbering, setThreadNumbering] = useState<ThreadNumbering>('slash');
  const [stylerInput, setStylerInput] = useState('Local-first tools ship faster.');
  const [customGroupName, setCustomGroupName] = useState<'all' | 'short' | 'medium' | 'long'>('all');

  const baseCount = useMemo(() => countChars(text, false), [text]);
  const xCount = useMemo(() => countChars(text, xUrlWeight), [text, xUrlWeight]);
  const wordCount = useMemo(() => {
    const trimmed = text.replace(/\u2063/g, '').trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [text]);
  const lineCount = useMemo(() => (text ? text.split('\n').length : 0), [text]);
  const invisibleCount = useMemo(() => (text.match(/\u2063/g) ?? []).length, [text]);
  const urls = useMemo(() => text.match(URL_REGEX) ?? [], [text]);
  const mentions = useMemo(() => text.match(MENTION_REGEX) ?? [], [text]);

  const smsIsGsm = useMemo(() => isGsm7Compatible(text.replace(/\u2063/g, '')), [text]);
  const smsSegments = useMemo(() => {
    if (!baseCount) return 0;
    const perSeg = smsIsGsm ? (baseCount <= 160 ? 160 : 153) : baseCount <= 70 ? 70 : 67;
    return Math.ceil(baseCount / perSeg);
  }, [baseCount, smsIsGsm]);

  // Hashtag analysis
  const hashtagStats = useMemo(() => {
    const raw = text.match(HASHTAG_REGEX) ?? [];
    const seen = new Set<string>();
    const unique: string[] = [];
    const duplicates: string[] = [];

    for (const tag of raw) {
      const key = tag.toLowerCase();
      if (seen.has(key)) {
        duplicates.push(tag);
      } else {
        seen.add(key);
        unique.push(tag);
      }
    }

    const grouped = {
      short: unique.filter((t) => t.length <= 10),
      medium: unique.filter((t) => t.length > 10 && t.length <= 16),
      long: unique.filter((t) => t.length > 16),
    };

    return { raw, unique, duplicates, grouped };
  }, [text]);

  const threadChunks = useMemo(
    () => splitIntoThread(text, threadMax, threadNumbering, xUrlWeight),
    [text, threadMax, threadNumbering, xUrlWeight]
  );

  const handleLoadDemo = () => {
    setText(DEMO_CAPTION);
    toast('Demo post loaded', { description: 'Includes duplicate hashtags, URL & multi-paragraph thread', kind: 'success' });
  };

  const handleIgBreaks = () => {
    const { result, added } = formatIgInvisibleBreaks(text);
    setText(result);
    toast(
      added > 0 ? `Inserted ${added} invisible separator${added === 1 ? '' : 's'}` : 'All blank lines already formatted',
      { description: 'Instagram will preserve clean paragraph spacing (U+2063)', kind: 'success' }
    );
  };

  const handleStripInvisible = () => {
    setText(stripInvisibleBreaks(text));
    toast('Removed invisible U+2063 characters', { kind: 'info' });
  };

  const handleApplyStyleToSelection = (style: UnicodeStyle) => {
    const ta = textareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    if (start === end) {
      toast('Select text inside the editor first', {
        description: 'Or use the Unicode Styler tab below for quick snippets',
        kind: 'info',
      });
      return;
    }
    const selected = text.slice(start, end);
    const transformed = applyUnicodeStyle(selected, style);
    const next = text.slice(0, start) + transformed + text.slice(end);
    setText(next);
    window.requestAnimationFrame(() => {
      ta.focus();
      ta.setSelectionRange(start, start + transformed.length);
    });
  };

  const handleDedupeHashtags = () => {
    const seen = new Set<string>();
    let removed = 0;
    const updated = text.replace(HASHTAG_REGEX, (tag) => {
      const key = tag.toLowerCase();
      if (seen.has(key)) {
        removed++;
        return '';
      }
      seen.add(key);
      return tag;
    });
    setText(updated.replace(/[ \t]{2,}/g, ' ').trim());
    toast(`Removed ${removed} duplicate hashtag${removed === 1 ? '' : 's'}`, { kind: 'success' });
  };

  const handleTrimHashtagsTo30 = () => {
    let count = 0;
    const updated = text.replace(HASHTAG_REGEX, (tag) => {
      count++;
      return count <= 30 ? tag : '';
    });
    setText(updated.replace(/[ \t]{2,}/g, ' ').trim());
    toast('Trimmed hashtags to 30 (Instagram limit)', { kind: 'success' });
  };

  const handleExportThreadTxt = () => {
    if (threadChunks.length === 0) return;
    const content = threadChunks
      .map((c, i) => `--- Post ${i + 1} / ${threadChunks.length} (${countChars(c, xUrlWeight)} chars) ---\n${c}`)
      .join('\n\n');
    downloadText(content, `thread-${threadChunks.length}-posts.txt`);
    toast('Exported thread TXT', { description: `${threadChunks.length} posts saved`, kind: 'success' });
  };

  const filteredHashtags =
    customGroupName === 'all'
      ? hashtagStats.unique
      : hashtagStats.grouped[customGroupName];

  return (
    <ToolShell
      title="Multi-Platform Character Counter & Formatter"
      description="Live limit gauges for X, Threads, Bluesky, LinkedIn, Instagram, TikTok, YouTube & SMS — plus IG invisible line-break helper, Unicode post styler, hashtag deduper, and auto Thread Splitter."
      badge="#66 · Social"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Sample"
    >
      {/* Top KPI row */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label="Characters"
          value={baseCount.toLocaleString()}
          hint={xUrlWeight && urls.length > 0 ? `X weighted: ${xCount}` : `${invisibleCount} invisible U+2063`}
          icon={<Type className="h-4 w-4" />}
        />
        <StatCard
          label="Words / Lines"
          value={`${wordCount} / ${lineCount}`}
          hint={`~${Math.max(1, Math.ceil(wordCount / 220))} min read`}
        />
        <StatCard
          label="Hashtags"
          value={hashtagStats.unique.length}
          hint={
            hashtagStats.duplicates.length > 0
              ? `${hashtagStats.duplicates.length} duplicate(s) detected`
              : hashtagStats.unique.length > 30
                ? 'OVER Instagram 30 limit'
                : `${mentions.length} mention(s) · ${urls.length} URL(s)`
          }
          icon={<Hash className="h-4 w-4" />}
        />
        <StatCard
          label="Thread Posts"
          value={threadChunks.length}
          hint={`SMS: ${smsSegments} seg (${smsIsGsm ? 'GSM-7' : 'Unicode'})`}
          icon={<Scissors className="h-4 w-4" />}
        />
      </div>

      {/* Main composer + gauges */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Composer */}
        <div className="lg:col-span-7">
          <SectionCard
            title="Post Composer"
            subtitle="Highlight text to apply Unicode Bold, Italic, or Monospace formatting directly."
            actions={
              <div className="flex flex-wrap items-center gap-2">
                <CopyButton text={text} label="Copy Post" />
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => setText('')}
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                >
                  Clear
                </ActionButton>
              </div>
            }
          >
            {/* Formatting toolbar */}
            <div className="mb-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2">
              <ActionButton variant="secondary" size="sm" onClick={() => handleApplyStyleToSelection('bold')}>
                𝗕𝗼𝗹𝗱
              </ActionButton>
              <ActionButton variant="secondary" size="sm" onClick={() => handleApplyStyleToSelection('italic')}>
                𝘐𝘵𝘢𝘭𝘪𝘤
              </ActionButton>
              <ActionButton variant="secondary" size="sm" onClick={() => handleApplyStyleToSelection('bold-italic')}>
                𝘽𝙄
              </ActionButton>
              <ActionButton variant="secondary" size="sm" onClick={() => handleApplyStyleToSelection('mono')}>
                𝙼𝚘𝚗𝚘
              </ActionButton>
              <ActionButton variant="ghost" size="sm" onClick={() => handleApplyStyleToSelection('plain')}>
                Clear Style
              </ActionButton>
              <div className="mx-1 h-4 w-px bg-[var(--border-subtle)]" />
              <ActionButton
                variant="secondary"
                size="sm"
                onClick={handleIgBreaks}
                icon={<Sparkles className="h-3.5 w-3.5" />}
              >
                IG Line Breaks
              </ActionButton>
              {invisibleCount > 0 && (
                <ActionButton variant="ghost" size="sm" onClick={handleStripInvisible}>
                  Strip ({invisibleCount})
                </ActionButton>
              )}
            </div>

            <textarea
              ref={textareaRef}
              rows={11}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Write or paste your social caption, thread, script, or SMS here…"
              className="w-full resize-y rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] p-4 text-sm leading-relaxed text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
            />

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={xUrlWeight}
                  onChange={(e) => setXUrlWeight(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                Count URLs as 23 chars on X / Twitter
              </label>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">
                U+2063 separators: {invisibleCount}
              </span>
            </div>
          </SectionCard>
        </div>

        {/* Platform limit gauges */}
        <div className="lg:col-span-5">
          <SectionCard title="Platform Limit Gauges" subtitle="Real-time character & fold thresholds">
            <div className="space-y-3">
              {PLATFORM_LIMITS.map((p) => {
                const used = p.id === 'x' ? xCount : baseCount;
                const remaining = p.limit - used;
                const pct = Math.min(100, (used / p.limit) * 100);
                const over = used > p.limit;
                const pastFold = p.foldAt !== undefined && used > p.foldAt && !over;

                return (
                  <div
                    key={p.id}
                    className={`rounded-lg border px-3 py-2.5 ${
                      over
                        ? 'border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]'
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                        <span>{p.label}</span>
                        {over && (
                          <span className="rounded bg-[var(--accent)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--accent-contrast)]">
                            OVER
                          </span>
                        )}
                        {pastFold && (
                          <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                            FOLD
                          </span>
                        )}
                      </div>
                      <span className="font-mono tabular-nums text-[var(--text-secondary)]">
                        <strong className="text-[var(--text-primary)]">{used.toLocaleString()}</strong> /{' '}
                        {p.limit.toLocaleString()}{' '}
                        <span className={over ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}>
                          ({remaining >= 0 ? `${remaining} left` : `${Math.abs(remaining)} over`})
                        </span>
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                      <div
                        className={`h-full rounded-full transition-all duration-150 ${
                          over ? 'bg-[var(--text-primary)] opacity-90' : 'bg-[var(--accent)]'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </SectionCard>
        </div>
      </div>

      {/* Specialized Formatter Tabs */}
      <SectionCard
        title="Formatting Utilities"
        actions={
          <Tabs
            active={toolTab}
            onChange={setToolTab}
            tabs={[
              { id: 'thread', label: 'Thread Splitter', badge: threadChunks.length },
              { id: 'hashtags', label: 'Hashtags', badge: hashtagStats.unique.length },
              { id: 'style', label: 'Unicode Styler' },
            ]}
          />
        }
      >
        {toolTab === 'thread' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { label: 'X (280)', val: 280 },
                  { label: 'Bluesky (300)', val: 300 },
                  { label: 'Threads (500)', val: 500 },
                  { label: 'SMS (160)', val: 160 },
                ].map((preset) => (
                  <button
                    key={preset.val}
                    type="button"
                    onClick={() => setThreadMax(preset.val)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                      threadMax === preset.val
                        ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <select
                  value={threadNumbering}
                  onChange={(e) => setThreadNumbering(e.target.value as ThreadNumbering)}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="slash">Style: 1/N</option>
                  <option value="parens">Style: (1/N)</option>
                  <option value="dot">Style: 1. prefix</option>
                  <option value="none">No numbering</option>
                </select>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  disabled={threadChunks.length === 0}
                  onClick={handleExportThreadTxt}
                  icon={<Download className="h-3.5 w-3.5" />}
                >
                  Export TXT
                </ActionButton>
              </div>

              <div className="w-full sm:max-w-xs">
                <SliderField label="Max Chars / Post" value={threadMax} min={100} max={1000} step={10} onChange={setThreadMax} />
              </div>
            </div>

            {threadChunks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-muted)] px-6 py-10 text-center text-sm text-[var(--text-muted)]">
                Start writing above to split long posts into numbered thread cards.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {threadChunks.map((chunk, idx) => {
                  const len = countChars(chunk, xUrlWeight);
                  return (
                    <div
                      key={idx}
                      className="flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
                    >
                      <div className="mb-2 flex items-center justify-between text-xs">
                        <span className="font-mono font-semibold text-[var(--text-primary)]">
                          Post {idx + 1} / {threadChunks.length}
                        </span>
                        <span className="font-mono tabular-nums text-[var(--text-muted)]">
                          {len} / {threadMax}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--text-primary)]">
                        {chunk}
                      </p>
                      <div className="mt-3 flex justify-end border-t border-[var(--border-subtle)] pt-2.5">
                        <CopyButton text={chunk} label={`Copy #${idx + 1}`} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {toolTab === 'hashtags' && (
          <div className="space-y-4">
            {hashtagStats.unique.length > 30 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3.5 text-xs">
                <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>
                    Instagram allows a maximum of <strong>30 hashtags</strong> per post (you have{' '}
                    <strong>{hashtagStats.unique.length}</strong> unique).
                  </span>
                </div>
                <ActionButton size="sm" onClick={handleTrimHashtagsTo30}>
                  Trim to 30
                </ActionButton>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {([
                  { id: 'all', label: `All (${hashtagStats.unique.length})` },
                  { id: 'short', label: `Short ≤10 (${hashtagStats.grouped.short.length})` },
                  { id: 'medium', label: `Medium (${hashtagStats.grouped.medium.length})` },
                  { id: 'long', label: `Long >16 (${hashtagStats.grouped.long.length})` },
                ] as const).map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setCustomGroupName(g.id)}
                    className={`rounded-md border px-2.5 py-1 text-xs cursor-pointer ${
                      customGroupName === g.id
                        ? 'border-[var(--border-strong)] bg-[var(--accent)] text-[var(--accent-contrast)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {hashtagStats.duplicates.length > 0 && (
                  <ActionButton variant="secondary" size="sm" onClick={handleDedupeHashtags}>
                    Dedupe ({hashtagStats.duplicates.length})
                  </ActionButton>
                )}
                <CopyButton text={filteredHashtags.join(' ')} label="Copy Group" />
              </div>
            </div>

            {filteredHashtags.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-muted)] px-6 py-10 text-center text-sm text-[var(--text-muted)]">
                No hashtags detected in this group. Add #tags inside your post composer above.
              </div>
            ) : (
              <div className="flex flex-wrap gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4">
                {filteredHashtags.map((tag) => (
                  <span
                    key={tag.toLowerCase()}
                    className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-xs text-[var(--text-primary)]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {toolTab === 'style' && (
          <div className="space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
                Snippet to Style (works across LinkedIn, X, Threads & Instagram)
              </span>
              <input
                type="text"
                value={stylerInput}
                onChange={(e) => setStylerInput(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                placeholder="Type phrase to convert…"
              />
            </label>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {([
                { id: 'bold', label: 'Sans-Serif Bold' },
                { id: 'italic', label: 'Sans-Serif Italic' },
                { id: 'bold-italic', label: 'Sans-Serif Bold Italic' },
                { id: 'mono', label: 'Monospace' },
              ] as const).map((s) => {
                const converted = applyUnicodeStyle(stylerInput, s.id);
                return (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5"
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium uppercase tracking-wider text-[var(--text-muted)]">
                        {s.label}
                      </div>
                      <div className="mt-1 truncate text-sm text-[var(--text-primary)]">{converted || '—'}</div>
                    </div>
                    <CopyButton text={converted} />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </SectionCard>
    </ToolShell>
  );
}
