'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  Clock,
  Layers,
  Settings2,
  SlidersHorizontal,
  SplitSquareHorizontal,
  TriangleAlert,
  Undo2,
} from 'lucide-react';
import {
  advanceKitchenPortion,
  orderOvertimeMinutes,
  usePosCategories,
  usePosOrders,
  usePosTables,
} from '@/lib/pos-store';
import type { KitchenStatus, PosOrder } from '@/lib/pos-store';
import {
  KITCHEN_STAGE_MAP,
  ORDER_TYPE_LABEL,
  StatusBadge,
  elapsedLabel,
  orderLabel,
} from '@/components/operations/operations-ui';
import {
  boardGroups,
  isUnrouted,
  nextStage,
  orderShowsOnStation,
  overallStatus,
  prevStage,
  stationItems,
  stationStatus,
  stationZones,
  urgencyOf,
  zonesOnOrder,
  type KdsStation,
  type KdsView,
  type KdsZone,
} from '@/lib/kds-logic';
import {
  ensureZoneSeed,
  kdsStationLink,
  readStationIdFromUrl,
  resolveStationId,
  useKdsStations,
  useKdsViews,
  useKdsZoneMap,
} from '@/lib/kds-store';
import KdsSettingsDrawer, { type KdsTab } from '@/components/kds/kds-settings';

/**
 * Kitchen Display — the board the line cooks work from.
 *
 * Reads and writes the same shared order store the cashier writes to, so a ticket
 * punched at the till appears here without a refresh and a bump here flows back to
 * Live Orders immediately. `storage` events on `pos:orders` are what let two
 * monitors show two different stations of one order stream.
 *
 * Type and target sizes are in explicit px on the ticket card: `app/globals.css`
 * sets `html { font-size: 90% }`, so `text-base` renders 14.4px and `h-11` renders
 * 39.6px — both under the floor for a wall screen read from three metres.
 */

const URGENCY_EDGE: Record<string, string> = {
  ontime: 'bg-gray-200',
  approaching: 'bg-amber-400',
  overdue: 'bg-red-500',
  critical: 'bg-red-600 animate-pulse',
};

const URGENCY_TEXT: Record<string, string> = {
  ontime: 'text-gray-700',
  approaching: 'text-amber-600',
  overdue: 'text-red-600',
  critical: 'text-red-600',
};

const UNDO_WINDOW_MS = 10_000;

