// Webhook qabul qiladi. Telegram qayta yubormasligi uchun har doim 200 qaytaradi.
import Fastify from 'fastify';
import { routeUpdate, updateSchema, verifyWebhookSecret } from './bot.js';
import { sendMessage } from './telegram.js';

const env = {
  token: process.env.TELEGRAM_BOT_TOKEN ?? '',
  secret: process.env.WEBHOOK_SECRET ?? '',
  miniappUrl: process.env.MINIAPP_URL ?? '',
  port: Number(process.env.PORT ?? 3100),
};
export function buildBot(deps: { token: string; secret: string; miniappUrl: string; fetchImpl?: typeof fetch }) {
  const app = Fastify({ logger: false });
  app.post('/telegram/webhook', async (req, reply) => {
    if (!verifyWebhookSecret(req.headers['x-telegram-bot-api-secret-token'] as string | undefined, deps.secret)) {
      return reply.code(401).send({ error: 'ruxsat yo\'q' });
    }
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(200).send({ ok: true });
    const call = routeUpdate(parsed.data, { miniappUrl: deps.miniappUrl });
    if (call) {
      try {
        await sendMessage(deps.token, call, deps.fetchImpl);
      } catch (err) {
        req.log.error({ err: (err as Error).message }, 'telegram yuborish xatosi');
      }
    }
    return reply.code(200).send({ ok: true });
  });
  return app;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!env.token || !env.secret || !env.miniappUrl) throw new Error('TELEGRAM_BOT_TOKEN, WEBHOOK_SECRET, MINIAPP_URL kerak');
  const app = buildBot({ token: env.token, secret: env.secret, miniappUrl: env.miniappUrl });
  await app.listen({ port: env.port, host: '0.0.0.0' });
  console.log(`bot webhook: ${env.port}`);
}
