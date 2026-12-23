// Hisobot route lari (§33). Har route policy-map.ts da deklaratsiyalangan.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { authenticate } from './auth.js';
import type { Pool } from './db.js';
import { idOf } from './errors.js';
import { requireAdminPerm } from './admin-cabinet.js';
import { requireCan, type Auth } from './policy.js';
import * as rep from './reports.js';

const pid = (req: FastifyRequest, name = 'id') => idOf((req.params as Record<string, string>)[name]);
const dateQ = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const rangeQ = z.object({ from: dateQ, to: dateQ });

export function registerReportRoutes(app: FastifyInstance, pool: Pool): void {
  const who = (req: FastifyRequest): Promise<Auth> => authenticate(pool, req);
  const csvReply = (reply: { header: (k: string, v: string) => unknown; send: (b: string) => unknown }, name: string, body: string) => {
    reply.header('content-type', 'text/csv; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="${name}.csv"`);
    reply.header('cache-control', 'no-store');
    return reply.send(body);
  };

  // Jadval javobi: format=csv (standart) yoki xlsx. CSV — Excel ochadi; xlsx — to'g'ridan-to'g'ri varaq.
  const tableReply = (
    reply: { header: (k: string, v: string) => unknown; send: (b: string | Buffer) => unknown },
    format: 'csv' | 'xlsx', name: string, header: string[], rows: Array<Array<string | number | null>>,
  ) => {
    if (format === 'xlsx') {
      reply.header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      reply.header('content-disposition', `attachment; filename="${name}.xlsx"`);
      reply.header('cache-control', 'no-store');
      return reply.send(rep.toXlsx(name, header, rows));
    }
    return csvReply(reply, name, rep.toCsv(header, rows));
  };

  app.get('/admin/reports/overview', async (req) => {
    const auth = await who(req);
    await requireAdminPerm(pool, auth, 'stats.view');
    const q = rangeQ.extend({ regionId: z.coerce.number().int().positive().optional() }).parse(req.query);
    return rep.overview(pool, rep.resolveRange(q.from, q.to), q.regionId ?? null);
  });

  app.get('/companies/:id/reports/sales', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'report.view', { companyId: id });
    const q = rangeQ.extend({ period: z.enum(rep.PERIODS).default('day') }).parse(req.query);
    const range = rep.resolveRange(q.from, q.to);
    return { range, period: q.period, series: await rep.salesSeries(pool, { companyId: id }, range, q.period), products: await rep.salesByProduct(pool, { companyId: id }, range) };
  });

  app.get('/stores/:id/reports/sales', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'report.view', { storeId: id });
    const q = rangeQ.extend({ period: z.enum(rep.PERIODS).default('day') }).parse(req.query);
    const range = rep.resolveRange(q.from, q.to);
    return { range, period: q.period, series: await rep.salesSeries(pool, { storeId: id }, range, q.period), products: await rep.salesByProduct(pool, { storeId: id }, range) };
  });

  app.get('/stores/:id/reports/inventory', async (req) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'report.view', { storeId: id });
    return { items: await rep.inventoryReport(pool, id) };
  });

  // Eksport: buyurtmalar xulosasi yoki mahsulotlar. Scope: firma yoki do'kon.
  app.get('/companies/:id/reports/export', async (req, reply) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'report.export', { companyId: id });
    const q = rangeQ.extend({ kind: z.enum(['series', 'products']).default('series'), format: z.enum(['csv', 'xlsx']).default('csv') }).parse(req.query);
    const range = rep.resolveRange(q.from, q.to);
    if (q.kind === 'products') {
      const rows = await rep.salesByProduct(pool, { companyId: id }, range);
      return tableReply(reply, q.format, `firma-${id}-mahsulotlar`, ['mahsulot_id', 'mahsulot', 'valyuta', 'soni', 'aylanma'], rows.map((r) => [r.productId, r.productName, r.currency, r.qty, r.turnover]));
    }
    const rows = await rep.salesSeries(pool, { companyId: id }, range, 'day');
    return tableReply(reply, q.format, `firma-${id}-sotuv`, ['sana', 'valyuta', 'buyurtmalar', 'aylanma'], rows.map((r) => [r.periodStart, r.currency, r.orders, r.turnover]));
  });

  app.get('/stores/:id/reports/export', async (req, reply) => {
    const auth = await who(req);
    const id = pid(req);
    await requireCan(pool, auth, 'report.export', { storeId: id });
    const q = rangeQ.extend({ kind: z.enum(['series', 'products', 'inventory']).default('series'), format: z.enum(['csv', 'xlsx']).default('csv') }).parse(req.query);
    if (q.kind === 'inventory') {
      const rows = await rep.inventoryReport(pool, id);
      return tableReply(reply, q.format, `do'kon-${id}-qoldiq`, ['mahsulot', 'variant_id', 'qoldiq', 'min_qoldiq', 'tugagan', 'kam', 'yangilangan'], rows.map((r) => [r.productName, r.variantId, r.qty, r.minQty, r.outOfStock ? 'ha' : 'yo\'q', r.belowMin ? 'ha' : 'yo\'q', r.updatedAt]));
    }
    const range = rep.resolveRange(q.from, q.to);
    if (q.kind === 'products') {
      const rows = await rep.salesByProduct(pool, { storeId: id }, range);
      return tableReply(reply, q.format, `do'kon-${id}-mahsulotlar`, ['mahsulot_id', 'mahsulot', 'valyuta', 'soni', 'aylanma'], rows.map((r) => [r.productId, r.productName, r.currency, r.qty, r.turnover]));
    }
    const rows = await rep.salesSeries(pool, { storeId: id }, range, 'day');
    return tableReply(reply, q.format, `do'kon-${id}-sotuv`, ['sana', 'valyuta', 'buyurtmalar', 'aylanma'], rows.map((r) => [r.periodStart, r.currency, r.orders, r.turnover]));
  });
}
