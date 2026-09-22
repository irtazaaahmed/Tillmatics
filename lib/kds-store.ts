'use client';

/**
 * Kitchen Display configuration and lifecycle stamps.
 *
 * Orders themselves are NOT duplicated here — the board reads `pos:orders`
 * through usePosOrders() and advances them with setOrderKitchenStatus(), so a
 * ticket punched at the till and a ticket on the wall are the same object.
 * What lives here is the two things the order record has no field for: which
 * screens exist and what each one's columns are called, and when each ticket
 * entered each stage (spec §2's per-transition timestamp).
 *
 * localStorage is per-browser, so "multi-screen" means several windows/tabs of
 * one browser on one machine, kept in step by the storage-event subscription
 * below. It is not multi-device; that needs a server this project does not have.
 */

import { useEffect, useState } from 'react';
import { DEFAULT_COLUMNS, visibleCategories, type KdsColumn, type KitchenStage } from '@/lib/kds-routing';
import {
  markOrderComplete,
  setOrderKitchenStatus,
  type KitchenStatus,
} from '@/lib/pos-store';

const SCREENS_KEY = 'pos:kds-screens';
const STAGE_KEY = 'pos:kds-stage';
const AUDIT_KEY = 'pos:kds-audit';
const ITEMS_KEY = 'pos:kds-item-ready';
const SPLIT_KEY = 'pos:kds-split';
const VIEW_KEY = 'pos:kds-view';

export type { KdsColumn } from '@/lib/kds-routing';
export { DEFAULT_COLUMNS } from '@/lib/kds-routing';

export type OrderChannel = 'dine-in' | 'takeaway' | 'delivery';

export interface PartialMenu {
  id: string;
  name: string;
  /** Category names this menu serves. Empty = every category. */
  categories: string[];
  /** Table names ("Table 1") or floor areas ("Main Hall") this menu covers. */
  tables: string[];
}

/** Everything the owner can change about how a screen looks and filters, which is
 *  display state rather than station identity, so it lives apart from KdsScreen's
 *  own name/columns fields. */
export interface KdsDisplay {
  vertical: boolean;
  separateScroll: boolean;
  expandMode: boolean;
  hideThumbs: boolean;
  /** Lifecycle stages this screen is allowed to show. Ticket types live on
   *  KdsScreen.channels, because that is what the station chips already edit. */
  statuses: KitchenStage[];
  groupBy: 'order-status' | 'order-type' | 'none';
  /** 'stage' orders by when the ticket entered its current column, 'created' by
   *  when it was punched — the only two timestamps the board actually has. */
  sortBy: 'stage' | 'created';
  sortDir: 'asc' | 'desc';
  menuType: 'full' | 'partial';
  menus: PartialMenu[];
  completedSeparately: boolean;
  customerDetails: boolean;
  /** Empty = no speech. Otherwise a SpeechSynthesis voice name. */
  voice: string;
}

export const ALL_STAGES: KitchenStage[] = ['new', 'kitchen', 'preparing', 'ready', 'served', 'closed'];

export function makeDisplay(): KdsDisplay {
  return {
    vertical: false,
    separateScroll: true,
    expandMode: false,
    hideThumbs: false,
    statuses: [...ALL_STAGES],
    groupBy: 'order-status',
    sortBy: 'stage',
    sortDir: 'asc',
    menuType: 'full',
    menus: [],
    completedSeparately: true,
    customerDetails: false,
    voice: '',
  };
}

export interface KdsScreen {
  id: string;
  name: string;
  /** Menu categories this station cooks. Empty = every item, i.e. an expo pass. */
  categories: string[];
  channels: OrderChannel[];
  columns: KdsColumn[];
  dark: boolean;
  /** Minutes before a ticket is escalated amber, then red at 2× this value. */
  targetMinutes: number;
  sound: boolean;
  /** Card scale for a wall-mounted display read from across the kitchen. */
  fontScale: number;
  display: KdsDisplay;
  /** The joint view: shows every line whatever another station has claimed. */
  expo?: boolean;
}

export interface StageStamp {
  enteredAt: number;
  by: string;
}

export interface KdsAuditEntry {
  at: number;
  by: string;
  orderNumber: number;
  from: KitchenStatus;
  to: KitchenStatus;
  screen: string;
}

export const CHANNEL_LABEL: Record<OrderChannel, string> = {
  'dine-in': 'Dine-in',
  takeaway: 'Takeaway',
  delivery: 'Delivery',
};

/** Solid, high-contrast fills — a kitchen screen is read from a distance, so
 *  these never use the 15%-alpha tints the light admin tables use. */
export const CHANNEL_TAG: Record<OrderChannel, string> = {
  'dine-in': 'bg-sky-600 text-white',
  takeaway: 'bg-violet-600 text-white',
  delivery: 'bg-emerald-700 text-white',
};

const ALL_CHANNELS: OrderChannel[] = ['dine-in', 'takeaway', 'delivery'];

