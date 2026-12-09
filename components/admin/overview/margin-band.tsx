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
import { givenBackOf, refundSummary, type FinanceDayRow } from '@/lib/finance-rollup';
import { bucketForLine, foodCostSplit, movementRows, normLineName } from '@/lib/report-queries';
import { recipeFor, useInventoryItems, useRecipes, useTransactions } from '@/lib/inventory-store';
import { useOpenShift, salesForShift, expectedCashOf } from '@/lib/shift-store';
import { marginRatios } from '@/lib/overview-metrics';
import { StatCard } from '@/components/reports/report-ui';
import { OverviewTabLink, CardFrame, CardLink, DASH, RatioCell, formatKpiMoney, OverviewStat } from './shell';

type Totals = Omit<FinanceDayRow, 'day'>;

const money = (n: number) => (n ? formatMoney(n) : DASH);

/* ------------------------------- cost of sales ------------------------------ */

export function CostOfSalesCard({ inWindow, days, totals, className = "col-span-12 @6xl:col-span-6" }: { inWindow: Set<string>; days: string[]; totals: Totals; className?: string }) {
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
      title={<OverviewTabLink tab="rpt-foodcost">Cost of sales</OverviewTabLink>}
      sub={
        bookedCost
          ? `Booked stock cost · ${formatMoney(bookedCost)}`
          : 'No stock draw recorded'
      }
      right={<CardLink tab="rpt-foodcost">Food cost report</CardLink>}
      className={`min-h-[352px] ${className}`}
      bodyClassName="@container grid flex-1 grid-rows-[1fr_auto_1fr] gap-3 p-4"
    >
      <div className="grid auto-rows-fr grid-cols-2 gap-2 @lg:grid-cols-4">
        <CostStat
          label="Food cost"
          value={split.pct === null ? DASH : `${split.pct.toFixed(1)}%`}
          hint={split.pct === null ? 'No stock draw' : 'of mapped sales'}
          tone={split.pct === null ? 'neutral' : split.pct > 35 ? 'bad' : split.pct > 30 ? 'warn' : 'good'}
        />
        <CostStat
          label="Labour"
          value={margins.labourPct === null ? DASH : `${margins.labourPct.toFixed(1)}%`}
          hint={payrollPosted ? (margins.labourPct === null ? 'No sales recorded' : '% of gross sales') : 'No payroll posted'}
          tone={margins.labourPct === null ? 'neutral' : margins.labourPct > 30 ? 'bad' : margins.labourPct > 25 ? 'warn' : 'good'}
        />
        <CostStat
          label="Prime cost"
          value={margins.primeCostPct === null ? DASH : `${margins.primeCostPct.toFixed(1)}%`}
          hint={margins.primeCostPct === null ? "Needs food & labour" : "Food + labour"}
          tone={margins.primeCostPct === null ? 'neutral' : margins.primeCostPct > 65 ? 'bad' : margins.primeCostPct > 60 ? 'warn' : 'good'}
        />
        <CostStat
          label="Gross margin"
          value={margins.grossMarginPct === null ? DASH : `${margins.grossMarginPct.toFixed(1)}%`}
          hint={margins.grossMarginPct === null ? "Needs prime cost" : "100% less prime cost"}
          tone={margins.grossMarginPct === null ? 'neutral' : margins.grossMarginPct < 35 ? 'warn' : 'good'}
        />
      </div>

      {/* The disclosure that keeps the food percentage honest: how much of the window's revenue
          the ratio is even allowed to speak about. */}
      <p className="text-xs font-semibold text-foreground">Sales coverage</p>
      <div className="grid auto-rows-fr grid-cols-2 gap-2 @lg:grid-cols-4">
        <CoverageSlice label="Books a draw" amount={split.mappedRevenue} pct={share(split.mappedRevenue)} />
        <CoverageSlice label="No recipe / stock link" amount={split.unmappedRevenue} pct={share(split.unmappedRevenue)} />
        <CoverageSlice label="Deal lines" amount={split.dealRevenue} pct={share(split.dealRevenue)} />
        <CoverageSlice label="Total sales" amount={coverageBase} pct={share(coverageBase)} />
      </div>
    </CardFrame>
  );
}

const costValueColors = {
  neutral: 'text-gray-900',
  good: 'text-emerald-600',
  warn: 'text-amber-600',
  bad: 'text-red-600',
};

