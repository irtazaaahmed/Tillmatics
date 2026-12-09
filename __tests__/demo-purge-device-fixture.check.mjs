/* Guards the one-time demo purge against the rows a real device actually stored
 * (shapes lifted from a CDP dump on 2026-12-08): every seed artifact dies, every
 * owner-entered record survives, and no store republishes a stale copy of what
 * the purge removed. Run: node __tests__/demo-purge-device-fixture.check.mjs    */
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const store = new Map();
const listeners = [];
globalThis.window = {
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
  addEventListener: (_ev, fn) => listeners.push(fn),
  dispatchEvent: (e) => { for (const fn of listeners) fn(e); return true; },
  location: { href: 'http://localhost:3000/' },
};
globalThis.localStorage = globalThis.window.localStorage;
globalThis.StorageEvent = class StorageEvent {
  constructor(type, init = {}) { Object.assign(this, { type }, init); }
};

const put = (k, v) => store.set(k, JSON.stringify(v));

/* ---- the device's rows, verbatim in shape ---- */
put('pos:tables', [
  { id: 'TBL-1795958644696-swcm', name: 'Table 11', seats: 6, area: 'Main Hall', isActive: true, sortOrder: 11 },
  ...Array.from({ length: 8 }, (_, i) => ({ id: `t${i + 1}`, name: `Table ${i + 1}`, seats: 2, area: 'Main Hall', isActive: true, sortOrder: i + 1 })),
]);
put('pos:discounts', [
  { id: 'DISC-coupon-WELCOME15', name: 'Coupon WELCOME15', type: 'percentage', value: 15, scope: 'all', minOrderAmount: 1500 },
  { id: 'DISC-coupon-WEEKEND500', name: 'Coupon WEEKEND500', type: 'fixed', value: 500, scope: 'all', minOrderAmount: 3000 },
]);
put('rms:coupons', { v: 1, data: { coupons: [] } });
put('pos:gift-cards', [
  { code: 'GC-7984-5623', amount: 10000, customerId: 9, customerName: 'Bilal Ahmed', customerPhone: '031122232', status: 'Active', createdAt: '2026-12-02T22:16:21.361Z', createdBy: 'Admin', txnId: 6, note: 'Corporate Gift Card' },
  { code: 'GC-5460-7424', amount: 3000, customerId: 8, customerName: 'Sana Sheikh', customerPhone: '031121131', status: 'Active', createdAt: '2026-12-02T22:16:21.361Z', createdBy: 'Admin', txnId: 5, note: 'Birthday Gift Voucher' },
  { code: 'GC-2709-6882', amount: 5000, customerId: 7, customerName: 'Ali Raza', customerPhone: '031120030', status: 'Active', createdAt: '2026-12-02T22:16:21.361Z', createdBy: 'Admin', txnId: 4, note: 'VIP Loyalty Reward' },
  { code: 'GC-8255-6312', amount: 10000, customerId: 9, customerName: 'Bilal Ahmed', customerPhone: '031122232', status: 'Active', createdAt: '2026-12-02T22:16:21.361Z', createdBy: 'Admin', txnId: 6, note: 'Corporate Gift Card' },
  { code: 'GC-4083-5590', amount: 3000, customerId: 8, customerName: 'Sana Sheikh', customerPhone: '031121131', status: 'Active', createdAt: '2026-12-02T22:16:21.361Z', createdBy: 'Admin', txnId: 5, note: 'Birthday Gift Voucher' },
  { code: 'GC-9236-4874', amount: 5000, customerId: 7, customerName: 'Ali Raza', customerPhone: '031120030', status: 'Active', createdAt: '2026-12-02T22:16:21.361Z', createdBy: 'Admin', txnId: 4, note: 'VIP Loyalty Reward' },
  { code: 'GC-1111-2222', amount: 2500, customerId: 42, customerName: 'Real Guest', customerPhone: '03451234567', status: 'Active', createdAt: '2026-12-05T10:00:00.000Z', createdBy: 'Admin', txnId: 9, note: 'Paid by card' },
]);
put('bistro_crm_state_v1', {
  customers: [
    { id: 9, name: 'Bilal Ahmed', phone: '031122232', email: '', segment: 'New', createdAt: '2026-12-02', notes: 'Created via POS' },
    { id: 8, name: 'Sana Sheikh', phone: '031121131', email: '', segment: 'New', createdAt: '2026-12-02', notes: 'Created via POS' },
    { id: 7, name: 'Ali Raza', phone: '031120030', email: '', segment: 'New', createdAt: '2026-12-02', notes: 'Created via POS' },
    { id: 42, name: 'Real Guest', phone: '03451234567', email: '', segment: 'New', createdAt: '2026-12-05', notes: 'Walk-in' },
  ],
  segments: [
    { id: 1, name: 'Lost', type: 'Lost', autoAssign: true },
    { id: 2, name: 'At Risk', type: 'At Risk', autoAssign: true },
    { id: 3, name: 'VIP', type: 'VIP', autoAssign: true },
    { id: 4, name: 'New', type: 'New', autoAssign: true },
  ],
  creditTransactions: [
    { id: 6, customerId: 9, amount: 10000, description: 'Gift card issued to Bilal Ahmed' },
    { id: 5, customerId: 8, amount: 3000, description: 'Gift card issued to Sana Sheikh' },
    { id: 4, customerId: 7, amount: 5000, description: 'Gift card issued to Ali Raza' },
  ],
  feedback: [], complaints: [],
});
put('pos:orders', [
  { id: 'o-demo', orderNumber: 901388, status: 'UNPAID', orderType: 'dine-in', subtotal: 848, total: 848, timestamp: '12/2/2026, 10:31:36 PM', createdAt: 1796466696342,
    items: [
      { id: '6||', name: 'Malai Boti', category: 'special pizza', productName: 'Malai Boti', price: 449, quantity: 1, total: 449 },
      { id: '1||', name: 'Chicken Tikka', category: 'regular pizza', productName: 'Chicken Tikka', price: 399, quantity: 1, total: 399 },
    ] },
  { id: 'o-real', orderNumber: 901390, status: 'PAID', orderType: 'dine-in', subtotal: 1200, total: 1200, timestamp: '12/6/2026, 8:00:00 PM', createdAt: 1796700000000,
    items: [
      { id: 'x1', name: 'Chicken Tikka', category: 'regular pizza', price: 399, quantity: 1, total: 399 },
      { id: 'x2', name: 'House Special Burger', category: 'burgers', price: 801, quantity: 1, total: 801 },
    ] },
]);
put('pos:notifications', [
  { id: 'sale-due-901388', type: 'unpaid', title: 'Dine-in Order • Unpaid', message: 'BP-901388 • 2 items • Rs 0 outstanding', timestamp: 1796466696342, read: false, invoiceLabel: 'BP-901388', meta: { orderNumber: 901388 } },
  { id: 'sale-due-901390', type: 'unpaid', title: 'Dine-in Order • Unpaid', message: 'BP-901390 • 2 items • Rs 0 outstanding', timestamp: 1796700000000, read: false, invoiceLabel: 'BP-901390', meta: { orderNumber: 901390 } },
  { id: 'stale-900003', type: 'partial', title: 'Delivery Order • Partial', message: 'BP-900003 • 3 items', timestamp: 1761833307946, read: false, invoiceLabel: 'BP-900003', meta: { orderNumber: 900003 } },
  { id: 'blocked-a', type: 'blocked', title: 'Recipe Missing', message: 'Cannot proceed — add a recipe first: Cheese Lover (Small)', timestamp: 1796593951518, read: false },
  { id: 'reorder-a', type: 'reorder-low', title: 'Low stock: Onions', message: 'Onions is below reorder level', timestamp: 1796593951519, read: false },
  { id: 'real-note', type: 'note', title: 'Owner note', message: 'Supplier called about the delivery', timestamp: 1796593951520, read: false },
]);
put('pos:kds-item-done', { '901388-1796466696342-0': true, '901388-1796466696342-1': true, '901390-1796700000000-0': true });
put('rms:staff', [
  { id: 's-admin', firstName: 'Admin', lastName: 'User', role: 'owner', email: 'admin@brothersfood.pk', phone: '+92 300 0000003', monthlySalary: 250000, hourlyRate: 1300, hireDate: '2026-01-01' },
  { id: 's-manager', firstName: 'Manager', lastName: 'User', role: 'manager', email: 'manager@brothersfood.pk', phone: '+92 300 0000002', monthlySalary: 120000, hourlyRate: 580, hireDate: '2026-01-01' },
  { id: 's-cashier', firstName: 'Cashier', lastName: 'User', role: 'staff', email: 'cashier@brothersfood.pk', phone: '+92 300 0000001', monthlySalary: 60000, hourlyRate: 350, hireDate: '2026-01-01' },
  { id: 's-1796595577434', firstName: 'Naveed', lastName: 'Khan', role: 'chef', email: 'naveed@example.pk', phone: '+92 300 1234567', monthlySalary: 45004, hourlyRate: 250, hireDate: '2026-12-06' },
]);
put('pos:counters', [{ id: 'C-1', name: 'Main Till', status: 'Online', isActive: true, assignedCashier: 'Ali', lastActiveAt: 1796722774082, locationNote: 'Ground floor', defaultOrderType: 'dine-in' }]);
put('pos:categories', []);
put('pos:catalog-products', []);
put('pos:register-shifts', []);
put('rms:staff-shifts', [{ id: 'x', staffId: 's-chef' }]);

