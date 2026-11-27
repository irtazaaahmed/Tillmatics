'use client';

// Shared, real-time POS data store.
//
// This is the single source of truth for completed orders and notifications so
// the cashier screen and the admin dashboard (Overview / Analytics /
// Notifications) always read and write the exact same data. It is a tiny
// framework-agnostic external store (subscribe / getSnapshot) consumed through
// React's `useSyncExternalStore`, and it persists to localStorage so data
// survives navigation between the POS and the dashboard and even syncs live
// across browser tabs (e.g. a cashier tab and an admin tab).

import { useSyncExternalStore } from 'react';
import { DEFAULT_PRINTERS, type PrinterStation } from '@/lib/print-routing';
import { logActivity } from '@/lib/audit-store';
import type { TillOrderItem } from '@/types/cashier';

/* ---------------------------------- Types --------------------------------- */

export interface PosOrderItem extends TillOrderItem {
  /**
   * Set on a line that arrived on an already-mirrored held ticket — new product
   * or a quantity bump — so the kitchen can see what came in late. Cleared when
   * the kitchen ticks that line.
   */
  isNewItem?: boolean;
}

/**
 * Kitchen lifecycle of an order, independent of its payment status. This is the
 * status the Live Order board (Kanban) columns are keyed on and that kitchen /
 * floor staff advance as a ticket moves from being punched to being served and
 * finally billed. It lives on the shared order record so the Live Order screen
 * and the Cashier screen read/write the exact same object and never drift.
 */
export type KitchenStatus =
  | 'new'
  | 'kitchen'
  | 'preparing'
  | 'ready'
  | 'served'
  | 'closed';

export interface PosOrder {
  id?: string;
  businessDate?: string;
  amountReceived?: number;
  originalCredit?: number;
  customerName?: string;
  customerPhone?: string;
  phone?: string;
  dineInPhone?: string;
  takeawayPhone?: string;
  takeawayAddress?: string;
  deliveryPhone?: string;
  deliveryAddress?: string;
  riderName?: string;
  deliveryFee?: number;
  items: PosOrderItem[];
  total: number;
  subtotal: number;
  discount?: { type: 'percentage' | 'fixed'; value: number; amount: number };
  /** Id of the managed discount *rule* applied at checkout, if any. Links an
   *  order back to the `discounts` list so the admin Usage tab can filter by it. */
  discountId?: string;
  /**
   * GST stamped at checkout, off the discounted item subtotal. Declared rather
   * than left to the index signature below, so a typo cannot silently create a
   * second tax field. Absent on every order written before the owner set a rate,
   * which the tax rollup reads as zero — not as missing data.
   */
  tax?: { name: string; rate: number; amount: number };
  cash: number;
  online: number;
  card: number;
  credit: number;
  /** Portion of `credit` since paid off by a bill settlement. Written by the CRM
   *  FIFO engine (`allocatePaymentToFifo`); absent on a bill never credited. */
  paidCredit?: number;
  change: number;
  /** Human-readable timestamp shown on receipts. */
  timestamp: string;
  /** Numeric epoch ms used for all time-based analytics. */
  createdAt: number;
  orderNumber: number;
  tokenNumber: number;
  orderType: 'dine-in' | 'takeaway' | 'delivery';
  paymentMethod: 'cash' | 'card' | 'online' | 'split';
  status: 'PAID' | 'UNPAID' | 'PARTIAL' | 'CANCELLED' | 'REVERSED' | 'REFUNDED';
  reversalAmount?: number;
  reversalStatus?: 'NONE' | 'PARTIAL' | 'FULL';
  reversedAt?: Date | number;
  reversedBy?: string;
  refundAmount?: number;
  refundStatus?: 'NONE' | 'PARTIAL' | 'FULL';
  refundedAt?: Date | number;
  refundedBy?: string;
  /** Reason captured when a held order is cancelled from the Held Orders screen. */
  cancelReason?: string;
  /**
   * This row mirrors a ticket the till has parked on hold, so the kitchen keeps
   * working it. Written only by `upsertHeldDineInMirror` / removed by
   * `removeHeldDineInMirror`; it is cleared implicitly when the ticket is
   * settled, because the settle overwrites the row without this flag.
   */
  onHold?: boolean;
  /** Epoch ms when the order was cancelled (present only on cancelled records). */
  cancelledAt?: number;
  /**
   * Epoch ms until which a *cancelled* ticket keeps showing on the Live Orders
   * board, struck through, before it drops off. Stamped only by `cancelOrder()`
   * (the cashier's over-time alert), so every other cancellation path — held
   * orders, Overview reversals, seeded records — has no linger and disappears
   * from the board immediately, exactly as before.
   */
  cancelLingerUntil?: number;
  /**
   * Kitchen lifecycle stage. Optional so orders written by the cashier before
   * this field existed still load; the Live Order board derives a sensible
   * default when it is absent.
   */
  kitchenStatus?: KitchenStatus;
  /**
   * Epoch ms of the last `kitchenStatus` change. Absent on a ticket that has never
   * moved stage, which is not a missing value — it has been in its current stage
   * since it was created, so readers fall back to `createdAt` rather than sorting it
   * as unknown.
   */
  kitchenStatusChangedAt?: number;
  /**
   * Epoch ms when the order was marked fulfilled (Served / Delivered / Picked
   * Up) from the Live Orders board or the cashier's overdue alert. Freezes the
   * 45-minute Live-Orders timer for this ticket and removes it from the
   * over-time watch. Absent while the order is still open on the floor.
   */
  completedAt?: number;
  /** Table number, carried over from the cashier for dine-in tickets. */
  tableNumber?: string;
  /** Waiter / captain assigned to the order, carried over from the cashier. */
  waiterName?: string;
  /**
   * Display name of the staff member who punched the order, stamped by the till
   * from the signed-in session. Live Orders and Order History read this instead
   * of guessing; absent only on orders written before the till recorded it.
   */
  cashier?: string;
  /**
   * Register/cash session (`RegisterShift.id`) this order was settled on,
   * stamped at checkout from the single OPEN shift.
   *
   * Declared explicitly — it used to only typecheck through the index
   * signature below, which meant nothing stopped a typo. With it stamped,
   * `salesForShift()` matches a session's takings exactly instead of guessing
   * from the open/close timestamps, so an order rung up seconds before a
   * handover lands on the right drawer. Optional because orders written before
   * stamping existed (and seeded history) still have to load.
   */
  shiftId?: string;
  // Payment-history and other fields may be appended by the cashier; keep it open.
  [key: string]: unknown;
}

/**
 * Fulfillment SLA for the Live Orders board and the over-time buzzer, per
 * order type (measured from `createdAt`). Past the ticket's SLA it is flagged
 * "Over Time", the buzzer sounds and the cashier is alerted. Single source of
 * truth so the admin board and the cashier over-time watcher use the exact
 * same thresholds and can never disagree.
 *
 * These are only the defaults: the live numbers are the owner's, saved in
 * `pos:business-settings` and edited in Settings ▸ Order buzzer.
 */
export const DEFAULT_ORDER_OVERTIME_MINUTES: Record<
  'dine-in' | 'takeaway' | 'delivery',
  number
> = {
  'dine-in': 20,
  takeaway: 20,
  delivery: 30,
};

/** Over-time SLA in minutes for an order type (falls back to dine-in/takeaway). */
export function orderOvertimeMinutes(orderType: string): number {
  const s = getBusinessSettings();
  const saved = {
    'dine-in': s.overtimeDineInMin,
    takeaway: s.overtimeTakeawayMin,
    delivery: s.overtimeDeliveryMin,
  } as Record<string, number>;
  const key = saved[orderType] !== undefined ? orderType : 'dine-in';
  const minutes = Math.round(saved[key]);
  // A blank or nonsensical entry must not silence the buzzer, so anything
  // outside 1–1440 falls back to the built-in SLA for that type.
  return Number.isFinite(minutes) && minutes >= 1 && minutes <= 1440
    ? minutes
    : DEFAULT_ORDER_OVERTIME_MINUTES[key as keyof typeof DEFAULT_ORDER_OVERTIME_MINUTES];
}

/** Over-time SLA in milliseconds for an order type. */
export function orderOvertimeMs(orderType: string): number {
  return orderOvertimeMinutes(orderType) * 60 * 1000;
}

/** The four buttons in the cashier screen's order-type row. */
export type TillButtonType = 'dine-in' | 'takeaway' | 'delivery' | 'reservation';

/**
 * Whether one of those buttons is switched on in Settings ▸ Order types.
 * Compared against `false` rather than truthiness so a settings blob saved
 * before these fields existed leaves every button visible — hiding a till
 * feature the owner never asked to hide is the worse failure.
 */
export function tillButtonTypeEnabled(type: TillButtonType): boolean {
  const s = getBusinessSettings();
  const on = {
    'dine-in': s.tillDineInEnabled,
    takeaway: s.tillTakeawayEnabled,
    delivery: s.tillDeliveryEnabled,
    reservation: s.tillReservationEnabled,
  }[type];
  return on !== false;
}

/** The three buttons that start a ticket — Reservation only books, it never sells. */
const ORDER_START_TYPES = ['dine-in', 'takeaway', 'delivery'] as const;

/**
 * True when switching this type off would leave the till with no order-type
 * button at all, which is a till that cannot take an order. The last one on
 * refuses rather than going dark, so the switch tells the owner why.
 */
export function isLastVisibleOrderType(
  type: 'dine-in' | 'takeaway' | 'delivery',
): boolean {
  const visible = ORDER_START_TYPES.filter((t) => tillButtonTypeEnabled(t));
  return visible.length === 1 && visible[0] === type;
}

/** The first order type still switched on, for re-homing a stranded ticket. */
export function firstVisibleOrderType(): 'dine-in' | 'takeaway' | 'delivery' | null {
  return ORDER_START_TYPES.find((t) => tillButtonTypeEnabled(t)) ?? null;
}


/**
 * How long a ticket cancelled from the cashier's over-time alert lingers on the
 * Live Orders board (struck through) before it drops off. The cashier's own
 * buzzer drawer removes the alert immediately — this grace window exists only so
 * the floor/admin board shows *why* the ticket vanished instead of it silently
 * disappearing mid-shift.
 */
export const CANCELLED_LINGER_MS = 10 * 1000;

/**
 * Completion verb per order type, per spec:
 *   Delivery → "Delivered", Dine-In → "Served", Takeaway → "Picked Up".
 * Shared so the Live Orders action button and the cashier alert never drift.
 */
