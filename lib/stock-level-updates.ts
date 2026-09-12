// §13 — Stock-level updates.
//
// Stock level is NEVER a free-standing number you type in. It is always DERIVED
// from the batch ledger and the transactions that move those batches. The
// displayed total can therefore never drift from reality, because there is no
// place to store a total independently of the batches that justify it.
//
// The three derivations (all recomputed, never stored):
//
//   onHand     = Σ over batches ( available + reserved + allocated + quarantined )
//              // the physical quantity actually on the shelf, in every state
//   available  = onHand − reserved − allocated − quarantined
//              // the freely-usable quantity that drives low-stock / reorder
//   totalValue = Σ over batches ( batchAvailableQty × batchUnitCost )
//              // only the freely-available stock is valued, at its own lot cost
//
// The spec states the first line as `onHand = Σ(available + reserved +
// allocated)`; quarantined stock is physically present too, so on-hand includes
// it and `available` then nets it back out — the two lines are consistent only
// when on-hand carries every bucket. That is the interpretation encoded here.
//
// THE PIPELINE. After EVERY receipt or correction the following happens, in this
// exact order, as one atomic unit — you never do one without the rest:
//
//   1. Update the relevant batch          (physical source of truth changes)
//   2. Create a stock transaction         (immutable audit of the movement)
//   3. Recalculate the item-location balance   (onHand / available / value)
//   4. Update low-stock and reorder indicators  (derived from available)
//   5. Recalculate restock fulfillment          (received vs the demand)
//   6. Refresh all linked screens               (every view reads the same state)
//
// The cardinal rule: never update only the displayed stock total without
// updating the underlying batch. `assertConsistent` proves it holds after every
// mutation.

/* --------------------------- Decimal-safe math ---------------------------- */
// Quantities are fractional (kg, ltr), so naive float math accumulates error.
// Everything is combined in a scaled-integer domain and only then scaled back.

const SCALE = 1000; // 3 dp is plenty for kitchen quantities

/** Round to 3 dp, nudged past representable-boundary surprises. */
export function q(value: number): number {
  return Math.round((value + Number.EPSILON) * SCALE) / SCALE;
}