function CostStat({ tone, ...stat }: Pick<React.ComponentProps<typeof StatCard>, 'label' | 'value' | 'hint'> & { tone: keyof typeof costValueColors }) {
  return <StatCard {...stat} delta="" positive={false} compact className="justify-between shadow-none!" valueClassName={costValueColors[tone]} />;
}

function CoverageSlice({ label, amount, pct }: { label: string; amount: number; pct: string }) {
  return <StatCard label={label} value={formatKpiMoney(amount)} hint={pct} delta="" positive={false} compact className="justify-between shadow-none!" />;
}

/* ------------------------------- given back --------------------------------- */

export function ReductionsCard({ live, inWindow, className }: { live: PosOrder[]; inWindow: Set<string>; className: string }) {
  const refunds = usePosRefunds();

  const data = useMemo(() => {
    const windowed = refunds.filter((r) => inWindow.has(businessDateOf(r.createdAt)));
    const reversed = live.filter((o) => inWindow.has(businessDateOf(o.createdAt)) && (o.reversalAmount || 0) > 0);
    return {
      stats: refundSummary(windowed),
      reversals: reversed.reduce((s, o) => s + givenBackOf(o), 0),
      reversalTickets: reversed.length,
      ledgerOnly: refunds.length !== windowed.length,
    };
  }, [refunds, live, inWindow]);

  const s = data.stats;
  return (
    <CardFrame
      title={<OverviewTabLink tab="refunds">Money given back</OverviewTabLink>}
      sub={data.ledgerOnly ? 'Lifetime refunds · period reversals' : 'Refunds & reversals'}
      right={<CardLink tab="refunds">Refunds</CardLink>}
      className={`min-h-[352px] ${className}`}
      bodyClassName="@container flex flex-1 flex-col gap-3 px-4 py-3"
    >
      <div className="grid flex-1 auto-rows-fr grid-cols-2 gap-2">
        <OverviewStat label="Refunded" value={formatKpiMoney(s.completedAmount)} hint={`${s.completedCount} completed`} tone={s.completedAmount ? 'warn' : 'neutral'} />
        <OverviewStat
          label="Reversed"
          value={formatKpiMoney(data.reversals)}
          hint={`${data.reversalTickets} ticket${data.reversalTickets === 1 ? '' : 's'}`}
          tone={data.reversals ? 'warn' : 'neutral'}
        />
        <OverviewStat label="Awaiting money" value={formatKpiMoney(s.openAmount)} hint={`${s.openCount} open`} tone={s.openCount ? 'bad' : 'neutral'} />
        <OverviewStat label="Rejected" value={String(s.rejectedCount)} hint="No payout" tone="neutral" />
      </div>
    </CardFrame>
  );
}

/* ------------------------------ cash position ------------------------------- */

export function CashPositionCard({ className }: { className: string }) {
  const shift = useOpenShift();
  const orders = usePosOrders();

  const sales = useMemo(() => (shift ? salesForShift(orders, shift) : null), [shift, orders]);
  const expected = shift && sales ? expectedCashOf(shift.openingFloat, sales.cash, shift.movements) : null;
  const payouts = shift ? shift.movements.filter((m) => m.type === 'payout').reduce((s, m) => s + m.amount, 0) : 0;

  if (!shift || !sales) {
    return (
      <CardFrame
        title={<OverviewTabLink tab="register-cashup">Cash in the till</OverviewTabLink>}
        sub="Current shift"
        className={className}
        bodyClassName="@container flex flex-1 flex-col gap-3 px-4 py-3"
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
      title={<OverviewTabLink tab="register-cashup">Cash in the till</OverviewTabLink>}
      sub={`${shift.number} · ${shift.cashierName ?? shift.cashier}`}
      right={<CardLink tab="register-cashup">Cash up</CardLink>}
      className={className}
      bodyClassName="@container flex flex-1 flex-col gap-3 px-4 py-3"
    >
      <div className="grid flex-1 auto-rows-fr grid-cols-2 gap-2">
        <OverviewStat label="Expected drawer" value={money(expected ?? 0)} hint="float + cash sales − movements" />
        <OverviewStat label="Cash taken" value={money(sales.cash)} hint={`${sales.orderCount} paid tickets`} />
        <OverviewStat label="Card + online" value={money(sales.card + sales.online)} hint="settled on this shift" />
        <OverviewStat label="Paid out" value={money(payouts)} hint={`${shift.movements.length} movement${shift.movements.length === 1 ? '' : 's'} logged`} tone={payouts ? 'warn' : 'neutral'} />
      </div>
    </CardFrame>
  );
}
