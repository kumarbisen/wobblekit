import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  Cpu,
  HardDrive,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import type { ToolCategory, ToolDefinition } from '../core/types';
import {
  AI_STUDIO_CATEGORIES,
  CATEGORY_META,
  CATEGORY_ORDER,
  EXPECTED_TOOL_COUNT,
  KIT_SUITE_CATEGORIES,
  createEmptyCategoryMap,
} from '../registry/tools';
import { ToolIcon } from './iconMap';

const FAV_KEY = 'las-favorites';

const TRUST_ITEMS = [
  {
    icon: Sparkles,
    title: 'Free & Local',
    desc: 'Every tool runs directly in your browser with zero subscriptions, accounts, or paywalls.',
  },
  {
    icon: ShieldCheck,
    title: 'Zero File Uploads',
    desc: 'PDFs, Aadhaar scans, bank statements, photos & audio never leave your device RAM.',
  },
  {
    icon: WifiOff,
    title: 'Works Offline',
    desc: 'Built-in algorithms work immediately offline — optional AI models cache locally.',
  },
  {
    icon: Zap,
    title: 'WebGPU Accelerated',
    desc: 'Uses your GPU via WebGPU when available, falling back smoothly to WebGL2 and WASM.',
  },
  {
    icon: HardDrive,
    title: 'No Watermarks',
    desc: 'Clean, full-resolution exports to PNG, JPG, PDF, CSV, Excel, ZIP, WAV, SRT & video.',
  },
  {
    icon: Cpu,
    title: '8 GB RAM Safe',
    desc: 'Lazy per-tool chunks, quantized ONNX weights & one-click RAM disposal keep laptops fast.',
  },
];

const FAQ_ITEMS = [
  {
    q: 'Are my files or documents ever uploaded to a server?',
    a: 'Never. Every tool executes 100% locally inside your browser tab using JavaScript, Canvas, Web Audio, WebAssembly, and optional WebGPU/ONNX inference. There is no backend server.',
  },
  {
    q: 'Do these tools work offline? What about AI models?',
    a: 'Every tool works immediately offline using built-in DSP, computer vision, PDF, and NLP engines. Optional compact AI models (Whisper, RMBG, MI-GAN, LaMa) download once into OPFS/IndexedDB when requested — or import local .onnx files from disk in Model Manager.',
  },
  {
    q: 'Which browsers and devices are supported?',
    a: 'Modern Chrome, Edge, Brave, and Arc provide the best experience with WebGPU acceleration. Firefox and Safari also work seamlessly via automatic WebGL2 / WebAssembly fallbacks.',
  },
  {
    q: 'Is wobblekit free? Are there file limits or watermarks?',
    a: '100% free with zero signup, zero API keys, and zero watermarks. Processing limits depend only on your own device RAM and CPU/GPU speed.',
  },
];

const AI_CAT_SET = new Set<ToolCategory>(AI_STUDIO_CATEGORIES);
const KIT_CAT_SET = new Set<ToolCategory>(KIT_SUITE_CATEGORIES);

