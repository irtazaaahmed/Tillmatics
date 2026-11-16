'use client';

import React, { useState, useMemo } from 'react';
import {
  seedLedger,
  deriveBalance,
  m,
  applyReceipt,
  applyCorrection,
  batchOnHand,
  batchAvailableQty,
  type LedgerState,
  type PipelineResult,
  type ItemLocationBalance,
  type RestockRequest,
  type StockItem,
  type StockBatch,
  type StockTransaction,
} from '@/lib/stock-level-updates';

const STEP_TONE: Record<string, string> = {
  batch: 'bg-foreground/80',
  transaction: 'bg-foreground/80',
  balance: 'bg-foreground/80',
  indicators: 'bg-foreground/80',
  fulfillment: 'bg-foreground/80',
  refresh: 'bg-foreground',
};

function num(n: number) {
  return Number.isInteger(n) ? String(n) : n.toFixed(3).replace(/\.?0+$/, '');
}

export default function StockLevelUpdatesPage() {
  const [state, setState] = useState<LedgerState>(() => seedLedger());
  const [last, setLast] = useState<PipelineResult | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Receipt form
  const [receiptItem, setReceiptItem] = useState('itm-coffee');
  const [receiptQty, setReceiptQty] = useState('15');
  const [receiptCost, setReceiptCost] = useState('2400');

  // Correction form
  const [correctionBatch, setCorrectionBatch] = useState('bat-1-itm-milk');
  const [correctionQty, setCorrectionQty] = useState('6');
  const [correctionCost, setCorrectionCost] = useState('190');

  const balances = useMemo(
    () => state.items.map((i) => deriveBalance(i, state.batches)),
    [state]
  );
  const lowStock = balances.filter((b) => b.needsReorder);
  const totalValue = m(balances.reduce((s, b) => s + b.totalValue, 0));

  function run(result: PipelineResult, _label: string) {
    if (result.error) {
      setError(result.error);
      return;
    }
    setError(null);
    setState(result.state);
    setLast(result);
    setFlash(result.after?.itemId ?? null);
    window.setTimeout(() => setFlash(null), 1200);
  }

  function onReceipt() {
    run(
      applyReceipt(state, {
        itemId: receiptItem,
        qty: Number(receiptQty),
        unitCost: Number(receiptCost),
        reference: 'Manual receipt',
      }),
      'receipt'
    );
  }

  function onCorrection() {
    run(
      applyCorrection(state, {
        batchId: correctionBatch,
        newAvailable: Number(correctionQty),
        newUnitCost: Number(correctionCost),
      }),
      'correction'
    );
  }

  function onReset() {
    setState(seedLedger());
    setLast(null);
    setError(null);
    setFlash(null);
  }

  const batchOptions = state.batches;

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-6xl px-6 py-10">
        <header className="mb-10 border-b border-border pb-6">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">
            Inventory Module · Rule 13
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-balance">
            Stock-level updates
          </h1>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground text-pretty">
            Stock level is never a number you type in — it is always derived from
            valid stock batches and the transactions that move them. Every receipt
            or correction runs one atomic six-step pipeline, so the displayed total
            can never drift from the batches that justify it. Run a receipt or a
            correction below and watch every derived figure and linked view update
            together.
          </p>
        </header>

        {/* The three derivations */}
        <section className="mb-10">
          <h2 className="mb-3 text-sm font-semibold">The derivations (never stored)</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <Formula
              title="On hand"
              expr="Σ (available + reserved + allocated + quarantined)"
              note="Physical quantity on the shelf, counting every bucket — including quarantined stock, which is present but not free."
            />
            <Formula
              title="Available"
              expr="onHand − reserved − allocated − quarantined"
              note="The freely-usable quantity. This — not physical on-hand — drives low-stock and reorder indicators."
            />
            <Formula
              title="Total value"
              expr="Σ (batchAvailableQty × batchUnitCost)"
              note="Only freely-available stock is valued, each lot at its own landed cost."
            />
          </div>
        </section>

        {/* Live derived balances */}
        <section className="mb-10">
          <div className="mb-3 flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold">Item-location balances</h2>
            <span className="text-xs tabular-nums text-muted-foreground">
              Total available value {m(totalValue)}
            </span>
          </div>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2 font-semibold">Item</th>
                  <th className="px-3 py-2 text-right font-semibold">On hand</th>
                  <th className="px-3 py-2 text-right font-semibold">Reserved</th>
                  <th className="px-3 py-2 text-right font-semibold">Allocated</th>
                  <th className="px-3 py-2 text-right font-semibold">Quarantined</th>
                  <th className="px-3 py-2 text-right font-semibold">Available</th>
                  <th className="px-3 py-2 text-right font-semibold">Avg cost</th>
                  <th className="px-3 py-2 text-right font-semibold">Value</th>
                  <th className="px-3 py-2 text-left font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {balances.map((b) => (
                  <tr
                    key={b.itemId}
                    className={`border-b border-border last:border-0 transition-colors ${
                      flash === b.itemId ? 'bg-amber-500/10' : 'hover:bg-muted/30'
                    }`}
                  >
                    <td className="px-4 py-2.5 font-medium">
                      {b.name}
                      <span className="ml-1 text-xs text-muted-foreground">
                        {b.sku} · {b.unit}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{num(b.onHand)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {num(b.reserved)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {num(b.allocated)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {num(b.quarantined)}
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                      {num(b.available)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-muted-foreground">
                      {m(b.avgCost)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{m(b.totalValue)}</td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={b.status} needsReorder={b.needsReorder} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Actions */}
        <section className="mb-10">
          <h2 className="mb-3 text-sm font-semibold">Run the pipeline</h2>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Receipt */}
            <div className="rounded-lg border border-border bg-card p-4">
              <h3 className="text-sm font-semibold text-card-foreground">Receive stock</h3>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Adds a new lot, books a receipt transaction, then recomputes the
                balance, indicators and fulfillment.
              </p>
              <div className="mt-4 flex flex-col gap-3">
                <Labeled label="Item">
                  <select
                    value={receiptItem}
                    onChange={(e) => setReceiptItem(e.target.value)}
                    className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-ring"
                  >
                    {state.items.map((i) => (
                      <option key={i.id} value={i.id}>
                        {i.name} ({i.unit})
                      </option>
                    ))}
                  </select>
                </Labeled>
                <div className="grid grid-cols-2 gap-3">
                  <Labeled label="Quantity">
                    <input
                      type="number"
                      min="0"
                      value={receiptQty}
                      onChange={(e) => setReceiptQty(e.target.value)}
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm tabular-nums outline-none focus:border-ring"
                    />
                  </Labeled>
                  <Labeled label="Unit cost">
                    <input
                      type="number"
                      min="0"
                      value={receiptCost}
                      onChange={(e) => setReceiptCost(e.target.value)}
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm tabular-nums outline-none focus:border-ring"
                    />
                  </Labeled>
                </div>
                <button
                  type="button"
                  onClick={onReceipt}
                  className="mt-1 rounded-md bg-foreground px-4 py-2 text-sm font-semibold text-background transition-opacity hover:opacity-90"
                >
                  Receive &amp; run pipeline
                </button>
              </div>
            </div>

            {/* Correction */}
            <div className="rounded-lg border border-border bg-card p-4">
              <h3 className="text-sm font-semibold text-card-foreground">Correct a lot</h3>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                Fixes a mis-keyed quantity or cost on an existing lot. The batch
                cascades and the same downstream recompute runs.
              </p>
              <div className="mt-4 flex flex-col gap-3">
                <Labeled label="Batch">
                  <select
                    value={correctionBatch}
                    onChange={(e) => setCorrectionBatch(e.target.value)}
                    className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none focus:border-ring"
                  >
                    {batchOptions.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.batchNo} — avail {num(b.available)}, cost {b.unitCost}
                      </option>
                    ))}
                  </select>
                </Labeled>
                <div className="grid grid-cols-2 gap-3">
                  <Labeled label="New available">
                    <input
                      type="number"
                      min="0"
                      value={correctionQty}
                      onChange={(e) => setCorrectionQty(e.target.value)}
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm tabular-nums outline-none focus:border-ring"
                    />
                  </Labeled>
                  <Labeled label="New unit cost">
                    <input
                      type="number"
                      min="0"
                      value={correctionCost}
                      onChange={(e) => setCorrectionCost(e.target.value)}
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm tabular-nums outline-none focus:border-ring"
                    />
                  </Labeled>
                </div>
                <button
                  type="button"
                  onClick={onCorrection}
                  className="mt-1 rounded-md border border-border bg-background px-4 py-2 text-sm font-semibold transition-colors hover:bg-muted"
                >
                  Correct &amp; run pipeline
                </button>
              </div>
            </div>
          </div>
          <div className="mt-3 flex items-center gap-3">
            <button
              type="button"
              onClick={onReset}
              className="text-xs font-medium text-muted-foreground underline-offset-4 hover:underline"
            >
              Reset scenario
            </button>
            {error && <span className="text-xs font-medium text-destructive">{error}</span>}
          </div>
        </section>

        {/* Pipeline output */}
        <section className="mb-10">
          <h2 className="mb-3 text-sm font-semibold">The six-step pipeline</h2>
          {last ? (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr]">
              <ol className="flex flex-col gap-2">
                {last.steps.map((s) => (
                  <li key={s.order} className="flex gap-3 rounded-lg border border-border bg-card p-3">
                    <span
                      aria-hidden
                      className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-background ${
                        STEP_TONE[s.key]
                      }`}
                    >
                      {s.order}
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">{s.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                        {s.detail}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
              <div className="flex flex-col gap-3">
                <BeforeAfter before={last.before} after={last.after} />
                <ConsistencyCard consistent={last.consistent} />
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
              Run a receipt or correction to see all six steps execute in order,
              with the before/after balance and the consistency invariant.
            </div>
          )}
        </section>

        {/* Indicators */}
        <section className="mb-10 grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div>
            <h2 className="mb-3 text-sm font-semibold">
              Low-stock &amp; reorder indicators
            </h2>
            {lowStock.length ? (
              <ul className="flex flex-col gap-2">
                {lowStock.map((b) => (
                  <li
                    key={b.itemId}
                    className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-3"
                  >
                    <div>
                      <p className="text-sm font-medium">{b.name}</p>
                      <p className="text-xs text-muted-foreground">
                        Available {num(b.available)} {b.unit} · reorder at {b.reorderPoint}
                      </p>
                    </div>
                    <span className="rounded-md bg-destructive/10 px-2 py-1 text-xs font-semibold text-destructive">
                      Reorder {num(b.reorderQty)} {b.unit}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="rounded-lg border border-border bg-card p-4 text-sm text-muted-foreground">
                Nothing below its reorder point.
              </div>
            )}
          </div>

          <div>
            <h2 className="mb-3 text-sm font-semibold">Restock fulfillment</h2>
            <ul className="flex flex-col gap-2">
              {state.restockRequests.map((r) => (
                <FulfillmentRow
                  key={r.id}
                  req={r}
                  item={state.items.find((i) => i.id === r.itemId)}
                />
              ))}
            </ul>
          </div>
        </section>

        {/* Batch ledger */}
        <section className="mb-10">
          <h2 className="mb-3 text-sm font-semibold">
            Batch ledger — the source of truth
          </h2>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2 font-semibold">Lot</th>
                  <th className="px-3 py-2 font-semibold">Received</th>
                  <th className="px-3 py-2 text-right font-semibold">Avail</th>
                  <th className="px-3 py-2 text-right font-semibold">Resv</th>
                  <th className="px-3 py-2 text-right font-semibold">Alloc</th>
                  <th className="px-3 py-2 text-right font-semibold">Quar</th>
                  <th className="px-3 py-2 text-right font-semibold">On hand</th>
                  <th className="px-3 py-2 text-right font-semibold">Cost</th>
                </tr>
              </thead>
              <tbody>
                {state.batches.map((b) => (
                  <tr key={b.id} className="border-b border-border last:border-0">
                    <td className="px-4 py-2 font-medium">{b.batchNo}</td>
                    <td className="px-3 py-2 text-muted-foreground">{b.receivedDate}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(b.available)}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                      {num(b.reserved)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                      {num(b.allocated)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                      {num(b.quarantined)}
                    </td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">
                      {num(batchOnHand(b))}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{b.unitCost}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Transaction ledger */}
        <section>
          <h2 className="mb-3 text-sm font-semibold">Transaction ledger</h2>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th className="px-4 py-2 font-semibold">#</th>
                  <th className="px-3 py-2 font-semibold">Type</th>
                  <th className="px-3 py-2 font-semibold">Item</th>
                  <th className="px-3 py-2 font-semibold">Lot</th>
                  <th className="px-3 py-2 text-right font-semibold">Qty</th>
                  <th className="px-3 py-2 text-right font-semibold">Prev</th>
                  <th className="px-3 py-2 text-right font-semibold">New</th>
                  <th className="px-3 py-2 text-right font-semibold">Value</th>
                </tr>
              </thead>
              <tbody>
                {state.transactions.map((t) => (
                  <TxnRow
                    key={t.id}
                    txn={t}
                    items={state.items}
                    batches={state.batches}
                  />
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </main>
  );
}

function Formula({
  title,
  expr,
  note,
}: {
  title: string;
  expr: string;
  note: string;
}) {
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <h3 className="text-sm font-semibold text-card-foreground">{title}</h3>
      <code className="mt-2 block rounded-md bg-muted px-2 py-1.5 font-mono text-xs leading-relaxed text-foreground">
        {expr}
      </code>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{note}</p>
    </div>
  );
}

function Labeled({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function StatusBadge({
  status,
  needsReorder,
}: {
  status: string;
  needsReorder: boolean;
}) {
  const tone =
    status === 'In Stock' && !needsReorder
      ? 'bg-foreground/10 text-foreground'
      : status === 'Expired' || status === 'Out of Stock'
      ? 'bg-destructive/10 text-destructive'
      : 'bg-amber-500/15 text-amber-600';
  const label = needsReorder && status === 'In Stock' ? 'Reorder' : status;
  return <span className={`rounded-md px-2 py-1 text-xs font-semibold ${tone}`}>{label}</span>;
}

function BeforeAfter({
  before,
  after,
}: {
  before?: ItemLocationBalance | null;
  after?: ItemLocationBalance | null;
}) {
  if (!before || !after) return null;
  const rows = [
    { label: 'On hand', a: before.onHand, b: after.onHand },
    { label: 'Available', a: before.available, b: after.available },
    { label: 'Avg cost', a: before.avgCost, b: after.avgCost, money: true },
    { label: 'Total value', a: before.totalValue, b: after.totalValue, money: true },
  ];
  return (
    <div className="rounded-lg border border-border bg-card p-4">
      <h3 className="text-sm font-semibold text-card-foreground">
        {after.name} — before → after
      </h3>
      <dl className="mt-3 flex flex-col gap-2">
        {rows.map((r) => {
          const changed = r.a !== r.b;
          return (
            <div key={r.label} className="flex items-center justify-between gap-3">
              <dt className="text-xs text-muted-foreground">{r.label}</dt>
              <dd className="flex items-center gap-2 tabular-nums">
                <span className="text-xs text-muted-foreground">
                  {r.money ? m(r.a) : num(r.a)}
                </span>
                <span aria-hidden className="text-xs text-muted-foreground">
                  →
                </span>
                <span
                  className={`text-sm font-semibold ${
                    changed ? 'text-foreground' : 'text-muted-foreground'
                  }`}
                >
                  {r.money ? m(r.b) : num(r.b)}
                </span>
              </dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}

function ConsistencyCard({ consistent }: { consistent: boolean }) {
  return (
    <div
      className={`flex items-start gap-2.5 rounded-lg border p-3 ${
        consistent ? 'border-border bg-card' : 'border-destructive bg-destructive/5'
      }`}
    >
      <span
        aria-hidden
        className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
          consistent
            ? 'bg-foreground text-background'
            : 'bg-destructive text-destructive-foreground'
        }`}
      >
        {consistent ? '✓' : '!'}
      </span>
      <div>
        <p className="text-xs font-semibold">
          {consistent ? 'Consistency invariant holds' : 'Invariant violated'}
        </p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
          Derived on-hand equals Σ batch on-hand — the displayed total was never
          updated without its underlying batch.
        </p>
      </div>
    </div>
  );
}

function FulfillmentRow({
  req,
  item,
}: {
  req: RestockRequest;
  item?: StockItem;
}) {
  const pct = Math.min(Math.max(req.ratio, 0), 1) * 100;
  const over = req.ratio > 1;
  return (
    <li className="rounded-lg border border-border bg-card p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-medium">
          {req.id}
          <span className="ml-1 text-xs text-muted-foreground">{item?.name}</span>
        </span>
        <span className="text-xs font-semibold tabular-nums">
          {req.qtyReceived}/{req.qtyRequested} · {req.status}
        </span>
      </div>
      <div
        className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuenow={Math.round(req.ratio * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${req.id} fulfillment`}
      >
        <div
          className={`h-full rounded-full ${over ? 'bg-amber-500' : 'bg-foreground'}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </li>
  );
}

function TxnRow({
  txn,
  items,
  batches,
}: {
  txn: StockTransaction;
  items: StockItem[];
  batches: StockBatch[];
}) {
  const item = items.find((i) => i.id === txn.itemId);
  const batch = batches.find((b) => b.id === txn.batchId);
  void batchAvailableQty;
  return (
    <tr className="border-b border-border last:border-0">
      <td className="px-4 py-2 tabular-nums text-muted-foreground">{txn.seq}</td>
      <td className="px-3 py-2">
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">{txn.type}</span>
      </td>
      <td className="px-3 py-2 font-medium">{item?.name ?? txn.itemId}</td>
      <td className="px-3 py-2 text-muted-foreground">{batch?.batchNo ?? '—'}</td>
      <td
        className={`px-3 py-2 text-right font-semibold tabular-nums ${
          txn.quantity < 0 ? 'text-destructive' : 'text-foreground'
        }`}
      >
        {txn.quantity > 0 ? `+${num(txn.quantity)}` : num(txn.quantity)}
      </td>
      <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
        {num(txn.previousBalance)}
      </td>
      <td className="px-3 py-2 text-right tabular-nums">{num(txn.newBalance)}</td>
      <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
        {m(txn.totalCost)}
      </td>
    </tr>
  );
}
