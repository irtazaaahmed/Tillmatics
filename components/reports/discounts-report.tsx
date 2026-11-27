'use client';

/**
 * DISCOUNTS — Discounts screen.
 *
 * Three real records back every figure here:
 *   • `order.discount` + `order.discountId` on `pos:orders` — what came off, on
 *     which ticket, and WHICH managed rule (if any) was applied at checkout;
 *   • the reverse audit fields on the same tickets (`reversalAmount`,
 *     `reversedBy`, `reversedAt`) — what was voided, by whom, when;
 *   • the refund ledger (`pos:refunds`) — a refund request carries a reason, a
 *     requester, an approver and a lifecycle; only `completed` ones moved money.
 *
 * What the old screen printed and the app does NOT record, deleted rather than
 * dressed up: per-discount free-text reasons ("Wrong Order", "Customer
 * Complaint"), a "Comp" category, manager approvers on till discounts, and a
 * fixture table scaled by the period length. A typed-in discount has an amount
 * and a cashier and nothing else, so it shows as "Ad-hoc at the till".
 */

import { useMemo, useState } from 'react';
import { businessDateOf, formatMoney, usePosDiscounts, usePosOrders, usePosRefunds } from '@/lib/pos-store';
import { REFUND_REASON_LABEL } from '@/lib/refund-service';
import {
  discountByRule,
  discountOf,
  grossOf,
  periodChange,
  reductionsByStaff,
  refundSummary,
  reversalDayOf,
  windowDays,
} from '@/lib/finance-rollup';
import { cn } from '@/lib/utils';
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
  Panel,
  PERIODS,
  ReportControls,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';

/** Column widths are JS constants because the tables are `table-fixed`. */
const NAME_COL_W = 220;
const HOW_COL_W = 130;
const NUM_COL_W = 96;
const MONEY_COL_W = 120;

