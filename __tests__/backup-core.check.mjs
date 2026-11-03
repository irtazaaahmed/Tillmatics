// Runnable check for the backup engine's pure logic.
//   node --experimental-strip-types __tests__/backup-core.check.mjs
// This file is the reason the logic lives outside the component: every rule below is a
// way a restaurant can believe it is protected when it is not. A Map stands in for
// localStorage and Node's own Web Crypto stands in for the browser's.
import assert from 'node:assert/strict';

const core = await import('../lib/backup-core.ts');
const {
  PRESETS,
  applyStaged,
  backupFileName,
  buildBackup,
  changedAgainstDigests,
  checksumFor,
  createWebCrypto,
  diffStates,
  digestsFor,
  mergeChain,
  planRestore,
  pruneRetention,
  resolveBase,
  rpoStatus,
  scanHealth,
  validateBackup,
  BACKUP_KIND,
  FORMAT_VERSION,
} = core;

const crypto = createWebCrypto(globalThis.crypto.subtle);

/** The storage port: a Map, with one variant that fails mid-write. */
const memStore = (initial = {}) => {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get: (k) => (data.has(k) ? data.get(k) : null),
    set: (k, v) => void data.set(k, v),
    remove: (k) => void data.delete(k),
    keys: () => [...data.keys()],
  };
};

const countRows = (raw) => {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.length : 1;
  } catch {
    return 0;
  }
};

const buildArgs = (over) => ({
  keys: ['a', 'b'],
  crypto,
  id: 'bak-1',
  createdAt: '2026-11-02T09:00:00.000Z',
  origin: 'http://localhost:3000',
  type: 'full',
  countOf: (_k, raw) => countRows(raw),
  ...over,
});

/* 1 — build, then validate what was built. */
{
  const store = memStore({ a: JSON.stringify([1, 2, 3]), b: JSON.stringify({ x: 1 }) });
  const { file } = await buildBackup(buildArgs({ store, keys: ['a', 'b'] }));
  assert.equal(file.manifest.kind, BACKUP_KIND);
  assert.equal(file.manifest.version, FORMAT_VERSION);
  assert.equal(file.manifest.keyCount, 2);
  assert.equal(file.manifest.recordCount, 4, '3 rows in a plus one settings document in b');
  const ok = await validateBackup(file, crypto);
  assert.equal(ok.ok, true, ok.problems.join('; '));
}

/* 2 — checksum catches tampering, and is order-independent. */
{
  const one = await checksumFor({ a: '1', b: '2' }, crypto);
  const same = await checksumFor({ b: '2', a: '1' }, crypto);
  assert.equal(one, same, 'sorted keys must hash alike');
  const altered = await checksumFor({ a: '1', b: 'CHANGED' }, crypto);
  assert.notEqual(one, altered, 'a changed value must change the hash');

  const store = memStore({ a: '1', b: '2' });
  const { file } = await buildBackup(buildArgs({ store }));
  file.entries.b = '9'; // someone edits the file after it was written
  const result = await validateBackup(file, crypto);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => /Checksum/.test(p)), 'tamper must be named');
}

