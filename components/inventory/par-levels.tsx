'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Inventory ▸ Par Levels — rebuilt cleanly from scratch.
//
// Manages the two reorder thresholds for every stock item:
//   - Par Level: the target shelf level to top up to
//   - Reorder Level: the trigger that flags the item for reordering
// Available stock (excluding held/quarantined units) drives every status band.

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  ChevronDown,
  ClipboardList,
  Coins,
  PackagePlus,
  Search,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  money,
  useToast,
} from '@/components/inventory/inventory-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { registerExportProvider } from '@/lib/csv-export';
import { PAR_BANDS, parBand, suggestedToPar, type ParBand } from '@/lib/par-levels';
import {
  createRestockRequest,
  updateItemParLevels,
  useInventoryItems,
  type InventoryItem,
} from '@/lib/inventory-store';

/* --------------------------------- Helpers -------------------------------- */

const BAND_TONE: Record<ParBand, string> = {
  'Below reorder': 'bg-red-100 text-red-700',
  'Below par': 'bg-amber-100 text-amber-700',
  'At par': 'bg-emerald-100 text-emerald-700',
  'Over par': 'bg-blue-100 text-blue-700',
  'No par set': 'bg-gray-100 text-gray-600',
};

/** Worst-first ordering so items needing a PO sit at the top. */
const BAND_RANK: Record<ParBand, number> = {
  'Below reorder': 0,
  'Below par': 1,
  'No par set': 2,
  'At par': 3,
  'Over par': 4,
};

const PAR_COL_WIDTHS = [240, 108, 96, 118, 100, 145, 122, 76];
const PAR_TABLE_MIN_W = PAR_COL_WIDTHS.reduce((a, b) => a + b, 0);

