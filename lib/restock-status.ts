// Restock-request status model.
//
// A restock request captures a DEMAND the business needs replenished. It is
// satisfied by one or more purchase orders — but the relationship is
// many-to-many, so status can never be read off a single PO:
//
//   • Several POs may jointly satisfy one request  → aggregate their
//     contributions WITHOUT double counting.
//   • One PO line may serve several requests        → allocate its quantity
//     EXPLICITLY per request; a request only ever counts the slice allocated
//     to it, never the PO's whole quantity.
//
// The link between the two sides is therefore an explicit ALLOCATION, not a
// foreign key. Each allocation records how much of a PO line's ordered /
// received / accepted quantity belongs to a specific request. Summing a
// request's allocations gives its true supply position against the ORIGINAL
// DEMAND — which is the only correct baseline for restock fulfillment.
//
// All arithmetic reuses the decimal-safe helpers from the quantity model so
// fractional units aggregate exactly.

import { toPrecision } from "@/lib/item-quantities";

/* --------------------------------- Types ---------------------------------- */

export type RestockStatus =
  | "Pending" //               nothing ordered against the demand yet
  | "Partially Ordered" //     some demand ordered, not all
  | "Ordered" //               full demand ordered, nothing received yet
  | "Awaiting Receipt" //      fully ordered, awaiting the first receipt
  | "Partially Fulfilled" //   received below demand
  | "Fulfilled" //             received exactly equal to demand
  | "Over Fulfilled" //        received above demand
  | "Closed with Shortfall" // remaining demand cancelled, short of demand
  | "Cancelled"; //            the request itself was cancelled

/**
 * An explicit slice of a PO line assigned to a single restock request. This is
 * the join that prevents double counting: a request sums ONLY its allocations,
 * and a PO line can be split into several allocations across requests.
 */
export interface RestockAllocation {
  allocationId: string;
  requestId: string;
  /** Source PO + line the quantities are drawn from (for traceability). */
  poId: string;
  poReference: string;
  poLineId: string;
  /** How much of the PO line is committed / delivered to THIS request. */
  orderedQuantity: number;
  receivedQuantity: number;
  acceptedQuantity: number;
  /** Quantity cancelled on this allocation (supplier will not deliver it). */
  cancelledQuantity: number;
}

/**
 * The raw, independently-recorded facts for a restock request. Status is never
 * stored; it is derived from the demand plus the request's allocations.
 */
export interface RestockRequestInput {
  requestId: string;
  reference: string;
  itemName: string;
  unit: string;
  precision: number;
  /** The original need. Restock fulfillment is ALWAYS measured against this. */
  demandQuantity: number;
  /** Was the request itself cancelled outright? */
  requestCancelled: boolean;
  /**
   * Has the remaining (un-ordered / undelivered) demand been deliberately
   * closed off? Distinguishes a permanent shortfall from a still-open request.
   */
  remainingDemandCancelled: boolean;
  /** Every explicit slice of a PO assigned to this request. */
  allocations: RestockAllocation[];
}

export interface RestockRequestResolved extends RestockRequestInput {
  status: RestockStatus;
  reason: string;
  /** Aggregated across allocations, decimal-safe, no double counting. */
  orderedQuantity: number;
  receivedQuantity: number;
  acceptedQuantity: number;
  cancelledQuantity: number;
  /** demand − ordered, floored at 0. */
  unorderedQuantity: number;
  /** demand − received, floored at 0. */
  outstandingQuantity: number;
  /** received − demand (signed). */
  varianceAgainstDemand: number;
  /** Distinct POs contributing to this request. */
  contributingPOs: string[];
}

/* ------------------------------ Aggregation ------------------------------- */

/**
 * Sum a request's allocations in the integer domain, then scale back. Because
 * we only ever sum the slices ALLOCATED to this request, a PO shared across
 * requests contributes each portion exactly once — no double counting.
 */
