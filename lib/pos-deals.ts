'use client';

// Shared POS deal logic + store.
//
// Single source of truth for the deals sold at the till and their contents.
// The Cashier screen uses this to render the deal tiles, drive the at-till
// "choice" pickers and build the itemized order/receipt lines, and the admin
// Catalog → Combos screen reads AND WRITES the exact same list — so a deal
// created, edited or removed in admin appears/updates/disappears at the till
// live (persisted to localStorage, synced across tabs), and the two never drift.
//
// The deal logic is generic: a deal item is either a FIXED item (a plain label
// like "Zinger Burger") or a CHOICE item where the cashier must pick an option
// at checkout. Choices are not tied to pizza — the options can be sourced from
// ANY product category (e.g. drinks, sides, pizzas) or from a custom list, and
// each unit of a choice item (× qty) becomes one picker at the till.

import { useSyncExternalStore } from 'react';
import { POS_PRODUCTS, catalogProductsSnapshot, type PosProduct } from '@/lib/pos-products';

export type DealItem = {
  qty: number;
  /**
   * For a fixed item this is the item name (e.g. "Zinger Burger").
   * For a choice item this is the choice group noun (e.g. "Pizza", "Drink") —
   * it's appended after the chosen option when building order lines, so a
   * "Pizza" choice resolving to "Chicken Tikka" reads "Chicken Tikka Pizza".
   * Leave it blank on a choice item to render just the chosen option.
   */
  label: string;
  /** When true, the cashier picks an option for each unit of this item at the till. */
  choice?: boolean;
  /** Explicit options the cashier chooses from (e.g. ["Coke", "Sprite"]). */
  options?: string[];
  /** Product categories whose products supply the options (e.g. ["regular pizza"]). */
  optionCategories?: string[];
  /**
   * When sourcing options from categories, a whitelist of specific product
   * names to include. Tri-state:
   *   • undefined → ALL products in the selected categories (legacy/seed deals).
   *   • []        → explicitly nothing yet (new deals start empty — the admin
   *     must pick which products are offered).
   *   • [names]   → exactly those products.
   * Lets a deal restrict a category choice to a few products (e.g. only "Coke"
   * and "Sprite" out of all drinks).
   */
  optionProducts?: string[];
  /** Optional size/variant tag rendered in parentheses, e.g. "M" -> "(M)". */
  size?: string;

  /** @deprecated Legacy pizza flag. Normalized to a `choice` item on read. */
  isPizza?: boolean;
};

/** A single at-till picker: one option must be chosen from `options`. */
export type ChoiceSlot = {
  /** The group noun shown to the cashier and appended to the chosen option. */
  label: string;
  /** The options offered for this slot. */
  options: string[];
  /** Optional size/variant tag applied to the resulting line. */
  size?: string;
};

/**
 * A deal / combo. This is the record both the till and the admin Combos screen
 * read. `items` follows the till's deal logic (any choice item needs an option
 * chosen at checkout). Editing here flows straight to the cashier.
 */
export interface PosDeal {
  id: number;
  /** Human-readable D-01 style code shown in the catalog. */
  code: string;
  name: string;
  price: number;
  description: string;
  items: DealItem[];
  /** Optional uploaded image (data URL or path) shown on the deal tile. */
  image?: string;
}

// The product categories that historically supplied pizza flavours. Used as the
// default option source when normalizing legacy `isPizza` items, and offered as
// a convenient preset in the admin editor.
export const PIZZA_OPTION_CATEGORIES = ['regular pizza', 'special pizza'];

// Seed contents for the deals that ship with the app (keyed by product id).
// Pizzas are modelled as generic choice items sourced from the pizza categories,
// proving the logic is not pizza-specific — swap the categories/options and the
// same machinery drives drinks, sides, sauces, anything.
const SEED_DEAL_ITEMS: Record<number, DealItem[]> = {
  41: [{ qty: 1, label: 'Zinger Burger' }, { qty: 1, label: 'Pizza', choice: true, optionCategories: PIZZA_OPTION_CATEGORIES, size: 'S' }, { qty: 1, label: 'Cola Next (500ml)' }],
  42: [{ qty: 2, label: 'Zinger Burger' }, { qty: 1, label: 'Pizza', choice: true, optionCategories: PIZZA_OPTION_CATEGORIES, size: 'M' }, { qty: 1, label: 'Cola Next (1.5L)' }],
  43: [{ qty: 2, label: 'Zinger Burger' }, { qty: 1, label: 'Pizza', choice: true, optionCategories: PIZZA_OPTION_CATEGORIES, size: 'L' }, { qty: 1, label: 'Cola Next (1.5L)' }],
  44: [{ qty: 1, label: 'Zinger Burger' }, { qty: 2, label: 'Pizza', choice: true, optionCategories: PIZZA_OPTION_CATEGORIES, size: 'M' }, { qty: 1, label: 'Cola Next (1.5L)' }],
  45: [{ qty: 1, label: 'Zinger Burger' }, { qty: 1, label: 'Pizza', choice: true, optionCategories: PIZZA_OPTION_CATEGORIES, size: 'XL' }, { qty: 5, label: 'Wings' }, { qty: 1, label: 'Cola Next (1.5L)' }],
};

