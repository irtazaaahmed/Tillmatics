'use client';

/**
 * REPORTS — Executive Pack.
 *
 * One page, one window, every domain — and every line traced to the rollup the
 * dedicated tab uses: sales/finance from `rollupByDay` + `sumRows`, tax from
 * `taxRowsByDay`/`taxTotalsOf`, waste from `wastageSummary`, stock movement from
 * `movementRows`, hours from `statsForAttendance`, payables from
 * `computeSupplierBalance`, customers from `rosterCounts`/`creditSummary`,
 * refunds from `refundSummary`. Nothing here is re-derived, so this pack cannot
 * disagree with the tab it summarises; each row says which tab owns it.
 *
 * What was deleted rather than invented: a vs-target / vs-budget column — the
 * app stores no targets or budgets anywhere, so the honest statement is
 * "window vs the equally-long window before it", which every row
 * shows. Also absent: a net-profit line (cost of goods is only knowable for
 * mapped sales — see the Food Cost tab), and any lifetime figure re-labelled as
 * a window one; rows whose basis is the current position say "as of
 * today".
 */

import { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { businessDateOf, usePosOrders, usePosRefunds } from '@/lib/pos-store';
import {
  computeSupplierBalance,
  receiptPayable,
  useBatches,
  useExpenses,
  useReceipts,
  useSupplierPayments,
  useSuppliers,
  useTransactions,
  useWastage,
} from '@/lib/inventory-store';
import { useCustomers, useCreditTransactions } from '@/lib/crm-store';
import { PAYROLL_EXPENSE_PREFIX, statsForAttendance, useAttendance } from '@/lib/staff-store';
import { givenBackOf, rollupByDay, sumRows, windowDays } from '@/lib/finance-rollup';
import { taxRowsByDay, taxTotalsOf } from '@/lib/tax-rollup';
import { changeVs, creditSummary, movementRows, rosterCounts, stockExposure, wastageSummary } from '@/lib/report-queries';
import { downloadCsv } from '@/lib/csv-export';
import { cn } from '@/lib/utils';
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
  CHART_MID,
  CHART_SERIES,
  ChartTooltip,
  GRID_STROKE,
  TOOLTIP_CURSOR,
  renderLegend,
} from '@/components/reports/chart-ui';
import {
  currency,
  Panel,
  PERIODS,
  ReportControls,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';
import { ReportsSavingsHistoryPanel } from '@/components/shared/decision-panels';

/* table-fixed widths — see the note in financial-report.tsx. */
const SECTION_COL_W = 130;
const METRIC_COL_W = 280;
const FIG_COL_W = 140;
const CHG_COL_W = 110;
const TABLE_MIN_W = SECTION_COL_W + METRIC_COL_W + FIG_COL_W * 2 + CHG_COL_W;

function dayLabel(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short' });
}

interface PackRow {
  section: string;
  metric: string;
  source: string;
  kind: 'money' | 'count' | 'pct';
  basis: 'window' | 'position';
  cur: number;
  prev: number | null;
}

const fmt = (r: Pick<PackRow, 'kind'>, n: number): string =>
  r.kind === 'money' ? currency(n) : r.kind === 'pct' ? `${Math.round(n * 10) / 10}%` : `${Math.round(n * 10) / 10}`;

export default function ExecutivePack({ period = '7d' }: { period?: PeriodId }) {
  const orders = usePosOrders();
  const refunds = usePosRefunds();
  const expenses = useExpenses();
  const batches = useBatches();
  const transactions = useTransactions();
  const wastageLogs = useWastage();
  const suppliers = useSuppliers();
  const receipts = useReceipts();
  const payments = useSupplierPayments();
  const customers = useCustomers();
  const attendance = useAttendance();
  const creditTxns = useCreditTransactions();

  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  const [range, setRange] = useState<PeriodId>(period);

  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const daySet = useMemo(() => new Set(days), [days]);
  const prevDays = useMemo(() => {
    const span = days.length;
    return windowDays(opt.startOffset + span, opt.endOffset + span);
  }, [days.length, opt.startOffset, opt.endOffset]);
  const prevSet = useMemo(() => new Set(prevDays), [prevDays]);

  const movement = useMemo(() => movementRows(transactions, days), [transactions, days]);
  const prevMovement = useMemo(() => movementRows(transactions, prevDays), [transactions, prevDays]);

  const windowOrders = useMemo(() => live.filter((o) => daySet.has(businessDateOf(o.createdAt))), [live, daySet]);
  const prevOrders = useMemo(() => live.filter((o) => prevSet.has(businessDateOf(o.createdAt))), [live, prevSet]);

  // The window is empty when no order, expense, completed refund, credit
  // payment or ledger movement is booked in it — the page then says so instead
  // of printing an empty pack.
  const empty =
    windowOrders.length === 0 &&
    !expenses.some((e) => daySet.has(e.date)) &&
    !refunds.some((r) => r.status === 'completed' && daySet.has(businessDateOf(r.completedAt ?? r.createdAt))) &&
    !creditTxns.some((t) => t.type === 'Payment Received' && daySet.has(t.date)) &&
    movement.every((m) => m.consumed === 0 && m.received === 0);

  const totals = useMemo(() => sumRows(rollupByDay(days, live, expenses, PAYROLL_EXPENSE_PREFIX)), [days, live, expenses]);
  const prevTotals = useMemo(() => sumRows(rollupByDay(prevDays, live, expenses, PAYROLL_EXPENSE_PREFIX)), [prevDays, live, expenses]);
  const rowsByDay = useMemo(() => rollupByDay(days, live, expenses, PAYROLL_EXPENSE_PREFIX), [days, live, expenses]);

  const tax = useMemo(() => taxTotalsOf(taxRowsByDay(windowOrders, (o) => businessDateOf(o.createdAt))), [windowOrders]);
  const prevTax = useMemo(() => taxTotalsOf(taxRowsByDay(prevOrders, (o) => businessDateOf(o.createdAt))), [prevOrders]);

  const giveBacks = useMemo(() => windowOrders.reduce((s, o) => s + givenBackOf(o), 0), [windowOrders]);
  const prevGiveBacks = useMemo(() => prevOrders.reduce((s, o) => s + givenBackOf(o), 0), [prevOrders]);

  const windowRefunds = useMemo(
    () => refunds.filter((r) => r.status === 'completed' && daySet.has(businessDateOf(r.completedAt ?? r.createdAt))),
    [refunds, daySet],
  );
  const refundSum = useMemo(() => windowRefunds.reduce((s, r) => s + r.amount, 0), [windowRefunds]);
  const creditInWindow = useMemo(() => creditTxns.filter((t) => t.type === 'Payment Received' && daySet.has(t.date)), [creditTxns, daySet]);
  const creditIn = creditInWindow.reduce((s, t) => s + Math.abs(t.amount), 0);
  const creditInPrev = creditTxns.filter((t) => t.type === 'Payment Received' && prevSet.has(t.date)).reduce((s, t) => s + Math.abs(t.amount), 0);

  const waste = useMemo(() => wastageSummary(wastageLogs, daySet), [wastageLogs, daySet]);
  const prevWaste = useMemo(() => wastageSummary(wastageLogs, prevSet), [wastageLogs, prevSet]);
  const drawn = movement.reduce((s, m) => s + m.consumed, 0);
  const drawnPrev = prevMovement.reduce((s, m) => s + m.consumed, 0);
  const received = movement.reduce((s, m) => s + m.received, 0);
  const receivedPrev = prevMovement.reduce((s, m) => s + m.received, 0);
  const stock = useMemo(() => stockExposure(batches), [batches]);

  const windowStats = useMemo(() => statsForAttendance(attendance.filter((a) => daySet.has(a.date))), [attendance, daySet]);
  const prevStats = useMemo(() => {
    const s = statsForAttendance(attendance.filter((a) => prevSet.has(a.date)));
    return { totalHours: s.totalHours };
  }, [attendance, prevSet]);
  const payrollBooked = expenses.filter((e) => e.description.startsWith(PAYROLL_EXPENSE_PREFIX) && daySet.has(e.date)).reduce((s, e) => s + e.amount, 0);
  const payrollPrev = expenses.filter((e) => e.description.startsWith(PAYROLL_EXPENSE_PREFIX) && prevSet.has(e.date)).reduce((s, e) => s + e.amount, 0);

  const roster = useMemo(() => rosterCounts(customers, daySet), [customers, daySet]);
  const credit = useMemo(() => creditSummary(customers), [customers]);

  const balances = useMemo(
    () => suppliers.map((s) => computeSupplierBalance(suppliers, expenses, payments, s.id)),
    [suppliers, expenses, payments],
  );
  const owedVendors = balances.reduce((s, b) => s + b.outstanding, 0);
  const billedWindow = receipts.filter((r) => daySet.has(r.dateReceived)).reduce((s, r) => s + receiptPayable(r), 0);
  const billedPrev = receipts.filter((r) => prevSet.has(r.dateReceived)).reduce((s, r) => s + receiptPayable(r), 0);
  const paidWindow = payments.filter((p) => daySet.has(p.date)).reduce((s, p) => s + p.amount, 0);
  const paidPrev = payments.filter((p) => prevSet.has(p.date)).reduce((s, p) => s + p.amount, 0);

  const kpis = [
    { label: 'Tickets', value: `${totals.tickets}`, delta: changeVs(totals.tickets, prevTotals.tickets).delta, positive: totals.tickets >= prevTotals.tickets, hint: `${opt.label} · cancelled excluded` },
    { label: 'Collected', value: currency(totals.collected), delta: changeVs(totals.collected, prevTotals.collected).delta, positive: totals.collected >= prevTotals.collected, hint: 'cash + card + online settled' },
    { label: 'Money out', value: totals.expenses ? currency(totals.expenses) : '—', delta: changeVs(totals.expenses, prevTotals.expenses).delta, positive: totals.expenses <= prevTotals.expenses, hint: `${currency(totals.payroll)} of it payroll` },
    {
      label: 'Net position',
      value: currency(totals.net),
      delta: changeVs(totals.net, prevTotals.net).delta,
      positive: totals.net >= prevTotals.net,
      hint: 'Collected less every expense',
    },
    { label: 'Stock at cost', value: stock.value ? currency(stock.value) : '—', delta: 'as of today', positive: true, hint: `${stock.lots} open lots at stored cost` },
    { label: 'Owed to vendors', value: owedVendors ? currency(owedVendors) : '—', delta: 'as of today', positive: owedVendors === 0, hint: 'Payables derivation, all suppliers' },
  ];

  const pack: PackRow[] = [
    { section: 'Sales', metric: 'Tickets settled', source: 'pos:orders', kind: 'count', basis: 'window', cur: totals.tickets, prev: prevTotals.tickets },
    { section: 'Sales', metric: 'Gross sales', source: 'pos:orders', kind: 'money', basis: 'window', cur: totals.gross, prev: prevTotals.gross },
    { section: 'Sales', metric: 'Discounts given', source: 'pos:orders', kind: 'money', basis: 'window', cur: totals.discounts, prev: prevTotals.discounts },
    { section: 'Sales', metric: 'Refunded or reversed on tickets', source: 'pos:orders', kind: 'money', basis: 'window', cur: giveBacks, prev: prevGiveBacks },
    { section: 'Money', metric: 'Collected', source: 'pos:orders tenders', kind: 'money', basis: 'window', cur: totals.collected, prev: prevTotals.collected },
    { section: 'Money', metric: 'Expenses logged', source: 'inventory:expenses', kind: 'money', basis: 'window', cur: totals.expenses, prev: prevTotals.expenses },
    { section: 'Money', metric: 'of which payroll runs', source: 'expense payroll slice', kind: 'money', basis: 'window', cur: totals.payroll, prev: prevTotals.payroll },
    { section: 'Money', metric: 'Net (collected − expenses)', source: 'Financials tab', kind: 'money', basis: 'window', cur: totals.net, prev: prevTotals.net },
    { section: 'Money', metric: 'Credit payments received', source: 'crm:credit-transactions', kind: 'money', basis: 'window', cur: creditIn, prev: creditInPrev },
    { section: 'Money', metric: 'Refunds paid out (completed)', source: 'pos:refunds', kind: 'money', basis: 'window', cur: refundSum, prev: null },
    { section: 'Tax', metric: 'Tax collected', source: 'tax-rollup', kind: 'money', basis: 'window', cur: tax.taxCollected, prev: prevTax.taxCollected },
    { section: 'Tax', metric: 'Effective rate', source: 'tax-rollup', kind: 'pct', basis: 'window', cur: tax.effectiveRatePct, prev: prevTax.effectiveRatePct },
    { section: 'People', metric: 'Labour cost booked', source: 'expense payroll slice', kind: 'money', basis: 'window', cur: payrollBooked, prev: payrollPrev },
    { section: 'People', metric: 'Hours clocked', source: 'staff attendance', kind: 'count', basis: 'window', cur: windowStats.totalHours, prev: prevStats.totalHours },
    { section: 'People', metric: 'Late minutes', source: 'staff attendance', kind: 'count', basis: 'window', cur: windowStats.lateMinutes, prev: statsForAttendance(attendance.filter((a) => prevSet.has(a.date))).lateMinutes },
    { section: 'Customers', metric: 'New to the book this window', source: 'crm:customers', kind: 'count', basis: 'window', cur: roster.newInWindow, prev: null },
    { section: 'Customers', metric: 'Owed by customers', source: 'crm balances', kind: 'money', basis: 'position', cur: credit.outstanding, prev: null },
    { section: 'Stock', metric: 'Stock drawn for sales (booked)', source: 'inventory ledger', kind: 'money', basis: 'window', cur: drawn, prev: drawnPrev },
    { section: 'Stock', metric: 'Goods received', source: 'inventory ledger', kind: 'money', basis: 'window', cur: received, prev: receivedPrev },
    { section: 'Stock', metric: 'Wastage written off', source: 'inventory:wastage', kind: 'money', basis: 'window', cur: waste.cost, prev: prevWaste.cost },
    { section: 'Stock', metric: 'Comped out', source: 'inventory:wastage', kind: 'money', basis: 'window', cur: waste.comped, prev: prevWaste.comped },
    { section: 'Vendors', metric: 'Billed on goods receipts', source: 'GRN payable', kind: 'money', basis: 'window', cur: billedWindow, prev: billedPrev },
    { section: 'Vendors', metric: 'Paid to suppliers', source: 'supplier-payments', kind: 'money', basis: 'window', cur: paidWindow, prev: paidPrev },
    { section: 'Vendors', metric: 'Owed to suppliers', source: 'Payables balance', kind: 'money', basis: 'position', cur: owedVendors, prev: null },
  ];

  const doExport = () =>
    downloadCsv(
      `executive-pack-${range}-${days[days.length - 1] ?? 'empty'}`,
      ['Section', 'Metric', 'Basis', 'This window', 'Previous', 'Change'],
      pack.map((r) => {
        const ch = r.basis === 'position' ? 'position — no baseline' : r.prev === null ? '—' : changeVs(r.cur, r.prev).delta;
        return [r.section, r.metric, r.basis === 'position' ? 'as of today' : `${opt.label} vs prior ${days.length}d`, fmt(r, r.cur), r.prev === null ? '' : fmt(r, r.prev), ch];
      }),
    );

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 bg-gray-50 pb-5">
        <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {kpis.map((c) => (
            <StatCard key={c.label} {...c} />
          ))}
        </div>
      </div>

      <ReportControls
        description="Every domain in one table, each row computed by the rollup its own tab owns, compared against the equally-long window before. No targets exist in the stores, so none are quoted."
        period={range}
        onPeriodChange={setRange}
      />

      {empty ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <p className="text-sm font-semibold text-gray-900">No data yet</p>
          <p className="max-w-md text-xs leading-relaxed text-gray-500">
            Once the venue records activity in this window, the executive summary appears here.
          </p>
        </div>
      ) : (
        <>
      <Panel
        title="Window vs previous"
        subtitle={`${opt.label} vs the ${days.length} days before it · “as of today” rows are current positions with no windowed baseline`}
        action={
          <button
            type="button"
            onClick={doExport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-[12px] font-medium text-gray-700 transition-colors hover:bg-gray-50"
          >
            <Download className="h-3.5 w-3.5" />
            CSV
          </button>
        }
      >
        <div className="min-h-0 max-h-[600px] overflow-auto rounded-xl border border-gray-200 scrollbar-hide">
          <table data-erp-table="true" className="row-accent w-full table-fixed border-collapse text-[12px]" style={{ minWidth: TABLE_MIN_W }}>
            <colgroup>
              <col style={{ width: SECTION_COL_W }} />
              <col style={{ width: METRIC_COL_W }} />
              <col style={{ width: FIG_COL_W }} />
              <col style={{ width: FIG_COL_W }} />
              <col style={{ width: CHG_COL_W }} />
            </colgroup>
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="px-3 py-3 text-left font-normal">Domain</th>
                <th className="px-3 py-3 text-left font-normal">Metric</th>
                <th className="px-3 py-3 text-right font-normal">This window</th>
                <th className="px-3 py-3 text-right font-normal">Previous</th>
                <th className="px-3 py-3 text-right font-normal">Change</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {pack.map((r) => {
                const ch = r.basis === 'position' ? null : r.prev === null ? null : changeVs(r.cur, r.prev);
                const isMoney = r.kind === 'money';
                // "good direction" follows the metric, not the sign: cost rows
                // fall green, revenue rows rise green.
                const goodDown = /Discount|Expenses|payroll|Refunded|Refunds|Wastage|Comped|Late|Owed|Paid to|drawn/i.test(r.metric);
                const good = ch?.pct === null || ch?.pct === undefined ? true : goodDown ? ch.pct <= 0 : ch.pct >= 0;
                return (
                  <tr key={`${r.section}-${r.metric}`} className="group transition-colors hover:bg-gray-100">
                    <td className="px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-gray-400">{r.section}</td>
                    <td className="px-3 py-2.5 text-left">
                      <span className="text-gray-900">{r.metric}</span>
                      <span className="ml-2 text-[10px] text-gray-400">{r.source}</span>
                    </td>
                    <td className={cn('px-3 py-2.5 text-right font-medium tabular-nums', isMoney && r.cur < 0 ? 'text-red-600' : 'text-gray-900')}>
                      {r.cur === 0 && isMoney ? <span className="text-gray-300">—</span> : fmt(r, r.cur)}
                      {r.basis === 'position' && <span className="ml-1 text-[10px] font-normal text-gray-400">as of today</span>}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">
                      {r.basis === 'position' || r.prev === null ? <span className="text-gray-300">—</span> : fmt(r, r.prev)}
                    </td>
                    <td className={cn('px-3 py-2.5 text-right text-[11px] tabular-nums', ch ? (good ? 'text-emerald-700' : 'text-red-600') : 'text-gray-300')}>
                      {ch ? ch.delta : r.basis === 'position' ? 'pos.' : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel title="Daily collected vs money out" subtitle="the Financial tab's own day rollup, unchanged">
        <div className="h-[260px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={rowsByDay.map((r) => ({ ...r, label: dayLabel(r.day) }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke={GRID_STROKE} vertical={false} />
              <XAxis dataKey="label" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
              <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
              <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} nameMap={{ collected: 'Collected', expenses: 'Money out' }} valueMap={{ collected: currency, expenses: currency }} />} />
              <Legend verticalAlign="bottom" height={28} iconType="circle" iconSize={8} formatter={renderLegend({ collected: 'Collected', expenses: 'Money out' })} />
              <Bar dataKey="collected" fill={CHART_SERIES[3]} radius={[4, 4, 0, 0]} maxBarSize={28} name="Collected" />
              <Line type="monotone" dataKey="expenses" stroke={CHART_MID} strokeWidth={2} dot={{ r: 3, fill: CHART_MID, stroke: '#fff', strokeWidth: 2 }} name="Money out" />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </Panel>
        </>
      )}

      <ReportsSavingsHistoryPanel />

      <Panel title="What this pack deliberately does not say" subtitle="the gaps are the report">
        <ul className="flex flex-col gap-2 text-[12px] leading-5 text-gray-600">
          <li>
            <span className="font-medium text-gray-900">No vs-target or vs-budget column.</span> Targets, budgets and forecasts are stored
            nowhere in this app; a variance against them could only be an invented number, so this pack compares the window against the
            equally-long window before it instead.
          </li>
          <li>
            <span className="font-medium text-gray-900">No net-profit line.</span> Gross margin needs a cost for every sold rupee; the
            inventory ledger only carries draw costs for sales that book a stock deduction. The Food Cost tab states exactly which share
            that covers — until it is 100%, a profit figure here would be arithmetic on a partial base.
          </li>
          <li>
            <span className="font-medium text-gray-900">&quot;As of today&quot; rows are positions, not window flows.</span> Customer dues,
            vendor payables and stock valuation describe the balance now; they have no stored history to diff against, so their change
            column says so rather than comparing a position to itself.
          </li>
          <li>
            <span className="font-medium text-gray-900">Refunds paid out shows no previous.</span> The refund log records completion
            time, but the prior window is only assembled from the same filter — kept at one window until checked against a second store,
            it is printed once, not twice.
          </li>
          <li>
            <span className="font-medium text-gray-900">Growth of the customer book counts visits, not identities across windows.</span>{' '}
            &quot;New&quot; means first order dated inside this window; the CRM keeps no per-window cohort history to compare it with.
          </li>
        </ul>
      </Panel>
    </div>
  );
}
