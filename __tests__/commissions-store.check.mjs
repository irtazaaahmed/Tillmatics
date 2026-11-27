import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const KEY = 'rms:commissions';

/* ---- window stub BEFORE importing the store ---- */
const store = new Map();
globalThis.window = {
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
  addEventListener: () => {},
};
/* crm-store (pulled in via campaigns-store) reads the bare global. */
globalThis.localStorage = globalThis.window.localStorage;

const cm = await import('../lib/commissions-store.ts');
const { getActivity } = await import('../lib/audit-store.ts');

/* ---- 1. nothing is seeded ---- */
assert.equal(cm.getCommissionRules().rules.length, 0, 'rule register must start empty');
assert.equal(store.get(KEY), undefined, 'no rule write may exist before the first user action');

/* ---- 2. refusals: reason, no throw, no write ---- */
const badAdds = [
  [{ kind: 'staff', targetId: 'ghost-person', ratePercent: 3, basis: 'net' }, /roster/i],
  [{ kind: 'channel', targetId: 'telepathy', ratePercent: 3, basis: 'net' }, /order types/i],
  [{ kind: 'deal', targetId: '999999', ratePercent: 3, basis: 'net' }, /deal/i],
  [{ kind: 'staff', targetId: 's-cashier', ratePercent: 0, basis: 'net' }, /above 0/i],
  [{ kind: 'staff', targetId: 's-cashier', ratePercent: 101, basis: 'net' }, /at most 100/i],
  [{ kind: 'staff', targetId: 's-cashier', ratePercent: Number.NaN, basis: 'net' }, /above 0/i],
  [{ kind: 'staff', targetId: '', ratePercent: 3, basis: 'net' }, /Staff ▸ My Team/i],
];
for (const [fields, re] of badAdds) {
  const out = cm.addRule(fields);
  assert.notEqual(out.ok, true, `refusal expected for ${JSON.stringify(fields)}`);
  assert.match(out.error, re);
}
assert.equal(store.get(KEY), undefined, 'refusals must write nothing');
assert.equal(cm.getCommissionRules().rules.length, 0);

/* ---- 3. a valid rule persists through the v:1 envelope ---- */
const { getStaffSnapshot } = await import('../lib/staff-store.ts');
const cashier = getStaffSnapshot().find((s) => s.role === 'cashier') ?? getStaffSnapshot()[0];
assert.ok(cashier, 'fixture needs the staff-store roster');
const added = cm.addRule({ kind: 'staff', targetId: cashier.id, ratePercent: 4.567, basis: 'net', note: 'till commission' });
assert.equal(added.ok, true, added.error);
const env = JSON.parse(store.get(KEY));
assert.equal(env.v, 1);
assert.equal(env.data.rules.length, 1);
const staffRule = added.rule;
assert.equal(staffRule.ratePercent, 4.57, 'rate stored to 2 decimals');
assert.equal(staffRule.active, true);
assert.ok(getActivity().some((a) => a.module === 'finance' && /commission/i.test(a.action)));

/* ---- 4. duplicate ACTIVE rule on the same target is refused ---- */
const dup = cm.addRule({ kind: 'staff', targetId: cashier.id, ratePercent: 2, basis: 'net' });
assert.notEqual(dup.ok, true);
assert.match(dup.error, /already an active/i);
assert.equal(cm.getCommissionRules().rules.length, 1, 'the refusal wrote nothing');

/* ---- 5. edits validate; target is fixed by construction ---- */
const badEdit = cm.editRule(staffRule.id, { ratePercent: 150 });
assert.notEqual(badEdit.ok, true);
assert.match(badEdit.error, /at most 100/i);
assert.equal(cm.getCommissionRules().rules.find((r) => r.id === staffRule.id).ratePercent, 4.57);
const goodEdit = cm.editRule(staffRule.id, { ratePercent: 10, basis: 'total' });
assert.equal(goodEdit.ok, true, goodEdit.error);
assert.ok(!('kind' in (goodEdit.rule ?? {})) || goodEdit.rule.kind === 'staff');

/* ---- 6. disable/enable — no hard delete, single-active holds ---- */
assert.equal(cm.setRuleActive(staffRule.id, false).ok, true);
assert.equal(cm.getCommissionRules().rules.length, 1, 'disabled rule stays in history');
const second = cm.addRule({ kind: 'staff', targetId: cashier.id, ratePercent: 5, basis: 'net' });
assert.equal(second.ok, true, 'with the first disabled, a new active rule is allowed');
const clash = cm.setRuleActive(staffRule.id, true);
assert.notEqual(clash.ok, true);
assert.match(clash.error, /Another active/i);
assert.equal(cm.setRuleActive(second.rule.id, false).ok, true);
assert.equal(cm.setRuleActive(staffRule.id, true).ok, true);
assert.equal(cm.setRuleActive(staffRule.id, true).ok === false, true, 'double-enable refuses');

