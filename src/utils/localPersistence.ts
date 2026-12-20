import type { Conversation, MemoryItem } from '../types/chat';

const IDB_NAME = 'codex_ai_storage_v1';
const IDB_STORE = 'state';
const IDB_CHATS_KEY = 'conversations';
const IDB_ACTIVE_KEY = 'activeId';
const IDB_MEMORIES_KEY = 'memories';

let cachedDbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (cachedDbPromise) {
    return cachedDbPromise;
  }
  cachedDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          cachedDbPromise = null;
        };
        db.onclose = () => {
          cachedDbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        cachedDbPromise = null;
        resolve(null);
      };
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });
  return cachedDbPromise;
}

export async function saveConversationsToIndexedDb(conversations: Conversation[]): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(conversations, IDB_CHATS_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      cachedDbPromise = null;
      resolve();
    }
  });
}

export async function loadConversationsFromIndexedDb(): Promise<Conversation[] | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_CHATS_KEY);
      req.onsuccess = () => {
        resolve(Array.isArray(req.result) ? (req.result as Conversation[]) : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });
}

export async function saveActiveIdToIndexedDb(activeId: string | null): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      if (activeId) {
        tx.objectStore(IDB_STORE).put(activeId, IDB_ACTIVE_KEY);
      } else {
        tx.objectStore(IDB_STORE).delete(IDB_ACTIVE_KEY);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      cachedDbPromise = null;
      resolve();
    }
  });
}

export async function loadActiveIdFromIndexedDb(): Promise<string | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_ACTIVE_KEY);
      req.onsuccess = () => {
        resolve(typeof req.result === 'string' ? req.result : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });
}

export async function saveMemoriesToIndexedDb(memories: MemoryItem[]): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(memories, IDB_MEMORIES_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      cachedDbPromise = null;
      resolve();
    }
  });
}

export async function loadMemoriesFromIndexedDb(): Promise<MemoryItem[] | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_MEMORIES_KEY);
      req.onsuccess = () => {
        resolve(Array.isArray(req.result) ? (req.result as MemoryItem[]) : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });
}

const IDB_AUTH_MIRROR_KEY = 'firebaseAuthMirror';
const CACHE_AUTH_NAME = 'codex_auth_mirror_v1';
const CACHE_AUTH_URL = '/__codex_auth_mirror_v1__.json';
const FIREBASE_IDB_NAME = 'firebaseLocalStorageDb';
const FIREBASE_IDB_STORE = 'firebaseLocalStorage';

interface AuthMirrorEntry {
  key: string;
  value: string;
}

let lastSyncedCookieDigest = '';

function isValidAuthEntry(entry: unknown): entry is AuthMirrorEntry {
  return (
    Boolean(entry) &&
    typeof entry === 'object' &&
    typeof (entry as AuthMirrorEntry).key === 'string' &&
    (entry as AuthMirrorEntry).key.startsWith('firebase:authUser:') &&
    typeof (entry as AuthMirrorEntry).value === 'string' &&
    (entry as AuthMirrorEntry).value.length > 20
  );
}

function collectEntriesFromLocalStorage(): AuthMirrorEntry[] {
  if (typeof localStorage === 'undefined') return [];
  const entries: AuthMirrorEntry[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith('firebase:authUser:')) {
        const value = localStorage.getItem(key);
        if (value && value.length > 20) {
          entries.push({ key, value });
        }
      }
    }
  } catch {
    return [];
  }
  return entries;
}

