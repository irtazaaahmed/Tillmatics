// Runnable check for the capital-asset register: nothing seeds, every boundary
// refusal (unknown/header/wrong-type posting account, non-integer or zero cost,
// future acquisition date, blank name, ghost equipment link, impossible
// depreciation plan) names a reason and writes zero rows, and every depreciation
// figure foots exactly to its own declared inputs.
//   node --experimental-strip-types __tests__/fixed-asset-store.check.mjs
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  addFixedAsset,
  setFixedAssetActive,
  projectAsset,
  projectRegister,
  wholeMonthsBetween,
  getFixedAssets,
} = await import('../lib/fixed-asset-store.ts');
const { getAccounting } = await import('../lib/accounting-store.ts');

/* ------------------------------ nothing seeds ------------------------------ */

assert.equal(getFixedAssets().assets.length, 0, 'a fresh venue starts with an empty capital-asset register — no demo ovens');

/* ----------------------------- boundary refusals ---------------------------- */

const base = { name: 'Commercial oven', acquiredOn: '2026-01-01', costPaisa: 1000000, accountId: '1400' };
const refused = (input, re, why) => {
  const out = addFixedAsset(input);
  assert.equal(out.ok, false, why);
  assert.match(out.error ?? '', re, `${why} — and the message must name it`);
  assert.equal(getFixedAssets().assets.length, 0, `${why} — and zero rows were written`);
};

refused({ ...base, name: '   ' }, /name/i, 'a blank name is refused');
refused({ ...base, acquiredOn: '2999-01-01' }, /future/i, 'a future acquisition date is refused');
refused({ ...base, acquiredOn: '15-01-2026' }, /YYYY-MM-DD/, 'a malformed date is refused');
refused({ ...base, acquiredOn: 'nope' }, /YYYY-MM-DD/, 'a non-date is refused');
refused({ ...base, costPaisa: 100.5 }, /whole paisa/, 'a fractional-paisa cost is refused');
refused({ ...base, costPaisa: 0 }, /whole paisa/, 'a zero cost is refused');
refused({ ...base, costPaisa: -5000 }, /whole paisa/, 'a negative cost is refused');
refused({ ...base, costPaisa: '185000' }, /whole paisa/, 'a rupee float typed straight through is refused, not coerced');
refused({ ...base, accountId: '9999' }, /unknown ledger account/i, 'a code not on the chart is refused');
refused({ ...base, accountId: '1' }, /group header/, 'the Assets header takes no asset link');
refused({ ...base, accountId: '6100' }, /type "expense"/, 'a capital asset cannot hang off a rent account');
refused({ ...base, equipmentId: 'eq-ghost' }, /no equipment record/i, 'a link to a maintenance record that does not exist is refused');
refused({ ...base, depreciation: { method: 'straight-line', usefulLifeYears: 0, residualPaisa: 0, from: '2026-01-01' } }, /useful life/i, 'a zero-year life is refused');
refused({ ...base, depreciation: { method: 'straight-line', usefulLifeYears: 2.5, residualPaisa: 0, from: '2026-01-01' } }, /useful life/i, 'a half-year typed life is refused');
refused({ ...base, depreciation: { method: 'straight-line', usefulLifeYears: 3, residualPaisa: 1000000, from: '2026-01-01' } }, /residual/i, 'a residual equal to cost depreciates nothing');
refused({ ...base, depreciation: { method: 'straight-line', usefulLifeYears: 3, residualPaisa: 1000001, from: '2026-01-01' } }, /residual/i, 'a residual above cost is refused');
refused({ ...base, depreciation: { method: 'straight-line', usefulLifeYears: 3, residualPaisa: 0, from: '2025-06-01' } }, /basis date/i, 'a basis before the purchase day is refused');
refused({ ...base, depreciation: { method: 'reducing-balance', usefulLifeYears: 3, residualPaisa: 0, from: '2026-01-01' } }, /straight line/i, 'the only method this register stands behind is straight line');
assert.equal(getAccounting().entries.length, 0, 'and not one refusal touched the journal');

/* ------------------------------- real records ------------------------------- */

