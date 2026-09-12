// Procurement status model.
//
// Two independent derivations live here:
//
//   1. deriveLineStatus  — the status of a single PO line, decided ONLY from
//                          that line's own lifecycle + receipt facts.
//   2. derivePOStatus    — the overall PO status, rolled up from ALL of its
//                          lines. A mixed PO is never "Fully Received" just
//                          because one line happens to be complete.
//
// Every quantity comparison goes through the decimal-safe helpers from the
// quantity model so fractional units (weights, volumes) compare exactly.

import { toPrecision } from "@/lib/item-quantities";

/* --------------------------------- Types ---------------------------------- */

export type POLineStatus =
  | "Draft" //             order has not been submitted
  | "Pending Approval" //  awaiting authorization
  | "Approved" //          approved but not sent
  | "Ordered" //           sent to the supplier
  | "Pending Receipt" //   open for receiving, nothing received yet
  | "Partially Received" // received less than ordered
  | "Fully Received" //     received exactly as ordered
  | "Over Received" //      received more than ordered
  | "Cancelled" //         remaining quantity was cancelled before receipt
  | "Closed" //            no more receipts allowed (remainder cancelled/closed)
  | "Returned"; //         all accepted goods were returned

export type POStatus = POLineStatus;

export type ApprovalState = "none" | "pending" | "approved";

/**
 * The raw, independently-recorded facts for a single PO line. Status is NEVER
 * stored — it is always derived from these fields.
 */
export interface POLineInput {
  lineId: string;
  itemName: string;
  unit: string;
  precision: number;

  /* Lifecycle flags — where the line sits before goods start arriving. */
  submitted: boolean; //        has the requisition left Draft?
  approval: ApprovalState; //   authorization state
  sent: boolean; //             has it been transmitted to the supplier?
  receivingOpened: boolean; //  has a receiving session been opened?
  closed: boolean; //           manually closed — no further receipts allowed

  /* Quantities — each an independent fact (see item-quantities model). */
  orderedQuantity: number;
  cancelledQuantity: number;
  receivedQuantity: number; //  total physically received across deliveries
  acceptedQuantity: number; //  what passed QC out of what was received
  returnedQuantity: number; //  accepted, then sent back to the supplier
}

export interface ResolvedPOLine extends POLineInput {
  status: POLineStatus;
  /** Ordered − received − cancelled, floored at 0 (decimal-safe). */
  remainingQuantity: number;
}

export interface PurchaseOrder {
  poId: string;
  reference: string;
  supplier: string;
  lines: POLineInput[];
}

export interface ResolvedPurchaseOrder {
  poId: string;
  reference: string;
  supplier: string;
  lines: ResolvedPOLine[];
  status: POStatus;
  /** Human-readable justification for the overall status. */
  reason: string;
  /** Count of lines in each status, for the rollup summary. */
  breakdown: Partial<Record<POLineStatus, number>>;
}

/* ------------------------------ Line status ------------------------------- */

const eq = (a: number, b: number, precision: number) =>
  toPrecision(a, precision) === toPrecision(b, precision);

/**
 * Decide a single line's status from its own facts only. Order of checks
 * encodes precedence: lifecycle gates first, then the terminal receipt states,
 * then the graded received-vs-ordered comparison.
 */
export function deriveLineStatus(l: POLineInput): POLineStatus {
  // --- Pre-order lifecycle: the line hasn't reached the supplier yet. ---
  if (!l.submitted) return "Draft";
  if (l.approval === "pending") return "Pending Approval";
  if (l.approval === "approved" && !l.sent) return "Approved";

  // From here the line has been sent to the supplier.
  const ordered = toPrecision(l.orderedQuantity, l.precision);
  const received = toPrecision(l.receivedQuantity, l.precision);
  const accepted = toPrecision(l.acceptedQuantity, l.precision);
  const cancelled = toPrecision(l.cancelledQuantity, l.precision);
  const remaining = Math.max(toPrecision(ordered - received - cancelled, l.precision), 0);

  // --- Terminal states take precedence over the graded receipt states. ---

  // Entire order cancelled before anything arrived.
  if (received === 0 && ordered > 0 && cancelled >= ordered) return "Cancelled";

  // Everything that was accepted has since been returned.
  if (accepted > 0 && l.returnedQuantity >= accepted) return "Returned";

  // --- Graded receipt comparison against the ORDERED quantity. ---

  if (received > ordered) return "Over Received";
  if (ordered > 0 && eq(received, ordered, l.precision)) return "Fully Received";

  // received < ordered
  if (received > 0) {
    // A short line whose remainder can no longer arrive is Closed, not Partial.
    if (l.closed || (cancelled > 0 && remaining <= 0)) return "Closed";
    return "Partially Received";
  }

  // Nothing received yet.
  if (l.closed || (cancelled > 0 && remaining <= 0)) return "Closed";
  if (l.receivingOpened) return "Pending Receipt";
  return "Ordered";
}

