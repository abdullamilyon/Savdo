// Biznes qoidalari: firma, do'kon, yordamchi limiti, obuna, katalog.
import type { Client, Pool } from './db.js';
import { audit } from './audit.js';
import { HttpError } from './errors.js';

// §8: firma va do'kon limitlari (system_settings 'limits'). Sanash FOR UPDATE bilan — parallel yaratish limitni buzmaydi.
export async function readLimits(c: Client): Promise<{ max_companies: number; max_stores_per_company: number }> {
  const r = await c.query("SELECT value FROM system_settings WHERE key = 'limits'");
  return r.rows[0]?.value ?? { max_companies: 1000, max_stores_per_company: 20 };
}

export async function createCompany(c: Client, ownerId: number, name: string, regionId: number | null, sessionId: string): Promise<{ id: number; status: string }> {
  await c.query("SELECT pg_advisory_xact_lock(7731002)");
  const cnt = await c.query("SELECT count(*)::int AS n FROM companies WHERE status <> 'deleted'");
  if (cnt.rows[0].n >= (await readLimits(c)).max_companies) throw new HttpError(409, 'firmalar limiti tugagan');
  const r = await c.query(
    'INSERT INTO companies (name, owner_id, region_id) VALUES ($1, $2, $3) RETURNING id, status',
    [name, ownerId, regionId],
  );
  const id = Number(r.rows[0].id);
  await c.query('INSERT INTO company_staff_limits (company_id) VALUES ($1)', [id]);
  await c.query(
    `INSERT INTO user_roles (user_id, role_id, scope_type, scope_id)
     SELECT $1, id, 'company', $2 FROM roles WHERE code = 'company_owner'`,
    [ownerId, id],
  );
  await audit(c, { action: 'company.create', objectType: 'company', objectId: String(id), newValue: { name }, success: true, sessionId });
  return { id, status: r.rows[0].status as string };
}

export async function approveCompany(c: Client, companyId: number, sessionId: string): Promise<void> {
  const r = await c.query(
    `UPDATE companies SET status = 'active', approved_by = current_actor_id(), approved_at = now()
      WHERE id = $1 AND status = 'pending' RETURNING owner_id`,
    [companyId],
  );
  if (!r.rowCount) throw new HttpError(409, 'firma topilmadi yoki allaqachon tasdiqlangan');
  await audit(c, { action: 'company.approve', objectType: 'company', objectId: String(companyId), success: true, sessionId });
}

export async function createStore(c: Client, companyId: number, name: string, regionId: number, sessionId: string): Promise<{ id: number }> {
  await c.query('SELECT id FROM companies WHERE id = $1 FOR UPDATE', [companyId]);
  const cnt = await c.query("SELECT count(*)::int AS n FROM stores WHERE company_id = $1 AND status <> 'deleted'", [companyId]);
  if (cnt.rows[0].n >= (await readLimits(c)).max_stores_per_company) throw new HttpError(409, 'do\'konlar limiti tugagan');
  const r = await c.query(
    'INSERT INTO stores (company_id, name, region_id) VALUES ($1, $2, $3) RETURNING id',
    [companyId, name, regionId],
  );
  const id = Number(r.rows[0].id);
  await audit(c, { action: 'store.create', objectType: 'store', objectId: String(id), success: true, sessionId });
  return { id };
}

export async function approveStore(c: Client, storeId: number, sessionId: string): Promise<void> {
  const r = await c.query(
    `UPDATE stores SET status = 'active', approved_by = current_actor_id(), approved_at = now()
      WHERE id = $1 AND status = 'pending' RETURNING id`,
    [storeId],
  );
  if (!r.rowCount) throw new HttpError(409, 'do\'kon topilmadi yoki allaqachon tasdiqlangan');
  await audit(c, { action: 'store.approve', objectType: 'store', objectId: String(storeId), success: true, sessionId });
}

// §41.7: yordamchi qo'shish. Limit qatori FOR UPDATE bilan qulflanadi — parallel so'rovlar limitni buzmaydi.
export async function addStaff(
  c: Client,
  companyId: number,
  body: { telegramId: number; roleCode: 'manager' | 'assistant'; storeId?: number },
  sessionId: string,
): Promise<{ userId: number }> {
  await c.query('INSERT INTO company_staff_limits (company_id) VALUES ($1) ON CONFLICT DO NOTHING', [companyId]);
  await c.query('SELECT company_id FROM company_staff_limits WHERE company_id = $1 FOR UPDATE', [companyId]);

  const co = await c.query('SELECT status FROM companies WHERE id = $1', [companyId]);
  if (!co.rowCount) throw new HttpError(404, 'firma topilmadi');
  if (co.rows[0].status !== 'active') throw new HttpError(409, 'firma faol emas');

  if (body.storeId !== undefined) {
    const st = await c.query('SELECT company_id FROM stores WHERE id = $1', [body.storeId]);
    if (!st.rowCount || Number(st.rows[0].company_id) !== companyId) throw new HttpError(409, 'do\'kon shu firmaga tegishli emas');
  }

  const avail = await c.query('SELECT company_staff_available($1)::int AS n', [companyId]);
  if (avail.rows[0].n <= 0) throw new HttpError(409, 'yordamchi limiti tugagan');

  const u = await c.query(
    `INSERT INTO users (telegram_id, status) VALUES ($1, 'active')
     ON CONFLICT (telegram_id) DO UPDATE SET telegram_id = EXCLUDED.telegram_id
     RETURNING id`,
    [body.telegramId],
  );
  const userId = Number(u.rows[0].id);

  await c.query(
    `INSERT INTO employees (user_id, company_id, store_id, position, status) VALUES ($1, $2, $3, $4, 'active')`,
    [userId, companyId, body.storeId ?? null, body.roleCode],
  );
  await c.query(
    `INSERT INTO user_roles (user_id, role_id, scope_type, scope_id)
     SELECT $1, id, $2, $3 FROM roles WHERE code = $4`,
    [userId, body.storeId !== undefined ? 'store' : 'company', body.storeId ?? companyId, body.roleCode],
  );
  await audit(c, { action: 'staff.add', objectType: 'user', objectId: String(userId), newValue: { companyId, role: body.roleCode }, success: true, sessionId });
  return { userId };
}