export function aggregateAllocations(r: RestockRequestInput) {
  const p = Math.min(Math.max(Math.trunc(r.precision), 0), 6);
  const factor = 10 ** p;
  const scaled = r.allocations.reduce(
    (acc, a) => ({
      ordered: acc.ordered + Math.round(a.orderedQuantity * factor),
      received: acc.received + Math.round(a.receivedQuantity * factor),
      accepted: acc.accepted + Math.round(a.acceptedQuantity * factor),
      cancelled: acc.cancelled + Math.round(a.cancelledQuantity * factor),
    }),
    { ordered: 0, received: 0, accepted: 0, cancelled: 0 },
  );
  return {
    orderedQuantity: scaled.ordered / factor,
    receivedQuantity: scaled.received / factor,
    acceptedQuantity: scaled.accepted / factor,
    cancelledQuantity: scaled.cancelled / factor,
  };
}

/* -------------------------------- Status ---------------------------------- */

/**
 * Derive restock status from the demand and the aggregated allocations. The
 * baseline is ALWAYS the original demand — never any single PO's quantity.
 *
 * Precedence:
 *   1. Request cancelled outright.
 *   2. Received position vs demand (over / exact / partial) — actual receipt
 *      wins over ordering state once anything has arrived.
 *   3. Remaining demand cancelled → permanent shortfall (Closed with Shortfall).
 *   4. Ordering position vs demand (none / partial / full) when nothing (or not
 *      enough) has been received yet.
 */
export function deriveRestockStatus(r: RestockRequestInput): {
  status: RestockStatus;
  reason: string;
} {
  const p = r.precision;
  const demand = toPrecision(r.demandQuantity, p);
  const agg = aggregateAllocations(r);
  const ordered = toPrecision(agg.orderedQuantity, p);
  const received = toPrecision(agg.receivedQuantity, p);

  // 1. The request itself was cancelled.
  if (r.requestCancelled) {
    return { status: "Cancelled", reason: "The restock request was cancelled." };
  }

  const eq = (a: number, b: number) => toPrecision(a - b, p) === 0;

  // 2. Something has been received — position against demand takes over.
  if (received > 0) {
    if (received > demand) {
      return {
        status: "Over Fulfilled",
        reason: `Received ${received} against demand ${demand} — above the original demand.`,
      };
    }
    if (eq(received, demand)) {
      return {
        status: "Fulfilled",
        reason: `Received ${received} exactly matches demand ${demand}.`,
      };
    }
    // received < demand
    if (r.remainingDemandCancelled) {
      return {
        status: "Closed with Shortfall",
        reason: `Received ${received} of ${demand}; remaining demand was cancelled.`,
      };
    }
    return {
      status: "Partially Fulfilled",
      reason: `Received ${received} of demand ${demand} — still short.`,
    };
  }

  // 3. Nothing received. If the remaining demand was cancelled, it is a closed
  //    shortfall regardless of how much had been ordered.
  if (r.remainingDemandCancelled) {
    return {
      status: "Closed with Shortfall",
      reason: `Nothing received and remaining demand was cancelled (ordered ${ordered} of ${demand}).`,
    };
  }

  // 4. Nothing received yet — describe the ordering position against demand.
  if (ordered <= 0) {
    return { status: "Pending", reason: "No quantity has been ordered against this demand yet." };
  }
  if (ordered < demand) {
    return {
      status: "Partially Ordered",
      reason: `Ordered ${ordered} of demand ${demand}; the rest is not on order yet.`,
    };
  }
  // ordered >= demand, nothing received.
  if (ordered > demand) {
    return {
      status: "Awaiting Receipt",
      reason: `Full demand ordered (${ordered} ≥ ${demand}); awaiting first receipt.`,
    };
  }
  // ordered exactly equals demand, nothing received. "Ordered" is the resting
  // state for a fully-ordered request; "Awaiting Receipt" is surfaced once a
  // receiving session is expected. We treat exact-order-no-receipt as Ordered.
  return {
    status: "Ordered",
    reason: `Full demand ordered (${ordered} = ${demand}); nothing received yet.`,
  };
}

