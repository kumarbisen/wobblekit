export interface TocItem {
  level: number;
  text: string;
  id: string;
}

export interface ParsedMarkdown {
  html: string;
  toc: TocItem[];
  plainText: string;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '#';
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('http://') ||
    lower.startsWith('https://') ||
    lower.startsWith('mailto:') ||
    lower.startsWith('#') ||
    lower.startsWith('/') ||
    lower.startsWith('./') ||
    lower.startsWith('../')
  ) {
    return escapeHtml(trimmed);
  }
  return '#';
}

function slugify(text: string, used: Map<string, number>): string {
  const base =
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-') || 'section';
  const count = used.get(base) ?? 0;
  used.set(base, count + 1);
  return count === 0 ? base : `${base}-${count}`;
}

function renderInline(raw: string): string {
  // Stash inline code spans first so formatting rules don't touch inside backticks
  const codeSlots: string[] = [];
  let s = raw.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeSlots.length;
    codeSlots.push(`<code>${escapeHtml(code)}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });

  // Escape raw HTML anywhere outside inline code
  s = escapeHtml(s);

  // Links [text](url)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_m, label: string, url: string) => {
    const unescapedUrl = url.replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
    return `<a href="${sanitizeUrl(unescapedUrl)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });

  // Bold + italic
  s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>');
  // Bold
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/__([^_]+)__/g, '<strong>$1</strong>');
  // Italic
  s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  s = s.replace(/(^|\s)_([^_]+)_(?=\s|$|[.,!?;:])/g, '$1<em>$2</em>');
  // Strikethrough
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');

  // Restore inline code spans
  s = s.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx: string) => codeSlots[Number(idx)] ?? '');
  return s;
}

function stripMarkdownSyntax(raw: string): string {
  return raw
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*\*([^*]+)\*\*\*/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .trim();
}

