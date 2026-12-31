import { PDFDocument, PDFName, PDFString, StandardFonts, degrees, rgb } from 'pdf-lib';
import { pdfjsLib } from '../../../core';

export interface RenderedPageInfo {
  pageNumber: number; // 1-indexed
  widthPt: number;
  heightPt: number;
  rotation: number;
  text: string;
  dataUrl: string;
  widthPx: number;
  heightPx: number;
}

/**
 * Safely opens a pdfjs-dist v5 document, renders requested pages to data URLs (or canvases),
 * and ALWAYS cleans up every page and destroys the document in `finally`.
 */
export async function withPdfJsDocument<T>(
  bytes: Uint8Array,
  password: string | undefined,
  fn: (pdf: pdfjsLib.PDFDocumentProxy) => Promise<T>
): Promise<T> {
  const copy = new Uint8Array(bytes); // pdfjs transfers/detaches buffers on some builds
  const loadingTask = pdfjsLib.getDocument({
    data: copy,
    password: password || undefined,
  });
  let pdf: pdfjsLib.PDFDocumentProxy | null = null;
  try {
    pdf = await loadingTask.promise;
    return await fn(pdf);
  } finally {
    if (pdf) {
      try {
        await pdf.destroy();
      } catch {
        /* ignore destroy errors */
      }
    }
    try {
      await loadingTask.destroy();
    } catch {
      /* ignore loadingTask destroy errors */
    }
  }
}

export async function renderPdfPageToCanvas(
  pdf: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  scale: number
): Promise<{ canvas: HTMLCanvasElement; widthPt: number; heightPt: number; rotation: number }> {
  const page = await pdf.getPage(pageNumber);
  try {
    const baseVp = page.getViewport({ scale: 1 });
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vp.width));
    canvas.height = Math.max(1, Math.round(vp.height));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
    return {
      canvas,
      widthPt: Math.round(baseVp.width * 10) / 10,
      heightPt: Math.round(baseVp.height * 10) / 10,
      rotation: page.rotate ?? 0,
    };
  } finally {
    try {
      page.cleanup();
    } catch {
      /* ignore */
    }
  }
}

export async function renderPdfThumbnails(
  bytes: Uint8Array,
  maxWidth = 220,
  password?: string
): Promise<{ numPages: number; thumbs: { dataUrl: string; widthPt: number; heightPt: number; rotation: number }[] }> {
  return await withPdfJsDocument(bytes, password, async (pdf) => {
    const thumbs: { dataUrl: string; widthPt: number; heightPt: number; rotation: number }[] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      try {
        const baseVp = page.getViewport({ scale: 1 });
        const scale = Math.min(1.5, maxWidth / Math.max(1, baseVp.width));
        const vp = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp, canvas }).promise;
        thumbs.push({
          dataUrl: canvas.toDataURL('image/jpeg', 0.8),
          widthPt: Math.round(baseVp.width * 10) / 10,
          heightPt: Math.round(baseVp.height * 10) / 10,
          rotation: page.rotate ?? 0,
        });
      } finally {
        try {
          page.cleanup();
        } catch {
          /* ignore */
        }
      }
    }
    return { numPages: pdf.numPages, thumbs };
  });
}

export function pdfBytesToBlob(bytes: Uint8Array): Blob {
  return new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

/**
 * Parses human page range syntax like "1-3, 5, 7-9" into ordered arrays of 1-indexed page numbers.
 * Each comma-separated segment produces one split group.
 */
export function parseSplitRanges(input: string, maxPages: number): { groups: number[][]; error?: string } {
  const trimmed = input.trim();
  if (!trimmed) return { groups: [], error: 'Enter a range such as 1-2, 3-4, 5' };
  const parts = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  const groups: number[][] = [];

  for (const part of parts) {
    const range = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      if (a < 1 || b < 1 || a > maxPages || b > maxPages) {
        return { groups: [], error: `Range "${part}" exceeds page count (1–${maxPages}).` };
      }
      const step = a <= b ? 1 : -1;
      const g: number[] = [];
      for (let p = a; step > 0 ? p <= b : p >= b; p += step) g.push(p);
      groups.push(g);
    } else if (/^\d+$/.test(part)) {
      const p = Number(part);
      if (p < 1 || p > maxPages) {
        return { groups: [], error: `Page ${p} is out of bounds (1–${maxPages}).` };
      }
      groups.push([p]);
    } else {
      return { groups: [], error: `Invalid range token "${part}". Use numbers and hyphens.` };
    }
  }
  return { groups };
}

