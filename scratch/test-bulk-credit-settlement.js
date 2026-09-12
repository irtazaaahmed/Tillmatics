// Runnable check for the bulk-credit settlement fix (services/orderActions.ts).
// Run: npx tsx scratch/test-bulk-credit-settlement.ts  (falls back to ts-node)
// Scenario: customer owes Rs 9,780 across 4 credited orders, pays Rs 9,000 in
// bulk from the Order History Pay Now / cashier history drawer.
// Expected: orders settle FIFO; only fully covered orders become PAID; the last
// order stays PARTIAL with its remaining credit — no order is "auto paid".

/**
 * Runnable check for the bulk-credit settlement fix (services/orderActions.ts).
 * Run: node scratch/test-bulk-credit-settlement.js
 *
 * Scenario: customer owes Rs 9,780 across 4 credited orders, pays Rs 9,000 in
 * bulk from the Order History Pay Now / cashier history drawer. Expected: FIFO
 * settlement, only fully covered orders become PAID, no order is "auto paid".
 */
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');
const Module = require('module');

const root = path.join(__dirname, '..');
const buildDir = path.join(__dirname, '.build');

// Compile the real service (+ its crm-store dep) with the project's TypeScript.
// --noResolve: the '@/...' alias can't be set from the CLI, so tsc reports
// TS2307 for the aliased imports and exits non-zero — the JS output is still
// emitted (noEmitOnError false) and the alias is resolved at runtime below.
try {
  execSync(
    `npx tsc services/orderActions.ts lib/crm-store.ts --outDir "${buildDir}" --rootDir . --module commonjs --target es2020 --esModuleInterop --skipLibCheck --moduleResolution node --noResolve --noEmitOnError false`,
    { cwd: root, stdio: 'pipe' },
  );
} catch {
  // Expected: TS2307 on the aliased imports. Emitted JS is what we need.
}

// Runtime hook: resolve '@/x' imports emitted by tsc to the compiled tree.
const origResolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...args) {
  if (request.startsWith('@/')) {
    return origResolve.call(this, path.join(buildDir, request.slice(2)), ...args);
  }
  return origResolve.call(this, request, ...args);
};

const { allocateCreditPayment } = require(path.join(buildDir, 'services', 'orderActions.js'));

const withPhone = [1, 2, 3, 4].map((n) => ({
  orderNumber: n,
  credit: 2445,
  status: 'PARTIAL',
  createdAt: n * 1000,
  cash: 0,
  card: 0,
  online: 0,
  customerPhone: '03001234567',
}));
const phoneOf = (o) => o.customerPhone || o.dineInPhone || o.deliveryPhone || o.takeawayPhone;

const assert = (name, cond) => {
  if (!cond) {
    console.error(`✗ ${name}`);
    process.exitCode = 1;
  } else {
    console.log(`✓ ${name}`);
  }
};

// Pay 9000 in bulk, opening order #2 (its own pending is 2445).
const next = allocateCreditPayment(withPhone, (o) => o.orderNumber === 2, phoneOf, 9000, { cash: 9000 });
const byNo = (n) => next.find((o) => o.orderNumber === n);
assert('#1 fully paid', byNo(1).status === 'PAID' && byNo(1).credit === 0);
assert('#2 (opened) fully paid', byNo(2).status === 'PAID' && byNo(2).credit === 0);
assert('#2 received the cash tender', byNo(2).cash === 9000);
assert('#3 fully paid', byNo(3).status === 'PAID' && byNo(3).credit === 0);
assert('#4 NOT auto paid — stays PARTIAL with 780 left', byNo(4).status === 'PARTIAL' && byNo(4).credit === 780);
assert('total allocated == 9000', [1, 2, 3, 4].reduce((s, n) => s + (2445 - byNo(n).credit), 0) === 9000);

// A full 9780 payment clears every order.
const next2 = allocateCreditPayment(withPhone, (o) => o.orderNumber === 2, phoneOf, 9780, { cash: 9780 });
assert('9780 pays everything off', next2.every((o) => o.status === 'PAID' && o.credit === 0));

// A small payment only touches the opened order (no spillover to older orders).
const next3 = allocateCreditPayment(withPhone, (o) => o.orderNumber === 2, phoneOf, 1000, { cash: 1000 });
assert(
  '1000 only covers part of #2',
  next3.find((o) => o.orderNumber === 2).credit === 1445 && next3.find((o) => o.orderNumber === 1).credit === 2445,
);

// CRM bulk path (Add Credit → Payment Received): no tender, target = oldest
// outstanding order. User example: bill 3990, paid 3000 → stays PARTIAL with
// 990 still owed — no false PAID, no frozen order.
const crmOrders = [
  { orderNumber: 10, credit: 3990, status: 'PARTIAL', createdAt: 500, cash: 0, card: 0, online: 0, customerPhone: '03128731922' },
];
const crmNext = allocateCreditPayment(crmOrders, (o) => o.orderNumber === 10, phoneOf, 3000);
assert(
  'CRM bulk 3000 of 3990 → PARTIAL with 990 left',
  crmNext[0].credit === 990 && crmNext[0].status === 'PARTIAL',
);
const crmNext2 = allocateCreditPayment(crmOrders, (o) => o.orderNumber === 10, phoneOf, 3990);
assert('CRM bulk 3990 of 3990 → PAID', crmNext2[0].credit === 0 && crmNext2[0].status === 'PAID');

// Cleanup the throwaway build so it never lingers.
fs.rmSync(buildDir, { recursive: true, force: true });

if (process.exitCode !== 1) console.log('\nAll bulk-credit settlement checks passed.');
