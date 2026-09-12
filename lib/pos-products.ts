'use client';

// Shared POS product catalog.
//
// Single source of truth for the products sold at the till. Both the Cashier
// screen (which renders these as the product tiles) and the admin Catalog →
// Products screen read from this exact list, so the two never drift: the
// categories and products shown in the catalog are the same ones the cashier
// actually sells.
//
// `POS_PRODUCTS` below is the immutable SEED. The live, editable catalog lives
// in the store at the bottom of this file (`usePosCatalogProducts`): the admin
// Products screen writes to it and the cashier reads Active products from it,
// so a product added, edited, priced or deactivated in admin flows to the till
// live (persisted to localStorage, synced across tabs) — exactly like the
// shared categories and deals stores work.

import { useSyncExternalStore } from 'react';

export interface PosProductVariant {
  label: string;
  price: number;
}

export interface PosProduct {
  id: number;
  name: string;
  category: string;
  price: number;
  description?: string;
  variants?: PosProductVariant[];
}

export const POS_PRODUCTS: PosProduct[] = [
  // Pizzas (size variants)
  { id: 1, name: 'Chicken Tikka', category: 'regular pizza', price: 399, description: 'Spicy tikka chicken  |  Onion & capsicum  |  Mozzarella blend', variants: [{ label: 'Small', price: 399 }, { label: 'Medium', price: 799 }, { label: 'Large', price: 1149 }, { label: 'X-Large', price: 1599 }] },
  { id: 2, name: 'Chicken Fajita', category: 'regular pizza', price: 399, description: 'Fajita-marinated chicken  |  Bell peppers  |  Tangy pizza sauce', variants: [{ label: 'Small', price: 399 }, { label: 'Medium', price: 799 }, { label: 'Large', price: 1149 }, { label: 'X-Large', price: 1599 }] },
  { id: 3, name: 'Chicken Supreme', category: 'regular pizza', price: 399, description: 'Loaded chicken & veg  |  Olives & mushrooms  |  Extra cheese', variants: [{ label: 'Small', price: 399 }, { label: 'Medium', price: 799 }, { label: 'Large', price: 1149 }, { label: 'X-Large', price: 1599 }] },
  { id: 4, name: 'Cheese Lover', category: 'regular pizza', price: 399, description: 'Triple cheese layers  |  Creamy mozzarella  |  Golden baked crust', variants: [{ label: 'Small', price: 399 }, { label: 'Medium', price: 799 }, { label: 'Large', price: 1149 }, { label: 'X-Large', price: 1599 }] },
  { id: 5, name: 'Vegi Lover', category: 'regular pizza', price: 399, description: 'Fresh garden veggies  |  Corn & olives  |  Light cheese topping', variants: [{ label: 'Small', price: 399 }, { label: 'Medium', price: 799 }, { label: 'Large', price: 1149 }, { label: 'X-Large', price: 1599 }] },
  { id: 6, name: 'Malai Boti', category: 'special pizza', price: 449, description: 'Creamy malai boti  |  Rich white sauce  |  Coriander finish', variants: [{ label: 'Small', price: 449 }, { label: 'Medium', price: 899 }, { label: 'Large', price: 1349 }, { label: 'X-Large', price: 1950 }] },
  { id: 7, name: 'Behari Kabab', category: 'special pizza', price: 449, description: 'Smoky behari kabab  |  Spiced onions  |  Melted cheese top', variants: [{ label: 'Small', price: 449 }, { label: 'Medium', price: 899 }, { label: 'Large', price: 1349 }, { label: 'X-Large', price: 1999 }] },
  { id: 8, name: 'Chicken Cheese Stuffer', category: 'special pizza', price: 999, description: 'Cheese-stuffed crust  |  Tender chicken  |  Double mozzarella', variants: [{ label: 'Medium', price: 999 }, { label: 'Large', price: 1449 }, { label: 'X-Large', price: 2099 }] },
  { id: 9, name: 'Kabab Stuffer', category: 'special pizza', price: 999, description: 'Kabab-filled crust  |  Bold spices  |  Gooey cheese center', variants: [{ label: 'Medium', price: 999 }, { label: 'Large', price: 1449 }, { label: 'X-Large', price: 2099 }] },
  { id: 10, name: 'Brothers Special', category: 'special pizza', price: 449, description: 'Signature meat mix  |  House special sauce  |  Loaded cheese', variants: [{ label: 'Small', price: 449 }, { label: 'Medium', price: 999 }, { label: 'Large', price: 1449 }, { label: 'X-Large', price: 2099 }] },
  { id: 11, name: 'Crown Crust', category: 'special pizza', price: 999, description: 'Crown ring crust  |  Chicken & cheese pockets  |  Rich toppings', variants: [{ label: 'Medium', price: 999 }, { label: 'Large', price: 1449 }, { label: 'X-Large', price: 2099 }] },
  { id: 12, name: 'Shaigas', category: 'special pizza', price: 1099, description: 'Premium loaded pizza  |  Mixed toppings  |  Extra cheese overload', variants: [{ label: 'Medium', price: 1099 }, { label: 'Large', price: 1599 }, { label: 'X-Large', price: 2299 }] },
  // Burgers
  { id: 13, name: 'Zinger Burger', category: 'burger', price: 299, description: 'Crispy zinger fillet  |  Fresh lettuce  |  Creamy mayo bun' },
  { id: 14, name: 'Petty Burger', category: 'burger', price: 249, description: 'Juicy chicken patty  |  Classic sauces  |  Soft toasted bun' },
  { id: 15, name: 'Tower Burger', category: 'burger', price: 499, description: 'Double stacked fillets  |  Cheese & hash brown  |  Loaded tower' },
  { id: 16, name: 'Jambo Burger', category: 'burger', price: 399, description: 'Extra large patty  |  Melting cheese  |  Signature sauce' },
  // Shawarmas
  { id: 17, name: 'Chicken Shawarma', category: 'shawarma', price: 189, description: 'Shredded chicken  |  Garlic mayo  |  Wrapped in pita' },
  { id: 18, name: 'Zinger Shawarma', category: 'shawarma', price: 249, description: 'Crispy zinger strips  |  Spicy sauce  |  Soft rumali wrap' },
  { id: 19, name: 'Malai Boti Shawarma', category: 'shawarma', price: 299, description: 'Creamy malai boti  |  Fresh salad  |  Garlic drizzle' },
  { id: 20, name: 'Pizza Shawarma', category: 'shawarma', price: 299, description: 'Cheesy pizza filling  |  Chicken & sauce  |  Grilled wrap' },
  { id: 21, name: 'Chicken Paratha', category: 'paratha', price: 249, description: 'Chicken chunks  |  Flaky paratha roll  |  Tangy chutney' },
  { id: 22, name: 'Zinger Paratha', category: 'paratha', price: 299, description: 'Zinger fillet  |  Crispy paratha  |  Creamy sauce' },
  { id: 23, name: 'Zinger Platter', category: 'platter', price: 399, description: 'Zinger pieces  |  Fries & bun  |  Dips on the side' },
  { id: 24, name: 'Chicken Platter', category: 'platter', price: 299, description: 'Grilled chicken  |  Rice or fries  |  Salad & sauce' },
  // Appetizers (piece variants)
  { id: 25, name: 'Hot & Crispy Wings', category: 'appetizer', price: 299, description: 'Fiery crispy wings  |  Bold spice coating  |  Served hot', variants: [{ label: '5 piece', price: 299 }, { label: '10 piece', price: 599 }] },
  { id: 26, name: 'Oven Baked Wings', category: 'appetizer', price: 299, description: 'Oven-roasted wings  |  Smoky glaze  |  Lighter & juicy', variants: [{ label: '5 piece', price: 299 }, { label: '10 piece', price: 599 }] },
  { id: 27, name: 'Nuggets', category: 'appetizer', price: 249, description: 'Golden chicken bites  |  Crunchy coating  |  Dip friendly', variants: [{ label: '5 piece', price: 249 }, { label: '10 piece', price: 449 }] },
  { id: 28, name: 'Hot Shots', category: 'appetizer', price: 299, description: 'Spicy chicken shots  |  Crisp fried  |  Extra kick', variants: [{ label: '5 piece', price: 299 }, { label: '10 piece', price: 599 }] },
  // Fries (portion variants)
  { id: 29, name: 'Regular Fries', category: 'fries', price: 150, description: 'Classic crispy fries  |  Lightly salted  |  Golden & hot', variants: [{ label: 'Half', price: 150 }, { label: 'Full', price: 250 }] },
  { id: 30, name: 'Loaded Fries', category: 'fries', price: 299, description: 'Fries topped high  |  Cheese & chicken  |  Drizzled sauces', variants: [{ label: 'Half', price: 299 }, { label: 'Full', price: 499 }] },
  { id: 31, name: 'Mayo Fries', category: 'fries', price: 199, description: 'Crispy fries  |  Creamy mayo coating  |  Herb sprinkle', variants: [{ label: 'Half', price: 199 }, { label: 'Full', price: 299 }] },
  // Sandwiches
  { id: 32, name: 'Mali Botti', category: 'sandwich', price: 599, description: 'Creamy malai boti  |  Toasted bread  |  Fresh veggies' },
  { id: 33, name: 'Brothers Special Sandwich', category: 'sandwich', price: 649, description: 'Signature filling  |  Grilled & cheesy  |  House sauce' },
  // Pastas (F1 / F2 variants)
  { id: 34, name: 'Creamy Pasta', category: 'pasta', price: 399, description: 'Rich white sauce  |  Tender chicken  |  Herb seasoning', variants: [{ label: 'F1', price: 399 }, { label: 'F2', price: 549 }] },
  { id: 35, name: 'Flaming Pasta', category: 'pasta', price: 399, description: 'Spicy red sauce  |  Bold chili kick  |  Chicken chunks', variants: [{ label: 'F1', price: 399 }, { label: 'F2', price: 549 }] },
  { id: 36, name: 'Crunchy Pasta', category: 'pasta', price: 449, description: 'Creamy pasta base  |  Crispy chicken topping  |  Cheesy finish', variants: [{ label: 'F1', price: 449 }, { label: 'F2', price: 599 }] },
  { id: 37, name: 'Kabab Pasta', category: 'pasta', price: 449, description: 'Smoky kabab pieces  |  Creamy sauce  |  Fusion flavor', variants: [{ label: 'F1', price: 449 }, { label: 'F2', price: 599 }] },
  // Rolls
  { id: 38, name: 'Spin Roll', category: 'roll', price: 449, description: 'Crispy chicken spin  |  Rolled in paratha  |  Zesty sauce' },
  { id: 39, name: 'Kabab Roll', category: 'roll', price: 449, description: 'Seekh kabab  |  Onions & chutney  |  Soft paratha wrap' },
  { id: 40, name: 'Spin Roll Platter', category: 'roll', price: 799, description: 'Two spin rolls  |  Fries & dips  |  Full meal platter' },
  // Deals
  { id: 41, name: 'Deal # 1', category: 'deals', price: 849, description: '1 Small pizza  |  1 Zinger burger  |  1 Drink' },
  { id: 42, name: 'Deal # 2', category: 'deals', price: 1249, description: '1 Medium pizza  |  2 Burgers  |  1.5L Drink' },
  { id: 43, name: 'Deal # 3', category: 'deals', price: 1449, description: '1 Large pizza  |  5 Wings  |  1.5L Drink' },
  { id: 44, name: 'Deal # 4', category: 'deals', price: 1749, description: '2 Medium pizzas  |  Loaded fries  |  1.5L Drink' },
  { id: 45, name: 'Deal # 5', category: 'deals', price: 2349, description: '1 X-Large pizza  |  2 Burgers  |  10 Wings & Drink' },
];

