import { useMemo, useRef, useState } from 'react';
import { Download, Printer } from 'lucide-react';
import {
  ActionButton,
  CopyButton,
  DropZone,
  SectionCard,
  ToolShell,
  downloadText,
  useToast,
} from '../../../core';
import { buildStandaloneHtml, parseMarkdownSafe } from './markdownParser';

const DEMO_MARKDOWN = `# Local-First Architecture Spec

A concise, zero-upload design guide written in **GitHub Flavored Markdown** with *safe HTML escaping* and ~~no remote trackers~~.

> Privacy is stronger when it is an architectural property, not just a policy sentence.

## Key Requirements

- [x] Execute parsing purely inside browser memory
- [x] Escape raw HTML entities to prevent XSS
- [x] Auto-generate a navigable Table of Contents
- [ ] Export standalone HTML and Print-to-PDF

## Performance Targets

| Stage | Budget | Status |
| :--- | :---: | ---: |
| Markdown parse | < 5 ms | Pass |
| Initial JS load | < 150 KB gz | Pass |
| Network calls | 0 | Pass |

## Minimal Parser Example

\`\`\`ts
export function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}
\`\`\`

### Links & Inline Code

Use \`downloadText()\` for instant client-side exports. See [W3C HTML Spec](https://html.spec.whatwg.org/) for semantic element reference.

---

### Notes

Raw script tags like <script>alert("blocked")</script> are automatically escaped as plain text.`;

