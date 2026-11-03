// Runnable check for the backup manifest.
//   node --experimental-strip-types __tests__/backup-manifest.check.mjs
// The bug being pinned: the manifest is a hand-written inventory, and on the day it was
// written it already missed `pos:shift-windows` and `rms:staff-activity` — the audit
// trail. A backup screen that quietly omits a store is worse than no screen, because
// the user has a file they believe is complete. So this scans the source for every
// storage key the app actually writes and demands the manifest cover all of them.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const { ALL_KEYS, DOMAINS, MODULES, KEY_INDEX, countRecords } = await import('../lib/backup-manifest.ts');

/** Every .ts/.tsx file under a directory, skipping anything vendored. */
function sources(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name.startsWith('.')) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sources(full));
    else if (/\.tsx?$/.test(full)) out.push(full);
  }
  return out;
}

// Three shapes the codebase uses to name a storage key. Anything matching is a key the
// app reads or writes, so it belongs in the manifest.
const PATTERNS = [
  /const\s+[A-Za-z0-9_]*KEY[A-Za-z0-9_]*\s*=\s*'([^']+)'/g,
  /localStorage\.setItem\(\s*'([^']+)'/g,
  /localStorage\.getItem\(\s*'([^']+)'/g,
];

const found = new Set();
for (const dir of ['lib', 'components']) {
  for (const file of sources(dir)) {
    const text = readFileSync(file, 'utf8');
    for (const re of PATTERNS) {
      for (const match of text.matchAll(re)) {
        // Event names live in the same shape (`pos:navigate`); a storage key either
        // carries a payload suffix or is namespaced by store — both are covered by the
        // manifest, so anything here that is not in it is a genuine miss.
        found.add(match[1]);
      }
    }
  }
}

// 1 — the scan found something, so a broken pattern cannot pass vacuously.
assert.ok(found.size > 30, `the scan found only ${found.size} keys — the patterns broke`);

// 2 — no duplicates, and every domain has content.
assert.equal(new Set(ALL_KEYS).size, ALL_KEYS.length, 'a key listed twice would back up twice');
for (const d of DOMAINS) assert.ok(d.keys.length > 0, `domain ${d.id} is empty`);
assert.equal(ALL_KEYS.length, DOMAINS.reduce((n, d) => n + d.keys.length, 0), 'ALL_KEYS drifted from DOMAINS');

// 3 — the two keys missed by hand on day one.
assert.ok(ALL_KEYS.includes('pos:shift-windows'), 'shift windows must be backed up');
assert.ok(ALL_KEYS.includes('rms:staff-activity'), 'the audit trail must be backed up');

// 4 — every key the app touches is in the manifest.
const missing = [...found].filter((k) => !ALL_KEYS.includes(k)).sort();
assert.deepEqual(missing, [], `keys the app writes but Backup never saves: ${missing.join(', ')}`);

// 5 — the module tree mirrors the nav and owns every key exactly once. A key listed
// under two children would be counted twice; one listed nowhere is invisible on the page
// and silently missing from the snapshot.
const treeKeys = MODULES.flatMap((g) => g.children.flatMap((c) => c.keys ?? []));
assert.deepEqual(
  treeKeys.filter((k, i) => treeKeys.indexOf(k) !== i).sort(),
  [],
  'a key appears under two module children',
);
assert.deepEqual(
  ALL_KEYS.filter((k) => !treeKeys.includes(k)).sort(),
  [],
  `keys the page never shows: ${ALL_KEYS.filter((k) => !treeKeys.includes(k)).join(', ')}`,
);
assert.deepEqual(
  treeKeys.filter((k) => !KEY_INDEX[k]).sort(),
  [],
  'the tree references a key the inventory does not define',
);

// 6 — record counting: rows of an array, rows of every array in a composite store, and
// a settings document counted as one so it never reads as empty.
assert.equal(countRecords([{ id: 1 }, { id: 2 }, { id: 3 }]), 3);
assert.equal(countRecords({ items: [1, 2], batches: [3], meta: { a: 1 } }), 3);
assert.equal(countRecords({ taxRate: 5, currency: 'PKR' }), 1, 'a settings blob is one record');
assert.equal(countRecords(null), 0);

console.log(`backup-manifest: 6 checks passed (${ALL_KEYS.length} keys, ${treeKeys.length} in the module tree, ${found.size} found in source)`);
