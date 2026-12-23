// Ruxsat tekshiruvi (ARXITEKTURA.md §4, §41.10). Frontend yashirishi bu yerni almashtirmaydi.
import type { Pool } from './db.js';
import { HttpError } from './errors.js';

export interface Auth {
  userId: number;
  sessionId: string;
  isSuperAdmin: boolean;
  mfaVerified: boolean;
}

export interface Scope {
  companyId?: number;
  storeId?: number;
  regionId?: number;
}

export async function can(pool: Pool, userId: number, permission: string, scope: Scope): Promise<boolean> {
  const r = await pool.query(
    `SELECT ur.scope_type, ur.scope_id
       FROM user_roles ur
       JOIN role_permissions rp ON rp.role_id = ur.role_id
       JOIN permissions p ON p.id = rp.permission_id
      WHERE ur.user_id = $1 AND p.code = $2
     UNION ALL
     SELECT g.scope_type, g.scope_id
       FROM user_permission_grants g
       JOIN permissions p ON p.id = g.permission_id
      WHERE g.user_id = $1 AND p.code = $2 AND g.revoked_at IS NULL
        AND (g.valid_until IS NULL OR g.valid_until > now())`,
    [userId, permission],
  );
  for (const row of r.rows) {
    if (row.scope_type === 'global') return true;
    if (row.scope_type === 'company' && scope.companyId === Number(row.scope_id)) return true;
    if (row.scope_type === 'store' && scope.storeId === Number(row.scope_id)) return true;
    if (row.scope_type === 'region' && scope.regionId === Number(row.scope_id)) return true;
  }
  return false;
}

export async function requireCan(pool: Pool, auth: Auth, permission: string, scope: Scope = {}): Promise<void> {
  if (auth.isSuperAdmin) return requireSaMfa(auth);
  if (!(await can(pool, auth.userId, permission, scope))) {
    throw new HttpError(403, 'ruxsat yo\'q');
  }
}

// §17: Telegram akkaunti yagona kalit emas. Super Admin har qanday amali mustaqil 2FA sessiyasini talab qiladi.
export function requireSuperAdmin(auth: Auth): void {
  if (!auth.isSuperAdmin) throw new HttpError(403, 'faqat Super Admin');
  if (!auth.mfaVerified) throw new HttpError(403, 'mustaqil 2FA sessiyasi kerak');
}

// Super Admin kabineti (§4, §13): Telegram-only sessiya yetmaydi — mustaqil parol + TOTP sessiyasi kerak.
export function requireSaMfa(auth: Auth): void {
  requireSuperAdmin(auth);
}
