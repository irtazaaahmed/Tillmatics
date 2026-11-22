'use client';

// Inventory ▸ Par Levels — the reorder policy for every stock item.
//
// Two numbers decide the whole purchasing cycle: the par level (what the shelf is
// topped up TO) and the reorder level (the trigger that says draw it back down).
// Both used to be write-once at item create, so they silently froze at whatever
// the item was opened with. This screen is the door: read the policy, set it with
// a reason, and raise the restock request the shortfall implies.
//
// `available` — not raw on-hand — drives every band here, because held and
// quarantined units are exactly the ones the kitchen cannot serve.

import { Fragment, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Boxes, ClipboardList, PackagePlus, Pencil, Scale } from 'lucide-react';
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
} from '@/components/inventory/inventory-ui';
import { registerExportProvider } from '@/lib/csv-export';
import { formatMoney } from '@/lib/pos-store';
import { PAR_BANDS, parBand, suggestedToPar, type ParBand } from '@/lib/par-levels';
import {
  createRestockRequest,
  updateItemParLevels,
  useInventoryItems,
  type InventoryItem,
} from '@/lib/inventory-store';

const BAND_BADGE: Record<ParBand, string> = {
  'Below reorder': 'bg-red-100 text-red-700',
  'Below par': 'bg-amber-100 text-amber-700',
  'At par': 'bg-emerald-100 text-emerald-700',
  'Over par': 'bg-blue-100 text-blue-700',
  'No par set': 'bg-gray-100 text-gray-600',
};

/** Worst-first ordering, so the row that needs a PO sits at the top. */
const BAND_RANK: Record<ParBand, number> = {
  'Below reorder': 0,
  'Below par': 1,
  'No par set': 2,
  'At par': 3,
  'Over par': 4,
};

/** Column widths: each is the widest line its cell can hold. */
const COL_W = [236, 104, 104, 128, 104, 128, 132, 56];
const TABLE_MIN_W = COL_W.reduce((a, b) => a + b, 0);

/** Rule 13 keeps `available` derived; a legacy item without it is read at face value. */
const availableOf = (item: InventoryItem) => item.available ?? item.currentStock;

interface Draft {
  parLevel: string;
  reorderPoint: string;
  reason: string;
}

