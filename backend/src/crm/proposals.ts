// CRM dan kelgan yangi mahsulotlar: faqat tasdiq navbatiga (audit §3.1). Katalogga yozish Super Admin ishi.
import type { Client } from '../db.js';

export async function recordProductProposal(c: Client, connectionId: number, externalId: string, name: string, payload: unknown): Promise<void> {
  await c.query(
    `INSERT INTO crm_product_proposals (connection_id, external_id, name, payload)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (connection_id, external_id) DO UPDATE SET name = EXCLUDED.name, payload = EXCLUDED.payload
       WHERE crm_product_proposals.status = 'pending'`,
    [connectionId, externalId, name, JSON.stringify(payload ?? {})],
  );
}

// Qaror faqat Super Admin tomonidan (chaqiruvchi isSuperAdmin tekshiradi, route policy bilan bir xil).
export async function decideProposal(c: Client, proposalId: number, approve: boolean, actorId: number, isSuperAdmin: boolean): Promise<void> {
  if (!isSuperAdmin) throw new Error('faqat Super Admin mahsulot taklifini hal qila oladi');
  const r = await c.query(
    `UPDATE crm_product_proposals SET status = $2, decided_by = $3, decided_at = now()
      WHERE id = $1 AND status = 'pending' RETURNING id`,
    [proposalId, approve ? 'approved' : 'rejected', actorId],
  );
  if (!r.rowCount) throw new Error('taklif topilmadi yoki allaqachon hal qilingan');
}
