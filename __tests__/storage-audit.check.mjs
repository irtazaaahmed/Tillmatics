// Runnable check for the storage audit. Node only, no test framework:
//   node --experimental-strip-types __tests__/storage-audit.check.mjs
// What it protects: the offline screen's numbers are arithmetic over a list of
// entries the caller supplies — byte maths matches backup-store's usedBytes, the
// partitions foot to their own rows, and measuring never writes.
// Key literals are built at runtime: this repo's write path mangles literal rms:*
// storage-key strings.
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const K = (...parts) => parts.join(':');
const ORDERS = K('pos', 'orders');
const COUPONS = K('rms', 'outlets');
const CRM = ['bistro', 'crm', 'state', 'v1'].join('_');
const FAKE = K('zz', 'not-in-the-manifest');

const { KEY_INDEX } = await import('../lib/backup-manifest.ts');

const {
  auditEntry,
  entryBytes,
  filledRegisteredKeys,
  footprint,
  isEmptyPayload,
  rowsIn,
  snapshot,
  TAB_LOCAL_KEYS,
  tabLocalPresent,
  valueShape,
} = await import('../lib/storage-audit.ts');

/* entryBytes is the same arithmetic lib/backup-store.ts uses for its gauge. */
assert.equal(entryBytes({ key: 'ab', value: 'hello' }), (2 + 5) * 2, 'key length counts, UTF-16 units');
assert.equal(entryBytes({ key: '', value: '' }), 0);
assert.equal(entryBytes({ key: ORDERS, value: '[]' }), (ORDERS.length + 2) * 2);

/* valueShape reads how a value is stored, which is a real, checkable fact. */
assert.equal(valueShape(JSON.stringify({ v: 1, data: { coupons: [] } })), 'envelope');
assert.equal(valueShape(JSON.stringify({ customers: [] })), 'bare-json');
assert.equal(valueShape('3'), 'not-json', 'a bare number is not a record set');
assert.equal(valueShape('not json at all'), 'not-json');
assert.equal(valueShape(''), 'empty');

/* rowsIn counts the way the Backup screen counts rows. */
assert.equal(rowsIn(JSON.stringify([{ a: 1 }, { a: 2 }])), 2, 'an array is its length');
assert.equal(rowsIn(JSON.stringify({ v: 1, data: { orders: [1, 2, 3], staff: [1] } })), 4, 'an envelope unwraps, then its arrays add up');
assert.equal(rowsIn(JSON.stringify({ theme: 'dark' })), 1, 'a lone settings object counts once');
assert.equal(rowsIn('garbage{'), 0, 'unreadable data is zero rows, never a guess');
assert.equal(rowsIn(''), 0);

/* snapshot walks a Storage-shaped thing in order and keeps empty values. */
const storeData = new Map([[ORDERS, '[{},{},{}]'], [CRM, '{"customers":[],"feedback":[]}'], [FAKE, 'junk']]);
const calls = [];
const store = {
  length: storeData.size,
  key: (i) => [...storeData.keys()][i] ?? null,
  getItem: (k) => { calls.push(['get', k]); return storeData.has(k) ? storeData.get(k) : null; },
  setItem: (k, v) => { calls.push(['set', k]); storeData.set(k, v); },
  removeItem: (k) => { calls.push(['remove', k]); storeData.delete(k); },
};
const entries = snapshot(store);
assert.equal(entries.length, 3, 'every key on the device is listed');
assert.deepEqual(entries.map((e) => e.key).sort(), [CRM, FAKE, ORDERS].sort());
assert.equal(calls.some((c) => c[0] === 'set' || c[0] === 'remove'), false, 'measuring storage never writes');

/* auditEntry labels against the real manifest. */
const orderAudit = auditEntry({ key: ORDERS, value: storeData.get(ORDERS) });
assert.equal(orderAudit.registered, true, 'pos:orders is in the Backup manifest');
assert.equal(orderAudit.label, 'Orders and tickets', 'the label comes from the manifest, not from this screen');
assert.equal(orderAudit.rows, 3);
assert.equal(orderAudit.bytes, entryBytes({ key: ORDERS, value: storeData.get(ORDERS) }));
const fakeAudit = auditEntry({ key: FAKE, value: 'junk' });
assert.equal(fakeAudit.registered, false, 'an unknown key says so');
assert.match(fakeAudit.label, /not listed/i);
assert.equal(fakeAudit.shape, 'not-json');
assert.equal(fakeAudit.rows, 0);

