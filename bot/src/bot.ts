// Telegram bot: faqat kirish nuqtasi. Biznes mantiq yo'q — barcha ma'lumot backend API orqali.
// Admin havolasi bot orqali berilmaydi: admin sahifasi o'zi MFA bilan himoyalangan (§4).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

export const updateSchema = z.object({
  update_id: z.number(),
  message: z.object({
    message_id: z.number(),
    chat: z.object({ id: z.number(), type: z.string() }),
    from: z.object({ id: z.number() }).optional(),
    text: z.string().max(4096).optional(),
  }).optional(),
});
export type TgUpdate = z.infer<typeof updateSchema>;

export interface SendMessageCall {
  chat_id: number;
  text: string;
  reply_markup?: { inline_keyboard: { text: string; web_app: { url: string } }[][] };
}

export interface BotConfig {
  miniappUrl: string;
}

// Webhook sarlavhasi: X-Telegram-Bot-Api-Secret-Token. Vaqt-doimiy solishtirish.
export function verifyWebhookSecret(header: string | undefined, expected: string): boolean {
  if (!header || !expected) return false;
  const a = createHmac('sha256', 'webhook').update(header).digest();
  const b = createHmac('sha256', 'webhook').update(expected).digest();
  return timingSafeEqual(a, b);
}

// Faqat shaxsiy chatda /start ga javob. Guruh va boshqa buyruqlar jim o'tkaziladi.
export function routeUpdate(u: TgUpdate, cfg: BotConfig): SendMessageCall | null {
  const m = u.message;
  if (!m || m.chat.type !== 'private' || !m.text) return null;
  if (!/^\/start(@\S+)?(\s|$)/.test(m.text)) return null;
  return {
    chat_id: m.chat.id,
    text: 'Xush kelibsiz. Savdo platformasini quyidagi tugma orqali oching.',
    reply_markup: { inline_keyboard: [[{ text: 'Ochish', web_app: { url: cfg.miniappUrl } }]] },
  };
}
