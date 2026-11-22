'use client';

// Inventory ▸ Movements — the stock ledger, one row per auditable movement.
//
// `quantity` is signed (negative = stock leaving) and every row carries the item's
// running balance around it, so the table reads like a bank statement. The type
// labels, the direction and the location resolution are the same readers the
// Overview Stock Movements card uses — this screen is that card's whole ledger.

import { useEffect, useMemo, useState } from 'react';
import { ArrowLeftRight, PackageMinus, PackagePlus, Scale } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { FilterSelect, SearchInput } from '@/components/operations/operations-ui';
import { LiveEmptyState } from '@/components/operations/live-orders';
import { registerExportProvider } from '@/lib/csv-export';
import { RANGES, isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import { formatMoney } from '@/lib/pos-store';
import {
  INVENTORY_TXN_LABEL,
  useInventoryItems,
  useInventoryLocations,
  useTransactions,
  type InventoryTransaction,
} from '@/lib/inventory-store';
import { movementDirection, movementLocation } from '@/lib/overview-stock-cards';

/** Column widths: each is the widest line its cell can hold. */
const COL_W = [124, 220, 156, 78, 104, 132, 112, 116, 132, 108];
const TABLE_MIN_W = COL_W.reduce((a, b) => a + b, 0);

const DIRECTION_CHIP: Record<'In' | 'Out', string> = {
  In: 'bg-emerald-700',
  Out: 'bg-red-600',
};

const dayLabel = (iso: string) => {
  const ms = Date.parse(iso);
  return Number.isNaN(ms)
    ? iso.slice(0, 10)
    : new Date(ms).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

/** Seed and receipt rows are stamped at midnight; only a real clock time is worth printing. */
const clockLabel = (iso: string) => {
  if (/T00:00:00/.test(iso)) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
};

export default function StockMovements({ range }: { range: RangeId }) {
  const txns = useTransactions();
  const items = useInventoryItems();
  const locations = useInventoryLocations();

  const [query, setQuery] = useState('');
  const [type, setType] = useState('');
  const [direction, setDirection] = useState('');
  const [location, setLocation] = useState('');

  const inWindow = useMemo(
    () => txns.filter((t) => isDayInListWindow(t.timestamp, range)),
    [txns, range],
  );

  const typeOptions = useMemo(() => {
    const present = new Set(inWindow.map((t) => t.type));
    return (Object.keys(INVENTORY_TXN_LABEL) as (keyof typeof INVENTORY_TXN_LABEL)[])
      .filter((k) => present.has(k))
      .map((k) => ({ value: k, label: INVENTORY_TXN_LABEL[k] }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [inWindow]);

  const locationOptions = useMemo(() => {
    const present = new Set(inWindow.map((t) => movementLocation(t, locations)));
    return [...present]
      .filter((name) => name !== '—')
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({ value: name, label: name }));
  }, [inWindow, locations]);

  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...inWindow]
      .sort((a, b) => b.timestamp.localeCompare(a.timestamp) || b.id - a.id)
      .filter((t) => {
        if (type && t.type !== type) return false;
        if (direction && movementDirection(t) !== direction) return false;
        if (location && movementLocation(t, locations) !== location) return false;
        if (!q) return true;
        return [
          t.itemName,
          INVENTORY_TXN_LABEL[t.type],
          t.referenceId ?? '',
          t.reason,
          t.userId,
          t.notes,
        ].some((v) => (v || '').toLowerCase().includes(q));
      });
  }, [inWindow, type, direction, location, query, locations]);

  const isFiltered = query.trim() !== '' || type !== '' || direction !== '' || location !== '';

  useEffect(
    () =>
      registerExportProvider('stock-movements', () => ({
        filename: 'stock-movements',
        headers: [
          'When',
          'Item',
          'Type',
          'Direction',
          'Quantity',
          'Unit',
          'Previous balance',
          'New balance',
          'Value at cost',
          'Location',
          'Reference',
          'Reason',
          'Recorded by',
        ],
        rows: listed.map((t) => [
          t.timestamp,
          t.itemName,
          INVENTORY_TXN_LABEL[t.type],
          movementDirection(t),
          t.quantity,
          t.unit,
          t.previousBalance,
          t.newBalance,
          t.totalCost,
          movementLocation(t, locations),
          t.referenceId ? `${t.referenceType} #${t.referenceId}` : t.referenceType,
          t.reason,
          t.userId,
        ]),
      })),
    [listed, locations],
  );

  const totals = useMemo(() => {
    let inCount = 0;
    let outCount = 0;
    let inValue = 0;
    let outValue = 0;
    for (const t of inWindow) {
      if (t.quantity < 0) {
        outCount += 1;
        outValue += Math.abs(t.totalCost);
      } else {
        inCount += 1;
        inValue += t.totalCost;
      }
    }
    return { inCount, outCount, inValue, outValue, net: inValue - outValue };
  }, [inWindow]);

  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? '';
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const subLine = (t: InventoryTransaction) => {
    const clock = clockLabel(t.timestamp);
    return clock ? `${clock} · #${t.id}` : `#${t.id}`;
  };

  const kpis = [
    {
      label: 'Movements',
      value: String(inWindow.length),
      delta: '',
      positive: true,
      hint: `${rangeLabel} · ${txns.length} in the ledger`,
      icon: ArrowLeftRight,
    },
    {
      label: 'Stock in',
      value: String(totals.inCount),
      delta: '',
      positive: true,
      hint: `${formatMoney(totals.inValue)} added at cost`,
      icon: PackagePlus,
    },
    {
      label: 'Stock out',
      value: String(totals.outCount),
      delta: '',
      positive: true,
      hint: `${formatMoney(totals.outValue)} drawn at cost`,
      icon: PackageMinus,
    },
    {
      label: 'Net at cost',
      value: formatMoney(totals.net),
      delta: '',
      positive: totals.net >= 0,
      hint: 'added − removed, valued at unit cost',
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
          placeholder="Search item, type, reference, reason or who…"
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
        />
        <FilterSelect
          label="Type"
          hideLabel
          value={type}
          onChange={setType}
          selectClassName="w-48 shrink-0"
          options={[{ value: '', label: 'All types' }, ...typeOptions]}
        />
        <FilterSelect
          label="Direction"
          hideLabel
          value={direction}
          onChange={setDirection}
          selectClassName="w-36 shrink-0"
          options={[
            { value: '', label: 'In and Out' },
            { value: 'In', label: 'In only' },
            { value: 'Out', label: 'Out only' },
          ]}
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
                <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">When</th>
                <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Item</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Type</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">In / Out</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Quantity</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Balance</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Value</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Location</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Reference</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">By</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {listed.length === 0 ? (
                <tr>
                  <td colSpan={COL_W.length} className="align-middle">
                    <LiveEmptyState
                      filtered={isFiltered}
                      title="No stock movements in this period"
                      filteredTitle="No movements match your filters"
                      body={
                        <>
                          Receipts, consumption, transfers, counts and adjustments land here the moment
                          they are written.
                          <br />
                          Widen the period in the banner, or clear the filters.
                        </>
                      }
                    />
                  </td>
                </tr>
              ) : (
                listed.map((t) => {
                  const dir = movementDirection(t);
                  const item = itemById.get(t.itemId);
                  return (
                    <tr key={t.id} className="group text-center transition-colors hover:bg-gray-50">
                      <td className="px-3 py-1.5 text-left align-middle">
                        <p className="whitespace-nowrap text-[12px] font-normal text-gray-900">
                          {dayLabel(t.timestamp)}
                        </p>
                        <p className="truncate text-[11px] leading-tight text-gray-400">{subLine(t)}</p>
                      </td>
                      <td className="px-3 py-1.5 text-left align-middle">
                        <p className="truncate text-[12px] font-normal text-gray-900" title={t.itemName}>
                          {t.itemName}
                        </p>
                        <p className="truncate text-[11px] leading-tight text-gray-400">
                          {item ? `${item.sku} · ${item.category}` : 'no longer in the catalog'}
                        </p>
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">{INVENTORY_TXN_LABEL[t.type]}</td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-flex w-full justify-center whitespace-nowrap rounded-sm px-2 py-1 text-[12px] font-semibold text-white ${DIRECTION_CHIP[dir]}`}
                        >
                          {dir}
                        </span>
                      </td>
                      <td className="px-3 py-3 tabular-nums whitespace-nowrap">
                        {t.quantity > 0 ? `+${t.quantity}` : t.quantity} {t.unit}
                      </td>
                      <td className="px-3 py-3 tabular-nums whitespace-nowrap text-gray-500">
                        {t.previousBalance} → <span className="text-gray-900">{t.newBalance}</span>
                      </td>
                      <td className="px-3 py-3 font-bold tabular-nums whitespace-nowrap">
                        {formatMoney(t.totalCost)}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">{movementLocation(t, locations)}</td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {t.referenceId ? `${t.referenceType} #${t.referenceId}` : t.referenceType}
                      </td>
                      <td className="px-3 py-3 truncate">{t.userId}</td>
                    </tr>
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
