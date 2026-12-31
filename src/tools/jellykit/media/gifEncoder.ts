/**
 * Pure TypeScript GIF89a animated encoder with:
 * - Median-cut 256-color palette quantization (or uniform 6-7-6 RGB fallback)
 * - Optional Floyd-Steinberg error-diffusion dithering
 * - Exact spec-compliant LZW variable-code-size compression (minCodeSize >= 2)
 * - Netscape 2.0 infinite/single loop extension
 * - Optional per-frame local color tables or shared global color table
 *
 * 100% client-side, zero dependencies, zero network access.
 */

export type PaletteMode = 'median-cut' | 'uniform';

export interface GifFrameInput {
  imageData: ImageData;
  delayMs: number;
}

export interface GifEncodeOptions {
  width: number;
  height: number;
  maxColors?: number; // 2..256 (rounded to power of two)
  paletteMode?: PaletteMode;
  dithering?: boolean;
  loop?: boolean; // true = infinite loop, false = play once
  localPalettes?: boolean; // per-frame palette for sharp scene changes
  onProgress?: (progress: number, message: string) => void;
  signal?: AbortSignal;
}

export interface GifEncodeResult {
  blob: Blob;
  bytes: Uint8Array;
  byteSize: number;
  frameCount: number;
  width: number;
  height: number;
  paletteSize: number;
}

type RgbColor = [number, number, number];

class ByteWriter {
  private chunks: Uint8Array[] = [];
  private buffer: Uint8Array;
  private offset = 0;

  constructor(initialSize = 16384) {
    this.buffer = new Uint8Array(initialSize);
  }

  private ensure(needed: number): void {
    if (this.offset + needed <= this.buffer.length) return;
    if (this.offset > 0) {
      this.chunks.push(this.buffer.subarray(0, this.offset));
    }
    this.buffer = new Uint8Array(Math.max(16384, needed * 2));
    this.offset = 0;
  }

  writeByte(b: number): void {
    this.ensure(1);
    this.buffer[this.offset++] = b & 0xff;
  }

  writeBytes(arr: Uint8Array | number[]): void {
    const len = arr.length;
    this.ensure(len);
    for (let i = 0; i < len; i++) {
      this.buffer[this.offset + i] = arr[i] & 0xff;
    }
    this.offset += len;
  }

  writeAscii(str: string): void {
    this.ensure(str.length);
    for (let i = 0; i < str.length; i++) {
      this.buffer[this.offset + i] = str.charCodeAt(i) & 0x7f;
    }
    this.offset += str.length;
  }

  writeUint16LE(v: number): void {
    this.ensure(2);
    this.buffer[this.offset++] = v & 0xff;
    this.buffer[this.offset++] = (v >> 8) & 0xff;
  }

  toUint8Array(): Uint8Array {
    let total = this.offset;
    for (const c of this.chunks) total += c.length;
    const out = new Uint8Array(total);
    let pos = 0;
    for (const c of this.chunks) {
      out.set(c, pos);
      pos += c.length;
    }
    if (this.offset > 0) {
      out.set(this.buffer.subarray(0, this.offset), pos);
    }
    return out;
  }
}

function nextPowerOfTwoBits(maxColors: number): { paletteBits: number; paletteSize: number } {
  const clamped = Math.max(2, Math.min(256, Math.round(maxColors)));
  let bits = 1;
  while ((1 << bits) < clamped && bits < 8) {
    bits++;
  }
  return { paletteBits: bits, paletteSize: 1 << bits };
}

/**
 * Uniform 256-color (or reduced) RGB palette:
 * Uses 6x7x6 cube (252 colors) + 4 grayscale anchors for 256,
 * or 4x4x4 / 3x3x3 cubes padded with grayscale for smaller targets.
 */