export default function MarkdownStudioTool() {
  const { toast } = useToast();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [markdown, setMarkdown] = useState<string>(DEMO_MARKDOWN);
  const [docTitle, setDocTitle] = useState<string>('Local-First Architecture Spec');
  const [showToc, setShowToc] = useState<boolean>(true);

  const parsed = useMemo(() => parseMarkdownSafe(markdown), [markdown]);
  const wordCount = useMemo(
    () => (parsed.plainText.match(/[\p{L}\p{N}]+/gu) ?? []).length,
    [parsed.plainText]
  );
  const standaloneHtml = useMemo(
    () => buildStandaloneHtml(docTitle, parsed.html),
    [docTitle, parsed.html]
  );

  const insertSnippet = (before: string, after = '', placeholder = 'text') => {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = markdown.slice(start, end) || placeholder;
    const next = markdown.slice(0, start) + before + selected + after + markdown.slice(end);
    setMarkdown(next);
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + before.length, start + before.length + selected.length);
    });
  };

  const handleFileDrop = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    const content = await f.text();
    setMarkdown(content);
    setDocTitle(f.name.replace(/\.[^.]+$/, ''));
    toast(`Loaded ${f.name}`, { kind: 'success' });
  };

  const handlePrintPdf = () => {
    const win = window.open('', '_blank', 'width=880,height=720');
    if (!win) {
      toast('Popup blocked — download HTML and print from browser instead', { kind: 'warning' });
      return;
    }
    win.document.open();
    win.document.write(standaloneHtml);
    win.document.close();
    win.focus();
    window.setTimeout(() => win.print(), 200);
  };

  return (
    <ToolShell
      title="Markdown Live Editor & Exporter"
      description="Write GitHub Flavored Markdown with a pure-TS XSS-safe parser, auto Table of Contents, live monochrome preview, and standalone HTML, MD, TXT, or Print-to-PDF export."
      badge="Text #48"
      worksOfflineInstant
      onLoadSample={() => {
        setMarkdown(DEMO_MARKDOWN);
        setDocTitle('Local-First Architecture Spec');
        toast('Loaded demo Markdown document', { kind: 'success' });
      }}
      sampleLabel="Load Demo Sample"
      actions={
        <div className="flex flex-wrap gap-2">
          <CopyButton text={standaloneHtml} label="Copy HTML" />
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => downloadText(markdown, `${docTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'doc'}.md`, 'text/markdown')}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            .MD
          </ActionButton>
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => downloadText(parsed.plainText, `${docTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'doc'}.txt`)}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            .TXT
          </ActionButton>
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => downloadText(standaloneHtml, `${docTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'doc'}.html`, 'text/html')}
            icon={<Download className="h-3.5 w-3.5" />}
          >
            .HTML
          </ActionButton>
          <ActionButton size="sm" onClick={handlePrintPdf} icon={<Printer className="h-3.5 w-3.5" />}>
            Print PDF
          </ActionButton>
        </div>
      }
    >
      <SectionCard className="p-3 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {([
              ['H1', '# ', '', 'Heading'],
              ['H2', '## ', '', 'Section'],
              ['B', '**', '**', 'bold'],
              ['I', '*', '*', 'italic'],
              ['S', '~~', '~~', 'strike'],
              ['Code', '`', '`', 'code'],
              ['Fence', '```ts\n', '\n```', '// code'],
              ['Quote', '> ', '', 'quote'],
              ['List', '- ', '', 'item'],
              ['Task', '- [ ] ', '', 'task'],
              ['Link', '[', '](https://example.com)', 'label'],
              ['Table', '| Col A | Col B |\n| --- | --- |\n| ', ' | value |', 'value'],
              ['HR', '\n---\n', '', ''],
            ] as const).map(([label, before, after, ph]) => (
              <button
                key={label}
                type="button"
                onClick={() => insertSnippet(before, after, ph)}
                className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer"
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3 text-xs text-[var(--text-secondary)]">
            <span className="tabular-nums">{wordCount} words</span>
            <span className="tabular-nums">{parsed.toc.length} headings</span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={showToc} onChange={(e) => setShowToc(e.target.checked)} />
              TOC
            </label>
          </div>
        </div>
      </SectionCard>

      <div className="grid gap-4 lg:grid-cols-12">
        <div className={showToc ? 'lg:col-span-5' : 'lg:col-span-6'}>
          <SectionCard
            title="Markdown Source"
            actions={
              <input
                type="text"
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                aria-label="Document title"
                className="w-44 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2 py-1 text-xs text-[var(--text-primary)]"
              />
            }
          >
            <DropZone
              compact
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              onFiles={handleFileDrop}
              title="Drop .md or .txt file"
              subtitle="Stays strictly in browser RAM"
              className="mb-3"
            />
            <textarea
              ref={textareaRef}
              rows={20}
              value={markdown}
              onChange={(e) => setMarkdown(e.target.value)}
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-3 font-mono text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--border-strong)] focus:outline-none"
            />
          </SectionCard>
        </div>

        <div className={showToc ? 'lg:col-span-5' : 'lg:col-span-6'}>
          <SectionCard title="Safe Live Preview" subtitle="Raw HTML is escaped — zero script execution.">
            <div
              className="max-h-[610px] overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] p-5 text-sm leading-relaxed text-[var(--text-primary)] studio-scrollbar
                [&_h1]:mb-3 [&_h1]:border-b [&_h1]:border-[var(--border-subtle)] [&_h1]:pb-2 [&_h1]:text-2xl [&_h1]:font-semibold [&_h1]:tracking-tight
                [&_h2]:mt-6 [&_h2]:mb-2 [&_h2]:text-lg [&_h2]:font-semibold
                [&_h3]:mt-4 [&_h3]:mb-1.5 [&_h3]:text-base [&_h3]:font-semibold
                [&_p]:my-2.5 [&_ul]:my-2.5 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-2.5 [&_ol]:list-decimal [&_ol]:pl-5
                [&_ul.md-task-list]:list-none [&_ul.md-task-list]:pl-0 [&_li.md-task]:flex [&_li.md-task]:items-center [&_li.md-task]:gap-2
                [&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--border-strong)] [&_blockquote]:pl-3.5 [&_blockquote]:text-[var(--text-secondary)]
                [&_code]:rounded [&_code]:bg-[var(--bg-elevated)] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.88em]
                [&_pre]:my-3 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:border-[var(--border-subtle)] [&_pre]:bg-[var(--bg-elevated)] [&_pre]:p-3.5
                [&_pre_code]:bg-transparent [&_pre_code]:p-0
                [&_hr]:my-5 [&_hr]:border-[var(--border-subtle)]
                [&_a]:underline [&_a]:underline-offset-2
                [&_.md-table-wrap]:my-3 [&_.md-table-wrap]:overflow-x-auto
                [&_table]:w-full [&_table]:border-collapse [&_th]:border [&_th]:border-[var(--border-subtle)] [&_th]:bg-[var(--bg-elevated)] [&_th]:px-3 [&_th]:py-1.5 [&_th]:text-xs [&_th]:font-semibold
                [&_td]:border [&_td]:border-[var(--border-subtle)] [&_td]:px-3 [&_td]:py-1.5 [&_td]:text-xs"
              dangerouslySetInnerHTML={{ __html: parsed.html }}
            />
          </SectionCard>
        </div>

        {showToc && (
          <div className="lg:col-span-2">
            <SectionCard title="Outline (TOC)">
              {parsed.toc.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">Add # headings to populate the outline.</p>
              ) : (
                <nav className="space-y-1.5">
                  {parsed.toc.map((item) => (
                    <a
                      key={item.id}
                      href={`#${item.id}`}
                      onClick={(e) => {
                        e.preventDefault();
                        const target = document.getElementById(item.id);
                        target?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                      }}
                      className="block truncate text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      style={{ paddingLeft: `${(item.level - 1) * 10}px` }}
                    >
                      {item.text}
                    </a>
                  ))}
                </nav>
              )}
            </SectionCard>
          </div>
        )}
      </div>
    </ToolShell>
  );
}