export function resolveRestockRequest(r: RestockRequestInput): RestockRequestResolved {
  const { status, reason } = deriveRestockStatus(r);
  const agg = aggregateAllocations(r);
  const unordered = Math.max(toPrecision(r.demandQuantity - agg.orderedQuantity, r.precision), 0);
  const outstanding = Math.max(toPrecision(r.demandQuantity - agg.receivedQuantity, r.precision), 0);
  const variance = toPrecision(agg.receivedQuantity - r.demandQuantity, r.precision);
  const contributingPOs = Array.from(new Set(r.allocations.map((a) => a.poReference)));

  return {
    ...r,
    status,
    reason,
    orderedQuantity: agg.orderedQuantity,
    receivedQuantity: agg.receivedQuantity,
    acceptedQuantity: agg.acceptedQuantity,
    cancelledQuantity: agg.cancelledQuantity,
    unorderedQuantity: unordered,
    outstandingQuantity: outstanding,
    varianceAgainstDemand: variance,
    contributingPOs,
  };
}

/* ------------------------------ Status meta ------------------------------- */

export type RestockTone = "neutral" | "progress" | "positive" | "warning" | "danger";

export const RESTOCK_STATUS_META: Record<RestockStatus, { tone: RestockTone; blurb: string }> = {
  Pending: { tone: "neutral", blurb: "Nothing ordered against the demand yet." },
  "Partially Ordered": { tone: "progress", blurb: "Some of the demand is on order." },
  Ordered: { tone: "progress", blurb: "Full demand ordered, nothing received." },
  "Awaiting Receipt": { tone: "progress", blurb: "Fully ordered, awaiting first receipt." },
  "Partially Fulfilled": { tone: "warning", blurb: "Received below demand." },
  Fulfilled: { tone: "positive", blurb: "Received exactly equal to demand." },
  "Over Fulfilled": { tone: "warning", blurb: "Received above demand." },
  "Closed with Shortfall": { tone: "danger", blurb: "Remaining demand cancelled, short." },
  Cancelled: { tone: "danger", blurb: "The request was cancelled." },
};

/* -------------------------------- Seed data ------------------------------- */

// The seed deliberately exercises the two hard aggregation cases:
//   • req-basmati is satisfied by TWO POs (aggregate without double counting).
//   • PO-2044 is split across req-basmati AND req-jasmine (explicit allocation
//     — neither request may claim the whole PO line).
function alloc(
  allocationId: string,
  requestId: string,
  poRef: string,
  poLineId: string,
  q: { ordered: number; received?: number; accepted?: number; cancelled?: number },
): RestockAllocation {
  return {
    allocationId,
    requestId,
    poId: poRef.toLowerCase(),
    poReference: poRef,
    poLineId,
    orderedQuantity: q.ordered,
    receivedQuantity: q.received ?? 0,
    acceptedQuantity: q.accepted ?? q.received ?? 0,
    cancelledQuantity: q.cancelled ?? 0,
  };
}

