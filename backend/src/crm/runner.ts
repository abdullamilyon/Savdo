// CRM ishchi tsikli: poll rejalashtiradi va navbatni bo'shatadi. Bir vaqtda faqat bitta tick.
// stop() yangi tick larni to'xtatadi va ishlayotgan tick tugashini kutadi (graceful).
import type { Pool } from '../db.js';
import { schedulePolls } from './scheduler.js';
import { runOnce, type Resolver } from './worker.js';

export function startCrmWorker(pool: Pool, resolve: Resolver, opts: { intervalMs?: number; now?: () => Date; onError?: (e: unknown) => void } = {}): () => Promise<void> {
  const interval = opts.intervalMs ?? 60_000;
  const now = opts.now ?? (() => new Date());
  const onError = opts.onError ?? ((e) => console.error('crm worker xato:', (e as Error).message));
  let current: Promise<void> | null = null;
  let stopped = false;
  const tick = async (): Promise<void> => {
    if (stopped || current) return;
    current = (async () => {
      const c = await pool.connect();
      try {
        await schedulePolls(c, now());
        // cheksiz emas: bitta tick da ko'pi bilan 50 ta job
        // stop() faqat yangi tick larni to'xtatadi; joriy batch (ko'pi bilan 50) tugaydi
        for (let i = 0; i < 50; i++) {
          const r = await runOnce(c, now(), resolve);
          if (!r) break;
        }
      } catch (e) {
        onError(e);
      } finally {
        c.release();
      }
    })().finally(() => { current = null; });
    return current;
  };
  const h = setInterval(() => { void tick(); }, interval);
  void tick();
  return async () => {
    stopped = true;
    clearInterval(h);
    if (current) await current;
  };
}