export function completionLabelFor(orderType: PosOrder['orderType']): string {
  return orderType === 'delivery'
    ? 'Delivered'
    : orderType === 'dine-in'
      ? 'Served'
      : 'Picked Up';
}

/**
 * The moment a ticket last moved: punched, given a KDS stage, or marked complete.
 *
 * Live Orders sorts on this rather than on `createdAt` alone, so the ticket somebody
 * has just acted on sits on top. A ticket that has merely been waiting is the OLDEST
 * action, not the newest, which is why sorting on `createdAt` buries the thing a
 * cashier or the kitchen last touched.
 */
export function lastActionAt(o: {
  createdAt: number;
  kitchenStatusChangedAt?: number;
  completedAt?: number;
}): number {
  return Math.max(o.createdAt, o.kitchenStatusChangedAt ?? 0, o.completedAt ?? 0);
}

/** The order-type artwork under `public/icons/` — one map for every screen that shows it. */
export function orderTypeIconSrc(orderType: PosOrder['orderType']): string {
  return orderType === 'delivery'
    ? '/icons/delivery.png'
    : orderType === 'takeaway'
      ? '/icons/takeaway.png'
      : '/icons/dine-in.png';
}

export interface PosNotificationMeta {
  orderTypeLabel: string;
  orderNoLabel: string;
  orderNumber: number;
  itemCount: number;
  methodLabel: string;
  total: number;
  pending: number;
  status: 'PAID' | 'UNPAID' | 'PARTIAL';
  tableLabel?: string;
}

export interface PosNotification {
  id: string;
  type: string;
  title: string;
  message: string;
  timestamp: number;
  read: boolean;
  meta?: PosNotificationMeta;
  invoiceLabel?: string;
  /**
   * Present only on "order exceeded the 45-minute limit" alerts. Carries the
   * shared-store key of the overdue order plus its type so the cashier can
   * render the right action button (Served / Delivered / Picked Up) and
   * resolve the exact order in place.
   */
  overdue?: {
    orderNumber: number;
    createdAt: number;
    orderType: 'dine-in' | 'takeaway' | 'delivery';
    tokenNumber?: number;
    tableNumber?: string;
  };
}

/**
 * A parked / held order. Held orders are created on the cashier when a ticket
 * is put on hold before payment, so they are unsettled by definition. Keeping
 * them in the shared store lets the admin "Held Orders" operations page mirror
 * exactly what the cashier is holding, in real time.
 */
export interface PosHeldOrder {
  id: string;
  invoiceLabel: string;
  /** Display label: 'Dine-in' | 'Takeaway' | 'Delivery'. */
  type: string;
  orderType: 'dine-in' | 'takeaway' | 'delivery';
  orderItems: PosOrderItem[];
  total: number;
  subtotal: number;
  discountAmount: number;
  /** Human-readable clock time the order was held. */
  time: string;
  /** Numeric epoch ms used to compute how long an order has been held. */
  createdAt: number;
  customerName?: string;
  tableNumber?: string;
  waiterName?: string;
  riderName?: string;
  /**
   * Token assigned to this ticket, carried through hold so that recalling and
   * later paying it reuses the SAME token instead of minting a new one. Also
   * lets `nextOrderIdentity` count held tokens when deciding the next one.
   */
  tokenNumber?: number;
  /** Trading day the ticket belongs to, kept so its token stays day-scoped. */
  businessDate?: string;
  /** Epoch ms when the ticket was parked on hold. */
  heldAt?: number;
  /** Staff member who pressed Hold, shown on the Held Orders screen. */
  heldBy?: string;
  // The cashier spreads its full unified order in, so keep this open.
  [key: string]: unknown;
}

/**
 * A counter / till register. This is the single source of truth for
 * "Counter 1 / Counter 2 / …" across the whole app. Counters are created and
 * edited ONLY from the Terminals → Counters admin screen; Held Orders, Live
 * Orders and the cashier login all *reference* this same list by
 * `id` and look up the display `name`, so a rename here flows everywhere and no
 * screen ever invents or duplicates counter data on its own.
 */
export type CounterStatus = 'Online' | 'Offline' | 'In Use' | 'Idle';

export interface PosCounter {
  id: string;
  /** Display name shown everywhere, e.g. "Counter 1". */
  name: string;
  /** Linked physical device / terminal id or printer pairing. */
  deviceId?: string;
  /** Optional default location note, e.g. "Front Desk". */
  locationNote?: string;
  /**
   * Live connectivity + usage signal. `Online/Offline` reflects the device
   * heartbeat; `In Use/Idle` reflects whether a cashier session is bound.
   */
  status: CounterStatus;
  /** Soft-disable flag. Deactivated counters keep history but drop out of
   *  active dropdowns (Held Orders filter, cashier login, reassign targets). */
  isActive: boolean;
  /** Cashier currently logged into this counter; auto-set on login, cleared
   *  on logout. `null` when nobody is signed in. This is the spec's
   *  `currentCashierId` — the Cashier app owns it, this admin screen reads it. */
  assignedCashier?: string | null;
  /** Epoch ms of the last heartbeat / activity on this counter (the spec's
   *  `lastSeen`). The Cashier app pings this on an interval; live connectivity
   *  is derived from how recent it is (see `deriveTerminalStatus`). */
  lastActiveAt: number;
  /** Receipt printer paired to this terminal, e.g. "Epson TM-T88". */
  printer?: string;
  /** Default order type new orders start on for this terminal. */
  defaultOrderType?: 'dine-in' | 'takeaway';
}

/** Heartbeat freshness window: a terminal seen within this is "Online". */
export const HEARTBEAT_ONLINE_MS = 60_000;

/**
 * Single source of truth for a terminal's live status, derived (not stored) so
 * it can never drift from the underlying signals:
 *   • In Use  — a cashier session is currently bound (`assignedCashier` set)
 *   • Online  — last heartbeat was < 60s ago
 *   • Offline — otherwise
 * Both the Terminals screen and any other reader call this so the dot means the
 * same thing everywhere.
 */
export function deriveTerminalStatus(
  counter: Pick<PosCounter, 'assignedCashier' | 'lastActiveAt'>,
  now: number = Date.now(),
): 'Online' | 'Offline' | 'In Use' {
  if (counter.assignedCashier) return 'In Use';
  if (now - counter.lastActiveAt < HEARTBEAT_ONLINE_MS) return 'Online';
  return 'Offline';
}

/* ---------------------------------- Refunds -------------------------------- */

/** Reason a refund was requested (drives the reason dropdown + labels). */
export type RefundReason = 'wrong-item' | 'complaint' | 'damaged' | 'other';

/** How the money is returned to the customer. */
export type RefundMethod = 'original' | 'cash' | 'store-credit';

/**
 * Refund lifecycle: a request starts `pending`, a manager `approved` (or
 * `rejected`) it, and once the money-return actually runs it is `completed`.
 * This mirrors the spec's pending -> approved -> completed (or rejected) flow.
 */
export type RefundStatus = 'pending' | 'approved' | 'rejected' | 'completed';

/** A single line selected for a partial refund. */
export interface RefundLine {
  id: string;
  name: string;
  price: number;
  quantity: number;
  total: number;
}

/**
 * A refund record. Linked to the original order by `orderKey` (the same
 * `orderNumber-createdAt` key Order History uses), so a completed refund shows
 * up against its order across the app.
 */
export interface PosRefund {
  id: string;
  /** Human-readable REF-#### label. */
  refundNumber: number;
  /** `${orderNumber}-${createdAt}` of the original order. */
  orderKey: string;
  orderNumber: number;
  originalTotal: number;
  amount: number;
  isPartial: boolean;
  lines?: RefundLine[];
  reason: RefundReason;
  notes?: string;
  method: RefundMethod;
  status: RefundStatus;
  requestedBy: string;
  approvedBy?: string;
  createdAt: number;
  decidedAt?: number;
  completedAt?: number;
}

/* -------------------------------- Discounts ------------------------------- */

/** Discount rule type. `bogo` = buy-one-get-one. */
export type DiscountType = 'percentage' | 'fixed' | 'bogo';

/** What a discount rule applies to. */
export type DiscountScope = 'all' | 'category' | 'item';

/**
 * A managed discount *rule*. This is the single source of truth for the
 * "Discounts" admin screen AND the cashier's checkout discount picker — both
 * read this same list live, so a rule created / toggled in admin appears or
 * disappears in the cashier's picker with no redeploy.
 *
 * Rules are never hard-deleted once they have been used: deleting a used rule
 * soft-deletes it (`active=false, archived=true`) so historical orders that
 * reference it by `id` stay intact.
 */
export interface PosDiscount {
  id: string;
  name: string;
  type: DiscountType;
  /** Percent for `percentage`, currency amount for `fixed`, ignored for `bogo`. */
  value: number;
  scope: DiscountScope;
  /** Category name or item name the rule is limited to (when scope != 'all'). */
  scopeRef?: string;
  /** Minimum order subtotal required for the rule to apply. */
  minOrderAmount?: number;
  /** Inclusive validity window as ISO `yyyy-mm-dd` strings; omit for always-on. */
  startDate?: string;
  endDate?: string;
  /** Gate application behind a manager PIN at the till. */
  requiresManagerApproval: boolean;
  /** Hard cap on how many times the rule may be applied; null/undefined = unlimited. */
  maxUses?: number;
  /** How many times the rule has actually been applied at checkout. */
  usedCount: number;
  active: boolean;
  /** Soft-delete flag; archived rules drop out of every active list but persist. */
  archived: boolean;
  createdAt: number;
}

/* ------------------------------- Categories ------------------------------- */

/** Which sales channels a category (and its products) is offered on. */
export type CategoryChannel = 'pos' | 'online' | 'both';

/**
 * A menu category — the `categories` table from the spec. Optionally
 * self-referencing via `parentId` for sub-categories. This is the single source
 * of truth for the admin Categories screen AND the cashier's product-browsing
 * tabs: the till renders `getActivePosCategories()` (active, on the POS channel,
 * ordered by `sortOrder`), so anything created, renamed, reordered or
 * deactivated here reflects at the terminal live, with no redeploy.
 *
 * Categories are never orphaned: deleting one that still has assigned products
 * requires reassigning them to another category first, or is performed as a
 * soft-delete (`isActive=false`) instead of a hard delete.
 */
