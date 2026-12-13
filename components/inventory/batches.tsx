'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Inventory ▸ Batches — rebuilt cleanly from scratch.
//
// Shows every open stock lot in FIFO consumption order with expiry horizon,
// landed cost valuation, and an audited metadata editor (expiry date, supplier
// lot number, storage location). Stock quantity is never edited directly here;
// it only moves through typed transactions (Receiving, Returns, Counts, Transfers).

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CalendarClock,
  ChevronDown,
  Coins,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  goToInventoryTab,
  money,
  useToast,
} from '@/components/inventory/inventory-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { registerExportProvider } from '@/lib/csv-export';
import { EXPIRY_BUCKETS, daysToExpiry, expiryBucket, type ExpiryBucket } from '@/lib/batch-expiry';
import {
  batchAvailableQty,
  batchQuarantinedQty,
  editBatchMetadata,
  orderBatchesFifo,
  useBatchEdits,
  useBatches,
  useInventoryItems,
  useInventoryLocations,
  type BatchEdit,
  type InventoryLocation,
  type ItemBatch,
} from '@/lib/inventory-store';

/* --------------------------------- Helpers -------------------------------- */

const BUCKET_TONE: Record<ExpiryBucket, string> = {
  Expired: 'bg-red-100 text-red-700',
  'Due ≤7 days': 'bg-amber-100 text-amber-700',
  'Due ≤30 days': 'bg-blue-100 text-blue-700',
  Fresh: 'bg-emerald-100 text-emerald-700',
  Undated: 'bg-gray-100 text-gray-600',
};

const EDIT_FIELD_LABEL: Record<BatchEdit['field'], string> = {
  expiryDate: 'Expiry',
  supplierLotNumber: 'Supplier lot',
  location: 'Location',
};

const BATCH_COL_WIDTHS = [205, 155, 105, 112, 72, 105, 92, 95, 112, 130, 72];
const BATCH_TABLE_MIN_W = BATCH_COL_WIDTHS.reduce((a, b) => a + b, 0);

