'use client';

/**
 * The Tier 5 rail: three glance-cards for the operational record this board no longer leads
 * with. Everything reads from the ticket/store data already on this device — the delivery card
 * deliberately has no map: an order record carries a rider name, a fee and a completion stamp,
 * nothing else, and inventing positions from that is the failure this rebuild removes.
 */

import { useMemo } from 'react';
import { CardLink, CardFrame, formatKpiMoney, gotoTab, OverviewStat } from './shell';
import { deliveryOverview } from '@/lib/overview-metrics';
import { usePosNotifications, type PosOrder } from '@/lib/pos-store';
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
      sub="Delivery tickets"
      right={<CardLink tab="delivery">Delivery board</CardLink>}
      className={`min-h-[352px] ${className}`}
      bodyClassName="@container flex flex-1 flex-col gap-3 px-4 py-3"
    >
      <div className="grid flex-1 auto-rows-fr grid-cols-2 gap-2">
        <OverviewStat label="Tickets" value={String(d.tickets)} hint="Excludes cancelled" />
        <OverviewStat label="Open" value={String(d.open)} hint="Awaiting completion" tone={d.open ? 'warn' : 'neutral'} />
        <OverviewStat label="Completed" value={String(d.completed)} hint="In selected period" />
        <OverviewStat label="Fees" value={formatKpiMoney(d.fees)} hint="On these tickets" />
      </div>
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
      title="Needs attention"
      sub="Open issues"
      right={<CardLink tab="actions">All actions</CardLink>}
      className={`min-h-44 ${className}`}
      bodyClassName="inv-no-scrollbar min-h-0 flex-1 overflow-y-auto p-3"
    >
      {rows.length ? (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.id}>
              <button
                type="button"
                onClick={() => gotoTab(r.tab)}
                className="flex w-full items-start gap-2.5 rounded-lg border border-border bg-card p-3 text-left text-foreground transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              >
                <span className={`mt-[6px] h-2 w-2 shrink-0 rounded-full ${TONE_DOT[r.tone]}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[12px] leading-snug font-semibold text-gray-900 dark:text-white">{r.title}</span>
                  {r.detail && <span className="mt-1 block truncate text-[11px] leading-relaxed text-muted-foreground" title={r.detail}>{r.detail}</span>}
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
        <p className="px-4 py-6 text-center text-[11px] text-gray-400">No open issues</p>
      )}
    </CardFrame>
  );
}