async function writeEntriesToFirebaseIdb(entries: AuthMirrorEntry[]): Promise<void> {
  if (typeof indexedDB === 'undefined' || entries.length === 0) return;
  await new Promise<void>((resolve) => {
    try {
      const req = indexedDB.open(FIREBASE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(FIREBASE_IDB_STORE)) {
          db.createObjectStore(FIREBASE_IDB_STORE, { keyPath: 'fbase_key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          if (!db.objectStoreNames.contains(FIREBASE_IDB_STORE)) {
            db.close();
            resolve();
            return;
          }
          const tx = db.transaction(FIREBASE_IDB_STORE, 'readwrite');
          const store = tx.objectStore(FIREBASE_IDB_STORE);
          for (const entry of entries) {
            try {
              store.put({
                fbase_key: entry.key,
                value: JSON.parse(entry.value),
              });
            } catch {
              // ignore unparseable entry
            }
          }
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => {
            db.close();
            resolve();
          };
          tx.onabort = () => {
            db.close();
            resolve();
          };
        } catch {
          db.close();
          resolve();
        }
      };
      req.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function readEntriesFromFirebaseIdb(): Promise<AuthMirrorEntry[]> {
  if (typeof indexedDB === 'undefined') return [];
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(FIREBASE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(FIREBASE_IDB_STORE)) {
          db.createObjectStore(FIREBASE_IDB_STORE, { keyPath: 'fbase_key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        try {
          if (!db.objectStoreNames.contains(FIREBASE_IDB_STORE)) {
            db.close();
            resolve([]);
            return;
          }
          const tx = db.transaction(FIREBASE_IDB_STORE, 'readonly');
          const getAllReq = tx.objectStore(FIREBASE_IDB_STORE).getAll();
          getAllReq.onsuccess = () => {
            const rows = Array.isArray(getAllReq.result) ? getAllReq.result : [];
            const entries: AuthMirrorEntry[] = [];
            for (const row of rows) {
              if (
                row &&
                typeof row.fbase_key === 'string' &&
                row.fbase_key.startsWith('firebase:authUser:') &&
                row.value &&
                typeof row.value === 'object'
              ) {
                try {
                  entries.push({
                    key: row.fbase_key,
                    value: JSON.stringify(row.value),
                  });
                } catch {
                  // ignore
                }
              }
            }
            db.close();
            resolve(entries);
          };
          getAllReq.onerror = () => {
            db.close();
            resolve([]);
          };
        } catch {
          db.close();
          resolve([]);
        }
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

async function writeEntriesToCacheStorage(entries: AuthMirrorEntry[]): Promise<void> {
  if (typeof caches === 'undefined' || entries.length === 0) return;
  try {
    const cache = await caches.open(CACHE_AUTH_NAME);
    await cache.put(
      CACHE_AUTH_URL,
      new Response(JSON.stringify(entries), {
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  } catch {
    // ignore Cache API failures
  }
}

async function readEntriesFromCacheStorage(): Promise<AuthMirrorEntry[]> {
  if (typeof caches === 'undefined') return [];
  try {
    const cache = await caches.open(CACHE_AUTH_NAME);
    const match = await cache.match(CACHE_AUTH_URL);
    if (!match) return [];
    const parsed = (await match.json()) as unknown;
    return Array.isArray(parsed) ? parsed.filter(isValidAuthEntry) : [];
  } catch {
    return [];
  }
}

export async function backupFirebaseAuthSessionToIndexedDb(
  explicitEntry?: AuthMirrorEntry,
): Promise<void> {
  const fromStorage = collectEntriesFromLocalStorage();
  const entries = explicitEntry && isValidAuthEntry(explicitEntry)
    ? [explicitEntry, ...fromStorage.filter((e) => e.key !== explicitEntry.key)]
    : fromStorage;

  if (entries.length === 0) return;

  // Убеждаемся, что запись есть и в localStorage
  if (typeof localStorage !== 'undefined') {
    for (const entry of entries) {
      try {
        if (!localStorage.getItem(entry.key)) {
          localStorage.setItem(entry.key, entry.value);
        }
      } catch {
        // ignore quota/security errors
      }
    }
  }

  // 1. Сохраняем в наше IndexedDB-зеркало
  const saveMirrorIdb = (async () => {
    const db = await openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(entries, IDB_AUTH_MIRROR_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        cachedDbPromise = null;
        resolve();
      }
    });
  })();

  // 2. Дублируем в нативный firebaseLocalStorageDb и CacheStorage
  const saveNativeIdb = writeEntriesToFirebaseIdb(entries);
  const saveCache = writeEntriesToCacheStorage(entries);

  // 3. Сохраняем в зашифрованную HttpOnly cookie на сервере (переживает очистку localStorage/IndexedDB)
  const primary = entries[0];
  const digest = `${primary.key}:${primary.value}`;
  const saveCookie =
    digest === lastSyncedCookieDigest
      ? Promise.resolve()
      : fetch('/api/auth/session', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(primary),
        })
          .then((res) => {
            if (res.ok) {
              lastSyncedCookieDigest = digest;
            }
          })
          .catch(() => {});

  await Promise.all([saveMirrorIdb, saveNativeIdb, saveCache, saveCookie]);
}

export async function clearFirebaseAuthMirrorFromIndexedDb(): Promise<void> {
  lastSyncedCookieDigest = '';
  const clearMirrorIdb = (async () => {
    const db = await openDb();
    if (!db) return;
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(IDB_AUTH_MIRROR_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      } catch {
        cachedDbPromise = null;
        resolve();
      }
    });
  })();

  const clearCache =
    typeof caches !== 'undefined'
      ? caches.delete(CACHE_AUTH_NAME).catch(() => false)
      : Promise.resolve(false);

  const clearCookie = fetch('/api/auth/session', {
    method: 'DELETE',
    credentials: 'include',
  }).catch(() => {});

  await Promise.all([clearMirrorIdb, clearCache, clearCookie]);
}

async function readEntriesFromOurIdb(): Promise<AuthMirrorEntry[]> {
  const db = await openDb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_AUTH_MIRROR_KEY);
      req.onsuccess = () => {
        resolve(Array.isArray(req.result) ? req.result.filter(isValidAuthEntry) : []);
      };
      req.onerror = () => resolve([]);
    } catch {
      cachedDbPromise = null;
      resolve([]);
    }
  });
}

async function readEntriesFromServerCookie(): Promise<AuthMirrorEntry[]> {
  try {
    const res = await fetch('/api/auth/session', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      authenticated?: boolean;
      key?: unknown;
      value?: unknown;
    };
    if (data.authenticated && isValidAuthEntry({ key: data.key, value: data.value })) {
      return [{ key: data.key as string, value: data.value as string }];
    }
    return [];
  } catch {
    return [];
  }
}

export async function hasFirebaseAuthSessionInLocalStorage(): Promise<boolean> {
  return collectEntriesFromLocalStorage().length > 0;
}

export async function restoreFirebaseAuthSessionFromIndexedDb(timeoutMs = 4500): Promise<boolean> {
  const existing = collectEntriesFromLocalStorage();
  if (existing.length > 0) {
    return true; // Уже есть в localStorage — восстанавливать не нужно
  }

  const restoreTask = new Promise<AuthMirrorEntry[]>((resolve) => {
    const sources = [
      readEntriesFromOurIdb(),
      readEntriesFromFirebaseIdb(),
      readEntriesFromCacheStorage(),
      readEntriesFromServerCookie(),
    ];
    let pending = sources.length;
    let resolved = false;

    for (const src of sources) {
      src.then(
        (entries) => {
          if (!resolved && entries.length > 0) {
            resolved = true;
            resolve(entries);
            return;
          }
          pending -= 1;
          if (!resolved && pending <= 0) {
            resolved = true;
            resolve([]);
          }
        },
        () => {
          pending -= 1;
          if (!resolved && pending <= 0) {
            resolved = true;
            resolve([]);
          }
        },
      );
    }
  });

  const restored = await Promise.race([
    restoreTask,
    new Promise<AuthMirrorEntry[]>((resolve) => setTimeout(() => resolve([]), timeoutMs)),
  ]);

  if (restored.length === 0) return false;

  let wroteToLocalStorage = false;
  if (typeof localStorage !== 'undefined') {
    for (const entry of restored) {
      try {
        localStorage.setItem(entry.key, entry.value);
        wroteToLocalStorage = true;
      } catch {
        // ignore quota/security errors
      }
    }
  }

  if (!wroteToLocalStorage) {
    await writeEntriesToFirebaseIdb(restored);
  }
  return true;
}

const VISITOR_ID_KEY = 'codex_visitor_id_v1';
const TAB_ID_KEY = 'codex_tab_id_v1';
let memoryVisitorId = '';
let memoryTabId = '';

function createSafeRandomId(prefix: string): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
    }
  } catch {
    // ignore
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function getOrCreateVisitorId(): string {
  if (memoryVisitorId) return memoryVisitorId;
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = localStorage.getItem(VISITOR_ID_KEY);
      if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
        memoryVisitorId = existing;
        return existing;
      }
      const created = createSafeRandomId('vis');
      localStorage.setItem(VISITOR_ID_KEY, created);
      memoryVisitorId = created;
      return created;
    }
  } catch {
    // ignore storage blocked
  }
  memoryVisitorId = createSafeRandomId('vis');
  return memoryVisitorId;
}