const oven = addFixedAsset({
  ...base,
  equipmentId: null,
  note: 'Back kitchen',
  depreciation: { method: 'straight-line', usefulLifeYears: 3, residualPaisa: 100000, from: '2026-01-01' },
});
assert.equal(oven.ok, true, oven.error ?? '');
const till = addFixedAsset({ name: 'Till drawer', acquiredOn: '2026-02-01', costPaisa: 500000, accountId: '1000' });
assert.equal(till.ok, true, till.error ?? '');
const bike = addFixedAsset({ name: 'Delivery bike', acquiredOn: '2025-05-05', costPaisa: 12000000, accountId: '1400' });
assert.equal(bike.ok, true, bike.error ?? '');
assert.equal(getFixedAssets().assets.length, 3, 'exactly the accepted assets are stored');

const stored = getFixedAssets().assets.find((a) => a.id === oven.id);
assert.equal(stored.costPaisa, 1000000, 'the cost is kept as integer paisa, stated once');
assert.equal(stored.accountId, '1400', 'the live chart leaf the owner picked survives the write');
assert.equal(stored.active, true);

/* ------------------------- the projection foots exactly ---------------------- */

assert.equal(wholeMonthsBetween('2026-01-01', '2026-07-01'), 6, 'Jan 1 to Jul 1 is six whole months');
assert.equal(wholeMonthsBetween('2026-01-31', '2026-02-28'), 0, 'Jan 31 to Feb 28 is not a month yet');
assert.equal(wholeMonthsBetween('2025-03-15', '2026-03-14'), 11, 'one year minus a day is eleven whole months');
assert.equal(wholeMonthsBetween('2026-03-15', '2026-03-15'), 0, 'the basis day itself has elapsed nothing');

const mid = projectAsset(stored, '2026-07-01');
assert.equal(mid.monthsElapsed, 6);
assert.equal(mid.totalMonths, 36);
assert.equal(mid.accumulatedPaisa, 150000, '(cost − residual) × 6/36 = 900000 × 6/36, floor to the paisa');
assert.equal(mid.accumulatedPaisa + mid.bookValuePaisa, stored.costPaisa, 'the projection foots: accumulated + book value = stated cost, exactly');
assert.equal(projectAsset(stored, '2025-12-31').accumulatedPaisa, 0, 'before the basis date nothing has elapsed — never a negative book');
const done = projectAsset(stored, '2032-01-01');
assert.equal(done.accumulatedPaisa, 900000, 'the accumulation caps at the depreciable amount');
assert.equal(done.bookValuePaisa, 100000, 'and the book value lands on the declared residual, never below it');
assert.equal(projectAsset(getFixedAssets().assets.find((a) => a.id === till.id), '2026-07-01'), null, 'no declared plan projects nothing — the register does not assume a life');

const roll = projectRegister(getFixedAssets().assets, '2026-07-01');
assert.equal(roll.count, 3);
assert.equal(roll.costPaisa, 1000000 + 500000 + 12000000, 'the cost rollup is a straight sum of stated costs');
assert.equal(roll.withPlanCount, 1);
assert.equal(roll.noPlanCount, 2);
assert.equal(roll.projectedAccumulatedPaisa, 150000, 'only declared plans contribute to the projection');
assert.equal(roll.projectedBookPaisa, roll.costPaisa - 150000, 'the register projection foots to its own inputs');

/* --------------------------- retire keeps history --------------------------- */

assert.equal(setFixedAssetActive(bike.id, false), true, 'an asset can be retired');
assert.equal(setFixedAssetActive('fa-nope', false), false, 'an unknown id changes nothing');
assert.equal(setFixedAssetActive(oven.id, true), true, 'restoring an already-active asset is a no-throw');
assert.equal(getFixedAssets().assets.length, 3, 'retirement never deletes a row');
assert.equal(projectRegister(getFixedAssets().assets, '2026-07-01').count, 2, 'a retired asset leaves the totals');
assert.equal(getAccounting().entries.length, 0, 'registering and retiring assets posts nothing to the journal — it is a register, not a ledger');

console.log('fixed-asset-store: all assertions passed');