/**
 * Builds a clean, realistic multi-page monochrome PDF strictly in browser RAM via pdf-lib.
 */
export async function generateDemoMultiPagePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Quarterly Studio Operations Brief');
  doc.setAuthor('Wobblekit Local Studio');
  doc.setSubject('Multi-page Demo PDF for Merge & Split');
  doc.setKeywords(['demo', 'pdf', 'operations', 'local']);
  doc.setCreator('pdf-lib (client-side)');

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const pagesContent = [
    {
      kicker: 'SECTION 01 / OVERVIEW',
      title: 'Quarterly Operations Brief',
      body: [
        'This synthetic 5-page document is generated entirely inside your browser RAM.',
        'Use it to test page reordering, 90-degree rotation, duplication, deletion,',
        'and range splitting without uploading sensitive files to any server.',
        '',
        'Highlights:',
        '• Zero cloud round-trips — all rendering uses pdfjs-dist locally.',
        '• Crisp vector PDF assembly powered by pdf-lib.',
        '• Safe cleanup of canvas buffers and worker memory on exit.',
      ],
    },
    {
      kicker: 'SECTION 02 / ARCHITECTURE',
      title: 'Local Processing Pipeline',
      body: [
        '1. File Ingestion: Raw bytes stay in a Uint8Array inside the current tab.',
        '2. Preview Rendering: Each page renders to an isolated canvas thumbnail.',
        '3. Graph Mutation: Pages can be copied across PDFs in any sequence.',
        '4. Serialization: Clean PDF bytes download directly from memory.',
      ],
    },
    {
      kicker: 'SECTION 03 / METRICS',
      title: 'Performance Benchmarks',
      body: [
        'Document Size (typical 10-page invoice): 180 KB — 650 KB',
        'Merge Latency (local CPU): < 120 ms',
        'Split & ZIP Packaging: < 250 ms',
        'External Network Calls: 0 bytes',
      ],
    },
    {
      kicker: 'SECTION 04 / SECURITY',
      title: 'Privacy & Compliance Notes',
      body: [
        'Sensitive contracts, board decks, and bank statements should never',
        'leave trusted hardware. Client-side WebAssembly and pure TypeScript',
        'libraries guarantee zero telemetry and zero temporary cloud storage.',
      ],
    },
    {
      kicker: 'SECTION 05 / APPENDIX',
      title: 'Reference Checklist',
      body: [
        '[x] Verify page orientation before export.',
        '[x] Check split range boundaries (e.g. 1-2, 3, 4-5).',
        '[x] Confirm merged page count matches expectations.',
        '[x] Archive original document safely.',
      ],
    },
  ];

  for (let i = 0; i < pagesContent.length; i++) {
    const info = pagesContent[i];
    const page = doc.addPage([595.28, 841.89]); // A4
    const { width, height } = page.getSize();

    // Minimalist monochrome header bar
    page.drawRectangle({ x: 48, y: height - 108, width: width - 96, height: 1.5, color: rgb(0.06, 0.06, 0.06) });
    page.drawText(info.kicker, { x: 48, y: height - 80, size: 9, font: bold, color: rgb(0.35, 0.35, 0.35) });
    page.drawText(`0${i + 1} / 0${pagesContent.length}`, { x: width - 86, y: height - 80, size: 9, font, color: rgb(0.4, 0.4, 0.4) });

    page.drawText(info.title, { x: 48, y: height - 156, size: 24, font: bold, color: rgb(0.05, 0.05, 0.05) });

    let y = height - 210;
    for (const line of info.body) {
      page.drawText(line, { x: 48, y, size: 12, font, color: rgb(0.18, 0.18, 0.18) });
      y -= 24;
    }

    // Minimal geometric visual block so thumbnails look distinct
    page.drawRectangle({
      x: 48,
      y: 130,
      width: width - 96,
      height: 150,
      borderColor: rgb(0.1, 0.1, 0.1),
      borderWidth: 1,
      color: rgb(0.96, 0.96, 0.96),
    });
    const barCount = 5;
    for (let b = 0; b < barCount; b++) {
      const h = 30 + ((i * 19 + b * 29) % 85);
      page.drawRectangle({
        x: 92 + b * 86,
        y: 158,
        width: 46,
        height: h,
        color: b === i ? rgb(0.06, 0.06, 0.06) : rgb(0.75, 0.75, 0.75),
      });
    }

    page.drawText('Wobblekit PDF Suite — Generated locally via pdf-lib', {
      x: 48,
      y: 52,
      size: 9,
      font,
      color: rgb(0.45, 0.45, 0.45),
    });
  }

  return await doc.save();
}

