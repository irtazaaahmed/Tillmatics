'use client';

import { useEffect, useMemo, useState } from 'react';
import { useExpenses, useInventoryItems } from '@/lib/inventory-store';
import { usePosCatalogProducts } from '@/lib/pos-products';
import { usePosNotifications, usePosOrders } from '@/lib/pos-store';
import { PAYROLL_EXPENSE_PREFIX } from '@/lib/staff-store';
import { rollupByDay, sumRows, windowDays } from '@/lib/finance-rollup';
import { usedBytes } from '@/lib/backup-store';
import { RANGES, RANGE_OPTIONS, type RangeId } from '@/lib/dashboard-filters';
import { TierHeading } from './shell';
import { OverviewGrid as Grid } from './layout-editor';
import './overview-layout.css';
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


export default function OverviewDashboard({ range = '7d', onRangeChange }: { range?: RangeId; onRangeChange?: (r: RangeId) => void }) {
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

  const activeRangeId = RANGES.some((r) => r.id === range) ? range : RANGES[0]?.id;

  return (
    <div className="overview-dashboard @container mx-auto flex h-full min-h-0 w-full min-w-0 max-w-[1680px] flex-col gap-[21px] overflow-hidden">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="min-w-0">
          <h1 className="text-base font-semibold text-gray-900">Business overview</h1>
          <p className="text-xs text-gray-500">{opt.label} · compared with previous {days.length} day(s)</p>
        </div>
        {onRangeChange && (
          <div role="tablist" aria-label="Period" className="scrollbar-hide flex max-w-full items-center gap-1 overflow-x-auto rounded-full bg-gray-100 p-1">
            {RANGES.map((r) => (
              <button
                key={r.id}
                type="button"
                role="tab"
                aria-selected={r.id === activeRangeId}
                onClick={() => onRangeChange(r.id)}
                className={`whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-semibold ${r.id === activeRangeId ? 'bg-black text-white' : 'text-gray-600 hover:text-black'}`}
              >
                {r.label}
              </button>
            ))}
          </div>
        )}
      </div>
      <section data-overview-tier="money" aria-label="Key metrics" className="relative grid shrink-0 min-w-0 gap-3">
        <MoneyStrip totals={totals} previous={previous} lineCount={lineCount} rangeLabel={opt.label} />
      </section>

      <div className="overview-scroll-content scrollbar-hide flex min-h-0 flex-1 flex-col gap-4 pb-3 overflow-y-auto pt-1 [&>section]:shrink-0 [&>div]:shrink-0">
        <section aria-label="Sales and costs" className="min-w-0">
          <TierHeading>Sales &amp; costs</TierHeading>
          <Grid name="overview-sales-costs">
            <FinancialOverviewCard key="FinancialOverviewCard" rows={rows} rangeLabel={opt.label} className="col-span-12 @3xl:col-span-6 @6xl:col-span-8 h-[304px] min-h-[304px] max-h-[304px]" />
            <CostOfSalesCard key="CostOfSalesCard" inWindow={inWindow} days={days} totals={totals} className="col-span-12 @3xl:col-span-6 @6xl:col-span-4 h-[304px] min-h-[304px] max-h-[304px]" />
          </Grid>
        </section>

        <section aria-label="Performance" className="min-w-0">
          <TierHeading>Performance</TierHeading>
          <PerformanceSummary orders={orders} days={days} previousDays={previousDays} totals={totals} previous={previous} />
        </section>

        <section data-overview-tier="channels" aria-label="Orders and payments" className="min-w-0">
          <TierHeading>Orders &amp; payments</TierHeading>
          <Grid name="overview-orders">
            <OrderTrendCard key="OrderTrendCard" rows={rows} rangeLabel={opt.label} className="col-span-12 @3xl:col-span-12 @6xl:col-span-6 h-[304px] min-h-[304px] max-h-[304px]" />
            <PaymentDistributionCard key="PaymentDistributionCard" orders={orders} inWindow={inWindow} className="col-span-12 @3xl:col-span-6 @6xl:col-span-3 h-[304px] min-h-[304px] max-h-[304px]" />
            <ChannelMixCard key="ChannelMixCard" orders={orders} inWindow={inWindow} className="col-span-12 @3xl:col-span-6 @6xl:col-span-3 h-[304px] min-h-[304px] max-h-[304px]" />
          </Grid>
        </section>

        <section data-overview-tier="menu" aria-label="Menu and cash" className="min-w-0">
          <TierHeading>Menu &amp; cash position</TierHeading>
          <Grid name="overview-menu">
            <TopSellingDishesCard key="TopSellingDishesCard" orders={orders} products={products} inWindow={inWindow} rangeLabel={opt.label} className="col-span-12 @3xl:col-span-12 @6xl:col-span-5 h-[272px] min-h-[272px] max-h-[272px]" />
            <BusinessInsightsCard key="BusinessInsightsCard" orders={orders} inWindow={inWindow} rangeLabel={opt.label} className="col-span-12 @3xl:col-span-6 @6xl:col-span-4 h-[272px] min-h-[272px] max-h-[272px]" />
            <CashPositionCard key="CashPositionCard" className="col-span-12 @3xl:col-span-6 @6xl:col-span-3 h-[272px] min-h-[272px] max-h-[272px]" />
          </Grid>
        </section>

        <OverviewDecisionStrip />

        <section aria-label="Inventory and alerts" className="min-w-0">
          <TierHeading>Inventory &amp; alerts</TierHeading>
          <Grid name="overview-alerts">
            <ReorderQueueCard key="ReorderQueueCard" items={items} className="col-span-12 @3xl:col-span-12 @6xl:col-span-6 h-[304px] min-h-[304px] max-h-[304px]" />
            <NeedsYouCard key="NeedsYouCard" range={range} className="col-span-12 @3xl:col-span-6 @6xl:col-span-3 h-[304px] min-h-[304px] max-h-[304px]" />
            <NotificationsCard key="NotificationsCard" notifications={notifications} className="col-span-12 @3xl:col-span-6 @6xl:col-span-3 h-[304px] min-h-[304px] max-h-[304px]" />
          </Grid>
        </section>

        <section aria-label="Service and delivery" className="min-w-0">
          <TierHeading>Service floor &amp; delivery</TierHeading>
          <Grid name="overview-service">
            <ServiceFloorCard key="ServiceFloorCard" className="col-span-12 @3xl:col-span-6 @6xl:col-span-8 h-[272px] min-h-[272px] max-h-[272px]" />
            <DeliveryPanel key="DeliveryPanel" orders={orders} inWindow={inWindow} className="col-span-12 @3xl:col-span-6 @6xl:col-span-4 h-[272px] min-h-[272px] max-h-[272px]" />
          </Grid>
        </section>

        <section aria-label="Order status and resources" className="min-w-0">
          <TierHeading>Order status &amp; resources</TierHeading>
          <Grid name="overview-main">
            <OrderStatusCard key="OrderStatusCard" orders={orders} inWindow={inWindow} className="col-span-12 @3xl:col-span-12 @6xl:col-span-5 h-[272px] min-h-[272px] max-h-[272px]" />
            <ReductionsCard key="ReductionsCard" live={live} inWindow={inWindow} className="col-span-12 @3xl:col-span-6 @6xl:col-span-4 h-[272px] min-h-[272px] max-h-[272px]" />
            <StorageDial key="StorageDial" used={storageUsed} className="col-span-12 @3xl:col-span-6 @6xl:col-span-3 h-[272px] min-h-[272px] max-h-[272px]" />
          </Grid>
        </section>

      </div>
    </div>
  );
}
