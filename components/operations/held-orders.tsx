'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

import { useEffect, useMemo, useRef, useState } from 'react';
import { getListWindow, type RangeId } from '@/lib/dashboard-filters';
import { registerExportProvider } from '@/lib/csv-export';
import {
  ChevronRight,
  Loader2,
  AlertTriangle,
  Pause,
  Search,
  Clock,
  Wallet,
  ShoppingBag,
} from 'lucide-react';
import { StatCard, currency } from '@/components/reports/report-ui';
import { FloatingSelect } from '@/components/cashier/floating-select';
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
    <li className={`border-b border-gray-100 transition-colors last:border-b-0 ${stale ? 'bg-amber-50/40 hover:bg-amber-50/70' : 'bg-white even:bg-gray-50/40 hover:bg-gray-50/90'}`}>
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
              open ? 'rotate-90 text-gray-900' : ''
            }`}
            aria-hidden
          />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="truncate text-[13px] font-semibold tabular-nums text-gray-900">{orderNo(order)}</span>
              <span className="inline-flex items-center justify-center rounded-md bg-gray-100 px-2.5 py-0.5 text-[11px] font-medium text-gray-700">
                {orderTypeLabel(order)}
              </span>
              <span className="inline-flex items-center justify-center rounded-md bg-gray-100 px-2 py-0.5 text-[11px] font-normal tabular-nums text-gray-600">
                {items.length} {items.length === 1 ? 'item' : 'items'}
              </span>
              {stale && (
                <span className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2 py-0.5 text-[11px] font-medium text-white">
                  <AlertTriangle className="h-3 w-3" aria-hidden />
                  Stale
                </span>
              )}
            </span>
            <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-gray-500">
              <span className="inline-flex items-center gap-1.5">
                {heldSince(order)}
                <span className={stale ? 'font-semibold text-red-600' : ''}>· {elapsedLabel((order.heldAt as number) || order.createdAt || Date.now())} ago</span>
              </span>
              <span aria-hidden>·</span>
              <span className="inline-flex items-center gap-1.5">{heldBy(order)}</span>
            </span>
          </span>
        </button>

        {/* Total */}
        <span className="shrink-0 text-[13px] font-semibold tabular-nums text-gray-900 sm:w-28 sm:text-right">
          {currency(order.total || 0)}
        </span>

        {/* Actions */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={handleResume}
            disabled={resuming}
            className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg bg-black px-3.5 text-[12px] font-semibold text-white shadow-xs transition-all hover:bg-neutral-800 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {resuming && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            Resume
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3.5 text-[12px] font-medium text-gray-700 transition-colors hover:border-red-300 hover:bg-red-50 hover:text-red-700"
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
  const [query, setQuery] = useState('');
  const [staleFilter, setStaleFilter] = useState<'all' | 'stale'>('all');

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
  const totalValue = useMemo(() => sorted.reduce((sum, o) => sum + (o.total || 0), 0), [sorted]);
  const totalItems = useMemo(
    () => sorted.reduce((sum, o) => sum + (o.orderItems || []).reduce((n, i) => n + (i.quantity || 1), 0), 0),
    [sorted],
  );
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sorted.filter((o) => {
      if (staleFilter === 'stale' && ageOf(o) < AGING_THRESHOLD) return false;
      if (!q) return true;
      return [orderNo(o), orderTypeLabel(o), heldBy(o)].some((s) => s.toLowerCase().includes(q));
    });
  }, [sorted, query, staleFilter]);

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
    <div className="flex h-full flex-col gap-4">
      {/* KPI Strip — matches Live & Order History */}
      <div className="grid w-full shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Held Orders" value={String(sorted.length)} delta="" positive hint="Paused active sessions" icon={Pause} />
        <StatCard label={`Stale >${AGING_THRESHOLD}m`} value={String(staleCount)} delta="" positive={staleCount === 0} hint={staleCount > 0 ? 'Needs immediate follow-up' : 'All holds fresh'} icon={Clock} />
        <StatCard label="Parked Value" value={currency(totalValue)} delta="" positive hint="Pending checkout total" icon={Wallet} />
        <StatCard label="Items on Hold" value={String(totalItems)} delta="" positive hint="Across held tickets" icon={ShoppingBag} />
      </div>

      {/* Filter toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search held order #, table, or cashier..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>
        <SubtabFilters>
<span className="inline-flex w-full shrink-0 sm:w-44">
          <FloatingSelect
            value={staleFilter}
            ariaLabel="Filter held orders"
            placeholder="All holds"
            hideCheck
            liveOrdersTrigger
            options={[
              { value: 'all', label: 'All holds' },
              { value: 'stale', label: `Stale (>${AGING_THRESHOLD}m)` },
            ]}
            onChange={(v) => setStaleFilter(v as 'all' | 'stale')}
          />
        </span>
</SubtabFilters>
      </div>

      {/* Main held sessions card */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="flex shrink-0 items-center justify-between border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black px-5 py-3 text-[12px] text-white/90 shadow-sm">
          <span className="font-normal">Held Sessions</span>
          <span className="tabular-nums text-white/70">
            {visible.length} {visible.length === 1 ? 'session' : 'sessions'}
            {staleCount > 0 ? ` · ${staleCount} stale` : ''}
          </span>
        </div>

        {visible.length === 0 ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-16 text-center">
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-xl bg-gradient-to-br from-slate-100 to-slate-200">
              <Pause className="h-6 w-6 fill-gray-900 text-gray-900 dark:fill-white dark:text-white" aria-hidden />
            </div>
            <h3 className="mb-1.5 text-[15px] font-bold text-slate-900">
              {sorted.length > 0 ? 'No matching held orders' : 'No held orders yet'}
            </h3>
            <p className="max-w-md text-[13px] leading-relaxed text-slate-500">
              {sorted.length > 0
                ? 'Try clearing your search or status filter.'
                : 'Pause table orders on the cashier till to save them as active sessions here.'}
            </p>
          </div>
        ) : (
          <div className="scrollbar-hide min-h-0 flex-1 overflow-y-auto">
            <ul>
              {visible.map((o) => (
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
      </div>

      {/* Cancel dialog */}
      {cancelTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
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
                className="inline-flex min-h-[38px] items-center rounded-lg bg-black px-4 text-[13px] font-semibold text-white transition-colors hover:bg-neutral-800"
              >
                Cancel Order
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
