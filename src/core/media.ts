import JSZip from 'jszip';
import { PDFDocument, PageSizes } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import jsQR from 'jsqr';
import * as XLSX from 'xlsx';

// CDN-free Vite worker configuration for pdfjs-dist
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadText(text: string, filename: string, mime = 'text/plain;charset=utf-8'): void {
  downloadBlob(new Blob([text], { type: mime }), filename);
}

export function encodeWav(input: AudioBuffer | Float32Array, sampleRate = 44100): Blob {
  const isBuffer = typeof AudioBuffer !== 'undefined' && input instanceof AudioBuffer;
  const numChannels = isBuffer ? input.numberOfChannels : 1;
  const rate = isBuffer ? input.sampleRate : sampleRate;
  const length = input.length;

  const channels: Float32Array[] = [];
  if (isBuffer) {
    for (let c = 0; c < numChannels; c++) {
      channels.push(input.getChannelData(c));
    }
  } else {
    channels.push(input as Float32Array);
  }

  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = length * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i] ?? 0));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export interface VideoCaptureOptions {
  fps?: number;
  videoBitsPerSecond?: number;
  audioStream?: MediaStream | null;
  onFrame?: (elapsedMs: number, progress: number) => void;
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
}

export interface VideoCaptureResult {
  blob: Blob;
  mimeType: string;
  extension: 'mp4' | 'webm';
  webcodecsAvailable: boolean;
}

export function pickSupportedVideoMime(): { mimeType: string; extension: 'mp4' | 'webm' } {
  const candidates: { mimeType: string; extension: 'mp4' | 'webm' }[] = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', extension: 'mp4' },
    { mimeType: 'video/mp4;codecs=avc1.42E01E', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9,opus', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp9', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8,opus', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
  ];

  if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
    }
  }
  return { mimeType: 'video/webm', extension: 'webm' };
}

export async function captureCanvasStreamToVideo(
  canvas: HTMLCanvasElement,
  durationMs: number,
  opts: VideoCaptureOptions = {}
): Promise<VideoCaptureResult> {
  const fps = opts.fps ?? 30;
  const { mimeType, extension } = pickSupportedVideoMime();
  const webcodecsAvailable = typeof window !== 'undefined' && 'VideoEncoder' in window;

  if (typeof MediaRecorder === 'undefined') {
    throw new Error('MediaRecorder API is not supported in this browser.');
  }

  const stream = canvas.captureStream(fps);
  if (opts.audioStream) {
    for (const track of opts.audioStream.getAudioTracks()) {
      stream.addTrack(track);
    }
  }

  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: opts.videoBitsPerSecond ?? 3_500_000,
  });

  return await new Promise<VideoCaptureResult>((resolve, reject) => {
    let rafId = 0;
    let settled = false;
    const start = performance.now();

    const finish = () => {
      if (settled) return;
      settled = true;
      cancelAnimationFrame(rafId);
      stream.getVideoTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: mimeType });
      opts.onProgress?.(100);
      resolve({ blob, mimeType, extension, webcodecsAvailable });
    };

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.onerror = (ev) => {
      if (settled) return;
      settled = true;
      cancelAnimationFrame(rafId);
      stream.getVideoTracks().forEach((t) => t.stop());
      reject(new Error(`Recording failed: ${(ev as ErrorEvent).message || 'unknown error'}`));
    };
    recorder.onstop = finish;

    const onAbort = () => {
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        /* ignore */
      }
      cancelAnimationFrame(rafId);
      if (!settled) {
        settled = true;
        reject(new DOMException('Recording cancelled', 'AbortError'));
      }
    };
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    recorder.start(250);

    const tick = (now: number) => {
      const elapsed = now - start;
      const pct = Math.min(100, (elapsed / Math.max(1, durationMs)) * 100);
      opts.onFrame?.(elapsed, pct);
      opts.onProgress?.(pct);

      if (elapsed >= durationMs) {
        if (recorder.state !== 'inactive') recorder.stop();
        return;
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
  });
}

export async function createZip(
  files: { name: string; content: Blob | Uint8Array | ArrayBuffer | string }[]
): Promise<Blob> {
  const zip = new JSZip();
  for (const file of files) {
    zip.file(file.name, file.content);
  }
  return await zip.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } });
}

