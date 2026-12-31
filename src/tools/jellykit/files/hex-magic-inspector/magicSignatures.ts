export interface MagicSignature {
  format: string;
  mime: string;
  extensions: string[];
  category: string;
  signatureLabel: string;
  match: (bytes: Uint8Array, textSample: string) => boolean;
}

function startsWith(bytes: Uint8Array, seq: (number | null)[], offset = 0): boolean {
  if (bytes.length < offset + seq.length) return false;
  for (let i = 0; i < seq.length; i++) {
    const expected = seq[i];
    if (expected !== null && bytes[offset + i] !== expected) return false;
  }
  return true;
}

function asciiAt(bytes: Uint8Array, offset: number, str: string): boolean {
  if (bytes.length < offset + str.length) return false;
  for (let i = 0; i < str.length; i++) {
    if (bytes[offset + i] !== str.charCodeAt(i)) return false;
  }
  return true;
}

function includesAscii(bytes: Uint8Array, str: string, maxLen = 4096): boolean {
  const limit = Math.min(bytes.length, maxLen);
  const first = str.charCodeAt(0);
  for (let i = 0; i <= limit - str.length; i++) {
    if (bytes[i] !== first) continue;
    let ok = true;
    for (let j = 1; j < str.length; j++) {
      if (bytes[i + j] !== str.charCodeAt(j)) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

export const MAGIC_SIGNATURES: MagicSignature[] = [
  {
    format: 'PNG Image',
    mime: 'image/png',
    extensions: ['png'],
    category: 'Image',
    signatureLabel: '89 50 4E 47 0D 0A 1A 0A',
    match: (b) => startsWith(b, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  {
    format: 'JPEG Image',
    mime: 'image/jpeg',
    extensions: ['jpg', 'jpeg', 'jpe'],
    category: 'Image',
    signatureLabel: 'FF D8 FF',
    match: (b) => startsWith(b, [0xff, 0xd8, 0xff]),
  },
  {
    format: 'GIF89a Image',
    mime: 'image/gif',
    extensions: ['gif'],
    category: 'Image',
    signatureLabel: '47 49 46 38 39 61',
    match: (b) => asciiAt(b, 0, 'GIF89a'),
  },
  {
    format: 'GIF87a Image',
    mime: 'image/gif',
    extensions: ['gif'],
    category: 'Image',
    signatureLabel: '47 49 46 38 37 61',
    match: (b) => asciiAt(b, 0, 'GIF87a'),
  },
  {
    format: 'WebP Image',
    mime: 'image/webp',
    extensions: ['webp'],
    category: 'Image',
    signatureLabel: 'RIFF .... WEBP',
    match: (b) => asciiAt(b, 0, 'RIFF') && asciiAt(b, 8, 'WEBP'),
  },
  {
    format: 'BMP Image',
    mime: 'image/bmp',
    extensions: ['bmp', 'dib'],
    category: 'Image',
    signatureLabel: '42 4D ("BM")',
    match: (b) => startsWith(b, [0x42, 0x4d]),
  },
  {
    format: 'ICO Icon',
    mime: 'image/x-icon',
    extensions: ['ico'],
    category: 'Image',
    signatureLabel: '00 00 01 00',
    match: (b) => startsWith(b, [0x00, 0x00, 0x01, 0x00]),
  },
  {
    format: 'TIFF Image (LE)',
    mime: 'image/tiff',
    extensions: ['tif', 'tiff'],
    category: 'Image',
    signatureLabel: '49 49 2A 00',
    match: (b) => startsWith(b, [0x49, 0x49, 0x2a, 0x00]),
  },
  {
    format: 'TIFF Image (BE)',
    mime: 'image/tiff',
    extensions: ['tif', 'tiff'],
    category: 'Image',
    signatureLabel: '4D 4D 00 2A',
    match: (b) => startsWith(b, [0x4d, 0x4d, 0x00, 0x2a]),
  },
  {
    format: 'PDF Document',
    mime: 'application/pdf',
    extensions: ['pdf'],
    category: 'Document',
    signatureLabel: '25 50 44 46 2D ("%PDF-")',
    match: (b) => asciiAt(b, 0, '%PDF-'),
  },
  {
    format: 'DOCX Word Document (ZIP)',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    extensions: ['docx'],
    category: 'Document',
    signatureLabel: 'PK 03 04 + word/',
    match: (b) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]) && includesAscii(b, 'word/'),
  },
  {
    format: 'XLSX Excel Workbook (ZIP)',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    extensions: ['xlsx'],
    category: 'Document',
    signatureLabel: 'PK 03 04 + xl/',
    match: (b) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]) && includesAscii(b, 'xl/'),
  },
  {
    format: 'PPTX Presentation (ZIP)',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    extensions: ['pptx'],
    category: 'Document',
    signatureLabel: 'PK 03 04 + ppt/',
    match: (b) => startsWith(b, [0x50, 0x4b, 0x03, 0x04]) && includesAscii(b, 'ppt/'),
  },
  {
    format: 'ZIP Archive',
    mime: 'application/zip',
    extensions: ['zip', 'jar', 'apk', 'epub', 'docx', 'xlsx', 'pptx', 'whl'],
    category: 'Archive',
    signatureLabel: '50 4B 03 04 / 05 06',
    match: (b) =>
      startsWith(b, [0x50, 0x4b, 0x03, 0x04]) ||
      startsWith(b, [0x50, 0x4b, 0x05, 0x06]) ||
      startsWith(b, [0x50, 0x4b, 0x07, 0x08]),
  },
  {
    format: 'GZIP Archive',
    mime: 'application/gzip',
    extensions: ['gz', 'tgz'],
    category: 'Archive',
    signatureLabel: '1F 8B',
    match: (b) => startsWith(b, [0x1f, 0x8b]),
  },
  {
    format: '7-Zip Archive',
    mime: 'application/x-7z-compressed',
    extensions: ['7z'],
    category: 'Archive',
    signatureLabel: '37 7A BC AF 27 1C',
    match: (b) => startsWith(b, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]),
  },
  {
    format: 'RAR Archive',
    mime: 'application/vnd.rar',
    extensions: ['rar'],
    category: 'Archive',
    signatureLabel: '52 61 72 21 1A 07',
    match: (b) => startsWith(b, [0x52, 0x61, 0x72, 0x21, 0x1a, 0x07]),
  },
  {
    format: 'BZIP2 Archive',
    mime: 'application/x-bzip2',
    extensions: ['bz2'],
    category: 'Archive',
    signatureLabel: '42 5A 68 ("BZh")',
    match: (b) => asciiAt(b, 0, 'BZh'),
  },
  {
    format: 'XZ Archive',
    mime: 'application/x-xz',
    extensions: ['xz'],
    category: 'Archive',
    signatureLabel: 'FD 37 7A 58 5A 00',
    match: (b) => startsWith(b, [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00]),
  },
  {
    format: 'wobblekit Encrypted Vault',
    mime: 'application/octet-stream',
    extensions: ['wkenc'],
    category: 'Security',
    signatureLabel: 'WKENC1 00 00',
    match: (b) => asciiAt(b, 0, 'WKENC1'),
  },
  {
    format: 'WAV Audio',
    mime: 'audio/wav',
    extensions: ['wav'],
    category: 'Audio',
    signatureLabel: 'RIFF .... WAVE',
    match: (b) => asciiAt(b, 0, 'RIFF') && asciiAt(b, 8, 'WAVE'),
  },
  {
    format: 'AVI Video',
    mime: 'video/x-msvideo',
    extensions: ['avi'],
    category: 'Video',
    signatureLabel: 'RIFF .... AVI ',
    match: (b) => asciiAt(b, 0, 'RIFF') && asciiAt(b, 8, 'AVI '),
  },
  {
    format: 'MP4 / MOV / M4A (ISO BMFF)',
    mime: 'video/mp4',
    extensions: ['mp4', 'm4a', 'mov', 'm4v', 'avif', 'heic'],
    category: 'Video/Audio',
    signatureLabel: '.... 66 74 79 70 ("ftyp")',
    match: (b) => asciiAt(b, 4, 'ftyp'),
  },
  {
    format: 'MP3 Audio (ID3)',
    mime: 'audio/mpeg',
    extensions: ['mp3'],
    category: 'Audio',
    signatureLabel: '49 44 33 ("ID3")',
    match: (b) => asciiAt(b, 0, 'ID3'),
  },
  {
    format: 'MP3 Audio (Frame Sync)',
    mime: 'audio/mpeg',
    extensions: ['mp3'],
    category: 'Audio',
    signatureLabel: 'FF FB / FF F3 / FF F2',
    match: (b) =>
      startsWith(b, [0xff, 0xfb]) || startsWith(b, [0xff, 0xf3]) || startsWith(b, [0xff, 0xf2]),
  },
  {
    format: 'OGG Container',
    mime: 'audio/ogg',
    extensions: ['ogg', 'oga', 'ogv', 'opus'],
    category: 'Audio/Video',
    signatureLabel: '4F 67 67 53 ("OggS")',
    match: (b) => asciiAt(b, 0, 'OggS'),
  },
  {
    format: 'FLAC Audio',
    mime: 'audio/flac',
    extensions: ['flac'],
    category: 'Audio',
    signatureLabel: '66 4C 61 43 ("fLaC")',
    match: (b) => asciiAt(b, 0, 'fLaC'),
  },
  {
    format: 'WebM / Matroska (EBML)',
    mime: 'video/webm',
    extensions: ['webm', 'mkv'],
    category: 'Video',
    signatureLabel: '1A 45 DF A3',
    match: (b) => startsWith(b, [0x1a, 0x45, 0xdf, 0xa3]),
  },
  {
    format: 'WebAssembly Binary',
    mime: 'application/wasm',
    extensions: ['wasm'],
    category: 'Executable',
    signatureLabel: '00 61 73 6D ("\\0asm")',
    match: (b) => startsWith(b, [0x00, 0x61, 0x73, 0x6d]),
  },
  {
    format: 'SQLite 3 Database',
    mime: 'application/x-sqlite3',
    extensions: ['sqlite', 'sqlite3', 'db'],
    category: 'Database',
    signatureLabel: 'SQLite format 3\\0',
    match: (b) => asciiAt(b, 0, 'SQLite format 3'),
  },
  {
    format: 'ELF Binary (Linux)',
    mime: 'application/x-elf',
    extensions: ['elf', 'so', 'bin', 'o'],
    category: 'Executable',
    signatureLabel: '7F 45 4C 46',
    match: (b) => startsWith(b, [0x7f, 0x45, 0x4c, 0x46]),
  },
  {
    format: 'PE / Windows Executable',
    mime: 'application/vnd.microsoft.portable-executable',
    extensions: ['exe', 'dll', 'sys', 'ocx'],
    category: 'Executable',
    signatureLabel: '4D 5A ("MZ")',
    match: (b) => startsWith(b, [0x4d, 0x5a]),
  },
  {
    format: 'Mach-O Binary (macOS)',
    mime: 'application/x-mach-binary',
    extensions: ['dylib', 'macho', 'o', 'bin'],
    category: 'Executable',
    signatureLabel: 'FE ED FA CE/CF / CA FE BA BE',
    match: (b) =>
      startsWith(b, [0xfe, 0xed, 0xfa, 0xce]) ||
      startsWith(b, [0xfe, 0xed, 0xfa, 0xcf]) ||
      startsWith(b, [0xcf, 0xfa, 0xed, 0xfe]) ||
      startsWith(b, [0xce, 0xfa, 0xed, 0xfe]) ||
      startsWith(b, [0xca, 0xfe, 0xba, 0xbe]),
  },
  {
    format: 'ONNX / Protobuf Model (Heuristic)',
    mime: 'application/octet-stream',
    extensions: ['onnx', 'pb'],
    category: 'ML Model',
    signatureLabel: '08 0X 12 ... (field 1/2)',
    match: (b) =>
      b.length > 16 &&
      b[0] === 0x08 &&
      b[1] >= 0x01 &&
      b[1] <= 0x0d &&
      (includesAscii(b, 'pytorch', 512) || includesAscii(b, 'tf2onnx', 512) || includesAscii(b, 'onnx', 512)),
  },
  {
    format: 'AutoCAD DXF Drawing (ASCII)',
    mime: 'image/vnd.dxf',
    extensions: ['dxf'],
    category: 'CAD',
    signatureLabel: '0\\nSECTION',
    match: (_b, t) => /^\s*0\s*\r?\n\s*SECTION\b/i.test(t),
  },
  {
    format: 'SVG Vector Image',
    mime: 'image/svg+xml',
    extensions: ['svg'],
    category: 'Image',
    signatureLabel: '<svg ...>',
    match: (_b, t) => /<svg[\s>]/i.test(t),
  },
  {
    format: 'XML Document',
    mime: 'application/xml',
    extensions: ['xml', 'rss', 'atom', 'xsd'],
    category: 'Text',
    signatureLabel: '<?xml',
    match: (_b, t) => /^\s*<\?xml\b/i.test(t),
  },
  {
    format: 'JSON Data',
    mime: 'application/json',
    extensions: ['json', 'geojson', 'jsonl', 'webmanifest'],
    category: 'Text',
    signatureLabel: '{ ... } / [ ... ]',
    match: (_b, t) => {
      const s = t.trim();
      if (!s.startsWith('{') && !s.startsWith('[')) return false;
      try {
        JSON.parse(s);
        return true;
      } catch {
        return s.startsWith('{"') || s.startsWith('[{"');
      }
    },
  },
  {
    format: 'UTF-8 / ASCII Text',
    mime: 'text/plain',
    extensions: ['txt', 'md', 'csv', 'tsv', 'log', 'js', 'ts', 'tsx', 'css', 'html', 'py', 'yml', 'yaml'],
    category: 'Text',
    signatureLabel: 'Printable text',
    match: (b) => {
      if (b.length === 0) return false;
      const sample = Math.min(b.length, 512);
      let printable = 0;
      for (let i = 0; i < sample; i++) {
        const c = b[i];
        if ((c >= 32 && c <= 126) || c === 9 || c === 10 || c === 13 || c >= 128) printable++;
      }
      return printable / sample > 0.94;
    },
  },
];