export const seedRestockRequests: RestockRequestInput[] = [
  {
    // Two POs jointly satisfy one request. 40 + 60 ordered = 100 = demand,
    // 40 + 55 = 95 received → Partially Fulfilled (aggregated, not doubled).
    requestId: "req-basmati",
    reference: "REQ-3001",
    itemName: "Basmati Rice",
    unit: "kg",
    precision: 2,
    demandQuantity: 100,
    requestCancelled: false,
    remainingDemandCancelled: false,
    allocations: [
      alloc("al-1", "req-basmati", "PO-2041", "l1", { ordered: 40, received: 40, accepted: 40 }),
      // This slice comes from the shared PO-2044 line (also feeds req-jasmine).
      alloc("al-2", "req-basmati", "PO-2044", "l1", { ordered: 60, received: 55, accepted: 55 }),
    ],
  },
  {
    // Shares PO-2044 with req-basmati but only counts ITS allocation (30),
    // not the PO line's full quantity. 30 ordered of 50 demand, 0 received.
    requestId: "req-jasmine",
    reference: "REQ-3002",
    itemName: "Jasmine Rice",
    unit: "kg",
    precision: 2,
    demandQuantity: 50,
    requestCancelled: false,
    remainingDemandCancelled: false,
    allocations: [
      alloc("al-3", "req-jasmine", "PO-2044", "l2", { ordered: 30, received: 0 }),
    ],
  },
  {
    // Nothing ordered yet → Pending.
    requestId: "req-quinoa",
    reference: "REQ-3003",
    itemName: "Quinoa",
    unit: "kg",
    precision: 2,
    demandQuantity: 25,
    requestCancelled: false,
    remainingDemandCancelled: false,
    allocations: [],
  },
  {
    // Full demand ordered, nothing received → Ordered.
    requestId: "req-lentils",
    reference: "REQ-3004",
    itemName: "Red Lentils",
    unit: "kg",
    precision: 2,
    demandQuantity: 30,
    requestCancelled: false,
    remainingDemandCancelled: false,
    allocations: [alloc("al-4", "req-lentils", "PO-2050", "l1", { ordered: 30, received: 0 })],
  },
  {
    // Received exactly equal to demand → Fulfilled.
    requestId: "req-chickpeas",
    reference: "REQ-3005",
    itemName: "Chickpeas",
    unit: "kg",
    precision: 2,
    demandQuantity: 45,
    requestCancelled: false,
    remainingDemandCancelled: false,
    allocations: [alloc("al-5", "req-chickpeas", "PO-2051", "l1", { ordered: 45, received: 45, accepted: 45 })],
  },
  {
    // Received above demand → Over Fulfilled.
    requestId: "req-oats",
    reference: "REQ-3006",
    itemName: "Rolled Oats",
    unit: "kg",
    precision: 2,
    demandQuantity: 20,
    requestCancelled: false,
    remainingDemandCancelled: false,
    allocations: [alloc("al-6", "req-oats", "PO-2052", "l1", { ordered: 22, received: 23, accepted: 23 })],
  },
  {
    // Short receipt, remaining demand cancelled → Closed with Shortfall.
    requestId: "req-barley",
    reference: "REQ-3007",
    itemName: "Pearl Barley",
    unit: "kg",
    precision: 2,
    demandQuantity: 40,
    requestCancelled: false,
    remainingDemandCancelled: true,
    allocations: [alloc("al-7", "req-barley", "PO-2053", "l1", { ordered: 40, received: 28, accepted: 28, cancelled: 12 })],
  },
  {
    // Request cancelled outright → Cancelled.
    requestId: "req-couscous",
    reference: "REQ-3008",
    itemName: "Couscous",
    unit: "kg",
    precision: 2,
    demandQuantity: 15,
    requestCancelled: true,
    remainingDemandCancelled: false,
    allocations: [alloc("al-8", "req-couscous", "PO-2054", "l1", { ordered: 10, received: 0 })],
  },
];

export const resolvedRestockRequests: RestockRequestResolved[] =
  seedRestockRequests.map(resolveRestockRequest);

/* --------------------------- Shared-PO grouping --------------------------- */

/**
 * Group allocations by PO reference across ALL requests, so the UI can show
 * that a single PO line is explicitly split between multiple requests (and that
 * no request claims more than its allocated slice).
 */
export function sharedPOAllocations(requests: RestockRequestInput[]) {
  const byPO = new Map<
    string,
    { poReference: string; allocations: (RestockAllocation & { requestRef: string })[] }
  >();
  const refByRequestId = new Map(requests.map((r) => [r.requestId, r.reference]));

  for (const r of requests) {
    for (const a of r.allocations) {
      const entry = byPO.get(a.poReference) ?? { poReference: a.poReference, allocations: [] };
      entry.allocations.push({ ...a, requestRef: refByRequestId.get(a.requestId) ?? a.requestId });
      byPO.set(a.poReference, entry);
    }
  }

  // Only POs that serve more than one request are "shared".
  return Array.from(byPO.values()).filter(
    (e) => new Set(e.allocations.map((a) => a.requestId)).size > 1,
  );
}

export const sharedPOs = sharedPOAllocations(seedRestockRequests);
