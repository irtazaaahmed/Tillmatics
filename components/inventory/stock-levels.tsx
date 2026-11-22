'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import { registerExportProvider } from '@/lib/csv-export';
import { LiveEmptyState } from '@/components/operations/live-orders';
import {
  Package,
  Search,
  Pencil,
  Sparkles,
  ChefHat,
  X,
  ChevronDown,
  PackagePlus,
  PackageCheck,
  SlidersHorizontal,
  Plus,
  Minus,
  Layers,
  History,
  AlertTriangle,
  ScanLine,
  CalendarDays,
  MapPin,
} from 'lucide-react';
import {
  useInventoryItems,
  useSuppliers,
  useRecipes,
  useBatches,
  useMovements,
  useSupplierReturns,
  useInventoryLocations,
  useStockTransfers,
  itemStockAtLocation,
  computeLocationStockSummary,
  batchAvailableQty,
  batchQuarantinedQty,
  deriveStockBalance,
  fifoNextUnitCost,
  orderBatchesFifo,
  saveItem,
  saveSupplier,
  deleteItem,
  adjustStockManual,
  restockItem,
  logWastage,
  generateSku,
  ITEM_CATEGORIES,
  ITEM_UNITS,
  type InventoryItem,
  type InventoryRecipe,
  type ItemBatch,
  type StockMovement,
  type ItemCategory,
  type ItemUnit,
  type ItemType,
} from '@/lib/inventory-store';
import { actorName } from '@/lib/session-store';
import {
  Badge,
  Button,
  Card,
  FieldLabel,
  Input,
  Modal,
  Select,
  Textarea,
  CATEGORY_BADGE,
  money,
  moneyExact,
  useToast,
} from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';
import Recipes, { type RecipeSeed } from '@/components/catalog/recipes';
import { ReturnActionButton } from '@/components/inventory/return-to-supplier-shared';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/* Shared column widths so the fixed header and the scrollable body stay aligned.
   Using table-fixed with an identical colgroup keeps the two tables in lockstep. */
const STOCK_COL_WIDTHS = [160, 110, 90, 64, 120, 80, 96, 110, 150];
const STOCK_TABLE_MIN_WIDTH = STOCK_COL_WIDTHS.reduce((a, b) => a + b, 0);
function StockColGroup() {
  return (
    <colgroup>
      {STOCK_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

/* -------------------------------------------------------------------------- */
/*  Batch-backed display                                                       */
/*                                                                             */
/*  Stock, cost and expiry are read straight from the shared store's batch     */
/*  ledger (`useBatches`) — the same lots that Receiving fills and Wastage      */
/*  draws down FIFO. Restocks and manual adjustments write back through the     */
/*  store, so everything here survives a refresh and stays in lock-step with    */
/*  every other tab. Items that predate any batch (created via the Add form)    */
/*  fall back to one implicit opening lot derived from their stored quantity.   */
/* -------------------------------------------------------------------------- */

type DisplayStatus = 'OK' | 'Low Stock' | 'Out of Stock' | 'Expiring Soon' | 'Expired';

const DISPLAY_BADGE: Record<DisplayStatus, string> = {
  OK: 'bg-emerald-600 text-white',
  'Low Stock': 'bg-amber-500 text-white',
  'Out of Stock': 'bg-red-600 text-white',
  'Expiring Soon': 'bg-orange-500 text-white',
  Expired: 'bg-red-600 text-white',
};

/** Fill colour for the inline stock meter, keyed to how healthy the level is. */
function stockBarTone(stock: number, reorder: number): string {
  if (stock === 0) return 'bg-red-500';
  if (stock <= reorder) return 'bg-amber-500';
  return 'bg-emerald-500';
}

/** Manual-adjustment reasons offered in the Adjust Stock modal. */
const ADJUST_REASONS = [
  'Stock count correction',
  'Found stock',
  'Shrinkage / loss',
  'Damaged in storage',
  'Transfer',
  'Other',
] as const;

const TYPE_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'ingredient', label: 'Ingredients' },
  { key: 'direct', label: 'Direct' },
] as const;
type TypeFilter = (typeof TYPE_FILTERS)[number]['key'];

/** Days until an ISO date; null when there is no date. */
function daysUntil(iso: string | null): number | null {
  if (!iso) return null;
  const t = new Date();
  t.setHours(0, 0, 0, 0);
  const target = new Date(iso);
  target.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - t.getTime()) / 86_400_000);
}

/** The implicit opening lot for an item that has stock but no stored batch. */
function openingBatch(item: InventoryItem): ItemBatch {
  return {
    id: -item.id, // negative so it never collides with a real store batch id
    itemId: item.id,
    batchNo: `${item.sku}-B1`,
    qtyReceived: item.currentStock,
    qtyRemaining: item.currentStock,
    unitCost: item.unitCost,
    expiryDate: item.expiryDate,
    receivedDate: item.lastUpdated,
  };
}

/** Weighted-average unit cost across a set of batches. */
function weightedAvgCost(batches: ItemBatch[], fallback: number): number {
  const qty = batches.reduce((s, b) => s + b.qtyRemaining, 0);
  if (qty <= 0) return fallback;
  const value = batches.reduce((s, b) => s + b.qtyRemaining * b.unitCost, 0);
  return +(value / qty).toFixed(2);
}

/* -------------------------------------------------------------------------- */

