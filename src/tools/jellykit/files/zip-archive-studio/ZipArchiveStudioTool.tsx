import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  File as FileIcon,
  FilePlus2,
  FolderOpen,
  Search,
  Trash2,
} from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  DisposableRegistry,
  downloadBlob,
  downloadText,
  DropZone,
  formatBytes,
  JSZip,
  SectionCard,
  SliderField,
  StatCard,
  Tabs,
  ToolShell,
  useToast,
} from '../../../../core';

type ZipTab = 'create' | 'extract';

interface CreateEntry {
  id: string;
  path: string;
  content: Blob | Uint8Array | string;
  size: number;
  mime: string;
}

interface ArchiveEntry {
  path: string;
  dir: boolean;
  uncompressedSize: number;
  compressedSize: number;
  date: Date | null;
  zipObj: JSZip.JSZipObject;
}

interface PreviewState {
  path: string;
  kind: 'text' | 'image' | 'binary';
  text?: string;
  imageUrl?: string;
  size: number;
}

function guessMime(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    txt: 'text/plain',
    md: 'text/markdown',
    json: 'application/json',
    js: 'text/javascript',
    ts: 'text/typescript',
    tsx: 'text/plain',
    css: 'text/css',
    html: 'text/html',
    csv: 'text/csv',
    xml: 'application/xml',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    bmp: 'image/bmp',
  };
  return map[ext] ?? 'application/octet-stream';
}

function isTextExt(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return [
    'txt', 'md', 'json', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'css', 'html', 'htm',
    'csv', 'tsv', 'xml', 'yaml', 'yml', 'toml', 'ini', 'env', 'log', 'sql', 'sh', 'py',
    'rs', 'go', 'dxf', 'srt', 'vtt', 'lrc',
  ].includes(ext);
}

function isImageExt(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'ico', 'svg'].includes(ext);
}

function sanitizeEntryPath(raw: string): string {
  return raw
    .replace(/\\/g, '/')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
}

