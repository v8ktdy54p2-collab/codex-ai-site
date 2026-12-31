import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '..', '.data');
const QUOTA_FILE = path.join(DATA_DIR, 'image_quotas.json');
const DEFAULT_DAILY_LIMIT_PER_USER = 50;
const MAX_STORED_DAYS = 7;
const MAX_ENTRIES_PER_DAY = 5000;

type QuotaStore = Record<string, Record<string, number>>;

let memoryStore: QuotaStore | null = null;
const inFlightReservations = new Map<string, number>();

export function getPerUserDailyImageLimit(): number {
  const raw = (process.env.IMAGE_DAILY_LIMIT_PER_USER || '').trim();
  if (!raw) return DEFAULT_DAILY_LIMIT_PER_USER;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_DAILY_LIMIT_PER_USER;
  return Math.min(parsed, 10000);
}

export function getUtcDayKey(nowMs: number = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function hashIdentity(prefix: string, raw: string): string {
  const digest = crypto.createHash('sha256').update(`${prefix}:${raw}`).digest('hex').slice(0, 24);
  return `${prefix}_${digest}`;
}

export function resolveImageQuotaKey(params: {
  ownerUid: string | null;
  visitorSid: string | null;
  clientIp: string | null;
}): string {
  if (params.ownerUid && params.ownerUid.trim()) {
    return hashIdentity('u', params.ownerUid.trim());
  }
  if (params.visitorSid && params.visitorSid.trim()) {
    return hashIdentity('s', params.visitorSid.trim());
  }
  const ip = (params.clientIp || 'unknown').trim() || 'unknown';
  return hashIdentity('i', ip);
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
}

function loadStore(): QuotaStore {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(QUOTA_FILE)) {
      const raw = fs.readFileSync(QUOTA_FILE, 'utf8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        memoryStore = parsed as QuotaStore;
        return memoryStore;
      }
    }
  } catch {
    // Corrupted file fallback: start fresh in memory
  }
  memoryStore = {};
  return memoryStore;
}

function pruneStore(store: QuotaStore): void {
  const dayKeys = Object.keys(store).sort();
  while (dayKeys.length > MAX_STORED_DAYS) {
    const oldest = dayKeys.shift();
    if (oldest) delete store[oldest];
  }
  for (const day of Object.keys(store)) {
    const bucket = store[day];
    if (!bucket || typeof bucket !== 'object') {
      delete store[day];
      continue;
    }
    const keys = Object.keys(bucket);
    if (keys.length > MAX_ENTRIES_PER_DAY) {
      const removeCount = keys.length - MAX_ENTRIES_PER_DAY;
      for (let i = 0; i < removeCount; i++) {
        delete bucket[keys[i]];
      }
    }
  }
}

function saveStore(store: QuotaStore): void {
  try {
    ensureDataDir();
    pruneStore(store);
    const tmpPath = `${QUOTA_FILE}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(store), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, QUOTA_FILE);
  } catch (err) {
    console.warn('[image-quota] failed to persist quota file:', err instanceof Error ? err.message : 'error');
  }
}

export interface QuotaReservation {
  allowed: boolean;
  used: number;
  limit: number;
  remaining: number;
  dayKey: string;
  commit: () => void;
  release: () => void;
}

export function reserveUserImageQuota(params: {
  ownerUid: string | null;
  visitorSid: string | null;
  clientIp: string | null;
}): QuotaReservation {
  const limit = getPerUserDailyImageLimit();
  const dayKey = getUtcDayKey();

  // 0 explicitly disables per-user limit
  if (limit === 0) {
    return {
      allowed: true,
      used: 0,
      limit: 0,
      remaining: Number.POSITIVE_INFINITY,
      dayKey,
      commit: () => {},
      release: () => {},
    };
  }

  const store = loadStore();
  const bucket = store[dayKey] ?? (store[dayKey] = {});
  const userKey = resolveImageQuotaKey(params);
  const flightKey = `${dayKey}:${userKey}`;

  const used = typeof bucket[userKey] === 'number' && bucket[userKey] >= 0 ? bucket[userKey] : 0;
  const pending = inFlightReservations.get(flightKey) ?? 0;

  if (used + pending >= limit) {
    return {
      allowed: false,
      used,
      limit,
      remaining: 0,
      dayKey,
      commit: () => {},
      release: () => {},
    };
  }

  inFlightReservations.set(flightKey, pending + 1);
  let finalized = false;

  const releasePending = () => {
    const cur = inFlightReservations.get(flightKey) ?? 0;
    if (cur <= 1) {
      inFlightReservations.delete(flightKey);
    } else {
      inFlightReservations.set(flightKey, cur - 1);
    }
  };

  return {
    allowed: true,
    used,
    limit,
    remaining: Math.max(0, limit - used - pending - 1),
    dayKey,
    commit: () => {
      if (finalized) return;
      finalized = true;
      releasePending();
      const targetBucket = store[dayKey] ?? (store[dayKey] = {});
      targetBucket[userKey] = (typeof targetBucket[userKey] === 'number' ? targetBucket[userKey] : 0) + 1;
      saveStore(store);
    },
    release: () => {
      if (finalized) return;
      finalized = true;
      releasePending();
    },
  };
}
