import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const GENERATED_IMAGES_DIR = path.resolve(__dirname, '..', '.data', 'generated_images');
const MAX_STORED_IMAGES = 5000;
const MAX_TOTAL_IMAGE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
const MAX_SINGLE_IMAGE_BYTES = 15 * 1024 * 1024; // 15 MB

const SAFE_IMAGE_ID_REGEX = /^gi_[a-zA-Z0-9_-]{8,64}$/;

export type AllowedImageMime = 'image/png' | 'image/jpeg' | 'image/webp';

export interface GeneratedImageMetadata {
  id: string;
  filename: string;
  mimeType: AllowedImageMime;
  size: number;
  width: number;
  height: number;
  prompt: string;
  summary: string;
  model: string;
  downloadToken: string;
  isEdit: boolean;
  parentImageId?: string;
  createdAt: number;
}

export interface StoredGeneratedImageRecord extends GeneratedImageMetadata {
  ownerUid: string | null;
  visitorSid: string | null;
  conversationKey: string | null;
  binaryFileName: string;
}

const imageMetaCache = new Map<string, StoredGeneratedImageRecord>();
const MAX_META_CACHE_ENTRIES = 128;
let trackedImageCount: number | null = null;
let trackedTotalBytes = 0;

function ensureStorageDir(): void {
  if (!fs.existsSync(GENERATED_IMAGES_DIR)) {
    fs.mkdirSync(GENERATED_IMAGES_DIR, { recursive: true, mode: 0o700 });
  }
}

export function isValidGeneratedImageId(id: string): boolean {
  return SAFE_IMAGE_ID_REGEX.test(id);
}

