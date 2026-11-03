'use client';

import { useMemo } from 'react';
import { getCurrency } from '@/lib/pos-store';
import {
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  Receipt,
  ShoppingBag,
  Undo2,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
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
  CHART_MID,
  CHART_SERIES,
  ChartTooltip,
  GRID_STROKE,
  TOOLTIP_CURSOR,
  TOOLTIP_LINE_CURSOR,
  renderLegend,
} from '@/components/reports/chart-ui';

/* ------------------------------- Helpers ------------------------------- */

// Maps the 7 base weekday rows (Mon..Sun) to actual dates of the most recent
// completed week, formatted like "3-AUG-26".
const WEEKDAY_ORDER = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const weekDates = (() => {
  const today = new Date();
  // JS getDay(): 0=Sun..6=Sat. Convert to Monday-based index (0=Mon..6=Sun).
  const mondayIndex = (today.getDay() + 6) % 7;
  const monday = new Date(today);
  monday.setDate(today.getDate() - mondayIndex);
  const map: Record<string, string> = {};
  WEEKDAY_ORDER.forEach((name, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    const day = d.getDate();
    const month = d.toLocaleString('en-US', { month: 'short' }).toUpperCase();
    const year = String(d.getFullYear()).slice(-2);
    map[name] = `${day}-${month}-${year}`;
  });
  return map;
})();