export default function StockLevels({ range }: { range?: RangeId }) {
  const items = useInventoryItems();
  const recipes = useRecipes();
  const batches = useBatches();
  const movements = useMovements();
  const supplierReturns = useSupplierReturns();
  const locations = useInventoryLocations();
  const transfers = useStockTransfers();
  const toast = useToast();
  // Who performed an action: the signed-in employee, so the movement ledger and
  // manual adjustments name a real person instead of a static role. This is
  // display only — what they are allowed to do is still gated by
  // `inventory-permissions`, whose actor is deliberately not wired to login.
  const actorLabel = actorName();

  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [typeDropdownOpen, setTypeDropdownOpen] = useState(false);
  const typeDropdownRef = useRef<HTMLDivElement>(null);
  const [category, setCategory] = useState('All');
  const [categoryDropdownOpen, setCategoryDropdownOpen] = useState(false);
  const categoryDropdownRef = useRef<HTMLDivElement>(null);
  // Multi-location filter. 'all' aggregates every location (default, backward
  // compatible); a specific id scopes the list + metrics to that location.
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [locationDropdownOpen, setLocationDropdownOpen] = useState(false);
  const locationDropdownRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [scanMode, setScanMode] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  // Which detail view is shown inside the expanded row. Only one table renders
  // at a time (segmented toggle) so the drill-down stays compact.
  const [detailTab, setDetailTab] = useState<'batches' | 'activity'>('batches');
  // Clicking a balance card (On hand / Available / Reserved / Allocated / Quarantined)
  // filters the batch table below to the lots contributing to that metric. Click the
  // active card again to clear the filter. Reset whenever a different row expands.
  const [metricFilter, setMetricFilter] = useState<'onHand' | 'available' | 'reserved' | 'allocated' | 'quarantined' | null>(null);


  // Close the category dropdown when clicking outside of it.
  useEffect(() => {
    if (!categoryDropdownOpen) return;
    function onClick(e: MouseEvent) {
      if (categoryDropdownRef.current && !categoryDropdownRef.current.contains(e.target as Node)) {
        setCategoryDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [categoryDropdownOpen]);

  // Close the type dropdown when clicking outside of it.
  useEffect(() => {
    if (!typeDropdownOpen) return;
    function onClick(e: MouseEvent) {
      if (typeDropdownRef.current && !typeDropdownRef.current.contains(e.target as Node)) {
        setTypeDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [typeDropdownOpen]);

  // Close the location dropdown when clicking outside of it.
  useEffect(() => {
    if (!locationDropdownOpen) return;
    function onClick(e: MouseEvent) {
      if (locationDropdownRef.current && !locationDropdownRef.current.contains(e.target as Node)) {
        setLocationDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [locationDropdownOpen]);

  // Modals
  const [addOpen, setAddOpen] = useState(false);
  const [editItem, setEditItem] = useState<InventoryItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<InventoryItem | null>(null);
  const [restockTarget, setRestockTarget] = useState<InventoryItem | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<InventoryItem | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);

  // Recipe popup — the exact same builder used in Step 5.
  const [recipeSeed, setRecipeSeed] = useState<RecipeSeed | null>(null);

  /** An item's real store batches, or one implicit opening lot if it has none. */
  const batchesFor = (item: InventoryItem): ItemBatch[] => {
    const own = batches.filter((b) => b.itemId === item.id);
    if (own.length > 0) return own;
    return item.currentStock > 0 ? [openingBatch(item)] : [];
  };

  /** Displayed (batch-aware) view of an item, sourced from the store ledger. */
  const viewOf = (item: InventoryItem) => {
    const all = batchesFor(item);
    const open = all.filter((b) => b.qtyRemaining > 0);
    const stock = +open.reduce((s, b) => s + b.qtyRemaining, 0).toFixed(2);
    const unitCost = weightedAvgCost(open, item.unitCost);
    // Rule 13 breakdown, derived from the same open batches. `value` follows the
    // spec: only the freely-available stock is valued (availableQty × batchCost).
    const bal = deriveStockBalance(open, item.unitCost);
    const value = bal.totalValue;
    const expiredQty = +open
      .filter((b) => {
        const d = daysUntil(b.expiryDate);
        return d !== null && d < 0;
      })
      .reduce((s, b) => s + b.qtyRemaining, 0)
      .toFixed(2);
    const nearestExpiryDays = open
      .map((b) => daysUntil(b.expiryDate))
      .filter((d): d is number => d !== null && d >= 0)
      .sort((a, b) => a - b)[0];
    let status: DisplayStatus;
    if (stock === 0) status = 'Out of Stock';
    else if (expiredQty > 0) status = 'Expired';
    else if (stock <= item.reorderPoint) status = 'Low Stock';
    else if (nearestExpiryDays !== undefined && nearestExpiryDays <= 7) status = 'Expiring Soon';
    else status = 'OK';
    return {
      batches: all,
      open,
      stock,
      unitCost,
      value,
      status,
      nearestExpiryDays,
      expiredQty,
      // Rule 13 balance breakdown.
      onHand: bal.onHand,
      reserved: bal.reserved,
      allocated: bal.allocated,
      quarantined: bal.quarantined,
      available: bal.available,
    };
  };

  const categories = useMemo(
    () => Array.from(new Set<string>([...ITEM_CATEGORIES, ...items.map((i) => i.category)])),
    [items],
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter((i) => {
        if (typeFilter === 'ingredient' && i.itemType !== 'Ingredient') return false;
        if (typeFilter === 'direct' && i.itemType !== 'Purchasable') return false;
        if (category !== 'All' && i.category !== category) return false;
        // The header's day window bounds by the item's own last-touched date.
        // Stock itself is a live figure, so this answers "which items moved in the
        // period", not "what was in the store then" — the location headline metrics
        // below deliberately stay whole-store, since they are current balances.
        if (!isDayInListWindow(i.lastUpdated, range)) return false;
        // When scoped to a specific location, only show items that hold stock there.
        if (locationFilter !== 'all' && itemStockAtLocation(i, locationFilter, transfers) <= 0)
          return false;
        if (
          q &&
          !i.name.toLowerCase().includes(q) &&
          !i.category.toLowerCase().includes(q) &&
          !i.sku.toLowerCase().includes(q)
        )
          return false;
        return true;
      })
      .map((i) => ({ item: i, view: viewOf(i) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, typeFilter, category, query, batches, locationFilter, transfers, range]);

  // The banner's Export writes the rows the Period window and the
  // location/type/category/search filters leave visible. Value is the RAW number
  // behind the `money()` text.
  useEffect(
    () =>
      registerExportProvider('stock-levels', () => ({
        filename: 'stock-levels',
        headers: ['Item', 'SKU', 'Category', 'Type', 'Unit', 'Stock Level', 'Reorder Point', 'Value', 'Status'],
        rows: rows.map(({ item, view }) => [
          item.name,
          item.sku,
          item.category,
          item.itemType === 'Purchasable' ? 'Direct' : 'Ingredient',
          item.unit,
          view.stock,
          item.reorderPoint,
          view.value,
          view.status,
        ]),
      })),
    [rows],
  );

  // Four headline metrics for the active location scope (see the Multi-Location
  // module): Total Stock across the business, the scoped Location Stock, and the
  // in-flight Incoming / Outgoing transfer quantities for that location.
  const locationSummary = useMemo(() => {
    if (locationFilter === 'all') return null;
    return computeLocationStockSummary(items, transfers, locationFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, transfers, locationFilter, batches]);

  const activeLocationName = useMemo(
    () => locations.find((l) => l.id === locationFilter)?.name ?? '',
    [locations, locationFilter],
  );

  const summary = useMemo(() => {
    const views = items.map(viewOf);
    return {
      total: items.length,
      value: views.reduce((s, v) => s + v.value, 0),
      lowOut: views.filter((v) => v.status === 'Low Stock' || v.status === 'Out of Stock').length,
      expiring: views.filter((v) => v.status === 'Expiring Soon' || v.status === 'Expired').length,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, batches]);

  const recipesUsing = (itemId: number): InventoryRecipe[] =>
    recipes.filter((r) => r.lines.some((l) => l.itemId === itemId));

  /**
   * Resolve a scanned/typed barcode to an item. Hardware scanners behave like a
   * keyboard that types the code and emits Enter, so we treat Enter as a scan:
   * an exact SKU/barcode match wins, otherwise fall back to the first item whose
   * SKU contains the code. On a hit we expand and reveal that row.
   */
  const handleScan = () => {
    const code = query.trim();
    if (!code) return;
    const lc = code.toLowerCase();
    const hit =
      items.find((i) => i.sku.toLowerCase() === lc) ??
      items.find((i) => i.sku.toLowerCase().includes(lc));
    if (hit) {
      setExpanded(hit.id);
      setQuery('');
      requestAnimationFrame(() => {
        document
          .getElementById(`stock-row-${hit.id}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      toast.push(`Scanned ${hit.name}`);
    } else {
      toast.push(`No item with barcode "${code}"`);
    }
  };

  const openRecipe = (r: InventoryRecipe) =>
    setRecipeSeed({ name: r.linkedProduct?.trim() || r.name, price: r.sellingPrice });

  // The "Bulk Import" and "Add Item" actions now live in the admin panel top
  // bar. They fire these events, which we handle here to open the dialogs.
  useEffect(() => {
    const onBulk = () => setBulkOpen(true);
    const onAdd = () => setAddOpen(true);
    window.addEventListener('pos:stock-bulk-import', onBulk as EventListener);
    window.addEventListener('pos:stock-add-item', onAdd as EventListener);
    return () => {
      window.removeEventListener('pos:stock-bulk-import', onBulk as EventListener);
      window.removeEventListener('pos:stock-add-item', onAdd as EventListener);
    };
  }, []);

  return (
    <div className="flex h-full flex-col gap-5">
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        <StatCard label="Total Items" value={String(summary.total)} delta="" positive hint="All stock items" />
        <StatCard label="Stock Value" value={money(summary.value)} delta="" positive hint="Batch-weighted value" />
        <StatCard label="Low / Out of Stock" value={String(summary.lowOut)} delta="" positive={summary.lowOut === 0} hint="Need attention" />
        <StatCard label="Expiring / Expired" value={String(summary.expiring)} delta="" positive={summary.expiring === 0} hint="Within 7 days or past" />
      </div>

      {/* Location scope metrics — only when a specific location is selected. */}
      {locationSummary && (
        <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
          <StatCard label="Total Stock" value={String(locationSummary.totalStock)} delta="" positive hint="Across all locations" />
          <StatCard label="Location Stock" value={String(locationSummary.locationStock)} delta="" positive hint={`On hand at ${activeLocationName}`} />
          <StatCard label="Incoming Transfer" value={String(locationSummary.incoming)} delta="" positive hint="In-flight, arriving here" />
          <StatCard label="Outgoing Transfer" value={String(locationSummary.outgoing)} delta="" positive hint="In-flight, leaving here" />
        </div>
      )}

      {/* Toolbar — unified card, matching the Categories screen: flexing search on
          the left, segmented filter groups on the right. */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        {/* Search — flexes to fill, on the left */}
        <div className="relative min-w-[200px] flex-1">
          {scanMode ? (
            <ScanLine className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-emerald-500" />
          ) : (
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          )}
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // Enter triggers a scan lookup. Ignore while an IME is composing.
              if (
                e.key === 'Enter' &&
                !e.nativeEvent.isComposing &&
                e.keyCode !== 229 &&
                (scanMode || query.trim().length > 0)
              ) {
                e.preventDefault();
                if (scanMode) handleScan();
              }
            }}
            placeholder={scanMode ? 'Scan or type a barcode, then Enter...' : 'Search name, category or barcode...'}
            className={`w-full rounded-lg border bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400 ${
              scanMode ? 'border-emerald-300 ring-2 ring-emerald-200' : 'border-gray-200'
            }`}
          />
        </div>

        {/* Type filter — detached custom dropdown, matching the category dropdown */}
        <div className="relative" ref={typeDropdownRef}>
          <button
            type="button"
            onClick={() => setTypeDropdownOpen((o) => !o)}
            className="w-auto min-w-[9rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:ring-2 focus:ring-gray-900/10"
          >
            {typeFilter === 'all' ? 'All Types' : TYPE_FILTERS.find((t) => t.key === typeFilter)?.label}
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
          </button>
          {typeDropdownOpen && (
            <div className="scrollbar-hide absolute top-full left-0 right-0 z-50 mt-1 max-h-60 min-w-[9rem] overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
              {TYPE_FILTERS.map((t) => {
                const label = t.key === 'all' ? 'All Types' : t.label;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => {
                      setTypeFilter(t.key);
                      setTypeDropdownOpen(false);
                    }}
                    className={`w-full px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                      typeFilter === t.key ? 'font-semibold text-gray-900' : 'text-gray-700'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Category dropdown — detached custom dropdown, matching the Categories page */}
        <div className="relative" ref={categoryDropdownRef}>
          <button
            type="button"
            onClick={() => setCategoryDropdownOpen((o) => !o)}
            className="w-auto min-w-[9rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:ring-2 focus:ring-gray-900/10"
          >
            {category === 'All' ? 'All Categories' : category}
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
          </button>
          {categoryDropdownOpen && (
            <div className="scrollbar-hide absolute top-full left-0 right-0 z-50 mt-1 min-w-[9rem] overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
              <button
                type="button"
                onClick={() => {
                  setCategory('All');
                  setCategoryDropdownOpen(false);
                }}
                className={`w-full px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  category === 'All' ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                All Categories
              </button>
              {categories.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => {
                    setCategory(c);
                    setCategoryDropdownOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                    category === c ? 'font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {c}
                </button>
              ))}
            </div>
          )}
        </div>


        {/* Location filter — scopes the list, the metrics and the table to one
            storage location. 'all' keeps the aggregate view. */}
        <div className="relative" ref={locationDropdownRef}>
          <button
            type="button"
            onClick={() => setLocationDropdownOpen((o) => !o)}
            className="w-auto min-w-[9rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:ring-2 focus:ring-gray-900/10"
          >
            {locationFilter === 'all' ? 'All Locations' : activeLocationName || 'All Locations'}
            <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
          </button>
          {locationDropdownOpen && (
            <div className="scrollbar-hide absolute top-full left-0 right-0 z-50 mt-1 max-h-60 min-w-[9rem] overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
              <button
                type="button"
                onClick={() => {
                  setLocationFilter('all');
                  setLocationDropdownOpen(false);
                }}
                className={`w-full px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  locationFilter === 'all' ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                All Locations
              </button>
              {locations.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => {
                    setLocationFilter(l.id);
                    setLocationDropdownOpen(false);
                  }}
                  className={`w-full px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                    locationFilter === l.id ? 'font-semibold text-gray-900' : 'text-gray-700'
                  }`}
                >
                  {l.name}
                </button>
              ))}
            </div>
          )}
        </div>


        {/* Scan toggle — matches the categories action button */}
        <button
          type="button"
          onClick={() => setScanMode((s) => !s)}
          aria-pressed={scanMode}
          title="Toggle barcode scan mode"
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-[13px] transition-colors ${
            scanMode
              ? 'border-black bg-black text-white hover:bg-gray-800'
              : 'border-gray-300 bg-white text-gray-900 hover:border-gray-400 hover:bg-gray-100'
          }`}
        >
          <ScanLine className="h-4 w-4" />
          {scanMode ? 'Scanning' : 'Scan'}
        </button>
      </div>

      {/* Table */}
        <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-hidden">
          {/* Fixed header — the vertical scrollbar below affects only the item rows */}
          <table className="w-full table-fixed border-collapse text-[12px]" style={{ minWidth: STOCK_TABLE_MIN_WIDTH }}>
            <StockColGroup />
            <thead>
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                {['Item', 'Category', 'Type', 'Unit', 'Stock Level', 'Reorder', 'Value', 'Status', 'Actions'].map((h, idx) => (
                  <th key={`${h}-${idx}`} className={`text-[12px] whitespace-nowrap px-3 py-3 font-normal ${h === 'Item' ? 'text-left pl-16 text-white' : 'text-center'}`}>{h}</th>
                ))}
              </tr>
            </thead>
          </table>
          {/* Scrollable body — vertical scrollbar starts here, below the header */}
          <div className="inv-no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto" style={{ minWidth: STOCK_TABLE_MIN_WIDTH }}>
            <table className={`w-full table-fixed border-collapse text-[12px]${rows.length === 0 ? ' h-full' : ''}`} style={{ minWidth: STOCK_TABLE_MIN_WIDTH }}>
              <StockColGroup />
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-3 py-0 align-middle">
                      <LiveEmptyState filtered={false} title="No items found" body="Items created with Add Item appear here." glyphSrc="/icons/stock-boxes.png" />
                    </td>
                  </tr>
                )}
              {rows.map(({ item, view }) => {
                const isOpen = expanded === item.id;

                const openBatches = view.open;
                // Every batch for this item, open first then closed (finished),
                // so the drill-down can show each batch's Open/Closed status.
                const allBatches = [...view.batches].sort(
                  (a, b) => (b.qtyRemaining > 0 ? 1 : 0) - (a.qtyRemaining > 0 ? 1 : 0),
                );
                // When a balance card is active, narrow the batch table to the lots
                // that actually contribute to that metric. Null = show every batch.
                const filteredBatches = !isOpen || !metricFilter
                  ? allBatches
                  : allBatches.filter((b) => {
                      switch (metricFilter) {
                        case 'onHand': return b.qtyRemaining > 0;
                        case 'available': return batchAvailableQty(b) > 0;
                        case 'reserved': return (b.reserved ?? 0) > 0;
                        case 'allocated': return (b.allocated ?? 0) > 0;
                        case 'quarantined': return batchQuarantinedQty(b) > 0;
                        default: return true;
                      }
                    });
                const itemMovements = isOpen
                  ? movements.filter((m) => m.itemId === item.id).slice(0, 6)
                  : [];
                return (
                  <FragmentRow key={item.id}>
                    <tr
                      id={`stock-row-${item.id}`}
                      onClick={() => {
                        setExpanded(isOpen ? null : item.id);
                        setMetricFilter(null);
                        if (!isOpen) setDetailTab('batches');
                      }}
                      aria-expanded={isOpen}
                      className={`group cursor-pointer border-b border-gray-100 transition-colors hover:bg-gray-50 ${isOpen ? 'bg-gray-50' : ''}`}
                    >
                      <td className="text-[12px] font-normal px-3 py-3">
                        <div className="flex items-center gap-3">
                          <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${CATEGORY_BADGE}`}>
                            <Package className="h-4 w-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="truncate font-normal text-gray-900">{item.name}</div>
                            <div className="font-mono text-[12px] text-gray-400">{item.sku}</div>
                          </div>
                        </div>
                      </td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center"><Badge className={`${CATEGORY_BADGE} w-24 justify-center !py-1`}>{item.category}</Badge></td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center">
                        <Badge className={`w-24 justify-center !py-1 ${CATEGORY_BADGE}`}>
                          {item.itemType === 'Purchasable' ? 'Direct' : 'Ingredient'}
                        </Badge>
                      </td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-500">{item.unit}</td>
                      <td className="text-[12px] font-normal px-3 py-3">
                        <div className="flex flex-col gap-1.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className={`text-[12px] font-normal tabular-nums ${
                              view.stock === 0 ? 'text-red-500' : view.stock <= item.reorderPoint ? 'text-amber-500' : 'text-emerald-600'
                            }`}>{view.stock}</span>
                            <span className="text-[12px] font-normal text-gray-400">{item.unit}</span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
                            <div
                              className={`h-full rounded-full transition-all ${stockBarTone(view.stock, item.reorderPoint)}`}
                              style={{ width: `${Math.max(view.stock === 0 ? 0 : 6, Math.min(100, (view.stock / Math.max(item.reorderPoint * 2, view.stock, 1)) * 100))}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-500 tabular-nums">{item.reorderPoint}</td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center text-gray-900 tabular-nums">{money(view.value)}</td>
                      <td className="text-[12px] font-normal px-3 py-3 text-center">
                        <Badge className={`${DISPLAY_BADGE[view.status]} w-28 justify-center !px-1 !py-1 text-[12px]`}>{view.status}</Badge>
                      </td>
                      <td className="text-[12px] font-normal px-3 py-3">
                        <div onClick={(e) => e.stopPropagation()} className="flex items-center justify-center gap-0.5 opacity-60 transition-opacity group-hover:opacity-100">
                          <button
                            onClick={() => setRestockTarget(item)}
                            aria-label={`Raise procurement demand for ${item.name}`}
                            title="Restock via procurement"
                            className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-emerald-50"
                          >
                            <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/image-zlG3aKRFzSIOsZzCnIBeXLINB8m4wA.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                          </button>
                          <button
                            onClick={() => setAdjustTarget(item)}
                            aria-label={`Adjust ${item.name}`}
                            title="Adjust stock"
                            className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"
                          >
                            <svg className="h-[15px] w-[15px]" viewBox="0 0 512 512" fill="currentColor" aria-hidden="true">
                              <rect x="16" y="75" width="480" height="30" rx="15" />
                              <rect x="300" y="16" width="130" height="150" rx="20" />
                              <rect x="16" y="241" width="480" height="30" rx="15" />
                              <rect x="80" y="181" width="130" height="150" rx="20" />
                              <rect x="16" y="405" width="480" height="30" rx="15" />
                              <rect x="300" y="346" width="130" height="150" rx="20" />
                            </svg>
                          </button>
                          {/* ������������������������������18 Return to supplier — only shows when this item
                              still has unused (available) batch stock sourced
                              from a GRN; used-up stock is excluded automatically. */}
                          <ReturnActionButton
                            scope={{ kind: 'item', id: item.id }}
                            label={`Return ${item.name} to supplier`}
                            className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"
                          />
                          <button onClick={() => setEditItem(item)} aria-label={`Edit ${item.name}`} title="Edit" className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"><img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /></button>
                          <button onClick={() => setDeleteTarget(item)} aria-label={`Delete ${item.name}`} title="Delete" className="flex items-center rounded-md p-1.5 text-gray-900 transition-colors hover:bg-red-50"><img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" /></button>
                        </div>
                      </td>
                    </tr>

                    {isOpen && (
                      <tr className="border-b border-gray-100 bg-gray-50/40">
                        <td colSpan={9} className="text-[12px] font-normal px-6 py-5">
                          {/* Segmented toggle — only one detail table renders at a
                              time to keep the drill-down compact. Centered. */}
                          <div className="mb-4 flex justify-center">
                          <div className="inline-flex items-center gap-1 rounded-xl border border-gray-200 bg-white p-1 shadow-sm">
                            {([
                              { key: 'batches', label: 'Open Batches', icon: Layers, count: openBatches.length },
                              { key: 'activity', label: 'Recent Activity', icon: History, count: itemMovements.length },
                            ] as const).map((t) => {
                              const active = detailTab === t.key;
                              return (
                                <button
                                  key={t.key}
                                  type="button"
                                  onClick={() => setDetailTab(t.key)}
                                  className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-[12px] font-normal transition-colors ${
                                    active ? 'bg-black text-white shadow-sm' : 'text-gray-500 hover:bg-gray-100 hover:text-gray-900'
                                  }`}
                                >
                                  <t.icon className="h-3.5 w-3.5" />
                                  {t.label}
                                  <span
                                    className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[12px] font-normal tabular-nums ${
                                      active ? 'bg-white/20 text-white' : 'bg-gray-100 text-gray-500'
                                    }`}
                                  >
                                    {t.count}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                          </div>

                          <div className="grid grid-cols-1 gap-6">
                            {/* Open batches */}
                            <div className={detailTab === 'batches' ? '' : 'hidden'}>
                              {/* Rule 13 balance — derived from the batches below, never edited directly. */}
                              <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
                                {([
                                  { key: 'onHand', label: 'On hand', value: view.onHand, tone: 'text-gray-900', ring: 'ring-gray-400', hint: 'Physical stock' },
                                  { key: 'available', label: 'Available', value: view.available, tone: 'text-emerald-700', ring: 'ring-emerald-500', hint: 'Free to use / sell' },
                                  { key: 'reserved', label: 'Reserved', value: view.reserved, tone: 'text-amber-700', ring: 'ring-amber-500', hint: 'Committed to orders' },
                                  { key: 'allocated', label: 'Allocated', value: view.allocated, tone: 'text-sky-700', ring: 'ring-sky-500', hint: 'In-flight / production' },
                                  { key: 'quarantined', label: 'Quarantined', value: view.quarantined, tone: 'text-red-700', ring: 'ring-red-500', hint: 'On hold / damaged' },
                                ] as const).map((m) => {
                                  const active = metricFilter === m.key;
                                  return (
                                    <button
                                      type="button"
                                      key={m.label}
                                      onClick={() => setMetricFilter(active ? null : m.key)}
                                      aria-pressed={active}
                                      title={active ? 'Show all batches' : `Show batches contributing to ${m.label}`}
                                      className={`rounded-lg border bg-white px-3 py-2 text-left transition-all hover:border-gray-300 hover:shadow-sm ${active ? `border-transparent ring-2 ${m.ring}` : 'border-gray-200'}`}
                                    >
                                      <div className="text-[12px] font-normal uppercase tracking-wider text-gray-400">{m.label}</div>
                                      <div className={`mt-0.5 text-[12px] font-normal tabular-nums ${m.tone}`}>
                                        {(+m.value.toFixed(3)).toLocaleString()} <span className="text-[12px] font-normal text-gray-400">{item.unit}</span>
                                      </div>
                                      <div className="text-[12px] text-gray-400">{m.hint}</div>
                                    </button>
                                  );
                                })}
                              </div>
                              <p className="mb-3 text-[12px] text-gray-400">
                                {'available = on hand − reserved − allocated − quarantined'} · valued at{' '}
                                <span className="font-normal text-gray-600">{money(view.value)}</span> (available × batch cost)
                              </p>
                              {allBatches.length === 0 ? (
                                <p className="rounded-lg border border-dashed border-gray-200 bg-white px-3 py-4 text-center text-[12px] text-gray-400">No batches.</p>
                              ) : filteredBatches.length === 0 ? (
                                <p className="rounded-lg border border-dashed border-gray-200 bg-white px-3 py-4 text-center text-[12px] text-gray-400">
                                  No batches contributing to this metric.{' '}
                                  <button type="button" onClick={() => setMetricFilter(null)} className="font-normal text-gray-600 underline hover:text-gray-900">Show all</button>
                                </p>
                              ) : (
                                <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                                  <table className="w-full border-collapse text-[12px]">
                                    <thead>
                                      <tr className="border-b border-gray-100 bg-gray-50 text-center text-[12px] text-gray-500">
                                        <th className="text-[12px] px-3 py-2 font-normal">Batch</th>
                                        <th className="text-[12px] px-3 py-2 font-normal">Status</th>
                                        <th className="text-[12px] px-3 py-2 font-normal">On hand</th>
                                        <th className="text-[12px] px-3 py-2 font-normal">Available</th>
                                        <th className="text-[12px] px-3 py-2 font-normal">Cost</th>
                                        <th className="text-[12px] px-3 py-2 font-normal">Expiry</th>
                                        <th className="text-[12px] px-3 py-2 font-normal" />
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {filteredBatches.map((b) => {
                                        const d = daysUntil(b.expiryDate);
                                        const expired = d !== null && d < 0;
                                        const soon = d !== null && d >= 0 && d <= 7;
                                        // Spec §2 — a lot booked by a PO but not yet confirmed in Receiving.
                                        // It holds 0 on-hand and is excluded from value; show the demand instead.
                                        const pending = b.receiptStatus === 'Pending';
                                        const batchReturnedQty = supplierReturns.reduce(
                                          (s, rt) => s + rt.lines.filter((rl) => rl.batchId === b.id).reduce((a, rl) => a + rl.qty, 0),
                                          0,
                                        );
                                        const isReturned = !pending && b.qtyRemaining <= 0 && batchReturnedQty > 0;
                                        const closed = !pending && !isReturned && b.qtyRemaining <= 0;
                                        const sealed = !pending && !closed && !isReturned && b.qtyRemaining >= b.qtyReceived;
                                        const partial = b.receiptStatus === 'Partially Received';
                                        const avail = batchAvailableQty(b);
                                        const quar = batchQuarantinedQty(b);
                                        const resv = Math.max(0, b.reserved ?? 0);
                                        const alloc = Math.max(0, b.allocated ?? 0);
                                        const encumbered = quar + resv + alloc;
                                        const holds = [
                                          resv > 0 ? `${resv} reserved` : null,
                                          alloc > 0 ? `${alloc} allocated` : null,
                                          quar > 0 ? `${quar} ${b.damaged ? 'damaged' : 'quarantined'}` : null,
                                        ].filter(Boolean) as string[];
                                        return (
                                          <tr key={b.id} className={`border-b border-gray-100 last:border-0 ${pending ? 'bg-amber-50/50' : isReturned ? 'bg-purple-50/40 text-purple-900' : closed ? 'bg-gray-50/60 text-gray-400' : expired ? 'bg-red-50/60' : ''}`}>
                                            <td className="text-[12px] font-normal px-3 py-2 text-center font-mono text-[12px] text-gray-500">{b.batchNo}</td>
                                            <td className="text-[12px] font-normal px-3 py-2 text-center">
                                              {pending ? (
                                                <span className="inline-flex items-center justify-center rounded-full bg-amber-100 px-2 py-0.5 text-[12px] font-normal uppercase tracking-wide text-amber-700">Pending</span>
                                              ) : isReturned ? (
                                                <span className="inline-flex items-center justify-center rounded-full bg-purple-100 px-2 py-0.5 text-[12px] font-normal uppercase tracking-wide text-purple-700">Returned</span>
                                              ) : partial ? (
                                                <span className="inline-flex items-center justify-center rounded-full bg-indigo-100 px-2 py-0.5 text-[12px] font-normal uppercase tracking-wide text-indigo-700">Partial</span>
                                              ) : closed ? (
                                                <span className="inline-flex items-center justify-center rounded-full bg-gray-200 px-2 py-0.5 text-[12px] font-normal uppercase tracking-wide text-gray-500">Closed</span>
                                              ) : sealed ? (
                                                <span className="inline-flex items-center justify-center rounded-full bg-sky-100 px-2 py-0.5 text-[12px] font-normal uppercase tracking-wide text-sky-700">Sealed</span>
                                              ) : (
                                                <span className="inline-flex items-center justify-center rounded-full bg-emerald-100 px-2 py-0.5 text-[12px] font-normal uppercase tracking-wide text-emerald-700">Open</span>
                                              )}
                                            </td>
                                            <td className={`text-[12px] font-normal px-3 py-2 text-center tabular-nums ${pending ? 'text-amber-700' : isReturned ? 'text-purple-700' : closed ? 'text-gray-400' : 'text-gray-900'}`}>
                                              {pending ? (
                                                <span className="inline-flex flex-col leading-tight">
                                                  <span>0 {item.unit}</span>
                                                  <span className="text-[12px] font-normal uppercase tracking-wide text-amber-600">{b.demandedQty ?? 0} {item.unit} on order</span>
                                                </span>
                                              ) : isReturned ? (
                                                <span className="inline-flex flex-col leading-tight">
                                                  <span>0 {item.unit}</span>
                                                  <span className="text-[11px] font-normal text-purple-600">({batchReturnedQty} {item.unit} returned)</span>
                                                </span>
                                              ) : (
                                                <>{b.qtyRemaining} {item.unit}</>
                                              )}
                                            </td>
                                            <td className={`text-[12px] font-normal px-3 py-2 text-center tabular-nums ${closed ? 'text-gray-400' : encumbered > 0 ? 'text-emerald-700' : 'text-gray-900'}`}>
                                              <span className="font-normal">{avail}</span> {item.unit}
                                              {holds.length > 0 && (
                                                <div className="mt-0.5 text-[12px] font-normal uppercase tracking-wide text-gray-400">{holds.join(' · ')}</div>
                                              )}
                                            </td>
                                            <td className="text-[12px] font-normal px-3 py-2 text-center tabular-nums text-gray-700">{money(b.unitCost)}</td>
                                            <td className="text-[12px] font-normal px-3 py-2 text-center text-gray-600">
                                              {b.expiryDate ? (
                                                <span className={`inline-flex items-center gap-1 ${closed ? 'text-gray-400' : expired ? 'font-normal text-red-600' : soon ? 'font-normal text-orange-600' : ''}`}>
                                                  {!closed && expired && <AlertTriangle className="h-3 w-3" />}
                                                  {b.expiryDate}
                                                  {closed ? '' : expired ? ' (expired)' : soon ? ` (${d}d)` : ''}
                                                </span>
                                              ) : (
                                                <span className="text-gray-300">—</span>
                                              )}
                                            </td>
                                            <td className="text-[12px] font-normal px-3 py-2 text-center">
                                              {!closed && expired && b.id > 0 && (
                                                <button
                                                  onClick={() => {
                                                    logWastage({
                                                      itemId: item.id,
                                                      qtyWasted: b.qtyRemaining,
                                                      reason: 'Expired',
                                                      reportedBy: actorLabel,
                                                      notes: `Batch ${b.batchNo} written off (expired)`,
                                                      batchId: b.id,
                                                      // A batch can only be written off once —
                                                      // guards against double-click double-draw.
                                                      clientRef: `writeoff:${b.id}`,
                                                    });
                                                    toast.push(`Wrote off ${b.qtyRemaining} ${item.unit} of ${item.name} (expired)`, 'info');
                                                  }}
                                                  className="rounded-md bg-red-600 px-2 py-1 text-[12px] font-normal text-white hover:bg-red-700"
                                                >
                                                  Write off
                                                </button>
                                              )}
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Recent movements — the audit trail */}
                          <div className={detailTab === 'activity' ? '' : 'hidden'}>
                            {itemMovements.length === 0 ? (
                              <p className="rounded-lg border border-dashed border-gray-200 bg-white px-3 py-4 text-center text-[12px] text-gray-400">No stock movements yet.</p>
                            ) : (
                              <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                                <table className="w-full border-collapse text-[12px]">
                                  <thead>
                                    <tr className="border-b border-gray-100 bg-gray-50 text-center text-[12px] text-gray-500">
                                      <th className="text-[12px] px-3 py-2 font-normal text-center">Date</th>
                                      <th className="text-[12px] px-3 py-2 font-normal text-center">Type</th>
                                      <th className="text-[12px] px-3 py-2 font-normal text-center">Change</th>
                                      <th className="text-[12px] px-3 py-2 font-normal text-center">Balance</th>
                                      <th className="text-[12px] px-3 py-2 font-normal text-center">Reason</th>
                                      <th className="text-[12px] px-3 py-2 font-normal text-center">By</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {itemMovements.map((m) => (
                                      <tr key={m.id} className="border-b border-gray-100 last:border-0">
                                        <td className="text-[12px] font-normal px-3 py-2 text-center text-gray-500">{m.date}</td>
                                        <td className="text-[12px] font-normal px-3 py-2 text-center text-gray-700">{m.type}</td>
                                        <td className={`text-[12px] font-normal px-3 py-2 text-center tabular-nums ${m.qtyChange >= 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                                          {m.qtyChange >= 0 ? '+' : ''}{m.qtyChange} {item.unit}
                                        </td>
                                        <td className="text-[12px] font-normal px-3 py-2 text-center tabular-nums text-gray-700">{m.balanceAfter} {item.unit}</td>
                                        <td className="text-[12px] font-normal px-3 py-2 text-center text-gray-600">{m.reason === 'Stock count correction' ? 'Stock Correction' : m.reason}</td>
                                        <td className="text-[12px] font-normal px-3 py-2 text-center text-gray-500">{m.user}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                  </FragmentRow>
                );
              })}
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      {addOpen && <ItemModal onClose={() => setAddOpen(false)} />}
      {editItem && <ItemModal item={editItem} onClose={() => setEditItem(null)} />}
      {deleteTarget && <DeleteItemModal item={deleteTarget} onClose={() => setDeleteTarget(null)} />}
      {restockTarget && (
        <RestockModal
          item={restockTarget}
          view={viewOf(restockTarget)}
          onClose={() => setRestockTarget(null)}
          onRestock={(lot) => {
            // A restock raises a pending purchase order — it does NOT add stock
            // yet. The PO appears in Procurement with a reserved batch number
            // (SKU-B2, B3, ...); the stock only lands once that PO is received
            // there via the receiving worksheet.
            restockItem(restockTarget.id, lot);
            toast.push(`PO raised for ${restockTarget.name} — ${lot.qty} ${restockTarget.unit} pending in Procurement. Receive it to book the batch.`);
            setRestockTarget(null);
          }}
        />
      )}
      {adjustTarget && (
        <AdjustModal
          item={adjustTarget}
          view={viewOf(adjustTarget)}
          onClose={() => setAdjustTarget(null)}
          onAdjust={(qtyChange, reason, unitCost) => {
            // An ADD never bumps stock directly. It raises a pending PO that
            // shows in Goods Receiving — the stock only lands in Stock Levels
            // after the receipt is confirmed in that PO's receiving window,
            // where the receiver records how many pieces arrived (more / less
            // than added), what was damaged and what was rejected. Removals
            // stay instant manual corrections.
            if (qtyChange > 0) {
              restockItem(adjustTarget.id, {
                qty: qtyChange,
                unitCost: unitCost ?? adjustTarget.unitCost,
                expiryDate: null,
                supplierId: adjustTarget.preferredSupplierId,
              });
              toast.push(`PO raised for ${adjustTarget.name} — ${qtyChange} ${adjustTarget.unit} is now in Goods Receiving. Confirm the receipt there (received / damaged / rejected) to book the stock.`);
            } else {
              adjustStockManual(adjustTarget.id, qtyChange, reason, actorLabel, unitCost);
              toast.push(`Adjusted ${adjustTarget.name} — ${qtyChange} ${adjustTarget.unit}`, 'info');
            }
            setAdjustTarget(null);
          }}
        />
      )}
      {bulkOpen && <BulkImportModal onClose={() => setBulkOpen(false)} />}

      {recipeSeed && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
          <button
            type="button"
            aria-label="Close recipe builder"
            onClick={() => setRecipeSeed(null)}
            className="absolute inset-0 bg-black/50"
          />
          <div className="relative z-10 mt-12 flex h-[640px] w-[880px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between bg-black px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10">
                  <ChefHat className="h-5 w-5 text-white" />
                </div>
                <div>
                  <h3 className="text-[12px] font-normal text-white">Recipe</h3>
                  <p className="text-[12px] text-gray-300">{`Costing for ${recipeSeed.name}`}</p>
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

/** Tiny helper so a row + its detail row can share one React key cleanly. */
function FragmentRow({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

/* ----------------------------- Add / Edit Item ---------------------------- */

/**
 * Builds a unique SKU/barcode from the item's category. Takes the first three
 * letters of the category as a prefix (padded to 3 chars) and appends the next
 * available zero-padded sequence number, skipping any SKU already in use so
 * every generated code is unique.
 */
function generateUniqueSku(category: string, items: { sku: string }[]): string {
  const prefix = (category || 'ITM')
    .replace(/[^A-Za-z]/g, '')
    .slice(0, 3)
    .toUpperCase()
    .padEnd(3, 'X');
  const used = new Set(items.map((i) => i.sku.trim().toUpperCase()));
  let n = 1;
  let candidate = `${prefix}-${String(n).padStart(3, '0')}`;
  while (used.has(candidate.toUpperCase())) {
    n += 1;
    candidate = `${prefix}-${String(n).padStart(3, '0')}`;
  }
  return candidate;
}

function ItemModal({ item, onClose }: { item?: InventoryItem; onClose: () => void }) {
  const suppliers = useSuppliers();
  const items = useInventoryItems();
  const toast = useToast();
  const isEdit = !!item;

  const [itemType, setItemType] = useState<ItemType>(item?.itemType ?? 'Ingredient');
  const [name, setName] = useState(item?.name ?? '');
  const [sku, setSku] = useState(() => item?.sku ?? generateUniqueSku(item?.category ?? ITEM_CATEGORIES[0], items));
  // Tracks whether the user has manually typed a SKU. Until they do, we keep
  // auto-generating a fresh unique SKU as the category changes.
  const [skuEdited, setSkuEdited] = useState(false);
  const [category, setCategory] = useState<ItemCategory>(item?.category ?? ITEM_CATEGORIES[0]);
  const [customCategory, setCustomCategory] = useState(false);
  const [unit, setUnit] = useState<ItemUnit>(item?.unit ?? ITEM_UNITS[0]);
  const [unitCost, setUnitCost] = useState<number>(item?.unitCost ?? 0);
  const [sellPrice, setSellPrice] = useState<number>(item?.sellPrice ?? 0);
  const initialSupplier = suppliers.find((supplier) => supplier.id === item?.preferredSupplierId) ?? suppliers[0];
  const [supplierName, setSupplierName] = useState(initialSupplier?.name ?? '');
  const [openingStock, setOpeningStock] = useState<number>(item?.currentStock ?? 0);
  const [reorderPoint, setReorderPoint] = useState<number>(item?.reorderPoint ?? 0);

  const [categoryOpen, setCategoryOpen] = useState(false);
  const categoryRef = useRef<HTMLDivElement>(null);
  const [unitOpen, setUnitOpen] = useState(false);
  const unitRef = useRef<HTMLDivElement>(null);
  const [supplierOpen, setSupplierOpen] = useState(false);
  const supplierRef = useRef<HTMLDivElement>(null);

  // Close the category dropdown when clicking outside of it.
  useEffect(() => {
    if (!categoryOpen) return;
    function onClick(e: MouseEvent) {
      if (categoryRef.current && !categoryRef.current.contains(e.target as Node)) setCategoryOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [categoryOpen]);

  // Close the unit dropdown when clicking outside of it.
  useEffect(() => {
    if (!unitOpen) return;
    function onClick(e: MouseEvent) {
      if (unitRef.current && !unitRef.current.contains(e.target as Node)) setUnitOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [unitOpen]);

  // Close the supplier dropdown when clicking outside of it.
  useEffect(() => {
    if (!supplierOpen) return;
    function onClick(e: MouseEvent) {
      if (supplierRef.current && !supplierRef.current.contains(e.target as Node)) setSupplierOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [supplierOpen]);

  // For new items the SKU is auto-generated. Regenerate it when the category
  // changes so the prefix stays meaningful — unless the user has taken over.
  useEffect(() => {
    if (isEdit || skuEdited) return;
    setSku(generateUniqueSku(category, items));
  }, [category, isEdit, skuEdited, items]);

  const purchasable = itemType === 'Purchasable';
  const existingCategories = useMemo(
    () =>
      Array.from(new Set<string>([...ITEM_CATEGORIES, ...items.map((i) => i.category)])).filter(
        (c) => c !== 'Equipment',
      ),
    [items],
  );

  const skuTaken =
    sku.trim().length > 0 &&
    items.some((i) => i.sku.toLowerCase() === sku.trim().toLowerCase() && i.id !== item?.id);
  const canSave =
    name.trim().length > 0 && sku.trim().length > 0 && !skuTaken && unitCost >= 0 && openingStock >= 0;

  const submit = () => {
    if (!canSave) return;
    const normalizedSupplierName = supplierName.trim();
    let preferredSupplierId = item?.preferredSupplierId ?? 0;
    if (normalizedSupplierName) {
      const existing = suppliers.find((supplier) => supplier.name.trim().toLowerCase() === normalizedSupplierName.toLowerCase());
      const supplier = existing ?? saveSupplier({
        name: normalizedSupplierName,
        contactPerson: '',
        email: '',
        phone: '',
        address: '',
        rating: 0,
        paymentTerms: 'Due on receipt',
        leadTime: 0,
        categories: [category],
        active: true,
        creditLimit: 0,
      });
      preferredSupplierId = supplier.id;
    }
    const saved = saveItem({
      id: item?.id,
      name: name.trim(),
      sku: sku.trim(),
      category: category as ItemCategory,
      unit,
      itemType,
      unitCost,
      sellPrice: purchasable ? sellPrice : null,
      preferredSupplierId,
      openingStock,
      reorderPoint,
      visibleInPos: false,
    });
    toast.push(isEdit ? `Saved — ${saved.name}` : `Item added — ${saved.name}`);
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={isEdit ? 'Edit Item' : 'Add New Item'}
      subtitle={isEdit ? 'Update this inventory item' : 'Add a new item to your inventory and recipes'}
      panelClassName="mt-12"
      bodyClassName="overflow-hidden"
      icon={isEdit ? <Pencil className="h-4 w-4" /> : <PackagePlus className="h-5 w-5" />}
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-[12px] font-normal text-gray-700 transition-colors hover:bg-gray-100"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!canSave}
            className="rounded-lg bg-black px-5 py-2 text-[12px] font-normal text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isEdit ? 'Save Changes' : 'Add Item'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Item type — full-width row at the top */}
        <div className="-mt-2">
          <div className="grid grid-cols-2 gap-2">
            <TypeCard active={itemType === 'Ingredient'} title="Ingredient" desc="Used in recipes — cost only" onClick={() => setItemType('Ingredient')} />
            <TypeCard active={itemType === 'Purchasable'} title="Purchasable" desc="Bought & sold to customers" onClick={() => setItemType('Purchasable')} />
          </div>
        </div>

        {/* The form fields */}
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel className="text-[10px]">Item Name <span className="text-red-500">*</span></FieldLabel>
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Fresh Cream" />
            </div>

            <div>
              <FieldLabel className="text-[10px]">SKU / Barcode <span className="text-red-500">*</span></FieldLabel>
              <Input value={sku} onChange={(e) => { setSku(e.target.value); setSkuEdited(true); }} placeholder="e.g. DAI-004" />
              {skuTaken && <p className="mt-1 text-[12px] font-normal text-red-500">That SKU is already in use.</p>}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel className="text-[10px]">Category</FieldLabel>
              {customCategory ? (
                <Input value={category} onChange={(e) => setCategory(e.target.value as ItemCategory)} placeholder="New category name" autoFocus />
              ) : (
                <div className="relative" ref={categoryRef}>
                  <button
                    type="button"
                    onClick={() => setCategoryOpen((o) => !o)}
                    className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-3 pr-9 text-left text-[12px] font-normal text-gray-900 outline-none transition-colors focus:border-gray-400"
                  >
                    {category}
                    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                  </button>
                  {categoryOpen && (
                    <div className="scrollbar-hide absolute top-full left-0 right-0 z-50 mt-1 overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                      {existingCategories.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => {
                            setCategory(c as ItemCategory);
                            setCategoryOpen(false);
                          }}
                          className={`w-full px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100 ${
                            category === c ? 'font-normal text-gray-900' : 'text-gray-700'
                          }`}
                        >
                          {c}
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => {
                          setCustomCategory(true);
                          setCategory('' as ItemCategory);
                          setCategoryOpen(false);
                        }}
                        className="w-full px-3 py-2 text-left text-[12px] font-normal text-gray-900 transition-colors hover:bg-gray-100"
                      >
                        + New category…
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div>
              <FieldLabel className="text-[10px]">Unit</FieldLabel>
              <div className="relative" ref={unitRef}>
                <button
                  type="button"
                  onClick={() => setUnitOpen((o) => !o)}
                  className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-3 pr-9 text-left text-[12px] font-normal text-gray-900 outline-none transition-colors focus:border-gray-400"
                >
                  {unit}
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                </button>
                  {unitOpen && (
                    <div className="absolute top-full left-0 right-0 z-50 mt-1 rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                      {ITEM_UNITS.map((u) => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => {
                          setUnit(u);
                          setUnitOpen(false);
                        }}
                        className={`w-full px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100 ${
                          unit === u ? 'font-normal text-gray-900' : 'text-gray-700'
                        }`}
                      >
                        {u}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

            <div>
              <FieldLabel className="text-[10px]">Supplier</FieldLabel>
              <div className="relative" ref={supplierRef}>
                <button
                  type="button"
                  onClick={() => setSupplierOpen((o) => !o)}
                  className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-3 pr-9 text-left text-[12px] font-normal text-gray-900 outline-none transition-colors focus:border-gray-400"
                >
                  {supplierName || 'No supplier'}
                  <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                </button>
                {supplierOpen && (
                  <div className="absolute top-full left-0 right-0 z-50 mt-1 max-h-60 overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                    <button
                      type="button"
                      onClick={() => {
                        setSupplierName('');
                        setSupplierOpen(false);
                      }}
                      className={`w-full px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100 ${
                        supplierName === '' ? 'font-normal text-gray-900' : 'text-gray-700'
                      }`}
                    >
                      No supplier
                    </button>
                    {suppliers.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          setSupplierName(s.name);
                          setSupplierOpen(false);
                        }}
                        className={`w-full px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100 ${
                          supplierName === s.name ? 'font-normal text-gray-900' : 'text-gray-700'
                        }`}
                      >
                        {s.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

          <div className={`grid gap-3 ${purchasable ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <div>
              <FieldLabel className="text-[10px]">Purchase Price Per Unit <span className="text-red-500">*</span></FieldLabel>
              <Input type="number" min={0} value={unitCost} onChange={(e) => setUnitCost(Math.max(0, Number(e.target.value)))} />
            </div>
            {purchasable && (
              <div>
                <FieldLabel className="text-[10px]">Sell Price</FieldLabel>
                <Input type="number" min={0} value={sellPrice} onChange={(e) => setSellPrice(Math.max(0, Number(e.target.value)))} />
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <FieldLabel className="text-[10px]">Opening Stock (units) <span className="text-red-500">*</span></FieldLabel>
              <Input type="number" min={0} value={openingStock} onChange={(e) => setOpeningStock(Math.max(0, Number(e.target.value)))} />
            </div>
            <div>
              <FieldLabel className="text-[10px]">Reorder Level (units)</FieldLabel>
              <Input type="number" min={0} value={reorderPoint} onChange={(e) => setReorderPoint(Math.max(0, Number(e.target.value)))} />
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

function TypeCard({ active, title, desc, onClick }: { active: boolean; title: string; desc: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex flex-col items-start gap-0.5 rounded-xl border p-3 text-left transition-all duration-150 ${
        active ? 'border-black bg-black text-white' : 'border-gray-200 bg-white text-gray-900 hover:border-gray-400'
      }`}
    >
      <span className="text-[12px] font-normal">{title}</span>
      <span className={`text-[12px] ${active ? 'text-gray-300' : 'text-gray-500'}`}>{desc}</span>
    </button>
  );
}

/* ------------------------------ Delete Item ------------------------------- */

function DeleteItemModal({ item, onClose }: { item: InventoryItem; onClose: () => void }) {
  const toast = useToast();
  const [blockedBy, setBlockedBy] = useState<string | null>(null);

  const remove = (force: boolean) => {
    const res = deleteItem(item.id, force);
    if (!res.ok) {
      setBlockedBy(res.blockedBy ?? 'a recipe');
      return;
    }
    toast.push(`Deleted — ${item.name}`, 'info');
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Delete Item"
      maxWidth="max-w-sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          {blockedBy ? (
            <Button variant="danger" onClick={() => remove(true)}>Delete Anyway</Button>
          ) : (
            <Button variant="danger" onClick={() => remove(false)}>Delete</Button>
          )}
        </>
      }
    >
      {blockedBy ? (
        <p className="text-[12px] text-gray-700">
          <span className="font-normal text-gray-900">{item.name}</span> is still used by the active recipe for{' '}
          <span className="font-normal text-gray-900">{blockedBy}</span>. Deleting it will affect that recipe&apos;s costing. Delete anyway?
        </p>
      ) : (
        <p className="text-[12px] text-gray-700">
          Delete <span className="font-normal text-gray-900">{item.name}</span> ({item.sku})? This cannot be undone.
        </p>
      )}
    </Modal>
  );
}

/* -------------------------------- Restock --------------------------------- */

/** The batch-aware stock + cost figures the modals reason about. */
interface StockView {
  stock: number;
  unitCost: number;
}

/** Today's date as a yyyy-mm-dd string for date inputs. */
function todayISO(): string {
  return new Date().toISOString().slice(0, 10);
}

/** Parse a yyyy-mm-dd string into a local-time Date (no timezone drift). */
function isoToDate(iso: string): Date | undefined {
  if (!iso) return undefined;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return undefined;
  return new Date(y, m - 1, d);
}

/** Format a local Date back to a yyyy-mm-dd string. */
function dateToISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Calendar-backed date field exchanging plain yyyy-mm-dd strings. */
function DateField({
  value,
  onChange,
  placeholder = 'Pick a date',
}: {
  value: string;
  onChange: (iso: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const selected = isoToDate(value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={`flex h-10 w-full items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-[12px] transition-colors hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-black/10 ${selected ? 'text-gray-900' : 'text-gray-400'}`}
        >
          <span className="tabular-nums">
            {selected ? selected.toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : placeholder}
          </span>
          <CalendarDays className="h-4 w-4 shrink-0 text-gray-400" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="z-[120] w-auto overflow-hidden rounded-3xl border-black bg-black p-0 shadow-2xl" align="end" side="bottom">
        <Calendar
          mode="single"
                      className="rounded-3xl border !border-black !bg-black p-4 pr-[calc(1rem+10px)] pl-[calc(1rem+10px)] text-white [--cell-size:--spacing(7)] [&_.rdp-caption_label]:font-normal [&_.rdp-caption_label]:text-white [&_.rdp-day_button]:text-white [&_.rdp-day_button:hover]:!bg-white/10 [&_.rdp-weekday]:text-white/40 [&_thead]:hidden [&_.rdp-weekdays]:!hidden [&_.rdp-month]:gap-2 [&_.rdp-month_grid]:-mt-2 [&_button]:text-white [&_[data-selected-single=true]]:!bg-white [&_[data-selected-single=true]]:!text-black [&_[data-today=true]]:!bg-white/10 [&_[data-today=true]]:!text-white"
          selected={selected}
          defaultMonth={selected}
          onSelect={(date) => {
            onChange(date ? dateToISO(date) : '');
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** A single labelled stat used inside the dark live-preview panels. */
function PreviewRow({
  label,
  value,
  strong,
  tone = 'default',
}: {
  label: string;
  value: React.ReactNode;
  strong?: boolean;
  tone?: 'default' | 'positive' | 'negative' | 'warning';
}) {
  const toneClass =
    tone === 'positive'
      ? 'text-emerald-400'
      : tone === 'negative'
        ? 'text-red-400'
        : tone === 'warning'
          ? 'text-amber-400'
          : 'text-white';
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[12px] text-gray-400">{label}</span>
      <span className={`tabular-nums ${strong ? 'text-[12px] font-normal' : 'text-[12px] font-normal'} ${toneClass}`}>{value}</span>
    </div>
  );
}

/** A single labelled stat rendered as a compact box, used in the batch preview grid. */
function PreviewBox({
  label,
  value,
  tone = 'default',
  size = 'md',
}: {
  label: string;
  value: React.ReactNode;
  tone?: 'default' | 'positive' | 'negative' | 'warning';
  size?: 'md' | 'sm';
}) {
  const toneClass =
    tone === 'positive'
      ? 'text-emerald-400'
      : tone === 'negative'
        ? 'text-red-400'
        : tone === 'warning'
          ? 'text-amber-400'
          : 'text-white';
  const labelClass = size === 'sm' ? 'text-[12px]' : 'text-[12px]';
  const valueClass = size === 'sm' ? 'text-[12px]' : 'text-[12px]';
  return (
    <div className="flex flex-col gap-0.5 rounded-lg bg-white/5 px-2.5 py-2">
      <span className={`${labelClass} text-gray-400`}>{label}</span>
      <span className={`${valueClass} font-normal tabular-nums ${toneClass}`}>{value}</span>
    </div>
  );
}

/**
 * Compact header shared by the Restock and Adjust screens — mirrors the summary
 * language of the Add Item form so the batch tools feel like the same family.
 */
function ItemSummaryStrip({ item, view }: { item: InventoryItem; view: StockView }) {
  const low = view.stock <= item.reorderPoint;
  const batches = useBatches();
  // Show the CURRENT IN-USE lot's price — the unit cost of the oldest open batch
  // consumed first under FIFO — rather than the whole-stock weighted average.
  const inUseCost = fifoNextUnitCost(batches, item.id, view.unitCost);
  // The open lots for this item, oldest-first. The first is the one currently
  // being drawn from; its qtyRemaining is the "in-use batch" quantity, while the
  // count of open lots tells the owner how many batches make up the total on-hand.
  const openLots = orderBatchesFifo(batches.filter((b) => b.itemId === item.id && b.qtyRemaining > 0));
  const inUseQty = openLots.length ? +openLots[0].qtyRemaining.toFixed(3) : 0;
  const batchCount = openLots.length;
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-black px-4 py-2 text-white shadow-sm">
      <div className="flex items-center gap-3">
        <div>
          <div className="flex items-center gap-2">
            <p className="text-[12px] font-normal text-white">{item.name}</p>
            <span className={`rounded-full px-2 py-0.5 text-[12px] font-normal ${CATEGORY_BADGE}`}>{item.category}</span>
          </div>
          <p className="mt-0.5 inline-block rounded-md bg-white/10 px-1.5 py-0.5 font-mono text-[12px] text-gray-300">{item.sku}</p>
        </div>
      </div>
      <div className="flex items-stretch gap-2">
        <div className="min-w-[76px] rounded-lg bg-white/5 px-2.5 py-1 text-left">
          <p className="text-[12px] text-gray-400">On hand (total)</p>
          <p className={`text-[12px] font-normal tabular-nums ${low ? 'text-amber-400' : 'text-white'}`}>{view.stock} {item.unit}</p>
        </div>
        <div className="min-w-[76px] rounded-lg bg-white/5 px-2.5 py-1 text-left">
          <p className="text-[12px] text-gray-400">In-use batch</p>
          <p className="text-[12px] font-normal tabular-nums text-white">
            {inUseQty} {item.unit}
            <span className="ml-1 text-[12px] font-normal text-gray-400">/ {batchCount} {batchCount === 1 ? 'lot' : 'lots'}</span>
          </p>
        </div>
        <div className="min-w-[76px] rounded-lg bg-white/5 px-2.5 py-1 text-left">
          <p className="text-[12px] text-gray-400">In-use cost</p>
          <p className="text-[12px] font-normal tabular-nums text-white">{money(inUseCost)}</p>
        </div>
        <div className="min-w-[76px] rounded-lg bg-white/5 px-2.5 py-1 text-left">
          <p className="text-[12px] text-gray-400">Reorder</p>
          <p className="text-[12px] font-normal tabular-nums text-white">{item.reorderPoint} {item.unit}</p>
        </div>
      </div>
    </div>
  );
}

function RestockModal({
  item,
  view,
  onClose,
  onRestock,
}: {
  item: InventoryItem;
  view: StockView;
  onClose: () => void;
  onRestock: (lot: { qty: number; unitCost: number; expiryDate: string | null; supplierId: number }) => void;
}) {
  const suppliers = useSuppliers();
  const batches = useBatches();
  // Default the cost to the CURRENT IN-USE lot's price — the unit cost of the
  // oldest open batch (the one being consumed first under FIFO) — not the
  // whole-stock weighted average. Falls back to the item's stored cost when no
  // lot is open.
  const inUseCost = fifoNextUnitCost(batches, item.id, view.unitCost);
  const [qty, setQty] = useState<number>(0);
  const [cost, setCost] = useState<number>(inUseCost);
  const [expiry, setExpiry] = useState<string>('');
  const [received, setReceived] = useState<string>(todayISO());
  const [batchRef, setBatchRef] = useState<string>('');
  const [supplierId, setSupplierId] = useState<number>(item.preferredSupplierId ?? (suppliers[0]?.id ?? 0));
  const [supplierOpen, setSupplierOpen] = useState(false);
  const supplierRef = useRef<HTMLDivElement>(null);

  // Close the supplier dropdown when clicking outside of it.
  useEffect(() => {
    if (!supplierOpen) return;
    function onClick(e: MouseEvent) {
      if (supplierRef.current && !supplierRef.current.contains(e.target as Node)) setSupplierOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [supplierOpen]);

  const canSave = qty > 0 && cost >= 0;
  // Preview weighted average off the current BATCH-AWARE stock & cost, so a
  // second restock previews correctly on top of the first.
  const projectedAvg =
    qty > 0 ? +(((view.stock * view.unitCost) + qty * cost) / (view.stock + qty)).toFixed(2) : view.unitCost;
  const batchValue = +(qty * cost).toFixed(2);
  const balanceAfter = +(view.stock + qty).toFixed(2);
  // Compare the NEW batch price against the CURRENT OPEN batch (the in-use lot),
  // not the whole-stock weighted average — so the owner sees how this purchase
  // stacks up against the lot they are consuming right now.
  const costDelta = +(cost - inUseCost).toFixed(2);
  const expiryDays = daysUntil(expiry || null);

  const placeholderRef = `${item.sku}-${todayISO().replace(/-/g, '')}`;

  return (
    <Modal
      open
      onClose={onClose}
      title="Restock Item"
      subtitle={`Add a purchase batch for ${item.name}`}
      icon={<PackageCheck className="h-5 w-5" />}
      panelClassName="mt-12"
      bodyClassName="overflow-hidden"
      titleClassName="text-[12px]"
      footerClassName="[&_button]:text-[12px]"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-[12px] font-normal text-gray-700 transition-colors hover:bg-gray-100"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onRestock({ qty, unitCost: cost, expiryDate: expiry || null, supplierId })}
            disabled={!canSave}
            className="rounded-lg bg-black px-5 py-2 text-[12px] font-normal text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Add Batch
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <ItemSummaryStrip item={item} view={view} />

        <div className="flex flex-col gap-4">
          {/* Batch details */}
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel className="text-[10px]">Quantity ({item.unit}) <span className="text-red-500">*</span></FieldLabel>
                <Input className="text-[12px]" type="number" min={0} value={qty} onChange={(e) => setQty(Math.max(0, Number(e.target.value)))} placeholder="0" />
              </div>
              <div>
                <FieldLabel className="text-[10px]">Batch Cost / Unit <span className="text-red-500">*</span></FieldLabel>
                <Input className="text-[12px]" type="number" min={0} value={cost} onChange={(e) => setCost(Math.max(0, Number(e.target.value)))} />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel className="text-[10px]">Supplier</FieldLabel>
                <div className="relative" ref={supplierRef}>
                  <button
                    type="button"
                    onClick={() => setSupplierOpen((o) => !o)}
                    className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-3 pr-9 text-left text-[12px] font-normal text-gray-900 outline-none transition-colors focus:border-gray-400"
                  >
                    {suppliers.find((s) => s.id === supplierId)?.name ?? 'Select supplier'}
                    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                  </button>
                  {supplierOpen && (
                    <div className="scrollbar-hide absolute top-full left-0 right-0 z-50 mt-1 max-h-60 overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                      {suppliers.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            setSupplierId(s.id);
                            setSupplierOpen(false);
                          }}
                          className={`w-full px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100 ${
                            supplierId === s.id ? 'font-normal text-gray-900' : 'text-gray-700'
                          }`}
                        >
                          {s.name}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div>
                <FieldLabel className="text-[10px]">
                  Invoice Reference{' '}
                  <span className="text-[10px] font-normal normal-case tracking-normal text-gray-400">
                    (Optional — blank to auto-tag.)
                  </span>
                </FieldLabel>
                <Input className="text-[12px]" value={batchRef} onChange={(e) => setBatchRef(e.target.value)} placeholder={placeholderRef} />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel className="text-[10px]">Received Date</FieldLabel>
                <DateField value={received} onChange={setReceived} placeholder="Select date" />
              </div>
              <div>
                <FieldLabel className="text-[10px]">Expiry Date</FieldLabel>
                <DateField value={expiry} onChange={setExpiry} placeholder="No expiry" />
              </div>
            </div>

            {expiryDays !== null && expiryDays <= 7 && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] font-normal text-amber-700">
                <AlertTriangle className="h-3.5 w-3.5" />
                {expiryDays < 0 ? 'This batch is already past its expiry date.' : `Expires in ${expiryDays} day${expiryDays === 1 ? '' : 's'} — will flag as expiring soon.`}
              </div>
            )}
          </div>

          {/* Live preview */}
          <div className="flex flex-col gap-2 rounded-xl bg-black p-3 text-white">
            <div className="flex items-center gap-1.5 text-gray-300">
              <span className="text-[12px] font-normal uppercase tracking-widest">Batch Preview</span>
            </div>
            <div className="-mt-1 flex items-baseline justify-between gap-2">
              <span className="text-[12px] text-gray-400">vs in-use batch</span>
              <div className="flex items-baseline gap-1.5">
                <span className="text-[12px] tabular-nums text-gray-400 line-through">{moneyExact(inUseCost)}</span>
                <span className="text-gray-500">→</span>
                {costDelta !== 0 && (
                  <span className={`text-[12px] font-normal ${costDelta > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
                    {costDelta > 0 ? '▲' : '▼'} {moneyExact(Math.abs(costDelta))}
                  </span>
                )}
                <span className="text-[12px] font-normal tabular-nums">{moneyExact(cost)}</span>
              </div>
            </div>
            <div className="h-px bg-white/10" />
            <div className="grid grid-cols-2 gap-1.5">
              <PreviewBox label="Batch quantity" value={`${qty || 0} ${item.unit}`} />
              <PreviewBox label="Batch cost / unit" value={money(cost)} />
              <PreviewBox label="Batch value" value={money(batchValue)} tone="positive" />
              <PreviewBox label="Balance after" value={`${balanceAfter} ${item.unit}`} />
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ---------------------------- Adjust Stock -------------------------------- */

function AdjustModal({
  item,
  view,
  onClose,
  onAdjust,
}: {
  item: InventoryItem;
  view: StockView;
  onClose: () => void;
  onAdjust: (qtyChange: number, reason: string, unitCost?: number) => void;
}) {
  const batches = useBatches();
  const [direction, setDirection] = useState<'add' | 'remove'>('remove');
  const [qty, setQty] = useState<number>(0);
  const [reason, setReason] = useState<string>(ADJUST_REASONS[0]);
  const [note, setNote] = useState<string>('');
  const [reasonOpen, setReasonOpen] = useState(false);
  const reasonRef = useRef<HTMLDivElement>(null);
  // Price of the added lot. Defaults to the CURRENT IN-USE lot's price — the
  // unit cost of the oldest open batch being consumed first under FIFO — not the
  // whole-stock weighted average. The owner can override it to book
  // found/corrected stock at the price it was actually bought at. Only used when
  // adding — removals draw down existing FIFO batches at their own cost.
  const inUseCost = fifoNextUnitCost(batches, item.id, view.unitCost);
  const [unitCost, setUnitCost] = useState<number>(inUseCost);

  // Close the reason dropdown when clicking outside of it.
  useEffect(() => {
    if (!reasonOpen) return;
    function onClick(e: MouseEvent) {
      if (reasonRef.current && !reasonRef.current.contains(e.target as Node)) setReasonOpen(false);
    }
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [reasonOpen]);

  // A removal can't take more than what's on hand.
  const maxRemove = view.stock;
  const capped = direction === 'remove' ? Math.min(qty, maxRemove) : qty;
  const signed = direction === 'add' ? capped : -capped;
  const balanceAfter = +(view.stock + signed).toFixed(2);
  const canSave = capped > 0;
  const finalReason = reason === 'Other' && note.trim() ? note.trim() : reason;
  // Adds book their lot at the entered price; removals draw down existing FIFO
  // batches, so their value impact is measured at the current average cost.
  const effectiveCost = direction === 'add' ? Math.max(0, unitCost) : view.unitCost;
  const valueImpact = +(signed * effectiveCost).toFixed(2);
  // Projected weighted-average cost after an add, so the owner sees how the
  // entered price moves the item's average before applying it.
  const projectedAvg =
    direction === 'add' && capped > 0
      ? +(((view.stock * view.unitCost) + capped * effectiveCost) / (view.stock + capped)).toFixed(2)
      : view.unitCost;
  const lowAfter = balanceAfter <= item.reorderPoint;
  // Compare the entered price against the CURRENT OPEN batch (the in-use lot),
  // matching the restock preview, so the owner sees how the added stock stacks
  // up against the lot being consumed right now. Only meaningful when adding.
  const costDelta = +(effectiveCost - inUseCost).toFixed(2);

  return (
    <Modal
      open
      onClose={onClose}
      title="Adjust Stock"
      subtitle={`Correct the on-hand balance for ${item.name}`}
      icon={<SlidersHorizontal className="h-5 w-5" />}
      panelClassName="mt-12"
      bodyClassName="overflow-hidden"
      titleClassName="text-[12px]"
      footerClassName="[&_button]:text-[12px]"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-200 bg-white px-4 py-2 text-[12px] font-normal text-gray-700 transition-colors hover:bg-gray-100"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onAdjust(signed, finalReason, direction === 'add' ? Math.max(0, unitCost) : undefined)}
            disabled={!canSave}
            className="rounded-lg bg-black px-5 py-2 text-[12px] font-normal text-white shadow-sm transition-all hover:bg-gray-800 hover:shadow-md active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {direction === 'add' ? 'Raise PO & Send to Receiving' : 'Apply Adjustment'}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <ItemSummaryStrip item={item} view={view} />

        <div className="flex flex-col gap-4">
          {/* Adjustment details */}
          <div className="flex flex-col gap-4">
            <div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setDirection('remove')}
                  aria-pressed={direction === 'remove'}
                  className={`flex items-center gap-2.5 rounded-xl border p-3 text-left transition-all duration-150 ${
                    direction === 'remove' ? 'border-black bg-black text-white' : 'border-gray-200 bg-white text-gray-900 hover:border-gray-400'
                  }`}
                >
                  <Minus className="h-4 w-4 shrink-0" />
                  <span className="flex flex-col">
                    <span className="text-[12px] font-normal">Remove stock</span>
                    <span className={`text-[12px] ${direction === 'remove' ? 'text-gray-300' : 'text-gray-500'}`}>Loss, shrinkage, count</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setDirection('add')}
                  aria-pressed={direction === 'add'}
                  className={`flex items-center gap-2.5 rounded-xl border p-3 text-left transition-all duration-150 ${
                    direction === 'add' ? 'border-black bg-black text-white' : 'border-gray-200 bg-white text-gray-900 hover:border-gray-400'
                  }`}
                >
                  <Plus className="h-4 w-4 shrink-0" />
                  <span className="flex flex-col">
                    <span className="text-[12px] font-normal">Add stock</span>
                    <span className={`text-[12px] ${direction === 'add' ? 'text-gray-300' : 'text-gray-500'}`}>Raises a PO — confirm in Goods Receiving</span>
                  </span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel className="text-[10px]">Quantity ({item.unit}) <span className="text-red-500">*</span></FieldLabel>
                <Input
                  type="number"
                  min={0}
                  max={direction === 'remove' ? maxRemove : undefined}
                  value={qty}
                  onChange={(e) => setQty(Math.max(0, Number(e.target.value)))}
                  placeholder="0"
                />
                {direction === 'remove' && qty > maxRemove && (
                  <p className="mt-1 text-[12px] font-normal text-amber-600">Capped at {maxRemove} {item.unit} on hand.</p>
                )}
              </div>
              <div>
                <FieldLabel className="text-[10px]">Reason</FieldLabel>
                <div className="relative" ref={reasonRef}>
                  <button
                    type="button"
                    onClick={() => setReasonOpen((o) => !o)}
                    className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-3 pr-9 text-left text-[12px] font-normal text-gray-900 outline-none transition-colors focus:border-gray-400"
                  >
                    {reason}
                    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
                  </button>
                  {reasonOpen && (
                    <div className="scrollbar-hide absolute top-full left-0 right-0 z-50 mt-1 max-h-60 overflow-y-auto rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                      {ADJUST_REASONS.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => {
                            setReason(r);
                            setReasonOpen(false);
                          }}
                          className={`w-full px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100 ${
                            reason === r ? 'font-normal text-gray-900' : 'text-gray-700'
                          }`}
                        >
                          {r}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {direction === 'add' && (
              <div>
                <FieldLabel>
                  Unit cost ({item.unit}) <span className="font-normal text-gray-400">— price of this stock</span>
                </FieldLabel>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={unitCost}
                  onChange={(e) => setUnitCost(Math.max(0, Number(e.target.value)))}
                  placeholder={String(view.unitCost)}
                />
                <p className="mt-1 text-[12px] text-gray-500">
                  Defaults to the current in-use lot&apos;s price ({money(inUseCost)}). Enter the actual price to true up
                  valuation — new average becomes <span className="font-normal text-gray-700">{money(projectedAvg)}</span>.
                </p>
              </div>
            )}

            <div>
              <FieldLabel className="text-[10px]">Note {reason === 'Other' && <span className="text-red-500">*</span>}</FieldLabel>
              <Textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={1}
                placeholder={reason === 'Other' ? 'Describe the adjustment' : 'Optional context for the audit log'}
              />
            </div>
          </div>

          {/* Live preview */}
          <div className="relative -top-px flex flex-col gap-2 rounded-xl bg-black p-3 text-white">
            <div className="flex items-center gap-1.5 text-gray-300">
              {direction === 'add' ? <Plus className="h-3.5 w-3.5" /> : <Minus className="h-3.5 w-3.5" />}
              <span className="text-[12px] font-normal uppercase tracking-widest">Adjustment Preview</span>
            </div>
            <div className="-mt-1 flex items-baseline justify-between gap-2">
              <span className="text-[12px] text-gray-400">Balance after</span>
              <div className="flex items-baseline gap-1.5">
                {lowAfter && (
                  <span className="flex items-center gap-1 text-[12px] font-normal text-amber-400">
                    <AlertTriangle className="h-3 w-3" /> Below reorder
                  </span>
                )}
                <span className={`text-[12px] font-normal tabular-nums ${lowAfter ? 'text-amber-400' : 'text-white'}`}>
                  {balanceAfter} {item.unit}
                </span>
              </div>
            </div>
            {direction === 'add' && (
              <div className="-mt-1 flex items-baseline justify-between gap-2">
                <span className="text-[12px] text-gray-400">vs in-use batch</span>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-[12px] tabular-nums text-gray-400 line-through">{moneyExact(inUseCost)}</span>
                  <span className="text-gray-500">→</span>
                  {costDelta !== 0 && (
                    <span className={`text-[12px] font-normal ${costDelta > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
                      {costDelta > 0 ? '▲' : '▼'} {moneyExact(Math.abs(costDelta))}
                    </span>
                  )}
                  <span className="text-[12px] font-normal tabular-nums">{moneyExact(effectiveCost)}</span>
                </div>
              </div>
            )}
            <div className="h-px bg-white/10" />
            <div className="grid grid-cols-2 gap-1.5">
              <PreviewBox
                label="Quantity change"
                value={`${signed >= 0 ? '+' : ''}${signed} ${item.unit}`}
                tone={signed >= 0 ? 'positive' : 'negative'}
              />
              <PreviewBox
                label="Value impact"
                value={`${valueImpact >= 0 ? '+' : ''}${money(valueImpact)}`}
                tone={valueImpact >= 0 ? 'positive' : 'negative'}
              />
              <PreviewBox label="Reason" value={finalReason} />
              <PreviewBox label="On hand now" value={`${view.stock} ${item.unit}`} />
            </div>
            {direction === 'add' && (
              <p className="-mt-0.5 text-[11px] leading-relaxed text-amber-300/90">
                On hand stays unchanged for now. The quantity above becomes a PO in Goods Receiving — stock is booked
                only after the receipt is confirmed there (received more / less, damaged, rejected).
              </p>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------ Bulk Import ------------------------------- */

interface ParsedRow {
  raw: string;
  name: string;
  category: string;
  itemType: ItemType;
  unit: ItemUnit;
  qty: number;
  reorder: number;
  cost: number;
  /** Optional supplier name from the row; blank falls back to the default supplier. */
  supplierName: string;
  /** Optional SKU/barcode from the row; blank is auto-generated on import. */
  sku: string;
  valid: boolean;
  error?: string;
}

function parseBulk(text: string): ParsedRow[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .map((raw) => {
      const cols = raw.split(',').map((c) => c.trim());
      const [
        name = '',
        category = '',
        typeRaw = '',
        unitRaw = '',
        qtyRaw = '',
        reorderRaw = '',
        costRaw = '',
        supplierName = '',
        sku = '',
      ] = cols;
      const itemType: ItemType = /direct|purchas|sell/i.test(typeRaw) ? 'Purchasable' : 'Ingredient';
      const unit = (ITEM_UNITS.includes(unitRaw as ItemUnit) ? unitRaw : 'pcs') as ItemUnit;
      const qty = Number(qtyRaw) || 0;
      const reorder = Number(reorderRaw) || 0;
      const cost = Number(costRaw) || 0;
      const valid = name.length > 0 && category.length > 0;
      return {
        raw,
        name,
        category,
        itemType,
        unit,
        qty,
        reorder,
        cost,
        supplierName,
        sku,
        valid,
        error: valid ? undefined : 'Name and category are required',
      };
    });
}

function BulkImportModal({ onClose }: { onClose: () => void }) {
  const suppliers = useSuppliers();
  const toast = useToast();
  const [text, setText] = useState('');
  const parsed = useMemo(() => parseBulk(text), [text]);
  const validRows = parsed.filter((r) => r.valid);

  /** Match a row's supplier name (case-insensitive) to a real supplier id. */
  const resolveSupplierId = (nameRaw: string): number => {
    const lc = nameRaw.trim().toLowerCase();
    if (lc) {
      const match = suppliers.find((s) => s.name.toLowerCase() === lc);
      if (match) return match.id;
    }
    return suppliers[0]?.id ?? 0;
  };

  const doImport = () => {
    let count = 0;
    for (const r of validRows) {
      saveItem({
        name: r.name,
        // Honor a SKU/barcode supplied in the row; otherwise generate one.
        sku: r.sku.trim() || generateSku(r.category),
        category: r.category as ItemCategory,
        unit: r.unit,
        itemType: r.itemType,
        unitCost: r.cost,
        sellPrice: r.itemType === 'Purchasable' ? r.cost : null,
        preferredSupplierId: resolveSupplierId(r.supplierName),
        openingStock: r.qty,
        reorderPoint: r.reorder,
        visibleInPos: false,
      });
      count += 1;
    }
    toast.push(`Imported ${count} item${count === 1 ? '' : 's'}`);
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Bulk Import Items"
      maxWidth="max-w-2xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={doImport} disabled={validRows.length === 0}>Import {validRows.length || ''} Item{validRows.length === 1 ? '' : 's'}</Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="rounded-xl bg-gray-50 p-3 text-[12px] text-gray-500">
          Paste one item per line, comma-separated in this order:
          <code className="ml-1 rounded bg-gray-200 px-1.5 py-0.5 font-mono text-[12px] text-gray-700">name, category, type, unit, qty, reorder level, cost, supplier, sku</code>
          <span className="mt-1 block">
            Type accepts <b>ingredient</b> or <b>direct</b>. <b>supplier</b> and <b>sku</b> are optional — leave them off
            and the supplier defaults to <b>{suppliers[0]?.name ?? 'the first supplier'}</b> and a SKU/barcode is generated.
          </span>
        </div>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={7}
          placeholder={'Fresh Cream, Dairy, ingredient, ltr, 12, 4, 320, Dairy Best Co, DAI-010\nBottled Water, Beverages, direct, pcs, 60, 20, 25'}
          className="font-mono text-[12px]"
        />
        {parsed.length > 0 && (
          <div className="overflow-hidden rounded-lg border border-gray-200">
            <table className="w-full border-collapse text-[12px]">
              <thead>
                <tr className="border-b border-gray-100 bg-gray-50 text-left text-[12px] text-gray-500">
                  {['Name', 'Category', 'Type', 'Unit', 'Qty', 'Reorder', 'Cost', 'Supplier', 'SKU', ''].map((h, i) => (
                    <th key={`${h}-${i}`} className="text-[12px] px-3 py-2 font-normal">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {parsed.map((r, i) => (
                  <tr key={i} className={`border-b border-gray-100 last:border-0 ${r.valid ? '' : 'bg-red-50/50'}`}>
                    <td className="text-[12px] font-normal px-3 py-1.5 text-gray-900">{r.name || <span className="text-red-400">missing</span>}</td>
                    <td className="text-[12px] font-normal px-3 py-1.5 text-gray-600">{r.category || <span className="text-red-400">missing</span>}</td>
                    <td className="text-[12px] font-normal px-3 py-1.5 text-gray-600">{r.itemType === 'Purchasable' ? 'Direct' : 'Ingredient'}</td>
                    <td className="text-[12px] font-normal px-3 py-1.5 text-gray-600">{r.unit}</td>
                    <td className="text-[12px] font-normal px-3 py-1.5 tabular-nums text-gray-600">{r.qty}</td>
                    <td className="text-[12px] font-normal px-3 py-1.5 tabular-nums text-gray-600">{r.reorder}</td>
                    <td className="text-[12px] font-normal px-3 py-1.5 tabular-nums text-gray-600">{money(r.cost)}</td>
                    <td className="text-[12px] font-normal px-3 py-1.5 text-gray-600">
                      {r.supplierName || <span className="text-gray-400">{suppliers[0]?.name ?? 'default'}</span>}
                    </td>
                    <td className="text-[12px] font-normal px-3 py-1.5 font-mono text-[12px] text-gray-500">
                      {r.sku || <span className="not-italic text-gray-400">auto</span>}
                    </td>
                    <td className="text-[12px] font-normal px-3 py-1.5">
                      {r.valid ? (
                        <span className="text-emerald-600">ready</span>
                      ) : (
                        <span className="text-red-500">{r.error}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="text-[12px] text-gray-400">{validRows.length} of {parsed.length} row(s) ready to import.</p>
      </div>
    </Modal>
  );
}
