import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildBot } from '../src/server.js';
import { routeUpdate, verifyWebhookSecret } from '../src/bot.js';

const cfg = { miniappUrl: 'https://app.example.uz/' };
const msg = (over: Record<string, unknown>) => ({ update_id: 1, message: { message_id: 1, chat: { id: 42, type: 'private' }, from: { id: 42 }, text: '/start', ...over } });

describe('routeUpdate', () => {
  test('shaxsiy /start web_app tugmasi bilan javob beradi', () => {
    const c = routeUpdate(msg({}) as never, cfg);
    assert.ok(c);
    assert.equal(c.chat_id, 42);
    assert.equal(c.reply_markup?.inline_keyboard[0][0].web_app.url, cfg.miniappUrl);
  });
  test('/start@botname ham qabul qilinadi', () => {
    assert.ok(routeUpdate(msg({ text: '/start@savdo_bot' }) as never, cfg));
  });
  test('guruh chatiga javob yo\'q', () => {
    assert.equal(routeUpdate(msg({ chat: { id: -1, type: 'group' } }) as never, cfg), null);
  });
  test('boshqa matn va /admin ga javob yo\'q', () => {
    assert.equal(routeUpdate(msg({ text: 'salom' }) as never, cfg), null);
    assert.equal(routeUpdate(msg({ text: '/admin' }) as never, cfg), null);
  });
});

describe('verifyWebhookSecret', () => {
  test('to\'g\'ri sir qabul, noto\'g\'ri va yo\'q sir rad', () => {
    assert.equal(verifyWebhookSecret('abc123', 'abc123'), true);
    assert.equal(verifyWebhookSecret('abc124', 'abc123'), false);
    assert.equal(verifyWebhookSecret(undefined, 'abc123'), false);
  });
});

describe('webhook endpoint', () => {
  const sent: { url: string; body: string }[] = [];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: String(init.body) });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
  const app = buildBot({ token: 'T:test', secret: 's3cret', miniappUrl: cfg.miniappUrl, fetchImpl: fakeFetch });

  test('noto\'g\'ri sarlavha bilan 401, hech narsa yuborilmaydi', async () => {
    sent.length = 0;
    const r = await app.inject({ method: 'POST', url: '/telegram/webhook', payload: msg({}), headers: { 'x-telegram-bot-api-secret-token': 'wrong' } });
    assert.equal(r.statusCode, 401);
    assert.equal(sent.length, 0);
  });

  test('to\'g\'ri sarlavha: /start yuboriladi, 200 qaytadi', async () => {
    sent.length = 0;
    const r = await app.inject({ method: 'POST', url: '/telegram/webhook', payload: msg({}), headers: { 'x-telegram-bot-api-secret-token': 's3cret' } });
    assert.equal(r.statusCode, 200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, 'https://api.telegram.org/botT:test/sendMessage');
    assert.match(sent[0].body, /"chat_id":42/);
  });

  test('buzilgan yangilanish 200 qaytaradi (Telegram qayta yubormasin)', async () => {
    const r = await app.inject({ method: 'POST', url: '/telegram/webhook', payload: { junk: true }, headers: { 'x-telegram-bot-api-secret-token': 's3cret' } });
    assert.equal(r.statusCode, 200);
  });
});
