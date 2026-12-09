'use client';

// Shared POS product catalog.
//
// Single source of truth for the products sold at the till. Both the Cashier
// screen (which renders these as the product tiles) and the admin Catalog →
// Products screen read from the same live store, so the two never drift: the
// categories and products shown in the catalog are the same ones the cashier
// actually sells.
//
// There is no shipped menu. The store starts empty on a fresh device and stays
// empty until the owner adds products in Catalog → Products; the till then sells
// exactly what was entered — no invented items, prices, variants or photos.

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
// sells. Starts empty on a fresh device and is written only by real entries in
// Catalog → Products, then persisted so those edits win on every later load.
// Same tiny external-store shape as the deals and categories stores, consumed
// through `useSyncExternalStore`.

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
  /** Undefined means not reviewed; an empty array is an explicitly reviewed list. */
  allergenNames?: string[];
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

// An empty till by design: nothing is sold until the owner enters their menu.
const DEFAULT_CATALOG_PRODUCTS: CatalogProduct[] = [];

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
      // First run on this device: persist the (empty) managed list so later
      // writes are the only things that ever populate it.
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