export interface PosCategory {
  id: string;
  name: string;
  /** Parent category id for a sub-category; null/undefined for a top-level one. */
  parentId?: string | null;
  /** Render order used by both the admin list and the cashier tabs (ascending). */
  sortOrder: number;
  /** Soft-disable flag; inactive categories drop out of the cashier tabs. */
  isActive: boolean;
  /** Which channel(s) the category shows on. */
  channel: CategoryChannel;
  /** Number of products currently assigned to the category. */
  productCount: number;
  /** Optional lucide icon key (see CATEGORY_ICONS in the Categories screen). */
  icon?: string;
  /** Optional uploaded image (data URL) shown as the card thumbnail. */
  image?: string;
}

/**
 * A dine-in table on the floor plan — the single source of truth shared by the
 * admin "Tables" screen AND the cashier's dine-in "Choose table" dropdown. The
 * cashier lists every active table from here (by `name`) and marks it occupied
 * when a held order is parked against that `name`, so adding, renaming,
 * re-seating or deactivating a table in admin reflects at the till live, with no
 * redeploy. Occupancy itself is NOT stored on the table — it is derived from the
 * held-orders store — so the two views can never drift out of sync.
 */
export interface PosTable {
  id: string;
  /** Display + match key, e.g. "Table 1". This is what an order's `tableNumber` stores. */
  name: string;
  /** Seat capacity shown on the card and in the cashier option label. */
  seats: number;
  /** Floor section this table belongs to, e.g. "Main Hall". */
  area: string;
  /** Soft-disable flag; inactive tables drop out of the cashier dropdown. */
  isActive: boolean;
  /** Render order for both the admin grid/list and the cashier options (ascending). */
  sortOrder: number;
}

/**
 * THE occupancy rule, in one place: a table is occupied when a parked ticket is
 * held against its `name`, and the ticket to show is the one held last. The admin
 * Tables screen and the Floor Plan both call this instead of each keeping its own
 * loop — occupancy is never stored on the table itself, so the till, the Tables
 * screen and the floor plan read the same held-orders list and cannot disagree.
 */
export function heldOrderByTable(orders: PosHeldOrder[]): Map<string, PosHeldOrder> {
  const map = new Map<string, PosHeldOrder>();
  for (const o of orders) {
    if (o.tableNumber) map.set(o.tableNumber as string, o);
  }
  return map;
}

/**
 * The ordered category list the cashier's product browser renders: active and
 * on the POS channel (i.e. not online-only), sorted by `sortOrder`. Both the
 * till tabs and the admin screen read the same underlying list, so an edit here
 * flows straight to the terminal.
 */