function buildUniformPalette(paletteSize: number): RgbColor[] {
  const palette: RgbColor[] = [];
  if (paletteSize >= 256) {
    for (let r = 0; r < 6; r++) {
      for (let g = 0; g < 7; g++) {
        for (let b = 0; b < 6; b++) {
          palette.push([
            Math.round((r * 255) / 5),
            Math.round((g * 255) / 6),
            Math.round((b * 255) / 5),
          ]);
        }
      }
    }
    // Add 4 intermediate grayscale steps for crisp monochrome/UI gradients
    const grays = [42, 85, 170, 212];
    for (const v of grays) {
      if (palette.length < paletteSize) palette.push([v, v, v]);
    }
  } else {
    const levels = paletteSize >= 128 ? 5 : paletteSize >= 64 ? 4 : paletteSize >= 32 ? 3 : 2;
    const rL = levels;
    const gL = levels;
    const bL = Math.max(2, Math.min(levels, Math.floor(paletteSize / (rL * gL)) || 2));
    for (let r = 0; r < rL && palette.length < paletteSize; r++) {
      for (let g = 0; g < gL && palette.length < paletteSize; g++) {
        for (let b = 0; b < bL && palette.length < paletteSize; b++) {
          palette.push([
            Math.round((r * 255) / Math.max(1, rL - 1)),
            Math.round((g * 255) / Math.max(1, gL - 1)),
            Math.round((b * 255) / Math.max(1, bL - 1)),
          ]);
        }
      }
    }
  }
  while (palette.length < paletteSize) {
    const t = Math.round((palette.length / Math.max(1, paletteSize - 1)) * 255);
    palette.push([t, t, t]);
  }
  return palette;
}

interface ColorBox {
  colors: Uint8Array[]; // sampled [r,g,b]
  rMin: number;
  rMax: number;
  gMin: number;
  gMax: number;
  bMin: number;
  bMax: number;
  longestChannel: 0 | 1 | 2;
  range: number;
}

function makeColorBox(colors: Uint8Array[]): ColorBox {
  let rMin = 255;
  let rMax = 0;
  let gMin = 255;
  let gMax = 0;
  let bMin = 255;
  let bMax = 0;

  for (let i = 0; i < colors.length; i++) {
    const c = colors[i];
    if (c[0] < rMin) rMin = c[0];
    if (c[0] > rMax) rMax = c[0];
    if (c[1] < gMin) gMin = c[1];
    if (c[1] > gMax) gMax = c[1];
    if (c[2] < bMin) bMin = c[2];
    if (c[2] > bMax) bMax = c[2];
  }

  const rRange = rMax - rMin;
  const gRange = gMax - gMin;
  const bRange = bMax - bMin;

  // Weight luminance-sensitive channels slightly so gradients look natural
  const wr = rRange * 1.0;
  const wg = gRange * 1.15;
  const wb = bRange * 0.85;

  let longestChannel: 0 | 1 | 2 = 1;
  let range = gRange;
  if (wr >= wg && wr >= wb) {
    longestChannel = 0;
    range = rRange;
  } else if (wb >= wg && wb >= wr) {
    longestChannel = 2;
    range = bRange;
  }

  return { colors, rMin, rMax, gMin, gMax, bMin, bMax, longestChannel, range };
}

function averageBox(box: ColorBox): RgbColor {
  const n = box.colors.length;
  if (n === 0) return [0, 0, 0];
  let r = 0;
  let g = 0;
  let b = 0;
  for (let i = 0; i < n; i++) {
    const c = box.colors[i];
    r += c[0];
    g += c[1];
    b += c[2];
  }
  return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
}

/**
 * Median-cut color quantization over sampled RGBA pixels.
 */
function buildMedianCutPalette(samples: Uint8Array[], targetSize: number): RgbColor[] {
  if (samples.length === 0) {
    return buildUniformPalette(targetSize);
  }

  // Deduplicate quantized samples (5-bit per channel bucket check would be lossy; exact RGB map keeps grays ultra-sharp)
  const seen = new Set<number>();
  const unique: Uint8Array[] = [];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const key = (s[0] << 16) | (s[1] << 8) | s[2];
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(s);
    }
  }

  if (unique.length <= targetSize) {
    const pal: RgbColor[] = unique.map((c) => [c[0], c[1], c[2]]);
    while (pal.length < targetSize) {
      pal.push(pal[pal.length - 1] ?? [0, 0, 0]);
    }
    return pal;
  }

  const boxes: ColorBox[] = [makeColorBox(samples)];

  while (boxes.length < targetSize) {
    // Choose box with largest range * sqrt(count) that has >= 2 colors
    let bestIdx = -1;
    let bestScore = 0;
    for (let i = 0; i < boxes.length; i++) {
      const box = boxes[i];
      if (box.colors.length < 2 || box.range === 0) continue;
      const score = box.range * Math.sqrt(box.colors.length);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx === -1) break;

    const target = boxes[bestIdx];
    const ch = target.longestChannel;
    target.colors.sort((a, b) => a[ch] - b[ch]);
    const mid = Math.floor(target.colors.length / 2);
    if (mid <= 0 || mid >= target.colors.length) break;

    const left = makeColorBox(target.colors.slice(0, mid));
    const right = makeColorBox(target.colors.slice(mid));
    boxes.splice(bestIdx, 1, left, right);
  }

  const palette: RgbColor[] = boxes.map(averageBox);
  while (palette.length < targetSize) {
    palette.push([0, 0, 0]);
  }
  return palette.slice(0, targetSize);
}

