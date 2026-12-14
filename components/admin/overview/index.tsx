'use client';

import { useEffect, useMemo, useState } from 'react';
import { useExpenses, useInventoryItems } from '@/lib/inventory-store';
import { usePosCatalogProducts } from '@/lib/pos-products';
import { usePosNotifications, usePosOrders } from '@/lib/pos-store';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';
import { rollupByDay, sumRows, windowDays } from '@/lib/finance-rollup';
import { usedBytes } from '@/lib/backup-store';
import { RANGE_OPTIONS, type RangeId } from '@/lib/dashboard-filters';
import { OverviewGrid as Grid } from './layout-editor';
import { MoneyStrip } from './money-strip';
import { PerformanceSummary } from './performance-summary';
import { CashPositionCard, CostOfSalesCard, ReductionsCard } from './margin-band';
import {
  ChannelMixCard,
  FinancialOverviewCard,
  OrderTrendCard,
  PaymentDistributionCard,
} from './money-charts';
import { BusinessInsightsCard, TopSellingDishesCard } from './menu-insights';
import { NotificationsCard, OrderStatusCard, ReorderQueueCard, ServiceFloorCard, StorageDial } from './ops-cards';
import { DeliveryPanel, NeedsYouCard } from './housekeeping-rail';
import { OverviewDecisionStrip } from '@/components/shared/decision-panels';

const menuCardClassName = 'col-span-12 @3xl:col-span-6 @5xl:col-span-3 h-[328px] min-h-[328px] max-h-[328px] [&>[data-slot=card-content]]:min-h-0 [&>[data-slot=card-content]]:overflow-y-auto';

