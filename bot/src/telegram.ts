// Telegram Bot API chaqiruvi. Token faqat muhit o'zgaruvchisidan; loglarga yozilmaydi.
import type { SendMessageCall } from './bot.js';

export async function sendMessage(token: string, call: SendMessageCall, fetchImpl: typeof fetch = fetch): Promise<void> {
  const r = await fetchImpl(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(call),
  });
  if (!r.ok) throw new Error(`sendMessage HTTP ${r.status}`);
}
