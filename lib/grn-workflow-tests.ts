'use client';

// Spec §25 — automated goods-receipt (GRN) workflow tests.
//
// These are REAL integration tests: every case drives the actual
// `lib/inventory-store` mutations (the same transactional, server-validated
// workflow the UI calls) and asserts against the live store snapshot. Nothing
// is mocked. Each case first calls `resetInventoryStore()` so it runs against
// an identical, pristine seeded baseline, and resets the acting user to the
// Owner with separation-of-duties OFF so permission cases start clean.
//
// The 20 cases map one-to-one to the §25 checklist:
//   1 Nothing received            11 Correction blocked (consumed)
//   2 Less than ordered           12 Duplicate GRN submission
//   3 Exactly ordered             13 Simultaneous receipts
//   4 More than ordered           14 PO amendment after receipt
//   5 Multiple partial receipts   15 Cancellation of remaining qty
//   6 Mixed PO lines              16 Return to supplier
//   7 Damaged receipt             17 Multiple POs for one restock request
//   8 Rejected excess             18 One PO fulfilling multiple demand lines
//   9 GRN correction upward       19 Batch ↔ stock-level synchronization
//  10 GRN correction downward     20 Permission & approval failures
//  11 Replacement after return (accepted-basis return cycle)

import {
  resetInventoryStore,
  getInventoryState,
  createPurchaseOrder,
  receiveGoods,
  correctReceipt,
  recordDeliveryAttempt,
  adjustBatchQuantity,
  amendPurchaseOrder,
  closePOLineShortfall,
  createShortfallPO,
  returnToSupplier,
  receiveReplacementForReturn,
  createRestockRequest,
  convertRestockToPO,
  type PurchaseOrder,
} from '@/lib/inventory-store';
import { setCurrentActor, setSeparationOfDuties } from '@/lib/inventory-permissions';

/* --------------------------------- Types ---------------------------------- */

export interface Check {
  label: string;
  ok: boolean;
  detail?: string;
}

export interface TestCaseResult {
  id: number;
  name: string;
  category: string;
  passed: boolean;
  checks: Check[];
  error?: string;
}

/* ------------------------------- Utilities -------------------------------- */

const s = () => getInventoryState();
const itemName = (id: number) => s().items.find((i) => i.id === id)?.name ?? `#${id}`;
const stockOf = (id: number) => s().items.find((i) => i.id === id)?.currentStock ?? 0;
const poById = (id: number) => s().purchaseOrders.find((p) => p.id === id)!;
const near = (a: number, b: number, eps = 0.001) => Math.abs(a - b) < eps;

/** Fresh, sent PO for the given single-supplier lines. */
function makePO(
  supplierId: number,
  lines: { itemId: number; qtyOrdered: number; unitCost: number }[],
): PurchaseOrder {
  return createPurchaseOrder({
    supplierId,
    items: lines.map((l) => ({
      itemId: l.itemId,
      itemName: itemName(l.itemId),
      qtyOrdered: l.qtyOrdered,
      unitCost: l.unitCost,
    })),
    expectedDelivery: '2026-08-20',
    notes: 'Workflow test PO',
    status: 'Sent',
  });
}

/** Standard receipt input builder against a PO. */
function receipt(
  po: PurchaseOrder | null,
  supplierId: number,
  lines: {
    itemId: number;
    qtyReceived: number;
    unitCost: number;
    condition?: 'Good' | 'Damaged';
    qtyRejected?: number;
  }[],
  opts: { receivedBy?: string; excludeDamagedFromPayable?: boolean; date?: string } = {},
) {
  return receiveGoods({
    poId: po?.id ?? null,
    supplierId,
    dateReceived: opts.date ?? '2026-08-16',
    receivedBy: opts.receivedBy ?? 'Owner',
    notes: '',
    excludeDamagedFromPayable: opts.excludeDamagedFromPayable,
    items: lines.map((l) => ({
      itemId: l.itemId,
      itemName: itemName(l.itemId),
      qtyReceived: l.qtyReceived,
      qtyRejected: l.qtyRejected,
      unitCost: l.unitCost,
      condition: l.condition ?? 'Good',
    })),
  });
}

/**
 * Run one case in isolation: reset the store + actor, collect checks, and
 * capture any thrown error as a hard failure.
 */
