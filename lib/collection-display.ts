import type { PosOrder } from '@/lib/pos-store';
import { effectiveKitchenStatus } from '@/lib/order-status';
import { BOARD_WINDOW_MS, lastTouchedAt } from '@/lib/kds-settings';

export function collectionTickets(value: unknown, now: number) {
  if (!Array.isArray(value)) return [];
  const unique = new Map<string, { id: string; number: number; placedAt: number; stage: 'preparing' | 'ready' }>();
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue;
    const order = raw as PosOrder;
    if (order.orderType !== 'takeaway' || order.onHold || order.completedAt
      || !['PAID', 'PARTIAL', 'UNPAID', 'REFUNDED'].includes(order.status)
      || (order.kitchenStatus !== undefined && !['new', 'kitchen', 'preparing', 'ready', 'served', 'closed'].includes(order.kitchenStatus))
      || (order.status === 'REFUNDED' && order.refundStatus !== 'PARTIAL')
      || !Number.isSafeInteger(order.orderNumber) || order.orderNumber < 1
      || !Number.isFinite(order.createdAt) || order.createdAt <= 0 || order.createdAt > now + 5000) continue;
    const touched = lastTouchedAt(order);
    if (!Number.isFinite(touched) || touched > now + 5000 || now - touched > BOARD_WINDOW_MS) continue;
    const status = effectiveKitchenStatus(order);
    if (status === 'served' || status === 'closed') continue;
    const id = `${order.orderNumber}-${order.createdAt}`;
    unique.set(id, { id, number: order.orderNumber, placedAt: order.createdAt, stage: status === 'ready' ? 'ready' : 'preparing' });
  }
  return [...unique.values()].sort((a, b) => a.placedAt - b.placedAt);
}
