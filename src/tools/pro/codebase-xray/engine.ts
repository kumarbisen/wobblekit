import { generateSampleCodebaseFiles } from '../../../core';

export type CodeLang = 'ts' | 'js' | 'py' | 'rs' | 'go' | 'other';

export interface ParsedModule {
  path: string;
  name: string;
  dir: string;
  cluster: string;
  lang: CodeLang;
  locTotal: number;
  locCode: number;
  locBlank: number;
  locComment: number;
  complexity: number;
  functionCount: number;
  classCount: number;
  importsRaw: string[];
  resolvedDeps: string[];
  dependents: string[];
  exports: string[];
  fanIn: number;
  fanOut: number;
  instability: number; // fanOut / (fanIn + fanOut)
  isOrphan: boolean;
  isGodModule: boolean;
  inCycle: boolean;
  tokens: string[];
}

export interface ArchEdge {
  source: string;
  target: string;
  isCycle: boolean;
  kind: 'import' | 'similarity';
}

export interface CodebaseAnalysis {
  modules: ParsedModule[];
  edges: ArchEdge[];
  cycles: string[][];
  orphans: ParsedModule[];
  godModules: ParsedModule[];
  clusters: { name: string; count: number; color: string; loc: number }[];
  totalLoc: number;
  totalComplexity: number;
  avgComplexity: number;
}

export interface PositionedNode {
  path: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export const CLUSTER_COLORS: Record<string, string> = {
  entry: '#f59e0b',
  core: '#6366f1',
  api: '#0ea5e9',
  ui: '#ec4899',
  state: '#8b5cf6',
  utils: '#14b8a6',
  data: '#10b981',
  tests: '#64748b',
  other: '#94a3b8',
};

export const IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  'coverage',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  '.turbo',
]);

export const SUPPORTED_EXT_RX = /\.(ts|tsx|js|jsx|mjs|cjs|py|rs|go)$/i;

function detectLang(path: string): CodeLang {
  const lower = path.toLowerCase();
  if (/\.tsx?$/.test(lower)) return 'ts';
  if (/\.(jsx?|mjs|cjs)$/.test(lower)) return 'js';
  if (/\.py$/.test(lower)) return 'py';
  if (/\.rs$/.test(lower)) return 'rs';
  if (/\.go$/.test(lower)) return 'go';
  return 'other';
}

