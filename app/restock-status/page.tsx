import React from 'react';
import {
  resolvedRestockRequests,
  sharedPOs,
  RESTOCK_STATUS_META,
  type RestockStatus,
} from '@/lib/restock-status';

const TONE_CLASSES: Record<string, string> = {
  neutral: 'bg-muted text-muted-foreground',
  progress: 'bg-secondary text-secondary-foreground',
  positive: 'bg-primary text-primary-foreground',
  warning: 'bg-accent text-accent-foreground',
  danger: 'bg-destructive text-destructive-foreground',
};

const STATUS_ORDER: RestockStatus[] = [
  'Pending',
  'Partially Ordered',
  'Ordered',
  'Awaiting Receipt',
  'Partially Fulfilled',
  'Fulfilled',
  'Over Fulfilled',
  'Closed with Shortfall',
  'Cancelled',
];

function fmt(n: number) {
  return Number.isInteger(n) ? n.toString() : n.toFixed(2);
}

export default function RestockStatusPage() {
  return (
    <main className="min-h-svh bg-background text-foreground">
      <div className="mx-auto max-w-5xl px-6 py-12">
        {/* Header */}
        <header className="border-b border-border pb-6">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
            Procurement
          </p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-balance">
            Restock Request Status
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
            Every restock status is calculated against the{' '}
            <span className="font-medium text-foreground">original demand</span>,
            never a single purchase order. When several POs satisfy one request
            their quantities are aggregated without double counting; when one PO
            serves several requests, each request counts only its explicitly
            allocated slice.
          </p>
        </header>

        {/* Legend */}
        <section className="mt-8">
          <h2 className="mb-3 text-sm font-semibold">Status ladder</h2>
          <div className="flex flex-wrap gap-2">
            {STATUS_ORDER.map((s) => (
              <span
                key={s}
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
                  TONE_CLASSES[RESTOCK_STATUS_META[s].tone]
                }`}
                title={RESTOCK_STATUS_META[s].blurb}
              >
                {s}
              </span>
            ))}
          </div>
        </section>

        {/* Requests */}
        <section className="mt-10">
          <h2 className="mb-4 text-sm font-semibold">Requests</h2>
          <div className="flex flex-col gap-4">
            {resolvedRestockRequests.map((r) => {
              const meta = RESTOCK_STATUS_META[r.status];
              const pct =
                r.demandQuantity > 0
                  ? Math.min(Math.max(r.receivedQuantity / r.demandQuantity, 0), 1) * 100
                  : 0;
              const orderedPct =
                r.demandQuantity > 0
                  ? Math.min(Math.max(r.orderedQuantity / r.demandQuantity, 0), 1) * 100
                  : 0;
              return (
                <article
                  key={r.requestId}
                  className="rounded-xl border border-border bg-card p-5 text-card-foreground"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-semibold">{r.itemName}</h3>
                        <span className="text-xs text-muted-foreground">{r.reference}</span>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">{r.reason}</p>
                    </div>
                    <span
                      className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-semibold ${
                        TONE_CLASSES[meta.tone]
                      }`}
                    >
                      {r.status}
                    </span>
                  </div>

                  {/* Demand baseline bar */}
                  <div className="mt-4">
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="font-medium">
                        Against demand {fmt(r.demandQuantity)} {r.unit}
                      </span>
                      <span className="tabular-nums text-muted-foreground">
                        ordered {fmt(r.orderedQuantity)} · received {fmt(r.receivedQuantity)}
                      </span>
                    </div>
                    <div className="relative mt-2 h-2 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="absolute inset-y-0 left-0 rounded-full bg-secondary"
                        style={{ width: `${orderedPct}%` }}
                        aria-hidden
                      />
                      <div
                        className="absolute inset-y-0 left-0 rounded-full bg-foreground"
                        style={{ width: `${pct}%` }}
                        aria-hidden
                      />
                    </div>
                  </div>

                  {/* Quantity facts */}
                  <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-2 text-xs sm:grid-cols-4">
                    <Fact label="Demand" value={`${fmt(r.demandQuantity)} ${r.unit}`} />
                    <Fact label="Ordered" value={`${fmt(r.orderedQuantity)} ${r.unit}`} />
                    <Fact label="Received" value={`${fmt(r.receivedQuantity)} ${r.unit}`} />
                    <Fact label="Accepted" value={`${fmt(r.acceptedQuantity)} ${r.unit}`} />
                    <Fact label="Un-ordered" value={`${fmt(r.unorderedQuantity)} ${r.unit}`} muted />
                    <Fact label="Outstanding" value={`${fmt(r.outstandingQuantity)} ${r.unit}`} muted />
                    <Fact
                      label="Variance"
                      value={`${r.varianceAgainstDemand >= 0 ? '+' : ''}${fmt(r.varianceAgainstDemand)} ${r.unit}`}
                      muted
                    />
                    <Fact label="Cancelled" value={`${fmt(r.cancelledQuantity)} ${r.unit}`} muted />
                  </dl>

                  {/* Contributing allocations */}
                  {r.allocations.length > 0 && (
                    <div className="mt-4 border-t border-border pt-3">
                      <p className="mb-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                        {r.contributingPOs.length > 1
                          ? `Aggregated from ${r.contributingPOs.length} POs (no double counting)`
                          : 'Allocated from'}
                      </p>
                      <ul className="flex flex-col gap-1.5">
                        {r.allocations.map((a) => (
                          <li
                            key={a.allocationId}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 px-3 py-1.5 text-xs"
                          >
                            <span className="font-medium">{a.poReference}</span>
                            <span className="tabular-nums text-muted-foreground">
                              ordered {fmt(a.orderedQuantity)} · received {fmt(a.receivedQuantity)}
                              {a.cancelledQuantity > 0 ? ` · cancelled ${fmt(a.cancelledQuantity)}` : ''}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>

        {/* Shared PO explicit allocation */}
        {sharedPOs.length > 0 && (
          <section className="mt-12">
            <h2 className="mb-1 text-sm font-semibold">Shared purchase orders</h2>
            <p className="mb-4 text-xs text-muted-foreground">
              A single PO can serve multiple restock requests. Its quantity is
              allocated explicitly — each request counts only its own slice, so
              the PO is never assumed to belong wholly to one request.
            </p>
            <div className="flex flex-col gap-4">
              {sharedPOs.map((po) => {
                const totalOrdered = po.allocations.reduce(
                  (s, a) => s + a.orderedQuantity,
                  0
                );
                return (
                  <div
                    key={po.poReference}
                    className="rounded-xl border border-border bg-card p-5 text-card-foreground"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-semibold">{po.poReference}</h3>
                      <span className="text-xs text-muted-foreground">
                        split across {po.allocations.length} requests
                      </span>
                    </div>
                    <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full">
                      {po.allocations.map((a, i) => (
                        <div
                          key={a.allocationId}
                          className={i % 2 === 0 ? 'bg-foreground' : 'bg-secondary'}
                          style={{
                            width: `${(a.orderedQuantity / totalOrdered) * 100}%`,
                          }}
                          title={`${a.requestRef}: ${fmt(a.orderedQuantity)}`}
                          aria-hidden
                        />
                      ))}
                    </div>
                    <ul className="mt-3 flex flex-col gap-1.5">
                      {po.allocations.map((a) => (
                        <li
                          key={a.allocationId}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-medium">{a.requestRef}</span>
                          <span className="tabular-nums text-muted-foreground">
                            allocated {fmt(a.orderedQuantity)} · received {fmt(a.receivedQuantity)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}

function Fact({
  label,
  value,
  muted = false,
}: {
  label: string;
  value: string;
  muted?: boolean;
}) {
  return (
    <div className="flex flex-col">
      <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd className={`tabular-nums ${muted ? 'text-muted-foreground' : 'font-medium'}`}>
        {value}
      </dd>
    </div>
  );
}
