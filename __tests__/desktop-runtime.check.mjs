// Run: node __tests__/desktop-runtime.check.mjs. No processes, ports or till data are touched.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import path from 'node:path';

const source = readFileSync(new URL('../electron/runtime.cjs', import.meta.url), 'utf8');
function fixture(mode = 'healthy') {
  const children = [], requests = [], failures = [], timers = new Set();
  let clock = 0, release;
  const module = { exports: {} };
  const utilityProcess = {
    fork(entry, args, options) {
      const child = new EventEmitter();
      child.killCount = 0;
      child.kill = () => { child.killCount++; queueMicrotask(() => child.emit('exit', 0)); return true; };
      Object.assign(child, { entry, args, options });
      children.push(child);
      if (mode === 'early-exit') queueMicrotask(() => child.emit('exit', 12));
      return child;
    },
  };
  runInNewContext(source, {
    module, process: { env: { TEST_INHERITED: 'yes' } }, AbortSignal,
    Date: { now: () => clock },
    setTimeout(fn) { const timer = { fn }; timers.add(timer); return timer; },
    clearTimeout(timer) { timers.delete(timer); },
    require(name) {
      if (name === 'node:fs') return { existsSync: () => mode !== 'missing' };
      if (name === 'node:path') return path;
      if (name === 'node:crypto') return { randomBytes: () => ({ toString: () => 'private-launch-token' }) };
      if (name === 'node:timers/promises') return { setTimeout: async () => { clock += 10000; } };
      throw new Error(`Unexpected import: ${name}`);
    },
    async fetch(url, options) {
      requests.push({ url, options });
      if (mode === 'pending') await new Promise(resolve => { release = resolve; });
      return { ok: true, json: async () => ({ service: 'tillmatics', token: mode === 'unverified' ? 'another-service' : options.headers['x-tillmatics-startup'] }) };
    },
  });
  const runtime = module.exports.createRuntime({ app: { getAppPath: () => 'C:/Tillmatics' }, utilityProcess, onFailure: reason => failures.push(reason) });
  return { runtime, children, requests, failures, timers, release: () => release?.() };
}

const successful = fixture();
assert.equal(await successful.runtime.start(), 'http://localhost:3000');
assert.equal(successful.children.length, 1);
assert.equal(successful.children[0].options.env.TILLMATICS_STARTUP_TOKEN, 'private-launch-token');
assert.equal(successful.children[0].options.env.PORT, '3000');
assert.equal(successful.children[0].options.env.HOSTNAME, 'localhost');
assert.equal(successful.requests[0].url, 'http://localhost:3000/api/desktop-health');
assert.equal(successful.requests[0].options.headers['x-tillmatics-startup'], 'private-launch-token');
assert.equal(await successful.runtime.start(), 'http://localhost:3000');
assert.equal(successful.children.length, 1, 'healthy starts reuse their own service');
await successful.runtime.stop();
assert.equal(successful.children[0].killCount, 1);
assert.equal(successful.timers.size, 0, 'stop clears its watchdog after child exit');
assert.deepEqual(successful.failures, [], 'intentional stop is not a service failure');

const wrong = fixture('unverified');
await assert.rejects(wrong.runtime.start(), /SERVICE_START_TIMEOUT/);
assert.equal(wrong.children[0].killCount, 1, 'unverified origin is never attached and child is stopped');
const early = fixture('early-exit');
await assert.rejects(early.runtime.start(), /SERVICE_EXITED_OR_PORT_BUSY/);
assert.deepEqual(early.failures, [], 'startup failure is returned to the caller');
const crashed = fixture();
await crashed.runtime.start();
crashed.children[0].emit('exit', 9);
assert.deepEqual(crashed.failures, ['service-exit']);
const missing = fixture('missing');
await assert.rejects(missing.runtime.start(), /SERVICE_MISSING/);
assert.equal(missing.children.length, 0);

const interrupted = fixture('pending');
const launch = interrupted.runtime.start();
for (let n = 0; n < 6 && interrupted.requests.length === 0; n++) await Promise.resolve();
const shutdown = interrupted.runtime.stop();
interrupted.release();
await shutdown;
await assert.rejects(launch, /SERVICE_EXITED_OR_PORT_BUSY|SERVICE_START_TIMEOUT|SERVICE_STOPPED/);
assert.deepEqual(interrupted.failures, []);
const cancelled = fixture();
const cancelledLaunch = cancelled.runtime.start();
await cancelled.runtime.stop();
await assert.rejects(cancelledLaunch, /SERVICE_STOPPED/);
assert.equal(cancelled.children.length, 0, 'stop before the initial startup await must prevent a late child');
console.log('desktop runtime checks passed');
