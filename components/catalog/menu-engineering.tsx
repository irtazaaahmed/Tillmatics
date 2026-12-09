'use client';

// Catalog ▸ Menu — menu engineering on live data.
//
// Every row is something the till actually rang up in the period the banner is
// showing (plus the active products that sold nothing, kept in a tail so they
// cannot move the quadrant cross). Popularity is units sold; contribution is the
// realized price minus what one plate costs today. See lib/menu-engineering.ts
// for the arithmetic and __tests__/menu-engineering.check.mjs for what it promises.

import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, DollarSign, ShoppingBag, Star } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { FilterSelect, SearchInput } from '@/components/operations/operations-ui';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import { registerExportProvider } from '@/lib/csv-export';
import { RANGES, type RangeId } from '@/lib/dashboard-filters';
import { ordersInRange } from '@/lib/pos-analytics';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { usePosCatalogProducts } from '@/lib/pos-products';
import { useBatches, useInventoryItems, useRecipes } from '@/lib/inventory-store';
import {
  MENU_COST_NOTE,
  MENU_VERDICTS,
  MENU_VERDICT_ORDER,
  computeMenuEngineering,
  menuPresentation,
} from '@/lib/menu-engineering';

/** Column widths for the fixed table: each is the widest line its cell can hold. */
const COL_W = [260, 84, 116, 96, 104, 116, 92, 116, 260];
const TABLE_MIN_W = COL_W.reduce((a, b) => a + b, 0);

