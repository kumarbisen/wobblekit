/**
 * Pure TypeScript binary encoders for BMP (24-bit uncompressed) and
 * multi-size PNG-in-ICO icon containers. Zero external dependencies.
 */

export function encodeBmp(imageData: ImageData, bgRgb: [number, number, number] = [255, 255, 255]): Blob {
  const { width, height, data } = imageData;
  const rowSize = Math.floor((24 * width + 31) / 32) * 4;
  const pixelArraySize = rowSize * height;
  const fileSize = 54 + pixelArraySize;
  const buf = new ArrayBuffer(fileSize);
  const view = new DataView(buf);

  // BITMAPFILEHEADER (14 bytes)
  view.setUint8(0, 0x42); // 'B'
  view.setUint8(1, 0x4d); // 'M'
  view.setUint32(2, fileSize, true);
  view.setUint32(6, 0, true);
  view.setUint32(10, 54, true);

  // BITMAPINFOHEADER (40 bytes)
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true); // positive = bottom-up
  view.setUint16(26, 1, true); // color planes
  view.setUint16(28, 24, true); // bits per pixel
  view.setUint32(30, 0, true); // BI_RGB
  view.setUint32(34, pixelArraySize, true);
  view.setInt32(38, 2835, true); // ~72 DPI
  view.setInt32(42, 2835, true);
  view.setUint32(46, 0, true);
  view.setUint32(50, 0, true);

  const bytes = new Uint8Array(buf);
  for (let y = 0; y < height; y++) {
    const srcY = height - 1 - y;
    let rowOffset = 54 + y * rowSize;
    for (let x = 0; x < width; x++) {
      const i = (srcY * width + x) * 4;
      const a = data[i + 3] / 255;
      const r = Math.round(data[i] * a + bgRgb[0] * (1 - a));
      const g = Math.round(data[i + 1] * a + bgRgb[1] * (1 - a));
      const b = Math.round(data[i + 2] * a + bgRgb[2] * (1 - a));
      bytes[rowOffset++] = b;
      bytes[rowOffset++] = g;
      bytes[rowOffset++] = r;
    }
  }

  return new Blob([buf], { type: 'image/bmp' });
}

export interface IcoPngEntry {
  size: number; // e.g. 16, 32, 48, 64, 256
  pngBytes: Uint8Array;
}

/**
 * Encodes one or more square PNG buffers into a valid Windows/Browser `.ico` binary
 * using the PNG-in-ICO specification (supported by all modern browsers & OSes).
 */
export function encodeIcoFromPngs(entries: IcoPngEntry[]): Blob {
  const count = entries.length;
  const headerSize = 6 + count * 16;
  const totalBytes = headerSize + entries.reduce((sum, e) => sum + e.pngBytes.byteLength, 0);
  const buf = new ArrayBuffer(totalBytes);
  const view = new DataView(buf);
  const out = new Uint8Array(buf);

  // ICONDIR header
  view.setUint16(0, 0, true); // reserved
  view.setUint16(2, 1, true); // type = 1 (icon)
  view.setUint16(4, count, true);

  let dataOffset = headerSize;
  for (let i = 0; i < count; i++) {
    const entry = entries[i];
    const dirOffset = 6 + i * 16;
    const dimByte = entry.size >= 256 ? 0 : Math.max(1, Math.min(255, Math.round(entry.size)));
    view.setUint8(dirOffset + 0, dimByte); // width
    view.setUint8(dirOffset + 1, dimByte); // height
    view.setUint8(dirOffset + 2, 0); // palette colors
    view.setUint8(dirOffset + 3, 0); // reserved
    view.setUint16(dirOffset + 4, 1, true); // color planes
    view.setUint16(dirOffset + 6, 32, true); // bits per pixel
    view.setUint32(dirOffset + 8, entry.pngBytes.byteLength, true);
    view.setUint32(dirOffset + 12, dataOffset, true);

    out.set(entry.pngBytes, dataOffset);
    dataOffset += entry.pngBytes.byteLength;
  }

  return new Blob([buf], { type: 'image/x-icon' });
}

export function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace('#', '').trim();
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  const num = parseInt(full, 16);
  if (!Number.isFinite(num)) return [255, 255, 255];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}