/**
 * Generates an image-heavy demo PDF (3 pages with high-res embedded PNG textures) so
 * Compress & Optimize demonstrates dramatic, genuine byte-size savings!
 */
export async function generateDemoHeavyPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('High-Res Monochrome Print Brochure');
  doc.setAuthor('Wobblekit Design Archive');
  doc.setSubject('Image-heavy brochure for compression testing');
  doc.setCreator('Demo Generator');
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  for (let p = 0; p < 3; p++) {
    const c = document.createElement('canvas');
    c.width = 1200;
    c.height = 800;
    const ctx = c.getContext('2d')!;
    // Uncompressed high-detail photographic grain + gradients (large PNG!)
    const grad = ctx.createLinearGradient(0, 0, 1200, 800);
    grad.addColorStop(0, p === 0 ? '#111111' : p === 1 ? '#262626' : '#0a0a0a');
    grad.addColorStop(1, p === 0 ? '#d4d4d4' : p === 1 ? '#a3a3a3' : '#e5e5e5');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 1200, 800);

    // Subtle film noise so PNG deflate stays legitimately large (~1 MB+ per page)
    const imgData = ctx.getImageData(0, 0, 1200, 800);
    const d = imgData.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = ((Math.sin((i + p * 77) * 12.9898) * 43758.5453) % 1) * 18;
      d[i] = Math.max(0, Math.min(255, d[i] + n));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
    }
    ctx.putImageData(imgData, 0, 0);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 64px sans-serif';
    ctx.fillText(`PLATE 0${p + 1}`, 70, 150);
    ctx.font = '28px sans-serif';
    ctx.fillText('High-resolution raster sample for offline PDF compression', 70, 210);

    const pngBlob = await new Promise<Blob>((resolve, reject) =>
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encode failed'))), 'image/png')
    );
    const embedded = await doc.embedPng(new Uint8Array(await pngBlob.arrayBuffer()));

    const page = doc.addPage([595.28, 841.89]);
    page.drawText(`ARCHIVE BROCHURE — PAGE ${p + 1}`, { x: 48, y: 785, size: 12, font: bold, color: rgb(0.08, 0.08, 0.08) });
    page.drawImage(embedded, { x: 48, y: 400, width: 499, height: 333 });
    page.drawRectangle({ x: 48, y: 80, width: 499, height: 280, borderColor: rgb(0.15, 0.15, 0.15), borderWidth: 1 });
    page.drawText('Rasterized image plates compress heavily with JPEG & DPI scaling.', {
      x: 68,
      y: 310,
      size: 13,
      font: bold,
      color: rgb(0.1, 0.1, 0.1),
    });
  }

  return await doc.save();
}

/**
 * Generates a realistic 2-page contract PDF with metadata and real clickable URI link annotations
 * (great for Watermark/Sign AND Inspector/Extractor).
 */