function samplePixelsFromFrames(frames: GifFrameInput[], maxSamples = 24000): Uint8Array[] {
  const totalPixels = frames.reduce((acc, f) => acc + f.imageData.width * f.imageData.height, 0);
  const stride = Math.max(1, Math.floor(totalPixels / maxSamples));
  const samples: Uint8Array[] = [];

  let globalIdx = 0;
  for (const frame of frames) {
    const data = frame.imageData.data;
    const pixelCount = frame.imageData.width * frame.imageData.height;
    for (let i = 0; i < pixelCount; i++) {
      if (globalIdx % stride === 0) {
        const p = i * 4;
        samples.push(new Uint8Array([data[p], data[p + 1], data[p + 2]]));
      }
      globalIdx++;
    }
  }
  return samples;
}

/**
 * Fast nearest-color lookup with 15-bit RGB (5-5-5) cache for dramatic speedups.
 */
function createColorMatcher(palette: RgbColor[]): (r: number, g: number, b: number) => number {
  const cache = new Int16Array(32768);
  cache.fill(-1);
  const len = palette.length;

  return (r: number, g: number, b: number): number => {
    const cr = r < 0 ? 0 : r > 255 ? 255 : r;
    const cg = g < 0 ? 0 : g > 255 ? 255 : g;
    const cb = b < 0 ? 0 : b > 255 ? 255 : b;
    const key = ((cr >> 3) << 10) | ((cg >> 3) << 5) | (cb >> 3);
    const cached = cache[key];
    if (cached !== -1) return cached;

    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < len; i++) {
      const p = palette[i];
      const dr = cr - p[0];
      const dg = cg - p[1];
      const db = cb - p[2];
      // Perceptually weighted squared RGB distance
      const dist = dr * dr * 0.299 + dg * dg * 0.587 + db * db * 0.114;
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
        if (dist === 0) break;
      }
    }
    cache[key] = bestIdx;
    return bestIdx;
  };
}

function quantizeFrameToIndices(
  imageData: ImageData,
  palette: RgbColor[],
  dithering: boolean
): Uint8Array {
  const w = imageData.width;
  const h = imageData.height;
  const src = imageData.data;
  const out = new Uint8Array(w * h);
  const match = createColorMatcher(palette);

  if (!dithering) {
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      out[i] = match(src[p], src[p + 1], src[p + 2]);
    }
    return out;
  }

  // Floyd-Steinberg error diffusion in float buffer
  const rgb = new Float32Array(w * h * 3);
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    const o = i * 3;
    rgb[o] = src[p];
    rgb[o + 1] = src[p + 1];
    rgb[o + 2] = src[p + 2];
  }

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      const o = idx * 3;
      const oldR = rgb[o];
      const oldG = rgb[o + 1];
      const oldB = rgb[o + 2];
      const palIdx = match(oldR, oldG, oldB);
      out[idx] = palIdx;
      const mapped = palette[palIdx];
      const errR = oldR - mapped[0];
      const errG = oldG - mapped[1];
      const errB = oldB - mapped[2];

      if (x + 1 < w) {
        const n = o + 3;
        rgb[n] += errR * (7 / 16);
        rgb[n + 1] += errG * (7 / 16);
        rgb[n + 2] += errB * (7 / 16);
      }
      if (y + 1 < h) {
        if (x > 0) {
          const n = ((y + 1) * w + (x - 1)) * 3;
          rgb[n] += errR * (3 / 16);
          rgb[n + 1] += errG * (3 / 16);
          rgb[n + 2] += errB * (3 / 16);
        }
        {
          const n = ((y + 1) * w + x) * 3;
          rgb[n] += errR * (5 / 16);
          rgb[n + 1] += errG * (5 / 16);
          rgb[n + 2] += errB * (5 / 16);
        }
        if (x + 1 < w) {
          const n = ((y + 1) * w + (x + 1)) * 3;
          rgb[n] += errR * (1 / 16);
          rgb[n + 1] += errG * (1 / 16);
          rgb[n + 2] += errB * (1 / 16);
        }
      }
    }
  }
  return out;
}

