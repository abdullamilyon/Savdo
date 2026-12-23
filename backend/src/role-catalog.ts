// Rol katalogi (Dizayn.txt §3, §4, §8). Faqat Super Admin (route policy: sa).
// Tizim rollari o'chirilmaydi (DB trigger ham taqiqlaydi). super_admin roli bu yerda tahrirlanmaydi.
// Har o'zgarish role_change_history ga yoziladi (append-only).
import { audit } from './audit.js';
import type { Client } from './db.js';
import { HttpError } from './errors.js';

const CODE_RE = /^[a-z][a-z0-9_]{2,39}$/;
const RESERVED = new Set(['super_admin']);

async function assertPermsExist(c: Client, perms: string[]): Promise<void> {
  const uniq = [...new Set(perms)];
  const r = await c.query('SELECT code FROM permissions WHERE code = ANY($1::text[])', [uniq]);
  const found = new Set(r.rows.map((x) => x.code as string));
  const missing = uniq.filter((p) => !found.has(p));
  if (missing.length) throw new HttpError(400, `noma'lum ruxsatlar: ${missing.join(', ')}`);
}

async function currentPerms(c: Client, roleId: number): Promise<string[]> {
  const r = await c.query(
    `SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id
      WHERE rp.role_id = $1 ORDER BY p.code`,
    [roleId],
  );
  return r.rows.map((x) => x.code as string);
}

export async function createCustomRole(
  c: Client,
  input: { code: string; nameUz: string; nameRu: string; permissions: string[] },
  sessionId: string,
): Promise<{ roleId: number }> {
  if (!CODE_RE.test(input.code) || RESERVED.has(input.code)) throw new HttpError(400, 'rol kodi noto\'g\'ri');
  await assertPermsExist(c, input.permissions);
  const ins = await c.query(
    `INSERT INTO roles (code, name_uz, name_ru, is_system, created_by)
     VALUES ($1, $2, $3, false, current_actor_id()) RETURNING id`,
    [input.code, input.nameUz, input.nameRu],
  ).catch((e: { code?: string }) => {
    if (e.code === '23505') throw new HttpError(409, 'bunday rol kodi mavjud');
    throw e;
  });
  const roleId = Number(ins.rows[0].id);
  await c.query(
    `INSERT INTO role_permissions (role_id, permission_id)
     SELECT $1, p.id FROM permissions p WHERE p.code = ANY($2::text[])`,
    [roleId, [...new Set(input.permissions)]],
  );
  const after = await currentPerms(c, roleId);
  await c.query(
    `INSERT INTO role_change_history (role_id, role_code, change_type, before_value, after_value, actor_id)
     VALUES ($1, $2, 'role_created', NULL, $3, current_actor_id())`,
    [roleId, input.code, JSON.stringify({ permissions: after })],
  );
  await audit(c, { action: 'role.create', objectType: 'role', objectId: input.code, newValue: { permissions: after }, success: true, sessionId });
  return { roleId };
}

// Ruxsatlar to'plamini to'liq almashtiradi. reason majburiy (Dizayn §8: sabab matni).
export async function setRolePermissions(
  c: Client,
  code: string,
  permissions: string[],
  reason: string,
  sessionId: string,
): Promise<{ added: string[]; removed: string[] }> {
  if (RESERVED.has(code)) throw new HttpError(403, 'super_admin ruxsatlari bu yerda o\'zgartirilmaydi');
  if (!reason || reason.trim().length < 5) throw new HttpError(400, 'o\'zgarish sababi kiritilishi shart');
  const r = await c.query('SELECT id FROM roles WHERE code = $1 FOR UPDATE', [code]);
  if (!r.rowCount) throw new HttpError(404, 'rol topilmadi');
  const roleId = Number(r.rows[0].id);
  await assertPermsExist(c, permissions);

  const before = await currentPerms(c, roleId);
  await c.query('DELETE FROM role_permissions WHERE role_id = $1', [roleId]);
  await c.query(
    `INSERT INTO role_permissions (role_id, permission_id)
     SELECT $1, p.id FROM permissions p WHERE p.code = ANY($2::text[])`,
    [roleId, [...new Set(permissions)]],
  );
  const after = await currentPerms(c, roleId);
  const added = after.filter((p) => !before.includes(p));
  const removed = before.filter((p) => !after.includes(p));

  await c.query(
    `INSERT INTO role_change_history (role_id, role_code, change_type, before_value, after_value, reason, actor_id)
     VALUES ($1, $2, 'role_permissions_changed', $3, $4, $5, current_actor_id())`,
    [roleId, code, JSON.stringify({ permissions: before }), JSON.stringify({ permissions: after }), reason],
  );
  await audit(c, { action: 'role.permissions', objectType: 'role', objectId: code, oldValue: { permissions: before }, newValue: { permissions: after }, success: true, sessionId });
  return { added, removed };
}

export async function deleteCustomRole(c: Client, code: string, sessionId: string): Promise<void> {
  const r = await c.query('SELECT id, is_system FROM roles WHERE code = $1 FOR UPDATE', [code]);
  if (!r.rowCount) throw new HttpError(404, 'rol topilmadi');
  if (r.rows[0].is_system) throw new HttpError(403, 'tizim roli o\'chirilmaydi');
  const roleId = Number(r.rows[0].id);
  const used = await c.query('SELECT count(*)::int AS n FROM user_roles WHERE role_id = $1', [roleId]);
  if (used.rows[0].n > 0) throw new HttpError(409, 'rol foydalanuvchilarga biriktirilgan; avval ularni olib tashlang');
  const before = await currentPerms(c, roleId);
  await c.query(
    `INSERT INTO role_change_history (role_id, role_code, change_type, before_value, actor_id)
     VALUES ($1, $2, 'role_deleted', $3, current_actor_id())`,
    [roleId, code, JSON.stringify({ permissions: before })],
  );
  await c.query('DELETE FROM role_permissions WHERE role_id = $1', [roleId]);
  await c.query('DELETE FROM roles WHERE id = $1', [roleId]);
  await audit(c, { action: 'role.delete', objectType: 'role', objectId: code, oldValue: { permissions: before }, success: true, sessionId });
}

export async function listRoles(c: Client): Promise<Array<{ code: string; nameUz: string; nameRu: string; isSystem: boolean; permissions: string[] }>> {
  const r = await c.query(
    `SELECT r.id, r.code, r.name_uz, r.name_ru, r.is_system FROM roles r ORDER BY r.is_system DESC, r.code`,
  );
  const out = [];
  for (const row of r.rows) {
    out.push({
      code: row.code as string,
      nameUz: row.name_uz as string,
      nameRu: row.name_ru as string,
      isSystem: Boolean(row.is_system),
      permissions: await currentPerms(c, Number(row.id)),
    });
  }
  return out;
}