export async function generateDemoContractPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Mutual Non-Disclosure Agreement (Draft)');
  doc.setAuthor('Legal Ops — Wobblekit');
  doc.setSubject('Confidentiality & Local Processing Terms');
  doc.setKeywords(['NDA', 'contract', 'privacy', 'local-first']);
  doc.setCreator('Wobblekit Demo Contract Generator');
  doc.setProducer('pdf-lib v1.17');

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const p1 = doc.addPage([595.28, 841.89]);
  p1.drawText('MUTUAL NON-DISCLOSURE AGREEMENT', { x: 56, y: 760, size: 18, font: bold, color: rgb(0.04, 0.04, 0.04) });
  p1.drawRectangle({ x: 56, y: 744, width: 483, height: 1.5, color: rgb(0.08, 0.08, 0.08) });

  const clauses = [
    '1. Purpose: The parties wish to evaluate a potential local-first software engagement.',
    '2. Confidential Information: Includes source code, financial statements, customer lists,',
    '   and product roadmaps shared orally or in written electronic form.',
    '3. Security Obligation: Neither party shall upload Confidential Information to',
    '   unauthorized third-party cloud processing endpoints without written consent.',
    '4. Term: This Agreement remains effective for three (3) years from the signing date.',
    '5. Reference Documentation:',
    '   Privacy Policy: https://example.com/privacy',
    '   Security Audit: https://example.org/security-report',
  ];

  let y = 700;
  for (const line of clauses) {
    p1.drawText(line, { x: 56, y, size: 11, font, color: rgb(0.15, 0.15, 0.15) });
    y -= 24;
  }

  // Add real clickable PDF Link annotations
  const addUriLink = (page: typeof p1, rect: [number, number, number, number], url: string) => {
    const linkAnnot = doc.context.register(
      doc.context.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: rect,
        Border: [0, 0, 0],
        A: {
          Type: 'Action',
          S: 'URI',
          URI: PDFString.of(url),
        },
      })
    );
    const existing = page.node.lookup(PDFName.of('Annots'));
    if (existing && 'push' in existing) {
      (existing as { push: (v: unknown) => void }).push(linkAnnot);
    } else {
      page.node.set(PDFName.of('Annots'), doc.context.obj([linkAnnot]));
    }
  };
  addUriLink(p1, [145, 526, 315, 542], 'https://example.com/privacy');
  addUriLink(p1, [145, 502, 345, 518], 'https://example.org/security-report');

  const p2 = doc.addPage([595.28, 841.89]);
  p2.drawText('EXECUTION & SIGNATURES', { x: 56, y: 760, size: 16, font: bold, color: rgb(0.04, 0.04, 0.04) });
  p2.drawRectangle({ x: 56, y: 744, width: 483, height: 1, color: rgb(0.1, 0.1, 0.1) });
  p2.drawText('By signing below, each party agrees to be bound by the terms stated on Page 1.', {
    x: 56,
    y: 700,
    size: 11,
    font,
    color: rgb(0.15, 0.15, 0.15),
  });
  p2.drawText('Portal Reference: https://example.net/terms', { x: 56, y: 650, size: 11, font, color: rgb(0.15, 0.15, 0.15) });
  addUriLink(p2, [152, 646, 330, 662], 'https://example.net/terms');

  // Signature lines
  p2.drawRectangle({ x: 56, y: 420, width: 200, height: 1, color: rgb(0.1, 0.1, 0.1) });
  p2.drawText('Authorized Signatory — Party A', { x: 56, y: 400, size: 10, font: bold, color: rgb(0.2, 0.2, 0.2) });
  p2.drawText('Date: ______________________', { x: 56, y: 378, size: 10, font, color: rgb(0.35, 0.35, 0.35) });

  p2.drawRectangle({ x: 320, y: 420, width: 200, height: 1, color: rgb(0.1, 0.1, 0.1) });
  p2.drawText('Authorized Signatory — Party B', { x: 320, y: 400, size: 10, font: bold, color: rgb(0.2, 0.2, 0.2) });
  p2.drawText('Date: ______________________', { x: 320, y: 378, size: 10, font, color: rgb(0.35, 0.35, 0.35) });

  // Slightly rotated secondary page note
  p2.drawText('COUNTERPART COPY', {
    x: 430,
    y: 760,
    size: 8,
    font: bold,
    color: rgb(0.45, 0.45, 0.45),
    rotate: degrees(0),
  });

  return await doc.save();
}
