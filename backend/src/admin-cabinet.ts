// Super Admin kabineti (§8, §9, §14, §32, §34). Har route: mustaqil 2FA (SA) yoki yordamchi ruxsati → validatsiya → tranzaksiya → audit.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import { audit } from './audit.js';
import { withActor, type Pool } from './db.js';
import { HttpError, idOf } from './errors.js';
import { requireSaMfa, type Auth } from './policy.js';

export const HELPER_PERMS = [
  'companies.view', 'companies.edit', 'stores.view', 'stores.add', 'users.manage',
  'orders.view', 'products.manage', 'stats.view', 'message.send', 'reports.export',
] as const;

const idParam = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);

// SA: mustaqil 2FA sessiyasi. Yordamchi: faqat o'ziga berilgan, faol ruxsat.
export async function requireAdminPerm(pool: Pool, auth: Auth, perm: (typeof HELPER_PERMS)[number]): Promise<void> {
  if (auth.isSuperAdmin) return requireSaMfa(auth);
  const r = await pool.query(
    `SELECT 1 FROM super_admin_helpers h
       JOIN super_admin_helper_permissions p ON p.user_id = h.user_id
      WHERE h.user_id = $1 AND h.is_active AND p.perm_code = $2`,
    [auth.userId, perm],
  );
  if (!r.rowCount) throw new HttpError(403, 'ruxsat yo\'q');
}

