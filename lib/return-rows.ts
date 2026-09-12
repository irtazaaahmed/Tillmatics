/* -------------------------------------------------------------------------- */
/*  §18 Return to Supplier — ACCEPTED-BASIS, per-purchase row aggregation      */
/*                                                                            */
/*  The store returns per LOT (batch); users think per PURCHASE. "Full" must   */
/*  mean everything ACCEPTED for that purchase — NOT the ordered/demanded      */
/*  quantity, and NOT a mix of unrelated lots of the same item from different  */
/*  purchases. Lots received under the SAME purchase order (even across several*/
/*  GRNs, e.g. 30 partial + 8 top-up = 38) merge into ONE row so "Full" covers */
/*  the whole accepted quantity of that PO. Lots from OTHER purchases (a prior */
/*  opening lot, a manual top-up GRN) become SEPARATE rows, so each row's cap  */
/*  is the accepted value of the purchase being returned — never inflated by   */
/*  other lots and never equal to the demand.                                 */
/* -------------------------------------------------------------------------- */

import type {
  ItemBatch,
  ReceivingLog,
  ReturnLineMode,
} from '@/lib/inventory-store';

/** One returnable LOT — built by the modal's `useReturnableLines` hook. */
export interface ReturnableLine {
  batch: ItemBatch;
  receipt: ReceivingLog;
  itemName: string;
  /** Purchase order this lot landed under (null for manual / opening receipts). */
  poId: number | null;
  /** PO number for display (null for manual / opening receipts). */
  poNumber: string | null;
  /** Pieces originally received (ACCEPTED) on this lot's GRN. */
  received: number;
  /** Pieces already CONSUMED (used) out of the lot = received − qtyRemaining. */
  used: number;
  /** Pieces still physically on hand (unused) = qtyRemaining. */
  onHand: number;
  /** Unused pieces promised elsewhere (reserved + allocated) — NOT returnable. */
  committed: number;
  /** Units that may be sent back = qtyRemaining − reserved − allocated (the unused, free stock). */
  returnable: number;
  /** Portion of the returnable qty that is damaged / on QA hold (defect return). */
  defective: number;
  /** Every unit of this lot already sent back on prior returns (physical + paper). */
  priorReturned: number;
  /** Used pieces NOT yet credited by any return — the pool the 'Used' mode draws from. */
  usedNotCredited: number;
}

/** One return row = every returnable lot of the SAME item from the SAME purchase. */
export interface ReturnRow {
  itemId: number;
  itemName: string;
  unitCost: number;
  /** Purchase this row belongs to (null → manual receipt lots). */
  poId: number | null;
  /** PO number shown on the row chip (null → "Manual GRN"). */
  poNumber: string | null;
  /** GRNs that carried this purchase's lots. */
  receiptNumbers: string[];
  /** The purchase's returnable lots (per-lot data preserved for the fan-out). */
  lots: ReturnableLine[];
  /** Σ ACCEPTED for this purchase — what "Full" returns. */
  received: number;
  /** Σ still physically on hand. */
  onHand: number;
  /** Σ consumed. */
  used: number;
  /** Σ free unused (returnable) stock. */
  returnable: number;
  /** Σ prior returns (physical + paper). */
  priorReturned: number;
  /** Σ used-but-never-credited — the 'Used' pool. */
  usedNotCredited: number;
}

const round3 = (v: number) => +Number(v).toFixed(3);
const sum = (nums: number[]) => round3(nums.reduce((s, n) => s + n, 0));

/**
 * A lot's purchase context: all lots under the SAME purchase order are one
 * purchase; a manual/open receipt (no PO) is its own purchase (its own GRN).
 * This is what keeps "Full" honest — a PO-scoped row never leaks other
 * purchases' lots in.
 */
function purchaseKey(l: ReturnableLine): string {
  return l.poId != null ? `po:${l.poId}` : `grn:${l.receipt.id}`;
}

/**
 * Group per-lot lines into rows: one row per (item, purchase). Lots delivered
 * under the SAME PO stay merged (a delivery split over GRNs is one row, so
 * "Full" covers the whole accepted purchase); lots from DIFFERENT purchases of
 * the same item become separate rows with their OWN accepted caps.
 */
export function groupReturnRows(lines: ReturnableLine[]): ReturnRow[] {
  const byKey = new Map<string, ReturnableLine[]>();
  for (const l of lines) {
    const key = `${l.batch.itemId}|${purchaseKey(l)}`;
    const arr = byKey.get(key);
    if (arr) arr.push(l);
    else byKey.set(key, [l]);
  }
  const rows: ReturnRow[] = [];
  for (const lots of Array.from(byKey.values())) {
    rows.push({
      itemId: lots[0].batch.itemId,
      itemName: lots[0].itemName,
      unitCost: lots[0].batch.unitCost,
      poId: lots[0].poId,
      poNumber: lots[0].poNumber,
      receiptNumbers: [...new Set(lots.map((l) => l.receipt.receiptNumber))].sort(),
      lots,
      received: sum(lots.map((l) => l.received)),
      onHand: sum(lots.map((l) => l.onHand)),
      used: sum(lots.map((l) => l.used)),
      returnable: sum(lots.map((l) => l.returnable)),
      priorReturned: sum(lots.map((l) => l.priorReturned)),
      usedNotCredited: sum(lots.map((l) => l.usedNotCredited)),
    });
  }
  return rows.sort(
    (a, b) => a.itemName.localeCompare(b.itemName) || (a.receiptNumbers[0] ?? '').localeCompare(b.receiptNumbers[0] ?? ''),
  );
}

/**
 * Per-lot cap under a mode — MUST mirror the store's cap exactly
 * (lib/inventory-store.ts, returnToSupplier mode handling). Every cap is
 * measured against the ACCEPTED quantity (`received`), never the demand:
 *   unused    → batchReturnableQty  (free physical stock, holds excluded)
 *   used      → used-but-never-credited (paper-only credit for consumed units)
 *   full      → ACCEPTED − priorReturned  (everything accepted for the purchase)
 *   remaining → onHand  (everything physically present, holds included)
 */
export function lotModeCap(l: ReturnableLine, m: ReturnLineMode): number {
  return round3(
    Math.max(
      0,
      m === 'used'
        ? l.usedNotCredited
        : m === 'full'
          ? l.received - l.priorReturned
          : m === 'remaining'
            ? l.onHand
            : l.returnable,
    ),
  );
}

/** Purchase-level cap = Σ of the per-lot caps (so "Full" = the accepted purchase). */
export function rowModeCap(row: ReturnRow, m: ReturnLineMode): number {
  return sum(row.lots.map((l) => lotModeCap(l, m)));
}

/**
 * Deterministically fan a purchase-level return qty back out across the
 * purchase's lots, respecting each lot's own cap (greedy, left-to-right — lots
 * arrive already sorted). Returns store-ready per-lot quantities.
 */
export function fanOutReturnQty(
  row: ReturnRow,
  qty: number,
  m: ReturnLineMode,
): { lot: ReturnableLine; qty: number }[] {
  let remaining = round3(Math.max(0, qty));
  const out: { lot: ReturnableLine; qty: number }[] = [];
  for (const l of row.lots) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, lotModeCap(l, m));
    if (take > 0) out.push({ lot: l, qty: take });
    remaining = round3(remaining - take);
  }
  return out;
}