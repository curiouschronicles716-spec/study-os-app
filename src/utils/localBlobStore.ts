export const MAX_MEDIA_FILE_BYTES = 500 * 1024 * 1024; // 500 MB
export const MEDIA_SERIALIZE_PREFIX = 'media-v1:';

export interface MediaAttachment {
  id: string;
  kind: 'image' | 'pdf' | 'file';
  name: string;
  mimeType: string;
  size: number;
  url: string;
}

interface StoredBlobRecord {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: number;
  blob: Blob;
}

const DB_NAME = 'study_os_media_db';
const DB_VERSION = 1;
const STORE_NAME = 'blobs';

const objectUrlCache = new Map<string, string>();
let dbPromise: Promise<IDBDatabase> | null = null;

function openMediaDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment'));
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error('Failed to open media storage'));
      };
    });
  }
  return dbPromise;
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function inferMediaKind(mimeType: string, nameOrUrl: string): 'image' | 'pdf' | 'file' {
  const mime = (mimeType || '').toLowerCase();
  const low = (nameOrUrl || '').toLowerCase();
  if (mime.includes('pdf') || /\.pdf($|\?)/i.test(low) || low.startsWith('data:application/pdf')) {
    return 'pdf';
  }
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|svg)($|\?)/i.test(low) || low.startsWith('data:image/')) {
    return 'image';
  }
  return 'file';
}

export async function saveFileToLocalStore(
  file: Blob,
  name = 'attachment',
  mimeType?: string
): Promise<string> {
  if (file.size > MAX_MEDIA_FILE_BYTES) {
    throw new Error('ফাইলটি ৫০০ MB সীমার বেশি / File exceeds 500 MB limit.');
  }
  const db = await openMediaDb();
  const id = `m_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const effectiveMime = mimeType || file.type || 'application/octet-stream';
  const record: StoredBlobRecord = {
    id,
    name,
    mimeType: effectiveMime,
    size: file.size,
    createdAt: Date.now(),
    blob: file,
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save file locally'));
  });
  return `idb://${id}`;
}

export async function getLocalBlobRecord(uri: string): Promise<StoredBlobRecord | null> {
  if (!uri.startsWith('idb://')) return null;
  const id = uri.slice('idb://'.length);
  if (!id) return null;
  try {
    const db = await openMediaDb();
    return await new Promise<StoredBlobRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve((req.result as StoredBlobRecord | undefined) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function resolveMediaUrl(url: string): Promise<string> {
  if (!url) return '';
  if (!url.startsWith('idb://')) return url;
  const cached = objectUrlCache.get(url);
  if (cached) return cached;
  const rec = await getLocalBlobRecord(url);
  if (!rec?.blob) return '';
  const blobUrl = URL.createObjectURL(rec.blob);
  objectUrlCache.set(url, blobUrl);
  return blobUrl;
}

export async function getMediaBlobForDownload(
  url: string,
  fallbackName = 'document',
  fallbackMime = 'application/octet-stream'
): Promise<{ blob: Blob; name: string; mimeType: string } | null> {
  if (!url) return null;
  if (url.startsWith('idb://')) {
    const rec = await getLocalBlobRecord(url);
    if (!rec?.blob) return null;
    return {
      blob: rec.blob,
      name: rec.name || fallbackName,
      mimeType: rec.mimeType || rec.blob.type || fallbackMime,
    };
  }
  if (url.startsWith('data:')) {
    try {
      const commaIdx = url.indexOf(',');
      if (commaIdx > 0) {
        const meta = url.slice(5, commaIdx);
        const payload = url.slice(commaIdx + 1);
        const mimeMatch = /^([^;]+)/.exec(meta);
        const mimeType = (mimeMatch?.[1] || fallbackMime).trim() || fallbackMime;
        if (/;base64/i.test(meta)) {
          const bin = atob(payload.replace(/\s+/g, ''));
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
          }
          return {
            blob: new Blob([bytes], { type: mimeType }),
            name: fallbackName,
            mimeType,
          };
        }
        const decodedText = decodeURIComponent(payload);
        return {
          blob: new Blob([decodedText], { type: mimeType }),
          name: fallbackName,
          mimeType,
        };
      }
    } catch {
      // fall through to fetch
    }
  }
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return {
      blob,
      name: fallbackName,
      mimeType: blob.type || fallbackMime,
    };
  } catch {
    return null;
  }
}

export async function deleteLocalBlobByUri(uri: string): Promise<void> {
  if (!uri || !uri.startsWith('idb://')) return;
  const cached = objectUrlCache.get(uri);
  if (cached) {
    URL.revokeObjectURL(cached);
    objectUrlCache.delete(uri);
  }
  const id = uri.slice('idb://'.length);
  if (!id) return;
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore cleanup failure
  }
}

