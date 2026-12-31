export type EntityCategory =
  | 'API_KEY'
  | 'CREDIT_CARD'
  | 'GSTIN'
  | 'PAN'
  | 'AADHAAR'
  | 'IFSC'
  | 'UPI'
  | 'BANK_ACCT'
  | 'EMAIL'
  | 'PHONE'
  | 'IPV4'
  | 'URL'
  | 'AMOUNT'
  | 'COMPANY'
  | 'PERSON'
  | 'CUSTOM';

export type PlaceholderStyle = 'friendly' | 'typed';

export interface CustomRule {
  id: string;
  label: string;
  pattern: string;
  isRegex: boolean;
  caseSensitive: boolean;
  enabled: boolean;
}

export interface DetectedSpan {
  start: number;
  end: number;
  value: string;
  category: EntityCategory;
  ruleLabel?: string;
}

export interface VaultEntry {
  id: string;
  placeholder: string;
  original: string;
  normalized: string;
  category: EntityCategory;
  count: number;
  enabled: boolean;
}

export interface SanitizeResult {
  sanitizedText: string;
  spans: DetectedSpan[];
  vault: VaultEntry[];
}

export interface RestoreResult {
  restoredText: string;
  restoredCount: number;
  usedPlaceholders: { placeholder: string; original: string; category: EntityCategory; count: number }[];
  unknownPlaceholders: string[];
}

export const CATEGORY_META: Record<
  EntityCategory,
  { label: string; short: string; color: string; bgClass: string; textClass: string; priority: number }
> = {
  API_KEY: { label: 'API Keys / Tokens', short: 'KEY', color: '#f43f5e', bgClass: 'bg-rose-500/20 border-rose-500/40', textClass: 'text-rose-400', priority: 100 },
  CREDIT_CARD: { label: 'Credit Cards (Luhn)', short: 'CARD', color: '#ef4444', bgClass: 'bg-red-500/20 border-red-500/40', textClass: 'text-red-400', priority: 98 },
  GSTIN: { label: 'GSTIN', short: 'GSTIN', color: '#f97316', bgClass: 'bg-orange-500/20 border-orange-500/40', textClass: 'text-orange-400', priority: 95 },
  PAN: { label: 'PAN Card', short: 'PAN', color: '#fb923c', bgClass: 'bg-orange-500/20 border-orange-500/40', textClass: 'text-orange-300', priority: 94 },
  AADHAAR: { label: 'Aadhaar Number', short: 'AADHAAR', color: '#eab308', bgClass: 'bg-yellow-500/20 border-yellow-500/40', textClass: 'text-yellow-400', priority: 92 },
  IFSC: { label: 'IFSC Code', short: 'IFSC', color: '#f59e0b', bgClass: 'bg-amber-500/20 border-amber-500/40', textClass: 'text-amber-400', priority: 90 },
  BANK_ACCT: { label: 'Bank Account', short: 'ACCT', color: '#d97706', bgClass: 'bg-amber-500/20 border-amber-500/40', textClass: 'text-amber-300', priority: 89 },
  UPI: { label: 'UPI ID', short: 'UPI', color: '#14b8a6', bgClass: 'bg-teal-500/20 border-teal-500/40', textClass: 'text-teal-400', priority: 88 },
  EMAIL: { label: 'Email Address', short: 'EMAIL', color: '#06b6d4', bgClass: 'bg-cyan-500/20 border-cyan-500/40', textClass: 'text-cyan-400', priority: 86 },
  PHONE: { label: 'Phone Number', short: 'PHONE', color: '#0ea5e9', bgClass: 'bg-sky-500/20 border-sky-500/40', textClass: 'text-sky-400', priority: 84 },
  URL: { label: 'URL / Domain', short: 'URL', color: '#3b82f6', bgClass: 'bg-blue-500/20 border-blue-500/40', textClass: 'text-blue-400', priority: 82 },
  IPV4: { label: 'IPv4 Address', short: 'IP', color: '#6366f1', bgClass: 'bg-indigo-500/20 border-indigo-500/40', textClass: 'text-indigo-400', priority: 80 },
  AMOUNT: { label: 'Currency Amount', short: 'AMOUNT', color: '#10b981', bgClass: 'bg-emerald-500/20 border-emerald-500/40', textClass: 'text-emerald-400', priority: 76 },
  COMPANY: { label: 'Company / Org', short: 'COMPANY', color: '#8b5cf6', bgClass: 'bg-violet-500/20 border-violet-500/40', textClass: 'text-violet-400', priority: 72 },
  PERSON: { label: 'Person Name', short: 'PERSON', color: '#a855f7', bgClass: 'bg-purple-500/20 border-purple-500/40', textClass: 'text-purple-400', priority: 68 },
  CUSTOM: { label: 'Custom Rule', short: 'TERM', color: '#ec4899', bgClass: 'bg-pink-500/20 border-pink-500/40', textClass: 'text-pink-400', priority: 105 },
};

