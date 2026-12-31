import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  Cpu,
  HardDrive,
  Home as HomeIcon,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
  Zap,
} from 'lucide-react';
import {
  HOME_PATH,
  MODELS_PATH,
  getCategoryPath,
  getToolPath,
  isPlainLeftClick,
} from '../core/routes';
import type { DeviceCapabilities, ToolCategory, ToolDefinition } from '../core/types';
import {
  AI_STUDIO_CATEGORIES,
  CATEGORY_META,
  CATEGORY_ORDER,
  KIT_SUITE_CATEGORIES,
  createEmptyCategoryMap,
} from '../registry/tools';
import { ToolIcon } from './iconMap';

export interface LayoutProps {
  tools: ToolDefinition[];
  route: { view: 'home' | 'models' | 'tool'; toolId?: string; category?: ToolCategory };
  onNavigate: (path: string) => void;
  capabilities: DeviceCapabilities | null;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  children: React.ReactNode;
}

export function Layout({
  tools,
  route,
  onNavigate,
  capabilities,
  theme,
  onToggleTheme,
  children,
}: LayoutProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarQuery, setSidebarQuery] = useState('');
  const [quickFindOpen, setQuickFindOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const [expandedCats, setExpandedCats] = useState<Set<ToolCategory>>(
    () => new Set<ToolCategory>(['creator', 'images'])
  );
  const quickInputRef = useRef<HTMLInputElement>(null);

  const activeTool = useMemo(
    () => (route.view === 'tool' ? tools.find((t) => t.id === route.toolId) : undefined),
    [route, tools]
  );

  useEffect(() => {
    const targetCat = activeTool?.category ?? route.category;
    if (!targetCat) return;
    setExpandedCats((prev) => {
      if (prev.has(targetCat)) return prev;
      const next = new Set(prev);
      next.add(targetCat);
      return next;
    });
  }, [activeTool?.category, route.category]);

  const groupedAll = useMemo(() => {
    const map = createEmptyCategoryMap<ToolDefinition[]>(() => []);
    for (const tool of tools) {
      map[tool.category].push(tool);
    }
    return map;
  }, [tools]);

  const groupedSidebar = useMemo(() => {
    const q = sidebarQuery.trim().toLowerCase();
    const map = createEmptyCategoryMap<ToolDefinition[]>(() => []);
    for (const tool of tools) {
      if (
        q &&
        !tool.title.toLowerCase().includes(q) &&
        !tool.shortDesc.toLowerCase().includes(q) &&
        !tool.tags.some((t) => t.toLowerCase().includes(q)) &&
        !CATEGORY_META[tool.category].label.toLowerCase().includes(q) &&
        !String(tool.number).includes(q)
      ) {
        continue;
      }
      map[tool.category].push(tool);
    }
    return map;
  }, [tools, sidebarQuery]);

  const quickResults = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    if (!q) return tools.slice(0, 12);
    return tools.filter(
      (tool) =>
        tool.title.toLowerCase().includes(q) ||
        tool.shortDesc.toLowerCase().includes(q) ||
        tool.tags.some((t) => t.toLowerCase().includes(q)) ||
        CATEGORY_META[tool.category].label.toLowerCase().includes(q) ||
        String(tool.number) === q
    );
  }, [tools, quickQuery]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickFindOpen((open) => !open);
      } else if (e.key === 'Escape') {
        setQuickFindOpen(false);
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (quickFindOpen) {
      setQuickQuery('');
      setTimeout(() => quickInputRef.current?.focus(), 20);
    }
  }, [quickFindOpen]);

  const handleLink = (e: React.MouseEvent<HTMLAnchorElement>, path: string) => {
    if (!isPlainLeftClick(e)) return;
    e.preventDefault();
    onNavigate(path);
    setMobileOpen(false);
    setQuickFindOpen(false);
  };

  const toggleCat = (cat: ToolCategory) => {
    setExpandedCats((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const backendLabel = capabilities?.webgpu
    ? 'WebGPU'
    : capabilities?.webgl2
      ? 'WebGL2'
      : 'WASM';
  const ramLabel = capabilities?.deviceMemoryGB
    ? `${capabilities.deviceMemoryGB} GB`
    : capabilities?.jsHeapLimitMB
      ? `${capabilities.jsHeapLimitMB} MB`
      : 'RAM';

  const aiStudioTotal = AI_STUDIO_CATEGORIES.reduce((s, c) => s + groupedAll[c].length, 0);
  const kitSuitesTotal = KIT_SUITE_CATEGORIES.reduce((s, c) => s + groupedAll[c].length, 0);

  const renderCategorySection = (cats: ToolCategory[], label: string, count: number, isNarrow: boolean) => {
    const searching = sidebarQuery.trim().length > 0;
    const hasAny = cats.some((c) => groupedSidebar[c].length > 0);
    if (!hasAny) return null;

    return (
      <div className="mt-4 first:mt-1">
        {!isNarrow && (
          <div className="mb-1.5 flex items-center justify-between border-b border-[var(--border-subtle)] px-2 pb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
            <span>{label}</span>
            <span className="font-mono tabular-nums">{count}</span>
          </div>
        )}
        <div className="space-y-1">
          {cats.map((cat) => {
            const meta = CATEGORY_META[cat];
            const items = groupedSidebar[cat];
            if (items.length === 0) return null;
            const isOpen = isNarrow || searching || expandedCats.has(cat);

            return (
              <div key={cat}>
                {!isNarrow && (
                  <button
                    type="button"
                    onClick={() => toggleCat(cat)}
                    aria-expanded={isOpen}
                    className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs font-semibold transition-colors cursor-pointer ${
                      route.view === 'home' && route.category === cat
                        ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/70 hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="flex items-center gap-1.5 truncate">
                      {isOpen ? (
                        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                      )}
                      <span className="truncate">{meta.shortLabel}</span>
                    </span>
                    <span className="font-mono text-[11px] font-normal tabular-nums text-[var(--text-muted)]">
                      {items.length}
                    </span>
                  </button>
                )}

                {isOpen && (
                  <div className={isNarrow ? 'space-y-0.5' : 'mt-0.5 space-y-0.5 pl-2'}>
                    {items.map((tool) => {
                      const active = route.view === 'tool' && route.toolId === tool.id;
                      const toolPath = getToolPath(tool);
                      return (
                        <a
                          key={tool.id}
                          href={toolPath}
                          onClick={(e) => handleLink(e, toolPath)}
                          title={`${String(tool.number).padStart(2, '0')} · ${tool.title}`}
                          className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors ${
                            active
                              ? 'bg-[var(--accent)] font-medium text-[var(--accent-contrast)]'
                              : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          <ToolIcon name={tool.icon} className="h-4 w-4 shrink-0" />
                          {!isNarrow && (
                            <>
                              <span className="flex-1 truncate">{tool.title}</span>
                              <span
                                className={`font-mono text-xs tabular-nums ${
                                  active ? 'text-[var(--accent-contrast)]/75' : 'text-[var(--text-muted)]'
                                }`}
                              >
                                {String(tool.number).padStart(2, '0')}
                              </span>
                            </>
                          )}
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  const renderSidebar = (isMobile = false) => {
    const isNarrow = !isMobile && collapsed;
    return (
      <div className="flex h-full flex-col bg-[var(--bg-sidebar)]">
        {/* Brand row */}
        <div className="flex h-16 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3.5">
          <a
            href={HOME_PATH}
            onClick={(e) => handleLink(e, HOME_PATH)}
            className="flex min-w-0 items-center gap-2.5 text-left"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--text-primary)] text-[var(--bg-surface)]">
              <Sparkles className="h-4 w-4" />
            </div>
            {!isNarrow && (
              <div className="min-w-0">
                <div className="truncate text-[15px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                  wobblekit
                </div>
                <div className="truncate text-xs text-[var(--text-muted)]">
                  Local AI &amp; Kits
                </div>
              </div>
            )}
          </a>
          {!isMobile ? (
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="hidden lg:inline-flex rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer"
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {/* Primary nav */}
        <div className="shrink-0 space-y-1 p-2.5">
          <a
            href={HOME_PATH}
            onClick={(e) => handleLink(e, HOME_PATH)}
            title="All Tools"
            className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
              route.view === 'home' && !route.category
                ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
            }`}
          >
            <HomeIcon className="h-4 w-4 shrink-0" />
            {!isNarrow && (
              <>
                <span className="flex-1 text-left">All Tools</span>
                <span
                  className={`font-mono text-xs tabular-nums ${
                    route.view === 'home' && !route.category
                      ? 'text-[var(--accent-contrast)]/80'
                      : 'text-[var(--text-muted)]'
                  }`}
                >
                  {tools.length}
                </span>
              </>
            )}
          </a>
          <a
            href={MODELS_PATH}
            onClick={(e) => handleLink(e, MODELS_PATH)}
            title="Model Manager"
            className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
              route.view === 'models'
                ? 'bg-[var(--accent)] text-[var(--accent-contrast)]'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
            }`}
          >
            <HardDrive className="h-4 w-4 shrink-0" />
            {!isNarrow && <span className="flex-1 text-left">Models &amp; Cache</span>}
          </a>
        </div>

        {/* Sidebar filter */}
        {!isNarrow && (
          <div className="shrink-0 px-2.5 pb-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={sidebarQuery}
                onChange={(e) => setSidebarQuery(e.target.value)}
                placeholder="Filter tools…"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] py-1.5 pl-8 pr-7 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)] focus:outline-none"
              />
              {sidebarQuery && (
                <button
                  type="button"
                  onClick={() => setSidebarQuery('')}
                  aria-label="Clear sidebar filter"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Collapsible categorized tool accordions */}
        <nav className="flex-1 overflow-y-auto px-2 pb-5 studio-scrollbar">
          {renderCategorySection(AI_STUDIO_CATEGORIES, 'AI Studio', aiStudioTotal, isNarrow)}
          {renderCategorySection(KIT_SUITE_CATEGORIES, 'Kit Suites', kitSuitesTotal, isNarrow)}
        </nav>
      </div>
    );
  };

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Collapsible Desktop Sidebar */}
      <aside
        className={`hidden lg:flex shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] transition-all duration-200 ${
          collapsed ? 'w-16' : 'w-72'
        }`}
      >
        {renderSidebar(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/50 backdrop-blur-xs" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 flex w-72 max-w-[85vw] flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)]">
            {renderSidebar(true)}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Slim minimal top header */}
        <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5 text-sm">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            {activeTool ? (
              <div className="flex min-w-0 items-center gap-2 text-xs sm:text-sm">
                <a
                  href={HOME_PATH}
                  onClick={(e) => handleLink(e, HOME_PATH)}
                  className="inline-flex shrink-0 items-center gap-1.5 font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">All Tools</span>
                </a>
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                <a
                  href={getCategoryPath(activeTool.category)}
                  onClick={(e) => handleLink(e, getCategoryPath(activeTool.category))}
                  className="hidden md:inline shrink-0 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  {CATEGORY_META[activeTool.category].shortLabel}
                </a>
                <ChevronRight className="hidden md:inline h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                <span className="truncate font-semibold text-[var(--text-primary)]">
                  {activeTool.title}
                </span>
              </div>
            ) : route.view === 'models' ? (
              <span className="truncate font-semibold text-[var(--text-primary)]">
                Models &amp; Hardware Cache
              </span>
            ) : (
              <span className="truncate font-semibold text-[var(--text-primary)]">
                {route.category ? CATEGORY_META[route.category].label : 'wobblekit'}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setQuickFindOpen(true)}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              aria-label="Quick find tools"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Quick Find</span>
              <kbd className="hidden md:inline-block rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-[11px] leading-none text-[var(--text-muted)]">
                ⌘K
              </kbd>
            </button>

            <a
              href={MODELS_PATH}
              onClick={(e) => handleLink(e, MODELS_PATH)}
              className="hidden sm:inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] transition-colors tabular-nums"
              title="Open Model Manager & hardware diagnostics"
            >
              {capabilities?.webgpu ? (
                <Zap className="h-3.5 w-3.5 text-[var(--text-primary)]" />
              ) : (
                <Cpu className="h-3.5 w-3.5 text-[var(--text-secondary)]" />
              )}
              <span className="font-medium text-[var(--text-primary)]">{backendLabel}</span>
              <span className="text-[var(--text-muted)]">·</span>
              <span>{ramLabel}</span>
            </a>

            <button
              type="button"
              onClick={onToggleTheme}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer"
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
          </div>
        </header>

        {/* Scrollable page body + sitemap footer */}
        <main className="flex-1 overflow-y-auto studio-scrollbar">
          {children}

          <footer className="mt-20 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <div className="mx-auto w-full max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
              <div className="grid grid-cols-1 gap-10 sm:grid-cols-2 lg:grid-cols-4">
                {CATEGORY_ORDER.filter((cat) => groupedAll[cat].length > 0).map((cat) => {
                  const catPath = getCategoryPath(cat);
                  return (
                    <div key={cat}>
                      <a
                        href={catPath}
                        onClick={(e) => handleLink(e, catPath)}
                        className="mb-3.5 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.06em] text-[var(--text-primary)] hover:underline"
                      >
                        <span>{CATEGORY_META[cat].label}</span>
                        <span className="font-mono text-xs font-normal tabular-nums text-[var(--text-muted)]">
                          {groupedAll[cat].length}
                        </span>
                      </a>
                      <ul className="space-y-2">
                        {groupedAll[cat].map((tool) => {
                          const toolPath = getToolPath(tool);
                          return (
                            <li key={tool.id}>
                              <a
                                href={toolPath}
                                onClick={(e) => handleLink(e, toolPath)}
                                className="text-left text-[13px] leading-snug text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline transition-colors"
                              >
                                {tool.title}
                              </a>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                })}
              </div>

              <div className="mt-12 flex flex-col gap-3 border-t border-[var(--border-subtle)] pt-6 text-xs text-[var(--text-secondary)] sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                    <Sparkles className="h-3.5 w-3.5" />
                    wobblekit
                  </span>
                  <span className="text-[var(--text-muted)]">·</span>
                  <span className="inline-flex items-center gap-1">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Runs 100% in browser RAM. Zero file uploads. No signup.
                  </span>
                </div>
                <div className="flex items-center gap-4 tabular-nums">
                  <a
                    href={MODELS_PATH}
                    onClick={(e) => handleLink(e, MODELS_PATH)}
                    className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)] hover:underline"
                  >
                    <HardDrive className="h-3.5 w-3.5" /> Model Manager
                  </a>
                  <span className="text-[var(--text-muted)]">{tools.length} tools</span>
                </div>
              </div>
            </div>
          </footer>
        </main>
      </div>

      {/* Quick Find Modal (Ctrl+K) */}
      {quickFindOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 px-4 pt-20 backdrop-blur-xs"
          onClick={() => setQuickFindOpen(false)}
        >
          <div
            className="w-full max-w-xl overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-[var(--border-subtle)] px-4 py-3.5">
              <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <input
                ref={quickInputRef}
                type="text"
                value={quickQuery}
                onChange={(e) => setQuickQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && quickResults[0]) {
                    onNavigate(getToolPath(quickResults[0]));
                    setQuickFindOpen(false);
                  }
                }}
                placeholder={`Jump to any of the ${tools.length} tools…`}
                className="flex-1 bg-transparent text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setQuickFindOpen(false)}
                className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-label="Close quick find"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-96 overflow-y-auto p-2 studio-scrollbar">
              {quickResults.length === 0 ? (
                <div className="py-10 text-center text-sm text-[var(--text-muted)]">
                  No tools match “{quickQuery}”.
                </div>
              ) : (
                quickResults.map((tool) => {
                  const toolPath = getToolPath(tool);
                  return (
                    <a
                      key={tool.id}
                      href={toolPath}
                      onClick={(e) => handleLink(e, toolPath)}
                      className="group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-[var(--bg-elevated)]"
                    >
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] transition-colors group-hover:border-[var(--text-primary)] group-hover:bg-[var(--text-primary)] group-hover:text-[var(--bg-surface)]">
                        <ToolIcon name={tool.icon} className="h-4 w-4" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-[var(--text-primary)]">
                          {tool.title}
                        </div>
                        <div className="truncate text-xs text-[var(--text-secondary)]">
                          {tool.shortDesc}
                        </div>
                      </div>
                      <span className="hidden sm:inline-block shrink-0 rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-xs text-[var(--text-secondary)]">
                        {CATEGORY_META[tool.category].shortLabel}
                      </span>
                    </a>
                  );
                })
              )}
            </div>
            <div className="flex items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2 text-xs text-[var(--text-secondary)]">
              <span>Enter to open first result</span>
              <span>Esc to close</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
