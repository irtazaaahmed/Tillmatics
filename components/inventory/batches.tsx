'use client';

// Inventory ▸ Batches — every open lot, its expiry horizon and its edit trail.
//
// Rule 15 keeps QUANTITY out of this screen: a lot only moves through a typed
// adjustment (Receiving, Returns, Counts, Transfers). What is editable here is
// the metadata — expiry, supplier lot, storage location — and every change is
// written to `batchEdits` with a reason, under a Rule 19 version check.

import { Fragment, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Boxes, CalendarClock, Pencil, Scale, ShieldAlert } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { FilterSelect, SearchInput } from '@/components/operations/operations-ui';
import { LiveEmptyState } from '@/components/operations/live-orders';
import {
  ActionCell,
  ActionHeaderLabel,
  ActionIconBtn,
  Badge,
  FieldLabel,
  Input,
  Select,
} from '@/components/inventory/inventory-ui';
import { registerExportProvider } from '@/lib/csv-export';
import { EXPIRY_BUCKETS, daysToExpiry, expiryBucket, type ExpiryBucket } from '@/lib/batch-expiry';
import { formatMoney } from '@/lib/pos-store';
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
  type ItemBatch,
} from '@/lib/inventory-store';

const BUCKET_BADGE: Record<ExpiryBucket, string> = {
  Expired: 'bg-red-100 text-red-700',
  'Due ≤7 days': 'bg-amber-100 text-amber-700',
  'Due ≤30 days': 'bg-blue-100 text-blue-700',
  Fresh: 'bg-emerald-100 text-emerald-700',
  Undated: 'bg-gray-100 text-gray-600',
};

/** Column widths: each is the widest line its cell can hold. */
const COL_W = [216, 152, 158, 74, 120, 104, 96, 118, 140, 120, 56];
const TABLE_MIN_W = COL_W.reduce((a, b) => a + b, 0);

