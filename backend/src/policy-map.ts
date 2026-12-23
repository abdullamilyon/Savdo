// Har HTTP route uchun ruxsat deklaratsiyasi (Dizayn.txt §5; ARXITEKTURA §3, §4).
// Qoida: bu ro'yxatda yo'q route serverni ishga tushirmaydi (route-guard.ts).
// Kind:
//   public      — autentifikatsiyasiz (login, webhook imzo bilan, ochiq katalog, tasdiqlash havolasi)
//   auth        — har qanday kirgan foydalanuvchi; egalik (o'z buyurtmasi, o'z do'koni) handler ichida tekshiriladi
//   sa          — Super Admin + mustaqil 2FA (requireSaMfa)
//   admin_perm  — Super Admin yordamchisi (super_admin_helper_permissions) yoki Super Admin
//   perm        — rol ruxsati (can()): perms ichidan biri yetarli (any-of); scope — qaysi ID bo'yicha tekshiriladi
export type RoutePolicy =
  | { kind: 'public'; note?: string }
  | { kind: 'auth'; note: string }
  | { kind: 'sa' }
  | { kind: 'admin_perm'; perm: string }
  | { kind: 'perm'; perms: readonly string[]; scope: 'company' | 'store' | 'global' };

const SA: RoutePolicy = { kind: 'sa' };
const AUTH_SELF = (note: string): RoutePolicy => ({ kind: 'auth', note });
const PUBLIC: RoutePolicy = { kind: 'public' };
const ADMIN = (perm: string): RoutePolicy => ({ kind: 'admin_perm', perm });
const PERM = (scope: 'company' | 'store' | 'global', ...perms: string[]): RoutePolicy =>
  ({ kind: 'perm', perms, scope });