export const ALL_CATEGORIES: EntityCategory[] = [
  'API_KEY',
  'CREDIT_CARD',
  'GSTIN',
  'PAN',
  'AADHAAR',
  'IFSC',
  'BANK_ACCT',
  'UPI',
  'EMAIL',
  'PHONE',
  'IPV4',
  'URL',
  'AMOUNT',
  'COMPANY',
  'PERSON',
  'CUSTOM',
];

export const DEFAULT_ENABLED_CATEGORIES: Record<EntityCategory, boolean> = Object.fromEntries(
  ALL_CATEGORIES.map((c) => [c, true])
) as Record<EntityCategory, boolean>;

export function passesLuhn(raw: string): boolean {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

const PERSON_STOPWORDS = new Set([
  'the', 'this', 'that', 'dear', 'hello', 'team', 'please', 'thank', 'thanks', 'best', 'warm',
  'kind', 'india', 'indian', 'mumbai', 'delhi', 'bengaluru', 'bangalore', 'pune', 'chennai',
  'hyderabad', 'kolkata', 'agreement', 'service', 'services', 'master', 'privacy', 'policy',
  'terms', 'payment', 'invoice', 'tax', 'gst', 'account', 'bank', 'branch', 'notice', 'dated',
  'signed', 'between', 'subject', 'client', 'vendor', 'supplier', 'partner', 'director',
  'executive', 'chief', 'confidential', 'proprietary', 'local', 'studio', 'project', 'review',
  'private', 'limited', 'solutions', 'technologies', 'ventures', 'enterprises', 'holdings',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september',
  'october', 'november', 'december', 'united', 'states', 'new', 'york', 'san', 'francisco',
  'api', 'key', 'token', 'bearer', 'credit', 'card', 'visa', 'mastercard', 'rupay',
]);

function indexToAlpha(index: number): string {
  let n = index;
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeEntity(value: string, category: EntityCategory): string {
  const trimmed = value.trim().replace(/\s+/g, ' ');
  if (category === 'CREDIT_CARD' || category === 'AADHAAR' || category === 'PHONE' || category === 'BANK_ACCT') {
    return trimmed.replace(/[\s-]/g, '');
  }
  if (category === 'API_KEY') return trimmed;
  return trimmed.toLowerCase();
}

export function detectEntities(
  text: string,
  enabledCategories: Record<EntityCategory, boolean>,
  customRules: CustomRule[] = []
): DetectedSpan[] {
  const rawSpans: DetectedSpan[] = [];

  const pushRegex = (rx: RegExp, category: EntityCategory, filter?: (m: RegExpExecArray) => DetectedSpan | null) => {
    if (!enabledCategories[category]) return;
    const flags = rx.flags.includes('g') ? rx.flags : rx.flags + 'g';
    const re = new RegExp(rx.source, flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      if (filter) {
        const res = filter(m);
        if (res) rawSpans.push(res);
      } else {
        rawSpans.push({ start: m.index, end: m.index + m[0].length, value: m[0], category });
      }
    }
  };

  // Custom rules (highest priority)
  if (enabledCategories.CUSTOM) {
    for (const rule of customRules) {
      if (!rule.enabled || !rule.pattern.trim()) continue;
      try {
        const flags = rule.caseSensitive ? 'g' : 'gi';
        const src = rule.isRegex ? rule.pattern : `\\b${escapeRegExp(rule.pattern.trim())}\\b`;
        const re = new RegExp(src, flags);
        let m: RegExpExecArray | null;
        while ((m = re.exec(text)) !== null) {
          if (m[0].length === 0) {
            re.lastIndex++;
            continue;
          }
          rawSpans.push({
            start: m.index,
            end: m.index + m[0].length,
            value: m[0],
            category: 'CUSTOM',
            ruleLabel: rule.label || 'TERM',
          });
        }
      } catch {
        // ignore invalid user regex gracefully
      }
    }
  }

  // API keys / secrets / JWTs / bearer tokens
  pushRegex(
    /\b(?:sk-(?:proj-|live-|test-)?[A-Za-z0-9_-]{18,}|pk_(?:live|test)_[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{22,}|xox[bpars]-[A-Za-z0-9-]{16,}|AIza[0-9A-Za-z_-]{28,}|eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{10,})\b/g,
    'API_KEY'
  );
  pushRegex(/Bearer\s+([A-Za-z0-9._~+/-]{20,}=*)/g, 'API_KEY', (m) => {
    const token = m[1];
    const start = m.index + m[0].indexOf(token);
    return { start, end: start + token.length, value: token, category: 'API_KEY' };
  });

  // Credit cards (validated with Luhn checksum!)
  pushRegex(/\b(?:\d[ -]?){13,18}\d\b/g, 'CREDIT_CARD', (m) => {
    const val = m[0].trim();
    if (!passesLuhn(val)) return null;
    return { start: m.index, end: m.index + m[0].length, value: val, category: 'CREDIT_CARD' };
  });

  // GSTIN, PAN, IFSC, Aadhaar
  pushRegex(/\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g, 'GSTIN');
  pushRegex(/\b[A-Z]{5}\d{4}[A-Z]\b/g, 'PAN');
  pushRegex(/\b[A-Z]{4}0[A-Z0-9]{6}\b/g, 'IFSC');
  pushRegex(/\b[2-9]\d{3}[\s-]\d{4}[\s-]\d{4}\b|\b[2-9]\d{11}\b/g, 'AADHAAR');

  // Contextual Bank Account numbers
  pushRegex(
    /(?:a\/c|acct|account|acc\s*no\.?|account\s*number|bank\s*account)\s*[:#-]?\s*([0-9][0-9\s-]{7,18}[0-9])/gi,
    'BANK_ACCT',
    (m) => {
      const acct = m[1].trim();
      const digits = acct.replace(/\D/g, '');
      if (digits.length < 9 || digits.length > 18) return null;
      const idx = m.index + m[0].lastIndexOf(acct);
      return { start: idx, end: idx + acct.length, value: acct, category: 'BANK_ACCT' };
    }
  );

  // UPI, Email, Phone
  pushRegex(
    /\b[a-zA-Z0-9._-]{2,}@(?:okaxis|okhdfcbank|okicici|oksbi|ybl|ibl|axl|paytm|upi|apl|fbl)\b/gi,
    'UPI'
  );
  pushRegex(/\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[A-Za-z]{2,}\b/g, 'EMAIL');
  pushRegex(
    /(?:\+91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}\b|\+\d{1,3}[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g,
    'PHONE',
    (m) => {
      const val = m[0].trim();
      const digits = val.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 15) return null;
      return { start: m.index, end: m.index + val.length, value: val, category: 'PHONE' };
    }
  );

  // URLs and IPv4
  pushRegex(/https?:\/\/[^\s<>)"'`,;]+/gi, 'URL', (m) => {
    const clean = m[0].replace(/[.)]+$/, '');
    return { start: m.index, end: m.index + clean.length, value: clean, category: 'URL' };
  });
  pushRegex(/\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g, 'IPV4');

  // Amounts (INR / USD / EUR / GBP)
  pushRegex(
    /(?:₹|Rs\.?|INR|\$|USD|€|EUR|£|GBP)\s*[\d,]+(?:\.\d{1,2})?(?:\s*(?:Cr|Crores?|L|Lakhs?|K|M|B|million|billion))?\b/gi,
    'AMOUNT'
  );

  // Company names via legal suffixes
  pushRegex(
    /\b([A-Z][A-Za-z0-9&'.-]*(?:\s+[A-Z][A-Za-z0-9&'.-]*){0,4}\s+(?:Pvt\.?\s+Ltd\.?|Private\s+Limited|Public\s+Limited|LLP|Ltd\.?|Limited|Inc\.?|LLC|Corp\.?|Corporation|GmbH|PLC|Co\.))\b/g,
    'COMPANY',
    (m) => {
      const trimmed = m[1].trim();
      // avoid leading filler words
      const cleaned = trimmed.replace(/^(?:Between|From|With|To|For|And|By|The|At|Of|Via)\s+/i, '');
      const offset = m[1].length - cleaned.length;
      if (cleaned.split(/\s+/).length < 2) return null;
      return {
        start: m.index + offset,
        end: m.index + offset + cleaned.length,
        value: cleaned,
        category: 'COMPANY',
      };
    }
  );

  // Person names (salutations / contextual labels + 2-3 capitalized words)
  pushRegex(
    /\b(?:Mr\.?|Ms\.?|Mrs\.?|Dr\.?|Prof\.?|CA|Adv\.?)\s+([A-Z][a-z]{1,20}(?:\s+[A-Z][a-z]{1,20}){1,2})\b/g,
    'PERSON',
    (m) => {
      const name = m[1].trim();
      if (name.split(/\s+/).every((w) => PERSON_STOPWORDS.has(w.toLowerCase()))) return null;
      const idx = m.index + m[0].indexOf(name);
      return { start: idx, end: idx + name.length, value: name, category: 'PERSON' };
    }
  );

  pushRegex(
    /(?:(?:Signed by|Prepared by|Approved by|Attention|Attn|Contact|Owner|Author|Director|Founder|CEO|CTO|CFO|Manager|Client|Regards|Thanks|Sincerely|From|To|Cc)\s*[:,-]?\s+)([A-Z][a-z]{2,18}\s+[A-Z][a-z]{2,18})\b/g,
    'PERSON',
    (m) => {
      const name = m[1].trim();
      const parts = name.toLowerCase().split(/\s+/);
      if (parts.some((p) => PERSON_STOPWORDS.has(p))) return null;
      const idx = m.index + m[0].lastIndexOf(name);
      return { start: idx, end: idx + name.length, value: name, category: 'PERSON' };
    }
  );

  // Resolve overlapping spans: highest priority, then longest span, then earliest start
  rawSpans.sort((a, b) => {
    const pa = CATEGORY_META[a.category].priority;
    const pb = CATEGORY_META[b.category].priority;
    if (pa !== pb) return pb - pa;
    const la = a.end - a.start;
    const lb = b.end - b.start;
    if (la !== lb) return lb - la;
    return a.start - b.start;
  });

  const accepted: DetectedSpan[] = [];
  for (const span of rawSpans) {
    const overlaps = accepted.some((a) => span.start < a.end && span.end > a.start);
    if (!overlaps) accepted.push(span);
  }
  accepted.sort((a, b) => a.start - b.start);
  return accepted;
}

export function buildVaultAndSanitize(
  text: string,
  spans: DetectedSpan[],
  style: PlaceholderStyle = 'friendly',
  disabledKeys: Set<string> = new Set()
): SanitizeResult {
  const byKey = new Map<string, VaultEntry>();
  const counters: Partial<Record<EntityCategory, number>> = {};
  const spanPlaceholders = new Map<DetectedSpan, string>();

  const makePlaceholder = (category: EntityCategory, idx: number, ruleLabel?: string): string => {
    if (category === 'CUSTOM') {
      const tag = (ruleLabel || 'TERM').toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 12) || 'TERM';
      return `[${tag}_${idx + 1}]`;
    }
    if (style === 'friendly') {
      if (category === 'COMPANY') return `[CLIENT_${indexToAlpha(idx)}]`;
      if (category === 'PERSON') return `[PERSON_${indexToAlpha(idx)}]`;
    }
    return `[${CATEGORY_META[category].short}_${idx + 1}]`;
  };

  for (const span of spans) {
    const norm = `${span.category}::${normalizeEntity(span.value, span.category)}`;
    let entry = byKey.get(norm);
    if (!entry) {
      const nextIdx = counters[span.category] ?? 0;
      counters[span.category] = nextIdx + 1;
      const placeholder = makePlaceholder(span.category, nextIdx, span.ruleLabel);
      entry = {
        id: norm,
        placeholder,
        original: span.value,
        normalized: normalizeEntity(span.value, span.category),
        category: span.category,
        count: 1,
        enabled: !disabledKeys.has(norm),
      };
      byKey.set(norm, entry);
    } else {
      entry.count += 1;
    }
    if (entry.enabled) {
      spanPlaceholders.set(span, entry.placeholder);
    }
  }

  // Reconstruct sanitized text cleanly from sorted spans
  let out = '';
  let cursor = 0;
  for (const span of spans) {
    const ph = spanPlaceholders.get(span);
    if (!ph) continue;
    out += text.slice(cursor, span.start) + ph;
    cursor = span.end;
  }
  out += text.slice(cursor);

  return {
    sanitizedText: out,
    spans,
    vault: Array.from(byKey.values()),
  };
}