/**
 * Spec-compliant GIF LZW encoder using open-addressing hash table (prime size 5003).
 */
function encodeLzw(indices: Uint8Array, colorBits: number, writer: ByteWriter): void {
  const minCodeSize = Math.max(2, colorBits);
  writer.writeByte(minCodeSize);

  const clearCode = 1 << minCodeSize;
  const eoiCode = clearCode + 1;
  const HASH_SIZE = 5003;
  const HASH_SHIFT = 4; // matches 12-bit code + 8-bit byte spread into 5003

  const htab = new Int32Array(HASH_SIZE);
  const codetab = new Int32Array(HASH_SIZE);

  // Sub-block accumulator (max 255 bytes per GIF sub-block)
  const block = new Uint8Array(256);
  let blockLen = 0;

  let curAccum = 0;
  let curBits = 0;
  let codeSize = minCodeSize + 1;
  let maxCode = (1 << codeSize) - 1;
  let freeEnt = eoiCode + 1;

  const flushBlock = () => {
    if (blockLen > 0) {
      writer.writeByte(blockLen);
      for (let i = 0; i < blockLen; i++) {
        writer.writeByte(block[i]);
      }
      blockLen = 0;
    }
  };

  const pushByte = (b: number) => {
    block[blockLen++] = b & 0xff;
    if (blockLen >= 254) {
      flushBlock();
    }
  };

  const emitCode = (code: number) => {
    curAccum |= code << curBits;
    curBits += codeSize;
    while (curBits >= 8) {
      pushByte(curAccum & 0xff);
      curAccum >>= 8;
      curBits -= 8;
    }
  };

  const resetTable = () => {
    htab.fill(-1);
    freeEnt = eoiCode + 1;
    codeSize = minCodeSize + 1;
    maxCode = (1 << codeSize) - 1;
  };

  resetTable();
  emitCode(clearCode);

  if (indices.length > 0) {
    let ent = indices[0];

    for (let i = 1; i < indices.length; i++) {
      const c = indices[i];
      const fcode = (c << 12) + ent;
      let h = (c << HASH_SHIFT) ^ ent;
      if (h >= HASH_SIZE) h %= HASH_SIZE;

      let matched = false;
      if (htab[h] === fcode) {
        ent = codetab[h];
        matched = true;
      } else if (htab[h] >= 0) {
        let disp = HASH_SIZE - h;
        if (h === 0) disp = 1;
        while (true) {
          h -= disp;
          if (h < 0) h += HASH_SIZE;
          if (htab[h] === fcode) {
            ent = codetab[h];
            matched = true;
            break;
          }
          if (htab[h] < 0) break;
        }
      }

      if (!matched) {
        emitCode(ent);
        // Bump code size when encoder's freeEnt exceeded current maxCode on the previous insert
        if (freeEnt > maxCode) {
          if (codeSize < 12) {
            codeSize++;
            maxCode = (1 << codeSize) - 1;
          }
        }
        if (freeEnt < 4096) {
          codetab[h] = freeEnt++;
          htab[h] = fcode;
        } else {
          // Table full: emit clear code and reset
          emitCode(clearCode);
          resetTable();
        }
        ent = c;
      }
    }

    emitCode(ent);
    if (freeEnt > maxCode && codeSize < 12) {
      codeSize++;
    }
  }

  emitCode(eoiCode);
  while (curBits > 0) {
    pushByte(curAccum & 0xff);
    curAccum >>= 8;
    curBits -= 8;
  }
  flushBlock();
  writer.writeByte(0x00); // Block terminator
}

function writePalette(writer: ByteWriter, palette: RgbColor[], paletteSize: number): void {
  for (let i = 0; i < paletteSize; i++) {
    const c = palette[i] ?? [0, 0, 0];
    writer.writeByte(c[0]);
    writer.writeByte(c[1]);
    writer.writeByte(c[2]);
  }
}

async function yieldToBrowser(): Promise<void> {
  await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
}

