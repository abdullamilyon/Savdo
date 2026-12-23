import { buildXlsx } from './xlsx-writer.js';
// Hisobot va statistika (§33). Sotuv = accepted, preparing, shipped, delivered buyurtmalar.
// Pul summalari valyuta bo'yicha alohida (§43.2): turli valyutalar hech qachon qo'shilmaydi.
// Hisob-kitob serverda (§44.13). CSV Excel bilan ochiladi; .xlsx va PDF hali yo'q.
import type { Pool } from './db.js';
import { HttpError } from './errors.js';

export const SALE_STATUSES = ['accepted', 'preparing', 'shipped', 'delivered'] as const;
export const PERIODS = ['day', 'week', 'month'] as const;
export type Period = (typeof PERIODS)[number];
export type Range = { from: string; to: string };
export type Scope = { companyId: number } | { storeId: number } | { regionId?: number | null };

const DAY_MS = 86_400_000;
const MAX_RANGE_DAYS = 366;

export function resolveRange(from?: string, to?: string, now = new Date()): Range {
  const toD = to
    ? new Date(`${to}T00:00:00Z`)
    : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  const fromD = from ? new Date(`${from}T00:00:00Z`) : new Date(toD.getTime() - 30 * DAY_MS);
  if (Number.isNaN(fromD.getTime()) || Number.isNaN(toD.getTime())) throw new HttpError(400, 'sana noto\'g\'ri');
  if (fromD >= toD) throw new HttpError(400, 'boshlanish sanasi tugashidan oldin bo\'lishi kerak');
  if ((toD.getTime() - fromD.getTime()) / DAY_MS > MAX_RANGE_DAYS) {
    throw new HttpError(400, `oraliq ${MAX_RANGE_DAYS} kundan oshmasin`);
  }
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(fromD), to: iso(toD) };
}

// Parametrlar: [period?, statuses, from, to, ...scope]. Scope o'z parametrini qo'shadi.
function scopeClause(scope: Scope, params: unknown[]): string {
  if ('storeId' in scope) { params.push(scope.storeId); return `o.store_id = $${params.length}`; }
  if ('companyId' in scope) { params.push(scope.companyId); return `s.company_id = $${params.length}`; }
  params.push(scope.regionId ?? null);
  return `($${params.length}::bigint IS NULL OR s.region_id = $${params.length})`;
}

function baseParams(range: Range): unknown[] {
  return [[...SALE_STATUSES], range.from, range.to];
}

export async function salesSeries(pool: Pool, scope: Scope, range: Range, period: Period) {
  const params: unknown[] = [period, ...baseParams(range)];
  const sc = scopeClause(scope, params);
  const r = await pool.query(
    `SELECT date_trunc($1, o.created_at)::date AS period_start, s.currency,
            count(*)::int AS orders, coalesce(sum(o.total_amount), 0)::text AS turnover
       FROM orders o JOIN stores s ON s.id = o.store_id
      WHERE o.status = ANY($2::text[]) AND o.created_at >= $3::date AND o.created_at < $4::date AND ${sc}
      GROUP BY 1, 2 ORDER BY 1, 2`,
    params,
  );
  return r.rows.map((x) => ({
    periodStart: String(x.period_start), currency: String(x.currency),
    orders: Number(x.orders), turnover: String(x.turnover),
  }));
}

export async function salesByProduct(pool: Pool, scope: Scope, range: Range) {
  const params: unknown[] = [...baseParams(range)];
  const sc = scopeClause(scope, params);
  const r = await pool.query(
    `SELECT p.id AS product_id, p.name AS product_name, s.currency,
            sum(oi.qty)::int AS qty, coalesce(sum(oi.qty * oi.unit_price), 0)::text AS turnover
       FROM order_items oi
       JOIN orders o ON o.id = oi.order_id
       JOIN stores s ON s.id = o.store_id
       JOIN product_variants pv ON pv.id = oi.variant_id
       JOIN products p ON p.id = pv.product_id
      WHERE o.status = ANY($1::text[]) AND o.created_at >= $2::date AND o.created_at < $3::date AND ${sc}
      GROUP BY p.id, p.name, s.currency
      ORDER BY sum(oi.qty * oi.unit_price) DESC, p.id`,
    params,
  );
  return r.rows.map((x) => ({
    productId: Number(x.product_id), productName: String(x.product_name), currency: String(x.currency),
    qty: Number(x.qty), turnover: String(x.turnover),
  }));
}

export async function inventoryReport(pool: Pool, storeId: number) {
  const r = await pool.query(
    `SELECT p.name AS product_name, pv.id AS variant_id, i.qty, i.min_qty, i.updated_at
       FROM inventory i
       JOIN product_variants pv ON pv.id = i.variant_id
       JOIN products p ON p.id = pv.product_id
      WHERE i.store_id = $1
      ORDER BY p.name, pv.id`,
    [storeId],
  );
  // §20: minimal qoldiq ogohlantirishi. belowMin — qoldiq min dan kam (0 ham kiradi).
  return r.rows.map((x) => {
    const qty = Number(x.qty);
    const minQty = Number(x.min_qty);
    return {
      productName: String(x.product_name), variantId: Number(x.variant_id),
      qty, minQty, outOfStock: qty === 0, belowMin: qty < minQty, updatedAt: String(x.updated_at),
    };
  });
}

