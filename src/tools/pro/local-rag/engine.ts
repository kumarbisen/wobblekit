import {
  computeLocalTextEmbedding,
  cosineSimilarity,
  generateSampleNotesText,
  generateSampleWhatsAppChat,
  readPdfPages,
} from '../../../core';

export interface RagChunk {
  id: string;
  source: string;
  sourceType: 'whatsapp' | 'markdown' | 'csv' | 'pdf' | 'text';
  text: string;
  date?: string;
  sender?: string;
  heading?: string;
  page?: number;
  entities: string[];
  topics: string[];
  embedding: number[];
}

export interface SearchHit {
  chunk: RagChunk;
  semanticScore: number;
  keywordScore: number;
  combinedScore: number;
  matchedTerms: string[];
}

export interface GraphNode {
  id: string;
  label: string;
  type: 'document' | 'person' | 'topic';
  weight: number;
  chunkIds: string[];
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  weight: number;
  kind: 'mentions' | 'contains' | 'cooccurs';
}

export interface KnowledgeGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface ExtractiveAnswer {
  summary: string;
  sentences: { text: string; sourceIndex: number; source: string; chunkId: string; score: number }[];
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'can', 'had', 'her', 'was', 'one', 'our',
  'out', 'day', 'get', 'has', 'him', 'his', 'how', 'its', 'may', 'new', 'now', 'old', 'see', 'two',
  'way', 'who', 'did', 'let', 'put', 'say', 'she', 'too', 'use', 'with', 'this', 'that', 'from',
  'they', 'have', 'been', 'will', 'would', 'there', 'their', 'what', 'about', 'which', 'when',
  'make', 'like', 'time', 'just', 'know', 'take', 'into', 'year', 'your', 'good', 'some', 'could',
  'them', 'other', 'than', 'then', 'look', 'only', 'come', 'over', 'also', 'back', 'after', 'work',
  'first', 'well', 'even', 'want', 'because', 'these', 'give', 'most', 'very', 'still', 'also',
  'hey', 'folks', 'team', 'good', 'morning', 'awesome', 'thank', 'thanks', 'today', 'yesterday',
  'tomorrow', 'shared', 'waiting', 'almost', 'remember', 'test', 'great', 'sure', 'okay', 'yeah',
]);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u0900-\u097f\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
}

function extractTopicsAndEntities(text: string, knownSender?: string): { entities: string[]; topics: string[] } {
  const entities = new Set<string>();
  if (knownSender) entities.add(knownSender.trim());

  // Capitalized multi-word phrases / proper nouns
  const capMatches = text.match(/\b[A-Z][a-zA-Z]{2,}(?:\s+[A-Z][a-zA-Z]{2,}){0,2}\b/g) ?? [];
  const skipCaps = new Set([
    'Good', 'Today', 'Yesterday', 'Tomorrow', 'Shared', 'Confirmed', 'Awesome', 'Executive',
    'Summary', 'Action', 'Items', 'Risks', 'Mitigations', 'Also', 'Please', 'Thanks', 'Welcome',
    'Still', 'Almost', 'Project', 'Prepare', 'Finalize', 'Benchmark', 'Mitigation',
  ]);
  for (const m of capMatches) {
    const clean = m.trim();
    if (clean.length < 3 || skipCaps.has(clean.split(' ')[0])) continue;
    if (/^(GST|PAN|UPI|OPFS|WebGPU|API|PDF|CSV|INR|RAM)/.test(clean) || clean.split(' ').length >= 1) {
      entities.add(clean);
    }
  }

  // Frequency-based topic keywords
  const freq = new Map<string, number>();
  for (const tok of tokenize(text)) {
    freq.set(tok, (freq.get(tok) ?? 0) + 1);
  }
  const topics = Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, 5)
    .map(([t]) => t);

  return { entities: Array.from(entities).slice(0, 6), topics };
}