export function registerAdminCabinetRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest) => authenticate(pool, req);

  // ---- Xavfsizlik paneli (§14.1)
  app.get('/admin/security/status', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const [lock, sessions, alerts, devices, audits, backup, fails] = await Promise.all([
      pool.query("SELECT (value->>'enabled')::boolean AS enabled, value->>'reason' AS reason FROM system_settings WHERE key = 'emergency_lock'"),
      pool.query(`SELECT count(*)::int AS n FROM sessions s JOIN users u ON u.id = s.user_id
                   WHERE s.revoked_at IS NULL AND s.expires_at > now() AND (u.is_super_admin OR s.is_admin_session)`),
      pool.query('SELECT count(*)::int AS n FROM security_alerts WHERE acknowledged_at IS NULL'),
      pool.query(`SELECT count(*)::int AS n FROM trusted_devices t JOIN users u ON u.id = t.user_id
                   WHERE u.is_super_admin AND t.approved_at IS NULL AND t.revoked_at IS NULL`),
      pool.query('SELECT verify_audit_chain()::bigint AS bad'),
      pool.query('SELECT max(created_at) AS last FROM backups'),
      pool.query(`SELECT count(*)::int AS n FROM login_attempts WHERE success = false AND created_at > now() - interval '24 hours'`),
    ]);
    return {
      emergencyLock: Boolean(lock.rows[0]?.enabled),
      emergencyReason: lock.rows[0]?.reason ?? null,
      activeAdminSessions: sessions.rows[0].n,
      openAlerts: alerts.rows[0].n,
      pendingAdminDevices: devices.rows[0].n,
      brokenAuditRows: Number(audits.rows[0].bad),
      lastBackupAt: backup.rows[0].last,
      failedLogins24h: fails.rows[0].n,
    };
  });

  // ---- Favqulodda bloklash (§3.1 / §10). Yoqish va o'chirish sababsiz bo'lmaydi.
  app.post('/admin/emergency-lock', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const body = z.object({ enabled: z.boolean(), reason: z.string().trim().min(5).max(500) }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const old = await c.query("SELECT value FROM system_settings WHERE key = 'emergency_lock' FOR UPDATE");
      await c.query(
        `UPDATE system_settings SET value = jsonb_build_object('enabled', $1::boolean, 'reason', $2::text, 'since', now()),
                updated_by = current_actor_id(), updated_at = now()
          WHERE key = 'emergency_lock'`,
        [body.enabled, body.reason],
      );
      await c.query('INSERT INTO emergency_events (action, reason, actor_id) VALUES ($1, $2, $3)',
        [body.enabled ? 'enable' : 'disable', body.reason, auth.userId]);
      await audit(c, {
        action: body.enabled ? 'emergency_lock.enable' : 'emergency_lock.disable',
        objectType: 'system', objectId: 'emergency_lock',
        oldValue: old.rows[0]?.value, newValue: { enabled: body.enabled, reason: body.reason },
        success: true, sessionId: auth.sessionId,
      });
    });
    return { ok: true, enabled: body.enabled };
  });

  // ---- Sessiyalar (§34)
  app.get('/admin/sessions', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const r = await pool.query(
      `SELECT s.id, s.user_id, u.telegram_id, s.auth_method, s.ip, s.created_at, s.expires_at,
              s.mfa_verified_at, s.last_seen_at
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.revoked_at IS NULL AND s.expires_at > now() AND (u.is_super_admin OR s.is_admin_session)
        ORDER BY s.created_at DESC LIMIT 200`,
    );
    return { sessions: r.rows };
  });

  app.post('/admin/sessions/:id/revoke', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const sid = z.string().uuid().parse((req.params as { id: string }).id);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query('UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING user_id', [sid]);
      if (!r.rowCount) throw new HttpError(404, 'sessiya topilmadi');
      await audit(c, { action: 'session.revoke', objectType: 'session', objectId: sid, newValue: { userId: r.rows[0].user_id }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Barcha administrator sessiyalarini bekor qilish — joriy sessiyadan tashqari (§10 qadam 3)
  app.post('/admin/sessions/revoke-admins', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const n = await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(
        `UPDATE sessions s SET revoked_at = now()
           FROM users u
          WHERE u.id = s.user_id AND s.revoked_at IS NULL AND s.expires_at > now() AND s.id <> $1
            AND (u.is_super_admin OR s.is_admin_session)
         RETURNING s.id`,
        [auth.sessionId],
      );
      await audit(c, { action: 'session.revoke_admins', objectType: 'session', objectId: null, newValue: { count: r.rowCount }, success: true, sessionId: auth.sessionId });
      return r.rowCount ?? 0;
    });
    return { ok: true, revoked: n };
  });

  app.post('/admin/users/:id/sessions/revoke-all', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const uid = idParam(req);
    const n = await withActor(pool, auth.userId, async (c) => {
      const r = await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL RETURNING id', [uid]);
      await audit(c, { action: 'session.revoke_user', objectType: 'user', objectId: String(uid), newValue: { count: r.rowCount }, success: true, sessionId: auth.sessionId });
      return r.rowCount ?? 0;
    });
    return { ok: true, revoked: n };
  });

  // ---- Qurilmalar (§4: yangi qurilma — SA tasdig'i)
  app.get('/admin/devices', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const r = await pool.query(
      `SELECT t.id, t.user_id, u.telegram_id, t.label, t.first_seen_at, t.approved_at, t.approved_by, t.revoked_at
         FROM trusted_devices t JOIN users u ON u.id = t.user_id
        WHERE u.is_super_admin ORDER BY t.first_seen_at DESC LIMIT 200`,
    );
    return { devices: r.rows };
  });

  app.post('/admin/devices/:id/approve', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const id = idParam(req);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(
        `UPDATE trusted_devices t SET approved_at = now(), approved_by = current_actor_id(), revoked_at = NULL
           FROM users u
          WHERE t.id = $1 AND u.id = t.user_id AND u.is_super_admin AND t.approved_at IS NULL
         RETURNING t.user_id`,
        [id],
      );
      if (!r.rowCount) throw new HttpError(409, 'qurilma topilmadi yoki allaqachon tasdiqlangan');
      await audit(c, { action: 'device.approve', objectType: 'device', objectId: String(id), newValue: { userId: r.rows[0].user_id }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  app.post('/admin/devices/:id/revoke', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const id = idParam(req);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(
        `UPDATE trusted_devices SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING user_id, device_hash`,
        [id],
      );
      if (!r.rowCount) throw new HttpError(404, 'qurilma topilmadi');
      await c.query(
        'UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND device_hash = $2 AND revoked_at IS NULL',
        [r.rows[0].user_id, r.rows[0].device_hash],
      );
      await audit(c, { action: 'device.revoke', objectType: 'device', objectId: String(id), success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // ---- Ogohlantirishlar (§11, §14.9)
  app.get('/admin/alerts', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const q = z.object({ open: z.enum(['0', '1']).optional() }).parse(req.query);
    const r = await pool.query(
      `SELECT id, kind, severity, user_id, payload, created_at, acknowledged_by, acknowledged_at
         FROM security_alerts ${q.open === '1' ? 'WHERE acknowledged_at IS NULL' : ''}
        ORDER BY id DESC LIMIT 200`,
    );
    return { alerts: r.rows };
  });

  app.post('/admin/alerts/:id/ack', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const id = idParam(req);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(
        'UPDATE security_alerts SET acknowledged_by = $2, acknowledged_at = now() WHERE id = $1 AND acknowledged_at IS NULL RETURNING id',
        [id, auth.userId],
      );
      if (!r.rowCount) throw new HttpError(409, 'ogohlantirish topilmadi yoki allaqachon ko\'rilgan');
      await audit(c, { action: 'alert.ack', objectType: 'alert', objectId: String(id), success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // ---- Audit jurnali ko'rinishi (§32). O'zgartirish yo'q: 001 dagi trigger va zanjir.
  app.get('/admin/audit', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const q = z.object({
      before: z.coerce.number().int().positive().optional(),
      limit: z.coerce.number().int().min(1).max(200).default(50),
    }).parse(req.query);
    const r = await pool.query(
      `SELECT id, actor_id, session_id, action, object_type, object_id, old_value, new_value, success, created_at
         FROM audit_logs WHERE ($1::bigint IS NULL OR id < $1) ORDER BY id DESC LIMIT $2`,
      [q.before ?? null, q.limit],
    );
    return { entries: r.rows, nextBefore: r.rows.length ? Number(r.rows[r.rows.length - 1].id) : null };
  });

  // ---- Foydalanuvchilar (§8)
  app.get('/admin/users', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'users.manage');
    const q = z.object({ q: z.string().max(100).optional() }).parse(req.query);
    const like = q.q ? `%${q.q}%` : null;
    const r = await pool.query(
      `SELECT id, telegram_id, full_name, status, is_super_admin, created_at
         FROM users
        WHERE ($1::text IS NULL OR full_name ILIKE $1 OR telegram_id::text ILIKE $1)
        ORDER BY id DESC LIMIT 50`,
      [like],
    );
    return { users: r.rows };
  });

  // Super Admin akkauntini bloklab bo'lmaydi; blok bo'lsa sessiyalar darhol bekor qilinadi
  app.post('/admin/users/:id/status', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'users.manage');
    const uid = idParam(req);
    const body = z.object({ status: z.enum(['active', 'blocked']) }).parse(req.body);
    if (uid === auth.userId) throw new HttpError(409, 'o\'zingizni bloklay olmaysiz');
    await withActor(pool, auth.userId, async (c) => {
      const t = await c.query('SELECT is_super_admin, status FROM users WHERE id = $1 FOR UPDATE', [uid]);
      if (!t.rowCount) throw new HttpError(404, 'foydalanuvchi topilmadi');
      if (t.rows[0].is_super_admin) throw new HttpError(403, 'Super Admin holatini o\'zgartirib bo\'lmaydi');
      await c.query('UPDATE users SET status = $2, updated_at = now() WHERE id = $1', [uid, body.status]);
      if (body.status === 'blocked') {
        await c.query('UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [uid]);
      }
      await audit(c, { action: 'user.status', objectType: 'user', objectId: String(uid), oldValue: { status: t.rows[0].status }, newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // Super admin roli bu yerdan berilmaydi (DB trigger ham to'sadi)
  app.post('/admin/users/:id/roles', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'users.manage');
    const uid = idParam(req);
    const body = z.object({
      roleCode: z.enum(['company_owner', 'store_owner', 'manager', 'assistant', 'customer']),
      scopeType: z.enum(['global', 'company', 'store', 'region']),
      scopeId: z.number().int().positive().optional(),
    }).parse(req.body);
    const id = await withActor(pool, auth.userId, async (c) => {
      const r = await c.query(
        `INSERT INTO user_roles (user_id, role_id, scope_type, scope_id)
         SELECT $1, id, $2, $3 FROM roles WHERE code = $4 RETURNING id`,
        [uid, body.scopeType, body.scopeId ?? null, body.roleCode],
      );
      await audit(c, { action: 'user.role.add', objectType: 'user', objectId: String(uid), newValue: body, success: true, sessionId: auth.sessionId });
      return Number(r.rows[0].id);
    });
    return { id };
  });

  app.delete('/admin/user-roles/:id', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'users.manage');
    const id = idParam(req);
    await withActor(pool, auth.userId, async (c) => {
      const r = await c.query('DELETE FROM user_roles WHERE id = $1 RETURNING user_id', [id]);
      if (!r.rowCount) throw new HttpError(404, 'rol topilmadi');
      await audit(c, { action: 'user.role.remove', objectType: 'user', objectId: String(r.rows[0].user_id), oldValue: { userRoleId: id }, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // ---- Firma va do'kon holati (§8: tasdiqlash va bloklash)
  app.get('/admin/companies', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'companies.view');
    const q = z.object({ status: z.enum(['pending', 'active', 'blocked', 'deleted']).optional() }).parse(req.query);
    const r = await pool.query(
      `SELECT id, name, owner_id, region_id, status, created_at, markup_percent FROM companies
        WHERE ($1::text IS NULL OR status = $1) ORDER BY id DESC LIMIT 200`,
      [q.status ?? null],
    );
    return { companies: r.rows };
  });

  app.post('/admin/companies/:id/status', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'companies.edit');
    const id = idParam(req);
    const body = z.object({ status: z.enum(['active', 'blocked']) }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const old = await c.query('SELECT status FROM companies WHERE id = $1 AND status <> \'deleted\' FOR UPDATE', [id]);
      if (!old.rowCount) throw new HttpError(404, 'firma topilmadi');
      if (old.rows[0].status === 'pending') throw new HttpError(409, 'avval /admin/companies/:id/approve orqali tasdiqlang');
      await c.query('UPDATE companies SET status = $2 WHERE id = $1', [id, body.status]);
      await audit(c, { action: 'company.status', objectType: 'company', objectId: String(id), oldValue: { status: old.rows[0].status }, newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  app.post('/admin/stores/:id/status', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'companies.edit');
    const id = idParam(req);
    const body = z.object({ status: z.enum(['active', 'blocked']) }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const old = await c.query('SELECT status FROM stores WHERE id = $1 AND status <> \'deleted\' FOR UPDATE', [id]);
      if (!old.rowCount) throw new HttpError(404, 'do\'kon topilmadi');
      if (old.rows[0].status === 'pending') throw new HttpError(409, 'avval /admin/stores/:id/approve orqali tasdiqlang');
      await c.query('UPDATE stores SET status = $2 WHERE id = $1', [id, body.status]);
      await audit(c, { action: 'store.status', objectType: 'store', objectId: String(id), oldValue: { status: old.rows[0].status }, newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // ---- Limitlar (§8: firma va do'konlar soni). Qiymat services.ts da majburan tekshiriladi.
  app.get('/admin/limits', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const r = await pool.query("SELECT value FROM system_settings WHERE key = 'limits'");
    return r.rows[0].value;
  });

  app.put('/admin/limits', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const body = z.object({
      max_companies: z.number().int().min(1).max(1_000_000),
      max_stores_per_company: z.number().int().min(1).max(10_000),
    }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const old = await c.query("SELECT value FROM system_settings WHERE key = 'limits' FOR UPDATE");
      await c.query(
        `UPDATE system_settings SET value = $1::jsonb, updated_by = current_actor_id(), updated_at = now() WHERE key = 'limits'`,
        [JSON.stringify(body)],
      );
      await audit(c, { action: 'limits.set', objectType: 'system', objectId: 'limits', oldValue: old.rows[0]?.value, newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // ---- Yordamchilar (§9). Faqat SA qo'shadi/o'zgartiradi; yordamchi o'zini kengaytira olmaydi.
  app.get('/admin/helpers', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const r = await pool.query(
      `SELECT h.user_id, u.telegram_id, u.full_name, h.is_active,
              coalesce(array_agg(p.perm_code ORDER BY p.perm_code) FILTER (WHERE p.perm_code IS NOT NULL), '{}') AS permissions
         FROM super_admin_helpers h
         JOIN users u ON u.id = h.user_id
         LEFT JOIN super_admin_helper_permissions p ON p.user_id = h.user_id
        GROUP BY h.user_id, u.telegram_id, u.full_name, h.is_active
        ORDER BY h.user_id`,
    );
    return { helpers: r.rows };
  });

  app.post('/admin/helpers', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const body = z.object({
      telegramId: z.number().int().positive(),
      permissions: z.array(z.enum(HELPER_PERMS)).min(1).max(HELPER_PERMS.length),
    }).parse(req.body);
    const uid = await withActor(pool, auth.userId, async (c) => {
      const u = await c.query('SELECT id, status, is_super_admin FROM users WHERE telegram_id = $1 FOR UPDATE', [body.telegramId]);
      if (!u.rowCount) throw new HttpError(404, 'foydalanuvchi avval botga kirishi kerak');
      if (u.rows[0].is_super_admin) throw new HttpError(409, 'Super Admin yordamchi etib tayinlanmaydi');
      if (u.rows[0].status !== 'active') throw new HttpError(409, 'foydalanuvchi faol emas');
      const id = Number(u.rows[0].id);
      await c.query(
        `INSERT INTO super_admin_helpers (user_id, added_by) VALUES ($1, current_actor_id())
         ON CONFLICT (user_id) DO UPDATE SET is_active = true, updated_at = now()`,
        [id],
      );
      await c.query('DELETE FROM super_admin_helper_permissions WHERE user_id = $1', [id]);
      for (const p of body.permissions) {
        await c.query(
          'INSERT INTO super_admin_helper_permissions (user_id, perm_code, granted_by) VALUES ($1, $2, current_actor_id())',
          [id, p],
        );
      }
      await c.query(
        `INSERT INTO security_alerts (kind, severity, user_id, payload)
         VALUES ('admin_assigned', 'warning', $1, jsonb_build_object('permissions', $2::text[]))`,
        [id, body.permissions],
      );
      await audit(c, { action: 'helper.add', objectType: 'user', objectId: String(id), newValue: body.permissions, success: true, sessionId: auth.sessionId });
      return id;
    });
    return { userId: uid };
  });

  app.put('/admin/helpers/:userId', async (req) => {
    const auth = await who(req);
    requireSaMfa(auth);
    const uid = idParam(req, 'userId');
    const body = z.object({
      isActive: z.boolean().optional(),
      permissions: z.array(z.enum(HELPER_PERMS)).max(HELPER_PERMS.length).optional(),
    }).parse(req.body);
    await withActor(pool, auth.userId, async (c) => {
      const h = await c.query('SELECT is_active FROM super_admin_helpers WHERE user_id = $1 FOR UPDATE', [uid]);
      if (!h.rowCount) throw new HttpError(404, 'yordamchi topilmadi');
      if (body.isActive !== undefined) {
        await c.query('UPDATE super_admin_helpers SET is_active = $2, updated_at = now() WHERE user_id = $1', [uid, body.isActive]);
      }
      if (body.permissions) {
        await c.query('DELETE FROM super_admin_helper_permissions WHERE user_id = $1', [uid]);
        for (const p of body.permissions) {
          await c.query(
            'INSERT INTO super_admin_helper_permissions (user_id, perm_code, granted_by) VALUES ($1, $2, current_actor_id())',
            [uid, p],
          );
        }
      }
      await audit(c, { action: 'helper.update', objectType: 'user', objectId: String(uid), oldValue: { isActive: h.rows[0].is_active }, newValue: body, success: true, sessionId: auth.sessionId });
    });
    return { ok: true };
  });

  // ---- Statistika (§33, §9 "stats.view"): yordamchi ham ko'ra oladi
  app.get('/admin/stats', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'stats.view');
    const r = await pool.query(
      `SELECT
         (SELECT count(*)::int FROM companies WHERE status = 'active') AS companies_active,
         (SELECT count(*)::int FROM companies WHERE status = 'pending') AS companies_pending,
         (SELECT count(*)::int FROM stores WHERE status = 'active') AS stores_active,
         (SELECT count(*)::int FROM users WHERE status = 'active') AS users_active,
         (SELECT count(*)::int FROM orders WHERE created_at >= date_trunc('day', now())) AS orders_today`,
    );
    return r.rows[0];
  });
}