export function getActivePosCategories(list: PosCategory[]): PosCategory[] {
  return list
    .filter((c) => c.isActive && c.channel !== 'online')
    .slice()
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

/* ------------------------------- Shifts ----------------------------------- */

/** The four kinds of shift an operator can open on the single till. */
export type ShiftKind = 'morning' | 'evening' | 'night' | 'custom';

/**
 * A configurable shift window. The three built-ins (morning/evening/night) are
 * editable in Admin; `custom` is entered ad-hoc at Start Shift with its own
 * name and window. Times are minutes-from-midnight so a window can legally
 * cross midnight (`endMin <= startMin`, e.g. Night 22:00 → 06:00).
 */
export interface ShiftDefinition {
  id: string;
  kind: ShiftKind;
  name: string;
  /** Planned start, minutes from local midnight (0–1439). */
  startMin: number;
  /** Planned end, minutes from local midnight. If `<= startMin`, crosses midnight. */
  endMin: number;
}

/**
 * Window of the ad-hoc "Own shift" option in the Open Shift dialog. It is not a
 * managed shift (it never appears in the Admin shift list), but its hours are
 * persisted exactly like the built-in windows so a retune the cashier saves
 * survives closing the dialog and reloading the app.
 */
export interface OwnShiftWindow {
  /** Start, minutes from local midnight (0–1439). */
  startMin: number;
  /** End, minutes from local midnight. If `<= startMin`, crosses midnight. */
  endMin: number;
}

/** Default own-shift hours: a plain 9-to-5 the cashier can retune. */
export const DEFAULT_OWN_SHIFT_WINDOW: OwnShiftWindow = {
  startMin: 9 * 60,
  endMin: 17 * 60,
};

/**
 * Which shift options this register is allowed to open.
 *
 * Nothing is enabled implicitly. Every option in the Open Shift picker starts
 * switched OFF and the operator turns on only the shift(s) this register
 * actually runs, so the dialog never pre-arms a period nobody chose. Stored as
 * an explicit allow-list (rather than "enabled unless set false") precisely so
 * a newly added shift window is also off until someone enables it.
 */
export interface ShiftEnablement {
  /** Ids of managed shift windows the register may open. Empty = none. */
  ids: string[];
  /** Whether the ad-hoc "Own shift" option may be opened. */
  own: boolean;
}

/** Nothing enabled until the operator opts in. */
export const DEFAULT_SHIFT_ENABLEMENT: ShiftEnablement = { ids: [], own: false };

/** Sensible starting windows; Admin can retune these to the venue's real hours. */
export const DEFAULT_SHIFT_DEFINITIONS: ShiftDefinition[] = [
  { id: 'sw-morning', kind: 'morning', name: 'Morning', startMin: 8 * 60, endMin: 16 * 60 },
  { id: 'sw-evening', kind: 'evening', name: 'Evening', startMin: 17 * 60, endMin: 1 * 60 },
  { id: 'sw-night', kind: 'night', name: 'Night', startMin: 22 * 60, endMin: 6 * 60 },
  { id: 'sw-own', kind: 'custom', name: 'Own Shift', startMin: 9 * 60, endMin: 17 * 60 },
];

/**
 * @deprecated Legacy fixed cut-off hour. The business day now rolls over at the
 * owner-configured `dayCutoffMin` (see `BusinessSettings`), not a hardcoded
 * hour. Kept only so old imports don't break; nothing should branch on it.
 */
export const BUSINESS_DAY_START_HOUR = 3;

/**
 * Local `YYYY-MM-DD` trading day for a timestamp.
 *
 * This now delegates to `computeBusinessDate`, so it honours the owner's
 * configurable cut-off (`BusinessSettings.dayCutoffMin`) and timezone instead of
 * a hardcoded hour. Every caller — the cashier's invoice/token stamping AND the
 * analytics day-bucketing — therefore agrees on the exact same day boundary, so
 * a shift that runs past midnight keeps one continuous sequence and stays on the
 * day it opened.
 */
export function businessDateOf(ts: number): string {
  return computeBusinessDate(ts);
}

/** Whether a minute-of-day falls inside a (possibly midnight-crossing) window. */
export function shiftContains(def: ShiftDefinition, minuteOfDay: number): boolean {
  if (def.startMin <= def.endMin) {
    return minuteOfDay >= def.startMin && minuteOfDay < def.endMin;
  }
  // Window wraps past midnight (e.g. 22:00 → 06:00).
  return minuteOfDay >= def.startMin || minuteOfDay < def.endMin;
}

/** The shift definition whose window currently contains `ts`, if any. */
export function detectShift(
  defs: ShiftDefinition[],
  ts: number = Date.now(),
): ShiftDefinition | undefined {
  const d = new Date(ts);
  const minuteOfDay = d.getHours() * 60 + d.getMinutes();
  return defs.find((def) => shiftContains(def, minuteOfDay));
}

/** Internal id of the single till record. Not surfaced anywhere in the UI —
 *  it only tags stored rows so the data shape stays valid. */
export const TILL_ID = 'C-1';

/** @deprecated Back-compat alias for the single-till id. Prefer `TILL_ID`. */
export const DEFAULT_POS_TERMINAL_ID = TILL_ID;

/* --------------------------- Multi-terminal ------------------------------- */

/**
 * A physical point-of-sale terminal / register. Terminals are owner-managed —
 * there is no hardcoded count anywhere, a venue can run 1 or 20 — and
 * deactivating one keeps its history intact while dropping it out of active
 * pickers.
 */
export interface Terminal {
  id: string;
  /** Owner-facing name, e.g. "Front Counter", "Bar", "Drive-Thru". */
  label: string;
  /** Owner can disable a terminal (e.g. seasonal register) without deleting history. */
  active: boolean;
  createdAt: number;
}

/**
 * Venue-wide operating settings. Owner-configurable so the same system can be
 * resold to venues with different hours and timezones — nothing here is
 * hardcoded to one restaurant.
 */
export interface BusinessSettings {
  /**
   * Minutes past local midnight at which the "business day" rolls over. Sales
   * before this belong to the PREVIOUS business date. e.g. 300 = 5:00 AM.
   */
  dayCutoffMin: number;
  /** IANA timezone string, e.g. "America/New_York". */
  timezone: string;
  /**
   * GST percentage applied at checkout to the discounted item subtotal. Default
   * 0 keeps every total exactly as it was before tax existed — the till only
   * starts adding money once the owner sets a rate here.
   */
  taxRatePct: number;
  /** NTN printed on the receipt and the tax report. Free text, no validation. */
  taxNumber: string;
  /** Provincial sales-tax registration number. Free text, no validation. */
  strn: string;
  /** An ISO code from `CURRENCIES`. Prefixes every amount the shared formatter prints. */
  currency: string;
  /**
   * Per-type over-time SLA in minutes — how long an open ticket runs before the
   * Live Orders board flags it "Over Time" and the buzzer sounds. Measured from
   * `createdAt`, and it stops accruing the moment the ticket is completed, so
   * these are deadlines, not durations of work.
   */
  overtimeDineInMin: number;
  overtimeTakeawayMin: number;
  overtimeDeliveryMin: number;
  /**
   * Master switch for the over-time buzzer. Off silences the tone and stops new
   * over-time alerts being raised; it does NOT change the minutes above, and it
   * does not hide the Live Orders board's own Over-Time count — that tile is a
   * display metric, not the alarm.
   */
  buzzerEnabled: boolean;
  /**
   * Which of the till's four order-type buttons the owner actually uses. Off
   * drops that button out of the cashier screen's type row entirely.
   */
  tillDineInEnabled: boolean;
  tillTakeawayEnabled: boolean;
  tillDeliveryEnabled: boolean;
  tillReservationEnabled: boolean;
  /**
   * Kitchen printers attached to this till and which menu categories each one owns.
   * One printer claiming nothing — the default — reproduces the single token job this
   * screen has always printed; the split rules live in `routeTokensToPrinters`.
   */
  printers: PrinterStation[];
}

/**
 * The currencies on offer in Settings ▸ Taxes. `locale` drives digit grouping,
 * because `Rs 1,00,000` and `$100,000` are not the same format — tying the
 * grouping to the currency is what stops a switch producing half-localised
 * numbers. This changes the SYMBOL only: stored amounts are never converted, so
 * historical totals stay the figures they were rung up as.
 */
export interface CurrencyOption {
  code: string;
  symbol: string;
  locale: string;
  label: string;
}

export const CURRENCIES: CurrencyOption[] = [
  { code: 'PKR', symbol: 'Rs', locale: 'en-PK', label: 'PKR — Pakistani rupee' },
  { code: 'INR', symbol: '₹', locale: 'en-IN', label: 'INR — Indian rupee' },
  { code: 'BDT', symbol: '৳', locale: 'en-BD', label: 'BDT — Bangladeshi taka' },
  { code: 'USD', symbol: '$', locale: 'en-US', label: 'USD — US dollar' },
  // Every locale here is an English one on purpose: it keeps ASCII digits and a
  // dot decimal separator, so a European currency cannot print "1.234,50" on a
  // receipt. Only en-IN changes grouping (lakh), which is what rupees expect.
  { code: 'EUR', symbol: '€', locale: 'en-IE', label: 'EUR — euro' },
  { code: 'GBP', symbol: '£', locale: 'en-GB', label: 'GBP — pound sterling' },
  { code: 'AED', symbol: 'AED', locale: 'en-AE', label: 'AED — UAE dirham' },
  { code: 'SAR', symbol: 'SAR', locale: 'en-SA', label: 'SAR — Saudi riyal' },
];

/** The live currency, falling back to PKR if the stored code is unknown. */
export function getCurrency(): CurrencyOption {
  const code = getBusinessSettings().currency;
  return CURRENCIES.find((c) => c.code === code) ?? CURRENCIES[0];
}

/**
 * The one money formatter. Symbol AND digit grouping come from the live
 * currency, so switching to USD cannot leave a half-localised `$1,00,000`.
 * Lives here rather than in the UI module so it is testable without a JSX
 * loader, next to the other display helpers (`formatTableLabel`).
 */
export function formatMoney(n: number, exact = false): string {
  const { symbol, locale } = getCurrency();
  const value = (exact ? n : Math.round(n)).toLocaleString(
    locale,
    exact ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : undefined,
  );
  return `${symbol} ${value}`;
}

/** System timezone, resolved once; falls back to UTC where Intl is unavailable. */
const SYSTEM_TIMEZONE =
  typeof Intl !== 'undefined' && Intl.DateTimeFormat
    ? Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    : 'UTC';

/** Sensible defaults used until an owner saves their own settings: 4 AM cutoff. */
const DEFAULT_BUSINESS_SETTINGS: BusinessSettings = {
  dayCutoffMin: 240,
  timezone: SYSTEM_TIMEZONE,
  taxRatePct: 0,
  taxNumber: '',
  strn: '',
  currency: 'PKR',
  overtimeDineInMin: 20,
  overtimeTakeawayMin: 20,
  overtimeDeliveryMin: 30,
  buzzerEnabled: true,
  tillDineInEnabled: true,
  tillTakeawayEnabled: true,
  tillDeliveryEnabled: true,
  tillReservationEnabled: true,
  printers: DEFAULT_PRINTERS,
};

/**
 * Returns the "YYYY-MM-DD" trading day a timestamp belongs to, honouring the
 * owner's cutoff and timezone. If the local time-of-day at `timestampMs` is
 * BEFORE `dayCutoffMin`, the business date is the PREVIOUS calendar date;
 * otherwise it is the current calendar date.
 *
 * Timezone-aware: the wall-clock date is read in `settings.timezone`, not the
 * host machine's zone, so a venue's day is correct regardless of where the
 * server or browser runs.
 *
 * Unit-test-style examples (timezone "America/New_York", dayCutoffMin = 300 / 5am):
 *   computeBusinessDate(<Mon 2024-06-10 16:30 ET>) -> "2024-06-10"  (after cutoff)
 *   computeBusinessDate(<Tue 2024-06-11 01:00 ET>) -> "2024-06-10"  (before 5am -> prev day)
 *   computeBusinessDate(<Tue 2024-06-11 06:00 ET>) -> "2024-06-11"  (after cutoff)
 *   computeBusinessDate(<Tue 2024-06-11 05:00 ET>) -> "2024-06-11"  (exactly at cutoff = current day)
 */
export function computeBusinessDate(
  timestampMs: number,
  settings: BusinessSettings = getBusinessSettings(),
): string {
  const { dayCutoffMin, timezone } = settings;
  // Wall-clock Y/M/D/H/M in the configured timezone (en-CA -> ISO-ordered, 24h).
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(timestampMs));
  const part = (t: string) => parts.find((p) => p.type === t)?.value ?? '0';
  let year = Number(part('year'));
  let month = Number(part('month'));
  let day = Number(part('day'));
  let hour = Number(part('hour'));
  const minute = Number(part('minute'));
  if (hour === 24) hour = 0; // some runtimes emit "24" at midnight
  const minuteOfDay = hour * 60 + minute;
  if (minuteOfDay < dayCutoffMin) {
    // Belongs to the previous calendar date. Date-only UTC math avoids DST/offset drift.
    const d = new Date(Date.UTC(year, month - 1, day));
    d.setUTCDate(d.getUTCDate() - 1);
    year = d.getUTCFullYear();
    month = d.getUTCMonth() + 1;
    day = d.getUTCDate();
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Pull the numeric part out of an invoice label like `"BP-00042"` → `42`.
 * Returns 0 when there is no parseable number (never `NaN`), so it is safe to
 * feed straight into a `Math.max` without poisoning the result.
 */
export function invoiceNumberOf(label: unknown): number {
  if (typeof label !== 'string') return 0;
  const m = label.match(/(\d+)/);
  const n = m ? Number(m[1]) : 0;
  return Number.isFinite(n) ? n : 0;
}

/**
 * Append the selected table (e.g. `"BP-00051"` → `"BP-00051 • Table 07"`) to
 * an invoice label for DINE-IN orders only. Takeaway/delivery — or a dine-in
 * ticket with no table chosen — are returned unchanged, so notifications keep
 * the same format everywhere else.
 */
export function invoiceLabelWithTable(
  baseLabel: string,
  orderType?: unknown,
  tableNumber?: unknown,
): string {
  const label = formatTableLabel(tableNumber);
  if (orderType === 'dine-in' && label !== '') {
    return `${baseLabel} • ${label}`;
  }
  return baseLabel;
}

/**
 * Normalize a stored table value into a clean display label, e.g. "Table 07".
 * `tableNumber` may be stored as the full display string ("Table 7") or as a
 * bare number ("7") — both collapse to a single, zero-padded "Table NN". Returns
 * an empty string when no table is set. Callers gate on `orderType === 'dine-in'`.
 */
export function formatTableLabel(tableNumber?: unknown): string {
  const raw = tableNumber == null ? '' : String(tableNumber).trim();
  if (raw === '') return '';
  const digits = raw.replace(/\D/g, '');
  return `Table ${digits !== '' ? digits.padStart(2, '0') : raw}`;
}

/**
 * The next invoice (order) number and token to hand out, DERIVED from the
 * persisted records rather than a volatile in-memory counter. This is the single
 * source of truth for numbering and is what makes the sequence continuous and
 * refresh-proof:
 *
 *  - **Invoice number** is venue-wide and monotonic: `max(existing) + 1` across
 *    every live/paid/held/cancelled record (held numbers are read from their
 *    `invoiceLabel`). Because an abandoned cart is REMOVED from the store before
 *    the next number is computed, its number is naturally reclaimed — the
 *    sequence never grows a permanent hole. A committed record (paid/held/
 *    cancelled) keeps its number forever, so numbers are never reused.
 *  - **Token number** resets every business day: `max(token) + 1` among records
 *    whose `businessDate` matches `businessDate`, else `1`. Cancelled tickets
 *    (token 0) and other days are ignored.
 *
 * Deriving both from the same persisted data means a page reload, a second tab,
 * or a re-mount can never reset the sequence to 1 or mint a duplicate.
 */

/** Set ORDER_START_NUMBER to 0 to start from BP-00001, or to any other number to offset */
const ORDER_START_NUMBER = 0;

export function nextOrderIdentity(
  orders: PosOrder[],
  heldOrders: PosHeldOrder[] = [],
  businessDate: string = computeBusinessDate(Date.now()),
): { orderNumber: number; tokenNumber: number; businessDate: string } {
  let maxOrder = ORDER_START_NUMBER;
  let maxToken = 0;
  for (const o of orders) {
    if (typeof o.orderNumber === 'number' && Number.isFinite(o.orderNumber) && o.orderNumber > maxOrder) {
      maxOrder = o.orderNumber;
    }
    if (
      typeof o.businessDate === 'string' &&
      o.businessDate === businessDate &&
      typeof o.tokenNumber === 'number' &&
      Number.isFinite(o.tokenNumber) &&
      o.tokenNumber > maxToken
    ) {
      maxToken = o.tokenNumber;
    }
  }
  for (const h of heldOrders) {
    const n = invoiceNumberOf(h.invoiceLabel);
    if (n > maxOrder) maxOrder = n;
    const hb = typeof h.businessDate === 'string' ? h.businessDate : undefined;
    const ht = typeof h.tokenNumber === 'number' ? h.tokenNumber : 0;
    if (hb === businessDate && Number.isFinite(ht) && ht > maxToken) maxToken = ht;
  }
  return { orderNumber: maxOrder + 1, tokenNumber: maxToken + 1, businessDate };
}

type Updater<T> = T | ((prev: T) => T);

/* --------------------------------- State ---------------------------------- */

const ORDERS_KEY = 'pos:orders';
const NOTIFS_KEY = 'pos:notifications';
const HELD_KEY = 'pos:held-orders';
const COUNTERS_KEY = 'pos:counters';
  const CATEGORIES_KEY = 'pos:categories';
  const TABLES_KEY = 'pos:tables';
const REFUNDS_KEY = 'pos:refunds';
const DISCOUNTS_KEY = 'pos:discounts';
  const SHIFT_DEFS_KEY = 'pos:shift-definitions';
  /** Marker recording which built-in shift seed a device has already been given. */
  const SHIFT_SEED_KEY = 'pos:shift-definitions-seed';
  /** Bump when a new built-in window is added, to backfill it once per device. */
  const SHIFT_SEED_VERSION = 'morning-evening-night';
  /** Window of the ad-hoc "Own shift" option offered when opening a shift. */
  const OWN_SHIFT_KEY = 'pos:own-shift-window';
/** Allow-list of shift options the register may open (all off by default). */
const SHIFT_ENABLED_KEY = 'pos:shift-enablement';
const TERMINALS_KEY = 'pos:terminals';
const BUSINESS_SETTINGS_KEY = 'pos:business-settings';
/** One-shot: this profile has already been cleared of the deleted demo seeder's tickets. */
const LEGACY_SEED_PURGE_KEY = 'pos:orders-purged-legacy-seed-v1';

const DAY_MS = 86_400_000;
const isoDate = (offsetDays = 0) =>
  new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);

/**
 * Seed discount rules used the first time the app runs on a device. After that
 * the managed list in localStorage wins, so admin edits persist. These mirror
 * the kinds of rules a real till carries: an always-on staff discount, a
 * date-bound promo, a category rule and a capped manager-gated rule.
 */
const DEFAULT_DISCOUNTS: PosDiscount[] = [
  { id: 'DISC-1', name: 'Staff Meal 20%', type: 'percentage', value: 20, scope: 'all', requiresManagerApproval: true, usedCount: 12, active: true, archived: false, createdAt: Date.now() - 40 * DAY_MS },
  { id: 'DISC-2', name: 'Rs 100 Off (Rs 1000+)', type: 'fixed', value: 100, scope: 'all', minOrderAmount: 1000, requiresManagerApproval: false, usedCount: 34, active: true, archived: false, createdAt: Date.now() - 30 * DAY_MS },
  { id: 'DISC-3', name: 'Weekend Pizza 15%', type: 'percentage', value: 15, scope: 'category', scopeRef: 'regular pizza', startDate: isoDate(-2), endDate: isoDate(12), requiresManagerApproval: false, maxUses: 200, usedCount: 58, active: true, archived: false, createdAt: Date.now() - 12 * DAY_MS },
  { id: 'DISC-4', name: 'Buy 1 Get 1 Roll', type: 'bogo', value: 0, scope: 'item', scopeRef: 'Spin Roll', requiresManagerApproval: false, maxUses: 50, usedCount: 7, active: true, archived: false, createdAt: Date.now() - 6 * DAY_MS },
  { id: 'DISC-5', name: 'Grand Opening 25%', type: 'percentage', value: 25, scope: 'all', startDate: isoDate(-60), endDate: isoDate(-40), requiresManagerApproval: true, maxUses: 100, usedCount: 100, active: false, archived: true, createdAt: Date.now() - 60 * DAY_MS },
];

/**
 * Whether a discount rule is currently applicable at checkout, per the spec:
 * active, not archived, inside its date window (if any) and under its usage cap
 * (if any). This is the exact predicate the cashier's picker filters on.
 */
export function isDiscountAvailable(d: PosDiscount, now: number = Date.now()): boolean {
  if (!d.active || d.archived) return false;
  const today = new Date(now).toISOString().slice(0, 10);
  if (d.startDate && today < d.startDate) return false;
  if (d.endDate && today > d.endDate) return false;
  if (d.maxUses != null && d.usedCount >= d.maxUses) return false;
  return true;
}

/**
 * Seed counters used the first time the app runs on a device. After that the
 * managed list in localStorage wins, so admin edits (add / rename / deactivate)
 * persist. Names intentionally match the labels other screens shipped with so
 * existing held orders keep resolving after this becomes the source of truth.
 */
// Single-till model: the whole POS runs on ONE till, so there is exactly one
// counter record. It stays in the store purely as internal plumbing that
// shared lookups (cashier attribution) resolve against — there is no
// terminal/counter management surface anywhere in the app.
const DEFAULT_COUNTERS: PosCounter[] = [
  { id: 'C-1', name: 'Main Till', locationNote: 'Front Desk', status: 'In Use', isActive: true, assignedCashier: 'R. Mehta', lastActiveAt: Date.now(), defaultOrderType: 'dine-in' },
];

/**
 * First-run seed: one terminal that mirrors the existing single till (`TILL_ID`).
 * After first run the managed list in localStorage wins, and an owner can add as
 * many terminals as they need — the count is never hardcoded.
 */
const DEFAULT_TERMINALS: Terminal[] = [
  { id: TILL_ID, label: 'Main Till', active: true, createdAt: Date.now() },
];

/**
 * Seed categories used the first time the app runs on a device. Names match the
 * cashier's product `category` values so the till's tabs and its product filter
 * line up exactly; after first run the managed list in localStorage wins, so
 * admin edits (add / rename / reorder / deactivate) persist and flow to the till.
 */
const DEFAULT_CATEGORIES: PosCategory[] = [
  { id: 'CAT-1', name: 'Regular Pizza', parentId: null, sortOrder: 1, isActive: true, channel: 'both', productCount: 5, icon: 'Pizza' },
  { id: 'CAT-2', name: 'Special Pizza', parentId: 'CAT-1', sortOrder: 2, isActive: true, channel: 'both', productCount: 7, icon: 'Pizza' },
  { id: 'CAT-3', name: 'Burger', parentId: null, sortOrder: 3, isActive: true, channel: 'both', productCount: 4, icon: 'Beef' },
  { id: 'CAT-4', name: 'Shawarma', parentId: null, sortOrder: 4, isActive: true, channel: 'both', productCount: 4, icon: 'Sandwich' },
  { id: 'CAT-5', name: 'Paratha', parentId: null, sortOrder: 5, isActive: true, channel: 'pos', productCount: 2, icon: 'Wheat' },
  { id: 'CAT-6', name: 'Platter', parentId: null, sortOrder: 6, isActive: true, channel: 'both', productCount: 2, icon: 'UtensilsCrossed' },
  { id: 'CAT-7', name: 'Appetizer', parentId: null, sortOrder: 7, isActive: true, channel: 'both', productCount: 4, icon: 'Drumstick' },
  { id: 'CAT-8', name: 'Fries', parentId: null, sortOrder: 8, isActive: true, channel: 'both', productCount: 3, icon: 'Cookie' },
  { id: 'CAT-9', name: 'Sandwich', parentId: null, sortOrder: 9, isActive: true, channel: 'online', productCount: 2, icon: 'Sandwich' },
  { id: 'CAT-10', name: 'Pasta', parentId: null, sortOrder: 10, isActive: true, channel: 'both', productCount: 4, icon: 'Soup' },
  { id: 'CAT-11', name: 'Roll', parentId: null, sortOrder: 11, isActive: true, channel: 'both', productCount: 3, icon: 'Croissant' },
];

/**
 * Seed floor plan for the first run on a device. This reproduces EXACTLY the
 * table set the cashier dropdown used to hardcode (10 tables; 1–8 = 2 seats in
 * the Main Hall, 9–10 = 4 seats in the Family Area) so existing dine-in flows
 * and any parked orders keyed to "Table N" line up unchanged. After first run
 * the managed list in localStorage wins, so admin edits persist.
 */
const DEFAULT_TABLES: PosTable[] = Array.from({ length: 10 }, (_, i) => {
  const n = i + 1;
  return {
    id: `TBL-${n}`,
    name: `Table ${n}`,
    seats: n <= 8 ? 2 : 4,
    area: n <= 8 ? 'Main Hall' : 'Family Area',
    isActive: true,
    sortOrder: n,
  };
});

let orders: PosOrder[] = [];
let notifications: PosNotification[] = [];
let heldOrders: PosHeldOrder[] = [];
let counters: PosCounter[] = DEFAULT_COUNTERS;
let categories: PosCategory[] = DEFAULT_CATEGORIES;
let tables: PosTable[] = DEFAULT_TABLES;
let refunds: PosRefund[] = [];
let discounts: PosDiscount[] = DEFAULT_DISCOUNTS;
let shiftDefinitions: ShiftDefinition[] = DEFAULT_SHIFT_DEFINITIONS;
let ownShiftWindow: OwnShiftWindow = DEFAULT_OWN_SHIFT_WINDOW;
let shiftEnablement: ShiftEnablement = DEFAULT_SHIFT_ENABLEMENT;
let terminals: Terminal[] = DEFAULT_TERMINALS;
let businessSettings: BusinessSettings = DEFAULT_BUSINESS_SETTINGS;
let hydrated = false;

const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/**
 * A ticket left behind by the deleted demo seeder (`DEFAULT_ORDERS` /
 * `seedDemoOrders`), which no amount of deleting the seeder can un-write: a device
 * that ran it still carries the fakes, so the kitchen keeps cooking tickets nobody
 * punched.
 *
 * The till writes `timestamp` with `toLocaleString()`, which always carries a date,
 * so a bare "04:29 PM" is not a sale. The one live writer of that shape is
 * `upsertHeldDineInMirror`, and it always stamps `onHold: true` — a parked dine-in
 * is a real ticket, so it is excluded here rather than purged.
 */
export function isLegacySeedOrder(o: PosOrder): boolean {
  return (
    /^\d{1,2}:\d{2}(:\d{2})?\s?[AP]M$/i.test(String(o.timestamp ?? '').trim()) &&
    o.onHold !== true &&
    o.originalCredit === undefined
  );
}

function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const o = window.localStorage.getItem(ORDERS_KEY);
    if (o) {
      const parsed = JSON.parse(o);
      orders = Array.isArray(parsed) ? parsed : [];
    }
    // One-shot, per device, like the staff purge in `staff-store.ts`: drop the
    // seeder's leftovers and remember that this profile has been cleaned. Kept in its
    // own try so a quota refusal here cannot abort the rest of hydration.
    try {
      if (window.localStorage.getItem(LEGACY_SEED_PURGE_KEY) !== 'done') {
        const before = orders.length;
        orders = orders.filter((ord) => !isLegacySeedOrder(ord));
        if (orders.length !== before) persistOrders();
        window.localStorage.setItem(LEGACY_SEED_PURGE_KEY, 'done');
      }
    } catch {
      /* private mode / quota — the fakes stay, nothing else is affected */
    }
    const n = window.localStorage.getItem(NOTIFS_KEY);
    if (n) notifications = JSON.parse(n);
    const h = window.localStorage.getItem(HELD_KEY);
    if (h) heldOrders = JSON.parse(h);
    const c = window.localStorage.getItem(COUNTERS_KEY);
    if (c) {
      counters = JSON.parse(c);
    } else {
      // First run on this device: persist the seed so it becomes the managed list.
      window.localStorage.setItem(COUNTERS_KEY, JSON.stringify(counters));
    }
    const cat = window.localStorage.getItem(CATEGORIES_KEY);
    if (cat) {
      categories = JSON.parse(cat);
    } else {
      // First run on this device: persist the seed so it becomes the managed list.
      window.localStorage.setItem(CATEGORIES_KEY, JSON.stringify(categories));
    }
    const tbl = window.localStorage.getItem(TABLES_KEY);
    if (tbl) {
      tables = JSON.parse(tbl);
    } else {
      // First run on this device: persist the seed so it becomes the managed list.
      window.localStorage.setItem(TABLES_KEY, JSON.stringify(tables));
    }
    const r = window.localStorage.getItem(REFUNDS_KEY);
    if (r) refunds = JSON.parse(r);
    const d = window.localStorage.getItem(DISCOUNTS_KEY);
    if (d) {
      discounts = JSON.parse(d);
    } else {
      // First run on this device: persist the seed so it becomes the managed list.
      window.localStorage.setItem(DISCOUNTS_KEY, JSON.stringify(discounts));
    }
    const sd = window.localStorage.getItem(SHIFT_DEFS_KEY);
    if (sd) {
      const stored: ShiftDefinition[] = JSON.parse(sd);
      shiftDefinitions = stored;
      // One-time backfill: a blob written before a built-in window existed (e.g.
      // devices with only Morning/Evening) would otherwise never see Night in
      // Start Shift. Guarded by a seed marker so it runs exactly once — a later
      // deliberate deletion in Admin is never resurrected on the next reload.
      if (window.localStorage.getItem(SHIFT_SEED_KEY) !== SHIFT_SEED_VERSION) {
        const missing = DEFAULT_SHIFT_DEFINITIONS.filter(
          (def) => !stored.some((s) => s.kind === def.kind),
        );
        if (missing.length) {
          // Rank by the canonical built-in order so a backfilled window lands in
          // chronological sequence; non-built-ins keep trailing the list.
          const rank = (def: ShiftDefinition) => {
            const i = DEFAULT_SHIFT_DEFINITIONS.findIndex((d) => d.kind === def.kind);
            return i === -1 ? DEFAULT_SHIFT_DEFINITIONS.length : i;
          };
          shiftDefinitions = [...stored, ...missing].sort((a, b) => rank(a) - rank(b));
          window.localStorage.setItem(SHIFT_DEFS_KEY, JSON.stringify(shiftDefinitions));
        }
        window.localStorage.setItem(SHIFT_SEED_KEY, SHIFT_SEED_VERSION);
      }
    } else {
      // First run on this device: persist the seed so it becomes the managed list.
      window.localStorage.setItem(SHIFT_DEFS_KEY, JSON.stringify(shiftDefinitions));
      window.localStorage.setItem(SHIFT_SEED_KEY, SHIFT_SEED_VERSION);
    }
    const ow = window.localStorage.getItem(OWN_SHIFT_KEY);
    if (ow) {
      // Merge over the default so an older/partial blob still has both bounds.
      ownShiftWindow = { ...DEFAULT_OWN_SHIFT_WINDOW, ...JSON.parse(ow) };
    } else {
      window.localStorage.setItem(OWN_SHIFT_KEY, JSON.stringify(ownShiftWindow));
    }
    const se = window.localStorage.getItem(SHIFT_ENABLED_KEY);
    if (se) {
      // Merge over the default so an older/partial blob still has both fields,
      // and drop ids whose shift window has since been deleted in Admin.
      const stored = { ...DEFAULT_SHIFT_ENABLEMENT, ...JSON.parse(se) } as ShiftEnablement;
      shiftEnablement = {
        own: !!stored.own,
        ids: (stored.ids ?? []).filter((id) => shiftDefinitions.some((d) => d.id === id)),
      };
    }
    const tm = window.localStorage.getItem(TERMINALS_KEY);
    if (tm) {
      terminals = JSON.parse(tm);
    } else {
      // First run on this device: persist the seed so it becomes the managed list.
      window.localStorage.setItem(TERMINALS_KEY, JSON.stringify(terminals));
    }
    const bs = window.localStorage.getItem(BUSINESS_SETTINGS_KEY);
    if (bs) {
      // Merge over defaults so a partial/older stored blob still has every field.
      businessSettings = { ...DEFAULT_BUSINESS_SETTINGS, ...JSON.parse(bs) };
    } else {
      window.localStorage.setItem(BUSINESS_SETTINGS_KEY, JSON.stringify(businessSettings));
    }
  } catch {
    /* ignore malformed storage */
  }
  // Live cross-tab sync: reflect changes made in another tab immediately.
  window.addEventListener('storage', (e) => {
    if (e.key === ORDERS_KEY && e.newValue) {
      try {
        orders = JSON.parse(e.newValue);
        emit();
      } catch {
        /* ignore */
      }
    }
    if (e.key === NOTIFS_KEY && e.newValue) {
      try {
        notifications = JSON.parse(e.newValue);
        emit();
      } catch {
        /* ignore */
      }
    }
    if (e.key === HELD_KEY && e.newValue) {
      try {
        heldOrders = JSON.parse(e.newValue);
        emit();
      } catch {
        /* ignore */
      }
    }
    if (e.key === COUNTERS_KEY && e.newValue) {
      try {
        counters = JSON.parse(e.newValue);
        emit();
      } catch {
        /* ignore */
      }
    }
    if (e.key === CATEGORIES_KEY && e.newValue) {
      try {
        categories = JSON.parse(e.newValue);
        emit();
      } catch {
        /* ignore */
      }
    }
    if (e.key === TABLES_KEY && e.newValue) {
      try {
        tables = JSON.parse(e.newValue);
        emit();
      } catch {
        /* ignore */
      }
    }
    if (e.key === REFUNDS_KEY && e.newValue) {
      try {
        refunds = JSON.parse(e.newValue);
        emit();
      } catch {
        /* ignore */
      }
    }
    if (e.key === DISCOUNTS_KEY && e.newValue) {
      try {
        discounts = JSON.parse(e.newValue);
        emit();
      } catch {
        /* ignore */
      }
    }
    if (e.key === TERMINALS_KEY && e.newValue) {
      try {
        terminals = JSON.parse(e.newValue);
        emit();
      } catch {
        /* ignore */
      }
    }
    if (e.key === BUSINESS_SETTINGS_KEY && e.newValue) {
      try {
        businessSettings = JSON.parse(e.newValue);
        emit();
      } catch {
        /* ignore */
      }
    }
    if (e.key === SHIFT_ENABLED_KEY && e.newValue) {
      try {
        shiftEnablement = { ...DEFAULT_SHIFT_ENABLEMENT, ...JSON.parse(e.newValue) };
        emit();
      } catch {
        /* ignore */
      }
    }
  });
  // Ensure subscribers pick up the hydrated values on the next tick.
  emit();
}