export function restoreAiResponse(responseText: string, vault: VaultEntry[]): RestoreResult {
  const active = vault.filter((v) => v.enabled);
  const byPlaceholder = new Map<string, VaultEntry>();
  for (const entry of active) {
    byPlaceholder.set(entry.placeholder.toUpperCase(), entry);
  }

  const usedCounts = new Map<string, { entry: VaultEntry; count: number }>();
  const unknownSet = new Set<string>();
  let restoredCount = 0;

  // Match [TAG_1] or [ TAG_1 ] style placeholders
  const restoredText = responseText.replace(/\[\s*([A-Z][A-Z0-9_]{1,20})\s*\]/gi, (full, inner: string) => {
    const key = `[${inner.toUpperCase()}]`;
    const entry = byPlaceholder.get(key);
    if (!entry) {
      if (/_([0-9]+|[A-Z]{1,2})$/i.test(inner)) {
        unknownSet.add(full);
      }
      return full;
    }
    restoredCount += 1;
    const prev = usedCounts.get(entry.id);
    if (prev) prev.count += 1;
    else usedCounts.set(entry.id, { entry, count: 1 });
    return entry.original;
  });

  return {
    restoredText,
    restoredCount,
    usedPlaceholders: Array.from(usedCounts.values()).map(({ entry, count }) => ({
      placeholder: entry.placeholder,
      original: entry.original,
      category: entry.category,
      count,
    })),
    unknownPlaceholders: Array.from(unknownSet),
  };
}

