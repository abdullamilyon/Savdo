// Buyurtma qoidalari CRM bilan almashishda (audit §3.1). Mavjud order-state.ts qayta ishlatiladi.
import { canTransition, ORDER_STATUSES, type OrderStatus } from '../order-state.js';

// CRM holatini platforma holatiga o'tkazish. Mapping har ulanish uchun beriladi (vendor holatlari FILL).
export function mapIncomingStatus(
  current: string,
  crmStatus: string,
  mapping: Record<string, OrderStatus>,
): { ok: true; target: OrderStatus } | { ok: false; reason: string } {
  const target = mapping[crmStatus];
  if (!target) return { ok: false, reason: `mapping yo'q: ${crmStatus}` };
  if (!(ORDER_STATUSES as readonly string[]).includes(target)) return { ok: false, reason: 'mapping noto\'g\'ri holat' };
  if (!canTransition(current, target)) return { ok: false, reason: `ruxsat etilmagan o'tish: ${current} -> ${target}` };
  return { ok: true, target };
}

export interface PrePushInput {
  subtotal: number;          // mahsulotlar summasi (chegirmalar hisobga olingan, server hisobi)
  deliveryFee: number;       // minimalga QO'SHILMAYDI (audit §3.1)
  minOrderAmount: number;    // do'kon minimal summasi
}

// Push oldidan platforma tekshiruvi: minimal summa yetmasa CRM ga yubormaydi.
export function prePushCheck(input: PrePushInput): { ok: true } | { ok: false; reason: string } {
  if (!(input.subtotal >= 0) || !(input.minOrderAmount >= 0)) return { ok: false, reason: 'summa noto\'g\'ri' };
  if (input.subtotal < input.minOrderAmount) return { ok: false, reason: 'minimal buyurtma summasi yetmaydi' };
  return { ok: true };
}

export interface OrderForCrm {
  id: number;
  storeId: number;
  subtotal: number;
  deliveryFee: number;
  status: string;
  customer: { name?: string; phone?: string };
  lines: Array<{ productExternalId: string; qty: number; unitPrice: number }>;
}

// CRM ga yuboriladigan payload. Telefon faqat do'kon buyurtmasi va do'kon ulanishi uchun (audit §3.1: firma telefonni ko'rmaydi).
export function crmOrderPayload(order: OrderForCrm, target: { kind: 'store' | 'company' }): Record<string, unknown> {
  const base = {
    orderId: order.id,
    storeId: order.storeId,
    subtotal: order.subtotal,
    deliveryFee: order.deliveryFee,
    status: order.status,
    lines: order.lines,
  };
  if (target.kind === 'store' && order.customer.phone) {
    return { ...base, customer: { name: order.customer.name ?? null, phone: order.customer.phone } };
  }
  return base;
}
