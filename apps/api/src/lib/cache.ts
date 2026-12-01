export class MicroCache {
  private cache: Map<string, { data: any; expiry: number }> = new Map();

  get(key: string) {
    const item = this.cache.get(key);
    if (!item) return null;
    if (Date.now() > item.expiry) {
      this.cache.delete(key);
      return null;
    }
    return item.data;
  }

  set(key: string, data: any, ttlMs: number = 1000) {
    this.cache.set(key, { data, expiry: Date.now() + ttlMs });
  }

  delete(key: string) {
    this.cache.delete(key);
  }

  deleteByPrefix(prefix: string) {
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key);
      }
    }
  }

  clear() {
    this.cache.clear();
  }
}

export const globalCache = new MicroCache();
