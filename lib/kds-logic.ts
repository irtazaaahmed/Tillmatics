/**
 * Kitchen Display functional rules — zones, portions, routing, urgency, ordering.
 *
 * Kept free of React and of any runtime import from the order store (types only,
 * which are erased) so the whole rule set stays runnable from a plain node script
 * (`__tests__/kds-logic.test.mjs`). Anything the rules need from outside — the
 * per-type preparation budget — is passed in.
 */
import type {
  KitchenPortions,
  KitchenStatus,
  KitchenZone,
  PosOrder,
  PosTable,
} from './pos-store';

/* --------------------------------- Zones ---------------------------------- */

/**
 * A ticket's items are split across these. `unzoned` is the bucket for any item
 * whose category has not been assigned to Menu 0 or Menu 1 — it exists so such an
 * item is visible to the catch-all station instead of being invisible everywhere.
 * Owned by the order store, since it is part of the ticket's data.
 */
export type KdsZone = KitchenZone;

export const ZONES: KdsZone[] = ['menu0', 'menu1', 'unzoned'];

export const ZONE_LABEL: Record<KdsZone, string> = {
  menu0: 'Menu 0',
  menu1: 'Menu 1',
  unzoned: 'Unassigned',
};

/* -------------------------------- Stations -------------------------------- */

export interface KdsStation {
  id: string;
  name: string;
  /** Zones this station cooks. Empty = every zone (a catch-all station). */
  zones: KdsZone[];
  /** Floor/area names this station serves. Empty = every floor. */
  floors: string[];
  /** The catch-all Prep Line: cannot be deleted, narrowed or hidden. */
  system?: boolean;
}

/* ------------------------------ View settings ------------------------------ */

export type KdsGroupBy = 'status' | 'orderType';
export type KdsSortKey = 'created' | 'prep' | 'updated';
export type KdsSortDir = 'asc' | 'desc';

export interface KdsView {
  hiddenStatuses: KitchenStatus[];
  groupBy: KdsGroupBy;
  sortKey: KdsSortKey;
  sortDir: KdsSortDir;
}

export const DEFAULT_KDS_VIEW: KdsView = {
  hiddenStatuses: [],
  groupBy: 'status',
  sortKey: 'created',
  sortDir: 'asc',
};

/* -------------------------------- Stages ---------------------------------- */

export const KITCHEN_SEQUENCE: KitchenStatus[] = [
  'new',
  'kitchen',
  'preparing',
  'ready',
  'served',
  'closed',
];

/** Stages a ticket can sit on while the kitchen still owns it. */
export const BOARD_STAGES: KitchenStatus[] = ['new', 'kitchen', 'preparing', 'ready'];

const STAGE_RANK: Record<KitchenStatus, number> = {
  new: 0,
  kitchen: 1,
  preparing: 2,
  ready: 3,
  served: 4,
  closed: 5,
};

/** The stage after `from`, or null once the ticket is closed. */
export function nextStage(from: KitchenStatus): KitchenStatus | null {
  const i = KITCHEN_SEQUENCE.indexOf(from);
  return i >= 0 && i < KITCHEN_SEQUENCE.length - 1 ? KITCHEN_SEQUENCE[i + 1] : null;
}

/** The stage before `from`, so a station can recall its own portion. */
export function prevStage(from: KitchenStatus): KitchenStatus | null {
  const i = KITCHEN_SEQUENCE.indexOf(from);
  return i > 0 ? KITCHEN_SEQUENCE[i - 1] : null;
}

/* ------------------------------- Portions --------------------------------- */

export type { KitchenPortions };

/**
 * How far this station's slice of the ticket has got.
 *
 * Falls back to the ticket's single shared `kitchenStatus` when no per-zone
 * portion has been recorded yet, which keeps every legacy ticket and every
 * till-driven change (Live Orders, the overdue watcher, receipts) working: the
 * split only exists once a zone-bound station actually bumps a portion.
 */
export function portionStatus(order: PosOrder, zone: KdsZone): KitchenStatus {
  return order.kitchenPortions?.[zone] ?? order.kitchenStatus ?? 'new';
}

/**
 * Which zone each item of a ticket belongs to. An item with no category, or one
 * whose category is not assigned, is `unzoned` — never silently dropped.
 */