function runCase(
  id: number,
  name: string,
  category: string,
  body: (expect: (label: string, ok: boolean, detail?: string) => void) => void,
): TestCaseResult {
  resetInventoryStore();
  setSeparationOfDuties(false);
  setCurrentActor({ user: 'Owner', role: 'owner' });

  const checks: Check[] = [];
  const expect = (label: string, ok: boolean, detail?: string) =>
    checks.push({ label, ok, detail });

  let error: string | undefined;
  try {
    body(expect);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  // Always restore a clean actor so later cases / the UI are unaffected.
  setSeparationOfDuties(false);
  setCurrentActor({ user: 'Owner', role: 'owner' });

  const passed = !error && checks.every((c) => c.ok);
  return { id, name, category, passed, checks, error };
}

// Test item with a clean zero-stock baseline (Green Chilies, supplier 1).
const ITEM = 3;
const ITEM2 = 21; // Marinated Chicken — also zero baseline.
const SUP = 1;
const COST = 200;

/* --------------------------------- Cases ---------------------------------- */

export function runGrnWorkflowTests(): TestCaseResult[] {
  const results: TestCaseResult[] = [];

  // 1 — Nothing received.
  results.push(
    runCase(1, 'Nothing received', 'Receipt quantity', (expect) => {
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      const receiptsBefore = s().receipts.length;
      const zero = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 0, unitCost: COST }]);
      expect('All-zero receipt is rejected', !zero.ok, zero.reason);
      const attemptsBefore = s().deliveryAttempts.length;
      recordDeliveryAttempt({ poId: po.id, supplierId: SUP, date: '2026-08-16', recordedBy: 'Owner', notes: 'Driver no-show' });
      expect('Delivery attempt logged instead', s().deliveryAttempts.length === attemptsBefore + 1);
      expect('No GRN created', s().receipts.length === receiptsBefore);
      expect('PO stays pending (Sent)', poById(po.id).status === 'Sent');
      expect('No stock added', near(stockOf(ITEM), 0));
    }),
  );

  // 2 — Less than ordered.
  results.push(
    runCase(2, 'Less than ordered', 'Receipt quantity', (expect) => {
      const base = stockOf(ITEM);
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      const r = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 6, unitCost: COST }]);
      expect('Receipt accepted', r.ok, r.reason);
      expect('PO is Partially Received', poById(po.id).status === 'Partially Received');
      expect('Line records 6 received', near(poById(po.id).items[0].qtyReceived, 6));
      expect('Stock rose by 6', near(stockOf(ITEM) - base, 6));
      expect('Restock/PO not marked Received', poById(po.id).status !== 'Received');
    }),
  );

  // 3 — Exactly ordered.
  results.push(
    runCase(3, 'Exactly ordered', 'Receipt quantity', (expect) => {
      const base = stockOf(ITEM);
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      const r = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 10, unitCost: COST }]);
      expect('Receipt accepted', r.ok, r.reason);
      expect('Not flagged as over-receipt', r.overReceived === false);
      expect('PO is Received', poById(po.id).status === 'Received');
      expect('Stock rose by 10', near(stockOf(ITEM) - base, 10));
    }),
  );

  // 4 — More than ordered.
  results.push(
    runCase(4, 'More than ordered', 'Over-receipt', (expect) => {
      const base = stockOf(ITEM);
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      const r = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 14, unitCost: COST }]);
      expect('Receipt accepted', r.ok, r.reason);
      expect('Result flags over-receipt', r.overReceived === true);
      expect('PO carries overReceived flag', poById(po.id).overReceived === true);
      expect('PO status Over Received', poById(po.id).status === 'Over Received');
      expect('Full physical qty stocked (14)', near(stockOf(ITEM) - base, 14));
    }),
  );

  // 5 — Multiple partial receipts.
  results.push(
    runCase(5, 'Multiple partial receipts', 'Receipt quantity', (expect) => {
      const base = stockOf(ITEM);
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      const r1 = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 4, unitCost: COST }]);
      expect('First partial accepted', r1.ok, r1.reason);
      expect('PO partial after first', poById(po.id).status === 'Partially Received');
      const r2 = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 6, unitCost: COST }]);
      expect('Second partial accepted', r2.ok, r2.reason);
      expect('PO Received after second', poById(po.id).status === 'Received');
      expect('Stock rose by 10 total', near(stockOf(ITEM) - base, 10));
      const batches = s().batches.filter((b) => b.sourceReceiptId === r1.receipt?.id || b.sourceReceiptId === r2.receipt?.id);
      expect('Two distinct batches created', batches.length === 2);
    }),
  );

  // 6 — Mixed PO lines (one full, one partial).
  results.push(
    runCase(6, 'Mixed PO lines', 'Multi-line', (expect) => {
      const b1 = stockOf(ITEM);
      const b2 = stockOf(ITEM2);
      const po = makePO(SUP, [
        { itemId: ITEM, qtyOrdered: 10, unitCost: COST },
        { itemId: ITEM2, qtyOrdered: 5, unitCost: 300 },
      ]);
      const r = receipt(po, SUP, [
        { itemId: ITEM, qtyReceived: 10, unitCost: COST },
        { itemId: ITEM2, qtyReceived: 3, unitCost: 300 },
      ]);
      expect('Receipt accepted', r.ok, r.reason);
      expect('PO Partially Received (one line short)', poById(po.id).status === 'Partially Received');
      expect('Line A fully received', near(poById(po.id).items.find((i) => i.itemId === ITEM)!.qtyReceived, 10));
      expect('Line B partially received', near(poById(po.id).items.find((i) => i.itemId === ITEM2)!.qtyReceived, 3));
      expect('Stock A +10', near(stockOf(ITEM) - b1, 10));
      expect('Stock B +3', near(stockOf(ITEM2) - b2, 3));
    }),
  );

  // 7 — Damaged receipt (excluded from payable).
  results.push(
    runCase(7, 'Damaged receipt', 'Condition', (expect) => {
      const sup = s().suppliers.find((x) => x.id === SUP)!;
      const outBefore = sup.outstanding;
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      const r = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 10, unitCost: COST, condition: 'Damaged' }], { excludeDamagedFromPayable: true });
      expect('Receipt accepted', r.ok, r.reason);
      expect('Receipt condition is Damaged', r.receipt?.condition === 'Damaged');
      const batch = s().batches.find((b) => b.sourceReceiptId === r.receipt?.id);
      expect('Batch marked damaged', batch?.damaged === true);
      const outAfter = s().suppliers.find((x) => x.id === SUP)!.outstanding;
      expect('Payable unchanged (excluded)', near(outAfter, outBefore));
      expect('Damage audit event recorded', s().auditEvents.some((e) => e.action === 'DAMAGE_OR_REJECTION'));
    }),
  );

  // 8 — Rejected excess. The ACCEPTED quantity (received − rejected) is what
  // fulfils the order: 12 delivered with 2 rejected = 10 accepted = 10 ordered,
  // so nothing is over-received and the PO settles as plainly 'Received'.
  results.push(
    runCase(8, 'Rejected excess', 'Condition', (expect) => {
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      const r = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 12, unitCost: COST, qtyRejected: 2 }]);
      expect('Receipt accepted', r.ok, r.reason);
      const line = r.receipt?.items.find((i) => i.itemId === ITEM);
      expect('Rejected qty recorded on line', near(line?.qtyRejected ?? -1, 2));
      expect('Accepted (10) == ordered (10) — no over-receipt flag', r.overReceived === false);
      expect('PO status Received (not Over Received)', poById(po.id).status === 'Received');
      expect('Rejection audit event recorded', s().auditEvents.some((e) => e.action === 'DAMAGE_OR_REJECTION'));
    }),
  );

  // 9 — GRN correction upward.
  results.push(
    runCase(9, 'GRN correction upward', 'Correction', (expect) => {
      const base = stockOf(ITEM);
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      const r = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 8, unitCost: COST }]);
      const res = correctReceipt(r.receipt!.id, [{ itemId: ITEM, newQty: 12, reason: 'Miscount — 12 actually arrived' }]);
      expect('Correction accepted', res.ok, res.reason);
      const batch = s().batches.find((b) => b.sourceReceiptId === r.receipt?.id)!;
      expect('Batch qty corrected to 12', near(batch.qtyReceived, 12));
      expect('Stock now +12 from baseline', near(stockOf(ITEM) - base, 12));
      expect('Receipt marked corrected', s().receipts.find((x) => x.id === r.receipt?.id)?.corrected === true);
    }),
  );

  // 10 — GRN correction downward.
  results.push(
    runCase(10, 'GRN correction downward', 'Correction', (expect) => {
      const base = stockOf(ITEM);
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      const r = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 10, unitCost: COST }]);
      const res = correctReceipt(r.receipt!.id, [{ itemId: ITEM, newQty: 6, reason: 'Overcount — only 6 arrived' }]);
      expect('Correction accepted', res.ok, res.reason);
      const batch = s().batches.find((b) => b.sourceReceiptId === r.receipt?.id)!;
      expect('Batch qty corrected to 6', near(batch.qtyRemaining, 6));
      expect('Stock now +6 from baseline', near(stockOf(ITEM) - base, 6));
    }),
  );

  // 11 — Correction blocked because stock was consumed.
  results.push(
    runCase(11, 'Correction blocked (consumed)', 'Correction', (expect) => {
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      const r = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 10, unitCost: COST }]);
      const batch = s().batches.find((b) => b.sourceReceiptId === r.receipt?.id)!;
      // Consume 6 from the lot (a damage draw-down), leaving 4 on hand.
      const adj = adjustBatchQuantity({ batchId: batch.id, type: 'Damage Adjustment', qtyChange: -6, reason: 'Spoiled in storage' });
      expect('Consumption applied', adj.ok, adj.reason);
      const res = correctReceipt(r.receipt!.id, [{ itemId: ITEM, newQty: 3, reason: 'Attempt to drop below consumed' }]);
      expect('Correction below consumed is blocked', !res.ok, res.reason);
      expect('Reason cites consumed stock', /consumed/i.test(res.reason ?? ''));
    }),
  );

  // 12 — Duplicate GRN submission.
  results.push(
    runCase(12, 'Duplicate GRN submission', 'Idempotency', (expect) => {
      // Order 20 but receive only 10 so the PO stays PARTIALLY received — a
      // fully-received PO would be closed and the second submit would be
      // rejected by the closed-PO guard before the dedupe guard could fire,
      // which is not the idempotency behaviour under test. Here the PO is
      // still open, so the ONLY thing that can reject the identical resubmit
      // is the duplicate-signature guard.
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 20, unitCost: COST }]);
      const r1 = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 10, unitCost: COST }]);
      const count = s().receipts.length;
      const stockAfterFirst = stockOf(ITEM);
      const r2 = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 10, unitCost: COST }]);
      expect('First receipt accepted', r1.ok, `receipt ${r1.receiptNumber}`);
      expect('Second identical receipt rejected', !r2.ok, r2.reason ?? '');
      expect('Marked as duplicate', r2.duplicate === true, `duplicate=${r2.duplicate}`);
      expect('No second GRN created', s().receipts.length === count);
      expect('Stock not double-counted', near(stockOf(ITEM), stockAfterFirst));
    }),
  );

  // 13 — Simultaneous receipts (two distinct deliveries land without clobbering).
  results.push(
    runCase(13, 'Simultaneous receipts', 'Concurrency', (expect) => {
      const base = stockOf(ITEM);
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 20, unitCost: COST }]);
      const r1 = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 8, unitCost: COST }]);
      const r2 = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 12, unitCost: COST }]);
      expect('Both receipts accepted', r1.ok && r2.ok);
      expect('Combined stock is exactly 20 (no lost update)', near(stockOf(ITEM) - base, 20));
      expect('PO fully received', poById(po.id).status === 'Received');
      expect('Two separate GRNs recorded', r1.receipt?.id !== r2.receipt?.id);
    }),
  );

  // 14 — PO amendment after receipt.
  results.push(
    runCase(14, 'PO amendment after receipt', 'Amendment', (expect) => {
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 6, unitCost: COST }]);
      const below = amendPurchaseOrder({ poId: po.id, lines: [{ itemId: ITEM, newQtyOrdered: 4 }], reason: 'Try below received' });
      expect('Amending below received is blocked', !below.ok, below.reason);
      const noApproval = amendPurchaseOrder({ poId: po.id, lines: [{ itemId: ITEM, newQtyOrdered: 15 }], reason: 'Increase order' });
      expect('Sent-PO amendment needs approval', noApproval.requiresApproval === true);
      const approved = amendPurchaseOrder({ poId: po.id, lines: [{ itemId: ITEM, newQtyOrdered: 15 }], reason: 'Increase order', approvedBy: 'Manager' });
      expect('Approved amendment accepted', approved.ok, approved.reason);
      expect('Ordered qty is now 15', near(poById(po.id).items[0].qtyOrdered, 15));
      expect('Amendment retained in history', (poById(po.id).amendments?.length ?? 0) >= 1);
    }),
  );

  // 15 — Cancellation of remaining quantity.
  results.push(
    runCase(15, 'Cancellation of remaining', 'Cancellation', (expect) => {
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 6, unitCost: COST }]);
      const res = closePOLineShortfall(po.id, ITEM, 'Supplier cannot deliver balance');
      expect('Shortfall closed', res.ok, res.reason);
      const line = poById(po.id).items[0];
      expect('Remaining 4 cancelled', near(line.qtyCancelled ?? 0, 4));
      expect('Received 6 preserved', near(line.qtyReceived, 6));
      expect('Closure reason recorded', !!line.closureReason);
      expect('PO settled (Received)', poById(po.id).status === 'Received');
    }),
  );

  // 16 — Return to supplier.
  results.push(
    runCase(16, 'Return to supplier', 'Return', (expect) => {
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      const r = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 10, unitCost: COST }]);
      const batch = s().batches.find((b) => b.sourceReceiptId === r.receipt?.id)!;
      const returnsBefore = s().returns.length;
      const res = returnToSupplier({
        receiptId: r.receipt!.id,
        lines: [{ itemId: ITEM, batchId: batch.id, qty: 4 }],
        reason: 'Quality below spec',
        resolution: 'Credit',
      });
      expect('Return accepted', res.ok, res.reason);
      const after = s().batches.find((b) => b.id === batch.id)!;
      expect('Batch reduced by 4 (10 → 6)', near(after.qtyRemaining, 6));
      expect('Supplier return recorded', s().returns.length === returnsBefore + 1);
      expect('Original GRN preserved (not deleted)', s().receipts.some((x) => x.id === r.receipt?.id));
    }),
  );

  // 17 — Multiple POs for one restock request.
  results.push(
    runCase(17, 'Multiple POs for one restock request', 'Chain', (expect) => {
      const req = createRestockRequest({ itemId: ITEM, qtyRequested: 20, reason: 'Manual', supplierId: SUP });
      const po1 = convertRestockToPO(req.id, { status: 'Sent' })!;
      expect('First PO linked to request', po1.restockRequestId === req.id);
      receipt(po1, SUP, [{ itemId: ITEM, qtyReceived: 12, unitCost: COST }]);
      closePOLineShortfall(po1.id, ITEM, 'Balance undeliverable — reorder');
      const po2 = createShortfallPO(po1.id, ITEM);
      expect('Shortfall PO created', !!po2);
      expect('Second PO also linked to same request', po2?.restockRequestId === req.id);
      const linked = s().purchaseOrders.filter((p) => p.restockRequestId === req.id);
      expect('Two POs now serve one request', linked.length === 2);
    }),
  );

  // 18 — One PO fulfilling multiple demand lines.
  results.push(
    runCase(18, 'One PO fulfilling multiple demand lines', 'Chain', (expect) => {
      const reqA = createRestockRequest({ itemId: ITEM, qtyRequested: 10, reason: 'Manual', supplierId: SUP });
      const reqB = createRestockRequest({ itemId: ITEM2, qtyRequested: 5, reason: 'Manual', supplierId: SUP });
      expect('Two demand requests raised', reqA.id !== reqB.id);
      const po = makePO(SUP, [
        { itemId: ITEM, qtyOrdered: 10, unitCost: COST },
        { itemId: ITEM2, qtyOrdered: 5, unitCost: 300 },
      ]);
      const r = receipt(po, SUP, [
        { itemId: ITEM, qtyReceived: 10, unitCost: COST },
        { itemId: ITEM2, qtyReceived: 5, unitCost: 300 },
      ]);
      expect('Combined receipt accepted', r.ok, r.reason);
      expect('Single PO has two lines', poById(po.id).items.length === 2);
      expect('PO Received (both demands met)', poById(po.id).status === 'Received');
      const batches = s().batches.filter((b) => b.sourceReceiptId === r.receipt?.id);
      expect('A batch per line created', batches.length === 2);
    }),
  );

  // 19 — Batch and stock-level synchronization.
  results.push(
    runCase(19, 'Batch ↔ stock-level sync', 'Synchronization', (expect) => {
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      const r = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 10, unitCost: COST }]);
      const batchSum = () => s().batches.filter((b) => b.itemId === ITEM).reduce((sum, b) => sum + b.qtyRemaining, 0);
      expect('Item stock == Σ batch remaining', near(stockOf(ITEM), batchSum()));
      const txn = s().transactions.find((t) => t.referenceId === r.receiptNumber && t.type === 'PURCHASE_RECEIPT');
      expect('Ledger newBalance matches stock', txn != null && near(txn.newBalance, stockOf(ITEM)));
      // Still in sync after a correction.
      correctReceipt(r.receipt!.id, [{ itemId: ITEM, newQty: 7, reason: 'Recount' }]);
      expect('Still synced after correction', near(stockOf(ITEM), batchSum()));
    }),
  );

  // 20 — Permission and approval failures.
  results.push(
    runCase(20, 'Permission & approval failures', 'Permissions', (expect) => {
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);

      // (a) A viewer cannot receive goods.
      setCurrentActor({ user: 'Vera Viewer', role: 'viewer' });
      const denied = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 5, unitCost: COST }]);
      expect('Viewer is denied receiving', !denied.ok, denied.reason);

      // (b) Separation of duties: the receiver cannot also correct the GRN.
      setCurrentActor({ user: 'Sam Store', role: 'store_keeper' });
      setSeparationOfDuties(true);
      const r = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 10, unitCost: COST }], { receivedBy: 'Sam Store' });
      expect('Store keeper can receive', r.ok, r.reason);
      const selfCorrect = correctReceipt(r.receipt!.id, [{ itemId: ITEM, newQty: 8, reason: 'Self correction' }], 'Sam Store');
      expect('Self-correction blocked under SoD', !selfCorrect.ok, selfCorrect.reason);

      // (c) Amending a sent PO requires approval.
      setSeparationOfDuties(false);
      setCurrentActor({ user: 'Owner', role: 'owner' });
      const amend = amendPurchaseOrder({ poId: po.id, lines: [{ itemId: ITEM, newQtyOrdered: 20 }], reason: 'Bump' });
      expect('Sent-PO amendment requires approval', amend.requiresApproval === true);
    }),
  );

  // 21 — Replacement after return (accepted-basis return cycle).
  // Over-delivery: ordered 10, ACCEPTED 17. Sending the 7-excess back for
  // REPLACEMENT must keep the PO receivable — a 'Received' PO refuses further
  // goods, which would make the owed replacements impossible to land — and the
  // replacement GRN restores the full accepted quantity.
  results.push(
    runCase(21, 'Replacement after return', 'Return', (expect) => {
      const base = stockOf(ITEM);
      const po = makePO(SUP, [{ itemId: ITEM, qtyOrdered: 10, unitCost: COST }]);
      const r = receipt(po, SUP, [{ itemId: ITEM, qtyReceived: 17, unitCost: COST }]);
      expect('Over-delivery accepted', r.ok, r.reason);
      const batch = s().batches.find((b) => b.sourceReceiptId === r.receipt?.id)!;
      const res = returnToSupplier({
        receiptId: r.receipt!.id,
        lines: [{ itemId: ITEM, batchId: batch.id, qty: 7, mode: 'unused' }],
        reason: 'Excess defective — send replacements',
        resolution: 'Replacement',
      });
      expect('Return accepted', res.ok, res.reason);
      const line = poById(po.id).items[0];
      expect('Line held = 10 (17 accepted − 7 returned)', near(line.qtyReceived, 10));
      expect('Delivered stays gross (17)', near(line.qtyDelivered ?? 0, 17));
      expect('PO stays open while replacement pending', poById(po.id).status === 'Partially Received', poById(po.id).status);
      // The replacement GRN can land against the same PO.
      const rep = receiveReplacementForReturn({ returnId: res.ret!.id, receivedBy: 'Owner' });
      expect('Replacement GRN received', rep.ok, rep.reason ?? undefined);
      const after = poById(po.id).items[0];
      expect('Full accepted quantity restored (17)', near(after.qtyReceived, 17));
      expect('Stock back to 17 held', near(stockOf(ITEM) - base, 17));
      expect('Return marked Replaced', s().returns.find((x) => x.id === res.ret!.id)?.status === 'Replaced');
      expect('Replacement tracked on return', s().returns.find((x) => x.id === res.ret!.id)?.replacementReceiptId != null);
    }),
  );

  return results;
}

/** Console runner — logs a §25 summary. Handy from the browser devtools. */
export function logGrnWorkflowTests(): TestCaseResult[] {
  const results = runGrnWorkflowTests();
  const passed = results.filter((r) => r.passed).length;
  console.log(`\n=== §25 GRN WORKFLOW TESTS — ${passed}/${results.length} passed ===`);
  results.forEach((r) => {
    console.log(`${r.passed ? '[PASS]' : '[FAIL]'} ${r.id}. ${r.name}`);
    if (r.error) console.log(`   error: ${r.error}`);
    r.checks.filter((c) => !c.ok).forEach((c) => console.log(`   ✗ ${c.label}${c.detail ? ` — ${c.detail}` : ''}`));
  });
  return results;
}
