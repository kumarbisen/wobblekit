export interface OcrWordBox {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

export interface OcrLineBox {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  words: OcrWordBox[];
}

export interface OcrRunResult {
  text: string;
  confidence: number;
  lines: OcrLineBox[];
  words: OcrWordBox[];
  usedEngine: 'tesseract' | 'offline-fallback';
  warning?: string;
}

export interface RunOcrOptions {
  lang?: string;
  onProgress?: (progress: number, status: string) => void;
  signal?: AbortSignal;
  wantBoxes?: boolean;
}

/**
 * Lazy-loads tesseract.js, runs OCR in a browser worker, and terminates the worker
 * cleanly in a finally block. Returns a graceful offline error when language data
 * cannot be fetched in an air-gapped environment.
 */
export async function runTesseractOcr(
  image: HTMLCanvasElement | Blob | string,
  opts: RunOcrOptions = {}
): Promise<OcrRunResult> {
  const lang = opts.lang ?? 'eng';
  let worker: import('tesseract.js').Worker | null = null;
  let lastPct = 0;

  try {
    opts.onProgress?.(4, `Loading Tesseract.js runtime (${lang})…`);
    const tesseractMod = await import('tesseract.js');
    const createWorker =
      tesseractMod.createWorker ??
      (tesseractMod.default as unknown as { createWorker?: typeof tesseractMod.createWorker })?.createWorker;

    if (!createWorker) {
      throw new Error('Tesseract.js createWorker export unavailable');
    }

    worker = await createWorker(lang, undefined, {
      logger: (m) => {
        const rawPct = typeof m.progress === 'number' ? Math.round(m.progress * 100) : lastPct;
        lastPct = Math.max(lastPct, Math.min(99, rawPct));
        opts.onProgress?.(lastPct, m.status || 'Processing…');
      },
      errorHandler: () => {
        /* handled by outer catch */
      },
    });

    if (opts.signal?.aborted) {
      throw new DOMException('OCR cancelled', 'AbortError');
    }

    opts.onProgress?.(Math.max(lastPct, 25), 'Recognizing text locally…');
    const { data } = await worker.recognize(
      image,
      undefined,
      opts.wantBoxes ? { text: true, blocks: true } : { text: true }
    );

    const lines: OcrLineBox[] = [];
    const words: OcrWordBox[] = [];

    if (opts.wantBoxes && data.blocks) {
      for (const block of data.blocks) {
        for (const para of block.paragraphs) {
          for (const line of para.lines) {
            const lineWords: OcrWordBox[] = line.words.map((w) => ({
              text: w.text,
              confidence: w.confidence,
              bbox: { x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 },
            }));
            lines.push({
              text: line.text.trim(),
              confidence: line.confidence,
              bbox: { x0: line.bbox.x0, y0: line.bbox.y0, x1: line.bbox.x1, y1: line.bbox.y1 },
              words: lineWords,
            });
            for (const lw of lineWords) words.push(lw);
          }
        }
      }
    }

    opts.onProgress?.(100, 'OCR complete');
    return {
      text: data.text ?? '',
      confidence: Math.round((data.confidence ?? 0) * 10) / 10,
      lines,
      words,
      usedEngine: 'tesseract',
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    const msg = err instanceof Error ? err.message : 'Unable to load OCR engine or language data';
    return {
      text: '',
      confidence: 0,
      lines: [],
      words: [],
      usedEngine: 'offline-fallback',
      warning: `Offline / language data unavailable for "${lang}" (${msg}). You can continue offline by editing text manually, drawing redaction boxes, or loading a demo sample.`,
    };
  } finally {
    if (worker) {
      try {
        await worker.terminate();
      } catch {
        /* ignore worker termination errors */
      }
    }
  }
}
