// CRM webhook (audit §3.1: webhook asosiy, polling zaxira). Imzo tekshiruvi vendor-agnostik HMAC-SHA256.
// Vendor header nomi va event formati adapterda FILL (tasdiqlanmagan) — shu sababli parse callback orqali.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { Client } from '../db.js';
import { CRM_OPS, type CrmOp } from './adapter.js';
import { enqueueJob } from './queue.js';

export function verifyWebhookSignature(secret: string, rawBody: string, signatureHex: string): boolean {
  if (!secret || !signatureHex) return false;
  const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest();
  if (!/^[0-9a-f]+$/i.test(signatureHex) || signatureHex.length !== expected.length * 2) return false;
  const given = Buffer.from(signatureHex, 'hex');
  return timingSafeEqual(expected, given);
}

// Bir xil webhook ikki marta kelsa, bitta job (tana xeshi asosida kalit).
export function webhookIdempotencyKey(connectionId: number, rawBody: string): string {
  return `wh:${connectionId}:${createHash('sha256').update(rawBody, 'utf8').digest('hex')}`;
}

export interface ParsedEvent { op: CrmOp; payload?: unknown }

export async function handleWebhook(
  c: Client,
  input: { connectionId: number; secret: string; rawBody: string; signatureHex: string; parse: (raw: string) => ParsedEvent | null },
): Promise<{ accepted: boolean; reason?: string; jobId?: number }> {
  if (!verifyWebhookSignature(input.secret, input.rawBody, input.signatureHex)) return { accepted: false, reason: 'imzo noto\'g\'ri' };
  const ev = input.parse(input.rawBody);
  if (!ev || !(CRM_OPS as readonly string[]).includes(ev.op)) return { accepted: false, reason: 'event tanilmadi' };
  const job = await enqueueJob(c, {
    connectionId: input.connectionId,
    op: ev.op,
    idempotencyKey: webhookIdempotencyKey(input.connectionId, input.rawBody),
    payload: ev.payload ?? {},
  });
  return { accepted: true, jobId: job.id };
}