// Super Admin umumiy hisoboti: valyuta bo'yicha jami, hudud, eng faol firma/do'kon, eng ko'p sotilgan mahsulot
export async function overview(pool: Pool, range: Range, regionId: number | null) {
  const totals = await pool.query(
    `SELECT s.currency, count(*)::int AS orders, coalesce(sum(o.total_amount), 0)::text AS turnover
       FROM orders o JOIN stores s ON s.id = o.store_id
      WHERE o.status = ANY($1::text[]) AND o.created_at >= $2::date AND o.created_at < $3::date
        AND ($4::bigint IS NULL OR s.region_id = $4)
      GROUP BY s.currency ORDER BY s.currency`,
    [...baseParams(range), regionId],
  );
  const byRegion = await pool.query(
    `SELECT s.region_id, s.currency, count(*)::int AS orders, coalesce(sum(o.total_amount), 0)::text AS turnover
       FROM orders o JOIN stores s ON s.id = o.store_id
      WHERE o.status = ANY($1::text[]) AND o.created_at >= $2::date AND o.created_at < $3::date
      GROUP BY s.region_id, s.currency ORDER BY s.region_id, s.currency`,
    baseParams(range),
  );
  const topStores = await pool.query(
    `SELECT s.id, s.name, s.currency, count(*)::int AS orders, coalesce(sum(o.total_amount), 0)::text AS turnover
       FROM orders o JOIN stores s ON s.id = o.store_id
      WHERE o.status = ANY($1::text[]) AND o.created_at >= $2::date AND o.created_at < $3::date
      GROUP BY s.id, s.name, s.currency ORDER BY sum(o.total_amount) DESC, s.id LIMIT 10`,
    baseParams(range),
  );
  const topCompanies = await pool.query(
    `SELECT c.id, c.name, s.currency, count(*)::int AS orders, coalesce(sum(o.total_amount), 0)::text AS turnover
       FROM orders o JOIN stores s ON s.id = o.store_id JOIN companies c ON c.id = s.company_id
      WHERE o.status = ANY($1::text[]) AND o.created_at >= $2::date AND o.created_at < $3::date
      GROUP BY c.id, c.name, s.currency ORDER BY sum(o.total_amount) DESC, c.id LIMIT 10`,
    baseParams(range),
  );
  return {
    range,
    totals: totals.rows.map((x) => ({ currency: String(x.currency), orders: Number(x.orders), turnover: String(x.turnover) })),
    byRegion: byRegion.rows.map((x) => ({ regionId: x.region_id === null ? null : Number(x.region_id), currency: String(x.currency), orders: Number(x.orders), turnover: String(x.turnover) })),
    topStores: topStores.rows.map((x) => ({ id: Number(x.id), name: String(x.name), currency: String(x.currency), orders: Number(x.orders), turnover: String(x.turnover) })),
    topCompanies: topCompanies.rows.map((x) => ({ id: Number(x.id), name: String(x.name), currency: String(x.currency), orders: Number(x.orders), turnover: String(x.turnover) })),
    topProducts: await topProductsAll(pool, range),
  };
}

async function topProductsAll(pool: Pool, range: Range) {
  const r = await pool.query(
    `SELECT p.id, p.name, s.currency, sum(oi.qty)::int AS qty, coalesce(sum(oi.qty * oi.unit_price), 0)::text AS turnover
       FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN stores s ON s.id = o.store_id
       JOIN product_variants pv ON pv.id = oi.variant_id JOIN products p ON p.id = pv.product_id
      WHERE o.status = ANY($1::text[]) AND o.created_at >= $2::date AND o.created_at < $3::date
      GROUP BY p.id, p.name, s.currency ORDER BY sum(oi.qty * oi.unit_price) DESC, p.id LIMIT 10`,
    baseParams(range),
  );
  return r.rows.map((x) => ({ id: Number(x.id), name: String(x.name), currency: String(x.currency), qty: Number(x.qty), turnover: String(x.turnover) }));
}

// CSV: Excel uchun BOM, nosoz formulalar (=, +, -, @) matn sifatida qochiriladi (CSV injection)
export function toCsv(header: string[], rows: Array<Array<string | number | null>>): string {
  const esc = (v: string | number | null): string => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [header, ...rows].map((r) => r.map(esc).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

// XLSX: faqat yozish (foydalanuvchi faylini o'qimaymiz). Qatorlar matn sifatida yoziladi (t:'s'), shuning uchun
// '=' bilan boshlangan qiymat formula bo'lib qolmaydi. Varaq nomi Excel cheklovlariga moslanadi.
export function toXlsx(sheetName: string, header: string[], rows: Array<Array<string | number | null>>): Buffer {
  return buildXlsx(sheetName, header, rows);
}