// Web Crypto AES-GCM Vault Encryption / Decryption (100% browser RAM)
function bufToB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function b64ToBuf(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 120_000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptVaultJson(vault: VaultEntry[], passphrase: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const key = await deriveKey(passphrase, salt);
  const payload = new TextEncoder().encode(JSON.stringify({ version: 1, createdAt: new Date().toISOString(), vault }));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, payload);
  return JSON.stringify(
    {
      format: 'ai-firewall-vault-encrypted',
      version: 1,
      kdf: 'PBKDF2-SHA256-120000',
      cipher: 'AES-256-GCM',
      salt: bufToB64(salt),
      iv: bufToB64(iv),
      data: bufToB64(cipher),
    },
    null,
    2
  );
}

export async function decryptOrParseVaultJson(
  rawJson: string,
  passphrase?: string
): Promise<{ vault: VaultEntry[]; encrypted: boolean }> {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  if (parsed.format === 'ai-firewall-vault-encrypted') {
    if (!passphrase) throw new Error('Passphrase required to unlock encrypted vault.');
    const salt = b64ToBuf(String(parsed.salt));
    const iv = b64ToBuf(String(parsed.iv));
    const data = b64ToBuf(String(parsed.data));
    const key = await deriveKey(passphrase, salt);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    const decoded = JSON.parse(new TextDecoder().decode(plainBuf)) as { vault: VaultEntry[] };
    if (!Array.isArray(decoded.vault)) throw new Error('Invalid decrypted vault payload.');
    return { vault: decoded.vault, encrypted: true };
  }
  if (Array.isArray(parsed.vault)) {
    return { vault: parsed.vault as VaultEntry[], encrypted: false };
  }
  if (Array.isArray(parsed)) {
    return { vault: parsed as VaultEntry[], encrypted: false };
  }
  throw new Error('Unrecognized vault JSON format.');
}