export function getTabSessionId(): string {
  if (memoryTabId) return memoryTabId;
  try {
    if (typeof sessionStorage !== 'undefined') {
      const existing = sessionStorage.getItem(TAB_ID_KEY);
      if (existing && /^[a-zA-Z0-9_-]{6,64}$/.test(existing)) {
        memoryTabId = existing;
        return existing;
      }
      const created = createSafeRandomId('tab');
      sessionStorage.setItem(TAB_ID_KEY, created);
      memoryTabId = created;
      return created;
    }
  } catch {
    // ignore sessionStorage blocked
  }
  memoryTabId = createSafeRandomId('tab');
  return memoryTabId;
}

const CONSENT_PRIVACY_STORAGE_KEY = 'codex_ai_privacy_accepted_v1';
const CONSENT_COOKIE_STORAGE_KEY = 'codex_ai_cookie_accepted_v1';
const CONSENT_BROWSER_COOKIE_NAME = 'codex_ai_consent';
const CONSENT_LEGACY_COOKIE_NAME = 'codex_ai_cookie_consent';
const IDB_CONSENT_KEY = 'consentState';
const CACHE_CONSENT_NAME = 'codex_consent_mirror_v1';
const CACHE_CONSENT_URL = '/__codex_consent_mirror_v1__.json';
const CONSENT_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

