import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import type {
  FileBlueprint,
  GeneratedFileFormat,
  GeneratedFileMetadata,
  StoredGeneratedFileRecord,
} from './fileTypes.ts';
import { FILE_FORMAT_META, sanitizeDownloadFilename } from './fileTypes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const GENERATED_FILES_DIR = path.resolve(__dirname, '..', '.data', 'generated_files');
const MAX_STORED_FILES = 400;
const MAX_TOTAL_STORAGE_BYTES = 250 * 1024 * 1024; // 250 MB

const SAFE_FILE_ID_REGEX = /^gf_[a-zA-Z0-9_-]{8,64}$/;

function ensureStorageDir(): void {
  if (!fs.existsSync(GENERATED_FILES_DIR)) {
    fs.mkdirSync(GENERATED_FILES_DIR, { recursive: true, mode: 0o700 });
  }
}

export function isValidGeneratedFileId(id: string): boolean {
  return SAFE_FILE_ID_REGEX.test(id);
}

const fileMetaCache = new Map<string, StoredGeneratedFileRecord>();
const MAX_META_CACHE_ENTRIES = 128;
let trackedFileCount: number | null = null;
let trackedTotalBytes = 0;

function resolveSafePath(fileName: string): string | null {
  if (!fileName || fileName.includes('..') || fileName.includes('/') || fileName.includes('\\') || fileName.includes('\0')) {
    return null;
  }
  const resolved = path.resolve(GENERATED_FILES_DIR, fileName);
  if (!resolved.startsWith(GENERATED_FILES_DIR + path.sep)) {
    return null;
  }
  try {
    if (fs.existsSync(resolved)) {
      const realBase = fs.realpathSync(GENERATED_FILES_DIR);
      const realResolved = fs.realpathSync(resolved);
      if (!realResolved.startsWith(realBase + path.sep)) {
        return null;
      }
      return realResolved;
    }
  } catch {
    return null;
  }
  return resolved;
}

function cacheMetaRecord(record: StoredGeneratedFileRecord): void {
  if (fileMetaCache.has(record.id)) {
    fileMetaCache.delete(record.id);
  } else if (fileMetaCache.size >= MAX_META_CACHE_ENTRIES) {
    const oldest = fileMetaCache.keys().next().value;
    if (oldest) fileMetaCache.delete(oldest);
  }
  fileMetaCache.set(record.id, record);
}

export function toPublicMetadata(record: StoredGeneratedFileRecord): GeneratedFileMetadata {
  return {
    id: record.id,
    filename: record.filename,
    format: record.format,
    mimeType: record.mimeType,
    size: record.size,
    title: record.title,
    summary: record.summary,
    version: record.version,
    downloadToken: record.downloadToken,
    pageCount: record.pageCount,
    hasCharts: record.hasCharts,
    hasImages: record.hasImages,
    createdAt: record.createdAt,
    parentFileId: record.parentFileId,
  };
}

