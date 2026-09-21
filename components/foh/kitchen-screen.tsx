'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  ChefHat,
  Clock,
  Settings2,
  Undo2,
  ArrowRight,
} from 'lucide-react';
import {
  usePosOrders,
  usePosTables,
  usePosCategories,
  setOrderKitchenStatus,
  orderOvertimeMinutes,
} from '@/lib/pos-store';
import type { PosOrder, KitchenStatus } from '@/lib/pos-store';
import {
  KITCHEN_STAGES,
  KITCHEN_STAGE_MAP,
  ORDER_TYPE_LABEL,
  ORDER_TYPE_TONE,
  StatusBadge,
  elapsedLabel,
  orderLabel,
} from '@/components/operations/operations-ui';
import type { KdsConfig } from '@/lib/kds-logic';
import {
  BOARD_STAGES,
  DEFAULT_KDS_CONFIG,
  areaOfOrder,
  kdsKitchenStatus,
  laneOrders,
  matchedItemIds,
  remainingMs,
  resolveCategorySlugs,
} from '@/lib/kds-logic';
import {
  readScreenIdFromUrl,
  resolveScreenId,
  useKdsConfigs,
  useKdsScreens,
} from '@/lib/kds-store';
import KdsConfigDrawer from '@/components/kds/kds-config';

/**
 * Kitchen Display System — the Kanban board the line cooks work from.
 *
 * A read/write view onto the SAME shared POS store the cashier writes to
 * (`usePosOrders`), so every ticket punched at the till appears here immediately
 * and every stage change flows straight back to Live Orders. `storage` events on
 * `pos:orders` carry it across tabs, which is what makes two monitors showing
 * different stations possible without a server.
 *
 * Lanes are the existing kitchen lifecycle (`KITCHEN_STAGES`) minus whatever this
 * screen hides; which tickets a screen sees at all is decided by the routing rule
 * in `lib/kds-logic.ts`. Nothing here invents a second order model.
 */