function isTableSeparator(line: string): boolean {
  return /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(line.trim());
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

export function parseMarkdownSafe(markdown: string): ParsedMarkdown {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  const toc: TocItem[] = [];
  const usedSlugs = new Map<string, number>();
  const plainParts: string[] = [];

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block
    const fence = line.match(/^```([A-Za-z0-9_+-]*)\s*$/);
    if (fence) {
      const lang = fence[1] ? escapeHtml(fence[1]) : 'text';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // consume closing fence
      const rawCode = codeLines.join('\n');
      plainParts.push(rawCode);
      out.push(
        `<pre data-lang="${lang}"><code class="language-${lang}">${escapeHtml(rawCode)}</code></pre>`
      );
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      out.push('<hr />');
      i++;
      continue;
    }

    // ATX Heading
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    if (heading) {
      const level = heading[1].length;
      const rawText = heading[2];
      const plain = stripMarkdownSyntax(rawText);
      const id = slugify(plain, usedSlugs);
      toc.push({ level, text: plain, id });
      plainParts.push(plain);
      out.push(`<h${level} id="${id}">${renderInline(rawText)}</h${level}>`);
      i++;
      continue;
    }

    // GFM Table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      const alignCells = splitTableRow(lines[i + 1]);
      const aligns = alignCells.map((c) => {
        if (c.startsWith(':') && c.endsWith(':')) return 'center';
        if (c.endsWith(':')) return 'right';
        return 'left';
      });
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        bodyRows.push(splitTableRow(lines[i]));
        i++;
      }
      plainParts.push(headers.join(' | '));
      const thead = `<thead><tr>${headers
        .map((h, idx) => `<th style="text-align:${aligns[idx] ?? 'left'}">${renderInline(h)}</th>`)
        .join('')}</tr></thead>`;
      const tbody = `<tbody>${bodyRows
        .map((r) => {
          plainParts.push(r.join(' | '));
          return `<tr>${headers
            .map((_h, idx) => `<td style="text-align:${aligns[idx] ?? 'left'}">${renderInline(r[idx] ?? '')}</td>`)
            .join('')}</tr>`;
        })
        .join('')}</tbody>`;
      out.push(`<div class="md-table-wrap"><table>${thead}${tbody}</table></div>`);
      continue;
    }

    // Blockquote
    if (/^\s*>/.test(line)) {
      const bqLines: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        bqLines.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      plainParts.push(bqLines.join(' '));
      const inner = parseMarkdownSafe(bqLines.join('\n')).html;
      out.push(`<blockquote>${inner}</blockquote>`);
      continue;
    }

    // Unordered or Task List
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      let isTaskList = false;
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*[-*+]\s+/, '');
        const task = content.match(/^\[([ xX])\]\s+(.*)$/);
        if (task) {
          isTaskList = true;
          const checked = task[1].toLowerCase() === 'x';
          plainParts.push(`${checked ? '[x]' : '[ ]'} ${stripMarkdownSyntax(task[2])}`);
          items.push(
            `<li class="md-task"><input type="checkbox" disabled ${checked ? 'checked' : ''} /> <span>${renderInline(task[2])}</span></li>`
          );
        } else {
          plainParts.push(stripMarkdownSyntax(content));
          items.push(`<li>${renderInline(content)}</li>`);
        }
        i++;
      }
      out.push(`<ul${isTaskList ? ' class="md-task-list"' : ''}>${items.join('')}</ul>`);
      continue;
    }

    // Ordered List
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        const content = lines[i].replace(/^\s*\d+[.)]\s+/, '');
        plainParts.push(stripMarkdownSyntax(content));
        items.push(`<li>${renderInline(content)}</li>`);
        i++;
      }
      out.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (consume until blank line or block start)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i]) &&
      !/^#{1,6}\s+/.test(lines[i]) &&
      !/^\s*>/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !/^\s*([-*_])\1{2,}\s*$/.test(lines[i])
    ) {
      paraLines.push(lines[i]);
      i++;
    }
    const joined = paraLines.join(' ');
    plainParts.push(stripMarkdownSyntax(joined));
    out.push(`<p>${renderInline(joined)}</p>`);
  }

  return {
    html: out.join('\n'),
    toc,
    plainText: plainParts.join('\n\n'),
  };
}

export function buildStandaloneHtml(title: string, bodyHtml: string): string {
  const safeTitle = escapeHtml(title || 'Markdown Document');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style>
  body { font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif; line-height: 1.65; color: #0a0a0a; background: #ffffff; max-width: 760px; margin: 0 auto; padding: 40px 24px; }
  h1,h2,h3,h4,h5,h6 { letter-spacing: -0.02em; line-height: 1.25; margin: 1.6em 0 0.5em; }
  h1 { font-size: 2rem; border-bottom: 1px solid #e5e5e5; padding-bottom: 0.35em; }
  h2 { font-size: 1.45rem; }
  p, ul, ol, blockquote, pre, table { margin: 0.9em 0; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; background: #f4f4f5; padding: 0.15em 0.35em; border-radius: 4px; font-size: 0.9em; }
  pre { background: #0a0a0a; color: #fafafa; padding: 14px 16px; border-radius: 8px; overflow-x: auto; }
  pre code { background: transparent; color: inherit; padding: 0; }
  blockquote { border-left: 3px solid #0a0a0a; margin-left: 0; padding: 0.25em 1em; color: #525252; }
  hr { border: none; border-top: 1px solid #e5e5e5; margin: 2em 0; }
  a { color: #0a0a0a; text-decoration: underline; }
  table { border-collapse: collapse; width: 100%; font-size: 0.95em; }
  th, td { border: 1px solid #e5e5e5; padding: 8px 12px; }
  th { background: #f4f4f5; font-weight: 600; }
  ul.md-task-list { list-style: none; padding-left: 0.25em; }
  li.md-task { display: flex; align-items: center; gap: 8px; }
  @media print { body { padding: 0; } pre { white-space: pre-wrap; } }
</style>
</head>
<body>
${bodyHtml}
</body>
</html>`;
}
