import type { Metadata } from 'next';
import React from 'react';
import {
  seedQuantityRecords,
  resolveQuantities,
  createStockBatchRegistry,
  seedGrnContexts,
  buildMovementLedger,
  checkInvariants,
  type ItemQuantitiesResolved,
  type StockBatch,
  type StockMovement,
} from '@/lib/item-quantities';

export const metadata: Metadata = {
  title: 'Item Quantities — Lifecycle Tracking',
  description:
    'Independent quantity tracking for every item line: demand, order, receipt, disposition, batch and derived variance.',
};

interface ColConfig {
  key: keyof ItemQuantitiesResolved;
  label: string;
  muted?: boolean;
  derived?: boolean;
  signed?: boolean;
}

const STAGES: { stage: string; blurb: string; cols: ColConfig[] }[] = [
  {
    stage: 'Planning',
    blurb: 'What the business needs and what was approved to buy.',
    cols: [
      { key: 'demandQuantity', label: 'Demand' },
      { key: 'requestedQuantity', label: 'Requested' },
      { key: 'approvedQuantity', label: 'Approved' },
    ],
  },
  {
    stage: 'Ordering',
    blurb: 'What was committed to the supplier, and what will never arrive.',
    cols: [
      { key: 'orderedQuantity', label: 'Ordered' },
      { key: 'cancelledQuantity', label: 'Cancelled', muted: true },
      { key: 'pendingOrderQuantity', label: 'Pending', derived: true },
      { key: 'shortAgainstOrder', label: 'Short', derived: true },
    ],
  },
  {
    stage: 'Receiving',
    blurb: 'What physically arrived, split by delivery.',
    cols: [
      { key: 'previouslyReceivedQuantity', label: 'Prev. Recv.' },
      { key: 'receivingNowQuantity', label: 'Recv. Now' },
      { key: 'totalReceivedQuantity', label: 'Total Recv.', derived: true },
    ],
  },
  {
    stage: 'Disposition',
    blurb:
      'Physical receipt split four ways: accepted + damaged + rejected + quarantined. Only accepted becomes usable stock.',
    cols: [
      { key: 'physicalReceivedQuantity', label: 'Physical', derived: true },
      { key: 'acceptedQuantity', label: 'Accepted', derived: true },
      { key: 'damagedQuantity', label: 'Damaged', muted: true },
      { key: 'rejectedTotalQuantity', label: 'Rejected', derived: true, muted: true },
      { key: 'quarantinedBalanceQuantity', label: 'Quarantined', derived: true, muted: true },
      { key: 'returnedQuantity', label: 'Returned', muted: true },
    ],
  },
  {
    stage: 'Batch',
    blurb: 'Usable stock, derived from accepted goods.',
    cols: [
      { key: 'availableBatchQuantity', label: 'Available', derived: true },
      { key: 'consumedBatchQuantity', label: 'Consumed', muted: true },
    ],
  },
  {
    stage: 'Variance',
    blurb: 'Supply position vs order and vs demand (− under, + over).',
    cols: [
      { key: 'varianceAgainstOrder', label: 'vs Order', derived: true, signed: true },
      { key: 'varianceAgainstDemand', label: 'vs Demand', derived: true, signed: true },
    ],
  },
];

const GLOSSARY = [
  { term: 'Demand', meaning: 'What the business needs.' },
  { term: 'Requested', meaning: 'What was formally requested to buy.' },
  { term: 'Approved', meaning: 'What a manager approved to proceed.' },
  { term: 'Ordered', meaning: 'What was actually sent to the supplier.' },
  { term: 'Received', meaning: 'What physically arrived (prior + now).' },
  { term: 'Physical received', meaning: 'What arrived = accepted + damaged + rejected + quarantined.' },
  { term: 'Accepted', meaning: 'Accepted at dock + quarantine released to accepted. Only this stocks.' },
  { term: 'Available', meaning: 'Derived: accepted − consumed batch stock.' },
  { term: 'Damaged / Rejected', meaning: 'Recorded, but never increase available stock.' },
  { term: 'Quarantined', meaning: 'Held for inspection — a quarantine batch, never usable stock.' },
  { term: 'Inspection', meaning: 'Later moves quarantine to accepted or rejected; every move is audited.' },
  { term: 'Returned', meaning: 'Accepted, then sent back to the supplier.' },
  { term: 'Pending', meaning: 'What the supplier still owes on the order.' },
  { term: 'Variance', meaning: 'Supply below (−) or above (+) order and demand.' },
  { term: 'PO completion', meaning: 'Delivery measured against the ordered quantity.' },
  { term: 'Restock fulfillment', meaning: 'Supply measured against the original demand.' },
];

