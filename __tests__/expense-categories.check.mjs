// Runnable check for the Finance ▸ Categories picklist and the petty float's
// single-source rule.
//   node --experimental-strip-types __tests__/expense-categories.check.mjs
// Two real defects are pinned here. First, a rename whose target name already
// existed on the picklist used to succeed, leaving two categories with one name —
// after which every lookup by name (the picker, the retire toggle, the spend per
// category) silently matched both. Second, a petty payout must reach the expense
// report exactly once: the float is a payment channel, not a second P&L, so the
// payout posts an expense line and deleting the payout must take it away again.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

/** A localStorage + addEventListener shim the store can be pointed at. */
function makeWindow(seed = {}) {
  const data = { ...seed };
  const handlers = [];
  return {
    handlers,
    localStorage: {
      getItem: (k) => (k in data ? data[k] : null),
      setItem: (k, v) => {
        data[k] = String(v);
      },
      removeItem: (k) => {
        delete data[k];
      },
    },
    addEventListener: (type, fn) => {
      if (type === 'storage') handlers.push(fn);
    },
    _data: data,
  };
}

globalThis.window = makeWindow();
const {
  deletePettyMovement,
  getInventoryState,
  saveExpense,
  saveExpenseCategory,
  savePettyMovement,
  setExpenseCategoryActive,
} = await import('../lib/inventory-store.ts');

const names = () => getInventoryState().expenseCategories.map((c) => c.name);

/* 1 — the picklist is the built-in list, with no duplicates in it. */
assert.ok(names().includes('Rent'), 'the built-in categories seed the picklist');
assert.equal(new Set(names()).size, names().length, 'the seeded picklist holds one entry per name');

/* 2 — adding: a fresh name lands, a case-insensitive duplicate is refused. */
assert.equal(saveExpenseCategory({ name: 'Uniform Laundering' }).ok, true, 'a new category is added');
assert.ok(names().includes('Uniform Laundering'));
const dup = saveExpenseCategory({ name: 'uniform laundering' });
assert.equal(dup.ok, false, 'a name already on the list is refused whatever the case');
assert.match(dup.reason, /already exists/);

/* 3 — renaming moves the lines that carry the old name. */
saveExpense({
  date: '2026-11-01',
  category: 'Rent',
  description: 'anchor: shop rent',
  amount: 5000,
  paymentMethod: 'Bank Transfer',
  approvedBy: 'probe',
  vendor: 'landlord',
  status: 'Paid',
});
assert.equal(getInventoryState().expenses.filter((e) => e.category === 'Rent').length, 1, 'the anchor line is on Rent');
assert.equal(saveExpenseCategory({ name: 'Premier Rent', previousName: 'Rent' }).ok, true, 'a rename onto a free name succeeds');
const afterRename = getInventoryState();
assert.equal(afterRename.expenses.filter((e) => e.category === 'Rent').length, 0, 'no line keeps the old spelling');
assert.equal(afterRename.expenses.filter((e) => e.category === 'Premier Rent').length, 1, 'the line moved with the rename');
assert.ok(names().includes('Premier Rent') && !names().includes('Rent'), 'the picklist shows the new name only');

/* 4 — the defect: renaming ONTO an existing name must be refused, not merged. */
const clash = saveExpenseCategory({ name: 'Uniform Laundering', previousName: 'Premier Rent' });
assert.equal(clash.ok, false, 'two categories can never share one name');
assert.match(clash.reason, /Another category/);
assert.equal(names().filter((n) => n === 'Uniform Laundering').length, 1, 'the picklist still holds one entry per name');
assert.equal(getInventoryState().expenses.filter((e) => e.category === 'Premier Rent').length, 1, 'the refused rename left the line where it was');

/* 5 — a case-only rename is not a collision with itself. */
assert.equal(
  saveExpenseCategory({ name: 'uniform laundering', previousName: 'Uniform Laundering' }).ok,
  true,
  're-spelling a category is allowed when no other entry holds that name',
);

/* 6 — retiring hides from the picker and keeps the history. */
assert.equal(setExpenseCategoryActive('uniform laundering', false).ok, true, 'a category can be retired');
assert.equal(getInventoryState().expenseCategories.find((c) => c.name === 'uniform laundering').active, false, 'retired means inactive, not deleted');
assert.ok(names().includes('uniform laundering'), 'a retired name stays on the list so its lines keep their label');

/* 7 — the petty float posts each payout exactly once, and un-posts it on delete. */
const beforePayout = getInventoryState().expenses.length;
assert.equal(savePettyMovement({ date: '2026-11-21', kind: 'Payout', amount: 250, description: 'ice for the case' }).ok, true);
assert.equal(getInventoryState().expenses.length, beforePayout + 1, 'a payout writes exactly one expense line');
const posted = getInventoryState().expenses[0];
assert.equal(posted.amount, 250, 'the line carries the payout amount');
assert.equal(posted.paymentMethod, 'Cash', 'a petty payout is cash out of the box');
assert.equal(posted.status, 'Paid', 'and it is settled the moment it is logged');

const beforeFloat = getInventoryState().expenses.length;
assert.equal(savePettyMovement({ date: '2026-11-21', kind: 'Opening', amount: 5000, description: 'opening the box' }).ok, true);
assert.equal(getInventoryState().expenses.length, beforeFloat, 'an opening float is money moved, not a cost');

assert.equal(savePettyMovement({ date: '', kind: 'Payout', amount: 10, description: 'no day' }).ok, false, 'a movement needs a day');
assert.equal(savePettyMovement({ date: '2026-11-21', kind: 'Payout', amount: 0, description: 'nothing' }).ok, false, 'a movement needs an amount above zero');
assert.equal(savePettyMovement({ date: '2026-11-21', kind: 'Payout', amount: 10, description: '   ' }).ok, false, 'a movement needs to say what it was for');

const payout = getInventoryState().pettyMovements.find((m) => m.description === 'ice for the case');
assert.ok(payout.expenseId, 'the payout remembers the expense line it posted');
assert.equal(deletePettyMovement(payout.id).ok, true);
assert.equal(getInventoryState().expenses.filter((e) => e.description === 'ice for the case').length, 0, 'deleting the payout took its expense line with it');

console.log('expense-categories: all assertions passed');
