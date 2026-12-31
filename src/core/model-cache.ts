import type { CachedModelEntry } from './types';

const DB_NAME = 'local-ai-studio-cache';
const DB_VERSION = 1;
const META_STORE = 'model-meta';
const BLOB_STORE = 'model-blobs';
const OPFS_DIR = 'local-ai-studio-models';

interface StoredMeta {
  id: string;
  label: string;
  hfId?: string;
  backend: 'opfs' | 'indexeddb';
  sizeBytes: number;
  mimeType: string;
  storedAt: number;
  task?: string;
  metadata?: Record<string, unknown>;
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser context.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(META_STORE)) {
        db.createObjectStore(META_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(BLOB_STORE)) {
        db.createObjectStore(BLOB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB cache'));
  });
}

function txDone<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB operation failed'));
  });
}

function safeFileName(id: string): string {
  return id.replace(/[^a-zA-Z0-9._-]/g, '_');
}

async function getOpfsDir(): Promise<FileSystemDirectoryHandle | null> {
  try {
    if (!navigator.storage?.getDirectory) return null;
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(OPFS_DIR, { create: true });
  } catch {
    return null;
  }
}

export async function putCachedModel(
  id: string,
  blob: Blob,
  meta: {
    label: string;
    hfId?: string;
    task?: string;
    metadata?: Record<string, unknown>;
    preferOpfs?: boolean;
  }
): Promise<CachedModelEntry> {
  const preferOpfs = meta.preferOpfs ?? true;
  let backend: 'opfs' | 'indexeddb' = 'indexeddb';

  if (preferOpfs) {
    const dir = await getOpfsDir();
    if (dir) {
      try {
        const handle = await dir.getFileHandle(safeFileName(id), { create: true });
        const writable = await handle.createWritable();
        await writable.write(blob);
        await writable.close();
        backend = 'opfs';
      } catch {
        backend = 'indexeddb';
      }
    }
  }

  const db = await openDB();
  try {
    if (backend === 'indexeddb') {
      const tx = db.transaction(BLOB_STORE, 'readwrite');
      await txDone(tx.objectStore(BLOB_STORE).put({ id, blob }));
    }

    const record: StoredMeta = {
      id,
      label: meta.label,
      hfId: meta.hfId,
      backend,
      sizeBytes: blob.size,
      mimeType: blob.type || 'application/octet-stream',
      storedAt: Date.now(),
      task: meta.task,
      metadata: meta.metadata,
    };

    const metaTx = db.transaction(META_STORE, 'readwrite');
    await txDone(metaTx.objectStore(META_STORE).put(record));
    return record;
  } finally {
    db.close();
  }
}

export async function recordExternalModelCache(entry: Omit<CachedModelEntry, 'storedAt'>): Promise<CachedModelEntry> {
  const db = await openDB();
  try {
    const record: StoredMeta = {
      ...entry,
      storedAt: Date.now(),
    };
    const metaTx = db.transaction(META_STORE, 'readwrite');
    await txDone(metaTx.objectStore(META_STORE).put(record));
    return record;
  } finally {
    db.close();
  }
}

export async function getCachedModel(id: string): Promise<{ blob: Blob; meta: CachedModelEntry } | null> {
  const db = await openDB();
  try {
    const metaTx = db.transaction(META_STORE, 'readonly');
    const meta = (await txDone(metaTx.objectStore(META_STORE).get(id))) as StoredMeta | undefined;
    if (!meta) return null;

    if (meta.backend === 'opfs') {
      const dir = await getOpfsDir();
      if (dir) {
        try {
          const handle = await dir.getFileHandle(safeFileName(id));
          const file = await handle.getFile();
          return { blob: file, meta };
        } catch {
          return null;
        }
      }
      return null;
    }

    const blobTx = db.transaction(BLOB_STORE, 'readonly');
    const row = (await txDone(blobTx.objectStore(BLOB_STORE).get(id))) as { id: string; blob: Blob } | undefined;
    if (!row?.blob) return null;
    return { blob: row.blob, meta };
  } finally {
    db.close();
  }
}