const persistOrders = () => {
  try {
    window.localStorage.setItem(ORDERS_KEY, JSON.stringify(orders));
  } catch {
    /* ignore quota / privacy-mode errors */
  }
};
const persistNotifs = () => {
  try {
    window.localStorage.setItem(NOTIFS_KEY, JSON.stringify(notifications));
  } catch {
    /* ignore */
  }
};
const persistHeld = () => {
  try {
    window.localStorage.setItem(HELD_KEY, JSON.stringify(heldOrders));
  } catch {
    /* ignore */
  }
};
const persistCounters = () => {
  try {
    window.localStorage.setItem(COUNTERS_KEY, JSON.stringify(counters));
  } catch {
    /* ignore */
  }
};
const persistCategories = () => {
  try {
    window.localStorage.setItem(CATEGORIES_KEY, JSON.stringify(categories));
  } catch {
    /* ignore */
  }
};
const persistTables = () => {
  try {
    window.localStorage.setItem(TABLES_KEY, JSON.stringify(tables));
  } catch {
    /* ignore */
  }
};
const persistRefunds = () => {
  try {
    window.localStorage.setItem(REFUNDS_KEY, JSON.stringify(refunds));
  } catch {
    /* ignore */
  }
};
const persistDiscounts = () => {
  try {
    window.localStorage.setItem(DISCOUNTS_KEY, JSON.stringify(discounts));
  } catch {
    /* ignore */
  }
};
const persistShiftDefinitions = () => {
  try {
    window.localStorage.setItem(SHIFT_DEFS_KEY, JSON.stringify(shiftDefinitions));
  } catch {
    /* ignore */
  }
};
const persistOwnShiftWindow = () => {
  try {
      window.localStorage.setItem(OWN_SHIFT_KEY, JSON.stringify(ownShiftWindow));
    } catch {
      /* ignore */
    }
  };
  const persistShiftEnablement = () => {
    try {
      window.localStorage.setItem(SHIFT_ENABLED_KEY, JSON.stringify(shiftEnablement));
    } catch {
      /* ignore */
    }
  };