// Sizes an admin can attach to a choice item (kept generic; not pizza-specific).
export const DEAL_SIZES = ['S', 'M', 'L', 'XL'] as const;
/** @deprecated Use DEAL_SIZES. Kept for backwards compatibility. */
export const DEAL_PIZZA_SIZES = DEAL_SIZES;

// Deals that ship with the app, built from the shared POS catalog + seed items.
const DEFAULT_DEALS: PosDeal[] = POS_PRODUCTS.filter((p) => p.category === 'deals').map(
  (p, index) => ({
    id: p.id,
    code: `D-${String(index + 1).padStart(2, '0')}`,
    name: p.name,
    price: p.price,
    description: p.description ?? '',
    items: SEED_DEAL_ITEMS[p.id] ?? [],
    image: `/products/p${p.id}.png?v=11`,
  }),
);

/* ---------------------------- Normalization ------------------------------- */

// Upgrades any legacy `isPizza` item (from older stored data) into the generic
// choice shape so old localStorage payloads keep working after the refactor.
function normalizeItem(item: DealItem): DealItem {
  if (item.isPizza && !item.choice) {
    return {
      qty: item.qty,
      label: 'Pizza',
      choice: true,
      optionCategories: PIZZA_OPTION_CATEGORIES,
      ...(item.size ? { size: item.size } : {}),
    };
  }
  return item;
}

function normalizeDeals(list: PosDeal[]): PosDeal[] {
  return list.map((d) => ({ ...d, items: (d.items ?? []).map(normalizeItem) }));
}

/* ------------------------------- Item helpers ----------------------------- */

/**
 * Every product name belonging to the given categories, in catalog order.
 * Reads the live, editable catalog (defaulting to the shared store snapshot) so
 * products the admin adds/renames/deactivates flow into the deal choices.
 */
export function productsForCategories(
  cats: string[],
  catalog: PosProduct[] = catalogProductsSnapshot(),
): string[] {
  if (!cats.length) return [];
  return catalog.filter((p) => cats.includes(p.category)).map((p) => p.name);
}

/** The options a choice item offers (explicit list first, then categories). */
export function optionsForItem(
  item: DealItem,
  catalog: PosProduct[] = catalogProductsSnapshot(),
): string[] {
  if (item.options && item.options.length) return item.options;
  const cats = item.optionCategories ?? [];
  if (cats.length) {
    const all = catalog.filter((p) => cats.includes(p.category)).map((p) => p.name);
    // The whitelist is tri-state:
    //   • undefined  → offer ALL products (shipped/seed deals that were never
    //     narrowed down keep working, and legacy data is unaffected).
    //   • []         → an explicit EMPTY selection: offer nothing until the
    //     admin picks products (new deals start here — nothing is preselected).
    //   • [names]    → offer exactly those products, in catalog order.
    const picked = item.optionProducts;
    if (picked !== undefined) return all.filter((n) => picked.includes(n));
    return all;
  }
  return [];
}

/** Flatten a set of items into the ordered list of at-till choice pickers. */
export function choiceSlotsOfItems(items: DealItem[]): ChoiceSlot[] {
  const slots: ChoiceSlot[] = [];
  for (const item of items) {
    if (!item.choice) continue;
    const options = optionsForItem(item);
    for (let k = 0; k < item.qty; k++) {
      slots.push({ label: item.label || 'Choice', options, size: item.size });
    }
  }
  return slots;
}

/** Total number of at-till choices in a set of items (drives picker count). */
export function choiceCountOfItems(items: DealItem[]): number {
  return items.reduce((sum, item) => sum + (item.choice ? item.qty : 0), 0);
}
/** @deprecated Use choiceCountOfItems. Kept for backwards compatibility. */
export const pizzaCountOfItems = choiceCountOfItems;

/** Total number of physical items (all quantities summed). */
export function itemCountOfItems(items: DealItem[]): number {
  return items.reduce((sum, item) => sum + item.qty, 0);
}

