'use client';

/**
 * Tier 4 — the menu. Two cards, both reading the same windowed ticket set through the
 * tested derivations in `lib/overview-metrics`; nothing here recomputes a rupee.
 *
 * Read-only by design: the board displays what the till recorded on this device, and every
 * write (marking, navigating, cashing up) belongs to the tab the `CardLink` jumps to.
 */

import { useMemo } from 'react';
import type { CatalogProduct } from '@/lib/pos-products';
import { type PosOrder, businessDateOf } from '@/lib/pos-store';
import {
  categorySales,
  peakHour,
  normName,
  salesByHour,
  topDishes,
  type DishRow,
} from '@/lib/overview-metrics';
import { OverviewTabLink, CardFrame, CardLink, formatKpiMoney } from './shell';

/* ------------------------------ top selling dishes ---------------------------- */

export function TopSellingDishesCard({
  orders,
  products,
  inWindow,
  rangeLabel,
  className = 'xl:col-span-4',
}: {
  orders: PosOrder[];
  products: CatalogProduct[];
  inWindow: Set<string>;
  rangeLabel: string;
  className?: string;
}) {
  const dishes = useMemo(() => {
    const catalogNames = new Set(products.map((product) => normName(product.name)));
    return topDishes(orders, inWindow, Infinity).filter((dish) => catalogNames.has(dish.key)).slice(0, 5);
  }, [orders, inWindow, products]);
  return (
    <CardFrame
      title={<OverviewTabLink tab="rpt-items">Top Selling Dishes</OverviewTabLink>}
      sub={`By tickets · ${rangeLabel}`}
      right={<CardLink tab="menu-engineering">Menu engineering</CardLink>}
      className={className}
      bodyClassName={dishes.length === 0 ? "grid flex-1 place-items-center px-4 py-6" : "flex-1 px-3 py-3"}
    >
      {dishes.length === 0 ? (
        <p className="text-center text-[11px] text-gray-400">No dishes ordered</p>
      ) : (
        <ol className="space-y-1.5">
          {dishes.map((d, i) => (
            <DishLine key={d.key} dish={d} rank={i + 1} />
          ))}
        </ol>
      )}
    </CardFrame>
  );
}

/** The count that leads is tickets, not plates — the same "how many tables wanted it" the
 *  derivation ranks on, so the figure the owner sees and the order of the list agree. */
function DishLine({ dish, rank }: { dish: DishRow; rank: number }) {
  return (
    <li className={`flex min-w-0 items-center gap-2.5 rounded-lg border px-2.5 py-2 ${rank === 1 ? "border-border bg-card" : "border-border/70 bg-card"}`}>
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-muted text-[11px] font-semibold tabular-nums text-muted-foreground">{rank}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12px] leading-snug font-semibold text-foreground" title={dish.name}>{dish.name}</p>
        <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">{dish.tickets} {dish.tickets === 1 ? "Order" : "Orders"}</p>
        {dish.variants.length > 1 && (
          <p className="truncate text-[11px] text-gray-400">{dish.variants.join(' · ')}</p>
        )}
      </div>
      <span className="shrink-0 text-right text-[12px] font-semibold tabular-nums text-foreground">
        {formatKpiMoney(dish.revenue)}
      </span>
    </li>
  );
}

/* ------------------------------- business insights ---------------------------- */

