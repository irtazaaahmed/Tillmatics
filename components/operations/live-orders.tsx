'use client';

import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { registerExportProvider } from '@/lib/csv-export';
import {
  Search,
  ChevronDown,
  Clock,
  Activity,
  AlarmClock,
  AlertTriangle,
  Utensils,
  ShoppingBag,
  Bike,
  PackageCheck,
  HandPlatter,
  X,
} from 'lucide-react';
import { currency } from '@/components/reports/report-ui';
import {
  usePosOrders,
  usePosCounters,
  completionLabelFor,
  lastActionAt,
  markOrderComplete,
  orderOvertimeMinutes,
  orderOvertimeMs,
  CANCELLED_LINGER_MS,
  type PosOrder,
  type PosCounter,
} from '@/lib/pos-store';
import {
  ORDER_TYPE_LABEL,
  orderLabel,
  effectiveKitchenStatus,
} from '@/components/operations/operations-ui';

/**
 * Live Orders — management oversight dashboard.
 *
 * A READ-ONLY monitoring layer on top of the SAME `orders` the cashier writes
 * to. Every open / in-progress ticket (status ≠ PAID) auto-appears here the
 * moment the cashier's cart becomes a valid ticket, and updates in place as the
 * cart changes. This screen never mutates orders — it surfaces live metrics
 * (active count, revenue, wait times, overdue alerts, type breakdown) and a
 * read-only ticket list for supervisor oversight. The Kitchen Display stays the
 * kitchen's action screen; billing stays on the Cashier.
 */

/* --------------------------------- Config -------------------------------- */

/** Fallback registers used only if the managed counters list is momentarily empty. */
const FALLBACK_TERMINALS = ['Counter 1', 'Counter 2', 'Counter 3', 'Bar Terminal', 'Drive-Thru'];

/**
 * Per-type SLA shown in the board's copy. Read per call rather than captured at
 * module load: the owner edits these in Settings ▸ Order buzzer, and a frozen
 * copy here would quietly disagree with the buzzer after a change.
 */
const slaFor = (type: 'dine-in' | 'takeaway' | 'delivery') => orderOvertimeMinutes(type);

type TypeFilter = 'all' | PosOrder['orderType'];

/** Icon matched to the completion action, per order type. */
const COMPLETE_ICON: Record<PosOrder['orderType'], typeof HandPlatter> = {
  'dine-in': HandPlatter,
  takeaway: PackageCheck,
  delivery: Bike,
};

/**
 * True when an order has blown its per-type SLA (dine-in & takeaway 20 min,
 * delivery 30 min) and is still open (not yet marked Served / Delivered /
 * Picked Up). Completed orders freeze and are never "over time" regardless of
 * how long they took.
 */
export function isOverTime(o: PosOrder, now: number = Date.now()): boolean {
  if (o.completedAt != null) return false;
  // Settled, reversed, refunded, or paid tickets stop accruing SLA time.
  if (
    o.status === 'CANCELLED' ||
    o.status === 'REVERSED' ||
    o.status === 'REFUNDED' ||
    o.status === 'PAID'
  ) {
    return false;
  }
  if ((o as any).reversalStatus === 'FULL' || (o as any).refundStatus === 'FULL') return false;
  if (o.kitchenStatus === 'served' || o.kitchenStatus === 'closed') return false;
  return now - o.createdAt >= orderOvertimeMs(o.orderType);
}

/* ------------------------------ Small helpers ----------------------------- */

/**
 * The live-board window: open / in-progress tickets from the last 12h. Exported
 * so other screens (e.g. Terminals → View) can reuse the EXACT same definition
 * of "a live order on a terminal" instead of reimplementing it and drifting.
 */
export const LIVE_WINDOW_MS = 12 * 60 * 60 * 1000;

/**
 * How long a completed order (marked Served / Delivered / Picked Up) lingers on
 * the live board before it disappears. It stays visible for this grace window
 * so staff can see it just finished, then drops off automatically.
 */
export const COMPLETED_LINGER_MS = 30 * 1000;

/**
 * True when an order is on the live board: recent, not settled/cancelled/reversed/refunded,
 * and — if it has been marked done — completed within the last 30 seconds.
 * When an order is reversed or refunded, it stops appearing on the live board immediately.
 */
export function isLiveOrder(o: PosOrder, now: number = Date.now()): boolean {
  if (o.createdAt < now - LIVE_WINDOW_MS) return false;
  if (o.status === 'PAID' || o.status === 'REVERSED' || o.status === 'REFUNDED') return false;
  if ((o as any).reversalStatus === 'FULL' || (o as any).refundStatus === 'FULL') return false;
  if (o.status === 'CANCELLED') {
    // Cancelled from the cashier's over-time alert: linger briefly (struck
    // through) so staff see the ticket was cancelled, then drop off. Every other
    // cancellation path carries no linger stamp and leaves the board at once.
    return typeof o.cancelLingerUntil === 'number' && now < o.cancelLingerUntil;
  }
  if (o.completedAt != null && now - o.completedAt > COMPLETED_LINGER_MS) return false;
  return true;
}