export default function KitchenScreen() {
  const orders = usePosOrders();
  const tables = usePosTables();
  const categories = usePosCategories();
  const screens = useKdsScreens();
  // Subscribed so editing a screen's settings anywhere re-renders this board.
  const configs = useKdsConfigs();
  const [showConfig, setShowConfig] = useState(false);

  // Which station this device is: pinned by ?screen=KDS-2 in its bookmarked URL.
  // `manualScreen` lets whoever is configuring jump between stations to preview
  // one without editing the address bar, and writes the URL so a reload keeps it.
  const [urlScreenId] = useState(() => readScreenIdFromUrl());
  const [manualScreen, setManualScreen] = useState<string | null>(null);
  const screenId = manualScreen ?? resolveScreenId(urlScreenId, screens);
  const switchScreen = (id: string) => {
    setManualScreen(id);
    const url = new URL(window.location.href);
    url.searchParams.set('screen', id);
    window.history.replaceState({}, '', url);
  };
  const config = useMemo(
    () => ({ ...DEFAULT_KDS_CONFIG, ...(configs[screenId] ?? {}) }),
    [configs, screenId],
  );
  const screen = screens.find((s) => s.id === screenId);

  // Tick so elapsed and SLA countdowns stay live without touching the store.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);

  const clock = useMemo(
    () =>
      new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    [now],
  );

  const slugs = useMemo(
    () => resolveCategorySlugs(config.categoryIds, categories),
    [config.categoryIds, categories],
  );

  const byLane = useMemo(() => {
    const visible = BOARD_STAGES.filter((s) => !config.hiddenStatuses.includes(s));
    return visible.map((lane) => ({
      lane,
      stage: KITCHEN_STAGE_MAP[lane],
      orders: laneOrders(orders, lane, config, {
        now,
        tables,
        slugs,
        slaMinutes: orderOvertimeMinutes,
      }),
    }));
  }, [orders, config, now, tables, slugs]);

  const total = byLane.reduce((n, l) => n + l.orders.length, 0);
  const overdue = byLane.reduce(
    (n, l) =>
      n + l.orders.filter((o) => remainingMs(o, now, orderOvertimeMinutes) < 0).length,
    0,
  );

  // Drag a card onto another lane to move it — the manual override on top of the
  // per-card action button, same native HTML5 idiom as the waiter console.
  const [dragging, setDragging] = useState<PosOrder | null>(null);
  const drop = (lane: KitchenStatus) => {
    if (dragging && kdsKitchenStatus(dragging) !== lane) {
      setOrderKitchenStatus(dragging.orderNumber, dragging.createdAt, lane);
    }
    setDragging(null);
  };

  return (
    <div className="flex h-full flex-col bg-slate-900 text-slate-100">
      {/* Toolbar: identity on the left, live counters and settings on the right. */}
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-slate-700 bg-slate-950 px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-800">
            <ChefHat className="h-5 w-5 text-amber-400" />
          </div>
          <div>
            <h1 className="text-base font-bold leading-tight text-white">
              {screen?.label ?? 'Kitchen Display'}
            </h1>
            <p className="text-xs text-slate-400">
              {screenId} · {config.categoryIds.length === 0
                ? 'Full menu'
                : `${config.categoryIds.length} categories`}
              {' · '}
              {config.areas.length === 0 ? 'all areas' : config.areas.join(', ')}
            </p>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-2">
          <span className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-sm font-semibold tabular-nums text-slate-200">
            <Clock className="h-4 w-4 text-slate-400" />
            {clock}
          </span>
          <span className="rounded-lg bg-slate-800 px-3 py-2 text-sm font-bold tabular-nums">
            {total}
            <span className="ml-1 text-xs font-semibold text-slate-400">on the line</span>
          </span>
          {overdue > 0 && (
            <span className="rounded-lg bg-red-500/15 px-3 py-2 text-sm font-bold tabular-nums text-red-300">
              {overdue}
              <span className="ml-1 text-xs font-semibold">over</span>
            </span>
          )}
          <button
            type="button"
            onClick={() => setShowConfig(true)}
            className="flex h-[44px] items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 text-sm font-semibold text-slate-200 hover:bg-slate-700"
          >
            <Settings2 className="h-4 w-4" />
            <span className="hidden sm:inline">Settings</span>
          </button>
        </div>
      </header>

      {/* Lanes */}
      <div
        className="grid min-h-0 flex-1 gap-3 p-3"
        style={{
          gridTemplateColumns: `repeat(${byLane.length || 1}, minmax(260px, 1fr))`,
        }}
      >
        {byLane.map(({ lane, stage, orders: laneList }) => (
          <section
            key={lane}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => drop(lane)}
            className={`flex min-h-0 flex-col rounded-xl bg-slate-800/50 transition-colors ${
              dragging ? 'ring-1 ring-inset ring-slate-600' : ''
            }`}
          >
            <div className="flex items-center gap-2 border-b border-slate-700 px-3 py-2.5">
              <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${stage.accent}`} />
              <h2 className="text-sm font-bold text-slate-100">{stage.label}</h2>
              <span className="ml-auto rounded-md bg-slate-900 px-2 py-0.5 text-xs font-bold tabular-nums text-slate-300">
                {laneList.length}
              </span>
            </div>

            <div className="scrollbar-hide min-h-0 flex-1 space-y-2.5 overflow-y-auto p-2.5">
              {laneList.length === 0 ? (
                <p className="rounded-lg border border-dashed border-slate-700 px-3 py-6 text-center text-xs text-slate-500">
                  Nothing here
                </p>
              ) : (
                laneList.map((order) => (
                  <KitchenTicket
                    key={`${order.orderNumber}-${order.createdAt}`}
                    order={order}
                    lane={lane}
                    now={now}
                    config={config}
                    slugs={slugs}
                    area={areaOfOrder(order, tables)}
                    onDragStart={() => setDragging(order)}
                    onDragEnd={() => setDragging(null)}
                  />
                ))
              )}
            </div>
          </section>
        ))}
      </div>

      {total === 0 && (
        <p className="border-t border-slate-800 bg-slate-950 px-4 py-3 text-center text-xs text-slate-500">
          {byLane.length === 0
            ? 'Every stage is hidden on this screen — open Settings to bring lanes back.'
            : 'No tickets on this screen. Orders punched at the cashier appear here automatically.'}
        </p>
      )}

      {showConfig && (
        <KdsConfigDrawer
          screenId={screenId}
          config={config}
          categories={categories}
          onSwitch={switchScreen}
          areas={Array.from(new Set(tables.map((t) => t.area)))}
          onClose={() => setShowConfig(false)}
        />
      )}
    </div>
  );
}

/* ------------------------------- Ticket card ------------------------------ */

function KitchenTicket({
  order,
  lane,
  now,
  config,
  slugs,
  area,
  onDragStart,
  onDragEnd,
}: {
  order: PosOrder;
  lane: KitchenStatus;
  now: number;
  config: KdsConfig;
  slugs: Set<string>;
  area: string | null;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const stage = KITCHEN_STAGE_MAP[lane];
  const stageIndex = KITCHEN_STAGES.findIndex((s) => s.status === lane);
  const prevStage = stageIndex > 0 ? KITCHEN_STAGES[stageIndex - 1] : null;
  const nextStage = stage.next;
  const progress = ((stageIndex + 1) / KITCHEN_STAGES.length) * 100;

  const msLeft = remainingMs(order, now, orderOvertimeMinutes);
  const overdue = msLeft < 0;
  const soon = !overdue && msLeft < 5 * 60_000;

  // With a partial menu the cook still sees the whole ticket, but only the items
  // this station is responsible for read at full strength.
  const matched = useMemo(() => matchedItemIds(order, slugs), [order, slugs]);
  const partial = slugs.size > 0;

  const table = typeof order.tableNumber === 'string' ? order.tableNumber : undefined;
  const waiter = typeof order.waiterName === 'string' ? order.waiterName : undefined;

  return (
    <article
      draggable
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      className={`cursor-grab overflow-hidden rounded-xl bg-white text-slate-900 shadow-lg active:cursor-grabbing ${
        overdue ? 'ring-2 ring-red-500' : soon ? 'ring-2 ring-amber-400' : ''
      }`}
    >
      <div className={`h-1.5 w-full ${stage.accent}`} />

      <div className="flex items-start justify-between gap-2 px-3.5 pt-2.5">
        <div>
          <p className="text-sm font-bold">{orderLabel(order.orderNumber)}</p>
          <p className="mt-0.5 text-xs text-slate-500">Token #{order.tokenNumber}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span
            className={`text-sm font-bold tabular-nums ${
              overdue ? 'text-red-600' : soon ? 'text-amber-600' : 'text-emerald-600'
            }`}
          >
            {overdue
              ? `${elapsedLabel(order.createdAt)} over`
              : `${Math.floor(msLeft / 60000)} min left`}
          </span>
          <span className="text-[11px] text-slate-400">
            {config.sortKey === 'updated' && order.kitchenUpdatedAt
              ? `moved ${elapsedLabel(order.kitchenUpdatedAt)}`
              : `punched ${elapsedLabel(order.createdAt)}`}
          </span>
        </div>
      </div>

      {/* Progress across the kitchen lifecycle. */}
      <div className="mt-2 h-1 w-full bg-slate-100">
        <div className={`h-1 ${stage.accent}`} style={{ width: `${progress}%` }} />
      </div>

      <div className="flex flex-wrap items-center gap-1.5 px-3.5 pt-2">
        <StatusBadge label={ORDER_TYPE_LABEL[order.orderType]} tone={ORDER_TYPE_TONE[order.orderType]} />
        {area && (
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
            {area}
          </span>
        )}
        {table && (
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-700">
            {table}
          </span>
        )}
        {waiter && <span className="text-xs text-slate-500">{waiter}</span>}
      </div>

      <ul className="mt-2.5 space-y-1.5 border-t border-slate-100 px-3.5 py-2.5">
        {order.items.map((item) => {
          const mine = !partial || matched.has(item.id);
          return (
            <li
              key={item.id}
              className={`flex items-start gap-2 ${mine ? '' : 'opacity-40'}`}
            >
              <span
                className={`mt-0.5 inline-flex h-6 min-w-6 items-center justify-center rounded-md px-1.5 text-xs font-bold tabular-nums ${
                  mine ? 'bg-slate-900 text-white' : 'bg-slate-200 text-slate-500'
                }`}
              >
                {item.quantity}
              </span>
              <div className="flex-1">
                <p className="text-sm font-semibold leading-tight">{item.name}</p>
                {item.notes && (
                  <p className="mt-0.5 text-xs font-medium text-amber-600">{item.notes}</p>
                )}
                {item.dealItems && item.dealItems.length > 0 && (
                  <p className="mt-0.5 text-xs text-slate-500">{item.dealItems.join(', ')}</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {order.kitchenUpdatedBy && (
        <p className="px-3.5 pb-1 text-[11px] text-slate-400">
          {stage.label.toLowerCase()} by {order.kitchenUpdatedBy}
        </p>
      )}

      {/* Sizes in px, not h-11: globals.css sets html to 90%, so rem-based
          Tailwind steps render 10% small (h-11 = 39.6px) — under the 44px a
          gloved hand on a kitchen tablet needs. */}
      <div className="flex items-center gap-2 border-t border-slate-100 p-2.5">
        {prevStage && (
          <button
            type="button"
            onClick={() =>
              setOrderKitchenStatus(order.orderNumber, order.createdAt, prevStage.status)
            }
            title={`Back to ${prevStage.label}`}
            aria-label={`Move ${orderLabel(order.orderNumber)} back to ${prevStage.label}`}
            className="flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-100"
          >
            <Undo2 className="h-4 w-4" />
          </button>
        )}
        {stage.action && nextStage && (
          <button
            type="button"
            onClick={() =>
              setOrderKitchenStatus(order.orderNumber, order.createdAt, nextStage)
            }
            className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 text-sm font-bold text-white hover:bg-slate-800"
          >
            {stage.action}
            <ArrowRight className="h-4 w-4" />
          </button>
        )}
      </div>
    </article>
  );
}