export function BusinessInsightsCard({
  orders,
  inWindow,
  rangeLabel,
  className = 'xl:col-span-5',
}: {
  orders: PosOrder[];
  inWindow: Set<string>;
  rangeLabel: string;
  className?: string;
}) {
  // The empty-window test must see the same two rules the derivations use (cancelled never
  // sells, the window is the till's own business date) or the card contradicts itself.
  const hasWindowOrders = useMemo(
    () => orders.some((o) => o.status !== 'CANCELLED' && inWindow.has(businessDateOf(o.createdAt))),
    [orders, inWindow],
  );
  const categories = useMemo(() => categorySales(orders, inWindow).slice(0, 4), [orders, inWindow]);
  const categoryVariants = useMemo(() => {
    const variants = new Map<string, Set<string>>();
    for (const order of orders) {
      if (order.status === 'CANCELLED' || !inWindow.has(businessDateOf(order.createdAt))) continue;
      for (const item of order.items ?? []) {
        const recordedVariant = item.variant?.trim() || item.name?.match(/\(([^()]+)\)\s*$/)?.[1]?.trim();
        const variant = recordedVariant
          ? ({ S: 'Small', M: 'Medium', L: 'Large', XL: 'Extra Large' }[recordedVariant.toUpperCase()] ?? recordedVariant)
          : '';
        if (!variant) continue;
        const category = item.category?.trim() || 'Uncategorised';
        const names = variants.get(category) ?? new Set<string>();
        names.add(variant);
        variants.set(category, names);
      }
    }
    return variants;
  }, [orders, inWindow]);
  const peak = useMemo(() => peakHour(salesByHour(orders, inWindow)), [orders, inWindow]);
  const topProduct = useMemo(() => topDishes(orders, inWindow, 1)[0], [orders, inWindow]);
  const itemsSold = useMemo(() => {
    const tickets = orders.filter((order) => order.status !== 'CANCELLED' && inWindow.has(businessDateOf(order.createdAt)));
    return {
      count: tickets.length,
      value: tickets.reduce((total, order) => total + (order.items ?? []).reduce((sum, item) => sum + (item.quantity || 0), 0), 0),
    };
  }, [orders, inWindow]);

  return (
    <CardFrame
      title={<OverviewTabLink tab="analytics">Business Insights</OverviewTabLink>}
      sub={`Tickets · ${rangeLabel}`}
      right={<CardLink tab="rpt-items">Item report</CardLink>}
      className={className}
      bodyClassName={!hasWindowOrders ? "grid flex-1 place-items-center px-4 py-3" : "flex min-h-0 flex-1 flex-col px-4 py-3"}
    >
      {!hasWindowOrders ? (
        <p className="text-center text-[11px] text-gray-400">No insights yet</p>
      ) : (
        <div className="flex flex-1 flex-col gap-1.5">
          <section className="min-w-0 rounded-xl border border-border bg-card px-3 py-1.5 text-foreground">
              <h4 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Busiest hour</h4>
              {peak ? (
                <>
                  <div className="mt-1 flex items-start justify-between gap-2">
                    <p className="min-w-0 flex-1 text-[12px] leading-snug font-semibold break-words">{peak.label}</p>
                    <span className="shrink-0 text-right text-[12px] leading-snug font-semibold tabular-nums">{formatKpiMoney(peak.revenue)}</span>
                  </div>
                  <p className="mt-1 text-[11px] leading-tight tabular-nums text-muted-foreground">
                    {peak.tickets} {peak.tickets === 1 ? 'ticket' : 'tickets'}
                  </p>
                </>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">No timed tickets</p>
              )}
          </section>

          <section className="min-w-0 rounded-xl border border-border bg-card px-3 py-1.5 text-foreground">
            <h4 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Top selling product</h4>
            {topProduct ? (
              <div className="mt-1 flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] leading-snug font-semibold break-words" title={topProduct.name}>{topProduct.name}</p>
                  <p className="mt-1 text-[11px] leading-tight tabular-nums text-muted-foreground">
                    {topProduct.tickets} {topProduct.tickets === 1 ? 'order' : 'orders'}
                  </p>
                </div>
                <span className="shrink-0 text-[12px] leading-snug font-semibold tabular-nums">{formatKpiMoney(topProduct.revenue)}</span>
              </div>
            ) : (
              <p className="mt-1 text-[11px] text-muted-foreground">No products sold in this period</p>
            )}
          </section>

          <section className="min-w-0 rounded-xl border border-border bg-card px-3 py-1.5 text-foreground">
            <h4 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Category sales</h4>
            {categories.length ? (
              <ul className="mt-1 space-y-1.5">
                {categories.map((category) => (
                  <li key={category.name} className="border-b border-border pb-2 last:border-0 last:pb-0">
                    <div className="flex items-start justify-between gap-2">
                      <span className="min-w-0 flex-1 text-[12px] leading-snug font-semibold break-words text-foreground" title={category.name}>{category.name}</span>
                      <span className="shrink-0 text-[12px] leading-snug font-semibold tabular-nums text-foreground">{formatKpiMoney(category.revenue)}</span>
                    </div>
                    <p className="mt-1 text-[11px] leading-tight text-muted-foreground">
                      {categoryVariants.get(category.name)?.size
                        ? `Variants: ${[...categoryVariants.get(category.name)!].sort().join(', ')}`
                        : 'Variant not recorded'}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-[11px] text-muted-foreground">No priced lines in this period</p>
            )}
          </section>

          <section className="min-w-0 rounded-xl border border-border bg-card px-3 py-1.5 text-foreground">
            <h4 className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Items sold</h4>
            <div className="mt-1 flex items-start justify-between gap-2">
              <p className="min-w-0 flex-1 text-[12px] leading-snug font-semibold">Total units</p>
              <span className="shrink-0 text-[12px] leading-snug font-semibold tabular-nums">{itemsSold.value.toLocaleString()}</span>
            </div>
            <p className="mt-1 text-[11px] leading-tight tabular-nums text-muted-foreground">
              {itemsSold.count} {itemsSold.count === 1 ? 'ticket' : 'tickets'}
            </p>
          </section>
        </div>
      )}
    </CardFrame>
  );
}