export default function ParLevels() {
  const items = useInventoryItems();

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [band, setBand] = useState('');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);

  const rows = useMemo(
    () =>
      items
        .map((item) => {
          const available = availableOf(item);
          return {
            item,
            available,
            band: parBand(available, item.parLevel, item.reorderPoint),
            suggested: suggestedToPar(available, item.parLevel),
            topUpValue: suggestedToPar(available, item.parLevel) * item.unitCost,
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

  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (category && r.item.category !== category) return false;
      if (band && r.band !== band) return false;
      if (!q) return true;
      return [r.item.name, r.item.sku, r.item.location].some((v) =>
        (v || '').toLowerCase().includes(q),
      );
    });
  }, [rows, query, category, band]);

  const categoryOptions = useMemo(() => {
    const present = new Set(rows.map((r) => r.item.category));
    return [...present].sort().map((c) => ({ value: c, label: c }));
  }, [rows]);

  const totals = useMemo(() => {
    let belowReorder = 0;
    let belowPar = 0;
    let noPar = 0;
    let topUpValue = 0;
    for (const r of rows) {
      if (r.band === 'Below reorder') belowReorder += 1;
      else if (r.band === 'Below par') belowPar += 1;
      else if (r.band === 'No par set') noPar += 1;
      topUpValue += r.topUpValue;
    }
    return { belowReorder, belowPar, noPar, topUpValue };
  }, [rows]);

  const isFiltered = query.trim() !== '' || category !== '' || band !== '';

  useEffect(
    () =>
      registerExportProvider('par-levels', () => ({
        filename: 'par-levels',
        headers: [
          'Item',
          'SKU',
          'Category',
          'Unit',
          'On hand',
          'Available',
          'Reorder level',
          'Par level',
          'Suggested to par',
          'Band',
          'Top-up value at cost',
          'Location',
        ],
        rows: listed.map((r) => [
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
          +r.topUpValue.toFixed(2),
          r.item.location ?? '',
        ]),
      })),
    [listed],
  );

  const startEdit = (item: InventoryItem) => {
    setEditingId(item.id);
    setStatus(null);
    setDraft({ parLevel: String(item.parLevel), reorderPoint: String(item.reorderPoint), reason: '' });
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraft(null);
    setStatus(null);
  };

  const saveEdit = (item: InventoryItem) => {
    if (!draft) return;
    const res = updateItemParLevels({
      itemId: item.id,
      parLevel: Number(draft.parLevel),
      reorderPoint: Number(draft.reorderPoint),
      reason: draft.reason,
    });
    if (!res.ok) {
      setStatus({ ok: false, text: res.reason ?? 'Could not save these levels.' });
      return;
    }
    setStatus({ ok: true, text: `${item.name} — levels saved and written to the audit trail.` });
    setEditingId(null);
    setDraft(null);
  };

  const raiseRestock = (item: InventoryItem, qty: number) => {
    const req = createRestockRequest({
      itemId: item.id,
      qtyRequested: Math.max(1, qty),
      reason: 'Low Stock',
      sourceKey: `parlevel:item:${item.id}`,
    });
    setStatus({ ok: true, text: `${req.requestNumber} raised for ${item.name} (${qty} ${item.unit}).` });
  };

  const kpis = [
    {
      label: 'Items tracked',
      value: String(rows.length),
      delta: '',
      positive: true,
      hint: `${totals.noPar} with no par level set`,
      icon: Boxes,
    },
    {
      label: 'Below reorder',
      value: String(totals.belowReorder),
      delta: '',
      positive: totals.belowReorder === 0,
      hint: 'at or under the trigger — reorder now',
      icon: AlertTriangle,
    },
    {
      label: 'Below par',
      value: String(totals.belowPar),
      delta: '',
      positive: totals.belowPar === 0,
      hint: 'above the trigger, under the target',
      icon: ClipboardList,
    },
    {
      label: 'To top up',
      value: formatMoney(totals.topUpValue),
      delta: '',
      positive: true,
      hint: 'shortfall × landed unit cost',
      icon: Scale,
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
          placeholder="Search item, SKU or location…"
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
        />
        <FilterSelect
          label="Category"
          hideLabel
          value={category}
          onChange={setCategory}
          selectClassName="w-48 shrink-0"
          options={[{ value: '', label: 'All categories' }, ...categoryOptions]}
        />
        <FilterSelect
          label="Band"
          hideLabel
          value={band}
          onChange={setBand}
          selectClassName="w-48 shrink-0"
          options={[{ value: '', label: 'Any band' }, ...PAR_BANDS.map((b) => ({ value: b, label: b }))]}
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
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">On hand</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Available</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Reorder level</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Par level</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Suggested</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Band</th>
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
                      title="No items to set levels for"
                      filteredTitle="No items match your filters"
                      body={
                        <>
                          Every stock item in the catalog is listed here with its two thresholds.
                          <br />
                          Clear the filters, or add items under Catalog ▸ Items.
                        </>
                      }
                    />
                  </td>
                </tr>
              ) : (
                listed.map((r) => {
                  const { item } = r;
                  const isEditing = editingId === item.id;
                  return (
                    <Fragment key={item.id}>
                      <tr className={`group text-center transition-colors ${isEditing ? 'bg-gray-50' : 'hover:bg-gray-50'}`}>
                        <td className="px-3 py-1.5 text-left align-middle">
                          <p className="truncate text-[12px] font-normal text-gray-900" title={item.name}>
                            {item.name}
                          </p>
                          <p className="truncate text-[11px] leading-tight text-gray-400">
                            {item.sku} · {item.category}
                          </p>
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">
                          {item.currentStock}
                          <span className="ml-1 text-[11px] text-gray-400">{item.unit}</span>
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums text-gray-900">
                          {r.available}
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums text-gray-700">
                          {item.reorderPoint}
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums text-gray-700">
                          {item.parLevel}
                        </td>
                        <td className="px-3 py-1.5 align-middle tabular-nums">
                          {r.suggested > 0 ? (
                            <span className="text-gray-900">
                              +{r.suggested}
                              <span className="ml-1 text-[11px] text-gray-400">
                                {formatMoney(r.topUpValue)}
                              </span>
                            </span>
                          ) : (
                            <span className="text-gray-400">—</span>
                          )}
                        </td>
                        <td className="px-3 py-1.5 align-middle">
                          <Badge className={BAND_BADGE[r.band]}>{r.band}</Badge>
                        </td>
                        <td className="px-1 py-1.5 align-middle">
                          <ActionCell>
                            {r.suggested > 0 && (
                              <ActionIconBtn
                                label={`Raise a restock request for ${r.suggested} ${item.unit} of ${item.name}`}
                                tone="success"
                                onClick={() => raiseRestock(item, r.suggested)}
                              >
                                <PackagePlus />
                              </ActionIconBtn>
                            )}
                            <ActionIconBtn
                              label={`Set par and reorder levels for ${item.name}`}
                              onClick={() => (isEditing ? cancelEdit() : startEdit(item))}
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
                                <FieldLabel>Par level ({item.unit})</FieldLabel>
                                <Input
                                  type="number"
                                  min={0}
                                  step="any"
                                  value={draft.parLevel}
                                  onChange={(e) => setDraft({ ...draft, parLevel: e.target.value })}
                                  className="w-32"
                                />
                              </div>
                              <div className="flex flex-col gap-1">
                                <FieldLabel>Reorder level ({item.unit})</FieldLabel>
                                <Input
                                  type="number"
                                  min={0}
                                  step="any"
                                  value={draft.reorderPoint}
                                  onChange={(e) => setDraft({ ...draft, reorderPoint: e.target.value })}
                                  className="w-36"
                                />
                              </div>
                              <div className="flex min-w-[240px] flex-1 flex-col gap-1">
                                <FieldLabel>Reason (required, goes in the audit trail)</FieldLabel>
                                <Input
                                  value={draft.reason}
                                  onChange={(e) => setDraft({ ...draft, reason: e.target.value })}
                                  placeholder="e.g. Menu mix shifted to more chicken"
                                />
                              </div>
                              <div className="flex items-center gap-1.5">
                                <ActionIconBtn label="Save these levels" tone="primary" onClick={() => saveEdit(item)}>
                                  <span>Save</span>
                                </ActionIconBtn>
                                <ActionIconBtn label="Cancel" onClick={cancelEdit}>
                                  <span>Cancel</span>
                                </ActionIconBtn>
                              </div>
                            </div>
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