/** Remaining quantity the supplier could still deliver (decimal-safe, ≥ 0). */
export function lineRemaining(l: POLineInput): number {
  return Math.max(
    toPrecision(l.orderedQuantity - l.receivedQuantity - l.cancelledQuantity, l.precision),
    0,
  );
}

export function resolveLine(l: POLineInput): ResolvedPOLine {
  return { ...l, status: deriveLineStatus(l), remainingQuantity: lineRemaining(l) };
}

/* ------------------------------- PO status -------------------------------- */

/** Statuses that mean "ordered, but still waiting on the first/next receipt". */
const PENDING_STATES: POLineStatus[] = ["Ordered", "Pending Receipt"];

/**
 * Roll the overall PO status up from its lines. The cardinal rule: a PO is only
 * "Fully Received" when EVERY line is exactly received — one complete line in a
 * mixed order must never mask lines that are still pending.
 */
export function derivePOStatus(lines: POLineInput[]): {
  status: POStatus;
  reason: string;
  breakdown: Partial<Record<POLineStatus, number>>;
} {
  const statuses = lines.map(deriveLineStatus);
  const n = statuses.length;

  const breakdown: Partial<Record<POLineStatus, number>> = {};
  for (const s of statuses) breakdown[s] = (breakdown[s] ?? 0) + 1;
  const c = (...want: POLineStatus[]) =>
    statuses.filter((s) => want.includes(s)).length;

  const draft = c("Draft");
  const pendingApproval = c("Pending Approval");
  const approved = c("Approved");
  const pending = c(...PENDING_STATES);
  const partial = c("Partially Received");
  const full = c("Fully Received");
  const over = c("Over Received");
  const cancelled = c("Cancelled");
  const closed = c("Closed");
  const returned = c("Returned");

  const anyReceived = partial + full + over + closed + returned > 0;
  const mk = (status: POStatus, reason: string) => ({ status, reason, breakdown });

  if (n === 0) return mk("Draft", "This order has no lines.");

  // 1. Entire order cancelled before any receipt.
  if (cancelled === n) return mk("Cancelled", "Every line was cancelled before receipt.");

  // 2. Pre-order lifecycle — the lowest unfinished stage wins.
  if (draft === n) return mk("Draft", "No line has been submitted yet.");
  if (draft + pendingApproval > 0)
    return mk("Pending Approval", "One or more lines are still awaiting authorization.");
  if (approved > 0) return mk("Approved", "Approved lines have not been sent to the supplier.");

  // Every remaining line has been sent to the supplier.

  // 3. All lines pending → Pending Receipt.
  if (pending === n) return mk("Pending Receipt", "All lines are ordered; nothing received yet.");

  // 4. All lines received exactly → Fully Received (must be EVERY line).
  if (full === n) return mk("Fully Received", "Every line was received exactly as ordered.");

  // 5. At least one over-received and nothing still pending → Over Received.
  if (over > 0 && pending === 0 && partial === 0)
    return mk("Over Received", "One or more lines were over-received and no line is pending.");

  // 6. Some received and some still pending → Partially Received.
  if (pending > 0 && anyReceived)
    return mk("Partially Received", "Some lines are received while others are still pending.");

  // 7. Any line still short and open → Partially Received.
  if (partial > 0)
    return mk("Partially Received", "At least one line is received short of the ordered quantity.");

  // 8. Nothing open remains; leftovers were cancelled or closed → Closed.
  if (pending === 0 && closed + cancelled + returned > 0)
    return mk("Closed", "Remaining quantities were cancelled or closed to further receipts.");

  return mk("Partially Received", "Receipts are in progress across the order's lines.");
}

export function resolvePurchaseOrder(po: PurchaseOrder): ResolvedPurchaseOrder {
  const { status, reason, breakdown } = derivePOStatus(po.lines);
  return {
    poId: po.poId,
    reference: po.reference,
    supplier: po.supplier,
    lines: po.lines.map(resolveLine),
    status,
    reason,
    breakdown,
  };
}

/* ------------------------------ Status meta ------------------------------- */

/** Grouping used purely for presentation (badge tone, legend ordering). */
export type StatusTone = "neutral" | "progress" | "positive" | "warning" | "danger";

