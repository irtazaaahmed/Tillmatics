'use client';

/**
 * The Tier 5 rail: three glance-cards for the operational record this board no longer leads
 * with. Everything reads from the ticket/store data already on this device — the delivery card
 * deliberately has no map: an order record carries a rider name, a fee and a completion stamp,
 * nothing else, and inventing positions from that is the failure this rebuild removes.
 */

import { useMemo } from 'react';
import { CardLink, CardFrame, formatKpiMoney, RatioCell, SourceNote, gotoTab } from './shell';
import { deliveryOverview } from '@/lib/overview-metrics';
import { businessDateOf, usePosNotifications, type PosOrder } from '@/lib/pos-store';
import { relativeTime } from '@/lib/pos-analytics';
import { resolveKind } from '@/lib/notifications';
import { getListWindow, type RangeId } from '@/lib/dashboard-filters';
import { deriveActions, type ActionRow } from '@/lib/action-rollup';
import { useHaccp } from '@/lib/haccp-store';
import { useCertifications } from '@/lib/certification-store';
import { useStaff } from '@/lib/staff-store';
import { useLicences } from '@/lib/licence-store';
import { useRecall } from '@/lib/recall-store';
import { useExpenseClaims } from '@/lib/expense-claim-store';
import { useReviews } from '@/lib/review-store';
import { useInventoryItems, useSupplierAlerts } from '@/lib/inventory-store';
import { effectiveKitchenStatus, KITCHEN_STAGE_MAP } from '@/components/operations/operations-ui';

/** Delivery as the ticket itself records it: counts, fees, and the rider name stamped on it. */
export function DeliveryPanel({
  orders,
  inWindow,
  className = 'col-span-12 md:col-span-6 xl:col-span-4',
}: {
  orders: PosOrder[];
  inWindow: Set<string>;
  className?: string;
}) {
  const d = useMemo(() => deliveryOverview(orders, inWindow), [orders, inWindow]);
  return (
    <CardFrame
      title="Delivery"
      sub="Delivery tickets from this device's order history"
      right={<CardLink tab="delivery">Delivery board</CardLink>}
      className={`h-[300.7px] ${className}`}
      bodyClassName="flex h-[calc(100%-53px)] flex-col px-4 py-3"
    >
      <div className="grid grid-cols-2 gap-x-4 gap-y-4">
        <RatioCell label="Tickets" value={String(d.tickets)} hint="Delivery orders, cancelled excluded" />
        <RatioCell label="Open" value={String(d.open)} hint="No completion stamp yet" tone={d.open ? 'warn' : 'neutral'} />
        <RatioCell label="Completed" value={String(d.completed)} hint="Stamped done in the window" />
        <RatioCell label="Fees" value={formatKpiMoney(d.fees)} hint="Delivery fees on these tickets" />
      </div>
      <SourceNote>
        {d.tickets
          ? `${d.withRider} of ${d.tickets} name a rider — attribution is only the name stamped on the ticket; the record carries no positions, distances or ETAs.`
          : 'No delivery tickets in this period.'}
      </SourceNote>
    </CardFrame>
  );
}

const TONE_DOT: Record<ActionRow['tone'], string> = {
  bad: 'bg-red-500',
  warn: 'bg-amber-500',
  idle: 'bg-gray-400',
};

/**
 * The six loudest signals from the Actions rollup, same sources and same `urgent` rule as the
 * Actions screen — this card only shortens the list. Read-only: a row clears when the record
 * behind it leaves the store, never from a dashboard tick.
 */
