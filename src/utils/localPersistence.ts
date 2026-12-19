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


