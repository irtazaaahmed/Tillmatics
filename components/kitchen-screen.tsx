'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ChefHat,
  Clock,
  LogOut,
  Undo2,
  ArrowRight,
  UtensilsCrossed,
} from 'lucide-react';
import { usePosOrders, setOrderKitchenStatus } from '@/lib/pos-store';
import type { PosOrder, KitchenStatus } from '@/lib/pos-store';
import {
  KITCHEN_STAGES,
  KITCHEN_STAGE_MAP,
  effectiveKitchenStatus,
  elapsedTone,
  elapsedLabel,
  orderLabel,
  ORDER_TYPE_LABEL,
  ORDER_TYPE_TONE,
  ELAPSED_TEXT_CLASS,
  StatusBadge,
  EmptyState,
} from '@/components/operations/operations-ui';

/**
 * Kitchen Display Screen (KDS).
 *
 * A read/write view onto the SAME shared POS store the cashier writes to
 * (`usePosOrders`), so every ticket a cashier punches appears here in real time
 * and every stage advance made here (`setOrderKitchenStatus`) flows straight
 * back to the cashier / Live Orders board. No new data model — it reuses the
 * existing kitchen lifecycle (`KITCHEN_STAGES`) end to end.
 */

// Stages that are actionable on the kitchen board. `served` / `closed` tickets
// have left the kitchen, so they drop off the board.
const BOARD_STAGES: KitchenStatus[] = ['new', 'kitchen', 'preparing', 'ready'];

type FilterKey = 'all' | KitchenStatus;

export default function KitchenScreen({ onLogout }: { onLogout: () => void }) {
  const orders = usePosOrders();
  const [filter, setFilter] = useState<FilterKey>('all');

  // Tick so elapsed timers stay live without touching the shared store.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(id);
  }, []);

  const clock = useMemo(
    () =>
      new Date(now).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      }),
    [now],
  );

  // Active kitchen tickets, oldest first (FIFO — the kitchen works the earliest
  // ticket first). Cancelled orders never reach the line.
  const boardOrders = useMemo(() => {
    return orders
      .filter((o) => o.status !== 'CANCELLED')
      .filter((o) => BOARD_STAGES.includes(effectiveKitchenStatus(o)))
      .sort((a, b) => a.createdAt - b.createdAt);
  }, [orders]);

  const counts = useMemo(() => {
    const c: Record<FilterKey, number> = {
      all: boardOrders.length,
      new: 0,
      kitchen: 0,
      preparing: 0,
      ready: 0,
      served: 0,
      closed: 0,
    };
    for (const o of boardOrders) c[effectiveKitchenStatus(o)] += 1;
    return c;
  }, [boardOrders]);

  const visibleOrders = useMemo(() => {
    if (filter === 'all') return boardOrders;
    return boardOrders.filter((o) => effectiveKitchenStatus(o) === filter);
  }, [boardOrders, filter]);

  const tabs: { key: FilterKey; label: string }[] = [
    { key: 'all', label: 'All Tickets' },
    ...BOARD_STAGES.map((s) => ({ key: s, label: KITCHEN_STAGE_MAP[s].label })),
  ];

  return (
    <main className="flex h-screen flex-col bg-slate-900 text-slate-100">
      {/* Header */}
      <header className="flex items-center justify-between gap-4 border-b border-slate-700 bg-slate-950 px-6 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-slate-800">
            <ChefHat className="h-6 w-6 text-amber-400" />
          </div>
          <div>
            <h1 className="text-lg font-bold leading-tight text-white">
              Kitchen Display
            </h1>
            <p className="text-xs text-slate-400">
              Live tickets from the cashier
            </p>
          </div>
        </div>

        <div className="flex items-center gap-5">
          <div className="hidden items-center gap-2 text-slate-300 sm:flex">
            <Clock className="h-4 w-4 text-slate-400" />
            <span className="text-sm font-semibold tabular-nums">{clock}</span>
          </div>
          <div className="rounded-lg bg-slate-800 px-3 py-1.5 text-center">
            <span className="text-lg font-bold tabular-nums text-white">
              {boardOrders.length}
            </span>
            <span className="ml-1.5 text-xs text-slate-400">active</span>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-sm font-semibold text-slate-200 transition-colors hover:bg-slate-700"
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Log Out</span>
          </button>
        </div>
      </header>

      {/* Stage filter tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 bg-slate-900 px-6 py-3">
        {tabs.map((t) => {
          const active = filter === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setFilter(t.key)}
              className={`flex items-center gap-2 rounded-full px-3.5 py-1.5 text-sm font-semibold transition-colors ${
                active
                  ? 'bg-white text-slate-900'
                  : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {t.label}
              <span
                className={`inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-xs font-bold tabular-nums ${
                  active ? 'bg-slate-900 text-white' : 'bg-slate-900 text-slate-300'
                }`}
              >
                {counts[t.key]}
              </span>
            </button>
          );
        })}
      </div>

      {/* Ticket grid */}
      <div className="scrollbar-hide flex-1 overflow-y-auto p-6">
        {visibleOrders.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40">
            <EmptyState
              icon={UtensilsCrossed}
              title="No tickets on the line"
              message="New orders punched by the cashier will appear here automatically."
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
            {visibleOrders.map((order) => (
              <KitchenTicket key={`${order.orderNumber}-${order.createdAt}`} order={order} now={now} />
            ))}
          </div>
        )}
      </div>
    </main>
  );
}