export function makeScreen(name: string): KdsScreen {
  return {
    id: `kds-${Math.random().toString(36).slice(2, 8)}`,
    name,
    categories: [],
    channels: [...ALL_CHANNELS],
    columns: DEFAULT_COLUMNS.map((c) => ({ ...c })),
    // Light first: the board is mostly a white card with a coloured ticket header,
    // so it sits in the app's own palette. Dark stays a per-station choice.
    dark: false,
    targetMinutes: 12,
    sound: true,
    fontScale: 1,
    display: makeDisplay(),
  };
}

/** Which station the admin tab is showing, and whether it shows one, all merged
 *  into a single board, or each side by side. Held in the store rather than in the
 *  page so the header dropdown and the drawer's station chips always agree. */
export interface KdsView {
  mode: 'joint' | 'split' | 'single';
  screenId: string | null;
}

let screens: KdsScreen[] = [];
let stages: Record<string, Record<string, StageStamp>> = {};
let audit: KdsAuditEntry[] = [];
let itemReady: Record<string, Record<string, boolean>> = {};
let split: string[] = [];
let view: KdsView = { mode: 'joint', screenId: null };
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((cb) => cb());
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function read<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked; the in-memory copy still serves this tab */
  }
}

function hydrate() {
  if (typeof window === 'undefined') return;
  const stored = read<KdsScreen[]>(SCREENS_KEY, []);
  // Merge each stored screen over a fresh default so a screen saved before a
  // config field existed still has it, instead of rendering `undefined`. The
  // display block is merged one level deeper for the same reason.
  screens = stored.map((s) => {
    const base = makeScreen(s.name);
    return { ...base, ...s, display: { ...base.display, ...(s.display ?? {}) } };
  });
  if (!stored.length) {
    screens = [makeScreen('All Items'), makeScreen('Grill'), makeScreen('Fry')];
    write(SCREENS_KEY, screens);
  }
  stages = read(STAGE_KEY, {});
  audit = read(AUDIT_KEY, []);
  itemReady = read(ITEMS_KEY, {});
  split = read<string[]>(SPLIT_KEY, []).filter((id) => screens.some((s) => s.id === id));
  if (!split.length) {
    split = screens.slice(0, 2).map((s) => s.id);
    write(SPLIT_KEY, split);
  }
  view = read<KdsView>(VIEW_KEY, view);
  window.addEventListener('storage', (e) => {
    if (e.key === VIEW_KEY && e.newValue) {
      view = read<KdsView>(VIEW_KEY, view);
      emit();
    }
    if (e.key === SPLIT_KEY) {
      split = read<string[]>(SPLIT_KEY, split);
      emit();
    }
    if (e.key === ITEMS_KEY) {
      itemReady = read(ITEMS_KEY, {});
      emit();
    }
    if (e.key === SCREENS_KEY && e.newValue) {
      screens = read(SCREENS_KEY, screens);
      emit();
    }
    if (e.key === STAGE_KEY && e.newValue) {
      stages = read(STAGE_KEY, {});
      emit();
    }
    if (e.key === AUDIT_KEY && e.newValue) {
      audit = read(AUDIT_KEY, []);
      emit();
    }
  });
}

hydrate();

function useExternal<T>(get: () => T): T {
  const [, force] = useState(0);
  useEffect(() => subscribe(() => force((n) => n + 1)), []);
  return get();
}

export function getKdsScreens(): KdsScreen[] {
  return screens;
}

export function useKdsScreens(): KdsScreen[] {
  return useExternal(getKdsScreens);
}

function setScreens(next: KdsScreen[]) {
  screens = next;
  write(SCREENS_KEY, screens);
  emit();
}

export function addScreen(name?: string): KdsScreen {
  // Auto-numbered Menu 00, Menu 01, … so a new station is identifiable by order.
  // Stations the owner has already renamed keep their own names.
  const created = makeScreen(name?.trim() || `Menu ${String(screens.length).padStart(2, '0')}`);
  setScreens([...screens, created]);
  return created;
}

/**
 * A category cooks in exactly one place. Saving a menu claims its categories and
 * strips them from every other menu and station, so a line selected for Menu 02
 * stops appearing on Menu 00 and Menu 01 — it can never be fired twice or sit in
 * two queues at once.
 */
export function saveScreenMenu(screenId: string, menu: PartialMenu) {
  const claimed = new Set(menu.categories);
  setScreens(
    screens.map((s) => {
      const onTarget = s.id === screenId;
      const menus = s.display.menus.map((m) =>
        onTarget && m.id === menu.id ? menu : { ...m, categories: m.categories.filter((c) => !claimed.has(c)) },
      );
      return {
        ...s,
        categories: onTarget ? s.categories : s.categories.filter((c) => !claimed.has(c)),
        display: {
          ...s.display,
          menus: onTarget ? (menus.some((m) => m.id === menu.id) ? menus : [...menus, menu]) : menus,
        },
      };
    }),
  );
}

/** What a board may draw. The rule itself lives in kds-routing, where
 *  `__tests__/kds-routing.check.mjs` can exercise it without a browser. */
export function categoriesFor(screen: KdsScreen, universe: string[]): string[] {
  return visibleCategories(screen, screens, universe);
}

