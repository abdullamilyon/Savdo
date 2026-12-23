// CRM adapter interfeysi (audit §3.1). Yangi CRM qo'shish uchun core o'zgarmaydi: faqat adapter fayli va registry qatori.
// Vendor qo'llamagan funksiya NOT_SUPPORTED qaytaradi. Hech bir vendor endpoint bu yerda taxmin qilinmaydi.

export const CRM_TYPES = ['salesdoctor', 'smartup', 'moysklad', 'iiko', 'bitrix24', 'amocrm'] as const;
export type CrmType = (typeof CRM_TYPES)[number];

export const CRM_OPS = [
  'test_connection', 'pull_products', 'pull_stock', 'pull_prices', 'pull_orders', 'pull_customers', 'push_order', 'push_order_status',
] as const;
export type CrmOp = (typeof CRM_OPS)[number];

export type CrmErrorCode = 'NOT_SUPPORTED' | 'AUTH' | 'NETWORK' | 'RATE_LIMIT' | 'PARTIAL' | 'BAD_RESPONSE' | 'UNKNOWN_CRM';

const RETRYABLE: ReadonlySet<CrmErrorCode> = new Set(['NETWORK', 'RATE_LIMIT']);

export class CrmError extends Error {
  readonly code: CrmErrorCode;
  readonly retryable: boolean;
  constructor(code: CrmErrorCode, message: string) {
    super(message);
    this.name = 'CrmError';
    this.code = code;
    this.retryable = RETRYABLE.has(code);
  }
}

export type Credentials = Record<string, string>;

export interface CrmAdapter {
  readonly type: CrmType;
  supports(op: CrmOp): boolean;
  testConnection(creds: Credentials): Promise<void>;
  pullProducts(creds: Credentials): Promise<unknown[]>;
  pullStock(creds: Credentials): Promise<unknown[]>;
  pullPrices(creds: Credentials): Promise<unknown[]>;
  pullOrders(creds: Credentials): Promise<unknown[]>;
  pullCustomers(creds: Credentials): Promise<unknown[]>;
  pushOrder(creds: Credentials, order: unknown, idempotencyKey: string): Promise<{ externalId: string }>;
  pushOrderStatus(creds: Credentials, order: unknown, idempotencyKey: string): Promise<void>;
}

// Vendor hali tasdiqlanmagan: hamma funksiya NOT_SUPPORTED. Adapter kodi keyin har funksiyani o'zi almashtiradi.
export class UnsupportedAdapter implements CrmAdapter {
  readonly type: CrmType;
  readonly fillNote: string;
  constructor(type: CrmType, fillNote: string) {
    this.type = type;
    this.fillNote = fillNote;
  }
  supports(_op: CrmOp): boolean { return false; }
  private deny(op: string): never {
    throw new CrmError('NOT_SUPPORTED', `${this.type}: ${op} qo'llab-quvvatlanmaydi. ${this.fillNote}`);
  }
  async testConnection(): Promise<void> { this.deny('test_connection'); }
  async pullProducts(): Promise<unknown[]> { this.deny('pull_products'); }
  async pullStock(): Promise<unknown[]> { this.deny('pull_stock'); }
  async pullPrices(): Promise<unknown[]> { this.deny('pull_prices'); }
  async pullOrders(): Promise<unknown[]> { this.deny('pull_orders'); }
  async pullCustomers(): Promise<unknown[]> { this.deny('pull_customers'); }
  async pushOrder(): Promise<{ externalId: string }> { this.deny('push_order'); }
  async pushOrderStatus(): Promise<void> { this.deny('push_order_status'); }
}