export interface ConsentPersistedState {
  privacyAccepted: boolean;
  cookieAccepted: boolean;
}

let lastServerConsentDigest = '';

function encodeConsentFlag(state: ConsentPersistedState): string {
  return `p${state.privacyAccepted ? '1' : '0'}c${state.cookieAccepted ? '1' : '0'}`;
}

function parseConsentEncoded(raw: string | undefined | null): ConsentPersistedState {
  if (!raw) return { privacyAccepted: false, cookieAccepted: false };
  const match = /^p([01])c([01])$/.exec(raw.trim());
  if (!match) return { privacyAccepted: false, cookieAccepted: false };
  return {
    privacyAccepted: match[1] === '1',
    cookieAccepted: match[2] === '1',
  };
}

function readConsentFromBrowserCookie(): ConsentPersistedState {
  if (typeof document === 'undefined') {
    return { privacyAccepted: false, cookieAccepted: false };
  }
  try {
    const rawCookies = document.cookie || '';
    if (!rawCookies) return { privacyAccepted: false, cookieAccepted: false };
    let privacyAccepted = false;
    let cookieAccepted = false;
    const parts = rawCookies.split(';');
    for (const part of parts) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const name = part.slice(0, idx).trim();
      const val = decodeURIComponent(part.slice(idx + 1).trim());
      if (name === CONSENT_BROWSER_COOKIE_NAME) {
        const parsed = parseConsentEncoded(val);
        privacyAccepted = privacyAccepted || parsed.privacyAccepted;
        cookieAccepted = cookieAccepted || parsed.cookieAccepted;
      } else if (name === CONSENT_LEGACY_COOKIE_NAME && val === '1') {
        cookieAccepted = true;
      }
    }
    return { privacyAccepted, cookieAccepted };
  } catch {
    return { privacyAccepted: false, cookieAccepted: false };
  }
}