function ToolTile({
  tool,
  isFav,
  onToggleFav,
  onOpen,
}: {
  tool: ToolDefinition;
  isFav: boolean;
  onToggleFav: (id: string) => void;
  onOpen: (id: string) => void;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(tool.id)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(tool.id);
        }
      }}
      className="group relative flex h-full flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 text-left transition-all duration-150 hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--text-primary)] cursor-pointer"
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onToggleFav(tool.id);
        }}
        aria-label={isFav ? `Remove ${tool.title} from favorites` : `Add ${tool.title} to favorites`}
        title={isFav ? 'Remove from favorites' : 'Pin to favorites'}
        className={`absolute right-3.5 top-3.5 rounded-md p-1.5 transition-opacity cursor-pointer ${
          isFav
            ? 'text-[var(--text-primary)] opacity-100 hover:bg-[var(--bg-elevated)]'
            : 'text-[var(--text-muted)] opacity-0 hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] group-hover:opacity-100 focus:opacity-100'
        }`}
      >
        <Star className={`h-3.5 w-3.5 ${isFav ? 'fill-current' : ''}`} />
      </button>

      <div>
        <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] transition-colors duration-150 group-hover:border-[var(--text-primary)] group-hover:bg-[var(--text-primary)] group-hover:text-[var(--bg-surface)]">
          <ToolIcon name={tool.icon} className="h-[18px] w-[18px]" />
        </div>
        <h3 className="mt-4 pr-5 text-[15px] font-semibold leading-snug tracking-[-0.01em] text-[var(--text-primary)]">
          {tool.title}
        </h3>
        <p className="mt-1.5 line-clamp-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
          {tool.shortDesc}
        </p>
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-xs text-[var(--text-muted)]">
        <span className="font-mono tabular-nums">{String(tool.number).padStart(2, '0')}</span>
        <div className="flex items-center gap-2 font-medium text-[var(--text-secondary)]">
          {tool.worksOfflineInstant && <span>Offline</span>}
          {tool.worksOfflineInstant && tool.usesWebGPU && <span className="text-[var(--text-muted)]">·</span>}
          {tool.usesWebGPU && <span>WebGPU</span>}
        </div>
      </div>
    </div>
  );
}

