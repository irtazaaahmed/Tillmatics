'use client';

import { useMemo } from 'react';
import { Boxes, Layers, ShoppingBag, TrendingDown, TrendingUp, Utensils } from 'lucide-react';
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
  PERIOD_FACTOR,
  Panel,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';

type ItemRow = {
  name: string;
  category: string;
  qty: number;
  sales: number;
  cost: number;
};

const BASE_ITEMS: ItemRow[] = [
  { name: 'Chicken Biryani', category: 'Rice', qty: 1240, sales: 372000, cost: 148800 },
  { name: 'Zinger Burger', category: 'Fast Food', qty: 980, sales: 245000, cost: 112700 },
  { name: 'Chicken Karahi', category: 'Main Course', qty: 610, sales: 305000, cost: 137250 },
  { name: 'Beef Seekh Kebab', category: 'BBQ', qty: 540, sales: 162000, cost: 72900 },
  { name: 'Loaded Fries', category: 'Fast Food', qty: 720, sales: 108000, cost: 43200 },
  { name: 'Mango Lassi', category: 'Beverages', qty: 860, sales: 77400, cost: 23220 },
  { name: 'Chicken Tikka', category: 'BBQ', qty: 430, sales: 129000, cost: 58050 },
  { name: 'Garlic Naan', category: 'Bread', qty: 1520, sales: 60800, cost: 15200 },
];

export default function ItemsReport({ period = '7d' }: { period?: PeriodId }) {
  const factor = PERIOD_FACTOR[period];

  const items = useMemo(
    () =>
      BASE_ITEMS.map((it) => {
        const qty = Math.round(it.qty * factor);
        const sales = Math.round(it.sales * factor);
        const cost = Math.round(it.cost * factor);
        const margin = sales > 0 ? Math.round(((sales - cost) / sales) * 100) : 0;
        return { ...it, qty, sales, cost, profit: sales - cost, margin };
      }).sort((a, b) => b.sales - a.sales),
    [factor],
  );

  const totals = useMemo(() => {
    const qty = items.reduce((s, i) => s + i.qty, 0);
    const sales = items.reduce((s, i) => s + i.sales, 0);
    const profit = items.reduce((s, i) => s + i.profit, 0);
    const margin = sales > 0 ? Math.round((profit / sales) * 100) : 0;
    return { qty, sales, profit, margin };
  }, [items]);

  const categoryMix = useMemo(() => {
    const map = new Map<string, number>();
    for (const it of items) map.set(it.category, (map.get(it.category) ?? 0) + it.sales);
    return Array.from(map, ([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  }, [items]);

  const topItems = items.slice(0, 6).map((i) => ({ name: i.name, sales: i.sales }));
  const worst = items[items.length - 1];

  const kpis = [
    { label: 'Items Sold', value: totals.qty.toLocaleString(), delta: '+7.5%', positive: true, hint: 'Total units sold', icon: ShoppingBag },
    { label: 'Item Revenue', value: currency(totals.sales), delta: '+10.2%', positive: true, hint: 'Sales from all items', icon: TrendingUp },
    { label: 'Avg Margin', value: `${totals.margin}%`, delta: '+1.8%', positive: true, hint: 'Gross margin across items', icon: Layers },
    { label: 'Categories', value: String(categoryMix.length), delta: '0', positive: true, hint: 'Active menu categories', icon: Boxes },
    { label: 'Top Seller', value: items[0]?.name ?? '—', delta: '+14%', positive: true, hint: `${currency(items[0]?.sales ?? 0)} in sales`, icon: Utensils },
    { label: 'Slowest Item', value: worst?.name ?? '—', delta: '-3.1%', positive: false, hint: `${worst?.qty.toLocaleString()} units sold`, icon: TrendingDown },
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Top Selling Items" subtitle="Ranked by net sales">
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <BarChart data={topItems} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} horizontal={false} />
                <XAxis type="number" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                <YAxis type="category" dataKey="name" width={120} tick={AXIS_TICK} axisLine={false} tickLine={false} />
                <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} valueMap={{ sales: currency }} nameMap={{ sales: 'Sales' }} />} />
                <Bar dataKey="sales" fill={CHART_INK} radius={[0, 4, 4, 0]} maxBarSize={26}>
                  {topItems.map((entry, i) => (
                    <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel title="Sales by Category" subtitle="Share of item revenue">
          <div className="h-[280px] w-full">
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
        </Panel>
      </div>

      <Panel title="Item Profitability" subtitle="Quantity, sales, cost and margin by item">
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-sm [&_td]:text-center [&_th]:text-center">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                <th className="px-3 py-2.5">Item</th>
                <th className="px-3 py-2.5">Category</th>
                <th className="px-3 py-2.5 text-right">Qty</th>
                <th className="px-3 py-2.5 text-right">Sales</th>
                <th className="px-3 py-2.5 text-right">Cost</th>
                <th className="px-3 py-2.5 text-right">Profit</th>
                <th className="px-3 py-2.5 text-right">Margin</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.name} className="border-b border-gray-100 hover:bg-gray-50">
                  <td className="px-3 py-2.5 font-semibold text-gray-900">{it.name}</td>
                  <td className="px-3 py-2.5 text-gray-500">{it.category}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{it.qty.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{currency(it.sales)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">{currency(it.cost)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-900">{currency(it.profit)}</td>
                  <td className="px-3 py-2.5 text-right font-bold tabular-nums text-gray-900">{it.margin}%</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-900 font-bold text-gray-900">
                <td className="px-3 py-3 text-center">Total</td>
                <td className="px-3 py-3" />

                <td className="px-3 py-3 text-right tabular-nums">{totals.qty.toLocaleString()}</td>
                <td className="px-3 py-3 text-right tabular-nums">{currency(totals.sales)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{currency(totals.sales - totals.profit)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{currency(totals.profit)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{totals.margin}%</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>
    </div>
  );
}
