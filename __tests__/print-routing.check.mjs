// Runnable check for kitchen printer routing. Node only, no framework:
//   node --experimental-strip-types __tests__/print-routing.check.mjs
// The till used to print one stack of category tokens as a single job. It now splits
// them across the printers the owner attached. Five promises, all of them about NOT
// losing a ticket on the way: an unconfigured till still prints the whole order, a
// printer that owns nothing prints nothing rather than firing an empty job, an
// unclaimed category falls to the catch-all printer, a category claimed twice is
// printed twice on purpose, and the order the till built the categories in survives.
import assert from 'node:assert/strict';
import { routeTokensToPrinters, DEFAULT_PRINTERS } from '../lib/print-routing.ts';

console.log('Running print-routing self-check...');

const cats = ['Burgers', 'Drinks', 'Pizza', 'Sides'];
const station = (id, categories) => ({ id, name: id, widthMm: 80, categories });

const untouched = routeTokensToPrinters(cats, undefined);
assert.equal(untouched.length, 1, 'no printers configured is still one job');
assert.deepEqual(untouched[0].categories, cats, 'and that job carries the whole order');
assert.equal(untouched[0].printer.id, DEFAULT_PRINTERS[0].id, 'on the default printer');

assert.deepEqual(
  routeTokensToPrinters(cats, []).map((b) => b.categories),
  [cats],
  'an empty printer list falls back the same way rather than printing nothing',
);

const split = routeTokensToPrinters(cats, [
  station('kitchen', ['Burgers', 'Pizza']),
  station('bar', []),
]);
assert.deepEqual(
  split.map((b) => [b.printer.id, b.categories]),
  [['kitchen', ['Burgers', 'Pizza']], ['bar', ['Drinks', 'Sides']]],
  'the catch-all printer takes exactly what nobody claimed, in the till\'s order',
);

const doubled = routeTokensToPrinters(cats, [
  station('kitchen', ['Burgers']),
  station('pass', ['Burgers', 'Drinks']),
]);
assert.deepEqual(
  doubled.map((b) => [b.printer.id, b.categories]),
  [['kitchen', ['Burgers']], ['pass', ['Burgers', 'Drinks']]],
  'a category on two printers prints on both — that is how a pass and a kitchen share a line',
);

assert.deepEqual(
  routeTokensToPrinters(cats, [station('kitchen', ['Burgers']), station('grill', [])]).map((b) => b.printer.id),
  ['kitchen', 'grill'],
  'both printers work when the remainder is non-empty',
);

const noEmpty = routeTokensToPrinters(['Drinks'], [
  station('kitchen', ['Burgers', 'Pizza']),
  station('bar', ['Drinks']),
]);
assert.deepEqual(
  noEmpty.map((b) => b.printer.id),
  ['bar'],
  'a printer with nothing in THIS order is left out — no blank ticket',
);

const allClaimed = routeTokensToPrinters(cats, [
  station('kitchen', ['Burgers', 'Pizza']),
  station('bar', ['Drinks', 'Sides']),
  station('spare', []),
]);
assert.deepEqual(
  allClaimed.map((b) => b.printer.id),
  ['kitchen', 'bar'],
  'a catch-all with nothing left unclaimed prints nothing at all',
);

assert.deepEqual(
  routeTokensToPrinters(cats, [station('kitchen', ['Pizza', 'Burgers'])]).map((b) => b.categories)[0],
  ['Burgers', 'Pizza'],
  'a printer reports categories in the order the till built them, not its own tick order',
);

console.log('print-routing: 10 checks passed — no ticket lost, no empty job, catch-all honoured');