export function zonesOnOrder(
  order: PosOrder,
  zoneOf: (category: string | undefined) => KdsZone,
): KdsZone[] {
  const found = new Set<KdsZone>();
  for (const item of order.items) found.add(zoneOf(item.category));
  return ZONES.filter((z) => found.has(z));
}

function earliest(ports: KitchenStatus[]): KitchenStatus {
  let out = ports[0] ?? 'new';
  for (const p of ports) if (STAGE_RANK[p] < STAGE_RANK[out]) out = p;
  return out;
}

/**
 * The ticket's overall kitchen stage, as the till and Live Orders see it.
 *
 * Earliest portion wins: a ticket is not Ready while any station is still
 * cooking part of it. This is what keeps the shared `kitchenStatus` honest while
 * each station bumps only its own slice.
 */
export function overallStatus(
  order: PosOrder,
  zoneOf: (category: string | undefined) => KdsZone,
): KitchenStatus {
  return earliest(zonesOnOrder(order, zoneOf).map((z) => portionStatus(order, z)));
}

/** Which of a ticket's zones this station is responsible for. */
export function stationZones(
  station: KdsStation,
  order: PosOrder,
  zoneOf: (category: string | undefined) => KdsZone,
): KdsZone[] {
  const present = zonesOnOrder(order, zoneOf);
  return station.zones.length === 0 ? present : present.filter((z) => station.zones.includes(z));
}

/** The stage this station is at for this ticket, considering only its own zones. */
export function stationStatus(
  order: PosOrder,
  station: KdsStation,
  zoneOf: (category: string | undefined) => KdsZone,
): KitchenStatus {
  return earliest(stationZones(station, order, zoneOf).map((z) => portionStatus(order, z)));
}

/* -------------------------------- Routing ---------------------------------- */

/**
 * Floor/area of a ticket. Takeaway, delivery and collection are not seated, so
 * they resolve to null — and null passes every floor filter on purpose.
 */
export function areaOfOrder(order: PosOrder, tables: PosTable[]): string | null {
  if (order.orderType === 'dine-in') {
    const name = typeof order.tableNumber === 'string' ? order.tableNumber.trim() : '';
    if (!name) return null;
    return tables.find((t) => t.name === name || t.id === name)?.area ?? null;
  }
  return null;
}

/**
 * Does this ticket belong on this station? Floor and zone both apply.
 *
 * A ticket with no floor passes a floor-bound station: filtering takeaway and
 * delivery out by a floor they never had would drop most of a restaurant's
 * orders from the kitchen.
 */
export function orderShowsOnStation(
  order: PosOrder,
  station: KdsStation,
  view: KdsView,
  ctx: {
    tables: PosTable[];
    zoneOf: (category: string | undefined) => KdsZone;
  },
): boolean {
  if (order.status === 'CANCELLED' || order.status === 'REFUNDED') return false;
  const stage = stationStatus(order, station, ctx.zoneOf);
  if (!BOARD_STAGES.includes(stage)) return false;
  if (view.hiddenStatuses.includes(stage)) return false;

  if (station.floors.length > 0) {
    const area = areaOfOrder(order, ctx.tables);
    if (area !== null && !station.floors.includes(area)) return false;
  }
  return stationZones(station, order, ctx.zoneOf).length > 0;
}

/**
 * The items this station must cook. Items outside its zones are suppressed
 * entirely rather than greyed out, so the ticket reads as that station's work.
 */
export function stationItems(
  order: PosOrder,
  station: KdsStation,
  zoneOf: (category: string | undefined) => KdsZone,
): PosOrder['items'] {
  if (station.zones.length === 0) return order.items;
  const mine = new Set(station.zones);
  return order.items.filter((item) => mine.has(zoneOf(item.category)));
}

/**
 * Is this ticket claimed by no real station?
 *
 * The catch-all Prep Line always sees everything, so nothing can be truly lost —
 * but a ticket that only the Prep Line shows is work nobody was assigned. Counting
 * those turns a silent routing hole into a visible number on the board.
 */
