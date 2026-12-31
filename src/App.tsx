import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { detectDeviceCapabilities } from './core/device';
import type { DeviceCapabilities, ToolCategory } from './core/types';
import { ToastProvider } from './core/ui';
import { ALL_TOOLS, getToolById } from './registry/tools';
import { Layout } from './components/Layout';
import { Home } from './components/Home';
import { ModelManager } from './components/ModelManager';
import { ToolErrorBoundary } from './components/ToolErrorBoundary';

type RouteState =
  | { view: 'home'; category?: ToolCategory }
  | { view: 'models' }
  | { view: 'tool'; toolId: string };

const VALID_CATEGORIES = new Set<ToolCategory>([
  'creator',
  'india-office',
  'pro',
  'utilities',
  'images',
  'pdf',
  'text',
  'design',
  'files',
  'business',
  'social',
  'media',
]);

function parseHash(hash: string): RouteState {
  const cleaned = hash.replace(/^#\/?/, '').trim();
  if (!cleaned || cleaned === '/') return { view: 'home' };
  if (cleaned === 'models') return { view: 'models' };
  if (cleaned.startsWith('category/')) {
    const cat = cleaned.slice(9).split('?')[0] as ToolCategory;
    return VALID_CATEGORIES.has(cat) ? { view: 'home', category: cat } : { view: 'home' };
  }
  if (cleaned.startsWith('tool/')) {
    const toolId = cleaned.slice(5).split('?')[0];
    if (toolId) return { view: 'tool', toolId };
  }
  return { view: 'home' };
}

function ToolLoader({ toolId, onGoHome }: { toolId: string; onGoHome: () => void }) {
  const tool = getToolById(toolId);

  const LazyTool = useMemo(() => {
    if (!tool) return null;
    return React.lazy(tool.load);
  }, [tool]);

  if (!tool || !LazyTool) {
    return (
      <div className="mx-auto my-20 max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center">
        <h2 className="text-lg font-semibold tracking-[-0.01em] text-[var(--text-primary)]">Tool not found</h2>
        <p className="mt-2 text-sm text-[var(--text-secondary)]">
          No tool registered with id <span className="font-mono text-xs">{toolId}</span>.
        </p>
        <button
          type="button"
          onClick={onGoHome}
          className="mt-5 rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)] cursor-pointer"
        >
          Back to All Tools
        </button>
      </div>
    );
  }

  return (
    <ToolErrorBoundary key={tool.id} toolTitle={tool.title} onGoHome={onGoHome}>
      <Suspense
        fallback={
          <div className="flex min-h-[380px] flex-col items-center justify-center gap-3 text-sm text-[var(--text-secondary)]">
            <Loader2 className="h-5 w-5 animate-spin text-[var(--text-primary)]" />
            <span>Loading {tool.title}…</span>
          </div>
        }
      >
        <LazyTool />
      </Suspense>
    </ToolErrorBoundary>
  );
}

export default function App() {
  const [route, setRoute] = useState<RouteState>(() => parseHash(window.location.hash));
  const [capabilities, setCapabilities] = useState<DeviceCapabilities | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('las-theme-v2') === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem('las-theme-v2', theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  useEffect(() => {
    const onHash = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    void detectDeviceCapabilities().then(setCapabilities);
  }, []);

  const navigate = useCallback((hash: string) => {
    window.location.hash = hash;
    setRoute(parseHash(hash));
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  }, []);

  return (
    <ToastProvider>
      <Layout
        tools={ALL_TOOLS}
        route={route}
        onNavigate={navigate}
        capabilities={capabilities}
        theme={theme}
        onToggleTheme={toggleTheme}
      >
        {route.view === 'home' && (
          <Home
            tools={ALL_TOOLS}
            initialCategory={route.category}
            onCategoryChange={(cat) => navigate(cat === 'all' ? '#/' : `#/category/${cat}`)}
            onOpenTool={(id) => navigate(`#/tool/${id}`)}
          />
        )}
        {route.view === 'models' && <ModelManager />}
        {route.view === 'tool' && (
          <ToolLoader toolId={route.toolId} onGoHome={() => navigate('#/')} />
        )}
      </Layout>
    </ToastProvider>
  );
}
