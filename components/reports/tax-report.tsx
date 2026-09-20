'use client';

import { useMemo } from 'react';
import { FileText, Landmark, Percent, Receipt, ShieldCheck, TrendingUp } from 'lucide-react';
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

type RateRow = { rate: string; category: string; taxable: number; tax: number };

const BASE_RATES: RateRow[] = [
  { rate: '16% GST', category: 'Dine-in', taxable: 946000, tax: 151360 },
  { rate: '16% GST', category: 'Takeaway', taxable: 512000, tax: 81920 },
  { rate: '5% GST (Card)', category: 'Card Payments', taxable: 604000, tax: 30200 },
  { rate: '16% GST', category: 'Delivery', taxable: 388000, tax: 62080 },
  { rate: '0% Exempt', category: 'Bakery Items', taxable: 142000, tax: 0 },
];

const BASE_DAILY = [
  { day: 'Mon', tax: 27600 },
  { day: 'Tue', tax: 25900 },
  { day: 'Wed', tax: 30800 },
  { day: 'Thu', tax: 33200 },
  { day: 'Fri', tax: 44800 },
  { day: 'Sat', tax: 51300 },
  { day: 'Sun', tax: 41400 },
];

export default function TaxReport({ period = '7d' }: { period?: PeriodId }) {
  const factor = PERIOD_FACTOR[period];

  const rates = useMemo(
    () =>
      BASE_RATES.map((r) => ({
        ...r,
        taxable: Math.round(r.taxable * factor),
        tax: Math.round(r.tax * factor),
      })),
    [factor],
  );

  const daily = useMemo(
    () => BASE_DAILY.map((d) => ({ ...d, tax: Math.round(d.tax * factor) })),
    [factor],
  );

  const totals = useMemo(() => {
    const taxable = rates.reduce((s, r) => s + r.taxable, 0);
    const tax = rates.reduce((s, r) => s + r.tax, 0);
    const exempt = rates.filter((r) => r.tax === 0).reduce((s, r) => s + r.taxable, 0);
    const effective = taxable > 0 ? ((tax / taxable) * 100).toFixed(1) : '0';
    return { taxable, tax, exempt, effective };
  }, [rates]);

  const byRate = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of rates) map.set(r.rate, (map.get(r.rate) ?? 0) + r.tax);
    return Array.from(map, ([name, value]) => ({ name, value }));
  }, [rates]);

  const kpis = [
    { label: 'Tax Collected', value: currency(totals.tax), delta: '+11.0%', positive: true, hint: 'Total tax due for filing', icon: Landmark },
    { label: 'Taxable Sales', value: currency(totals.taxable), delta: '+9.6%', positive: true, hint: 'Sales subject to tax', icon: TrendingUp },
    { label: 'Effective Rate', value: `${totals.effective}%`, delta: '+0.2%', positive: true, hint: 'Blended tax rate', icon: Percent },
    { label: 'Exempt Sales', value: currency(totals.exempt), delta: '+1.1%', positive: true, hint: 'Zero-rated / exempt', icon: ShieldCheck },
    { label: 'Tax Rates', value: String(byRate.length), delta: '0', positive: true, hint: 'Active tax rates', icon: Receipt },
    { label: 'Filing Status', value: 'Pending', delta: 'Due', positive: false, hint: 'Next return not filed', icon: FileText },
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
        <Panel title="Tax Collected by Day" subtitle="Daily tax liability over the period" bare>
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <BarChart data={daily} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
                <XAxis dataKey="day" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
                <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={48} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} nameMap={{ tax: 'Tax' }} valueMap={{ tax: currency }} />} />
                <Bar dataKey="tax" fill={CHART_INK} radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        <Panel title="Tax by Rate" subtitle="Share of tax collected per rate" bare>
          <div className="h-[280px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <PieChart>
                <Pie data={byRate} dataKey="value" nameKey="name" outerRadius={92} paddingAngle={3} cornerRadius={4} stroke="#fff" strokeWidth={2}>
                  {byRate.map((entry, i) => (
                    <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                  ))}
                </Pie>
                <Tooltip content={(p) => <ChartTooltip {...p} valueMap={{ value: currency }} />} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <Panel title="Tax Breakdown" subtitle="Taxable base and tax by rate and category">
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-sm [&_td]:text-center [&_th]:text-center">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                <th className="px-3 py-2.5">Rate</th>
                <th className="px-3 py-2.5">Category</th>
                <th className="px-3 py-2.5 text-right">Taxable</th>
                <th className="px-3 py-2.5 text-right">Tax</th>
              </tr>
            </thead>
            <tbody>
              {rates.map((r) => (
                <tr key={`${r.rate}-${r.category}`} className="border-b border-gray-100 hover:bg-gray-50">
                  <td className="px-3 py-2.5 font-semibold text-gray-900">{r.rate}</td>
                  <td className="px-3 py-2.5 text-gray-500">{r.category}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{currency(r.taxable)}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-900">{currency(r.tax)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-gray-900 font-bold text-gray-900">
                <td className="px-3 py-3" colSpan={2}>Total</td>
                <td className="px-3 py-3 text-right tabular-nums">{currency(totals.taxable)}</td>
                <td className="px-3 py-3 text-right tabular-nums">{currency(totals.tax)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Panel>
    </div>
  );
}
