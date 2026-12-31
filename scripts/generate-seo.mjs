import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const SITE_URL = (process.env.VITE_SITE_URL || 'https://wobblekit.app').replace(/\/+$/, '');
const TODAY = new Date().toISOString().slice(0, 10);

const BARREL_FILES = [
  'src/tools/creator/index-part1.ts',
  'src/tools/creator/index-part2.ts',
  'src/tools/india/index.ts',
  'src/tools/pro/index-part1.ts',
  'src/tools/pro/index-part2.ts',
  'src/tools/utilities/index.ts',
  'src/tools/jellykit/index-images.ts',
  'src/tools/jellykit/index-pdf.ts',
  'src/tools/jellykit/index-text.ts',
  'src/tools/jellykit/index-design.ts',
  'src/tools/jellykit/index-files.ts',
  'src/tools/jellykit/index-business.ts',
  'src/tools/jellykit/index-social.ts',
  'src/tools/jellykit/index-media.ts',
];

const CATEGORIES = [
  {
    id: 'creator',
    label: 'Creator & Media Studio',
    description: 'Video, audio, image cutouts, subtitles, beats & studio polish.',
  },
  {
    id: 'india-office',
    label: 'India & Office Suite',
    description: 'GST invoices, bank PDFs, Aadhaar/PAN redaction, currency words & OCR.',
  },
  {
    id: 'pro',
    label: 'Pro, Dev & Knowledge',
    description: 'Embeddings, code X-ray, data cleanup, UI tools, geo & docs.',
  },
  {
    id: 'utilities',
    label: 'Instant Utilities',
    description: 'Zero-upload background removal, dewarping, upscaling, erasing & tables.',
  },
  {
    id: 'images',
    label: 'Images',
    description: 'Compress, convert, crop, watermark, batch-resize & edit images locally.',
  },
  {
    id: 'pdf',
    label: 'PDF',
    description: 'Merge, split, rotate, compress, watermark & annotate PDFs privately.',
  },
  {
    id: 'text',
    label: 'Text',
    description: 'Diff, format, count, clean, transform, markdown & encoding tools.',
  },
  {
    id: 'design',
    label: 'Design',
    description: 'Palettes, contrast, gradients, CSS shadows, typography & grid kits.',
  },
  {
    id: 'files',
    label: 'Files',
    description: 'Archive, hash, inspect metadata, rename & convert files offline.',
  },
  {
    id: 'business',
    label: 'Business',
    description: 'Invoices, estimates, ROI/margin calculators, signatures & reports.',
  },
  {
    id: 'social',
    label: 'Social',
    description: 'Post resizers, carousels, hook writers, bio/hashtag & OG card builders.',
  },
  {
    id: 'media',
    label: 'Media',
    description: 'Audio trim/convert, GIF/video utilities, subtitles & waveform tools.',
  },
];

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Unescape a JS single/double/backtick string literal body cleanly.
 */
function unescapeJsString(raw) {
  return raw
    .replace(/\\'/g, "'")
    .replace(/\\"/g, '"')
    .replace(/\\`/g, '`')
    .replace(/\\n/g, ' ')
    .replace(/\\r/g, ' ')
    .replace(/\\t/g, ' ')
    .replace(/\\\\/g, '\\')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractStringProp(block, prop) {
  // Matches prop: '...', prop: "...", or prop: `...` (allowing escaped chars)
  const re = new RegExp(`\\b${prop}\\s*:\\s*(?:'((?:\\\\.|[^'\\\\])*)'|"((?:\\\\.|[^"\\\\])*)"|\`((?:\\\\.|[^\`\\\\])*)\`)`);
  const m = block.match(re);
  if (!m) return null;
  return unescapeJsString(m[1] ?? m[2] ?? m[3] ?? '');
}

function extractNumberProp(block, prop) {
  const re = new RegExp(`\\b${prop}\\s*:\\s*(\\d+)`);
  const m = block.match(re);
  return m ? Number(m[1]) : null;
}

function extractStringArrayProp(block, prop) {
  const re = new RegExp(`\\b${prop}\\s*:\\s*\\[([\\s\\S]*?)\\]`);
  const m = block.match(re);
  if (!m) return [];
  const items = [];
  const itemRe = /'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"/g;
  let im;
  while ((im = itemRe.exec(m[1])) !== null) {
    items.push(unescapeJsString(im[1] ?? im[2] ?? ''));
  }
  return items;
}

/**
 * Split the exported array literal into top-level object blocks by brace depth.
 */
function splitTopLevelObjects(src) {
  const arrayMatch = src.match(/export\s+const\s+\w+\s*(?::\s*[^=]+)?=\s*\[/);
  if (!arrayMatch || arrayMatch.index === undefined) return [];
  const startIdx = arrayMatch.index + arrayMatch[0].length;
  const blocks = [];
  let depth = 0;
  let blockStart = -1;
  let inQuote = null;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = startIdx; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];

    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inQuote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === inQuote) inQuote = null;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      inQuote = ch;
      continue;
    }

    if (ch === '{') {
      if (depth === 0) blockStart = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && blockStart !== -1) {
        blocks.push(src.slice(blockStart, i + 1));
        blockStart = -1;
      }
    } else if (ch === ']' && depth === 0) {
      break;
    }
  }
  return blocks;
}