/* 3 — encryption round trip, and the wrong passphrase. */
{
  const store = memStore({ a: JSON.stringify([{ id: 'x' }]) });
  const { file } = await buildBackup(buildArgs({ store, passphrase: 'correct horse' }));
  assert.equal(file.manifest.encrypted, true);
  assert.deepEqual(file.entries, {}, 'plaintext must not survive in the file');
  assert.ok(file.cipher?.salt && file.cipher?.iv, 'random salt and iv are stored');
  assert.notEqual(file.cipher.salt, (await buildBackup(buildArgs({ store, passphrase: 'correct horse' }))).file.cipher.salt, 'salt is per file, not derived');

  const good = await validateBackup(file, crypto, 'correct horse');
  assert.equal(good.ok, true, good.problems.join('; '));
  assert.deepEqual(good.file.entries, file.cipher ? JSON.parse(await crypto.decrypt(file.cipher, 'correct horse')) : {});

  const bad = await validateBackup(file, crypto, 'wrong passphrase');
  assert.equal(bad.ok, false);
  assert.ok(bad.problems.some((p) => /Decryption failed/.test(p)));

  const missing = await validateBackup(file, crypto);
  assert.equal(missing.ok, false, 'an encrypted file without a passphrase is refused');

  // The manifest is written in the clear, so it must leak nothing about the contents.
  assert.deepEqual(file.manifest.digests, {}, 'no plaintext digests in a clear-text manifest');
  const tamperedCipher = structuredClone(file);
  tamperedCipher.cipher.ciphertext = tamperedCipher.cipher.ciphertext.slice(0, -8) + 'AAAAAAAA';
  const tampered = await validateBackup(tamperedCipher, crypto, 'correct horse');
  assert.equal(tampered.ok, false, 'a byte changed in the ciphertext must be caught');
}

/* 4 — differential: only what moved, and removals are recorded. */
{
  const store = memStore({ a: '1', b: '2', c: '3' });
  const full = await buildBackup(buildArgs({ store, keys: ['a', 'b', 'c'], id: 'full-1' }));
  const base = { id: 'full-1', digests: full.file.manifest.digests };

  store.set('a', 'CHANGED');
  store.remove('c');
  const digests = await digestsFor({ a: 'CHANGED', b: '2' }, crypto);
  assert.deepEqual(changedAgainstDigests(base.digests, digests), ['a', 'c'], 'a moved, c is gone, b untouched');

  const diff = await buildBackup(buildArgs({ store: memStore({ a: 'CHANGED', b: '2' }), keys: ['a', 'b'], type: 'diff', base, id: 'diff-1' }));
  assert.equal(diff.file.manifest.type, 'diff');
  assert.equal(diff.file.manifest.baseId, 'full-1');
  assert.ok('a' in diff.file.entries);

  // Nothing changed: the caller is told so instead of padding the history.
  const nothing = await buildBackup(buildArgs({ store: memStore({ a: '1', b: '2', c: '3' }), keys: ['a', 'b', 'c'], type: 'diff', base, id: 'diff-2' }));
  assert.deepEqual(nothing.changed.filter((k) => ['a', 'b', 'c'].includes(k)), [], 'no key moved');

  // A diff without a base is refused rather than silently written as a full.
  await assert.rejects(() => buildBackup(buildArgs({ store, type: 'diff' })), /needs the full/);
}

/* 5 — base chain resolution, including a missing link and a cycle. */
{
  const index = [
    { id: 'full', type: 'full' },
    { id: 'd1', type: 'diff', baseId: 'full' },
    { id: 'd2', type: 'diff', baseId: 'd1' },
  ];
  assert.equal(resolveBase(index[2], index).base.id, 'full', 'walks back to the full');
  assert.equal(resolveBase(index[2], index).missing, false);
  assert.equal(resolveBase({ id: 'orphan', type: 'diff', baseId: 'gone' }, index).missing, true);
  assert.equal(resolveBase({ id: 'self', type: 'diff', baseId: 'self' }, [{ id: 'self', type: 'diff', baseId: 'self' }]).missing, true, 'a cycle must not spin forever');
  assert.equal(resolveBase({ id: 'x', type: 'diff' }, index).missing, true, 'a diff declaring no base is unusable');
}

/* 6 — merge chain: later files win, an empty value deletes. */
{
  const merged = mergeChain({ a: '1', b: '2' }, [{ manifest: {}, entries: { b: '9', c: '3', a: '' } }]);
  assert.deepEqual(merged, { b: '9', c: '3' }, 'a was emptied, b overwritten, c added');
}

