// Runnable check for the audit trail's write rules.
//   node --experimental-strip-types __tests__/audit-trail.check.mjs
// The bug being pinned: Settings writes fire on every keystroke, and the trail is
// capped at 200 entries. Without coalescing, typing one restaurant name could push a
// month of real events out of the log. The second half matters just as much — a
// stored severity must beat the old action-name map, which used to guess "Info".
import assert from 'node:assert/strict';
import { register } from 'node:module';

// audit-store.ts imports '@/lib/staff-storage', which Node cannot resolve alone.
register('./ts-alias-loader.mjs', import.meta.url);

const { logActivity, getActivity, setAuditActor } = await import('../lib/audit-store.ts');

setAuditActor('s1');

// 1 — newest first.
logActivity('Added staff', 'Ali Khan · Cashier', { module: 'staff', severity: 'success' });
logActivity('Order cancelled', 'BP-00042 · no reason given', { module: 'pos', severity: 'critical' });
let trail = getActivity();
assert.equal(trail[0].action, 'Order cancelled', 'newest entry sits at the head');
assert.equal(trail[0].module, 'pos', 'the writer names its own module');
assert.equal(trail[0].severity, 'critical', 'and its own severity');
assert.equal(trail[1].action, 'Added staff');

// 2 — the same write repeated inside the window refreshes one entry, not twenty.
for (let i = 0; i < 15; i += 1) {
  logActivity('Business settings changed', 'restaurantName', { module: 'settings', severity: 'warning' });
}
const settingsRows = getActivity().filter((e) => e.action === 'Business settings changed');
assert.equal(settingsRows.length, 1, '15 keystrokes must stay one entry');

// 3 — a different detail is a different write, so it still gets its own row.
logActivity('Business settings changed', 'taxRate', { module: 'settings', severity: 'warning' });
assert.equal(
  getActivity().filter((e) => e.action === 'Business settings changed').length,
  2,
  'changing a second field is a second event',
);

// 4 — a different actor never folds into someone else's entry.
setAuditActor('s2');
logActivity('Business settings changed', 'taxRate', { module: 'settings', severity: 'warning' });
assert.equal(
  getActivity().filter((e) => e.action === 'Business settings changed').length,
  3,
  'two people doing the same thing is two events',
);

// 5 — the 200 ceiling holds and keeps the newest.
for (let i = 0; i < 260; i += 1) {
  logActivity(`Bulk action ${i}`, `detail ${i}`, { module: 'inventory', severity: 'info' });
}
trail = getActivity();
assert.equal(trail.length, 200, 'capped at 200');
assert.equal(trail[0].action, 'Bulk action 259', 'the newest survived the trim');
assert.ok(!trail.some((e) => e.action === 'Added staff'), 'the oldest were dropped, not the newest');

console.log('audit-trail: 5 checks passed');
