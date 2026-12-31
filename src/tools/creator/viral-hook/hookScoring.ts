import type { TranscriptChunk, VadSegment } from '../../../core';

export interface HookBreakdown {
  curiosity: number;   // 0..25
  numbers: number;     // 0..15
  powerVerbs: number;  // 0..20
  density: number;     // 0..15
  emphasis: number;    // 0..10
  pacing: number;      // 0..15
}

export interface ScoredHook {
  id: string;
  rank: number;
  start: number;
  end: number;
  duration: number;
  text: string;
  score: number; // 0..100
  breakdown: HookBreakdown;
  tags: string[];
  wordsPerSec: number;
}

const CURIOSITY_WORDS = new Set([
  'why', 'how', 'what', 'secret', 'secrets', 'truth', 'mistake', 'mistakes', 'never',
  'actually', 'nobody', 'hidden', 'real', 'reason', 'wait', 'ever', 'wonder', 'surprising',
  'shocking', 'weird', 'myth', 'lie', 'wrong', 'revealed',
]);

const POWER_VERBS = new Set([
  'stop', 'start', 'build', 'double', 'triple', 'unlock', 'avoid', 'quit', 'hack', 'boost',
  'master', 'steal', 'crush', 'fix', 'cut', 'ship', 'launch', 'save', 'grow', 'kill', 'replace',
  'transform', 'scale', 'beat', 'dominate', 'prove', 'watch', 'try', 'switch',
]);

const STOPWORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'to', 'of', 'in', 'for',
  'on', 'with', 'at', 'by', 'from', 'it', 'this', 'that', 'and', 'or', 'as', 'if', 'so',
]);

const CONTRAST_WORDS = new Set(['but', 'instead', 'however', 'yet', 'until', 'except', 'literally', 'exactly']);

export function scoreHookWindow(
  text: string,
  start: number,
  end: number,
  vadSegments: VadSegment[]
): { score: number; breakdown: HookBreakdown; tags: string[]; wordsPerSec: number } {
  const duration = Math.max(0.5, end - start);
  const rawWords = text.trim().split(/\s+/).filter(Boolean);
  const lowerWords = rawWords.map((w) => w.toLowerCase().replace(/[^a-z0-9]/g, '')).filter(Boolean);
  const tags: string[] = [];

  // 1. Curiosity / questions (0..25)
  let curHits = 0;
  for (const w of lowerWords) {
    if (CURIOSITY_WORDS.has(w)) curHits++;
  }
  const qMarks = (text.match(/\?/g) ?? []).length;
  const curiosity = Math.min(25, curHits * 6 + qMarks * 8);
  if (qMarks > 0 || curHits >= 2) tags.push('Curiosity Hook');

  // 2. Numbers & stats (0..15)
  const numMatches = text.match(/(\d+(?:[.,]\d+)?%?|\b\d+x\b|₹|\$|%)/gi) ?? [];
  const numbers = Math.min(15, numMatches.length * 6);
  if (numMatches.length > 0) tags.push('Data/Number');

  // 3. Power verbs (0..20)
  let verbHits = 0;
  for (const w of lowerWords) {
    if (POWER_VERBS.has(w)) verbHits++;
  }
  const powerVerbs = Math.min(20, verbHits * 6.5);
  if (verbHits >= 1) tags.push('Action Verb');

  // 4. Information density (0..15)
  const contentWords = lowerWords.filter((w) => w.length > 2 && !STOPWORDS.has(w));
  const uniqueContent = new Set(contentWords).size;
  const densityRatio = uniqueContent / Math.max(1, rawWords.length);
  const density = Math.min(15, Math.round(densityRatio * 20));
  if (density >= 12) tags.push('High Density');

  // 5. Emotional emphasis & contrast (0..10)
  const exclamations = (text.match(/!/g) ?? []).length;
  const contrastHits = lowerWords.filter((w) => CONTRAST_WORDS.has(w)).length;
  const capsWords = rawWords.filter((w) => w.length >= 3 && w === w.toUpperCase() && /[A-Z]/.test(w)).length;
  const emphasis = Math.min(10, exclamations * 4 + contrastHits * 3 + capsWords * 3);
  if (exclamations > 0 || contrastHits > 0) tags.push('Contrast/Punch');

  // 6. Pacing & dead-air ratio (0..15)
  const wordsPerSec = rawWords.length / duration;
  let pacingScore = 0;
  if (wordsPerSec >= 2.0 && wordsPerSec <= 3.8) pacingScore += 9;
  else if (wordsPerSec >= 1.4 && wordsPerSec <= 4.5) pacingScore += 5;
  else pacingScore += 2;

  if (vadSegments.length > 0) {
    let speechOverlap = 0;
    for (const seg of vadSegments) {
      if (!seg.isSpeech) continue;
      const ovStart = Math.max(start, seg.start);
      const ovEnd = Math.min(end, seg.end);
      if (ovEnd > ovStart) speechOverlap += ovEnd - ovStart;
    }
    const speechRatio = Math.min(1, speechOverlap / duration);
    pacingScore += Math.round(speechRatio * 6);
    if (speechRatio >= 0.85) tags.push('Tight Pacing');
  } else {
    pacingScore += 4;
  }

  const breakdown: HookBreakdown = {
    curiosity: Math.round(curiosity),
    numbers: Math.round(numbers),
    powerVerbs: Math.round(powerVerbs),
    density: Math.round(density),
    emphasis: Math.round(emphasis),
    pacing: Math.round(Math.min(15, pacingScore)),
  };

  const score = Math.min(
    100,
    breakdown.curiosity +
      breakdown.numbers +
      breakdown.powerVerbs +
      breakdown.density +
      breakdown.emphasis +
      breakdown.pacing
  );

  return { score, breakdown, tags, wordsPerSec: Math.round(wordsPerSec * 100) / 100 };
}