export async function encodeAnimatedGif(
  frames: GifFrameInput[],
  opts: GifEncodeOptions
): Promise<GifEncodeResult> {
  if (frames.length === 0) {
    throw new Error('Cannot encode a GIF with zero frames.');
  }

  const width = Math.max(1, Math.round(opts.width));
  const height = Math.max(1, Math.round(opts.height));
  const { paletteBits, paletteSize } = nextPowerOfTwoBits(opts.maxColors ?? 256);
  const paletteMode = opts.paletteMode ?? 'median-cut';
  const dithering = opts.dithering ?? true;
  const loop = opts.loop ?? true;
  const localPalettes = opts.localPalettes ?? false;

  const writer = new ByteWriter(Math.max(32768, width * height * frames.length));

  // Header: GIF89a
  writer.writeAscii('GIF89a');

  // Logical Screen Descriptor
  writer.writeUint16LE(width);
  writer.writeUint16LE(height);
  // Global Color Table flag = 1, Color Resolution = 7 (8 bits/channel), Sort = 0, Size = paletteBits - 1
  const gctPacked = 0x80 | (7 << 4) | (paletteBits - 1);
  writer.writeByte(gctPacked);
  writer.writeByte(0x00); // Background color index
  writer.writeByte(0x00); // Pixel aspect ratio

  opts.onProgress?.(8, 'Building color palette…');
  await yieldToBrowser();

  let globalPalette: RgbColor[];
  if (paletteMode === 'uniform') {
    globalPalette = buildUniformPalette(paletteSize);
  } else {
    const sampleSource = localPalettes ? [frames[0]] : frames;
    const samples = samplePixelsFromFrames(sampleSource, localPalettes ? 16000 : 28000);
    globalPalette = buildMedianCutPalette(samples, paletteSize);
  }
  writePalette(writer, globalPalette, paletteSize);

  // Netscape 2.0 Application Extension for looping
  if (loop) {
    writer.writeBytes([0x21, 0xff, 0x0b]);
    writer.writeAscii('NETSCAPE2.0');
    writer.writeBytes([0x03, 0x01]);
    writer.writeUint16LE(0); // 0 = loop forever
    writer.writeByte(0x00);
  }

  for (let i = 0; i < frames.length; i++) {
    if (opts.signal?.aborted) {
      throw new DOMException('GIF encoding cancelled', 'AbortError');
    }

    const frame = frames[i];
    const pct = 12 + Math.round(((i + 1) / frames.length) * 86);
    opts.onProgress?.(pct, `Encoding frame ${i + 1} of ${frames.length}…`);

    let framePalette = globalPalette;
    const useLocal = localPalettes && paletteMode === 'median-cut' && i > 0;
    if (useLocal) {
      const localSamples = samplePixelsFromFrames([frame], 14000);
      framePalette = buildMedianCutPalette(localSamples, paletteSize);
    }

    // Graphic Control Extension
    const delayCs = Math.max(2, Math.round(frame.delayMs / 10));
    writer.writeBytes([0x21, 0xf9, 0x04]);
    writer.writeByte(0x04); // disposal = 1 (do not dispose) — opaque frames overwrite cleanly without flicker
    writer.writeUint16LE(delayCs);
    writer.writeByte(0x00); // transparent color index (unused)
    writer.writeByte(0x00); // terminator

    // Image Descriptor
    writer.writeByte(0x2c);
    writer.writeUint16LE(0); // left
    writer.writeUint16LE(0); // top
    writer.writeUint16LE(frame.imageData.width);
    writer.writeUint16LE(frame.imageData.height);
    writer.writeByte(useLocal ? 0x80 | (paletteBits - 1) : 0x00);

    if (useLocal) {
      writePalette(writer, framePalette, paletteSize);
    }

    const indices = quantizeFrameToIndices(frame.imageData, framePalette, dithering);
    encodeLzw(indices, paletteBits, writer);

    if (i % 2 === 1 || i === frames.length - 1) {
      await yieldToBrowser();
    }
  }

  // GIF Trailer
  writer.writeByte(0x3b);

  const bytes = writer.toUint8Array();
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/gif' });
  opts.onProgress?.(100, `Encoded ${frames.length} frames (${Math.round(blob.size / 1024)} KB)`);

  return {
    blob,
    bytes,
    byteSize: blob.size,
    frameCount: frames.length,
    width,
    height,
    paletteSize,
  };
}
