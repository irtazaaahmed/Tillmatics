'use client';

/**
 * ITEMS — Items screen.
 *
 * Units and revenue come from `order.items` on live tickets; category from the
 * line the till stamped. Margin is shown only where the app can actually cost a
 * plate — a recipe priced at the next FIFO lot, else the product's cost card —
 * which is exactly what the tested `lib/menu-engineering` rollup (Catalog ▸ Menu)
 * computes, including the honest "no cost on file" case. Reusing it here means
 * the till and this report can never disagree on a plate.
 *
 * What is gone: the fixed `BASE_ITEMS` fixture scaled by the period length, its
 * invented cost/margin column, the fake +% deltas, and the "active menu
 * categories" figure the old screen counted from its own made-up rows.
 */

import { useMemo, useState } from 'react';
import { businessDateOf, formatMoney, usePosOrders } from '@/lib/pos-store';
import { usePosCatalogProducts } from '@/lib/pos-products';
import { useBatches, useInventoryItems, useRecipes } from '@/lib/inventory-store';
import { MENU_COST_NOTE, computeMenuEngineering } from '@/lib/menu-engineering';
import { periodChange, windowDays } from '@/lib/finance-rollup';
import { cn } from '@/lib/utils';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AXIS_LINE,
  AXIS_TICK,
  CHART_INK,
  CHART_SERIES,
  ChartTooltip,
  GRID_STROKE,
  TOOLTIP_CURSOR,
} from '@/components/reports/chart-ui';
import {
  currency,
  Panel,
  PERIODS,
  ReportControls,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';

/** Column widths are JS constants because the table is `table-fixed`: under
 *  auto layout a width is only a suggestion. Same reason Financials keeps
 *  theirs. */
const ITEM_COL_W = 220;
const CAT_COL_W = 120;
const NUM_COL_W = 96;
const MONEY_COL_W = 116;

const itemLabel = (r: { name: string; variant: string }) =>
  r.variant ? `${r.name} · ${r.variant}` : r.name;

export default function ItemsReport({ period = '7d' }: { period?: PeriodId }) {
  const [range, setRange] = useState<PeriodId>(period);
  const orders = usePosOrders();
  const products = usePosCatalogProducts();
  const recipes = useRecipes();
  const items = useInventoryItems();
  const batches = useBatches();

  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const inWindow = useMemo(() => new Set(days), [days]);

  // Cancelled tickets dropped the way Financials and the dashboards drop them
  // (menu-engineering drops them again itself — one rule, two owners agreeing).
  const windowOrders = useMemo(
    () => orders.filter((o) => o.status !== 'CANCELLED' && inWindow.has(businessDateOf(o.createdAt))),
    [orders, inWindow],
  );
  const catalog = useMemo(() => ({ products, recipes, items, batches }), [products, recipes, items, batches]);
  const report = useMemo(
    () => computeMenuEngineering(windowOrders, catalog),
    [windowOrders, catalog],
  );

  // The equally-long window immediately before, so the card deltas are real.
  const previous = useMemo(() => {
    const span = days.length;
    const prevDays = new Set(windowDays(opt.startOffset + span, opt.endOffset + span));
    const prevOrders = orders.filter(
      (o) => o.status !== 'CANCELLED' && prevDays.has(businessDateOf(o.createdAt)),
    );
    return computeMenuEngineering(prevOrders, catalog);
  }, [days.length, orders, catalog, opt.startOffset, opt.endOffset]);

  const sold = useMemo(
    () => report.rows.filter((r) => r.units > 0).sort((a, b) => b.revenue - a.revenue),
    [report],
  );

  const totals = useMemo(() => {
    const units = sold.reduce((s, r) => s + r.units, 0);
    const revenue = sold.reduce((s, r) => s + r.revenue, 0);
    const costed = sold.filter((r) => r.costSource !== 'none');
    const costedRevenue = costed.reduce((s, r) => s + r.revenue, 0);
    const cost = costed.reduce((s, r) => s + r.plateCost * r.units, 0);
    return {
      units,
      revenue,
      costedRevenue,
      cost,
      contribution: costedRevenue - cost,
      uncostedRevenue: revenue - costedRevenue,
      costedCount: costed.length,
    };
  }, [sold]);

  const prevTotals = useMemo(() => {
    const prevSold = previous.rows.filter((r) => r.units > 0);
    const prevCosted = prevSold.filter((r) => r.costSource !== 'none');
    return {
      units: prevSold.reduce((s, r) => s + r.units, 0),
      revenue: prevSold.reduce((s, r) => s + r.revenue, 0),
      contribution: prevCosted.reduce((s, r) => s + r.revenue - r.plateCost * r.units, 0),
    };
  }, [previous]);

  const categoryMix = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of sold) {
      const name = r.category || 'Uncategorized';
      map.set(name, (map.get(name) ?? 0) + r.revenue);
    }
    return [...map.entries()]
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [sold]);

  const topItems = useMemo(
    () => sold.slice(0, 6).map((r) => ({ name: itemLabel(r), sales: Math.round(r.revenue) })),
    [sold],
  );

  const empty = sold.length === 0;
  const emptyNote = `Nothing was sold in the ${opt.label.toLowerCase()} window. Ring up a ticket on the till and this screen fills in from it — units, revenue and, where a recipe or cost card exists, margin.`;
  const worst = sold.length >= 2 ? sold[sold.length - 1] : null;
  const share = (revenue: number) => (totals.revenue ? Math.round((revenue / totals.revenue) * 100) : 0);

  const kpis = [
    {
      label: 'Units Sold',
      value: totals.units.toLocaleString(),
      ...periodChange(totals.units, prevTotals.units),
      hint: 'Item lines on live tickets',
    },
    {
      label: 'Item Revenue',
      value: currency(totals.revenue),
      ...periodChange(totals.revenue, prevTotals.revenue),
      hint: 'Sum of the sold item lines',
    },
    {
      label: 'Contribution',
      value: totals.costedCount ? currency(totals.contribution) : '—',
      ...periodChange(totals.contribution, prevTotals.contribution),
      hint: `Revenue less plate cost · ${totals.costedCount}/${sold.length} items costed`,
    },
    {
      label: 'Items Sold',
      value: String(sold.length),
      delta: totals.uncostedRevenue ? `${currency(totals.uncostedRevenue)} uncosted` : 'all costed',
      positive: !totals.uncostedRevenue,
      hint: 'Distinct menu lines with ≥1 unit',
    },
    {
      label: 'Top Seller',
      value: sold.length ? itemLabel(sold[0]) : '—',
      delta: sold.length ? `${share(sold[0].revenue)}% of rev` : 'flat',
      positive: true,
      hint: sold.length ? `${formatMoney(sold[0].revenue)} in the window` : 'Nothing sold yet',
    },
    {
      label: 'Slowest Mover',
      value: worst ? itemLabel(worst) : '—',
      delta: worst ? `${share(worst.revenue)}% of rev` : 'flat',
      positive: false,
      hint: worst ? `${worst.units.toLocaleString()} unit${worst.units === 1 ? '' : 's'} sold` : 'Needs ≥2 items sold',
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 bg-gray-50 pb-5">
        <div className="grid w-full grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {kpis.map((c) => (
            <StatCard key={c.label} {...c} />
          ))}
        </div>
      </div>

      <ReportControls
        description="What actually sold, per business day, joined to the live catalog. Margin appears only where a recipe or cost card exists."
        period={range}
        onPeriodChange={setRange}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Top Selling Items" subtitle="Ranked by revenue in the window">
          {empty ? (
            <p className="py-10 text-center text-sm text-gray-400">{emptyNote}</p>
          ) : (
            <div className="h-[280px] w-full">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <BarChart data={topItems} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} horizontal={false} />
                  <XAxis type="number" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                  <YAxis type="category" dataKey="name" width={140} tick={AXIS_TICK} axisLine={false} tickLine={false} />
                  <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} valueMap={{ sales: currency }} nameMap={{ sales: 'Revenue' }} />} />
                  <Bar dataKey="sales" fill={CHART_INK} radius={[0, 4, 4, 0]} maxBarSize={26}>
                    {topItems.map((entry, i) => (
                      <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Panel>

        <Panel title="Sales by Category" subtitle="Revenue share across the categories the sold lines carry">
          {empty ? (
            <p className="py-10 text-center text-sm text-gray-400">{emptyNote}</p>
          ) : (
            <>
              <div className="h-[240px] w-full">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <PieChart>
                    <Pie data={categoryMix} dataKey="value" nameKey="name" outerRadius={92} paddingAngle={3} cornerRadius={4} stroke="#fff" strokeWidth={2}>
                      {categoryMix.map((entry, i) => (
                        <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                      ))}
                    </Pie>
                    <Tooltip content={(p) => <ChartTooltip {...p} valueMap={{ value: currency }} />} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              {/* Words + figures under the slices, so the mix never lives in colour alone. */}
              <div className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1">
                {categoryMix.map((c) => (
                  <span key={c.name} className="flex items-center gap-1.5 text-[11px] text-gray-600">
                    <span className="h-2 w-2 rounded-[3px] bg-neutral-700" aria-hidden />
                    {c.name} · {currency(c.value)} ({share(c.value)}%)
                  </span>
                ))}
              </div>
            </>
          )}
        </Panel>
      </div>

      <Panel
        title="Item Performance"
        subtitle="Units, revenue and contribution per sold line · plate cost priced at the next FIFO lot"
      >
        {empty ? (
          <p className="py-10 text-center text-sm text-gray-400">{emptyNote}</p>
        ) : (
          <>
            <div className="-mx-1 overflow-x-auto">
              <table className="w-full table-fixed border-collapse text-sm" style={{ minWidth: ITEM_COL_W + CAT_COL_W + NUM_COL_W + MONEY_COL_W * 4 }}>
                <colgroup>
                  <col style={{ width: ITEM_COL_W }} />
                  <col style={{ width: CAT_COL_W }} />
                  <col style={{ width: NUM_COL_W }} />
                  <col style={{ width: MONEY_COL_W }} />
                  <col style={{ width: MONEY_COL_W }} />
                  <col style={{ width: MONEY_COL_W }} />
                  <col style={{ width: MONEY_COL_W }} />
                </colgroup>
                <thead>
                  <tr className="border-b border-gray-200 bg-black text-[11px] font-bold uppercase tracking-wide text-gray-100">
                    <th className="px-3 py-2.5 text-left">Item</th>
                    <th className="px-3 py-2.5 text-left">Category</th>
                    <th className="px-3 py-2.5 text-right">Units</th>
                    <th className="px-3 py-2.5 text-right">Revenue</th>
                    <th className="px-3 py-2.5 text-right">Plate cost</th>
                    <th className="px-3 py-2.5 text-right">Contribution</th>
                    <th className="px-3 py-2.5 text-right">Margin</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {sold.map((r) => {
                    const costed = r.costSource !== 'none';
                    const profit = r.revenue - r.plateCost * r.units;
                    const margin = r.revenue ? Math.round((profit / r.revenue) * 1000) / 10 : 0;
                    return (
                      <tr key={r.key} className="hover:bg-gray-50">
                        <td className="px-3 py-2.5 font-semibold text-gray-900">{itemLabel(r)}</td>
                        <td className="px-3 py-2.5 text-gray-500">{r.category || 'Uncategorized'}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{r.units.toLocaleString()}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{formatMoney(r.revenue)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">
                          {costed ? formatMoney(r.plateCost) : <span className="text-gray-300">—</span>}
                          <span className="block text-[10px] font-normal text-gray-400">
                            {costed ? MENU_COST_NOTE[r.costSource] : 'no cost on file'}
                          </span>
                        </td>
                        <td className={cn('px-3 py-2.5 text-right tabular-nums', costed && profit < 0 ? 'text-red-600' : 'text-gray-900')}>
                          {costed ? formatMoney(profit) : <span className="text-gray-300">—</span>}
                        </td>
                        <td className="px-3 py-2.5 text-right font-bold tabular-nums text-gray-900">
                          {costed ? `${margin}%` : <span className="text-[11px] font-semibold text-gray-400">no cost</span>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-gray-900 text-[12px] font-bold text-gray-900">
                    <td className="px-3 py-3">
                      {sold.length} item{sold.length === 1 ? '' : 's'} sold
                    </td>
                    <td />
                    <td className="px-3 py-3 text-right tabular-nums">{totals.units.toLocaleString()}</td>
                    <td className="px-3 py-3 text-right tabular-nums">{formatMoney(totals.revenue)}</td>
                    <td className="px-3 py-3 text-right text-[11px] font-semibold text-gray-500">
                      {totals.costedCount ? `${totals.costedCount} costed` : 'none costed'}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {totals.costedCount ? formatMoney(totals.contribution) : '—'}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      {totals.costedRevenue ? `${Math.round((totals.contribution / totals.costedRevenue) * 1000) / 10}%` : '—'}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p className="mt-3 text-[11px] text-gray-500">
              &quot;No cost on file&quot; means the product has neither a recipe nor a cost card — its revenue is
              real, its margin is unknown, so those lines stay out of the contribution total instead of being
              estimated.
              {totals.uncostedRevenue > 0 &&
                ` ${currency(totals.uncostedRevenue)} of this window's revenue sits on uncosted lines.`}
            </p>
          </>
        )}
      </Panel>
    </div>
  );
}
