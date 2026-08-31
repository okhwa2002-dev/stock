type Entry<V> = { value: V; expiresAt: number }

export type TtlCache<V> = {
  /** TTL이 유효한 값만 돌려준다. */
  get(key: string): V | undefined
  /** TTL이 지난 값도 돌려준다. Provider 장애 시 폴백용. */
  getStale(key: string): V | undefined
  set(key: string, value: V, ttlMs: number): void
}

export function createTtlCache<V>(now: () => number = Date.now): TtlCache<V> {
  const store = new Map<string, Entry<V>>()

  return {
    get(key) {
      const entry = store.get(key)
      if (entry === undefined) return undefined
      return entry.expiresAt > now() ? entry.value : undefined
    },
    getStale(key) {
      return store.get(key)?.value
    },
    set(key, value, ttlMs) {
      store.set(key, { value, expiresAt: now() + ttlMs })
    },
  }
}