export default function KitchenScreen() {
  const orders = usePosOrders();
  const tables = usePosTables();
  const categories = usePosCategories();
  const stations = useKdsStations();
  const zoneMap = useKdsZoneMap();
  const views = useKdsViews();

  const [urlStationId] = useState(() => readStationIdFromUrl());
  const [pickedStationId, setPickedStationId] = useState<string | null>(null);
  const stationId = resolveStationId(urlStationId, stations, pickedStationId);
  const station = stations.find((s) => s.id === stationId) ?? stations[0];

  const [drawerTab, setDrawerTab] = useState<KdsTab | null>(null);
  const [entryOpen, setEntryOpen] = useState(false);

  // One monotonic tick per screen: device clocks drift and services cross
  // midnight, and urgency must not lurch when they do.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 5_000);
    return () => clearInterval(id);
  }, []);

  // Apply the starting hot/cold split once, against the categories actually in
  // use. It refuses to run after its marker is set, so an operator's own zoning
  // is never clobbered by a later visit.
  useEffect(() => {
    ensureZoneSeed(categories);
  }, [categories]);

  /** Order lines carry a category *slug*; the zone map is keyed by category id. */
  const zoneOf = useMemo(() => {
    const idBySlug = new Map(categories.map((c) => [c.name.toLowerCase(), c.id]));
    return (category?: string): KdsZone => {
      const id = category ? idBySlug.get(category.toLowerCase()) : undefined;
      return (id && zoneMap[id]) || 'unzoned';
    };
  }, [categories, zoneMap]);

  const view: KdsView = {
    hiddenStatuses: [],
    groupBy: 'status',
    sortKey: 'created',
    sortDir: 'asc',
    ...(views[stationId] ?? {}),
  };

  const routeCtx = { tables, zoneOf };

  const groups = useMemo(
    () =>
      station
        ? boardGroups(orders, station, view, {
            now,
            tables,
            zoneOf,
            prepBudgetMinutes: orderOvertimeMinutes,
          })
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [orders, station, view, now, tables, zoneOf],
  );

  const counts = useMemo(() => {
    if (!station) return { visible: 0, overdue: 0, hidden: 0, unrouted: 0 };
    let visible = 0;
    let overdue = 0;
    for (const g of groups)
      for (const c of g.clusters)
        for (const o of c.orders) {
          visible += 1;
          const u = urgencyOf(o, g.stage, now, orderOvertimeMinutes);
          if (u === 'overdue' || u === 'critical') overdue += 1;
        }

    // What this station would show if nothing were hidden — reported so a
    // filtered board never reads as an idle kitchen.
    const unhidden = { ...view, hiddenStatuses: [] as KitchenStatus[] };
    const hidden = orders.filter(
      (o) =>
        orderShowsOnStation(o, station, unhidden, routeCtx) &&
        view.hiddenStatuses.includes(stationStatus(o, station, zoneOf)),
    ).length;

    return {
      visible,
      overdue,
      hidden,
      unrouted: orders.filter((o) => isUnrouted(o, stations, view, routeCtx)).length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, orders, station, view, now, zoneOf, stations, tables]);

  /* -------------------------------- Bumping -------------------------------- */

  const [lastBump, setLastBump] = useState<{
    orderNumber: number;
    createdAt: number;
    zones: KdsZone[];
    from: KitchenStatus;
    at: number;
  } | null>(null);
  const undoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * Move this station's slice of a ticket on — every zone it owns on that ticket,
   * at once — and let the store re-derive the ticket's overall stage from all
   * portions. The till keeps seeing a single `kitchenStatus`.
   */
  const bump = (order: PosOrder, to?: KitchenStatus) => {
    if (!station) return;
    const zones = stationZones(station, order, zoneOf);
    const from = stationStatus(order, station, zoneOf);
    const next = to ?? nextStage(from);
    if (!zones.length || !next) return;

    const merged = { ...order.kitchenPortions };
    for (const z of zones) merged[z] = next;
    advanceKitchenPortion({
      orderNumber: order.orderNumber,
      createdAt: order.createdAt,
      zones,
      to: next,
      overall: overallStatus({ ...order, kitchenPortions: merged }, zoneOf),
    });

    setLastBump({
      orderNumber: order.orderNumber,
      createdAt: order.createdAt,
      zones,
      from,
      at: Date.now(),
    });
    if (undoTimer.current) clearTimeout(undoTimer.current);
    undoTimer.current = setTimeout(() => setLastBump(null), UNDO_WINDOW_MS);
  };

  const undoBump = () => {
    if (!lastBump) return;
    const order = orders.find(
      (o) => o.orderNumber === lastBump.orderNumber && o.createdAt === lastBump.createdAt,
    );
    if (order) {
      const merged = { ...order.kitchenPortions };
      for (const z of lastBump.zones) merged[z] = lastBump.from;
      advanceKitchenPortion({
        orderNumber: order.orderNumber,
        createdAt: order.createdAt,
        zones: lastBump.zones,
        to: lastBump.from,
        overall: overallStatus({ ...order, kitchenPortions: merged }, zoneOf),
      });
    }
    setLastBump(null);
  };

  const undoLeft = lastBump
    ? Math.max(0, Math.ceil((UNDO_WINDOW_MS - (now - lastBump.at)) / 1000))
    : 0;

  if (!station) return null;

  const lanes = groups.filter((g) => g.clusters.some((c) => c.orders.length > 0));
  const filtering = view.hiddenStatuses.length > 0;

  return (
    <div className="flex h-full flex-col bg-gray-50 text-gray-900">
      {/* One toolbar: station switch, counters, view controls, settings entry. */}
      <header className="flex flex-wrap items-center gap-3 border-b border-gray-200 bg-white px-4 py-3">
        <div className="flex items-center gap-1 rounded-lg bg-gray-100 p-1" role="tablist">
          {stations.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={s.id === stationId}
              onClick={() => {
                setPickedStationId(s.id);
                const url = new URL(window.location.href);
                url.searchParams.set('station', s.id);
                window.history.replaceState({}, '', url);
              }}
              className={`min-h-[40px] rounded-md px-3 text-[15px] font-bold transition-colors ${
                s.id === stationId
                  ? 'bg-white text-gray-900 shadow-sm'
                  : 'text-gray-500 hover:text-gray-900'
              }`}
            >
              {s.name}
              {s.system && (
                <span className="ml-1.5 text-[11px] font-semibold text-gray-400">all</span>
              )}
            </button>
          ))}
        </div>

        <div className="flex items-center divide-x divide-gray-200 rounded-lg border border-gray-200 bg-white">
          <Counter label="On the line" value={counts.visible} />
          <Counter
            label="Overdue"
            value={counts.overdue}
            tone={counts.overdue ? 'danger' : 'plain'}
          />
          <Counter label="Hidden" value={counts.hidden} tone={counts.hidden ? 'warn' : 'plain'} />
        </div>

        {counts.unrouted > 0 && (
          <span className="flex items-center gap-1.5 rounded-lg bg-amber-50 px-3 py-2 text-[14px] font-bold text-amber-800">
            <TriangleAlert className="h-4 w-4" />
            {counts.unrouted} no station owns
          </span>
        )}

        <div className="ml-auto flex items-center gap-2">
          {lastBump && (
            <button
              type="button"
              onClick={undoBump}
              className="flex min-h-[44px] items-center gap-2 rounded-lg bg-gray-900 px-3 text-[15px] font-bold text-white hover:bg-gray-800"
            >
              <Undo2 className="h-4 w-4" />
              Undo {orderLabel(lastBump.orderNumber)}
              <span className="tabular-nums text-white/60">{undoLeft}s</span>
            </button>
          )}
          <span className="flex items-center gap-1.5 rounded-lg border border-gray-200 px-3 py-2 text-[15px] font-bold tabular-nums text-gray-600">
            <Clock className="h-4 w-4 text-gray-400" />
            {new Date(now).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          </span>

          {/* Two-step entry, so nobody leaves the service view by accident mid-rush. */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setEntryOpen((v) => !v)}
              aria-expanded={entryOpen}
              className="flex min-h-[44px] items-center gap-2 rounded-lg border border-gray-300 bg-white px-3 text-[15px] font-bold text-gray-800 hover:bg-gray-50"
            >
              <Settings2 className="h-4 w-4" />
              Settings
              <ChevronDown className="h-4 w-4 text-gray-400" />
            </button>
            {entryOpen && (
              <div className="absolute right-0 top-[calc(100%+6px)] z-30 w-64 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl">
                <EntryItem
                  icon={Layers}
                  label="Stations & floors"
                  hint="Screens and the areas they serve"
                  onGo={() => {
                    setDrawerTab('stations');
                    setEntryOpen(false);
                  }}
                />
                <EntryItem
                  icon={SplitSquareHorizontal}
                  label="Menu zoning"
                  hint="Which category shows where"
                  onGo={() => {
                    setDrawerTab('zones');
                    setEntryOpen(false);
                  }}
                />
                <EntryItem
                  icon={SlidersHorizontal}
                  label="Filters, group & sort"
                  hint="This screen's view"
                  onGo={() => {
                    setDrawerTab('view');
                    setEntryOpen(false);
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Lanes */}
      <div className="scrollbar-hide flex min-h-0 flex-1 gap-3 overflow-x-auto p-3">
        {(lanes.length ? lanes : groups).map(({ stage, clusters }) => {
          const meta = KITCHEN_STAGE_MAP[stage];
          const total = clusters.reduce((n, c) => n + c.orders.length, 0);
          return (
            <section
              key={stage}
              className="flex h-full w-[340px] shrink-0 flex-col rounded-xl border border-gray-200 bg-gray-100/80"
            >
              <div className="flex items-center gap-2 border-b border-gray-200 px-3 py-2.5">
                <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${meta.accent}`} />
                <h2 className="text-[15px] font-extrabold uppercase tracking-wide text-gray-700">
                  {meta.label}
                </h2>
                <span className="ml-auto rounded-md bg-white px-2 py-0.5 text-[14px] font-bold tabular-nums text-gray-600">
                  {total}
                </span>
              </div>

              <div className="scrollbar-hide min-h-0 flex-1 space-y-2.5 overflow-y-auto p-2.5">
                {total === 0 ? (
                  <p className="rounded-lg border border-dashed border-gray-300 px-3 py-6 text-center text-[14px] text-gray-400">
                    Nothing here
                  </p>
                ) : (
                  clusters.map((cluster) => (
                    <div key={cluster.label || stage}>
                      {cluster.label && (
                        <p className="mb-1.5 mt-1 px-1 text-[13px] font-bold uppercase tracking-wide text-gray-500">
                          {ORDER_TYPE_LABEL[cluster.label as keyof typeof ORDER_TYPE_LABEL] ??
                            cluster.label}
                          <span className="ml-1.5 font-semibold tabular-nums text-gray-400">
                            {cluster.orders.length}
                          </span>
                        </p>
                      )}
                      <div className="space-y-2.5">
                        {cluster.orders.map((order) => (
                          <Ticket
                            key={`${order.orderNumber}-${order.createdAt}`}
                            order={order}
                            station={station}
                            stations={stations}
                            stage={stage}
                            zoneOf={zoneOf}
                            now={now}
                            onBump={() => bump(order)}
                            onRecall={() => {
                              const back = prevStage(stage);
                              if (back) bump(order, back);
                            }}
                          />
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </section>
          );
        })}
      </div>

      {counts.visible === 0 && (
        <p className="border-t border-gray-200 bg-white px-4 py-3 text-center text-[14px] text-gray-500">
          {filtering && counts.hidden > 0
            ? `${counts.hidden} ${counts.hidden === 1 ? 'ticket is' : 'tickets are'} hidden by this screen's filters — they are still live in the kitchen.`
            : station.system
              ? 'The line is clear. Tickets no other station claims land here.'
              : `No tickets for ${station.name}. Orders punched at the cashier appear here automatically.`}
        </p>
      )}

      {drawerTab && (
        <KdsSettingsDrawer
          stationId={stationId}
          station={station}
          tab={drawerTab}
          categories={categories}
          areas={Array.from(new Set(tables.map((t) => t.area)))}
          link={kdsStationLink(stationId)}
          onClose={() => setDrawerTab(null)}
        />
      )}
    </div>
  );
}

/* ------------------------------- Sub-pieces -------------------------------- */

function Counter({
  label,
  value,
  tone = 'plain',
}: {
  label: string;
  value: number;
  tone?: 'plain' | 'danger' | 'warn';
}) {
  return (
    <div className="px-3 py-1.5 text-center">
      <p
        className={`text-[18px] font-extrabold leading-none tabular-nums ${
          tone === 'danger' ? 'text-red-600' : tone === 'warn' ? 'text-amber-600' : 'text-gray-900'
        }`}
      >
        {value}
      </p>
      <p className="mt-0.5 text-[12px] font-semibold uppercase tracking-wide text-gray-400">
        {label}
      </p>
    </div>
  );
}

function EntryItem({
  icon: Icon,
  label,
  hint,
  onGo,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  hint: string;
  onGo: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onGo}
      className="flex w-full items-start gap-3 border-b border-gray-100 px-3 py-3 text-left last:border-0 hover:bg-gray-50"
    >
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
      <span>
        <span className="block text-[15px] font-bold text-gray-900">{label}</span>
        <span className="block text-[13px] text-gray-500">{hint}</span>
      </span>
    </button>
  );
}

/* --------------------------------- Ticket ---------------------------------- */

function Ticket({
  order,
  station,
  stations,
  stage,
  zoneOf,
  now,
  onBump,
  onRecall,
}: {
  order: PosOrder;
  station: KdsStation;
  stations: KdsStation[];
  stage: KitchenStatus;
  zoneOf: (category?: string) => KdsZone;
  now: number;
  onBump: () => void;
  onRecall: () => void;
}) {
  const meta = KITCHEN_STAGE_MAP[stage];
  const urgency = urgencyOf(order, stage, now, orderOvertimeMinutes);
  const next = nextStage(stage);
  const items = stationItems(order, station, zoneOf);

  const allZones = zonesOnOrder(order, zoneOf);
  const mine = stationZones(station, order, zoneOf);
  const shared = allZones.length > mine.length;

  const budget = orderOvertimeMinutes(order.orderType) * 60_000;
  const msLeft = order.createdAt + budget - now;

  const otherStations = shared
    ? stations.filter(
        (s) => !s.system && s.id !== station.id && stationZones(s, order, zoneOf).length > 0,
      )
    : [];

  return (
    <article className="flex h-[330px] flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="flex min-h-0 flex-1">
        {/* Urgency lives on this edge and the timer only — never the whole card. */}
        <div className={`w-1.5 shrink-0 ${URGENCY_EDGE[urgency]}`} />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-start justify-between gap-2 px-3 pt-2.5">
            <div className="min-w-0">
              <p className="truncate text-[26px] font-extrabold leading-none tabular-nums text-gray-900">
                {orderLabel(order.orderNumber)}
              </p>
              <p className="mt-1 text-[15px] font-semibold tabular-nums text-gray-500">
                Token #{order.tokenNumber}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p
                className={`text-[19px] font-extrabold leading-none tabular-nums ${URGENCY_TEXT[urgency]}`}
              >
                {msLeft < 0 ? `+${Math.floor(-msLeft / 60_000)}` : `${Math.floor(msLeft / 60_000)}`}
                <span className="ml-0.5 text-[13px] font-bold">
                  {msLeft < 0 ? 'late' : 'left'}
                </span>
              </p>
              <p className="mt-1 text-[14px] font-semibold tabular-nums text-gray-400">
                {elapsedLabel(order.createdAt)}
              </p>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5 px-3">
            <StatusBadge label={ORDER_TYPE_LABEL[order.orderType]} tone="neutral" />
            {order.tableNumber && (
              <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-[14px] font-bold text-gray-700">
                {order.tableNumber}
              </span>
            )}
            {shared && (
              <span className="flex items-center gap-1 rounded-full bg-gray-900 px-2.5 py-0.5 text-[13px] font-bold text-white">
                <ArrowLeftRight className="h-3 w-3" />
                {mine.length}/{allZones.length} zones
              </span>
            )}
          </div>

          <ul className="scrollbar-hide mt-2 min-h-0 flex-1 space-y-1.5 overflow-y-auto border-t border-gray-100 px-3 py-2">
            {items.map((item) => (
              <li key={item.id} className="flex items-start gap-2">
                <span className="mt-0.5 inline-flex h-6 min-w-6 shrink-0 items-center justify-center rounded-md bg-gray-900 px-1.5 text-[14px] font-bold tabular-nums text-white">
                  {item.quantity}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[16px] font-bold leading-tight text-gray-900">{item.name}</p>
                  {item.notes && (
                    <p className="text-[15px] font-bold leading-tight text-amber-700">
                      {item.notes}
                    </p>
                  )}
                  {item.dealItems && item.dealItems.length > 0 && (
                    <p className="text-[14px] leading-tight text-gray-500">
                      {item.dealItems.join(', ')}
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>

          {otherStations.length > 0 && (
            <p className="px-3 pb-1.5 text-[13px] font-semibold text-gray-400">
              also cooking: {otherStations.map((s) => s.name).join(', ')}
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 border-t border-gray-200 bg-gray-50 p-2.5">
        {stage !== 'new' && (
          <button
            type="button"
            onClick={onRecall}
            title="Recall one step"
            aria-label={`Recall ${orderLabel(order.orderNumber)} to the previous stage`}
            className="flex h-[56px] w-[56px] shrink-0 items-center justify-center rounded-lg border border-gray-300 bg-white text-gray-500 hover:bg-gray-100"
          >
            <Undo2 className="h-5 w-5" />
          </button>
        )}
        {next ? (
          <button
            type="button"
            onClick={onBump}
            className="flex h-[56px] flex-1 items-center justify-center gap-2 rounded-lg bg-gray-900 px-3 text-[17px] font-extrabold text-white hover:bg-gray-800"
          >
            {KITCHEN_STAGE_MAP[next].action ?? 'Bump'}
          </button>
        ) : (
          <p className="flex-1 text-center text-[15px] font-bold text-gray-400">
            {meta.label} — done here
          </p>
        )}
      </div>
    </article>
  );
}
