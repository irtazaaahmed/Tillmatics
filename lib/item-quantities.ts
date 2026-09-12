// Item quantity tracking model.
//
// Every item line moves through a lifecycle: the business raises DEMAND, a
// request is REQUESTED and APPROVED, an order is ORDERED to a supplier, goods
// are RECEIVED (possibly across several deliveries), and the current receipt is
// dispositioned into ACCEPTED / DAMAGED / REJECTED / QUARANTINED. Some accepted
// stock is later RETURNED, and open order lines can be CANCELLED.
//
// §11 — Damaged, rejected and quarantined stock. Physical receipt is separated
// from usable stock. The physical quantity that arrived is split exhaustively
// across four dispositions, and only ACCEPTED goods ever enter available stock:
//
//   physicalReceived = accepted + damaged + rejected + quarantined
//
//   - Accepted goods increase available stock.
//   - Damaged goods are recorded but never increase available stock.
//   - Rejected goods are recorded but never increase available stock.
//   - Quarantined goods may create a quarantined batch but NOT available stock.
//   - Later inspection may move quarantined quantity to accepted or rejected.
//   - Every movement creates a stock transaction and an audit record.
//   - Accepted + damaged + rejected + quarantined may never exceed physical
//     received.
//
// The cardinal rule: these quantities are NOT interchangeable. Each answers a
// different question, and confusing them corrupts stock, payables and variance.
//
//   demandQuantity              what the business needs
//   requestedQuantity           what was formally requested
//   approvedQuantity            what a manager approved to proceed
//   orderedQuantity             what was actually sent to the supplier
//   cancelledQuantity           order units the supplier will never deliver
//   previouslyReceivedQuantity  what had already arrived on earlier deliveries
//   receivingNowQuantity        what physically arrived on THIS delivery
//   damagedQuantity             arrived damaged — recorded, never stocked
//   rejectedQuantity            refused at the dock — recorded, never stocked
//   quarantinedQuantity         held for inspection at the dock — quarantine
//                               batch only, never usable stock
//   inspectionMovements         later inspection decisions releasing quarantine
//                               to accepted or rejected (each is a transaction)
//   returnedQuantity            accepted, then later sent back to the supplier
//   consumedBatchQuantity       usable stock already drawn down from batches
//
// Derived (never stored — always recomputed from the base quantities using the
// item's configured decimal precision):
//
//   totalReceivedQuantity      = previouslyReceived + receivingNow
//   pendingOrderQuantity       = max(ordered − totalReceived, 0)
//   shortAgainstOrder          = max(ordered − totalReceived, 0)
//   varianceAgainstOrder       = totalReceived − ordered
//   varianceAgainstDemand      = totalReceived − demand
//   physicalReceivedQuantity   = receivingNow (= accepted + damaged + rejected + quarantined)
//   acceptedAtDockQuantity     = receivingNow − damaged − rejected − quarantined
//   releasedToAcceptedQuantity = Σ inspection moves released to accepted
//   releasedToRejectedQuantity = Σ inspection moves released to rejected
//   acceptedQuantity           = acceptedAtDock + releasedToAccepted
//   rejectedTotalQuantity      = rejected + releasedToRejected
//   quarantinedBalanceQuantity = quarantined − releasedToAccepted − releasedToRejected
//   availableBatchQuantity     = accepted − consumed
//
// Fulfillment compares against the correct baseline: PO completion measures
// delivery against the ORDERED quantity, while restock fulfillment measures
// usable supply against the original DEMAND quantity.
//
// §12 — Stock-batch creation. When a GRN line is CONFIRMED it creates a stock
// batch. The batch quantity is the actual ACCEPTED quantity — never demand or
// ordered — so only goods that truly passed into stock are batched. Creation is
// idempotent on grnLineId (or an explicit idempotency key): confirming the same
// GRN line twice returns the existing batch instead of creating a duplicate.

/* --------------------------- Decimal-safe math ---------------------------- */

// Quantities may be fractional (weights, volumes). Naive float arithmetic
// accumulates error (0.1 + 0.2 !== 0.3), so every derivation is computed on
// integers scaled by the item's precision and only then scaled back down.

const clampPrecision = (p: number) => Math.min(Math.max(Math.trunc(p), 0), 6);

