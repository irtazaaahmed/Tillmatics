'use client';

/**
 * The admin Overview — a restaurant owner's finance board, tiered in the order the questions come:
 *
 *   money in / money out  →  what it cost to sell  →  where the money went
 *   →  what the menu did  →  what needs attention now
 *
 * Nothing on this board is seeded, sampled or simulated: every tile is derived from `pos:orders`,
 * the expense ledger, the stock register, the refund ledger and the shift records on this device,
 * through the same pure rollups the report screens use (`lib/finance-rollup`,
 * `lib/report-queries`, `lib/overview-metrics`). A figure the records cannot support prints as a
 * dash with its reason — which is why the delivery tile has no map and the margin band has no
 * forecast. The fixture delivery map that used to sit here is deleted, not moved.
 */

import { useEffect, useMemo, useState } from 'react';
import { useExpenses, useInventoryItems, useInventoryLocations, useSuppliers, useTransactions } from '@/lib/inventory-store';
import { businessDateOf, usePosNotifications, usePosOrders } from '@/lib/pos-store';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';
import { rollupByDay, sumRows, windowDays } from '@/lib/finance-rollup';
import { usedBytes } from '@/lib/backup-store';
import { RANGE_OPTIONS, type RangeId } from '@/lib/dashboard-filters';
import { dayShort } from '@/lib/expense-model';
import MenuQuadrantsCard from '@/components/admin/menu-quadrants-card';
import { MoneyStrip } from './money-strip';
import { CashPositionCard, CostOfSalesCard, ReductionsCard } from './margin-band';
import {
  ChannelMixCard,
  ExpenseBreakdownCard,
  FinancialOverviewCard,
  OrderTrendCard,
  PaymentDistributionCard,
} from './money-charts';
import { BusinessInsightsCard, TopSellingDishesCard } from './menu-insights';
import { ChannelCounts, NotificationsCard, OrderStatusCard, ReorderQueueCard, StockMovementsCard, StorageDial } from './ops-cards';
import { DeliveryPanel, KitchenNowCard, NeedsYouCard } from './housekeeping-rail';
import { TierHeading } from './shell';

const Grid = ({ name, children }: { name: string; children: React.ReactNode }) => (
  <div data-overview-grid={name} className="grid grid-cols-12 gap-3">{children}</div>
);