/* ---- run (pos-store hydrated first, as in a running app) ---- */
const ps0 = await import('../lib/pos-store.ts');
assert.deepEqual(ps0.getOrders().map((o) => o.orderNumber), [901388, 901390], 'fixture starts with both tickets');
const dd = await import('../lib/demo-data.ts');
dd.purgeAllDemoData();

const un = (k) => { const p = JSON.parse(store.get(k)); return p && p.v >= 1 && 'data' in p ? p.data : p; };
const ids = (k, f) => un(k).map((r) => (f ? r[f] : r.id));

assert.deepEqual(ids('pos:tables'), ['TBL-1795958644696-swcm'], 'seeded floor plan must go, owner table stays');
assert.deepEqual(un('pos:discounts'), [], 'orphan coupon mirrors must go');
assert.deepEqual(ids('pos:gift-cards', 'code'), ['GC-1111-2222'], 'seeded cards must go, issued card stays');
assert.deepEqual(un('bistro_crm_state_v1').customers.map((c) => c.name), ['Real Guest'], 'seed guests must go');
assert.deepEqual(un('bistro_crm_state_v1').creditTransactions, [], 'credit lines for seed guests must go');
assert.deepEqual(un('bistro_crm_state_v1').segments.map((s) => s.name), ['Lost', 'At Risk', 'VIP', 'New'], 'segments are structural');
assert.deepEqual(ids('pos:orders', 'orderNumber'), [901390], 'the demo ticket must go, the mixed ticket stays');
assert.deepEqual(ids('pos:notifications', 'id'), ['sale-due-901390', 'real-note'], 'alerts for dead tickets, the demo menu and purged stock must go');
assert.deepEqual(Object.keys(un('pos:kds-item-done')), ['901390-1796700000000-0'], 'kitchen flags for a purged ticket must go');
assert.deepEqual(un('rms:staff').map((s) => [s.id, s.monthlySalary, s.email, s.phone, s.hireDate]), [
  ['s-admin', 0, '', '', ''],
  ['s-manager', 0, '', '', ''],
  ['s-cashier', 0, '', '', ''],
  ['s-1796595577434', 45004, 'naveed@example.pk', '+92 300 1234567', '2026-12-06'],
], 'fake payroll on the logins goes back to blank, an owner-typed salary stays');
assert.equal(un('pos:counters')[0].lastActiveAt, 0, 'the invented heartbeat goes');
assert.equal(un('pos:counters')[0].assignedCashier, null, 'a cashier nobody signed in');
assert.equal(store.has('rms:staff-shifts'), false, 'schedule records for the demo team go');
assert.equal(store.get('pos:demo-purged-v4'), '1', 'the v4 flag is stamped');

/* ---- the live stores must agree with disk: a store that still believes its
 *  pre-purge copy would republish the seeded rows on its next write ---- */
const ps = await import('../lib/pos-store.ts');
ps.getOrders(); // triggers the same hydration a screen's useSyncExternalStore does
const roundTrip = (label, key, mutate) => {
  const onDisk = store.get(key);
  mutate();
  assert.equal(store.get(key), onDisk, `${label} republished a stale copy of ${key}`);
};
roundTrip('pos-store', 'pos:tables', () => ps.setTables((prev) => prev));
roundTrip('pos-store', 'pos:discounts', () => ps.setDiscounts((prev) => prev));
roundTrip('pos-store', 'pos:notifications', () => ps.setNotifications((prev) => prev));
assert.deepEqual(ps.getOrders().map((o) => o.orderNumber), [901390], 'pos-store must not republish the demo ticket');

/* ---- a second boot is a no-op ---- */
const before = new Map(store);
dd.purgeAllDemoData();
for (const [k, v] of before) assert.equal(store.get(k), v, `rerun changed ${k}`);

console.log('device-fixture purge: all assertions passed');