export function parseMediaAttachments(raw: string | null | undefined, fallbackTitle = ''): MediaAttachment[] {
  const str = String(raw || '').trim();
  if (!str) return [];

  const normalizeItem = (item: Partial<MediaAttachment>, idx: number): MediaAttachment | null => {
    const url = String(item.url || '').trim();
    if (!url) return null;
    const name = String(item.name || fallbackTitle || `Attachment ${idx + 1}`);
    const mimeType = String(item.mimeType || '');
    const kind =
      item.kind === 'image' || item.kind === 'pdf' || item.kind === 'file'
        ? item.kind
        : inferMediaKind(mimeType, `${name} ${url}`);
    return {
      id: String(item.id || `att_${idx}`),
      kind,
      name,
      mimeType: mimeType || (kind === 'pdf' ? 'application/pdf' : kind === 'image' ? 'image/jpeg' : 'application/octet-stream'),
      size: Number(item.size || 0),
      url,
    };
  };

  if (str.startsWith(MEDIA_SERIALIZE_PREFIX)) {
    try {
      const arr = JSON.parse(str.slice(MEDIA_SERIALIZE_PREFIX.length));
      if (Array.isArray(arr)) {
        return arr.map((x, idx) => normalizeItem(x, idx)).filter((x): x is MediaAttachment => Boolean(x));
      }
    } catch {
      return [];
    }
  }

  if (str.startsWith('[{')) {
    try {
      const arr = JSON.parse(str);
      if (Array.isArray(arr)) {
        return arr.map((x, idx) => normalizeItem(x, idx)).filter((x): x is MediaAttachment => Boolean(x));
      }
    } catch {
      // fall through
    }
  }

  // Legacy single string (data:, idb://, /api/uploads/..., or http link)
  if (/^https?:\/\//i.test(str) && !str.startsWith('idb://') && !str.startsWith('data:')) {
    const low = str.toLowerCase();
    const isDirectPdf = /\.pdf($|\?)/i.test(low);
    const isDirectImage = /\.(png|jpe?g|webp|gif)($|\?)/i.test(low);
    if (!isDirectPdf && !isDirectImage) {
      return [];
    }
  }

  const single = normalizeItem({ url: str, name: fallbackTitle || 'Attachment' }, 0);
  return single ? [single] : [];
}

export function serializeMediaAttachments(items: MediaAttachment[]): string {
  const valid = items.filter((i) => Boolean(i.url));
  if (valid.length === 0) return '';
  return `${MEDIA_SERIALIZE_PREFIX}${JSON.stringify(valid)}`;
}

export async function deleteMediaBlobsFromRaw(raw: string | null | undefined): Promise<void> {
  const list = parseMediaAttachments(raw);
  await Promise.all(list.map((item) => deleteLocalBlobByUri(item.url)));
}

export async function getLocalBlobStats(): Promise<{ count: number; totalBytes: number }> {
  try {
    const db = await openMediaDb();
    return await new Promise<{ count: number; totalBytes: number }>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const list = (req.result as StoredBlobRecord[] | undefined) || [];
        let totalBytes = 0;
        for (const item of list) {
          totalBytes += Number(item.size || item.blob?.size || 0);
        }
        resolve({ count: list.length, totalBytes });
      };
      req.onerror = () => resolve({ count: 0, totalBytes: 0 });
    });
  } catch {
    return { count: 0, totalBytes: 0 };
  }
}

