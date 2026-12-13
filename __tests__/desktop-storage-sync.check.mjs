// node __tests__/desktop-storage-sync.check.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../lib/desktop-storage-sync.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
class Storage {
  get length() { return Object.keys(this).length; }
  key(index) { return Object.keys(this)[index] ?? null; }
  getItem(key) { return this[key] ?? null; }
  setItem(key, value) { this[key] = String(value); }
  removeItem(key) { delete this[key]; }
  clear() { Object.keys(this).forEach((key) => delete this[key]); }
}
function harness(bridge) {
  // Each case has a separate prototype, as separate renderer processes do.
  class LocalStorage extends Storage {}
  const localStorage = new LocalStorage();
  const timers = new Map();
  let id = 0;
  const window = { Storage: LocalStorage, localStorage, posDesktop: bridge, addEventListener() {}, dispatchEvent() {} };
  const context = vm.createContext({
    exports: {}, window, Event,
    setTimeout(fn) { const handle = ++id; timers.set(handle, fn); return handle; },
    clearTimeout(handle) { timers.delete(handle); },
    require(name) {
      if (name === 'react') return { createElement: (...args) => args, useEffect() {}, useState: () => [0, () => {}] };
      if (name.endsWith('backup-manifest')) return { ALL_KEYS: ['pos:orders'] };
      if (name.endsWith('backup-store')) return { invalidateUsedBytes() {} };
      throw new Error(name);
    },
  });
  vm.runInContext(compiled + '\nexports.check = { loadDesktopStorage, flushPending, queueChange, get ready() { return ready; }, get error() { return saveError; }, get pending() { return pending; }, get failures() { return failures; } };', context);
  return { ...context.exports.check, check: context.exports.check, render: context.exports.DesktopStorageSync, localStorage, timers };
}

let resolveLoad;
let fail = false;
let calls = 0;
let releaseSave;
const bridge = {
  storageLoad: () => new Promise((resolve) => { resolveLoad = resolve; }),
  async storageSave() { calls++; if (fail) throw new Error('disk full'); return { ok: true }; },
};
const h = harness(bridge);
const opening = h.check.loadDesktopStorage();
assert.equal(h.check.ready, false);
assert.ok(!h.render({ children: 'cashier' }).includes('cashier'), 'children must remain unmounted during disk restore');
await Promise.resolve();
resolveLoad({ 'pos:orders': '[{"id":"saved-order"}]' });
await opening;
assert.equal(h.check.ready, true);
assert.equal(h.localStorage.getItem('pos:orders'), '[{"id":"saved-order"}]');
assert.ok(h.render({ children: 'cashier' }).includes('cashier'));

fail = true;
h.localStorage.setItem('pos:orders', '[{"id":"new-order"}]');
await h.check.flushPending();
assert.equal(h.check.pending.size, 1, 'failed writes must retain operations');
assert.match(h.check.error, /Keep Tillmatics open/);
await h.check.flushPending();
await h.check.flushPending();
assert.equal(h.check.failures, 3, 'automatic retries have a finite ceiling');
const timerCount = h.timers.size;
h.localStorage.setItem('pos:orders', 'latest');
assert.equal(h.timers.size, timerCount, 'new edits must not restart an exhausted retry loop');
fail = false;
await h.check.flushPending();
assert.equal(h.check.pending.size, 0);
assert.equal(h.check.error, '');

bridge.storageSave = () => new Promise((resolve) => { releaseSave = resolve; });
h.localStorage.setItem('pos:orders', 'before');
const saving = h.check.flushPending();
h.localStorage.setItem('pos:orders', 'after');
releaseSave({ ok: true });
await saving;
assert.equal(h.check.pending.get('pos:orders').value, 'after', 'in-flight success cannot acknowledge a newer edit');
bridge.storageSave = async () => ({ ok: true });
h.localStorage.clear();
await h.check.flushPending();
assert.equal(h.check.pending.size, 0, 'clear must persist removals');

const brokenBridge = { storageLoad: async () => { throw new Error('corrupt file'); }, storageSave: async () => ({ ok: true }) };
const broken = harness(brokenBridge);
await broken.check.loadDesktopStorage();
assert.equal(broken.check.ready, false, 'corrupt durable data must block app writers');
assert.ok(!broken.render({ children: 'cashier' }).includes('cashier'));
broken.localStorage.setItem('pos:orders', 'unchanged');
assert.equal(broken.check.pending.size, 0, 'failed startup must not install the mirror');
broken.localStorage.clear();
// Explicit recovery reopens the gate only after a valid durable load.
const recoveredBridge = { storageLoad: async () => ({ 'pos:orders': 'recovered' }), storageSave: async () => ({ ok: true }) };
// Replace the methods on the existing preload object, as retrying a recovered file does.
Object.assign(brokenBridge, recoveredBridge);
await broken.check.loadDesktopStorage();
assert.equal(broken.check.ready, true);
assert.equal(broken.localStorage.getItem('pos:orders'), 'recovered');

const layout = readFileSync(new URL('../components/internal-bootstrap.tsx', import.meta.url), 'utf8');
assert.ok(layout.indexOf('<DesktopStorageSync>') < layout.indexOf('<DemoPurgeGate />'));
assert.ok(layout.indexOf('</DesktopStorageSync>') > layout.indexOf('{children}'));
assert.ok(calls >= 4);
console.log('Desktop storage checks passed: startup gate, retained retries, concurrent edits, clear, corrupt-file block.');