export function Home({
  tools,
  initialCategory,
  onCategoryChange,
  onOpenTool,
}: {
  tools: ToolDefinition[];
  initialCategory?: ToolCategory;
  onCategoryChange?: (cat: ToolCategory | 'all') => void;
  onOpenTool: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<ToolCategory | 'all'>(initialCategory ?? 'all');
  const [selectedSuite, setSelectedSuite] = useState<'all' | 'ai-studio' | 'kit-suites'>('all');
  const [filterMode, setFilterMode] = useState<'all' | 'offline' | 'webgpu'>('all');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(FAV_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    setSelectedCategory(initialCategory ?? 'all');
    if (initialCategory) setSelectedSuite('all');
  }, [initialCategory]);

  const toggleFav = (id: string) => {
    setFavorites((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try {
        localStorage.setItem(FAV_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const selectCategory = (cat: ToolCategory | 'all') => {
    setSelectedCategory(cat);
    if (cat !== 'all') setSelectedSuite('all');
    onCategoryChange?.(cat);
  };

  const countsByCategory = useMemo(() => {
    const c = createEmptyCategoryMap<number>(() => 0);
    for (const t of tools) c[t.category]++;
    return c;
  }, [tools]);

  const aiCount = useMemo(
    () => AI_STUDIO_CATEGORIES.reduce((s, c) => s + countsByCategory[c], 0),
    [countsByCategory]
  );
  const kitCount = useMemo(
    () => KIT_SUITE_CATEGORIES.reduce((s, c) => s + countsByCategory[c], 0),
    [countsByCategory]
  );

  const visibleCategoryOrder = useMemo(() => {
    if (selectedSuite === 'ai-studio') return AI_STUDIO_CATEGORIES;
    if (selectedSuite === 'kit-suites') return KIT_SUITE_CATEGORIES;
    return CATEGORY_ORDER;
  }, [selectedSuite]);

  const isFiltering =
    query.trim().length > 0 ||
    selectedCategory !== 'all' ||
    filterMode !== 'all';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tools.filter((tool) => {
      if (selectedSuite === 'ai-studio' && !AI_CAT_SET.has(tool.category)) return false;
      if (selectedSuite === 'kit-suites' && !KIT_CAT_SET.has(tool.category)) return false;
      if (selectedCategory !== 'all' && tool.category !== selectedCategory) return false;
      if (filterMode === 'offline' && !tool.worksOfflineInstant) return false;
      if (filterMode === 'webgpu' && !tool.usesWebGPU) return false;
      if (!q) return true;
      return (
        tool.title.toLowerCase().includes(q) ||
        tool.shortDesc.toLowerCase().includes(q) ||
        tool.tags.some((tag) => tag.toLowerCase().includes(q)) ||
        CATEGORY_META[tool.category].label.toLowerCase().includes(q) ||
        String(tool.number) === q
      );
    });
  }, [tools, query, selectedSuite, selectedCategory, filterMode]);

  const favoriteTools = useMemo(
    () => tools.filter((t) => favorites.includes(t.id)),
    [tools, favorites]
  );

  const groupedTools = useMemo(() => {
    const map = createEmptyCategoryMap<ToolDefinition[]>(() => []);
    for (const tool of tools) map[tool.category].push(tool);
    return map;
  }, [tools]);

  const pillCls = (active: boolean) =>
    `rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors cursor-pointer tabular-nums ${
      active
        ? 'bg-[var(--accent)] text-[var(--accent-contrast)] border border-[var(--accent)]'
        : 'border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
    }`;

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-8 pt-12 sm:px-6 sm:pt-16 lg:px-8">
      {/* Minimal Centered Hero */}
      <section className="mx-auto max-w-3xl text-center">
        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)] tabular-nums">
          {tools.length} / {EXPECTED_TOOL_COUNT} Tools · 100% Browser-Local
        </p>
        <h1 className="mt-4 text-4xl font-semibold leading-[1.1] tracking-[-0.03em] text-[var(--text-primary)] sm:text-5xl">
          wobblekit. Private by design.
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-[var(--text-secondary)] sm:text-lg">
          {tools.length} utilities for creators, offices, images, PDFs, text, design, files, business, social &amp; media. No uploads, no watermarks, no signup.
        </p>

        {/* Prominent Centered Search Bar */}
        <div className="relative mx-auto mt-8 max-w-2xl">
          <Search className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${tools.length} tools — watermark, GST, PDF, resize, diff, voice…`}
            className="h-12 w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-11 pr-10 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none transition-colors"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Suite Toggle + Mode Strip */}
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => {
              setSelectedSuite('all');
              selectCategory('all');
            }}
            className={pillCls(selectedSuite === 'all' && selectedCategory === 'all')}
          >
            All ({tools.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedSuite('ai-studio');
              selectCategory('all');
            }}
            className={pillCls(selectedSuite === 'ai-studio' && selectedCategory === 'all')}
          >
            AI Studio ({aiCount})
          </button>
          {kitCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectedSuite('kit-suites');
                selectCategory('all');
              }}
              className={pillCls(selectedSuite === 'kit-suites' && selectedCategory === 'all')}
            >
              Kit Suites ({kitCount})
            </button>
          )}
          <span className="mx-1 hidden h-4 w-px bg-[var(--border-subtle)] sm:inline-block" />
          <button
            type="button"
            onClick={() => setFilterMode(filterMode === 'offline' ? 'all' : 'offline')}
            className={pillCls(filterMode === 'offline')}
          >
            Offline
          </button>
          <button
            type="button"
            onClick={() => setFilterMode(filterMode === 'webgpu' ? 'all' : 'webgpu')}
            className={pillCls(filterMode === 'webgpu')}
          >
            WebGPU
          </button>
        </div>

        {/* Category Pills */}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
          {visibleCategoryOrder
            .filter((cat) => countsByCategory[cat] > 0)
            .map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => selectCategory(selectedCategory === cat ? 'all' : cat)}
                className={pillCls(selectedCategory === cat)}
              >
                {CATEGORY_META[cat].shortLabel} ({countsByCategory[cat]})
              </button>
            ))}
        </div>
      </section>

      {/* Tool Grids */}
      <div className="mt-14 space-y-14">
        {isFiltering ? (
          <section>
            <div className="mb-5 flex items-baseline justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
              <div className="flex items-baseline gap-2.5">
                <h2 className="text-xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                  {selectedCategory === 'all' ? 'Results' : CATEGORY_META[selectedCategory].label}
                </h2>
                <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                  {filtered.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setSelectedSuite('all');
                  setFilterMode('all');
                  selectCategory('all');
                }}
                className="text-xs font-medium text-[var(--text-primary)] underline-offset-4 hover:underline cursor-pointer"
              >
                Reset filters
              </button>
            </div>

            {filtered.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-6 py-16 text-center">
                <div className="text-sm font-semibold text-[var(--text-primary)]">
                  No matching tools found
                </div>
                <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
                  Try another keyword or clear your filters.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {filtered.map((tool) => (
                  <ToolTile
                    key={tool.id}
                    tool={tool}
                    isFav={favorites.includes(tool.id)}
                    onToggleFav={toggleFav}
                    onOpen={onOpenTool}
                  />
                ))}
              </div>
            )}
          </section>
        ) : (
          <>
            {/* Favorites */}
            {favoriteTools.length > 0 && selectedSuite === 'all' && (
              <section>
                <div className="mb-5 flex items-baseline justify-between border-b border-[var(--border-subtle)] pb-3">
                  <div className="flex items-center gap-2">
                    <Star className="h-4 w-4 fill-current text-[var(--text-primary)]" />
                    <h2 className="text-xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                      Favorites
                    </h2>
                    <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                      {favoriteTools.length}
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                  {favoriteTools.map((tool) => (
                    <ToolTile
                      key={tool.id}
                      tool={tool}
                      isFav
                      onToggleFav={toggleFav}
                      onOpen={onOpenTool}
                    />
                  ))}
                </div>
              </section>
            )}

            {/* Categorized Sections (only non-empty rendered) */}
            {visibleCategoryOrder.map((cat) => {
              const meta = CATEGORY_META[cat];
              const list = groupedTools[cat];
              if (list.length === 0) return null;
              return (
                <section key={cat}>
                  <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--border-subtle)] pb-3">
                    <div className="flex items-baseline gap-2.5">
                      <h2 className="text-xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                        {meta.label}
                      </h2>
                      <span className="font-mono text-xs tabular-nums text-[var(--text-muted)]">
                        {list.length}
                      </span>
                    </div>
                    <p className="hidden md:block text-sm text-[var(--text-secondary)]">{meta.description}</p>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                    {list.map((tool) => (
                      <ToolTile
                        key={tool.id}
                        tool={tool}
                        isFav={favorites.includes(tool.id)}
                        onToggleFav={toggleFav}
                        onOpen={onOpenTool}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </>
        )}
      </div>

      {/* Why wobblekit (6-item trust strip) */}
      <section className="mt-20 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 sm:p-10">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-[var(--text-primary)] sm:text-2xl">
            Why wobblekit
          </h2>
          <p className="mt-2 text-sm text-[var(--text-secondary)] sm:text-base">
            Fast, reliable utilities engineered to stay entirely on your computer.
          </p>
        </div>
        <div className="mt-8 grid grid-cols-1 gap-7 sm:grid-cols-2 lg:grid-cols-3">
          {TRUST_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.title} className="flex items-start gap-3.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)]">
                  <Icon className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">{item.title}</h3>
                  <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">{item.desc}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Minimal FAQ Accordion */}
      <section className="mx-auto mt-16 max-w-3xl">
        <h2 className="mb-5 text-center text-xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
          Frequently Asked Questions
        </h2>
        <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          {FAQ_ITEMS.map((item, idx) => {
            const open = openFaq === idx;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  onClick={() => setOpenFaq(open ? null : idx)}
                  aria-expanded={open}
                  className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]/60 cursor-pointer"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform ${
                      open ? 'rotate-180 text-[var(--text-primary)]' : ''
                    }`}
                  />
                </button>
                {open && (
                  <div className="px-5 pb-5 text-sm leading-relaxed text-[var(--text-secondary)]">
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
