/**
 * KDS settings drawer preferences.
 *
 * One localStorage blob rather than a key per control, so a station's layout survives
 * a reload and a default added later still reads cleanly off an older blob.
 *
 * Deliberately import-free so `node --experimental-strip-types` can run it headless
 * (see __tests__/kds-settings.check.mjs). That means `KdsOrderType` restates the
 * pos-store order types by hand — a new order type must be added here too.
 */

// Not `pos:kds-settings` — that string is the CustomEvent the banner dispatches to OPEN this
// drawer, and sharing it between an event name and a storage key invites the wrong edit.
export const KDS_SETTINGS_KEY = 'pos:kds-prefs';

/**
 * The three order types the till actually produces. There is no 'all' member: the
 * board shows everything when `typeFilters` is empty, so "All" is a state of the
 * list rather than a value inside it.
 */
export type KdsOrderType = 'dine-in' | 'takeaway' | 'delivery';

/** The whole domain, so the drawer's tick list and the parser agree on one list. */
export const KDS_ORDER_TYPES: readonly KdsOrderType[] = ['dine-in', 'takeaway', 'delivery'];

/** An empty selection is All: the board shows every order type. */
export function typeInScope(
  orderType: string,
  filters: readonly KdsOrderType[],
): boolean {
  return filters.length === 0 || filters.includes(orderType as KdsOrderType);
}

/**
 * Fields a ticket really carries. `kitchenStatusChangedAt` is stamped on every stage
 * move and falls back to `createdAt` when absent — a ticket that never moved has been
 * in its stage since it was created, so that is not a guess. `expectedReadyAt` is
 * `createdAt` plus the per-type fulfilment SLA, which the caller supplies because this
 * module stays import-free.
 */
export type KdsSortKey =
  | 'createdAt'
  | 'total'
  | 'tokenNumber'
  | 'itemCount'
  | 'kitchenStatusChangedAt'
  | 'expectedReadyAt';

export const KDS_SORT_LABELS: Record<KdsSortKey, string> = {
  createdAt: 'Order created',
  total: 'Order value',
  tokenNumber: 'Token number',
  itemCount: 'Item count',
  kitchenStatusChangedAt: 'Order status changed at',
  expectedReadyAt: 'Expected ready (SLA)',
};

/** How a lane's cards cluster under a sub-heading. `none` is a flat list. */
export type KdsGroupKey = 'none' | 'order-type' | 'payment-status';

export const KDS_GROUP_LABELS: Record<KdsGroupKey, string> = {
  none: 'Disable',
  'order-type': 'Order type',
  'payment-status': 'Order status',
};

/** Minutes a ticket may sit before its timer reads late. `0` switches the rule off. */
export const LATE_OFF = 0;
export const LATE_CHOICES = [0, 10, 15, 20, 30, 45] as const;

/**
 * A kitchen station's menu: the product categories it cooks and, optionally, the seats
 * it serves. `categories` holds `PosProduct.category` slugs exactly as the catalog and
 * the till write them (lowercase, e.g. 'regular pizza'), plus 'deals' for bundle lines.
 * `tables` holds `PosTable.name` and `areas` holds `PosTable.area`, because
 * `order.tableNumber` stores the table name.
 */
export interface KdsMenu {
  id: string;
  name: string;
  categories: string[];
  tables: string[];
  areas: string[];
}

export interface KdsSettings {
  separateScrolling: boolean;
  cardExpandMode: boolean;
  hideThumbnails: boolean;
  displayCompletedSeparately: boolean;
  displayCustomerDetails: boolean;
  /** Order types to show. Empty means every type. */
  typeFilters: KdsOrderType[];
  sortBy: KdsSortKey;
  sortDirection: 'asc' | 'desc';
  /** Sub-heading each lane's cards cluster under. */
  groupBy: KdsGroupKey;
  /**
   * 'full' cooks every category on one board. 'partial' gives each menu in `menus`
   * its own screen, so the mode alone decides the board layout.
   */
  menuType: 'full' | 'partial';
  menus: KdsMenu[];
  lateMinutes: number;
}

// Mirrors how the board rendered before any of these controls worked, so the defaults
// are not a second behaviour: createdAt/asc is the original oldest-first order, and the
// late rule starts off because seeded tickets are hours old.
export const KDS_SETTINGS_DEFAULT: KdsSettings = {
  separateScrolling: true,
  cardExpandMode: false,
  hideThumbnails: false,
  displayCompletedSeparately: true,
  displayCustomerDetails: false,
  typeFilters: [],
  sortBy: 'createdAt',
  sortDirection: 'asc',
  groupBy: 'none',
  menuType: 'full',
  menus: [],
  lateMinutes: LATE_OFF,
};

/** A menu written before `tables`/`areas` existed must still be usable. */
function normaliseMenu(raw: unknown): KdsMenu {
  const src = (raw ?? {}) as Partial<KdsMenu>;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return {
    id: typeof src.id === 'string' && src.id !== '' ? src.id : `m${Math.random().toString(36).slice(2)}`,
    name: typeof src.name === 'string' ? src.name : 'Menu',
    categories: list(src.categories),
    tables: list(src.tables),
    areas: list(src.areas),
  };
}

