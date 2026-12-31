import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { detectDeviceCapabilities } from './core/device';
import {
  HOME_PATH,
  MODELS_PATH,
  getCategoryPath,
  getToolPath,
  normalizePathname,
  parseLegacyHash,
  parsePathname,
  updateDocumentSeo,
  type AppRoute,
} from './core/routes';
import type { DeviceCapabilities } from './core/types';
import { ToastProvider } from './core/ui';
import { ALL_TOOLS, CATEGORY_META, getToolById } from './registry/tools';
import { Layout } from './components/Layout';
import { Home } from './components/Home';
import { ModelManager } from './components/ModelManager';
import { ToolErrorBoundary } from './components/ToolErrorBoundary';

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
        <a
          href={HOME_PATH}
          onClick={(e) => {
            e.preventDefault();
            onGoHome();
          }}
          className="mt-5 inline-flex items-center justify-center rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
        >
          Back to All Tools
        </a>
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

function resolveInitialRoute(): AppRoute {
  // Seamlessly migrate legacy hash routes (#/tool/..., #/models, #/category/...) to clean paths
  const migrated = parseLegacyHash(window.location.hash, ALL_TOOLS);
  if (migrated) {
    window.history.replaceState(null, '', migrated);
    return parsePathname(migrated, ALL_TOOLS);
  }
  const initial = parsePathname(window.location.pathname, ALL_TOOLS);
  if (initial.view === 'tool' && initial.needsReplace) {
    window.history.replaceState(null, '', initial.canonicalPath);
  }
  return initial;
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => resolveInitialRoute());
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
    const syncFromLocation = () => {
      const migrated = parseLegacyHash(window.location.hash, ALL_TOOLS);
      if (migrated) {
        window.history.replaceState(null, '', migrated);
        setRoute(parsePathname(migrated, ALL_TOOLS));
        return;
      }
      const parsed = parsePathname(window.location.pathname, ALL_TOOLS);
      if (parsed.view === 'tool' && parsed.needsReplace) {
        window.history.replaceState(null, '', parsed.canonicalPath);
      }
      setRoute(parsed);
    };
    window.addEventListener('popstate', syncFromLocation);
    window.addEventListener('hashchange', syncFromLocation);
    return () => {
      window.removeEventListener('popstate', syncFromLocation);
      window.removeEventListener('hashchange', syncFromLocation);
    };
  }, []);

  useEffect(() => {
    void detectDeviceCapabilities().then(setCapabilities);
  }, []);

  // Update per-route document title, meta description, canonical & OpenGraph tags
  useEffect(() => {
    if (route.view === 'home') {
      updateDocumentSeo({
        title: 'wobblekit — Local AI Tools',
        description: `${ALL_TOOLS.length} free, private browser-local AI & utility tools for creators, offices, images, PDFs, text, design, files, business, social & media. Zero uploads, zero watermarks, zero signup.`,
        path: HOME_PATH,
      });
    } else if (route.view === 'models') {
      updateDocumentSeo({
        title: 'Models & Hardware Cache — wobblekit',
        description: 'Inspect WebGPU, RAM, and browser storage; download online models or import local .onnx files into OPFS/IndexedDB for offline execution.',
        path: MODELS_PATH,
      });
    } else if (route.view === 'category') {
      const meta = CATEGORY_META[route.category];
      updateDocumentSeo({
        title: `${meta.label} Tools — wobblekit`,
        description: `${meta.description} 100% browser-local with zero uploads.`,
        path: getCategoryPath(route.category),
      });
    } else if (route.view === 'tool') {
      const tool = getToolById(route.toolId);
      if (tool) {
        updateDocumentSeo({
          title: `${tool.title} — wobblekit`,
          description: `${tool.shortDesc} Runs 100% locally in your browser with zero uploads.`,
          path: getToolPath(tool),
        });
      }
    } else {
      updateDocumentSeo({
        title: 'Page Not Found — wobblekit',
        description: 'The requested wobblekit tool or category could not be found.',
        path: route.path,
      });
    }
  }, [route]);

  const navigate = useCallback((rawPath: string) => {
    const clean = normalizePathname(rawPath);
    if (normalizePathname(window.location.pathname) !== clean || window.location.hash) {
      window.history.pushState(null, '', clean);
    }
    const parsed = parsePathname(clean, ALL_TOOLS);
    if (parsed.view === 'tool' && parsed.needsReplace) {
      window.history.replaceState(null, '', parsed.canonicalPath);
    }
    setRoute(parsed);
    const main = document.querySelector('main');
    if (main) main.scrollTop = 0;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((t) => (t === 'dark' ? 'light' : 'dark'));
  }, []);

  const layoutRoute = useMemo(() => {
    if (route.view === 'models') return { view: 'models' as const };
    if (route.view === 'category') return { view: 'home' as const, category: route.category };
    if (route.view === 'tool') return { view: 'tool' as const, toolId: route.toolId, category: route.category };
    return { view: 'home' as const };
  }, [route]);

  return (
    <ToastProvider>
      <Layout
        tools={ALL_TOOLS}
        route={layoutRoute}
        onNavigate={navigate}
        capabilities={capabilities}
        theme={theme}
        onToggleTheme={toggleTheme}
      >
        {(route.view === 'home' || route.view === 'category') && (
          <Home
            tools={ALL_TOOLS}
            initialCategory={route.view === 'category' ? route.category : undefined}
            isCategoryPage={route.view === 'category'}
            onCategoryChange={(cat) => navigate(cat === 'all' ? HOME_PATH : getCategoryPath(cat))}
            onNavigate={navigate}
          />
        )}
        {route.view === 'models' && <ModelManager />}
        {route.view === 'tool' && (
          <ToolLoader toolId={route.toolId} onGoHome={() => navigate(HOME_PATH)} />
        )}
        {route.view === 'not-found' && (
          <div className="mx-auto my-20 max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center">
            <h1 className="text-2xl font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              Page not found
            </h1>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              No route matches <span className="font-mono text-xs">{route.path}</span>.
            </p>
            <a
              href={HOME_PATH}
              onClick={(e) => {
                e.preventDefault();
                navigate(HOME_PATH);
              }}
              className="mt-5 inline-flex items-center justify-center rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-[var(--accent-contrast)] hover:bg-[var(--accent-hover)]"
            >
              Back to All Tools
            </a>
          </div>
        )}
      </Layout>
    </ToastProvider>
  );
}
