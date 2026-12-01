/**
 * offlineCache.ts
 * IndexedDB-backed offline data store for tools, categories, and auth.
 * Falls back to localStorage if IndexedDB is unavailable.
 */

const DB_NAME = 'manmadhans-hub-offline';
const DB_VERSION = 1;

const STORES = {
  tools: 'tools',
  categories: 'categories',
  auth: 'auth',
} as const;

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = (e.target as IDBOpenDBRequest).result;
      Object.values(STORES).forEach((storeName) => {
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName, { keyPath: 'key' });
        }
      });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(store: string, key: string, value: unknown): Promise<void> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put({ key, value, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    try {
      localStorage.setItem(`idb_fallback_${store}_${key}`, JSON.stringify({ value, updatedAt: Date.now() }));
    } catch { /* storage full */ }
  }
}

async function idbGet<T>(store: string, key: string): Promise<T | null> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(store, 'readonly');
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result ? (req.result.value as T) : null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      const raw = localStorage.getItem(`idb_fallback_${store}_${key}`);
      if (raw) return JSON.parse(raw).value as T;
    } catch { /* parse error */ }
    return null;
  }
}

export async function cacheTools(tools: unknown[]): Promise<void> {
  await idbSet(STORES.tools, 'all', tools);
}

export async function getCachedTools(): Promise<unknown[] | null> {
  return idbGet<unknown[]>(STORES.tools, 'all');
}

export async function cacheCategories(categories: unknown[]): Promise<void> {
  await idbSet(STORES.categories, 'all', categories);
}

export async function getCachedCategories(): Promise<unknown[] | null> {
  return idbGet<unknown[]>(STORES.categories, 'all');
}

export interface OfflineAuthRecord {
  email: string;
  salt: string;
  passkeyHash: string;
  token: string;
  user: {
    id: string;
    email: string;
    username: string;
    role: string;
    mustChangePassword: boolean;
  };
  cachedAt: number;
}

async function deriveSaltedHash(passkey: string, saltHex: string): Promise<string> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(passkey), 'PBKDF2', false, ['deriveBits']);
  const saltBytes = new Uint8Array(saltHex.match(/.{2}/g)?.map((h) => parseInt(h, 16)) || []);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return Array.from(new Uint8Array(bits))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function createOfflineAuthRecord(
  email: string,
  passkey: string,
  token: string,
  user: OfflineAuthRecord['user']
): Promise<OfflineAuthRecord> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const salt = Array.from(saltBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const passkeyHash = await deriveSaltedHash(passkey, salt);
  return { email: email.toLowerCase(), salt, passkeyHash, token, user, cachedAt: Date.now() };
}

export async function verifyOfflinePasskey(passkey: string, record: OfflineAuthRecord): Promise<boolean> {
  if (!record.salt || !record.passkeyHash) return false;
  const candidate = await deriveSaltedHash(passkey, record.salt);
  return candidate === record.passkeyHash;
}

export async function cacheAuthRecord(record: OfflineAuthRecord): Promise<void> {
  await idbSet(STORES.auth, record.email.toLowerCase(), record);
}

export async function getOfflineAuthRecord(email: string): Promise<OfflineAuthRecord | null> {
  return idbGet<OfflineAuthRecord>(STORES.auth, email.toLowerCase());
}

export function isOnline(): boolean {
  return typeof navigator !== 'undefined' ? navigator.onLine : true;
}

export function onNetworkChange(callback: (online: boolean) => void): () => void {
  const onOnline = () => callback(true);
  const onOffline = () => callback(false);
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  return () => {
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
  };
}
