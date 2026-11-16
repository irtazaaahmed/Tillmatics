/**
 * Self-check: the one-time demo-row purge in lib/crm-store.ts
 *
 * A device that used the app before the demo seed was deleted still holds those
 * rows in `localStorage`, and `loadState()` prefers a persisted blob over the
 * (now empty) seeds. Regex can't prove the rows actually go, so this RUNS the
 * real store against a fake `localStorage` and asserts:
 *   1. legacy demo customers are dropped, real customers survive
 *   2. credit / feedback / complaints left pointing at a demo customer go too
 *      (no orphans), while real rows survive
 *   3. the cleaned blob is written back immediately — the marker means the purge
 *      never re-runs, so a stale blob would reload the very rows just dropped
 *   4. the marker is set to its version
 *   5. on a later load the purge does NOT re-run (one-time, by design), so real
 *      records added after the upgrade are never touched
 *
 * Run: node scripts/crm-demo-purge-check.mjs
 */
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire, registerHooks } from 'node:module';
import { resolve as tsAliasResolve } from '../__tests__/ts-alias-loader.mjs';

registerHooks({ resolve: tsAliasResolve });
const require = createRequire(import.meta.url);
const ts = require('typescript');

const STORE = 'lib/crm-store.ts';
const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));

let checks = 0;
const check = (label, ok, detail) => {
  checks += 1;
  if (!ok) {
    console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
    process.exit(1);
  }
  console.log(`ok ${checks} - ${label}`);
};

const js = ts.transpileModule(readFileSync(at(STORE), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

/** Kept beside the store so `require('react')` resolves from lib/. */
const TMP = at('lib/_tmp-crm-store-check.cjs');

function makeStorage(initial) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}

/** Load the store fresh (module-level `loadState()` runs on require). */
function loadStore(storage) {
  writeFileSync(TMP, js);
  // loadState() is guarded by `typeof window === 'undefined'`, so the browser
  // check has to pass as well as the storage existing.
  globalThis.localStorage = storage;
  globalThis.window = { localStorage: storage, addEventListener: () => {}, removeEventListener: () => {} };
  delete require.cache[require.resolve(TMP)];
  return require(TMP);
}

const KEY = 'bistro_crm_state_v1';
const MARKER = 'bistro_crm_seed';

const blob = {
  customers: [
    { id: 100, name: 'Customer (...4708)', email: 'customer4708@email.com', phone: '03164604708' },
    { id: 5, name: 'John Doe', email: 'john@email.com', phone: '+15550105' },
    // Demo identity carried on the EMAIL alone (phone is not a demo phone), so
    // this row only goes if the email branch is live — it is what catches a
    // dead-branched `isDemoCustomer`.
    { id: 7, name: 'Anna Email Only', email: 'anna@email.com', phone: '03991112222' },
    { id: 900, name: 'Real Customer', email: 'real@shop.pk', phone: '03009999999' },
  ],
  segments: [{ id: 1, name: 'VIP' }],
  creditTransactions: [
    { id: 1, customerId: 100, type: 'Credit Given', amount: 500 },
    { id: 2, customerId: 900, type: 'Credit Given', amount: 250 },
  ],
  feedback: [
    { id: 1, customerId: 5, comment: 'demo feedback' },
    { id: 2, customerId: 900, comment: 'real feedback' },
  ],
  complaints: [
    { id: 1, customerId: 100, subject: 'demo complaint' },
    { id: 2, customerId: 900, subject: 'real complaint' },
  ],
};

try {
  const storage = makeStorage({ [KEY]: JSON.stringify(blob) });
  const store = loadStore(storage);

  const names = store.getCustomers().map((c) => c.name);
  check('legacy demo customers are purged', !names.includes('John Doe') && !names.includes('Customer (...4708)'), `still there: ${names}`);
  check('a real customer survives the purge', names.includes('Real Customer'), `got: ${names}`);
  check('a demo identity is purged on its EMAIL alone', !names.includes('Anna Email Only'), `got: ${names}`);

  const creditFor = store.getCreditTransactions().map((t) => t.customerId);
  const feedbackFor = store.getFeedback().map((f) => f.customerId);
  const complaintsFor = store.getComplaints().map((c) => c.customerId);
  check('demo-linked credit rows are purged (no orphans)', creditFor.includes(900) && !creditFor.includes(100), `got: ${creditFor}`);
  check('real credit rows survive', creditFor.includes(900), `got: ${creditFor}`);
  check('demo-linked feedback / complaints are purged', !feedbackFor.includes(5) && !complaintsFor.includes(100), `feedback: ${feedbackFor} complaints: ${complaintsFor}`);
  check('real feedback / complaints survive', feedbackFor.includes(900) && complaintsFor.includes(900), `feedback: ${feedbackFor} complaints: ${complaintsFor}`);
  const segments = store.getSegments();
  check(
    'existing segments survive and missing built-ins are appended',
    segments.some((s) => s.id === 1 && s.name === 'VIP') &&
      ['Lost', 'At Risk', 'New'].every((name) => segments.some((s) => s.name === name)),
  );

  const after = storage.dump();
  const persisted = JSON.parse(after[KEY]);
  check(
    'the cleaned blob is written back immediately',
    persisted.customers.length === 1 && persisted.customers[0].id === 900,
    `persisted: ${JSON.stringify(persisted.customers.map((c) => c.id))}`,
  );
  check('the one-time marker is stamped', !!after[MARKER], `marker: ${after[MARKER]}`);

  // 5. Marker already set → purge must not run again, so data written after the
  //    upgrade is safe even if it looks like a demo identity.
  const later = makeStorage(after);
  const store2 = loadStore(later);
  const laterNames = store2.getCustomers().map((c) => c.name);
  check('the purge does not re-run on a later load', laterNames.length === 1 && laterNames[0] === 'Real Customer', `got: ${laterNames}`);
  check('demo rows do not come back after the rewrite', !laterNames.includes('John Doe'), `got: ${laterNames}`);
} finally {
  rmSync(TMP, { force: true });
}

console.log(`\n${checks}/${checks} checks passed.`);