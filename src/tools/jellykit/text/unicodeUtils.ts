export interface CodepointInfo {
  index: number;
  char: string;
  display: string;
  codePointHex: string;
  codePointDec: number;
  utf8Hex: string;
  htmlEntity: string;
  category: string;
  flag: 'normal' | 'invisible' | 'bidi' | 'homoglyph' | 'control';
  note?: string;
}

const INVISIBLE_NAMES: Record<number, string> = {
  0x00a0: 'NO-BREAK SPACE',
  0x00ad: 'SOFT HYPHEN',
  0x180e: 'MONGOLIAN VOWEL SEPARATOR',
  0x200b: 'ZERO WIDTH SPACE',
  0x200c: 'ZERO WIDTH NON-JOINER',
  0x200d: 'ZERO WIDTH JOINER',
  0x2060: 'WORD JOINER',
  0x2063: 'INVISIBLE SEPARATOR',
  0xfeff: 'BYTE ORDER MARK / ZWNBSP',
};

const BIDI_CODES = new Set([0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069]);

// Common Cyrillic / Greek lookalikes mapped to ASCII equivalents
const HOMOGLYPHS: Record<number, string> = {
  0x0430: 'a (Cyrillic)',
  0x0435: 'e (Cyrillic)',
  0x043e: 'o (Cyrillic)',
  0x0440: 'p (Cyrillic)',
  0x0441: 'c (Cyrillic)',
  0x0443: 'y (Cyrillic)',
  0x0445: 'x (Cyrillic)',
  0x0410: 'A (Cyrillic)',
  0x0412: 'B (Cyrillic)',
  0x0415: 'E (Cyrillic)',
  0x041a: 'K (Cyrillic)',
  0x041c: 'M (Cyrillic)',
  0x041d: 'H (Cyrillic)',
  0x041e: 'O (Cyrillic)',
  0x0420: 'P (Cyrillic)',
  0x0421: 'C (Cyrillic)',
  0x0422: 'T (Cyrillic)',
  0x0425: 'X (Cyrillic)',
  0x0391: 'A (Greek)',
  0x0392: 'B (Greek)',
  0x0395: 'E (Greek)',
  0x039f: 'O (Greek)',
  0x03bf: 'o (Greek)',
};

const encoder = new TextEncoder();

export function inspectUnicodeString(text: string, maxChars = 400): {
  items: CodepointInfo[];
  truncated: boolean;
  suspiciousCount: number;
  utf8BytesTotal: number;
} {
  const codepoints = Array.from(text);
  const utf8BytesTotal = encoder.encode(text).length;
  let suspiciousCount = 0;

  const slice = codepoints.slice(0, maxChars);
  const items: CodepointInfo[] = slice.map((ch, index) => {
    const cp = ch.codePointAt(0) ?? 0;
    const hex = `U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
    const utf8 = Array.from(encoder.encode(ch))
      .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
      .join(' ');

    let flag: CodepointInfo['flag'] = 'normal';
    let category = 'Printable';
    let note: string | undefined;
    let display = ch;

    if (BIDI_CODES.has(cp)) {
      flag = 'bidi';
      category = 'BiDi Control';
      note = 'Potentially dangerous direction override';
      display = `[${hex}]`;
      suspiciousCount++;
    } else if (INVISIBLE_NAMES[cp]) {
      flag = 'invisible';
      category = 'Invisible / Format';
      note = INVISIBLE_NAMES[cp];
      display = `[${hex}]`;
      suspiciousCount++;
    } else if (HOMOGLYPHS[cp]) {
      flag = 'homoglyph';
      category = 'Homoglyph';
      note = `Looks like ${HOMOGLYPHS[cp]}`;
      suspiciousCount++;
    } else if (cp < 0x20 || cp === 0x7f) {
      if (cp === 0x0a) {
        display = '↵';
        category = 'Line Feed';
      } else if (cp === 0x09) {
        display = '→';
        category = 'Tab';
      } else if (cp === 0x0d) {
        display = '⏎';
        category = 'Carriage Return';
      } else {
        flag = 'control';
        category = 'ASCII Control';
        display = `[${hex}]`;
        suspiciousCount++;
      }
    } else if (cp === 0x20) {
      display = '·';
      category = 'Space';
    } else if (cp <= 0x7e) {
      category = /[A-Za-z]/.test(ch) ? 'ASCII Letter' : /[0-9]/.test(ch) ? 'ASCII Digit' : 'ASCII Symbol';
    } else if (cp >= 0x0900 && cp <= 0x097f) {
      category = 'Devanagari';
    } else if (cp >= 0x2800 && cp <= 0x28ff) {
      category = 'Braille';
    } else if (cp >= 0x1f300) {
      category = 'Emoji / Ext';
    } else {
      category = 'Unicode';
    }

    return {
      index,
      char: ch,
      display,
      codePointHex: hex,
      codePointDec: cp,
      utf8Hex: utf8,
      htmlEntity: `&#${cp};`,
      category,
      flag,
      note,
    };
  });

  return {
    items,
    truncated: codepoints.length > maxChars,
    suspiciousCount,
    utf8BytesTotal,
  };
}