/**
 * The distinct variant labels offered by the products in the given categories,
 * in catalog order and de-duplicated. This is what makes a deal's "size" tag
 * variant-aware: a pizza category yields ["Small","Medium","Large","X-Large"],
 * a pasta category yields ["F1","F2"], wings yield ["5 piece","10 piece"], and
 * fries yield ["Half","Full"] — so the deal editor can show the right sizes for
 * whatever product type the choice draws its flavours from.
 *
 * Reads the live, editable catalog (`catalog`, defaulting to the shared store
 * snapshot) rather than the frozen seed, so admin variant edits flow through.
 */
export function variantLabelsForCategories(
  categories: string[],
  catalog: PosProduct[] = catalogProductsSnapshot(),
): string[] {
  const seen: string[] = [];
  for (const p of catalog) {
    if (!categories.includes(p.category)) continue;
    for (const v of p.variants ?? []) {
      if (!seen.includes(v.label)) seen.push(v.label);
    }
  }
  return seen;
}

/**
 * Ordered list of unique product categories, as they appear in the live catalog
 * (defaults to the shared store snapshot so admin-added categories show up).
 */
export function getPosProductCategories(
  catalog: PosProduct[] = catalogProductsSnapshot(),
): string[] {
  const seen: string[] = [];
  for (const p of catalog) {
    if (!seen.includes(p.category)) seen.push(p.category);
  }
  return seen;
}

