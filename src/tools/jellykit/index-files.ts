import type { ToolDefinition } from '../../core/types';

export const filesSuiteTools: ToolDefinition[] = [
  {
    id: 'zip-archive-studio',
    number: 55,
    title: 'ZIP Archive Creator & Extractor',
    shortDesc:
      'Create DEFLATE 0–9 ZIP bundles from files, folders, or inline text, and open existing .zip archives to browse trees, preview files, and extract cleanly in browser RAM.',
    category: 'files',
    tags: ['zip', 'archive', 'compress', 'extract', 'files'],
    icon: 'FolderArchive',
    models: [],
    usesWebGPU: false,
    worksOfflineInstant: true,
    load: () => import('./files/zip-archive-studio/ZipArchiveStudioTool'),
  },
  {
    id: 'hex-magic-inspector',
    number: 56,
    title: 'Hex Viewer & Magic-Bytes Inspector',
    shortDesc:
      'Detect 34+ file signatures, catch extension mismatches, measure Shannon entropy, paginate 16-byte Hex+ASCII slices, search bytes, and extract printable strings.',
    category: 'files',
    tags: ['hex', 'binary', 'magic-bytes', 'entropy', 'strings'],
    icon: 'Binary',
    models: [],
    usesWebGPU: false,
    worksOfflineInstant: true,
    load: () => import('./files/hex-magic-inspector/HexMagicInspectorTool'),
  },
  {
    id: 'file-vault-aes',
    number: 57,
    title: 'AES-256-GCM File Encryptor & Decryptor',
    shortDesc:
      'Encrypt and decrypt any file strictly in RAM using Web Crypto PBKDF2-SHA256 and AES-256-GCM inside authenticated portable .wkenc containers with hidden metadata.',
    category: 'files',
    tags: ['encrypt', 'decrypt', 'aes', 'security', 'vault'],
    icon: 'Lock',
    models: [],
    usesWebGPU: false,
    worksOfflineInstant: true,
    load: () => import('./files/file-vault-aes/FileVaultAesTool'),
  },
  {
    id: 'file-checksum-dxf',
    number: 58,
    title: 'Hash Checksum, Duplicates & DXF Viewer',
    shortDesc:
      'Compute SHA-256, SHA-512, SHA-1 & CRC32 checksums, verify downloads, group byte-identical duplicate files, and view 2D ASCII CAD .dxf drawings with SVG/PNG export.',
    category: 'files',
    tags: ['hash', 'sha256', 'duplicates', 'dxf', 'cad'],
    icon: 'Fingerprint',
    models: [],
    usesWebGPU: false,
    worksOfflineInstant: true,
    load: () => import('./files/file-checksum-dxf/FileChecksumDxfTool'),
  },
];
