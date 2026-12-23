// Foydalanuvchining samarali ruxsatlari (Dizayn.txt §5.3). Frontend menyuni shundan yasaydi.
// Xavfsizlik uchun emas: haqiqiy tekshiruv har route da requireCan / requireAdminPerm bilan.
import type { Pool } from './db.js';
import type { Auth } from './policy.js';

export interface EffectivePermissions {
  isSuperAdmin: boolean;
  roles: Array<{ code: string; scopeType: string; scopeId: number | null }>;
  permissions: Array<{ code: string; scopeType: string; scopeId: number | null; source: 'role' | 'grant' }>;
  helperPermissions: string[];
}

export async function effectivePermissions(pool: Pool, auth: Auth): Promise<EffectivePermissions> {
  const roles = await pool.query(
    `SELECT r.code, ur.scope_type, ur.scope_id
       FROM user_roles ur JOIN roles r ON r.id = ur.role_id
      WHERE ur.user_id = $1 AND r.is_active
      ORDER BY r.code`,
    [auth.userId],
  );
  const rolePerms = await pool.query(
    `SELECT DISTINCT p.code, ur.scope_type, ur.scope_id
       FROM user_roles ur
       JOIN role_permissions rp ON rp.role_id = ur.role_id
       JOIN permissions p ON p.id = rp.permission_id
      WHERE ur.user_id = $1
      ORDER BY p.code`,
    [auth.userId],
  );
  const grants = await pool.query(
    `SELECT p.code, g.scope_type, g.scope_id
       FROM user_permission_grants g JOIN permissions p ON p.id = g.permission_id
      WHERE g.user_id = $1 AND g.revoked_at IS NULL
        AND (g.valid_until IS NULL OR g.valid_until > now())
      ORDER BY p.code`,
    [auth.userId],
  );
  const helper = await pool.query(
    `SELECT p.perm_code FROM super_admin_helpers h
       JOIN super_admin_helper_permissions p ON p.user_id = h.user_id
      WHERE h.user_id = $1 AND h.is_active ORDER BY p.perm_code`,
    [auth.userId],
  );
  const perms = [
    ...rolePerms.rows.map((r) => ({ code: r.code as string, scopeType: r.scope_type as string, scopeId: r.scope_id === null ? null : Number(r.scope_id), source: 'role' as const })),
    ...grants.rows.map((r) => ({ code: r.code as string, scopeType: r.scope_type as string, scopeId: r.scope_id === null ? null : Number(r.scope_id), source: 'grant' as const })),
  ];
  return {
    isSuperAdmin: auth.isSuperAdmin,
    roles: roles.rows.map((r) => ({ code: r.code as string, scopeType: r.scope_type as string, scopeId: r.scope_id === null ? null : Number(r.scope_id) })),
    permissions: perms,
    helperPermissions: helper.rows.map((r) => r.perm_code as string),
  };
}

// Kabinet tanlash: super admin > yordamchi > firma/do'kon > iste'molchi
export function pickCabinet(p: EffectivePermissions): 'super_admin' | 'super_admin_assistant' | 'company' | 'store' | 'customer' {
  if (p.isSuperAdmin) return 'super_admin';
  if (p.helperPermissions.length) return 'super_admin_assistant';
  const codes = new Set(p.permissions.map((x) => x.code));
  const scopes = new Set(p.permissions.map((x) => x.scopeType));
  if (scopes.has('company') && [...codes].some((c) => c.startsWith('company.') || c.startsWith('order.') || c === 'store.approve')) return 'company';
  if (scopes.has('store')) return 'store';
  return 'customer';
}