/* ---- 7. pure money helpers ---- */
assert.equal(cm.orderDiscountAmount({ discount: { type: 'fixed', value: 50, amount: 20 } }), 20);
assert.equal(cm.orderDiscountAmount({ discount: 15 }), 15);
assert.equal(cm.orderDiscountAmount({}), 0);
assert.equal(cm.orderBasisAmount({ subtotal: 1000, discount: { amount: 20 }, total: 1080 }, 'net'), 980);
assert.equal(cm.orderBasisAmount({ subtotal: 100, discount: { amount: 500 }, total: 0 }, 'net'), 0, 'net clamps at zero');
assert.equal(cm.orderBasisAmount({ subtotal: 1000, total: 1080 }, 'total'), 1080);
assert.equal(cm.staffIdForOrder({ shiftId: 'sh1' }, [{ id: 'sh1', cashierId: 's1' }]), 's1');
assert.equal(cm.staffIdForOrder({}, [{ id: 'sh1', cashierId: 's1' }]), null);
assert.equal(cm.staffIdForOrder({ shiftId: 'sh9' }, [{ id: 'sh1', cashierId: 's1' }]), null);

/* ---- 8. rows foot to totals, paisa exact, unreportable tickets excluded ---- */
const mkOrder = (over = {}) => ({
  id: `o-${Math.random().toString(36).slice(2)}`,
  status: 'PAID',
  orderType: 'dine-in',
  subtotal: 1000,
  total: 1080,
  timestamp: new Date().toLocaleString(),
  createdAt: Date.now(),
  items: [],
  ...over,
});
const r1 = { id: 'r1', kind: 'staff', targetId: 's1', ratePercent: 10, basis: 'total', active: true, note: '', createdAt: 0, updatedAt: 0 };
const r2 = { id: 'r2', kind: 'channel', targetId: 'dine-in', ratePercent: 5, basis: 'net', active: true, note: '', createdAt: 0, updatedAt: 0 };
const r3 = { id: 'r3', kind: 'deal', targetId: '41', ratePercent: 2, basis: 'net', active: true, note: '', createdAt: 0, updatedAt: 0 };
const rOff = { ...r2, id: 'r2off', active: false };
const shift = { id: 'sh1', cashierId: 's1' };
const oA = mkOrder({ shiftId: 'sh1', discount: { type: 'fixed', value: 20, amount: 20 }, items: [{ id: 'i1', name: ' Value Feast ', category: 'deals', price: 100, quantity: 1, total: 100 }] });
const oB = mkOrder({ status: 'CANCELLED', shiftId: 'sh1' });
const oC = mkOrder({ subtotal: 500, total: 500 }); // no shift — unattributed, but dine-in
const ctx = { orders: [oA, oB, oC], shifts: [shift], deals: [{ id: 41, name: 'Value Feast' }] };

const rows = cm.commissionRows([r1, r2, r3, rOff], ctx);
const byRule = Object.fromEntries([r1, r2, r3].map((r) => [r.id, rows.filter((x) => x.ruleId === r.id)]));
assert.deepEqual(byRule[r1.id].map((x) => x.payoutPaisa), [10800], 'staff rule: 10% of total 1080 only on oA');
assert.deepEqual(byRule[r2.id].map((x) => x.payoutPaisa).sort((a, b) => a - b), [2500, 4900], 'channel rule: 5% of net on both real dine-in tickets');
assert.deepEqual(byRule[r3.id].map((x) => x.payoutPaisa), [1960], 'deal rule: 2% of the TICKET net for every ticket carrying the deal line');
assert.equal(byRule[r3.id][0].basisAmount, 980, 'basis is the whole ticket, not the deal line — matching what the till settled');
assert.equal(rows.filter((x) => x.ruleId === rOff.id).length, 0, 'disabled rules earn nothing');
const totalPaisa = rows.reduce((s, x) => s + x.payoutPaisa, 0);
assert.equal(totalPaisa, 10800 + 4900 + 2500 + 1960, 'displayed total must foot to the rows exactly');
assert.equal(Number.isInteger(totalPaisa), true, 'paisa stays integer');
assert.equal(cm.paisaToRupees(totalPaisa), 201.6);
assert.deepEqual(cm.unattributedOrders(ctx.orders, ctx.shifts).map((o) => o.id), [oC.id], 'only real tickets with no cashier drawer are unattributed');

/* ---- 9. labels read the real records ---- */
assert.equal(cm.ruleTargetLabel(r2, { staff: [], deals: [] }), 'dine-in');
assert.equal(cm.ruleTargetLabel(r3, { staff: [], deals: [{ id: 41, firstName: undefined, lastName: undefined, name: 'Value Feast' }] }), 'Value Feast');
assert.equal(cm.ruleTargetLabel(r1, { staff: [{ id: 's1', firstName: 'Ali', lastName: 'Raza' }], deals: [] }), 'Ali Raza');
assert.equal(cm.ruleTargetLabel(r1, { staff: [], deals: [] }), 'a former team member');

console.log('commissions-store: all assertions passed');