/**
 * Number of sellable products a single product contributes: every variant
 * counts as its own product (e.g. a pizza with 4 sizes = 4), and a product
 * without variants counts as 1. This is the exact rule the Catalog → Products
 * "Total Products" KPI uses, so keep it as the single definition.
 */
export function productUnitCount(p: PosProduct): number {
  return p.variants?.length || 1;
}

/**
 * Variant-inclusive product count per category, keyed by the lowercase category
 * slug (matching `PosProduct.category`). `deals` are excluded because they are
 * bundles managed on the Combos screen, not catalog products.
 *
 * Reads the live catalog passed in (defaulting to the shared store snapshot), so
 * the Categories screen's counts reflect products actually assigned right now —
 * pass the full managed list to include inactive products, matching the
 * Products screen's "Total Products" rule.
 */
export function getCategoryProductCounts(
  catalog: PosProduct[] = catalogProductsSnapshot(),
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const p of catalog) {
    if (p.category === 'deals') continue;
    counts[p.category] = (counts[p.category] ?? 0) + productUnitCount(p);
  }
  return counts;
}

/* ---------------------- Live, editable catalog store ---------------------- */
//
// The single source of truth for the products the admin manages and the till
// sells. Seeded from POS_PRODUCTS (deals excluded — those are bundles managed
// on the Combos screen and live in the deals store), then persisted so admin
// edits win after first run. Same tiny external-store shape as the deals and
// categories stores, consumed through `useSyncExternalStore`.

