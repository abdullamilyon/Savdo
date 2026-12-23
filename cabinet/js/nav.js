// Menyu: ruxsatdan yasaladi (ROL_ARXITEKTURASI §7). Pure funksiya — brauzersiz test qilinadi.
// sa: faqat Super Admin; helper: yordamchi ruxsat kodi; needs: rol ruxsat kodi (har qanday doirada).
const L = (uz, ru) => ({ uz, ru });
export const NAV = [
  // Super Admin
  { id: 'sa-dashboard', page: 'sa-dashboard', label: L('Bosh sahifa', 'Главная'), sa: true, helper: 'stats.view' },
  { id: 'sa-companies', page: 'sa-companies', label: L('Firmalar', 'Компании'), sa: true, helper: 'companies.view' },
  { id: 'sa-ops', page: 'sa-ops', label: L('Firma/do\'kon boshqaruvi', 'Управление'), sa: true, helper: 'companies.edit' },
  { id: 'sa-users', page: 'sa-users', label: L('Foydalanuvchilar', 'Пользователи'), sa: true, helper: 'users.manage' },
  { id: 'sa-catalog', page: 'sa-catalog', label: L('Katalog', 'Каталог'), sa: true, helper: 'products.manage' },
  { id: 'sa-prices', page: 'sa-prices', label: L('Narxlar', 'Цены'), sa: true, helper: 'companies.edit' },
  { id: 'sa-map', page: 'sa-map', label: L('Xarita', 'Карта'), sa: true, helper: 'companies.view' },
  { id: 'sa-broadcast', page: 'sa-broadcast', label: L('Xabar yuborish', 'Рассылка'), sa: true, helper: 'message.send' },
  { id: 'sa-blocks', page: 'sa-blocks', label: L('Taqiqlar', 'Запреты'), sa: true },
  { id: 'sa-helpers', page: 'sa-helpers', label: L('Yordamchilar', 'Помощники'), sa: true },
  { id: 'sa-roles', page: 'sa-roles', label: L('Rollar', 'Роли'), sa: true },
  { id: 'sa-limits', page: 'sa-limits', label: L('Limitlar', 'Лимиты'), sa: true },
  { id: 'sa-reports', page: 'sa-reports', label: L('Hisobotlar', 'Отчёты'), sa: true, helper: 'stats.view' },
  { id: 'sa-security', page: 'sa-security', label: L('Xavfsizlik', 'Безопасность'), sa: true },
  { id: 'sa-audit', page: 'sa-audit', label: L('Audit jurnali', 'Журнал'), sa: true },
  { id: 'sa-crm', page: 'sa-crm', label: L('CRM', 'CRM'), sa: true },
  // Firma egasi
  { id: 'co-dashboard', page: 'co-dashboard', label: L('Firmam', 'Моя компания'), needs: 'company.view' },
  { id: 'co-company', page: 'co-company', label: L('Firma sozlamalari', 'Настройки'), needs: 'company.manage' },
  { id: 'co-approvals', page: 'co-approvals', label: L('Do\'konlar', 'Магазины'), needs: 'store.approve' },
  { id: 'co-products', page: 'co-products', label: L('Mahsulotlar', 'Товары'), needs: 'product.view' },
  { id: 'co-create', page: 'co-create', label: L('Yangi firma', 'Новая компания'), needs: 'company.create' },
  { id: 'co-discounts', page: 'co-discounts', label: L('Chegirmalar', 'Скидки'), needs: 'pricing.manage' },
  { id: 'co-orders', page: 'co-orders', label: L('Buyurtmalar', 'Заказы'), needs: 'order.view' },
  { id: 'co-staff', page: 'co-staff', label: L('Xodimlar', 'Сотрудники'), needs: 'staff.manage' },
  { id: 'co-finance', page: 'co-finance', label: L('Moliya', 'Финансы'), needs: 'report.view' },
  { id: 'co-reports', page: 'co-reports', label: L('Hisobot', 'Отчёт'), needs: 'report.view' },
  // Do'kon egasi / menejer
  { id: 'st-dashboard', page: 'st-dashboard', label: L('Do\'kon', 'Магазин'), needs: 'report.view' }, // summary: report.view (policy-map)
  { id: 'st-orders', page: 'st-orders', label: L('Do\'kon buyurtmalari', 'Заказы магазина'), needs: 'order.view' },
  { id: 'st-settings', page: 'st-settings', label: L('Do\'kon sozlamalari', 'Настройки'), needs: 'store.manage' },
  { id: 'st-inventory', page: 'st-inventory', label: L('Ombor', 'Склад'), needs: 'inventory.manage' },
  { id: 'st-prices', page: 'st-prices', label: L('Narxlar', 'Цены'), needs: 'pricing.manage' },
  { id: 'st-payments', page: 'st-payments', label: L('To\'lovlar', 'Платежи'), needs: 'payment.manage' },
  { id: 'st-delivery', page: 'st-delivery', label: L('Yetkazib berish', 'Доставка'), needs: 'delivery.handle' },
  { id: 'st-finance', page: 'st-finance', label: L('Do\'kon moliyasi', 'Финансы магазина'), needs: 'report.view' },
  { id: 'st-staff', page: 'st-staff', label: L('Do\'kon xodimlari', 'Сотрудники'), needs: 'staff.manage' },
  { id: 'st-reports', page: 'st-reports', label: L('Do\'kon hisoboti', 'Отчёт магазина'), needs: 'report.view' },
  { id: 'st-password', page: 'st-password', label: L('Do\'kon paroli', 'Пароль магазина'), needs: 'store.view' },
];

// /me/permissions ruxsatlarni obyekt sifatida beradi ({code, scopeType, scopeId, source});
// yordamchi ro'yxati esa string. Ikkalasini ham kod to'plamiga keltiramiz.
export function permissionCodes(list = []) {
  return new Set(list.map((p) => (typeof p === 'string' ? p : p.code)));
}

// Yozish tugmalari uchun: perm — kod yoki kodlar ro'yxati (any-of). Super Admin hammasini ko'radi.
// Faqat Super Admin (backend'da SA = requireSaMfa). Yordamchi bu bilan ko'rmaydi.
export const SUPER_ADMIN_ONLY = 'super_admin';

export function permCheckFor({ isSuperAdmin = false, permissions = [], helperPermissions = [] } = {}) {
  const codes = permissionCodes([...permissions, ...helperPermissions]);
  return (perm) => {
    if (perm === SUPER_ADMIN_ONLY) return isSuperAdmin;
    return isSuperAdmin || (Array.isArray(perm) ? perm.some((p) => codes.has(p)) : codes.has(perm));
  };
}

export function buildNav({ isSuperAdmin = false, helperPermissions = [], permissions = [] } = {}, items = NAV) {
  const codes = permissionCodes(permissions);
  const helpers = new Set(helperPermissions);
  return items.filter((it) => {
    if (isSuperAdmin && it.sa) return true;
    if (it.helper && helpers.has(it.helper)) return true;
    if (it.needs && codes.has(it.needs)) return true;
    return false;
  });
}

export function firstPage(navItems) {
  return navItems.length ? navItems[0].page : null;
}