function makeRawChunk(
  source: string,
  sourceType: RagChunk['sourceType'],
  text: string,
  meta: Partial<Pick<RagChunk, 'date' | 'sender' | 'heading' | 'page'>> = {},
  idx = 0
): RagChunk {
  const { entities, topics } = extractTopicsAndEntities(text, meta.sender);
  const emb = Array.from(computeLocalTextEmbedding(text));
  return {
    id: `${source}::${idx}::${Math.random().toString(36).slice(2, 7)}`,
    source,
    sourceType,
    text: text.trim(),
    ...meta,
    entities,
    topics,
    embedding: emb,
  };
}

export function parseWhatsAppExport(rawText: string, source: string): RagChunk[] {
  const lines = rawText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const msgRegexBracket = /^\[(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s*(\d{1,2}:\d{2}(?::\d{2})?(?:\s?[APMapm]{2})?)\]\s*([^:]+):\s*(.*)$/;
  const msgRegexDash = /^(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s*(\d{1,2}:\d{2}(?:\s?[APMapm]{2})?)\s*-\s*([^:]+):\s*(.*)$/;

  const messages: { date: string; time: string; sender: string; text: string }[] = [];
  for (const line of lines) {
    const m = line.match(msgRegexBracket) ?? line.match(msgRegexDash);
    if (m) {
      messages.push({ date: m[1], time: m[2], sender: m[3].trim(), text: m[4].trim() });
    } else if (messages.length > 0) {
      messages[messages.length - 1].text += ` ${line.trim()}`;
    }
  }

  if (messages.length === 0) return parsePlainText(rawText, source, 'whatsapp');

  // Group into compact conversational chunks (2-3 messages or same sender bursts)
  const chunks: RagChunk[] = [];
  let i = 0;
  while (i < messages.length) {
    const group = [messages[i]];
    const first = messages[i];
    i++;
    while (i < messages.length && group.length < 2 && messages[i].date === first.date) {
      group.push(messages[i]);
      i++;
    }
    const text = group.map((g) => `${g.sender}: ${g.text}`).join('\n');
    const senders = Array.from(new Set(group.map((g) => g.sender))).join(', ');
    chunks.push(
      makeRawChunk(
        source,
        'whatsapp',
        text,
        { date: first.date, sender: senders },
        chunks.length
      )
    );
  }
  return chunks;
}

export function parseMarkdownText(rawText: string, source: string): RagChunk[] {
  const sections = rawText.split(/(?=^#{1,3}\s+)/m).filter((s) => s.trim().length > 0);
  const chunks: RagChunk[] = [];
  for (const sec of sections) {
    const lines = sec.split(/\r?\n/);
    const headingMatch = lines[0]?.match(/^#{1,3}\s+(.*)$/);
    const heading = headingMatch ? headingMatch[1].trim() : undefined;
    const body = headingMatch ? lines.slice(1).join('\n').trim() : sec.trim();
    if (!body) continue;
    const paras = body.split(/\n{2,}/).filter((p) => p.trim().length > 10);
    if (paras.length <= 1) {
      chunks.push(makeRawChunk(source, 'markdown', `${heading ? `${heading}\n` : ''}${body}`, { heading }, chunks.length));
    } else {
      for (const p of paras) {
        chunks.push(makeRawChunk(source, 'markdown', `${heading ? `[${heading}] ` : ''}${p.trim()}`, { heading }, chunks.length));
      }
    }
  }
  return chunks.length > 0 ? chunks : parsePlainText(rawText, source, 'markdown');
}

export function parseCsvText(rawText: string, source: string): RagChunk[] {
  const lines = rawText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return parsePlainText(rawText, source, 'csv');
  const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
  const chunks: RagChunk[] = [];
  const batchSize = 3;
  for (let i = 1; i < lines.length; i += batchSize) {
    const rows = lines.slice(i, i + batchSize).map((line) => {
      const vals = line.split(',').map((v) => v.trim().replace(/^"|"$/g, ''));
      return headers.map((h, idx) => `${h}: ${vals[idx] ?? ''}`).join(' | ');
    });
    chunks.push(makeRawChunk(source, 'csv', rows.join('\n'), { heading: `Rows ${i}–${Math.min(lines.length - 1, i + batchSize - 1)}` }, chunks.length));
  }
  return chunks;
}

export function parsePlainText(
  rawText: string,
  source: string,
  sourceType: RagChunk['sourceType'] = 'text'
): RagChunk[] {
  const paras = rawText.split(/\n{2,}/).map((p) => p.trim()).filter((p) => p.length > 8);
  if (paras.length === 0 && rawText.trim()) {
    return [makeRawChunk(source, sourceType, rawText.trim(), {}, 0)];
  }
  const chunks: RagChunk[] = [];
  let buf = '';
  for (const p of paras) {
    if ((buf + '\n\n' + p).length > 520 && buf) {
      chunks.push(makeRawChunk(source, sourceType, buf, {}, chunks.length));
      buf = p;
    } else {
      buf = buf ? `${buf}\n\n${p}` : p;
    }
  }
  if (buf.trim()) chunks.push(makeRawChunk(source, sourceType, buf, {}, chunks.length));
  return chunks;
}

export async function ingestFileToChunks(file: File): Promise<RagChunk[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf')) {
    const pdf = await readPdfPages(file, { renderCanvas: false, maxPages: 60 });
    const chunks: RagChunk[] = [];
    for (const p of pdf.pages) {
      if (!p.text.trim()) continue;
      // Split large pages cleanly
      const parts = p.text.match(/[\s\S]{1,650}(?:\s|$)/g) ?? [p.text];
      for (const part of parts) {
        if (part.trim().length > 12) {
          chunks.push(makeRawChunk(file.name, 'pdf', part.trim(), { page: p.pageNumber }, chunks.length));
        }
      }
    }
    return chunks;
  }
  const text = await file.text();
  if (lower.endsWith('.csv')) return parseCsvText(text, file.name);
  if (lower.endsWith('.md')) return parseMarkdownText(text, file.name);
  if (/\[\d{1,2}\/\d{1,2}\/\d{2,4},?\s*\d{1,2}:\d{2}/.test(text) || /^\d{1,2}\/\d{1,2}\/\d{2,4},?\s*\d{1,2}:\d{2}\s*-/m.test(text)) {
    return parseWhatsAppExport(text, file.name);
  }
  return parsePlainText(text, file.name, 'text');
}

export function buildDemoArchive(): RagChunk[] {
  const wa = parseWhatsAppExport(generateSampleWhatsAppChat(), 'team-q4-launch.whatsapp.txt');
  const notes = parseMarkdownText(
    `# Project Apollo Strategy\n${generateSampleNotesText()}`,
    'apollo-strategy-notes.md'
  );
  const roadmapCsv = parseCsvText(
    `milestone,owner,target_date,status,notes
WebGPU Pipeline Cache,Rohan,2026-12-20,Done,OPFS storage with IndexedDB fallback cut cold boot by 4x
GST Invoice Engine,Priya,2026-12-26,In Review,CGST SGST IGST validation and Indian words formatter
Privacy Hero Badge,Vikram,2026-12-28,Ready,Zero server upload verification tested on low-RAM Android
Pricing Sheet v3,Ananya,2026-12-29,Pending,Enterprise local seat bundle review at 10 AM call`,
    'q4-milestones.csv'
  );
  return [...wa, ...notes, ...roadmapCsv];
}

export function hybridSearch(
  query: string,
  chunks: RagChunk[],
  queryEmbedding: ArrayLike<number>,
  semanticWeight = 0.65,
  topK = 8
): SearchHit[] {
  const qTokens = tokenize(query);
  const qLower = query.trim().toLowerCase();
  if (!qLower) return [];

  const hits: SearchHit[] = chunks.map((chunk) => {
    const sem = Math.max(0, cosineSimilarity(queryEmbedding, chunk.embedding));
    const hay = `${chunk.text} ${chunk.sender ?? ''} ${chunk.heading ?? ''} ${chunk.source}`.toLowerCase();

    let matchScore = 0;
    const matchedTerms: string[] = [];
    for (const qt of qTokens) {
      if (hay.includes(qt)) {
        matchedTerms.push(qt);
        // Count occurrences with saturation (BM25-like)
        const occ = hay.split(qt).length - 1;
        matchScore += Math.min(2.2, 1 + Math.log1p(occ));
      }
    }
    const phraseBoost = hay.includes(qLower) && qLower.length > 3 ? 0.45 : 0;
    const kw = qTokens.length > 0 ? Math.min(1, matchScore / (qTokens.length * 1.4) + phraseBoost) : 0;
    const combined = sem * semanticWeight + kw * (1 - semanticWeight);

    return {
      chunk,
      semanticScore: sem,
      keywordScore: kw,
      combinedScore: combined,
      matchedTerms: Array.from(new Set(matchedTerms)),
    };
  });

  return hits
    .filter((h) => h.combinedScore > 0.05)
    .sort((a, b) => b.combinedScore - a.combinedScore)
    .slice(0, topK);
}

export function buildExtractiveAnswer(query: string, hits: SearchHit[]): ExtractiveAnswer {
  if (hits.length === 0) {
    return {
      summary: 'No matching archive passages found. Try broader keywords or ingest more documents.',
      sentences: [],
    };
  }
  const qTokens = new Set(tokenize(query));
  const candidates: ExtractiveAnswer['sentences'] = [];

  hits.slice(0, 5).forEach((hit, idx) => {
    const rawSents = hit.chunk.text
      .split(/(?<=[.!?])\s+|\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 18);
    for (const sent of rawSents) {
      const st = tokenize(sent);
      let overlap = 0;
      for (const tok of st) if (qTokens.has(tok)) overlap++;
      const score = hit.combinedScore * 0.65 + (st.length > 0 ? (overlap / Math.max(1, qTokens.size)) * 0.55 : 0);
      candidates.push({
        text: sent,
        sourceIndex: idx + 1,
        source: hit.chunk.source,
        chunkId: hit.chunk.id,
        score,
      });
    }
  });

  const seen = new Set<string>();
  const picked: ExtractiveAnswer['sentences'] = [];
  for (const c of candidates.sort((a, b) => b.score - a.score)) {
    const key = c.text.toLowerCase().slice(0, 48);
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(c);
    if (picked.length >= 3) break;
  }

  const summary = picked.map((p) => `${p.text} [${p.sourceIndex}]`).join(' ');
  return { summary, sentences: picked };
}

export function buildKnowledgeGraph(chunks: RagChunk[]): KnowledgeGraph {
  const nodeMap = new Map<string, GraphNode>();
  const edgeMap = new Map<string, GraphEdge>();

  const ensureNode = (id: string, label: string, type: GraphNode['type'], chunkId: string) => {
    let n = nodeMap.get(id);
    if (!n) {
      const angle = (nodeMap.size * 2.39996) % (Math.PI * 2);
      const r = 80 + (nodeMap.size % 5) * 42;
      n = {
        id,
        label,
        type,
        weight: 1,
        chunkIds: [chunkId],
        x: Math.cos(angle) * r,
        y: Math.sin(angle) * r,
        vx: 0,
        vy: 0,
      };
      nodeMap.set(id, n);
    } else {
      n.weight += 1;
      if (!n.chunkIds.includes(chunkId)) n.chunkIds.push(chunkId);
    }
  };

  const addEdge = (source: string, target: string, kind: GraphEdge['kind']) => {
    if (source === target) return;
    const key = source < target ? `${source}::${target}` : `${target}::${source}`;
    const existing = edgeMap.get(key);
    if (existing) existing.weight += 1;
    else edgeMap.set(key, { source, target, weight: 1, kind });
  };

  // Count topic frequency to keep graph crisp & meaningful
  const topicCounts = new Map<string, number>();
  for (const c of chunks) {
    for (const t of c.topics) topicCounts.set(t, (topicCounts.get(t) ?? 0) + 1);
  }
  const topTopics = new Set(
    Array.from(topicCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 18)
      .map(([t]) => t)
  );

  for (const chunk of chunks) {
    const docId = `doc:${chunk.source}`;
    ensureNode(docId, chunk.source, 'document', chunk.id);

    const people = new Set<string>();
    if (chunk.sender) {
      for (const s of chunk.sender.split(',')) {
        const clean = s.trim();
        if (clean) people.add(clean);
      }
    }
    for (const ent of chunk.entities) {
      if (ent.split(' ').length <= 2 && /^[A-Z][a-z]+(\s+[A-Z][a-z]+)?$/.test(ent)) {
        people.add(ent);
      }
    }

    const chunkTopics = chunk.topics.filter((t) => topTopics.has(t)).slice(0, 4);

    for (const p of people) {
      const pid = `person:${p.toLowerCase()}`;
      ensureNode(pid, p, 'person', chunk.id);
      addEdge(docId, pid, 'contains');
      for (const t of chunkTopics) {
        addEdge(pid, `topic:${t}`, 'mentions');
      }
    }

    for (const t of chunkTopics) {
      const tid = `topic:${t}`;
      ensureNode(tid, t, 'topic', chunk.id);
      addEdge(docId, tid, 'contains');
    }
    for (let i = 0; i < chunkTopics.length; i++) {
      for (let j = i + 1; j < chunkTopics.length; j++) {
        addEdge(`topic:${chunkTopics[i]}`, `topic:${chunkTopics[j]}`, 'cooccurs');
      }
    }
  }

  const nodes = Array.from(nodeMap.values());
  const edges = Array.from(edgeMap.values());
  runForceLayout(nodes, edges, 110);
  return { nodes, edges };
}

export function runForceLayout(nodes: GraphNode[], edges: GraphEdge[], iterations = 80): void {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const repulsion = 3400;
  const springK = 0.035;
  const restLen = 95;
  const gravity = 0.018;
  const damping = 0.82;

  for (let iter = 0; iter < iterations; iter++) {
    // Repulsion
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const dSq = Math.max(120, dx * dx + dy * dy);
        const d = Math.sqrt(dSq);
        const f = repulsion / dSq;
        const fx = (dx / d) * f;
        const fy = (dy / d) * f;
        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }

    // Spring edges
    for (const e of edges) {
      const a = byId.get(e.source);
      const b = byId.get(e.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const force = (d - restLen) * springK * Math.min(2, 0.8 + e.weight * 0.2);
      const fx = (dx / d) * force;
      const fy = (dy / d) * force;
      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    // Gravity + integrate
    for (const n of nodes) {
      n.vx -= n.x * gravity;
      n.vy -= n.y * gravity;
      n.vx *= damping;
      n.vy *= damping;
      n.x += Math.max(-24, Math.min(24, n.vx));
      n.y += Math.max(-24, Math.min(24, n.vy));
    }
  }
}

// IndexedDB persistence for Local RAG index
const DB_NAME = 'local-ai-studio-rag';
const STORE_NAME = 'chunks';

function openRagDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveRagIndex(chunks: RagChunk[]): Promise<void> {
  const db = await openRagDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.clear();
    for (const c of chunks) store.put(c);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadRagIndex(): Promise<RagChunk[]> {
  const db = await openRagDB();
  const rows = await new Promise<RagChunk[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => resolve((req.result as RagChunk[]) ?? []);
    req.onerror = () => reject(req.error);
  });
  db.close();
  return rows;
}

export async function clearRagIndex(): Promise<void> {
  const db = await openRagDB();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}
