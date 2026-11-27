'use client';

/**
 * Tier 4 — the menu. Two cards, both reading the same windowed ticket set through the
 * tested derivations in `lib/overview-metrics`; nothing here recomputes a rupee.
 *
 * Read-only by design: the board displays what the till recorded on this device, and every
 * write (marking, navigating, cashing up) belongs to the tab the `CardLink` jumps to.
 */

import { useMemo } from 'react';
import { type PosOrder, businessDateOf } from '@/lib/pos-store';
import {
  categorySales,
  customerMix,
  peakHour,
  salesByHour,
  topDishes,
  type DishRow,
} from '@/lib/overview-metrics';
import { Meter } from '@/components/shared/module-ui';
import { CardFrame, CardLink, RatioCell, formatKpiMoney } from './shell';

/* ------------------------------ top selling dishes ---------------------------- */

export function TopSellingDishesCard({
  orders,
  inWindow,
  rangeLabel,
  className = 'xl:col-span-4',
}: {
  orders: PosOrder[];
  inWindow: Set<string>;
  rangeLabel: string;
  className?: string;
}) {
  const dishes = useMemo(() => topDishes(orders, inWindow, 5), [orders, inWindow]);
  return (
    <CardFrame
      title="Top Selling Dishes"
      sub={`Ranked by tickets · ${rangeLabel}`}
      right={<CardLink tab="menu-engineering">Menu engineering</CardLink>}
      className={className}
      bodyClassName="px-0 py-0"
    >
      {dishes.length === 0 ? (
        <p className="px-4 py-6 text-center text-[11px] text-gray-400">No dishes ordered in this period</p>
      ) : (
        <ul>
          {dishes.map((d, i) => (
            <DishLine key={d.key} dish={d} rank={i + 1} />
          ))}
        </ul>
      )}
    </CardFrame>
  );
}

/** The count that leads is tickets, not plates — the same "how many tables wanted it" the
 *  derivation ranks on, so the figure the owner sees and the order of the list agree. */
function DishLine({ dish, rank }: { dish: DishRow; rank: number }) {
  return (
    <li className="flex items-center gap-2.5 border-b border-gray-100 px-4 py-2 last:border-0 dark:border-neutral-800">
      <span className="w-4 shrink-0 text-[11px] font-bold tabular-nums text-gray-400">{rank}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12px] font-semibold text-black dark:text-white" title={dish.name}>{dish.name}</p>
        {dish.variants.length > 1 && (
          <p className="truncate text-[11px] text-gray-400">{dish.variants.join(' · ')}</p>
        )}
      </div>
      <span className="shrink-0 text-[11px] tabular-nums text-gray-500 dark:text-gray-400">{dish.tickets} Orders</span>
      <span className="w-[74px] shrink-0 text-right text-[12px] font-semibold tabular-nums text-black dark:text-white">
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
  const peak = useMemo(() => peakHour(salesByHour(orders, inWindow)), [orders, inWindow]);
  // customerMix needs the full history outside the window to tell a returning guest from a
  // new one, so it reads `orders`, not a pre-filtered slice.
  const mix = useMemo(() => customerMix(orders, inWindow), [orders, inWindow]);

  return (
    <CardFrame
      title="Business Insights"
      sub={`Every figure comes from the tickets on this device · ${rangeLabel}`}
      right={<CardLink tab="rpt-items">Item report</CardLink>}
      className={className}
      bodyClassName="px-4 py-3"
    >
      {!hasWindowOrders ? (
        <p className="py-4 text-center text-[11px] text-gray-400">Insights will appear when orders are recorded.</p>
      ) : (
        <div className="grid gap-3">
          <section>
            <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] text-gray-500 dark:text-gray-400">Category sales</h4>
            {categories.length === 0 ? (
              <p className="mt-1 text-[11px] text-gray-400">No priced lines in this period</p>
            ) : (
              <ul className="mt-1.5 space-y-1.5">
                {categories.map((c) => (
                  <li key={c.name} className="text-[12px]">
                    <div className="flex items-baseline gap-2">
                      <span className="truncate font-medium text-black dark:text-white" title={c.name}>{c.name}</span>
                      <span className="ml-auto shrink-0 tabular-nums text-gray-500 dark:text-gray-400">{c.share.toFixed(0)}%</span>
                      <span className="w-[74px] shrink-0 text-right font-semibold tabular-nums text-black dark:text-white">
                        {formatKpiMoney(c.revenue)}
                      </span>
                    </div>
                    <Meter value={c.share} max={100} className="mt-1" />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="border-t border-gray-100 pt-2 dark:border-neutral-800">
            <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] text-gray-500 dark:text-gray-400">Busiest hour</h4>
            {peak ? (
              <p className="mt-1 text-[12px] text-gray-700 dark:text-gray-300">
                <span className="font-semibold text-black dark:text-white">{peak.label}</span>
                <span className="ml-1.5 tabular-nums text-gray-500 dark:text-gray-400">
                  {peak.tickets} ticket{peak.tickets === 1 ? '' : 's'} · {formatKpiMoney(peak.revenue)}
                </span>
              </p>
            ) : (
              <p className="mt-1 text-[11px] text-gray-400">No timed tickets in this period, so no hour to name.</p>
            )}
          </section>

          <section className="border-t border-gray-100 pt-2 dark:border-neutral-800">
            <h4 className="text-[11px] font-bold uppercase tracking-[0.14em] text-gray-500 dark:text-gray-400">New vs returning</h4>
            <div className="mt-1.5 grid grid-cols-3 gap-x-4">
              <RatioCell label="New" value={String(mix.newTickets)} hint="first phone seen this period" />
              <RatioCell label="Returning" value={String(mix.returningTickets)} hint="phone seen before it" />
              {/* Unidentified stays its own bucket: a ticket without a phone proves nothing
                  about the guest, so folding it into New would inflate the acquisition read. */}
              <RatioCell label="Unidentified" value={String(mix.unidentified)} hint="tickets carried no phone number" tone={mix.unidentified ? 'warn' : 'neutral'} />
            </div>
          </section>
        </div>
      )}
    </CardFrame>
  );
}