export function exportCsv(rows: Record<string, unknown>[] | unknown[][], filename = 'export.csv'): string {
  const escape = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };

  let csv = '';
  if (rows.length > 0 && Array.isArray(rows[0])) {
    csv = (rows as unknown[][]).map((r) => r.map(escape).join(',')).join('\r\n');
  } else {
    const objRows = rows as Record<string, unknown>[];
    const headers = Array.from(new Set(objRows.flatMap((r) => Object.keys(r))));
    csv = [headers.map(escape).join(','), ...objRows.map((r) => headers.map((h) => escape(r[h])).join(','))].join('\r\n');
  }

  downloadBlob(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }), filename);
  return csv;
}

export function exportXlsx(
  sheets: { name: string; rows: Record<string, unknown>[] }[],
  filename = 'export.xlsx'
): Blob {
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const ws = XLSX.utils.json_to_sheet(sheet.rows);
    XLSX.utils.book_append_sheet(wb, ws, sheet.name.slice(0, 31) || 'Sheet');
  }
  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const blob = new Blob([out], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  downloadBlob(blob, filename);
  return blob;
}

export interface ParsedTabularData {
  headers: string[];
  rows: Record<string, string>[];
  sheetNames: string[];
  activeSheet: string;
}

export async function parseTabularFile(file: File): Promise<ParsedTabularData> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'csv' || ext === 'tsv' || ext === 'txt') {
    const text = await file.text();
    const wb = XLSX.read(text, { type: 'string' });
    const name = wb.SheetNames[0] ?? 'Sheet1';
    const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[name], { defval: '' });
    const rows = raw.map((r) =>
      Object.fromEntries(Object.entries(r).map(([k, v]) => [String(k), String(v ?? '')]))
    );
    const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
    return { headers, rows, sheetNames: wb.SheetNames, activeSheet: name };
  }

  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const name = wb.SheetNames[0] ?? 'Sheet1';
  const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[name], { defval: '' });
  const rows = raw.map((r) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [String(k), String(v ?? '')]))
  );
  const headers = rows.length > 0 ? Object.keys(rows[0]) : [];
  return { headers, rows, sheetNames: wb.SheetNames, activeSheet: name };
}

export async function canvasToBlob(
  canvas: HTMLCanvasElement,
  mime = 'image/png',
  quality = 0.92
): Promise<Blob> {
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Failed to encode canvas to Blob'));
      },
      mime,
      quality
    );
  });
}

export async function fileToImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('Could not decode image file'));
      img.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function fileToImageData(file: Blob, maxDim = 2048): Promise<{ imageData: ImageData; canvas: HTMLCanvasElement; width: number; height: number }> {
  const img = await fileToImage(file);
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(img, 0, 0, width, height);
  return { imageData: ctx.getImageData(0, 0, width, height), canvas, width, height };
}

export async function compressImageToTargetKB(
  canvas: HTMLCanvasElement,
  targetKB: number,
  mime: 'image/jpeg' | 'image/webp' = 'image/jpeg'
): Promise<{ blob: Blob; quality: number; width: number; height: number; achievedKB: number }> {
  const targetBytes = Math.max(4, targetKB) * 1024;
  let workCanvas = canvas;
  let scale = 1;

  for (let pass = 0; pass < 4; pass++) {
    let low = 0.08;
    let high = 0.96;
    let bestBlob = await canvasToBlob(workCanvas, mime, 0.5);
    let bestQuality = 0.5;

    for (let i = 0; i < 8; i++) {
      const mid = (low + high) / 2;
      const blob = await canvasToBlob(workCanvas, mime, mid);
      if (blob.size <= targetBytes) {
        bestBlob = blob;
        bestQuality = mid;
        low = mid;
      } else {
        high = mid;
      }
    }

    if (bestBlob.size <= targetBytes || pass === 3) {
      return {
        blob: bestBlob,
        quality: Math.round(bestQuality * 100) / 100,
        width: workCanvas.width,
        height: workCanvas.height,
        achievedKB: Math.round((bestBlob.size / 1024) * 10) / 10,
      };
    }

    scale *= 0.8;
    const resized = document.createElement('canvas');
    resized.width = Math.max(64, Math.round(canvas.width * scale));
    resized.height = Math.max(64, Math.round(canvas.height * scale));
    const ctx = resized.getContext('2d')!;
    ctx.drawImage(canvas, 0, 0, resized.width, resized.height);
    workCanvas = resized;
  }

  const fallback = await canvasToBlob(workCanvas, mime, 0.1);
  return {
    blob: fallback,
    quality: 0.1,
    width: workCanvas.width,
    height: workCanvas.height,
    achievedKB: Math.round((fallback.size / 1024) * 10) / 10,
  };
}

