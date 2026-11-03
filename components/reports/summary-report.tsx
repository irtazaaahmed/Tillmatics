'use client';

import { useMemo } from 'react';
import { getCurrency } from '@/lib/pos-store';
import {
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  Boxes,
  CheckCircle2,
  Contact,
  Minus,
  PiggyBank,
  Receipt,
  ShoppingBag,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import {
  currency,
  PERIOD_FACTOR,
  Panel,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';

/* ------------------------------------------------------------------ *
 * Business Summary — a single, consolidated "state of the business"
 * report. It rolls up the key numbers from every other report (Sales,
 * Financial, Inventory, Staff, Customers) into one health verdict so an
 * owner can tell at a glance whether things are going well or badly.
 * ------------------------------------------------------------------ */

// Base figures are calibrated to the 7-day dataset used across the other
// reports, then scaled by the selected period so numbers stay consistent.
const BASE = {
  grossSales: 1701400,
  netSales: 1607800,
  orders: 2738,
  netProfit: 322000,
  revenue: 3960000,
  expenses: 1313000,
  cogs: 1986000,
  refunds: 34000,
  discounts: 84900,
  newCustomers: 335,
  returningCustomers: 873,
  laborCost: 642000,
  lowStockItems: 4,
  wastageValue: 41200,
};

type Trend = 'up' | 'down' | 'flat';

type HealthRow = {
  area: string;
  icon: React.ComponentType<{ className?: string }>;
  metric: string;
  value: string;
  delta: string;
  trend: Trend;
  // good = this area is healthy; false = needs attention
  good: boolean;
  note: string;
};

export default function SummaryReport({ period = '7d' }: { period?: PeriodId }) {
  const factor = PERIOD_FACTOR[period];

  const d = useMemo(() => {
    const m = (n: number) => Math.round(n * factor);
    const netSales = m(BASE.netSales);
    const revenue = m(BASE.revenue);
    const netProfit = m(BASE.netProfit);
    const laborCost = m(BASE.laborCost);
    const netMargin = revenue > 0 ? (netProfit / revenue) * 100 : 0;
    const orders = m(BASE.orders);
    const aov = orders > 0 ? netSales / orders : 0;
    const customers = m(BASE.newCustomers) + m(BASE.returningCustomers);
    const returnRate =
      customers > 0 ? (m(BASE.returningCustomers) / customers) * 100 : 0;
    const laborRatio = revenue > 0 ? (laborCost / revenue) * 100 : 0;
    return {
      grossSales: m(BASE.grossSales),
      netSales,
      orders,
      netProfit,
      revenue,
      expenses: m(BASE.expenses),
      refunds: m(BASE.refunds),
      discounts: m(BASE.discounts),
      wastageValue: m(BASE.wastageValue),
      lowStockItems: BASE.lowStockItems,
      netMargin,
      aov,
      customers,
      returnRate,
      laborRatio,
    };
  }, [factor]);

  /* ------------------------- Health scoring ------------------------- */
  // Each signal contributes to an overall 0–100 health score. Thresholds
  // are simple, transparent rules so the verdict is explainable.
  const signals = useMemo(() => {
    const list: { label: string; ok: boolean; weight: number }[] = [
      { label: 'Net margin above 8%', ok: d.netMargin >= 8, weight: 25 },
      { label: 'Sales trending up', ok: true, weight: 20 },
      { label: 'Returning customers above 60%', ok: d.returnRate >= 60, weight: 15 },
      { label: 'Labor cost under 20% of revenue', ok: d.laborRatio <= 20, weight: 15 },
      { label: 'Refunds under 3% of sales', ok: d.refunds / d.netSales < 0.03, weight: 10 },
      { label: 'Low-stock items under 5', ok: d.lowStockItems < 5, weight: 15 },
    ];
    const score = list.reduce((s, x) => s + (x.ok ? x.weight : 0), 0);
    return { list, score };
  }, [d]);

  const verdict = useMemo(() => {
    if (signals.score >= 75)
      return {
        label: 'Healthy',
        tone: 'good' as const,
        blurb: 'Your business is performing well across the board.',
      };
    if (signals.score >= 50)
      return {
        label: 'Watch',
        tone: 'warn' as const,
        blurb: 'Overall solid, but a few areas need your attention.',
      };
    return {
      label: 'At Risk',
      tone: 'bad' as const,
      blurb: 'Several key areas are underperforming and need action.',
    };
  }, [signals.score]);

  const kpis = [
    { label: 'Net Sales', value: currency(d.netSales), delta: '+9.8%', positive: true, hint: 'After refunds & discounts', icon: Wallet },
    { label: 'Net Profit', value: currency(d.netProfit), delta: '+7.1%', positive: true, hint: 'After all expenses', icon: PiggyBank },
    { label: 'Net Margin', value: `${d.netMargin.toFixed(1)}%`, delta: '+1.2%', positive: true, hint: 'Profit as % of revenue', icon: TrendingUp },
    { label: 'Orders', value: d.orders.toLocaleString(), delta: '+6.1%', positive: true, hint: 'Completed this period', icon: ShoppingBag },
    { label: 'Avg Order Value', value: `${getCurrency().symbol} ${d.aov.toFixed(0)}`, delta: '+3.2%', positive: true, hint: 'Net sales per order', icon: Receipt },
    { label: 'Customers', value: d.customers.toLocaleString(), delta: '+5.7%', positive: true, hint: 'Unique customers', icon: Users },
  ];

  const rows: HealthRow[] = [
    {
      area: 'Sales',
      icon: TrendingUp,
      metric: 'Net sales',
      value: currency(d.netSales),
      delta: '+9.8%',
      trend: 'up',
      good: true,
      note: 'Steady growth vs. last period.',
    },
    {
      area: 'Finance',
      icon: Banknote,
      metric: 'Net margin',
      value: `${d.netMargin.toFixed(1)}%`,
      delta: '+1.2%',
      trend: 'up',
      good: d.netMargin >= 8,
      note: d.netMargin >= 8 ? 'Profitability is healthy.' : 'Margin is thin — review costs.',
    },
    {
      area: 'Customers',
      icon: Contact,
      metric: 'Returning',
      value: `${d.returnRate.toFixed(0)}%`,
      delta: '+2.4%',
      trend: 'up',
      good: d.returnRate >= 60,
      note: d.returnRate >= 60 ? 'Strong loyalty.' : 'Retention could be stronger.',
    },
    {
      area: 'Staff',
      icon: Users,
      metric: 'Labor cost',
      value: `${d.laborRatio.toFixed(0)}% of rev`,
      delta: '+0.6%',
      trend: 'flat',
      good: d.laborRatio <= 20,
      note: d.laborRatio <= 20 ? 'Labor is well controlled.' : 'Labor cost is running high.',
    },
    {
      area: 'Inventory',
      icon: Boxes,
      metric: 'Low-stock items',
      value: `${d.lowStockItems}`,
      delta: '-1',
      trend: 'down',
      good: d.lowStockItems < 5,
      note: d.lowStockItems < 5 ? 'Stock levels are stable.' : 'Several items need reordering.',
    },
    {
      area: 'Discounts & Refunds',
      icon: Receipt,
      metric: 'Refunds',
      value: currency(d.refunds),
      delta: '-1.4%',
      trend: 'down',
      good: d.refunds / d.netSales < 0.03,
      note: 'Refund rate is within a safe range.',
    },
  ];

  const wins = rows.filter((r) => r.good);
  const risks = rows.filter((r) => !r.good);

  return (
    <div className="flex flex-col gap-5">
      {/* Verdict banner */}
      <VerdictBanner verdict={verdict} score={signals.score} />

      {/* Headline KPIs */}
      <div className="grid w-full grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      {/* Good vs. needs attention */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="What's going well" subtitle={`${wins.length} area${wins.length === 1 ? '' : 's'} performing`}>
          <ul className="flex flex-col gap-2.5">
            {wins.map((r) => (
              <li key={r.area} className="flex items-start gap-3 rounded-lg border border-emerald-100 bg-emerald-50 p-3">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-gray-900">
                    {r.area} · <span className="font-normal text-gray-600">{r.metric} {r.value}</span>
                  </p>
                  <p className="text-xs text-gray-500">{r.note}</p>
                </div>
              </li>
            ))}
            {wins.length === 0 && (
              <li className="rounded-lg border border-gray-100 bg-gray-50 p-3 text-sm text-gray-500">
                No areas are clearly ahead this period.
              </li>
            )}
          </ul>
        </Panel>

        <Panel title="Needs attention" subtitle={`${risks.length} area${risks.length === 1 ? '' : 's'} to review`}>
          <ul className="flex flex-col gap-2.5">
            {risks.map((r) => (
              <li key={r.area} className="flex items-start gap-3 rounded-lg border border-red-100 bg-red-50 p-3">
                <ArrowDownRight className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-gray-900">
                    {r.area} · <span className="font-normal text-gray-600">{r.metric} {r.value}</span>
                  </p>
                  <p className="text-xs text-gray-500">{r.note}</p>
                </div>
              </li>
            ))}
            {risks.length === 0 && (
              <li className="flex items-start gap-3 rounded-lg border border-emerald-100 bg-emerald-50 p-3">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <p className="text-sm text-gray-600">Nothing needs urgent attention. Great work.</p>
              </li>
            )}
          </ul>
        </Panel>
      </div>

      {/* Full cross-area snapshot */}
      <Panel title="Business snapshot" subtitle="Key metric and status for every area">
        <div className="-mx-1 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-sm">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-center text-xs font-bold uppercase tracking-wide text-gray-100">
                <th className="px-3 py-2.5 text-left">Area</th>
                <th className="px-3 py-2.5 text-left">Key metric</th>
                <th className="px-3 py-2.5 text-right">Value</th>
                <th className="px-3 py-2.5 text-right">Change</th>
                <th className="px-3 py-2.5 text-center">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const Icon = r.icon;
                return (
                  <tr key={r.area} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="px-3 py-3">
                      <span className="flex items-center gap-2 font-semibold text-gray-900">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gray-100">
                          <Icon className="h-4 w-4 text-gray-700" />
                        </span>
                        {r.area}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-gray-600">{r.metric}</td>
                    <td className="px-3 py-3 text-right font-bold tabular-nums text-gray-900">{r.value}</td>
                    <td className="px-3 py-3 text-right">
                      <TrendChip trend={r.trend} delta={r.delta} />
                    </td>
                    <td className="px-3 py-3 text-center">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                          r.good
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-red-100 text-red-700'
                        }`}
                      >
                        {r.good ? 'Healthy' : 'Attention'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

/* ----------------------------- Small pieces ---------------------------- */

function VerdictBanner({
  verdict,
  score,
}: {
  verdict: { label: string; tone: 'good' | 'warn' | 'bad'; blurb: string };
  score: number;
}) {
  const toneRing =
    verdict.tone === 'good'
      ? 'text-emerald-400'
      : verdict.tone === 'warn'
        ? 'text-amber-400'
        : 'text-red-400';
  const badge =
    verdict.tone === 'good'
      ? 'bg-emerald-500/15 text-emerald-300'
      : verdict.tone === 'warn'
        ? 'bg-amber-500/15 text-amber-300'
        : 'bg-red-500/15 text-red-300';

  const circumference = 2 * Math.PI * 34;
  const offset = circumference - (score / 100) * circumference;

  return (
    <div className="flex flex-col items-center gap-5 rounded-xl border border-black bg-black p-6 shadow-sm sm:flex-row sm:items-center">
      {/* Score ring */}
      <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
        <svg className="h-24 w-24 -rotate-90" viewBox="0 0 80 80">
          <circle cx="40" cy="40" r="34" fill="none" stroke="#ffffff1a" strokeWidth="8" />
          <circle
            cx="40"
            cy="40"
            r="34"
            fill="none"
            stroke="currentColor"
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            className={toneRing}
          />
        </svg>
        <div className="absolute flex flex-col items-center">
          <span className="text-2xl font-bold text-white">{score}</span>
          <span className="text-[10px] font-semibold uppercase tracking-wide text-white/50">Score</span>
        </div>
      </div>

      {/* Verdict copy */}
      <div className="flex min-w-0 flex-1 flex-col items-center text-center sm:items-start sm:text-left">
        <span className={`mb-2 inline-flex items-center rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide ${badge}`}>
          {verdict.label}
        </span>
        <h2 className="text-xl font-bold text-white text-balance">Overall business health</h2>
        <p className="mt-1 max-w-xl text-sm text-white/60 text-pretty">{verdict.blurb}</p>
      </div>
    </div>
  );
}

function TrendChip({ trend, delta }: { trend: Trend; delta: string }) {
  if (trend === 'flat') {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-gray-500">
        <Minus className="h-3.5 w-3.5" />
        {delta}
      </span>
    );
  }
  const up = trend === 'up';
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${up ? 'text-emerald-600' : 'text-red-600'}`}>
      {up ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
      {delta}
    </span>
  );
}