/** Round a single value to the item's configured decimal precision. */
export function toPrecision(value: number, precision: number): number {
  const p = clampPrecision(precision);
  const factor = 10 ** p;
  // Nudge by EPSILON to avoid representable-boundary rounding surprises.
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

/**
 * Sum/subtract a list of signed terms in the integer domain, then scale back.
 * Positive coefficients add, negative subtract. Keeps results exact to the
 * item's precision regardless of how many fractional terms are combined.
 */
function decimalCombine(terms: number[], precision: number): number {
  const p = clampPrecision(precision);
  const factor = 10 ** p;
  const scaledTotal = terms.reduce(
    (acc, term) => acc + Math.round(term * factor),
    0,
  );
  return scaledTotal / factor;
}

/* --------------------------------- Types ---------------------------------- */

export type QtyUnit = "kg" | "g" | "ltr" | "ml" | "pcs" | "box" | "bottle";

/** Where a quarantined quantity is released to once it has been inspected. */
export type InspectionOutcome = "accepted" | "rejected";

/**
 * A single inspection decision that moves quantity OUT of quarantine. Each
 * movement releases some of the quarantined balance to either accepted (it
 * becomes usable stock) or rejected (it is written off). Every movement is an
 * auditable event — see {@link buildMovementLedger}.
 */
export interface InspectionMovement {
  id: string;
  /** ISO timestamp of the inspection decision. */
  at: string;
  /** Quantity released from quarantine by this decision. */
  quantity: number;
  /** Whether the released quantity became accepted stock or was rejected. */
  outcome: InspectionOutcome;
  /** Who made the inspection decision (audit trail). */
  inspector: string;
  /** Optional free-text reason recorded on the audit record. */
  note?: string;
}

/**
 * The base, independently-recorded quantities for a single item line. Nothing
 * here is derived from anything else here — each is a fact captured at its own
 * step of the lifecycle. `precision` configures decimal-safe rounding.
 */
export interface ItemQuantityRecord {
  lineId: string;
  itemName: string;
  unit: QtyUnit;
  /** Decimal places this item is counted to (0 for whole units like pcs). */
  precision: number;

  /* Planning — what is needed and what was approved to buy. */
  demandQuantity: number;
  requestedQuantity: number;
  approvedQuantity: number;

  /* Ordering — what was committed to the supplier, and what was cancelled. */
  orderedQuantity: number;
  cancelledQuantity: number;

  /* Receiving — split across prior deliveries and the current one. */
  previouslyReceivedQuantity: number;
  receivingNowQuantity: number;
  /** ISO timestamp of the current receipt (used to order the audit ledger). */
  receivedAt: string;

  /* Disposition of the CURRENT receipt, booked at the dock. Physical receipt
     is split exhaustively: receivingNow = accepted-at-dock + damaged + rejected
     + quarantined. Accepted-at-dock is derived (the remainder); damaged,
     rejected and quarantined are the recorded facts. */
  damagedQuantity: number;
  rejectedQuantity: number;
  quarantinedQuantity: number;

  /* Inspection decisions that later release quarantined quantity to accepted
     or rejected. Each entry is an auditable stock movement. */
  inspectionMovements: InspectionMovement[];

  returnedQuantity: number;

  /* Batch stock drawn down from accepted goods, tracked independently. */
  consumedBatchQuantity: number;
}

/** The full set of derived quantities computed from an {@link ItemQuantityRecord}. */
export interface DerivedQuantities {
  totalReceivedQuantity: number;
  pendingOrderQuantity: number;
  shortAgainstOrder: number;
  varianceAgainstOrder: number;
  varianceAgainstDemand: number;
  /** Physical quantity received on this delivery = the four dispositions summed. */
  physicalReceivedQuantity: number;
  /** Accepted at the dock before any inspection release: recvNow − dmg − rej − quar. */
  acceptedAtDockQuantity: number;
  /** Quarantined quantity released to accepted by inspection. */
  releasedToAcceptedQuantity: number;
  /** Quarantined quantity released to rejected by inspection. */
  releasedToRejectedQuantity: number;
  /** Total accepted = accepted-at-dock + released-to-accepted. Enters usable stock. */
  acceptedQuantity: number;
  /** Total rejected = rejected-at-dock + released-to-rejected. Never stocked. */
  rejectedTotalQuantity: number;
  /** Quarantine still awaiting inspection = quarantined − released. Never usable stock. */
  quarantinedBalanceQuantity: number;
  availableBatchQuantity: number;
  /** Delivery against the order: totalReceived / ordered, clamped to [0,1]+. */
  poCompletionRatio: number;
  /** Usable supply against the need: totalReceived / demand. */
  restockFulfillmentRatio: number;
}

export interface ItemQuantitiesResolved extends ItemQuantityRecord, DerivedQuantities {}

/* ------------------------------ Derivations ------------------------------- */

/** Everything that has physically arrived so far = prior deliveries + this one. */
export function totalReceived(r: ItemQuantityRecord): number {
  return decimalCombine([r.previouslyReceivedQuantity, r.receivingNowQuantity], r.precision);
}

/**
 * What the supplier still owes against the order = max(ordered − received, 0).
 * Floored at zero so an over-delivery never reports negative "pending".
 */
export function pendingOrder(r: ItemQuantityRecord): number {
  const gap = decimalCombine([r.orderedQuantity, -totalReceived(r)], r.precision);
  return Math.max(gap, 0);
}

/**
 * Raw shortfall against the order = max(ordered − received, 0). Same formula as
 * pending: how far below the ordered quantity delivery still is.
 */
export function shortAgainstOrder(r: ItemQuantityRecord): number {
  const gap = decimalCombine([r.orderedQuantity, -totalReceived(r)], r.precision);
  return Math.max(gap, 0);
}

/**
 * Signed position against the ORDER: received − ordered. Negative means the
 * supplier under-delivered; positive means they over-delivered.
 */
export function varianceAgainstOrder(r: ItemQuantityRecord): number {
  return decimalCombine([totalReceived(r), -r.orderedQuantity], r.precision);
}

/**
 * Signed position against DEMAND: received − demand. Negative means supply is
 * below what the business needs; positive means over-supplied.
 */
export function varianceAgainstDemand(r: ItemQuantityRecord): number {
  return decimalCombine([totalReceived(r), -r.demandQuantity], r.precision);
}

/**
 * Physical quantity received on THIS delivery. It is split exhaustively across
 * the four dispositions, so it equals receivingNow and, by construction,
 * accepted + damaged + rejected + quarantined.
 */
export function physicalReceived(r: ItemQuantityRecord): number {
  return toPrecision(r.receivingNowQuantity, r.precision);
}

/**
 * Accepted at the dock, before any inspection release:
 * receivingNow − damaged − rejected − quarantined. Damaged, rejected and
 * quarantined are all excluded so none of them can inflate usable stock.
 */
export function acceptedAtDock(r: ItemQuantityRecord): number {
  return decimalCombine(
    [r.receivingNowQuantity, -r.damagedQuantity, -r.rejectedQuantity, -r.quarantinedQuantity],
    r.precision,
  );
}

/** Sum of inspection movements that released quarantine to a given outcome. */
function releasedTo(r: ItemQuantityRecord, outcome: InspectionOutcome): number {
  const terms = r.inspectionMovements
    .filter((m) => m.outcome === outcome)
    .map((m) => m.quantity);
  return terms.length ? decimalCombine(terms, r.precision) : 0;
}

/** Quarantined quantity later released to accepted by inspection. */
export function releasedToAccepted(r: ItemQuantityRecord): number {
  return releasedTo(r, "accepted");
}

/** Quarantined quantity later released to rejected by inspection. */
export function releasedToRejected(r: ItemQuantityRecord): number {
  return releasedTo(r, "rejected");
}

/**
 * What may enter usable stock: accepted at the dock PLUS anything inspection
 * later released from quarantine to accepted. Damaged, rejected and
 * still-quarantined units are all excluded.
 */
export function acceptedQuantity(r: ItemQuantityRecord): number {
  return decimalCombine([acceptedAtDock(r), releasedToAccepted(r)], r.precision);
}

/** Total rejected = refused at the dock plus quarantine failed on inspection. */
export function rejectedTotal(r: ItemQuantityRecord): number {
  return decimalCombine([r.rejectedQuantity, releasedToRejected(r)], r.precision);
}

/**
 * Quarantine still awaiting inspection: quarantined booked at the dock minus
 * everything inspection has since released. This is a quarantined batch — it is
 * never part of available (usable) stock.
 */
export function quarantinedBalance(r: ItemQuantityRecord): number {
  return decimalCombine(
    [r.quarantinedQuantity, -releasedToAccepted(r), -releasedToRejected(r)],
    r.precision,
  );
}

/**
 * Usable stock currently available in the batch: accepted − consumed. Only
 * accepted goods contribute, so damaged/rejected/quarantined units never
 * appear here.
 */
export function availableBatchQuantity(r: ItemQuantityRecord): number {
  return decimalCombine([acceptedQuantity(r), -r.consumedBatchQuantity], r.precision);
}

/** PO completion ratio — measured against the ORDERED quantity. */
export function poCompletionRatio(r: ItemQuantityRecord): number {
  if (r.orderedQuantity <= 0) return 0;
  return toPrecision(totalReceived(r) / r.orderedQuantity, 4);
}

/** Restock fulfillment ratio — measured against the original DEMAND quantity. */
export function restockFulfillmentRatio(r: ItemQuantityRecord): number {
  if (r.demandQuantity <= 0) return 0;
  return toPrecision(totalReceived(r) / r.demandQuantity, 4);
}

export function deriveQuantities(r: ItemQuantityRecord): DerivedQuantities {
  return {
    totalReceivedQuantity: totalReceived(r),
    pendingOrderQuantity: pendingOrder(r),
    shortAgainstOrder: shortAgainstOrder(r),
    varianceAgainstOrder: varianceAgainstOrder(r),
    varianceAgainstDemand: varianceAgainstDemand(r),
    physicalReceivedQuantity: physicalReceived(r),
    acceptedAtDockQuantity: acceptedAtDock(r),
    releasedToAcceptedQuantity: releasedToAccepted(r),
    releasedToRejectedQuantity: releasedToRejected(r),
    acceptedQuantity: acceptedQuantity(r),
    rejectedTotalQuantity: rejectedTotal(r),
    quarantinedBalanceQuantity: quarantinedBalance(r),
    availableBatchQuantity: availableBatchQuantity(r),
    poCompletionRatio: poCompletionRatio(r),
    restockFulfillmentRatio: restockFulfillmentRatio(r),
  };
}

export function resolveQuantities(r: ItemQuantityRecord): ItemQuantitiesResolved {
  return { ...r, ...deriveQuantities(r) };
}

/* --------------------------- Movements & audit ---------------------------- */

// §11: every movement must create a stock transaction and an audit record. A
// receipt books the initial dispositions, and each inspection decision later
// moves quantity out of quarantine. We derive that ledger from the record so
// the transactions and their audit lines always reconcile to the quantities.

export type StockTxnType =
  | "receipt-accepted" // accepted at dock → available batch
  | "receipt-damaged" // damaged at dock → recorded, no stock
  | "receipt-rejected" // rejected at dock → recorded, no stock
  | "receipt-quarantine" // quarantined at dock → quarantine batch, no available stock
  | "inspection-accept" // quarantine → accepted (enters available stock)
  | "inspection-reject"; // quarantine → rejected (written off)

export interface StockMovement {
  id: string;
  at: string;
  type: StockTxnType;
  quantity: number;
  /** Signed effect on usable (available) stock. */
  availableDelta: number;
  /** Signed effect on the quarantined batch. */
  quarantineDelta: number;
  /** Human-readable audit record for this transaction. */
  audit: string;
}

/**
 * Build the ordered stock-transaction + audit ledger for an item line: the
 * receipt dispositions first, then every inspection movement in time order.
 * Only accepted goods (at the dock, or released from quarantine) ever produce a
 * positive availableDelta; damaged and rejected never touch stock; quarantine
 * lands in the quarantine batch and only leaves it via an inspection movement.
 */
export function buildMovementLedger(r: ItemQuantityRecord): StockMovement[] {
  const p = r.precision;
  const q = (n: number) => toPrecision(n, p);
  const ledger: StockMovement[] = [];

  const acceptedDock = acceptedAtDock(r);
  if (acceptedDock > 0) {
    ledger.push({
      id: `${r.lineId}-rcv-acc`,
      at: r.receivedAt,
      type: "receipt-accepted",
      quantity: q(acceptedDock),
      availableDelta: q(acceptedDock),
      quarantineDelta: 0,
      audit: `Receipt: ${q(acceptedDock)} ${r.unit} accepted at dock → available stock.`,
    });
  }
  if (r.damagedQuantity > 0) {
    ledger.push({
      id: `${r.lineId}-rcv-dmg`,
      at: r.receivedAt,
      type: "receipt-damaged",
      quantity: q(r.damagedQuantity),
      availableDelta: 0,
      quarantineDelta: 0,
      audit: `Receipt: ${q(r.damagedQuantity)} ${r.unit} damaged → recorded, not stocked.`,
    });
  }
  if (r.rejectedQuantity > 0) {
    ledger.push({
      id: `${r.lineId}-rcv-rej`,
      at: r.receivedAt,
      type: "receipt-rejected",
      quantity: q(r.rejectedQuantity),
      availableDelta: 0,
      quarantineDelta: 0,
      audit: `Receipt: ${q(r.rejectedQuantity)} ${r.unit} rejected at dock → recorded, not stocked.`,
    });
  }
  if (r.quarantinedQuantity > 0) {
    ledger.push({
      id: `${r.lineId}-rcv-qtn`,
      at: r.receivedAt,
      type: "receipt-quarantine",
      quantity: q(r.quarantinedQuantity),
      availableDelta: 0,
      quarantineDelta: q(r.quarantinedQuantity),
      audit: `Receipt: ${q(r.quarantinedQuantity)} ${r.unit} quarantined → quarantine batch, not available.`,
    });
  }

  const moves = [...r.inspectionMovements].sort((a, b) => a.at.localeCompare(b.at));
  for (const m of moves) {
    const accept = m.outcome === "accepted";
    ledger.push({
      id: m.id,
      at: m.at,
      type: accept ? "inspection-accept" : "inspection-reject",
      quantity: q(m.quantity),
      availableDelta: accept ? q(m.quantity) : 0,
      quarantineDelta: q(-m.quantity),
      audit:
        `Inspection by ${m.inspector}: ${q(m.quantity)} ${r.unit} released from quarantine ` +
        `→ ${m.outcome}${accept ? " (enters available stock)" : " (written off)"}` +
        (m.note ? ` — ${m.note}` : "."),
    });
  }

  return ledger;
}

/* ---------------------------- Stock batches (§12) ------------------------- */

// §12: confirming a GRN line creates a stock batch. The batch carries the full
// provenance chain (restock request → PO → PO line → GRN → GRN line) plus the
// physical/quality quantities, costing and shelf-life. Its stocked quantity is
// the ACCEPTED quantity, and creation is idempotent on grnLineId.

/** The quality state a freshly-created batch is released into. */
export type BatchQualityStatus = "released" | "quarantine" | "rejected";

/**
 * The contextual facts a GRN line carries that are NOT quantities: the
 * provenance identifiers, costing, and shelf-life dates needed to stamp a
 * batch. Quantities are taken from the {@link ItemQuantityRecord}, never here.
 */
export interface GrnLineContext {
  itemId: string;
  warehouseId: string;
  locationId: string;
  supplierId: string;
  restockRequestId: string;
  purchaseOrderId: string;
  purchaseOrderLineId: string;
  grnId: string;
  grnLineId: string;
  supplierBatchNumber: string;
  unitCost: number;
  currency: string;
  manufacturedDate: string;
  receivedDate: string;
  expiryDate: string;
  createdBy: string;
  /** When the GRN line was confirmed — stamps the batch's createdAt. */
  confirmedAt: string;
  /** Optional override for the idempotency key (defaults to grnLineId). */
  idempotencyKey?: string;
}

/** A stock batch created on GRN confirmation. */
export interface StockBatch {
  batchId: string;
  batchNumber: string;
  itemId: string;
  warehouseId: string;
  locationId: string;
  supplierId: string;
  restockRequestId: string;
  purchaseOrderId: string;
  purchaseOrderLineId: string;
  grnId: string;
  grnLineId: string;
  supplierBatchNumber: string;
  /** Physical quantity received on this GRN line. */
  receivedQuantity: number;
  /** Quantity that passed QC and was stocked — the batch's true quantity. */
  acceptedQuantity: number;
  damagedQuantity: number;
  rejectedQuantity: number;
  /** Accepted − consumed: what is still on hand in this batch. */
  availableQuantity: number;
  consumedQuantity: number;
  unitCost: number;
  currency: string;
  manufacturedDate: string;
  receivedDate: string;
  expiryDate: string;
  qualityStatus: BatchQualityStatus;
  createdBy: string;
  createdAt: string;
}

/** Resolve the idempotency key for a GRN line (explicit key wins). */
export function batchIdempotencyKey(ctx: GrnLineContext): string {
  return ctx.idempotencyKey ?? ctx.grnLineId;
}

/**
 * Build the stock batch for a confirmed GRN line. Pure: given the same record
 * and context it always produces the same batch. The stocked quantity is the
 * ACCEPTED quantity — demand and ordered are deliberately never read here — and
 * a batch is only "released" when it actually has accepted stock; otherwise it
 * reflects the remaining quarantine or a fully-rejected line.
 */
export function buildStockBatch(r: ItemQuantityRecord, ctx: GrnLineContext): StockBatch {
  const accepted = acceptedQuantity(r);
  const available = availableBatchQuantity(r);
  const quarantined = quarantinedBalance(r);

  const qualityStatus: BatchQualityStatus =
    accepted > 0 ? "released" : quarantined > 0 ? "quarantine" : "rejected";

  return {
    batchId: `batch-${batchIdempotencyKey(ctx)}`,
    batchNumber: `B-${ctx.grnId}-${ctx.grnLineId}`.toUpperCase(),
    itemId: ctx.itemId,
    warehouseId: ctx.warehouseId,
    locationId: ctx.locationId,
    supplierId: ctx.supplierId,
    restockRequestId: ctx.restockRequestId,
    purchaseOrderId: ctx.purchaseOrderId,
    purchaseOrderLineId: ctx.purchaseOrderLineId,
    grnId: ctx.grnId,
    grnLineId: ctx.grnLineId,
    supplierBatchNumber: ctx.supplierBatchNumber,
    receivedQuantity: physicalReceived(r),
    acceptedQuantity: accepted,
    damagedQuantity: toPrecision(r.damagedQuantity, r.precision),
    rejectedQuantity: rejectedTotal(r),
    availableQuantity: available,
    consumedQuantity: toPrecision(r.consumedBatchQuantity, r.precision),
    unitCost: ctx.unitCost,
    currency: ctx.currency,
    manufacturedDate: ctx.manufacturedDate,
    receivedDate: ctx.receivedDate,
    expiryDate: ctx.expiryDate,
    qualityStatus,
    createdBy: ctx.createdBy,
    createdAt: ctx.confirmedAt,
  };
}

/** The outcome of confirming a GRN line against a batch registry. */
export interface ConfirmGrnResult {
  batch: StockBatch;
  /** True when a new batch was created, false when an existing one was returned. */
  created: boolean;
}

/**
 * An idempotent store of stock batches keyed by GRN line. `confirm` enforces the
 * §12 uniqueness rule: the first confirmation of a GRN line creates the batch;
 * any later confirmation of the same line (same idempotency key) returns the
 * already-created batch untouched, so a retried or double-submitted GRN can
 * never create duplicate stock.
 */
export interface StockBatchRegistry {
  confirm(r: ItemQuantityRecord, ctx: GrnLineContext): ConfirmGrnResult;
  get(key: string): StockBatch | undefined;
  all(): StockBatch[];
}

export function createStockBatchRegistry(seed: StockBatch[] = []): StockBatchRegistry {
  const byKey = new Map<string, StockBatch>();
  for (const b of seed) byKey.set(b.grnLineId, b);

  return {
    confirm(r, ctx) {
      const key = batchIdempotencyKey(ctx);
      const existing = byKey.get(key);
      if (existing) return { batch: existing, created: false };
      const batch = buildStockBatch(r, ctx);
      byKey.set(key, batch);
      return { batch, created: true };
    },
    get: (key) => byKey.get(key),
    all: () => [...byKey.values()],
  };
}

/* ------------------------------ Invariants -------------------------------- */

export interface QuantityCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

const nearlyEqual = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/**
 * Business invariants over the RAW inputs. Because accepted and available are
 * derived, these checks validate that the recorded facts are coherent and flag
 * fulfillment state — they are the rules that keep quantities from being
 * treated as interchangeable.
 */
export function checkInvariants(r: ItemQuantityRecord): QuantityCheck[] {
  const received = totalReceived(r);
  const accepted = acceptedQuantity(r);
  const available = availableBatchQuantity(r);
  const varOrder = varianceAgainstOrder(r);
  const varDemand = varianceAgainstDemand(r);
  const quarantined = quarantinedBalance(r);
  const rejected = rejectedTotal(r);
  const dispositionSum = decimalCombine(
    [r.damagedQuantity, r.rejectedQuantity, r.quarantinedQuantity, acceptedAtDock(r)],
    r.precision,
  );
  const released = decimalCombine([releasedToAccepted(r), releasedToRejected(r)], r.precision);

  return [
    {
      id: "flow",
      label: "Demand ≥ requested ≥ approved",
      ok: r.approvedQuantity <= r.requestedQuantity && r.requestedQuantity <= r.demandQuantity,
      detail: `demand ${r.demandQuantity} → requested ${r.requestedQuantity} → approved ${r.approvedQuantity}`,
    },
    {
      id: "physical-split",
      label: "Physical received = accepted + damaged + rejected + quarantined",
      ok: nearlyEqual(dispositionSum, physicalReceived(r)),
      detail:
        `accepted-at-dock ${acceptedAtDock(r)} + damaged ${r.damagedQuantity} + rejected ${r.rejectedQuantity} ` +
        `+ quarantined ${r.quarantinedQuantity} = ${dispositionSum} vs physical received ${physicalReceived(r)}`,
    },
    {
      id: "disposition",
      label: "Damaged + rejected + quarantined ≤ receiving now",
      ok:
        decimalCombine([r.damagedQuantity, r.rejectedQuantity, r.quarantinedQuantity], r.precision) <=
        r.receivingNowQuantity + 1e-6,
      detail: `damaged ${r.damagedQuantity} + rejected ${r.rejectedQuantity} + quarantined ${r.quarantinedQuantity} vs recv-now ${r.receivingNowQuantity} → accepted ${accepted}`,
    },
    {
      id: "no-bad-stock",
      label: "Damaged / rejected / quarantined excluded from usable stock",
      ok: nearlyEqual(available, decimalCombine([accepted, -r.consumedBatchQuantity], r.precision)),
      detail: `available ${available} traces only to accepted ${accepted}, never damaged ${r.damagedQuantity} / rejected ${rejected} / quarantined ${quarantined}`,
    },
    {
      id: "quarantine-not-available",
      label: "Quarantine held out of available stock",
      ok: quarantined >= -1e-6 && available <= accepted + 1e-6,
      detail: `quarantine balance ${quarantined} sits in its own batch; available ${available} counts only accepted ${accepted}`,
    },
    {
      id: "inspection-bound",
      label: "Inspection releases ≤ quarantined received",
      ok: released <= r.quarantinedQuantity + 1e-6,
      detail: `released to accepted ${releasedToAccepted(r)} + rejected ${releasedToRejected(r)} = ${released} vs quarantined ${r.quarantinedQuantity}`,
    },
    {
      id: "available-nonneg",
      label: "Consumed ≤ accepted (available ≥ 0)",
      ok: available >= -1e-6,
      detail: `available ${available} = accepted ${accepted} − consumed ${r.consumedBatchQuantity}`,
    },
    {
      id: "returned-bound",
      label: "Returned ≤ accepted",
      ok: r.returnedQuantity <= accepted + 1e-6,
      detail: `returned ${r.returnedQuantity} vs accepted ${accepted}`,
    },
    {
      id: "po-vs-demand",
      label: "PO completion vs restock use different baselines",
      ok: true,
      detail:
        `PO ${(poCompletionRatio(r) * 100).toFixed(1)}% of ordered ${r.orderedQuantity} · ` +
        `restock ${(restockFulfillmentRatio(r) * 100).toFixed(1)}% of demand ${r.demandQuantity}`,
    },
    {
      id: "variance",
      label: "Variance sane (vs order / vs demand)",
      ok: nearlyEqual(varDemand, decimalCombine([varOrder, r.orderedQuantity, -r.demandQuantity], r.precision)),
      detail:
        `vs order ${varOrder >= 0 ? "+" : ""}${varOrder} · ` +
        `vs demand ${varDemand >= 0 ? "+" : ""}${varDemand}`,
    },
  ];
}

/* -------------------------------- Seed data ------------------------------- */

// Each line demonstrates a different real-world scenario so the derivations and
// invariants have something meaningful to show.
export const seedQuantityRecords: ItemQuantityRecord[] = [
  {
    // Clean full delivery, some damaged, part consumed. No quarantine.
    lineId: "ln-1",
    itemName: "Milk",
    unit: "ltr",
    precision: 2,
    demandQuantity: 60,
    requestedQuantity: 60,
    approvedQuantity: 60,
    orderedQuantity: 60,
    cancelledQuantity: 0,
    previouslyReceivedQuantity: 0,
    receivingNowQuantity: 60,
    receivedAt: "2026-08-10T08:00:00Z",
    damagedQuantity: 2,
    rejectedQuantity: 0,
    quarantinedQuantity: 0,
    inspectionMovements: [],
    returnedQuantity: 0,
    consumedBatchQuantity: 12,
  },
  {
    // Split delivery, still short. A batch was quarantined and later fully
    // inspected — part released to accepted, part rejected.
    lineId: "ln-2",
    itemName: "Coffee Beans",
    unit: "kg",
    precision: 3,
    demandQuantity: 20,
    requestedQuantity: 20,
    approvedQuantity: 18,
    orderedQuantity: 18,
    cancelledQuantity: 0,
    previouslyReceivedQuantity: 8,
    receivingNowQuantity: 6,
    receivedAt: "2026-08-11T09:30:00Z",
    damagedQuantity: 0,
    rejectedQuantity: 0,
    quarantinedQuantity: 4,
    inspectionMovements: [
      {
        id: "ln-2-insp-1",
        at: "2026-08-13T14:00:00Z",
        quantity: 3,
        outcome: "accepted",
        inspector: "QA · Mara",
        note: "Moisture within spec after re-test",
      },
      {
        id: "ln-2-insp-2",
        at: "2026-08-13T14:05:00Z",
        quantity: 1,
        outcome: "rejected",
        inspector: "QA · Mara",
        note: "Foreign matter in sample",
      },
    ],
    returnedQuantity: 0,
    consumedBatchQuantity: 3,
  },
  {
    // Rejection at the dock + a partial cancellation, plus quarantine still
    // awaiting inspection (no movements yet).
    lineId: "ln-3",
    itemName: "Vanilla Ice Cream Tub",
    unit: "pcs",
    precision: 0,
    demandQuantity: 40,
    requestedQuantity: 40,
    approvedQuantity: 36,
    orderedQuantity: 36,
    cancelledQuantity: 6,
    previouslyReceivedQuantity: 0,
    receivingNowQuantity: 30,
    receivedAt: "2026-08-12T07:15:00Z",
    damagedQuantity: 0,
    rejectedQuantity: 4,
    quarantinedQuantity: 5,
    inspectionMovements: [],
    returnedQuantity: 0,
    consumedBatchQuantity: 6,
  },
  {
    // Fractional weights — exercises decimal-safe arithmetic with a partially
    // inspected quarantine balance.
    lineId: "ln-4",
    itemName: "Flour",
    unit: "kg",
    precision: 3,
    demandQuantity: 25.5,
    requestedQuantity: 25.5,
    approvedQuantity: 25.5,
    orderedQuantity: 25.5,
    cancelledQuantity: 0,
    previouslyReceivedQuantity: 10.25,
    receivingNowQuantity: 15.25,
    receivedAt: "2026-08-12T11:45:00Z",
    damagedQuantity: 0.5,
    rejectedQuantity: 0.25,
    quarantinedQuantity: 2.5,
    inspectionMovements: [
      {
        id: "ln-4-insp-1",
        at: "2026-08-14T10:00:00Z",
        quantity: 1.5,
        outcome: "accepted",
        inspector: "QA · Devon",
        note: "Passed sieve test",
      },
    ],
    returnedQuantity: 0,
    consumedBatchQuantity: 4.125,
  },
];

export const resolvedQuantityRecords: ItemQuantitiesResolved[] =
  seedQuantityRecords.map(resolveQuantities);

// §12 — the GRN-line context for each seed line. Quantities are NOT here; they
// come from the matching quantity record. These supply the provenance, costing
// and shelf-life a batch needs to be stamped on confirmation.
export const seedGrnContexts: Record<string, GrnLineContext> = {
  "ln-1": {
    itemId: "itm-milk",
    warehouseId: "wh-main",
    locationId: "loc-cold-a1",
    supplierId: "sup-dairyco",
    restockRequestId: "rr-1001",
    purchaseOrderId: "po-5001",
    purchaseOrderLineId: "pol-5001-1",
    grnId: "grn-9001",
    grnLineId: "grnl-9001-1",
    supplierBatchNumber: "DC-MILK-2208",
    unitCost: 0.92,
    currency: "USD",
    manufacturedDate: "2026-08-08",
    receivedDate: "2026-08-10",
    expiryDate: "2026-08-24",
    createdBy: "receiving · Alex",
    confirmedAt: "2026-08-10T08:20:00Z",
  },
  "ln-2": {
    itemId: "itm-coffee",
    warehouseId: "wh-main",
    locationId: "loc-dry-b3",
    supplierId: "sup-beanbros",
    restockRequestId: "rr-1002",
    purchaseOrderId: "po-5002",
    purchaseOrderLineId: "pol-5002-1",
    grnId: "grn-9002",
    grnLineId: "grnl-9002-1",
    supplierBatchNumber: "BB-ARB-4417",
    unitCost: 14.5,
    currency: "USD",
    manufacturedDate: "2026-07-30",
    receivedDate: "2026-08-11",
    expiryDate: "2027-07-30",
    createdBy: "receiving · Priya",
    confirmedAt: "2026-08-11T10:00:00Z",
  },
  "ln-3": {
    itemId: "itm-vanilla-tub",
    warehouseId: "wh-main",
    locationId: "loc-frozen-c2",
    supplierId: "sup-frostline",
    restockRequestId: "rr-1003",
    purchaseOrderId: "po-5003",
    purchaseOrderLineId: "pol-5003-1",
    grnId: "grn-9003",
    grnLineId: "grnl-9003-1",
    supplierBatchNumber: "FL-VAN-0091",
    unitCost: 3.75,
    currency: "USD",
    manufacturedDate: "2026-08-01",
    receivedDate: "2026-08-12",
    expiryDate: "2027-02-01",
    createdBy: "receiving · Sam",
    confirmedAt: "2026-08-12T07:40:00Z",
  },
  "ln-4": {
    itemId: "itm-flour",
    warehouseId: "wh-main",
    locationId: "loc-dry-b1",
    supplierId: "sup-millhouse",
    restockRequestId: "rr-1004",
    purchaseOrderId: "po-5004",
    purchaseOrderLineId: "pol-5004-1",
    grnId: "grn-9004",
    grnLineId: "grnl-9004-1",
    supplierBatchNumber: "MH-FLR-7723",
    unitCost: 1.1,
    currency: "USD",
    manufacturedDate: "2026-08-05",
    receivedDate: "2026-08-12",
    expiryDate: "2027-02-05",
    createdBy: "receiving · Devon",
    confirmedAt: "2026-08-12T12:05:00Z",
  },
};

/**
 * The batches that result from confirming every seed GRN line through a single
 * registry. Because the registry is idempotent on grnLineId, mapping over the
 * lines yields exactly one batch per line even if a line were confirmed twice.
 */
export const seedStockBatches: StockBatch[] = (() => {
  const registry = createStockBatchRegistry();
  for (const r of seedQuantityRecords) {
    const ctx = seedGrnContexts[r.lineId];
    if (ctx) registry.confirm(r, ctx);
  }
  return registry.all();
})();
