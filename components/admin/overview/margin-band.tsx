'use client';

/**
 * Tier 2 — what it cost to make the money in Tier 1.
 *
 * Three cards, and the discipline of the band is one rule: **a measured figure is never mixed
 * with an estimated one.** Food cost only exists over the revenue that actually books a stock
 * draw (`foodCostSplit` returns `pct: null` when none does); labour only exists once a payroll
 * run has posted expense lines; prime cost and gross margin therefore stay a dash until both
 * halves are real. Each dash carries the reason next to it.
 */

import { useMemo } from 'react';
import { ShieldAlert } from 'lucide-react';
import { usePosOrders, usePosRefunds, businessDateOf, formatMoney, type PosOrder } from '@/lib/pos-store';
import { givenBackOf, reductionsByStaff, refundSummary, type FinanceDayRow } from '@/lib/finance-rollup';
import { bucketForLine, foodCostSplit, movementRows, normLineName } from '@/lib/report-queries';
import { recipeFor, useInventoryItems, useRecipes, useTransactions } from '@/lib/inventory-store';
import { useOpenShift, salesForShift, expectedCashOf } from '@/lib/shift-store';
import { marginRatios } from '@/lib/overview-metrics';
import { CardFrame, CardLink, DASH, RatioCell, formatKpiMoney } from './shell';

type Totals = Omit<FinanceDayRow, 'day'>;

const money = (n: number) => (n ? formatMoney(n) : DASH);

/* ------------------------------- cost of sales ------------------------------ */

export function CostOfSalesCard({ inWindow, days, totals }: { inWindow: Set<string>; days: string[]; totals: Totals }) {
  const orders = usePosOrders();
  const items = useInventoryItems();
  const recipes = useRecipes();
  const txns = useTransactions();

  const { split, bookedCost } = useMemo(() => {
    const live = orders.filter((o) => o.status !== 'CANCELLED' && inWindow.has(businessDateOf(o.createdAt)));
    const purchasable = new Set(items.filter((i) => i.itemType === 'Purchasable').map((i) => normLineName(i.name)));
    const isMapped = (key: string, variant?: string) => Boolean(recipeFor(recipes, key, variant)) || purchasable.has(key);
    const lines = live.flatMap((o) =>
      (o.items ?? []).map((l) => ({
        revenue: l.total ?? (l.price || 0) * (l.quantity || 0),
        units: l.quantity || 0,
        bucket: bucketForLine(l, isMapped),
      })),
    );
    const cost = movementRows(txns, days).reduce((s, m) => s + m.consumed, 0);
    return { split: foodCostSplit(lines, cost), bookedCost: cost };
  }, [orders, items, recipes, txns, inWindow, days]);

  /** A posted payroll run writes exactly one prefixed expense line per finalized run, so the
   *  prefix is the difference between "labour is free this week" and "nobody has run payroll". */
  const payrollPosted = totals.payroll > 0;
  const margins = marginRatios({ gross: totals.gross, payroll: totals.payroll, payrollPosted, foodCostPct: split.pct });
  const coverageBase = split.totalRevenue;
  const share = (n: number) => (coverageBase ? `${Math.round((n / coverageBase) * 100)}%` : DASH);

  return (
    <CardFrame
      title="Cost of sales"
      sub={
        bookedCost
          ? `FIFO draw booked by the stock register on this device · ${formatMoney(bookedCost)}`
          : 'No stock draw booked by the register on this device yet'
      }
      right={<CardLink tab="rpt-foodcost">Food cost report</CardLink>}
      className="col-span-12 xl:col-span-6"
      bodyClassName="px-4 py-3"
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
        <RatioCell
          label="Food cost"
          value={split.pct === null ? DASH : `${split.pct.toFixed(1)}%`}
          hint={split.pct === null ? 'no sold line books a stock draw yet' : 'of mapped sales'}
          tone={split.pct === null ? 'neutral' : split.pct > 35 ? 'bad' : split.pct > 30 ? 'warn' : 'good'}
        />
        <RatioCell
          label="Labour"
          value={margins.labourPct === null ? DASH : `${margins.labourPct.toFixed(1)}%`}
          hint={payrollPosted ? 'of gross sales, posted runs' : 'no payroll run posted'}
          tone={margins.labourPct === null ? 'neutral' : margins.labourPct > 30 ? 'bad' : margins.labourPct > 25 ? 'warn' : 'good'}
        />
        <RatioCell
          label="Prime cost"
          value={margins.primeCostPct === null ? DASH : `${margins.primeCostPct.toFixed(1)}%`}
          hint="food + labour, both measured"
          tone={margins.primeCostPct === null ? 'neutral' : margins.primeCostPct > 65 ? 'bad' : margins.primeCostPct > 60 ? 'warn' : 'good'}
        />
        <RatioCell
          label="Gross margin"
          value={margins.grossMarginPct === null ? DASH : `${margins.grossMarginPct.toFixed(1)}%`}
          hint="100 − prime cost"
          tone={margins.grossMarginPct === null ? 'neutral' : margins.grossMarginPct < 35 ? 'warn' : 'good'}
        />
      </div>

      {/* The disclosure that keeps the food percentage honest: how much of the window's revenue
          the ratio is even allowed to speak about. */}
      <div className="mt-3 grid grid-cols-3 gap-2 border-t border-gray-100 pt-3 dark:border-neutral-800">
        <CoverageSlice label="Books a draw" amount={split.mappedRevenue} pct={share(split.mappedRevenue)} filled />
        <CoverageSlice label="No recipe / stock link" amount={split.unmappedRevenue} pct={share(split.unmappedRevenue)} />
        <CoverageSlice label="Deal lines" amount={split.dealRevenue} pct={share(split.dealRevenue)} />
      </div>
      {margins.reasons.length > 0 && (
        <p className="mt-2 text-[11px] leading-snug text-gray-400">
          Blank ratios: {margins.reasons.join(' · ')}.
        </p>
      )}
    </CardFrame>
  );
}

