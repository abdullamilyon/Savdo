// CRM ulanishlari: kredensiallar shifrlangan holda saqlanadi, har so'rov tenant bo'yicha tekshiriladi.
import { encryptSecret, decryptSecret } from '../crypto.js';
import type { Client } from '../db.js';
import { audit } from '../audit.js';
import { CRM_TYPES, CrmError, type CrmType, type Credentials } from './adapter.js';

export interface Tenant {
  companyId?: number;
  storeId?: number;
}

export async function saveConnection(
  c: Client,
  owner: Tenant,
  crmType: CrmType,
  creds: Credentials,
  sessionId: string | null,
): Promise<{ id: number }> {
  if (!CRM_TYPES.includes(crmType)) throw new CrmError('UNKNOWN_CRM', `noma'lum CRM: ${crmType}`);
  const hasCompany = owner.companyId !== undefined;
  const hasStore = owner.storeId !== undefined;
  if (hasCompany === hasStore) throw new Error('ulanish uchun aniq bitta egasi (firma yoki do\'kon) kerak');
  const blob = encryptSecret(JSON.stringify(creds));
  const r = await c.query(
    `INSERT INTO crm_connections (company_id, store_id, crm_type, status, credentials_enc)
     VALUES ($1, $2, $3, 'inactive', $4) RETURNING id`,
    [owner.companyId ?? null, owner.storeId ?? null, crmType, blob],
  );
  const id = Number(r.rows[0].id);
  // kredensiallar audit ga tushmaydi: faqat tur va egasi
  await audit(c, {
    action: 'crm.connect', objectType: 'crm_connection', objectId: String(id),
    newValue: { crmType, companyId: owner.companyId ?? null, storeId: owner.storeId ?? null }, success: true, sessionId,
  });
  return { id };
}

// Tenant tekshiruvi: boshqa firma/do'kon ulanishini o'qib bo'lmaydi (null qaytadi).
export async function getConnectionForTenant(
  c: Client,
  connectionId: number,
  tenant: Tenant,
): Promise<{ id: number; crmType: CrmType; status: string; credentials: Credentials } | null> {
  const r = await c.query(
    `SELECT id, crm_type, status, credentials_enc FROM crm_connections
      WHERE id = $1
        AND ($2::bigint IS NOT NULL AND company_id = $2 OR $3::bigint IS NOT NULL AND store_id = $3)`,
    [connectionId, tenant.companyId ?? null, tenant.storeId ?? null],
  );
  if (!r.rowCount) return null;
  const row = r.rows[0];
  const creds = JSON.parse(decryptSecret(Buffer.from(row.credentials_enc))) as Credentials;
  return { id: Number(row.id), crmType: row.crm_type as CrmType, status: row.status as string, credentials: creds };
}
