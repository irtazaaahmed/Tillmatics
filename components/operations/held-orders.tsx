'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { getListWindow, type RangeId } from '@/lib/dashboard-filters';
import { registerExportProvider } from '@/lib/csv-export';
import {
  ChevronRight,
  Loader2,
  AlertTriangle,
  Pause,
} from 'lucide-react';
import { currency } from '@/components/reports/report-ui';
import {
  usePosHeldOrders,
  setHeldOrders,
  setOrders,
  setNotifications,
  type PosHeldOrder,
  type PosOrderItem,
  type PosOrder,
} from '@/lib/pos-store';
import { elapsedLabel, minutesSince } from '@/components/operations/operations-ui';

/**
 * Held Orders — Operations screen.
 *
 * Mirrors, in real time, exactly what the cashier is holding: this reads the
 * SAME shared `held orders` collection the cashier writes to when a ticket is
 * put on hold mid-sale (status = 'held', heldAt, heldBy). A supervisor can:
 *   • Resume  → hands the ticket back to the Cashier, REUSING the cashier's
 *               existing "load order into cart" function (no rebuilt logic).
 *   • Cancel  → captures a reason, moves the order to status 'cancelled' and
 *               logs it to Order History.
 * Orders held longer than the aging threshold are flagged "stale" and raise a
 * one-time alert to the manager's notification feed.
 */

/** Holds older than this (minutes) are flagged stale and alert the manager. */
const AGING_THRESHOLD = 20;

/** Cancellation reasons offered in the Cancel dialog. */
const CANCEL_REASONS = ['Customer left', 'Duplicate', 'Other'] as const;
type CancelReason = (typeof CANCEL_REASONS)[number];

/* ------------------------------ Field helpers ----------------------------- */

/** Order number label, e.g. `ORD-00007`. */
function orderNo(o: PosHeldOrder): string {
  return o.invoiceLabel || `ORD-${String(o.orderNumber ?? 0).padStart(5, '0')}`;
}

/** Cashier who placed the hold (heldBy). */
function heldBy(o: PosHeldOrder): string {
  return (o.heldBy as string) || (o.cashierName as string) || (o.waiterName as string) || 'Unassigned';
}

/** Human clock time the hold was placed. */
function heldSince(o: PosHeldOrder): string {
  return (
    o.time ||
    new Date((o.heldAt as number) || o.createdAt || Date.now()).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    })
  );
}

/** Best available identity for messages: table for dine-in, else customer / order #. */
function orderTitle(o: PosHeldOrder): string {
  if (o.orderType === 'dine-in' && o.tableNumber) return `Table ${o.tableNumber}`;
  return (o.customerName as string) || orderNo(o);
}

/** Whole-minutes age of a hold. */
const ageOf = (o: PosHeldOrder) => minutesSince((o.heldAt as number) || o.createdAt || Date.now());

/** Order type label, e.g. `Take Away` or `Dine-In · Table 4`. */
function orderTypeLabel(o: PosHeldOrder): string {
  if (o.orderType === 'takeaway') return 'Take Away';
  if (o.orderType === 'delivery') return 'Delivery';
  if (o.tableNumber) return `Dine-In · Table ${o.tableNumber}`;
  return 'Dine-In';
}

/* -------------------------------- Actions --------------------------------- */

/**
 * Resume a held order: stash it for the cashier, fire the resume + launch
 * events (the cashier reuses its own cart-loading function to restore it), then
 * drop it from the held collection so the two views stay in lockstep.
 */
function resumeOrder(order: PosHeldOrder) {
  (window as unknown as { __posResumeOrder?: unknown }).__posResumeOrder = order;
  window.dispatchEvent(new CustomEvent('pos:resume-order', { detail: order }));
  window.dispatchEvent(new CustomEvent('pos:launch-cashier'));
  setHeldOrders((prev) => prev.filter((o) => o.id !== order.id));
}