export function createContentDisposition(filename: string): string {
  const safeUtf8 = filename.replace(/[\r\n"]/g, '_');
  const asciiFallback = safeUtf8
    .replace(/[^\x20-\x7E]/g, '_')
    .replace(/["\\;]/g, '_')
    .slice(0, 120) || 'file';
  const encoded = encodeURIComponent(safeUtf8).replace(/['()*]/g, (ch) =>
    `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export function generateFileId(): string {
  return `gf_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
}

export function generateDownloadToken(): string {
  return crypto.randomBytes(16).toString('hex');
}

function pruneOldFilesIfNeeded(addedBytes = 0): void {
  try {
    ensureStorageDir();
    if (trackedFileCount !== null) {
      trackedFileCount += 1;
      trackedTotalBytes += addedBytes;
      if (trackedFileCount <= MAX_STORED_FILES && trackedTotalBytes <= MAX_TOTAL_STORAGE_BYTES) {
        return;
      }
    }
    const entries = fs.readdirSync(GENERATED_FILES_DIR).filter((f) => f.endsWith('.meta.json'));
    if (entries.length <= MAX_STORED_FILES) {
      let totalBytes = 0;
      for (const name of entries) {
        const metaPath = resolveSafePath(name);
        if (!metaPath) continue;
        try {
          const rec = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as StoredGeneratedFileRecord;
          totalBytes += Number(rec.size) || 0;
        } catch {
          // ignore
        }
      }
      trackedFileCount = entries.length;
      trackedTotalBytes = totalBytes;
      if (totalBytes <= MAX_TOTAL_STORAGE_BYTES) return;
    }

    const records: Array<{ id: string; metaName: string; binName: string; createdAt: number; size: number }> = [];
    for (const name of entries) {
      const metaPath = resolveSafePath(name);
      if (!metaPath) continue;
      try {
        const rec = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as StoredGeneratedFileRecord;
        records.push({
          id: rec.id || name.replace(/\.meta\.json$/, ''),
          metaName: name,
          binName: rec.binaryFileName || name.replace(/\.meta\.json$/, '.bin'),
          createdAt: Number(rec.createdAt) || 0,
          size: Number(rec.size) || 0,
        });
      } catch {
        records.push({
          id: name.replace(/\.meta\.json$/, ''),
          metaName: name,
          binName: name.replace(/\.meta\.json$/, '.bin'),
          createdAt: 0,
          size: 0,
        });
      }
    }

    records.sort((a, b) => a.createdAt - b.createdAt);
    let remainingCount = records.length;
    let remainingBytes = records.reduce((acc, r) => acc + r.size, 0);

    for (const item of records) {
      if (remainingCount <= MAX_STORED_FILES - 20 && remainingBytes <= MAX_TOTAL_STORAGE_BYTES * 0.85) {
        break;
      }
      const mp = resolveSafePath(item.metaName);
      const bp = resolveSafePath(item.binName);
      if (mp) {
        try { fs.unlinkSync(mp); } catch { /* ignore */ }
      }
      if (bp) {
        try { fs.unlinkSync(bp); } catch { /* ignore */ }
      }
      fileMetaCache.delete(item.id);
      remainingCount -= 1;
      remainingBytes -= item.size;
    }
    trackedFileCount = remainingCount;
    trackedTotalBytes = remainingBytes;
  } catch {
    // ignore cleanup errors
  }
}

export function saveGeneratedFile(params: {
  format: GeneratedFileFormat;
  filename: string;
  title: string;
  summary: string;
  buffer: Buffer;
  blueprint: FileBlueprint;
  pageCount: number;
  hasCharts: boolean;
  hasImages: boolean;
  ownerUid: string | null;
  visitorSid: string | null;
  conversationKey?: string | null;
  version?: number;
  parentFileId?: string;
}): StoredGeneratedFileRecord {
  ensureStorageDir();
  const id = generateFileId();
  const downloadToken = generateDownloadToken();
  const meta = FILE_FORMAT_META[params.format];
  const safeFilename = sanitizeDownloadFilename(params.filename, params.format);
  const binaryFileName = `${id}.bin`;
  const metaFileName = `${id}.meta.json`;

  const binPath = resolveSafePath(binaryFileName);
  const metaPath = resolveSafePath(metaFileName);
  if (!binPath || !metaPath) {
    throw new Error('Invalid generated file path');
  }

  const record: StoredGeneratedFileRecord = {
    id,
    filename: safeFilename,
    format: params.format,
    mimeType: meta.mimeType,
    size: params.buffer.length,
    title: (params.title || safeFilename).slice(0, 200),
    summary: (params.summary || '').slice(0, 400),
    version: Math.max(1, Math.min(999, Math.round(params.version ?? 1))),
    downloadToken,
    pageCount: Math.max(0, Math.min(1000, Math.round(params.pageCount))),
    hasCharts: Boolean(params.hasCharts),
    hasImages: Boolean(params.hasImages),
    ownerUid: params.ownerUid,
    visitorSid: params.visitorSid,
    conversationKey: params.conversationKey ?? null,
    createdAt: Date.now(),
    blueprint: params.blueprint,
    binaryFileName,
    ...(params.parentFileId ? { parentFileId: params.parentFileId } : {}),
  };

  fs.writeFileSync(binPath, params.buffer);
  fs.writeFileSync(metaPath, JSON.stringify(record), 'utf8');
  cacheMetaRecord(record);
  pruneOldFilesIfNeeded(params.buffer.length);
  return record;
}

export function loadGeneratedFileMeta(id: string): StoredGeneratedFileRecord | null {
  if (!isValidGeneratedFileId(id)) return null;
  const cached = fileMetaCache.get(id);
  if (cached) {
    // Refresh LRU order
    cacheMetaRecord(cached);
    return cached;
  }
  const metaPath = resolveSafePath(`${id}.meta.json`);
  if (!metaPath || !fs.existsSync(metaPath)) return null;
  try {
    const raw = fs.readFileSync(metaPath, 'utf8');
    const parsed = JSON.parse(raw) as StoredGeneratedFileRecord;
    if (!parsed || parsed.id !== id) return null;
    cacheMetaRecord(parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function loadGeneratedFileBuffer(record: StoredGeneratedFileRecord): Buffer | null {
  const binPath = resolveSafePath(record.binaryFileName);
  if (!binPath || !fs.existsSync(binPath)) return null;
  try {
    return fs.readFileSync(binPath);
  } catch {
    return null;
  }
}

export function canAccessGeneratedFile(
  record: StoredGeneratedFileRecord,
  access: {
    token?: string | null;
    verifiedUid?: string | null;
    visitorSid?: string | null;
  },
): boolean {
  if (access.token && record.downloadToken) {
    const a = Buffer.from(access.token);
    const b = Buffer.from(record.downloadToken);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }
  if (access.verifiedUid && record.ownerUid && access.verifiedUid === record.ownerUid) {
    return true;
  }
  if (access.visitorSid && record.visitorSid) {
    const a = Buffer.from(access.visitorSid);
    const b = Buffer.from(record.visitorSid);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }
  return false;
}
