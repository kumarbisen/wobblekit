/**
 * Portable AES-256-GCM encrypted file container (.wkenc)
 *
 * Binary Header (42 bytes, passed as AES-GCM AAD so tampering fails auth):
 *   0..7   Magic: "WKENC1\0\0" (8 bytes)
 *   8      Version: 1 (1 byte)
 *   9      Flags: 0 (1 byte)
 *   10..13 PBKDF2-SHA256 iterations (uint32 BE, default 250000)
 *   14..29 Random Salt (16 bytes)
 *   30..41 Random IV (12 bytes)
 *
 * Ciphertext + 128-bit GCM Auth Tag (bytes 42..end):
 *   Decrypted inner payload:
 *   0..3        Metadata JSON byte length (uint32 BE)
 *   4..4+M-1    UTF-8 JSON { name, type, size, createdAt }
 *   4+M..end    Original raw file bytes
 */

const MAGIC = new Uint8Array([0x57, 0x4b, 0x45, 0x4e, 0x43, 0x31, 0x00, 0x00]); // "WKENC1\0\0"
const VERSION = 1;
const DEFAULT_ITERATIONS = 250_000;
const HEADER_LEN = 42;

export interface VaultMetadata {
  name: string;
  type: string;
  size: number;
  createdAt: string;
}

export interface ParsedVaultHeader {
  version: number;
  flags: number;
  iterations: number;
  saltHex: string;
  ivHex: string;
  ciphertextBytes: number;
}

export interface EncryptResult {
  blob: Blob;
  filename: string;
  header: ParsedVaultHeader;
  plainBytes: number;
  encryptedBytes: number;
}

export interface DecryptResult {
  blob: Blob;
  metadata: VaultMetadata;
  header: ParsedVaultHeader;
}

function bytesToHex(arr: Uint8Array): string {
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
}

async function deriveAesKey(
  password: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usage: KeyUsage[]
): Promise<CryptoKey> {
  const pwBytes = new TextEncoder().encode(password);
  const baseKey = await crypto.subtle.importKey('raw', pwBytes, 'PBKDF2', false, ['deriveKey']);
  return await crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    usage
  );
}

export function evaluatePasswordStrength(pw: string): {
  score: number; // 0..100
  entropyBits: number;
  label: string;
} {
  if (!pw) return { score: 0, entropyBits: 0, label: 'Empty' };
  let charset = 0;
  if (/[a-z]/.test(pw)) charset += 26;
  if (/[A-Z]/.test(pw)) charset += 26;
  if (/[0-9]/.test(pw)) charset += 10;
  if (/[^a-zA-Z0-9]/.test(pw)) charset += 32;
  const entropyBits = Math.round(pw.length * Math.log2(Math.max(2, charset)));
  const score = Math.min(100, Math.round((entropyBits / 90) * 100));
  const label =
    entropyBits < 36
      ? 'Weak'
      : entropyBits < 56
        ? 'Fair'
        : entropyBits < 78
          ? 'Strong'
          : 'Very Strong';
  return { score, entropyBits, label };
}

export function generateStrongPassword(length = 24): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_=+';
  const rand = new Uint32Array(length);
  crypto.getRandomValues(rand);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += alphabet[rand[i] % alphabet.length];
  }
  return out;
}

export function parseVaultHeader(buf: ArrayBuffer): ParsedVaultHeader {
  if (buf.byteLength < HEADER_LEN + 16) {
    throw new Error('File is too small to be a valid .wkenc container.');
  }
  const view = new Uint8Array(buf);
  for (let i = 0; i < MAGIC.length; i++) {
    if (view[i] !== MAGIC[i]) {
      throw new Error('Invalid magic header — this is not a wobblekit .wkenc file.');
    }
  }
  const dv = new DataView(buf);
  const version = view[8];
  if (version !== VERSION) {
    throw new Error(`Unsupported .wkenc format version: ${version}`);
  }
  const flags = view[9];
  const iterations = dv.getUint32(10, false);
  const salt = view.slice(14, 30);
  const iv = view.slice(30, 42);
  return {
    version,
    flags,
    iterations,
    saltHex: bytesToHex(salt),
    ivHex: bytesToHex(iv),
    ciphertextBytes: buf.byteLength - HEADER_LEN,
  };
}