export function isUnrouted(
  order: PosOrder,
  stations: KdsStation[],
  view: KdsView,
  ctx: {
    tables: PosTable[];
    zoneOf: (category: string | undefined) => KdsZone;
  },
): boolean {
  return !stations.some(
    (s) => s.system !== true && orderShowsOnStation(order, s, view, ctx),
  );
}

/* -------------------------------- Urgency ---------------------------------- */

export type Urgency = 'ontime' | 'approaching' | 'overdue' | 'critical';

/**
 * Derived, never stored. Frozen once the ticket is Ready, because a finished
 * dish waiting for a runner must not keep reddening the wall.
 */
export function urgencyOf(
  order: PosOrder,
  stage: KitchenStatus,
  now: number,
  prepBudgetMinutes: (orderType: string) => number,
): Urgency {
  if (STAGE_RANK[stage] >= STAGE_RANK.ready) return 'ontime';
  const budget = Math.max(1, prepBudgetMinutes(order.orderType)) * 60_000;
  const ratio = (now - order.createdAt) / budget;
  if (ratio >= 1.5) return 'critical';
  if (ratio >= 1) return 'overdue';
  if (ratio >= 0.75) return 'approaching';
  return 'ontime';
}

export const URGENCY_RANK: Record<Urgency, number> = {
  ontime: 0,
  approaching: 1,
  overdue: 2,
  critical: 3,
};

/* -------------------------------- Ordering --------------------------------- */

/**
 * Order the tickets inside one group.
 *
 * Overdue work is pinned to the top of its own group ahead of everything else —
 * it is the one thing a cook must never have to hunt for — and the chosen key
 * and direction still govern the order within the overdue band and within the
 * on-time band. Ties break on ticket number ascending, which is stable, so cards
 * do not swap under someone who has memorised where they sit.
 */
export function sortTickets(
  orders: PosOrder[],
  view: KdsView,
  ctx: {
    now: number;
    prepBudgetMinutes: (orderType: string) => number;
    stageOf: (order: PosOrder) => KitchenStatus;
  },
): PosOrder[] {
  const dir = view.sortDir === 'desc' ? -1 : 1;
  const key = (o: PosOrder) =>
    view.sortKey === 'updated'
      ? o.kitchenUpdatedAt ?? o.createdAt
      : view.sortKey === 'prep'
        ? ctx.prepBudgetMinutes(o.orderType)
        : o.createdAt;

  const within = (a: PosOrder, b: PosOrder) => {
    const byKey = key(a) - key(b);
    return byKey !== 0 ? byKey * dir : a.orderNumber - b.orderNumber;
  };

  const late = (o: PosOrder) =>
    URGENCY_RANK[urgencyOf(o, ctx.stageOf(o), ctx.now, ctx.prepBudgetMinutes)] >=
    URGENCY_RANK.overdue;

  return orders
    .slice()
    .sort((a, b) => {
      const byUrgency = Number(late(b)) - Number(late(a));
      return byUrgency !== 0 ? byUrgency : within(a, b);
    });
}

/** Split a station's visible tickets into its lanes, then into clusters. */
export function boardGroups(
  orders: PosOrder[],
  station: KdsStation,
  view: KdsView,
  ctx: {
    now: number;
    tables: PosTable[];
    zoneOf: (category: string | undefined) => KdsZone;
    prepBudgetMinutes: (orderType: string) => number;
  },
): { stage: KitchenStatus; clusters: { label: string; orders: PosOrder[] }[] }[] {
  const stageOf = (o: PosOrder) => stationStatus(o, station, ctx.zoneOf);
  const visible = orders.filter((o) => orderShowsOnStation(o, station, view, ctx));

  return BOARD_STAGES.filter((s) => !view.hiddenStatuses.includes(s)).map((stage) => {
    const inLane = visible.filter((o) => stageOf(o) === stage);
    const sorted = sortTickets(inLane, view, {
      now: ctx.now,
      prepBudgetMinutes: ctx.prepBudgetMinutes,
      stageOf,
    });
    if (view.groupBy !== 'orderType') {
      return { stage, clusters: [{ label: '', orders: sorted }] };
    }
    const types = Array.from(new Set(sorted.map((o) => o.orderType)));
    return {
      stage,
      clusters: types.map((t) => ({
        label: t,
        orders: sorted.filter((o) => o.orderType === t),
      })),
    };
  });
}
