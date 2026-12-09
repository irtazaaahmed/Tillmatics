'use client';

/**
 * REPORTS — BSR (Business Summary).
 *
 * The one screen that must reconcile: every headline figure here is the SAME
 * rollup the Financial tab runs (`lib/finance-rollup` over the live order and
 * expense ledgers), so a summary can never disagree with its own detail. The
 * screen used to scale a hardcoded BASE array by the period length — that is
 * gone; a KPI with no source (COGS-based profit, net margin, a "trending up"
 * signal that was always true) was cut rather than invented.
 *
 * Health signals and their thresholds are house rules over live data, and say
 * so on screen. With nothing recorded in the window the screen says so instead
 * of scoring an empty ledger.
 */

import { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, CheckCircle2 } from 'lucide-react';
import { businessDateOf, usePosOrders } from '@/lib/pos-store';
import { useExpenses, useLowStockCount, useWastage } from '@/lib/inventory-store';
import { useCustomers } from '@/lib/crm-store';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';
import { givenBackOf, rollupByDay, sumRows, windowDays } from '@/lib/finance-rollup';
import { changeVs, rosterCounts, wastageSummary } from '@/lib/report-queries';
import { cn } from '@/lib/utils';
import {
  currency,
  Panel,
  PERIODS,
  ReportControls,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';
import { ReportsSavingsHistoryPanel } from '@/components/shared/decision-panels';

const DAY_MS = 86_400_000;

type HealthRow = {
  area: string;
  metric: string;
  value: string;
  delta: string;
  trend: 'up' | 'down' | 'flat';
  good: boolean;
  note: string;
};

export default function SummaryReport({ period = '7d' }: { period?: PeriodId }) {
  const orders = usePosOrders();
  const expenses = useExpenses();
  const wastageLogs = useWastage();
  const customers = useCustomers();
  const lowStock = useLowStockCount();

  // The exact pipeline the Financial tab runs — same window, same exclusion of
  // cancelled tickets, same payroll slice of expenses. This is the reconciliation.
  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  const [range, setRange] = useState<PeriodId>(period);

  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const daySet = useMemo(() => new Set(days), [days]);

  const wastage = useMemo(() => wastageSummary(wastageLogs, daySet), [wastageLogs, daySet]);

  // A window with nothing real in it — no tickets, expenses or wastage — has
  // nothing to summarise; the page says so instead of scoring an empty ledger.
  const emptyWindow = useMemo(
    () =>
      !live.some((o) => daySet.has(businessDateOf(o.createdAt))) &&
      !expenses.some((e) => daySet.has(e.date)) &&
      wastage.entries === 0,
    [live, daySet, expenses, wastage.entries],
  );

  const rows = useMemo(
    () => rollupByDay(days, live, expenses, PAYROLL_EXPENSE_PREFIX),
    [days, live, expenses],
  );
  const totals = useMemo(() => sumRows(rows), [rows]);

  const previous = useMemo(() => {
    const span = days.length;
    return sumRows(
      rollupByDay(windowDays(opt.startOffset + span, opt.endOffset + span), live, expenses, PAYROLL_EXPENSE_PREFIX),
    );
  }, [days.length, live, expenses, opt.startOffset, opt.endOffset]);

  const prevDaySet = useMemo(
    () =>
      new Set(
        days.map((d) => new Date(Date.parse(`${d}T00:00:00Z`) - days.length * DAY_MS).toISOString().slice(0, 10)),
      ),
    [days],
  );
  const prevWastage = useMemo(() => wastageSummary(wastageLogs, prevDaySet), [wastageLogs, prevDaySet]);
  const roster = useMemo(() => rosterCounts(customers, daySet), [customers, daySet]);

  const giveBacks = useMemo(
    () =>
      live.filter((o) => daySet.has(businessDateOf(o.createdAt))).reduce((s, o) => s + givenBackOf(o), 0),
    [live, daySet],
  );

  const netSales = totals.gross - totals.discounts; // before GST — the only base both ledgers agree on
  const collectedChange = changeVs(totals.collected, previous.collected);
  const wastageChange = changeVs(wastage.cost, prevWastage.cost);
  const laborPct = totals.collected > 0 ? (totals.payroll / totals.collected) * 100 : null;
  const discountPct = totals.gross > 0 ? (totals.discounts / totals.gross) * 100 : 0;
  const wastagePct = netSales > 0 ? (wastage.cost / netSales) * 100 : null;

  /* ------------------------- Health scoring (house rules) -------------------------
   * Every signal reads a live figure; every threshold is a stated rule, not data. */
  const signals = useMemo(() => {
    if (totals.tickets === 0 && totals.expenses === 0) return null;
    const list = [
      { label: 'Net position is positive', ok: totals.net >= 0, weight: 25 },
      { label: 'Cash collected ≥ previous window', ok: totals.collected >= previous.collected, weight: 20 },
      { label: 'Discounts within 10% of gross', ok: discountPct <= 10, weight: 15 },
      { label: 'Finalized payroll within 25% of collected', ok: laborPct === null || laborPct <= 25, weight: 15 },
      { label: 'Wastage within 2% of net sales', ok: wastagePct === null || wastagePct <= 2, weight: 10 },
      { label: 'Fewer than 5 items low or out of stock', ok: lowStock < 5, weight: 15 },
    ];
    return { list, score: list.reduce((s, x) => s + (x.ok ? x.weight : 0), 0) };
  }, [totals, previous.collected, discountPct, laborPct, wastagePct, lowStock]);

  const verdict = signals
    ? signals.score >= 75
      ? { label: 'Healthy', tone: 'good' as const }
      : signals.score >= 50
        ? { label: 'Watch', tone: 'warn' as const }
        : { label: 'At Risk', tone: 'bad' as const }
    : null;

  const kpis = [
    { label: 'Collected', value: currency(totals.collected), delta: collectedChange.delta, positive: (collectedChange.pct ?? 0) >= 0, hint: `${totals.tickets} tickets · cash, card & online` },
    { label: 'Money out', value: currency(totals.expenses), delta: changeVs(totals.expenses, previous.expenses).delta, positive: totals.expenses <= previous.expenses, hint: `${currency(totals.payroll)} payroll finalized` },
    { label: 'Net position', value: currency(totals.net), delta: changeVs(totals.net, previous.net).delta, positive: totals.net >= 0, hint: 'Collected less every expense logged' },
    { label: 'On account', value: currency(totals.onAccount), delta: changeVs(totals.onAccount, previous.onAccount).delta, positive: totals.onAccount <= previous.onAccount, hint: `${currency(giveBacks)} refunded or reversed` },
    { label: 'Discounts', value: currency(totals.discounts), delta: `${Math.round(discountPct * 10) / 10}% of gross`, positive: discountPct <= 10, hint: 'Gross less net sales, before GST' },
    { label: 'Wastage', value: currency(wastage.cost), delta: wastageChange.delta, positive: wastage.cost <= prevWastage.cost, hint: `${wastage.entries} entries · comps apart` },
  ];

  const rowsHealth: HealthRow[] = [
    {
      area: 'Sales',
      metric: 'Collected this window',
      value: currency(totals.collected),
      delta: collectedChange.delta,
      trend: collectedChange.pct === null ? 'flat' : collectedChange.pct > 0 ? 'up' : 'down',
      good: totals.collected >= previous.collected,
      note: `${totals.tickets} tickets vs ${previous.tickets} in the previous window`,
    },
    {
      area: 'Finance',
      metric: 'Net position',
      value: currency(totals.net),
      delta: changeVs(totals.net, previous.net).delta,
      trend: totals.net >= previous.net ? 'up' : 'down',
      good: totals.net >= 0,
      note: totals.net >= 0 ? 'Till took in more than the ledger paid out.' : 'Expenses exceeded cash collected.',
    },
    {
      area: 'Customers',
      metric: 'New guests in window',
      value: String(roster.newInWindow),
      delta: `${roster.total} total`,
      trend: roster.newInWindow > 0 ? 'up' : 'flat',
      good: roster.newInWindow > 0,
      note: `${roster.returning} on record have ordered more than once (lifetime).`,
    },
    {
      area: 'Staff',
      metric: 'Payroll vs collected',
      value: laborPct === null ? '—' : `${Math.round(laborPct)}%`,
      delta: currency(totals.payroll),
      trend: 'flat',
      good: laborPct === null || laborPct <= 25,
      note: laborPct === null
        ? 'No cash collected yet to price payroll against.'
        : 'Only runs finalized in this window post here.',
    },
    {
      area: 'Inventory',
      metric: 'Items low or out',
      value: String(lowStock),
      delta: 'as of now',
      trend: lowStock === 0 ? 'down' : 'flat',
      good: lowStock < 5,
      note: lowStock < 5 ? 'Stock levels are stable.' : 'Several items need reordering.',
    },
    {
      area: 'Wastage',
      metric: 'Cost this window',
      value: currency(wastage.cost),
      delta: wastageChange.delta,
      trend: wastageChange.pct === null ? 'flat' : wastageChange.pct > 0 ? 'up' : 'down',
      good: wastagePct === null || wastagePct <= 2,
      note: `${currency(wastage.comped)} of staff meals/comps is tracked separately, not wastage.`,
    },
  ];

  const wins = rowsHealth.filter((r) => r.good);
  const risks = rowsHealth.filter((r) => !r.good);
  const empty = totals.tickets === 0 && totals.expenses === 0 && wastage.entries === 0;

  return (
    <div className="flex flex-col gap-5">
      {verdict && signals ? (
        <VerdictBanner verdict={verdict} score={signals.score} signals={signals.list} />
      ) : (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <p className="text-sm font-semibold text-gray-900">No data yet</p>
          <p className="max-w-md text-xs leading-relaxed text-gray-500">
            Settle an order, log an expense or record wastage in this window and the business summary builds itself from the live ledgers.
          </p>
        </div>
      )}

      <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      <ReportControls
        description="One consolidated read of the business, built from the same day-by-day rollup as the Financial tab — money in, money out, credit, wastage and the CRM roster for the window you pick."
        period={range}
        onPeriodChange={setRange}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel title="What's going well" subtitle={`${wins.length} area${wins.length === 1 ? '' : 's'} meeting its rule`}>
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
            {empty ? (
              <li className="rounded-lg border border-gray-100 bg-gray-50 p-3 text-sm text-gray-500">
                No sales, expenses or wastage in this window yet — nothing to judge.
              </li>
            ) : (
              wins.length === 0 && (
                <li className="rounded-lg border border-gray-100 bg-gray-50 p-3 text-sm text-gray-500">
                  No area is meeting its rule this period.
                </li>
              )
            )}
          </ul>
        </Panel>

        <Panel title="Needs attention" subtitle={`${risks.length} area${risks.length === 1 ? '' : 's'} to review`}>
          <ul className="flex flex-col gap-2.5">
            {!empty && risks.length === 0 ? (
              <li className="flex items-start gap-3 rounded-lg border border-emerald-100 bg-emerald-50 p-3">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <p className="text-sm text-gray-600">Every rule is being met this period.</p>
              </li>
            ) : (
              risks.map((r) => (
                <li key={r.area} className="flex items-start gap-3 rounded-lg border border-red-100 bg-red-50 p-3">
                  <ArrowDownRight className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-gray-900">
                      {r.area} · <span className="font-normal text-gray-600">{r.metric} {r.value}</span>
                    </p>
                    <p className="text-xs text-gray-500">{r.note}</p>
                  </div>
                </li>
              ))
            )}
          </ul>
        </Panel>
      </div>

      {!empty && (
        <Panel title="Business snapshot" subtitle="Key metric and status for every area">
          <div className="-mx-1 overflow-x-auto">
            <table data-erp-table="true" className="w-full min-w-[640px] border-collapse text-sm">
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
                {rowsHealth.map((r) => (
                  <tr key={r.area} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="px-3 py-3 text-left font-semibold text-gray-900">{r.area}</td>
                    <td className="px-3 py-3 text-gray-600">{r.metric}</td>
                    <td className="px-3 py-3 text-right font-bold tabular-nums text-gray-900">{r.value}</td>
                    <td className="px-3 py-3 text-right">
                      <TrendChip trend={r.trend} delta={r.delta} />
                    </td>
                    <td className="px-3 py-3 text-center">
                      <span
                        className={cn(
                          'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold',
                          r.good ? 'bg-emerald-100 text-emerald-700' : 'bg-red-100 text-red-700',
                        )}
                      >
                        {r.good ? 'Healthy' : 'Attention'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}

      <ReportsSavingsHistoryPanel />
    </div>
  );
}

/* ----------------------------- Small pieces ---------------------------- */

function VerdictBanner({
  verdict,
  score,
  signals,
}: {
  verdict: { label: string; tone: 'good' | 'warn' | 'bad' };
  score: number;
  signals: { label: string; ok: boolean; weight: number }[];
}) {
  const toneRing =
    verdict.tone === 'good' ? 'text-emerald-400' : verdict.tone === 'warn' ? 'text-amber-400' : 'text-red-400';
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
      <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
        <svg className="h-24 w-24 -rotate-90" viewBox="0 0 80 80" role="img" aria-label={`Health score ${score} of 100`}>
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
          <span className="text-2xl font-bold text-white tabular-nums">{score}</span>
          <span className="text-[10px] font-semibold uppercase tracking-wide text-white/50">Score</span>
        </div>
      </div>

      <div className="flex min-w-0 flex-1 flex-col items-center text-center sm:items-start sm:text-left">
        <span className={`mb-2 inline-flex items-center rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wide ${badge}`}>
          {verdict.label}
        </span>
        <h2 className="text-xl font-bold text-white text-balance">Business health, this window</h2>
        <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {signals.map((s) => (
            <li key={s.label} className="flex items-center gap-1.5 text-[11px] text-white/70">
              {s.ok ? (
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <ArrowDownRight className="h-3.5 w-3.5 text-red-400" />
              )}
              {s.label}
              <span className="text-white/40 tabular-nums">·{s.weight}</span>
            </li>
          ))}
        </ul>
        <p className="mt-1 text-[11px] text-white/40">
          Score and thresholds are house rules over live ledger figures, not an external standard.
        </p>
      </div>
    </div>
  );
}

function TrendChip({ trend, delta }: { trend: HealthRow['trend']; delta: string }) {
  if (trend === 'flat') {
    return <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-gray-500">{delta}</span>;
  }
  const up = trend === 'up';
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-semibold ${up ? 'text-emerald-600' : 'text-red-600'}`}>
      {up ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
      {delta}
    </span>
  );
}