function resolveSafePath(fileName: string): string | null {
  if (
    !fileName ||
    fileName.includes('..') ||
    fileName.includes('/') ||
    fileName.includes('\\') ||
    fileName.includes('\0')
  ) {
    return null;
  }
  const resolved = path.resolve(GENERATED_IMAGES_DIR, fileName);
  if (!resolved.startsWith(GENERATED_IMAGES_DIR + path.sep)) {
    return null;
  }
  try {
    if (fs.existsSync(resolved)) {
      const realBase = fs.realpathSync(GENERATED_IMAGES_DIR);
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

function cacheMetaRecord(record: StoredGeneratedImageRecord): void {
  if (imageMetaCache.has(record.id)) {
    imageMetaCache.delete(record.id);
  } else if (imageMetaCache.size >= MAX_META_CACHE_ENTRIES) {
    const oldest = imageMetaCache.keys().next().value;
    if (oldest) imageMetaCache.delete(oldest);
  }
  imageMetaCache.set(record.id, record);
}

export function detectImageMimeFromBytes(buf: Buffer): AllowedImageMime | null {
  if (!buf || buf.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: RIFF....WEBP
  if (
    buf.slice(0, 4).toString('ascii') === 'RIFF' &&
    buf.slice(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function readImageDimensions(
  buf: Buffer,
  mimeType: AllowedImageMime,
): { width: number; height: number } {
  try {
    if (mimeType === 'image/png' && buf.length >= 24) {
      const width = buf.readUInt32BE(16);
      const height = buf.readUInt32BE(20);
      if (width > 0 && width <= 16384 && height > 0 && height <= 16384) {
        return { width, height };
      }
    }
    if (mimeType === 'image/jpeg') {
      let offset = 2;
      while (offset + 9 < buf.length) {
        if (buf[offset] !== 0xff) break;
        const marker = buf[offset + 1];
        if (marker === 0xd9 || marker === 0xda) break;
        const length = buf.readUInt16BE(offset + 2);
        if (length < 2) break;
        if (
          marker === 0xc0 ||
          marker === 0xc1 ||
          marker === 0xc2
        ) {
          const height = buf.readUInt16BE(offset + 5);
          const width = buf.readUInt16BE(offset + 7);
          if (width > 0 && width <= 16384 && height > 0 && height <= 16384) {
            return { width, height };
          }
          break;
        }
        offset += 2 + length;
      }
    }
    if (mimeType === 'image/webp' && buf.length >= 30) {
      const chunkHeader = buf.slice(12, 16).toString('ascii');
      if (chunkHeader === 'VP8X' && buf.length >= 30) {
        const width = 1 + buf.readUIntLE(24, 3);
        const height = 1 + buf.readUIntLE(27, 3);
        if (width > 0 && width <= 16384 && height > 0 && height <= 16384) {
          return { width, height };
        }
      } else if (chunkHeader === 'VP8L' && buf.length >= 25) {
        const bits = buf.readUInt32LE(21);
        const width = (bits & 0x3fff) + 1;
        const height = ((bits >> 14) & 0x3fff) + 1;
        if (width > 0 && width <= 16384 && height > 0 && height <= 16384) {
          return { width, height };
        }
      }
    }
  } catch {
    // ignore malformed headers
  }
  return { width: 1024, height: 1024 };
}

function extForMime(mime: AllowedImageMime): string {
  switch (mime) {
    case 'image/png':
      return 'png';
    case 'image/webp':
      return 'webp';
    default:
      return 'jpg';
  }
}

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'yo', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

function transliterateForFilename(input: string): string {
  return input
    .toLowerCase()
    .split('')
    .map((ch) => (ch in CYRILLIC_TO_LATIN ? CYRILLIC_TO_LATIN[ch] : ch))
    .join('');
}

export function sanitizeImageFilename(rawTitle: string, mimeType: AllowedImageMime): string {
  const ext = extForMime(mimeType);
  const latin = transliterateForFilename(rawTitle || 'codex-image');
  const base = latin
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'codex-image';
  return `${base}.${ext}`;
}

export function toPublicImageMetadata(
  record: StoredGeneratedImageRecord,
): GeneratedImageMetadata {
  return {
    id: record.id,
    filename: record.filename,
    mimeType: record.mimeType,
    size: record.size,
    width: record.width,
    height: record.height,
    prompt: record.prompt,
    summary: record.summary,
    model: record.model,
    downloadToken: record.downloadToken,
    isEdit: record.isEdit,
    ...(record.parentImageId ? { parentImageId: record.parentImageId } : {}),
    createdAt: record.createdAt,
  };
}

export function generateImageId(): string {
  return `gi_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
}

export function generateImageToken(): string {
  return crypto.randomBytes(16).toString('hex');
}

function pruneOldImagesIfNeeded(addedBytes = 0): void {
  try {
    ensureStorageDir();
    if (trackedImageCount !== null) {
      trackedImageCount += 1;
      trackedTotalBytes += addedBytes;
      if (trackedImageCount <= MAX_STORED_IMAGES && trackedTotalBytes <= MAX_TOTAL_IMAGE_BYTES) {
        return;
      }
    }
    const entries = fs.readdirSync(GENERATED_IMAGES_DIR).filter((f) => f.endsWith('.meta.json'));
    const records: Array<{
      id: string;
      metaName: string;
      binName: string;
      createdAt: number;
      size: number;
    }> = [];
    for (const name of entries) {
      const metaPath = resolveSafePath(name);
      if (!metaPath) continue;
      try {
        const rec = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as StoredGeneratedImageRecord;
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
      if (
        remainingCount <= MAX_STORED_IMAGES - 15 &&
        remainingBytes <= MAX_TOTAL_IMAGE_BYTES * 0.85
      ) {
        break;
      }
      const mp = resolveSafePath(item.metaName);
      const bp = resolveSafePath(item.binName);
      if (mp) {
        try {
          fs.unlinkSync(mp);
        } catch {
          // ignore
        }
      }
      if (bp) {
        try {
          fs.unlinkSync(bp);
        } catch {
          // ignore
        }
      }
      imageMetaCache.delete(item.id);
      remainingCount -= 1;
      remainingBytes -= item.size;
    }
    trackedImageCount = remainingCount;
    trackedTotalBytes = remainingBytes;
  } catch {
    // ignore cleanup errors
  }
}

export function saveGeneratedImage(params: {
  buffer: Buffer;
  mimeType: AllowedImageMime;
  prompt: string;
  summary: string;
  model: string;
  ownerUid: string | null;
  visitorSid: string | null;
  conversationKey?: string | null;
  isEdit?: boolean;
  parentImageId?: string;
}): StoredGeneratedImageRecord {
  if (!params.buffer || params.buffer.length === 0 || params.buffer.length > MAX_SINGLE_IMAGE_BYTES) {
    throw new Error('INVALID_IMAGE_SIZE');
  }
  const verifiedMime = detectImageMimeFromBytes(params.buffer);
  if (!verifiedMime) {
    throw new Error('INVALID_IMAGE_BYTES');
  }

  ensureStorageDir();
  const id = generateImageId();
  const downloadToken = generateImageToken();
  const dims = readImageDimensions(params.buffer, verifiedMime);
  const filename = sanitizeImageFilename(params.summary || params.prompt, verifiedMime);
  const binaryFileName = `${id}.bin`;
  const metaFileName = `${id}.meta.json`;

  const binPath = resolveSafePath(binaryFileName);
  const metaPath = resolveSafePath(metaFileName);
  if (!binPath || !metaPath) {
    throw new Error('INVALID_IMAGE_PATH');
  }

  const record: StoredGeneratedImageRecord = {
    id,
    filename,
    mimeType: verifiedMime,
    size: params.buffer.length,
    width: dims.width,
    height: dims.height,
    prompt: (params.prompt || '').trim().slice(0, 1200),
    summary: (params.summary || 'Сгенерированное изображение').trim().slice(0, 220),
    model: (params.model || '@cf/black-forest-labs/flux-1-schnell').trim().slice(0, 100),
    downloadToken,
    isEdit: Boolean(params.isEdit),
    ...(params.parentImageId && isValidGeneratedImageId(params.parentImageId)
      ? { parentImageId: params.parentImageId }
      : {}),
    ownerUid: params.ownerUid,
    visitorSid: params.visitorSid,
    conversationKey: params.conversationKey ?? null,
    createdAt: Date.now(),
    binaryFileName,
  };

  fs.writeFileSync(binPath, params.buffer);
  fs.writeFileSync(metaPath, JSON.stringify(record), 'utf8');
  cacheMetaRecord(record);
  pruneOldImagesIfNeeded(params.buffer.length);
  return record;
}

export function loadGeneratedImageMeta(id: string): StoredGeneratedImageRecord | null {
  if (!isValidGeneratedImageId(id)) return null;
  const cached = imageMetaCache.get(id);
  if (cached) {
    cacheMetaRecord(cached);
    return cached;
  }
  const metaPath = resolveSafePath(`${id}.meta.json`);
  if (!metaPath || !fs.existsSync(metaPath)) return null;
  try {
    const raw = fs.readFileSync(metaPath, 'utf8');
    const parsed = JSON.parse(raw) as StoredGeneratedImageRecord;
    if (!parsed || parsed.id !== id) return null;
    cacheMetaRecord(parsed);
    return parsed;
  } catch {
    return null;
  }
}

export function loadGeneratedImageBuffer(record: StoredGeneratedImageRecord): Buffer | null {
  const binPath = resolveSafePath(record.binaryFileName);
  if (!binPath || !fs.existsSync(binPath)) return null;
  try {
    return fs.readFileSync(binPath);
  } catch {
    return null;
  }
}

export async function loadGeneratedImageBufferAsync(
  record: StoredGeneratedImageRecord,
): Promise<Buffer | null> {
  const binPath = resolveSafePath(record.binaryFileName);
  if (!binPath) return null;
  try {
    return await fs.promises.readFile(binPath);
  } catch {
    return null;
  }
}

export function canAccessGeneratedImage(
  record: StoredGeneratedImageRecord,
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
    const b = Buffer.from(access.visitorSid);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }
  return false;
}
