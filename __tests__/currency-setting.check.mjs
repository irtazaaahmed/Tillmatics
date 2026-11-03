// Runnable check for the currency setting. Node only, no test framework:
//   node --experimental-strip-types __tests__/currency-setting.check.mjs
// One dropdown in Settings ▸ Taxes is meant to re-label every amount in the app,
// so the two things that must never break are: the PKR default reproduces
// exactly what the app printed before the setting existed, and grouping follows
// the currency — `₹ 1,00,000` is lakh, `$ 100,000` is not, and no European
// decimal comma is allowed to reach a receipt.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const KEY = 'pos:business-settings';

function makeWindow(seed = {}) {
  const data = { ...seed };
  return {
    localStorage: {
      getItem: (k) => (k in data ? data[k] : null),
      setItem: (k, v) => { data[k] = String(v); },
      removeItem: (k) => { delete data[k]; },
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

globalThis.window = makeWindow();
globalThis.localStorage = globalThis.window.localStorage;

const { CURRENCIES, getCurrency, formatMoney, getBusinessSettings, updateBusinessSettings } =
  await import('../lib/pos-store.ts?currency-check=1');

/* -------------------------------- The list --------------------------------- */
const codes = CURRENCIES.map((c) => c.code);
assert.equal(new Set(codes).size, codes.length, 'no two currencies share a code');
assert.ok(CURRENCIES.every((c) => c.symbol && c.locale && c.label), 'every option carries a symbol, a locale and a label');
assert.equal(CURRENCIES[0].code, 'PKR', 'PKR is first — it is both the default and the fallback');

/* ------------------------- Default reproduces the old app ------------------- */
// Compared against the OLD expression rather than a literal string: digit
// grouping is engine data, and the promise is only that PKR is unchanged.
const legacyMoney = (n) => `Rs ${Math.round(n).toLocaleString('en-PK')}`;
const legacyExact = (n) => `Rs ${n.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
assert.equal(getBusinessSettings().currency, 'PKR', 'a fresh install defaults to PKR');
assert.equal(formatMoney(100000), legacyMoney(100000), 'the default prints exactly what money() printed before the setting existed');
assert.equal(formatMoney(1234.5, true), legacyExact(1234.5), 'the exact form keeps its two decimals and its old prefix');

/* ---------------------------- Switching the symbol -------------------------- */
updateBusinessSettings({ currency: 'USD' });
assert.equal(getCurrency().symbol, '$', 'the setting drives the symbol');
assert.equal(formatMoney(100000), '$ 100,000', 'US grouping, dot decimal, ASCII digits');
assert.equal(formatMoney(999.4), '$ 999', 'the rounded form still rounds');
updateBusinessSettings({ currency: 'INR' });
assert.equal(formatMoney(100000), '₹ 1,00,000', 'lakh grouping follows the currency that expects it');
updateBusinessSettings({ currency: 'EUR' });
assert.equal(formatMoney(1234.5, true), '€ 1,234.50', 'a European symbol cannot drag in a decimal comma');
updateBusinessSettings({ currency: 'PKR' });
assert.equal(formatMoney(100000), legacyMoney(100000), 'switching back restores the original rendering');

/* ------------------------------- Bad stored code ---------------------------- */
window.localStorage.setItem(KEY, JSON.stringify({ ...getBusinessSettings(), currency: 'XYZ' }));
assert.equal(getCurrency().code, 'PKR', 'an unknown stored code falls back to PKR rather than printing "undefined"');

console.log('currency-setting: 13 checks passed');