export default function OverviewDashboard({ range = '7d' }: { range?: RangeId }) {
  const orders = usePosOrders();
  const products = usePosCatalogProducts();
  const expenses = useExpenses();
  const items = useInventoryItems();
  const notifications = usePosNotifications();

  /** Live localStorage footprint, re-measured cleanly whenever a packed store changes. */
  const [storageUsed, setStorageUsed] = useState<number | null>(null);
  useEffect(() => {
    const id = window.setTimeout(() => setStorageUsed(usedBytes()), 120);
    return () => window.clearTimeout(id);
  }, [orders, expenses, items]);

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const startOffset = opt.type === 'range' ? opt.startOffset - 1 : opt.startOffset;
  const endOffset = opt.type === 'range' ? 0 : opt.endOffset;
  const days = useMemo(() => windowDays(startOffset, endOffset), [startOffset, endOffset]);
  const previousDays = useMemo(() => windowDays(startOffset + days.length, endOffset + days.length), [startOffset, endOffset, days.length]);
  const inWindow = useMemo(() => new Set(days), [days]);
  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  const rows = useMemo(() => rollupByDay(days, live, expenses, PAYROLL_EXPENSE_PREFIX), [days, live, expenses]);
  const totals = useMemo(() => sumRows(rows), [rows]);
  const previous = useMemo(() => {
    return sumRows(rollupByDay(previousDays, live, expenses, PAYROLL_EXPENSE_PREFIX));
  }, [previousDays, live, expenses]);

  const lineCount = useMemo(() => expenses.filter((e) => inWindow.has(e.date)).length, [expenses, inWindow]);

  return (
    <div className="overview-dashboard @container mx-auto flex h-full min-h-0 w-full min-w-0 max-w-[1680px] flex-col gap-3 overflow-hidden">
      <section aria-label="Overview introduction" className="overview-masthead flex shrink-0 flex-wrap items-end justify-between gap-4 px-1 pt-2">
        <div className="min-w-0">
          <p className="overview-eyebrow">Tillmatics / Management brief</p>
          <h2 className="mt-1 text-2xl font-semibold tracking-tight text-foreground sm:text-[28px]">Operating pulse</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">Performance, margin, and service health across your business.</p>
        </div>
        <div className="overview-period-stamp mb-1 flex items-center gap-3">
          <span className="overview-period-mark" aria-hidden="true" />
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Reporting window</p>
            <p className="mt-0.5 text-sm font-semibold text-foreground">{opt.label}</p>
          </div>
        </div>
      </section>
      <section data-overview-tier="money" aria-label="Key metrics" className="relative grid shrink-0 min-w-0 gap-3">
        <MoneyStrip totals={totals} previous={previous} lineCount={lineCount} rangeLabel={opt.label} />
      </section>

      <div className="overview-scroll-content scrollbar-hide flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pt-1 [&>section]:shrink-0 [&>div]:shrink-0">

      <OverviewDecisionStrip />

      <section aria-label="Sales and costs" className="min-w-0">
        <Grid name="overview-sales-costs">
          <CostOfSalesCard key="CostOfSalesCard" inWindow={inWindow} days={days} totals={totals} className="col-span-12 @3xl:col-span-6" />
          <FinancialOverviewCard key="FinancialOverviewCard" rows={rows} rangeLabel={opt.label} className="col-span-12 @3xl:col-span-6" />
        </Grid>
      </section>

      <section aria-label="Performance" className="flex min-w-0 flex-col">
        <PerformanceSummary orders={orders} days={days} previousDays={previousDays} totals={totals} previous={previous} />
      </section>

      <section aria-label="Inventory reorder queue" className="min-w-0">
        <Grid name="overview-alerts">
          <ReorderQueueCard key="ReorderQueueCard" items={items} className={`col-span-12 @3xl:col-span-6 @5xl:col-span-4 h-[300px] min-h-[300px] max-h-[300px]`} />
          <NotificationsCard key="NotificationsCard" notifications={notifications} className={`col-span-12 @3xl:col-span-6 @5xl:col-span-4 h-[300px] min-h-[300px] max-h-[300px]`} />
          <NeedsYouCard key="NeedsYouCard" range={range} className={`col-span-12 @3xl:col-span-6 @5xl:col-span-4 h-[300px] min-h-[300px] max-h-[300px]`} />
        </Grid>
      </section>

      <section data-overview-tier="channels" aria-label="Sales and restaurant priorities" className="min-w-0">
        <Grid name="overview-main">
          <DeliveryPanel key="DeliveryPanel" orders={orders} inWindow={inWindow} className="col-span-12 @3xl:col-span-6 @5xl:col-span-3 h-[300px] min-h-[300px] max-h-[300px]" />
          <OrderStatusCard key="OrderStatusCard" orders={orders} inWindow={inWindow} className="col-span-12 @3xl:col-span-6 @5xl:col-span-3 h-[300px] min-h-[300px] max-h-[300px]" />
          <ReductionsCard key="ReductionsCard" live={live} inWindow={inWindow} className="col-span-12 @3xl:col-span-6 @5xl:col-span-3 h-[300px] min-h-[300px] max-h-[300px]" />
          <StorageDial key="StorageDial" used={storageUsed} className="col-span-12 @3xl:col-span-6 @5xl:col-span-3 h-[300px] min-h-[300px] max-h-[300px]" />
          <PaymentDistributionCard key="PaymentDistributionCard" orders={orders} inWindow={inWindow} className="col-span-12 @3xl:col-span-6 h-[300px] min-h-[300px] max-h-[300px]" />
          <OrderTrendCard key="OrderTrendCard" rows={rows} rangeLabel={opt.label} className="col-span-12 @3xl:col-span-6" />
          <ServiceFloorCard key="ServiceFloorCard" className="col-span-12" />
        </Grid>
      </section>

      <section data-overview-tier="menu" aria-label="Menu performance" className="min-w-0">
        <Grid name="overview-menu">
          <TopSellingDishesCard key="TopSellingDishesCard" orders={orders} products={products} inWindow={inWindow} rangeLabel={opt.label} className={menuCardClassName} />
          <BusinessInsightsCard key="BusinessInsightsCard" orders={orders} inWindow={inWindow} rangeLabel={opt.label} className={menuCardClassName} />
          <CashPositionCard key="CashPositionCard" className={menuCardClassName} />
          <ChannelMixCard key="ChannelMixCard" orders={orders} inWindow={inWindow} className={menuCardClassName} />
        </Grid>
      </section>

      </div>
    </div>
  );
}
