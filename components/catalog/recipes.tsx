'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChefHat, Boxes, Percent, DollarSign, Search, ChevronDown, Plus, Check, Save } from 'lucide-react';
import { Panel, StatCard } from '@/components/reports/report-ui';
import { getCurrency } from '@/lib/pos-store';
import {
  useInventoryItems,
  useRecipes,
  useBatches,
  saveRecipe,
  recipeFor,
  fifoNextUnitCost,
  fifoDrawCost,
  type InventoryItem,
  type ItemBatch,
  type InventoryRecipe,
  type ItemUnit,
} from '@/lib/inventory-store';

/* ------------------------------- Helpers ------------------------------- */

// Exact rupee formatting (keeps up to 2 decimals) so the auto-calculated
// costs stay transparent down to the paisa.
const rs = (n: number) =>
  `${getCurrency().symbol} ${n.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

// Items are stored in bulk (e.g. a price per kg / per ltr). A recipe measures
// them in a smaller "recipe unit" — grams for kg, millilitres for ltr — and we
// derive the cost of that recipe unit from the bulk unit cost.
const UNIT_MAP: Record<ItemUnit, { recipeUnit: string; divisor: number; step: number }> = {
  kg: { recipeUnit: 'g', divisor: 1000, step: 10 },
  ltr: { recipeUnit: 'ml', divisor: 1000, step: 10 },
  L: { recipeUnit: 'ml', divisor: 1000, step: 10 },
  other: { recipeUnit: 'other', divisor: 1, step: 1 },
  g: { recipeUnit: 'g', divisor: 1, step: 10 },
  ml: { recipeUnit: 'ml', divisor: 1, step: 10 },
  pcs: { recipeUnit: 'pcs', divisor: 1, step: 1 },
  box: { recipeUnit: 'box', divisor: 1, step: 1 },
  pack: { recipeUnit: 'pack', divisor: 1, step: 1 },
  mg: { recipeUnit: 'mg', divisor: 1, step: 100 },
  oz: { recipeUnit: 'oz', divisor: 1, step: 1 },
  lb: { recipeUnit: 'lb', divisor: 1, step: 1 },
  gal: { recipeUnit: 'gal', divisor: 1, step: 1 },
  floz: { recipeUnit: 'floz', divisor: 1, step: 1 },
  dozen: { recipeUnit: 'dozen', divisor: 1, step: 1 },
  bottle: { recipeUnit: 'bottle', divisor: 1, step: 1 },
  can: { recipeUnit: 'can', divisor: 1, step: 1 },
  jar: { recipeUnit: 'jar', divisor: 1, step: 1 },
  bag: { recipeUnit: 'bag', divisor: 1, step: 1 },
  roll: { recipeUnit: 'roll', divisor: 1, step: 1 },
  sheet: { recipeUnit: 'sheet', divisor: 1, step: 1 },
  bunch: { recipeUnit: 'bunch', divisor: 1, step: 1 },
  tray: { recipeUnit: 'tray', divisor: 1, step: 1 },
  crate: { recipeUnit: 'crate', divisor: 1, step: 1 },
  portion: { recipeUnit: 'portion', divisor: 1, step: 1 },
};

/**
 * Recipe-unit metadata for an item, with cost derived FIFO (the price of the
 * lot that would be consumed next) rather than a whole-stock average, so a
 * recipe is always costed at what the *next* plate actually pulls off the
 * shelf. `batches` is the live ledger; when an item has no open lot we fall
 * back to its stored unit cost.
 */
function measureFor(
  item: InventoryItem,
  batches: ItemBatch[],
): { recipeUnit: string; divisor: number; costPerRecipeUnit: number; step: number } {
  const m = UNIT_MAP[item.unit];
  const nextBulkCost = fifoNextUnitCost(batches, item.id, item.unitCost);
  return {
    recipeUnit: m.recipeUnit,
    divisor: m.divisor,
    costPerRecipeUnit: nextBulkCost / m.divisor,
    step: m.step,
  };
}

/* ------------------------------ Component ------------------------------ */

export type RecipeSeed = {
  name: string;
  price: number;
  /** The product's variants (sizes/options); each gets its OWN recipe. */
  variants?: { label: string; price: number }[];
  /**
   * When true the seeded product is purchasable (bought ready-made), so the
   * builder sources Purchasable inventory items (finished goods) instead of raw
   * ingredients. Defaults to a normal made-to-order product.
   */
  purchasable?: boolean;
};

export default function Recipes({
  seed,
  showKpis = true,
  fillHeight = false,
}: { seed?: RecipeSeed | null; showKpis?: boolean; fillHeight?: boolean } = {}) {
  const items = useInventoryItems();
  const recipes = useRecipes();
  const batches = useBatches();

  const [name, setName] = useState('');
  const [linkedProduct, setLinkedProduct] = useState('');
  // The product variant (size/option) this recipe is being built for. Each
  // variant keeps its OWN ingredient lines, so switching the variant loads a
  // different saved recipe (or a blank one). '' means a size-less product.
  const [selectedVariant, setSelectedVariant] = useState('');
  const [sellingPrice, setSellingPrice] = useState<number>(0);
  // Id of the persisted recipe currently loaded into the builder (null = new).
  const [recipeId, setRecipeId] = useState<number | null>(null);
  // Signature of the builder state at the moment it was last saved/loaded.
  // When the current state matches this, there is nothing new to save so the
  // Save button is faded until the user edits something again.
  const [savedSig, setSavedSig] = useState<string | null>(null);

  // When the user clicks the chef icon on a product card, the parent passes a
  // seed so we open pre-filled for that product: link it, name the recipe after
  // it, and pre-load its menu price so the margin is meaningful from the start.
  // The variants offered by the seeded product (each gets its own recipe).
  const seedVariants = seed?.variants ?? [];

  const lastSeedRef = useRef<string>('');
  useEffect(() => {
    if (!seed) return;
    const key = `${seed.name}|${seed.price}`;
    if (key === lastSeedRef.current) return;
    lastSeedRef.current = key;

    setLinkedProduct(seed.name);
    // Open on the first variant (if the product has sizes), else the single
    // size-less recipe. `openVariant` loads that variant's saved recipe or a
    // blank builder pre-filled with the product name and that variant's price.
    const first = seed.variants && seed.variants.length ? seed.variants[0] : null;
    openVariant(seed.name, first?.label ?? '', first?.price ?? seed.price);
  }, [seed, recipes]);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All Categories');
  const [categoryOpen, setCategoryOpen] = useState(false);
  // Map of inventory itemId -> quantity in its recipe unit.
  const [lines, setLines] = useState<Record<number, number>>({});

  // A purchasable product is re-sold as-is, so its recipe is composed of
  // Purchasable inventory items (finished goods). A normal made-to-order
  // product is composed of Ingredient items — the behavior "as it is".
  const purchasableMode = !!seed?.purchasable;

  const categories = useMemo(() => {
    const wantType: 'Purchasable' | 'Ingredient' = purchasableMode ? 'Purchasable' : 'Ingredient';
    const inScope = items.filter((i) => i.itemType === wantType);
    return ['All Categories', ...Array.from(new Set(inScope.map((i) => i.category)))];
  }, [items, purchasableMode]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const wantType: 'Purchasable' | 'Ingredient' = purchasableMode ? 'Purchasable' : 'Ingredient';
    return items.filter((i) => {
      // Keep an item already used by this recipe visible even if it doesn't
      // match the current type, so a loaded recipe's lines stay editable.
      const inRecipe = lines[i.id] != null;
      const matchesType = i.itemType === wantType || inRecipe;
      const matchesQuery = !q || i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q);
      const matchesCategory = category === 'All Categories' || i.category === category;
      // PO approval gate: only show items approved by a manager/owner.
      // Items already in the recipe remain editable regardless of approval status.
      const isApproved = (i.approvalStatus ?? 'Approved') === 'Approved' || inRecipe;
      // Workflow enforcement (Procurement → Receive Goods → Recipe Builder):
      // a NEW ingredient may only be picked once its goods have been confirmed —
      // i.e. it backs at least one received batch. `receiptStatus` is 'Pending'
      // only for a PO placeholder that still holds 0 on-hand; 'Received',
      // 'Partially Received', or absent (legacy/seed/adjustment lot) all count as
      // confirmed received goods. Items already in the recipe stay visible and
      // editable even if their batches have since been fully consumed.
      const hasReceived = batches.some((b) => b.itemId === i.id && b.receiptStatus !== 'Pending');
      const matchesConfirmedGoods = inRecipe || hasReceived;
      return matchesType && matchesQuery && matchesCategory && isApproved && matchesConfirmedGoods;
    });
  }, [items, batches, query, category, purchasableMode, lines]);


  // The ingredients currently in the recipe, with per-line cost calculated
  // true-FIFO: the recipe quantity is drawn from the oldest open lot(s) first,
  // spilling into the next lot when the oldest runs short, so the line cost is
  // what those exact lots cost — never a whole-stock average. `short` flags a
  // line whose quantity exceeds current stock (costed at the newest lot).
  const recipeLines = useMemo(() => {
    return Object.entries(lines)
      .map(([id, qty]) => {
        const item = items.find((i) => i.id === Number(id));
        if (!item) return null;
        const { recipeUnit, divisor } = measureFor(item, batches);
        // Convert the recipe-unit quantity to the item's bulk unit for drawing.
        const draw = fifoDrawCost(batches, item.id, qty / divisor, item.unitCost);
        const costPerRecipeUnit = qty > 0 ? draw.cost / qty : fifoNextUnitCost(batches, item.id, item.unitCost) / divisor;
        return {
          item,
          qty,
          recipeUnit,
          costPerRecipeUnit,
          lineCost: draw.cost,
          short: draw.shortBy > 0,
        };
      })
      .filter(Boolean) as {
      item: InventoryItem;
      qty: number;
      recipeUnit: string;
      costPerRecipeUnit: number;
      lineCost: number;
      short: boolean;
    }[];
  }, [lines, items, batches]);

  const totalCost = recipeLines.reduce((sum, l) => sum + l.lineCost, 0);
  const margin = sellingPrice > 0 ? Math.round(((sellingPrice - totalCost) / sellingPrice) * 100) : 0;

  // A stable fingerprint of everything a save would persist. Line entries are
  // sorted by id so key ordering never produces a false "unsaved" signal.
  const currentSig = useMemo(() => {
    const sortedLines = Object.entries(lines)
      .map(([id, qty]) => [Number(id), qty] as const)
      .sort((a, b) => a[0] - b[0]);
    return JSON.stringify({ name: name.trim(), linkedProduct: linkedProduct.trim(), variant: selectedVariant.trim(), sellingPrice, lines: sortedLines });
  }, [name, linkedProduct, selectedVariant, sellingPrice, lines]);

  const kpis = [
    { label: 'Ingredients', value: String(recipeLines.length), delta: '', positive: true, hint: 'Items in this recipe', icon: Boxes },
    { label: 'Total Cost', value: rs(totalCost), delta: '', positive: false, hint: 'Sum of ingredient costs', icon: DollarSign },
    { label: 'Selling Price', value: rs(sellingPrice), delta: '', positive: true, hint: 'Menu price for the dish', icon: ChefHat },
    { label: 'Margin', value: `${margin}%`, delta: '', positive: margin >= 0, hint: 'Gross margin per serving', icon: Percent },
  ];

  const addLine = (item: InventoryItem) =>
    setLines((prev) => (prev[item.id] != null ? prev : { ...prev, [item.id]: measureFor(item, batches).step }));

  const setQty = (id: number, qty: number) =>
    setLines((prev) => ({ ...prev, [id]: Number.isFinite(qty) && qty >= 0 ? qty : 0 }));

  const removeLine = (id: number) =>
    setLines((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });

  // Load a persisted recipe back into the builder (product linkage + lines).
  const loadRecipe = (r: InventoryRecipe) => {
    setRecipeId(r.id);
    setName(r.name);
    setLinkedProduct(r.linkedProduct);
    setSelectedVariant(r.variant ?? '');
    setSellingPrice(r.sellingPrice);
    setLines(Object.fromEntries(r.lines.map((l) => [l.itemId, l.qty])));
    // A freshly loaded recipe has nothing unsaved yet.
    const sortedLines = r.lines.map((l) => [l.itemId, l.qty] as const).sort((a, b) => a[0] - b[0]);
    setSavedSig(JSON.stringify({ name: r.name.trim(), linkedProduct: r.linkedProduct.trim(), variant: (r.variant ?? '').trim(), sellingPrice: r.sellingPrice, lines: sortedLines }));
  };

  // Switch the builder to a specific product + variant: load that variant's
  // saved recipe if one exists, otherwise open a blank builder pre-filled with
  // the product name and the variant's price. This is what makes each size
  // carry its OWN ingredient list.
  const openVariant = (productName: string, variant: string, price: number) => {
    const existing = recipeFor(recipes, productName, variant);
    if (existing) {
      loadRecipe(existing);
      return;
    }
    setRecipeId(null);
    setLinkedProduct(productName);
    setSelectedVariant(variant);
    setSellingPrice(price);
    setName(`${productName}${variant ? ` (${variant})` : ''} Recipe`);
    setLines({});
    setSavedSig(null);
  };

  // Clear the builder back to a blank "new recipe" state.
  const resetBuilder = () => {
    setRecipeId(null);
    setName('');
    setLinkedProduct('');
    setSelectedVariant('');
    setSellingPrice(0);
    setLines({});
    lastSeedRef.current = '';
    setSavedSig(null);
  };

  // Persist the current builder state as a recipe (create or update).
  const persist = () => {
    const saved = saveRecipe({
      id: recipeId ?? undefined,
      name: name.trim() || 'Untitled Recipe',
      linkedProduct: linkedProduct.trim(),
      variant: selectedVariant.trim(),
      sellingPrice,
      lines: Object.entries(lines).map(([id, qty]) => ({ itemId: Number(id), qty })),
    });
    setRecipeId(saved.id);
    // Mark the current builder state as saved so the button fades until the
    // user edits something again.
    setSavedSig(currentSig);
  };

  const hasUnsavedChanges = savedSig !== currentSig;
  const canSave = recipeLines.length > 0 && name.trim().length > 0 && hasUnsavedChanges;

  return (
    <div className={`flex flex-col gap-5${fillHeight ? ' h-full min-h-0' : ''}`}>
      {showKpis && (
        <div className="sticky top-0 z-20 -mb-5 bg-gray-50 pb-5">
        <div className="grid w-full grid-cols-2 gap-3 lg:grid-cols-4">
          {kpis.map((c) => (
            <StatCard key={c.label} {...c} />
          ))}
        </div>
        </div>
      )}

      <div className={`grid grid-cols-1 gap-5 lg:grid-cols-2${fillHeight ? ' min-h-0 flex-1' : ''}`}>
        {/* Left: inventory ingredients */}
        <Panel
          title={purchasableMode ? 'Purchasable Products' : 'Inventory Ingredients'}
          subtitle={
            purchasableMode
              ? 'Confirmed received goods, re-sold as-is'
              : 'Confirmed received goods only — receive under Procurement first'
          }
          className={fillHeight ? 'min-h-0' : ''}
        >
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[180px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={purchasableMode ? 'Search products...' : 'Search ingredients...'}
                className="w-full rounded-lg border border-gray-200 bg-gray-50 py-2.5 pl-10 pr-3 text-sm text-gray-900 outline-none placeholder:text-gray-400 focus:border-gray-400 focus:bg-white"
              />
            </div>
            <div className="relative">
              <button
                type="button"
                onClick={() => setCategoryOpen((o) => !o)}
                className="relative min-w-[120px] appearance-none rounded-lg border border-gray-200 bg-white py-[8px] pl-3 pr-9 text-left text-sm text-gray-900 outline-none focus:border-gray-400"
              >
                {category}
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              </button>
              {categoryOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setCategoryOpen(false)} />
                  <div className="scrollbar-hide absolute left-0 right-0 top-full z-50 mt-1 max-h-[280px] overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                    {categories.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => {
                          setCategory(c);
                          setCategoryOpen(false);
                        }}
                        className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${
                          category === c ? 'font-semibold text-gray-900' : 'text-gray-700'
                        }`}
                      >
                        {c}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>

          <div className={`scrollbar-hide mt-4 space-y-2 overflow-y-auto pr-1${fillHeight ? ' min-h-0 flex-1' : ' h-[520px]'}`}>
            {visible.map((item) => {
              const { recipeUnit } = measureFor(item, batches);
              const nextLotCost = fifoNextUnitCost(batches, item.id, item.unitCost);
              const added = lines[item.id] != null;
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 px-3 py-2.5 hover:bg-gray-50"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-gray-900">{item.name}</p>
                    <p className="text-xs text-gray-500">
                      {rs(nextLotCost)} / {item.unit} · FIFO lot · priced per {recipeUnit}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => addLine(item)}
                    disabled={added}
                    className={`flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      added
                        ? 'cursor-default bg-emerald-50 text-emerald-700'
                        : 'bg-black text-white hover:bg-gray-800'
                    }`}
                  >
                    {added ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                    {added ? 'Added' : 'Add'}
                  </button>
                </div>
              );
            })}
            {visible.length === 0 && (
              <>
                <p className="py-8 text-center text-sm text-gray-500">
                  {purchasableMode ? 'No purchasable products match your search.' : 'No ingredients match your search.'}
                </p>
                <p className="pt-2 text-center text-[11px] leading-snug text-gray-400">
                  Items without confirmed received goods are hidden. Receive goods
                  under Procurement → Receive Goods to enable an ingredient here.
                </p>
              </>
            )}
          </div>
        </Panel>

        {/* Right: recipe builder with quantity + auto cost */}
        <Panel
          title="Recipe Builder"
          subtitle={
            <span className="text-[10px] leading-tight">
              Set the quantity for each ingredient — cost is calculated automatically
            </span>
          }
          className={fillHeight ? 'min-h-0 overflow-hidden' : ''}
          action={
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={persist}
                disabled={!canSave}
                title={recipeId ? 'Update recipe' : 'Save recipe'}
                aria-label={recipeId ? 'Update recipe' : 'Save recipe'}
                className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                  canSave
                    ? 'bg-black text-white hover:bg-gray-800'
                    : 'cursor-not-allowed bg-gray-100 text-gray-300'
                }`}
              >
                <Save className="h-4 w-4" />
              </button>
            </div>
          }
        >
          <div className={`flex flex-col gap-2${fillHeight ? ' min-h-0 flex-1' : ' h-[584px]'}`}>
              {seedVariants.length > 0 && (
                <div className="shrink-0 rounded-lg border border-gray-200 bg-gray-50 p-2">
                  <p className="mb-1.5 text-center text-[9px] font-semibold uppercase tracking-wide text-gray-500">
                    Building recipe for size
                  </p>
                  <div className="flex flex-wrap justify-center gap-1.5">
                    {seedVariants.map((v) => {
                      const active = selectedVariant === v.label;
                      const hasRecipe = !!recipeFor(recipes, linkedProduct, v.label);
                      return (
                        <button
                          key={v.label}
                          type="button"
                          onClick={() => openVariant(linkedProduct, v.label, v.price)}
                          className={`flex min-w-[84px] flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                            active
                              ? 'bg-black text-white'
                              : 'border border-gray-200 bg-white text-gray-700 hover:border-gray-400'
                          }`}
                        >
                          {v.label}
                          {hasRecipe && (
                            <Check
                              className={`h-3 w-3 ${active ? 'text-emerald-300' : 'text-emerald-600'}`}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div
                className={`flex flex-col gap-2 scrollbar-hide min-h-0 flex-1 overflow-y-auto pr-1`}
              >
                {recipeLines.length === 0 ? (
                  <div className="flex h-full flex-1 flex-col items-center justify-center gap-2 py-16 text-center">
                    <img
                      src="/icons/chef.png"
                      alt=""
                      aria-hidden="true"
                      className="h-10 w-10"
                      style={{
                        filter:
                          'brightness(0) saturate(100%) invert(62%) sepia(6%) saturate(200%) hue-rotate(180deg) brightness(95%) contrast(88%)',
                      }}
                    />
                    <p className="text-sm font-semibold text-gray-700">No ingredients yet</p>
                    <p className="text-xs text-gray-500">
                      Add ingredients from the list to start costing this recipe.
                    </p>
                  </div>
                ) : (
                  recipeLines.map((l) => (
                  <div
                    key={l.item.id}
                    className="flex items-center gap-3 rounded-lg border border-gray-200 px-3 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-gray-900">{l.item.name}</p>
                      <p className="text-xs text-gray-500">
                        {rs(l.costPerRecipeUnit)} / {l.recipeUnit}
                      </p>
                    </div>

                    <div className="flex items-center rounded-lg border border-gray-200 bg-gray-50 focus-within:border-gray-400 focus-within:bg-white">
                      <input
                        type="number"
                        min={0}
                        step={measureFor(l.item, batches).step}
                        value={l.qty}
                        onChange={(e) => setQty(l.item.id, Number(e.target.value))}
                        className="w-20 bg-transparent px-3 py-2 text-right text-sm font-semibold text-gray-900 outline-none"
                        aria-label={`Quantity of ${l.item.name} in ${l.recipeUnit}`}
                      />
                      <span className="pr-3 text-xs font-medium text-gray-500">{l.recipeUnit}</span>
                    </div>

                    <div className="w-24 text-right">
                      <span className="text-sm font-bold text-gray-900">{rs(l.lineCost)}</span>
                      {l.short && (
                        <span
                          className="block text-[10px] font-semibold uppercase tracking-wide text-amber-600"
                          title="Recipe quantity exceeds current stock — shortfall costed at the newest lot"
                        >
                          over stock
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => removeLine(l.item.id)}
                      className="shrink-0 rounded-md p-1.5 text-gray-400 transition-colors hover:bg-red-50 hover:text-red-600"
                      aria-label={`Remove ${l.item.name}`}
                    >
                      <img
                        src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png"
                        alt=""
                        className="h-4 w-4"
                      />
                    </button>
                  </div>
                  ))
                )}
              </div>

              <div className="mt-auto flex flex-col gap-2 border-t border-gray-200 pt-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-600">Total Ingredient Cost</span>
                  <span className="font-bold text-gray-900">{rs(totalCost)}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-600">Selling Price</span>
                  <span className="font-semibold text-gray-900">{rs(sellingPrice)}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-600">Margin</span>
                  <span className={`font-bold ${margin >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                    {margin}%
                  </span>
                </div>
              </div>
            </div>
        </Panel>
      </div>
    </div>
  );
}