const currency = (n: number) => {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  const compact = (v: number, suffix: string) =>
    `${getCurrency().symbol} ${sign}${v.toFixed(1).replace(/\.0$/, '')}${suffix}`;
  if (abs >= 1e9) return compact(abs / 1e9, 'B');
  if (abs >= 1e6) return compact(abs / 1e6, 'M');
  if (abs >= 1e3) return compact(abs / 1e3, 'K');
  return `${getCurrency().symbol} ${sign}${abs.toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
};

// Date-filter definitions are generated dynamically in report-ui and re-exported
// here so the existing admin filter and every report share one source of truth.
import { PERIODS, PERIOD_FACTOR, generateDateFilters, CHECKPOINTS } from '@/components/reports/report-ui';
import type { PeriodId, PeriodOption, PeriodType } from '@/components/reports/report-ui';
export { PERIODS, PERIOD_FACTOR, generateDateFilters, CHECKPOINTS };
export type { PeriodId, PeriodOption, PeriodType };

/* --------------------------------- Data -------------------------------- */

type DayRow = {
  day: string;
  gross: number;
  refunds: number;
  discount: number;
  tax: number;
  orders: number;
};

// Base 7-day sales dataset. Other periods are scaled from this.
const BASE_DAYS: DayRow[] = [
  { day: 'Mon', gross: 184300, refunds: 4200, discount: 8600, tax: 27600, orders: 312 },
  { day: 'Tue', gross: 172800, refunds: 2100, discount: 7400, tax: 25900, orders: 288 },
  { day: 'Wed', gross: 205600, refunds: 5600, discount: 9800, tax: 30800, orders: 341 },
  { day: 'Thu', gross: 221400, refunds: 3300, discount: 11200, tax: 33200, orders: 366 },
  { day: 'Fri', gross: 298700, refunds: 6100, discount: 15400, tax: 44800, orders: 472 },
  { day: 'Sat', gross: 342100, refunds: 7800, discount: 18900, tax: 51300, orders: 528 },
  { day: 'Sun', gross: 276500, refunds: 4900, discount: 13600, tax: 41400, orders: 431 },
];

const orderTypeMix = [
  { name: 'Dine-in', value: 46 },
  { name: 'Takeaway', value: 27 },
  { name: 'Delivery', value: 19 },
  { name: 'Online', value: 8 },
];

const paymentMix = [
  { name: 'Cash', value: 41 },
  { name: 'Card', value: 33 },
  { name: 'Wallet', value: 18 },
  { name: 'Credit', value: 8 },
];

/* ------------------------------ Component ------------------------------ */

export default function SalesReport({ period = '7d' }: { period?: PeriodId }) {
  const factor = PERIOD_FACTOR[period];

  const days = useMemo(
    () =>
      BASE_DAYS.map((d) => ({
        ...d,
        gross: Math.round(d.gross * factor),
        refunds: Math.round(d.refunds * factor),
        discount: Math.round(d.discount * factor),
        tax: Math.round(d.tax * factor),
        orders: Math.round(d.orders * factor),
        net: Math.round((d.gross - d.refunds - d.discount) * factor),
      })),
    [factor],
  );

  const totals = useMemo(() => {
    const gross = days.reduce((s, d) => s + d.gross, 0);
    const refunds = days.reduce((s, d) => s + d.refunds, 0);
    const discount = days.reduce((s, d) => s + d.discount, 0);
    const tax = days.reduce((s, d) => s + d.tax, 0);
    const orders = days.reduce((s, d) => s + d.orders, 0);
    const net = gross - refunds - discount;
    const aov = orders > 0 ? net / orders : 0;
    return { gross, refunds, discount, tax, orders, net, aov };
  }, [days]);

  const kpiCards = [
    {
      label: 'Gross Sales',
      value: currency(totals.gross),
      delta: '+12.4%',
      positive: true,
      hint: 'Total sales before deductions',
      icon: Banknote,
    },
    {
      label: 'Net Sales',
      value: currency(totals.net),
      delta: '+9.8%',
      positive: true,
      hint: 'After refunds and discounts',
      icon: Wallet,
    },
    {
      label: 'Orders',
      value: totals.orders.toLocaleString(),
      delta: '+6.1%',
      positive: true,
      hint: 'Completed orders this period',
      icon: ShoppingBag,
    },
    {
      label: 'Avg Order Value',
      value: `${getCurrency().symbol} ${totals.aov.toFixed(0)}`,
      delta: '+3.2%',
      positive: true,
      hint: 'Net sales per order',
      icon: Receipt,
    },
    {
      label: 'Refunds',
      value: currency(totals.refunds),
      delta: '-1.4%',
      positive: true,
      hint: 'Refunded this period',
      icon: Undo2,
    },
    {
      label: 'Tax Collected',
      value: currency(totals.tax),
      delta: '+11.0%',
      positive: true,
      hint: 'Sales tax due for filing',
      icon: Receipt,
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 bg-gray-50 pb-5">
      {/* KPI cards */}
      <div className="grid w-full grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {kpiCards.map((card) => (
          <StatCard key={card.label} {...card} />
        ))}
      </div>
      </div>

      {/* Revenue trend */}
      <Panel title="Sales Trend" subtitle="Net sales and order volume over the period" bare>
        <div className="h-[300px] w-full">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
            <ComposedChart data={days} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
              <XAxis dataKey="day" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
              <YAxis
                yAxisId="left"
                tick={AXIS_TICK}
                axisLine={false}
                tickLine={false}
                width={52}
                tickFormatter={(v) => `${Math.round(v / 1000)}k`}
              />
              <YAxis
                yAxisId="right"
                orientation="right"
                tick={AXIS_TICK}
                axisLine={false}
                tickLine={false}
                width={36}
              />
              <Tooltip
                cursor={TOOLTIP_CURSOR}
                content={(p) => (
                  <ChartTooltip
                    {...p}
                    nameMap={{ net: 'Net Sales', orders: 'Orders' }}
                    valueMap={{ net: currency }}
                  />
                )}
              />
              <Legend
                verticalAlign="bottom"
                height={28}
                iconType="circle"
                iconSize={8}
                formatter={renderLegend({ net: 'Net Sales', orders: 'Orders' })}
              />
              <Bar yAxisId="left" dataKey="net" fill={CHART_INK} radius={[4, 4, 0, 0]} maxBarSize={40} />
              <Line
                yAxisId="right"
                type="monotone"
                dataKey="orders"
                stroke={CHART_MID}
                strokeWidth={2}
                dot={{ r: 3, fill: CHART_MID, stroke: '#fff', strokeWidth: 2 }}
                activeDot={{ r: 5, fill: CHART_MID, stroke: '#fff', strokeWidth: 2 }}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      {/* Breakdown charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Sales by Order Type" subtitle="Share of net sales by channel" bare>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <PieChart>
                <Pie
                  data={orderTypeMix}
                  dataKey="value"
                  nameKey="name"
                  outerRadius={92}
                  paddingAngle={3}
                  cornerRadius={4}
                  stroke="#fff"
                  strokeWidth={2}
                >
                  {orderTypeMix.map((entry, i) => (
                    <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                  ))}
                </Pie>
                <Tooltip content={(p) => <ChartTooltip {...p} valueMap={{ value: (v) => `${v}%` }} />} />
                <Legend
                  verticalAlign="bottom"
                  height={28}
                  iconType="circle"
                  iconSize={8}
                  formatter={renderLegend()}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel title="Sales by Payment Method" subtitle="Share of collected payments" bare>
          <div className="h-[260px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <ComposedChart
                data={paymentMix}
                layout="vertical"
                margin={{ top: 8, right: 16, left: 8, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} horizontal={false} />
                <XAxis
                  type="number"
                  tick={AXIS_TICK}
                  axisLine={AXIS_LINE}
                  tickLine={false}
                  tickFormatter={(v) => `${v}%`}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={70}
                  tick={AXIS_TICK}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={TOOLTIP_CURSOR}
                  content={(p) => <ChartTooltip {...p} valueMap={{ value: (v) => `${v}%` }} />}
                />
                <Bar dataKey="value" fill={CHART_INK} radius={[0, 4, 4, 0]} maxBarSize={26}>
                  {paymentMix.map((entry, i) => (
                    <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                  ))}
                </Bar>
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      {/* Detailed table */}
      <Panel title="Daily Sales Breakdown" subtitle="Gross, deductions, tax and net by day">
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-center text-xs font-bold uppercase tracking-wide text-gray-100">
                <th className="px-3 py-2.5 text-center align-middle">Date</th>
                <th className="px-3 py-2.5 text-center align-middle">Orders</th>
                <th className="px-3 py-2.5 text-center align-middle">Gross</th>
                <th className="px-3 py-2.5 text-center align-middle">Refunds</th>
                <th className="px-3 py-2.5 text-center align-middle">Discounts</th>
                <th className="px-3 py-2.5 text-center align-middle">Tax</th>
                <th className="px-3 py-2.5 text-center align-middle">Net</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day} className="border-b border-gray-100 hover:bg-gray-50">
                  <td className="px-3 py-2.5 text-center align-middle font-semibold text-gray-900">
                    {weekDates[d.day] ?? d.day}
                  </td>
                  <td className="px-3 py-2.5 text-center align-middle tabular-nums text-gray-700">
                    {d.orders.toLocaleString()}
                  </td>
                  <td className="px-3 py-2.5 text-center align-middle tabular-nums text-gray-700">
                    {currency(d.gross)}
                  </td>
                  <td className="px-3 py-2.5 text-center align-middle tabular-nums text-gray-500">
                    -{currency(d.refunds)}
                  </td>
                  <td className="px-3 py-2.5 text-center align-middle tabular-nums text-gray-500">
                    -{currency(d.discount)}
                  </td>
                  <td className="px-3 py-2.5 text-center align-middle tabular-nums text-gray-700">
                    {currency(d.tax)}
                  </td>
                  <td className="px-3 py-2.5 text-center align-middle font-bold tabular-nums text-gray-900">
                    {currency(d.net)}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-900 font-bold text-gray-900">
                <td className="px-3 py-3 text-center align-middle">Total</td>
                <td className="px-3 py-3 text-center align-middle tabular-nums">{totals.orders.toLocaleString()}</td>
                <td className="px-3 py-3 text-center align-middle tabular-nums">{currency(totals.gross)}</td>
                <td className="px-3 py-3 text-center align-middle tabular-nums">-{currency(totals.refunds)}</td>
                <td className="px-3 py-3 text-center align-middle tabular-nums">-{currency(totals.discount)}</td>
                <td className="px-3 py-3 text-center align-middle tabular-nums">{currency(totals.tax)}</td>
                <td className="px-3 py-3 text-center align-middle tabular-nums">{currency(totals.net)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>
    </div>
  );
}

/* ----------------------------- Small pieces ---------------------------- */

function StatCard({
  label,
  value,
  delta,
  positive,
  hint,
}: {
  label: string;
  value: string;
  delta: string;
  positive: boolean;
  hint: string;
  icon?: React.ComponentType<{ className?: string }>;
}) {
  return (
    <div className="flex flex-col rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-gray-900">{label}</p>
        <span
          className={`flex items-center gap-0.5 text-xs font-semibold ${
            positive ? 'text-emerald-600' : 'text-red-600'
          }`}
        >
          {positive ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
          {delta}
        </span>
      </div>
      <p className="mt-3 text-xl font-bold text-gray-900">{value}</p>
      <p className="mt-2 text-xs text-gray-500">{hint}</p>
    </div>
  );
}

function Panel({
  title,
  subtitle,
  children,
  className = '',
  bare = false,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  className?: string;
  bare?: boolean;
}) {
  return (
    <div
      className={`flex flex-col rounded-xl bg-white p-5 shadow-sm ${
        bare ? '' : 'border border-gray-200'
      } ${className}`}
    >
      <div className="mb-4 flex items-start justify-between gap-2">
        <div>
          <h3 className={`text-sm font-bold ${bare ? 'text-black' : 'text-gray-900'}`}>{title}</h3>
          {subtitle && <p className="text-xs text-gray-500">{subtitle}</p>}
        </div>
      </div>
      {children}
    </div>
  );
}
