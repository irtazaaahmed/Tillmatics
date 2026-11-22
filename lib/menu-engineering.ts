// Menu engineering — what actually sold, scored on the two axes the discipline uses.
//
//   popularity        units sold in the window the banner is showing
//   contribution      realized selling price − what ONE plate costs TODAY
//
// A plate is costed live: where the product has a recipe, its ingredient lines are
// priced at the FIFO lot that would be drawn next (the same costing the Recipes
// builder uses, through the inventory store's own helpers), and where it has none,
// the product's own cost field is used. `costSource` says which one each row got,
// because the two are not the same claim.
//
// The quadrant split is the classic median cross. Medians are taken over SOLD items
// only: an item that never sold in the window still gets a row, but it sits in a
// tail with no verdict so it cannot drag the cross toward zero.

import {
  fifoNextUnitCost,
  recipeFor,
  recipeUnitDivisor,
  type InventoryItem,
  type InventoryRecipe,
  type ItemBatch,
} from '@/lib/inventory-store';
import type { CatalogProduct } from '@/lib/pos-products';
import type { PosOrder } from '@/lib/pos-store';

export type MenuVerdict = 'star' | 'puzzle' | 'plowhorse' | 'dog';
export type MenuCostSource = 'recipe' | 'product' | 'none';

export interface MenuRow {
  key: string;
  name: string;
  variant: string;
  category: string;
  units: number;
  revenue: number;
  /** Per-unit selling price realized in the window (revenue / units). */
  price: number;
  /** Per-unit plate cost. */
  plateCost: number;
  costSource: MenuCostSource;
  /** Per-unit contribution: price - plateCost. */
  margin: number;
  verdict: MenuVerdict | null;
  sold: boolean;
}