export const DEMO_CONFIDENTIAL_DOCUMENT = `MASTER SERVICES AGREEMENT & INCIDENT ESCALATION TICKET

Client: Kaveri Tech Solutions Pvt Ltd (GSTIN: 29AABCK1234M1Z2)
Vendor: Deccan Cloud Ventures LLP (GSTIN: 27AAACD9876K1Z8)
Attn: Vikramaditya Rao | Email: vikram.rao@kaveritech.in | Phone: +91 9845012345
Secondary Contact: Dr. Meera Nair (meera.nair@deccancloud.io, +1-415-555-0198)

1. Commercial Terms
Annual retainer fee is ₹ 18,50,000.00 (USD $22,400.00 equivalent) billed quarterly.
Tax ID / PAN: AABCK1234M | Signatory Aadhaar: 4821 7390 6124
Wire instructions — Bank Account: 00451982034172 | IFSC: HDFC0001234 | UPI: kaveritech@okhdfcbank
Backup corporate Visa card on file: 4532 0151 1283 0366

2. Staging Incident Context (Ticket #SEC-402)
Production webhook failed from gateway IP 103.24.18.92 while calling https://internal-billing.kaveritech.in/v2/invoices.
Please rotate the leaked OpenAI key sk-proj-9A8b7C6d5E4f3G2h1J0kLmNoPqRsTuVw and check AWS key AKIAIOSFODNN7EXAMPLE immediately.
Do NOT mention Project Trident in any external reply.

Regards,
Rohan Kulkarni
Director of Engineering, Kaveri Tech Solutions Pvt Ltd`;

export const DEMO_AI_RESPONSE_TEMPLATE = `Here is a concise, executive-ready review of your agreement between [CLIENT_A] and [CLIENT_B]:

1. **Key Parties & Contacts**: Notify [PERSON_A] ([EMAIL_1], [PHONE_1]) and loop in [PERSON_B] ([EMAIL_2]) before signing.
2. **Payment Verification**: Confirm the [AMOUNT_1] ([AMOUNT_2]) quarterly retainer matches the purchase order, and avoid sending corporate card [CARD_1] or bank account [ACCT_1] / [IFSC_1] over plain email.
3. **Security Remediation (Urgent)**:
   - Revoke [KEY_1] and [KEY_2] immediately.
   - Restrict ingress on [IP_1] and move [URL_1] behind mTLS.
   - Keep tax identifiers ([GSTIN_1], [PAN_1], [AADHAAR_1]) out of support tickets.
4. **Next Step**: Have [PERSON_C] sign off internally before discussing [TERM_1].`;
