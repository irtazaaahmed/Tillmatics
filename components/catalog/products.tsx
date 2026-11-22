'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { registerExportProvider } from '@/lib/csv-export';
import { Package, LayoutGrid, Tag, FileText, Search, ChevronDown, Pencil, Plus, Trash2, X, ImagePlus, UploadCloud, ChefHat } from 'lucide-react';
import { Panel, StatCard, currency } from '@/components/reports/report-ui';
import { StatusBadge, type BadgeTone } from '@/components/operations/operations-ui';
import {
  usePosCatalogProducts,
  addCatalogProduct,
  updateCatalogProduct,
  removeCatalogProduct,
} from '@/lib/pos-products';
import { getCurrency, usePosCategories } from '@/lib/pos-store';
import {
  useRecipes,
  renameRecipesForProduct,
  renameVariantInRecipes,
  deactivateRecipesForProduct,
} from '@/lib/inventory-store';
import { renameProductInDeals, removeProductFromDeals } from '@/lib/pos-deals';
import Recipes, { type RecipeSeed } from '@/components/catalog/recipes';

type Variant = {
  label: string;
  price: number;
};

type Product = {
  id: string;
  name: string;
  category: string;
  price: number;
  cost: number;
  stock: 'In Stock' | 'Low' | 'Out';
  status: 'Active' | 'Inactive';
  description: string;
  variants: Variant[];
  image: string;
  /** Bought ready-made and re-sold as-is (drives the recipe source). */
  purchasable: boolean;
};

// Products are managed live from the shared catalog store (`usePosCatalogProducts`)
// so this screen lists the exact same products the cashier screen sells — add,
// edit, price or deactivate them here and they stay in sync with the till.
// Variants (pizza sizes, piece counts, portions, F1/F2) are carried over
// verbatim so the edit screen manages them exactly like the cashier behaves.
//
// Deals are intentionally excluded here — they are bundles, not single
// products, and are managed on the Catalog → Combos screen instead.

const STOCK_TONE: Record<Product['stock'], BadgeTone> = {
  'In Stock': 'success',
  Low: 'warning',
  Out: 'danger',
};

const STOCK_OPTIONS: Product['stock'][] = ['In Stock', 'Low', 'Out'];
const STATUS_OPTIONS: Product['status'][] = ['Active', 'Inactive'];

type SortKey = 'name-asc' | 'name-desc' | 'price-asc' | 'price-desc';

const inputClass =
  'rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-sm text-gray-900 outline-none transition-all duration-150 focus:border-gray-900 focus:bg-white focus:ring-2 focus:ring-gray-900/10';
const labelClass = 'text-xs font-semibold uppercase tracking-wide text-gray-500';

/**
 * Live preview of how the product will look as a cashier tile — the same black
 * sloped card used on the till, so edits are seen in context.
 */
function CardPreview({ name, price, description, image }: { name: string; price: number; description: string; image: string }) {
  return (
    <div className="relative mt-5 h-[9.5rem] w-full">
      <svg viewBox="0 0 200 160" preserveAspectRatio="none" className="absolute inset-0 h-full w-full translate-y-1 overflow-visible drop-shadow-[0_12px_34px_rgba(0,0,0,0.22)]">
        <defs>
          <linearGradient id="preview-card-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#232323" />
            <stop offset="55%" stopColor="#161616" />
            <stop offset="100%" stopColor="#0c0c0c" />
          </linearGradient>
        </defs>
        <path
          d="M 16,17 L 184,44.7 Q 200,47.2 200,63.3 L 200,144 Q 200,160 184,160 L 16,160 Q 0,160 0,144 L 0,33 Q 0,17 16,17 Z"
          fill="url(#preview-card-grad)"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="1"
        />
      </svg>
      {image ? (
        <img
          src={image || "/placeholder.svg"}
          alt={name || 'Product preview'}
          className="pointer-events-none absolute -top-[3.15rem] left-0 h-[8.6rem] w-[8.6rem] object-contain drop-shadow-[0_10px_20px_rgba(0,0,0,0.35)]"
        />
      ) : (
        <div className="pointer-events-none absolute -top-[2.4rem] left-2 flex h-[7rem] w-[7rem] items-center justify-center rounded-full bg-white/5 text-white/30">
          <ImagePlus className="h-8 w-8" />
        </div>
      )}
      {/* Name + description grouped in one container */}
      <div className="absolute bottom-3 left-3 right-[44px] flex flex-col gap-1">
        <div className="flex h-[18px] items-center">
          <span className="w-full truncate text-[13.5px] font-bold leading-tight tracking-tight text-white">
            {name || 'Product name'}
          </span>
        </div>
        <div className="flex h-[30px]">
          <span className="line-clamp-2 text-pretty text-[10px] leading-snug text-white/55">{description}</span>
        </div>
      </div>
      {/* Price bubble + bag icon grouped in one container */}
      <div className="absolute bottom-1 right-1 flex flex-col items-center gap-1">
        <div className="relative">
          <div className="whitespace-nowrap rounded-[3px] bg-white px-2 py-[3px] text-[10px] font-bold tracking-tight text-neutral-900 shadow-[0_2px_8px_rgba(0,0,0,0.45)]">
            {getCurrency().symbol} {price}
          </div>
          <div aria-hidden="true" className="absolute -bottom-[3px] left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 rounded-[2px] bg-white" />
        </div>
        <div>
          <img
            src="/products/cart-bag.png"
            alt=""
            aria-hidden="true"
            className="pointer-events-none h-10 w-10 object-contain dark:invert"
          />
        </div>
      </div>
    </div>
  );
}

