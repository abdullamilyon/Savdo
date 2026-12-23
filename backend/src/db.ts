// PostgreSQL ulanish va aktor kontekst.
// withActor har tranzaksiyada app.actor_id ni o'rnatadi — audit va super_admin triggerlari shundan o'qiydi.
import pg from 'pg';

// bigint (id) ni son sifatida qaytaramiz. Id lar 2^53 dan kichik; numeric (pul) o'zgarmaydi — aniqlik saqlanadi.
pg.types.setTypeParser(20, (v) => Number(v));

export type Pool = pg.Pool;
export type Client = pg.PoolClient;

export function createPool(url: string): Pool {
  return new pg.Pool({ connectionString: url, max: 10 });
}

export async function withActor<T>(pool: Pool, actorId: number | null, fn: (c: Client) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query("SELECT set_config('app.actor_id', $1, true)", [actorId === null ? '' : String(actorId)]);
    const result = await fn(c);
    await c.query('COMMIT');
    return result;
  } catch (err) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    c.release();
  }
}