export async function buildPdfFromImages(
  images: (HTMLCanvasElement | Blob | string)[],
  opts: { pageSize?: 'A4' | 'Letter' | 'fit'; margin?: number; title?: string } = {}
): Promise<Blob> {
  const doc = await PDFDocument.create();
  if (opts.title) doc.setTitle(opts.title);
  const margin = opts.margin ?? 20;

  for (const imgInput of images) {
    let bytes: Uint8Array;
    let isPng = true;

    if (imgInput instanceof HTMLCanvasElement) {
      const blob = await canvasToBlob(imgInput, 'image/jpeg', 0.9);
      bytes = new Uint8Array(await blob.arrayBuffer());
      isPng = false;
    } else if (imgInput instanceof Blob) {
      bytes = new Uint8Array(await imgInput.arrayBuffer());
      isPng = imgInput.type.includes('png');
    } else {
      const res = await fetch(imgInput);
      const blob = await res.blob();
      bytes = new Uint8Array(await blob.arrayBuffer());
      isPng = blob.type.includes('png') || imgInput.startsWith('data:image/png');
    }

    const embedded = isPng ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    const { width: iw, height: ih } = embedded.scale(1);

    if (opts.pageSize === 'fit') {
      const page = doc.addPage([iw + margin * 2, ih + margin * 2]);
      page.drawImage(embedded, { x: margin, y: margin, width: iw, height: ih });
    } else {
      const [pw, ph] = opts.pageSize === 'Letter' ? PageSizes.Letter : PageSizes.A4;
      const page = doc.addPage([pw, ph]);
      const availW = pw - margin * 2;
      const availH = ph - margin * 2;
      const ratio = Math.min(availW / iw, availH / ih);
      const drawW = iw * ratio;
      const drawH = ih * ratio;
      page.drawImage(embedded, {
        x: (pw - drawW) / 2,
        y: (ph - drawH) / 2,
        width: drawW,
        height: drawH,
      });
    }
  }

  const pdfBytes = await doc.save();
  return new Blob([pdfBytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' });
}

export interface PdfPageResult {
  pageNumber: number;
  width: number;
  height: number;
  text: string;
  canvas?: HTMLCanvasElement;
}

export async function readPdfPages(
  file: Blob | ArrayBuffer,
  options: { password?: string; renderScale?: number; maxPages?: number; renderCanvas?: boolean } = {}
): Promise<{ numPages: number; pages: PdfPageResult[] }> {
  const data = file instanceof ArrayBuffer ? new Uint8Array(file) : new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({
    data,
    password: options.password,
  });
  let pdf: Awaited<typeof loadingTask.promise> | null = null;

  try {
    pdf = await loadingTask.promise;
    const limit = Math.min(pdf.numPages, options.maxPages ?? pdf.numPages);
    const scale = options.renderScale ?? 1.5;
    const renderCanvas = options.renderCanvas ?? true;
    const pages: PdfPageResult[] = [];

    for (let i = 1; i <= limit; i++) {
      const page = await pdf.getPage(i);
      try {
        const viewport = page.getViewport({ scale });
        const textContent = await page.getTextContent();
        const text = textContent.items
          .map((item) => ('str' in item ? item.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();

        let canvas: HTMLCanvasElement | undefined;
        if (renderCanvas) {
          canvas = document.createElement('canvas');
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          const ctx = canvas.getContext('2d')!;
          await page.render({ canvasContext: ctx, viewport, canvas }).promise;
        }

        pages.push({
          pageNumber: i,
          width: Math.round(viewport.width),
          height: Math.round(viewport.height),
          text,
          canvas,
        });
      } finally {
        page.cleanup();
      }
    }

    return { numPages: pdf.numPages, pages };
  } finally {
    if (pdf) {
      await pdf.destroy().catch(() => undefined);
    } else {
      await loadingTask.destroy().catch(() => undefined);
    }
  }
}

export interface QrDecodeResult {
  data: string;
  location: {
    topLeftCorner: { x: number; y: number };
    topRightCorner: { x: number; y: number };
    bottomRightCorner: { x: number; y: number };
    bottomLeftCorner: { x: number; y: number };
  };
}

export function decodeQrFromImageData(imageData: ImageData): QrDecodeResult | null {
  const code = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'attemptBoth',
  });
  if (!code) return null;
  return {
    data: code.data,
    location: code.location,
  };
}

export { JSZip, PDFDocument, pdfjsLib, XLSX };
