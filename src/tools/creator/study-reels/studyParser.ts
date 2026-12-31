export type ReelSlideKind = 'hook' | 'point' | 'quiz' | 'answer' | 'recap';

export interface ReelSlide {
  id: string;
  kind: ReelSlideKind;
  badge: string;
  title: string;
  body: string;
  durationSec: number;
  highlightTerms: string[];
  score?: number;
}

export interface FlashcardItem {
  front: string;
  back: string;
  tag: string;
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had',
  'do', 'does', 'did', 'will', 'would', 'should', 'could', 'can', 'may', 'might', 'must',
  'to', 'of', 'in', 'for', 'on', 'with', 'at', 'by', 'from', 'up', 'about', 'into', 'over',
  'after', 'and', 'or', 'but', 'if', 'then', 'than', 'so', 'as', 'it', 'its', 'this', 'that',
  'these', 'those', 'their', 'our', 'your', 'they', 'we', 'you', 'not', 'no', 'more', 'most',
  'every', 'all', 'also', 'very', 'just', 'only', 'single', 'such', 'other',
]);

function splitSentences(raw: string): string[] {
  const normalized = raw
    .replace(/\r\n/g, '\n')
    .replace(/^[\s•*\-–—]+/gm, '')
    .replace(/^\d+[.)]\s+/gm, '')
    .replace(/\n{2,}/g, '. ')
    .replace(/\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!normalized) return [];

  const parts = normalized
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 22);

  return parts.length > 0 ? parts : [normalized];
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s\-+/%]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