function ProductDialog({
  mode,
  product,
  categories,
  onClose,
  onSave,
}: {
  mode: 'create' | 'edit';
  product: Product;
  categories: string[];
  onClose: () => void;
  onSave: (updated: Product) => void;
}) {
  const [draft, setDraft] = useState<Product>({
    ...product,
    variants: product.variants.map((v) => ({ ...v })),
  });
  const [dragOver, setDragOver] = useState(false);
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [purchasableOpen, setPurchasableOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const update = <K extends keyof Product>(key: K, value: Product[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));

  const updateVariant = (index: number, patch: Partial<Variant>) =>
    setDraft((d) => ({
      ...d,
      variants: d.variants.map((v, i) => (i === index ? { ...v, ...patch } : v)),
    }));

  const addVariant = () =>
    setDraft((d) => ({ ...d, variants: [...d.variants, { label: '', price: d.price }] }));

  const removeVariant = (index: number) =>
    setDraft((d) => ({ ...d, variants: d.variants.filter((_, i) => i !== index) }));

  const readFile = (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => update('image', String(reader.result));
    reader.readAsDataURL(file);
  };

  // Preview price mirrors the cashier: cheapest variant when variants exist.
  const previewPrice = draft.variants.length
    ? Math.min(...draft.variants.map((v) => Number(v.price) || 0))
    : Number(draft.price) || 0;

  const handleSave = () => {
    const cleanedVariants = draft.variants
      .map((v) => ({ label: v.label.trim(), price: Number(v.price) || 0 }))
      .filter((v) => v.label.length > 0);
    const basePrice = cleanedVariants.length
      ? Math.min(...cleanedVariants.map((v) => v.price))
      : Number(draft.price) || 0;
    onSave({
      ...draft,
      name: draft.name.trim() || product.name,
      price: basePrice,
      cost: Number(draft.cost) || 0,
      variants: cleanedVariants,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button type="button" aria-label="Close editor" onClick={onClose} className="absolute inset-0 bg-black/50" />
      <div className="relative z-10 mt-12 flex h-[640px] max-h-[calc(100vh-5rem)] w-[880px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-center justify-between bg-black px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
              {mode === 'create' ? <Plus className="h-5 w-5 text-white" /> : <Pencil className="h-4 w-4 text-white" />}
            </div>
            <div>
              <h3 className="text-base font-bold text-white">{mode === 'create' ? 'New Product' : 'Edit Product'}</h3>
              <p className="text-xs text-gray-300">{mode === 'create' ? 'Add a new product to the catalog and till' : product.id}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 gap-6 px-6 py-5 md:grid-cols-[260px_1fr]">
          {/* Image upload column */}
          <div className="flex flex-col gap-3">
            <span className={labelClass}>Product Image</span>
            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                readFile(e.dataTransfer.files?.[0]);
              }}
              className={`-mt-1 flex h-[250px] w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-xl border-2 border-dashed p-4 text-center transition-colors ${
                dragOver ? 'border-gray-900 bg-gray-50' : 'border-gray-300 hover:border-gray-400 hover:bg-gray-50'
              }`}
            >
              {draft.image ? (
                <img src={draft.image || "/placeholder.svg"} alt="Selected product" className="h-full w-full object-contain" />
              ) : (
                <>
                  <UploadCloud className="h-8 w-8 text-gray-400" />
                  <p className="text-xs font-semibold text-gray-700">Click or drag an image</p>
                  <p className="text-[11px] text-gray-400">PNG or JPG, transparent works best</p>
                </>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => readFile(e.target.files?.[0] ?? undefined)}
            />

                <div className="mt-1 flex h-[194px] flex-col gap-2.5 rounded-xl border border-gray-200/80 bg-gradient-to-b from-gray-50 to-white p-3">
              <CardPreview name={draft.name} price={previewPrice} description={draft.description} image={draft.image} />
            </div>
          </div>

          {/* Details column */}
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1.5">
                <span className={labelClass}>Name</span>
                <input type="text" value={draft.name} onChange={(e) => update('name', e.target.value)} placeholder="e.g. Chicken Tikka" className={inputClass} />
              </label>

              <div className="flex flex-col gap-1.5">
                <span className={labelClass}>Purchasable</span>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setCategoryOpen(false);
                      setStatusOpen(false);
                      setPurchasableOpen((o) => !o);
                    }}
                    className="w-full appearance-none rounded-lg border border-gray-200 bg-white px-3 py-2.5 pr-9 text-left text-sm font-medium text-gray-700 outline-none focus:border-gray-400"
                  >
                    {draft.purchasable ? 'Yes' : 'No'}
                    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  </button>
                  {purchasableOpen && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setPurchasableOpen(false)} />
                      <div className="scrollbar-hide absolute left-0 right-0 top-full z-50 mt-1 max-h-[160px] overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                        {[
                          { label: 'Yes', value: true },
                          { label: 'No', value: false },
                        ].map((opt) => (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => {
                              update('purchasable', opt.value);
                              setPurchasableOpen(false);
                            }}
                            className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${
                              draft.purchasable === opt.value ? 'font-semibold text-gray-900' : 'text-gray-700'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <span className={labelClass}>Category</span>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setStatusOpen(false);
                      setCategoryOpen((o) => !o);
                    }}
                    className="w-full appearance-none rounded-lg border border-gray-200 bg-white px-3 py-2.5 pr-9 text-left text-sm font-medium text-gray-700 outline-none focus:border-gray-400"
                  >
                    {draft.category}
                    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  </button>
                  {categoryOpen && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setCategoryOpen(false)} />
            <div className="absolute left-0 right-0 top-full z-50 mt-1 rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                        {categories.map((c) => (
                          <button
                            key={c}
                            type="button"
                            onClick={() => {
                              update('category', c);
                              setCategoryOpen(false);
                            }}
                            className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${
                              draft.category === c ? 'font-semibold text-gray-900' : 'text-gray-700'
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

              <div className="flex flex-col gap-1.5">
                <span className={labelClass}>Status</span>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => {
                      setCategoryOpen(false);
                      setStatusOpen((o) => !o);
                    }}
                    className="w-full appearance-none rounded-lg border border-gray-200 bg-white px-3 py-2.5 pr-9 text-left text-sm font-medium text-gray-700 outline-none focus:border-gray-400"
                  >
                    {draft.status}
                    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  </button>
                  {statusOpen && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setStatusOpen(false)} />
                      <div className="scrollbar-hide absolute left-0 right-0 top-full z-50 mt-1 max-h-[160px] overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                        {STATUS_OPTIONS.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => {
                              update('status', s as Product['status']);
                              setStatusOpen(false);
                            }}
                            className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${
                              draft.status === s ? 'font-semibold text-gray-900' : 'text-gray-700'
                            }`}
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1.5">
                <span className={labelClass}>{draft.variants.length ? 'Base Price' : 'Price'}</span>
                <input
                  type="number"
                  min={0}
                  value={draft.price}
                  disabled={draft.variants.length > 0}
                  onChange={(e) => update('price', Number(e.target.value))}
                  className={`${inputClass} disabled:cursor-not-allowed disabled:opacity-60`}
                />
              </label>
              <label className="flex flex-col gap-1.5">
                <span className={labelClass}>Cost</span>
                <input type="number" min={0} value={draft.cost} onChange={(e) => update('cost', Number(e.target.value))} className={inputClass} />
              </label>
            </div>

            <label className="flex flex-col gap-1.5">
              <span className={labelClass}>Description</span>
              <input
                type="text"
                value={draft.description}
                onChange={(e) => update('description', e.target.value)}
                placeholder="Short description shown on the till card"
                className={inputClass}
              />
            </label>

              <div className="flex flex-col gap-1.5 rounded-xl border border-gray-200 bg-gray-50/50 p-2">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-bold text-gray-900">Variants</p>
                  <p className="text-xs text-gray-500">Sizes, portions or piece counts sold at the till</p>
                </div>
                <button
                  type="button"
                  onClick={addVariant}
                  className="flex items-center gap-1.5 rounded-lg bg-black px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition-all hover:bg-gray-800 active:scale-[0.98]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </button>
              </div>

              {draft.variants.length === 0 ? (
                <div className="flex h-[140px] items-center justify-center">
                  <p className="text-center text-xs text-gray-400">No variants — this product is sold at a single price.</p>
                </div>
              ) : (
                <div className="scrollbar-hide flex h-[140px] flex-col gap-2 overflow-y-auto px-0.5 py-0.5">
                  {draft.variants.map((v, i) => (
                    <div key={i} className="flex h-10 shrink-0 items-center gap-2">
                      <input
                        type="text"
                        value={v.label}
                        placeholder="Label (e.g. Large)"
                        onChange={(e) => updateVariant(i, { label: e.target.value })}
                        className="flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-900 outline-none focus:border-gray-400 focus:bg-white"
                      />
                      <div className="relative w-28">
                        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-gray-400">Rs</span>
                        <input
                          type="number"
                          min={0}
                          value={v.price}
                          onChange={(e) => updateVariant(i, { price: Number(e.target.value) })}
                          className="w-full rounded-lg border border-gray-200 bg-gray-50 py-2 pl-8 pr-2 text-sm text-gray-900 outline-none focus:border-gray-400 focus:bg-white"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => removeVariant(i)}
                        className="rounded-lg p-2 text-gray-400 hover:bg-red-50 hover:text-red-600"
                        aria-label={`Remove variant ${v.label || i + 1}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-gray-100 bg-gray-50/60 px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-100"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="rounded-lg bg-black px-5 py-2 text-sm font-semibold text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-[0.98]"
          >
            {mode === 'create' ? 'Add Product' : 'Save Changes'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function Products({
  onCreateRecipe,
}: {
  /** Called when the chef icon on a product card is clicked, so the parent can
   *  open the Recipe builder pre-seeded with this product. */
  onCreateRecipe?: (product: { name: string; price: number }) => void;
} = {}) {
  // Live, shared catalog: edits here flow straight to the cashier till.
  const products = usePosCatalogProducts();
  // Live categories from the shared Categories store, so the editor can assign a
  // product to ANY active category — including brand-new, still-empty ones.
  const posCategories = usePosCategories();
  // Persisted recipes, read live. A product "has a recipe" when an active recipe
  // is linked to it by name — this is the same mapping the cashier deduction
  // engine consumes, surfaced here so each card shows whether it's set.
  const recipes = useRecipes();
  const linkedProductNames = useMemo(
    () =>
      new Set(
        recipes
          .filter((r) => r.active && r.linkedProduct.trim())
          .map((r) => r.linkedProduct.trim().toLowerCase()),
      ),
    [recipes],
  );
  const hasRecipe = (name: string) => linkedProductNames.has(name.trim().toLowerCase());
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All Categories');
  // Controls the detached category filter dropdown in the toolbar (mirrors the
  // floating menu used in the edit form, matching the cashier screen style).
  const [filterCategoryOpen, setFilterCategoryOpen] = useState(false);
  const [sort] = useState<SortKey>('name-asc');
  const [view] = useState<'grid' | 'list'>('grid');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  // The chef icon opens the Recipe builder inside a modal (same footprint as
  // the New Product dialog) seeded with the product it was clicked from.
  const [recipeSeed, setRecipeSeed] = useState<RecipeSeed | null>(null);

  // The "New Product" action also lives in the admin panel header. It fires a
  // `pos:new-product` event which we handle here to open the create dialog,
  // matching the behaviour of the in-page "New Product" button.
  useEffect(() => {
    const onNew = () => setCreating(true);
    window.addEventListener('pos:new-product', onNew as EventListener);
    return () => window.removeEventListener('pos:new-product', onNew as EventListener);
  }, []);

  // Every category the filter and editor can reach: all ACTIVE categories from
  // the shared Categories store (in their sort order, matched to the lowercase
  // slug products store on `category`), unioned with any category a product
  // already uses — so a category created on the Categories screen is assignable
  // here immediately, even before it has a single product.
  const categories = useMemo(() => {
    const active = posCategories
      .filter((c) => c.isActive)
      .slice()
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((c) => c.name.toLowerCase());
    const used = products.map((p) => p.category);
    return ['All Categories', ...Array.from(new Set([...active, ...used]))];
  }, [posCategories, products]);

  const stats = useMemo(() => {
    // Count every variant as its own product (e.g. a pizza with 4 sizes counts
    // as 4); products without variants count as 1 — matching the cashier catalog.
    const total = products.reduce((sum, p) => sum + (p.variants.length || 1), 0);
    const categoryCount = new Set(products.map((p) => p.category)).size;
    const avgPrice = total ? products.reduce((sum, p) => sum + p.price, 0) / total : 0;
    // Count distinct catalog products that resolve to an active saved recipe.
    const withRecipes = products.filter((p) => linkedProductNames.has(p.name.trim().toLowerCase())).length;
    return { total, categories: categoryCount, avgPrice, withRecipes };
  }, [products, linkedProductNames]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = products.filter((p) => {
      const matchesQuery = !q || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q);
      const matchesCategory = category === 'All Categories' || p.category === category;
      return matchesQuery && matchesCategory;
    });
    list = [...list].sort((a, b) => {
      switch (sort) {
        case 'name-desc':
          return b.name.localeCompare(a.name);
        case 'price-asc':
          return a.price - b.price;
        case 'price-desc':
          return b.price - a.price;
        default:
          return a.name.localeCompare(b.name);
      }
    });
    return list;
  }, [products, query, category, sort]);

  // The banner's Export writes the products the search/category/sort leave visible.
  // The cards show only name, price and the recipe pill, so the file carries the
  // rest of the record — cost, stock state, status, variants — as raw values.
  useEffect(
    () =>
      registerExportProvider('products', () => ({
        filename: 'products',
        headers: ['Product', 'Category', 'Price', 'Cost', 'Stock', 'Status', 'Variants', 'Recipe', 'POS', 'Description'],
        rows: visible.map((p) => [
          p.name,
          p.category,
          p.price,
          p.cost,
          p.stock,
          p.status,
          p.variants.map((v) => `${v.label} (${v.price})`).join('; '),
          hasRecipe(p.name) ? 'Set' : 'No recipe',
          p.purchasable ? 'Yes' : 'No',
          p.description,
        ]),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visible],
  );

  // Cluster the visible products into category sections, following the same
  // category order the cashier till uses so related products sit together.
  const groups = useMemo(() => {
    const order = categories.filter((c) => c !== 'All Categories');
    const byCategory = new Map<string, Product[]>();
    for (const p of visible) {
      const bucket = byCategory.get(p.category);
      if (bucket) bucket.push(p);
      else byCategory.set(p.category, [p]);
    }
    return order
      .filter((c) => byCategory.has(c))
      .map((c) => ({ category: c, items: byCategory.get(c)! }));
  }, [visible, categories]);

  const editingProduct = editingId ? products.find((p) => p.id === editingId) ?? null : null;

  const dialogCategories = categories.filter((c) => c !== 'All Categories');

  // Blank product used to seed the "New Product" dialog.
  const blankProduct: Product = {
    id: `P-${String(Date.now()).slice(-4)}`,
    name: '',
    category: dialogCategories[0] ?? 'Uncategorized',
    price: 0,
    cost: 0,
    stock: 'In Stock',
    status: 'Active',
    description: '',
    variants: [],
    image: '',
    purchasable: false,
  };

  const handleSave = (updated: Product) => {
    const prev = editingProduct;
    if (prev) {
      // Recipes link to products by NAME and deals by item label — cascade a
      // rename, otherwise the till sale of the renamed product would find no
      // recipe and the checkout would block with "No Recipe Found".
      if (prev.name.trim().toLowerCase() !== updated.name.trim().toLowerCase()) {
        renameRecipesForProduct(prev.name, updated.name);
        renameProductInDeals(prev.name, updated.name);
      }
      // Variant renames re-key the per-variant recipes. Only cascade when the
      // change is UNAMBIGUOUS (exactly one label left the set, one arrived) —
      // positional pairing would silently mismap recipes when the variant list
      // is also reordered/added/removed; those the admin rebuilds in Recipes.
      const oldLabels = prev.variants.map((v) => v.label);
      const newLabels = updated.variants.map((v) => v.label);
      const removed = oldLabels.filter((l) => !newLabels.includes(l));
      const added = newLabels.filter((l) => !oldLabels.includes(l));
      if (removed.length === 1 && added.length === 1) {
        renameVariantInRecipes(prev.name, removed[0], added[0]);
      }
    }
    updateCatalogProduct(updated);
    setEditingId(null);
  };

  const handleCreate = (created: Product) => {
    // The store guarantees a unique id even on rapid double-adds.
    addCatalogProduct(created);
    setCreating(false);
  };

  const handleDelete = (id: string) => {
    const victim = products.find((p) => p.id === id);
    if (victim) {
      // Cascade the removal: deactivate the product's recipes (they stay
      // visible as Inactive in Recipes and cannot be silently inherited by a
      // future product re-created with the same name) and drop the product
      // from any deals that include it by label.
      deactivateRecipesForProduct(victim.name);
      removeProductFromDeals(victim.name);
    }
    removeCatalogProduct(id);
    if (editingId === id) setEditingId(null);
  };

    const kpis = [
      { label: 'Total Products', value: String(stats.total), delta: '', positive: true, hint: 'In the catalog', icon: Package },
      { label: 'Categories', value: String(stats.categories), delta: '', positive: true, hint: 'Menu categories', icon: LayoutGrid },
      { label: 'Avg Product Price', value: `${getCurrency().symbol} ${stats.avgPrice.toFixed(2)}`, delta: '', positive: true, hint: 'Across all products', icon: Tag },
      { label: 'Products with Recipes', value: String(stats.withRecipes), delta: '', positive: true, hint: 'Linked to a recipe', icon: FileText },
    ];

  return (
    <div className="flex h-full flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 flex flex-col gap-5 bg-gray-50 pb-5">
      <div className="grid w-full grid-cols-4 gap-2">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search products..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 outline-none placeholder:text-gray-400 transition-colors focus:border-gray-400"
          />
        </div>

        <div className="relative">
          <button
            type="button"
            onClick={() => setFilterCategoryOpen((o) => !o)}
            className="relative w-full min-w-[180px] appearance-none rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:ring-2 focus:ring-gray-900/10"
          >
            {category}
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
          </button>
          {filterCategoryOpen && (
            <div className="absolute left-0 right-0 top-full z-50 mt-1 rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
              {categories.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setCategory(c);
                    setFilterCategoryOpen(false);
                  }}
                  className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${
                    category === c ? 'font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      </div>

      <Panel
        title="Products"
        subtitle="Add, edit and price every product available for sale"
        hideHeader
        className="scrollbar-hide min-h-0 flex-1 overflow-y-auto"
      >
        <div className="flex flex-col gap-6">
          {groups.map((group) => (
            <section key={group.category} className="flex flex-col gap-3">
              <div className="flex items-center gap-3">
                <h3 className="text-sm font-bold uppercase tracking-wide text-gray-900">{group.category}</h3>
                <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-600">
                  {group.items.length}
                </span>
                <span className="h-px flex-1 bg-gray-200" />
              </div>

              {view === 'list' ? (
                <div className="-mx-1 overflow-x-auto">
                  <table className="w-full min-w-[820px] border-collapse text-sm [&_td]:!text-center [&_th]:!text-center">
                    <thead>
                      <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                        <th className="px-3 py-2.5">Product</th>
                        <th className="px-3 py-2.5">Category</th>
                        <th className="px-3 py-2.5">Price</th>
                        <th className="px-3 py-2.5">Cost</th>
                        <th className="px-3 py-2.5">Stock</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5">Edit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.items.map((p) => (
                        <tr key={p.id} className="border-b border-gray-100 hover:bg-gray-50">
                          <td className="px-3 py-2.5 font-semibold text-gray-900">
                            {p.name}
                            {p.variants.length > 0 && (
                              <span className="ml-1.5 rounded-full bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold text-gray-500">
                                {p.variants.length} sizes
                              </span>
                            )}
                            <span
                              className={`ml-1.5 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                                hasRecipe(p.name) ? 'bg-gray-900 text-white' : 'border border-gray-200 bg-white text-gray-400'
                              }`}
                            >
                              <ChefHat className="h-3 w-3" />
                              {hasRecipe(p.name) ? 'Recipe set' : 'No recipe'}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-gray-700">{p.category}</td>
                          <td className="px-3 py-2.5 font-semibold text-gray-900">
                            {p.variants.length > 0 ? `from ${currency(p.price)}` : currency(p.price)}
                          </td>
                          <td className="px-3 py-2.5 text-gray-500">{currency(p.cost)}</td>
                          <td className="px-3 py-2.5"><StatusBadge label={p.stock} tone={STOCK_TONE[p.stock]} /></td>
                          <td className="px-3 py-2.5">
                            <StatusBadge label={p.status} tone={p.status === 'Active' ? 'success' : 'neutral'} />
                          </td>
                          <td className="px-3 py-2.5">
                            <button
                              type="button"
                              onClick={() => setEditingId(p.id)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-100"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                              Edit
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-x-[7px] gap-y-11 pt-12 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                  {group.items.map((p) => {
                    const numericId = Number(p.id.replace(/\D/g, ''));
                    return (
                    <div
                      key={p.id}
                      className="group relative text-left text-white transition-transform duration-300 ease-out scale-[0.98]"
                    >
                      {/* Black card with sloped top and rounded corners — matches the cashier product tile */}
                      <div className="relative h-[9.5rem]">
                        <svg
                          viewBox="0 0 200 160"
                          preserveAspectRatio="none"
                          className="absolute inset-0 h-full w-full drop-shadow-[0_12px_34px_rgba(0,0,0,0.22)]"
                        >
                          <defs>
                            <linearGradient id={`catalog-card-grad-${p.id}`} x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#232323" />
                              <stop offset="55%" stopColor="#161616" />
                              <stop offset="100%" stopColor="#0c0c0c" />
                            </linearGradient>
                          </defs>
                          <path
                            d="M 16,17 L 184,44.7 Q 200,47.2 200,63.3 L 200,144 Q 200,160 184,160 L 16,160 Q 0,160 0,144 L 0,33 Q 0,17 16,17 Z"
                            fill={`url(#catalog-card-grad-${p.id})`}
                            stroke="rgba(255,255,255,0.08)"
                            strokeWidth="1"
                          />
                        </svg>
                        {p.image ? (
                          <img
                            src={p.image || "/placeholder.svg"}
                            alt={p.name}
                            className={`pointer-events-none absolute object-contain drop-shadow-[0_10px_20px_rgba(0,0,0,0.35)] ${
                              numericId === 40
                                ? '-left-[1.5rem] -top-[3.9rem] h-[10rem] w-[10rem]'
                                : numericId >= 41 && numericId <= 45
                                  ? 'left-[0.5rem] -top-[3.15rem] h-[8.6rem] w-[8.6rem]'
                                  : 'left-0 -top-[3.15rem] h-[8.6rem] w-[8.6rem]'
                            }`}
                          />
                        ) : (
                          <div className="pointer-events-none absolute -top-[2.4rem] left-2 flex h-[7rem] w-[7rem] items-center justify-center rounded-full bg-white/5 text-white/25">
                            <ImagePlus className="h-8 w-8" />
                          </div>
                        )}
                        {/* Edit + delete buttons — replace the cashier's tap-to-add behavior */}
                        <div className="absolute right-2 -top-1 z-10 flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setRecipeSeed({ name: p.name, price: p.price, variants: p.variants, purchasable: p.purchasable })}
                            aria-label={`Create recipe for ${p.name}`}
                            title={`Create recipe for ${p.name}`}
                            className="flex h-9 w-9 items-center justify-center transition-transform hover:scale-110 active:scale-95"
                          >
                            <img
                              src="/icons/chef.png"
                              alt=""
                              aria-hidden="true"
                              className="h-7 w-7"
                              style={{
                                filter:
                                  "brightness(0) saturate(100%) invert(58%) sepia(72%) saturate(1500%) hue-rotate(360deg) brightness(101%) contrast(104%)",
                              }}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(p.id)}
                            aria-label={`Edit ${p.name}`}
                            className="flex h-8 w-8 items-center justify-center text-neutral-900 transition-transform hover:scale-105 active:scale-95"
                          >
                            <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-5 w-5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(p.id)}
                            aria-label={`Delete ${p.name}`}
                            className="flex h-8 w-8 items-center justify-center transition-transform hover:scale-105 active:scale-95"
                          >
                            <img
                              src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png"
                              alt=""
                              aria-hidden="true"
                              className="h-5 w-5"
                            />
                          </button>
                        </div>
                        {/* Name + description grouped in one container */}
                        <div className="absolute bottom-3 left-3 right-[44px] flex flex-col gap-1">
                          <div className="flex h-[18px] items-center">
                            <span
                              className={`w-full truncate text-[13.5px] font-bold leading-tight tracking-tight text-white ${
                                p.name === 'Malai boti' ? '-mt-1' : ''
                              }`}
                            >
                              {p.name}
                            </span>
                          </div>
                          <div className="flex h-[30px]">
                            <span className="line-clamp-2 text-pretty text-[10px] leading-snug text-white/55">
                              {p.description ?? ''}
                            </span>
                          </div>
                        </div>
                        {/* Price bubble + bag icon grouped in one container */}
                        <div className="absolute bottom-1 right-1 flex flex-col items-center gap-1">
                          <div className="relative">
                            <div className="whitespace-nowrap rounded-[3px] bg-white px-2 py-[3px] text-[10px] font-bold tracking-tight text-neutral-900 shadow-[0_2px_8px_rgba(0,0,0,0.45)]">
                              {getCurrency().symbol} {p.price}
                            </div>
                            <div
                              aria-hidden="true"
                              className="absolute -bottom-[3px] left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 rounded-[2px] bg-white"
                            />
                          </div>
                          <div>
                            <img
                              src="/products/cart-bag.png"
                              alt=""
                              aria-hidden="true"
                              className="pointer-events-none h-10 w-10 object-contain dark:invert"
                            />
                          </div>
                        </div>
                      </div>
                      {/* Whether this product resolves to a saved recipe (the mapping
                          the cashier deduction engine consumes). */}
                      <div className="mt-2 flex justify-center">
                        {hasRecipe(p.name) ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-gray-900 px-2 py-0.5 text-[10px] font-semibold text-white">
                            <ChefHat className="h-3 w-3" />
                            Recipe set
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full border border-gray-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-gray-400">
                            <ChefHat className="h-3 w-3" />
                            No recipe
                          </span>
                        )}
                      </div>
                    </div>
                    );
                  })}
                </div>
              )}
            </section>
          ))}
        </div>
        {visible.length === 0 && (
          <p className="py-8 text-center text-sm text-gray-500">No products match your search.</p>
        )}
      </Panel>

      {editingProduct && (
        <ProductDialog
          mode="edit"
          product={editingProduct}
          categories={dialogCategories}
          onClose={() => setEditingId(null)}
          onSave={handleSave}
        />
      )}

      {creating && (
        <ProductDialog
          mode="create"
          product={blankProduct}
          categories={dialogCategories}
          onClose={() => setCreating(false)}
          onSave={handleCreate}
        />
      )}

      {recipeSeed && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close recipe builder"
            onClick={() => setRecipeSeed(null)}
            className="absolute inset-0 bg-black/50"
          />
            <div className="relative z-10 mt-12 flex h-[640px] max-h-[calc(100vh-5rem)] w-[880px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
              <div className="flex items-center justify-between bg-black px-6 py-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10">
                    <ChefHat className="h-5 w-5 text-white" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">New Recipe</h3>
                  <p className="text-xs text-gray-300">{`Build the recipe for ${recipeSeed.name}`}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRecipeSeed(null)}
                className="rounded-lg p-1.5 text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden px-6 py-5">
              <Recipes seed={recipeSeed} showKpis={false} fillHeight />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