export default function ItemQuantitiesPage() {
  const rows = seedQuantityRecords.map(resolveQuantities);
  const registry = createStockBatchRegistry();
  const confirmations = seedQuantityRecords.flatMap((r) => {
    const ctx = seedGrnContexts[r.lineId];
    if (!ctx) return [];
    const first = registry.confirm(r, ctx);
    const retry = registry.confirm(r, ctx);
    return [{ record: r, batch: first.batch, firstCreated: first.created, retryCreated: retry.created }];
  });
  const batchCount = registry.all().length;

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-6xl px-6 py-10">
        <header className="mb-10 border-b border-border pb-6">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
            Inventory Module
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-balance">
            Item Quantity Tracking
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
            Every quantity below is tracked independently for each item line.
            They are not interchangeable: demand is what the business needs,
            ordered is what was sent to the supplier, received is what arrived,
            accepted is what can enter usable stock, and damaged, rejected or
            returned goods are recorded but never inflate stock. Derived values
            are computed with decimal-safe math against each item&apos;s
            configured precision.
          </p>
        </header>

        {/* Glossary */}
        <section className="mb-10">
          <h2 className="mb-3 text-sm font-semibold">What each quantity means</h2>
          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
            {GLOSSARY.map((g) => (
              <div key={g.term} className="flex gap-3 border-b border-border/60 pb-2">
                <dt className="w-36 shrink-0 text-sm font-semibold">{g.term}</dt>
                <dd className="text-sm leading-relaxed text-muted-foreground">{g.meaning}</dd>
              </div>
            ))}
          </dl>
        </section>

        {/* Quantity matrix */}
        <section className="mb-10">
          <h2 className="mb-3 text-sm font-semibold">Quantity matrix</h2>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50 text-left">
                  <th className="sticky left-0 z-10 bg-muted/50 px-4 py-2 text-xs font-semibold uppercase tracking-wider">
                    Item
                  </th>
                  {STAGES.map((s) => (
                    <th
                      key={s.stage}
                      colSpan={s.cols.length}
                      className="border-l border-border px-4 py-2 text-center text-xs font-semibold uppercase tracking-wider"
                    >
                      {s.stage}
                    </th>
                  ))}
                </tr>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="sticky left-0 z-10 bg-background px-4 py-2 font-medium">&nbsp;</th>
                  {STAGES.flatMap((s) =>
                    s.cols.map((c, i) => (
                      <th
                        key={c.key}
                        className={`whitespace-nowrap px-3 py-2 text-right font-medium ${
                          i === 0 ? 'border-l border-border' : ''
                        } ${c.derived ? 'italic text-muted-foreground' : ''}`}
                      >
                        {c.label}
                      </th>
                    ))
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.lineId} className="border-b border-border last:border-0 hover:bg-muted/30">
                    <td className="sticky left-0 z-10 bg-background px-4 py-2.5 font-medium hover:bg-muted/30">
                      {row.itemName}
                      <span className="ml-1 text-xs text-muted-foreground">({row.unit})</span>
                    </td>
                    {STAGES.flatMap((s) =>
                      s.cols.map((c, i) => {
                        const v = Number(row[c.key]);
                        const signed = c.signed && v !== 0;
                        return (
                          <td
                            key={c.key}
                            className={`whitespace-nowrap px-3 py-2.5 text-right tabular-nums ${
                              i === 0 ? 'border-l border-border' : ''
                            } ${
                              signed
                                ? v < 0
                                  ? 'font-semibold text-destructive'
                                  : 'font-semibold text-foreground'
                                : c.muted && v > 0
                                ? 'text-muted-foreground'
                                : c.derived
                                ? 'italic text-muted-foreground'
                                : ''
                            }`}
                          >
                            {signed && v > 0 ? `+${v}` : v}
                          </td>
                        );
                      })
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Italic columns are derived (never stored): total received, pending,
            short, accepted, available and both variances are recomputed from the
            base quantities with decimal-safe math.
          </p>
        </section>

        {/* Fulfillment */}
        <section className="mb-10">
          <h2 className="mb-1 text-sm font-semibold">Fulfillment</h2>
          <p className="mb-3 text-xs text-muted-foreground">
            PO completion is measured against the ordered quantity; restock
            fulfillment is measured against the original demand. They use
            different baselines and must not be conflated.
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {rows.map((row) => (
              <div key={row.lineId} className="rounded-lg border border-border bg-card p-4">
                <h3 className="text-sm font-semibold text-card-foreground">{row.itemName}</h3>
                <div className="mt-3 flex flex-col gap-3">
                  <Meter
                    label="PO completion"
                    baseline={`of ordered ${row.orderedQuantity}`}
                    ratio={row.poCompletionRatio}
                  />
                  <Meter
                    label="Restock fulfillment"
                    baseline={`of demand ${row.demandQuantity}`}
                    ratio={row.restockFulfillmentRatio}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* Movements */}
        <section className="mb-10">
          <h2 className="mb-1 text-sm font-semibold">Stock movements & audit trail</h2>
          <p className="mb-3 text-xs text-muted-foreground">
            Each receipt disposition and every inspection decision creates a
            stock transaction and an audit record. Only accepted goods (at the
            dock or released from quarantine) change available stock; quarantine
            lands in its own batch until inspected.
          </p>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {rows.map((row) => (
              <MovementLog
                key={row.lineId}
                itemName={row.itemName}
                unit={row.unit}
                movements={buildMovementLedger(row)}
              />
            ))}
          </div>
        </section>

        {/* Stock batches */}
        <section className="mb-10">
          <div className="mb-1 flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold">Stock batches (on GRN confirmation)</h2>
            <span className="text-xs tabular-nums text-muted-foreground">
              {confirmations.length} lines confirmed · {batchCount} batches created
            </span>
          </div>
          <p className="mb-3 text-xs text-muted-foreground">
            Confirming a GRN line creates a stock batch whose quantity is the
            actual <span className="font-medium text-foreground">accepted</span>{' '}
            quantity — never demand or ordered. Creation is idempotent on{' '}
            <code className="rounded bg-muted px-1 py-0.5 text-[11px]">grnLineId</code>:
            each line here was confirmed twice, and the retry returned the same
            batch instead of duplicating stock.
          </p>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {confirmations.map((c) => (
              <StockBatchCard
                key={c.batch.batchId}
                batch={c.batch}
                unit={c.record.unit}
                firstCreated={c.firstCreated}
                retryCreated={c.retryCreated}
              />
            ))}
          </div>
        </section>

        {/* Invariant checks */}
        <section>
          <h2 className="mb-3 text-sm font-semibold">Invariant checks</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {rows.map((row) => {
              const checks = checkInvariants(row);
              return (
                <div key={row.lineId} className="rounded-lg border border-border bg-card p-4">
                  <h3 className="mb-3 text-sm font-semibold text-card-foreground">
                    {row.itemName}
                  </h3>
                  <ul className="flex flex-col gap-2.5">
                    {checks.map((c) => (
                      <li key={c.id} className="flex items-start gap-2.5">
                        <span
                          aria-hidden
                          className={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                            c.ok
                              ? 'bg-foreground text-background'
                              : 'bg-destructive text-destructive-foreground'
                          }`}
                        >
                          {c.ok ? '✓' : '!'}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-medium leading-tight">
                            {c.label}
                            <span className="sr-only">{c.ok ? ' — passed' : ' — failed'}</span>
                          </p>
                          <p className="mt-0.5 text-xs leading-tight text-muted-foreground">
                            {c.detail}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </main>
  );
}

function Meter({
  label,
  baseline,
  ratio,
}: {
  label: string;
  baseline: string;
  ratio: number;
}) {
  const pct = Math.round(ratio * 1000) / 10;
  const width = Math.min(Math.max(ratio, 0), 1) * 100;
  const over = ratio > 1;

  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-medium">{label}</span>
        <span className={`text-xs font-semibold tabular-nums ${over ? 'text-foreground' : ''}`}>
          {pct}%
        </span>
      </div>
      <div
        className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${label} ${baseline}`}
      >
        <div className="h-full rounded-full bg-foreground" style={{ width: `${width}%` }} />
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">{baseline}</p>
    </div>
  );
}

const MOVEMENT_META: Record<string, { label: string; tone: string }> = {
  'receipt-accepted': { label: 'Accepted', tone: 'stock' },
  'receipt-damaged': { label: 'Damaged', tone: 'recorded' },
  'receipt-rejected': { label: 'Rejected', tone: 'recorded' },
  'receipt-quarantine': { label: 'Quarantine', tone: 'quarantine' },
  'inspection-accept': { label: 'Released → accepted', tone: 'stock' },
  'inspection-reject': { label: 'Released → rejected', tone: 'recorded' },
};

const BATCH_STATUS_LABEL: Record<string, string> = {
  released: 'Released',
  quarantine: 'Quarantine',
  rejected: 'Rejected',
};

function StockBatchCard({
  batch,
  unit,
  firstCreated,
  retryCreated,
}: {
  batch: StockBatch;
  unit: string;
  firstCreated: boolean;
  retryCreated: boolean;
}) {
  const money = (n: number) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: batch.currency || 'USD' }).format(n);

  const provenance = [
    { label: 'Restock req.', value: batch.restockRequestId },
    { label: 'Purchase order', value: batch.purchaseOrderId },
    { label: 'PO line', value: batch.purchaseOrderLineId },
    { label: 'GRN', value: batch.grnId },
    { label: 'GRN line', value: batch.grnLineId },
    { label: 'Supplier batch', value: batch.supplierBatchNumber },
    { label: 'Warehouse', value: batch.warehouseId },
    { label: 'Location', value: batch.locationId },
  ];

  const quantities = [
    { label: 'Received', value: `${batch.receivedQuantity} ${unit}` },
    { label: 'Accepted', value: `${batch.acceptedQuantity} ${unit}`, strong: true },
    { label: 'Damaged', value: `${batch.damagedQuantity} ${unit}` },
    { label: 'Rejected', value: `${batch.rejectedQuantity} ${unit}` },
    { label: 'Consumed', value: `${batch.consumedQuantity} ${unit}` },
    { label: 'Available', value: `${batch.availableQuantity} ${unit}`, strong: true },
  ];

  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-card-foreground">{batch.batchNumber}</h3>
          <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
            {batch.itemId} · {batch.batchId}
          </p>
        </div>
        <span className="shrink-0 rounded border border-border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-foreground">
          {BATCH_STATUS_LABEL[batch.qualityStatus] || batch.qualityStatus}
        </span>
      </div>

      <dl className="mt-3 grid grid-cols-3 gap-x-3 gap-y-2">
        {quantities.map((q) => (
          <div key={q.label}>
            <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">{q.label}</dt>
            <dd
              className={`text-xs tabular-nums ${
                q.strong ? 'font-semibold text-foreground' : 'text-muted-foreground'
              }`}
            >
              {q.value}
            </dd>
          </div>
        ))}
      </dl>

      <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 border-t border-border/60 pt-3 text-[11px] text-muted-foreground">
        <span>Unit cost {money(batch.unitCost)}</span>
        <span>Mfd {batch.manufacturedDate}</span>
        <span>Recv {batch.receivedDate}</span>
        <span>Exp {batch.expiryDate}</span>
      </div>

      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t border-border/60 pt-3">
        {provenance.map((p) => (
          <div key={p.label} className="flex justify-between gap-2">
            <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">{p.label}</dt>
            <dd className="truncate text-[11px] tabular-nums text-foreground">{p.value}</dd>
          </div>
        ))}
      </dl>

      <p className="mt-3 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
        Created by {batch.createdBy} · confirm #1{' '}
        <span className="font-medium text-foreground">{firstCreated ? 'created' : 'reused'}</span>, confirm
        #2{' '}
        <span className="font-medium text-foreground">
          {retryCreated ? 'created' : 'reused (idempotent)'}
        </span>
      </p>
    </div>
  );
}

function MovementLog({
  itemName,
  unit,
  movements,
}: {
  itemName: string;
  unit: string;
  movements: StockMovement[];
}) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <h3 className="mb-3 text-sm font-semibold text-card-foreground">{itemName}</h3>
      {movements.length === 0 ? (
        <p className="text-xs text-muted-foreground">No stock movements recorded.</p>
      ) : (
        <ol className="flex flex-col gap-3">
          {movements.map((m) => {
            const meta = MOVEMENT_META[m.type] || { label: m.type, tone: 'recorded' };
            const toneClass =
              meta.tone === 'stock'
                ? 'border-foreground/30 text-foreground'
                : 'border-border text-muted-foreground';
            return (
              <li key={m.id} className="border-l-2 border-border pl-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${toneClass}`}
                  >
                    {meta.label}
                  </span>
                  <time className="text-[11px] tabular-nums text-muted-foreground">
                    {new Date(m.at).toLocaleDateString()}
                  </time>
                </div>
                <p className="mt-1 text-xs leading-tight text-muted-foreground">{m.audit}</p>
                <div className="mt-1 flex gap-4 text-[11px] tabular-nums">
                  <span
                    className={
                      m.availableDelta > 0 ? 'font-semibold text-foreground' : 'text-muted-foreground'
                    }
                  >
                    available {m.availableDelta > 0 ? `+${m.availableDelta}` : m.availableDelta} {unit}
                  </span>
                  <span
                    className={m.quarantineDelta !== 0 ? 'text-foreground' : 'text-muted-foreground'}
                  >
                    quarantine {m.quarantineDelta > 0 ? `+${m.quarantineDelta}` : m.quarantineDelta} {unit}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