const persistTerminals = () => {
  try {
    window.localStorage.setItem(TERMINALS_KEY, JSON.stringify(terminals));
  } catch {
    /* ignore */
  }
};
const persistBusinessSettings = () => {
  try {
    window.localStorage.setItem(BUSINESS_SETTINGS_KEY, JSON.stringify(businessSettings));
  } catch {
    /* ignore */
  }
};

function subscribe(cb: () => void) {
  hydrate();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

const resolve = <T,>(u: Updater<T>, prev: T): T =>
  typeof u === 'function' ? (u as (p: T) => T)(prev) : u;

/* --------------------------------- Actions -------------------------------- */

export function setOrders(u: Updater<PosOrder[]>) {
  orders = resolve(u, orders);
  persistOrders();
  emit();
}

/**
 * Advance (or set) the kitchen lifecycle stage of a single order, matched by
 * its order + creation time. Writes straight back to the shared store so the
 * change is reflected on every screen — cashier included — in real time.
 */
export function setOrderKitchenStatus(
  orderNumber: number,
  createdAt: number,
  kitchenStatus: KitchenStatus,
) {
  setOrders((prev) =>
    prev.map((o) =>
      o.orderNumber === orderNumber && o.createdAt === createdAt
        ? {
            ...o,
            kitchenStatus,
            // Only a real move refreshes the clock. A no-op write that re-stamped the
            // same stage would silently reset how late a ticket reads.
            kitchenStatusChangedAt:
              o.kitchenStatus === kitchenStatus ? o.kitchenStatusChangedAt : Date.now(),
          }
        : o,
    ),
  );
}

/**
 * What the kitchen mirror reads off a held record. Written out field-by-field
 * rather than `Omit`ing from `PosHeldOrder`: that interface carries an index
 * signature, and `Omit` collapses every named property into `unknown`.
 * `orderType` is nullable because the till's own cart type allows null until a
 * type is picked — the guard below handles it, so the call site needs no cast.
 */
export interface HeldMirrorInput {
  orderType?: PosOrder['orderType'] | null;
  invoiceLabel: string;
  /**
   * The till's cart line: `PosOrderItem` minus `total`, which the cart never
   * stores — the mirror derives it so the row it writes is a complete
   * `PosOrderItem` rather than one with a hole in it.
   */
  orderItems: Array<Omit<PosOrderItem, 'total'> & { total?: number }>;
  total: number;
  subtotal: number;
  createdAt: number;
  tokenNumber?: number;
  tableNumber?: string;
  waiterName?: string;
  customerName?: string;
  heldBy?: string;
}

/**
 * Mirror a held DINE-IN ticket onto the shared order list so the kitchen keeps
 * working it while the till has it parked. Takeaway and delivery are never
 * mirrored — those settle at the counter, so a held one is genuinely not on the
 * pass yet and putting it there would fire tickets nobody has paid for.
 *
 * Keyed on the invoice number, which Hold → Recall → Pay already preserves, so
 * re-holding the same ticket updates one card instead of stacking another. The
 * original `createdAt` is carried across for the same reason: the KDS keys its
 * per-item ticks on `orderNumber-createdAt`, and a re-hold must not reset the
 * cook's progress or orphan the stage the ticket already reached.
 *
 * A line is stamped `isNewItem` only on a RE-hold, and only when the board has
 * not seen that product before OR its quantity grew — the first hold is the
 * ticket arriving, not items arriving late, so it flags nothing. `addItem`
 * merges repeat punches into the existing line instead of appending one, so an
 * id-only diff would silently miss "2 more of the same". An outstanding flag
 * survives until the kitchen ticks it.
 */
export function upsertHeldDineInMirror(held: HeldMirrorInput): void {
  if (held.orderType !== 'dine-in') return;

  const orderNumber = invoiceNumberOf(held.invoiceLabel);
  if (!(orderNumber > 0)) return;

  setOrders((prev) => {
    const existing = prev.find((o) => o.onHold === true && o.orderNumber === orderNumber);
    const priorItems = existing?.items ?? [];
    const items: PosOrderItem[] = held.orderItems.map((item) => {
      const prior = priorItems.find((p) => p.id === item.id);
      const arrived = Boolean(existing) && (!prior || item.quantity > prior.quantity);
      return {
        ...item,
        total: item.total ?? item.price * item.quantity,
        isNewItem: arrived || prior?.isNewItem === true,
      };
    });

    const createdAt = existing?.createdAt ?? held.createdAt;
    const mirror: PosOrder = {
      ...(existing ?? {}),
      items,
      orderNumber,
      tokenNumber: held.tokenNumber ?? existing?.tokenNumber ?? 0,
      orderType: 'dine-in',
      paymentMethod: 'cash',
      status: 'UNPAID',
      kitchenStatus: existing?.kitchenStatus ?? 'new',
      onHold: true,
      tableNumber: held.tableNumber,
      waiterName: held.waiterName,
      customerName: held.customerName,
      cashier: held.heldBy ?? existing?.cashier,
      subtotal: held.subtotal,
      total: held.total,
      createdAt,
      timestamp: new Date(createdAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      }),
      cash: 0,
      online: 0,
      card: 0,
      credit: 0,
      change: 0,
    };

    return existing
      ? prev.map((o) => (o === existing ? mirror : o))
      : [mirror, ...prev];
  });
}