/* ------------------------------- Ticket card ------------------------------ */

function KitchenTicket({ order, now }: { order: PosOrder; now: number }) {
  const status = effectiveKitchenStatus(order);
  const stage = KITCHEN_STAGE_MAP[status];
  const stageIndex = KITCHEN_STAGES.findIndex((s) => s.status === status);
  const prevStage = stageIndex > 0 ? KITCHEN_STAGES[stageIndex - 1] : null;

  const tone = elapsedTone(order.createdAt);
  // `now` is threaded in only to re-render on tick; the label reads Date.now().
  void now;
  const elapsed = elapsedLabel(order.createdAt);

  const advance = () => {
    if (stage.next) setOrderKitchenStatus(order.orderNumber, order.createdAt, stage.next);
  };
  const recall = () => {
    if (prevStage) setOrderKitchenStatus(order.orderNumber, order.createdAt, prevStage.status);
  };

  const table = typeof order.tableNumber === 'string' ? order.tableNumber : undefined;
  const waiter = typeof order.waiterName === 'string' ? order.waiterName : undefined;

  return (
    <article className="flex flex-col overflow-hidden rounded-xl bg-white text-slate-900 shadow-lg">
      {/* Stage accent bar */}
      <div className={`h-1.5 w-full ${stage.accent}`} />

      {/* Card header */}
      <div className="flex items-start justify-between gap-2 px-4 pt-3">
        <div>
          <p className="text-sm font-bold text-slate-900">{orderLabel(order.orderNumber)}</p>
          <p className="mt-0.5 text-xs text-slate-500">
            Token #{order.tokenNumber}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <StatusBadge label={stage.label} tone={stage.tone} />
          <span className={`flex items-center gap-1 text-xs font-bold ${ELAPSED_TEXT_CLASS[tone]}`}>
            <Clock className="h-3.5 w-3.5" />
            {elapsed}
          </span>
        </div>
      </div>

      {/* Meta row */}
      <div className="flex flex-wrap items-center gap-1.5 px-4 pt-2">
        <StatusBadge label={ORDER_TYPE_LABEL[order.orderType]} tone={ORDER_TYPE_TONE[order.orderType]} />
        {table && (
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
            Table {table}
          </span>
        )}
        {waiter && (
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
            {waiter}
          </span>
        )}
      </div>

      {/* Items */}
      <ul className="mt-3 flex-1 space-y-2 border-t border-slate-100 px-4 py-3">
        {order.items.map((item) => (
          <li key={item.id} className="flex items-start gap-2">
            <span className="mt-0.5 inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-slate-900 px-1.5 text-xs font-bold text-white tabular-nums">
              {item.quantity}
            </span>
            <div className="flex-1">
              <p className="text-sm font-semibold leading-tight text-slate-900">{item.name}</p>
              {item.notes && (
                <p className="mt-0.5 text-xs font-medium text-amber-600">{item.notes}</p>
              )}
              {item.dealItems && item.dealItems.length > 0 && (
                <p className="mt-0.5 text-xs text-slate-500">{item.dealItems.join(', ')}</p>
              )}
            </div>
          </li>
        ))}
      </ul>

      {/* Actions */}
      <div className="flex items-center gap-2 border-t border-slate-100 p-3">
        {prevStage && (
          <button
            type="button"
            onClick={recall}
            title={`Back to ${prevStage.label}`}
            aria-label={`Move ${orderLabel(order.orderNumber)} back to ${prevStage.label}`}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 transition-colors hover:bg-slate-100"
          >
            <Undo2 className="h-4 w-4" />
          </button>
        )}
        {stage.action && (
          <button
            type="button"
            onClick={advance}
            className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-slate-900 py-3 text-sm font-bold text-white transition-colors hover:bg-slate-800"
          >
            {stage.action}
            <ArrowRight className="h-4 w-4" />
          </button>
        )}
      </div>
    </article>
  );
}