const HOMOGLYPH_TO_ASCII: Record<number, string> = {
  0x0430: 'a', 0x0435: 'e', 0x043e: 'o', 0x0440: 'p', 0x0441: 'c', 0x0443: 'y', 0x0445: 'x',
  0x0410: 'A', 0x0412: 'B', 0x0415: 'E', 0x041a: 'K', 0x041c: 'M', 0x041d: 'H', 0x041e: 'O',
  0x0420: 'P', 0x0421: 'C', 0x0422: 'T', 0x0425: 'X', 0x0391: 'A', 0x0392: 'B', 0x0395: 'E',
  0x039f: 'O', 0x03bf: 'o',
};

export function stripSuspiciousUnicode(text: string): { cleaned: string; removed: number; normalized: number } {
  let removed = 0;
  let normalized = 0;
  let cleaned = '';

  for (const ch of Array.from(text)) {
    const cp = ch.codePointAt(0) ?? 0;
    if (BIDI_CODES.has(cp) || (INVISIBLE_NAMES[cp] && cp !== 0x00a0) || (cp < 0x20 && cp !== 0x0a && cp !== 0x09 && cp !== 0x0d) || cp === 0x7f) {
      removed++;
      continue;
    }
    if (cp === 0x00a0) {
      cleaned += ' ';
      normalized++;
      continue;
    }
    if (HOMOGLYPH_TO_ASCII[cp]) {
      cleaned += HOMOGLYPH_TO_ASCII[cp];
      normalized++;
      continue;
    }
    cleaned += ch;
  }
  return { cleaned, removed, normalized };
}

export function wrapToColumn(text: string, width = 72): string {
  const safeWidth = Math.max(16, Math.min(160, width));
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((para) => {
      const words = para.replace(/\n/g, ' ').split(/\s+/).filter(Boolean);
      const lines: string[] = [];
      let cur = '';
      for (const w of words) {
        if (!cur) cur = w;
        else if (cur.length + 1 + w.length <= safeWidth) cur += ` ${w}`;
        else {
          lines.push(cur);
          cur = w;
        }
      }
      if (cur) lines.push(cur);
      return lines.join('\n');
    })
    .join('\n\n');
}

export function unwrapParagraphs(text: string): string {
  return text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim())
    .join('\n\n');
}