export interface DetectionResult {
  format: string;
  mime: string;
  category: string;
  signatureLabel: string;
  expectedExtensions: string[];
  actualExtension: string;
  mismatch: boolean;
}

export function detectFileFormat(bytes: Uint8Array, filename: string): DetectionResult {
  const actualExtension = (filename.split('.').pop() ?? '').toLowerCase();
  const hasExt = filename.includes('.');
  const textSample = new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, 2048));

  for (const sig of MAGIC_SIGNATURES) {
    if (sig.match(bytes, textSample)) {
      const mismatch =
        hasExt &&
        actualExtension.length > 0 &&
        !sig.extensions.includes(actualExtension);
      return {
        format: sig.format,
        mime: sig.mime,
        category: sig.category,
        signatureLabel: sig.signatureLabel,
        expectedExtensions: sig.extensions,
        actualExtension: hasExt ? actualExtension : '(none)',
        mismatch,
      };
    }
  }

  return {
    format: 'Unknown / Raw Binary',
    mime: 'application/octet-stream',
    category: 'Binary',
    signatureLabel: 'No signature match',
    expectedExtensions: [],
    actualExtension: hasExt ? actualExtension : '(none)',
    mismatch: false,
  };
}

export function computeEntropyAndHistogram(bytes: Uint8Array): {
  entropy: number;
  bins: Uint32Array;
  label: string;
} {
  const bins = new Uint32Array(256);
  for (let i = 0; i < bytes.length; i++) bins[bytes[i]]++;
  let entropy = 0;
  const total = bytes.length || 1;
  for (let i = 0; i < 256; i++) {
    if (bins[i] === 0) continue;
    const p = bins[i] / total;
    entropy -= p * Math.log2(p);
  }
  const rounded = Math.round(entropy * 1000) / 1000;
  const label =
    rounded < 3.5
      ? 'Low — sparse / plain text'
      : rounded < 5.5
        ? 'Moderate — structured text / code'
        : rounded < 7.2
          ? 'High — media / binary asset'
          : 'Very High — compressed, packed, or encrypted';
  return { entropy: rounded, bins, label };
}