/**
 * Pull a held ticket's mirror off the board once the hold is discarded or the
 * cart is cleared, so the kitchen is never left staring at a ticket that no
 * longer exists. Only mirror rows are touched — a settled order that happens to
 * share the number is left exactly where it is.
 */
export function removeHeldDineInMirror(orderNumber: number): void {
  if (!(orderNumber > 0)) return;
  setOrders((prev) => {
    const next = prev.filter((o) => !(o.onHold === true && o.orderNumber === orderNumber));
    return next.length === prev.length ? prev : next;
  });
}

/**
 * Clear every `isNewItem` marker on a mirrored ticket. Fired by the kitchen
 * tapping the New Items bar (after its 10-second grace), which is the whole
 * ticket's acknowledgement — so a later addition re-arms the bar on its own.
 */
export function clearItemNewFlags(orderNumber: number, createdAt: number): void {
  setOrders((prev) => {
    const target = prev.find(
      (o) => o.orderNumber === orderNumber && o.createdAt === createdAt,
    );
    if (!target || !target.items.some((it) => it.isNewItem === true)) return prev;
    return prev.map((o) =>
      o === target
        ? { ...o, items: o.items.map((it) => (it.isNewItem ? { ...it, isNewItem: false } : it)) }
        : o,
    );
  });
}

/**
 * Mark an order fulfilled (Served / Delivered / Picked Up) from the Live Orders
 * board or a cashier overdue alert. Stamps `completedAt` (which freezes the
 * 45-minute timer) and advances `kitchenStatus` to 'served' so the ticket
 * leaves the active queue. Matched by order + creation time; every other ticket
 * is left exactly where it is. Idempotent — an already-completed order keeps its
 * original `completedAt`.
 */
export function markOrderComplete(orderNumber: number, createdAt: number) {
  setOrders((prev) =>
    prev.map((o) =>
      o.orderNumber === orderNumber && o.createdAt === createdAt
        ? {
            ...o,
            completedAt: o.completedAt ?? Date.now(),
            kitchenStatus: 'served',
            kitchenStatusChangedAt:
              o.kitchenStatus === 'served' ? o.kitchenStatusChangedAt : Date.now(),
          }
        : o,
    ),
  );
}

/**
 * Cancel an order outright (currently from the cashier's over-time alert).
 * Flips `status` to 'CANCELLED' — the status the whole app already understands:
 * analytics excludes it from revenue, the Kitchen Display drops it, and the
 * over-time watcher stops re-raising its alert (so the buzzer stays quiet for
 * good instead of firing again on the next scan).
 *
 * `cancelLingerUntil` keeps it on the Live Orders board for a 10s grace window
 * so staff see it was cancelled rather than it vanishing silently.
 *
 * Matched by order + creation time, so only that one ticket changes. Idempotent:
 * an already-cancelled order is left alone and its original timestamps stand.
 */
export function cancelOrder(orderNumber: number, createdAt: number, reason?: string) {
  const now = Date.now();
  const cancellable = (status: string) =>
    status !== 'CANCELLED' && status !== 'REVERSED' && status !== 'REFUNDED' && status !== 'PAID';
  const target = getOrders().find(
    (o) => o.orderNumber === orderNumber && o.createdAt === createdAt && cancellable(o.status),
  );
  setOrders((prev) =>
    prev.map((o) =>
      o.orderNumber === orderNumber && o.createdAt === createdAt && cancellable(o.status)
        ? {
            ...o,
            status: 'CANCELLED',
            cancelledAt: now,
            cancelReason: reason ?? o.cancelReason,
            cancelLingerUntil: now + CANCELLED_LINGER_MS,
          }
        : o,
    ),
  );
  // Only a ticket that actually flipped is recorded, so a repeat click cannot log twice.
  if (target) {
    logActivity(
      'Order cancelled',
      `BP-${String(orderNumber).padStart(5, '0')} · ${reason?.trim() || 'no reason given'}`,
      { module: 'pos', severity: 'critical' },
    );
  }
}

export function setNotifications(u: Updater<PosNotification[]>) {
  // Hydrate before merging: a writer that runs before the first subscribe would
  // otherwise resolve against the empty built-in array and persist THAT over the
  // stored feed — a silent notification wipe.
  hydrate();
  notifications = resolve(u, notifications);
  persistNotifs();
  emit();
}

export function setHeldOrders(u: Updater<PosHeldOrder[]>) {
  heldOrders = resolve(u, heldOrders);
  persistHeld();
  emit();
}

/**
 * Update the managed counters list. This is the ONLY writer of counter data —
 * the Terminals → Counters screen calls it to add, edit or soft-deactivate a
 * counter, and every other screen re-renders off the shared snapshot.
 */
export function setCounters(u: Updater<PosCounter[]>) {
  counters = resolve(u, counters);
  persistCounters();
  emit();
}

/**
 * Heartbeat/ping from a running Cashier app instance: refreshes `lastActiveAt`
 * (the spec's `lastSeen`) so the terminal reads as Online. Called on an interval
 * by every cashier bound to this terminal. No-op for an unknown/deactivated id.
 */
export function pingTerminal(terminalId: string) {
  setCounters((prev) =>
    prev.map((c) => (c.id === terminalId ? { ...c, lastActiveAt: Date.now() } : c)),
  );
}

/**
 * Bind a cashier session to a terminal on login: sets `assignedCashier` (the
 * spec's `currentCashierId`) and refreshes the heartbeat. Deactivated terminals
 * reject the login so a disabled device can't be signed into. The Terminals
 * admin screen only *reads* the result of this — it never owns the session.
 */
export function loginTerminal(terminalId: string, cashierId: string) {
  setCounters((prev) =>
    prev.map((c) =>
      c.id === terminalId && c.isActive
        ? { ...c, assignedCashier: cashierId, lastActiveAt: Date.now() }
        : c,
    ),
  );
}

/** Clear the cashier session on logout; keeps `lastActiveAt` so it can go Idle
 *  → Offline naturally as the heartbeat ages out. */
export function logoutTerminal(terminalId: string) {
  setCounters((prev) =>
    prev.map((c) => (c.id === terminalId ? { ...c, assignedCashier: null } : c)),
  );
}

/**
 * Update the managed categories list. This is the ONLY writer of category data —
 * the Catalog → Categories screen calls it to add, edit, reorder or delete a
 * category, and the cashier re-renders its product tabs off the shared snapshot.
 */
export function setCategories(u: Updater<PosCategory[]>) {
  categories = resolve(u, categories);
  persistCategories();
  emit();
}

/**
 * Update the dine-in tables (floor plan) — the single writer of table records.
 * Both the admin Tables screen and the cashier's "Choose table" dropdown read
 * from this same list, so every add / rename / re-seat / (de)activate reflects
 * at the till on the next render.
 */
export function setTables(u: Updater<PosTable[]>) {
  tables = resolve(u, tables);
  persistTables();
  emit();
}

/** Update the refunds list — the single writer of refund records. */
export function setRefunds(u: Updater<PosRefund[]>) {
  refunds = resolve(u, refunds);
  persistRefunds();
  emit();
}

/**
 * Update the discounts list — the single writer of discount *rules*. Both the
 * admin Discounts screen and the cashier picker read the resulting snapshot.
 */
export function setDiscounts(u: Updater<PosDiscount[]>) {
  discounts = resolve(u, discounts);
  persistDiscounts();
  emit();
}

/**
 * Increment a rule's `usedCount` by one. Called when the cashier actually
 * applies the discount at checkout, so the usage cap and the admin usage
 * counter stay accurate across every screen and tab.
 */