/**
 * Cancel a held order with a reason: append a status='cancelled' record to the
 * shared orders collection (so it appears in Order History), remove it from the
 * held collection, and drop a note into the manager's notification feed.
 */
function cancelHeldOrder(order: PosHeldOrder, reason: string) {
  const now = Date.now();
  const parsed = parseInt(String(order.invoiceLabel || '').replace(/\D/g, ''), 10);
  const orderNumber = Number.isFinite(parsed) && parsed > 0 ? parsed : Math.floor(now / 1000) % 100000;
  // Keep the ticket's real token (assigned when it was held) rather than
  // forcing 0, which some views rendered as "Token 00" / "#0". A cancelled
  // order stays out of the day's numbering via its CANCELLED status, so
  // carrying the original token is purely for a correct, consistent display.
  const preservedToken =
    typeof order.tokenNumber === 'number' && order.tokenNumber > 0 ? order.tokenNumber : 0;

  const cancelledRecord: PosOrder = {
    items: (order.orderItems || []) as PosOrderItem[],
    total: order.total || 0,
    subtotal: order.subtotal || order.total || 0,
    discount: order.discount as PosOrder['discount'],
    cash: 0,
    online: 0,
    card: 0,
    credit: 0,
    change: 0,
    timestamp: new Date(now).toLocaleString(),
    createdAt: now,
    orderNumber,
    tokenNumber: preservedToken,
    businessDate: typeof order.businessDate === 'string' ? order.businessDate : undefined,
    orderType: (order.orderType as PosOrder['orderType']) || 'dine-in',
    paymentMethod: 'cash',
    status: 'CANCELLED',
    cancelReason: reason,
    cancelledAt: now,
  };

  // Drop the ticket's kitchen mirror alongside the cancellation: the cancelled
  // record below is now the only truth about this ticket.
  setOrders((prev) => [
    cancelledRecord,
    ...prev.filter((o) => !(o.onHold === true && o.orderNumber === orderNumber)),
  ]);
  setHeldOrders((prev) => prev.filter((o) => o.id !== order.id));
  setNotifications((prev) => [
    {
      id: `notif_${now}_${Math.random().toString(36).slice(2, 7)}`,
      type: 'delete-hold',
      title: 'Held Order Cancelled',
      message: `${orderTitle(order)} was cancelled — ${reason}.`,
      timestamp: now,
      read: false,
      invoiceLabel: order.invoiceLabel,
    },
    ...prev,
  ]);
}

/* ---------------------------------- Row ----------------------------------- */

