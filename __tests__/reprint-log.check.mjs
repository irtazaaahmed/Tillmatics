// Runnable check for the reprint ledger — the store behind Admin → Reprint log.
//   node --experimental-strip-types __tests__/reprint-log.check.mjs
// A reprint log is evidence: it must never contain a row nobody printed, must
// refuse malformed input WITHOUT writing it, and its print-numbering must
// agree with its own rows. All three are asserted here as data.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  recordReprint,
  getReprints,
  annotatePrints,
  summarisePrints,
  REPRINT_KIND_LABEL,
} = await import('../lib/reprint-log-store.ts');

// ---- Nothing is seeded ------------------------------------------------------
assert.deepEqual(getReprints().entries, [], 'a fresh store lists zero reprints — no demo rows are bundled');

// ---- Refusals write zero rows -------------------------------------------------
const bogus = [
  { kind: 'kot', orderNumber: 5, orderType: 'dine-in' }, // unknown kind
  { kind: 'receipt', orderNumber: 0, orderType: 'dine-in' }, // no such order number
  { kind: 'receipt', orderNumber: -3, orderType: 'dine-in' },
  { kind: 'receipt', orderNumber: 1.5, orderType: 'dine-in' }, // not an integer
  { kind: 'receipt', orderNumber: NaN, orderType: 'dine-in' },
  { kind: 'receipt', orderNumber: '7', orderType: 'dine-in' }, // string, not number
];
for (const input of bogus) {
  assert.equal(recordReprint(input), null, `refused: ${JSON.stringify(input)}`);
  assert.equal(getReprints().entries.length, 0, 'a refusal must not leave a half-row in an evidence log');
}

// ---- A real record -------------------------------------------------------------
const first = recordReprint({ kind: 'receipt', orderNumber: 49, orderType: 'dine-in', tokenNumber: 12, tickets: 1 });
assert.ok(first, 'a well-formed reprint is accepted');
assert.equal(first.invoiceNo, 'BP-00049', 'the invoice label is the printed BP- form (lib/einvoice-store invoiceLabel)');
assert.equal(first.kind, 'receipt');
assert.equal(first.orderNumber, 49);
assert.equal(first.orderType, 'dine-in');
assert.equal(first.tokenNumber, 12);
assert.equal(first.tickets, 1);
assert.equal(first.actor, 'System', 'no signed-in session in a probe run credits System, not a guessed employee');
assert.equal(first.actorId, '');
assert.equal(first.reason, null, 'nothing prompted for a reason, so none is invented');
assert.ok(Number.isFinite(first.ts) && first.ts > 0, 'the row carries a real clock time');

// Defaults and trimming, then newest-first storage.
const second = recordReprint({ kind: 'token', orderNumber: 49, orderType: 'dine-in', reason: '  customer asked  ' });
assert.equal(second.tickets, 1, 'tickets defaults to one sheet');
assert.equal(second.tokenNumber, null, 'no token given stays null, never 0-as-fact');
assert.equal(second.reason, 'customer asked', 'the reason is stored as written, trimmed');
const rows = getReprints().entries;
assert.equal(rows.length, 2, 'the store holds exactly the two accepted rows');
assert.equal(rows[0].id, second.id, 'newest first');
assert.equal(rows[1].id, first.id);

// ---- annotatePrints: the numbering must match the rows themselves ---------------
// Synthetic rows (not in the store) let the ordinals be checked as pure data.
const at = (n) => Date.parse('2026-11-15T10:00:00Z') + n * 60_000;
const e = (id, ts, kind, invoiceNo) => ({ id, ts, kind, invoiceNo, orderNumber: 1, orderType: 'dine-in', tokenNumber: null, tickets: 1, actor: 'A', actorId: '', reason: null });
const log = [
  e('a3', at(30), 'token', 'BP-00001'),
  e('a2', at(20), 'receipt', 'BP-00002'),
  e('a1', at(10), 'receipt', 'BP-00001'),
  e('a0', at(0), 'receipt', 'BP-00001'),
];
const annotated = annotatePrints(log);
const byId = Object.fromEntries(annotated.map((r) => [r.id, r]));
assert.equal(byId.a0.printNo, 1, 'the first recorded print of an invoice is number 1');
assert.equal(byId.a0.reprint, false, 'number 1 is not a reprint');
assert.equal(byId.a1.printNo, 2, 'the second receipt for BP-00001 is number 2');
assert.equal(byId.a1.reprint, true);
assert.equal(byId.a3.printNo, 1, 'tokens are numbered independently of receipts — different paper, different risk');
assert.equal(annotated[0].id, 'a3', 'the returned rows keep the caller order (newest-first table), numbering travels on the row');
// Same timestamp: ts asc then id decides, so the ordinal is deterministic.
const tie = annotatePrints([e('z', at(0), 'receipt', 'BP-00009'), e('y', at(0), 'receipt', 'BP-00009')]);
const tieById = Object.fromEntries(tie.map((r) => [r.id, r]));
assert.equal(tieById.y.printNo, 1, 'identical timestamps fall back to id order — stable across runs');
assert.equal(tieById.z.printNo, 2);

// ---- summarisePrints: every headline number is a count of the rows --------------
const s = summarisePrints(annotated);
assert.equal(s.events, annotated.length, 'events = rows');
assert.equal(s.reprints, annotated.filter((r) => r.reprint).length, 'reprints = rows marked reprint');
assert.equal(s.invoices, new Set(annotated.map((r) => r.invoiceNo)).size, 'invoices = distinct labels among the rows');
assert.equal(s.sheets, annotated.reduce((n, r) => n + r.tickets, 0), 'sheets = summed ticket counts, never estimated');
assert.equal(s.events, 4);
assert.equal(s.reprints, 1);
assert.equal(s.invoices, 2);
assert.equal(s.sheets, 4);

// The labels the table prints must exist for every kind the store accepts.
assert.deepEqual(Object.keys(REPRINT_KIND_LABEL).sort(), ['receipt', 'token'], 'only kinds the live print path can produce are labelable');

// The store rows themselves annotate consistently too (store order is newest-first).
const fromStore = annotatePrints(rows);
assert.deepEqual(
  fromStore.map((r) => `${r.invoiceNo}:${r.kind}:${r.printNo}`),
  ['BP-00049:token:1', 'BP-00049:receipt:1'],
  'two different kinds of the same invoice are each print number 1',
);

console.log('reprint-log: all assertions passed');