export function findTopViralHooks(
  chunks: TranscriptChunk[],
  vadSegments: VadSegment[],
  opts: { minSec?: number; maxSec?: number; topK?: number } = {}
): ScoredHook[] {
  if (chunks.length === 0) return [];
  const totalDur = Math.max(chunks[chunks.length - 1].end, 1);
  const minSec = Math.min(opts.minSec ?? 15, Math.max(3, totalDur * 0.25));
  const maxSec = Math.min(opts.maxSec ?? 60, Math.max(minSec + 2, totalDur));
  const topK = opts.topK ?? 5;

  const candidates: ScoredHook[] = [];

  for (let i = 0; i < chunks.length; i++) {
    let text = '';
    const start = chunks[i].start;
    for (let j = i; j < chunks.length; j++) {
      text = text ? `${text} ${chunks[j].text}` : chunks[j].text;
      const end = chunks[j].end;
      const dur = end - start;
      if (dur > maxSec) break;
      if (dur < minSec && j < chunks.length - 1) continue;

      const scored = scoreHookWindow(text, start, end, vadSegments);
      candidates.push({
        id: `hook-${i}-${j}`,
        rank: 0,
        start: Math.round(start * 100) / 100,
        end: Math.round(end * 100) / 100,
        duration: Math.round(dur * 100) / 100,
        text: text.trim(),
        score: scored.score,
        breakdown: scored.breakdown,
        tags: scored.tags,
        wordsPerSec: scored.wordsPerSec,
      });
    }
  }

  candidates.sort((a, b) => b.score - a.score);

  // Deduplicate heavily overlapping windows
  const selected: ScoredHook[] = [];
  for (const c of candidates) {
    const overlaps = selected.some((s) => {
      const ov = Math.max(0, Math.min(s.end, c.end) - Math.max(s.start, c.start));
      return ov / Math.min(s.duration, c.duration) > 0.65;
    });
    if (!overlaps) {
      selected.push({ ...c, rank: selected.length + 1 });
      if (selected.length >= topK) break;
    }
  }

  return selected;
}

function toSmpte(sec: number, fps = 30): string {
  const s = Math.max(0, sec);
  const totalFrames = Math.round(s * fps);
  const f = totalFrames % fps;
  const totalSecs = Math.floor(totalFrames / fps);
  const ss = totalSecs % 60;
  const mm = Math.floor(totalSecs / 60) % 60;
  const hh = Math.floor(totalSecs / 3600);
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}:${String(f).padStart(2, '0')}`;
}

export function buildEdl(title: string, segments: { start: number; end: number; label?: string }[]): string {
  const header = [`TITLE: ${title.toUpperCase()}`, 'FCM: NON-DROP FRAME', ''];
  let recCursor = 0;
  const lines = segments.map((seg, i) => {
    const dur = Math.max(0.05, seg.end - seg.start);
    const line = `${String(i + 1).padStart(3, '0')}  AX       V     C        ${toSmpte(seg.start)} ${toSmpte(seg.end)} ${toSmpte(recCursor)} ${toSmpte(recCursor + dur)}`;
    const comment = seg.label ? `\n* FROM CLIP NAME: ${seg.label}` : '';
    recCursor += dur;
    return `${line}${comment}`;
  });
  return [...header, ...lines].join('\n');
}

export function buildHookSrt(chunks: TranscriptChunk[], offsetStart = 0, limitEnd = Infinity): string {
  const filtered = chunks
    .filter((c) => c.end > offsetStart && c.start < limitEnd)
    .map((c) => ({
      start: Math.max(0, c.start - offsetStart),
      end: Math.max(0.2, Math.min(limitEnd, c.end) - offsetStart),
      text: c.text.trim(),
    }));

  const fmt = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    const ms = Math.round((sec - Math.floor(sec)) * 1000);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`;
  };

  return filtered
    .map((c, i) => `${i + 1}\n${fmt(c.start)} --> ${fmt(c.end)}\n${c.text}`)
    .join('\n\n');
}

export function getDemoViralChunks(): TranscriptChunk[] {
  return [
    {
      start: 0.2,
      end: 3.4,
      text: 'Welcome back everyone, today let us talk about browser AI apps.',
    },
    {
      start: 3.8,
      end: 7.4,
      text: 'STOP paying $500 a month for cloud APIs! Here is the 1 secret nobody tells you.',
    },
    {
      start: 7.8,
      end: 11.4,
      text: 'How can a 40 MB quantized model run 4x faster right inside your laptop RAM?',
    },
    {
      start: 12.6,
      end: 16.0,
      text: 'Instead of uploading private PDFs, WebGPU executes inference locally with 0 server cost.',
    },
    {
      start: 16.5,
      end: 19.6,
      text: 'Master this 3-step pipeline: quantize, cache in OPFS, and ship instant offline fallbacks!',
    },
    {
      start: 20.4,
      end: 23.8,
      text: 'Wait — why do 90% of AI demos break the second your Wi-Fi drops?',
    },
    {
      start: 24.2,
      end: 27.6,
      text: 'Because they forgot deterministic offline DSP. Build local-first and unlock trust.',
    },
  ];
}