export function toSmartQuotes(text: string): string {
  return text
    .replace(/---/g, '—')
    .replace(/--/g, '–')
    .replace(/\.\.\./g, '…')
    .replace(/(^|[\s(\[{—–])"/g, '$1\u201C')
    .replace(/"/g, '\u201D')
    .replace(/(^|[\s(\[{—–])'/g, '$1\u2018')
    .replace(/'/g, '\u2019');
}

export function toStraightQuotes(text: string): string {
  return text
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/—/g, '---')
    .replace(/–/g, '--')
    .replace(/…/g, '...');
}

export function extractAcronyms(text: string): { term: string; count: number }[] {
  const counts = new Map<string, number>();
  const matches = text.match(/\b[A-Z]{2,}(?:\/[A-Z]{2,})?\b/g) ?? [];
  for (const m of matches) counts.set(m, (counts.get(m) ?? 0) + 1);
  return Array.from(counts.entries())
    .map(([term, count]) => ({ term, count }))
    .sort((a, b) => b.count - a.count || a.term.localeCompare(b.term));
}

// English Grade-1 Braille mapping
const BRAILLE_MAP: Record<string, string> = {
  a: '⠁', b: '⠃', c: '⠉', d: '⠙', e: '⠑', f: '⠋', g: '⠛', h: '⠓', i: '⠊', j: '⠚',
  k: '⠅', l: '⠇', m: '⠍', n: '⠝', o: '⠕', p: '⠏', q: '⠟', r: '⠗', s: '⠎', t: '⠞',
  u: '⠥', v: '⠧', w: '⠺', x: '⠭', y: '⠽', z: '⠵',
  ',': '⠂', ';': '⠆', ':': '⠒', '.': '⠲', '!': '⠖', '?': '⠦', '-': '⠤',
  '(': '⠶', ')': '⠶', "'": '⠄', '/': '⠌',
};

const DIGIT_TO_LETTER: Record<string, string> = {
  '1': 'a', '2': 'b', '3': 'c', '4': 'd', '5': 'e',
  '6': 'f', '7': 'g', '8': 'h', '9': 'i', '0': 'j',
};

const LETTER_TO_DIGIT: Record<string, string> = Object.fromEntries(
  Object.entries(DIGIT_TO_LETTER).map(([d, l]) => [l, d])
);

const BRAILLE_TO_CHAR: Record<string, string> = Object.fromEntries(
  Object.entries(BRAILLE_MAP).map(([ch, br]) => [br, ch])
);

export function textToBraille(text: string): string {
  let out = '';
  let inNumber = false;
  for (const ch of text) {
    if (ch >= '0' && ch <= '9') {
      if (!inNumber) {
        out += '⠼';
        inNumber = true;
      }
      out += BRAILLE_MAP[DIGIT_TO_LETTER[ch]] ?? ch;
    } else if (ch >= 'A' && ch <= 'Z') {
      inNumber = false;
      out += '⠠' + (BRAILLE_MAP[ch.toLowerCase()] ?? ch);
    } else if (ch >= 'a' && ch <= 'z') {
      inNumber = false;
      out += BRAILLE_MAP[ch] ?? ch;
    } else if (ch === ' ') {
      inNumber = false;
      out += ' ';
    } else if (ch === '\n') {
      inNumber = false;
      out += '\n';
    } else {
      if (ch !== '.' && ch !== ',') inNumber = false;
      out += BRAILLE_MAP[ch] ?? ch;
    }
  }
  return out;
}

export function brailleToText(braille: string): string {
  let out = '';
  let capNext = false;
  let inNumber = false;
  for (const ch of Array.from(braille)) {
    if (ch === '⠠') {
      capNext = true;
      continue;
    }
    if (ch === '⠼') {
      inNumber = true;
      continue;
    }
    if (ch === ' ' || ch === '\n') {
      inNumber = false;
      capNext = false;
      out += ch;
      continue;
    }
    const base = BRAILLE_TO_CHAR[ch];
    if (!base) {
      out += ch;
      continue;
    }
    if (inNumber && LETTER_TO_DIGIT[base]) {
      out += LETTER_TO_DIGIT[base];
    } else if (capNext) {
      out += base.toUpperCase();
      capNext = false;
    } else {
      inNumber = false;
      out += base;
    }
  }
  return out;
}

export interface CitationInput {
  type: 'book' | 'article' | 'website' | 'video';
  authors: string; // comma-separated "Last, First" or "First Last"
  title: string;
  container: string;
  year: string;
  volume: string;
  issue: string;
  pages: string;
  publisher: string;
  url: string;
  doi: string;
  accessDate: string;
}

export function formatCitations(c: CitationInput): { apa: string; mla: string; chicago: string; bibtex: string } {
  const authorList = c.authors
    .split(';')
    .map((a) => a.trim())
    .filter(Boolean);
  const authStr = authorList.length > 0 ? authorList.join(', ') : 'Anonymous';
  const yr = c.year.trim() || 'n.d.';
  const title = c.title.trim() || 'Untitled Work';
  const cont = c.container.trim();
  const volIssue = c.volume ? (c.issue ? `${c.volume}(${c.issue})` : c.volume) : '';
  const doiOrUrl = c.doi ? `https://doi.org/${c.doi.replace(/^https?:\/\/doi\.org\//i, '')}` : c.url.trim();
  const keyAuthor = (authorList[0] ?? 'ref').replace(/[^A-Za-z]/g, '').toLowerCase() || 'ref';
  const bibKey = `${keyAuthor}${yr.replace(/[^0-9]/g, '') || 'nd'}`;

  const apa = [
    `${authStr} (${yr}).`,
    c.type === 'article' ? `${title}.` : `*${title}*.`,
    cont ? (c.type === 'article' ? `*${cont}*${volIssue ? `, ${volIssue}` : ''}${c.pages ? `, ${c.pages}` : ''}.` : `${cont}.`) : '',
    c.publisher ? `${c.publisher}.` : '',
    doiOrUrl,
  ]
    .filter(Boolean)
    .join(' ');

  const mla = [
    `${authStr}.`,
    c.type === 'article' || c.type === 'website' ? `"${title}."` : `*${title}*,`,
    cont ? `*${cont}*,` : '',
    c.volume ? `vol. ${c.volume},` : '',
    c.issue ? `no. ${c.issue},` : '',
    yr !== 'n.d.' ? `${yr},` : '',
    c.pages ? `pp. ${c.pages}.` : '',
    c.publisher ? `${c.publisher}.` : '',
    doiOrUrl ? `${doiOrUrl}.` : '',
    c.accessDate ? `Accessed ${c.accessDate}.` : '',
  ]
    .filter(Boolean)
    .join(' ');

  const chicago = [
    `${authStr}.`,
    `${yr}.`,
    c.type === 'article' || c.type === 'website' ? `"${title}."` : `*${title}*.`,
    cont ? `*${cont}*` : '',
    volIssue ? `${volIssue}${c.pages ? `: ${c.pages}` : ''}.` : c.pages ? `${c.pages}.` : '',
    c.publisher ? `${c.publisher}.` : '',
    doiOrUrl,
  ]
    .filter(Boolean)
    .join(' ');

  const bibType = c.type === 'book' ? 'book' : c.type === 'article' ? 'article' : 'misc';
  const bibFields = [
    `  author = {${authStr}}`,
    `  title = {${title}}`,
    `  year = {${yr}}`,
    cont ? `  ${c.type === 'article' ? 'journal' : 'howpublished'} = {${cont}}` : '',
    c.volume ? `  volume = {${c.volume}}` : '',
    c.issue ? `  number = {${c.issue}}` : '',
    c.pages ? `  pages = {${c.pages}}` : '',
    c.publisher ? `  publisher = {${c.publisher}}` : '',
    c.doi ? `  doi = {${c.doi}}` : '',
    c.url ? `  url = {${c.url}}` : '',
  ]
    .filter(Boolean)
    .join(',\n');

  const bibtex = `@${bibType}{${bibKey},\n${bibFields}\n}`;
  return { apa, mla, chicago, bibtex };
}
