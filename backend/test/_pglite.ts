// Testlar uchun in-process PostgreSQL (PGlite). Migratsiyalar 001..N tartibda qo'llanadi (haqiqiy SQL).
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

export const MIGRATIONS_DIR = new URL('../../db/migrations', import.meta.url).pathname;

export async function openMigrated(): Promise<PGlite> {
  const db = new PGlite({ extensions: { pgcrypto } });
  for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => x.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(join(MIGRATIONS_DIR, f), 'utf8'));
  }
  return db;
}

// pg.Pool / pg.PoolClient bilan mos: query(text, params) -> { rows, rowCount }
export function adapter(db: PGlite) {
  const q = async (text: string, params: unknown[] = []) => {
    const r = await db.query(text, params as never[]);
    return { rows: r.rows as Record<string, unknown>[], rowCount: Math.max(r.affectedRows ?? 0, r.rows.length) };
  };
  return { query: q, connect: async () => ({ query: q, release() {} }) };
}

export async function setActor(db: PGlite, userId: number | null): Promise<void> {
  await db.query("SELECT set_config('app.actor_id', $1, false)", [userId === null ? '' : String(userId)]);
}
