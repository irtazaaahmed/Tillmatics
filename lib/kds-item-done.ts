/**
 * KDS per-item readiness flags.
 *
 * A flag is keyed `${orderNumber}-${createdAt}-${itemIndex}`. The index is positional, so
 * deleting an earlier line shifts the flags of the lines after it — acceptable while the
 * till only appends to a ticket.
 *
 * Deliberately import-free so `node --experimental-strip-types` can run it headless.
 */

export const KDS_ITEM_DONE_KEY = 'pos:kds-item-done';

export type ItemDoneMap = Record<string, boolean>;

interface TicketRef {
  orderNumber: number;
  createdAt: number;
}

export function itemDoneKey(order: TicketRef, idx: number): string {
  return `${order.orderNumber}-${order.createdAt}-${idx}`;
}

export function parseItemDoneMap(raw: string | null): ItemDoneMap {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as ItemDoneMap) : {};
  } catch {
    return {};
  }
}

/** Toggling off deletes the key, so the persisted map only ever holds live ticks. */
export function withItemToggled(map: ItemDoneMap, key: string): ItemDoneMap {
  const next = { ...map };
  if (next[key]) delete next[key];
  else next[key] = true;
  return next;
}