/** Stable identity for an order across renders. */
export const orderKey = (o: PosOrder) => `${o.orderNumber}-${o.createdAt}`;

/** Tiny stable string hash so derived fields stay consistent across renders. */
function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Register / terminal an order is attributed to (stable per order). */
export function terminalOf(o: PosOrder, names: string[]): string {
  const pool = names.length ? names : FALLBACK_TERMINALS;
  return (o.terminal as string | undefined) || pool[hashString(orderKey(o)) % pool.length];
}

/** "Table 5" for dine-in, else the attributed register. */
function tableOrTerminal(o: PosOrder, names: string[]): string {
  if (o.orderType === 'dine-in' && o.tableNumber) return `Table ${o.tableNumber}`;
  return terminalOf(o, names);
}

/**
 * Cashier who punched the order: stamped by the till at checkout, else the
 * cashier bound to its terminal. A dash rather than an invented name when
 * neither resolves — an old ticket predates the stamp and guessing a person
 * on a supervision board is worse than admitting the record is silent.
 */
function assignedCashierOf(o: PosOrder, counters: PosCounter[], names: string[]): string {
  if (o.cashier) return o.cashier;
  const t = terminalOf(o, names);
  const matched = counters.find((c) => c.name === t);
  return matched?.assignedCashier || '—';
}

/* --------------------------- Elapsed (mm:ss) ------------------------------ */

/** Formatted mm:ss from two timestamps. */
function mmss(from: number, to: number): string {
  const diffSec = Math.max(0, Math.floor((to - from) / 1000));
  const m = Math.floor(diffSec / 60);
  const s = diffSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Visual tone for the elapsed timer column: green while within SLA, bold red
 * over it, muted grey once the order is completed (timer frozen at completedAt).
 */
function elapsedClass(o: PosOrder, now: number): string {
  // Completed OR settled (cancelled, reversed, refunded): timer is frozen and muted.
  if (
    o.completedAt != null ||
    o.status === 'CANCELLED' ||
    o.status === 'REVERSED' ||
    o.status === 'REFUNDED'
  ) {
    return 'text-gray-400';
  }
  if (isOverTime(o, now)) return 'font-bold text-red-600';
  return 'font-semibold text-green-600';
}

/**
 * The instant the timer is measured to — frozen at completedAt once the ticket
 * is fulfilled, and frozen at cancelledAt once it is cancelled (e.g. from the
 * over-time buzzer drawer). Cancelling or reversing settles the order, so its clock must stop.
 */
function elapsedEnd(o: PosOrder, now: number): number {
  if (o.completedAt != null) return o.completedAt;
  if (o.status === 'CANCELLED') {
    if (typeof o.cancelledAt === 'number') return o.cancelledAt;
    if (typeof o.cancelLingerUntil === 'number') return o.cancelLingerUntil - CANCELLED_LINGER_MS;
  }
  if (o.status === 'REVERSED' && (o as any).reversedAt) {
    const t = new Date((o as any).reversedAt).getTime();
    if (!Number.isNaN(t)) return t;
  }
  if (o.status === 'REFUNDED' && (o as any).refundedAt) {
    const t = new Date((o as any).refundedAt).getTime();
    if (!Number.isNaN(t)) return t;
  }
  return now;
}

/* ------------------------------ Status chip ------------------------------- */

type ChipLabel = 'New' | 'Preparing' | 'Ready';

/**
 * Collapse the kitchen lifecycle into three chips, differentiated by TONE
 * instead of hue (white/black/gray theme): New = solid black, Preparing =
 * mid gray fill, Ready = white with an outline.
 */
function statusChip(o: PosOrder): { label: ChipLabel; className: string } {
  const stage = effectiveKitchenStatus(o);
  if (stage === 'new') return { label: 'New', className: 'bg-gray-900 text-white' };
  if (stage === 'ready' || stage === 'served')
    return { label: 'Ready', className: 'border border-gray-300 bg-white text-gray-900' };
  return { label: 'Preparing', className: 'bg-gray-200 text-gray-800' };
}

/** Icon per order type (monochrome). */
const TYPE_ICON: Record<PosOrder['orderType'], typeof Utensils> = {
  'dine-in': Utensils,
  takeaway: ShoppingBag,
  delivery: Bike,
};

/* ------------------------------ Metric card ------------------------------- */

function MetricCard({
  icon: Icon,
  label,
  value,
  hint,
  emphasize = false,
}: {
  icon: typeof Activity;
  label: string;
  value: string;
  hint?: string;
  emphasize?: boolean;
}) {
  return (
    <div
      className={`flex flex-col rounded-xl border p-5 shadow-sm ${
        emphasize ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-900'
      }`}
    >
      <div className="flex items-center justify-between">
        <p className={`text-xs font-bold ${emphasize ? 'text-white' : 'text-gray-900'}`}>{label}</p>
        <Icon className={`h-3.5 w-3.5 ${emphasize ? 'text-gray-300' : 'text-gray-400'}`} />
      </div>
      <p className="mt-3 text-xl font-bold tabular-nums">{value}</p>
      {hint && (
        <p className={`mt-2 text-xs ${emphasize ? 'text-gray-300' : 'text-gray-500'}`}>{hint}</p>
      )}
    </div>
  );
}

/* ------------------------------ Empty state ------------------------------- */

/**
 * The empty board: a spanning row inside the table body, so the column headers
 * stay mounted. Shared with Order History, which imports this component and
 * overrides only the WORDS — the skin is one source, never a copy.
 */
export function LiveEmptyState({
  filtered,
  title = 'No live orders yet',
  filteredTitle = 'No matching orders',
  body = 'Orders punched on the Cashier screen appear here in real time.',
  filteredBody = (
    <>
      No live orders match the selected type, register or search.
      <br />
      Try clearing the filters.
    </>
  ),
  bodyClassName = 'max-w-md',
  glyphSrc = '/icons/hand-cloche.png',
  glyph,
}: {
  filtered: boolean;
  title?: string;
  filteredTitle?: string;
  body?: React.ReactNode;
  filteredBody?: React.ReactNode;
  /** Opt-in width override for callers whose copy is a single long line; the
   *  default keeps Live Orders exactly as it renders today. */
  bodyClassName?: string;
  /** Opt-in plate artwork — Order History carries the till's own history glyph. */
  glyphSrc?: string;
  /** Full replacement for the plate's inner artwork, for callers whose subject is
   *  not an order at all (the Inventory tabs pass their own icon). The plate box
   *  itself is unchanged, so the block still measures the same. */
  glyph?: React.ReactNode;
}) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center py-16 text-center">
      <div className="w-14 h-14 rounded-lg bg-gradient-to-br from-slate-100 to-slate-200 flex items-center justify-center mb-3 mt-2">
        {glyph ?? <img src={glyphSrc} alt="" aria-hidden="true" className="w-6 h-6" />}
      </div>
      <h3 className="text-[16px] font-bold text-slate-900 mb-2">
        {filtered ? filteredTitle : title}
      </h3>
      {(() => {
        const copy = filtered ? filteredBody : body;
        // A caller that passes an empty string gets the plate and heading only —
        // the inventory tables carry no second line, and an empty <p> would add a
        // phantom line box under the heading.
        return copy ? <p className={`text-[13px] text-slate-600 leading-relaxed ${bodyClassName}`}>{copy}</p> : null;
      })()}
    </div>
  );
}

