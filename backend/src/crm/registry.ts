// Adapter registry: yangi CRM registerAdapter() bilan ulanadi, core kodi o'zgarmaydi.
import { CRM_TYPES, CrmError, type CrmAdapter, type CrmType } from './adapter.js';
import { UnsupportedAdapter } from './adapter.js';
import { salesdoctorAdapter } from './vendors/salesdoctor.js';
import { smartupAdapter } from './vendors/smartup.js';
import { moyskladAdapter } from './vendors/moysklad.js';
import { iikoAdapter } from './vendors/iiko.js';
import { bitrix24Adapter } from './vendors/bitrix24.js';
import { amocrmAdapter } from './vendors/amocrm.js';

const adapters = new Map<CrmType, CrmAdapter>();

export function registerAdapter(adapter: CrmAdapter): void {
  if (adapters.has(adapter.type)) throw new Error(`CRM adapter allaqachon ro'yxatda: ${adapter.type}`);
  adapters.set(adapter.type, adapter);
}

export function getAdapter(type: string): CrmAdapter {
  const a = adapters.get(type as CrmType);
  if (!a) throw new CrmError('UNKNOWN_CRM', `noma'lum CRM turi: ${type}`);
  return a;
}

export function registeredTypes(): CrmType[] {
  return [...adapters.keys()];
}

// Standart adapterlar (hammasi hozircha NOT_SUPPORTED, vendor tasdiqlangach almashadi).
for (const a of [salesdoctorAdapter, smartupAdapter, moyskladAdapter, iikoAdapter, bitrix24Adapter, amocrmAdapter]) {
  registerAdapter(a);
}
export { CRM_TYPES, UnsupportedAdapter };
