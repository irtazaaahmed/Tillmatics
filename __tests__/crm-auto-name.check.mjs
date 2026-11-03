// Runnable check for the CRM auto-name fold. Node only, no test framework:
//   node --experimental-strip-types __tests__/crm-auto-name.check.mjs
// The POS-order sync wrote `Customer ...8950` while every other auto-name site
// wrote `Customer (...8950)`, so one segment list could show both formats side by
// side. These asserts fail if the generator drifts back, or if the load-time fold
// stops healing rows a device already stored.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const KEY = 'bistro_crm_state_v1';

/** localStorage + listener shim — loadState() bails to defaults with no window. */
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

const win = makeWindow({
  [KEY]: JSON.stringify({
    customers: [
      { id: 1, name: 'Customer ...8950', phone: '03001238950', avatar: 'C.', totalOrders: 1, totalSpent: 1995 },
      { id: 2, name: 'Customer (...1922)', phone: '03001231922', avatar: 'C(', totalOrders: 6, totalSpent: 2352 },
      { id: 3, name: 'Imran Shafiq', phone: '03001234444', avatar: 'IS', totalOrders: 2, totalSpent: 800 },
    ],
    segments: [],
    creditTransactions: [],
  }),
});
globalThis.window = win;
globalThis.localStorage = win.localStorage;

// A fresh module instance is the only honest way to test what the next page load sees.
const { getCustomers, recordCustomerOrder } = await import('../lib/crm-store.ts?auto-name-check=1');

const byId = (id) => getCustomers().find((c) => c.id === id);

assert.equal(byId(1)?.name, 'Customer (...8950)', 'paren-less row folds on load');
assert.equal(byId(1)?.avatar, 'C(', 'avatar follows the folded name — it is derived from it');
assert.equal(byId(2)?.name, 'Customer (...1922)', 'the correct form is left alone');
assert.equal(byId(3)?.name, 'Imran Shafiq', 'a real name is never touched');

// The generator, not just the repair: a till sale for an unknown phone must land
// in the CRM in the one canonical shape.
const created = recordCustomerOrder({
  phone: '03009996123',
  total: 500,
  items: [{ name: 'Chai', quantity: 1 }],
  orderType: 'till',
});
assert.equal(created?.name, 'Customer (...6123)', 'recordCustomerOrder writes the canonical name');
assert.equal(
  getCustomers().some((c) => /^Customer \.\.\.\d+$/.test(c.name)),
  false,
  'no paren-less name survives a load plus a live sale',
);

console.log('crm-auto-name: 6 checks passed');