/* 7 — invalid files are rejected with reasons, and unknown keys are listed. */
{
  assert.equal((await validateBackup(null, crypto)).ok, false);
  assert.equal((await validateBackup([1, 2], crypto)).ok, false);
  assert.equal((await validateBackup({ nonsense: true }, crypto)).ok, false, 'no manifest');
  const wrongKind = await validateBackup({ manifest: { kind: 'other', version: 1, id: 'x', type: 'full', checksum: '', digests: {}, keyCount: 0, encrypted: false, excluded: [] }, entries: {} }, crypto);
  assert.equal(wrongKind.ok, false);
  assert.ok(wrongKind.problems.some((p) => /Not a backup file/.test(p)));

  const staleVersion = await validateBackup({ manifest: { kind: BACKUP_KIND, version: 99, id: 'x', type: 'full', keyCount: 0, encrypted: false, excluded: [], checksum: 'z', digests: {} }, entries: {} }, crypto);
  assert.ok(staleVersion.problems.some((p) => /Format version/.test(p)), 'a future format is refused, not half-read');
}

/* 8 — dry-run diff states. */
{
  const store = memStore({ same: 'X', changed: 'OLD', gone: 'KEEP' });
  const rows = diffStates({ same: 'X', changed: 'NEW', gone: '', fresh: 'N' }, store, () => 1);
  const byKey = Object.fromEntries(rows.map((r) => [r.key, r.state]));
  assert.deepEqual(byKey, { same: 'unchanged', changed: 'overwritten', gone: 'will-be-emptied', fresh: 'new' });
}

/* 9 — retention: last N, one per day, one per week, pinned never pruned. */
{
  const day = (n) => new Date(Date.UTC(2026, 9, 31) - n * 86_400_000).toISOString();
  const snaps = [
    { id: 'today', createdAt: day(0) },
    { id: 'yesterday', createdAt: day(1) },
    { id: 'two-days', createdAt: day(2) },
    { id: 'same-day-later', createdAt: day(0).replace('T00:00', 'T12:00') },
    { id: 'old', createdAt: day(40) },
    { id: 'precious', createdAt: day(60), pinned: true },
  ];
  const result = pruneRetention(snaps, { keepLast: 2, dailyForDays: 3, weeklyForWeeks: 2 });
  assert.ok(result.keep.includes('precious'), 'a pinned snapshot is never pruned');
  assert.ok(result.remove.includes('old'), '40 days old is outside every window');
  assert.ok(result.keep.includes('today') && result.keep.includes('yesterday'), 'daily window keeps each distinct day');
  assert.equal(result.keep.length + result.remove.length, snaps.length, 'nothing is lost between the two lists');
  assert.equal(new Set(result.keep).size, result.keep.length, 'a snapshot qualifying twice is kept once');
}

/* 10 — RPO status. */
{
  const now = Date.parse('2026-11-02T12:00:00Z');
  assert.equal(rpoStatus({ lastVerifiedAt: null, now, targetMinutes: 240 }).status, 'unprotected');
  assert.equal(rpoStatus({ lastVerifiedAt: now - 60 * 60_000, now, targetMinutes: 240 }).status, 'protected');
  const late = rpoStatus({ lastVerifiedAt: now - 10 * 3_600_000, now, targetMinutes: 240 });
  assert.equal(late.status, 'at-risk');
  assert.equal(late.lostMinutes, 600, 'the exposure is the age of the last verified backup');
  assert.ok(late.restoreMinutes >= 5, 'RTO is never claimed as zero');
}