export default function DiscountsReport({ period = '7d' }: { period?: PeriodId }) {
  const [range, setRange] = useState<PeriodId>(period);
  const orders = usePosOrders();
  const refunds = usePosRefunds();
  const rules = usePosDiscounts();

  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  // One pass per window, memoised together so every KPI and its delta come from
  // the same definitions. A discount belongs to its sale day, a reversal to the
  // day the reversal ran, a refund to the day it was raised.
  const pools = useMemo(() => {
    const build = (dayList: string[]) => {
      const set = new Set(dayList);
      const inSaleWindow = live.filter((o) => set.has(businessDateOf(o.createdAt)));
      const discounted = inSaleWindow.filter((o) => discountOf(o) > 0);
      const reversed = live.filter((o) => (o.reversalAmount || 0) > 0 && set.has(reversalDayOf(o)));
      const refundStats = refundSummary(refunds.filter((r) => set.has(businessDateOf(r.createdAt))));
      const discAmount = discounted.reduce((s, o) => s + discountOf(o), 0);
      const revAmount = reversed.reduce((s, o) => s + (o.reversalAmount || 0), 0);
      const gross = inSaleWindow.reduce((s, o) => s + grossOf(o), 0);
      return {
        discounted,
        reversed,
        refundStats,
        discAmount,
        discTickets: discounted.length,
        revAmount,
        revTickets: reversed.length,
        gross,
        total: discAmount + revAmount + refundStats.completedAmount,
      };
    };
    const cur = build(days);
    const span = days.length;
    return { cur, prev: build(windowDays(opt.startOffset + span, opt.endOffset + span)) };
  }, [days, live, refunds, opt.startOffset, opt.endOffset]);

  const { cur, prev } = pools;
  const ruleRows = useMemo(() => discountByRule(cur.discounted), [cur.discounted]);
  const staffRows = useMemo(
    () => reductionsByStaff(cur.discounted, cur.reversed),
    [cur.discounted, cur.reversed],
  );

  const ruleById = useMemo(() => new Map(rules.map((r) => [r.id, r])), [rules]);
  const ruleName = (id: string) =>
    id === '' ? 'Ad-hoc at the till' : ruleById.get(id)?.name ?? 'Deleted rule';
  const ruleHow = (id: string) => {
    const r = id === '' ? undefined : ruleById.get(id);
    if (!r) return '—';
    return r.type === 'percentage' ? `${r.value}% off` : r.type === 'fixed' ? `${formatMoney(r.value)} off` : 'BOGO';
  };

  const adhocAmount = ruleRows.find((r) => r.ruleId === '')?.amount ?? 0;
  const ruleAmount = cur.discAmount - adhocAmount;
  const ruleShare = cur.discAmount ? Math.round((ruleAmount / cur.discAmount) * 100) : 0;

  const byKind = [
    { name: 'Rule discounts', value: ruleAmount },
    { name: 'Ad-hoc discounts', value: adhocAmount },
    { name: 'Refunds paid', value: cur.refundStats.completedAmount },
    { name: 'Reversals', value: cur.revAmount },
  ].filter((k) => k.value > 0);

  const topRules = useMemo(
    () => ruleRows.slice(0, 6).map((r) => ({ name: ruleName(r.ruleId), amount: Math.round(r.amount) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ruleRows, ruleById],
  );

  const quietWindow = cur.gross === 0 && cur.total === 0;
  const emptyNote = `No tickets and no reductions in the ${opt.label.toLowerCase()} window. Discounts, refunds and reversals appear here once the till starts recording them — nothing on this screen is simulated.`;
  const pctOfGross = (amount: number) => (cur.gross ? Math.round((amount / cur.gross) * 1000) / 10 : 0);

  const kpis = [
    {
      label: 'Total Reductions',
      value: currency(cur.total),
      ...periodChange(cur.total, prev.total),
      hint: 'Discounts + paid refunds + reversals',
    },
    {
      label: 'Discounts Given',
      value: currency(cur.discAmount),
      ...periodChange(cur.discAmount, prev.discAmount),
      // More money coming off gross is not a win.
      positive: cur.discAmount <= prev.discAmount,
      hint: `${cur.discTickets} ticket${cur.discTickets === 1 ? '' : 's'} · ${pctOfGross(cur.discAmount)}% of gross`,
    },
    {
      label: 'Refunds Paid',
      value: currency(cur.refundStats.completedAmount),
      ...periodChange(cur.refundStats.completedAmount, prev.refundStats.completedAmount),
      positive: cur.refundStats.completedAmount <= prev.refundStats.completedAmount,
      hint: `${cur.refundStats.completedCount} completed · ${cur.refundStats.openCount} still awaiting money`,
    },
    {
      label: 'Reversals / Voids',
      value: currency(cur.revAmount),
      ...periodChange(cur.revAmount, prev.revAmount),
      positive: cur.revAmount <= prev.revAmount,
      hint: `${cur.revTickets} ticket${cur.revTickets === 1 ? '' : 's'} reversed at the till`,
    },
    {
      label: 'Via Managed Rule',
      value: cur.discAmount ? `${ruleShare}%` : '—',
      delta: `${currency(adhocAmount)} ad-hoc`,
      positive: ruleShare >= 50,
      hint: 'Only rule-backed discounts have a recorded purpose',
    },
    {
      label: 'Avg Discount',
      value: cur.discTickets ? currency(cur.discAmount / cur.discTickets) : '—',
      ...periodChange(cur.discTickets ? cur.discAmount / cur.discTickets : 0, prev.discTickets ? prev.discAmount / prev.discTickets : 0),
      positive: true,
      hint: 'Per discounted ticket, not per sale',
    },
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

      <ReportControls
        description="Money taken off tickets, counted from the checkout stamps on pos:orders, the reverse audit fields, and the refund ledger — for the window you pick."
        period={range}
        onPeriodChange={setRange}
      />

      {quietWindow ? (
        <Panel title="Reductions" subtitle={opt.label}>
          <p className="py-10 text-center text-sm text-gray-400">{emptyNote}</p>
        </Panel>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Panel title="Reductions by Kind" subtitle="Share of value, money only where it moved">
              <div className="h-[280px] w-full">
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <PieChart>
                    <Pie data={byKind} dataKey="value" nameKey="name" innerRadius={52} outerRadius={90} paddingAngle={3} cornerRadius={4} stroke="#fff" strokeWidth={2}>
                      {byKind.map((entry, i) => (
                        <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                      ))}
                    </Pie>
                    <Tooltip content={(p) => <ChartTooltip {...p} valueMap={{ value: currency }} />} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-1 flex flex-wrap justify-center gap-x-4 gap-y-1">
                {byKind.map((k) => (
                  <span key={k.name} className="flex items-center gap-1.5 text-[11px] text-gray-600">
                    <span className="h-2 w-2 rounded-[3px] bg-neutral-700" aria-hidden />
                    {k.name} · {currency(k.value)}
                  </span>
                ))}
                {byKind.length === 0 && <span className="text-[11px] text-gray-400">No reductions in this window</span>}
              </div>
            </Panel>

            <Panel title="Rules in Use" subtitle="Discount value per managed rule" bare>
              <div className="h-[280px] w-full">
                {ruleRows.length === 0 ? (
                  <p className="py-10 text-center text-sm text-gray-400">No discounts were applied in this window.</p>
                ) : (
                  <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                    <BarChart data={topRules} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} horizontal={false} />
                      <XAxis type="number" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                      <YAxis type="category" dataKey="name" width={150} tick={AXIS_TICK} axisLine={false} tickLine={false} />
                      <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} nameMap={{ amount: 'Value off' }} valueMap={{ amount: currency }} />} />
                      <Bar dataKey="amount" fill={CHART_INK} radius={[0, 4, 4, 0]} maxBarSize={24}>
                        {topRules.map((entry, i) => (
                          <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </Panel>
          </div>

          <Panel
            title="Discount Usage"
            subtitle="Tickets grouped by the rule stamped at checkout. A discount typed in at the till records an amount, never a reason — it appears as Ad-hoc."
          >
            {ruleRows.length === 0 ? (
              <p className="py-8 text-center text-sm text-gray-400">No discounts on any ticket in this window.</p>
            ) : (
              <div className="-mx-1 overflow-x-auto">
                <table className="w-full table-fixed border-collapse text-sm" style={{ minWidth: NAME_COL_W + HOW_COL_W + NUM_COL_W + MONEY_COL_W * 2 }}>
                  <colgroup>
                    <col style={{ width: NAME_COL_W }} />
                    <col style={{ width: HOW_COL_W }} />
                    <col style={{ width: NUM_COL_W }} />
                    <col style={{ width: MONEY_COL_W }} />
                    <col style={{ width: MONEY_COL_W }} />
                  </colgroup>
                  <thead>
                    <tr className="border-b border-gray-200 bg-black text-[11px] font-bold uppercase tracking-wide text-gray-100">
                      <th className="px-3 py-2.5 text-left">Rule</th>
                      <th className="px-3 py-2.5 text-left">Applies</th>
                      <th className="px-3 py-2.5 text-right">Tickets</th>
                      <th className="px-3 py-2.5 text-right">Value Off</th>
                      <th className="px-3 py-2.5 text-right">% of Discounts</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {ruleRows.map((r) => (
                      <tr key={r.ruleId || 'adhoc'} className="hover:bg-gray-50">
                        <td className={cn('px-3 py-2.5 font-semibold', r.ruleId ? 'text-gray-900' : 'text-amber-700')}>
                          {ruleName(r.ruleId)}
                          {!r.ruleId && <span className="ml-1 text-[10px] font-bold uppercase text-amber-700">no reason on record</span>}
                        </td>
                        <td className="px-3 py-2.5 text-gray-500">{ruleHow(r.ruleId)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{r.tickets.toLocaleString()}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-900">{formatMoney(r.amount)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">
                          {cur.discAmount ? Math.round((r.amount / cur.discAmount) * 100) : 0}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-gray-900 text-[12px] font-bold text-gray-900">
                      <td className="px-3 py-3">All discounts</td>
                      <td />
                      <td className="px-3 py-3 text-right tabular-nums">{cur.discTickets.toLocaleString()}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{formatMoney(cur.discAmount)}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{pctOfGross(cur.discAmount)}% of gross</td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title="Refunds by Reason"
            subtitle="From the refund ledger — reasons are captured on the Refunds screen, and only completed refunds moved money"
          >
            {cur.refundStats.completedCount === 0 ? (
              <p className="py-8 text-center text-sm text-gray-400">
                {cur.refundStats.openCount > 0
                  ? `${cur.refundStats.openCount} refund${cur.refundStats.openCount === 1 ? '' : 's'} requested (${currency(cur.refundStats.openAmount)}) — none finalized, so no money out yet.`
                  : 'No refunds were raised through the Refunds screen in this window.'}
              </p>
            ) : (
              <div className="-mx-1 overflow-x-auto">
                <table className="w-full table-fixed border-collapse text-sm" style={{ minWidth: NAME_COL_W + NUM_COL_W + MONEY_COL_W + MONEY_COL_W }}>
                  <colgroup>
                    <col style={{ width: NAME_COL_W }} />
                    <col style={{ width: NUM_COL_W }} />
                    <col style={{ width: MONEY_COL_W }} />
                    <col style={{ width: MONEY_COL_W }} />
                  </colgroup>
                  <thead>
                    <tr className="border-b border-gray-200 bg-black text-[11px] font-bold uppercase tracking-wide text-gray-100">
                      <th className="px-3 py-2.5 text-left">Reason</th>
                      <th className="px-3 py-2.5 text-right">Refunds</th>
                      <th className="px-3 py-2.5 text-right">Amount</th>
                      <th className="px-3 py-2.5 text-right">% of Refunds</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {cur.refundStats.byReason.map((r) => (
                      <tr key={r.reason} className="hover:bg-gray-50">
                        <td className="px-3 py-2.5 font-semibold text-gray-900">{REFUND_REASON_LABEL[r.reason]}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{r.count.toLocaleString()}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-900">{formatMoney(r.amount)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-500">
                          {cur.refundStats.completedAmount ? Math.round((r.amount / cur.refundStats.completedAmount) * 100) : 0}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-gray-900 text-[12px] font-bold text-gray-900">
                      <td className="px-3 py-3">Completed</td>
                      <td className="px-3 py-3 text-right tabular-nums">{cur.refundStats.completedCount}</td>
                      <td className="px-3 py-3 text-right tabular-nums">{formatMoney(cur.refundStats.completedAmount)}</td>
                      <td className="px-3 py-3 text-right text-[11px] font-semibold text-gray-500">
                        {[
                          cur.refundStats.openCount > 0 ? `${cur.refundStats.openCount} open · ${currency(cur.refundStats.openAmount)}` : '',
                          cur.refundStats.rejectedCount > 0 ? `${cur.refundStats.rejectedCount} rejected, never counted` : '',
                        ]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </Panel>

          <Panel
            title="Who Reduced What"
            subtitle="Discounts attribute to the cashier stamped on the ticket; reversals to the staff who ran them. Blanks are records from before names were stamped."
          >
            {staffRows.length === 0 ? (
              <p className="py-8 text-center text-sm text-gray-400">No discounts and no reversals in this window.</p>
            ) : (
              <div className="-mx-1 overflow-x-auto">
                <table className="w-full table-fixed border-collapse text-sm" style={{ minWidth: NAME_COL_W + NUM_COL_W + MONEY_COL_W + NUM_COL_W + MONEY_COL_W }}>
                  <colgroup>
                    <col style={{ width: NAME_COL_W }} />
                    <col style={{ width: NUM_COL_W }} />
                    <col style={{ width: MONEY_COL_W }} />
                    <col style={{ width: NUM_COL_W }} />
                    <col style={{ width: MONEY_COL_W }} />
                  </colgroup>
                  <thead>
                    <tr className="border-b border-gray-200 bg-black text-[11px] font-bold uppercase tracking-wide text-gray-100">
                      <th className="px-3 py-2.5 text-left">Staff</th>
                      <th className="px-3 py-2.5 text-right">Disc. Tickets</th>
                      <th className="px-3 py-2.5 text-right">Value Off</th>
                      <th className="px-3 py-2.5 text-right">Reversals</th>
                      <th className="px-3 py-2.5 text-right">Value Reversed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {staffRows.map((r) => (
                      <tr key={r.staff || 'unrecorded'} className="hover:bg-gray-50">
                        <td className="px-3 py-2.5 font-semibold text-gray-900">
                          {r.staff || <span className="italic font-normal text-gray-400">Unrecorded</span>}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{r.discTickets || <span className="text-gray-300">—</span>}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-900">{r.discAmount ? formatMoney(r.discAmount) : <span className="text-gray-300">—</span>}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{r.revTickets || <span className="text-gray-300">—</span>}</td>
                        <td className={cn('px-3 py-2.5 text-right tabular-nums', r.revAmount ? 'text-red-600' : 'text-gray-300')}>
                          {r.revAmount ? formatMoney(r.revAmount) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