export const routePolicy: Record<string, RoutePolicy> = {
  // ---- admin-cabinet.ts (Super Admin xavfsizlik, sessiya, qurilma, foydalanuvchi)
  'GET /admin/security/status': SA,
  'POST /admin/emergency-lock': SA,
  'GET /admin/sessions': SA,
  'POST /admin/sessions/:id/revoke': SA,
  'POST /admin/sessions/revoke-admins': SA,
  'POST /admin/users/:id/sessions/revoke-all': SA,
  'GET /admin/devices': SA,
  'POST /admin/devices/:id/approve': SA,
  'POST /admin/devices/:id/revoke': SA,
  'GET /admin/crm/connections': SA,
  'GET /admin/crm/jobs': SA,
  'GET /admin/crm/proposals': SA,
  'POST /admin/crm/proposals/:id/decide': SA,
  'POST /admin/crm/jobs/:id/retry': SA,
  'POST /admin/crm/poll': SA,
  'GET /admin/alerts': SA,
  'POST /admin/alerts/:id/ack': SA,
  'GET /admin/audit': SA,
  'GET /admin/users': ADMIN('users.manage'),
  'POST /admin/users/:id/status': ADMIN('users.manage'),
  'POST /admin/users/:id/roles': ADMIN('users.manage'),
  'DELETE /admin/user-roles/:id': ADMIN('users.manage'),
  'GET /admin/companies': ADMIN('companies.view'),
  'PUT /admin/companies/:id/markup': ADMIN('companies.edit'),
  'GET /admin/price-history': ADMIN('companies.view'),
  'PUT /stores/:id/variants/:vid/price-override': PERM('store', 'price.consumer.override'),
  'GET /stores/:id/prices': PERM('store', 'pricing.manage'),
  'PUT /stores/:id/products/:pid/name': PERM('store', 'product.name.edit'),
  'POST /admin/companies/:id/status': ADMIN('companies.edit'),
  'POST /admin/stores/:id/status': ADMIN('companies.edit'),
  'GET /admin/limits': SA,
  'PUT /admin/limits': SA,
  'GET /admin/helpers': SA,
  'POST /admin/helpers': SA,
  'PUT /admin/helpers/:userId': SA,
  'GET /admin/stats': ADMIN('stats.view'),

  // ---- admin-catalog.ts (katalog — faqat Super Admin yozadi)
  'POST /admin/categories': SA,
  'PUT /admin/categories/:id': SA,
  'PUT /admin/products/:id': SA,
  'POST /admin/products/:id/variants': SA,
  'POST /admin/products/:id/images': SA,
  'DELETE /admin/product-images/:id': SA,

  // ---- app.ts
  'GET /healthz': PUBLIC,
  'POST /auth/telegram': PUBLIC,
  'GET /me': AUTH_SELF('o\'z profili'),
  'POST /companies': PERM('global', 'company.create'),
  'POST /admin/companies/:id/approve': SA,
  'POST /companies/:id/stores': PERM('company', 'store.create'),
  'POST /companies/:id/products': PERM('company', 'product.create'),
  'DELETE /companies/:id/products/:pid': PERM('company', 'product.delete'),
  'PUT /admin/companies/:id': SA,
  'DELETE /admin/companies/:id': SA,
  'PUT /admin/stores/:id': SA,
  'DELETE /admin/stores/:id': SA,
  'POST /admin/stores/:id/approve': SA,
  'POST /admin/companies/:id/subscription': SA,
  'POST /admin/companies/:id/regions': SA,
  'POST /admin/products': SA,
  'POST /admin/products/:id/activate': SA,
  'POST /admin/company-products': SA,
  'POST /companies/:id/products/:productId/visibility': PERM('company', 'product.visibility.manage'),
  'POST /admin/super-admin-blocks': SA,
  'DELETE /admin/super-admin-blocks/:id': SA,
  'PUT /stores/:id/passwords/:kind': PERM('store', 'store_password.manage'),
  'POST /companies/:id/staff': PERM('company', 'staff.manage'),
  'POST /stores/:id/catalog': AUTH_SELF('ochiq do\'kon paroli bilan katalog; parol servisda tekshiriladi'),
  'GET /admin/audit/verify': SA,

  // ---- broadcast.ts
  'POST /admin/broadcasts/preview': PERM('global', 'message.send'),
  'POST /admin/broadcasts': PERM('global', 'message.send'),
  'POST /admin/broadcasts/:id/send': PERM('global', 'message.send'),
  'GET /admin/broadcasts': PERM('global', 'message.send'),
  'GET /broadcast-ack/:token': PUBLIC,

  // ---- cart.ts (iste'molchi — faqat o'z savati/buyurtmasi)
  'GET /stores/:id/cart': AUTH_SELF('o\'z savati'),
  'POST /stores/:id/cart/items': AUTH_SELF('o\'z savati'),
  'PUT /stores/:id/cart/items/:vid': AUTH_SELF('o\'z savati'),
  'POST /stores/:id/orders': AUTH_SELF('o\'z buyurtmasi'),
  'GET /me/orders': AUTH_SELF('o\'z buyurtmalari'),
  'GET /me/orders/:id': AUTH_SELF('o\'z buyurtmasi, user_id bo\'yicha'),
  'POST /me/orders/:id/cancel': AUTH_SELF('o\'z buyurtmasi'),

  // ---- catalog.ts
  'GET /regions/:id/stores': PUBLIC,
  'GET /regions': PUBLIC,
  'PUT /me/region': AUTH_SELF('o\'z hududi'),
  'GET /categories': AUTH_SELF('xodim: hammasi; mijoz: customer.category.view bo\'lsa'),

  // ---- company-cabinet.ts
  'GET /me/companies': AUTH_SELF('o\'zi biriktirilgan firmalar'),
  'GET /me/companies/summary': AUTH_SELF('o\'zi biriktirilgan firmalar'),
  'GET /companies/:id/summary': PERM('company', 'company.view'),
  'PUT /companies/:id': PERM('company', 'company.manage'),
  'GET /companies/:id/products': PERM('company', 'product.view'),
  'POST /companies/:id/variants/:vid/price': PERM('company', 'product.price.update'),
  'GET /companies/:id/discounts': PERM('company', 'pricing.manage'),
  'POST /companies/:id/discounts': PERM('company', 'pricing.manage'),
  'POST /companies/:id/discounts/:did/end': PERM('company', 'pricing.manage'),
  'GET /companies/:id/orders': PERM('company', 'order.view'),
  'POST /companies/:id/orders/:oid/status': PERM('company', 'order.accept', 'order.reject', 'order.status.change'),
  'GET /companies/:id/staff': PERM('company', 'staff.manage'),
  'DELETE /companies/:id/staff/:urId': PERM('company', 'staff.manage'),
  'PUT /companies/:id/categories/:catId': PERM('company', 'category.manage'),
  'POST /companies/:id/products/:pid/images': PERM('company', 'product.edit'),
  'DELETE /companies/:id/product-images/:imgId': PERM('company', 'product.edit'),
  'POST /companies/:id/products/:pid/image-permission-requests': PERM('company', 'product.edit'),
  'GET /companies/:id/image-permission-requests': PERM('company', 'product.edit'),
  'GET /admin/image-permission-requests': SA,
  'POST /admin/image-permission-requests/:id/decision': SA,
  'POST /admin/notifications/flush': SA,
  'POST /admin/stores/:id/passwords/issue': SA,

  // ---- delivery.ts
  'GET /stores/:id/delivery-info': AUTH_SELF('iste\'molchi uchun yetkazish shartlari'),
  'PUT /stores/:id/delivery': PERM('store', 'store.manage'),
  'GET /stores/:id/deliveries': PERM('store', 'delivery.manage', 'delivery.handle'),
  'POST /stores/:id/deliveries/:did/status': PERM('store', 'delivery.manage', 'delivery.handle'),
  'GET /me/orders/:id/delivery': AUTH_SELF('o\'z buyurtmasi yetkazilishi'),

  // ---- inventory.ts
  'GET /stores/:id/inventory': PERM('store', 'inventory.manage'),
  'PUT /stores/:id/inventory/:vid': PERM('store', 'inventory.manage'),
  'POST /stores/:id/inventory/:vid/movements': PERM('store', 'inventory.manage'),
  'GET /stores/:id/inventory/:vid/movements': PERM('store', 'inventory.manage'),
  'PUT /stores/:id/inventory/:vid/availability': PERM('store', 'inventory.manage'),
  'PUT /stores/:id/inventory/:vid/min': PERM('store', 'inventory.manage'),
  'PUT /admin/companies/:id/inventory': SA,
  'PUT /admin/companies/:id/products/:pid/images-permission': SA,

  // ---- map.ts
  'PUT /companies/:id/location': PERM('company', 'company.manage'),
  'PUT /stores/:id/contact': PERM('store', 'store.manage'),
  'GET /admin/map': ADMIN('companies.view'),

  // ---- payments.ts
  'GET /stores/:id/orders/:oid/payments': PERM('store', 'payment.manage'),
  'POST /stores/:id/orders/:oid/payments': PERM('store', 'payment.manage'),
  'POST /stores/:id/payments/:pid/refund': PERM('store', 'payment.manage'),
  'POST /me/orders/:id/payments': AUTH_SELF('o\'z buyurtmasi to\'lovi'),
  'POST /payments/webhook': PUBLIC,
  'GET /me/orders/:id/payments': AUTH_SELF('o\'z buyurtmasi to\'lovlari'),
  'GET /stores/:id/ledger': PERM('store', 'report.view'),
  'GET /companies/:id/ledger': PERM('company', 'report.view'),

  // ---- sa-auth.ts (Super Admin kirishi — parol/TOTP bosqichlari o'z ichida himoyalangan)
  'POST /admin/auth/password': PUBLIC,
  'POST /admin/auth/totp': PUBLIC,
  'POST /admin/auth/logout': AUTH_SELF('o\'z sessiyasi'),

  // ---- staff-cabinet.ts / store-cabinet.ts
  'GET /me/workplaces': AUTH_SELF('o\'z ish joylari'),
  'GET /me/stores': AUTH_SELF('o\'zi biriktirilgan do\'konlar'),
  'GET /stores/:id/summary': PERM('store', 'report.view'),
  'GET /stores/:id/orders': PERM('store', 'order.view'),
  'POST /stores/:id/orders/:oid/status': PERM('store', 'order.accept', 'order.reject', 'order.status.change'),
  'PUT /stores/:id/settings': PERM('store', 'store.manage'),
  'PUT /stores/:id/location': PERM('store', 'store.manage'),
  'GET /stores/:id/districts': PERM('store', 'store.manage'),
  'PUT /stores/:id/districts': PERM('store', 'store.manage'),
  'GET /stores/:id/finance': PERM('store', 'report.view'),
  'GET /stores/:id/staff': PERM('store', 'staff.manage'),
  'DELETE /stores/:id/staff/:urId': PERM('store', 'staff.manage'),

  // ---- staff-cabinet.ts (grants — dinamik ro'yxatdan o'tadi: registerGrantRoutes)
  'GET /companies/:id/staff/:urId/grants': PERM('company', 'staff.manage'),
  'POST /companies/:id/staff/:urId/grants': PERM('company', 'staff.manage'),
  'DELETE /companies/:id/staff/:urId/grants/:permission': PERM('company', 'staff.manage'),
  'GET /stores/:id/staff/:urId/grants': PERM('store', 'staff.manage'),
  'POST /stores/:id/staff/:urId/grants': PERM('store', 'staff.manage'),
  'DELETE /stores/:id/staff/:urId/grants/:permission': PERM('store', 'staff.manage'),

  // ---- reports-routes.ts (§33 hisobot va statistika)
  'GET /admin/reports/overview': ADMIN('stats.view'),
  'GET /companies/:id/reports/sales': PERM('company', 'report.view'),
  'GET /stores/:id/reports/sales': PERM('store', 'report.view'),
  'GET /stores/:id/reports/inventory': PERM('store', 'report.view'),
  'GET /companies/:id/reports/export': PERM('company', 'report.export'),
  'GET /stores/:id/reports/export': PERM('store', 'report.export'),

  // ---- role-routes.ts (13-bosqich: do'kon tasdiqlash, assortiment, rol katalogi)
  'POST /companies/:id/stores/:storeId/approve': PERM('company', 'store.approve'),
  'POST /stores/:id/password/reveal': AUTH_SELF('faqat tasdiqlangan do\'kon egasi, bir marta'),
  'POST /stores/:id/assortment-requests': PERM('store', 'store.assortment.request'),
  'POST /companies/:id/assortment-requests/:rid/decision': PERM('company', 'store.assortment.decide'),
  'GET /me/permissions': AUTH_SELF('o\'z ruxsatlari'),
  'GET /companies/:id/store-approvals': PERM('company', 'store.approve'),
  'GET /admin/roles': SA,
  'GET /admin/permissions': SA,
  'POST /admin/roles': SA,
  'PUT /admin/roles/:code/permissions': SA,
  'DELETE /admin/roles/:code': SA,
};