function extractHighlightTerms(sentence: string, maxTerms = 4): string[] {
  const matches = new Set<string>();
  // Acronyms, numbers/percentages/units, hyphenated technical words, arrows/formulas
  const special = sentence.match(/\b([A-Z]{2,}(?:\/[A-Z]{2,})*|\d+(?:\.\d+)?%?(?:\s?(?:MB|GB|KB|ms|s|Hz|x))?|[A-Za-z]+-[A-Za-z0-9]+)\b/g) ?? [];
  for (const m of special) {
    if (m.length >= 2) matches.add(m);
  }
  const tokens = sentence
    .replace(/[^A-Za-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 6 && !STOPWORDS.has(t.toLowerCase()));
  for (const t of tokens) {
    if (matches.size >= maxTerms) break;
    matches.add(t);
  }
  return Array.from(matches).slice(0, maxTerms);
}

/**
 * Pure client-side TF-IDF + TextRank graph centrality sentence scorer.
 */
export function rankSentencesWithTextRank(text: string): { sentence: string; score: number }[] {
  const sentences = splitSentences(text);
  if (sentences.length === 0) return [];
  if (sentences.length === 1) return [{ sentence: sentences[0], score: 1 }];

  const tokenLists = sentences.map(tokenize);
  const N = sentences.length;

  // Document frequency
  const df = new Map<string, number>();
  for (const toks of tokenLists) {
    for (const t of new Set(toks)) {
      df.set(t, (df.get(t) ?? 0) + 1);
    }
  }

  // TF-IDF vectors
  const vectors = tokenLists.map((toks) => {
    const tf = new Map<string, number>();
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
    const vec = new Map<string, number>();
    let normSq = 0;
    for (const [t, count] of tf.entries()) {
      const idf = Math.log((N + 1) / ((df.get(t) ?? 0) + 1)) + 1;
      const w = (count / Math.max(1, toks.length)) * idf;
      vec.set(t, w);
      normSq += w * w;
    }
    const norm = Math.sqrt(normSq) || 1;
    for (const [t, w] of vec.entries()) vec.set(t, w / norm);
    return vec;
  });

  // Cosine similarity adjacency matrix
  const sim: number[][] = Array.from({ length: N }, () => new Array<number>(N).fill(0));
  for (let i = 0; i < N; i++) {
    for (let j = i + 1; j < N; j++) {
      let dot = 0;
      for (const [t, w] of vectors[i].entries()) {
        const w2 = vectors[j].get(t);
        if (w2) dot += w * w2;
      }
      sim[i][j] = dot;
      sim[j][i] = dot;
    }
  }

  // Power iteration TextRank (damping d = 0.85)
  const d = 0.85;
  let scores = new Array<number>(N).fill(1 / N);
  for (let iter = 0; iter < 18; iter++) {
    const next = new Array<number>(N).fill((1 - d) / N);
    for (let i = 0; i < N; i++) {
      let sum = 0;
      for (let j = 0; j < N; j++) {
        if (i === j) continue;
        let rowSum = 0;
        for (let k = 0; k < N; k++) if (k !== j) rowSum += sim[j][k];
        if (rowSum > 0) sum += (sim[j][i] / rowSum) * scores[j];
      }
      next[i] += d * sum;
    }
    scores = next;
  }

  // Feature boost for numbers, formulas, colons, acronyms
  const maxRank = Math.max(...scores, 0.001);
  return sentences
    .map((sentence, idx) => {
      let boost = 0;
      if (/\d/.test(sentence)) boost += 0.14;
      if (/[=→]|->|:/.test(sentence)) boost += 0.1;
      if (/\b[A-Z]{2,}\b/.test(sentence)) boost += 0.08;
      if (sentence.length >= 45 && sentence.length <= 185) boost += 0.1;
      const finalScore = Math.round(((scores[idx] / maxRank) * 0.72 + boost) * 100) / 100;
      return { sentence, score: finalScore };
    })
    .sort((a, b) => b.score - a.score);
}

function guessTopicTitle(notes: string): string {
  const firstLine = notes
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 4);
  if (!firstLine) return 'Core Study Concept';
  const cleaned = firstLine.replace(/[#*_`]/g, '').split(/[—–|]/)[0].trim();
  return cleaned.length > 48 ? `${cleaned.slice(0, 45)}…` : cleaned;
}

function shorten(s: string, maxLen = 145): string {
  if (s.length <= maxLen) return s;
  const cut = s.slice(0, maxLen).lastIndexOf(' ');
  return `${s.slice(0, cut > 60 ? cut : maxLen).trim()}…`;
}

export function buildStudyReelScript(
  notes: string,
  opts: { targetSeconds?: number; maxKeyPoints?: number; summaryOverride?: string } = {}
): { slides: ReelSlide[]; flashcards: FlashcardItem[]; topic: string } {
  const topic = guessTopicTitle(notes);
  const ranked = rankSentencesWithTextRank(notes);
  const maxPoints = opts.maxKeyPoints ?? 4;
  const top = ranked.slice(0, Math.min(maxPoints, ranked.length));

  const slides: ReelSlide[] = [];

  // 1. Hook slide
  const hookBody =
    opts.summaryOverride?.trim() ||
    `Master ${topic} in 60 seconds — ${top.length} high-yield takeaways plus a quick recall quiz.`;
  slides.push({
    id: 'slide-hook',
    kind: 'hook',
    badge: 'HOOK • 01',
    title: topic,
    body: shorten(hookBody, 140),
    durationSec: 6,
    highlightTerms: [topic, '60 seconds', `${top.length} high-yield`],
  });

  // 2. Key Point slides
  top.forEach((item, i) => {
    const terms = extractHighlightTerms(item.sentence);
    slides.push({
      id: `slide-point-${i + 1}`,
      kind: 'point',
      badge: `KEY POINT ${i + 1}/${top.length}`,
      title: terms[0] ? `Focus: ${terms[0]}` : `Takeaway #${i + 1}`,
      body: shorten(item.sentence, 165),
      durationSec: 8,
      highlightTerms: terms,
      score: item.score,
    });
  });

  // 3. Quick Quiz + Answer reveal slides
  const quizSource = top[0]?.sentence ?? notes;
  const quizTerms = extractHighlightTerms(quizSource, 4);
  const blankTerm = quizTerms.find((t) => quizSource.includes(t) && t.length >= 3) ?? '';
  if (blankTerm) {
    const blanked = quizSource.replace(new RegExp(blankTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), '______');
    slides.push({
      id: 'slide-quiz',
      kind: 'quiz',
      badge: 'QUICK QUIZ',
      title: 'Pause & Recall!',
      body: shorten(`Fill in the blank: ${blanked}`, 155),
      durationSec: 7,
      highlightTerms: ['______', 'Pause & Recall'],
    });
    slides.push({
      id: 'slide-answer',
      kind: 'answer',
      badge: 'ANSWER REVEAL',
      title: blankTerm,
      body: shorten(quizSource, 155),
      durationSec: 6,
      highlightTerms: [blankTerm],
    });
  } else {
    slides.push({
      id: 'slide-quiz',
      kind: 'quiz',
      badge: 'QUICK QUIZ',
      title: 'Active Recall Check',
      body: `Can you explain "${topic}" in one crisp sentence without peeking at your notes?`,
      durationSec: 7,
      highlightTerms: [topic],
    });
  }

  // 4. Recap slide
  const recapBullets = top
    .slice(0, 3)
    .map((t, i) => `${i + 1}. ${shorten(t.sentence, 62)}`)
    .join('\n');
  slides.push({
    id: 'slide-recap',
    kind: 'recap',
    badge: '60s RECAP',
    title: 'Lock It In',
    body: recapBullets || `Review ${topic} again in 24 hours for spaced repetition.`,
    durationSec: 8,
    highlightTerms: top.slice(0, 2).flatMap((t) => extractHighlightTerms(t.sentence, 1)),
  });

  // Scale durations softly toward targetSeconds if requested
  if (opts.targetSeconds && opts.targetSeconds >= 20) {
    const currentTotal = slides.reduce((sum, s) => sum + s.durationSec, 0);
    const ratio = opts.targetSeconds / Math.max(1, currentTotal);
    for (const s of slides) {
      s.durationSec = Math.max(3, Math.round(s.durationSec * ratio * 10) / 10);
    }
  }

  // Build flashcards
  const flashcards: FlashcardItem[] = top.map((item, i) => {
    const terms = extractHighlightTerms(item.sentence, 2);
    const key = terms[0] ?? `${topic} #${i + 1}`;
    return {
      front: `What is the key idea about "${key}" in ${topic}?`,
      back: item.sentence,
      tag: topic,
    };
  });
  if (blankTerm) {
    flashcards.unshift({
      front: `Fill in the blank: ${quizSource.replace(blankTerm, '______')}`,
      back: blankTerm,
      tag: `${topic} • Quiz`,
    });
  }

  return { slides, flashcards, topic };
}

export function buildScriptText(topic: string, slides: ReelSlide[]): string {
  const total = slides.reduce((s, x) => s + x.durationSec, 0);
  const header = `STUDY REEL SCRIPT: ${topic}\nTotal Duration: ${total.toFixed(1)}s | Slides: ${slides.length}\n${'='.repeat(48)}\n`;
  let cursor = 0;
  const body = slides
    .map((s) => {
      const start = cursor.toFixed(1);
      cursor += s.durationSec;
      const end = cursor.toFixed(1);
      return `[${start}s - ${end}s] (${s.badge}) ${s.title}\n${s.body}`;
    })
    .join('\n\n');
  return `${header}\n${body}\n`;
}
