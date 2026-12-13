// Ephemeral, privacy-filtered screen data. Deliberately outside the business
// storage prefixes: guest receipts must not enter backups or survive logout.
export const CUSTOMER_DISPLAY_KEY = 'display:customer:C-1';
export const DISPLAY_STALE_MS = 35_000;
export const RECEIPT_VISIBLE_MS = 20_000;

export interface CustomerDisplayInput {
  items: readonly { name: string; quantity: number; total: number }[];
  subtotal: number;
  discount: number;
  tax: number;
  service: number;
  total: number;
  currency: string;
  view: 'cart' | 'receipt' | 'idle';
  status?: 'PAID' | 'PARTIAL' | 'UNPAID';
  orderNumber?: number;
  tokenNumber?: number;
}

export interface CustomerDisplaySnapshot extends CustomerDisplayInput {
  version: 1;
  owner: string;
  updatedAt: number;
  expiresAt: number | null;
}

const money = (value: number) => typeof value === 'number' && Number.isFinite(value) && value >= 0;
/** Reconcile the display to the till's charged total, including existing fees. */
export function additionalDisplayCharges(subtotal: number, discount: number, tax: number, total: number) {
  return Math.max(0, Math.round((total - Math.max(0, subtotal - discount) - tax) * 100) / 100);
}
export function publicCustomerSnapshot(input: CustomerDisplayInput, owner: string, now: number, expiresAt: number | null): CustomerDisplaySnapshot {
  return {
    version: 1, owner, updatedAt: now, expiresAt,
    view: input.view, currency: input.currency,
    items: input.items.map(({ name, quantity, total }) => ({ name, quantity, total })),
    subtotal: input.subtotal, discount: input.discount, tax: input.tax,
    service: input.service, total: input.total, status: input.status,
    orderNumber: input.orderNumber, tokenNumber: input.tokenNumber,
  };
}

export function parseCustomerDisplay(value: unknown): CustomerDisplaySnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const data = value as CustomerDisplaySnapshot;
  if (data.version !== 1 || typeof data.owner !== 'string' || !data.owner || !money(data.updatedAt)
    || !['cart', 'receipt', 'idle'].includes(data.view) || !/^[A-Z]{3}$/.test(data.currency)
    || !Array.isArray(data.items) || data.items.length > 250
    || !data.items.every(item => item && typeof item.name === 'string' && item.name.length <= 500
      && money(item.quantity) && item.quantity > 0 && item.quantity <= 100000 && money(item.total))
    || ![data.subtotal, data.discount, data.tax, data.service, data.total].every(money)
    || (data.expiresAt !== null && !money(data.expiresAt))
    || (data.status !== undefined && !['PAID', 'PARTIAL', 'UNPAID'].includes(data.status))
    || [data.orderNumber, data.tokenNumber].some(n => n !== undefined && (!Number.isSafeInteger(n) || n < 0))) return null;
  return publicCustomerSnapshot(data, data.owner, data.updatedAt, data.expiresAt);
}

export function visibleCustomerDisplay(snapshot: CustomerDisplaySnapshot | null, now: number) {
  if (!snapshot || now - snapshot.updatedAt > DISPLAY_STALE_MS || snapshot.updatedAt > now + 5000) return null;
  if (snapshot.expiresAt !== null && now >= snapshot.expiresAt) return { ...snapshot, items: [], view: 'idle' as const };
  return snapshot;
}