export default function OverviewDashboard({ range = '7d' }: { range?: RangeId }) {
  const orders = usePosOrders();
  const expenses = useExpenses();
  const items = useInventoryItems();
  const txns = useTransactions();
  const locations = useInventoryLocations();
  const suppliers = useSuppliers();
  const notifications = usePosNotifications();

  /** Live localStorage footprint, re-measured whenever a packed store changes. */
  const [storageUsed, setStorageUsed] = useState<number | null>(null);
  useEffect(() => {
    setStorageUsed(usedBytes());
  }, [orders, expenses, items]);

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const startOffset = opt.type === 'range' ? opt.startOffset - 1 : opt.startOffset;
  const endOffset = opt.type === 'range' ? 0 : opt.endOffset;
  const days = useMemo(() => windowDays(startOffset, endOffset), [startOffset, endOffset]);
  const inWindow = useMemo(() => new Set(days), [days]);
  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  const rows = useMemo(() => rollupByDay(days, live, expenses, PAYROLL_EXPENSE_PREFIX), [days, live, expenses]);
  const totals = useMemo(() => sumRows(rows), [rows]);
  const previous = useMemo(() => {
    const span = days.length;
    return sumRows(rollupByDay(windowDays(startOffset + span, endOffset + span), live, expenses, PAYROLL_EXPENSE_PREFIX));
  }, [days.length, live, expenses, startOffset, endOffset]);

  const lineCount = useMemo(() => expenses.filter((e) => inWindow.has(e.date)).length, [expenses, inWindow]);
  const today = businessDateOf(Date.now());

  return (
    <div className="flex min-h-full flex-col gap-6">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl border border-gray-200 bg-white px-4 py-2.5 shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
        <span className="text-[13px] font-semibold text-black dark:text-white">{dayShort(today)}</span>
        <span className="text-[11px] text-gray-400">
          {opt.label} · {days.length} {days.length === 1 ? 'day' : 'days'} · {totals.tickets} ticket
          {totals.tickets === 1 ? '' : 's'}
        </span>
        <span className="ml-auto text-[11px] text-gray-400">
          Every figure is derived from the records on this device. A dash means the records do not say.
        </span>
      </div>

      <section data-overview-tier="money" className="grid gap-3">
        <TierHeading title="Money in, money out" note="Same rollups as the Financials report · cancelled tickets excluded" />
        <MoneyStrip totals={totals} previous={previous} lineCount={lineCount} rangeLabel={opt.label} />
      </section>

      <section data-overview-tier="cost" className="grid gap-3">
        <TierHeading title="What it cost to sell" note="A measured ratio is never mixed with an estimated one" />
        <Grid name="cost">
          <CostOfSalesCard inWindow={inWindow} days={days} totals={totals} />
          <ReductionsCard live={live} inWindow={inWindow} />
          <CashPositionCard />
        </Grid>
      </section>

      <section data-overview-tier="channels" className="grid gap-3">
        <TierHeading title="Where the money went" note="Daily sales against expenses, then the tenders and categories behind them" />
        <Grid name="channels">
          <FinancialOverviewCard rows={rows} rangeLabel={opt.label} className="col-span-12 xl:col-span-6" />
          <OrderTrendCard rows={rows} rangeLabel={opt.label} className="col-span-12 xl:col-span-6" />
          <PaymentDistributionCard orders={orders} inWindow={inWindow} className="col-span-12 xl:col-span-6" />
          <ExpenseBreakdownCard expenses={expenses} inWindow={inWindow} totals={totals} className="col-span-12 md:col-span-6 xl:col-span-6" />
        </Grid>
      </section>

      <section data-overview-tier="menu" className="grid gap-3">
        <TierHeading title="What the menu did" note="Ranked by the tickets that ordered it, not the plates on those tickets" />
        <Grid name="menu">
          <TopSellingDishesCard orders={orders} inWindow={inWindow} rangeLabel={opt.label} className="col-span-12 md:col-span-6 xl:col-span-4" />
          <BusinessInsightsCard orders={orders} inWindow={inWindow} rangeLabel={opt.label} className="col-span-12 md:col-span-6 xl:col-span-4" />
          <MenuQuadrantsCard range={range} className="col-span-12 xl:col-span-4" />
        </Grid>
      </section>

      <section data-overview-tier="needs" className="grid gap-3">
        <TierHeading title="Needs you" note="Service state and housekeeping, below the money on purpose" />
        <Grid name="needs">
          <NeedsYouCard range={range} className="col-span-12 md:col-span-6 xl:col-span-4" />
          <KitchenNowCard orders={orders} inWindow={inWindow} className="col-span-12 md:col-span-6 xl:col-span-4" />
          <DeliveryPanel orders={orders} inWindow={inWindow} className="col-span-12 md:col-span-6 xl:col-span-4" />
          <OrderStatusCard orders={orders} inWindow={inWindow} className="col-span-12 md:col-span-6 xl:col-span-4" />
          <ChannelCounts orders={live} inWindow={inWindow} className="col-span-12 md:col-span-6 xl:col-span-4" />
          <StorageDial used={storageUsed} className="col-span-12 md:col-span-6 xl:col-span-4" />
          <StockMovementsCard txns={txns} inWindow={inWindow} locations={locations} className="col-span-12 xl:col-span-6" />
          <ReorderQueueCard items={items} suppliers={suppliers} className="col-span-12 xl:col-span-6" />
          <ChannelMixCard orders={orders} inWindow={inWindow} className="col-span-12 md:col-span-6 xl:col-span-5" />
          <NotificationsCard notifications={notifications} className="col-span-12 md:col-span-6 xl:col-span-7" />
        </Grid>
      </section>
    </div>
  );
}
