import type React from 'react';
import type { ToolCategory, ToolDefinition } from './types';

export const HOME_PATH = '/';
export const MODELS_PATH = '/models';
export const DEFAULT_SITE_URL = 'https://wobblekit.app';

export const ALL_TOOL_CATEGORIES: ToolCategory[] = [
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
];

const CATEGORY_SET = new Set<string>(ALL_TOOL_CATEGORIES);

export function isToolCategory(value: string): value is ToolCategory {
  return CATEGORY_SET.has(value);
}

export function normalizePathname(pathname: string): string {
  const withoutQuery = pathname.split('?')[0].split('#')[0] || '/';
  let clean = withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`;
  clean = clean.replace(/\/{2,}/g, '/');
  if (clean.length > 1 && clean.endsWith('/')) {
    clean = clean.slice(0, -1);
  }
  return clean || '/';
}

export function getCategoryPath(category: ToolCategory): string {
  return `/${category}`;
}

export function getToolPath(tool: Pick<ToolDefinition, 'id' | 'category'>): string {
  return `/${tool.category}/${tool.id}`;
}

export type AppRoute =
  | { view: 'home' }
  | { view: 'models' }
  | { view: 'category'; category: ToolCategory }
  | { view: 'tool'; toolId: string; category: ToolCategory; canonicalPath: string; needsReplace?: boolean }
  | { view: 'not-found'; path: string };

export function parsePathname(pathname: string, tools: ToolDefinition[]): AppRoute {
  const clean = normalizePathname(pathname);
  if (clean === '/' || clean === '/index.html') {
    return { view: 'home' };
  }
  if (clean === MODELS_PATH) {
    return { view: 'models' };
  }

  const segments = clean.slice(1).split('/').filter(Boolean);

  // Single segment: /<category>
  if (segments.length === 1 && isToolCategory(segments[0])) {
    return { view: 'category', category: segments[0] };
  }

  // Legacy /tool/<id> -> redirect to /<category>/<id>
  if (segments.length === 2 && segments[0] === 'tool') {
    const legacyId = decodeURIComponent(segments[1]);
    const matched = tools.find((t) => t.id === legacyId);
    if (matched) {
      return {
        view: 'tool',
        toolId: matched.id,
        category: matched.category,
        canonicalPath: getToolPath(matched),
        needsReplace: true,
      };
    }
    return { view: 'not-found', path: clean };
  }

  // Canonical /<category>/<tool-id>
  if (segments.length === 2) {
    const [segCat, rawId] = segments;
    const id = decodeURIComponent(rawId);
    const matched = tools.find((t) => t.id === id);
    if (matched) {
      const canonicalPath = getToolPath(matched);
      return {
        view: 'tool',
        toolId: matched.id,
        category: matched.category,
        canonicalPath,
        needsReplace: segCat !== matched.category,
      };
    }
  }

  return { view: 'not-found', path: clean };
}

/**
 * Translates legacy hash URLs (`#/models`, `#/category/pdf`, `#/tool/bg-remover`)
 * into canonical path URLs for seamless backwards-compatibility.
 */
export function parseLegacyHash(hash: string, tools: ToolDefinition[]): string | null {
  if (!hash || !hash.startsWith('#/')) return null;
  const cleaned = hash.slice(2).split('?')[0].replace(/\/+$/, '');
  if (!cleaned) return HOME_PATH;
  if (cleaned === 'models') return MODELS_PATH;
  if (cleaned.startsWith('category/')) {
    const cat = cleaned.slice(9);
    if (isToolCategory(cat)) return getCategoryPath(cat);
  }
  if (cleaned.startsWith('tool/')) {
    const id = decodeURIComponent(cleaned.slice(5));
    const found = tools.find((t) => t.id === id);
    if (found) return getToolPath(found);
  }
  if (isToolCategory(cleaned)) return getCategoryPath(cleaned);
  return null;
}

export function isPlainLeftClick(event: React.MouseEvent<HTMLElement>): boolean {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey &&
    !event.defaultPrevented
  );
}

function upsertMeta(selector: string, createAttrs: Record<string, string>, content: string): void {
  if (typeof document === 'undefined') return;
  let el = document.head.querySelector(selector) as HTMLMetaElement | null;
  if (!el) {
    el = document.createElement('meta');
    for (const [k, v] of Object.entries(createAttrs)) {
      el.setAttribute(k, v);
    }
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(href: string): void {
  if (typeof document === 'undefined') return;
  let link = document.head.querySelector('link[rel="canonical"]') as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

export interface DocumentSeoInput {
  title: string;
  description: string;
  path: string;
  ogType?: 'website' | 'article';
}

export function updateDocumentSeo({ title, description, path, ogType = 'website' }: DocumentSeoInput): void {
  if (typeof document === 'undefined') return;
  const origin =
    typeof window !== 'undefined' && window.location.origin && window.location.origin !== 'null'
      ? window.location.origin
      : DEFAULT_SITE_URL;
  const cleanPath = normalizePathname(path);
  const canonicalUrl = `${origin}${cleanPath === '/' ? '/' : cleanPath}`;

  document.title = title;
  upsertMeta('meta[name="description"]', { name: 'description' }, description);
  upsertMeta('meta[property="og:title"]', { property: 'og:title' }, title);
  upsertMeta('meta[property="og:description"]', { property: 'og:description' }, description);
  upsertMeta('meta[property="og:type"]', { property: 'og:type' }, ogType);
  upsertMeta('meta[property="og:url"]', { property: 'og:url' }, canonicalUrl);
  upsertCanonical(canonicalUrl);
}
