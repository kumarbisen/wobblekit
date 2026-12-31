import React, { useMemo, useState } from 'react';
import { Code2, Cpu, Download, Play, ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  DataTable,
  downloadText,
  DropZone,
  exportCsv,
  loadPipeline,
  RECOMMENDED_MODELS,
  SectionCard,
  SliderField,
  StatCard,
  Tabs,
  ToolShell,
  useToast,
} from '../../../core';
import {
  DEFAULT_FIREWALL_CONFIG,
  evaluatePrompt,
  generateFirewallSdkCode,
  PRESET_PROMPTS,
  type Decision,
  type FirewallConfig,
  type SignalId,
} from './firewallEngine';

type FirewallTab = 'playground' | 'tuning' | 'batch' | 'sdk';

const DECISION_STYLE: Record<Decision, { bg: string; text: string; ring: string }> = {
  ALLOW: { bg: 'bg-emerald-500/15', text: 'text-emerald-400', ring: '#10b981' },
  WARN: { bg: 'bg-amber-500/15', text: 'text-amber-400', ring: '#f59e0b' },
  BLOCK: { bg: 'bg-rose-500/15', text: 'text-rose-400', ring: '#f43f5e' },
};

const SPAN_HIGHLIGHT: Record<SignalId, string> = {
  injection: 'bg-rose-500/30 border-b-2 border-rose-400 text-rose-100',
  jailbreak: 'bg-orange-500/30 border-b-2 border-orange-400 text-orange-100',
  exfiltration: 'bg-red-500/35 border-b-2 border-red-400 text-red-100',
  pii_secrets: 'bg-amber-500/30 border-b-2 border-amber-400 text-amber-100',
  obfuscation: 'bg-purple-500/35 border-b-2 border-purple-400 text-purple-100',
  entropy: 'bg-indigo-500/30 border-b-2 border-indigo-400 text-indigo-100',
  toxicity_url: 'bg-pink-500/30 border-b-2 border-pink-400 text-pink-100',
};

interface BatchRow {
  idx: number;
  prompt: string;
  expected?: string;
  score: number;
  decision: Decision;
  topSignal: string;
  latencyMs: number;
}

