import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const KEY = 'rms:campaigns';

/* ---- window stub BEFORE importing the store (house check pattern) ---- */
const store = new Map();
globalThis.window = {
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
  addEventListener: () => {},
};
/* crm-store reads the bare global; alias it to the same Map-backed stub. */
globalThis.localStorage = globalThis.window.localStorage;

const cs = await import('../lib/campaigns-store.ts');
const { getActivity } = await import('../lib/audit-store.ts');

/* ---- 1. nothing is seeded ---- */
assert.equal(cs.getCampaigns().campaigns.length, 0, 'campaign register must start empty');
assert.equal(store.get(KEY), undefined, 'no campaign write may exist before the first user action');

/* ---- helpers ---- */
const day = (offsetDays = 0) => cs.localDayKey(new Date(Date.now() + offsetDays * 86400000));
const mkOrder = (over = {}) => ({
  id: `o-${Math.random().toString(36).slice(2)}`,
  status: 'PAID',
  orderType: 'dine-in',
  subtotal: 1000,
  total: 1080,
  timestamp: new Date().toLocaleString(),
  createdAt: Date.now(),
  items: [],
  ...over,
});

const { getSegments } = await import('../lib/crm-store.ts');
const { getDeals, addDeal } = await import('../lib/pos-deals.ts');
const realSegmentId = getSegments()[0]?.id;
// The catalog ships empty, so the fixture authors its own combo instead of
// borrowing one from seed data.
assert.equal(getDeals().length, 0, 'combos must not ship seeded');
const realDeal = addDeal({ name: 'Fixture Combo', price: 1200, description: 'authored by this check', items: [] });
assert.ok(realSegmentId !== undefined && realDeal, 'fixture needs a crm segment + the authored deal');

/* ---- 2. every refusal returns a reason and writes nothing ---- */
const bad = [
  [{ name: '  ', brief: '', segmentId: realSegmentId, dealId: null, startISO: day(1), endISO: day(3) }, /name/i],
  [{ name: 'X', brief: '', segmentId: realSegmentId, dealId: null, startISO: 'tomorrow', endISO: day(3) }, /YYYY-MM-DD/],
  [{ name: 'X', brief: '', segmentId: realSegmentId, dealId: null, startISO: day(5), endISO: day(1) }, /end before/i],
  [{ name: 'X', brief: '', segmentId: 999999, dealId: null, startISO: day(1), endISO: day(3) }, /segment/i],
  [{ name: 'X', brief: '', segmentId: realSegmentId, dealId: 999999, startISO: day(1), endISO: day(3) }, /deal/i],
];
for (const [fields, re] of bad) {
  const out = cs.createCampaign(fields);
  assert.notEqual(out.ok, true, `refusal expected for ${JSON.stringify(fields)}`);
  assert.match(out.error, re);
}
assert.equal(store.get(KEY), undefined, 'refusals must write nothing');
assert.equal(cs.getCampaigns().campaigns.length, 0);

/* ---- 3. create persists through the versioned envelope ---- */
const created = cs.createCampaign({
  name: 'Weekend bundle', brief: 'push the bundle', segmentId: realSegmentId,
  dealId: realDeal.id, startISO: day(1), endISO: day(7),
});
assert.equal(created.ok, true, created.error);
const envelope = JSON.parse(store.get(KEY));
assert.equal(envelope.v, 1, 'envelope must carry v:1');
assert.equal(envelope.data.campaigns.length, 1);
const scheduled = created.campaign;
assert.equal(cs.campaignStateOf(scheduled), 'scheduled');

/* audit trail: the create logged */
assert.ok(getActivity().some((a) => a.module === 'crm' && /campaign/i.test(a.action)));

/* scheduled plans stay editable until day one */
const upd = cs.updateCampaign(scheduled.id, { name: 'Weekend bundle v2' });
assert.equal(upd.ok, true, upd.error);

/* ---- 4. a live campaign locks its history ---- */
const liveOut = cs.createCampaign({
  name: 'Live now', brief: '', segmentId: realSegmentId, dealId: null, startISO: day(0), endISO: day(4),
});
assert.equal(liveOut.ok, true);
const liveId = liveOut.campaign.id;
const latest = (id) => cs.getCampaigns().campaigns.find((c) => c.id === id);
let live = latest(liveId);
assert.equal(cs.campaignStateOf(live), 'live');
const lockEdit = cs.updateCampaign(live.id, { name: 'renamed mid-flight' });
assert.notEqual(lockEdit.ok, true);
assert.match(lockEdit.error, /started/i);
assert.equal(latest(live.id).name, 'Live now', 'refused edit must not touch state');
const cancelLive = cs.cancelCampaign(live.id);
assert.notEqual(cancelLive.ok, true);
assert.match(cancelLive.error, /ended instead/i);

/* ---- 5. end is valid from live; outcome counts real till lines, windowed ---- */
const ended = cs.endCampaign(live.id);
assert.equal(ended.ok, true, ended.error);
live = latest(live.id);
assert.equal(cs.campaignStateOf(live), 'ended');
assert.equal(live.endedEarlyAt, day(0));

const dealName = `  ${realDeal.name.toUpperCase()}  `; // prove trim+case-insensitive match
const inWindow = mkOrder({ items: [{ id: 'x1', name: dealName, category: 'deals', price: 100, quantity: 2, total: 200 }] });
const voided = mkOrder({ status: 'CANCELLED', items: [{ id: 'x2', name: realDeal.name, category: 'deals', price: 100, quantity: 1, total: 100 }] });
const other = mkOrder({ items: [{ id: 'x3', name: 'Something else', category: 'deals', price: 50, quantity: 1, total: 50 }] });
const heldMirror = mkOrder({ onHold: true, items: [{ id: 'x4', name: realDeal.name, category: 'deals', price: 100, quantity: 1, total: 100 }] });
const outcome = cs.campaignOutcome(live, realDeal.name, [inWindow, voided, other, heldMirror]);
assert.deepEqual(
  { orders: outcome.orders, qty: outcome.qty, revenue: outcome.revenue, excluded: outcome.excluded },
  { orders: 1, qty: 2, revenue: 200, excluded: 2 },
  'outcome must foot to its own in-window reportable deal lines',
);
assert.ok(cs.isDealLine({ id: 'a', name: dealName, category: 'deals', price: 0, quantity: 1, total: 0 }, realDeal.name));
assert.ok(!cs.isDealLine({ id: 'a', name: realDeal.name, category: 'burgers', price: 0, quantity: 1, total: 0 }, realDeal.name));

/* ---- 6. cancel is scheduled-only; a cancelled campaign counts nothing ---- */
const cancel = cs.cancelCampaign(scheduled.id);
assert.equal(cancel.ok, true, cancel.error);
assert.equal(cs.campaignStateOf(latest(scheduled.id)), 'cancelled');
assert.notEqual(cs.endCampaign(scheduled.id).ok, true, 'a cancelled plan is not "ended"');
const zero = cs.campaignOutcome(latest(scheduled.id), realDeal.name, [inWindow]);
assert.equal(zero.revenue, 0, 'a campaign that never ran sold nothing');

/* ---- 7. closed history is frozen ---- */
const frozen = cs.updateCampaign(live.id, { name: 'rewrite history' });
assert.notEqual(frozen.ok, true);
assert.match(frozen.error, /closed/i);

console.log('campaigns-store: all assertions passed');