function HeldRow({
  order,
  open,
  onToggle,
  onCancel,
}: {
  order: PosHeldOrder;
  open: boolean;
  onToggle: () => void;
  onCancel: () => void;
}) {
  const stale = ageOf(order) >= AGING_THRESHOLD;
  const items = (order.orderItems || []) as PosOrderItem[];
  const panelId = `held-panel-${order.id}`;
  const [resuming, setResuming] = useState(false);

  const handleResume = () => {
    if (resuming) return;
    setResuming(true);
    // Small beat so the button shows intent before the cashier takes over.
    setTimeout(() => resumeOrder(order), 250);
  };

  return (
    <li className={`border-b border-gray-200 last:border-b-0 ${stale ? 'bg-gray-50' : 'bg-white'}`}>
      <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
        {/* Identity + meta (click to expand) */}
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={panelId}
          className="flex min-w-0 flex-1 items-center gap-3 text-left focus:outline-none"
        >
          <ChevronRight
            className={`h-4 w-4 shrink-0 text-gray-400 transition-transform duration-200 ${
              open ? 'rotate-90' : ''
            }`}
            aria-hidden
          />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="truncate text-[12px] font-semibold text-gray-900">{orderNo(order)}</span>
              <span className="inline-flex items-center rounded-sm border border-gray-300 bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-700">
                {orderTypeLabel(order)}
              </span>
              {stale && (
                <span className="inline-flex items-center gap-1 rounded-full border border-gray-900 bg-gray-900 px-2 py-0.5 text-[11px] font-semibold text-white">
                  <AlertTriangle className="h-3 w-3" aria-hidden />
                  Stale
                </span>
              )}
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-gray-500">
              <span className="inline-flex items-center gap-1.5">
                {heldSince(order)}
                <span className={stale ? 'font-semibold text-gray-900' : ''}>· {elapsedLabel((order.heldAt as number) || order.createdAt || Date.now())} ago</span>
              </span>
              <span aria-hidden>·</span>
              <span className="inline-flex items-center gap-1.5">{heldBy(order)}</span>
            </span>
          </span>
        </button>

        {/* Total */}
        <span className="shrink-0 text-[12px] font-semibold tabular-nums text-gray-900 sm:w-28 sm:text-right">
          {currency(order.total || 0)}
        </span>

        {/* Actions */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={handleResume}
            disabled={resuming}
            className="inline-flex min-h-[32px] items-center justify-center gap-1.5 rounded-lg bg-gray-900 px-3.5 text-[12px] font-semibold text-white transition-colors hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {resuming && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            Resume
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex min-h-[32px] items-center justify-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 text-[12px] font-semibold text-gray-700 transition-colors hover:border-gray-900 hover:text-gray-900"
          >
            Cancel
          </button>
        </div>
      </div>

      {/* Expandable item list */}
      {open && (
        <div
          id={panelId}
          className="animate-in fade-in slide-in-from-top-1 duration-200 border-l-2 border-gray-900 bg-gray-50 px-3 pb-4 pt-2"
        >
          <p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-gray-500">
            Order Items
          </p>
          {items.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-200 bg-white px-3 py-4 text-center text-sm text-gray-500">
              No items recorded on this hold.
            </p>
          ) : (
            <ul className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
              {items.map((item) => (
                <li
                  key={item.id}
                  className="flex items-start gap-3 px-3 py-2.5 transition-colors hover:bg-gray-50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-gray-900">
                      <span className="mr-1.5 font-bold tabular-nums text-red-600">
                        ({String(item.quantity).padStart(2, '0')})
                      </span>
                      {item.name}
                    </span>
                    {item.notes && (
                      <span className="mt-0.5 block text-xs text-gray-500">{item.notes}</span>
                    )}
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-gray-900">
                    {currency(item.total || 0)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

/* --------------------------------- Screen --------------------------------- */

export default function HeldOrders({ range }: { range?: RangeId }) {
  const held = usePosHeldOrders();
  const [openId, setOpenId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<PosHeldOrder | null>(null);
  const [reason, setReason] = useState<CancelReason>('Customer left');

  // Live clock so elapsed labels and stale flags stay fresh.
  const [, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  // Oldest-first, scoped to the header's day window when one is set. A hold's
  // own clock is `heldAt`, falling back to `createdAt` exactly as the sort does.
  const sorted = useMemo(() => {
    const period = getListWindow(range);
    return [...held]
      .filter((o) => {
        if (!period) return true;
        const t = ((o.heldAt as number) || (o.createdAt as number) || 0);
        return t >= period.start && t <= period.end;
      })
      .sort(
        (a, b) =>
          (((a.heldAt as number) || a.createdAt || 0) - ((b.heldAt as number) || b.createdAt || 0)),
      );
  }, [held, range]);

  // The banner's Export writes the holds the Period window leaves on the board.
  // `heldSince` prints a clock string, so the file gets the actual held-at
  // timestamp instead, plus the age in whole minutes the stale flag is judged on.
  useEffect(
    () =>
      registerExportProvider('held-orders', () => ({
        filename: 'held-orders',
        headers: ['Invoice', 'Type / Table', 'Held at', 'Age (min)', 'Stale', 'Items', 'Total', 'Held by'],
        rows: sorted.map((o) => {
          const at = ((o.heldAt as number) || (o.createdAt as number) || 0);
          const d = at ? new Date(at) : null;
          const pad = (n: number) => String(n).padStart(2, '0');
          return [
            orderNo(o),
            orderTypeLabel(o),
            d
              ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
              : o.time || '',
            Math.round(ageOf(o)),
            ageOf(o) >= AGING_THRESHOLD ? 'Yes' : 'No',
            (o.orderItems || []).length,
            o.total || 0,
            heldBy(o),
          ];
        }),
      })),
    [sorted],
  );

  const staleCount = useMemo(() => sorted.filter((o) => ageOf(o) >= AGING_THRESHOLD).length, [sorted]);

  // One-time stale alert to the manager's notification feed as holds age past
  // the threshold. A ref guards against re-alerting the same order every tick.
  const notified = useRef<Set<string>>(new Set());
  useEffect(() => {
    sorted.forEach((o) => {
      if (ageOf(o) >= AGING_THRESHOLD && !notified.current.has(o.id)) {
        notified.current.add(o.id);
        const now = Date.now();
        setNotifications((prev) => [
          {
            id: `notif_${now}_${Math.random().toString(36).slice(2, 7)}`,
            type: 'hold',
            title: 'Held Order Stale',
            message: `${orderTitle(o)} has been on hold over ${AGING_THRESHOLD} minutes.`,
            timestamp: now,
            read: false,
            invoiceLabel: o.invoiceLabel,
          },
          ...prev,
        ]);
      }
    });
  });

  const confirmCancel = () => {
    if (!cancelTarget) return;
    cancelHeldOrder(cancelTarget, reason);
    setCancelTarget(null);
    setReason('Customer left');
  };

  return (
    <>
      {/* Stale summary (shown only when relevant) */}
      {staleCount > 0 && (
        <p className="mb-4 flex items-center gap-1.5 text-[13px] font-semibold text-gray-900">
          <AlertTriangle className="h-4 w-4" aria-hidden />
          {staleCount} stale
        </p>
      )}

      {sorted.length === 0 ? (
          <div className="flex h-full w-full flex-col items-center justify-center rounded-xl border border-gray-200 bg-white py-16 text-center shadow-sm">
            <div className="w-14 h-14 rounded-lg bg-gradient-to-br from-slate-100 to-slate-200 flex items-center justify-center mb-3 mt-2">
              <Pause className="w-6 h-6 fill-gray-900 text-gray-900 dark:fill-white dark:text-white" aria-hidden />
            </div>
            <h3 className="text-[16px] font-bold text-slate-900 mb-2">No held orders yet</h3>
            <p className="text-[13px] text-slate-600 leading-relaxed max-w-md">
              Pause table orders and save them as active sessions.
            </p>
          </div>
        ) : (
          <div className="scrollbar-hide h-full w-full overflow-y-auto rounded-xl border border-gray-200 bg-white">
            <ul>
              {sorted.map((o) => (
                <HeldRow
                  key={o.id}
                  order={o}
                  open={openId === o.id}
                  onToggle={() => setOpenId((prev) => (prev === o.id ? null : o.id))}
                  onCancel={() => {
                    setReason('Customer left');
                    setCancelTarget(o);
                  }}
                />
              ))}
            </ul>
          </div>
        )}

      {/* Cancel dialog */}
      {cancelTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-hold-title"
          onClick={() => setCancelTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="cancel-hold-title" className="text-base font-bold text-gray-900">
              Cancel held order
            </h2>
            <p className="mt-1 text-[13px] text-gray-500">
              {orderNo(cancelTarget)} · {orderTitle(cancelTarget)} · {currency(cancelTarget.total || 0)}
            </p>

            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="inline-flex min-h-[38px] items-center rounded-lg border border-gray-300 bg-white px-4 text-[13px] font-semibold text-gray-700 transition-colors hover:border-gray-900 hover:text-gray-900"
              >
                Back
              </button>
              <button
                type="button"
                onClick={confirmCancel}
                className="inline-flex min-h-[38px] items-center rounded-lg bg-gray-900 px-4 text-[13px] font-semibold text-white transition-colors hover:bg-gray-800"
              >
                Cancel Order
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
