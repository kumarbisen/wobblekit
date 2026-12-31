export interface FileHashEntry {
  id: string;
  name: string;
  size: number;
  sha256: string;
  sha512: string;
  sha1: string;
  crc32: string;
}

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

export function computeCrc32(bytes: Uint8Array): string {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return ((crc ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0');
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function hashBlobAll(blob: Blob, name: string, id: string): Promise<FileHashEntry> {
  const buf = await blob.arrayBuffer();
  const [s256, s512, s1] = await Promise.all([
    crypto.subtle.digest('SHA-256', buf),
    crypto.subtle.digest('SHA-512', buf),
    crypto.subtle.digest('SHA-1', buf),
  ]);
  const crc32 = computeCrc32(new Uint8Array(buf));
  return {
    id,
    name,
    size: blob.size,
    sha256: toHex(s256),
    sha512: toHex(s512),
    sha1: toHex(s1),
    crc32,
  };
}

export interface DuplicateGroup {
  sha256: string;
  entries: FileHashEntry[];
  wastedBytes: number;
}

export function findDuplicateGroups(entries: FileHashEntry[]): DuplicateGroup[] {
  const byHash = new Map<string, FileHashEntry[]>();
  for (const e of entries) {
    const arr = byHash.get(e.sha256) ?? [];
    arr.push(e);
    byHash.set(e.sha256, arr);
  }
  const groups: DuplicateGroup[] = [];
  for (const [sha256, list] of byHash.entries()) {
    if (list.length > 1) {
      groups.push({
        sha256,
        entries: list,
        wastedBytes: list.slice(1).reduce((s, e) => s + e.size, 0),
      });
    }
  }
  return groups.sort((a, b) => b.wastedBytes - a.wastedBytes);
}