export function parseKdsSettings(raw: string | null): KdsSettings {
  if (!raw) return KDS_SETTINGS_DEFAULT;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    // Arrays are objects too — spreading one would graft indices onto the settings.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return KDS_SETTINGS_DEFAULT;
    const next: KdsSettings = { ...KDS_SETTINGS_DEFAULT };
    // Copy only declared keys, so a setting that has been removed cannot linger in an
    // older blob and get re-persisted forever.
    const writable = next as unknown as Record<string, unknown>;
    for (const key of Object.keys(KDS_SETTINGS_DEFAULT)) {
      if (key in parsed) writable[key] = parsed[key];
    }
    next.menus = Array.isArray(next.menus) ? next.menus.map(normaliseMenu) : [];
    // Only the three real types pass, so a hand-edited blob cannot hide the whole
    // board — and the retired 'all' value drops out instead of matching nothing.
    next.typeFilters = Array.isArray(next.typeFilters)
      ? next.typeFilters.filter((x): x is KdsOrderType =>
          (KDS_ORDER_TYPES as readonly string[]).includes(x as string),
        )
      : [];
    if (typeof next.lateMinutes !== 'number' || !Number.isFinite(next.lateMinutes) || next.lateMinutes < 0) {
      next.lateMinutes = LATE_OFF;
    }
    return next;
  } catch {
    return KDS_SETTINGS_DEFAULT;
  }
}

/**
 * Read the kitchen's settings fresh off storage. Every writer goes through this first:
 * `kitchen-screen.tsx` used to hold the whole object in React state and write it back on
 * any change, so a station added in the admin Settings tab while a board was open would
 * be erased by the board's next click without warning.
 */
export function getKdsSettings(): KdsSettings {
  if (typeof window === 'undefined') return KDS_SETTINGS_DEFAULT;
  return parseKdsSettings(window.localStorage.getItem(KDS_SETTINGS_KEY));
}

/**
 * Fired after a write. The `storage` event does not reach the tab that wrote, so a
 * second component in the same browser — the Settings band, say — needs this to know
 * the stations moved.
 */
export const KDS_SETTINGS_EVENT = 'pos:kds-prefs-changed';

/** Merge a patch over the stored settings and tell every other reader. */
export function updateKdsSettings(patch: Partial<KdsSettings>): KdsSettings {
  const next = { ...getKdsSettings(), ...patch };
  try {
    window.localStorage.setItem(KDS_SETTINGS_KEY, JSON.stringify(next));
  } catch {
    /* quota or private mode — this tab keeps its own copy */
  }
  window.dispatchEvent(new CustomEvent(KDS_SETTINGS_EVENT));
  return next;
}

/**
 * Which station THIS screen is pinned to. Deliberately a separate key from the
 * settings blob: the blob holds the kitchen's shared layout, while a pin belongs to
 * the machine standing at the pass. `null` means every station, so an unpinned board
 * renders exactly as it did before this existed.
 */
export const KDS_STATION_KEY = 'pos:kds-station';

/** The leftover pane kitchen-screen.tsx builds for lines no menu claims. */
export const KDS_UNASSIGNED_ID = '__unassigned';

/**
 * The pinned station, or null. A deleted or unrecognised id reads back as null rather
 * than as an empty board, because a kitchen screen that shows nothing is
 * indistinguishable from a kitchen screen with no work.
 */
export function parseStationId(raw: string | null, menus: KdsMenu[]): string | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'string') return null;
    return parsed === KDS_UNASSIGNED_ID || menus.some((m) => m.id === parsed) ? parsed : null;
  } catch {
    return null;
  }
}

interface SortableOrder {
  createdAt: number;
  total: number;
  tokenNumber: number;
  items: unknown[];
  orderType: string;
  kitchenStatusChangedAt?: number;
}

/**
 * When this ticket entered the stage it is in now. A ticket that has never moved has
 * been in its stage since it was created, so the fallback is the truth, not a guess.
 */
export function stageEnteredAt(order: {
  createdAt: number;
  kitchenStatusChangedAt?: number;
}): number {
  return order.kitchenStatusChangedAt ?? order.createdAt;
}

/**
 * A kitchen board is a service window, not a ledger. `pos:orders` is permanent and the
 * over-time watcher auto-serves anything past its SLA, so an unclosed ticket stays on
 * the board indefinitely and keeps re-stamping itself "Completed" — weeks later it
 * reads as a dish that just finished. Only a ticket last moved within this window
 * belongs on the board. Display-only: the record is not deleted, so Order History,
 * Finance and payroll still see it.
 */
export const BOARD_WINDOW_MS = 12 * 60 * 60 * 1000;

/** When a ticket last moved: punched, advanced to a new stage, or completed. */
export function lastTouchedAt(order: {
  createdAt: number;
  kitchenStatusChangedAt?: number;
  completedAt?: number;
}): number {
  return Math.max(order.createdAt, stageEnteredAt(order), order.completedAt ?? 0);
}

