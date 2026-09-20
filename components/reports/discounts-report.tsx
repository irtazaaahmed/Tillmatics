'use client';

import { useMemo } from 'react';
import { BadgePercent, Ban, Gift, Percent, ShieldAlert, Undo2 } from 'lucide-react';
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

type ReasonRow = {
  reason: string;
  type: 'Discount' | 'Refund' | 'Void' | 'Comp';
  count: number;
  amount: number;
  approvedBy: string;
};

const BASE_REASONS: ReasonRow[] = [
  { reason: 'Loyalty / Coupon', type: 'Discount', count: 342, amount: 68400, approvedBy: 'Auto' },
  { reason: 'Manager Override', type: 'Discount', count: 86, amount: 42800, approvedBy: 'S. Malik' },
  { reason: 'Wrong Order', type: 'Refund', count: 41, amount: 23600, approvedBy: 'S. Malik' },
  { reason: 'Customer Complaint', type: 'Comp', count: 28, amount: 14200, approvedBy: 'A. Raza' },
  { reason: 'Item Out of Stock', type: 'Void', count: 54, amount: 18900, approvedBy: 'B. Khan' },
  { reason: 'Duplicate Entry', type: 'Void', count: 33, amount: 9600, approvedBy: 'F. Noor' },
];

export default function DiscountsReport({ period = '7d' }: { period?: PeriodId }) {
  const factor = PERIOD_FACTOR[period];

  const reasons = useMemo(
    () =>
      BASE_REASONS.map((r) => ({
        ...r,
        count: Math.round(r.count * factor),
        amount: Math.round(r.amount * factor),
      })).sort((a, b) => b.amount - a.amount),
    [factor],
  );

  const totals = useMemo(() => {
    const byType = (t: ReasonRow['type']) => reasons.filter((r) => r.type === t).reduce((s, r) => s + r.amount, 0);
    const discounts = byType('Discount');
    const refunds = byType('Refund');
    const voids = byType('Void');
    const comps = byType('Comp');
    const total = discounts + refunds + voids + comps;
    const count = reasons.reduce((s, r) => s + r.count, 0);
    return { discounts, refunds, voids, comps, total, count };
  }, [reasons]);

  const byType = useMemo(
    () =>
      [
        { name: 'Discount', value: totals.discounts },
        { name: 'Refund', value: totals.refunds },
        { name: 'Void', value: totals.voids },
        { name: 'Comp', value: totals.comps },
      ].filter((d) => d.value > 0),
    [totals],
  );

  const topReasons = reasons.slice(0, 6).map((r) => ({ name: r.reason, amount: r.amount }));

  const kpis = [
    { label: 'Total Reductions', value: currency(totals.total), delta: '-2.1%', positive: true, hint: 'Discounts, refunds & voids', icon: Percent },
    { label: 'Discounts', value: currency(totals.discounts), delta: '+4.6%', positive: false, hint: 'Applied at the till', icon: BadgePercent },
    { label: 'Refunds', value: currency(totals.refunds), delta: '-3.2%', positive: true, hint: 'Returned to customers', icon: Undo2 },
    { label: 'Voids', value: currency(totals.voids), delta: '-1.4%', positive: true, hint: 'Cancelled transactions', icon: Ban },
    { label: 'Comps', value: currency(totals.comps), delta: '+0.8%', positive: false, hint: 'Complimentary items', icon: Gift },
    { label: 'Overrides', value: String(reasons.find((r) => r.reason === 'Manager Override')?.count ?? 0), delta: 'Review', positive: false, hint: 'Manager approvals', icon: ShieldAlert },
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
        <Panel title="Reductions by Type" subtitle="Share of value by reduction type" bare>
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <PieChart>
                <Pie data={byType} dataKey="value" nameKey="name" innerRadius={52} outerRadius={90} paddingAngle={3} cornerRadius={4} stroke="#fff" strokeWidth={2}>
                  {byType.map((entry, i) => (
                    <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                  ))}
                </Pie>
                <Tooltip content={(p) => <ChartTooltip {...p} valueMap={{ value: currency }} />} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel title="Top Reasons" subtitle="Reductions ranked by value" bare>
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <BarChart data={topReasons} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} horizontal={false} />
                <XAxis type="number" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                <YAxis type="category" dataKey="name" width={130} tick={AXIS_TICK} axisLine={false} tickLine={false} />
                <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} nameMap={{ amount: 'Amount' }} valueMap={{ amount: currency }} />} />
                <Bar dataKey="amount" fill={CHART_INK} radius={[0, 4, 4, 0]} maxBarSize={24}>
                  {topReasons.map((entry, i) => (
                    <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <Panel title="Reductions Breakdown" subtitle="Reason, type, count, value and approver">
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-sm [&_td]:text-center [&_th]:text-center">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                <th className="px-3 py-2.5">Reason</th>
                <th className="px-3 py-2.5">Type</th>
                <th className="px-3 py-2.5 text-right">Count</th>
                <th className="px-3 py-2.5 text-right">Amount</th>
                <th className="px-3 py-2.5">Approved By</th>
              </tr>
            </thead>
            <tbody>
              {reasons.map((r) => (
                <tr key={r.reason} className="border-b border-gray-100 hover:bg-gray-50">
                  <td className="px-3 py-2.5 font-semibold text-gray-900">{r.reason}</td>
                  <td className="px-3 py-2.5">
                    <span className="text-gray-600">{r.type}</span>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{r.count.toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-900">{currency(r.amount)}</td>
                  <td className="px-3 py-2.5 text-gray-500">{r.approvedBy}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-900 font-bold text-gray-900">
                <td className="px-3 py-3 text-center">Total</td>
                <td className="px-3 py-3" />

                <td className="px-3 py-3 text-right tabular-nums">{totals.count.toLocaleString()}</td>
                <td className="px-3 py-3 text-right tabular-nums">{currency(totals.total)}</td>
                <td className="px-3 py-3" />
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>
    </div>
  );
}
