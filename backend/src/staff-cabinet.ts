// Menejer va yordamchi xodimlar kabineti (§12). Xodim o'z ish joylari va huquqlarini ko'radi.
// Egasi (firma yoki do'kon) xodimga individual huquq beradi yoki bekor qiladi. Xodim o'z huquqini o'zgartira olmaydi:
// huquq berish 'staff.manage' talab qiladi, bu esa menejer/yordamchida yo'q.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { requireCan, type Auth, type Scope } from './policy.js';

// §12 ro'yxati → mavjud permission kodlari. Admin/backup/region huquqlari bu yo'l orqali berilmaydi.
export const STAFF_GRANTABLE = [
  'order.view', 'order.accept', 'order.reject', 'order.status.change',
  'product.view', 'product.edit', 'product.price.update',
  'inventory.manage', 'report.view', 'staff.manage', 'delivery.handle', 'delivery.manage',
] as const;
export type StaffGrantable = (typeof STAFF_GRANTABLE)[number];

const pid = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);

// Xodim roli shu doirada bormi? Egasi bu orqali huquq bera olmaydi.
async function staffRoleIn(c: { query: Pool["query"] }, urId: number, scopeType: 'company' | 'store', scopeId: number): Promise<{ userId: number; code: string }> {
  const r = await c.query(
    `SELECT ur.user_id, r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id
      WHERE ur.id = $1 AND ur.scope_type = $2 AND ur.scope_id = $3`,
    [urId, scopeType, scopeId],
  );
  if (!r.rowCount) throw new HttpError(404, 'xodim topilmadi');
  if (r.rows[0].code === 'company_owner' || r.rows[0].code === 'store_owner') {
    throw new HttpError(409, 'egasi uchun alohida huquq berilmaydi');
  }
  return { userId: r.rows[0].user_id, code: r.rows[0].code };
}

function registerGrantRoutes(app: FastifyInstance, pool: Pool, scopeType: 'company' | 'store') {
  const base = scopeType === 'company' ? '/companies/:id/staff/:urId/grants' : '/stores/:id/staff/:urId/grants';
  const scopeOf = (req: FastifyRequest): Scope => {
    const id = pid(req);
    return scopeType === 'company' ? { companyId: id } : { storeId: id };
  };
  const who = (req: FastifyRequest): Promise<Auth> => authenticate(pool, req);

  app.get(base, async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const urId = pid(req, 'urId');
    await requireCan(pool, auth, 'staff.manage', scopeOf(req));
    const t = await staffRoleIn(pool, urId, scopeType, id);
    const r = await pool.query(
      `SELECT p.code AS permission, g.id AS grant_id, g.created_at
         FROM user_permission_grants g JOIN permissions p ON p.id = g.permission_id
        WHERE g.user_id = $1 AND g.scope_type = $2 AND g.scope_id = $3
          AND g.revoked_at IS NULL AND (g.valid_until IS NULL OR g.valid_until > now())
        ORDER BY p.code`,
      [t.userId, scopeType, id],
    );
    return { role: t.code, grantable: STAFF_GRANTABLE, grants: r.rows };
  });

  app.post(base, async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const urId = pid(req, 'urId');
    await requireCan(pool, auth, 'staff.manage', scopeOf(req));
    const body = z.object({ permission: z.enum(STAFF_GRANTABLE) }).parse(req.body);
    const gid = await withActor(pool, auth.userId, async (c) => {
      const t = await staffRoleIn(c, urId, scopeType, id);
      const p = await c.query('SELECT id FROM permissions WHERE code = $1', [body.permission]);
      const g = await c.query(
        `INSERT INTO user_permission_grants (user_id, permission_id, scope_type, scope_id, granted_by)
         VALUES ($1, $2, $3, $4, current_actor_id()) RETURNING id`,
        [t.userId, p.rows[0].id, scopeType, id],
      );
      await audit(c, { action: 'staff.grant', objectType: 'user', objectId: String(t.userId), newValue: { permission: body.permission, scope: scopeType, scopeId: id }, success: true, sessionId: auth.sessionId });
      return g.rows[0].id as number;
    });
    return { id: gid };
  });

  app.delete(`${base}/:permission`, async (req) => {
    const auth = await who(req);
    const id = pid(req);
    const urId = pid(req, 'urId');
    await requireCan(pool, auth, 'staff.manage', scopeOf(req));
    const permission = z.enum(STAFF_GRANTABLE).parse((req.params as { permission: string }).permission);
    await withActor(pool, auth.userId, async (c) => {
      const t = await staffRoleIn(c, urId, scopeType, id);
      const r = await c.query(
        `UPDATE user_permission_grants g SET revoked_at = now()
           FROM permissions p
          WHERE p.id = g.permission_id AND p.code = $1 AND g.user_id = $2
            AND g.scope_type = $3 AND g.scope_id = $4 AND g.revoked_at IS NULL
         RETURNING g.id`,
        [permission, t.userId, scopeType, id],
      );
      if (!r.rowCount) throw new HttpError(404, 'faol huquq topilmadi');
      await audit(c, { action: 'staff.revoke', objectType: 'user', objectId: String(t.userId), oldValue: { permission, scope: scopeType, scopeId: id }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });
}

export function registerStaffCabinetRoutes(app: FastifyInstance, pool: Pool): void {
  // Xodimning o'z ish joylari: rol huquqlari + individual huquqlar (faqat faol)
  app.get('/me/workplaces', async (req) => {
    const auth = await authenticate(pool, req);
    const r = await pool.query(
      `SELECT ur.scope_type, ur.scope_id, r.code AS role,
              coalesce(c.name, s.name) AS name,
              (SELECT coalesce(array_agg(p.code ORDER BY p.code), '{}')
                 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
                WHERE rp.role_id = r.id) AS role_permissions,
              (SELECT coalesce(array_agg(p.code ORDER BY p.code), '{}')
                 FROM user_permission_grants g JOIN permissions p ON p.id = g.permission_id
                WHERE g.user_id = ur.user_id AND g.scope_type = ur.scope_type AND g.scope_id = ur.scope_id
                  AND g.revoked_at IS NULL AND (g.valid_until IS NULL OR g.valid_until > now())) AS granted_permissions
         FROM user_roles ur
         JOIN roles r ON r.id = ur.role_id
         LEFT JOIN companies c ON ur.scope_type = 'company' AND c.id = ur.scope_id
         LEFT JOIN stores s ON ur.scope_type = 'store' AND s.id = ur.scope_id
        WHERE ur.user_id = $1 AND ur.scope_type IN ('company','store') AND r.code <> 'customer'
          AND coalesce(c.status, s.status, 'active') NOT IN ('blocked','deleted')
        ORDER BY ur.scope_type, ur.scope_id, r.code`,
      [auth.userId],
    );
    return { workplaces: r.rows };
  });

  registerGrantRoutes(app, pool, 'company');
  registerGrantRoutes(app, pool, 'store');
}
