import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronLeft, ChevronRight, Download, Search, ShieldCheck } from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  downloadText,
  DropZone,
  formatBytes,
  SectionCard,
  SliderField,
  StatCard,
  Tabs,
  ToolShell,
  useToast,
} from '../../../../core';
import {
  computeEntropyAndHistogram,
  detectFileFormat,
  extractStrings,
  type DetectionResult,
} from './magicSignatures';

type InspectorTab = 'hex' | 'strings' | 'entropy';

const PAGE_SIZES = [1024, 2048, 4096];
const MAX_SCAN_BYTES = 2 * 1024 * 1024; // 2 MB bounded scan for snappy RAM safety

function toHex(b: number): string {
  return b.toString(16).toUpperCase().padStart(2, '0');
}

function toOffsetHex(n: number): string {
  return n.toString(16).toUpperCase().padStart(8, '0');
}

function makeFakeTxtPngBlob(): { blob: Blob; name: string } {
  // Real PNG header + minimal IHDR + tEXt metadata disguised with .txt extension
  const bytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
    0xde, 0x00, 0x00, 0x00, 0x29, 0x74, 0x45, 0x58,
    0x74, 0x43, 0x6f, 0x6d, 0x6d, 0x65, 0x6e, 0x74,
    0x00, ...new TextEncoder().encode('Disguised PNG header inside .txt!'),
    0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
    0xae, 0x42, 0x60, 0x82,
  ]);
  return { blob: new Blob([bytes], { type: 'text/plain' }), name: 'suspicious-notes.txt' };
}

function makeDemoPdfBlob(): { blob: Blob; name: string } {
  const txt = `%PDF-1.7
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj
% wobblekit magic-byte demo PDF fixture
%%EOF
`;
  return { blob: new Blob([txt], { type: 'application/pdf' }), name: 'sample-header.pdf' };
}