export const STATUS_META: Record<POLineStatus, { tone: StatusTone; blurb: string }> = {
  Draft: { tone: "neutral", blurb: "Order has not been submitted." },
  "Pending Approval": { tone: "neutral", blurb: "Awaiting authorization." },
  Approved: { tone: "progress", blurb: "Approved but not sent." },
  Ordered: { tone: "progress", blurb: "Sent to the supplier." },
  "Pending Receipt": { tone: "progress", blurb: "No quantity received yet." },
  "Partially Received": { tone: "warning", blurb: "Received less than ordered." },
  "Fully Received": { tone: "positive", blurb: "Received exactly as ordered." },
  "Over Received": { tone: "warning", blurb: "Received more than ordered." },
  Cancelled: { tone: "danger", blurb: "Remaining quantity was cancelled." },
  Closed: { tone: "neutral", blurb: "No more receipts are allowed." },
  Returned: { tone: "danger", blurb: "All accepted goods were returned." },
};

/* -------------------------------- Seed data ------------------------------- */

// Each PO is built to land on a different overall status, and the lines within
// exercise the per-line statuses independently.
export const seedPurchaseOrders: PurchaseOrder[] = [
  {
    poId: "po-1001",
    reference: "PO-1001",
    supplier: "Green Valley Dairy",
    lines: [
      line("Whole Milk", "ltr", 2, { ordered: 60, received: 60, accepted: 58 }),
      line("Butter", "kg", 3, { ordered: 12.5, received: 12.5, accepted: 12.5 }),
    ],
  },
  {
    poId: "po-1002",
    reference: "PO-1002",
    supplier: "Kraft Dry Goods",
    lines: [
      // One line is complete, another is still pending — the PO must NOT read
      // as Fully Received.
      line("All-Purpose Flour", "kg", 3, { ordered: 25.5, received: 25.5, accepted: 25 }),
      line("Cane Sugar", "kg", 3, { ordered: 20, received: 0, receivingOpened: true }),
    ],
  },
  {
    poId: "po-1003",
    reference: "PO-1003",
    supplier: "Highland Beverages",
    lines: [
      line("Sparkling Water", "box", 0, { ordered: 30, received: 34, accepted: 34 }),
      line("Orange Juice", "ltr", 2, { ordered: 40, received: 40, accepted: 40 }),
    ],
  },
  {
    poId: "po-1004",
    reference: "PO-1004",
    supplier: "Frost Foods",
    lines: [
      // Short receipt, remainder cancelled → line Closed; whole PO Closed.
      line("Frozen Peas", "kg", 2, { ordered: 50, received: 30, accepted: 30, cancelled: 20 }),
      line("Ice Cream Tubs", "pcs", 0, { ordered: 24, received: 20, accepted: 20, closed: true }),
    ],
  },
  {
    poId: "po-1005",
    reference: "PO-1005",
    supplier: "Sunrise Produce",
    lines: [
      // Entire order cancelled before any receipt.
      line("Tomatoes", "kg", 2, { ordered: 40, cancelled: 40 }),
      line("Lettuce", "pcs", 0, { ordered: 30, cancelled: 30 }),
    ],
  },
  {
    poId: "po-1006",
    reference: "PO-1006",
    supplier: "Artisan Bakery Supply",
    lines: [
      // Still awaiting approval on one line drags the whole PO back.
      line("Sourdough Starter", "kg", 3, { submitted: true, approval: "approved", sent: true, ordered: 8, received: 8, accepted: 8 }),
      line("Rye Flour", "kg", 3, { submitted: true, approval: "pending", ordered: 15 }),
    ],
  },
  {
    poId: "po-1007",
    reference: "PO-1007",
    supplier: "Peak Meats",
    lines: [
      // Accepted then fully returned → line Returned.
      line("Beef Sirloin", "kg", 3, { ordered: 18, received: 18, accepted: 18, returned: 18 }),
      line("Chicken Breast", "kg", 3, { ordered: 22, received: 12, accepted: 12 }),
    ],
  },
];

/**
 * Small builder so the seed stays readable. Defaults describe a fully-sent,
 * receiving-open line; override only the facts that matter for the scenario.
 */
function line(
  itemName: string,
  unit: string,
  precision: number,
  over: Partial<Omit<POLineInput, "lineId" | "itemName" | "unit" | "precision">> & {
    ordered?: number;
    received?: number;
    accepted?: number;
    cancelled?: number;
    returned?: number;
  },
): POLineInput {
  const {
    ordered = 0,
    received = 0,
    accepted = 0,
    cancelled = 0,
    returned = 0,
    ...rest
  } = over;
  return {
    lineId: `${itemName.toLowerCase().replace(/\s+/g, "-")}`,
    itemName,
    unit,
    precision,
    submitted: true,
    approval: "approved",
    sent: true,
    receivingOpened: true,
    closed: false,
    orderedQuantity: ordered,
    cancelledQuantity: cancelled,
    receivedQuantity: received,
    acceptedQuantity: accepted,
    returnedQuantity: returned,
    ...rest,
  };
}

export const resolvedPurchaseOrders: ResolvedPurchaseOrder[] =
  seedPurchaseOrders.map(resolvePurchaseOrder);