/* footprint: every total is the sum of the rows it claims to summarise. */
const fp = footprint(entries);
assert.equal(fp.entries, entries.length);
assert.equal(fp.bytes, entries.reduce((s, e) => s + entryBytes(e), 0), 'the byte total foots to the entries');
assert.equal(fp.rows, entries.reduce((s, e) => s + rowsIn(e.value), 0), 'the record total foots to the entries');
assert.equal(
  fp.unregistered.length + entries.filter((e) => Object.keys(KEY_INDEX).includes(e.key)).length,
  entries.length,
  'registered plus unregistered is the whole device',
);
assert.equal(Object.values(fp.byShape).reduce((a, b) => a + b, 0), fp.entries, 'the shape split foots too');
assert.equal(fp.byShape['not-json'], 1);
assert.equal(fp.largest.bytes, Math.max(...entries.map((e) => entryBytes(e))), 'largest really is the biggest');
assert.equal(entries.some((e) => e.key === fp.largest.key), true, 'and it is one of the entries on the device');
assert.equal(fp.untouched.includes(ORDERS), false, 'a key with data is not untouched');
assert.ok(fp.untouched.length > 0, 'a fresh device has manifest keys nobody has opened yet');
assert.equal(
  fp.untouched.filter((k) => storeData.has(k)).length,
  0,
  'untouched means absent from the device, not merely empty in this list',
);
assert.equal(
  entries.filter((e) => !fp.untouched.includes(e.key)).length,
  entries.length,
  'every key that is on the device is missing from the untouched list',
);

/* filledRegisteredKeys drops the unregistered junk and the empty rows, biggest first. */
const filled = filledRegisteredKeys([...entries, { key: K('pos', 'refunds'), value: '' }]);
assert.equal(filled.every((f) => f.registered), true, 'only manifest keys are listed');
assert.equal(filled.some((f) => f.value === ''), false, 'a key holding nothing is not counted as filled');
assert.equal(filled.some((f) => f.key === FAKE), false, 'a key the manifest never mentions is not a backup record');
assert.deepEqual(
  filled.map((f) => f.bytes),
  [...filled.map((f) => f.bytes)].sort((a, b) => b - a),
  'sorted by size',
);

/* isEmptyPayload separates "opened, nothing in it" from "has records". */
assert.equal(isEmptyPayload({ key: 'x', value: '' }), true);
assert.equal(isEmptyPayload({ key: 'x', value: JSON.stringify({ v: 1, data: { coupons: [] } }) }), true, 'an empty envelope is empty');
assert.equal(isEmptyPayload({ key: 'x', value: '[]' }), true);
assert.equal(isEmptyPayload({ key: 'x', value: JSON.stringify({ v: 1, data: { coupons: [1] } }) }), false);
assert.equal(isEmptyPayload({ key: 'x', value: 'junk' }), false, 'unreadable is not the same as empty');

/* tabLocalPresent only ever reports keys that are on the device. */
const tabLocal = tabLocalPresent(entries);
assert.equal(tabLocal.some((t) => t.key === CRM), true, 'the CRM blob is one of them');
assert.equal(tabLocal.every((t) => TAB_LOCAL_KEYS.some((k) => k.key === t.key)), true, 'nothing outside the audited list');
assert.equal(tabLocal.filter((t) => storeData.has(t.key)).length, tabLocal.length, 'only present keys are returned');
assert.equal(
  tabLocal.find((t) => t.key === CRM).bytes,
  entryBytes({ key: CRM, value: storeData.get(CRM) }),
  'its size is the same arithmetic as everywhere else',
);
assert.ok(tabLocal.every((t) => t.note.length > 20), 'each one explains what it means for the owner');

/* measuring again changed nothing on the device. */
assert.equal(storeData.size, 3, 'the audit never writes');
assert.equal(calls.filter((c) => c[0] === 'set' || c[0] === 'remove').length, 0);
assert.equal(footprint([]).entries, 0, 'an empty device reports zero, not a fabricated floor');
assert.equal(footprint([]).largest, null, 'and has no biggest key to show');

console.log('storage-audit: all assertions passed');