export type CatalogVariant = { label: string; price: number };
export type CatalogStock = 'In Stock' | 'Low' | 'Out';
export type CatalogStatus = 'Active' | 'Inactive';

/**
 * A managed catalog product. This is the exact shape the admin Products screen
 * edits, now promoted to the shared store so the cashier reads the same records.
 */
export interface CatalogProduct {
  id: string;
  name: string;
  category: string;
  price: number;
  cost: number;
  stock: CatalogStock;
  status: CatalogStatus;
  description: string;
  variants: CatalogVariant[];
  image: string;
  /**
   * A purchasable product is bought ready-made and re-sold as-is (e.g. a bottled
   * drink) rather than cooked from raw ingredients. When true, its recipe is
   * built from Purchasable inventory items (finished goods) instead of the
   * ingredient list. Defaults to false — a normal made-to-order product.
   */
  purchasable: boolean;
}

// First-run seed: every shipped non-deal product, mapped to the managed shape.
const DEFAULT_CATALOG_PRODUCTS: CatalogProduct[] = POS_PRODUCTS.filter(
  (p) => p.category !== 'deals',
).map((p) => ({
  id: `P-${String(p.id).padStart(4, '0')}`,
  name: p.name,
  category: p.category,
  price: p.price,
  cost: Math.round(p.price * 0.6),
  stock: 'In Stock',
  status: 'Active',
  description: p.description ?? '',
  variants: (p.variants ?? []).map((v) => ({ ...v })),
  image: `/products/p${p.id}.png?v=11`,
  // Every shipped product is cooked to order; drinks/finished goods can be
  // flipped to purchasable in the admin Products screen.
  purchasable: false,
}));

const CATALOG_PRODUCTS_KEY = 'pos:catalog-products';
type ProductUpdater<T> = T | ((prev: T) => T);

let catalogProducts: CatalogProduct[] = DEFAULT_CATALOG_PRODUCTS;
let productsHydrated = false;
const productListeners = new Set<() => void>();
const emitProducts = () => productListeners.forEach((cb) => cb());