const dayLabel = (iso: string | null) => {
  if (!iso) return '—';
  const ms = Date.parse(`${iso}T00:00:00`);
  return Number.isNaN(ms)
    ? iso
    : new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

const lotSource = (b: ItemBatch) =>
  b.sourceReceiptId ? `GRN #${b.sourceReceiptId}` : b.poId ? `PO #${b.poId}` : 'Opening / adjustment';

interface Draft {
  expiryDate: string;
  supplierLotNumber: string;
  location: string;
  reason: string;
}

export default function Batches() {
  const batches = useBatches();
  const items = useInventoryItems();
  const locations = useInventoryLocations();
  const edits = useBatchEdits();

  const [query, setQuery] = useState('');
  const [bucket, setBucket] = useState('');
  const [itemId, setItemId] = useState('');
  const [location, setLocation] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  /** Lots still holding stock, in the order consumption draws them (FIFO). */
  const openLots = useMemo(
    () => orderBatchesFifo(batches.filter((b) => b.qtyRemaining > 0)),
    [batches],
  );

  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    return openLots.filter((b) => {
      const item = itemById.get(b.itemId);
      if (itemId && String(b.itemId) !== itemId) return false;
      if (location && (b.location ?? '') !== location) return false;
      if (bucket && expiryBucket(b.expiryDate) !== bucket) return false;
      if (!q) return true;
      return [item?.name, item?.sku, b.batchNo, b.supplierLotNumber, b.location].some((v) =>
        (v || '').toLowerCase().includes(q),
      );
    });
  }, [openLots, itemById, query, bucket, itemId, location]);

  const itemOptions = useMemo(() => {
    const present = new Set(openLots.map((b) => b.itemId));
    return items
      .filter((i) => present.has(i.id))
      .map((i) => ({ value: String(i.id), label: i.name }));
  }, [openLots, items]);

  const locationOptions = useMemo(() => {
    const present = new Set(openLots.map((b) => b.location).filter((l): l is string => !!l));
    return [...present].sort((a, b) => a.localeCompare(b)).map((name) => ({ value: name, label: name }));
  }, [openLots]);

  const totals = useMemo(() => {
    let value = 0;
    let dueSoon = 0;
    let dueSoonValue = 0;
    let expired = 0;
    let expiredValue = 0;
    for (const b of openLots) {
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
    return { value, dueSoon, dueSoonValue, expired, expiredValue };
  }, [openLots]);

  const isFiltered = query.trim() !== '' || bucket !== '' || itemId !== '' || location !== '';

  useEffect(
    () =>
      registerExportProvider('batches-expiry', () => ({
        filename: 'batches-expiry',
        headers: [
          'Item',
          'SKU',
          'Batch',
          'Received',
          'Expiry',
          'Days to expiry',
          'Band',
          'On hand',
          'Unit',
          'Available',
          'Quarantined',
          'Unit cost',
          'Value at cost',
          'Location',
          'Supplier lot',
          'Source',
        ],
        rows: listed.map((b) => {
          const item = itemById.get(b.itemId);
          return [
            item?.name ?? 'no longer in the catalog',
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
            b.qtyRemaining * b.unitCost,
            b.location ?? '',
            b.supplierLotNumber ?? '',
            lotSource(b),
          ];
        }),
      })),
    [listed, itemById],
  );

  const startEdit = (b: ItemBatch) => {
    setEditingId(b.id);
    setStatus(null);
    setDraft({
      expiryDate: b.expiryDate ?? '',
      supplierLotNumber: b.supplierLotNumber ?? '',
      location: b.location ?? '',
      reason: '',
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraft(null);
    setStatus(null);
  };

  const saveEdit = (b: ItemBatch) => {
    if (!draft) return;
    const res = editBatchMetadata({
      batchId: b.id,
      expiryDate: draft.expiryDate || null,
      supplierLotNumber: draft.supplierLotNumber,
      location: draft.location,
      reason: draft.reason,
      expectedVersion: b.version ?? 0,
    });
    if (!res.ok) {
      setStatus({ ok: false, text: res.reason ?? 'Could not save this lot.' });
      return;
    }
    setStatus({ ok: true, text: `Lot ${b.batchNo} saved — the change is in its audit trail.` });
    setEditingId(null);
    setDraft(null);
  };

  const kpis = [
    {
      label: 'Open lots',
      value: String(openLots.length),
      delta: '',
      positive: true,
      hint: `${batches.length} lots on record`,
      icon: Boxes,
    },
    {
      label: 'Value at cost',
      value: formatMoney(totals.value),
      delta: '',
      positive: true,
      hint: 'qty remaining × landed unit cost',
      icon: Scale,
    },
    {
      label: 'Due in 7 days',
      value: String(totals.dueSoon),
      delta: '',
      positive: totals.dueSoon === 0,
      hint: `${formatMoney(totals.dueSoonValue)} to use up`,
      icon: CalendarClock,
    },
    {
      label: 'Expired on hand',
      value: String(totals.expired),
      delta: '',
      positive: totals.expired === 0,
      hint: `${formatMoney(totals.expiredValue)} not sellable`,
      icon: AlertTriangle,
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      <div className="grid w-full shrink-0 grid-cols-2 gap-2 lg:grid-cols-4">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search item, SKU, batch no, supplier lot or location…"
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
        />
        <FilterSelect
          label="Item"
          hideLabel
          value={itemId}
          onChange={setItemId}
          selectClassName="w-52 shrink-0"
          options={[{ value: '', label: 'All items' }, ...itemOptions]}
        />
        <FilterSelect
          label="Shelf life"
          hideLabel
          value={bucket}
          onChange={setBucket}
          selectClassName="w-44 shrink-0"
          options={[{ value: '', label: 'Any shelf life' }, ...EXPIRY_BUCKETS.map((b) => ({ value: b, label: b }))]}
        />
        <FilterSelect
          label="Location"
          hideLabel
          value={location}
          onChange={setLocation}
          selectClassName="w-44 shrink-0"
          options={[{ value: '', label: 'All locations' }, ...locationOptions]}
        />
      </div>

      {status && (
        <p
          role="status"
          className={`shrink-0 text-[12px] ${status.ok ? 'text-emerald-700' : 'text-red-600'}`}
        >
          {status.text}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            className={`w-full border-collapse text-[12px]${listed.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <colgroup>
              {COL_W.map((w, i) => (
                <col key={i} style={{ width: `${w}px` }} />
              ))}
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-center text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Item</th>
                <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Lot</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Expiry</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Days</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">On hand</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Available</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Unit cost</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Value</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Location</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Supplier lot</th>
                <th className="whitespace-nowrap px-3 py-3 text-right text-[12px] font-normal">
                  <ActionHeaderLabel className="text-white/90" />
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {listed.length === 0 ? (
                <tr>
                  <td colSpan={COL_W.length} className="align-middle">
                    <LiveEmptyState
                      filtered={isFiltered}
                      title="No open lots on hand"
                      filteredTitle="No lots match your filters"
                      body={
                        <>
                          Every lot a GRN, transfer or count confirms appears here in the order the kitchen
                          will consume them.
                          <br />
                          Clear the filters, or receive stock against an open purchase order.
                        </>
                      }
                    />
                  </td>
                </tr>
              ) : (
                listed.map((b) => {
                  const item = itemById.get(b.itemId);
                  const band = expiryBucket(b.expiryDate);
                  const days = b.expiryDate ? daysToExpiry(b.expiryDate) : null;
                  const quarantined = batchQuarantinedQty(b);
                  const isEditing = editingId === b.id;
                  return (
                    <Fragment key={b.id}>
                      <tr className={`group text-center transition-colors ${isEditing ? 'bg-gray-50' : 'hover:bg-gray-50'}`}>
                        <td className="px-3 py-1.5 text-left align-middle">
                          <p className="truncate text-[12px] font-normal text-gray-900" title={item?.name}>
                            {item?.name ?? 'no longer in the catalog'}
                          </p>
                          <p className="truncate text-[11px] leading-tight text-gray-400">
                            {item ? `${item.sku} · ${item.category}` : `item #${b.itemId}`}
                          </p>
                        </td>
                        <td className="px-3 py-1.5 text-left align-middle">
                          <p className="truncate text-[12px] font-normal text-gray-900">{b.batchNo}</p>
                          <p className="truncate text-[11px] leading-tight text-gray-400">
                            {dayLabel(b.receivedDate)} · {lotSource(b)}
                          </p>
                        </td>
                        <td className="px-3 py-1.5 align-middle">
                          <p className="text-[12px] text-gray-900">{dayLabel(b.expiryDate)}</p>
                          <p className="mt-0.5">
                            <Badge className={BUCKET_BADGE[band]}>{band}</Badge>
                          </p>
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums">
                          {days === null ? <span className="text-gray-400">—</span> : days}
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums whitespace-nowrap">
                          <p className="text-gray-900">
                            {b.qtyRemaining}
                            <span className="ml-1 text-[11px] text-gray-400">{item?.unit ?? ''}</span>
                          </p>
                          {quarantined > 0 && (
                            <p className="text-[11px] leading-tight text-red-600">{quarantined} held</p>
                          )}
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">
                          {batchAvailableQty(b)}
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums text-gray-700">
                          {formatMoney(b.unitCost)}
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">
                          {formatMoney(b.qtyRemaining * b.unitCost)}
                        </td>
                        <td className="px-3 py-1.5 align-middle">
                          <span className="truncate text-gray-700">{b.location ?? '—'}</span>
                        </td>
                        <td className="px-3 py-1.5 align-middle">
                          <span className="truncate text-gray-700">{b.supplierLotNumber ?? '—'}</span>
                        </td>
                        <td className="px-1 py-1.5 align-middle">
                          <ActionCell>
                            <ActionIconBtn
                              label={`Edit expiry, supplier lot and location for ${b.batchNo}`}
                              onClick={() => (isEditing ? cancelEdit() : startEdit(b))}
                            >
                              <Pencil />
                            </ActionIconBtn>
                          </ActionCell>
                        </td>
                      </tr>
                      {isEditing && draft && (
                        <tr className="bg-gray-50">
                          <td colSpan={COL_W.length} className="px-4 py-3 text-left align-top">
                            <div className="flex flex-wrap items-end gap-3">
                              <div className="flex flex-col gap-1">
                                <FieldLabel>Expiry date</FieldLabel>
                                <Input
                                  type="date"
                                  value={draft.expiryDate}
                                  onChange={(e) => setDraft({ ...draft, expiryDate: e.target.value })}
                                  className="w-40"
                                />
                              </div>
                              <div className="flex flex-col gap-1">
                                <FieldLabel>Supplier lot</FieldLabel>
                                <Input
                                  value={draft.supplierLotNumber}
                                  onChange={(e) => setDraft({ ...draft, supplierLotNumber: e.target.value })}
                                  placeholder="e.g. LOT-4481"
                                  className="w-40"
                                />
                              </div>
                              <div className="flex flex-col gap-1">
                                <FieldLabel>Location</FieldLabel>
                                <Select
                                  value={draft.location}
                                  onChange={(e) => setDraft({ ...draft, location: e.target.value })}
                                  className="w-48"
                                >
                                  <option value="">Not stored</option>
                                  {locations.map((l) => (
                                    <option key={l.id} value={l.name}>
                                      {l.name}
                                    </option>
                                  ))}
                                </Select>
                              </div>
                              <div className="flex min-w-[220px] flex-1 flex-col gap-1">
                                <FieldLabel>Reason (required, goes in the audit trail)</FieldLabel>
                                <Input
                                  value={draft.reason}
                                  onChange={(e) => setDraft({ ...draft, reason: e.target.value })}
                                  placeholder="e.g. Label re-read at the shelf"
                                />
                              </div>
                              <div className="flex items-center gap-1.5">
                                <ActionIconBtn
                                  label="Save this lot"
                                  tone="primary"
                                  onClick={() => saveEdit(b)}
                                >
                                  <span>Save</span>
                                </ActionIconBtn>
                                <ActionIconBtn label="Cancel" onClick={cancelEdit}>
                                  <span>Cancel</span>
                                </ActionIconBtn>
                              </div>
                            </div>
                            <LotHistory batchNo={b.batchNo} edits={edits.filter((e) => e.batchId === b.id)} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

const EDIT_FIELD_LABEL: Record<BatchEdit['field'], string> = {
  expiryDate: 'Expiry',
  supplierLotNumber: 'Supplier lot',
  location: 'Location',
};

function LotHistory({ batchNo, edits }: { batchNo: string; edits: BatchEdit[] }) {
  if (edits.length === 0) {
    return (
      <p className="mt-3 flex items-center gap-1.5 text-[11px] text-gray-400">
        <ShieldAlert className="h-3.5 w-3.5" />
        No metadata edits recorded on lot {batchNo} yet.
      </p>
    );
  }
  return (
    <div className="mt-3 flex flex-col gap-1">
      <p className="text-[11px] font-semibold text-gray-500">
        {edits.length === 1 ? 'Last edit' : `Last ${Math.min(edits.length, 3)} edits`}
      </p>
      {edits.slice(0, 3).map((e) => (
        <p key={e.id} className="truncate text-[11px] text-gray-500">
          {dayLabel(e.at.slice(0, 10))}
          {' · '}
          {EDIT_FIELD_LABEL[e.field]} → {e.field === 'expiryDate' ? dayLabel(e.to) : e.to || '—'}
          {e.from ? ` (was ${e.field === 'expiryDate' ? dayLabel(e.from.slice(0, 10)) : e.from})` : ''}
          {' · '}
          {e.by}: {e.reason}
        </p>
      ))}
    </div>
  );
}