export function incrementDiscountUsage(id: string) {
  setDiscounts((prev) =>
    prev.map((d) => (d.id === id ? { ...d, usedCount: d.usedCount + 1 } : d)),
  );
}

/* -------------------------------- Shifts ---------------------------------- */

/** Update the shift-definitions list — the single writer of the managed shift windows. */
export function setShiftDefinitions(u: Updater<ShiftDefinition[]>) {
  shiftDefinitions = resolve(u, shiftDefinitions);
  persistShiftDefinitions();
  emit();
}

/** Update the ad-hoc own-shift window — persisted like the managed windows. */
export function setOwnShiftWindow(u: Updater<OwnShiftWindow>) {
  ownShiftWindow = resolve(u, ownShiftWindow);
  persistOwnShiftWindow();
  emit();
}

/**
 * Update which shift options the register may open. Persisted so a shift the
 * operator switched on stays on across dialog closes and reloads — and, just as
 * importantly, so the ones never switched on stay off instead of silently
 * re-arming themselves.
 */
export function setShiftEnablement(u: Updater<ShiftEnablement>) {
  shiftEnablement = resolve(u, shiftEnablement);
  persistShiftEnablement();
  emit();
}

const uid = (p: string) => `${p}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

/* --------------------------- Multi-terminal store ------------------------- */

/**
 * Create and persist a new terminal (active by default). Returns the created
 * record. The owner drives how many terminals exist — nothing here caps or
 * hardcodes the count.
 */
export function createTerminal({ label }: { label: string }): Terminal {
  const terminal: Terminal = {
    id: uid('TERM'),
    label,
    active: true,
    createdAt: Date.now(),
  };
  terminals = [...terminals, terminal];
  persistTerminals();
  emit();
  return terminal;
}

/**
 * Deactivate / reactivate a terminal (e.g. a seasonal register). This is a soft
 * flag only: it never closes or otherwise touches an open session on the
 * terminal — closing a drawer stays a separate, explicit action.
 */
export function setTerminalActive(terminalId: string, active: boolean): void {
  terminals = terminals.map((t) => (t.id === terminalId ? { ...t, active } : t));
  persistTerminals();
  emit();
}

/** All terminals; active-only by default, or include deactivated ones. */
export function listTerminals(includeInactive = false): Terminal[] {
  return includeInactive ? terminals.slice() : terminals.filter((t) => t.active);
}

/** Current business settings, or sensible defaults if none saved yet. */
export function getBusinessSettings(): BusinessSettings {
  // Hydrated here as well as via getOrders()/subscribe(): the currency symbol
  // and the over-time SLA are read during the very first render of surfaces
  // that never touch the order list, and an un-hydrated read would silently
  // hand them the built-in defaults.
  hydrate();
  return businessSettings;
}

/** Merge-update business settings and persist; returns the new settings. */
export function updateBusinessSettings(
  partial: Partial<BusinessSettings>,
): BusinessSettings {
  const changed = Object.keys(partial);
  businessSettings = { ...businessSettings, ...partial };
  persistBusinessSettings();
  emit();
  // The key names, never the values: a tax rate or a printer list is what an
  // investigator wants, and the coalescing in logActivity folds a typing burst
  // into one entry because the key list stays the same.
  if (changed.length > 0) {
    logActivity('Business settings changed', changed.join(', '), {
      module: 'settings',
      severity: 'warning',
    });
  }
  return businessSettings;
}

/* --------------------------------- Hooks ---------------------------------- */

const EMPTY_ORDERS: PosOrder[] = [];
const EMPTY_NOTIFS: PosNotification[] = [];
const EMPTY_HELD: PosHeldOrder[] = [];
const EMPTY_REFUNDS: PosRefund[] = [];

export const getOrders = () => {
  hydrate();
  return orders;
};

/**
 * Whole days from the oldest order to today, counting the oldest order's own day
 * as day 1. This is what drives the day-filter ladder in lib/date-filters.ts:
 * no history yet yields day 1, which offers only "Today".
 */
export function getOldestOrderAge(today: Date = new Date()): number {
  const all = getOrders();
  let oldest = Infinity;
  for (const o of all) {
    const t = Number(o.createdAt);
    if (Number.isFinite(t) && t < oldest) oldest = t;
  }
  if (!Number.isFinite(oldest)) return 1;
  const start = new Date(oldest);
  start.setHours(0, 0, 0, 0);
  const end = new Date(today);
  end.setHours(0, 0, 0, 0);
  const diff = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  return Math.max(1, diff + 1);
}
const getNotifs = () => notifications;
const getHeld = () => heldOrders;
const getCounters = () => counters;
const getCategories = () => categories;
const getTables = () => tables;
const getRefunds = () => refunds;
const getDiscounts = () => discounts;
const getServerOrders = () => EMPTY_ORDERS;
const getServerNotifs = () => EMPTY_NOTIFS;
const getServerHeld = () => EMPTY_HELD;
const getServerRefunds = () => EMPTY_REFUNDS;
// On the server, render from the same seed the client hydrates with so counter
// names are stable across SSR and the first client paint.
const getServerCounters = () => DEFAULT_COUNTERS;
const getServerCategories = () => DEFAULT_CATEGORIES;
const getServerTables = () => DEFAULT_TABLES;
const getServerDiscounts = () => DEFAULT_DISCOUNTS;

/** Read-only, reactive list of completed orders. */
export function usePosOrders(): PosOrder[] {
  return useSyncExternalStore(subscribe, getOrders, getServerOrders);
}

/** Read-only, reactive list of notifications. */
export function usePosNotifications(): PosNotification[] {
  return useSyncExternalStore(subscribe, getNotifs, getServerNotifs);
}

/**
 * Reactive business settings. The non-reactive `getBusinessSettings()` is what
 * the money formatter and the SLA read synchronously; this is for components
 * that must repaint when an owner saves them — the buzzer watcher, so switching
 * the alarm off takes effect on the open screen rather than after a reload.
 */
export function useBusinessSettings(): BusinessSettings {
  return useSyncExternalStore(subscribe, getBusinessSettings, getBusinessSettings);
}

/**
 * `useState`-compatible tuple backed by the shared store. Drop-in replacement
 * for `useState<PosOrder[]>` inside the cashier so its existing logic is
 * untouched while the data becomes globally shared.
 */
export function usePosOrdersState(): [PosOrder[], (u: Updater<PosOrder[]>) => void] {
  return [usePosOrders(), setOrders];
}

export function usePosNotificationsState(): [
  PosNotification[],
  (u: Updater<PosNotification[]>) => void,
] {
  return [usePosNotifications(), setNotifications];
}

/** Read-only, reactive list of parked / held orders. */
export function usePosHeldOrders(): PosHeldOrder[] {
  return useSyncExternalStore(subscribe, getHeld, getServerHeld);
}

/** `useState`-compatible tuple backed by the shared held-orders slice. */
export function usePosHeldOrdersState(): [
  PosHeldOrder[],
  (u: Updater<PosHeldOrder[]>) => void,
] {
  return [usePosHeldOrders(), setHeldOrders];
}

/** Read-only, reactive list of ALL counters (active and deactivated). */
export function usePosCounters(): PosCounter[] {
  return useSyncExternalStore(subscribe, getCounters, getServerCounters);
}

/** `useState`-compatible tuple backed by the shared counters slice. */
export function usePosCountersState(): [
  PosCounter[],
  (u: Updater<PosCounter[]>) => void,
] {
  return [usePosCounters(), setCounters];
}

/** Read-only, reactive list of ALL categories (active and inactive). */
export function usePosCategories(): PosCategory[] {
  return useSyncExternalStore(subscribe, getCategories, getServerCategories);
}

/** `useState`-compatible tuple backed by the shared categories slice. */
export function usePosCategoriesState(): [
  PosCategory[],
  (u: Updater<PosCategory[]>) => void,
] {
  return [usePosCategories(), setCategories];
}

/** Read-only, reactive list of dine-in tables (the floor plan). */
export function usePosTables(): PosTable[] {
  return useSyncExternalStore(subscribe, getTables, getServerTables);
}

/** `useState`-compatible tuple backed by the shared tables slice. */
export function usePosTablesState(): [
  PosTable[],
  (u: Updater<PosTable[]>) => void,
] {
  return [usePosTables(), setTables];
}

/** Read-only, reactive list of refunds. */
export function usePosRefunds(): PosRefund[] {
  return useSyncExternalStore(subscribe, getRefunds, getServerRefunds);
}

/** `useState`-compatible tuple backed by the shared refunds slice. */
export function usePosRefundsState(): [
  PosRefund[],
  (u: Updater<PosRefund[]>) => void,
] {
  return [usePosRefunds(), setRefunds];
}

/** Read-only, reactive list of ALL discount rules (active and archived). */
export function usePosDiscounts(): PosDiscount[] {
  return useSyncExternalStore(subscribe, getDiscounts, getServerDiscounts);
}

/** `useState`-compatible tuple backed by the shared discounts slice. */
export function usePosDiscountsState(): [
  PosDiscount[],
  (u: Updater<PosDiscount[]>) => void,
] {
  return [usePosDiscounts(), setDiscounts];
}

const getShiftDefs = () => shiftDefinitions;
const getServerShiftDefs = () => DEFAULT_SHIFT_DEFINITIONS;

/** Read-only, reactive list of the configured (Admin-editable) shift windows. */
export function usePosShiftDefinitions(): ShiftDefinition[] {
  return useSyncExternalStore(subscribe, getShiftDefs, getServerShiftDefs);
}

const getOwnShiftWindow = () => ownShiftWindow;
const getServerOwnShiftWindow = () => DEFAULT_OWN_SHIFT_WINDOW;

/** Read-only, reactive window of the ad-hoc "Own shift" option. */
export function usePosOwnShiftWindow(): OwnShiftWindow {
  return useSyncExternalStore(subscribe, getOwnShiftWindow, getServerOwnShiftWindow);
}

const getShiftEnablement = () => shiftEnablement;
const getServerShiftEnablement = () => DEFAULT_SHIFT_ENABLEMENT;

/** Read-only, reactive allow-list of shift options the register may open. */
export function usePosShiftEnablement(): ShiftEnablement {
  return useSyncExternalStore(subscribe, getShiftEnablement, getServerShiftEnablement);
}

const getTerminals = () => terminals;
const getServerTerminals = () => DEFAULT_TERMINALS;

/** Read-only, reactive list of ALL terminals (active and deactivated). */
export function useTerminals(): Terminal[] {
  return useSyncExternalStore(subscribe, getTerminals, getServerTerminals);
}
