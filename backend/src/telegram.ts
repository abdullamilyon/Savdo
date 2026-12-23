// Telegram Mini App initData imzosini serverda tekshirish.
// Algoritm: secret = HMAC_SHA256(key="WebAppData", bot_token); hash = HMAC_SHA256(secret, data_check_string).
import { createHmac, timingSafeEqual } from 'node:crypto';
import { HttpError } from './errors.js';

export interface TelegramIdentity {
  telegramId: number;
  firstName?: string;
  lastName?: string;
  username?: string;
}

function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'hex');
  const bb = Buffer.from(b, 'hex');
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function verifyInitData(
  initData: string,
  botToken: string,
  maxAgeSec: number,
  nowSec: number = Math.floor(Date.now() / 1000),
): TelegramIdentity {
  if (!botToken) throw new HttpError(500, 'bot token sozlanmagan');
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) throw new HttpError(401, 'initData imzosi yo\'q');
  params.delete('hash');

  const dataCheck = [...params.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');

  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calc = createHmac('sha256', secret).update(dataCheck).digest('hex');
  if (!safeEqualHex(calc, hash)) throw new HttpError(401, 'initData imzosi noto\'g\'ri');

  const authDate = Number(params.get('auth_date'));
  if (!authDate || nowSec - authDate > maxAgeSec) throw new HttpError(401, 'initData eskirgan');

  const user = JSON.parse(params.get('user') ?? 'null') as
    | { id?: number; first_name?: string; last_name?: string; username?: string }
    | null;
  if (!user?.id) throw new HttpError(401, 'foydalanuvchi aniqlanmadi');

  return {
    telegramId: Number(user.id),
    firstName: user.first_name,
    lastName: user.last_name,
    username: user.username,
  };
}
