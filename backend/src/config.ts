// Muhit o'zgaruvchilari. Maxfiy qiymatlar faqat serverda (ARXITEKTURA.md §5).
export const config = {
  databaseUrl: process.env.DATABASE_URL ?? '',
  botToken: process.env.TELEGRAM_BOT_TOKEN ?? '',
  port: Number(process.env.PORT ?? 3000),
  trustProxy: process.env.TRUST_PROXY === '1',
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS ?? 12),
  initDataMaxAgeSec: Number(process.env.INITDATA_MAX_AGE_SEC ?? 300),
  migrationsDir: process.env.MIGRATIONS_DIR ?? new URL('../../db/migrations', import.meta.url).pathname,
};

// Ishga tushirishdan oldin majburiy sozlamalarni tekshiradi. Xato bo'lsa barcha yetishmaganlarni birdan qaytaradi.
// Qiymatlar xatoda chiqmaydi (faqat nomlar).
export function validateConfig(env: NodeJS.ProcessEnv): string[] {
  const problems: string[] = [];
  if (!env.DATABASE_URL) problems.push('DATABASE_URL yo\'q');
  if (!env.TELEGRAM_BOT_TOKEN) problems.push('TELEGRAM_BOT_TOKEN yo\'q');
  const key = env.TOTP_ENC_KEY ?? '';
  if (!key) problems.push('TOTP_ENC_KEY yo\'q');
  else if (Buffer.from(key, 'base64').length !== 32) problems.push('TOTP_ENC_KEY 32 bayt base64 bo\'lishi kerak');
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) problems.push('PORT noto\'g\'ri');
  if (env.CRM_WORKER && env.CRM_WORKER !== '0' && env.CRM_WORKER !== '1') problems.push('CRM_WORKER faqat 0 yoki 1');
  return problems;
}