async function parseAllTools() {
  const tools = [];
  for (const rel of BARREL_FILES) {
    const full = path.join(ROOT, rel);
    let src;
    try {
      src = await fs.readFile(full, 'utf8');
    } catch {
      continue;
    }
    const blocks = splitTopLevelObjects(src);
    for (const block of blocks) {
      const id = extractStringProp(block, 'id');
      const number = extractNumberProp(block, 'number');
      const title = extractStringProp(block, 'title');
      const shortDesc = extractStringProp(block, 'shortDesc');
      const category = extractStringProp(block, 'category');
      const tags = extractStringArrayProp(block, 'tags');
      if (id && title && category) {
        tools.push({
          id,
          number: number ?? 999,
          title,
          shortDesc: shortDesc ?? `${title} — runs 100% locally in your browser.`,
          category,
          tags,
        });
      }
    }
  }
  return tools.sort((a, b) => a.number - b.number);
}

function renderRouteHtml(template, route) {
  const canonicalUrl = `${SITE_URL}${route.path === '/' ? '/' : route.path}`;
  let html = template;

  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(route.title)}</title>`);
  html = html.replace(
    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="description" content="${escapeHtml(route.description)}" />`
  );
  html = html.replace(
    /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
    `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`
  );
  html = html.replace(
    /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:title" content="${escapeHtml(route.title)}" />`
  );
  html = html.replace(
    /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:description" content="${escapeHtml(route.description)}" />`
  );
  html = html.replace(
    /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`
  );

  const jsonLd = JSON.stringify(route.jsonLd).replace(/</g, '\\u003c');
  html = html.replace(
    /<\/head>/i,
    `    <script type="application/ld+json">${jsonLd}</script>\n  </head>`
  );

  const fallback = `
    <div id="root">
      <div style="max-width:720px;margin:64px auto;padding:0 24px;font-family:ui-sans-serif,system-ui,sans-serif;color:#0a0a0a;">
        <p style="font-size:12px;text-transform:uppercase;letter-spacing:.1em;color:#737373;margin:0 0 8px;">wobblekit</p>
        <h1 style="font-size:32px;line-height:1.15;margin:0 0 12px;">${escapeHtml(route.heading)}</h1>
        <p style="font-size:16px;line-height:1.5;color:#525252;margin:0 0 16px;">${escapeHtml(route.description)}</p>
        <p style="font-size:13px;color:#737373;">Enable JavaScript to run this tool privately in your browser RAM.</p>
      </div>
    </div>`.trim();

  html = html.replace('<div id="root"></div>', fallback);
  return html;
}

async function main() {
  const indexHtmlPath = path.join(DIST, 'index.html');
  const template = await fs.readFile(indexHtmlPath, 'utf8');
  const tools = await parseAllTools();

  const catMap = new Map(CATEGORIES.map((c) => [c.id, c]));
  const routes = [];

  // Home
  routes.push({
    path: '/',
    kind: 'home',
    heading: 'wobblekit. Private by design.',
    title: 'wobblekit — Local AI Tools',
    description: `${tools.length} free, private browser-local AI & utility tools for creators, offices, images, PDFs, text, design, files, business, social & media. Zero uploads, zero watermarks, zero signup.`,
    priority: '1.0',
    changefreq: 'weekly',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'wobblekit',
      url: `${SITE_URL}/`,
      description: `${tools.length} free, private browser-local AI & utility tools.`,
    },
  });

  // Model Manager
  routes.push({
    path: '/models',
    kind: 'models',
    heading: 'Models & Hardware Cache',
    title: 'Models & Hardware Cache — wobblekit',
    description: 'Inspect WebGPU, RAM, and browser storage; download online models or import local .onnx files into OPFS/IndexedDB for offline execution.',
    priority: '0.6',
    changefreq: 'monthly',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: 'Models & Hardware Cache — wobblekit',
      url: `${SITE_URL}/models`,
    },
  });

  // 12 Category routes
  for (const cat of CATEGORIES) {
    const count = tools.filter((t) => t.category === cat.id).length;
    routes.push({
      path: `/${cat.id}`,
      kind: 'category',
      category: cat.id,
      toolCount: count,
      heading: `${cat.label}`,
      title: `${cat.label} Tools — wobblekit`,
      description: `${cat.description} 100% browser-local with zero uploads.`,
      priority: '0.8',
      changefreq: 'weekly',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: `${cat.label} Tools — wobblekit`,
        description: cat.description,
        url: `${SITE_URL}/${cat.id}`,
      },
    });
  }

  // Tool routes
  for (const tool of tools) {
    const cat = catMap.get(tool.category);
    const toolPath = `/${tool.category}/${tool.id}`;
    routes.push({
      path: toolPath,
      kind: 'tool',
      id: tool.id,
      number: tool.number,
      category: tool.category,
      tags: tool.tags,
      heading: tool.title,
      title: `${tool.title} — wobblekit`,
      description: `${tool.shortDesc} Runs 100% locally in your browser with zero uploads.`,
      priority: '0.9',
      changefreq: 'monthly',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebApplication',
        name: tool.title,
        applicationCategory: cat?.label ?? tool.category,
        operatingSystem: 'Any (Web Browser)',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
        description: tool.shortDesc,
        url: `${SITE_URL}${toolPath}`,
      },
    });
  }

  // Write pre-rendered HTML for every non-root route
  let prerenderedCount = 0;
  for (const route of routes) {
    if (route.path === '/') continue;
    const outDir = path.join(DIST, route.path.slice(1));
    await fs.mkdir(outDir, { recursive: true });
    await fs.writeFile(path.join(outDir, 'index.html'), renderRouteHtml(template, route), 'utf8');
    prerenderedCount++;
  }

  // Write routes.json
  const routesManifest = {
    siteUrl: SITE_URL,
    generatedAt: new Date().toISOString(),
    toolCount: tools.length,
    routeCount: routes.length,
    routes: routes.map(({ jsonLd: _omit, ...rest }) => rest),
  };
  await fs.writeFile(path.join(DIST, 'routes.json'), JSON.stringify(routesManifest, null, 2), 'utf8');

  // Write sitemap.xml
  const sitemapXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...routes.map(
      (r) =>
        `  <url>\n    <loc>${escapeXml(`${SITE_URL}${r.path === '/' ? '/' : r.path}`)}</loc>\n    <lastmod>${TODAY}</lastmod>\n    <changefreq>${r.changefreq}</changefreq>\n    <priority>${r.priority}</priority>\n  </url>`
    ),
    '</urlset>',
    '',
  ].join('\n');
  await fs.writeFile(path.join(DIST, 'sitemap.xml'), sitemapXml, 'utf8');

  // Write robots.txt
  const robotsTxt = `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}/sitemap.xml\n`;
  await fs.writeFile(path.join(DIST, 'robots.txt'), robotsTxt, 'utf8');

  console.log(
    `[generate-seo] Generated ${routes.length} routes (${tools.length} tools, ${prerenderedCount} pre-rendered HTML pages), sitemap.xml, routes.json, and robots.txt for ${SITE_URL}`
  );
}

main().catch((err) => {
  console.error('[generate-seo] Failed:', err);
  process.exit(1);
});
