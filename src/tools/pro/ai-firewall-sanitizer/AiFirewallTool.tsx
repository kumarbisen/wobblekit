import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileText,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  DisposableRegistry,
  DropZone,
  ProgressBar,
  SectionCard,
  StatCard,
  Tabs,
  ToolShell,
  downloadText,
  readPdfPages,
  useToast,
} from '../../../core';
import {
  ALL_CATEGORIES,
  CATEGORY_META,
  DEFAULT_ENABLED_CATEGORIES,
  DEMO_AI_RESPONSE_TEMPLATE,
  DEMO_CONFIDENTIAL_DOCUMENT,
  buildVaultAndSanitize,
  decryptOrParseVaultJson,
  detectEntities,
  encryptVaultJson,
  restoreAiResponse,
  type CustomRule,
  type EntityCategory,
  type PlaceholderStyle,
  type VaultEntry,
} from './engine';

type ActiveTab = 'sanitize' | 'vault' | 'restore';

export default function AiFirewallTool() {
  const { toast } = useToast();
  const registryRef = useRef<DisposableRegistry | null>(null);
  const vaultImportRef = useRef<HTMLInputElement>(null);

  const [tab, setTab] = useState<ActiveTab>('sanitize');
  const [sourceText, setSourceText] = useState(DEMO_CONFIDENTIAL_DOCUMENT);
  const [enabledCategories, setEnabledCategories] = useState<Record<EntityCategory, boolean>>({
    ...DEFAULT_ENABLED_CATEGORIES,
  });
  const [style, setStyle] = useState<PlaceholderStyle>('friendly');
  const [disabledIds, setDisabledIds] = useState<Set<string>>(new Set());
  const [customRules, setCustomRules] = useState<CustomRule[]>([
    {
      id: 'demo-codename',
      label: 'CODENAME',
      pattern: 'Project Trident',
      isRegex: false,
      caseSensitive: false,
      enabled: true,
    },
  ]);

  const [newRuleLabel, setNewRuleLabel] = useState('CODENAME');
  const [newRulePattern, setNewRulePattern] = useState('');
  const [newRuleRegex, setNewRuleRegex] = useState(false);

  const [vaultFilter, setVaultFilter] = useState('');
  const [aiResponseText, setAiResponseText] = useState(DEMO_AI_RESPONSE_TEMPLATE);
  const [importedVault, setImportedVault] = useState<VaultEntry[] | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [extracting, setExtracting] = useState(false);
  const [extractProgress, setExtractProgress] = useState(0);
  const [extractLabel, setExtractLabel] = useState('');
  const [fileName, setFileName] = useState<string>('demo-msa-ticket.txt');

  useEffect(() => {
    const reg = new DisposableRegistry();
    registryRef.current = reg;
    return () => reg.disposeAll();
  }, []);

  const detectedSpans = useMemo(
    () => detectEntities(sourceText, enabledCategories, customRules),
    [sourceText, enabledCategories, customRules]
  );

  const sanitized = useMemo(
    () => buildVaultAndSanitize(sourceText, detectedSpans, style, disabledIds),
    [sourceText, detectedSpans, style, disabledIds]
  );

  const activeVault = importedVault ?? sanitized.vault;

  const restored = useMemo(
    () => restoreAiResponse(aiResponseText, activeVault),
    [aiResponseText, activeVault]
  );

  const categoryCounts = useMemo(() => {
    const counts: Partial<Record<EntityCategory, number>> = {};
    for (const v of sanitized.vault) {
      counts[v.category] = (counts[v.category] ?? 0) + 1;
    }
    return counts;
  }, [sanitized.vault]);

  const enabledCount = sanitized.vault.filter((v) => v.enabled).length;
  const totalReplacements = sanitized.vault.reduce((acc, v) => acc + (v.enabled ? v.count : 0), 0);

  const filteredVault = useMemo(() => {
    const q = vaultFilter.trim().toLowerCase();
    if (!q) return activeVault;
    return activeVault.filter(
      (v) =>
        v.original.toLowerCase().includes(q) ||
        v.placeholder.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q)
    );
  }, [activeVault, vaultFilter]);

  const handleLoadSample = () => {
    setImportedVault(null);
    setSourceText(DEMO_CONFIDENTIAL_DOCUMENT);
    setAiResponseText(DEMO_AI_RESPONSE_TEMPLATE);
    setDisabledIds(new Set());
    setEnabledCategories({ ...DEFAULT_ENABLED_CATEGORIES });
    setCustomRules([
      {
        id: 'demo-codename',
        label: 'CODENAME',
        pattern: 'Project Trident',
        isRegex: false,
        caseSensitive: false,
        enabled: true,
      },
    ]);
    setFileName('demo-msa-ticket.txt');
    toast('Loaded confidential MSA & incident ticket sample', { kind: 'info' });
  };

  const handleFileUpload = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setFileName(file.name);
    setImportedVault(null);
    setDisabledIds(new Set());

    const lower = file.name.toLowerCase();
    if (lower.endsWith('.pdf')) {
      setExtracting(true);
      setExtractProgress(15);
      setExtractLabel('Reading PDF text locally…');
      try {
        const res = await readPdfPages(file, { renderCanvas: false, maxPages: 40 });
        const joined = res.pages.map((p) => `--- Page ${p.pageNumber} ---\n${p.text}`).join('\n\n').trim();
        if (joined.replace(/--- Page \d+ ---/g, '').trim().length > 20) {
          setSourceText(joined);
          toast(`Extracted text from ${res.pages.length} PDF page(s)`, { kind: 'success' });
        } else {
          toast('Scanned PDF detected — running offline fallback text extraction notice', { kind: 'info' });
          setSourceText(joined || 'No embedded text found in PDF. Upload an image/PNG scan to attempt OCR.');
        }
      } catch (err) {
        toast(`PDF read failed: ${err instanceof Error ? err.message : 'unknown error'}`, { kind: 'error' });
      } finally {
        setExtracting(false);
        setExtractProgress(0);
      }
      return;
    }

    if (file.type.startsWith('image/')) {
      setExtracting(true);
      setExtractProgress(10);
      setExtractLabel('Initializing local Tesseract OCR…');
      try {
        const Tesseract = await import('tesseract.js');
        const worker = await Tesseract.createWorker('eng', 1, {
          logger: (m: { status?: string; progress?: number }) => {
            if (typeof m.progress === 'number') {
              setExtractProgress(Math.max(10, Math.round(m.progress * 100)));
            }
            if (m.status) setExtractLabel(`OCR: ${m.status}`);
          },
        });
        try {
          const out = await worker.recognize(file);
          const txt = out.data.text?.trim() ?? '';
          if (txt) {
            setSourceText(txt);
            toast('Image OCR completed locally', { kind: 'success' });
          } else {
            toast('No readable text detected in image', { kind: 'info' });
          }
        } finally {
          await worker.terminate();
        }
      } catch {
        toast('OCR unavailable offline (worker blocked). Paste text or use TXT/MD/PDF.', { kind: 'error' });
      } finally {
        setExtracting(false);
        setExtractProgress(0);
      }
      return;
    }

    const txt = await file.text();
    setSourceText(txt);
    toast(`Loaded ${file.name} (${txt.length.toLocaleString()} chars)`, { kind: 'success' });
  };

  const toggleEntityEnabled = (id: string) => {
    if (importedVault) {
      setImportedVault((prev) =>
        prev ? prev.map((e) => (e.id === id ? { ...e, enabled: !e.enabled } : e)) : prev
      );
      return;
    }
    setDisabledIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const addCustomRule = () => {
    const pat = newRulePattern.trim();
    if (!pat) return;
    setCustomRules((prev) => [
      ...prev,
      {
        id: `rule-${Date.now()}`,
        label: newRuleLabel.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '') || 'TERM',
        pattern: pat,
        isRegex: newRuleRegex,
        caseSensitive: false,
        enabled: true,
      },
    ]);
    setNewRulePattern('');
    toast(`Added custom rule "${pat}"`, { kind: 'success' });
  };

  const handleExportVault = async (encrypted: boolean) => {
    if (activeVault.length === 0) {
      toast('Vault is empty — nothing to export', { kind: 'info' });
      return;
    }
    const baseName = fileName.replace(/\.[^.]+$/, '') || 'firewall';
    if (encrypted) {
      if (passphrase.trim().length < 4) {
        toast('Enter a passphrase (4+ chars) to AES-256 encrypt the vault', { kind: 'error' });
        return;
      }
      const encJson = await encryptVaultJson(activeVault, passphrase.trim());
      downloadText(encJson, `${baseName}.vault.enc.json`, 'application/json');
      toast('Exported AES-256-GCM encrypted vault JSON', { kind: 'success' });
    } else {
      const plain = JSON.stringify({ format: 'ai-firewall-vault-plain', version: 1, vault: activeVault }, null, 2);
      downloadText(plain, `${baseName}.vault.json`, 'application/json');
      toast('Exported plain JSON vault (store securely!)', { kind: 'info' });
    }
  };

  const handleImportVaultFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await file.text();
      const res = await decryptOrParseVaultJson(raw, passphrase.trim() || undefined);
      setImportedVault(res.vault);
      setTab('restore');
      toast(
        res.encrypted
          ? `Decrypted & loaded ${res.vault.length} vault entries`
          : `Loaded ${res.vault.length} vault entries`,
        { kind: 'success' }
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to import vault JSON', { kind: 'error' });
    }
  };

  const handleClearVault = () => {
    setSourceText('');
    setAiResponseText('');
    setImportedVault(null);
    setDisabledIds(new Set());
    toast('Cleared RAM text & vault', { kind: 'info' });
  };

  const renderHighlightedOriginal = () => {
    if (!sourceText) {
      return <span className="text-[var(--text-muted)]">Paste or drop a confidential document above…</span>;
    }
    const nodes: React.ReactNode[] = [];
    let cursor = 0;
    const enabledSet = new Set(sanitized.vault.filter((v) => v.enabled).map((v) => v.id));

    sanitized.spans.forEach((span, idx) => {
      if (span.start > cursor) {
        nodes.push(sourceText.slice(cursor, span.start));
      }
      const meta = CATEGORY_META[span.category];
      const normKey = `${span.category}::${span.category === 'API_KEY' ? span.value.trim() : span.value.trim().replace(/\s+/g, ' ').replace(span.category === 'CREDIT_CARD' || span.category === 'AADHAAR' || span.category === 'PHONE' || span.category === 'BANK_ACCT' ? /[\s-]/g : /(?!)/g, '').toLowerCase()}`;
      const isActive = enabledSet.has(normKey);
      const vaultEntry = sanitized.vault.find((v) => v.id === normKey);
      nodes.push(
        <mark
          key={`${span.start}-${idx}`}
          title={`${meta.label}${vaultEntry ? ` → ${vaultEntry.placeholder}` : ''}`}
          className={`rounded border px-1 py-0.5 text-[12px] font-medium ${
            isActive
              ? `${meta.bgClass} ${meta.textClass}`
              : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)] line-through opacity-70'
          }`}
        >
          {span.value}
        </mark>
      );
      cursor = span.end;
    });
    if (cursor < sourceText.length) nodes.push(sourceText.slice(cursor));
    return nodes;
  };

  const renderHighlightedSanitized = () => {
    if (!sanitized.sanitizedText) {
      return <span className="text-[var(--text-muted)]">Sanitized output will appear here…</span>;
    }
    const parts = sanitized.sanitizedText.split(/(\[[A-Z][A-Z0-9_]{1,20}\])/g);
    const lookup = new Map(sanitized.vault.map((v) => [v.placeholder, v]));
    return parts.map((part, i) => {
      const entry = lookup.get(part);
      if (!entry) return <React.Fragment key={i}>{part}</React.Fragment>;
      const meta = CATEGORY_META[entry.category];
      return (
        <span
          key={i}
          title={`Redacted ${meta.label} (${entry.original})`}
          className={`inline-block rounded border px-1 py-0.2 font-mono text-[11px] font-semibold ${meta.bgClass} ${meta.textClass}`}
        >
          {part}
        </span>
      );
    });
  };

  const renderHighlightedRestored = () => {
    if (!restored.restoredText) {
      return <span className="text-[var(--text-muted)]">Restored AI response will appear here…</span>;
    }
    const map = new Map(activeVault.filter((v) => v.enabled).map((v) => [v.placeholder.toUpperCase(), v]));
    const parts = aiResponseText.split(/(\[\s*[A-Z][A-Z0-9_]{1,20}\s*\])/gi);
    return parts.map((part, idx) => {
      const m = part.match(/^\[\s*([A-Z][A-Z0-9_]{1,20})\s*\]$/i);
      if (m) {
        const entry = map.get(`[${m[1].toUpperCase()}]`);
        if (entry) {
          return (
            <mark
              key={idx}
              title={`Restored from ${entry.placeholder}`}
              className="rounded border border-emerald-500/40 bg-emerald-500/15 px-1 py-0.5 font-medium text-emerald-400"
            >
              {entry.original}
            </mark>
          );
        }
        return (
          <span
            key={idx}
            className="rounded border border-amber-500/40 bg-amber-500/15 px-1 py-0.5 font-mono text-xs text-amber-400"
            title="Placeholder not found in current vault"
          >
            {part}
          </span>
        );
      }
      return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
  };

  return (
    <ToolShell
      title="AI Firewall & Document Sanitizer"
      description="Strip PII, secrets, API keys, Aadhaar/PAN/GSTIN, bank accounts, Luhn-checked cards, companies & custom terms before pasting into ChatGPT/Claude — then restore real values back locally."
      badge="Zero-Trust Privacy"
      worksOfflineInstant
      onLoadSample={handleLoadSample}
      sampleLabel="Load Demo Contract"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
            variant="ghost"
            size="sm"
            onClick={handleClearVault}
            icon={<Trash2 className="h-3.5 w-3.5" />}
          >
            Clear RAM
          </ActionButton>
          <ActionButton
            variant="primary"
            size="sm"
            onClick={() => {
              downloadText(sanitized.sanitizedText, `sanitized-${fileName.replace(/\.[^.]+$/, '')}.txt`);
              toast('Downloaded sanitized document', { kind: 'success' });
            }}
            disabled={!sanitized.sanitizedText}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            Export Sanitized
          </ActionButton>
        </div>
      }
    >
      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard
          label="Unique Entities"
          value={sanitized.vault.length}
          hint={`${enabledCount} active in vault`}
          icon={<ShieldCheck className="h-4 w-4" />}
        />
        <StatCard
          label="Masked Occurrences"
          value={totalReplacements}
          hint={`${sanitized.spans.length} total spans found`}
          icon={<Lock className="h-4 w-4" />}
        />
        <StatCard
          label="Custom Rules"
          value={customRules.filter((r) => r.enabled).length}
          hint="Dictionary & regex"
          icon={<KeyRound className="h-4 w-4" />}
        />
        <StatCard
          label="Vault Mode"
          value={importedVault ? 'Imported' : 'RAM Only'}
          hint="Never leaves your browser"
          icon={<FileText className="h-4 w-4" />}
        />
      </div>

      {/* Navigation Tabs + Style Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs<ActiveTab>
          active={tab}
          onChange={setTab}
          tabs={[
            { id: 'sanitize', label: '1. Sanitize Document', badge: totalReplacements },
            { id: 'vault', label: '2. Mapping Vault & Rules', badge: activeVault.length },
            { id: 'restore', label: '3. Restore AI Response', badge: restored.restoredCount },
          ]}
        />
        <div className="flex items-center gap-2 text-xs">
          <span className="text-[var(--text-secondary)]">Placeholder style:</span>
          <button
            type="button"
            onClick={() => setStyle('friendly')}
            className={`cursor-pointer rounded-md border px-2.5 py-1 font-medium transition ${
              style === 'friendly'
                ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-400'
                : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
            }`}
          >
            [CLIENT_A]
          </button>
          <button
            type="button"
            onClick={() => setStyle('typed')}
            className={`cursor-pointer rounded-md border px-2.5 py-1 font-medium transition ${
              style === 'typed'
                ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-400'
                : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
            }`}
          >
            [COMPANY_1]
          </button>
        </div>
      </div>

      {extracting && (
        <SectionCard>
          <ProgressBar value={extractProgress} label={extractLabel} />
        </SectionCard>
      )}

      {/* TAB 1: SANITIZE */}
      {tab === 'sanitize' && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-3">
            <SectionCard
              title="Source Document Input"
              subtitle="Paste a contract, email, log, or ticket — or drop TXT, MD, PDF, or Image (OCR)"
              className="lg:col-span-2"
            >
              <textarea
                value={sourceText}
                onChange={(e) => {
                  setImportedVault(null);
                  setSourceText(e.target.value);
                }}
                placeholder="Paste confidential text here…"
                rows={7}
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] outline-none focus:border-indigo-500 studio-scrollbar"
              />
              <div className="mt-3">
                <DropZone
                  compact
                  accept=".txt,.md,.csv,.json,.log,.pdf,image/*"
                  onFiles={handleFileUpload}
                  title="Drop .txt, .md, .pdf or screenshot (local OCR)"
                  subtitle="File stays in browser RAM; OCR runs via lazy Tesseract worker"
                />
              </div>
            </SectionCard>

            <SectionCard
              title="Detector Toggles"
              subtitle="Click to enable/disable categories"
              actions={
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => setEnabledCategories({ ...DEFAULT_ENABLED_CATEGORIES })}
                >
                  All On
                </ActionButton>
              }
            >
              <div className="flex flex-wrap gap-1.5">
                {ALL_CATEGORIES.map((cat) => {
                  const meta = CATEGORY_META[cat];
                  const active = enabledCategories[cat];
                  const count = categoryCounts[cat] ?? 0;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() =>
                        setEnabledCategories((prev) => ({ ...prev, [cat]: !prev[cat] }))
                      }
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                        active
                          ? `${meta.bgClass} ${meta.textClass}`
                          : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-muted)] opacity-60'
                      }`}
                    >
                      <span>{meta.short}</span>
                      {count > 0 && <span className="rounded-full bg-black/25 px-1.5 text-[10px]">{count}</span>}
                    </button>
                  );
                })}
              </div>
            </SectionCard>
          </div>

          {/* Side-by-side comparison */}
          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard
              title="Original (Detected Spans Highlighted)"
              subtitle="Hover any highlight to see its replacement placeholder"
            >
              <div className="max-h-[420px] overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-xs leading-6 text-[var(--text-primary)] studio-scrollbar">
                {renderHighlightedOriginal()}
              </div>
            </SectionCard>

            <SectionCard
              title="Sanitized (Safe to Send to Any AI)"
              subtitle="Deterministic reversible placeholders — copy straight into ChatGPT/Claude"
              actions={
                <div className="flex items-center gap-2">
                  <CopyButton text={sanitized.sanitizedText} label="Copy Safe Prompt" />
                </div>
              }
            >
              <div className="max-h-[420px] overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-xs leading-6 text-[var(--text-primary)] studio-scrollbar">
                {renderHighlightedSanitized()}
              </div>
            </SectionCard>
          </div>
        </div>
      )}

      {/* TAB 2: VAULT & RULES */}
      {tab === 'vault' && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-3">
            <SectionCard
              title="Custom Dictionary / Regex Rules"
              subtitle="Protect internal codenames, employee IDs, or project names"
              className="lg:col-span-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={newRuleLabel}
                  onChange={(e) => setNewRuleLabel(e.target.value)}
                  placeholder="TAG (e.g. PROJ)"
                  className="w-28 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-xs font-mono text-[var(--text-primary)] outline-none focus:border-indigo-500"
                />
                <input
                  value={newRulePattern}
                  onChange={(e) => setNewRulePattern(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && addCustomRule()}
                  placeholder={newRuleRegex ? 'Regex pattern e.g. SEC-\\d{3}' : 'Exact term e.g. Project Orion'}
                  className="min-w-[200px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-indigo-500"
                />
                <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={newRuleRegex}
                    onChange={(e) => setNewRuleRegex(e.target.checked)}
                  />
                  Regex
                </label>
                <ActionButton
                  variant="primary"
                  size="sm"
                  onClick={addCustomRule}
                  icon={<Plus className="h-3.5 w-3.5" />}
                >
                  Add Rule
                </ActionButton>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {customRules.map((r) => (
                  <div
                    key={r.id}
                    className="inline-flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs"
                  >
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      onChange={() =>
                        setCustomRules((prev) =>
                          prev.map((x) => (x.id === r.id ? { ...x, enabled: !x.enabled } : x))
                        )
                      }
                    />
                    <span className="font-mono text-[10px] text-pink-400">[{r.label}]</span>
                    <span className="font-medium text-[var(--text-primary)]">{r.pattern}</span>
                    {r.isRegex && <span className="text-[10px] text-[var(--text-muted)]">rx</span>}
                    <button
                      type="button"
                      onClick={() => setCustomRules((prev) => prev.filter((x) => x.id !== r.id))}
                      className="cursor-pointer text-[var(--text-muted)] hover:text-rose-400"
                      aria-label="Remove rule"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </SectionCard>

            <SectionCard
              title="Vault Export / Import"
              subtitle="Optional AES-256-GCM encryption via Web Crypto API"
            >
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Passphrase (for AES-256 encrypt/decrypt)"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5 text-xs text-[var(--text-primary)] outline-none focus:border-indigo-500"
              />
              <div className="mt-2.5 flex flex-wrap gap-2">
                <ActionButton
                  variant="primary"
                  size="sm"
                  onClick={() => void handleExportVault(true)}
                  icon={<Lock className="h-3.5 w-3.5" />}
                >
                  Encrypted JSON
                </ActionButton>
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleExportVault(false)}
                  icon={<Download className="h-3.5 w-3.5" />}
                >
                  Plain JSON
                </ActionButton>
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => vaultImportRef.current?.click()}
                  icon={<Upload className="h-3.5 w-3.5" />}
                >
                  Import Vault
                </ActionButton>
                <input
                  ref={vaultImportRef}
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={handleImportVaultFile}
                />
              </div>
              {importedVault && (
                <div className="mt-2 flex items-center justify-between rounded-md bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-400">
                  <span>Using imported vault ({importedVault.length} keys)</span>
                  <button
                    type="button"
                    className="cursor-pointer underline"
                    onClick={() => setImportedVault(null)}
                  >
                    Revert
                  </button>
                </div>
              )}
            </SectionCard>
          </div>

          <SectionCard
            title="Reversible Mapping Vault"
            subtitle="Uncheck any entity to keep it visible in the sanitized output"
            actions={
              <div className="flex items-center gap-2">
                <input
                  value={vaultFilter}
                  onChange={(e) => setVaultFilter(e.target.value)}
                  placeholder="Filter vault…"
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1 text-xs text-[var(--text-primary)] outline-none focus:border-indigo-500"
                />
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => setDisabledIds(new Set())}
                  icon={<RefreshCw className="h-3 w-3" />}
                >
                  Enable All
                </ActionButton>
              </div>
            }
          >
            <div className="max-h-[420px] overflow-auto rounded-xl border border-[var(--border-subtle)] studio-scrollbar">
              <table className="min-w-full divide-y divide-[var(--border-subtle)] text-left text-xs">
                <thead className="sticky top-0 bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Mask</th>
                    <th className="px-3 py-2 font-semibold">Placeholder</th>
                    <th className="px-3 py-2 font-semibold">Category</th>
                    <th className="px-3 py-2 font-semibold">Original Value (RAM Only)</th>
                    <th className="px-3 py-2 text-right font-semibold">Hits</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {filteredVault.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-[var(--text-muted)]">
                        No entities match your filter.
                      </td>
                    </tr>
                  ) : (
                    filteredVault.map((entry) => {
                      const meta = CATEGORY_META[entry.category];
                      return (
                        <tr key={entry.id} className="hover:bg-[var(--bg-elevated)]/60">
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              checked={entry.enabled}
                              onChange={() => toggleEntityEnabled(entry.id)}
                              className="cursor-pointer"
                            />
                          </td>
                          <td className="px-3 py-2 font-mono font-semibold text-indigo-400">
                            {entry.placeholder}
                          </td>
                          <td className="px-3 py-2">
                            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${meta.bgClass} ${meta.textClass}`}>
                              {meta.short}
                            </span>
                          </td>
                          <td className="px-3 py-2 font-mono text-[var(--text-primary)]">
                            {entry.enabled ? entry.original : <span className="text-[var(--text-muted)] line-through">{entry.original}</span>}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-[var(--text-secondary)]">
                            {entry.count}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </SectionCard>
        </div>
      )}

      {/* TAB 3: RESTORE */}
      {tab === 'restore' && (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard
              title="Paste AI Response (with Placeholders)"
              subtitle="Paste ChatGPT, Claude, or Gemini's answer containing [CLIENT_A], [PAN_1], etc."
              actions={
                <ActionButton
                  variant="ghost"
                  size="sm"
                  onClick={() => setAiResponseText(DEMO_AI_RESPONSE_TEMPLATE)}
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                >
                  Load Demo Reply
                </ActionButton>
              }
            >
              <textarea
                value={aiResponseText}
                onChange={(e) => setAiResponseText(e.target.value)}
                rows={12}
                placeholder="Paste AI reply with placeholders like [CLIENT_A], [AMOUNT_1]…"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] outline-none focus:border-indigo-500 studio-scrollbar"
              />
            </SectionCard>

            <SectionCard
              title="Restored Final Output (Real Values Re-injected Locally)"
              subtitle={`${restored.restoredCount} placeholder(s) cleanly restored from RAM vault`}
              actions={
                <div className="flex items-center gap-2">
                  <CopyButton text={restored.restoredText} label="Copy Restored" />
                  <ActionButton
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      downloadText(restored.restoredText, `restored-${fileName.replace(/\.[^.]+$/, '')}.md`);
                      toast('Downloaded restored output', { kind: 'success' });
                    }}
                    icon={<Unlock className="h-3.5 w-3.5" />}
                  >
                    Export
                  </ActionButton>
                </div>
              }
            >
              <div className="max-h-[300px] min-h-[248px] overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3.5 text-xs leading-6 text-[var(--text-primary)] studio-scrollbar">
                {renderHighlightedRestored()}
              </div>
              {restored.unknownPlaceholders.length > 0 && (
                <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs text-amber-400">
                  <strong>Unmatched placeholders:</strong> {restored.unknownPlaceholders.join(', ')}. Make sure the matching vault is active or switch placeholder style.
                </div>
              )}
            </SectionCard>
          </div>

          {restored.usedPlaceholders.length > 0 && (
            <SectionCard title="Swap Audit Log" subtitle="Exact replacements performed during restore">
              <div className="flex flex-wrap gap-2">
                {restored.usedPlaceholders.map((u) => (
                  <div
                    key={u.placeholder}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs"
                  >
                    <span className="font-mono text-indigo-300">{u.placeholder}</span>
                    <span className="text-[var(--text-muted)]">→</span>
                    <span className="font-medium text-emerald-400">{u.original}</span>
                    {u.count > 1 && <span className="text-[10px] text-[var(--text-muted)]">×{u.count}</span>}
                  </div>
                ))}
              </div>
            </SectionCard>
          )}
        </div>
      )}
    </ToolShell>
  );
}
