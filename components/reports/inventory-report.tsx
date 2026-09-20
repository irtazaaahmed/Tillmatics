'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, Boxes, PackageCheck, Trash2, TrendingDown, Warehouse } from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AXIS_LINE,
  AXIS_TICK,
  CHART_INK,
  CHART_MID,
  ChartTooltip,
  GRID_STROKE,
  TOOLTIP_CURSOR,
  renderLegend,
} from '@/components/reports/chart-ui';
import {
  currency,
  PERIOD_FACTOR,
  Panel,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';

type StockRow = {
  item: string;
  unit: string;
  onHand: number;
  reorder: number;
  consumed: number;
  wastage: number;
  value: number;
};

const BASE_STOCK: StockRow[] = [
  { item: 'Chicken (fresh)', unit: 'kg', onHand: 82, reorder: 60, consumed: 214, wastage: 6, value: 41000 },
  { item: 'Basmati Rice', unit: 'kg', onHand: 140, reorder: 80, consumed: 168, wastage: 3, value: 33600 },
  { item: 'Cooking Oil', unit: 'ltr', onHand: 34, reorder: 40, consumed: 96, wastage: 1, value: 28800 },
  { item: 'Beef (mince)', unit: 'kg', onHand: 46, reorder: 30, consumed: 88, wastage: 4, value: 44000 },
  { item: 'Flour (maida)', unit: 'kg', onHand: 210, reorder: 100, consumed: 132, wastage: 2, value: 15840 },
  { item: 'Tomatoes', unit: 'kg', onHand: 24, reorder: 35, consumed: 74, wastage: 9, value: 8880 },
  { item: 'Cheese Slices', unit: 'pkt', onHand: 18, reorder: 25, consumed: 62, wastage: 2, value: 18600 },
];

const BASE_MOVEMENT = [
  { day: 'Mon', received: 62000, consumed: 48000 },
  { day: 'Tue', received: 18000, consumed: 51000 },
  { day: 'Wed', received: 74000, consumed: 59000 },
  { day: 'Thu', received: 22000, consumed: 63000 },
  { day: 'Fri', received: 88000, consumed: 81000 },
  { day: 'Sat', received: 34000, consumed: 92000 },
  { day: 'Sun', received: 46000, consumed: 77000 },
];

export default function InventoryReport({ period = '7d' }: { period?: PeriodId }) {
  const factor = PERIOD_FACTOR[period];

  const stock = useMemo(
    () =>
      BASE_STOCK.map((s) => ({
        ...s,
        consumed: Math.round(s.consumed * factor),
        wastage: Math.round(s.wastage * factor),
        low: s.onHand < s.reorder,
      })),
    [factor],
  );

  const movement = useMemo(
    () =>
      BASE_MOVEMENT.map((m) => ({
        ...m,
        received: Math.round(m.received * factor),
        consumed: Math.round(m.consumed * factor),
      })),
    [factor],
  );

  const totals = useMemo(() => {
    const value = stock.reduce((s, i) => s + i.value, 0);
    const consumed = movement.reduce((s, m) => s + m.consumed, 0);
    const wastageVal = stock.reduce((s, i) => s + i.wastage * (i.value / Math.max(i.onHand, 1)), 0);
    const lowCount = stock.filter((s) => s.low).length;
    return { value, consumed, wastageVal: Math.round(wastageVal), lowCount };
  }, [stock, movement]);

  const kpis = [
    { label: 'Stock Value', value: currency(totals.value), delta: '+2.1%', positive: true, hint: 'Current inventory valuation', icon: Warehouse },
    { label: 'Consumed', value: currency(totals.consumed), delta: '+8.7%', positive: true, hint: 'Ingredient cost used', icon: Boxes },
    { label: 'Wastage', value: currency(totals.wastageVal), delta: '-4.2%', positive: true, hint: 'Value lost to wastage', icon: Trash2 },
    { label: 'Low Stock', value: String(totals.lowCount), delta: `${totals.lowCount}`, positive: totals.lowCount === 0, hint: 'Items below reorder level', icon: AlertTriangle },
    { label: 'SKUs Tracked', value: String(stock.length), delta: '0', positive: true, hint: 'Active inventory items', icon: PackageCheck },
    { label: 'Turnover', value: '4.6x', delta: '+0.3x', positive: true, hint: 'Inventory turnover ratio', icon: TrendingDown },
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

      <Panel title="Stock Movement" subtitle="Goods received vs consumption over the period">
        <div className="h-[300px] w-full">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
            <ComposedChart data={movement} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
              <XAxis dataKey="day" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
              <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
              <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} nameMap={{ received: 'Received', consumed: 'Consumed' }} valueMap={{ received: currency, consumed: currency }} />} />
              <Legend verticalAlign="bottom" height={28} iconType="circle" iconSize={8} formatter={renderLegend({ received: 'Received', consumed: 'Consumed' })} />
              <Bar dataKey="received" fill={CHART_INK} radius={[4, 4, 0, 0]} maxBarSize={30} />
              <Line type="monotone" dataKey="consumed" stroke={CHART_MID} strokeWidth={2} dot={{ r: 3, fill: CHART_MID, stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 5, fill: CHART_MID, stroke: '#fff', strokeWidth: 2 }} />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      <Panel title="Stock Levels" subtitle="On-hand quantities, consumption, wastage and valuation">
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full min-w-[700px] border-collapse text-sm [&_td]:text-center [&_th]:text-center">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                <th className="px-3 py-2.5">Item</th>
                <th className="px-3 py-2.5 text-right">On Hand</th>
                <th className="px-3 py-2.5 text-right">Reorder</th>
                <th className="px-3 py-2.5 text-right">Consumed</th>
                <th className="px-3 py-2.5 text-right">Wastage</th>
                <th className="px-3 py-2.5 text-right">Value</th>
                <th className="px-3 py-2.5 text-right">Status</th>
              </tr>
            </thead>
            <tbody>
              {stock.map((s) => (
                <tr key={s.item} className="border-b border-gray-100 hover:bg-gray-50">
                  <td className="px-3 py-2.5 font-semibold text-gray-900">{s.item}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{s.onHand} {s.unit}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">{s.reorder} {s.unit}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{s.consumed} {s.unit}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">{s.wastage} {s.unit}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{currency(s.value)}</td>
                  <td className="px-3 py-2.5 text-right">
                    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${s.low ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700'}`}>
                      {s.low ? 'Low' : 'OK'}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}
