/**
 * State-sync for the alert feed.
 *
 * The till raises a notification the moment something happens, so a bill that was
 * already unpaid, a ticket already parked or a refund already waiting when this
 * terminal opened is invisible in the Notifications tab. These passes read the live
 * stores and raise one alert per outstanding fact — the same thing
 * `syncStockAlerts()` does for Inventory — keyed so a reload never duplicates it and
 * an alert the till already wrote is not written a second time.
 */

import {
  getCurrency,
  setNotifications,
  type PosHeldOrder,
  type PosNotification,
  type PosOrder,
  type PosRefund,
} from '@/lib/pos-store';

/** `BP-000001` — the same label the cashier mints at checkout. */
export function invoiceLabelOf(orderNumber: number): string {
  return `BP-${String(orderNumber).padStart(5, '0')}`;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const plural = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

export function syncOutstandingAlerts(
  orders: PosOrder[],
  held: PosHeldOrder[],
  refunds: PosRefund[],
): void {
  if (typeof window === 'undefined') return;
  const symbol = getCurrency().symbol;

  setNotifications((prev) => {
    // Match on the FACT, not the id: the till writes its own random ids, so a bill it
    // already announced must not get a second row from this pass.
    const covered = new Set<string>(prev.map((n) => n.id));
    for (const n of prev) {
      if (n.meta?.orderNumber != null) covered.add(`${n.type}:${n.meta.orderNumber}`);
      if (n.invoiceLabel) covered.add(`hold:${n.invoiceLabel}`);
    }

    const added: PosNotification[] = [];

    // Sales — every settled order still owing money, not only the ones paid out
    // in front of an open browser.
    for (const o of orders) {
      const type = o.status === 'UNPAID' ? 'unpaid' : o.status === 'PARTIAL' ? 'partial' : null;
      if (!type || covered.has(`${type}:${o.orderNumber}`)) continue;
      const label = invoiceLabelOf(o.orderNumber);
      const typeLabel = cap(o.orderType);
      const due = Math.max(0, o.credit ?? 0);
      added.push({
        id: `sale-due-${o.orderNumber}`,
        type,
        title: `${typeLabel} Order • ${type === 'unpaid' ? 'Unpaid' : 'Partial'}`,
        message: `${label} • ${plural(o.items.length)} • ${symbol} ${due} outstanding`,
        timestamp: o.createdAt || Date.now(),
        read: false,
        invoiceLabel: label,
        meta: {
          orderTypeLabel: `${typeLabel} Order`,
          orderNoLabel: label,
          orderNumber: o.orderNumber,
          itemCount: o.items.length,
          methodLabel: `${cap(o.paymentMethod)} Payment`,
          total: o.total,
          pending: due,
          status: type === 'unpaid' ? 'UNPAID' : 'PARTIAL',
        },
      });
    }

    // Sales — tickets parked on hold right now.
    for (const h of held) {
      if (covered.has(`hold:${h.invoiceLabel}`)) continue;
      added.push({
        id: `sale-held-${h.id}`,
        type: 'hold',
        title: `${h.type} Order • Held`,
        message: `${h.type} order with ${plural(h.orderItems?.length ?? (h as { items?: unknown[] }).items?.length ?? 0)} parked on hold.`,
        timestamp: h.createdAt || Date.now(),
        read: false,
        invoiceLabel: h.invoiceLabel,
      });
    }

    // System — the approval queue: refunds waiting on a manager, whoever opened
    // the terminal sees them whether or not the request was made here.
    for (const r of refunds) {
      if (r.status !== 'pending') continue;
      const id = `refund-ask-${r.id}`;
      if (covered.has(id)) continue;
      added.push({
        id,
        type: 'refund-pending',
        title: `Refund ${r.refundNumber} • Approval Needed`,
        message: `${cap(r.reason)} refund of ${symbol} ${r.amount} on order ${r.orderNumber}, requested by ${r.requestedBy}.`,
        timestamp: r.createdAt,
        read: false,
      });
    }

    return added.length === 0 ? prev : [...added, ...prev];
  });
}
