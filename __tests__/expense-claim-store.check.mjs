// Runnable check for the staff expense-claim register: the paisa rounding the
// totals live on, the terminal lifecycle, the self-approval refusal, and — the
// one that matters most — that settling a claim appends exactly ONE payroll
// adjustment through the existing staff-store path and can never land twice.
// The register touches money, so the boundaries are asserted as data, not code paths.
//   node --experimental-strip-types __tests__/expense-claim-store.check.mjs
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

// A minimal in-memory window so the stores run their REAL localStorage paths;
// the settlement assertion below reads the actual rms:staff-adjustments payload
// the payroll engine totals, not a stub of it.
const mem = new Map();
globalThis.window = {
  localStorage: {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  },
  addEventListener: () => {},
};

const { unwrap } = await import('../lib/staff-storage.ts');
const { getActivity } = await import('../lib/audit-store.ts');
const {
  toPaisa,
  claimAmount,
  nextClaimStatus,
  fileClaim,
  approveClaim,
  rejectClaim,
  settleClaim,
  getExpenseClaims,
  outstandingApprovedPaisa,
  pendingTotals,
  claimedThisMonthPaisa,
  paidThisMonthPaisa,
  noReceiptCount,
  balancesByClaimant,
} = await import('../lib/expense-claim-store.ts');
const { todayISO, periodOf } = await import('../components/staff/staff-data.ts');

const rows = () => getExpenseClaims().claims;
const claimAdjustments = () => {
  const raw = mem.get('rms:staff-adjustments');
  const data = raw ? unwrap(raw).data ?? [] : [];
  return data.filter((a) => a.note.startsWith('Expense claim'));
};

/* ------------------------------- money shape -------------------------------- */

assert.equal(toPaisa(0.1 + 0.2), 30, 'binary noise lands on 30 paisa, not 30.000000000000004');
assert.equal(toPaisa(1234.567), 123457, 'typed amounts round to the nearest whole paisa');
assert.equal(toPaisa(2.674), 267, 'a hair under half rounds down');
assert.equal(toPaisa(999.999), 100000, 'the carry into the next rupee is exact');
assert.equal(toPaisa(-1.005), -101, 'negative amounts round away from zero, same rule as the e-invoice register');
assert.equal(toPaisa(Number.NaN), 0, 'a NaN never enters a money field');
assert.equal(toPaisa(Number.POSITIVE_INFINITY), 0, 'nor does an Infinity');

/* ------------------------------ terminal states ------------------------------ */

assert.equal(nextClaimStatus('submitted', 'approve'), 'approved');
assert.equal(nextClaimStatus('submitted', 'reject'), 'rejected');
assert.equal(nextClaimStatus('approved', 'pay'), 'paid');
assert.equal(nextClaimStatus('approved', 'approve'), null, 'an approved claim cannot be approved twice');
assert.equal(nextClaimStatus('approved', 'reject'), null, 'approved is owed — the decision is not walked back');
assert.equal(nextClaimStatus('submitted', 'pay'), null, 'no payout before approval');
assert.equal(nextClaimStatus('rejected', 'approve'), null, 'rejected is terminal');
assert.equal(nextClaimStatus('rejected', 'pay'), null, 'rejected is terminal for money too');
assert.equal(nextClaimStatus('paid', 'pay'), null, 'paid is terminal — a double settle is impossible at machine level');

/* ------------------------------ boundary refusals ---------------------------- */

const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
assert.equal(fileClaim({ staffId: 'ghost', amount: 500, description: 'Ice', category: 'supplies', incurredDate: todayISO() }).ok, false, 'unknown claimant refused');
assert.match(fileClaim({ staffId: 'ghost', amount: 500, description: 'Ice', category: 'supplies', incurredDate: todayISO() }).error, /roster/i);
assert.equal(fileClaim({ staffId: 's-cashier', amount: 0, description: 'Ice', category: 'supplies', incurredDate: todayISO() }).ok, false, 'zero refused');
assert.equal(fileClaim({ staffId: 's-cashier', amount: -50, description: 'Ice', category: 'supplies', incurredDate: todayISO() }).ok, false, 'negative refused');
assert.equal(fileClaim({ staffId: 's-cashier', amount: Number.NaN, description: 'Ice', category: 'supplies', incurredDate: todayISO() }).ok, false, 'non-finite refused');
assert.equal(fileClaim({ staffId: 's-cashier', amount: 0.001, description: 'Ice', category: 'supplies', incurredDate: todayISO() }).ok, false, 'a sub-paisa amount refuses as zero');
assert.equal(fileClaim({ staffId: 's-cashier', amount: 500, description: '   ', category: 'supplies', incurredDate: todayISO() }).ok, false, 'blank description refused');
assert.equal(fileClaim({ staffId: 's-cashier', amount: 500, description: 'Ice', category: 'bribe', incurredDate: todayISO() }).ok, false, 'unknown category refused');
assert.equal(fileClaim({ staffId: 's-cashier', amount: 500, description: 'Ice', category: 'supplies', incurredDate: tomorrow }).ok, false, 'future spend date refused');
assert.equal(fileClaim({ staffId: 's-cashier', amount: 500, description: 'Ice', category: 'supplies', incurredDate: '15/08/2026' }).ok, false, 'malformed date refused');
assert.equal(rows().length, 0, 'every refusal wrote nothing to the register');

