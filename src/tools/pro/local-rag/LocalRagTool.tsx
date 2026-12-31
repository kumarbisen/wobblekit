import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cpu,
  Database,
  Download,
  Network,
  Search,
  Sparkles,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  ActionButton,
  DisposableRegistry,
  DropZone,
  ProgressBar,
  RECOMMENDED_MODELS,
  SectionCard,
  SliderField,
  StatCard,
  Tabs,
  ToolShell,
  computeLocalTextEmbedding,
  disposePipeline,
  downloadText,
  loadPipeline,
  useToast,
} from '../../../core';
import {
  buildDemoArchive,
  buildExtractiveAnswer,
  buildKnowledgeGraph,
  clearRagIndex,
  hybridSearch,
  ingestFileToChunks,
  loadRagIndex,
  saveRagIndex,
  type GraphNode,
  type RagChunk,
} from './engine';

type RagTab = 'search' | 'graph' | 'sources';

const NODE_COLORS: Record<GraphNode['type'], string> = {
  document: '#6366f1',
  person: '#14b8a6',
  topic: '#f59e0b',
};

export default function LocalRagTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const [tab, setTab] = useState<RagTab>('search');
  const [chunks, setChunks] = useState<RagChunk[]>(() => buildDemoArchive());
  const [query, setQuery] = useState('What did the team say about WebGPU latency and GST invoices?');
  const [semanticWeight, setSemanticWeight] = useState(0.65);
  const [embedMode, setEmbedMode] = useState<'local' | 'minilm'>('local');
  const [pipelineKey, setPipelineKey] = useState<string | null>(null);
  const [modelLoading, setModelLoading] = useState(false);
  const [modelProgress, setModelProgress] = useState(0);
  const [modelLabel, setModelLabel] = useState('');
  const [queryVec, setQueryVec] = useState<number[]>(() =>
    Array.from(computeLocalTextEmbedding('What did the team say about WebGPU latency and GST invoices?'))
  );

  // Graph interaction state
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [draggingPan, setDraggingPan] = useState<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const [showDocs, setShowDocs] = useState(true);
  const [showPeople, setShowPeople] = useState(true);
  const [showTopics, setShowTopics] = useState(true);
  const [ingesting, setIngesting] = useState(false);

  // Load persisted index if present
  useEffect(() => {
    const reg = new DisposableRegistry();
    registryRef.current = reg;
    void loadRagIndex()
      .then((saved) => {
        if (saved.length > 0) {
          setChunks(saved);
          toast(`Restored ${saved.length} indexed chunks from IndexedDB`, { kind: 'info' });
        }
      })
      .catch(() => undefined);
    return () => reg.disposeAll();
  }, [toast]);

  // Keep query embedding updated
  const minilmRef = useRef<((input: unknown, opts?: Record<string, unknown>) => Promise<unknown>) | null>(null);

  useEffect(() => {
    let cancelled = false;
    const updateQueryEmbedding = async () => {
      if (embedMode === 'minilm' && minilmRef.current) {
        try {
          const out = (await minilmRef.current(query || 'summary', {
            pooling: 'mean',
            normalize: true,
          })) as { data?: Float32Array | number[] };
          if (!cancelled && out?.data) {
            setQueryVec(Array.from(out.data));
            return;
          }
        } catch {
          /* fall back to local */
        }
      }
      if (!cancelled) {
        setQueryVec(Array.from(computeLocalTextEmbedding(query)));
      }
    };
    const timer = window.setTimeout(() => void updateQueryEmbedding(), 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, embedMode]);

  const sources = useMemo(
    () => Array.from(new Set(chunks.map((c) => c.source))),
    [chunks]
  );

  const searchHits = useMemo(
    () => hybridSearch(query, chunks, queryVec, semanticWeight, 8),
    [query, chunks, queryVec, semanticWeight]
  );

  const answer = useMemo(() => buildExtractiveAnswer(query, searchHits), [query, searchHits]);

  const graph = useMemo(() => buildKnowledgeGraph(chunks), [chunks]);

  const visibleNodes = useMemo(
    () =>
      graph.nodes.filter(
        (n) =>
          (n.type === 'document' && showDocs) ||
          (n.type === 'person' && showPeople) ||
          (n.type === 'topic' && showTopics)
      ),
    [graph.nodes, showDocs, showPeople, showTopics]
  );

  const visibleNodeSet = useMemo(() => new Set(visibleNodes.map((n) => n.id)), [visibleNodes]);

  const visibleEdges = useMemo(
    () => graph.edges.filter((e) => visibleNodeSet.has(e.source) && visibleNodeSet.has(e.target)),
    [graph.edges, visibleNodeSet]
  );

  const selectedNode = useMemo(
    () => graph.nodes.find((n) => n.id === selectedNodeId) ?? null,
    [graph.nodes, selectedNodeId]
  );

  const selectedChunks = useMemo(() => {
    if (!selectedNode) return [];
    const ids = new Set(selectedNode.chunkIds);
    return chunks.filter((c) => ids.has(c.id));
  }, [selectedNode, chunks]);

  const handleLoadDemo = useCallback(() => {
    const demo = buildDemoArchive();
    setChunks(demo);
    setEmbedMode('local');
    setSelectedNodeId(null);
    void saveRagIndex(demo).catch(() => undefined);
    toast(`Loaded demo archive (${demo.length} chunks across 3 files)`, { kind: 'success' });
  }, [toast]);

  const handleFiles = async (files: File[]) => {
    setIngesting(true);
    try {
      const added: RagChunk[] = [];
      for (const file of files) {
        const fileChunks = await ingestFileToChunks(file);
        added.push(...fileChunks);
      }
      if (added.length > 0) {
        const next = [...chunks, ...added];
        setChunks(next);
        setEmbedMode('local');
        await saveRagIndex(next).catch(() => undefined);
        toast(`Indexed ${added.length} chunk(s) from ${files.length} file(s)`, { kind: 'success' });
      } else {
        toast('No readable text extracted from selected files', { kind: 'info' });
      }
    } catch (err) {
      toast(`Ingest failed: ${err instanceof Error ? err.message : 'unknown error'}`, { kind: 'error' });
    } finally {
      setIngesting(false);
    }
  };

  const handleUpgradeEmbeddings = async () => {
    if (chunks.length === 0) return;
    setModelLoading(true);
    setModelProgress(5);
    setModelLabel('Loading all-MiniLM-L6-v2…');
    try {
      const { pipeline, backend, key } = await loadPipeline(
        'feature-extraction',
        RECOMMENDED_MODELS.embeddings.hfId,
        {
          modelSpec: RECOMMENDED_MODELS.embeddings,
          onProgress: (info) => {
            setModelProgress(info.progress);
            setModelLabel(info.label ?? 'Downloading model…');
          },
        }
      );
      minilmRef.current = pipeline;
      setPipelineKey(key);

      const updated: RagChunk[] = [];
      for (let i = 0; i < chunks.length; i++) {
        setModelProgress(Math.round(((i + 1) / chunks.length) * 100));
        setModelLabel(`Embedding chunk ${i + 1}/${chunks.length} on ${backend.toUpperCase()}…`);
        const out = (await pipeline(chunks[i].text, { pooling: 'mean', normalize: true })) as {
          data?: Float32Array | number[];
        };
        updated.push({
          ...chunks[i],
          embedding: out?.data ? Array.from(out.data) : chunks[i].embedding,
        });
      }
      setChunks(updated);
      setEmbedMode('minilm');
      await saveRagIndex(updated).catch(() => undefined);
      toast(`Upgraded ${updated.length} chunks to MiniLM-L6-v2 (${backend.toUpperCase()})`, { kind: 'success' });
    } catch (err) {
      toast(
        `MiniLM upgrade failed (${err instanceof Error ? err.message : 'offline'}). Continuing with local 384-d vectors.`,
        { kind: 'error' }
      );
    } finally {
      setModelLoading(false);
    }
  };

  const handleClearArchive = async () => {
    setChunks([]);
    setSelectedNodeId(null);
    await clearRagIndex().catch(() => undefined);
    toast('Cleared archive & IndexedDB store', { kind: 'info' });
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      embeddingModel: embedMode === 'minilm' ? RECOMMENDED_MODELS.embeddings.hfId : 'local-hashed-384d',
      chunks: chunks.map(({ embedding: _emb, ...rest }) => rest),
      graph: {
        nodes: graph.nodes.map(({ id, label, type, weight, chunkIds }) => ({ id, label, type, weight, chunkIds })),
        edges: graph.edges,
      },
    };
    downloadText(JSON.stringify(payload, null, 2), 'local-rag-knowledge-graph.json', 'application/json');
    toast('Exported RAG index & Knowledge Graph JSON', { kind: 'success' });
  };

  const highlightText = (text: string, terms: string[]) => {
    if (terms.length === 0) return text;
    const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const rx = new RegExp(`(${escaped.join('|')})`, 'gi');
    const parts = text.split(rx);
    const termSet = new Set(terms.map((t) => t.toLowerCase()));
    return parts.map((p, i) =>
      termSet.has(p.toLowerCase()) ? (
        <mark key={i} className="rounded bg-amber-400/30 px-0.5 text-amber-200">
          {p}
        </mark>
      ) : (
        <React.Fragment key={i}>{p}</React.Fragment>
      )
    );
  };

  return (
    <ToolShell
      title="Local RAG & Knowledge Graph"
      description="Index private WhatsApp chats, Markdown notes, CSVs & PDFs inside IndexedDB. Run semantic + keyword hybrid search, grounded extractive Q&A, and explore an interactive entity knowledge graph."
      badge="Private Archive Brain"
      usesWebGPU
      worksOfflineInstant
      models={[RECOMMENDED_MODELS.embeddings]}
      onLoadSample={handleLoadDemo}
      sampleLabel="Load Demo Archive"
      actions={
        <div className="flex flex-wrap gap-2">
          <ActionButton
            variant="ghost"
            size="sm"
            onClick={() => void handleClearArchive()}
            icon={<Trash2 className="h-3.5 w-3.5" />}
          >
            Clear Index
          </ActionButton>
          <ActionButton
            variant="primary"
            size="sm"
            onClick={handleExportJson}
            disabled={chunks.length === 0}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            Export JSON
          </ActionButton>
        </div>
      }
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="Indexed Chunks" value={chunks.length} hint={`${sources.length} source file(s)`} icon={<Database className="h-4 w-4" />} />
        <StatCard label="Graph Nodes" value={graph.nodes.length} hint={`${graph.edges.length} connections`} icon={<Network className="h-4 w-4" />} />
        <StatCard
          label="Embeddings"
          value={embedMode === 'minilm' ? 'MiniLM-L6' : 'Local 384-d'}
          hint={embedMode === 'minilm' ? 'Transformer vectors' : 'Instant offline TF-hash'}
          icon={<Cpu className="h-4 w-4" />}
        />
        <StatCard label="Search Hits" value={searchHits.length} hint="Hybrid semantic + BM25" icon={<Search className="h-4 w-4" />} />
      </div>

      {/* Model & Drop strip */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <DropZone
            compact
            multiple
            accept=".txt,.md,.csv,.pdf"
            onFiles={(files) => void handleFiles(files)}
            title={ingesting ? 'Indexing files…' : 'Drop WhatsApp .txt export, .md, .csv or .pdf files'}
            subtitle="Auto-chunks with sender, date, heading & page metadata — persisted in IndexedDB"
          />
        </div>
        <SectionCard title="Embedding Engine" subtitle="Zero-network default + optional neural upgrade">
          <div className="flex flex-wrap gap-2">
            <ActionButton
              variant="secondary"
              size="sm"
              loading={modelLoading}
              onClick={() => void handleUpgradeEmbeddings()}
              icon={<Cpu className="h-3.5 w-3.5" />}
            >
              Upgrade: MiniLM-L6-v2
            </ActionButton>
            {pipelineKey && (
              <ActionButton
                variant="ghost"
                size="sm"
                onClick={async () => {
                  await disposePipeline(pipelineKey);
                  setPipelineKey(null);
                  minilmRef.current = null;
                  toast('Disposed MiniLM pipeline from RAM', { kind: 'info' });
                }}
              >
                Dispose
              </ActionButton>
            )}
          </div>
          {modelLoading && (
            <div className="mt-2.5">
              <ProgressBar value={modelProgress} label={modelLabel} />
            </div>
          )}
        </SectionCard>
      </div>

      <Tabs<RagTab>
        active={tab}
        onChange={setTab}
        tabs={[
          { id: 'search', label: 'Ask & Hybrid Search', badge: searchHits.length },
          { id: 'graph', label: 'Knowledge Graph', badge: graph.nodes.length },
          { id: 'sources', label: 'Indexed Chunks', badge: chunks.length },
        ]}
      />

      {/* TAB 1: SEARCH & EXTRACTIVE Q&A */}
      {tab === 'search' && (
        <div className="space-y-4">
          <SectionCard>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Ask anything about your private chats, notes & PDFs…"
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-2.5 pl-9 pr-3 text-sm text-[var(--text-primary)] outline-none focus:border-indigo-500"
                />
              </div>
              <div className="w-full sm:w-56">
                <SliderField
                  label="Semantic ↔ Keyword"
                  value={Math.round(semanticWeight * 100)}
                  min={0}
                  max={100}
                  step={5}
                  unit="% sem"
                  onChange={(v) => setSemanticWeight(v / 100)}
                />
              </div>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {[
                'WebGPU latency benchmark',
                'GST invoice pricing sheet',
                'privacy zero server uploads',
                'OPFS RAM risks mobile',
              ].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setQuery(q)}
                  className="cursor-pointer rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)] hover:border-indigo-500/60 hover:text-[var(--text-primary)]"
                >
                  {q}
                </button>
              ))}
            </div>
          </SectionCard>

          <SectionCard
            title="Grounded Extractive Answer"
            subtitle="Synthesized strictly from retrieved passages below — zero hallucination"
            actions={<Sparkles className="h-4 w-4 text-indigo-400" />}
          >
            <p className="text-sm leading-relaxed text-[var(--text-primary)]">{answer.summary}</p>
            {answer.sentences.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {answer.sentences.map((s, idx) => (
                  <span
                    key={`${s.chunkId}-${idx}`}
                    className="rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] text-indigo-300"
                  >
                    [{s.sourceIndex}] {s.source}
                  </span>
                ))}
              </div>
            )}
          </SectionCard>

          <div className="space-y-2.5">
            {searchHits.map((hit, idx) => (
              <div
                key={hit.chunk.id}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-indigo-500/15 px-1.5 py-0.5 font-mono font-bold text-indigo-400">
                      [{idx + 1}]
                    </span>
                    <span className="font-semibold text-[var(--text-primary)]">{hit.chunk.source}</span>
                    {hit.chunk.sender && (
                      <span className="rounded-full bg-teal-500/15 px-2 py-0.5 text-[10px] text-teal-400">
                        {hit.chunk.sender}
                      </span>
                    )}
                    {hit.chunk.date && <span className="text-[11px] text-[var(--text-muted)]">{hit.chunk.date}</span>}
                    {hit.chunk.heading && (
                      <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-400">
                        {hit.chunk.heading}
                      </span>
                    )}
                    {hit.chunk.page !== undefined && (
                      <span className="text-[11px] text-[var(--text-muted)]">Page {hit.chunk.page}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 font-mono text-[10px] text-[var(--text-secondary)]">
                    <span>cos {hit.semanticScore.toFixed(2)}</span>
                    <span>kw {hit.keywordScore.toFixed(2)}</span>
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-bold text-emerald-400">
                      {(hit.combinedScore * 100).toFixed(0)}%
                    </span>
                  </div>
                </div>
                <p className="whitespace-pre-wrap text-xs leading-relaxed text-[var(--text-primary)]">
                  {highlightText(hit.chunk.text, hit.matchedTerms)}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: INTERACTIVE KNOWLEDGE GRAPH */}
      {tab === 'graph' && (
        <div className="grid gap-4 lg:grid-cols-3">
          <SectionCard
            title="Force-Directed Knowledge Graph"
            subtitle="Click any node to inspect connected chunks; drag canvas to pan"
            className="lg:col-span-2"
            actions={
              <div className="flex flex-wrap items-center gap-1.5">
                <ActionButton variant="ghost" size="sm" onClick={() => setZoom((z) => Math.max(0.4, z * 0.85))} icon={<ZoomOut className="h-3.5 w-3.5" />} />
                <ActionButton variant="ghost" size="sm" onClick={() => setZoom((z) => Math.min(2.6, z * 1.18))} icon={<ZoomIn className="h-3.5 w-3.5" />} />
                <ActionButton variant="secondary" size="sm" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>
                  Fit
                </ActionButton>
              </div>
            }
          >
            <div className="mb-2 flex flex-wrap gap-3 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={showDocs} onChange={(e) => setShowDocs(e.target.checked)} />
                <span className="h-2.5 w-2.5 rounded-full bg-indigo-500" /> Documents
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={showPeople} onChange={(e) => setShowPeople(e.target.checked)} />
                <span className="h-2.5 w-2.5 rounded-full bg-teal-400" /> People / Entities
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5">
                <input type="checkbox" checked={showTopics} onChange={(e) => setShowTopics(e.target.checked)} />
                <span className="h-2.5 w-2.5 rounded-full bg-amber-400" /> Topics
              </label>
            </div>
            <div className="h-[460px] w-full overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-slate-950">
              <svg
                ref={svgRef}
                viewBox="-360 -260 720 520"
                className="h-full w-full cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => {
                  if ((e.target as Element).tagName === 'svg') {
                    setDraggingPan({ startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y });
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }
                }}
                onPointerMove={(e) => {
                  if (!draggingPan) return;
                  setPan({
                    x: draggingPan.origX + (e.clientX - draggingPan.startX) / zoom,
                    y: draggingPan.origY + (e.clientY - draggingPan.startY) / zoom,
                  });
                }}
                onPointerUp={() => setDraggingPan(null)}
                onWheel={(e) => {
                  e.preventDefault();
                  setZoom((z) => Math.max(0.4, Math.min(2.6, z * (e.deltaY < 0 ? 1.1 : 0.9))));
                }}
              >
                <g transform={`scale(${zoom}) translate(${pan.x}, ${pan.y})`}>
                  {visibleEdges.map((edge, i) => {
                    const a = graph.nodes.find((n) => n.id === edge.source);
                    const b = graph.nodes.find((n) => n.id === edge.target);
                    if (!a || !b) return null;
                    const active =
                      selectedNodeId !== null && (edge.source === selectedNodeId || edge.target === selectedNodeId);
                    return (
                      <line
                        key={i}
                        x1={a.x}
                        y1={a.y}
                        x2={b.x}
                        y2={b.y}
                        stroke={active ? '#818cf8' : 'rgba(148,163,184,0.22)'}
                        strokeWidth={active ? 2.2 : Math.min(2.4, 0.7 + edge.weight * 0.35)}
                      />
                    );
                  })}
                  {visibleNodes.map((node) => {
                    const r = node.type === 'document' ? 14 : Math.min(18, 7 + node.weight * 1.4);
                    const isSel = node.id === selectedNodeId;
                    return (
                      <g
                        key={node.id}
                        transform={`translate(${node.x}, ${node.y})`}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setSelectedNodeId(node.id);
                        }}
                        className="cursor-pointer"
                      >
                        <circle
                          r={isSel ? r + 4 : r}
                          fill={NODE_COLORS[node.type]}
                          fillOpacity={isSel ? 1 : 0.85}
                          stroke={isSel ? '#ffffff' : '#0f172a'}
                          strokeWidth={isSel ? 2.5 : 1.5}
                        />
                        <text
                          y={r + 12}
                          textAnchor="middle"
                          fontSize="10"
                          fill={isSel ? '#f8fafc' : '#cbd5e1'}
                          className="select-none"
                        >
                          {node.label.length > 20 ? `${node.label.slice(0, 18)}…` : node.label}
                        </text>
                      </g>
                    );
                  })}
                </g>
              </svg>
            </div>
          </SectionCard>

          <SectionCard
            title={selectedNode ? selectedNode.label : 'Node Inspector'}
            subtitle={selectedNode ? `${selectedNode.type.toUpperCase()} • ${selectedChunks.length} linked chunk(s)` : 'Select a node in the graph'}
          >
            {selectedNode ? (
              <div className="max-h-[450px] space-y-2.5 overflow-auto pr-1 studio-scrollbar">
                {selectedChunks.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5 text-xs"
                  >
                    <div className="mb-1 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                      <span className="font-semibold text-indigo-400">{c.source}</span>
                      <span>{c.date ?? c.heading ?? (c.page ? `p.${c.page}` : c.sourceType)}</span>
                    </div>
                    <p className="whitespace-pre-wrap leading-relaxed text-[var(--text-primary)]">{c.text}</p>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                Click a document, person, or topic node to explore every passage mentioning it.
              </div>
            )}
          </SectionCard>
        </div>
      )}

      {/* TAB 3: INDEXED CHUNKS */}
      {tab === 'sources' && (
        <SectionCard title="All Indexed Chunks" subtitle="Stored locally in IndexedDB with extracted entities & topics">
          <div className="max-h-[500px] space-y-2 overflow-auto studio-scrollbar">
            {chunks.map((c) => (
              <div
                key={c.id}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 text-xs"
              >
                <div className="mb-1 flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="font-semibold text-indigo-400">{c.source}</span>
                  <span className="rounded bg-slate-700/60 px-1.5 py-0.5 text-[10px] uppercase text-slate-300">
                    {c.sourceType}
                  </span>
                  {c.sender && <span className="text-teal-400">{c.sender}</span>}
                  {c.date && <span className="text-[var(--text-muted)]">{c.date}</span>}
                  {c.topics.map((t) => (
                    <span key={t} className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-300">
                      #{t}
                    </span>
                  ))}
                </div>
                <p className="whitespace-pre-wrap text-[var(--text-primary)]">{c.text}</p>
              </div>
            ))}
          </div>
        </SectionCard>
      )}
    </ToolShell>
  );
}
