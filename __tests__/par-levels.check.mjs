// Runnable check for the Par Levels screen's threshold math.
//   node --experimental-strip-types __tests__/par-levels.check.mjs
// The KPI strip, the Band column, the band filter and the CSV export all read
// `parBand` / `suggestedToPar`. A moved boundary never throws — it just relabels
// items that should be reordered, so the till stops asking for stock it needs.
// These are the boundaries as data, not a second copy of the logic.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const { PAR_BANDS, parBand, suggestedToPar } = await import('../lib/par-levels.ts');

assert.deepEqual(
  PAR_BANDS,
  ['Below reorder', 'Below par', 'At par', 'Over par', 'No par set'],
  'the filter offers every band, worst first',
);

// suggestedToPar: the top-up quantity, never negative.
assert.equal(suggestedToPar(20, 60), 40, '20 on the shelf against a par of 60 needs 40');
assert.equal(suggestedToPar(60, 60), 0, 'at par needs nothing');
assert.equal(suggestedToPar(75, 60), 0, 'over par never asks for stock');
assert.equal(suggestedToPar(0, 0), 0, 'an item with no par asks for nothing');
assert.equal(suggestedToPar(0.5, 1), 0.5, 'fractional units survive to 3 decimals');

// parBand: every boundary stated as a case, not re-derived.
const CASES = [
  // [available, par, reorder, expected]
  [5, 0, 0, 'No par set'],
  [5, -2, 0, 'No par set'],
  [0, 60, 20, 'Below reorder'],
  [20, 60, 20, 'Below reorder'], // sitting ON the trigger is already a reorder
  [21, 60, 20, 'Below par'],
  [59, 60, 20, 'Below par'],
  [60, 60, 20, 'At par'],
  [61, 60, 20, 'Over par'],
  [0, 10, 0, 'Below reorder'], // a zero trigger still fires at zero stock
];
for (const [available, par, reorder, expected] of CASES) {
  assert.equal(parBand(available, par, reorder), expected, `${available}/${par}/${reorder} → ${expected}`);
}

// The two readers must never disagree: anything the band calls a reorder needs
// stock, and anything that needs stock is in a "below" band.
for (const [available, par, reorder] of [
  [0, 60, 20],
  [20, 60, 20],
  [21, 60, 20],
  [60, 60, 20],
  [75, 60, 20],
  [3, 0, 0],
]) {
  const needs = suggestedToPar(available, par) > 0;
  const band = parBand(available, par, reorder);
  const bandSaysBelow = band === 'Below reorder' || band === 'Below par';
  assert.equal(needs, bandSaysBelow, `available ${available} / par ${par}: needs=${needs} but band=${band}`);
}

console.log('par-levels: all assertions passed');