export async function listCachedModels(): Promise<CachedModelEntry[]> {
  try {
    const db = await openDB();
    try {
      const metaTx = db.transaction(META_STORE, 'readonly');
      const entries = (await txDone(metaTx.objectStore(META_STORE).getAll())) as StoredMeta[];
      return entries.sort((a, b) => b.storedAt - a.storedAt);
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

export async function getTotalCachedBytes(): Promise<number> {
  const entries = await listCachedModels();
  let total = entries.reduce((sum, e) => sum + (e.sizeBytes || 0), 0);

  // Also include HuggingFace Transformers Cache API storage if present
  try {
    if ('caches' in window) {
      const names = await caches.keys();
      for (const name of names) {
        if (name.includes('transformers') || name.includes('onnx')) {
          const cache = await caches.open(name);
          const keys = await cache.keys();
          for (const req of keys) {
            const res = await cache.match(req);
            const len = res?.headers.get('content-length');
            if (len) total += Number(len) || 0;
          }
        }
      }
    }
  } catch {
    /* ignore */
  }
  return total;
}

export async function deleteCachedModel(id: string): Promise<void> {
  const db = await openDB();
  try {
    const metaTx = db.transaction(META_STORE, 'readonly');
    const meta = (await txDone(metaTx.objectStore(META_STORE).get(id))) as StoredMeta | undefined;

    if (meta?.backend === 'opfs') {
      const dir = await getOpfsDir();
      if (dir) {
        try {
          await dir.removeEntry(safeFileName(id));
        } catch {
          /* ignore */
        }
      }
    }

    const delMetaTx = db.transaction(META_STORE, 'readwrite');
    await txDone(delMetaTx.objectStore(META_STORE).delete(id));

    const delBlobTx = db.transaction(BLOB_STORE, 'readwrite');
    await txDone(delBlobTx.objectStore(BLOB_STORE).delete(id));
  } finally {
    db.close();
  }
}

export async function clearAllCachedModels(): Promise<void> {
  const entries = await listCachedModels();
  const dir = await getOpfsDir();
  if (dir) {
    for (const entry of entries) {
      if (entry.backend === 'opfs') {
        try {
          await dir.removeEntry(safeFileName(entry.id));
        } catch {
          /* ignore */
        }
      }
    }
  }

  try {
    const db = await openDB();
    try {
      await txDone(db.transaction(META_STORE, 'readwrite').objectStore(META_STORE).clear());
      await txDone(db.transaction(BLOB_STORE, 'readwrite').objectStore(BLOB_STORE).clear());
    } finally {
      db.close();
    }
  } catch {
    /* ignore */
  }

  try {
    if ('caches' in window) {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((n) => n.includes('transformers') || n.includes('onnx'))
          .map((n) => caches.delete(n))
      );
    }
  } catch {
    /* ignore */
  }
}

export async function inspectTransformersCache(): Promise<{ cacheName: string; entryCount: number; estimatedMB: number }[]> {
  if (typeof window === 'undefined' || !('caches' in window)) return [];
  const results: { cacheName: string; entryCount: number; estimatedMB: number }[] = [];
  try {
    const names = await caches.keys();
    for (const name of names) {
      if (!name.includes('transformers') && !name.includes('onnx')) continue;
      const cache = await caches.open(name);
      const keys = await cache.keys();
      let bytes = 0;
      for (const req of keys) {
        const res = await cache.match(req);
        const len = res?.headers.get('content-length');
        if (len) bytes += Number(len) || 0;
      }
      results.push({
        cacheName: name,
        entryCount: keys.length,
        estimatedMB: Math.round((bytes / (1024 * 1024)) * 10) / 10,
      });
    }
  } catch {
    /* ignore */
  }
  return results;
}