function ParColGroup() {
  return (
    <colgroup>
      {PAR_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

const availableOf = (item: InventoryItem) => item.available ?? item.currentStock;

/* ---------------------------------- Root ---------------------------------- */

export default function ParLevels() {
  const items = useInventoryItems();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [categoryOpen, setCategoryOpen] = useState(false);
  const [bandFilter, setBandFilter] = useState('all');
  const [bandOpen, setBandOpen] = useState(false);
  const [openItemId, setOpenItemId] = useState<number | null>(null);

  const rows = useMemo(
    () =>
      items
        .map((item) => {
          const available = availableOf(item);
          const suggested = suggestedToPar(available, item.parLevel);
          return {
            item,
            available,
            band: parBand(available, item.parLevel, item.reorderPoint),
            suggested,
            topUpValue: +(suggested * item.unitCost).toFixed(2),
          };
        })
        .sort(
          (a, b) =>
            BAND_RANK[a.band] - BAND_RANK[b.band] ||
            b.suggested - a.suggested ||
            a.item.name.localeCompare(b.item.name),
        ),
    [items],
  );

  const categoryOptions = useMemo(() => {
    const present = new Set(rows.map((r) => r.item.category).filter(Boolean));
    return [...present].sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (categoryFilter !== 'all' && r.item.category !== categoryFilter) return false;
      if (bandFilter !== 'all' && r.band !== bandFilter) return false;
      if (!q) return true;
      return [r.item.name, r.item.sku, r.item.category, r.item.location].some((v) =>
        (v || '').toLowerCase().includes(q),
      );
    });
  }, [rows, search, categoryFilter, bandFilter]);

  const stats = useMemo(() => {
    let belowReorder = 0;
    let belowPar = 0;
    let noPar = 0;
    let topUpValue = 0;
    for (const r of filtered) {
      if (r.band === 'Below reorder') belowReorder += 1;
      else if (r.band === 'Below par') belowPar += 1;
      else if (r.band === 'No par set') noPar += 1;
      topUpValue += r.topUpValue;
    }
    return {
      belowReorder,
      belowPar,
      noPar,
      topUpValue: +topUpValue.toFixed(2),
    };
  }, [filtered]);

  useEffect(
    () =>
      registerExportProvider('par-levels', () => ({
        filename: 'par-levels',
        headers: [
          'Item',
          'SKU',
          'Category',
          'Unit',
          'On Hand',
          'Available',
          'Reorder Level',
          'Par Level',
          'Suggested to Par',
          'Band',
          'Top-Up Value',
          'Location',
        ],
        rows: filtered.map((r) => [
          r.item.name,
          r.item.sku,
          r.item.category,
          r.item.unit,
          r.item.currentStock,
          r.available,
          r.item.reorderPoint,
          r.item.parLevel,
          r.suggested,
          r.band,
          r.topUpValue,
          r.item.location ?? '',
        ]),
      })),
    [filtered],
  );

  const openRow = rows.find((r) => r.item.id === openItemId) ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      {/* KPI Summary */}
      <div className="grid w-full shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Items Tracked"
          value={String(filtered.length)}
          delta=""
          positive
          hint={`${stats.noPar} with no par set`}
          icon={Boxes}
        />
        <StatCard
          label="Below Reorder"
          value={String(stats.belowReorder)}
          delta=""
          positive={stats.belowReorder === 0}
          hint="At or under trigger — reorder now"
          icon={AlertTriangle}
        />
        <StatCard
          label="Below Par"
          value={String(stats.belowPar)}
          delta=""
          positive={stats.belowPar === 0}
          hint="Above trigger, under target"
          icon={ClipboardList}
        />
        <StatCard
          label="Top-Up Value"
          value={money(stats.topUpValue)}
          delta=""
          positive
          hint="Shortfall × landed unit cost"
          icon={Coins}
        />
      </div>

      {/* Search & Filters */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search item, SKU, category or location..."
            aria-label="Search par levels"
            className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-[13px] text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {/* Category filter */}
        <SubtabFilters>
<Popover open={categoryOpen} onOpenChange={setCategoryOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by category"
              className="relative w-auto min-w-[10.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {categoryFilter === 'all' ? 'All Categories' : categoryFilter}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] max-h-64 w-auto min-w-[var(--radix-popover-trigger-width)] overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="start"
            side="bottom"
            sideOffset={4}
          >
            <button
              type="button"
              onClick={() => {
                setCategoryFilter('all');
                setCategoryOpen(false);
              }}
              className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                categoryFilter === 'all' ? 'font-semibold text-gray-900' : 'text-gray-700'
              }`}
            >
              All Categories
            </button>
            {categoryOptions.map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => {
                  setCategoryFilter(c);
                  setCategoryOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  categoryFilter === c ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {c}
              </button>
            ))}
          </PopoverContent>
        </Popover>
<Popover open={bandOpen} onOpenChange={setBandOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by band"
              className="relative w-auto min-w-[9.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {bandFilter === 'all' ? 'Any Band' : bandFilter}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="end"
            side="bottom"
            sideOffset={4}
          >
            <button
              type="button"
              onClick={() => {
                setBandFilter('all');
                setBandOpen(false);
              }}
              className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                bandFilter === 'all' ? 'font-semibold text-gray-900' : 'text-gray-700'
              }`}
            >
              Any Band
            </button>
            {PAR_BANDS.map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => {
                  setBandFilter(b);
                  setBandOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  bandFilter === b ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {b}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>

        {/* Band filter */}
        
      </div>

      {/* Par Levels Table */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: PAR_TABLE_MIN_W }}
          >
            <ParColGroup />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Item</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">On Hand</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Available</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Reorder Level</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Par Level</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Suggested Top-Up</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Band</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={PAR_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No items match your filters" />
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const { item } = r;
                  return (
                    <tr key={item.id} className="text-center transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2 text-left align-middle">
                        <p className="truncate font-semibold text-gray-900" title={item.name}>
                          {item.name}
                        </p>
                        <p className="truncate text-[11px] leading-tight text-gray-400">
                          {item.sku} · {item.category}
                        </p>
                      </td>
                      <td className="px-3 py-2 align-middle tabular-nums whitespace-nowrap text-gray-900">
                        {item.currentStock}
                        <span className="ml-1 text-[11px] text-gray-400">{item.unit}</span>
                      </td>
                      <td className="px-3 py-2 align-middle tabular-nums text-gray-900">
                        {r.available}
                      </td>
                      <td className="px-3 py-2 align-middle tabular-nums text-gray-700">
                        {item.reorderPoint}
                      </td>
                      <td className="px-3 py-2 align-middle tabular-nums font-medium text-gray-900">
                        {item.parLevel}
                      </td>
                      <td className="px-3 py-2 align-middle tabular-nums">
                        {r.suggested > 0 ? (
                          <div>
                            <p className="font-medium text-gray-900">
                              +{r.suggested}
                              <span className="ml-1 text-[11px] font-normal text-gray-400">{item.unit}</span>
                            </p>
                            <p className="text-[11px] leading-tight text-gray-400">{money(r.topUpValue)}</p>
                          </div>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 align-middle">
                        <span
                          className={`inline-flex w-[100px] items-center justify-center rounded-sm px-2 py-1 text-[11px] font-medium ${BAND_TONE[r.band]}`}
                        >
                          {r.band}
                        </span>
                      </td>
                      <td className="px-3 py-2 align-middle">
                        <div className="flex items-center justify-center">
                          <button
                            type="button"
                            onClick={() => setOpenItemId(item.id)}
                            title={`Edit par & reorder policy for ${item.name}`}
                            aria-label={`Edit par & reorder policy for ${item.name}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-gray-700 transition-colors hover:border-gray-200 hover:bg-gray-100"
                          >
                            <img src="/link.png" alt="" className="h-4 w-4 object-contain" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Policy Detail & Edit Modal */}
      {openRow && (
        <ParPolicyModal
          item={openRow.item}
          available={openRow.available}
          onClose={() => setOpenItemId(null)}
          onSaved={(msg) => {
            push(msg, 'success');
            setOpenItemId(null);
          }}
          onRestockRaised={(msg) => {
            push(msg, 'success');
            setOpenItemId(null);
          }}
        />
      )}
    </div>
  );
}

/* ----------------------------- Policy Modal ------------------------------ */

function ParPolicyModal({
  item,
  available,
  onClose,
  onSaved,
  onRestockRaised,
}: {
  item: InventoryItem;
  available: number;
  onClose: () => void;
  onSaved: (message: string) => void;
  onRestockRaised: (message: string) => void;
}) {
  const [parLevel, setParLevel] = useState(String(item.parLevel));
  const [reorderPoint, setReorderPoint] = useState(String(item.reorderPoint));
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const parsedPar = Number(parLevel);
  const parsedReorder = Number(reorderPoint);
  const validNums = Number.isFinite(parsedPar) && parsedPar >= 0 && Number.isFinite(parsedReorder) && parsedReorder >= 0;

  const previewBand = validNums ? parBand(available, parsedPar, parsedReorder) : parBand(available, item.parLevel, item.reorderPoint);
  const previewSuggested = validNums ? suggestedToPar(available, parsedPar) : suggestedToPar(available, item.parLevel);
  const previewTopUpValue = +(previewSuggested * item.unitCost).toFixed(2);

  const hasChanges =
    validNums && (parsedPar !== item.parLevel || parsedReorder !== item.reorderPoint);

  const handleSave = () => {
    setError('');
    if (!validNums) {
      setError('Enter valid non-negative numbers for par and reorder levels.');
      return;
    }
    if (!hasChanges) {
      setError('No threshold changes to save.');
      return;
    }
    if (!reason.trim()) {
      setError('Enter a brief audit reason for updating these levels.');
      return;
    }
    const res = updateItemParLevels({
      itemId: item.id,
      parLevel: parsedPar,
      reorderPoint: parsedReorder,
      reason: reason.trim(),
    });
    if (!res.ok) {
      setError(res.reason ?? 'Could not save these levels.');
      return;
    }
    onSaved(`${item.name} par policy updated and logged to audit trail`);
  };

  const handleRaiseRestock = () => {
    const qty = Math.max(1, previewSuggested);
    const req = createRestockRequest({
      itemId: item.id,
      qtyRequested: qty,
      reason: 'Low Stock',
      sourceKey: `parlevel:item:${item.id}`,
    });
    onRestockRaised(`${req.requestNumber} raised for ${item.name} (+${qty} ${item.unit})`);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={item.name}
      subtitle={`${item.sku} · ${item.category}${item.location ? ` · ${item.location}` : ''}`}
      maxWidth="max-w-2xl"
      footer={
        <>
          {previewSuggested > 0 && (
            <Button variant="secondary" onClick={handleRaiseRestock}>
              <PackagePlus className="h-3.5 w-3.5" />
              Raise Restock (+{previewSuggested} {item.unit})
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button onClick={handleSave} disabled={!hasChanges}>
            Save Policy
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {/* Live Snapshot */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">On Hand</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">
              {item.currentStock} <span className="text-xs font-normal text-gray-500">{item.unit}</span>
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Available</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">
              {available} <span className="text-xs font-normal text-gray-500">{item.unit}</span>
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Suggested Top-Up</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">
              {previewSuggested > 0 ? `+${previewSuggested}` : '—'}{' '}
              {previewSuggested > 0 && <span className="text-xs font-normal text-gray-500">{item.unit}</span>}
            </p>
            {previewSuggested > 0 && (
              <p className="mt-0.5 text-[11px] text-gray-500">{money(previewTopUpValue)}</p>
            )}
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Status Band</p>
            <span
              className={`mt-1.5 inline-flex items-center rounded-sm px-2 py-0.5 text-[11px] font-medium ${BAND_TONE[previewBand]}`}
            >
              {previewBand}
            </span>
            <p className="mt-1 text-[11px] text-gray-500">{money(item.unitCost)} / {item.unit}</p>
          </div>
        </div>

        {/* Policy Editor */}
        <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <FieldLabel>Par Level ({item.unit})</FieldLabel>
              <Input
                type="number"
                min={0}
                step="any"
                value={parLevel}
                onChange={(e) => setParLevel(e.target.value)}
                placeholder="Target shelf level"
              />
            </div>

            <div>
              <FieldLabel>Reorder Level ({item.unit})</FieldLabel>
              <Input
                type="number"
                min={0}
                step="any"
                value={reorderPoint}
                onChange={(e) => setReorderPoint(e.target.value)}
                placeholder="Trigger point to reorder"
              />
            </div>
          </div>

          <div>
            <FieldLabel>Audit Reason *</FieldLabel>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Weekend demand increased, menu mix shifted"
            />
          </div>

          {error && (
            <p role="alert" className="text-[12px] text-red-600">
              {error}
            </p>
          )}
        </div>
      </div>
    </Modal>
  );
}
