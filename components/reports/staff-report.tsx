'use client';

import { useMemo } from 'react';
import { Award, Clock, Receipt, ShoppingBag, TrendingUp, Users } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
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

type StaffRow = {
  name: string;
  role: string;
  orders: number;
  sales: number;
  hours: number;
};

const BASE_STAFF: StaffRow[] = [
  { name: 'Ahmed Raza', role: 'Cashier', orders: 412, sales: 486000, hours: 48 },
  { name: 'Fatima Noor', role: 'Cashier', orders: 388, sales: 452000, hours: 46 },
  { name: 'Bilal Khan', role: 'Cashier', orders: 296, sales: 341000, hours: 42 },
  { name: 'Sana Malik', role: 'Supervisor', orders: 214, sales: 298000, hours: 50 },
  { name: 'Usman Tariq', role: 'Cashier', orders: 258, sales: 276000, hours: 40 },
  { name: 'Hina Sheikh', role: 'Cashier', orders: 176, sales: 198000, hours: 36 },
];

export default function StaffReport({ period = '7d' }: { period?: PeriodId }) {
  const factor = PERIOD_FACTOR[period];

  const staff = useMemo(
    () =>
      BASE_STAFF.map((s) => {
        const orders = Math.round(s.orders * factor);
        const sales = Math.round(s.sales * factor);
        const hours = Math.round(s.hours * factor);
        return { ...s, orders, sales, hours, perHour: hours > 0 ? Math.round(sales / hours) : 0 };
      }).sort((a, b) => b.sales - a.sales),
    [factor],
  );

  const totals = useMemo(() => {
    const orders = staff.reduce((s, r) => s + r.orders, 0);
    const sales = staff.reduce((s, r) => s + r.sales, 0);
    const hours = staff.reduce((s, r) => s + r.hours, 0);
    const perHour = hours > 0 ? Math.round(sales / hours) : 0;
    return { orders, sales, hours, perHour };
  }, [staff]);

  const chartData = staff.map((s) => ({ name: s.name.split(' ')[0], sales: s.sales }));

  const kpis = [
    { label: 'Team Sales', value: currency(totals.sales), delta: '+8.9%', positive: true, hint: 'Sales across all staff', icon: TrendingUp },
    { label: 'Orders Handled', value: totals.orders.toLocaleString(), delta: '+6.4%', positive: true, hint: 'Total orders processed', icon: ShoppingBag },
    { label: 'Sales / Hour', value: currency(totals.perHour), delta: '+2.7%', positive: true, hint: 'Productivity rate', icon: Clock },
    { label: 'Active Staff', value: String(staff.length), delta: '0', positive: true, hint: 'Cashiers on shift', icon: Users },
    { label: 'Top Performer', value: staff[0]?.name.split(' ')[0] ?? '—', delta: '+12%', positive: true, hint: `${currency(staff[0]?.sales ?? 0)} in sales`, icon: Award },
    { label: 'Hours Logged', value: `${totals.hours}h`, delta: '+3.0%', positive: true, hint: 'Total staff hours', icon: Receipt },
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

      <Panel title="Sales by Cashier" subtitle="Net sales generated per staff member" bare>
        <div className="h-[300px] w-full">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
            <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
              <XAxis dataKey="name" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
              <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
              <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} nameMap={{ sales: 'Sales' }} valueMap={{ sales: currency }} />} />
              <Bar dataKey="sales" fill={CHART_INK} radius={[4, 4, 0, 0]} maxBarSize={44}>
                {chartData.map((entry, i) => (
                  <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      <Panel title="Staff Performance" subtitle="Orders, sales, hours and productivity by staff member">
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-sm [&_td]:text-center [&_th]:text-center">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                <th className="px-3 py-2.5">Staff</th>
                <th className="px-3 py-2.5">Role</th>
                <th className="px-3 py-2.5 text-right">Orders</th>
                <th className="px-3 py-2.5 text-right">Sales</th>
                <th className="px-3 py-2.5 text-right">Hours</th>
                <th className="px-3 py-2.5 text-right">Sales / Hr</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((s) => (
                <tr key={s.name} className="border-b border-gray-100 hover:bg-gray-50">
                  <td className="px-3 py-2.5 font-semibold text-gray-900">{s.name}</td>
                  <td className="px-3 py-2.5 text-gray-500">{s.role}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{s.orders.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{currency(s.sales)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">{s.hours}h</td>
                  <td className="px-3 py-2.5 text-right font-bold tabular-nums text-gray-900">{currency(s.perHour)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-900 font-bold text-gray-900">
                <td className="px-3 py-3" colSpan={2}>Total</td>
                <td className="px-3 py-3 text-right tabular-nums">{totals.orders.toLocaleString()}</td>
                <td className="px-3 py-3 text-right tabular-nums">{currency(totals.sales)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{totals.hours}h</td>
                <td className="px-3 py-3 text-right tabular-nums">{currency(totals.perHour)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>
    </div>
  );
}