/**
 * `slaOf` is consulted only by `expectedReadyAt`. It is passed in rather than imported
 * so this module stays import-free for the headless check, and so the SLA keeps exactly
 * one owner — `pos-store`.
 */
export function kdsOrderComparator(
  sortBy: KdsSortKey,
  direction: 'asc' | 'desc',
  slaOf?: (orderType: string) => number,
): (a: SortableOrder, b: SortableOrder) => number {
  const dir = direction === 'asc' ? 1 : -1;
  const rank = (o: SortableOrder) =>
    sortBy === 'total'
      ? o.total
      : sortBy === 'tokenNumber'
        ? o.tokenNumber
        : sortBy === 'itemCount'
          ? o.items.length
          : sortBy === 'kitchenStatusChangedAt'
            ? stageEnteredAt(o)
            : sortBy === 'expectedReadyAt'
              ? o.createdAt + (slaOf?.(o.orderType) ?? 0)
              : o.createdAt;
  return (a, b) => (rank(a) - rank(b)) * dir;
}

/* -------------------------------------------------------------------------- */
/*                        Menu scoping (partial menus)                        */
/* -------------------------------------------------------------------------- */
//
// An order line's own `category` decides which station cooks it: the till stamps it from
// the catalog when the item is added, seeds carry it, and the held-ticket mirror spreads
// it through. So this is a filter over data that exists, not a lookup the kitchen has to
// keep in sync.
//
// A line with no category belongs to EVERY menu. Hiding a line we cannot attribute would
// let a dish go uncooked in silence, and a station board that shows nothing is
// indistinguishable from a station board with no work.

export interface KdsLine {
  category?: string;
}

interface ScopedTicket {
  lines: KdsLine[];
}

export function lineInScope(line: KdsLine, menu: KdsMenu | null): boolean {
  if (!menu) return true;
  const category = typeof line.category === 'string' ? line.category : '';
  return category === '' || menu.categories.includes(category);
}

/** Line indices this menu must cook, in ticket order. */
export function scopeTicket(ticket: ScopedTicket, menu: KdsMenu | null): number[] {
  const idxs: number[] = [];
  ticket.lines.forEach((line, i) => {
    if (lineInScope(line, menu)) idxs.push(i);
  });
  return idxs;
}

/**
 * Whether a ticket's seat belongs to this menu. Only dine-in tickets have a seat, so
 * takeaway and delivery always pass — hiding pickups from the line is how they go
 * missing. A dine-in ticket with no table number cannot be attributed, so it passes too.
 * `areaOfTable` resolves a table name to its floor section, which an order does not carry.
 */
export function seatInScope(
  order: { orderType: string; tableNumber?: string },
  menu: KdsMenu | null,
  areaOfTable: (table: string) => string,
): boolean {
  if (!menu) return true;
  if (order.orderType !== 'dine-in') return true;
  if (menu.tables.length === 0 && menu.areas.length === 0) return true;
  const table = typeof order.tableNumber === 'string' ? order.tableNumber : '';
  if (table === '') return true;
  if (menu.tables.includes(table)) return true;
  return menu.areas.includes(areaOfTable(table));
}

/** Both halves of a menu's scope: the seat, and at least one line it owns. */
export function ticketShowsOnMenu(
  order: { orderType: string; tableNumber?: string; lines: KdsLine[] },
  menu: KdsMenu | null,
  areaOfTable: (table: string) => string,
): boolean {
  return (
    seatInScope(order, menu, areaOfTable) && scopeTicket({ lines: order.lines }, menu).length > 0
  );
}

export interface UnclaimedReport {
  count: number;
  categories: string[];
}

/**
 * Lines on the board that no partial menu would ever show — the failure mode of
 * partitioning a kitchen. Empty while no menu exists, because then one board
 * shows everything.
 */
export function unclaimedLines(
  tickets: ScopedTicket[],
  menus: KdsMenu[],
): UnclaimedReport {
  if (menus.length === 0) return { count: 0, categories: [] };
  const claimed = new Set<string>(menus.flatMap((m) => m.categories));
  const categories = new Set<string>();
  let count = 0;
  for (const ticket of tickets) {
    for (const line of ticket.lines) {
      const category = typeof line.category === 'string' ? line.category : '';
      if (category === '' || claimed.has(category)) continue;
      count += 1;
      categories.add(category);
    }
  }
  return { count, categories: [...categories].sort() };
}

/** How many of a menu's lines are actually on the board right now. */
export function menuLineCount(tickets: ScopedTicket[], menu: KdsMenu | null): number {
  return tickets.reduce((sum, t) => sum + scopeTicket(t, menu).length, 0);
}

/**
 * The late rule: a ticket that has sat in its CURRENT stage past the threshold. Pass
 * `stageEnteredAt(order)`, not `createdAt` — a ticket just advanced to Ready is not late
 * however old the order itself is.
 */
export function isLate(enteredAt: number, now: number, lateMinutes: number): boolean {
  return lateMinutes > LATE_OFF && now - enteredAt > lateMinutes * 60_000;
}