/* ------------------------------- Drawer ---------------------------------- */

/**
 * The ticket drawer. The board has never carried an action on a row — this is where a
 * cashier marks the order Served / Delivered / Picked Up, which is what clears it from
 * the queue, freezes its timer and stops its over-time buzz. Geometry follows the
 * customer drawer: it hangs below the black page banner instead of covering it.
 */
function LiveOrderDrawer({
  order,
  counters,
  counterNames,
  now,
  onClose,
}: {
  order: PosOrder;
  counters: PosCounter[];
  counterNames: string[];
  now: number;
  onClose: () => void;
}) {
  const chip = statusChip(order);
  const done = Boolean(order.completedAt);
  const cancelled =
    order.status === 'CANCELLED' || order.status === 'REVERSED' || order.status === 'REFUNDED';
  const cancelledLabel =
    order.status === 'REVERSED' ? 'reversed' : order.status === 'REFUNDED' ? 'refunded' : 'cancelled';
  const action = completionLabelFor(order.orderType);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${orderLabel(order.orderNumber)} details`}
      className="fixed inset-0 z-40"
    >
      <button type="button" aria-label="Close" onClick={onClose} className="absolute inset-0 bg-black/30" />
      <div className="absolute right-4 top-[89px] flex max-h-[calc(100vh-89px-1rem)] w-[420px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-xl">
        <div className="flex shrink-0 items-start justify-between gap-2 bg-black px-4 py-[15px]">
          <div className="flex flex-col gap-0.5">
            <p className="text-[14px] font-bold text-white">{orderLabel(order.orderNumber)}</p>
            <p className="text-xs text-gray-300">
              Token {order.tokenNumber} · {order.orderType}
              {order.orderType === 'dine-in' && order.tableNumber ? ` · Table ${order.tableNumber}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="text-white transition-colors hover:text-gray-300"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          <div className="grid grid-cols-2 gap-3 text-[12px]">
            <div>
              <p className="text-gray-500">Stage</p>
              <p className="font-semibold text-gray-900">{chip.label}</p>
            </div>
            <div>
              <p className="text-gray-500">Elapsed</p>
              <p className={`font-semibold tabular-nums ${elapsedClass(order, now)}`}>
                {mmss(order.createdAt, elapsedEnd(order, now))}
              </p>
            </div>
            <div>
              <p className="text-gray-500">Cashier</p>
              <p className="font-semibold text-gray-900">
                {assignedCashierOf(order, counters, counterNames)}
              </p>
            </div>
            <div>
              <p className="text-gray-500">Total</p>
              <p className="font-semibold tabular-nums text-gray-900">{currency(order.total)}</p>
            </div>
          </div>

          <p className="mb-2 mt-4 text-[11px] font-bold uppercase tracking-wider text-gray-500">
            Order Items
          </p>
          {order.items.length === 0 ? (
            <p className="rounded-lg border border-dashed border-gray-200 bg-white px-3 py-4 text-center text-sm text-gray-500">
              No items on this order.
            </p>
          ) : (
            <ul className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
              {order.items.map((it, idx) => (
                <li key={it.id || idx} className="flex items-start gap-3 px-3 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-gray-900">
                      <span className="mr-1.5 font-bold tabular-nums text-red-600">
                        ({String(it.quantity).padStart(2, '0')})
                      </span>
                      {it.name}
                    </span>
                    {it.notes && <span className="mt-0.5 block text-xs text-gray-500">{it.notes}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="shrink-0 border-t border-gray-100 p-4">
          {cancelled ? (
            <p className="text-center text-[12px] text-gray-500">This ticket was {cancelledLabel}.</p>
          ) : done ? (
            <p className="text-center text-[12px] text-gray-500">Marked {action}.</p>
          ) : (
            <button
              type="button"
              onClick={() => {
                markOrderComplete(order.orderNumber, order.createdAt);
                onClose();
              }}
              className="w-full rounded-md bg-black px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-black"
            >
              Mark {action}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* -------------------------------- Screen ---------------------------------- */

export default function LiveOrders() {
  const orders = usePosOrders();
  const counters = usePosCounters();

  const counterNames = useMemo(
    () => counters.filter((c) => c.isActive).map((c) => c.name),
    [counters],
  );

  // Filters (owned by this screen).
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [terminalFilter, setTerminalFilter] = useState<string>('all');
  const [search, setSearch] = useState('');
  // Ordering is by last ACTION, not by age — see `lastActionAt` and the `live` memo.

  // Detached dropdown open-state.
  const [typeOpen, setTypeOpen] = useState(false);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const typeRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<HTMLDivElement>(null);

  // Row expansion state: clicking a live order row expands it downwards to show its items.
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  // The drawer is opened from a row's invoice number and carries the one action the
  // board has no room for — marking the ticket Served / Delivered / Picked Up.
  const [drawerKey, setDrawerKey] = useState<string | null>(null);

  // Live clock: ticks every second so mm:ss timers + metrics stay accurate.
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Deep link from Terminals → "View in Live Orders": pre-filter the board to
  // the terminal that was opened, so the two screens show the same set.
  useEffect(() => {
    const onNav = (e: Event) => {
      const detail = (e as CustomEvent<{ tab?: string; terminalFilter?: string }>).detail;
      if (detail?.tab === 'live-orders' && detail.terminalFilter) {
        setTerminalFilter(detail.terminalFilter);
      }
    };
    window.addEventListener('pos:navigate', onNav as EventListener);
    return () => window.removeEventListener('pos:navigate', onNav as EventListener);
  }, []);

  useEffect(() => {
    if (!typeOpen && !terminalOpen) return;
    const onDown = (e: MouseEvent) => {
      if (typeRef.current && !typeRef.current.contains(e.target as Node)) setTypeOpen(false);
      if (terminalRef.current && !terminalRef.current.contains(e.target as Node)) setTerminalOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [typeOpen, terminalOpen]);

  // Data source: the shared `orders` collection, filtered to open / in-progress
  // (status ≠ PAID) within the last 12h so the board reflects the live floor.
  // Depends on `now` (the 1s clock tick) so a completed order automatically
  // drops off once its 30s linger window elapses, not just when orders change.
  const live = useMemo(() => {
    return orders
      .filter((o) => isLiveOrder(o, now))
      // The ticket somebody last touched is on top: punched, given a KDS stage, or
      // marked complete. A long-waiting order is the OLDEST action, so it no longer
      // floats here — the over-time colour and the buzzer are what surface it.
      .sort((a, b) => lastActionAt(b) - lastActionAt(a));
  }, [orders, now]);

  // Live oversight metrics, recomputed on every 1s tick so wait-based figures
  // stay accurate. Based on the WHOLE live floor (not the filtered view) so the
  // bar always reflects true operational load regardless of table filters.
  const metrics = useMemo(() => {
    const count = live.length;
    const revenue = live.reduce((s, o) => s + o.total, 0);
    // Wait freezes at completedAt once an order is marked complete.
    const waits = live.map((o) => Math.max(0, (elapsedEnd(o, now) - o.createdAt) / 60000));
    const avgWait = count ? waits.reduce((a, b) => a + b, 0) / count : 0;
    const maxWait = count ? Math.max(...waits) : 0;
    // "Over Time" = still open past the 45-minute SLA (completed orders excluded).
    const overdue = live.filter((o) => isOverTime(o, now)).length;
    const dineIn = live.filter((o) => o.orderType === 'dine-in').length;
    const takeaway = live.filter((o) => o.orderType === 'takeaway').length;
    const delivery = live.filter((o) => o.orderType === 'delivery').length;
    return { count, revenue, avgWait, maxWait, overdue, dineIn, takeaway, delivery };
  }, [live, now]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return live.filter((o) => {
      if (typeFilter !== 'all' && o.orderType !== typeFilter) return false;
      if (terminalFilter !== 'all' && terminalOf(o, counterNames) !== terminalFilter) return false;
      if (q) {
        const hay = `${orderLabel(o.orderNumber)} ${(o.customerName as string | undefined) ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [live, typeFilter, terminalFilter, search, counterNames]);

  /* The banner's Export writes the tickets on the board with the same type /
     register / search filters applied. Wait is the ELAPSED MINUTES the mm:ss clock
     measures (sortable, unlike the label), and Total is the raw number that
     `currency()` compacts to K/M on screen. Live Orders is deliberately not in the
     Period whitelist: its own 12-hour board window is already its date bound. */
  useEffect(
    () =>
      registerExportProvider('live-orders', () => ({
        filename: 'live-orders',
        headers: ['Order', 'Date', 'Time', 'Table / Register', 'Type', 'Stage', 'Over time', 'Wait (min)', 'Items', 'Total', 'Cashier'],
        rows: filtered.map((o) => {
          const d = new Date(o.createdAt);
          const pad = (n: number) => String(n).padStart(2, '0');
          return [
            orderLabel(o.orderNumber),
            `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
            `${pad(d.getHours())}:${pad(d.getMinutes())}`,
            tableOrTerminal(o, counterNames),
            ORDER_TYPE_LABEL[o.orderType] ?? o.orderType,
            effectiveKitchenStatus(o),
            isOverTime(o, now) ? 'Yes' : 'No',
            +(((elapsedEnd(o, now) - o.createdAt) / 60000).toFixed(1)),
            o.items.reduce((n, it) => n + it.quantity, 0),
            o.total ?? 0,
            assignedCashierOf(o, counters, counterNames),
          ];
        }),
      })),
    [filtered, counters, counterNames, now],
  );

  const TYPE_OPTIONS: { value: TypeFilter; label: string }[] = [
    { value: 'all', label: 'All Types' },
    { value: 'dine-in', label: 'Dine-in' },
    { value: 'takeaway', label: 'Takeaway' },
    { value: 'delivery', label: 'Delivery' },
  ];

  const fmtWait = (mins: number) => {
    const m = Math.floor(mins);
    const s = Math.round((mins - m) * 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  // Read from `live`, not the filtered view: a ticket already open in the drawer stays
  // open if the cashier changes a filter behind it, and closes on its own once the
  // ticket leaves the board (settled, or its linger window expired).
  const drawerOrder = drawerKey ? live.find((o) => orderKey(o) === drawerKey) ?? null : null;

  // A ticket that was not on the board a moment ago is a fresh punch, so the drawer
  // opens for it. The first pass only records what is already there — navigating to
  // this screen must not pop a drawer for a ticket punched five minutes ago. If two
  // land in the same tick, the one with the newest action wins, matching the sort.
  const seenKeysRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    const keys = new Set(live.map(orderKey));
    const previous = seenKeysRef.current;
    seenKeysRef.current = keys;
    if (!previous) return;
    const newest = live.find((o) => !previous.has(orderKey(o)));
    if (newest) setDrawerKey(orderKey(newest));
  }, [live]);

  return (
    <div className="flex h-full flex-col gap-4">
      {/* Live metrics bar */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MetricCard
          icon={Activity}
          label="Active Orders"
          value={String(metrics.count)}
          hint="Open on the floor"
        />
        <MetricCard
          icon={AlarmClock}
          label="Max Wait"
          value={metrics.count ? fmtWait(metrics.maxWait) : '—'}
          hint="Longest open ticket"
        />
        <MetricCard
          icon={AlertTriangle}
          label={`Over Time >${slaFor('dine-in')}/${slaFor('takeaway')}/${slaFor('delivery')}m`}
          value={String(metrics.overdue)}
          hint={metrics.overdue > 0 ? 'Needs attention' : 'All on time'}
          emphasize={metrics.overdue > 0}
        />
        <div className="col-span-2 flex min-w-0 flex-col justify-between gap-2 rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:col-span-1 sm:p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold text-gray-900">Type Mix</p>
            <Utensils className="h-3.5 w-3.5 text-gray-400" />
          </div>
          <div className="flex w-full items-end justify-between gap-2">
            <div className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
              <span className="-translate-y-[0.2px] text-base font-bold tabular-nums text-gray-900 sm:text-lg lg:text-xl">
                {metrics.dineIn}
              </span>
              <span className="w-full truncate text-center text-[10px] font-medium leading-tight text-gray-500">
                Dine-in
              </span>
            </div>
            <div className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
              <span className="-translate-y-[0.2px] text-base font-bold tabular-nums text-gray-900 sm:text-lg lg:text-xl">
                {metrics.takeaway}
              </span>
              <span className="w-full truncate text-center text-[10px] font-medium leading-tight text-gray-500">
                Takeaway
              </span>
            </div>
            <div className="flex min-w-0 flex-1 flex-col items-center gap-1.5">
              <span className="-translate-y-[0.2px] text-base font-bold tabular-nums text-gray-900 sm:text-lg lg:text-xl">
                {metrics.delivery}
              </span>
              <span className="w-full truncate text-center text-[10px] font-medium leading-tight text-gray-500">
                Delivery
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Filter row */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        {/* Search */}
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Order ID or Customer…"
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {/* Order Type */}
        <div className="relative shrink-0" ref={typeRef}>
          <button
            type="button"
            onClick={() => setTypeOpen((v) => !v)}
            aria-haspopup="listbox"
            aria-expanded={typeOpen}
            className="flex w-36 items-center justify-between rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-2.5 text-left text-[13px] text-gray-900 transition-colors hover:border-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900/10"
          >
            {TYPE_OPTIONS.find((o) => o.value === typeFilter)?.label}
            <ChevronDown className={`h-4 w-4 text-gray-500 transition-transform ${typeOpen ? 'rotate-180' : ''}`} />
          </button>
          {typeOpen && (
            <div role="listbox" className="absolute left-0 top-full z-40 mt-1 w-36 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
              {TYPE_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  role="option"
                  aria-selected={o.value === typeFilter}
                  onClick={() => {
                    setTypeFilter(o.value);
                    setTypeOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-[13px] transition-colors ${
                    o.value === typeFilter ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700 hover:bg-gray-100'
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Terminal / Register */}
        <div className="relative shrink-0" ref={terminalRef}>
          <button
            type="button"
            onClick={() => setTerminalOpen((v) => !v)}
            aria-haspopup="listbox"
            aria-expanded={terminalOpen}
            className="flex w-40 items-center justify-between rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-2.5 text-left text-[13px] text-gray-900 transition-colors hover:border-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900/10"
          >
            <span className="truncate">{terminalFilter === 'all' ? 'All Registers' : terminalFilter}</span>
            <ChevronDown className={`ml-1 h-4 w-4 shrink-0 text-gray-500 transition-transform ${terminalOpen ? 'rotate-180' : ''}`} />
          </button>
          {terminalOpen && (
            <div role="listbox" className="absolute left-0 top-full z-40 mt-1 w-40 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
              {['all', ...counterNames].map((name) => (
                <button
                  key={name}
                  type="button"
                  role="option"
                  aria-selected={name === terminalFilter}
                  onClick={() => {
                    setTerminalFilter(name);
                    setTerminalOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-[13px] transition-colors ${
                    name === terminalFilter ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700 hover:bg-gray-100'
                  }`}
                >
                  {name === 'all' ? 'All Registers' : name}
                </button>
              ))}
            </div>
          )}
        </div>

      </div>

      {/* Main area — read-only table on desktop, cards on mobile */}
      {/*
        The table chrome is FIXED: the header row and the bordered card stay
        mounted whether or not there are live tickets. When the board is empty
        the message renders INSIDE the scrollable body as a spanning row,
        instead of replacing the whole table with a standalone empty card.
      */}
      <>
          {/* Desktop table */}
          <div className="hidden min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm md:flex">
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
            <table className={`w-full min-w-[760px] border-collapse text-center text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}>
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-white/90 shadow-sm">
                  <th className="px-3 py-3 text-[12px] font-normal">Order #</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Table / Type</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Stage</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Wait</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Items</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Total</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Cashier</th>
                  <th className="px-3 py-3 text-[12px] font-normal">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-3 py-0 align-middle">
                      <LiveEmptyState filtered={live.length > 0} />
                    </td>
                  </tr>
                )}
                {filtered.map((o) => {
                  const key = orderKey(o);
                  const isExpanded = expandedKey === key;
                  const chip = statusChip(o);
                  const held = o.onHold === true;
                  const itemCount = o.items.reduce((n, it) => n + it.quantity, 0);
                  const overTime = isOverTime(o, now);
                  const done = Boolean(o.completedAt);
                  const cancelled = o.status === 'CANCELLED' || o.status === 'REVERSED' || o.status === 'REFUNDED';
                  const cancelledLabel = o.status === 'REVERSED' ? 'Reversed' : o.status === 'REFUNDED' ? 'Refunded' : 'Cancelled';
                  const CompleteIcon = COMPLETE_ICON[o.orderType];
                  return (
                    <Fragment key={key}>
                      <tr
                        onClick={() => setExpandedKey((prev) => (prev === key ? null : key))}
                        aria-expanded={isExpanded}
                        className={`group cursor-pointer text-center transition-colors [&>td]:border-r [&>td]:border-gray-100 [&>td:last-child]:border-r-0 ${
                          cancelled
                            ? 'bg-gray-50 opacity-60'
                            : isExpanded
                              ? 'bg-gray-50'
                              : overTime
                                ? 'bg-red-50/60'
                                : 'bg-white hover:bg-gray-50/70'
                        }`}
                      >
                        <td
                          className={`px-3 py-3 text-[12px] font-normal tabular-nums text-gray-800 ${
                            cancelled ? 'line-through' : ''
                          }`}
                        >
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setDrawerKey(key); }}
                            className="underline-offset-2 transition-colors hover:text-gray-900 hover:underline"
                          >
                            {orderLabel(o.orderNumber)}
                          </button>
                        </td>
                        <td className="px-3 py-3 text-[12px] text-gray-700">
                          <div className="font-medium text-gray-900">{tableOrTerminal(o, counterNames)}</div>
                          <div className="text-[12px] text-gray-500">{ORDER_TYPE_LABEL[o.orderType]}</div>
                        </td>
                        <td className="px-3 py-3">
                          {cancelled ? (
                            <span className="inline-flex items-center justify-center rounded-md bg-gray-600 px-2.5 py-1 text-[12px] font-normal text-white">
                              {cancelledLabel}
                            </span>
                          ) : done ? (
                            <span className="inline-flex items-center justify-center rounded-md bg-gray-100 px-2.5 py-1 text-[12px] font-normal text-gray-500">
                              {completionLabelFor(o.orderType)}
                            </span>
                          ) : held ? (
                            <span className="inline-flex items-center justify-center rounded-md bg-black px-2.5 py-1 text-[12px] font-normal text-white">
                              On Hold
                            </span>
                          ) : overTime ? (
                            <span className="inline-flex items-center justify-center rounded-md bg-red-600 px-2.5 py-1 text-[12px] font-normal text-white">
                              Over Time
                            </span>
                          ) : (
                            <span className={`inline-flex items-center justify-center rounded-md px-2.5 py-1 text-[12px] font-normal ${chip.className}`}>
                              {chip.label}
                            </span>
                          )}
                        </td>
                        <td className={`px-3 py-3 text-[12px] font-normal tabular-nums ${elapsedClass(o, now)}`}>
                          {mmss(o.createdAt, elapsedEnd(o, now))}
                        </td>
                        <td className="px-3 py-3 text-[12px] tabular-nums text-gray-700">
                          {String(itemCount).padStart(2, '0')}
                        </td>
                        <td className="px-3 py-3 text-[12px] font-normal tabular-nums text-gray-900">
                          {currency(o.total)}
                        </td>
                        <td className="px-3 py-3 text-[12px] text-gray-700">
                          {assignedCashierOf(o, counters, counterNames)}
                        </td>
                        <td className="px-3 py-3">
                          {cancelled ? (
                            <span className="inline-flex items-center justify-center text-[12px] font-normal text-gray-500">
                              {cancelledLabel}
                            </span>
                          ) : done ? (
                            <span className="inline-flex items-center justify-center text-[12px] font-normal text-gray-500">
                              Done
                            </span>
                          ) : (
                            <span className="text-[12px] font-normal text-gray-400">In progress</span>
                          )}
                        </td>
                      </tr>

                      {/* Expanded Order Items Row — matches Order History styling exactly */}
                      {isExpanded && (
                        <tr className="bg-gray-50">
                          <td colSpan={8} className="border-l-2 border-gray-900 px-3 pb-4 pt-2 text-left">
                            <p className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-gray-500">
                              Order Items
                            </p>
                            {o.items.length === 0 ? (
                              <p className="rounded-lg border border-dashed border-gray-200 bg-white px-3 py-4 text-center text-sm text-gray-500">
                                No items on this order.
                              </p>
                            ) : (
                              <ul className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
                                {o.items.map((it, idx) => (
                                  <li key={it.id || idx} className="flex items-start gap-3 px-3 py-2.5 transition-colors hover:bg-gray-50">
                                    <span className="min-w-0 flex-1">
                                      <span className="block text-sm font-medium text-gray-900">
                                        <span className="mr-1.5 font-bold tabular-nums text-red-600">
                                          ({String(it.quantity).padStart(2, '0')})
                                        </span>
                                        {it.name}
                                      </span>
                                      {it.notes && (
                                        <span className="mt-0.5 block text-xs text-gray-500">{it.notes}</span>
                                      )}
                                      {it.dealItems && it.dealItems.length > 0 && (
                                        <span className="mt-0.5 block text-xs text-gray-400">
                                          {it.dealItems.join(' · ')}
                                        </span>
                                      )}
                                    </span>
                                    <span className="shrink-0 text-sm font-semibold tabular-nums text-gray-900">
                                      {currency((it.total ?? it.price * it.quantity) || 0)}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>

          {/* Mobile cards */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:hidden">
            {filtered.length === 0 && (
              <div className="sm:col-span-2">
                <LiveEmptyState filtered={live.length > 0} />
              </div>
            )}
            {filtered.map((o) => {
              const key = orderKey(o);
              const isExpanded = expandedKey === key;
              const chip = statusChip(o);
              const itemCount = o.items.reduce((n, it) => n + it.quantity, 0);
              const TypeIcon = TYPE_ICON[o.orderType];
              const held = o.onHold === true;
              const overTime = isOverTime(o, now);
              const done = Boolean(o.completedAt);
              const cancelled = o.status === 'CANCELLED' || o.status === 'REVERSED' || o.status === 'REFUNDED';
              const cancelledLabel = o.status === 'REVERSED' ? 'Reversed' : o.status === 'REFUNDED' ? 'Refunded' : 'Cancelled';
              const CompleteIcon = COMPLETE_ICON[o.orderType];
              return (
                <div
                  key={key}
                  onClick={() => setExpandedKey((prev) => (prev === key ? null : key))}
                  className={`flex cursor-pointer flex-col gap-2 rounded-xl border p-4 text-left shadow-sm transition-colors ${
                    cancelled
                      ? 'border-gray-200 bg-gray-50 opacity-60'
                      : isExpanded
                        ? 'border-gray-400 bg-gray-50'
                        : overTime
                          ? 'border-red-300 bg-red-50/60'
                          : 'border-gray-200 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={(e) => { e.stopPropagation(); setDrawerKey(key); }}
                      className={`font-semibold tabular-nums text-gray-900 underline-offset-2 transition-colors hover:underline ${cancelled ? 'line-through' : ''}`}
                    >
                      {orderLabel(o.orderNumber)}
                    </button>
                    {cancelled ? (
                      <span className="rounded-full bg-gray-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                        {cancelledLabel}
                      </span>
                    ) : done ? (
                      <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-[11px] font-semibold text-gray-500">
                        {completionLabelFor(o.orderType)}
                      </span>
                    ) : held ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-black px-2.5 py-0.5 text-[11px] font-semibold text-white">
                        On Hold
                      </span>
                    ) : overTime ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-red-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                        <AlertTriangle className="h-3 w-3" />
                        Over Time
                      </span>
                    ) : (
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${chip.className}`}>
                        {chip.label}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 text-[12px] text-gray-500">
                    <TypeIcon className="h-3.5 w-3.5" />
                    {tableOrTerminal(o, counterNames)} · {ORDER_TYPE_LABEL[o.orderType]}
                  </div>
                  <div className="flex items-center justify-between text-[12px]">
                    <span className="text-gray-600">
                      {itemCount} {itemCount === 1 ? 'item' : 'items'}
                    </span>
                    <span className={`inline-flex items-center gap-1 font-semibold tabular-nums ${elapsedClass(o, now)}`}>
                      <Clock className="h-3.5 w-3.5 opacity-70" />
                      {mmss(o.createdAt, elapsedEnd(o, now))}
                    </span>
                  </div>

                  {/* Expanded items on mobile — matches Order History styling */}
                  {isExpanded && (
                    <div className="my-2 border-l-2 border-gray-900 pl-2">
                      <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-gray-500">
                        Order Items
                      </p>
                      <ul className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
                        {o.items.map((it, idx) => (
                          <li key={it.id || idx} className="flex items-start justify-between gap-2 px-3 py-2 text-[12px]">
                            <span className="min-w-0 flex-1">
                              <span className="mr-1.5 font-bold tabular-nums text-red-600">
                                ({String(it.quantity).padStart(2, '0')})
                              </span>
                              {it.name}
                              {it.notes && <span className="mt-0.5 block text-[11px] text-gray-500">{it.notes}</span>}
                            </span>
                            <span className="shrink-0 font-semibold tabular-nums text-gray-900">
                              {currency((it.total ?? it.price * it.quantity) || 0)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="flex items-center justify-between border-t border-gray-100 pt-2">
                    <span className="text-[11px] text-gray-500">{assignedCashierOf(o, counters, counterNames)}</span>
                    <span className="text-[15px] font-bold tabular-nums text-gray-900">{currency(o.total)}</span>
                  </div>
                  <div className="mt-1 flex items-center justify-center gap-1.5 rounded-lg bg-gray-50 px-3 py-2 text-[12px] font-medium text-gray-400">
                    {cancelled ? (
                      <span className="font-semibold text-gray-500">Cancelled</span>
                    ) : done ? (
                      <>
                        <CompleteIcon className="h-3.5 w-3.5" />
                        <span className="font-semibold text-gray-500">Done</span>
                      </>
                    ) : (
                      'In progress'
                    )}
                  </div>
                </div>
              );
            })}
          </div>

      {drawerOrder && (
        <LiveOrderDrawer
          order={drawerOrder}
          counters={counters}
          counterNames={counterNames}
          now={now}
          onClose={() => setDrawerKey(null)}
        />
      )}
      </>
    </div>
  );
}