export function extractStrings(
  bytes: Uint8Array,
  minLen = 5,
  includeUtf16 = false,
  maxResults = 400
): { offset: number; encoding: 'ASCII' | 'UTF-16LE'; value: string }[] {
  const results: { offset: number; encoding: 'ASCII' | 'UTF-16LE'; value: string }[] = [];
  let start = -1;
  for (let i = 0; i <= bytes.length; i++) {
    const b = i < bytes.length ? bytes[i] : 0;
    const printable = b >= 32 && b <= 126;
    if (printable) {
      if (start === -1) start = i;
    } else if (start !== -1) {
      const len = i - start;
      if (len >= minLen) {
        let s = '';
        for (let k = start; k < i; k++) s += String.fromCharCode(bytes[k]);
        results.push({ offset: start, encoding: 'ASCII', value: s });
        if (results.length >= maxResults) return results;
      }
      start = -1;
    }
  }

  if (includeUtf16) {
    let uStart = -1;
    let cur = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) {
      const lo = bytes[i];
      const hi = bytes[i + 1];
      if (hi === 0 && lo >= 32 && lo <= 126) {
        if (uStart === -1) uStart = i;
        cur += String.fromCharCode(lo);
      } else if (uStart !== -1) {
        if (cur.length >= minLen) {
          results.push({ offset: uStart, encoding: 'UTF-16LE', value: cur });
          if (results.length >= maxResults) return results;
        }
        uStart = -1;
        cur = '';
      }
    }
  }

  return results;
}