/* --------------------------------- the trail --------------------------------- */

const c1 = fileClaim({
  staffId: 's-cashier',
  amount: 500.5,
  description: 'Bag of ice for the dead chiller',
  category: 'emergency-repair',
  incurredDate: todayISO(),
  receiptRef: ' ICE-001 ',
}).claim;
assert.equal(c1.paisa, 50050, 'the stored amount is whole paisa');
assert.equal(c1.receiptRef, 'ICE-001', 'a receipt reference is trimmed, kept verbatim');
const c2 = fileClaim({ staffId: 's-cashier', amount: 300, description: 'Taxi for the stuck delivery', category: 'transport', incurredDate: todayISO() }).claim;
assert.equal(c2.receiptRef, null, 'no receipt is recorded as null — the screen shows it, never a silent blank');
assert.equal(claimAmount(c2), 300);
assert.equal(JSON.parse(mem.get('rms:staff-expense-claims')).v, 1, 'stored in the versioned staff-storage envelope');

/* ------------------------- self-approval is the fraud ------------------------ */

assert.equal(approveClaim(c1.id, 's-cashier').ok, false, 'the claimant cannot approve their own claim');
assert.match(approveClaim(c1.id, 's-cashier').error, /Self-approval/);
assert.equal(getActivity()[0].severity, 'critical', 'and the refusal goes to the audit trail as critical');
assert.equal(getActivity()[0].module, 'staff');
assert.equal(approveClaim(c1.id, 'nope').ok, false, 'a non-roster approver is refused too');
assert.equal(rows().find((c) => c.id === c1.id).status, 'submitted', 'refusals changed nothing');

assert.equal(approveClaim(c1.id, 's-manager').ok, true, 'a different real staff member approves');
assert.equal(rows().find((c) => c.id === c1.id).status, 'approved');
assert.equal(rows().find((c) => c.id === c1.id).decidedBy, 's-manager');
assert.equal(claimAdjustments().length, 0, 'approval alone never touches payroll');
assert.equal(approveClaim(c1.id, 's-manager').ok, false, 'and cannot be approved a second time');

/* ----------------------------- reject: reason, final -------------------------- */

assert.equal(settleClaim(c2.id, 's-manager').ok, false, 'a submitted claim cannot skip to paid');
assert.match(settleClaim(c2.id, 's-manager').error, /approved/);
assert.equal(rejectClaim(c2.id, 's-manager', '   ').ok, false, 'a rejection without a reason is refused');
assert.equal(rejectClaim(c2.id, 's-manager', 'No receipt and the taxi was avoidable').ok, true);
const c2row = rows().find((c) => c.id === c2.id);
assert.equal(c2row.status, 'rejected');
assert.equal(c2row.rejectReason, 'No receipt and the taxi was avoidable');
assert.equal(approveClaim(c2.id, 's-manager').ok, false, 'rejected is terminal');
assert.equal(settleClaim(c2.id, 's-admin').ok, false, 'and never pays out');
assert.ok(getActivity().some((e) => e.action === 'Rejected a staff expense claim' && e.severity === 'warning' && e.module === 'staff'), 'the rejection is audited at warning');

/* ------------------- settle: ONE adjustment, never a second ------------------- */