function inferCluster(path: string): string {
  const p = path.toLowerCase();
  if (/(^|\/)(test|tests|__tests__)\/|\.test\.|\.spec\./.test(p)) return 'tests';
  if (/(^|\/)(main|index|app)\.(ts|tsx|js|jsx|py|rs|go)$/.test(p)) return 'entry';
  if (/(^|\/)(api|services?|client|http|routes?|handlers?)\//.test(p)) return 'api';
  if (/(^|\/)(ui|components?|views?|pages?|screens?)\//.test(p)) return 'ui';
  if (/(^|\/)(state|store|redux|context|hooks?)\//.test(p)) return 'state';
  if (/(^|\/)(core|engine|domain|kernel)\//.test(p)) return 'core';
  if (/(^|\/)(utils?|helpers?|lib|common|shared)\//.test(p)) return 'utils';
  if (/(^|\/)(data|db|models?|schemas?|storage|repo)\//.test(p)) return 'data';
  return 'other';
}

function countLines(content: string, lang: CodeLang) {
  const lines = content.split(/\r?\n/);
  let blank = 0;
  let comment = 0;
  let inBlock = false;
  for (const raw of lines) {
    const t = raw.trim();
    if (!t) {
      blank++;
      continue;
    }
    if (lang === 'py') {
      if (t.startsWith('#')) comment++;
    } else {
      if (inBlock) {
        comment++;
        if (t.includes('*/')) inBlock = false;
      } else if (t.startsWith('//')) {
        comment++;
      } else if (t.startsWith('/*')) {
        comment++;
        if (!t.includes('*/')) inBlock = true;
      }
    }
  }
  return { total: lines.length, blank, comment, code: Math.max(0, lines.length - blank - comment) };
}

function estimateComplexity(content: string, lang: CodeLang): number {
  const cleaned = content
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    .replace(lang === 'py' ? /#.*$/gm : /(?!)/g, '')
    .replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '');
  const branches =
    cleaned.match(/\b(if|else\s+if|elif|for|while|case|catch|except|match|when)\b/g)?.length ?? 0;
  const logical = cleaned.match(/(&&|\|\||\?[^?.:])/g)?.length ?? 0;
  return 1 + branches + Math.round(logical * 0.7);
}

function extractImports(content: string, lang: CodeLang): string[] {
  const imps = new Set<string>();
  if (lang === 'ts' || lang === 'js') {
    for (const m of content.matchAll(/(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g)) {
      if (m[1]) imps.add(m[1]);
    }
    for (const m of content.matchAll(/\b(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g)) {
      if (m[1]) imps.add(m[1]);
    }
  } else if (lang === 'py') {
    for (const m of content.matchAll(/^\s*from\s+([.\w]+)\s+import\s+/gm)) imps.add(m[1]);
    for (const m of content.matchAll(/^\s*import\s+([\w.]+)/gm)) imps.add(m[1]);
  } else if (lang === 'rs') {
    for (const m of content.matchAll(/^\s*use\s+(?:crate|super|self)::([\w:]+)/gm)) imps.add(m[1]);
    for (const m of content.matchAll(/^\s*(?:pub\s+)?mod\s+(\w+)\s*;/gm)) imps.add(`./${m[1]}`);
  } else if (lang === 'go') {
    for (const m of content.matchAll(/import\s+"([^"]+)"/g)) imps.add(m[1]);
    for (const m of content.matchAll(/import\s*\(([\s\S]*?)\)/g)) {
      for (const sm of m[1].matchAll(/"([^"]+)"/g)) imps.add(sm[1]);
    }
  }
  return Array.from(imps);
}

function extractExportsAndCounts(content: string, lang: CodeLang): { exports: string[]; fnCount: number; clsCount: number } {
  const exps = new Set<string>();
  let fnCount = 0;
  let clsCount = 0;

  if (lang === 'ts' || lang === 'js') {
    for (const m of content.matchAll(/export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g)) {
      exps.add(m[1]);
    }
    fnCount = (content.match(/\b(?:function\s+[A-Za-z_$]|=>\s*\{)/g) ?? []).length;
    clsCount = (content.match(/\bclass\s+[A-Za-z_$]/g) ?? []).length;
  } else if (lang === 'py') {
    for (const m of content.matchAll(/^(?:async\s+)?def\s+([a-zA-Z]\w*)/gm)) {
      fnCount++;
      if (!m[1].startsWith('_')) exps.add(m[1]);
    }
    for (const m of content.matchAll(/^class\s+([A-Za-z]\w*)/gm)) {
      clsCount++;
      exps.add(m[1]);
    }
  } else if (lang === 'rs') {
    for (const m of content.matchAll(/^\s*pub\s+(?:async\s+)?(?:fn|struct|enum|trait|type)\s+(\w+)/gm)) {
      exps.add(m[1]);
    }
    fnCount = (content.match(/\bfn\s+\w+/g) ?? []).length;
    clsCount = (content.match(/\b(?:struct|enum|trait)\s+\w+/g) ?? []).length;
  } else if (lang === 'go') {
    for (const m of content.matchAll(/^func\s+(?:\([^)]*\)\s*)?([A-Z]\w*)/gm)) exps.add(m[1]);
    for (const m of content.matchAll(/^type\s+([A-Z]\w*)/gm)) exps.add(m[1]);
    fnCount = (content.match(/^func\s+/gm) ?? []).length;
    clsCount = (content.match(/^type\s+\w+\s+struct/gm) ?? []).length;
  }

  return { exports: Array.from(exps).slice(0, 16), fnCount, clsCount };
}

function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

function resolveImportPath(fromPath: string, spec: string, allPaths: Set<string>, lang: CodeLang): string | null {
  const fromDir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : '';

  const joinNorm = (base: string, rel: string) => {
    const segs = (base ? `${base}/${rel}` : rel).split('/');
    const stack: string[] = [];
    for (const s of segs) {
      if (!s || s === '.') continue;
      if (s === '..') stack.pop();
      else stack.push(s);
    }
    return stack.join('/');
  };

  const candidates: string[] = [];
  if (spec.startsWith('./') || spec.startsWith('../')) {
    const target = joinNorm(fromDir, spec);
    candidates.push(target);
    for (const ext of ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.py', '.rs', '.go']) {
      candidates.push(`${target}${ext}`);
      candidates.push(`${target}/index${ext}`);
    }
    candidates.push(`${target}/mod.rs`);
  } else if (lang === 'py') {
    const rel = spec.replace(/^\.+/, '').replace(/\./g, '/');
    candidates.push(`${rel}.py`, `${rel}/__init__.py`, joinNorm(fromDir, `${rel}.py`));
  } else if (lang === 'rs') {
    const parts = spec.split('::');
    const rel = parts[0];
    candidates.push(`src/${rel}.rs`, `src/${rel}/mod.rs`, `${rel}.rs`);
  } else {
    // Match suffix for aliased imports like @/utils/foo or go local packages
    const cleaned = spec.replace(/^[@~]\//, '');
    candidates.push(cleaned, `src/${cleaned}`);
    for (const ext of ['.ts', '.tsx', '.js', '.jsx', '.go']) {
      candidates.push(`${cleaned}${ext}`, `src/${cleaned}${ext}`, `src/${cleaned}/index${ext}`);
    }
  }

  for (const c of candidates) {
    if (allPaths.has(c) && c !== fromPath) return c;
  }
  // Fallback exact stem match on local basename
  if (!spec.startsWith('./') && !spec.startsWith('../')) return null;
  const stem = spec.split('/').pop()?.replace(/\.[a-z]+$/i, '');
  if (stem) {
    for (const p of allPaths) {
      const pBase = p.split('/').pop()?.replace(/\.[a-z]+$/i, '');
      if (p !== fromPath && pBase === stem) return p;
    }
  }
  return null;
}

/** Tarjan's Strongly Connected Components to find exact circular dependency cycles */
function findCycles(modules: ParsedModule[]): string[][] {
  const byPath = new Map(modules.map((m) => [m.path, m]));
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const cycles: string[][] = [];

  const strongConnect = (v: string) => {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    const mod = byPath.get(v);
    for (const w of mod?.resolvedDeps ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1) {
        cycles.push(comp.reverse());
      }
    }
  };

  for (const m of modules) {
    if (!indices.has(m.path)) strongConnect(m.path);
  }
  return cycles;
}

export function analyzeCodebase(files: { path: string; content: string }[]): CodebaseAnalysis {
  const normalized = files
    .map((f) => ({ path: normalizePath(f.path), content: f.content }))
    .filter((f) => f.content !== undefined);

  const pathSet = new Set(normalized.map((f) => f.path));

  const modules: ParsedModule[] = normalized.map((f) => {
    const lang = detectLang(f.path);
    const lines = countLines(f.content, lang);
    const importsRaw = extractImports(f.content, lang);
    const { exports, fnCount, clsCount } = extractExportsAndCounts(f.content, lang);
    const resolvedDeps = Array.from(
      new Set(
        importsRaw
          .map((spec) => resolveImportPath(f.path, spec, pathSet, lang))
          .filter((r): r is string => r !== null)
      )
    );
    const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : '.';
    const name = f.path.split('/').pop() ?? f.path;
    const tokens = Array.from(
      new Set(
        (f.path + ' ' + exports.join(' '))
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .split(/\s+/)
          .filter((t) => t.length > 2)
      )
    );

    return {
      path: f.path,
      name,
      dir,
      cluster: inferCluster(f.path),
      lang,
      locTotal: lines.total,
      locCode: lines.code,
      locBlank: lines.blank,
      locComment: lines.comment,
      complexity: estimateComplexity(f.content, lang),
      functionCount: fnCount,
      classCount: clsCount,
      importsRaw,
      resolvedDeps,
      dependents: [],
      exports,
      fanIn: 0,
      fanOut: resolvedDeps.length,
      instability: 0,
      isOrphan: false,
      isGodModule: false,
      inCycle: false,
      tokens,
    };
  });

  const byPath = new Map(modules.map((m) => [m.path, m]));
  for (const m of modules) {
    for (const dep of m.resolvedDeps) {
      const target = byPath.get(dep);
      if (target) target.dependents.push(m.path);
    }
  }

  for (const m of modules) {
    m.fanIn = m.dependents.length;
    m.fanOut = m.resolvedDeps.length;
    m.instability = m.fanIn + m.fanOut > 0 ? Math.round((m.fanOut / (m.fanIn + m.fanOut)) * 100) / 100 : 0;
  }

  const cycles = findCycles(modules);
  const cycleSet = new Set(cycles.flat());
  const cycleEdgeKeys = new Set<string>();
  for (const comp of cycles) {
    const s = new Set(comp);
    for (const p of comp) {
      const mod = byPath.get(p);
      for (const dep of mod?.resolvedDeps ?? []) {
        if (s.has(dep)) cycleEdgeKeys.add(`${p}=>${dep}`);
      }
    }
  }

  const maxFan = Math.max(1, ...modules.map((m) => m.fanIn + m.fanOut));
  for (const m of modules) {
    m.inCycle = cycleSet.has(m.path);
    m.isOrphan = m.fanIn === 0 && m.fanOut === 0 && m.cluster !== 'entry';
    m.isGodModule =
      m.fanIn + m.fanOut >= Math.max(4, maxFan * 0.72) ||
      (m.complexity >= 18 && m.fanIn + m.fanOut >= 3) ||
      (m.locCode >= 220 && m.fanOut >= 4);
  }

  const edges: ArchEdge[] = [];
  for (const m of modules) {
    for (const dep of m.resolvedDeps) {
      edges.push({
        source: m.path,
        target: dep,
        isCycle: cycleEdgeKeys.has(`${m.path}=>${dep}`),
        kind: 'import',
      });
    }
  }

  const clusterMap = new Map<string, { count: number; loc: number }>();
  for (const m of modules) {
    const prev = clusterMap.get(m.cluster) ?? { count: 0, loc: 0 };
    clusterMap.set(m.cluster, { count: prev.count + 1, loc: prev.loc + m.locCode });
  }
  const clusters = Array.from(clusterMap.entries())
    .map(([name, v]) => ({ name, count: v.count, loc: v.loc, color: CLUSTER_COLORS[name] ?? CLUSTER_COLORS.other }))
    .sort((a, b) => b.count - a.count);

  const totalLoc = modules.reduce((a, m) => a + m.locCode, 0);
  const totalComplexity = modules.reduce((a, m) => a + m.complexity, 0);

  return {
    modules,
    edges,
    cycles,
    orphans: modules.filter((m) => m.isOrphan),
    godModules: modules.filter((m) => m.isGodModule),
    clusters,
    totalLoc,
    totalComplexity,
    avgComplexity: modules.length > 0 ? Math.round((totalComplexity / modules.length) * 10) / 10 : 0,
  };
}

export function layoutArchitectureGraph(
  analysis: CodebaseAnalysis,
  mode: 'force' | 'layered'
): PositionedNode[] {
  const { modules, edges } = analysis;
  if (mode === 'layered') {
    const layerOrder = ['entry', 'ui', 'api', 'state', 'core', 'data', 'utils', 'tests', 'other'];
    const buckets = new Map<string, ParsedModule[]>();
    for (const m of modules) {
      const list = buckets.get(m.cluster) ?? [];
      list.push(m);
      buckets.set(m.cluster, list);
    }
    const activeLayers = layerOrder.filter((l) => (buckets.get(l)?.length ?? 0) > 0);
    const nodes: PositionedNode[] = [];
    const totalH = Math.max(260, (activeLayers.length - 1) * 95);
    activeLayers.forEach((layer, li) => {
      const list = buckets.get(layer) ?? [];
      const y = -totalH / 2 + li * 95;
      const totalW = Math.max(200, (list.length - 1) * 130);
      list.forEach((m, mi) => {
        const x = list.length === 1 ? 0 : -totalW / 2 + mi * 130;
        nodes.push({ path: m.path, x, y, vx: 0, vy: 0 });
      });
    });
    return nodes;
  }

  // Force-directed layout
  const nodes: PositionedNode[] = modules.map((m, i) => {
    const angle = (i / Math.max(1, modules.length)) * Math.PI * 2;
    const rad = 110 + (i % 3) * 45;
    return { path: m.path, x: Math.cos(angle) * rad, y: Math.sin(angle) * rad, vx: 0, vy: 0 };
  });
  const byPath = new Map(nodes.map((n) => [n.path, n]));

  for (let iter = 0; iter < 120; iter++) {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i];
        const b = nodes[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dSq = Math.max(300, dx * dx + dy * dy);
        const d = Math.sqrt(dSq);
        const f = 5200 / dSq;
        const fx = (dx / d) * f;
        const fy = (dy / d) * f;
        a.vx -= fx; a.vy -= fy;
        b.vx += fx; b.vy += fy;
      }
    }
    for (const e of edges) {
      const a = byPath.get(e.source);
      const b = byPath.get(e.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = (d - 125) * 0.04;
      a.vx += (dx / d) * f; a.vy += (dy / d) * f;
      b.vx -= (dx / d) * f; b.vy -= (dy / d) * f;
    }
    for (const n of nodes) {
      n.vx -= n.x * 0.014;
      n.vy -= n.y * 0.014;
      n.vx *= 0.8;
      n.vy *= 0.8;
      n.x += Math.max(-22, Math.min(22, n.vx));
      n.y += Math.max(-22, Math.min(22, n.vy));
    }
  }
  return nodes;
}

export function exportMermaidDiagram(analysis: CodebaseAnalysis): string {
  const idMap = new Map<string, string>();
  analysis.modules.forEach((m, i) => idMap.set(m.path, `M${i}`));
  const lines = ['flowchart LR'];
  for (const m of analysis.modules) {
    const id = idMap.get(m.path)!;
    const tag = m.inCycle ? ' [CYCLE]' : m.isGodModule ? ' [GOD]' : m.isOrphan ? ' [ORPHAN]' : '';
    lines.push(`  ${id}["${m.name}${tag}"]`);
  }
  for (const e of analysis.edges) {
    const s = idMap.get(e.source);
    const t = idMap.get(e.target);
    if (!s || !t) continue;
    lines.push(e.isCycle ? `  ${s} -.cycle.-> ${t}` : `  ${s} --> ${t}`);
  }
  return lines.join('\n');
}

export function exportGraphSvg(analysis: CodebaseAnalysis, positions: PositionedNode[]): string {
  const byPath = new Map(positions.map((p) => [p.path, p]));
  const modMap = new Map(analysis.modules.map((m) => [m.path, m]));
  const edgeSvg = analysis.edges
    .map((e) => {
      const a = byPath.get(e.source);
      const b = byPath.get(e.target);
      if (!a || !b) return '';
      const color = e.isCycle ? '#f43f5e' : '#64748b';
      return `<line x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}" stroke="${color}" stroke-width="${e.isCycle ? 2.4 : 1.3}" stroke-opacity="0.7" marker-end="url(#arrow)" />`;
    })
    .join('\n');
  const nodeSvg = positions
    .map((p) => {
      const m = modMap.get(p.path);
      if (!m) return '';
      const fill = CLUSTER_COLORS[m.cluster] ?? '#94a3b8';
      const stroke = m.inCycle ? '#f43f5e' : m.isGodModule ? '#f59e0b' : '#0f172a';
      const r = Math.min(26, 12 + (m.fanIn + m.fanOut) * 1.8);
      return `<g transform="translate(${p.x.toFixed(1)},${p.y.toFixed(1)})"><circle r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/><text y="${r + 14}" text-anchor="middle" font-family="system-ui,sans-serif" font-size="11" fill="#e2e8f0">${m.name}</text></g>`;
    })
    .join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-420 -300 840 600" style="background:#0f172a">
<defs><marker id="arrow" markerWidth="8" markerHeight="6" refX="20" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="#94a3b8"/></marker></defs>
${edgeSvg}
${nodeSvg}
</svg>`;
}

/** Realistic interconnected demo codebase extending generateSampleCodebaseFiles() */
export function buildDemoCodebaseFiles(): { path: string; content: string }[] {
  const base = generateSampleCodebaseFiles();
  return [
    ...base,
    {
      path: 'src/main.ts',
      content: `import { AppRouter } from './ui/Router';
import { initStore } from './state/store';
import { logger } from './utils/logger';

export function bootstrap() {
  initStore();
  logger('App booting');
  return new AppRouter().mount();
}`,
    },
    {
      path: 'src/ui/Router.tsx',
      content: `import { BillingPage } from './BillingPage';
import { DashboardPage } from './DashboardPage';
import { isSessionValid } from '../auth';

export class AppRouter {
  mount() {
    if (!isSessionValid(null)) return 'login';
    return [DashboardPage, BillingPage];
  }
}`,
    },
    {
      path: 'src/ui/DashboardPage.tsx',
      content: `import { useStore } from '../state/store';
import { formatInr } from '../utils/format';
import { fetchMetrics } from '../api/metrics';

export function DashboardPage() {
  const state = useStore();
  const data = fetchMetrics(state.orgId);
  if (!data) return 'Loading';
  return formatInr(data.total);
}`,
    },
    {
      path: 'src/ui/BillingPage.tsx',
      content: `import { calculateGst } from '../api/billing';
import { useStore } from '../state/store';
import { formatInr } from '../utils/format';
import { retry } from '../utils/retry';

export async function BillingPage(amount: number) {
  const s = useStore();
  const invoice = await retry(() => Promise.resolve(calculateGst(amount, s.taxRate)));
  return formatInr(invoice.total);
}`,
    },
    {
      path: 'src/core/engine.ts',
      content: `import { useStore } from '../state/store';
import { retry } from '../utils/retry';
import { logger } from '../utils/logger';
import { parseInvoice } from '../data/repository';
import { syncCycleHelper } from './scheduler';

export async function runCorePipeline(id: string) {
  const s = useStore();
  if (!s || !id) {
    logger('Missing input');
    return null;
  }
  const rows = await retry(() => parseInvoice(id));
  for (const r of rows) {
    if (r.pending && r.amount > 0) {
      syncCycleHelper(r.id);
    } else if (r.failed || r.expired) {
      logger('Skipping invalid row');
    }
  }
  return rows.length;
}`,
    },
    {
      path: 'src/core/scheduler.ts',
      content: `import { runCorePipeline } from './engine';
import { logger } from '../utils/logger';

// Intentional circular dependency with core/engine.ts for X-Ray demo
export function syncCycleHelper(id: string) {
  if (!id) return false;
  logger('Re-entering core pipeline for ' + id);
  return runCorePipeline(id);
}`,
    },
    {
      path: 'src/state/store.ts',
      content: `import { isSessionValid } from '../auth';
import { logger } from '../utils/logger';

export interface AppState { orgId: string; taxRate: number; }
const state: AppState = { orgId: 'acme', taxRate: 18 };
export function initStore() { logger('store init'); return state; }
export function useStore() { if (!isSessionValid(null)) return state; return state; }`,
    },
    {
      path: 'src/api/metrics.ts',
      content: `import { queryDb } from '../data/repository';
export function fetchMetrics(orgId: string) {
  const rows = queryDb(orgId);
  return { total: rows.length * 1200 };
}`,
    },
    {
      path: 'src/data/repository.ts',
      content: `import { logger } from '../utils/logger';
export function queryDb(orgId: string) {
  logger('query ' + orgId);
  return [{ id: '1', amount: 500, pending: true, failed: false, expired: false }];
}
export async function parseInvoice(id: string) {
  return queryDb(id);
}`,
    },
    {
      path: 'src/utils/format.ts',
      content: `export function formatInr(n: number): string {
  return '₹ ' + n.toLocaleString('en-IN');
}`,
    },
    {
      path: 'src/utils/logger.ts',
      content: `export function logger(msg: string) {
  if (msg.length > 0) return '[LOG] ' + msg;
  return '';
}`,
    },
    {
      path: 'src/utils/legacyOrphan.ts',
      content: `// Unused legacy helper — should be flagged as an Orphan module by X-Ray
export function deprecatedHash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return h;
}`,
    },
  ];
}