function CoverageSlice({ label, amount, pct, filled }: { label: string; amount: number; pct: string; filled?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <span className={`h-2 w-2 shrink-0 rounded-sm ${filled ? 'bg-black dark:bg-white' : 'bg-gray-300 dark:bg-neutral-600'}`} />
        <span className="ml-auto text-[11px] font-bold tabular-nums text-gray-500 dark:text-gray-400">{pct}</span>
      </div>
      <p className="mt-1 truncate text-[11px] font-semibold text-black dark:text-white" title={label}>{label}</p>
      <p className="text-[11px] tabular-nums text-gray-400">{formatKpiMoney(amount)}</p>
    </div>
  );
}

/* ------------------------------- given back --------------------------------- */

export function ReductionsCard({ live, inWindow }: { live: PosOrder[]; inWindow: Set<string> }) {
  const refunds = usePosRefunds();

  const data = useMemo(() => {
    const windowed = refunds.filter((r) => inWindow.has(businessDateOf(r.createdAt)));
    const reversed = live.filter((o) => inWindow.has(businessDateOf(o.createdAt)) && (o.reversalAmount || 0) > 0);
    const discounted = live.filter((o) => inWindow.has(businessDateOf(o.createdAt)) && (o.discount?.amount || 0) > 0);
    return {
      stats: refundSummary(windowed),
      reversals: reversed.reduce((s, o) => s + givenBackOf(o), 0),
      reversalTickets: reversed.length,
      staff: reductionsByStaff(discounted, reversed).slice(0, 3),
      ledgerOnly: refunds.length !== windowed.length,
    };
  }, [refunds, live, inWindow]);

  const s = data.stats;
  return (
    <CardFrame
      title="Money given back"
      sub={`Refund ledger${data.ledgerOnly ? ' (lifetime, this device)' : ''} · reversals stamped on tickets`}
      right={<CardLink tab="refunds">Refunds</CardLink>}
      className="col-span-12 md:col-span-6 xl:col-span-3"
      bodyClassName="px-4 py-3"
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <RatioCell label="Refunded" value={formatKpiMoney(s.completedAmount)} hint={`${s.completedCount} completed`} tone={s.completedAmount ? 'warn' : 'neutral'} />
        <RatioCell
          label="Reversed"
          value={formatKpiMoney(data.reversals)}
          hint={`${data.reversalTickets} ticket${data.reversalTickets === 1 ? '' : 's'} unwound`}
          tone={data.reversals ? 'warn' : 'neutral'}
        />
        <RatioCell label="Awaiting money" value={formatKpiMoney(s.openAmount)} hint={`${s.openCount} pending or approved`} tone={s.openCount ? 'bad' : 'neutral'} />
        <RatioCell label="Rejected" value={String(s.rejectedCount)} hint="requested, not paid out" tone="neutral" />
      </div>
      <div className="mt-3 border-t border-gray-100 pt-2 dark:border-neutral-800">
        <p className="text-[11px] font-semibold text-gray-500 dark:text-gray-400">Who took it off</p>
        {data.staff.length === 0 ? (
          <p className="mt-1 text-[11px] text-gray-400">No discounts or reversals in this period</p>
        ) : (
          <ul className="mt-1 space-y-1">
            {data.staff.map((r) => (
              <li key={r.staff || '(unstamped)'} className="flex items-baseline gap-2 text-[12px]">
                <span className="truncate font-medium text-black dark:text-white">{r.staff || 'Unstamped'}</span>
                <span className="ml-auto shrink-0 tabular-nums text-gray-500 dark:text-gray-400">
                  {r.discAmount ? `−${formatKpiMoney(r.discAmount)}` : ''}
                  {r.discAmount && r.revAmount ? ' · ' : ''}
                  {r.revAmount ? `${formatKpiMoney(r.revAmount)} reversed` : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </CardFrame>
  );
}

/* ------------------------------ cash position ------------------------------- */

export function CashPositionCard() {
  const shift = useOpenShift();
  const orders = usePosOrders();

  const sales = useMemo(() => (shift ? salesForShift(orders, shift) : null), [shift, orders]);
  const expected = shift && sales ? expectedCashOf(shift.openingFloat, sales.cash, shift.movements) : null;
  const payouts = shift ? shift.movements.filter((m) => m.type === 'payout').reduce((s, m) => s + m.amount, 0) : 0;

  if (!shift || !sales) {
    return (
      <CardFrame
        title="Cash in the till"
        sub="Drawer of the shift currently open"
        className="col-span-12 md:col-span-6 xl:col-span-3"
        bodyClassName="px-4 py-3"
      >
        <div className="flex items-center gap-2.5 rounded-lg border border-gray-200 bg-gray-50 px-3 py-3 dark:border-neutral-800 dark:bg-neutral-900">
          <ShieldAlert className="h-4 w-4 shrink-0 text-gray-400" />
          <p className="text-[12px] leading-snug text-gray-500 dark:text-gray-400">
            No register shift is open, so there is no drawer to count against. Cash position appears while a
            session is running.
          </p>
        </div>
      </CardFrame>
    );
  }

  return (
    <CardFrame
      title="Cash in the till"
      sub={`${shift.number} · ${shift.cashierName ?? shift.cashier} · opened ${new Date(shift.openedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`}
      right={<CardLink tab="register-cashup">Cash up</CardLink>}
      className="col-span-12 md:col-span-6 xl:col-span-3"
      bodyClassName="px-4 py-3"
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <RatioCell label="Expected drawer" value={money(expected ?? 0)} hint="float + cash sales − movements" />
        <RatioCell label="Cash taken" value={money(sales.cash)} hint={`${sales.orderCount} paid tickets`} />
        <RatioCell label="Card + online" value={money(sales.card + sales.online)} hint="settled on this shift" />
        <RatioCell label="Paid out" value={money(payouts)} hint={`${shift.movements.length} movement${shift.movements.length === 1 ? '' : 's'} logged`} tone={payouts ? 'warn' : 'neutral'} />
      </div>
      <p className="mt-3 text-[11px] leading-snug text-gray-400">
        Expected, not counted — the till is only reconciled when the shift is cashed up.
      </p>
    </CardFrame>
  );
}
