// Buyurtma holatlari (§23). Faqat ruxsat etilgan o'tishlar; terminal holatlardan chiqib bo'lmaydi.
export const ORDER_STATUSES = ['new', 'accepted', 'rejected', 'preparing', 'shipped', 'delivered', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

const TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  new: ['accepted', 'rejected', 'cancelled'],
  accepted: ['preparing'],
  preparing: ['shipped'],
  shipped: ['delivered'],
  rejected: [],
  delivered: [],
  cancelled: [],
};

export function canTransition(from: string, to: string): boolean {
  if (!(ORDER_STATUSES as readonly string[]).includes(from) || !(ORDER_STATUSES as readonly string[]).includes(to)) return false;
  return TRANSITIONS[from as OrderStatus].includes(to as OrderStatus);
}

// Har holat o'tishi uchun kerak bo'lgan ruxsat (§12: qabul, rad etish, boshqa o'zgarishlar alohida)
export function permissionForStatus(to: OrderStatus): 'order.accept' | 'order.reject' | 'order.status.change' {
  if (to === 'accepted') return 'order.accept';
  if (to === 'rejected') return 'order.reject';
  // 'cancelled' xodim tomonidan faqat 'new' buyurtmaga — order.status.change ruxsati bilan
  return 'order.status.change';
}