function writeConsentToBrowserCookie(state: ConsentPersistedState): void {
  if (typeof document === 'undefined') return;
  try {
    const isHttps =
      typeof window !== 'undefined' && window.location?.protocol === 'https:';
    const attrs = isHttps
      ? `Path=/; Max-Age=${CONSENT_MAX_AGE_SECONDS}; SameSite=None; Secure`
      : `Path=/; Max-Age=${CONSENT_MAX_AGE_SECONDS}; SameSite=Lax`;
    document.cookie = `${CONSENT_BROWSER_COOKIE_NAME}=${encodeConsentFlag(state)}; ${attrs}`;
    if (state.cookieAccepted) {
      document.cookie = `${CONSENT_LEGACY_COOKIE_NAME}=1; ${attrs}`;
    }
  } catch {
    // ignore cookie errors
  }
}

function writeConsentToLocalStorage(state: ConsentPersistedState): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (state.privacyAccepted) {
      localStorage.setItem(CONSENT_PRIVACY_STORAGE_KEY, '1');
    }
    if (state.cookieAccepted) {
      localStorage.setItem(CONSENT_COOKIE_STORAGE_KEY, '1');
    }
  } catch {
    // ignore storage errors
  }
}

export function loadConsentFromSyncStorage(): ConsentPersistedState {
  let privacyAccepted = false;
  let cookieAccepted = false;
  try {
    if (typeof localStorage !== 'undefined') {
      if (localStorage.getItem(CONSENT_PRIVACY_STORAGE_KEY) === '1') {
        privacyAccepted = true;
      }
      if (localStorage.getItem(CONSENT_COOKIE_STORAGE_KEY) === '1') {
        cookieAccepted = true;
      }
    }
  } catch {
    // ignore storage errors
  }
  const fromCookie = readConsentFromBrowserCookie();
  return {
    privacyAccepted: privacyAccepted || fromCookie.privacyAccepted,
    cookieAccepted: cookieAccepted || fromCookie.cookieAccepted,
  };
}

async function saveConsentToIndexedDb(state: ConsentPersistedState): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(
        {
          privacyAccepted: state.privacyAccepted,
          cookieAccepted: state.cookieAccepted,
          updatedAt: Date.now(),
        },
        IDB_CONSENT_KEY,
      );
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      cachedDbPromise = null;
      resolve();
    }
  });
}

async function loadConsentFromIndexedDb(): Promise<ConsentPersistedState | null> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_CONSENT_KEY);
      req.onsuccess = () => {
        const res = req.result as { privacyAccepted?: unknown; cookieAccepted?: unknown } | undefined;
        if (!res || typeof res !== 'object') {
          resolve(null);
          return;
        }
        resolve({
          privacyAccepted: res.privacyAccepted === true,
          cookieAccepted: res.cookieAccepted === true,
        });
      };
      req.onerror = () => resolve(null);
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });
}

async function saveConsentToCacheStorage(state: ConsentPersistedState): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    const cache = await caches.open(CACHE_CONSENT_NAME);
    const body = JSON.stringify({
      privacyAccepted: state.privacyAccepted,
      cookieAccepted: state.cookieAccepted,
      updatedAt: Date.now(),
    });
    await cache.put(
      CACHE_CONSENT_URL,
      new Response(body, {
        headers: { 'Content-Type': 'application/json' },
      }),
    );
  } catch {
    // ignore CacheStorage errors
  }
}

async function loadConsentFromCacheStorage(): Promise<ConsentPersistedState | null> {
  if (typeof caches === 'undefined') return null;
  try {
    const cache = await caches.open(CACHE_CONSENT_NAME);
    const resp = await cache.match(CACHE_CONSENT_URL);
    if (!resp) return null;
    const data = (await resp.json()) as {
      privacyAccepted?: unknown;
      cookieAccepted?: unknown;
    };
    return {
      privacyAccepted: data?.privacyAccepted === true,
      cookieAccepted: data?.cookieAccepted === true,
    };
  } catch {
    return null;
  }
}