function BatchColGroup() {
  return (
    <colgroup>
      {BATCH_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

function fmtDay(iso: string | null): string {
  if (!iso) return '—';
  const ms = Date.parse(`${iso}T00:00:00`);
  if (Number.isNaN(ms)) return iso;
  return new Date(ms).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function lotSource(b: ItemBatch): string {
  if (b.sourceReceiptId) return `GRN #${b.sourceReceiptId}`;
  if (b.poId) return `PO #${b.poId}`;
  return 'Opening / adjustment';
}

/* ---------------------------------- Root ---------------------------------- */

export default function Batches() {
  const batches = useBatches();
  const items = useInventoryItems();
  const locations = useInventoryLocations();
  const edits = useBatchEdits();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [itemFilter, setItemFilter] = useState('all');
  const [itemOpen, setItemOpen] = useState(false);
  const [bucketFilter, setBucketFilter] = useState('all');
  const [bucketOpen, setBucketOpen] = useState(false);
  const [locationFilter, setLocationFilter] = useState('all');
  const [locationOpen, setLocationOpen] = useState(false);
  const [openBatchId, setOpenBatchId] = useState<number | null>(null);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  /** Open lots in FIFO consumption order. */
  const openLots = useMemo(
    () => orderBatchesFifo(batches.filter((b) => b.qtyRemaining > 0)),
    [batches],
  );

  const itemOptions = useMemo(() => {
    const present = new Set(openLots.map((b) => b.itemId));
    return items
      .filter((i) => present.has(i.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [openLots, items]);

  const locationOptions = useMemo(() => {
    const present = new Set(openLots.map((b) => b.location).filter((l): l is string => !!l));
    return [...present].sort((a, b) => a.localeCompare(b));
  }, [openLots]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return openLots.filter((b) => {
      const item = itemById.get(b.itemId);
      if (itemFilter !== 'all' && String(b.itemId) !== itemFilter) return false;
      if (bucketFilter !== 'all' && expiryBucket(b.expiryDate) !== bucketFilter) return false;
      if (locationFilter !== 'all' && (b.location ?? '') !== locationFilter) return false;
      if (!q) return true;
      return [item?.name, item?.sku, item?.category, b.batchNo, b.supplierLotNumber, b.location, lotSource(b)].some(
        (v) => (v || '').toLowerCase().includes(q),
      );
    });
  }, [openLots, itemById, search, itemFilter, bucketFilter, locationFilter]);

  const stats = useMemo(() => {
    let value = 0;
    let dueSoon = 0;
    let dueSoonValue = 0;
    let expired = 0;
    let expiredValue = 0;
    for (const b of filtered) {
      const v = b.qtyRemaining * b.unitCost;
      value += v;
      const band = expiryBucket(b.expiryDate);
      if (band === 'Expired') {
        expired += 1;
        expiredValue += v;
      } else if (band === 'Due ≤7 days') {
        dueSoon += 1;
        dueSoonValue += v;
      }
    }
    return {
      value: +value.toFixed(2),
      dueSoon,
      dueSoonValue: +dueSoonValue.toFixed(2),
      expired,
      expiredValue: +expiredValue.toFixed(2),
    };
  }, [filtered]);

  useEffect(
    () =>
      registerExportProvider('batches-expiry', () => ({
        filename: 'batches-expiry',
        headers: [
          'Item',
          'SKU',
          'Batch No',
          'Received',
          'Expiry',
          'Days to Expiry',
          'Shelf Life',
          'On Hand',
          'Unit',
          'Available',
          'Quarantined',
          'Unit Cost',
          'Value at Cost',
          'Location',
          'Supplier Lot',
          'Source',
        ],
        rows: filtered.map((b) => {
          const item = itemById.get(b.itemId);
          return [
            item?.name ?? 'Catalog item removed',
            item?.sku ?? '',
            b.batchNo,
            b.receivedDate,
            b.expiryDate ?? '',
            b.expiryDate ? daysToExpiry(b.expiryDate) : '',
            expiryBucket(b.expiryDate),
            b.qtyRemaining,
            item?.unit ?? '',
            batchAvailableQty(b),
            batchQuarantinedQty(b),
            b.unitCost,
            +(b.qtyRemaining * b.unitCost).toFixed(2),
            b.location ?? '',
            b.supplierLotNumber ?? '',
            lotSource(b),
          ];
        }),
      })),
    [filtered, itemById],
  );

  const openBatch = openLots.find((b) => b.id === openBatchId) ?? null;
  const openBatchItem = openBatch ? itemById.get(openBatch.itemId) : undefined;
  const openBatchEdits = useMemo(
    () => (openBatch ? edits.filter((e) => e.batchId === openBatch.id) : []),
    [edits, openBatch],
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      {/* KPI Summary */}
      <div className="grid w-full shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Open Lots"
          value={String(filtered.length)}
          delta=""
          positive
          hint={`${batches.length} total on record`}
          icon={Boxes}
        />
        <StatCard
          label="Value at Cost"
          value={money(stats.value)}
          delta=""
          positive
          hint="On-hand qty × unit cost"
          icon={Coins}
        />
        <StatCard
          label="Due ≤7 Days"
          value={String(stats.dueSoon)}
          delta=""
          positive={stats.dueSoon === 0}
          hint={`${money(stats.dueSoonValue)} expiring soon`}
          icon={CalendarClock}
        />
        <StatCard
          label="Expired on Hand"
          value={String(stats.expired)}
          delta=""
          positive={stats.expired === 0}
          hint={`${money(stats.expiredValue)} non-sellable`}
          icon={AlertTriangle}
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
            placeholder="Search item, SKU, batch no., supplier lot or location..."
            aria-label="Search batches"
            className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-[13px] text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        {/* Item filter */}
        <SubtabFilters>
<Popover open={itemOpen} onOpenChange={setItemOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by item"
              className="relative w-auto min-w-[10.5rem] max-w-[14rem] truncate rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {itemFilter === 'all'
                ? 'All Items'
                : (itemOptions.find((i) => String(i.id) === itemFilter)?.name ?? 'All Items')}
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
                setItemFilter('all');
                setItemOpen(false);
              }}
              className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                itemFilter === 'all' ? 'font-semibold text-gray-900' : 'text-gray-700'
              }`}
            >
              All Items
            </button>
            {itemOptions.map((i) => (
              <button
                key={i.id}
                type="button"
                onClick={() => {
                  setItemFilter(String(i.id));
                  setItemOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  itemFilter === String(i.id) ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {i.name}
              </button>
            ))}
          </PopoverContent>
        </Popover>
<Popover open={bucketOpen} onOpenChange={setBucketOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by shelf life"
              className="relative w-auto min-w-[9.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {bucketFilter === 'all' ? 'Any Shelf Life' : bucketFilter}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="start"
            side="bottom"
            sideOffset={4}
          >
            <button
              type="button"
              onClick={() => {
                setBucketFilter('all');
                setBucketOpen(false);
              }}
              className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                bucketFilter === 'all' ? 'font-semibold text-gray-900' : 'text-gray-700'
              }`}
            >
              Any Shelf Life
            </button>
            {EXPIRY_BUCKETS.map((b) => (
              <button
                key={b}
                type="button"
                onClick={() => {
                  setBucketFilter(b);
                  setBucketOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  bucketFilter === b ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {b}
              </button>
            ))}
          </PopoverContent>
        </Popover>
<Popover open={locationOpen} onOpenChange={setLocationOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by location"
              className="relative w-auto min-w-[9.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {locationFilter === 'all' ? 'All Locations' : locationFilter}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] max-h-64 w-auto min-w-[var(--radix-popover-trigger-width)] overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="end"
            side="bottom"
            sideOffset={4}
          >
            <button
              type="button"
              onClick={() => {
                setLocationFilter('all');
                setLocationOpen(false);
              }}
              className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                locationFilter === 'all' ? 'font-semibold text-gray-900' : 'text-gray-700'
              }`}
            >
              All Locations
            </button>
            {locationOptions.map((loc) => (
              <button
                key={loc}
                type="button"
                onClick={() => {
                  setLocationFilter(loc);
                  setLocationOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  locationFilter === loc ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {loc}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>

        {/* Shelf-life filter */}
        

        {/* Location filter */}
        
      </div>

      {/* Lots Table */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: BATCH_TABLE_MIN_W }}
          >
            <BatchColGroup />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-center text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Item</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Lot</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Expiry</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Shelf Life</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Days</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">On Hand</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Available</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Unit Cost</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Value</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Location</th>
                <th className="whitespace-nowrap px-3 py-3 text-center font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={BATCH_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No open lots found" />
                  </td>
                </tr>
              ) : (
                filtered.map((b) => {
                  const item = itemById.get(b.itemId);
                  const band = expiryBucket(b.expiryDate);
                  const days = b.expiryDate ? daysToExpiry(b.expiryDate) : null;
                  const quarantined = batchQuarantinedQty(b);
                  return (
                    <tr key={b.id} className="text-center transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2 text-left align-middle">
                        <p className="truncate font-semibold text-gray-900" title={item?.name}>
                          {item?.name ?? 'Catalog item removed'}
                        </p>
                        <p className="truncate text-[11px] leading-tight text-gray-400">
                          {item ? `${item.sku} · ${item.category}` : `Item #${b.itemId}`}
                        </p>
                      </td>
                      <td className="px-3 py-2 text-left align-middle">
                        <p className="truncate font-mono text-[12px] text-gray-900">{b.batchNo}</p>
                        <p className="truncate text-[11px] leading-tight text-gray-400">
                          {fmtDay(b.receivedDate)} · {lotSource(b)}
                        </p>
                      </td>
                      <td className="px-3 py-2 align-middle tabular-nums text-gray-900">
                        {fmtDay(b.expiryDate)}
                      </td>
                      <td className="px-3 py-2 align-middle">
                        <span
                          className={`inline-flex w-[92px] items-center justify-center rounded-sm px-2 py-1 text-[11px] font-medium ${BUCKET_TONE[band]}`}
                        >
                          {band}
                        </span>
                      </td>
                      <td className="px-3 py-2 align-middle tabular-nums">
                        {days === null ? (
                          <span className="text-gray-400">—</span>
                        ) : (
                          <span className={days < 0 ? 'font-semibold text-red-600' : days <= 7 ? 'font-semibold text-amber-700' : 'text-gray-700'}>
                            {days}d
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 align-middle tabular-nums whitespace-nowrap">
                        <p className="text-gray-900">
                          {b.qtyRemaining}
                          <span className="ml-1 text-[11px] text-gray-400">{item?.unit ?? ''}</span>
                        </p>
                        {quarantined > 0 && (
                          <p className="text-[11px] leading-tight text-red-600">{quarantined} held</p>
                        )}
                      </td>
                      <td className="px-3 py-2 align-middle tabular-nums text-gray-900">
                        {batchAvailableQty(b)}
                      </td>
                      <td className="px-3 py-2 align-middle tabular-nums text-gray-700">
                        {money(b.unitCost)}
                      </td>
                      <td className="px-3 py-2 align-middle tabular-nums font-medium text-gray-900">
                        {money(b.qtyRemaining * b.unitCost)}
                      </td>
                      <td className="px-3 py-2 align-middle">
                        <span className="block truncate text-gray-700" title={b.location ?? undefined}>
                          {b.location || '—'}
                        </span>
                      </td>
                      <td className="px-3 py-2 align-middle">
                        <div className="flex items-center justify-center">
                          <button
                            type="button"
                            onClick={() => setOpenBatchId(b.id)}
                            title={`Inspect or edit lot ${b.batchNo}`}
                            aria-label={`Inspect or edit lot ${b.batchNo}`}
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

      {/* Batch Detail & Edit Modal */}
      {openBatch && (
        <BatchDetailModal
          batch={openBatch}
          itemName={openBatchItem?.name ?? `Item #${openBatch.itemId}`}
          itemMeta={openBatchItem ? `${openBatchItem.sku} · ${openBatchItem.category}` : 'Catalog item removed'}
          unit={openBatchItem?.unit ?? ''}
          locations={locations}
          edits={openBatchEdits}
          onClose={() => setOpenBatchId(null)}
          onSaved={(msg) => {
            push(msg, 'success');
            setOpenBatchId(null);
          }}
        />
      )}
    </div>
  );
}

/* ----------------------------- Detail Modal ------------------------------ */

function BatchDetailModal({
  batch,
  itemName,
  itemMeta,
  unit,
  locations,
  edits,
  onClose,
  onSaved,
}: {
  batch: ItemBatch;
  itemName: string;
  itemMeta: string;
  unit: string;
  locations: InventoryLocation[];
  edits: BatchEdit[];
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const [expiryDate, setExpiryDate] = useState(batch.expiryDate ?? '');
  const [supplierLotNumber, setSupplierLotNumber] = useState(batch.supplierLotNumber ?? '');
  const [location, setLocation] = useState(batch.location ?? '');
  const [locationOpen, setLocationOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const band = expiryBucket(batch.expiryDate);
  const quarantined = batchQuarantinedQty(batch);
  const available = batchAvailableQty(batch);
  const needsWastageAction = band === 'Expired' || band === 'Due ≤7 days';

  const hasChanges =
    (expiryDate || null) !== (batch.expiryDate ?? null) ||
    supplierLotNumber.trim() !== (batch.supplierLotNumber ?? '') ||
    location.trim() !== (batch.location ?? '');

  const handleSave = () => {
    setError('');
    if (!hasChanges) {
      setError('No metadata changes to save.');
      return;
    }
    if (!reason.trim()) {
      setError('Enter a brief audit reason for this metadata update.');
      return;
    }
    const res = editBatchMetadata({
      batchId: batch.id,
      expiryDate: expiryDate || null,
      supplierLotNumber: supplierLotNumber.trim(),
      location: location.trim(),
      reason: reason.trim(),
      expectedVersion: batch.version ?? 0,
    });
    if (!res.ok) {
      setError(res.reason ?? 'Could not save this lot.');
      return;
    }
    onSaved(`Lot ${batch.batchNo} updated and logged to audit trail`);
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`${batch.batchNo} · ${itemName}`}
      subtitle={`${itemMeta} · Received ${fmtDay(batch.receivedDate)} · ${lotSource(batch)}`}
      maxWidth="max-w-2xl"
      footer={
        <>
          {needsWastageAction && (
            <Button
              variant="secondary"
              onClick={() => {
                onClose();
                goToInventoryTab('wastage');
              }}
            >
              Log Wastage
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button onClick={handleSave} disabled={!hasChanges}>
            Save Changes
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        {/* Lot Snapshot */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">On Hand</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">
              {batch.qtyRemaining} <span className="text-xs font-normal text-gray-500">{unit}</span>
            </p>
            {quarantined > 0 && (
              <p className="mt-0.5 text-[11px] text-red-600">{quarantined} held</p>
            )}
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Available</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">
              {available} <span className="text-xs font-normal text-gray-500">{unit}</span>
            </p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Unit Cost</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">{money(batch.unitCost)}</p>
          </div>
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Lot Value</p>
            <p className="mt-1 text-base font-semibold tabular-nums text-gray-900">
              {money(batch.qtyRemaining * batch.unitCost)}
            </p>
            <span
              className={`mt-1 inline-flex items-center rounded-sm px-2 py-0.5 text-[10px] font-medium ${BUCKET_TONE[band]}`}
            >
              {band}
            </span>
          </div>
        </div>

        {/* Metadata Editor */}
        <div className="space-y-3 rounded-lg border border-gray-200 bg-white p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <FieldLabel>Expiry Date</FieldLabel>
              <Input
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
                placeholder="Select expiry date"
              />
            </div>

            <div>
              <FieldLabel>Supplier Lot No.</FieldLabel>
              <Input
                value={supplierLotNumber}
                onChange={(e) => setSupplierLotNumber(e.target.value)}
                placeholder="e.g. LOT-4481"
              />
            </div>

            <div>
              <FieldLabel>Storage Location</FieldLabel>
              <Popover open={locationOpen} onOpenChange={setLocationOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="relative flex h-10 w-full items-center justify-between rounded-lg border border-gray-200 bg-white px-3 text-left text-[12px] text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
                  >
                    <span className={`truncate ${location ? 'text-gray-900' : 'text-gray-400'}`}>
                      {location || 'Not stored'}
                    </span>
                    <ChevronDown className="h-4 w-4 shrink-0 text-gray-400" />
                  </button>
                </PopoverTrigger>
                <PopoverContent
                  className="inv-no-scrollbar z-[160] max-h-56 w-[var(--radix-popover-trigger-width)] overflow-y-auto rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
                  align="start"
                  side="bottom"
                  sideOffset={4}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setLocation('');
                      setLocationOpen(false);
                    }}
                    className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                      location === '' ? 'font-semibold text-gray-900' : 'text-gray-600'
                    }`}
                  >
                    Not stored
                  </button>
                  {locations.map((l) => (
                    <button
                      key={l.id}
                      type="button"
                      onClick={() => {
                        setLocation(l.name);
                        setLocationOpen(false);
                      }}
                      className={`flex w-full items-center rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                        location === l.name ? 'font-semibold text-gray-900' : 'text-gray-700'
                      }`}
                    >
                      {l.name}
                    </button>
                  ))}
                </PopoverContent>
              </Popover>
            </div>
          </div>

          <div>
            <FieldLabel>Audit Reason *</FieldLabel>
            <Input
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Label re-read at shelf, moved to Walk-in Chiller"
            />
          </div>

          {error && (
            <p role="alert" className="text-[12px] text-red-600">
              {error}
            </p>
          )}
        </div>

        {/* Audit Trail */}
        <div className="space-y-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">
            Metadata Audit Trail ({edits.length})
          </p>
          {edits.length === 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3.5 py-3 text-[12px] text-gray-500">
              <ShieldAlert className="h-4 w-4 shrink-0 text-gray-400" />
              No metadata edits recorded on lot {batch.batchNo} yet.
            </div>
          ) : (
            <div className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200 bg-white">
              {edits.slice(0, 6).map((e) => (
                <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-[12px]">
                  <div className="min-w-0">
                    <span className="font-medium text-gray-900">{EDIT_FIELD_LABEL[e.field]}</span>
                    <span className="mx-1.5 text-gray-400">→</span>
                    <span className="text-gray-800">
                      {e.field === 'expiryDate' ? fmtDay(e.to) : e.to || '—'}
                    </span>
                    {e.from && (
                      <span className="ml-1.5 text-[11px] text-gray-400">
                        (was {e.field === 'expiryDate' ? fmtDay(e.from.slice(0, 10)) : e.from})
                      </span>
                    )}
                    <p className="truncate text-[11px] text-gray-500">{e.reason}</p>
                  </div>
                  <div className="shrink-0 text-right text-[11px] text-gray-400">
                    <p>{e.by}</p>
                    <p className="tabular-nums">{fmtDay(e.at.slice(0, 10))}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