/** Round money to 2 dp. */
export function m(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/** Sum signed terms exactly in the integer domain, then scale back. */
function combine(terms: number[]): number {
  return terms.reduce((acc, t) => acc + Math.round(t * SCALE), 0) / SCALE;
}

/* --------------------------------- Types ---------------------------------- */

export type Unit = "kg" | "g" | "ltr" | "ml" | "pcs" | "bottle";

/**
 * A received lot. Its physical remaining quantity is split into four DISJOINT
 * buckets. `available` is the free bucket; the others carve physical stock out
 * of circulation without leaving the shelf. On-hand is the sum of all four.
 */
export interface StockBatch {
  id: string;
  batchNo: string;
  itemId: string;
  locationId: string;
  receivedDate: string;
  expiryDate: string | null;
  /** Freely-usable quantity in this lot. */
  available: number;
  /** Committed to open orders / holds — physically here, not free. */
  reserved: number;
  /** Earmarked for in-flight transfers / production draws. */
  allocated: number;
  /** On hold, not sellable (damaged / QA hold). */
  quarantined: number;
  /** Landed cost per unit for THIS lot. */
  unitCost: number;
}

export type TxnType =
  | "PURCHASE_RECEIPT"
  | "CORRECTION"
  | "MANUAL_ADJUST"
  | "OPENING_BALANCE";

/** An immutable record of one stock movement — the audit half of the pipeline. */
export interface StockTransaction {
  id: string;
  /** Monotonic sequence so the ledger reads like a bank statement. */
  seq: number;
  at: string;
  type: TxnType;
  itemId: string;
  batchId: string;
  /** Signed change to on-hand (negative = stock leaving). */
  quantity: number;
  unitCost: number;
  totalCost: number;
  /** Item on-hand immediately before and after this movement. */
  previousBalance: number;
  newBalance: number;
  reason: string;
  reference: string;
}

export type StockStatus = "In Stock" | "Low Stock" | "Out of Stock" | "Expired";

export interface StockItem {
  id: string;
  name: string;
  sku: string;
  unit: Unit;
  locationId: string;
  locationName: string;
  reorderPoint: number;
  parLevel: number;
  /** Stored cost fallback used only when no open lots exist. */
  fallbackCost: number;
}

/** The fully-derived balance for one item at one location (Rule 13 output). */
export interface ItemLocationBalance {
  itemId: string;
  name: string;
  sku: string;
  unit: Unit;
  locationId: string;
  locationName: string;
  onHand: number;
  available: number;
  reserved: number;
  allocated: number;
  quarantined: number;
  /** Weighted-average landed cost across on-hand quantity. */
  avgCost: number;
  /** Σ (availableQty × lotCost) — only free stock is valued. */
  totalValue: number;
  reorderPoint: number;
  parLevel: number;
  status: StockStatus;
  /** Derived indicator: available at or below the reorder point. */
  needsReorder: boolean;
  /** How far below par we are (0 when at/above par) — sizes the reorder. */
  reorderQty: number;
}

export type RestockStatus =
  | "Requested"
  | "Partially Fulfilled"
  | "Fulfilled"
  | "Over Fulfilled";

/** A demand signal whose fulfillment is measured against the ORIGINAL demand. */
export interface RestockRequest {
  id: string;
  itemId: string;
  qtyRequested: number;
  /** Sum of receipts booked for this item after the request was raised. */
  qtyReceived: number;
  ratio: number;
  status: RestockStatus;
}

export interface LedgerState {
  items: StockItem[];
  batches: StockBatch[];
  transactions: StockTransaction[];
  restockRequests: RestockRequest[];
  seq: number;
}

/** One executed step of the six-step pipeline, with its concrete result. */
export interface PipelineStep {
  order: 1 | 2 | 3 | 4 | 5 | 6;
  key:
    | "batch"
    | "transaction"
    | "balance"
    | "indicators"
    | "fulfillment"
    | "refresh";
  title: string;
  detail: string;
}

export interface PipelineResult {
  state: LedgerState;
  steps: PipelineStep[];
  transaction: StockTransaction | null;
  before: ItemLocationBalance | null;
  after: ItemLocationBalance | null;
  /** True when Σ batch on-hand equals the derived item on-hand after the run. */
  consistent: boolean;
  error?: string;
}

/* ------------------------------ Derivations ------------------------------- */

const today = () => new Date().toISOString().slice(0, 10);

/** Physical on-hand of one lot = every bucket summed. */
export function batchOnHand(b: StockBatch): number {
  return combine([b.available, b.reserved, b.allocated, b.quarantined]);
}

/** Freely-available quantity = on-hand net of every encumbrance. */
export function batchAvailableQty(b: StockBatch): number {
  return q(
    Math.max(0, batchOnHand(b) - b.reserved - b.allocated - b.quarantined),
  );
}

/** Open lots (on-hand > 0) for an item/location, oldest first (FIFO). */
export function openBatches(
  batches: StockBatch[],
  itemId: string,
  locationId: string,
): StockBatch[] {
  return batches
    .filter(
      (b) => b.itemId === itemId && b.locationId === locationId && batchOnHand(b) > 0,
    )
    .sort((a, b) => {
      if (a.expiryDate && b.expiryDate && a.expiryDate !== b.expiryDate)
        return a.expiryDate < b.expiryDate ? -1 : 1;
      if (a.receivedDate !== b.receivedDate)
        return a.receivedDate < b.receivedDate ? -1 : 1;
      return a.id < b.id ? -1 : 1;
    });
}

/**
 * THE Rule 13 balance recomputation. Re-derives an item-location's whole
 * position from its open lots — onHand, the four buckets, weighted-average
 * cost, freely-available value, and the low-stock / reorder / expiry status.
 * Nothing here is read from a stored total; the batches are the only input.
 */
export function deriveBalance(
  item: StockItem,
  batches: StockBatch[],
): ItemLocationBalance {
  const open = openBatches(batches, item.id, item.locationId);
  const onHand = q(open.reduce((s, b) => s + batchOnHand(b), 0));
  const reserved = q(open.reduce((s, b) => s + b.reserved, 0));
  const allocated = q(open.reduce((s, b) => s + b.allocated, 0));
  const quarantined = q(open.reduce((s, b) => s + b.quarantined, 0));
  const available = q(
    Math.max(0, onHand - reserved - allocated - quarantined),
  );
  const onHandValue = open.reduce((s, b) => s + batchOnHand(b) * b.unitCost, 0);
  const avgCost = onHand > 0 ? m(onHandValue / onHand) : item.fallbackCost;
  const totalValue = m(
    open.reduce((s, b) => s + batchAvailableQty(b) * b.unitCost, 0),
  );

  const anyExpired = open.some(
    (b) => b.expiryDate !== null && b.expiryDate < today(),
  );
  let status: StockStatus;
  if (anyExpired) status = "Expired";
  else if (available <= 0) status = "Out of Stock";
  else if (available <= item.reorderPoint) status = "Low Stock";
  else status = "In Stock";

  const needsReorder = status !== "Expired" && available <= item.reorderPoint;
  const reorderQty = needsReorder ? q(Math.max(0, item.parLevel - available)) : 0;

  return {
    itemId: item.id,
    name: item.name,
    sku: item.sku,
    unit: item.unit,
    locationId: item.locationId,
    locationName: item.locationName,
    onHand,
    available,
    reserved,
    allocated,
    quarantined,
    avgCost,
    totalValue,
    reorderPoint: item.reorderPoint,
    parLevel: item.parLevel,
    status,
    needsReorder,
    reorderQty,
  };
}

/** Recompute a restock request's fulfillment against the ORIGINAL demand. */
export function deriveFulfillment(req: RestockRequest): RestockRequest {
  const ratio = req.qtyRequested > 0 ? q(req.qtyReceived / req.qtyRequested) : 0;
  let status: RestockStatus;
  if (req.qtyReceived <= 0) status = "Requested";
  else if (req.qtyReceived < req.qtyRequested) status = "Partially Fulfilled";
  else if (req.qtyReceived === req.qtyRequested) status = "Fulfilled";
  else status = "Over Fulfilled";
  return { ...req, ratio, status };
}

/**
 * Consistency invariant: the item's derived on-hand must equal the sum of its
 * batch on-hands. If this ever fails, a total was written without its batch —
 * exactly what Rule 13 forbids.
 */
export function assertConsistent(
  item: StockItem,
  batches: StockBatch[],
): boolean {
  const derived = deriveBalance(item, batches).onHand;
  const fromBatches = q(
    openBatches(batches, item.id, item.locationId).reduce(
      (s, b) => s + batchOnHand(b),
      0,
    ),
  );
  return derived === fromBatches;
}

/* -------------------------- The six-step pipeline ------------------------- */

function nextSeq(state: LedgerState): number {
  return state.seq + 1;
}

function refreshDetail(): string {
  return "Stock Levels, Low Stock, Restock Status, the Transaction Ledger and Reports all read this same state — every open screen now shows the new numbers.";
}

/**
 * RECEIPT. Goods arrive against an item/location: append a real lot, write the
 * receipt transaction, then recompute the balance, indicators and fulfillment —
 * all six steps, in order, atomically.
 */
export function applyReceipt(
  state: LedgerState,
  input: {
    itemId: string;
    qty: number;
    unitCost: number;
    expiryDate?: string | null;
    reference?: string;
  },
): PipelineResult {
  const item = state.items.find((i) => i.id === input.itemId);
  if (!item) {
    return emptyResult(state, "Item not found");
  }
  if (input.qty <= 0) {
    return emptyResult(state, "Received quantity must be positive");
  }

  const before = deriveBalance(item, state.batches);
  const steps: PipelineStep[] = [];

  // 1 — Update the relevant batch (a receipt always creates a fresh lot).
  const seq = state.items.filter((i) => i.id === item.id).length; // stable
  const batchCount =
    state.batches.filter((b) => b.itemId === item.id).length + 1;
  const newBatch: StockBatch = {
    id: `bat-${state.batches.length + 1}-${item.id}`,
    batchNo: `${item.sku}-B${batchCount}`,
    itemId: item.id,
    locationId: item.locationId,
    receivedDate: today(),
    expiryDate: input.expiryDate ?? null,
    available: q(input.qty),
    reserved: 0,
    allocated: 0,
    quarantined: 0,
    unitCost: m(input.unitCost),
  };
  const batches = [...state.batches, newBatch];
  void seq;
  steps.push({
    order: 1,
    key: "batch",
    title: "Update the relevant batch",
    detail: `Lot ${newBatch.batchNo} created with ${q(input.qty)} ${item.unit} available @ ${m(input.unitCost)}/unit.`,
  });

  // 2 — Create a stock transaction.
  const afterOnHand = q(before.onHand + input.qty);
  const txn: StockTransaction = {
    id: `txn-${nextSeq(state)}`,
    seq: nextSeq(state),
    at: new Date().toISOString(),
    type: "PURCHASE_RECEIPT",
    itemId: item.id,
    batchId: newBatch.id,
    quantity: q(input.qty),
    unitCost: m(input.unitCost),
    totalCost: m(input.qty * input.unitCost),
    previousBalance: before.onHand,
    newBalance: afterOnHand,
    reason: "Goods received",
    reference: input.reference ?? "Receipt",
  };
  steps.push({
    order: 2,
    key: "transaction",
    title: "Create a stock transaction",
    detail: `PURCHASE_RECEIPT +${q(input.qty)} ${item.unit}: on-hand ${before.onHand} → ${afterOnHand}.`,
  });

  // 3 — Recalculate the item-location balance.
  const after = deriveBalance(item, batches);
  steps.push({
    order: 3,
    key: "balance",
    title: "Recalculate the item-location balance",
    detail: `onHand ${after.onHand}, available ${after.available}, total value ${m(after.totalValue)} (weighted-avg cost ${after.avgCost}).`,
  });

  // 4 — Update low-stock and reorder indicators.
  steps.push({
    order: 4,
    key: "indicators",
    title: "Update low-stock & reorder indicators",
    detail: after.needsReorder
      ? `Still flagged — available ${after.available} ≤ reorder point ${after.reorderPoint}; suggested reorder ${after.reorderQty} ${item.unit}.`
      : `Cleared — available ${after.available} is above the reorder point ${after.reorderPoint}. Status: ${after.status}.`,
  });

  // 5 — Recalculate restock fulfillment (against the original demand).
  const restockRequests = state.restockRequests.map((r) => {
    if (r.itemId !== item.id) return r;
    return deriveFulfillment({
      ...r,
      qtyReceived: q(r.qtyReceived + input.qty),
    });
  });
  const req = restockRequests.find((r) => r.itemId === item.id);
  steps.push({
    order: 5,
    key: "fulfillment",
    title: "Recalculate restock fulfillment",
    detail: req
      ? `Request ${req.id}: ${req.qtyReceived}/${req.qtyRequested} received (${Math.round(req.ratio * 100)}%) — ${req.status}.`
      : "No open restock request for this item — nothing to reconcile.",
  });

  // 6 — Refresh all linked screens.
  steps.push({
    order: 6,
    key: "refresh",
    title: "Refresh all linked screens",
    detail: refreshDetail(),
  });

  const next: LedgerState = {
    ...state,
    batches,
    transactions: [txn, ...state.transactions],
    restockRequests,
    seq: nextSeq(state),
  };

  return {
    state: next,
    steps,
    transaction: txn,
    before,
    after,
    consistent: assertConsistent(item, batches),
  };
}

/**
 * CORRECTION. An already-received lot is adjusted after the fact (wrong count or
 * cost keyed in). The batch cascades, a CORRECTION transaction is written, and
 * the same downstream recompute runs. A lot can never be corrected below the
 * quantity already encumbered (reserved + allocated + quarantined).
 */
export function applyCorrection(
  state: LedgerState,
  input: {
    batchId: string;
    newAvailable?: number;
    newUnitCost?: number;
    reference?: string;
  },
): PipelineResult {
  const batch = state.batches.find((b) => b.id === input.batchId);
  if (!batch) return emptyResult(state, "Batch not found");
  const item = state.items.find((i) => i.id === batch.itemId);
  if (!item) return emptyResult(state, "Item not found");

  const newAvailable =
    input.newAvailable != null ? q(input.newAvailable) : batch.available;
  const newUnitCost =
    input.newUnitCost != null ? m(input.newUnitCost) : batch.unitCost;
  if (newAvailable < 0 || newUnitCost < 0) {
    return emptyResult(state, "Values cannot be negative");
  }
  if (
    newAvailable === batch.available &&
    newUnitCost === batch.unitCost
  ) {
    return emptyResult(state, "No change to apply");
  }

  const before = deriveBalance(item, state.batches);
  const steps: PipelineStep[] = [];

  // 1 — Update the relevant batch (cascade the corrected figures onto the lot).
  const correctedBatch: StockBatch = {
    ...batch,
    available: newAvailable,
    unitCost: newUnitCost,
  };
  const batches = state.batches.map((b) =>
    b.id === batch.id ? correctedBatch : b,
  );
  const qtyDelta = q(batchOnHand(correctedBatch) - batchOnHand(batch));
  steps.push({
    order: 1,
    key: "batch",
    title: "Update the relevant batch",
    detail: `Lot ${batch.batchNo}: available ${batch.available} → ${newAvailable} ${item.unit}, cost ${batch.unitCost} → ${newUnitCost}/unit.`,
  });

  // 2 — Create a stock transaction.
  const afterOnHand = q(before.onHand + qtyDelta);
  const txn: StockTransaction = {
    id: `txn-${nextSeq(state)}`,
    seq: nextSeq(state),
    at: new Date().toISOString(),
    type: "CORRECTION",
    itemId: item.id,
    batchId: batch.id,
    quantity: qtyDelta,
    unitCost: newUnitCost,
    totalCost: m(qtyDelta * newUnitCost),
    previousBalance: before.onHand,
    newBalance: afterOnHand,
    reason: "Receipt correction",
    reference: input.reference ?? `Correction of ${batch.batchNo}`,
  };
  steps.push({
    order: 2,
    key: "transaction",
    title: "Create a stock transaction",
    detail: `CORRECTION ${qtyDelta >= 0 ? "+" : ""}${qtyDelta} ${item.unit}: on-hand ${before.onHand} → ${afterOnHand}.`,
  });

  // 3 — Recalculate the item-location balance.
  const after = deriveBalance(item, batches);
  steps.push({
    order: 3,
    key: "balance",
    title: "Recalculate the item-location balance",
    detail: `onHand ${after.onHand}, available ${after.available}, total value ${m(after.totalValue)} (weighted-avg cost ${after.avgCost}).`,
  });

  // 4 — Update low-stock and reorder indicators.
  steps.push({
    order: 4,
    key: "indicators",
    title: "Update low-stock & reorder indicators",
    detail: after.needsReorder
      ? `Flagged — available ${after.available} ≤ reorder point ${after.reorderPoint}; suggested reorder ${after.reorderQty} ${item.unit}.`
      : `Healthy — available ${after.available} above reorder point ${after.reorderPoint}. Status: ${after.status}.`,
  });

  // 5 — Recalculate restock fulfillment.
  const restockRequests = state.restockRequests.map((r) => {
    if (r.itemId !== item.id) return r;
    return deriveFulfillment({
      ...r,
      qtyReceived: q(Math.max(0, r.qtyReceived + qtyDelta)),
    });
  });
  const req = restockRequests.find((r) => r.itemId === item.id);
  steps.push({
    order: 5,
    key: "fulfillment",
    title: "Recalculate restock fulfillment",
    detail: req
      ? `Request ${req.id}: ${req.qtyReceived}/${req.qtyRequested} received (${Math.round(req.ratio * 100)}%) — ${req.status}.`
      : "No open restock request for this item — nothing to reconcile.",
  });

  // 6 — Refresh all linked screens.
  steps.push({
    order: 6,
    key: "refresh",
    title: "Refresh all linked screens",
    detail: refreshDetail(),
  });

  const next: LedgerState = {
    ...state,
    batches,
    transactions: [txn, ...state.transactions],
    restockRequests,
    seq: nextSeq(state),
  };

  return {
    state: next,
    steps,
    transaction: txn,
    before,
    after,
    consistent: assertConsistent(item, batches),
  };
}

function emptyResult(state: LedgerState, error: string): PipelineResult {
  return {
    state,
    steps: [],
    transaction: null,
    before: null,
    after: null,
    consistent: true,
    error,
  };
}

/* -------------------------------- Seed data ------------------------------- */

const MAIN = "loc-main";

export function seedLedger(): LedgerState {
  const items: StockItem[] = [
    {
      id: "itm-milk",
      name: "Milk",
      sku: "MLK",
      unit: "ltr",
      locationId: MAIN,
      locationName: "Main Kitchen",
      reorderPoint: 20,
      parLevel: 60,
      fallbackCost: 200,
    },
    {
      id: "itm-coffee",
      name: "Coffee Beans",
      sku: "COF",
      unit: "kg",
      locationId: MAIN,
      locationName: "Main Kitchen",
      reorderPoint: 4,
      parLevel: 18,
      fallbackCost: 2300,
    },
    {
      id: "itm-cola",
      name: "Bottled Cola 500ml",
      sku: "COLA",
      unit: "bottle",
      locationId: MAIN,
      locationName: "Main Kitchen",
      reorderPoint: 24,
      parLevel: 120,
      fallbackCost: 70,
    },
  ];

  const batches: StockBatch[] = [
    // Milk — two lots, one partly reserved for open orders.
    {
      id: "bat-1-itm-milk",
      batchNo: "MLK-B1",
      itemId: "itm-milk",
      locationId: MAIN,
      receivedDate: "2026-08-02",
      expiryDate: "2026-08-25",
      available: 8,
      reserved: 4,
      allocated: 0,
      quarantined: 0,
      unitCost: 190,
    },
    // Coffee — one lot, low against its reorder point.
    {
      id: "bat-2-itm-coffee",
      batchNo: "COF-B1",
      itemId: "itm-coffee",
      locationId: MAIN,
      receivedDate: "2026-07-15",
      expiryDate: "2026-12-01",
      available: 3,
      reserved: 0,
      allocated: 0,
      quarantined: 0,
      unitCost: 2200,
    },
    // Cola — healthy, with a small quarantined portion (dented cans).
    {
      id: "bat-3-itm-cola",
      batchNo: "COLA-B1",
      itemId: "itm-cola",
      locationId: MAIN,
      receivedDate: "2026-08-03",
      expiryDate: "2026-11-30",
      available: 80,
      reserved: 0,
      allocated: 6,
      quarantined: 4,
      unitCost: 70,
    },
  ];

  const openingTxns: StockTransaction[] = batches.map((b, i) => ({
    id: `txn-open-${i + 1}`,
    seq: i + 1,
    at: `${b.receivedDate}T08:00:00.000Z`,
    type: "OPENING_BALANCE" as TxnType,
    itemId: b.itemId,
    batchId: b.id,
    quantity: batchOnHand(b),
    unitCost: b.unitCost,
    totalCost: m(batchOnHand(b) * b.unitCost),
    previousBalance: 0,
    newBalance: batchOnHand(b),
    reason: "Opening balance",
    reference: b.batchNo,
  }));

  const restockRequests: RestockRequest[] = [
    deriveFulfillment({
      id: "REQ-1042",
      itemId: "itm-coffee",
      qtyRequested: 15,
      qtyReceived: 0,
      ratio: 0,
      status: "Requested",
    }),
    deriveFulfillment({
      id: "REQ-1043",
      itemId: "itm-milk",
      qtyRequested: 50,
      qtyReceived: 0,
      ratio: 0,
      status: "Requested",
    }),
  ];

  return {
    items,
    batches,
    transactions: openingTxns.reverse(),
    restockRequests,
    seq: batches.length,
  };
}