/* 11 — health scan finds the real failure modes. */
{
  const store = memStore({
    'pos:orders': JSON.stringify([{ id: 'o1' }, { id: 'o1' }]),
    'pos:inventory-state-v2': JSON.stringify({ items: [{ name: 'Flour', currentStock: -3 }] }),
    'bistro_crm_state_v1': JSON.stringify({ customers: [{ id: 1 }], creditTransactions: [{ customerId: 99 }] }),
    'pos:tables': '{not json',
    'pos:unknown-store': JSON.stringify([1]),
    'theme': 'dark',
    'some-other-app-key': 'x',
  });
  const mapped = ['pos:orders', 'pos:inventory-state-v2', 'bistro_crm_state_v1', 'pos:tables', 'theme'];
  const findings = scanHealth(store, mapped, 5_000_000, 4_900_000);
  const text = findings.map((f) => `${f.key}:${f.message}`).join('\n');
  assert.ok(/duplicate id/.test(text), 'duplicate order ids flagged');
  assert.ok(/negative stock/.test(text), 'negative stock flagged');
  assert.ok(/no longer exist/.test(text), 'orphaned ledger entry flagged');
  assert.ok(findings.some((f) => f.severity === 'critical' && f.key === 'pos:tables'), 'a malformed store is critical');
  assert.ok(findings.some((f) => f.message.startsWith('Not in the backup manifest')), 'an unmapped key is surfaced');
  assert.ok(findings.some((f) => /full/.test(f.message)), 'approaching quota is warned');
  assert.equal(findings.some((f) => f.key === 'some-other-app-key'), false, 'a key that is not the app’s own is not reported');
  assert.equal(scanHealth(memStore({ theme: 'dark' }), ['theme'], 5_000_000, 100).length, 0, 'a clean device reports nothing');
}

/* 12 — staged restore: fill-empty skips, and a mid-write failure rolls every key back. */
{
  const store = memStore({ a: 'old', b: 'keep', c: 'old' });
  const plan = planRestore({ a: 'new', b: 'same', c: 'new2' }, store, 'replace');
  const result = applyStaged(plan, store);
  assert.equal(result.rolledBack, false);
  assert.deepEqual(result.applied, ['a', 'b', 'c']);
  assert.equal(store.get('a'), 'new');

  const fill = planRestore({ a: 'X', b: 'Y' }, memStore({ a: 'busy', b: '' }), 'fill-empty');
  const fillResult = applyStaged(fill, memStore({ a: 'busy', b: '' }));
  assert.deepEqual(fillResult.skipped, ['a'], 'a store with data is left alone in fill-empty mode');

  // The third write throws — the first two must be put back exactly as they were.
  const failing = memStore({ p: '1', q: '2', r: '3' });
  const original = { p: '1', q: '2', r: '3' };
  let writes = 0;
  failing.set = (k, v) => {
    writes += 1;
    if (writes === 3) throw Object.assign(new Error('QuotaExceededError'), { name: 'QuotaExceededError' });
    failing.data.set(k, v);
  };
  const rollbackPlan = planRestore({ p: 'A', q: 'B', r: 'C' }, failing, 'replace');
  const outcome = applyStaged(rollbackPlan, failing);
  assert.equal(outcome.rolledBack, true);
  assert.deepEqual(outcome.applied, [], 'a rolled-back restore reports that it applied nothing');
  assert.equal(outcome.error, 'QuotaExceededError');
  for (const [k, v] of Object.entries(original)) assert.equal(failing.get(k), v, `${k} must be back to its prior value`);

  // A key that did not exist before is removed again, not left as an empty string.
  const fresh = memStore({});
  fresh.set = () => { throw new Error('QuotaExceededError'); };
  const freshOutcome = applyStaged(planRestore({ n: 'value' }, fresh, 'replace'), fresh);
  assert.equal(freshOutcome.rolledBack, true);
  assert.equal(fresh.get('n'), null, 'a brand-new key is deleted again on rollback');
}

/* 13 — presets and file naming. */
{
  assert.ok(PRESETS.transactional('pos:orders'));
  assert.equal(PRESETS.transactional('pos:catalog-products'), false, 'master data is not transactional');
  assert.ok(PRESETS.master('rms:staff'));
  assert.equal(PRESETS.master('pos:orders'), false);
  assert.ok(PRESETS.settings('pos:business-settings'));
  assert.equal(PRESETS.full('anything'), true);
  assert.equal(
    backupFileName({ branch: 'Main Branch', type: 'diff', createdAt: '2026-11-02T09:14:00.000Z', encrypted: true }),
    'restaurant-erp-main-branch-diff-2026-11-02-09-14.json.enc',
  );
}

console.log('backup-core: 13 checks passed');
