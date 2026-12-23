// Backend chaqiruvi. Token argument sifatida beriladi — qaysi sessiya ekanligi chaqiruvchiga bog'liq.
import { apiUrl, authHeaders, userMessage } from './lib.js';

export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createApi(base, fetchImpl = fetch) {
  async function call(method, path, { token, body, headers: extra } = {}) {
    const headers = { ...authHeaders(token), ...(extra ?? {}) };
    if (body !== undefined) headers['content-type'] = 'application/json';
    const r = await fetchImpl(apiUrl(base, path), {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await r.json(); } catch { data = null; }
    if (!r.ok) throw new ApiError(r.status, userMessage(r.status, data));
    return data;
  }
  return {
    loginTelegram: (initData) => call('POST', '/auth/telegram', { body: { initData } }),
    me: (token) => call('GET', '/me', { token }),
    catalog: (token, storeId, password, opts = {}) => call('POST', `/stores/${storeId}/catalog`, { token, body: { password, ...opts } }),
    regions: (token) => call('GET', '/regions', { token }),
    setMyRegion: (token, regionId) => call('PUT', '/me/region', { token, body: { regionId } }),
    regionStores: (token, regionId) => call('GET', `/regions/${regionId}/stores`, { token }),
    categories: (token) => call('GET', '/categories', { token }),
    adminPassword: (telegramId, password) => call('POST', '/admin/auth/password', { body: { telegramId, password } }),
    adminTotp: (challenge, code) => call('POST', '/admin/auth/totp', { body: { challenge, code } }),
    adminLogout: (token) => call('POST', '/admin/auth/logout', { token }),
    securityStatus: (token) => call('GET', '/admin/security/status', { token }),
    alerts: (token) => call('GET', '/admin/alerts?open=1', { token }),
    ackAlert: (token, id) => call('POST', `/admin/alerts/${id}/ack`, { token }),
    sessions: (token) => call('GET', '/admin/sessions', { token }),
    revokeSession: (token, id) => call('POST', `/admin/sessions/${id}/revoke`, { token }),
    revokeAdmins: (token) => call('POST', '/admin/sessions/revoke-admins', { token }),
    emergencyLock: (token, enabled, reason) => call('POST', '/admin/emergency-lock', { token, body: { enabled, reason } }),
    helpers: (token) => call('GET', '/admin/helpers', { token }),
    addHelper: (token, telegramId, permissions) => call('POST', '/admin/helpers', { token, body: { telegramId, permissions } }),
    updateHelper: (token, userId, body) => call('PUT', `/admin/helpers/${userId}`, { token, body }),
    searchUsers: (token, q) => call('GET', `/admin/users?q=${encodeURIComponent(q)}`, { token }),
    setUserStatus: (token, userId, status) => call('POST', `/admin/users/${userId}/status`, { token, body: { status } }),
    companies: (token) => call('GET', '/admin/companies', { token }),
    setCompanyStatus: (token, id, status) => call('POST', `/admin/companies/${id}/status`, { token, body: { status } }),
    setStoreStatus: (token, id, status) => call('POST', `/admin/stores/${id}/status`, { token, body: { status } }),
    getLimits: (token) => call('GET', '/admin/limits', { token }),
    setLimits: (token, body) => call('PUT', '/admin/limits', { token, body }),
    devices: (token) => call('GET', '/admin/devices', { token }),
    myCompanies: (token) => call('GET', '/me/companies', { token }),
    companySummary: (token, id) => call('GET', `/companies/${id}/summary`, { token }),
    companyProducts: (token, id) => call('GET', `/companies/${id}/products`, { token }),
    setVisibility: (token, id, productId, visible) => call('POST', `/companies/${id}/products/${productId}/visibility`, { token, body: { visible } }),
    setPrice: (token, id, variantId, amount) => call('POST', `/companies/${id}/variants/${variantId}/price`, { token, body: { amount } }),
    companyOrders: (token, id) => call('GET', `/companies/${id}/orders`, { token }),
    setOrderStatus: (token, id, orderId, status) => call('POST', `/companies/${id}/orders/${orderId}/status`, { token, body: { status } }),
    companyStaff: (token, id) => call('GET', `/companies/${id}/staff`, { token }),
    addStaff: (token, id, telegramId, roleCode) => call('POST', `/companies/${id}/staff`, { token, body: { telegramId, roleCode } }),
    myStores: (token) => call('GET', '/me/stores', { token }),
    storeSummary: (token, id) => call('GET', `/stores/${id}/summary`, { token }),
    storeOrders: (token, id) => call('GET', `/stores/${id}/orders`, { token }),
    setStoreOrderStatus: (token, id, orderId, status) => call('POST', `/stores/${id}/orders/${orderId}/status`, { token, body: { status } }),
    storeInventory: (token, id) => call('GET', `/stores/${id}/inventory`, { token }),
    setStock: (token, id, variantId, qty, reason) => call('PUT', `/stores/${id}/inventory/${variantId}`, { token, body: { qty, reason } }),
    moveStock: (token, id, variantId, kind, qty, reason) => call('POST', `/stores/${id}/inventory/${variantId}/movements`, { token, body: { kind, qty, reason } }),
    setAvailability: (token, id, variantId, available) => call('PUT', `/stores/${id}/inventory/${variantId}/availability`, { token, body: { available } }),
    setMinQty: (token, id, variantId, minQty) => call('PUT', `/stores/${id}/inventory/${variantId}/min`, { token, body: { minQty } }),
    storeSettings: (token, id, body) => call('PUT', `/stores/${id}/settings`, { token, body }),
    setLocation: (token, id, lat, lng) => call('PUT', `/stores/${id}/location`, { token, body: { lat, lng } }),
    storeDistricts: (token, id) => call('GET', `/stores/${id}/districts`, { token }),
    setDistricts: (token, id, districtIds) => call('PUT', `/stores/${id}/districts`, { token, body: { districtIds } }),
    storeFinance: (token, id) => call('GET', `/stores/${id}/finance`, { token }),
    myWorkplaces: (token) => call('GET', '/me/workplaces', { token }),
    companyGrants: (token, id, urId) => call('GET', `/companies/${id}/staff/${urId}/grants`, { token }),
    grantCompany: (token, id, urId, permission) => call('POST', `/companies/${id}/staff/${urId}/grants`, { token, body: { permission } }),
    revokeCompanyGrant: (token, id, urId, permission) => call('DELETE', `/companies/${id}/staff/${urId}/grants/${permission}`, { token }),
    cart: (token, storeId, password) => call('GET', `/stores/${storeId}/cart`, { token, headers: { 'x-store-password': password } }),
    addCart: (token, storeId, password, variantId, qty) => call('POST', `/stores/${storeId}/cart/items`, { token, body: { password, variantId, qty } }),
    setCartQty: (token, storeId, password, variantId, qty) => call('PUT', `/stores/${storeId}/cart/items/${variantId}`, { token, body: { password, qty } }),
    checkout: (token, storeId, password, idempotencyKey, acceptPriceChanges, delivery = {}) => call('POST', `/stores/${storeId}/orders`, { token, body: { password, idempotencyKey, acceptPriceChanges, ...delivery } }),
    myOrders: (token) => call('GET', '/me/orders', { token }),
    myOrder: (token, id) => call('GET', `/me/orders/${id}`, { token }),
    cancelOrder: (token, id) => call('POST', `/me/orders/${id}/cancel`, { token }),
    storePayments: (token, storeId, orderId) => call('GET', `/stores/${storeId}/orders/${orderId}/payments`, { token }),
    recordPayment: (token, storeId, orderId, method, amount) => call('POST', `/stores/${storeId}/orders/${orderId}/payments`, { token, body: { method, amount } }),
    refundPayment: (token, storeId, paymentId, amount, reason) => call('POST', `/stores/${storeId}/payments/${paymentId}/refund`, { token, body: { amount, reason } }),
    customerPayment: (token, orderId) => call('GET', `/me/orders/${orderId}/payments`, { token }),
    initOnlinePayment: (token, orderId) => call('POST', `/me/orders/${orderId}/payments`, { token, body: { method: 'online' } }),
    deliveryInfo: (token, storeId) => call('GET', `/stores/${storeId}/delivery-info`, { token }),
    setDeliverySettings: (token, storeId, body) => call('PUT', `/stores/${storeId}/delivery`, { token, body }),
    deliveries: (token, storeId) => call('GET', `/stores/${storeId}/deliveries`, { token }),
    moveDelivery: (token, storeId, did, body) => call('POST', `/stores/${storeId}/deliveries/${did}/status`, { token, body }),
    myDelivery: (token, orderId) => call('GET', `/me/orders/${orderId}/delivery`, { token }),
    adminMap: (token, qs) => call('GET', `/admin/map${qs}`, { token }),
    previewBroadcast: (token, audience) => call('POST', '/admin/broadcasts/preview', { token, body: { audience } }),
    createBroadcast: (token, body) => call('POST', '/admin/broadcasts', { token, body }),
    sendBroadcast: (token, id, confirmCount) => call('POST', `/admin/broadcasts/${id}/send`, { token, body: { confirmCount } }),
    broadcastHistory: (token) => call('GET', '/admin/broadcasts', { token }),
    removeStaff: (token, id, userRoleId) => call('DELETE', `/companies/${id}/staff/${userRoleId}`, { token }),
    approveDevice: (token, id) => call('POST', `/admin/devices/${id}/approve`, { token }),
  };
}