export interface MenuReport {
  rows: MenuRow[];
  medians: { units: number; margin: number };
  counts: Record<MenuVerdict, number>;
  totals: {
    units: number;
    revenue: number;
    cost: number;
    margin: number;
    /** Revenue sitting in the Dog quadrant — the sales a drop would take with it. */
    dogRevenue: number;
    /** Sold revenue the cross could not score, because no cost is on file for it. */
    uncostedRevenue: number;
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/* ------------------------------ presentation ------------------------------ */

// The verdict words, colours and actions live here because two surfaces print
// them — the Overview quadrant plot and the Catalog ▸ Menu table — and a chip
// that disagrees with the dot it came from is a bug nobody can see.

export type MenuVerdictKey = MenuVerdict | 'no-sales' | 'no-cost';

export const MENU_VERDICTS: Record<
  MenuVerdictKey,
  { label: string; chip: string; dot: string; action: string }
> = {
  star: {
    label: 'Star',
    chip: 'bg-emerald-700',
    dot: '#10b981',
    action: 'Keep and push it — a price test is safe here.',
  },
  puzzle: {
    label: 'Puzzle',
    chip: 'bg-amber-700',
    dot: '#f59e0b',
    action: 'Pays well, sells rarely — better placement and a description.',
  },
  plowhorse: {
    label: 'Plowhorse',
    chip: 'bg-gray-900',
    dot: '#000000',
    action: 'Sells often on a thin margin — reprice it or trim the plate.',
  },
  dog: {
    label: 'Dog',
    chip: 'bg-red-600',
    dot: '#dc2626',
    action: 'Neither popular nor profitable — drop it or rework the recipe.',
  },
  'no-sales': {
    label: 'No sales',
    chip: 'bg-gray-600',
    dot: '#a3a3a3',
    action: 'Nothing sold in this period, so there is nothing to score.',
  },
  'no-cost': {
    label: 'No cost',
    chip: 'bg-gray-600',
    dot: '#a3a3a3',
    action: 'Sells, but no recipe or product cost is on file — cost it to score it.',
  },
};

/** The two unlabelled cases look alike in the table but mean different things. */
export const menuPresentation = (row: MenuRow) =>
  row.verdict ? MENU_VERDICTS[row.verdict] : row.sold ? MENU_VERDICTS['no-cost'] : MENU_VERDICTS['no-sales'];

export const MENU_VERDICT_ORDER: MenuVerdict[] = ['star', 'puzzle', 'plowhorse', 'dog'];

export const MENU_COST_NOTE: Record<MenuCostSource, string> = {
  recipe: 'costed from recipe',
  product: 'costed from product cost',
  none: 'no cost on file',
};

/* --------------------------------- maths --------------------------------- */

const norm = (s: string) => (s ?? '').trim().toLowerCase();

/** Median of a number list; 0 for an empty one. Even counts average the middle pair. */
export function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * What one plate of `name`/`variant` costs right now, and which source answered.
 * A recipe wins: its ingredient lines are costed at the next FIFO lot and converted
 * out of the bulk unit (kg / ltr items are measured in g / ml inside a recipe).
 */
export function plateCostFor(
  name: string,
  variant: string,
  products: CatalogProduct[],
  recipes: InventoryRecipe[],
  items: InventoryItem[],
  batches: ItemBatch[],
): { cost: number; source: MenuCostSource } {
  const recipe = recipeFor(recipes, name, variant);
  if (recipe) {
    const byId = new Map(items.map((i) => [i.id, i]));
    const cost = recipe.lines.reduce((sum, line) => {
      const item = byId.get(line.itemId);
      if (!item) return sum;
      const perBulkUnit = fifoNextUnitCost(batches, line.itemId, item.unitCost);
      return sum + (perBulkUnit / recipeUnitDivisor(item.unit)) * line.qty;
    }, 0);
    return { cost: round2(cost), source: 'recipe' };
  }
  const wanted = norm(name);
  const product = products.find((p) => norm(p.name) === wanted);
  if (product) return { cost: product.cost, source: 'product' };
  return { cost: 0, source: 'none' };
}

/**
 * Score the orders. `orders` is already the window the banner selected; cancelled
 * tickets are dropped here so a killed order never counts as a sale.
 */
export function computeMenuEngineering(
  orders: PosOrder[],
  catalog: {
    products: CatalogProduct[];
    recipes: InventoryRecipe[];
    items: InventoryItem[];
    batches: ItemBatch[];
  },
): MenuReport {
  const { products, recipes, items, batches } = catalog;
  type Tally = { name: string; variant: string; category: string; units: number; revenue: number };
  const tallies = new Map<string, Tally>();

  for (const order of orders) {
    if (order.status === 'CANCELLED') continue;
    for (const line of order.items ?? []) {
      const name = (line.name ?? '').trim();
      if (!name) continue;
      const variant = (line.variant ?? '').trim();
      const key = `${norm(name)}|${norm(variant)}`;
      const cur: Tally = tallies.get(key) ?? {
        name,
        variant,
        category: (line.category ?? '').trim(),
        units: 0,
        revenue: 0,
      };
      const qty = line.quantity || 0;
      cur.units += qty;
      cur.revenue += line.total ?? (line.price || 0) * qty;
      if (!cur.category && line.category) cur.category = line.category.trim();
      tallies.set(key, cur);
    }
  }

  const sold: MenuRow[] = [...tallies.values()].map((t) => {
    const price = t.units > 0 ? round2(t.revenue / t.units) : 0;
    const { cost, source } = plateCostFor(t.name, t.variant, products, recipes, items, batches);
    return {
      key: `${norm(t.name)}|${norm(t.variant)}`,
      name: t.name,
      variant: t.variant,
      category: t.category,
      units: t.units,
      revenue: round2(t.revenue),
      price,
      plateCost: cost,
      costSource: source,
      margin: round2(price - cost),
      verdict: null,
      sold: true,
    };
  });

  // The tail: an active product with no sale anywhere in the window. Keyed by name,
  // so a product whose SMALL size sold is not re-listed for its large size.
  const soldNames = new Set(sold.map((r) => norm(r.name)));
  const tail: MenuRow[] = products
    .filter((p) => p.status === 'Active' && !soldNames.has(norm(p.name)))
    .map((p) => {
      const { cost, source } = plateCostFor(p.name, '', products, recipes, items, batches);
      return {
        key: `${norm(p.name)}|`,
        name: p.name,
        variant: '',
        category: p.category,
        units: 0,
        revenue: 0,
        price: p.price,
        plateCost: cost,
        costSource: source,
        margin: round2(p.price - cost),
        verdict: null,
        sold: false,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  // An item with no recipe and no product record cannot be scored: its "margin"
  // would be its entire price. It is still listed, but it stays off the cross and
  // off the money totals, and its revenue is reported separately.
  const scored = sold.filter((r) => r.costSource !== 'none');
  const uncosted = sold.filter((r) => r.costSource === 'none');

  const medians = {
    units: medianOf(scored.map((r) => r.units)),
    margin: medianOf(scored.map((r) => r.margin)),
  };

  for (const r of scored) {
    const popular = r.units >= medians.units;
    const profitable = r.margin >= medians.margin;
    r.verdict = popular
      ? profitable
        ? 'star'
        : 'plowhorse'
      : profitable
        ? 'puzzle'
        : 'dog';
  }

  scored.sort((a, b) => b.units - a.units || b.revenue - a.revenue);
  uncosted.sort((a, b) => b.units - a.units || b.revenue - a.revenue);

  const counts: Record<MenuVerdict, number> = { star: 0, puzzle: 0, plowhorse: 0, dog: 0 };
  for (const r of scored) if (r.verdict) counts[r.verdict] += 1;

  const units = scored.reduce((s, r) => s + r.units, 0);
  const revenue = round2(scored.reduce((s, r) => s + r.revenue, 0));
  const cost = round2(scored.reduce((s, r) => s + r.plateCost * r.units, 0));
  const dogRevenue = round2(
    scored.filter((r) => r.verdict === 'dog').reduce((s, r) => s + r.revenue, 0),
  );

  return {
    rows: [...scored, ...uncosted, ...tail],
    medians,
    counts,
    totals: {
      units,
      revenue,
      cost,
      margin: round2(revenue - cost),
      dogRevenue,
      uncostedRevenue: round2(uncosted.reduce((s, r) => s + r.revenue, 0)),
    },
  };
}
