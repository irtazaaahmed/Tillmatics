import type { KitchenStatus, PosOrder } from '@/lib/pos-store';

export function effectiveKitchenStatus(order: PosOrder): KitchenStatus {
  if (order.kitchenStatus) return order.kitchenStatus;
  if (order.status === 'CANCELLED') return 'closed';
  return 'new';
}
