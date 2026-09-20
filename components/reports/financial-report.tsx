'use client';

import { useMemo } from 'react';
import { Banknote, Coins, PiggyBank, Receipt, TrendingUp, Wallet } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AXIS_LINE,
  AXIS_TICK,
  CHART_INK,
  CHART_LIGHT,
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

const BASE_MONTHS = [
  { period: 'Wk 1', revenue: 1180000, cogs: 472000, expenses: 318000 },
  { period: 'Wk 2', revenue: 1042000, cogs: 416800, expenses: 296000 },
  { period: 'Wk 3', revenue: 1315000, cogs: 526000, expenses: 341000 },
  { period: 'Wk 4', revenue: 1428000, cogs: 571200, expenses: 358000 },
];

type ExpenseRow = { label: string; amount: number };
const BASE_EXPENSES: ExpenseRow[] = [
  { label: 'Cost of Goods Sold', amount: 1986000 },
  { label: 'Salaries & Wages', amount: 642000 },
  { label: 'Rent', amount: 280000 },
  { label: 'Utilities', amount: 164000 },
  { label: 'Marketing', amount: 96000 },
  { label: 'Maintenance & Other', amount: 131000 },
];

export default function FinancialReport({ period = '7d' }: { period?: PeriodId }) {
  const factor = PERIOD_FACTOR[period];

  const trend = useMemo(
    () =>
      BASE_MONTHS.map((m) => {
        const revenue = Math.round(m.revenue * factor);
        const cogs = Math.round(m.cogs * factor);
        const expenses = Math.round(m.expenses * factor);
        return { ...m, revenue, cogs, expenses, profit: revenue - cogs - expenses };
      }),
    [factor],
  );

  const expenses = useMemo(
    () => BASE_EXPENSES.map((e) => ({ ...e, amount: Math.round(e.amount * factor) })),
    [factor],
  );

  const totals = useMemo(() => {
    const revenue = trend.reduce((s, m) => s + m.revenue, 0);
    const cogs = trend.reduce((s, m) => s + m.cogs, 0);
    const opex = trend.reduce((s, m) => s + m.expenses, 0);
    const grossProfit = revenue - cogs;
    const netProfit = grossProfit - opex;
    const netMargin = revenue > 0 ? Math.round((netProfit / revenue) * 100) : 0;
    return { revenue, cogs, opex, grossProfit, netProfit, netMargin };
  }, [trend]);

  const kpis = [
    { label: 'Revenue', value: currency(totals.revenue), delta: '+11.3%', positive: true, hint: 'Total revenue', icon: TrendingUp },
    { label: 'Gross Profit', value: currency(totals.grossProfit), delta: '+9.4%', positive: true, hint: 'Revenue minus COGS', icon: Coins },
    { label: 'Net Profit', value: currency(totals.netProfit), delta: '+7.1%', positive: true, hint: 'After all expenses', icon: PiggyBank },
    { label: 'Net Margin', value: `${totals.netMargin}%`, delta: '+1.2%', positive: true, hint: 'Net profit / revenue', icon: Wallet },
    { label: 'COGS', value: currency(totals.cogs), delta: '+4.0%', positive: false, hint: 'Cost of goods sold', icon: Banknote },
    { label: 'Operating Exp.', value: currency(totals.opex), delta: '+2.6%', positive: false, hint: 'Non-COGS expenses', icon: Receipt },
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

      <Panel title="Revenue vs Cost & Expenses" subtitle="Profit contribution across the period">
        <div className="h-[300px] w-full">
          <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
            <BarChart data={trend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
              <XAxis dataKey="period" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
              <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
              <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} nameMap={{ revenue: 'Revenue', cogs: 'COGS', expenses: 'Expenses' }} valueMap={{ revenue: currency, cogs: currency, expenses: currency }} />} />
              <Legend verticalAlign="bottom" height={28} iconType="circle" iconSize={8} formatter={renderLegend({ revenue: 'Revenue', cogs: 'COGS', expenses: 'Expenses' })} />
              <Bar dataKey="revenue" fill={CHART_INK} radius={[4, 4, 0, 0]} maxBarSize={26} />
              <Bar dataKey="cogs" fill={CHART_MID} radius={[4, 4, 0, 0]} maxBarSize={26} />
              <Bar dataKey="expenses" fill={CHART_LIGHT} radius={[4, 4, 0, 0]} maxBarSize={26} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="Profit & Loss" subtitle="Summary for the selected period">
          <div className="flex flex-col divide-y divide-gray-100 text-sm">
            <PLRow label="Revenue" value={currency(totals.revenue)} />
            <PLRow label="Cost of Goods Sold" value={`-${currency(totals.cogs)}`} muted />
            <PLRow label="Gross Profit" value={currency(totals.grossProfit)} bold />
            <PLRow label="Operating Expenses" value={`-${currency(totals.opex)}`} muted />
            <PLRow label="Net Profit" value={currency(totals.netProfit)} bold accent />
          </div>
        </Panel>

        <Panel title="Expense Breakdown" subtitle="Where the money goes">
          <div className="-mx-1 overflow-x-auto">
            <table className="w-full border-collapse text-sm [&_td]:text-center [&_th]:text-center">
              <thead>
                <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                  <th className="px-3 py-2.5">Category</th>
                  <th className="px-3 py-2.5 text-right">Amount</th>
                  <th className="px-3 py-2.5 text-right">Share</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  const total = expenses.reduce((s, e) => s + e.amount, 0);
                  return expenses.map((e) => (
                    <tr key={e.label} className="border-b border-gray-100 hover:bg-gray-50">
                      <td className="px-3 py-2.5 font-semibold text-gray-900">{e.label}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{currency(e.amount)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">{Math.round((e.amount / total) * 100)}%</td>
                    </tr>
                  ));
                })()}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function PLRow({
  label,
  value,
  bold,
  muted,
  accent,
}: {
  label: string;
  value: string;
  bold?: boolean;
  muted?: boolean;
  accent?: boolean;
}) {
  return (
    <div className={`flex items-center justify-between py-3 ${accent ? 'bg-gray-50 -mx-5 px-5' : ''}`}>
      <span className={`${bold ? 'font-bold text-gray-900' : 'text-gray-600'}`}>{label}</span>
      <span className={`tabular-nums ${bold ? 'font-bold text-gray-900' : muted ? 'text-gray-500' : 'text-gray-700'}`}>
        {value}
      </span>
    </div>
  );
}
