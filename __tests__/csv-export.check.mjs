// Runnable check for the shared CSV writer + the admin panel's Export registry.
//   node --experimental-strip-types __tests__/csv-export.check.mjs
//
// Two promises. (1) `toCsv` is RFC-4180: a cell containing a comma, a quote or a
// line break is quoted and its quotes double, and an absent value prints NOTHING
// rather than "null"/"undefined"/"NaN". (2) the registry hands back the payload
// LAZILY, because the whole point of putting Export in the banner is that the file
// must contain the rows the Period filter left on screen at the moment of the
// click — not whatever was mounted when the screen first rendered.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

globalThis.window = {
  localStorage: {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  },
  addEventListener: () => {},
  removeEventListener: () => {},
};
globalThis.localStorage = globalThis.window.localStorage;

const { toCsv, registerExportProvider, hasExport, buildExport, runExport } =
  await import('../lib/csv-export.ts');

/* ------------------------------- encoding -------------------------------- */
assert.equal(toCsv(['A', 'B'], [['1', '2']]), 'A,B\r\n1,2', 'plain cells, CRLF lines');
assert.equal(toCsv(['Note'], [['Chicken, large']]), 'Note\r\n"Chicken, large"', 'a comma quotes the cell');
assert.equal(toCsv(['Note'], [['say "hi"']]), 'Note\r\n"say ""hi"""', 'embedded quotes double');
assert.equal(toCsv(['Note'], [['two\nlines']]), 'Note\r\n"two\nlines"', 'a line break quotes the cell');
assert.equal(toCsv(['Note'], [[' spaced']]), 'Note\r\n" spaced"', 'leading space survives Excel trimming');
assert.equal(toCsv(['A', 'B'], [[null, undefined]]), 'A,B\r\n,', 'absent values print empty, never "null"');
assert.equal(toCsv(['Qty', 'OK'], [[12, false]]), 'Qty,OK\r\n12,false', 'numbers and booleans stringify');
assert.equal(toCsv(['Total'], [['Rs 1,200.50']]), 'Total\r\n"Rs 1,200.50"', 'the screen money form is still safe');
assert.equal(toCsv(['A'], []), 'A', 'an empty table still writes its header');

/* ------------------------------- registry -------------------------------- */
// The provider closes over a MUTABLE list, standing in for a screen's filtered
// rows: what runExport/buildExport see must be the latest value, not the first.
let visible = ['ORD-00001'];
const unregister = registerExportProvider('order-history', () => ({
  filename: 'order-history',
  headers: ['Order'],
  rows: visible.map((o) => [o]),
}));

assert.ok(hasExport('order-history'), 'a registered tab has an export');
assert.ok(!hasExport('live-orders'), 'a tab nobody registered has none — the banner hides its button');
assert.deepEqual(buildExport('order-history')?.rows, [['ORD-00001']], 'first read');

visible = ['ORD-00002', 'ORD-00003'];
assert.deepEqual(buildExport('order-history')?.rows, [['ORD-00002'], ['ORD-00003']],
  'the payload is built at click time, so the Period filter in effect then is the one exported');

assert.equal(hasExport('other-tab'), false, 'an unknown tab never borrows another screen’s provider');
assert.equal(buildExport('no-such-tab'), null, 'and builds nothing');
assert.equal(runExport('no-such-tab'), false, 'runExport reports the miss instead of failing silently');

// A second registration for the same tab replaces it (HMR, or a re-mounted screen),
// and only the newest provider answers.
registerExportProvider('order-history', () => ({ filename: 'x', headers: ['A'], rows: [['newer']] }));
assert.deepEqual(buildExport('order-history')?.rows, [['newer']], 'the newest provider wins');

// The first unregister must NOT delete the replacement it no longer owns.
unregister();
assert.ok(hasExport('order-history'), 'a stale cleanup cannot unhook the live provider');

// Unregistering the live one clears the tab.
registerExportProvider('wastage', () => ({ filename: 'w', headers: ['A'], rows: [['1']] }));
const offWastage = registerExportProvider('suppliers', () => ({ filename: 's', headers: ['A'], rows: [['1']] }));
offWastage();
assert.ok(!hasExport('suppliers'), 'its own unregister clears its own tab');
assert.ok(hasExport('wastage'), 'and touches no other tab');

console.log('csv-export: 21 checks passed — quoting is RFC-4180 and the payload is built at click time');