export async function encryptFileToVault(
  file: Blob,
  originalName: string,
  password: string,
  iterations = DEFAULT_ITERATIONS
): Promise<EncryptResult> {
  if (!password) throw new Error('Password is required.');
  const rawBuf = new Uint8Array(await file.arrayBuffer());
  const meta: VaultMetadata = {
    name: originalName || 'file.bin',
    type: file.type || 'application/octet-stream',
    size: rawBuf.byteLength,
    createdAt: new Date().toISOString(),
  };
  const metaBytes = new TextEncoder().encode(JSON.stringify(meta));

  // Build plaintext payload: [4-byte meta len][meta JSON][file bytes]
  const payloadBuf = new ArrayBuffer(4 + metaBytes.byteLength + rawBuf.byteLength);
  const payloadView = new DataView(payloadBuf);
  payloadView.setUint32(0, metaBytes.byteLength, false);
  const payloadBytes = new Uint8Array(payloadBuf);
  payloadBytes.set(metaBytes, 4);
  payloadBytes.set(rawBuf, 4 + metaBytes.byteLength);

  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  // Construct authenticated header
  const headerBuf = new ArrayBuffer(HEADER_LEN);
  const headerBytes = new Uint8Array(headerBuf);
  const headerDv = new DataView(headerBuf);
  headerBytes.set(MAGIC, 0);
  headerBytes[8] = VERSION;
  headerBytes[9] = 0;
  headerDv.setUint32(10, iterations, false);
  headerBytes.set(salt, 14);
  headerBytes.set(iv, 30);

  const key = await deriveAesKey(password, salt, iterations, ['encrypt']);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: headerBytes, tagLength: 128 },
    key,
    payloadBytes
  );

  const outBuf = new Uint8Array(HEADER_LEN + cipherBuf.byteLength);
  outBuf.set(headerBytes, 0);
  outBuf.set(new Uint8Array(cipherBuf), HEADER_LEN);

  return {
    blob: new Blob([outBuf], { type: 'application/octet-stream' }),
    filename: `${originalName || 'file'}.wkenc`,
    header: {
      version: VERSION,
      flags: 0,
      iterations,
      saltHex: bytesToHex(salt),
      ivHex: bytesToHex(iv),
      ciphertextBytes: cipherBuf.byteLength,
    },
    plainBytes: rawBuf.byteLength,
    encryptedBytes: outBuf.byteLength,
  };
}

export async function decryptVaultToFile(
  vaultBlob: Blob,
  password: string
): Promise<DecryptResult> {
  if (!password) throw new Error('Password is required.');
  const buf = await vaultBlob.arrayBuffer();
  const header = parseVaultHeader(buf);

  const headerBytes = new Uint8Array(buf.slice(0, HEADER_LEN));
  const salt = new Uint8Array(buf.slice(14, 30));
  const iv = new Uint8Array(buf.slice(30, 42));
  const cipherBytes = new Uint8Array(buf.slice(HEADER_LEN));

  const key = await deriveAesKey(password, salt, header.iterations, ['decrypt']);

  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: headerBytes, tagLength: 128 },
      key,
      cipherBytes
    );
  } catch {
    throw new Error('Decryption failed: wrong password or tampered container (GCM auth tag mismatch).');
  }

  const dv = new DataView(plainBuf);
  if (plainBuf.byteLength < 4) throw new Error('Corrupted inner vault payload.');
  const metaLen = dv.getUint32(0, false);
  if (4 + metaLen > plainBuf.byteLength) throw new Error('Corrupted metadata length.');

  const metaJson = new TextDecoder().decode(new Uint8Array(plainBuf, 4, metaLen));
  const metadata = JSON.parse(metaJson) as VaultMetadata;
  const rawFileBytes = plainBuf.slice(4 + metaLen);
  return {
    blob: new Blob([rawFileBytes], { type: metadata.type || 'application/octet-stream' }),
    metadata,
    header,
  };
}

export async function sha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return bytesToHex(new Uint8Array(hash)).toLowerCase();
}