export function NeedsYouCard({
  range,
  className = 'col-span-12 md:col-span-6 xl:col-span-4',
}: {
  range: RangeId;
  className?: string;
}) {
  const haccp = useHaccp();
  const certs = useCertifications();
  const staff = useStaff();
  const licences = useLicences();
  const { cases } = useRecall();
  const { claims } = useExpenseClaims();
  const reviews = useReviews();
  const stock = useInventoryItems();
  const supplierAlerts = useSupplierAlerts();
  const notifications = usePosNotifications();

  const rows = useMemo(() => {
    // `urgent` is the Notifications screen's own rule: unread, critical or
    // warning, resolved through the one registry — never a second opinion.
    const tillAlerts = notifications.map((n) => {
      const priority = resolveKind(n.type).priority;
      return { ts: n.timestamp, urgent: !n.read && (priority === 'critical' || priority === 'warning') };
    });
    const rank = { bad: 0, warn: 1, idle: 2 } as const;
    return deriveActions(
      {
        points: haccp.points,
        readings: haccp.readings,
        certs,
        staff,
        licences,
        recalls: cases,
        claims,
        reviews,
        stock: stock.map((i) => ({ name: i.name, status: i.status })),
        supplierAlerts,
        tillAlerts,
      },
      { eventWindow: getListWindow(range) },
    )
      .sort((a, b) => rank[a.tone] - rank[b.tone] || b.count - a.count)
      .slice(0, 6);
  }, [haccp.points, haccp.readings, certs, staff, licences, cases, claims, reviews, stock, supplierAlerts, notifications, range]);

  return (
    <CardFrame
      title="Needs You"
      sub="Top open signals across the module stores"
      right={<CardLink tab="actions">All actions</CardLink>}
      className={`h-[300.7px] ${className}`}
      bodyClassName="min-h-0 flex-1 overflow-y-auto px-0 pb-0"
    >
      {rows.length ? (
        <ul>
          {rows.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => gotoTab(r.tab)}
                className="flex w-full items-start gap-2.5 border-b border-gray-100 px-4 py-2 text-left last:border-0 hover:bg-gray-50 dark:hover:bg-neutral-800/60"
              >
                <span className={`mt-[6px] h-2 w-2 shrink-0 rounded-full ${TONE_DOT[r.tone]}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12px] font-bold text-gray-900 dark:text-white">{r.title}</span>
                  {r.detail && <span className="mt-0.5 block truncate text-[11px] text-gray-500">{r.detail}</span>}
                </span>
                <span className="ml-auto flex shrink-0 flex-col items-end gap-0.5">
                  <span className="text-[12px] font-bold tabular-nums text-gray-700 dark:text-gray-200">{r.count}</span>
                  {r.amount !== undefined && <span className="text-[11px] tabular-nums text-gray-500">{formatKpiMoney(r.amount)}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 py-6 text-center text-[11px] text-gray-400">Nothing needs you right now</p>
      )}
    </CardFrame>
  );
}

const BACKLOG_STAGES: Array<'new' | 'kitchen' | 'preparing' | 'ready'> = ['new', 'kitchen', 'preparing', 'ready'];

/** Kitchen backlog in the selected period, straight from each ticket's effective stage. */
export function KitchenNowCard({
  orders,
  inWindow,
  className = 'col-span-12 md:col-span-6 xl:col-span-4',
}: {
  orders: PosOrder[];
  inWindow: Set<string>;
  className?: string;
}) {
  const { counts, windowed, oldestWaiting } = useMemo(() => {
    const c: Record<'new' | 'kitchen' | 'preparing' | 'ready', number> = { new: 0, kitchen: 0, preparing: 0, ready: 0 };
    let total = 0;
    let oldest: number | null = null;
    for (const o of orders) {
      if (o.status === 'CANCELLED' || !inWindow.has(businessDateOf(o.createdAt))) continue;
      total += 1;
      const stage = effectiveKitchenStatus(o);
      if (stage === 'new' || stage === 'kitchen' || stage === 'preparing' || stage === 'ready') {
        c[stage] += 1;
        if (oldest === null || o.createdAt < oldest) oldest = o.createdAt;
      }
    }
    return { counts: c, windowed: total, oldestWaiting: oldest };
  }, [orders, inWindow]);

  return (
    <CardFrame
      title="Kitchen Now"
      sub="Unsettled tickets in the window"
      right={<CardLink tab="live-orders">Live orders</CardLink>}
      className={`h-[300.7px] ${className}`}
      bodyClassName="px-0 pb-0"
    >
      <ul>
        {BACKLOG_STAGES.map((stage) => (
          <li key={stage} className="flex items-center justify-between gap-3 border-b border-gray-100 px-4 py-2">
            <span className="text-[12px] font-semibold text-gray-700 dark:text-gray-300">{KITCHEN_STAGE_MAP[stage].label}</span>
            <span className="text-[13px] font-bold tabular-nums text-black dark:text-white">{counts[stage]}</span>
          </li>
        ))}
        <li className="flex items-center justify-between gap-3 px-4 py-2">
          <span className="text-[12px] font-semibold text-gray-700 dark:text-gray-300">Oldest waiting</span>
          <span className="text-[12px] tabular-nums text-gray-500">
            {windowed === 0
              ? 'No orders in this window'
              : oldestWaiting !== null
                ? relativeTime(oldestWaiting)
                : 'Nothing unsettled'}
          </span>
        </li>
      </ul>
    </CardFrame>
  );
}
