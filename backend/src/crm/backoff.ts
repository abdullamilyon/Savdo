// Eksponensial backoff (audit §3.1). Deterministik: jitter yo'q, shuning uchun testlanadi.
export function backoffMs(attempt: number, baseMs = 30_000, capMs = 3_600_000): number {
  if (attempt < 1) throw new RangeError('attempt >= 1 bo\'lishi kerak');
  return Math.min(capMs, baseMs * 2 ** (attempt - 1));
}
