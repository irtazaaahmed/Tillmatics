// Runnable check for the lot-recall lifecycle and its exposure maths.
//   node --experimental-strip-types __tests__/recall-store.check.mjs
// A recall screen is a manager's evidence trail: the lifecycle order, the money at
// risk and "can this lot still be reached" are all decisions a person acts on. A
// drifted boundary here does not throw — it quietly files a case with the wrong
// severity order or a wrong rupee figure, so they are asserted as data.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  recallValueAtRisk,
  recallUnitsAtRisk,
  isRecallable,
  nextRecallStatus,
  isRecallSeverity,
  severityTone,
  matchLots,
  isOpenRecall,
  openRecallCase,
  advanceRecall,
  addRecallAction,
  closeRecall,
  getRecall,
  getRecallCases,
  RECALL_LOOKBACK_DAYS,
} = await import('../lib/recall-store.ts');

/* ---------------------------- value / units at risk ---------------------------- */

const lots = [
  { qtyRemaining: 10, unitCost: 25.5 },   // 255.00
  { qtyRemaining: 2.5, unitCost: 100 },   // 250.00
];
assert.equal(recallValueAtRisk(lots), 505, 'value at risk is Σ(qtyRemaining × unitCost)');
assert.equal(recallUnitsAtRisk(lots), 12.5, 'units at risk is Σ qtyRemaining');
assert.equal(recallValueAtRisk([]), 0, 'no lots is a zero, not NaN');
assert.equal(recallUnitsAtRisk([]), 0, 'no lots is a zero, not NaN');

// A poisoned figure must not enter a case: negative, NaN and Infinity all floor to 0.
assert.equal(recallValueAtRisk([{ qtyRemaining: -5, unitCost: 100 }]), 0, 'a negative qty cannot credit a recall');
assert.equal(recallValueAtRisk([{ qtyRemaining: 5, unitCost: -100 }]), 0, 'a negative cost cannot credit a recall');
assert.equal(recallValueAtRisk([{ qtyRemaining: NaN, unitCost: 100 }]), 0, 'NaN on hand is not value');
assert.equal(recallValueAtRisk([{ qtyRemaining: Infinity, unitCost: 100 }]), 0, 'Infinity on hand is not value');
assert.equal(recallUnitsAtRisk([{ qtyRemaining: -3 }, { qtyRemaining: 4 }]), 4, 'a bad lot contributes nothing');
// Rounding is to paisa, and a long tail must not drift.
assert.equal(recallValueAtRisk([{ qtyRemaining: 3, unitCost: 0.1 }]), 0.3, '0.30000000000000004 must not reach the case');

/* -------------------------------- isRecallable -------------------------------- */

// Fixed reference day so the lookback boundary is a date, not a moving target.
const TODAY = new Date(2026, 10, 15); // 15 Nov 2026, local
const iso = (daysBack) => {
  const d = new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() - daysBack);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const lot = (over) => ({ qtyReceived: 50, qtyRemaining: 0, receivedDate: iso(10), ...over });

assert.equal(isRecallable(lot({ qtyRemaining: 1 }), TODAY), true, 'a lot with stock on hand is recallable');
assert.equal(isRecallable(lot({ qtyRemaining: 0.001 }), TODAY), true, 'one remaining unit is still a recall');
assert.equal(isRecallable(lot({ qtyRemaining: -4 }), TODAY), true, 'an emptied lot received 10 days ago is still in the chain');
assert.equal(isRecallable(lot({ receivedDate: iso(RECALL_LOOKBACK_DAYS) }), TODAY), true, 'the lookback edge is inclusive');
assert.equal(isRecallable(lot({ receivedDate: iso(RECALL_LOOKBACK_DAYS + 1) }), TODAY), false, 'a lot past the window has left the chain');
assert.equal(isRecallable(lot({ qtyReceived: 0 }), TODAY), false, 'a lot that received nothing cannot be recalled');
assert.equal(isRecallable(lot({ receiptStatus: 'Pending' }), TODAY), false, 'an undelivered PO placeholder is not a lot');
assert.equal(isRecallable(lot({ receivedDate: iso(-3) }), TODAY), false, 'a future-dated receipt is not evidence of consumption');
assert.equal(isRecallable(lot({ qtyReceived: NaN, receivedDate: iso(1) }), TODAY), false, 'NaN received qty is not a lot');
// Stock on hand outranks every other test — including a pending placeholder.
assert.equal(isRecallable(lot({ qtyRemaining: 5, receiptStatus: 'Pending' }), TODAY), true, 'physical stock is recallable whatever the paperwork says');

/* --------------------------------- lifecycle ---------------------------------- */

assert.equal(nextRecallStatus('monitoring'), 'investigating');
assert.equal(nextRecallStatus('investigating'), 'recalled');
assert.equal(nextRecallStatus('recalled'), 'closed');
assert.equal(nextRecallStatus('closed'), null, 'a closed case cannot go back to monitoring');
assert.equal(nextRecallStatus('nope'), null, 'an unknown stage has no successor');

assert.equal(isRecallSeverity('Class I'), true);
assert.equal(isRecallSeverity('Class II'), true);
assert.equal(isRecallSeverity('Class III'), true);
assert.equal(isRecallSeverity('Class IV'), false, 'there is no fourth recall class');
assert.equal(isRecallSeverity(''), false);
assert.equal(severityTone('Class I'), 'bad');
assert.equal(severityTone('Class II'), 'warn');
assert.equal(severityTone('Class III'), 'idle');
assert.equal(severityTone('nonsense'), 'idle', 'an unknown class is never painted red');

/* -------------------------------- lot lookup ---------------------------------- */