export async function activateSubscription(
  c: Client,
  companyId: number,
  body: { planCode: string; days: number; amount: number; paymentRef: string },
  sessionId: string,
): Promise<{ subscriptionId: number }> {
  const plan = await c.query('SELECT id FROM subscription_plans WHERE code = $1 AND is_active', [body.planCode]);
  if (!plan.rowCount) throw new HttpError(404, 'tarif topilmadi');

  await c.query(
    `UPDATE company_subscriptions SET status = 'expired', ends_at = now()
      WHERE company_id = $1 AND status IN ('trial','active')`,
    [companyId],
  );
  const s = await c.query(
    `INSERT INTO company_subscriptions (company_id, plan_id, status, starts_at, ends_at)
     VALUES ($1, $2, 'active', now(), now() + make_interval(days => $3)) RETURNING id`,
    [companyId, plan.rows[0].id, body.days],
  );
  await c.query(
    `INSERT INTO subscription_payments (company_id, subscription_id, amount, provider, external_id, status, paid_at)
     VALUES ($1, $2, $3, 'manual', $4, 'paid', now())`,
    [companyId, s.rows[0].id, body.amount, body.paymentRef],
  );
  await audit(c, { action: 'subscription.activate', objectType: 'company', objectId: String(companyId), newValue: body, success: true, sessionId });
  return { subscriptionId: Number(s.rows[0].id) };
}

// §41.3–§41.5 + §41.10 + §5: do'konchi uchun ko'rinadigan mahsulotlar.
// Har shart SQL da: SA tasdig'i, firma ko'rinishi, kategoriya, hudud, SA taqiqi.
export async function customerCatalog(pool: Pool, storeId: number): Promise<Array<{ id: number; name: string; description: string | null }>> {
  const r = await pool.query(
    `SELECT p.id, p.name, p.description
       FROM company_products cp
       JOIN companies co ON co.id = cp.company_id
       JOIN products p ON p.id = cp.product_id
       JOIN stores s ON s.company_id = co.id AND s.id = $1
       LEFT JOIN store_product_rules spr ON spr.store_id = s.id AND spr.product_id = p.id
      WHERE s.status = 'active' AND co.status = 'active'
        AND cp.approved_by_super_admin AND cp.is_visible
        AND p.status = 'active'
        AND COALESCE(spr.is_visible, true)
        AND (p.category_id IS NULL OR EXISTS (
              SELECT 1 FROM company_category_rules ccr
               WHERE ccr.company_id = co.id AND ccr.category_id = p.category_id AND ccr.is_visible))
        AND EXISTS (
              SELECT 1 FROM company_regions cr
               WHERE cr.company_id = co.id AND cr.region_id = s.region_id AND cr.is_allowed)
        AND EXISTS (
              SELECT 1 FROM product_area_rules r
               WHERE r.company_id = co.id AND r.product_id = p.id AND r.region_id = s.region_id
                 AND r.is_allowed AND (r.valid_until IS NULL OR r.valid_until > now()))
        AND NOT EXISTS (
              SELECT 1 FROM product_area_rules r
               WHERE r.company_id = co.id AND r.product_id = p.id AND r.region_id = s.region_id
                 AND NOT r.is_allowed AND (r.valid_until IS NULL OR r.valid_until > now()))
        AND NOT EXISTS (
              SELECT 1 FROM super_admin_blocks b
               WHERE b.released_at IS NULL AND (
                     (b.target_type = 'product' AND b.target_id = p.id)
                  OR (b.target_type = 'category' AND b.target_id = p.category_id)
                  OR (b.target_type = 'company' AND b.target_id = co.id)
                  OR (b.target_type = 'store' AND b.target_id = s.id)
                  OR (b.target_type = 'store_product' AND b.target_id = p.id AND b.store_id = s.id)
                  OR (b.target_type = 'region' AND b.target_id = s.region_id AND b.company_id IS NULL)))
      ORDER BY p.name`,
    [storeId],
  );
  return r.rows;
}
