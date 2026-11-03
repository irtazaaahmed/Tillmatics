import { CompletedOrder } from '@/types/cashier';
import { getCurrency } from '@/lib/pos-store';

/**
 * Format audit trail information for display
 */
export function formatAuditTrail(order: CompletedOrder): string {
  if (order.status === 'REVERSED' && order.reversedAt && order.reversedBy) {
    const date = new Date(order.reversedAt).toLocaleString();
    return `Reversed by ${order.reversedBy} on ${date}`;
  }
  
  if (order.status === 'REFUNDED' && order.refundedAt && order.refundedBy) {
    const date = new Date(order.refundedAt).toLocaleString();
    return `Refunded ${getCurrency().symbol} ${order.refundAmount?.toFixed(2) || '0.00'} by ${order.refundedBy} on ${date}`;
  }
  
  return '';
}

/**
 * Get audit trail component for receipt display
 */
export function getAuditTrailSection(order: CompletedOrder): { label: string; value: string } | null {
  if (order.status === 'REVERSED' && order.reversedAt) {
    return {
      label: 'Reversed On',
      value: new Date(order.reversedAt).toLocaleString(),
    };
  }
  
  if (order.status === 'REFUNDED' && order.refundedAt) {
    return {
      label: 'Refunded On',
      value: new Date(order.refundedAt).toLocaleString(),
    };
  }
  
  return null;
}