const st = settleClaim(c1.id, 's-admin');
assert.equal(st.ok, true, 'another staff member settles the approved claim');
const paid1 = rows().find((c) => c.id === c1.id);
assert.equal(paid1.status, 'paid');
assert.equal(paid1.adjustmentId, `adj-claim-${c1.id}`, 'the claim names the single adjustment that paid it');
const adjs = claimAdjustments();
assert.equal(adjs.length, 1, 'settling appended exactly one payroll adjustment, through the existing staff-store API');
assert.deepEqual(
  { staffId: adjs[0].staffId, type: adjs[0].type, amount: adjs[0].amount, period: adjs[0].period },
  { staffId: 's-cashier', type: 'bonus', amount: 500.5, period: periodOf(todayISO()) },
  'the adjustment is a bonus for the claimant, at the claim amount, in this month',
);

assert.equal(settleClaim(c1.id, 's-admin').ok, false, 'a paid claim is final');
assert.match(settleClaim(c1.id, 's-admin').error, /once|final/i);
assert.equal(claimAdjustments().length, 1, 'and the retry landed no second line — the claim cannot be double-counted');

/* ------------------------------ totals reconcile ------------------------------ */

const c4 = fileClaim({ staffId: 's-cashier', amount: 100, description: 'Courier fee for the spare part', category: 'delivery', incurredDate: todayISO(), receiptRef: 'R-7' }).claim;
assert.equal(approveClaim(c4.id, 's-manager').ok, true);
assert.equal(settleClaim(c4.id, 's-cashier').ok, false, 'the claimant cannot pay themselves out either');
assert.equal(getActivity()[0].severity, 'critical', 'self-settlement is also a critical refusal');
const c5 = fileClaim({ staffId: 's-manager', amount: 750, description: 'Supplies run to the cash-and-carry', category: 'supplies', incurredDate: todayISO() }).claim;
assert.equal(approveClaim(c5.id, 's-admin').ok, true);
const c6 = fileClaim({ staffId: 's-manager', amount: 200, description: 'Fuel for the emergency delivery', category: 'transport', incurredDate: todayISO(), receiptRef: 'fuel-9.jpg' }).claim;
assert.equal(c6.status, 'submitted');

const R = rows();
assert.equal(outstandingApprovedPaisa(R), R.filter((c) => c.status === 'approved').reduce((s, c) => s + c.paisa, 0), 'outstanding foots to the approved rows');
assert.equal(outstandingApprovedPaisa(R), 10000 + 75000, 'c4 + c5 approved and unpaid (c1 is paid, c2 rejected, c6 undecided)');
assert.deepEqual(pendingTotals(R), { count: 1, paisa: 20000 }, 'pending count and value foot to the submitted rows');
assert.equal(claimedThisMonthPaisa(R), R.reduce((s, c) => s + c.paisa, 0), 'the month total is the sum of its rows, nothing invented');
assert.equal(claimedThisMonthPaisa(R), 50050 + 30000 + 10000 + 75000 + 20000);
assert.equal(claimedThisMonthPaisa(R, '2000-01'), 0, 'another month holds none of it');
assert.equal(paidThisMonthPaisa(R), 50050, 'only the settled claim counts as paid');
assert.equal(noReceiptCount(R), R.filter((c) => c.receiptRef === null).length, 'the no-receipt count is a fact about the rows');
assert.equal(noReceiptCount(R), 2, 'c2 and c5 came in without a receipt');
const bal = balancesByClaimant(R);
assert.deepEqual(bal, { 's-cashier': 10000, 's-manager': 75000 }, 'per-claimant balance is what each is owed, unpaid only');
assert.equal(Object.values(bal).reduce((a, b) => a + b, 0), outstandingApprovedPaisa(R), 'per-claimant balances sum to the register total');

// Settle c4: money moves by exactly the claim, once, and every total follows.
assert.equal(settleClaim(c4.id, 's-admin').ok, true);
assert.equal(outstandingApprovedPaisa(rows()), outstandingApprovedPaisa(R) - 10000, 'outstanding drops by exactly the settled claim');
assert.equal(paidThisMonthPaisa(rows()), 50050 + 10000, 'paid this month rises by the same paisa');
assert.equal(claimedThisMonthPaisa(rows()), claimedThisMonthPaisa(R), 'the month claimed total is untouched by a payout');
const adjs2 = claimAdjustments();
assert.equal(adjs2.length, 2, 'two settled claims, two adjustments');
assert.equal(new Set(adjs2.map((a) => a.id)).size, 2, 'distinct ids — no claim shares or duplicates a payout line');
assert.ok(getActivity().some((e) => e.action === 'Settled a staff expense claim' && e.severity === 'success' && e.module === 'staff'), 'the payout is audited');

console.log('expense-claim-store: all assertions passed');
