// Telegram xabarnomalari: navbatga yoziladi (tranzaksiya ichida), keyin Bot API orqali yuboriladi.
// Matnda parol bo'lmaydi. Xato bo'lsa qayta urinadi; MAX_ATTEMPTS dan keyin 'failed'.
import type { Pool } from './db.js';

export const MAX_ATTEMPTS = 5;
type Q = { query: Pool['query'] };
export type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number }>;

export async function queueNotice(c: Q, userId: number, text: string, dedupeKey?: string): Promise<void> {
  await c.query(
    'INSERT INTO telegram_notifications (recipient_user_id, text, dedupe_key) VALUES ($1, $2, $3) ON CONFLICT (dedupe_key) DO NOTHING',
    [userId, text, dedupeKey ?? null],
  );
}

// Barcha faol Super Admin'larga (har biriga alohida dedupe)
export async function queueToSuperAdmins(c: Q, text: string, dedupeKey?: string): Promise<void> {
  const r = await c.query(`SELECT id FROM users WHERE is_super_admin AND status = 'active'`);
  for (const row of r.rows) await queueNotice(c, Number(row.id), text, dedupeKey ? `${dedupeKey}:${row.id}` : undefined);
}

export async function flushNotices(pool: Pool, token: string, fetchImpl: Fetch, limit = 50): Promise<{ sent: number; failed: number }> {
  const rows = await pool.query(
    `SELECT n.id, n.text, n.attempts, u.telegram_id
       FROM telegram_notifications n JOIN users u ON u.id = n.recipient_user_id
      WHERE n.status = 'pending' AND n.attempts < $1
      ORDER BY n.id LIMIT $2`,
    [MAX_ATTEMPTS, limit],
  );
  let sent = 0, failed = 0;
  for (const row of rows.rows) {
    try {
      const r = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: Number(row.telegram_id), text: row.text }),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      await pool.query(`UPDATE telegram_notifications SET status = 'sent', sent_at = now() WHERE id = $1`, [row.id]);
      sent++;
    } catch (e) {
      const attempts = Number(row.attempts) + 1;
      const status = attempts >= MAX_ATTEMPTS ? 'failed' : 'pending';
      // Xato matnida token bo'lmasligi uchun faqat qisqa sabab yoziladi
      const reason = e instanceof Error ? e.message.slice(0, 200) : 'yuborish xatosi';
      await pool.query(`UPDATE telegram_notifications SET attempts = $2, status = $3, last_error = $4 WHERE id = $1`, [row.id, attempts, status, reason]);
      if (status === 'failed') failed++;
    }
  }
  return { sent, failed };
}

// Davriy yuborish: yozuv bo'lmasa ham navbat yuboriladi. Qaytaradi: to'xtatish funksiyasi.
export function startNotifyLoop(pool: Pool, token: string, fetchImpl: Fetch, intervalMs = 30_000): () => void {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    flushNotices(pool, token, fetchImpl).catch(() => undefined).finally(() => { busy = false; });
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}