const ledger = [
  { id: 1, batchNo: 'BN-2026-0417', supplierLotNumber: 'SUP-9981' },
  { id: 2, batchNo: 'BN-2026-0418' },
  { id: 3, batchNo: 'MILK-0417', supplierLotNumber: 'sup-9981' },
];
assert.deepEqual(matchLots(ledger, '0417').map((l) => l.id), [1, 3], 'the query matches batch no, case-insensitively');
assert.deepEqual(matchLots(ledger, '  SUP-9981 ').map((l) => l.id), [1, 3], 'the supplier lot code is searched too, and the query is trimmed');
assert.deepEqual(matchLots(ledger, ''), [], 'an empty query matches nothing');
assert.deepEqual(matchLots(ledger, 'NO-SUCH-LOT'), [], 'a query with no match returns no rows');

/* ------------------------------ the case itself ------------------------------- */

const realLots = [
  { id: 7, itemId: 3, qtyReceived: 40, qtyRemaining: 12, unitCost: 250, receivedDate: iso(5) },
  { id: 8, itemId: 3, qtyReceived: 40, qtyRemaining: 4, unitCost: 250, receivedDate: iso(6) },
  { id: 9, itemId: 5, qtyReceived: 20, qtyRemaining: 0, unitCost: 999, receivedDate: iso(400) },
];

// Guards first: nothing may be filed against a blank query, a bogus class or no lots.
assert.equal(openRecallCase({ lotQuery: '   ', reason: 'x', severity: 'Class I', lots: realLots }).ok, false, 'an empty lot query is refused');
assert.equal(openRecallCase({ lotQuery: 'BN-2026-0417', reason: 'x', severity: 'Class IV', lots: realLots }).ok, false, 'an unknown class is refused');
assert.equal(openRecallCase({ lotQuery: 'BN-2026-0417', reason: 'x', severity: 'Class I', lots: [] }).ok, false, 'a case needs a lot');
assert.equal(
  openRecallCase({ lotQuery: 'OLD', reason: 'x', severity: 'Class I', lots: [realLots[2]] }).ok,
  false,
  'a lot that cannot be reached cannot be filed',
);

const opened = openRecallCase({
  lotQuery: 'BN-2026-0417',
  reason: 'Supplier notice: listeria in 5L packs',
  severity: 'Class I',
  lots: realLots,
  notes: 'Notice ref 2026-L-0091',
});
assert.equal(opened.ok, true);
const rc = opened.recall;
assert.equal(rc.status, 'monitoring', 'a new case always opens at the first stage');
assert.equal(rc.closedAt, null);
assert.equal(rc.qtyAffected, 16, 'only the reachable lots contribute units (12 + 4)');
assert.equal(rc.valueAtRisk, 4000, 'only the reachable lots contribute value (16 × 250)');
assert.deepEqual(rc.affectedItemIds, [3], 'the stale lot on item 5 is excluded; ids are deduped');
assert.deepEqual(rc.affectedBatchIds, [7, 8], 'the case names the exact lots it was filed against');
assert.equal(rc.actions.length, 1, 'filing is itself one logged action');
assert.equal(isOpenRecall(rc), true);
assert.equal(getRecallCases().cases.length, 1, 'the case is in the store');
assert.equal(getRecall(rc.id).id, rc.id);
assert.equal(getRecall('nope'), undefined);

// The lifecycle runs forward and refuses to skip or unwind.
assert.equal(advanceRecall(rc.id).recall.status, 'investigating');
assert.equal(advanceRecall(rc.id).recall.status, 'recalled');
assert.equal(advanceRecall(rc.id).recall.status, 'closed');
assert.equal(getRecall(rc.id).closedAt !== null, true, 'closing stamps closedAt');
assert.equal(advanceRecall(rc.id).ok, false, 'a closed case cannot advance');
assert.equal(advanceRecall(rc.id).error.includes('final'), true);
assert.equal(addRecallAction(rc.id, 'too late').ok, false, 'a closed case takes no new actions');
assert.equal(closeRecall(rc.id).ok, false, 'closing twice is refused');
assert.equal(getRecall(rc.id).actions.length, 4, 'each transition is one trail entry: open + 3 advances');
assert.equal(isOpenRecall(getRecall(rc.id)), false);

// Actions are appended, trimmed and never blank.
const live = openRecallCase({ lotQuery: 'BN-2026-0418', reason: 'Off odour', severity: 'Class III', lots: [realLots[0]] });
assert.equal(addRecallAction(live.recall.id, '   ').ok, false, 'a blank action is refused');
assert.equal(addRecallAction('no-such-case', 'did a thing').ok, false, 'an unknown case is refused');
const withAction = addRecallAction(live.recall.id, '  All 12 units bagged and labelled DO NOT USE  ');
assert.equal(withAction.ok, true);
assert.equal(withAction.recall.actions.at(-1).text, 'All 12 units bagged and labelled DO NOT USE', 'the action is stored trimmed');
assert.equal(withAction.recall.qtyAffected, 12, 'an action never changes the exposure figures');
assert.equal(withAction.recall.status, 'monitoring', 'an action never changes the stage');

// Close from the first stage — a withdrawn notice still has to be documented.
const withdrawn = closeRecall(live.recall.id, 'Supplier withdrew the notice; no product affected.');
assert.equal(withdrawn.recall.status, 'closed');
assert.equal(withdrawn.recall.actions.at(-1).text, 'Supplier withdrew the notice; no product affected.');
assert.equal(getRecallCases().cases.length, 2, 'cases accumulate newest-first');
assert.equal(getRecallCases().cases[0].id, live.recall.id, 'newest case is first');

console.log('recall-store: all assertions passed');
