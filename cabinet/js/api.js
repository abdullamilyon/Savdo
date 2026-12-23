// Backend chaqiruvi. Token har chaqiruvda beriladi. Xatoda ApiError (status + foydalanuvchi matni).
export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function createApi(base, fetchImpl = globalThis.fetch) {
  let token = null;
  function url(path) { return `${String(base).replace(/\/+$/, '')}${path.startsWith('/') ? path : `/${path}`}`; }
  async function call(method, path, body) {
    const headers = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const r = await fetchImpl(url(path), { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
    let data = null;
    try { data = await r.json(); } catch { data = null; }
    if (!r.ok) throw new ApiError(r.status, messageFor(r.status, data));
    return data;
  }
  return {
    setToken(t) { token = t; },
    loginTelegram: (initData) => call('POST', '/auth/telegram', { initData }),
    loginPassword: (telegramId, password) => call('POST', '/admin/auth/password', { telegramId, password }),
    loginTotp: (challenge, code) => call('POST', '/admin/auth/totp', { challenge, code }),
    permissions: () => call('GET', '/me/permissions'),
    get: (p) => call('GET', p),
    post: (p, b) => call('POST', p, b ?? {}),
    put: (p, b) => call('PUT', p, b ?? {}),
    del: (p) => call('DELETE', p),
    // CSV yuklab olish: token bilan olinadi, fayl sifatida saqlanadi
    download: async (path, filename) => {
      const headers = token ? { authorization: `Bearer ${token}` } : {};
      const r = await fetchImpl(url(path), { headers });
      if (!r.ok) throw new ApiError(r.status, messageFor(r.status, null));
      const blob = await r.blob();
      const a = globalThis.document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      URL.revokeObjectURL(a.href);
    },
  };
}

export function messageFor(status, data) {
  const server = data && typeof data.error === 'string' ? data.error : '';
  if (status === 401) return 'Sessiya tugadi. Ilovani qayta oching.';
  if (status === 403) return server || 'Ruxsat yo\'q.';
  if (status === 404) return server || 'Topilmadi.';
  if (status === 409) return server || 'Ziddiyat: ma\'lumot allaqachon o\'zgargan.';
  if (status === 429) return server || 'Juda ko\'p urinish. Keyinroq urinib ko\'ring.';
  if (status === 503) return 'Tizim vaqtincha to\'xtatilgan.';
  if (status >= 500) return 'Server xatosi. Keyinroq urinib ko\'ring.';
  return server || 'Xatolik yuz berdi.';
}
