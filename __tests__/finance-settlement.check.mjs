// Runnable check for the petty-float and bank-settlement arithmetic.
//   node --experimental-strip-types __tests__/finance-settlement.check.mjs
// These numbers decide whether a settlement is short and what the petty box
// should hold. A moved boundary never throws — it just reports a variance that
// is not there, or hides one that is. Expectations are written as data, never as
// a second copy of the formulas.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  bankVolumeOf,
  bankVolumeOfAll,
  expectedCredit,
  mdrCost,
  pettyBalance,
  pettyTotals,
  settlementVariance,
} = await import('../lib/finance-settlement.ts');

/* ---- what the bank is actually owed: card + online, and never cash ---- */

assert.equal(bankVolumeOf({ cash: 400, card: 300, online: 300 }), 600, 'cash takings do not settle through the bank');
assert.equal(bankVolumeOf({ cash: 400 }), 0, 'a pure-cash order deposits nothing');
assert.equal(bankVolumeOf({ card: 250 }), 250, 'card alone counts');
assert.equal(bankVolumeOf({}), 0, 'an order with no tender figures deposits nothing');
assert.equal(bankVolumeOfAll([{ card: 100.006, online: 0 }, { cash: 50 }, { online: 49.99 }]), 150, 'volume sums and rounds once');

/* ---- the fee and the expected credit ---- */

assert.equal(mdrCost(100000, 2), 2000, '2% of a hundred thousand');
assert.equal(expectedCredit(100000, 2), 98000, 'the bank should credit volume less MDR');
assert.equal(expectedCredit(100000, 0), 100000, 'a zero fee leaves the volume untouched');
assert.equal(expectedCredit(1000.55, 2.5), 975.54, 'fractional volume rounds after the fee, not before');
assert.equal(expectedCredit(0, 3), 0, 'no volume, no credit');

/* ---- variance: declared against expected ---- */

assert.equal(settlementVariance(98000, 100000, 2), 0, 'a clean settlement has no variance');
assert.equal(settlementVariance(97500, 100000, 2), -500, 'a short credit reads negative');
assert.equal(settlementVariance(98250, 100000, 2), 250, 'an over-credit reads positive');
assert.equal(settlementVariance(500, 0, 2.5), 500, 'a credit with no volume is wholly unexplained');

// The identity the screens print: variance is credited minus (volume − fee).
for (const [credited, volume, pct] of [[97500, 100000, 2], [0, 12345.67, 1.75], [5000, 5000, 0], [-100, 800, 3]]) {
  assert.equal(
    settlementVariance(credited, volume, pct),
    +(+credited - (+volume - mdrCost(volume, pct))).toFixed(2),
    `variance holds for ${credited}/${volume}/${pct}`,
  );
}

/* ---- the petty float ---- */

const FLOAT = [
  { kind: 'Opening', amount: 5000 },
  { kind: 'Top-up', amount: 2000 },
  { kind: 'Payout', amount: 1200 },
  { kind: 'Payout', amount: 300 },
];
assert.deepEqual(pettyTotals(FLOAT), { in: 7000, out: 1500, balance: 5500 }, 'opening and top-up are money in, payout is money out');
assert.equal(pettyBalance(FLOAT), 5500, 'the balance line is in minus out');
assert.deepEqual(pettyTotals([]), { in: 0, out: 0, balance: 0 }, 'an untouched float reads zero, not undefined');
assert.equal(pettyBalance([{ kind: 'Opening', amount: 1000 }, { kind: 'Payout', amount: 1200 }]), -200, 'overdrawing the box goes negative rather than clamping');

console.log('finance-settlement: all assertions passed');