function hydrateProducts() {
  if (productsHydrated || typeof window === 'undefined') return;
  productsHydrated = true;
  try {
    const raw = window.localStorage.getItem(CATALOG_PRODUCTS_KEY);
    if (raw) {
      catalogProducts = JSON.parse(raw);
    } else {
      // First run on this device: persist the seed so it becomes the managed list.
      window.localStorage.setItem(CATALOG_PRODUCTS_KEY, JSON.stringify(catalogProducts));
    }
  } catch {
    /* ignore malformed storage */
  }
  // Live cross-tab sync: reflect edits made in another tab immediately.
  window.addEventListener('storage', (e) => {
    if (e.key === CATALOG_PRODUCTS_KEY && e.newValue) {
      try {
        catalogProducts = JSON.parse(e.newValue);
        emitProducts();
      } catch {
        /* ignore */
      }
    }
  });
  emitProducts();
}

function persistProducts() {
  try {
    window.localStorage.setItem(CATALOG_PRODUCTS_KEY, JSON.stringify(catalogProducts));
  } catch {
    /* ignore quota / privacy-mode errors */
  }
}

const resolveProducts = <T,>(u: ProductUpdater<T>, prev: T): T =>
  typeof u === 'function' ? (u as (p: T) => T)(prev) : u;

/** The single writer of catalog data — used by the admin Products screen. */
export function setCatalogProducts(u: ProductUpdater<CatalogProduct[]>) {
  catalogProducts = resolveProducts(u, catalogProducts);
  persistProducts();
  emitProducts();
}

/** Prepend a new product, guaranteeing a unique id even on rapid double-adds. */
export function addCatalogProduct(product: CatalogProduct) {
  setCatalogProducts((prev) => {
    const id = prev.some((p) => p.id === product.id) ? `P-${Date.now()}` : product.id;
    return [{ ...product, id }, ...prev];
  });
}

/** Patch an existing product by id. */
export function updateCatalogProduct(product: CatalogProduct) {
  setCatalogProducts((prev) => prev.map((p) => (p.id === product.id ? product : p)));
}

/** Remove a product by id. */
export function removeCatalogProduct(id: string) {
  setCatalogProducts((prev) => prev.filter((p) => p.id !== id));
}

/**
 * The products the cashier till sells: only Active catalog products, mapped to
 * the till's `PosProduct` shape. A product marked Inactive in admin disappears
 * from the till; flipped back to Active it reappears — no redeploy. The uploaded
 * `image` is carried through so admin product art shows on the till tile, and
 * variants are preserved verbatim so the size/portion pickers behave unchanged.
 */
export function activePosProducts(
  list: CatalogProduct[],
): (PosProduct & { image?: string })[] {
  return list
    .filter((p) => p.status === 'Active')
    .map((p) => ({
      id: Number(p.id.replace(/\D/g, '')) || 0,
      name: p.name,
      category: p.category,
      price: p.price,
      description: p.description,
      variants: p.variants.length ? p.variants.map((v) => ({ ...v })) : undefined,
      image: p.image || undefined,
    }));
}

const getProductsSnapshot = () => catalogProducts;
const getProductsServerSnapshot = () => DEFAULT_CATALOG_PRODUCTS;

function subscribeProducts(cb: () => void) {
  hydrateProducts();
  productListeners.add(cb);
  return () => productListeners.delete(cb);
}

/** Read-only, reactive list of ALL catalog products (Active and Inactive). */
export function usePosCatalogProducts(): CatalogProduct[] {
  return useSyncExternalStore(subscribeProducts, getProductsSnapshot, getProductsServerSnapshot);
}

/**
 * Non-reactive snapshot of the live catalog in the till's `PosProduct` shape:
 * the shared, editable catalog's Active products (deals excluded — those live
 * in the deals store). This is the single accessor the catalog helpers above
 * and the deal option-sourcing read, so an admin product added, renamed,
 * repriced, re-varianted or deactivated flows everywhere the frozen
 * `POS_PRODUCTS` seed used to be read. Hydrates on first client call and falls
 * back to the seed on the server, matching `usePosCatalogProducts`.
 */
export function catalogProductsSnapshot(): PosProduct[] {
  hydrateProducts();
  return activePosProducts(catalogProducts).map((p) => ({
    id: p.id,
    name: p.name,
    category: p.category,
    price: p.price,
    description: p.description,
    variants: p.variants,
  }));
}
