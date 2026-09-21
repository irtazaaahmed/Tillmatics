/**
 * Kitchen Display System routing rules.
 *
 * Deliberately free of React and of any runtime import from `pos-store`: this is
 * the one place the "which ticket lands on which screen, in what order" decision
 * is written down, so it has to stay runnable from a plain node script
 * (`__tests__/kds-routing.test.mjs`) as well as from the board. Everything it
 * needs from the order store arrives either as an `import type` (erased at
 * runtime) or as a parameter.
 */
import type { KitchenStatus, PosOrder, PosTable } from './pos-store';

export type KdsGroupBy = 'none' | 'orderType';
export type KdsSortKey = 'created' | 'updated' | 'sla';
export type KdsSortDir = 'asc' | 'desc';

/** Per-screen view settings. Stored under `pos:kds-config`, keyed by screen id. */
export interface KdsConfig {
  /** Stages hidden from this screen. A hidden stage shows no lane at all. */
  hiddenStatuses: KitchenStatus[];
  /** Lanes are always kitchen stages; `orderType` additionally clusters within a lane. */
  groupBy: KdsGroupBy;
  sortKey: KdsSortKey;
  sortDir: KdsSortDir;
  /** `PosCategory.id`s this screen cooks. Empty = the whole menu. */
  categoryIds: string[];
  /** Floor/area names this screen serves. Empty = every area. */
  areas: string[];
}

export const DEFAULT_KDS_CONFIG: KdsConfig = {
  hiddenStatuses: ['served', 'closed'],
  groupBy: 'none',
  sortKey: 'created',
  sortDir: 'asc',
  categoryIds: [],
  areas: [],
};

/** Stages a ticket can sit on while the kitchen still owns it. */
export const BOARD_STAGES: KitchenStatus[] = ['new', 'kitchen', 'preparing', 'ready'];

const ORDER_TYPE_RANK: Record<string, number> = { 'dine-in': 0, takeaway: 1, delivery: 2 };

/**
 * The stage to show on a kitchen board.
 *
 * NOT `effectiveKitchenStatus()` from operations-ui: that one scatters unsettled
 * orders across every stage via `orderNumber % 5` so the admin floor view looks
 * busy. On a kitchen screen that is a lie — a ticket nobody has touched must sit
 * in "New" or the line will be chasing phantom orders.
 */
export function kdsKitchenStatus(order: PosOrder): KitchenStatus {
  return order.kitchenStatus ?? 'new';
}

/**
 * Floor/area of a ticket, resolved through the live table list.
 *
 * `order.tableNumber` holds a table's *display name* ("Table 1"), never its id,
 * so this is a name lookup. It also returns null for takeaway and delivery, which
 * never carry a table at all — that null is what the no-floor rule below keys on.
 */
export function areaOfOrder(order: PosOrder, tables: PosTable[]): string | null {
  if (order.orderType !== 'dine-in') return null;
  const name = typeof order.tableNumber === 'string' ? order.tableNumber.trim() : '';
  if (!name) return null;
  const table = tables.find((t) => t.name === name || t.id === name);
  return table?.area ?? null;
}

/**
 * Category ids → the lowercase slugs order lines actually carry.
 *
 * `PosOrderItem.category` is a slug string (`'regular pizza'`), not a
 * `PosCategory.id`, which is how the whole catalog already joins (`categories.tsx`
 * re-slugs on rename). So a screen stores stable ids and resolves them here.
 */
export function resolveCategorySlugs(
  categoryIds: string[],
  categories: { id: string; name: string }[],
): Set<string> {
  const slugs = new Set<string>();
  for (const id of categoryIds) {
    const found = categories.find((c) => c.id === id);
    if (found) slugs.add(found.name.toLowerCase());
  }
  return slugs;
}

/** Items this screen is responsible for; the whole list when it has no menu filter. */
export function matchedItemIds(order: PosOrder, slugs: Set<string>): Set<string> {
  if (slugs.size === 0) return new Set(order.items.map((i) => i.id));
  return new Set(
    order.items
      .filter((i) => (i.category ?? '').toLowerCase() && slugs.has(i.category!.toLowerCase()))
      .map((i) => i.id),
  );
}

/**
 * The routing rule: does this ticket belong on this screen?
 *
 * Menu: at least one item in an assigned category.
 * Floor: an unassigned screen takes every area, and a ticket with no floor at all
 * (every takeaway and delivery order) also passes. Dropping those on a strict
 * `floor ∈ screen.areas` test would remove most of a restaurant's orders from the
 * kitchen, which is why the no-floor case is matched rather than filtered out.
 */
export function orderShowsOnScreen(
  order: PosOrder,
  config: KdsConfig,
  ctx: { tables: PosTable[]; slugs: Set<string> },
): boolean {
  if (order.status === 'CANCELLED') return false;
  const stage = kdsKitchenStatus(order);
  if (!BOARD_STAGES.includes(stage)) return false;
  if (config.hiddenStatuses.includes(stage)) return false;

  if (config.areas.length > 0) {
    const area = areaOfOrder(order, ctx.tables);
    if (area !== null && !config.areas.includes(area)) return false;
  }
  if (ctx.slugs.size > 0 && matchedItemIds(order, ctx.slugs).size === 0) return false;
  return true;
}

/** Milliseconds until the ticket breaks its SLA; negative once it is overdue. */
export function remainingMs(
  order: PosOrder,
  now: number,
  slaMinutes: (orderType: string) => number,
): number {
  return order.createdAt + slaMinutes(order.orderType) * 60_000 - now;
}

/**
 * Tickets for one lane, filtered to this screen and ordered by the screen's
 * grouping + sort settings. `slaMinutes` is injected rather than imported so this
 * module stays free of the order store (see the header).
 */
export function laneOrders(
  orders: PosOrder[],
  stage: KitchenStatus,
  config: KdsConfig,
  ctx: { now: number; tables: PosTable[]; slugs: Set<string>; slaMinutes: (t: string) => number },
): PosOrder[] {
  const dir = config.sortDir === 'desc' ? -1 : 1;
  const key = (o: PosOrder) =>
    config.sortKey === 'updated'
      ? o.kitchenUpdatedAt ?? o.createdAt
      : config.sortKey === 'sla'
        ? remainingMs(o, ctx.now, ctx.slaMinutes)
        : o.createdAt;

  return orders
    .filter((o) => kdsKitchenStatus(o) === stage && orderShowsOnScreen(o, config, ctx))
    .sort((a, b) => {
      if (config.groupBy === 'orderType') {
        const byType = (ORDER_TYPE_RANK[a.orderType] ?? 9) - (ORDER_TYPE_RANK[b.orderType] ?? 9);
        if (byType !== 0) return byType;
      }
      const byKey = key(a) - key(b);
      return byKey !== 0 ? byKey * dir : a.orderNumber - b.orderNumber;
    });
}
