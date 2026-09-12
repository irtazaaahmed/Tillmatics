import type { Metadata } from 'next';
import React from 'react';
import {
  seedPurchaseOrders,
  resolvePurchaseOrder,
  STATUS_META,
  type POStatus,
} from '@/lib/procurement-status';

export const metadata: Metadata = {
  title: 'Procurement Status — PO Lifecycle',
  description:
    'Independent per-line PO statuses rolled up into a defensible overall purchase-order status.',
};

const TONE_CLASS: Record<string, string> = {
  neutral: 'bg-muted text-muted-foreground border-border',
  progress: 'bg-secondary text-secondary-foreground border-border',
  warning: 'bg-foreground/10 text-foreground border-foreground/20',
  positive: 'bg-foreground text-background border-foreground',
  danger: 'bg-destructive/10 text-destructive border-destructive/30',
};

function StatusBadge({
  status,
  large = false,
}: {
  status: POStatus | string;
  large?: boolean;
}) {
  const meta = STATUS_META[status as POStatus];
  const tone = meta ? meta.tone : 'neutral';
  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border font-medium ${
        TONE_CLASS[tone] || TONE_CLASS.neutral
      } ${large ? 'px-3 py-1 text-sm' : 'px-2 py-0.5 text-xs'}`}
    >
      {status}
    </span>
  );
}

const LEGEND_ORDER: POStatus[] = [
  'Draft',
  'Pending Approval',
  'Approved',
  'Ordered',
  'Pending Receipt',
  'Partially Received',
  'Fully Received',
  'Over Received',
  'Cancelled',
  'Closed',
  'Returned',
];

export default function ProcurementStatusPage() {
  const orders = seedPurchaseOrders.map(resolvePurchaseOrder);

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-6xl px-6 py-10">
        <header className="mb-10 border-b border-border pb-6">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
            Procurement Module
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-balance">
            Purchase Order Status
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
            Every PO line carries its own status, decided only from that line&apos;s
            lifecycle and receipt facts. The overall order status is rolled up from
            all of its lines &mdash; a mixed order is never &ldquo;Fully Received&rdquo;
            just because one line happens to be complete.
          </p>
        </header>

        {/* Legend */}
        <section className="mb-10">
          <h2 className="mb-3 text-sm font-semibold">Status definitions</h2>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            {LEGEND_ORDER.map((s) => (
              <div key={s} className="flex items-start gap-3 border-b border-border/60 pb-2">
                <dt className="w-40 shrink-0">
                  <StatusBadge status={s} />
                </dt>
                <dd className="text-sm leading-relaxed text-muted-foreground">
                  {STATUS_META[s]?.blurb}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        {/* PO Cards */}
        <section className="flex flex-col gap-6">
          {orders.map((po) => (
            <article key={po.poId} className="overflow-hidden rounded-lg border border-border bg-card">
              <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-semibold text-card-foreground">
                      {po.reference}
                    </h3>
                    <span className="text-sm text-muted-foreground">· {po.supplier}</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{po.reason}</p>
                </div>
                <div className="flex flex-col items-start gap-1 sm:items-end">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                    Overall
                  </span>
                  <StatusBadge status={po.status} large />
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted-foreground">
                      <th className="px-5 py-2 font-medium">Line</th>
                      <th className="px-3 py-2 text-right font-medium">Ordered</th>
                      <th className="px-3 py-2 text-right font-medium">Received</th>
                      <th className="px-3 py-2 text-right font-medium">Accepted</th>
                      <th className="px-3 py-2 text-right font-medium">Cancelled</th>
                      <th className="px-3 py-2 text-right font-medium">Returned</th>
                      <th className="px-3 py-2 text-right font-medium">Remaining</th>
                      <th className="px-5 py-2 text-right font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {po.lines.map((l) => (
                      <tr key={l.lineId} className="border-b border-border last:border-0">
                        <td className="px-5 py-2.5 font-medium">
                          {l.itemName}
                          <span className="ml-1 text-xs text-muted-foreground">({l.unit})</span>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{l.orderedQuantity}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{l.receivedQuantity}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{l.acceptedQuantity}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                          {l.cancelledQuantity || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                          {l.returnedQuantity || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{l.remainingQuantity}</td>
                        <td className="px-5 py-2.5 text-right">
                          <StatusBadge status={l.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Rollup summary */}
              <div className="flex flex-wrap items-center gap-2 border-t border-border bg-muted/30 px-5 py-3">
                <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                  Line rollup
                </span>
                {Object.entries(po.breakdown).map(([status, count]) => (
                  <span key={status} className="inline-flex items-center gap-1.5 text-xs">
                    <StatusBadge status={status} />
                    <span className="tabular-nums text-muted-foreground">×{count}</span>
                  </span>
                ))}
              </div>
            </article>
          ))}
        </section>
      </div>
    </main>
  );
}