export default function HexMagicInspectorTool() {
  const { toast } = useToast();

  const [file, setFile] = useState<Blob | null>(null);
  const [fileName, setFileName] = useState('');
  const [detection, setDetection] = useState<DetectionResult | null>(null);
  const [entropyInfo, setEntropyInfo] = useState<{ entropy: number; bins: Uint32Array; label: string } | null>(null);
  const [scanBytes, setScanBytes] = useState<Uint8Array>(new Uint8Array());

  const [tab, setTab] = useState<InspectorTab>('hex');
  const [pageSize, setPageSize] = useState(1024);
  const [offset, setOffset] = useState(0);
  const [pageBytes, setPageBytes] = useState<Uint8Array>(new Uint8Array());
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [jumpInput, setJumpInput] = useState('0x0');

  const [searchMode, setSearchMode] = useState<'ascii' | 'hex'>('ascii');
  const [searchTerm, setSearchTerm] = useState('');
  const [searchHits, setSearchHits] = useState<number[]>([]);

  const [minStrLen, setMinStrLen] = useState(5);
  const [includeUtf16, setIncludeUtf16] = useState(false);

  const loadBlob = useCallback(
    async (blob: Blob, name: string) => {
      try {
        const headSize = Math.min(blob.size, 8192);
        const headBuf = new Uint8Array(await blob.slice(0, headSize).arrayBuffer());
        const scanSlice = new Uint8Array(await blob.slice(0, Math.min(blob.size, MAX_SCAN_BYTES)).arrayBuffer());

        setFile(blob);
        setFileName(name);
        setDetection(detectFileFormat(headBuf, name));
        setEntropyInfo(computeEntropyAndHistogram(scanSlice));
        setScanBytes(scanSlice);
        setOffset(0);
        setJumpInput('0x0');
        setSearchHits([]);
        toast(`Inspected ${name}`, { kind: 'success' });
      } catch (err) {
        toast('Failed to read file bytes', {
          description: err instanceof Error ? err.message : 'Read error',
          kind: 'error',
        });
      }
    },
    [toast]
  );

  // Chunked slice read whenever page/offset changes
  useEffect(() => {
    if (!file) {
      setPageBytes(new Uint8Array());
      return;
    }
    let cancelled = false;
    void file
      .slice(offset, Math.min(file.size, offset + pageSize))
      .arrayBuffer()
      .then((buf) => {
        if (!cancelled) setPageBytes(new Uint8Array(buf));
      });
    return () => {
      cancelled = true;
    };
  }, [file, offset, pageSize]);

  const handleLoadDemoMismatch = () => {
    const d = makeFakeTxtPngBlob();
    void loadBlob(d.blob, d.name);
  };

  const handleLoadDemoPdf = () => {
    const d = makeDemoPdfBlob();
    void loadBlob(d.blob, d.name);
  };

  const handleJump = () => {
    if (!file) return;
    const raw = jumpInput.trim().toLowerCase();
    const parsed = raw.startsWith('0x') ? parseInt(raw.slice(2), 16) : parseInt(raw, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      toast('Enter a valid decimal or 0x hex offset', { kind: 'warning' });
      return;
    }
    const clamped = Math.min(Math.max(0, file.size - 1), Math.floor(parsed / 16) * 16);
    setOffset(clamped);
  };

  const handleSearch = () => {
    const q = searchTerm.trim();
    if (!q || scanBytes.length === 0) return;
    let needle: Uint8Array;
    if (searchMode === 'hex') {
      const cleaned = q.replace(/[^0-9a-fA-F]/g, '');
      if (cleaned.length < 2 || cleaned.length % 2 !== 0) {
        toast('Hex query must contain pairs of hex digits (e.g. 89 50 4E 47)', { kind: 'warning' });
        return;
      }
      needle = new Uint8Array(cleaned.length / 2);
      for (let i = 0; i < needle.length; i++) needle[i] = parseInt(cleaned.slice(i * 2, i * 2 + 2), 16);
    } else {
      needle = new TextEncoder().encode(q);
    }

    const hits: number[] = [];
    for (let i = 0; i <= scanBytes.length - needle.length; i++) {
      let ok = true;
      for (let j = 0; j < needle.length; j++) {
        if (scanBytes[i + j] !== needle[j]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        hits.push(i);
        if (hits.length >= 200) break;
      }
    }
    setSearchHits(hits);
    if (hits.length > 0) {
      setOffset(Math.floor(hits[0] / 16) * 16);
      toast(`Found ${hits.length} match${hits.length === 1 ? '' : 'es'}`, { kind: 'success' });
    } else {
      toast('No matches in scanned window', { kind: 'info' });
    }
  };

  const strings = useMemo(
    () => (tab === 'strings' ? extractStrings(scanBytes, minStrLen, includeUtf16, 400) : []),
    [includeUtf16, minStrLen, scanBytes, tab]
  );

  const hexRows = useMemo(() => {
    const rows: { rowOffset: number; bytes: number[] }[] = [];
    for (let i = 0; i < pageBytes.length; i += 16) {
      rows.push({
        rowOffset: offset + i,
        bytes: Array.from(pageBytes.subarray(i, i + 16)),
      });
    }
    return rows;
  }, [offset, pageBytes]);

  const maxBin = useMemo(() => {
    if (!entropyInfo) return 1;
    let m = 1;
    for (let i = 0; i < 256; i++) if (entropyInfo.bins[i] > m) m = entropyInfo.bins[i];
    return m;
  }, [entropyInfo]);

  const reportJson = useMemo(
    () =>
      JSON.stringify(
        {
          fileName,
          fileBytes: file?.size ?? 0,
          scannedBytes: scanBytes.length,
          detection,
          entropy: entropyInfo?.entropy ?? 0,
          entropyAssessment: entropyInfo?.label ?? '',
          stringsSample: extractStrings(scanBytes, minStrLen, false, 60).map((s) => s.value),
        },
        null,
        2
      ),
    [detection, entropyInfo, file?.size, fileName, minStrLen, scanBytes]
  );

  const hoveredByte = hoverIdx !== null && hoverIdx < pageBytes.length ? pageBytes[hoverIdx] : null;
  const hitSet = useMemo(() => new Set(searchHits), [searchHits]);

  return (
    <ToolShell
      title="Hex Viewer & Magic-Bytes File Inspector"
      description="Inspect any binary or text file strictly in RAM: detect 34+ magic-byte signatures, catch extension mismatches, measure Shannon entropy, paginate 16-byte Hex+ASCII slices, search bytes, and extract printable strings."
      badge="Files #56"
      worksOfflineInstant
      onLoadSample={handleLoadDemoMismatch}
      sampleLabel="Load Demo (Fake .txt)"
      actions={
        <div className="flex flex-wrap gap-2">
          <ActionButton variant="secondary" size="sm" onClick={handleLoadDemoPdf}>
            Demo PDF
          </ActionButton>
          {file && (
            <ActionButton
              variant="secondary"
              size="sm"
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={() => downloadText(reportJson, `${fileName || 'file'}.inspect.json`, 'application/json')}
            >
              Export Report
            </ActionButton>
          )}
        </div>
      }
    >
      {!file ? (
        <DropZone
          onFiles={(files) => {
            if (files[0]) void loadBlob(files[0], files[0].name);
          }}
          title="Drop ANY file to inspect magic bytes, entropy, strings & hex"
          subtitle="Uses chunked Blob.slice() reads — large multi-MB files stay fast in RAM"
        />
      ) : (
        <div className="space-y-5">
          {detection?.mismatch && (
            <div className="flex items-start gap-3 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-4 text-sm">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--text-primary)]" />
              <div>
                <div className="font-semibold text-[var(--text-primary)]">
                  Extension mismatch detected
                </div>
                <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
                  Filename ends in <code className="font-mono font-semibold">.{detection.actualExtension}</code>, but magic bytes identify{' '}
                  <strong>{detection.format}</strong> (expected: {detection.expectedExtensions.map((e) => `.${e}`).join(', ')}).
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard
              label="Detected Format"
              value={detection?.category ?? '—'}
              hint={detection?.format}
              icon={detection?.mismatch ? <AlertTriangle className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
            />
            <StatCard
              label="File Size"
              value={formatBytes(file.size)}
              hint={file.size > MAX_SCAN_BYTES ? 'Scanned first 2 MB' : 'Scanned 100%'}
            />
            <StatCard
              label="Shannon Entropy"
              value={`${entropyInfo?.entropy.toFixed(2) ?? '0.00'} / 8`}
              hint={entropyInfo?.label}
            />
            <StatCard
              label="Signature"
              value={detection?.actualExtension ?? '—'}
              hint={detection?.signatureLabel}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <Tabs<InspectorTab>
              tabs={[
                { id: 'hex', label: 'Hex + ASCII' },
                { id: 'strings', label: 'Strings Extractor' },
                { id: 'entropy', label: 'Byte Histogram & Report' },
              ]}
              active={tab}
              onChange={setTab}
            />
            <DropZone
              onFiles={(files) => {
                if (files[0]) void loadBlob(files[0], files[0].name);
              }}
              compact
              title="Inspect Another File"
              subtitle=""
              className="!px-3 !py-1.5 !flex-row !gap-2 !rounded-lg"
            />
          </div>

          {tab === 'hex' && (
            <SectionCard
              title={`Hex Viewer — ${fileName}`}
              subtitle={`Offset 0x${toOffsetHex(offset)} – 0x${toOffsetHex(Math.max(0, offset + pageBytes.length - 1))} of ${formatBytes(file.size)}`}
              actions={
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={pageSize}
                    onChange={(e) => setPageSize(Number(e.target.value))}
                    className="rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-2 py-1 text-xs text-[var(--text-primary)]"
                  >
                    {PAGE_SIZES.map((s) => (
                      <option key={s} value={s}>
                        {s / 1024} KB / page
                      </option>
                    ))}
                  </select>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - pageSize))}
                    icon={<ChevronLeft className="h-3.5 w-3.5" />}
                  >
                    Prev
                  </ActionButton>
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    disabled={offset + pageSize >= file.size}
                    onClick={() => setOffset(Math.min(file.size - 1, offset + pageSize))}
                    icon={<ChevronRight className="h-3.5 w-3.5" />}
                  >
                    Next
                  </ActionButton>
                </div>
              }
            >
              {/* Search & Jump bar */}
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <div className="flex flex-1 min-w-[220px] items-center gap-1.5 rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-2 py-1">
                  <select
                    value={searchMode}
                    onChange={(e) => setSearchMode(e.target.value as 'ascii' | 'hex')}
                    className="bg-transparent text-[11px] font-medium text-[var(--text-secondary)] outline-none"
                  >
                    <option value="ascii">ASCII</option>
                    <option value="hex">HEX</option>
                  </select>
                  <input
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                    placeholder={searchMode === 'hex' ? '89 50 4E 47' : 'IHDR, PDF, comment...'}
                    className="w-full bg-transparent font-mono text-xs text-[var(--text-primary)] outline-none"
                  />
                  <ActionButton size="sm" variant="secondary" icon={<Search className="h-3 w-3" />} onClick={handleSearch}>
                    Find
                  </ActionButton>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    value={jumpInput}
                    onChange={(e) => setJumpInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleJump()}
                    className="w-28 rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-2 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                    placeholder="0x0000"
                  />
                  <ActionButton size="sm" variant="secondary" onClick={handleJump}>
                    Jump
                  </ActionButton>
                </div>
              </div>

              {searchHits.length > 0 && (
                <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-[var(--text-muted)]">Hits ({searchHits.length}):</span>
                  {searchHits.slice(0, 12).map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setOffset(Math.floor(h / 16) * 16)}
                      className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                    >
                      0x{h.toString(16).toUpperCase()}
                    </button>
                  ))}
                </div>
              )}

              {/* Hex grid */}
              <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-[11px] leading-6 studio-scrollbar">
                <div className="min-w-[680px]">
                  <div className="mb-1 flex border-b border-[var(--border-subtle)] pb-1 text-[10px] text-[var(--text-muted)]">
                    <span className="w-24 shrink-0">OFFSET</span>
                    <span className="flex-1">00 01 02 03 04 05 06 07  08 09 0A 0B 0C 0D 0E 0F</span>
                    <span className="w-40 shrink-0 pl-3">ASCII</span>
                  </div>
                  {hexRows.map((row) => (
                    <div key={row.rowOffset} className="flex items-center whitespace-pre">
                      <span className="w-24 shrink-0 text-[var(--text-muted)]">{toOffsetHex(row.rowOffset)}</span>
                      <span className="flex flex-1 flex-wrap gap-x-1">
                        {row.bytes.map((b, i) => {
                          const abs = row.rowOffset + i;
                          const rel = abs - offset;
                          const isHover = hoverIdx === rel;
                          const isHit = hitSet.has(abs);
                          return (
                            <span
                              key={i}
                              onMouseEnter={() => setHoverIdx(rel)}
                              onMouseLeave={() => setHoverIdx(null)}
                              className={`rounded px-0.5 ${i === 8 ? 'ml-2' : ''} ${
                                isHover
                                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                                  : isHit
                                    ? 'underline decoration-2 font-bold text-[var(--text-primary)]'
                                    : b === 0
                                      ? 'text-[var(--text-muted)]'
                                      : 'text-[var(--text-primary)]'
                              }`}
                            >
                              {toHex(b)}
                            </span>
                          );
                        })}
                      </span>
                      <span className="w-40 shrink-0 pl-3 tracking-tight">
                        {row.bytes.map((b, i) => {
                          const rel = row.rowOffset - offset + i;
                          const ch = b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
                          return (
                            <span
                              key={i}
                              onMouseEnter={() => setHoverIdx(rel)}
                              onMouseLeave={() => setHoverIdx(null)}
                              className={
                                hoverIdx === rel
                                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                                  : ch === '.'
                                    ? 'text-[var(--text-muted)]'
                                    : 'text-[var(--text-primary)]'
                              }
                            >
                              {ch}
                            </span>
                          );
                        })}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {hoveredByte !== null && hoverIdx !== null && (
                <div className="mt-2 flex flex-wrap gap-4 font-mono text-[11px] text-[var(--text-secondary)]">
                  <span>offset: 0x{toOffsetHex(offset + hoverIdx)} ({offset + hoverIdx})</span>
                  <span>hex: 0x{toHex(hoveredByte)}</span>
                  <span>uint8: {hoveredByte}</span>
                  <span>int8: {hoveredByte > 127 ? hoveredByte - 256 : hoveredByte}</span>
                  <span>bin: {hoveredByte.toString(2).padStart(8, '0')}</span>
                  <span>ascii: {hoveredByte >= 32 && hoveredByte <= 126 ? `'${String.fromCharCode(hoveredByte)}'` : '(non-printable)'}</span>
                </div>
              )}
            </SectionCard>
          )}

          {tab === 'strings' && (
            <SectionCard
              title={`Printable Strings (${strings.length})`}
              subtitle="Extracted from scanned window (max 2 MB, capped at 400 strings)"
              actions={
                <div className="flex flex-wrap items-center gap-3">
                  <div className="w-36">
                    <SliderField label="Min Length" value={minStrLen} min={4} max={24} step={1} onChange={setMinStrLen} />
                  </div>
                  <label className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)] cursor-pointer">
                    <input type="checkbox" checked={includeUtf16} onChange={(e) => setIncludeUtf16(e.target.checked)} />
                    UTF-16LE
                  </label>
                  <CopyButton text={strings.map((s) => s.value).join('\n')} label="Copy All" />
                  <ActionButton
                    size="sm"
                    variant="secondary"
                    icon={<Download className="h-3.5 w-3.5" />}
                    onClick={() =>
                      downloadText(
                        strings.map((s) => `0x${toOffsetHex(s.offset)} [${s.encoding}] ${s.value}`).join('\n'),
                        `${fileName}.strings.txt`
                      )
                    }
                  >
                    TXT
                  </ActionButton>
                </div>
              }
            >
              <div className="max-h-96 space-y-1 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-[11px] studio-scrollbar">
                {strings.map((s, i) => (
                  <div key={`${s.offset}-${i}`} className="flex gap-3 border-b border-[var(--border-subtle)]/60 py-1 last:border-b-0">
                    <button
                      type="button"
                      onClick={() => {
                        setOffset(Math.floor(s.offset / 16) * 16);
                        setTab('hex');
                      }}
                      className="shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)] underline-offset-2 hover:underline cursor-pointer"
                    >
                      0x{toOffsetHex(s.offset)}
                    </button>
                    <span className="shrink-0 rounded border border-[var(--border-subtle)] px-1 text-[9px] text-[var(--text-muted)]">
                      {s.encoding}
                    </span>
                    <span className="break-all text-[var(--text-primary)]">{s.value}</span>
                  </div>
                ))}
                {strings.length === 0 && (
                  <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                    No printable strings found with min length {minStrLen}.
                  </div>
                )}
              </div>
            </SectionCard>
          )}

          {tab === 'entropy' && entropyInfo && (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <SectionCard
                title="256-Byte Frequency Histogram"
                subtitle={`Entropy ${entropyInfo.entropy.toFixed(3)} bits/byte — ${entropyInfo.label}`}
              >
                <svg viewBox="0 0 256 110" className="h-44 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2">
                  {Array.from(entropyInfo.bins, (cnt, idx) => {
                    const h = Math.max(cnt > 0 ? 1 : 0, Math.round((cnt / maxBin) * 96));
                    return (
                      <rect
                        key={idx}
                        x={idx}
                        y={102 - h}
                        width={1}
                        height={h}
                        fill="currentColor"
                        className="text-[var(--text-primary)]"
                        opacity={0.85}
                      />
                    );
                  })}
                  <text x={2} y={109} fontSize="6" fill="currentColor" opacity={0.5}>0x00</text>
                  <text x={120} y={109} fontSize="6" fill="currentColor" opacity={0.5}>0x80</text>
                  <text x={236} y={109} fontSize="6" fill="currentColor" opacity={0.5}>0xFF</text>
                </svg>
              </SectionCard>

              <SectionCard
                title="Inspection JSON Report"
                actions={<CopyButton text={reportJson} label="Copy JSON" />}
              >
                <pre className="max-h-56 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-[11px] text-[var(--text-primary)] studio-scrollbar">
                  <code>{reportJson}</code>
                </pre>
              </SectionCard>
            </div>
          )}
        </div>
      )}
    </ToolShell>
  );
}
