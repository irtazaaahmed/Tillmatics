// Run: node __tests__/app-run.check.mjs. No real processes are started or killed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventEmitter, once } from 'node:events';
import path from 'node:path';

const source = readFileSync(new URL('../scripts/app-run.mjs', import.meta.url), 'utf8')
  .replace(/^#!.*\r?\n/, '')
  .replace(/^import .*;\r?\n/gm, '');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const execute = new AsyncFunction('createRequire', 'spawn', 'execFile', 'delay', 'once', 'promisify', 'path', 'process', 'Date', 'console', source);

async function check(mode) {
  const stopped = [];
  const children = [];
  let ticks = 0;
  let finish;
  const exited = new Promise((resolve) => { finish = resolve; });
  const exit = new Error('mock exit');
  class Events extends EventEmitter {
    on(name, fn) {
      return super.on(name, (...args) => {
        try { Promise.resolve(fn(...args)).catch((error) => { if (error !== exit) finish({ error }); }); }
        catch (error) { if (error !== exit) finish({ error }); }
      });
    }
  }
  const proc = Object.assign(new Events(), {
    cwd: () => 'C:/tillmatics', platform: 'win32', argv: [], env: {}, execPath: 'node',
    stdout: { write() {} }, stderr: { write() {} },
    exit(code) { finish({ code }); throw exit; },
  });
  const spawn = (_bin, args) => {
    const child = Object.assign(new Events(), { pid: children.length + 1, exitCode: null, stdout: new Events(), stderr: new Events(), args });
    children.push(child);
    if (children.length === 2) queueMicrotask(() => {
      if (mode === 'shell-error') child.emit('error', new Error('spawn failed'));
      else if (mode === 'server-failure') children[0].emit('exit', 7);
      else child.emit('exit', 0);
    });
    return child;
  };
  const delay = async () => {
    ticks += 1;
    const server = children[0];
    if (!server) return;
    if (mode === 'signal' && ticks === 2) proc.emit('SIGINT');
    if (['split', 'server-failure', 'shell-error'].includes(mode)) {
      if (ticks === 2) server.stdout.emit('data', Buffer.from('Local: http://local'));
      if (ticks === 3) server.stdout.emit('data', Buffer.from('host:30'));
      if (ticks === 4) server.stdout.emit('data', Buffer.from('01\n'));
    }
  };
  const run = execute(() => () => 'electron', spawn, null, delay, once,
    () => async (bin, args) => { if (bin === 'taskkill.exe') stopped.push(Number(args[1])); return { stdout: '' }; },
    path, proc, { now: () => ticks * 1000 }, { log() {}, warn() {}, error() {} });
  run.catch((error) => { if (error !== exit) finish({ error }); });
  const result = await exited;
  if (result.error) throw result.error;
  return { ...result, stopped, children };
}

const timeout = await check('timeout');
assert.equal(timeout.code, 1);
assert.equal(timeout.children.length, 1, 'timeout must not open an unverified localhost service');
assert.deepEqual(timeout.stopped, [1]);
const signal = await check('signal');
assert.equal(signal.code, 130);
assert.equal(signal.children.length, 1, 'interrupt during startup must not open a window');
assert.deepEqual(signal.stopped, [1]);
const split = await check('split');
assert.equal(split.code, 0);
assert.equal(split.children[1].args[1], 'http://localhost:3001', 'split output must preserve the complete port');
assert.deepEqual(split.stopped, [2, 1]);
assert.equal((await check('server-failure')).code, 7, 'server failures must retain their exit code');
const shellError = await check('shell-error');
assert.equal(shellError.code, 1);
assert.deepEqual(shellError.stopped, [2, 1], 'shell errors must await cleanup of both process trees');
console.log('app-run lifecycle checks passed');