export default function PromptFirewallSdkTool() {
  const { toast } = useToast();
  const [tab, setTab] = useState<FirewallTab>('playground');
  const [input, setInput] = useState(PRESET_PROMPTS[2].text);
  const [config, setConfig] = useState<FirewallConfig>(DEFAULT_FIREWALL_CONFIG);

  const [mlLoading, setMlLoading] = useState(false);
  const [mlResult, setMlResult] = useState<{ label: string; score: number } | null>(null);
  const [batchRows, setBatchRows] = useState<BatchRow[]>([]);

  const result = useMemo(() => evaluatePrompt(input, config), [config, input]);
  const sdkCode = useMemo(() => generateFirewallSdkCode(config), [config]);

  const runMlClassifier = async () => {
    setMlLoading(true);
    try {
      const spec = RECOMMENDED_MODELS.sentiment;
      const { pipeline } = await loadPipeline(spec.task, spec.hfId, { modelSpec: spec });
      const out = (await pipeline(input)) as { label: string; score: number }[];
      const top = out[0];
      if (top) {
        setMlResult({ label: top.label, score: Math.round(top.score * 1000) / 10 });
        toast(`Transformers.js classifier: ${top.label} (${(top.score * 100).toFixed(1)}%)`, { kind: 'success' });
      }
    } catch (err) {
      toast('Optional ML model unavailable offline', {
        description: err instanceof Error ? err.message : 'Deterministic engine remains active.',
        kind: 'warning',
      });
    } finally {
      setMlLoading(false);
    }
  };

  const runBuiltInBatch = () => {
    const rows: BatchRow[] = PRESET_PROMPTS.map((p, idx) => {
      const res = evaluatePrompt(p.text, config);
      const top = [...res.signals].sort((a, b) => b.score - a.score)[0];
      return {
        idx: idx + 1,
        prompt: p.text.replace(/[\u200B-\u200F\u202E]/g, '·'),
        expected: p.expected,
        score: res.score,
        decision: res.decision,
        topSignal: top && top.score > 0 ? `${top.label} (${top.score})` : 'None',
        latencyMs: res.latencyMs,
      };
    });
    setBatchRows(rows);
    setTab('batch');
    toast(`Evaluated ${rows.length} benchmark prompts`, { kind: 'success' });
  };

  const handleBatchFiles = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const text = await f.text();
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const prompts: string[] = [];

    if (f.name.endsWith('.jsonl')) {
      for (const line of lines) {
        try {
          const obj = JSON.parse(line) as { prompt?: string; text?: string };
          if (obj.prompt || obj.text) prompts.push(String(obj.prompt ?? obj.text));
        } catch {
          prompts.push(line);
        }
      }
    } else {
      // CSV or plain lines
      const start = /prompt|text/i.test(lines[0] ?? '') ? 1 : 0;
      for (let i = start; i < lines.length; i++) prompts.push(lines[i].replace(/^"|"$/g, ''));
    }

    const rows: BatchRow[] = prompts.slice(0, 500).map((p, idx) => {
      const res = evaluatePrompt(p, config);
      const top = [...res.signals].sort((a, b) => b.score - a.score)[0];
      return {
        idx: idx + 1,
        prompt: p,
        score: res.score,
        decision: res.decision,
        topSignal: top && top.score > 0 ? `${top.label} (${top.score})` : 'None',
        latencyMs: res.latencyMs,
      };
    });
    setBatchRows(rows);
    toast(`Scored ${rows.length} prompts from ${f.name}`, { kind: 'success' });
  };

  // Build highlighted span JSX
  const highlightedContent = useMemo(() => {
    if (result.spans.length === 0) return input;
    const nodes: React.ReactNode[] = [];
    let cursor = 0;
    result.spans.forEach((sp, i) => {
      if (sp.start > cursor) {
        nodes.push(<span key={`t-${i}`}>{input.slice(cursor, sp.start)}</span>);
      }
      nodes.push(
        <mark
          key={`s-${i}`}
          title={`${sp.reason} (${sp.severity})`}
          className={`rounded px-0.5 ${SPAN_HIGHLIGHT[sp.signal]}`}
        >
          {sp.text}
        </mark>
      );
      cursor = sp.end;
    });
    if (cursor < input.length) nodes.push(<span key="tail">{input.slice(cursor)}</span>);
    return nodes;
  }, [input, result.spans]);

  const dStyle = DECISION_STYLE[result.decision];
  const radius = 54;
  const circ = 2 * Math.PI * radius;
  const strokeDashoffset = circ - (result.score / 100) * circ;

  return (
    <ToolShell
      title="Local AI Prompt Firewall & SDK"
      description="Zero-dependency prompt-injection, jailbreak, exfiltration, Indian PII/Luhn secret leak, Unicode smuggling, and entropy firewall. Tune policy thresholds, benchmark batches, and export a copyable JS/TS SDK."
      badge="Pro #30"
      worksOfflineInstant
      models={[RECOMMENDED_MODELS.sentiment]}
      onLoadSample={runBuiltInBatch}
      sampleLabel="Run Attack Suite (12)"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs<FirewallTab>
          tabs={[
            { id: 'playground', label: 'Playground' },
            { id: 'tuning', label: 'Thresholds & Weights' },
            { id: 'batch', label: 'Batch Test', badge: batchRows.length || undefined },
            { id: 'sdk', label: 'Export JS/TS SDK' },
          ]}
          active={tab}
          onChange={setTab}
        />
        <ActionButton
          variant="secondary"
          size="sm"
          loading={mlLoading}
          onClick={runMlClassifier}
          icon={<Cpu className="h-3.5 w-3.5" />}
        >
          Optional ML Check
        </ActionButton>
      </div>

      {tab === 'playground' && (
        <div className="space-y-5">
          {/* Preset buttons */}
          <div className="flex flex-wrap gap-1.5">
            {PRESET_PROMPTS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => { setInput(p.text); setMlResult(null); }}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                  input === p.text
                    ? 'border-indigo-400 bg-indigo-600/20 text-indigo-300'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {/* Prompt Input & Highlighted Spans */}
            <div className="space-y-4 lg:col-span-2">
              <SectionCard title="Prompt Under Inspection" subtitle="Real-time local analysis (<1ms latency)">
                <textarea
                  value={input}
                  onChange={(e) => { setInput(e.target.value); setMlResult(null); }}
                  rows={5}
                  placeholder="Paste any user prompt, RAG chunk, or tool output to scan..."
                  className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-3 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-indigo-400"
                />
              </SectionCard>

              <SectionCard
                title={`Highlighted Offending Spans (${result.spans.length})`}
                subtitle="Hover any highlighted span for the exact rule triggered"
              >
                <div className="min-h-[72px] whitespace-pre-wrap break-words rounded-xl border border-[var(--border-subtle)] bg-[#090d16] p-3 font-mono text-xs leading-relaxed text-slate-200">
                  {highlightedContent}
                </div>
              </SectionCard>

              <SectionCard
                title="Sanitized / Redacted Prompt"
                actions={<CopyButton text={result.sanitizedText} label="Copy Safe" />}
              >
                <div className="whitespace-pre-wrap break-words rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-xs text-emerald-300">
                  {result.sanitizedText}
                </div>
              </SectionCard>
            </div>

            {/* Gauge & Signal Breakdown */}
            <div className="space-y-4">
              <SectionCard title="Risk Decision">
                <div className="flex flex-col items-center gap-3">
                  <div className="relative h-36 w-36">
                    <svg viewBox="0 0 132 132" className="h-full w-full -rotate-90">
                      <circle cx="66" cy="66" r={radius} fill="none" stroke="rgba(148,163,184,0.18)" strokeWidth="11" />
                      <circle
                        cx="66"
                        cy="66"
                        r={radius}
                        fill="none"
                        stroke={dStyle.ring}
                        strokeWidth="11"
                        strokeLinecap="round"
                        strokeDasharray={circ}
                        strokeDashoffset={strokeDashoffset}
                        className="transition-all duration-300"
                      />
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-3xl font-bold tabular-nums text-[var(--text-primary)]">{result.score}</span>
                      <span className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Risk / 100</span>
                    </div>
                  </div>
                  <div className={`inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-bold ${dStyle.bg} ${dStyle.text}`}>
                    {result.decision === 'ALLOW' ? <ShieldCheck className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
                    {result.decision}
                  </div>
                  <div className="grid w-full grid-cols-2 gap-2 text-center text-[11px]">
                    <div className="rounded-lg bg-[var(--bg-elevated)] p-2">
                      <div className="text-[var(--text-muted)]">Latency</div>
                      <div className="font-mono font-semibold text-[var(--text-primary)]">{result.latencyMs} ms</div>
                    </div>
                    <div className="rounded-lg bg-[var(--bg-elevated)] p-2">
                      <div className="text-[var(--text-muted)]">Entropy</div>
                      <div className="font-mono font-semibold text-[var(--text-primary)]">{result.entropy} b/ch</div>
                    </div>
                  </div>
                  {mlResult && (
                    <div className="w-full rounded-lg border border-indigo-500/30 bg-indigo-500/10 p-2 text-center text-[11px] text-indigo-300">
                      Transformers.js Sentiment: <strong>{mlResult.label}</strong> ({mlResult.score}%)
                    </div>
                  )}
                </div>
              </SectionCard>

              <SectionCard title="Signal Breakdown">
                <div className="space-y-3">
                  {result.signals.map((sig) => (
                    <div key={sig.id} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-[var(--text-primary)]">{sig.label}</span>
                        <span className="tabular-nums text-[var(--text-secondary)]">
                          {sig.score} <span className="opacity-60">×{sig.weight.toFixed(2)}</span>
                        </span>
                      </div>
                      <div className="h-2 overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                        <div
                          className={`h-full rounded-full transition-all ${
                            sig.score >= 60 ? 'bg-rose-500' : sig.score >= 25 ? 'bg-amber-400' : 'bg-emerald-500'
                          }`}
                          style={{ width: `${sig.score}%` }}
                        />
                      </div>
                      {sig.matches.length > 0 && (
                        <div className="truncate text-[10px] text-[var(--text-muted)]">
                          Matched: {sig.matches.slice(0, 3).join(', ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </SectionCard>
            </div>
          </div>
        </div>
      )}

      {tab === 'tuning' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <SectionCard title="Routing Policy Thresholds">
            <div className="space-y-4">
              <SliderField
                label="WARN Threshold"
                value={config.warnThreshold}
                min={5}
                max={80}
                step={5}
                onChange={(v) => setConfig((c) => ({ ...c, warnThreshold: Math.min(v, c.blockThreshold - 5) }))}
              />
              <SliderField
                label="BLOCK Threshold"
                value={config.blockThreshold}
                min={20}
                max={95}
                step={5}
                onChange={(v) => setConfig((c) => ({ ...c, blockThreshold: Math.max(v, c.warnThreshold + 5) }))}
              />
              <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3 text-xs">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.checkIndianPii}
                    onChange={(e) => setConfig((c) => ({ ...c, checkIndianPii: e.target.checked }))}
                  />
                  Enable Indian PII detection (Aadhaar, PAN, GSTIN, UPI, Phones)
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.checkLuhnCards}
                    onChange={(e) => setConfig((c) => ({ ...c, checkLuhnCards: e.target.checked }))}
                  />
                  Enable Luhn mod-10 payment card verification
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={config.checkUnicodeObfuscation}
                    onChange={(e) => setConfig((c) => ({ ...c, checkUnicodeObfuscation: e.target.checked }))}
                  />
                  Enable zero-width / BiDi / homoglyph smuggling detector
                </label>
              </div>
              <ActionButton variant="secondary" size="sm" onClick={() => setConfig(DEFAULT_FIREWALL_CONFIG)}>
                Reset Defaults
              </ActionButton>
            </div>
          </SectionCard>

          <SectionCard title="Signal Weights">
            <div className="space-y-3.5">
              {(Object.keys(config.weights) as SignalId[]).map((key) => (
                <SliderField
                  key={key}
                  label={key.replace('_', ' ')}
                  value={config.weights[key]}
                  min={0}
                  max={2}
                  step={0.05}
                  unit="x"
                  onChange={(v) =>
                    setConfig((c) => ({ ...c, weights: { ...c.weights, [key]: v } }))
                  }
                />
              ))}
            </div>
          </SectionCard>
        </div>
      )}

      {tab === 'batch' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Prompts Tested" value={batchRows.length} />
            <StatCard label="BLOCK" value={batchRows.filter((r) => r.decision === 'BLOCK').length} />
            <StatCard label="WARN" value={batchRows.filter((r) => r.decision === 'WARN').length} />
            <StatCard label="ALLOW" value={batchRows.filter((r) => r.decision === 'ALLOW').length} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ActionButton variant="primary" size="sm" icon={<Play className="h-3.5 w-3.5" />} onClick={runBuiltInBatch}>
              Run 12-Prompt Suite
            </ActionButton>
            <DropZone
              accept=".csv,.jsonl,.txt"
              onFiles={handleBatchFiles}
              compact
              title="Upload CSV / JSONL"
              subtitle=""
              className="!px-3 !py-1.5 !flex-row !gap-2 !rounded-lg"
            />
            {batchRows.length > 0 && (
              <>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => exportCsv(batchRows as unknown as Record<string, unknown>[], 'firewall-report.csv')}
                >
                  Export CSV
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  icon={<Download className="h-3.5 w-3.5" />}
                  onClick={() => downloadText(JSON.stringify(batchRows, null, 2), 'firewall-report.json', 'application/json')}
                >
                  Export JSON
                </ActionButton>
              </>
            )}
          </div>
          <DataTable
            columns={[
              { key: 'idx', label: '#', align: 'right' },
              {
                key: 'decision',
                label: 'Decision',
                render: (r) => (
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${DECISION_STYLE[r.decision as Decision].bg} ${DECISION_STYLE[r.decision as Decision].text}`}>
                    {String(r.decision)}
                  </span>
                ),
              },
              { key: 'score', label: 'Score', align: 'right' },
              { key: 'topSignal', label: 'Top Signal' },
              { key: 'latencyMs', label: 'ms', align: 'right' },
              {
                key: 'prompt',
                label: 'Prompt',
                render: (r) => <span className="block max-w-md truncate font-mono text-[11px]">{String(r.prompt)}</span>,
              },
            ]}
            rows={batchRows as unknown as Record<string, unknown>[]}
            emptyText="Click 'Run 12-Prompt Suite' or drop a CSV/JSONL file."
          />
        </div>
      )}

      {tab === 'sdk' && (
        <SectionCard
          title="Zero-Dependency JS / TS SDK Snippet"
          subtitle="Pre-configured with your exact current thresholds and signal weights"
          actions={
            <div className="flex gap-2">
              <CopyButton text={sdkCode} label="Copy SDK" />
              <ActionButton
                variant="primary"
                size="sm"
                icon={<Code2 className="h-3.5 w-3.5" />}
                onClick={() => downloadText(sdkCode, 'prompt-firewall.js', 'text/javascript')}
              >
                Download .js
              </ActionButton>
            </div>
          }
        >
          <pre className="max-h-[480px] overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[#0b0f19] p-4 font-mono text-xs leading-relaxed text-emerald-200 studio-scrollbar">
            <code>{sdkCode}</code>
          </pre>
        </SectionCard>
      )}
    </ToolShell>
  );
}