export function updateScreen(id: string, patch: Partial<KdsScreen>) {
  setScreens(screens.map((s) => (s.id === id ? { ...s, ...patch } : s)));
}

/** Display settings are one object so the drawer can patch any single flag
 *  without re-writing the station's identity fields. */
export function updateDisplay(id: string, patch: Partial<KdsDisplay>) {
  setScreens(
    screens.map((s) => (s.id === id ? { ...s, display: { ...s.display, ...patch } } : s)),
  );
}

/** Which stations share one physical display, left to right. */
export function useKdsSplit(): string[] {
  return useExternal(() => split);
}

export function setKdsSplit(ids: string[]) {
  split = ids;
  write(SPLIT_KEY, split);
  emit();
}

export function useKdsView(): KdsView {
  return useExternal(() => view);
}

export function setKdsView(patch: Partial<KdsView>) {
  view = { ...view, ...patch };
  write(VIEW_KEY, view);
  emit();
}

export function removeScreen(id: string) {
  setScreens(screens.filter((s) => s.id !== id));
  setKdsSplit(split.filter((s) => s !== id));
}

/** Stage history for one ticket, keyed so two orders that share an order number
 *  across a day rollover cannot collide. */
export const ticketKey = (orderNumber: number, createdAt: number) => `${orderNumber}|${createdAt}`;

export function stagesOf(orderNumber: number, createdAt: number): Record<string, StageStamp> {
  return stages[ticketKey(orderNumber, createdAt)] ?? {};
}

export function useKdsStages(): Record<string, Record<string, StageStamp>> {
  return useExternal(() => stages);
}

export function useKdsAudit(): KdsAuditEntry[] {
  return useExternal(() => audit);
}

/**
 * Spec §7's item-level readiness — kept OUT of `PosOrderItem` on purpose. The
 * till, Live Orders and Order History all write that record, and a cook ticking
 * a line off a pass is kitchen state, not part of the sold order. Keyed by
 * ticket then line id, so a split station's ticks never touch another station's.
 */
export function useKdsItemReady(): Record<string, Record<string, boolean>> {
  return useExternal(() => itemReady);
}

export function toggleItemReady(orderNumber: number, createdAt: number, itemId: string, done: boolean) {
  const key = ticketKey(orderNumber, createdAt);
  const mine = { ...(itemReady[key] ?? {}) };
  if (done) mine[itemId] = true;
  else delete mine[itemId];
  itemReady = { ...itemReady, [key]: mine };
  write(ITEMS_KEY, itemReady);
  emit();
}

/** A recalled ticket comes back with a clean pass, or the cook inherits ticks
 *  for food that has been sitting since before it was bumped. */
export function clearItemReady(orderNumber: number, createdAt: number) {
  const key = ticketKey(orderNumber, createdAt);
  if (!itemReady[key]) return;
  itemReady = { ...itemReady, [key]: {} };
  write(ITEMS_KEY, itemReady);
  emit();
}

/**
 * Move a ticket to the next stage: the shared order record, the stage stamp and
 * the audit line are written together, so a board can never show a stage the
 * cashier's Live Orders view does not agree with.
 */
export function advanceTicket(
  order: { orderNumber: number; createdAt: number; kitchenStatus?: KitchenStatus },
  to: KitchenStatus,
  screen: KdsScreen,
  by: string,
) {
  const from: KitchenStatus = order.kitchenStatus ?? 'new';
  if (from === to) return;

  if (to === 'served') markOrderComplete(order.orderNumber, order.createdAt);
  else setOrderKitchenStatus(order.orderNumber, order.createdAt, to);

  const key = ticketKey(order.orderNumber, order.createdAt);
  stages = { ...stages, [key]: { ...(stages[key] ?? {}), [to]: { enteredAt: Date.now(), by } } };
  write(STAGE_KEY, stages);

  audit = [{ at: Date.now(), by, orderNumber: order.orderNumber, from, to, screen: screen.name }, ...audit].slice(0, 500);
  write(AUDIT_KEY, audit);
  emit();
}

/** Spec §7's order recall: put a finished ticket back on the board. */
export function recallTicket(
  order: { orderNumber: number; createdAt: number; kitchenStatus?: KitchenStatus },
  screen: KdsScreen,
  by: string,
) {
  const from: KitchenStatus = order.kitchenStatus ?? 'served';
  setOrderKitchenStatus(order.orderNumber, order.createdAt, 'preparing');
  clearItemReady(order.orderNumber, order.createdAt);
  const key = ticketKey(order.orderNumber, order.createdAt);
  stages = {
    ...stages,
    [key]: { ...(stages[key] ?? {}), preparing: { enteredAt: Date.now(), by } },
  };
  write(STAGE_KEY, stages);
  const entry: KdsAuditEntry = {
    at: Date.now(),
    by,
    orderNumber: order.orderNumber,
    from,
    to: 'preparing',
    screen: screen.name,
  };
  audit = [entry, ...audit].slice(0, 500);
  write(AUDIT_KEY, audit);
  emit();
}