/** Human-readable contents lines, e.g. "2 × Zinger Burger", "1 × Pizza (M)". */
export function contentLinesOfItems(items: DealItem[]): string[] {
  return items.map((item) => `${item.qty} × ${describeItem(item)}`);
}

/** The catalog label for one item (choice group + size, or the plain label). */
export function describeItem(item: DealItem): string {
  if (item.choice) {
    return `${item.label || 'Choice'}${item.size ? ` (${item.size})` : ''}`;
  }
  return item.label;
}

/** The order line for a chosen option, e.g. "Chicken Tikka Pizza (M)". */
export function lineForChoice(chosen: string, item: DealItem): string {
  return `${chosen}${item.label ? ` ${item.label}` : ''}${item.size ? ` (${item.size})` : ''}`;
}

/** Itemized order/receipt lines, substituting the chosen options into choices. */
export function buildLinesFromItems(items: DealItem[], choices: string[]): string[] {
  const lines: string[] = [];
  let choiceIndex = 0;
  for (const item of items) {
    if (item.choice) {
      for (let k = 0; k < item.qty; k++) {
        const chosen = choices[choiceIndex++] || 'Choice';
        lines.push(lineForChoice(chosen, item));
      }
    } else {
      lines.push(item.label);
    }
  }
  return lines;
}

/** Structured component representing a product inside a deal for inventory recipe resolution. */
export interface DealComponent {
  productName: string;
  name: string;
  variant?: string;
  quantity: number;
}

/** Build structured components for an order's deal, resolving chosen options and variants. */
export function buildComponentsFromItems(items: DealItem[], choices: string[]): DealComponent[] {
  const components: DealComponent[] = [];
  let choiceIndex = 0;
  for (const item of items) {
    if (item.choice) {
      for (let k = 0; k < item.qty; k++) {
        const chosen = choices[choiceIndex++] || 'Choice';
        components.push({
          productName: chosen,
          name: lineForChoice(chosen, item),
          variant: item.size ? item.size : undefined,
          quantity: 1,
        });
      }
    } else {
      components.push({
        productName: item.label,
        name: item.label,
        variant: item.size ? item.size : undefined,
        quantity: item.qty || 1,
      });
    }
  }
  return components;
}

/* --------------------------------- Store ---------------------------------- */

const DEALS_KEY = 'pos:deals';
type Updater<T> = T | ((prev: T) => T);

let deals: PosDeal[] = DEFAULT_DEALS;
let hydrated = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((cb) => cb());
}

function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const raw = window.localStorage.getItem(DEALS_KEY);
    if (raw) deals = normalizeDeals(JSON.parse(raw));
  } catch {
    /* ignore malformed storage */
  }
  window.addEventListener('storage', (e) => {
    if (e.key === DEALS_KEY && e.newValue) {
      try {
        deals = normalizeDeals(JSON.parse(e.newValue));
        emit();
      } catch {
        /* ignore */
      }
    }
  });
  emit();
}

function persist() {
  try {
    window.localStorage.setItem(DEALS_KEY, JSON.stringify(deals));
  } catch {
    /* ignore quota / privacy-mode errors */
  }
}

const resolve = <T,>(u: Updater<T>, prev: T): T =>
  typeof u === 'function' ? (u as (p: T) => T)(prev) : u;

/** The single writer of deal data — used by the admin Combos screen. */
export function setDeals(u: Updater<PosDeal[]>) {
  deals = resolve(u, deals);
  persist();
  emit();
}

/** Next free numeric deal id (kept above the shipped catalog ids). */
export function nextDealId(): number {
  return deals.reduce((max, d) => Math.max(max, d.id), 45) + 1;
}

/** Next D-## code, derived from the current highest numbered code. */
function nextDealCode(): string {
  const n = deals.reduce((max, d) => {
    const m = /^D-(\d+)$/.exec(d.code);
    return m ? Math.max(max, Number(m[1])) : max;
  }, 0);
  return `D-${String(n + 1).padStart(2, '0')}`;
}

/** Create a new deal and append it. Returns the created record. */
export function addDeal(input: {
  name: string;
  price: number;
  description: string;
  items: DealItem[];
  image?: string;
}): PosDeal {
  const deal: PosDeal = {
    id: nextDealId(),
    code: nextDealCode(),
    name: input.name,
    price: input.price,
    description: input.description,
    items: input.items,
    ...(input.image ? { image: input.image } : {}),
  };
  setDeals((prev) => [...prev, deal]);
  return deal;
}