export default function MenuEngineering({ range }: { range: RangeId }) {
  const orders = usePosOrders();
  const products = usePosCatalogProducts();
  const recipes = useRecipes();
  const items = useInventoryItems();
  const batches = useBatches();

  const [query, setQuery] = useState('');
  const [verdict, setVerdict] = useState('');
  const [category, setCategory] = useState('');

  const report = useMemo(
    () =>
      computeMenuEngineering(ordersInRange(orders, range), { products, recipes, items, batches }),
    [orders, range, products, recipes, items, batches],
  );

  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? '';

  const categories = useMemo(
    () =>
      [...new Set(report.rows.map((r) => r.category).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b))
        .map((c) => ({ value: c, label: c })),
    [report],
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return report.rows.filter((r) => {
      if (q && !r.name.toLowerCase().includes(q)) return false;
      if (category && r.category !== category) return false;
      if (verdict === 'unlabelled') return r.verdict === null;
      if (verdict) return r.verdict === verdict;
      return true;
    });
  }, [report, query, category, verdict]);

  const isFiltered = query.trim() !== '' || category !== '' || verdict !== '';


  useEffect(
    () =>
      registerExportProvider('menu-engineering', () => ({
        filename: 'menu-engineering',
        headers: [
          'Item',
          'Variant',
          'Category',
          'Units sold',
          'Revenue',
          'Realized price',
          'Plate cost',
          'Cost source',
          'Contribution',
          'Margin %',
          'Verdict',
          'Action',
        ],
        rows: rows.map((r) => [
          r.name,
          r.variant,
          r.category,
          r.units,
          r.revenue,
          r.price,
          r.costSource === 'none' ? '' : r.plateCost,
          MENU_COST_NOTE[r.costSource],
          r.costSource === 'none' || r.verdict === null ? '' : r.margin,
          r.price > 0 && r.costSource !== 'none' ? `${Math.round((r.margin / r.price) * 100)}%` : '',
          menuPresentation(r).label,
          menuPresentation(r).action,
        ]),
      })),
    [rows],
  );

  const scoredCount = report.rows.filter((r) => r.verdict !== null).length;
  const tailCount = report.rows.filter((r) => !r.sold).length;
  const marginPct =
    report.totals.revenue > 0 ? Math.round((report.totals.margin / report.totals.revenue) * 100) : 0;

  const kpis = [
    {
      label: 'Items scored',
      value: scoredCount.toLocaleString(),
      delta: '',
      positive: true,
      hint: `${rangeLabel} · ${tailCount} unsold`,
      icon: ShoppingBag,
    },
    {
      label: 'Stars',
      value: report.counts.star.toLocaleString(),
      delta: '',
      positive: report.counts.star > 0,
      hint: 'Popular & profitable',
      icon: Star,
    },
    {
      label: 'Dogs',
      value: report.counts.dog.toLocaleString(),
      delta: '',
      positive: report.counts.dog === 0,
      hint: `${formatMoney(report.totals.dogRevenue)} revenue`,
      icon: AlertTriangle,
    },
    {
      label: 'Contribution',
      value: formatMoney(report.totals.margin),
      delta: '',
      positive: report.totals.margin >= 0,
      hint: `${marginPct}% of revenue`,
      icon: DollarSign,
    },
  ];

  return (
    <div className="dashboard-subpage inv-no-scrollbar flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-y-auto">
      <div className="flex h-full min-h-fit shrink-0 flex-col gap-3">
      <div className="grid w-full min-w-0 shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-cols-8">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      <div className="contents" role="group" aria-label="Menu performance quick filters">
        {MENU_VERDICT_ORDER.map((key) => {
          const meta = MENU_VERDICTS[key];
          const descriptions = { star: 'Popular & profitable', puzzle: 'High profit, low demand', plowhorse: 'Popular, low profit', dog: 'Low demand & profit' };
          const active = verdict === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              onClick={() => setVerdict(active ? '' : key)}
              className="min-w-0 rounded-[4px] text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring"
            >
              <StatCard
                label={meta.label}
                value={report.counts[key]}
                delta=""
                positive={true}
                hint={descriptions[key]}
                className={`h-full transition-colors ${active ? 'border-black ring-1 ring-black' : 'hover:border-gray-300 hover:bg-gray-50/70'}`}
              />
            </button>
          );
        })}
      </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search menu items..."
          className="min-w-[200px] flex-1"
          inputClassName="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
        />
        <FilterSelect
          label="Verdict"
          hideLabel
          value={verdict}
          onChange={setVerdict}
          selectClassName="w-44 shrink-0"
          options={[
            { value: '', label: 'All verdicts' },
            ...MENU_VERDICT_ORDER.map((v) => ({ value: v, label: MENU_VERDICTS[v].label })),
            { value: 'unlabelled', label: 'No verdict' },
          ]}
        />
        <FilterSelect
          label="Category"
          hideLabel
          value={category}
          onChange={setCategory}
          selectClassName="w-44 shrink-0"
          options={[{ value: '', label: 'All categories' }, ...categories]}
        />
      </div>

      <div className="flex min-h-[200px] flex-1 basis-0 flex-col overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table data-erp-table="true"
            className={`w-full border-collapse text-[12px]${rows.length === 0 ? ' h-full' : ''}`}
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
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Units</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Revenue</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Price</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Plate cost</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Contribution</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Margin</th>
                <th className="whitespace-nowrap px-3 py-3 text-[12px] font-normal">Verdict</th>
                <th className="whitespace-nowrap px-3 py-3 text-left text-[12px] font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={COL_W.length} className="px-3 py-0 align-middle">
                    <EmptyPanel
                      row
                      title={isFiltered ? 'No items match your filters' : 'Nothing sold in this period'}
                    />
                  </td>
                </tr>
              ) : (
                rows.map((r) => {
                  const meta = menuPresentation(r);
                  const costed = r.costSource !== 'none';
                  const pct = r.price > 0 && costed ? `${Math.round((r.margin / r.price) * 100)}%` : '—';
                  return (
                    <tr key={r.key} className={`group text-center transition-colors even:bg-gray-50/40 hover:bg-gray-50/90 [&>td]:border-r [&>td]:border-gray-100/80 [&>td:last-child]:border-r-0${r.sold ? '' : ' text-gray-400'}`}>
                      <td className="px-3 py-2 text-left align-middle">
                        <p className="truncate text-[12px] font-semibold text-gray-900">
                          {r.name}
                          {r.variant ? <span className="font-normal text-gray-500"> · {r.variant}</span> : null}
                        </p>
                        <p className="truncate text-[11px] leading-tight text-gray-400">
                          {r.category ? `${r.category} · ` : ''}
                          {MENU_COST_NOTE[r.costSource]}
                        </p>
                      </td>
                      <td className="px-3 py-3 tabular-nums">{r.units.toLocaleString()}</td>
                      <td className="px-3 py-3 tabular-nums whitespace-nowrap">{formatMoney(r.revenue)}</td>
                      <td className="px-3 py-3 tabular-nums whitespace-nowrap">{formatMoney(r.price)}</td>
                      <td className="px-3 py-3 tabular-nums whitespace-nowrap">
                        {costed ? formatMoney(r.plateCost) : '—'}
                      </td>
                      <td className="px-3 py-3 font-bold tabular-nums whitespace-nowrap">
                        {costed ? formatMoney(r.margin) : '—'}
                      </td>
                      <td className="px-3 py-3 tabular-nums">{pct}</td>
                      <td className="px-3 py-3">
                        <span
                          className={`inline-flex w-full justify-center whitespace-nowrap rounded-md px-2.5 py-1 text-[12px] font-normal text-white ${meta.chip}`}
                        >
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-left align-middle">
                        <p className="truncate text-[12px] text-gray-500" title={meta.action}>
                          {meta.action}
                        </p>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      </div>
    </div>
  );
}