async function buildDemoArchiveBlob(): Promise<Blob> {
  const zip = new JSZip();
  zip.file(
    'README.md',
    `# wobblekit Sample Archive\n\nGenerated 100% locally in browser RAM with zero network calls.\n\n## Contents\n- \`config/settings.json\`\n- \`notes/checklist.txt\`\n- \`assets/mark.svg\`\n- \`assets/sample-card.png\`\n`
  );
  zip.file(
    'config/settings.json',
    JSON.stringify(
      {
        app: 'wobblekit',
        offline: true,
        compression: 'DEFLATE',
        createdAt: new Date().toISOString(),
      },
      null,
      2
    )
  );
  zip.file(
    'notes/checklist.txt',
    '1. Verify archive integrity\n2. Inspect nested folder paths\n3. Extract single file or entire bundle\n4. Keep everything inside browser RAM\n'
  );
  zip.file(
    'assets/mark.svg',
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="240" height="240">\n  <rect width="120" height="120" rx="24" fill="#0a0a0a"/>\n  <rect x="24" y="24" width="72" height="72" rx="14" fill="none" stroke="#fafafa" stroke-width="8"/>\n  <circle cx="60" cy="60" r="16" fill="#fafafa"/>\n</svg>\n`
  );

  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(0, 0, 320, 180);
    ctx.strokeStyle = '#fafafa';
    ctx.lineWidth = 3;
    ctx.strokeRect(18, 18, 284, 144);
    ctx.fillStyle = '#fafafa';
    ctx.font = 'bold 20px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('WOBBLEKIT ZIP', 160, 86);
    ctx.fillStyle = '#a1a1aa';
    ctx.font = '12px monospace';
    ctx.fillText('320x180 PNG inside RAM', 160, 114);
  }
  const pngBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (pngBlob) {
    zip.file('assets/sample-card.png', pngBlob);
  }

  return await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

export default function ZipArchiveStudioTool() {
  const { toast } = useToast();
  const registryRef = useRef(new DisposableRegistry());
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<ZipTab>('create');

  // Create state
  const [entries, setEntries] = useState<CreateEntry[]>([]);
  const [zipName, setZipName] = useState('wobblekit-archive.zip');
  const [level, setLevel] = useState(6);
  const [includeManifest, setIncludeManifest] = useState(false);
  const [building, setBuilding] = useState(false);
  const [lastZipSize, setLastZipSize] = useState<number | null>(null);
  const [newEntryName, setNewEntryName] = useState('notes.txt');
  const [newEntryBody, setNewEntryBody] = useState('Created locally inside wobblekit ZIP Archive Studio.');

  // Extract state
  const [archiveName, setArchiveName] = useState('');
  const [archiveSize, setArchiveSize] = useState(0);
  const [loadedZip, setLoadedZip] = useState<JSZip | null>(null);
  const [archiveEntries, setArchiveEntries] = useState<ArchiveEntry[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [extracting, setExtracting] = useState(false);

  useEffect(() => {
    const reg = registryRef.current;
    return () => reg.disposeAll();
  }, []);

  const clearPreview = useCallback(() => {
    if (preview?.imageUrl) {
      registryRef.current.revokeObjectURL(preview.imageUrl);
    }
    setPreview(null);
  }, [preview]);

  const handleAddFiles = useCallback(
    (files: File[]) => {
      if (files.length === 0) return;
      const added: CreateEntry[] = files.map((file, idx) => {
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
        const path = sanitizeEntryPath(rel && rel.length > 0 ? rel : file.name) || `file-${idx}`;
        return {
          id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
          path,
          content: file,
          size: file.size,
          mime: file.type || guessMime(path),
        };
      });
      setEntries((prev) => [...prev, ...added]);
      setLastZipSize(null);
      toast(`Added ${added.length} file${added.length === 1 ? '' : 's'} to ZIP queue`, { kind: 'success' });
    },
    [toast]
  );

  const handleAddTextEntry = () => {
    const clean = sanitizeEntryPath(newEntryName);
    if (!clean) {
      toast('Enter a valid file path (e.g. docs/notes.txt)', { kind: 'warning' });
      return;
    }
    const bytes = new TextEncoder().encode(newEntryBody);
    setEntries((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        path: clean,
        content: bytes,
        size: bytes.byteLength,
        mime: guessMime(clean),
      },
    ]);
    setLastZipSize(null);
    toast(`Added ${clean}`, { kind: 'success' });
  };

  const handleBuildZip = async () => {
    if (entries.length === 0) {
      toast('Add at least one file before building a ZIP', { kind: 'warning' });
      return;
    }
    setBuilding(true);
    try {
      const zip = new JSZip();
      for (const e of entries) {
        const clean = sanitizeEntryPath(e.path);
        if (!clean) continue;
        zip.file(clean, e.content);
      }
      if (includeManifest) {
        zip.file(
          'manifest.json',
          JSON.stringify(
            {
              generatedBy: 'wobblekit ZIP Archive Studio',
              createdAt: new Date().toISOString(),
              compressionLevel: level,
              files: entries.map((e) => ({
                path: sanitizeEntryPath(e.path),
                bytes: e.size,
                mime: e.mime,
              })),
            },
            null,
            2
          )
        );
      }
      const blob = await zip.generateAsync({
        type: 'blob',
        compression: level === 0 ? 'STORE' : 'DEFLATE',
        compressionOptions: { level: Math.max(1, Math.min(9, level)) },
      });
      setLastZipSize(blob.size);
      const outName = zipName.trim().endsWith('.zip') ? zipName.trim() : `${zipName.trim() || 'archive'}.zip`;
      downloadBlob(blob, outName);
      toast(`Downloaded ${outName}`, {
        description: `${formatBytes(blob.size)} (${entries.length} entries)`,
        kind: 'success',
      });
    } catch (err) {
      toast('Failed to build ZIP', {
        description: err instanceof Error ? err.message : 'Compression error',
        kind: 'error',
      });
    } finally {
      setBuilding(false);
    }
  };

  const openZipBlob = useCallback(
    async (blob: Blob, name: string) => {
      setExtracting(true);
      clearPreview();
      try {
        const buf = await blob.arrayBuffer();
        const zip = await JSZip.loadAsync(buf);
        const list: ArchiveEntry[] = [];
        zip.forEach((relativePath, zipObj) => {
          const internal = zipObj as JSZip.JSZipObject & {
            _data?: { uncompressedSize?: number; compressedSize?: number };
          };
          list.push({
            path: relativePath,
            dir: zipObj.dir,
            uncompressedSize: internal._data?.uncompressedSize ?? 0,
            compressedSize: internal._data?.compressedSize ?? 0,
            date: zipObj.date ?? null,
            zipObj,
          });
        });
        list.sort((a, b) => a.path.localeCompare(b.path));
        setLoadedZip(zip);
        setArchiveEntries(list);
        setArchiveName(name);
        setArchiveSize(blob.size);
        setSelectedPaths(new Set(list.filter((e) => !e.dir).map((e) => e.path)));
        setTab('extract');
        toast(`Opened ${name}`, {
          description: `${list.filter((e) => !e.dir).length} file(s) indexed in RAM`,
          kind: 'success',
        });
      } catch (err) {
        toast('Could not open ZIP archive', {
          description: err instanceof Error ? err.message : 'Corrupted or non-ZIP file',
          kind: 'error',
        });
      } finally {
        setExtracting(false);
      }
    },
    [clearPreview, toast]
  );

  const handleLoadDemo = useCallback(async () => {
    if (tab === 'create') {
      const demoEntries: CreateEntry[] = [
        {
          id: 'demo-1',
          path: 'project/README.md',
          content: '# Local Project Bundle\n\nPacked completely inside browser RAM with zero server upload.\n',
          size: 74,
          mime: 'text/markdown',
        },
        {
          id: 'demo-2',
          path: 'project/config.json',
          content: JSON.stringify({ theme: 'monochrome', offline: true, version: '2.0' }, null, 2),
          size: 62,
          mime: 'application/json',
        },
        {
          id: 'demo-3',
          path: 'project/assets/badge.svg',
          content:
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" rx="16" fill="#0a0a0a"/><circle cx="40" cy="40" r="18" fill="#fafafa"/></svg>',
          size: 162,
          mime: 'image/svg+xml',
        },
      ];
      setEntries(demoEntries);
      setLastZipSize(null);
      toast('Loaded 3 demo files into ZIP builder', { kind: 'success' });
    } else {
      const blob = await buildDemoArchiveBlob();
      await openZipBlob(blob, 'wobblekit-demo.zip');
    }
  }, [openZipBlob, tab, toast]);

  const handlePreviewEntry = async (entry: ArchiveEntry) => {
    if (entry.dir) return;
    clearPreview();
    try {
      if (isImageExt(entry.path)) {
        const blob = await entry.zipObj.async('blob');
        const typed = new Blob([blob], { type: guessMime(entry.path) });
        const url = registryRef.current.createObjectURL(typed);
        setPreview({ path: entry.path, kind: 'image', imageUrl: url, size: blob.size });
      } else if (isTextExt(entry.path)) {
        const text = await entry.zipObj.async('string');
        setPreview({
          path: entry.path,
          kind: 'text',
          text: text.length > 60_000 ? `${text.slice(0, 60_000)}\n\n… [truncated for preview]` : text,
          size: text.length,
        });
      } else {
        const blob = await entry.zipObj.async('blob');
        setPreview({ path: entry.path, kind: 'binary', size: blob.size });
      }
    } catch (err) {
      toast('Preview failed', {
        description: err instanceof Error ? err.message : 'Unable to read entry',
        kind: 'error',
      });
    }
  };

  const handleExtractSingle = async (entry: ArchiveEntry) => {
    try {
      const blob = await entry.zipObj.async('blob');
      const base = entry.path.split('/').pop() || 'file';
      downloadBlob(new Blob([blob], { type: guessMime(entry.path) }), base);
    } catch (err) {
      toast('Extraction failed', {
        description: err instanceof Error ? err.message : 'Read error',
        kind: 'error',
      });
    }
  };

  const handleRepackSelected = async () => {
    if (!loadedZip || selectedPaths.size === 0) return;
    setExtracting(true);
    try {
      const out = new JSZip();
      for (const path of selectedPaths) {
        const entry = archiveEntries.find((e) => e.path === path && !e.dir);
        if (!entry) continue;
        const data = await entry.zipObj.async('uint8array');
        out.file(path, data);
      }
      const blob = await out.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
      downloadBlob(blob, `extracted-${archiveName || 'subset.zip'}`);
      toast(`Repacked ${selectedPaths.size} selected file(s)`, { kind: 'success' });
    } catch (err) {
      toast('Repack failed', {
        description: err instanceof Error ? err.message : 'Compression error',
        kind: 'error',
      });
    } finally {
      setExtracting(false);
    }
  };

  const rawTotal = useMemo(() => entries.reduce((sum, e) => sum + e.size, 0), [entries]);
  const estimatedRatio = level === 0 ? 1 : Math.max(0.35, 1 - level * 0.045);

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return archiveEntries.filter((e) => !q || e.path.toLowerCase().includes(q));
  }, [archiveEntries, searchQuery]);

  const totalUncompressed = useMemo(
    () => archiveEntries.filter((e) => !e.dir).reduce((s, e) => s + e.uncompressedSize, 0),
    [archiveEntries]
  );

  const manifestJson = useMemo(
    () =>
      JSON.stringify(
        {
          archive: archiveName,
          archiveBytes: archiveSize,
          fileCount: archiveEntries.filter((e) => !e.dir).length,
          entries: archiveEntries.map((e) => ({
            path: e.path,
            dir: e.dir,
            uncompressedBytes: e.uncompressedSize,
            compressedBytes: e.compressedSize,
            modified: e.date ? e.date.toISOString() : null,
          })),
        },
        null,
        2
      ),
    [archiveEntries, archiveName, archiveSize]
  );

  return (
    <ToolShell
      title="ZIP Archive Creator & Extractor"
      description="Create DEFLATE 0–9 ZIP bundles from files, folders, or inline text entries — or open existing .zip archives to browse trees, preview text/SVG/images, and extract cleanly in browser RAM."
      badge="Files #55"
      worksOfflineInstant
      onLoadSample={handleLoadDemo}
      sampleLabel={tab === 'create' ? 'Load Demo Sample' : 'Load Demo Archive'}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs<ZipTab>
          tabs={[
            { id: 'create', label: 'Create ZIP', badge: entries.length || undefined },
            { id: 'extract', label: 'Open / Extract ZIP', badge: archiveEntries.filter((e) => !e.dir).length || undefined },
          ]}
          active={tab}
          onChange={setTab}
        />
        {tab === 'create' && (
          <div className="flex items-center gap-2">
            <input
              ref={folderInputRef}
              type="file"
              multiple
              // eslint-disable-next-line @typescript-eslint/ban-ts-comment
              // @ts-ignore webkitdirectory is supported across Chromium/Firefox/Safari
              webkitdirectory=""
              className="hidden"
              onChange={(e) => {
                if (e.target.files) handleAddFiles(Array.from(e.target.files));
                e.target.value = '';
              }}
            />
            <ActionButton
              variant="secondary"
              size="sm"
              icon={<FolderOpen className="h-3.5 w-3.5" />}
              onClick={() => folderInputRef.current?.click()}
            >
              Add Folder
            </ActionButton>
            <ActionButton
              variant="primary"
              size="sm"
              loading={building}
              disabled={entries.length === 0}
              icon={<Download className="h-3.5 w-3.5" />}
              onClick={handleBuildZip}
            >
              Download .zip
            </ActionButton>
          </div>
        )}
      </div>

      {tab === 'create' ? (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard label="Queued Files" value={entries.length} />
            <StatCard label="Raw Size" value={formatBytes(rawTotal)} />
            <StatCard
              label={lastZipSize !== null ? 'Last Built ZIP' : 'Estimated ZIP'}
              value={formatBytes(lastZipSize !== null ? lastZipSize : Math.round(rawTotal * estimatedRatio))}
              hint={level === 0 ? 'STORE (uncompressed)' : `DEFLATE level ${level}`}
            />
            <StatCard
              label="Space Saved"
              value={
                lastZipSize !== null && rawTotal > 0
                  ? `${Math.max(0, Math.round((1 - lastZipSize / rawTotal) * 100))}%`
                  : rawTotal > 0
                    ? `~${Math.round((1 - estimatedRatio) * 100)}%`
                    : '0%'
              }
            />
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            <div className="space-y-4 lg:col-span-2">
              <DropZone
                multiple
                onFiles={handleAddFiles}
                title="Drop multiple files to pack into a ZIP"
                subtitle="Or use Add Folder above to preserve nested directory paths"
                compact={entries.length > 0}
              />

              {entries.length > 0 && (
                <SectionCard
                  title={`Archive Entries (${entries.length})`}
                  subtitle="Click any path to rename or nest into folders (e.g. docs/readme.md)"
                  actions={
                    <ActionButton
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEntries([]);
                        setLastZipSize(null);
                      }}
                    >
                      Clear All
                    </ActionButton>
                  }
                >
                  <div className="max-h-96 space-y-2 overflow-auto pr-1 studio-scrollbar">
                    {entries.map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2"
                      >
                        <FileIcon className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                        <input
                          value={entry.path}
                          onChange={(e) => {
                            const val = e.target.value;
                            setEntries((prev) => prev.map((x) => (x.id === entry.id ? { ...x, path: val } : x)));
                          }}
                          className="min-w-0 flex-1 bg-transparent font-mono text-xs text-[var(--text-primary)] outline-none"
                          aria-label="Entry path inside ZIP"
                        />
                        <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                          {formatBytes(entry.size)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setEntries((prev) => prev.filter((x) => x.id !== entry.id));
                            setLastZipSize(null);
                          }}
                          className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                          aria-label={`Remove ${entry.path}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </SectionCard>
              )}
            </div>

            <div className="space-y-4">
              <SectionCard title="ZIP Settings">
                <div className="space-y-4">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-[var(--text-secondary)]">Output Filename</span>
                    <input
                      value={zipName}
                      onChange={(e) => setZipName(e.target.value)}
                      className="w-full rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                    />
                  </label>
                  <SliderField
                    label="Compression Level (0 = STORE)"
                    value={level}
                    min={0}
                    max={9}
                    step={1}
                    onChange={setLevel}
                  />
                  <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeManifest}
                      onChange={(e) => setIncludeManifest(e.target.checked)}
                    />
                    Include manifest.json metadata file
                  </label>
                  <ActionButton
                    variant="primary"
                    className="w-full"
                    loading={building}
                    disabled={entries.length === 0}
                    icon={<Download className="h-4 w-4" />}
                    onClick={handleBuildZip}
                  >
                    Build & Download ZIP
                  </ActionButton>
                </div>
              </SectionCard>

              <SectionCard title="Add Inline Text / JSON File">
                <div className="space-y-2.5">
                  <input
                    value={newEntryName}
                    onChange={(e) => setNewEntryName(e.target.value)}
                    placeholder="docs/note.txt"
                    className="w-full rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                  />
                  <textarea
                    value={newEntryBody}
                    onChange={(e) => setNewEntryBody(e.target.value)}
                    rows={4}
                    className="w-full rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] p-2.5 font-mono text-xs text-[var(--text-primary)] outline-none"
                  />
                  <ActionButton
                    variant="secondary"
                    size="sm"
                    className="w-full"
                    icon={<FilePlus2 className="h-3.5 w-3.5" />}
                    onClick={handleAddTextEntry}
                  >
                    Add Entry
                  </ActionButton>
                </div>
              </SectionCard>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {!loadedZip ? (
            <DropZone
              accept=".zip,application/zip"
              onFiles={(files) => {
                const f = files[0];
                if (f) void openZipBlob(f, f.name);
              }}
              title="Drop a .zip archive to browse, preview & extract"
              subtitle="Or click Load Demo Archive above to explore a nested sample bundle"
            />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatCard label="Archive" value={archiveName} hint={formatBytes(archiveSize)} />
                <StatCard label="Files" value={archiveEntries.filter((e) => !e.dir).length} />
                <StatCard label="Uncompressed" value={formatBytes(totalUncompressed)} />
                <StatCard
                  label="Compression Ratio"
                  value={
                    totalUncompressed > 0
                      ? `${Math.max(0, Math.round((1 - archiveSize / totalUncompressed) * 100))}% smaller`
                      : '—'
                  }
                />
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
                <SectionCard
                  className="lg:col-span-3"
                  title="Archive Tree"
                  actions={
                    <div className="flex flex-wrap items-center gap-2">
                      <ActionButton
                        variant="secondary"
                        size="sm"
                        loading={extracting}
                        disabled={selectedPaths.size === 0}
                        onClick={handleRepackSelected}
                        icon={<Download className="h-3.5 w-3.5" />}
                      >
                        Zip Selected ({selectedPaths.size})
                      </ActionButton>
                      <ActionButton
                        variant="ghost"
                        size="sm"
                        onClick={() => downloadText(manifestJson, `${archiveName}.manifest.json`, 'application/json')}
                      >
                        Manifest JSON
                      </ActionButton>
                      <DropZone
                        accept=".zip,application/zip"
                        onFiles={(files) => {
                          const f = files[0];
                          if (f) void openZipBlob(f, f.name);
                        }}
                        compact
                        title="Open Another"
                        subtitle=""
                        className="!px-3 !py-1.5 !flex-row !gap-1.5 !rounded-lg"
                      />
                    </div>
                  }
                >
                  <div className="mb-3 flex items-center gap-2 rounded-lg border border-[var(--border-muted)] bg-[var(--bg-input)] px-3 py-1.5">
                    <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <input
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Filter entries by path..."
                      className="w-full bg-transparent text-xs text-[var(--text-primary)] outline-none"
                    />
                  </div>
                  <div className="max-h-96 space-y-1.5 overflow-auto pr-1 studio-scrollbar">
                    {filteredEntries.map((e) => {
                      const depth = Math.max(0, e.path.replace(/\/$/, '').split('/').length - 1);
                      const checked = selectedPaths.has(e.path);
                      return (
                        <div
                          key={e.path}
                          className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                            preview?.path === e.path
                              ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)]'
                              : 'border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)]/60'
                          }`}
                          style={{ paddingLeft: `${10 + Math.min(4, depth) * 14}px` }}
                        >
                          {!e.dir && (
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => {
                                setSelectedPaths((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(e.path)) next.delete(e.path);
                                  else next.add(e.path);
                                  return next;
                                });
                              }}
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => void handlePreviewEntry(e)}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left cursor-pointer"
                          >
                            {e.dir ? (
                              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                            ) : (
                              <FileIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                            )}
                            <span className="truncate font-mono text-[var(--text-primary)]">{e.path}</span>
                          </button>
                          {!e.dir && (
                            <>
                              <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)]">
                                {formatBytes(e.uncompressedSize)}
                              </span>
                              <button
                                type="button"
                                onClick={() => void handleExtractSingle(e)}
                                className="rounded border border-[var(--border-subtle)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
                              >
                                Extract
                              </button>
                            </>
                          )}
                        </div>
                      );
                    })}
                    {filteredEntries.length === 0 && (
                      <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                        No archive entries match your filter.
                      </div>
                    )}
                  </div>
                </SectionCard>

                <SectionCard
                  className="lg:col-span-2"
                  title="Inline Preview"
                  subtitle={preview ? preview.path : 'Click any file in the tree to preview'}
                  actions={
                    preview?.text ? <CopyButton text={preview.text} label="Copy" /> : undefined
                  }
                >
                  {!preview && (
                    <div className="flex min-h-[240px] items-center justify-center rounded-xl border border-dashed border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
                      Supports text, code, JSON, Markdown, SVG & images
                    </div>
                  )}
                  {preview?.kind === 'image' && preview.imageUrl && (
                    <div className="flex flex-col items-center gap-2 rounded-xl border border-[var(--border-subtle)] p-4 studio-checkerboard">
                      <img
                        src={preview.imageUrl}
                        alt={preview.path}
                        className="max-h-72 max-w-full rounded object-contain"
                      />
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        {formatBytes(preview.size)}
                      </span>
                    </div>
                  )}
                  {preview?.kind === 'text' && (
                    <pre className="max-h-80 overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-primary)] studio-scrollbar">
                      <code>{preview.text}</code>
                    </pre>
                  )}
                  {preview?.kind === 'binary' && (
                    <div className="flex min-h-[200px] flex-col items-center justify-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-center text-xs text-[var(--text-secondary)]">
                      <FileIcon className="h-6 w-6 text-[var(--text-muted)]" />
                      <div>Binary file ({formatBytes(preview.size)})</div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        Click Extract to download or open in Hex Viewer (#56).
                      </div>
                    </div>
                  )}
                </SectionCard>
              </div>
            </>
          )}
        </div>
      )}
    </ToolShell>
  );
}