/** Patch an existing deal by id. */
export function updateDeal(
  id: number,
  patch: Partial<Omit<PosDeal, 'id' | 'code'>>,
) {
  setDeals((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
}

/** Remove a deal by id. */
export function removeDeal(id: number) {
  setDeals((prev) => prev.filter((d) => d.id !== id));
}

/**
 * Re-slug a category across every deal when a category is renamed: rewrites any
 * `optionCategories` entry equal to `from` to `to`, so deal choices stay wired
 * to the renamed category. Goes through `setDeals`, so it persists and emits the
 * same store event the rest of the deals store uses — matching the products
 * re-slug the Categories screen already performs on delete-reassign.
 */
export function reslugDealCategory(from: string, to: string) {
  if (from === to) return;
  setDeals((prev) =>
    prev.map((d) => ({
      ...d,
      items: d.items.map((item) =>
        item.optionCategories?.includes(from)
          ? {
              ...item,
              optionCategories: item.optionCategories.map((c) =>
                c === from ? to : c,
              ),
            }
          : item,
      ),
    })),
  );
}

/**
 * Cascade a product rename into every deal: deals reference products by their
 * catalog NAME (`item.label`), so an admin rename would otherwise leave a dead
 * label inside each deal. Choice items (`choice: true`) resolve their options
 * live from product categories, so only plain label items are rewritten.
 * Case-insensitive on the old name.
 */
export function renameProductInDeals(from: string, to: string) {
  const fromKey = (from ?? '').trim().toLowerCase();
  const toName = (to ?? '').trim();
  if (!fromKey || !toName || fromKey === toName.toLowerCase()) return;
  setDeals((prev) =>
    prev.map((d) => ({
      ...d,
      items: d.items.map((item) =>
        !item.choice && item.label.trim().toLowerCase() === fromKey
          ? { ...item, label: toName }
          : item,
      ),
    })),
  );
}

/**
 * Cascade a product delete into every deal: drop the dead plain-label item
 * from each deal (choice items stay — they resolve live from categories).
 * Deals left with zero items are removed entirely: an empty combo can never
 * be built at the till, so keeping it would only render a dead tile.
 */
export function removeProductFromDeals(productName: string) {
  const key = (productName ?? '').trim().toLowerCase();
  if (!key) return;
  setDeals((prev) =>
    prev
      .map((d) => ({
        ...d,
        items: d.items.filter(
          (item) => item.choice || item.label.trim().toLowerCase() !== key,
        ),
      }))
      .filter((d) => d.items.length > 0),
  );
}

/* ---------------------------- Id-based helpers ---------------------------- */
// Backwards-compatible, snapshot-reading helpers the cashier calls by deal id.

const dealById = (id: number): PosDeal | undefined => deals.find((d) => d.id === id);

/** Items that make up a deal (empty for an unknown id). */
export function getDealItems(dealId: number): DealItem[] {
  return dealById(dealId)?.items ?? [];
}

/** The ordered at-till choice pickers for a deal. */
export function dealChoiceSlots(dealId: number): ChoiceSlot[] {
  return choiceSlotsOfItems(getDealItems(dealId));
}

/** Total at-till choices in a deal (drives the number of pickers at the till). */
export function dealChoiceCount(dealId: number): number {
  return choiceCountOfItems(getDealItems(dealId));
}
/** @deprecated Use dealChoiceCount. Kept for backwards compatibility. */
export const dealPizzaCount = dealChoiceCount;

/** Total physical items in a deal. */
export function dealItemCount(dealId: number): number {
  return itemCountOfItems(getDealItems(dealId));
}

/** Itemized content lines for a deal, substituting the chosen options. */
export function buildDealLines(dealId: number, choices: string[]): string[] {
  return buildLinesFromItems(getDealItems(dealId), choices);
}

/** Structured components for a deal, resolving chosen options and variants for recipe resolution. */
export function buildDealComponents(dealId: number, choices: string[]): DealComponent[] {
  return buildComponentsFromItems(getDealItems(dealId), choices);
}

/** Human-readable catalog contents for a deal (no option chosen). */
export function dealContentLines(dealId: number): string[] {
  return contentLinesOfItems(getDealItems(dealId));
}

/** The deals sold at the till, shaped as POS catalog products for the grid. */
export function getDeals(): PosProduct[] {
  return deals.map((d) => ({
    id: d.id,
    name: d.name,
    category: 'deals',
    price: d.price,
    description: d.description,
  }));
}

/* --------------------------------- Hooks ---------------------------------- */

const getSnapshot = () => deals;
const getServerSnapshot = () => DEFAULT_DEALS;

function subscribe(cb: () => void) {
  hydrate();
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Read-only, reactive list of all deals (till + admin share this). */
export function usePosDeals(): PosDeal[] {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