async function fetchConsentFromServer(timeoutMs: number): Promise<ConsentPersistedState | null> {
  if (typeof fetch === 'undefined') return null;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch('/api/consent', {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      privacyAccepted?: unknown;
      cookieAccepted?: unknown;
    };
    return {
      privacyAccepted: data?.privacyAccepted === true,
      cookieAccepted: data?.cookieAccepted === true,
    };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function postConsentToServer(state: ConsentPersistedState): Promise<void> {
  if (typeof fetch === 'undefined') return;
  const digest = encodeConsentFlag(state);
  if (digest === 'p0c0' || lastServerConsentDigest === digest) return;
  try {
    const res = await fetch('/api/consent', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        privacyAccepted: state.privacyAccepted,
        cookieAccepted: state.cookieAccepted,
      }),
    });
    if (res.ok) {
      lastServerConsentDigest = digest;
    }
  } catch {
    // ignore network errors
  }
}

export async function saveConsentStatePersistent(
  state: ConsentPersistedState,
  options?: { syncServer?: boolean },
): Promise<ConsentPersistedState> {
  const existingSync = loadConsentFromSyncStorage();
  const merged: ConsentPersistedState = {
    privacyAccepted: existingSync.privacyAccepted || state.privacyAccepted,
    cookieAccepted: existingSync.cookieAccepted || state.cookieAccepted,
  };
  writeConsentToLocalStorage(merged);
  writeConsentToBrowserCookie(merged);
  const tasks: Promise<unknown>[] = [
    saveConsentToIndexedDb(merged),
    saveConsentToCacheStorage(merged),
  ];
  if (options?.syncServer !== false && (merged.privacyAccepted || merged.cookieAccepted)) {
    tasks.push(postConsentToServer(merged));
  }
  await Promise.allSettled(tasks);
  return merged;
}

export async function loadConsentStatePersistent(
  timeoutMs = 2000,
): Promise<ConsentPersistedState> {
  const syncState = loadConsentFromSyncStorage();
  const [idbState, cacheState, serverState] = await Promise.all([
    loadConsentFromIndexedDb(),
    loadConsentFromCacheStorage(),
    fetchConsentFromServer(timeoutMs),
  ]);

  const merged: ConsentPersistedState = {
    privacyAccepted:
      syncState.privacyAccepted ||
      Boolean(idbState?.privacyAccepted) ||
      Boolean(cacheState?.privacyAccepted) ||
      Boolean(serverState?.privacyAccepted),
    cookieAccepted:
      syncState.cookieAccepted ||
      Boolean(idbState?.cookieAccepted) ||
      Boolean(cacheState?.cookieAccepted) ||
      Boolean(serverState?.cookieAccepted),
  };

  if (merged.privacyAccepted || merged.cookieAccepted) {
    const serverMatches =
      serverState?.privacyAccepted === merged.privacyAccepted &&
      serverState?.cookieAccepted === merged.cookieAccepted;
    if (serverMatches) {
      lastServerConsentDigest = encodeConsentFlag(merged);
    }
    const localMissing =
      syncState.privacyAccepted !== merged.privacyAccepted ||
      syncState.cookieAccepted !== merged.cookieAccepted ||
      idbState?.privacyAccepted !== merged.privacyAccepted ||
      idbState?.cookieAccepted !== merged.cookieAccepted ||
      cacheState?.privacyAccepted !== merged.privacyAccepted ||
      cacheState?.cookieAccepted !== merged.cookieAccepted;
    if (localMissing || !serverMatches) {
      await saveConsentStatePersistent(merged, { syncServer: !serverMatches });
    }
  }

  return merged;
}

const IDB_SANDBOXES_KEY = 'sandboxes_v1';

export async function saveSandboxesToIndexedDb(
  sandboxes: import('../types/sandbox').SandboxSimulation[],
): Promise<void> {
  const db = await openDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(sandboxes.slice(0, 30), IDB_SANDBOXES_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      cachedDbPromise = null;
      resolve();
    }
  });
}

export async function loadSandboxesFromIndexedDb(): Promise<
  import('../types/sandbox').SandboxSimulation[] | null
> {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_SANDBOXES_KEY);
      req.onsuccess = () => {
        resolve(
          Array.isArray(req.result)
            ? (req.result as import('../types/sandbox').SandboxSimulation[])
            : null,
        );
      };
      req.onerror = () => resolve(null);
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });
}
