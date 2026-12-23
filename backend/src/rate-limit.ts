// Oddiy oynali (fixed window) IP cheklovi. Bitta jarayon ichida; ko'p nusxa bo'lsa Redis kerak (hozir yo'q).
export interface Limiter {
  hit(key: string): { ok: true } | { ok: false; retryAfterSec: number };
}

export function createLimiter(opts: { windowMs: number; max: number; now?: () => number }): Limiter {
  const now = opts.now ?? (() => Date.now());
  const hits = new Map<string, { count: number; start: number }>();
  let lastPrune = now();
  return {
    hit(key) {
      const t = now();
      // xotira o'sib ketmasligi uchun eskilarini tozalash
      if (t - lastPrune > opts.windowMs) {
        for (const [k, v] of hits) if (t - v.start >= opts.windowMs) hits.delete(k);
        lastPrune = t;
      }
      const cur = hits.get(key);
      if (!cur || t - cur.start >= opts.windowMs) {
        hits.set(key, { count: 1, start: t });
        return { ok: true };
      }
      if (cur.count >= opts.max) {
        return { ok: false, retryAfterSec: Math.max(1, Math.ceil((cur.start + opts.windowMs - t) / 1000)) };
      }
      cur.count++;
      return { ok: true };
    },
  };
}
