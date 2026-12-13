// Run: node __tests__/desktop-recovery.check.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
const require = createRequire(import.meta.url);
const { createLogger, installRecovery, LIMIT } = require('../electron/recovery.cjs');
const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'tillmatics-recovery-check-'));
const monitorBefore = new Set(process.listeners('uncaughtExceptionMonitor'));
try {
  const log = createLogger(directory, 'test');
  log('load-failed', { code: -102, reason: 'crashed', message: 'password=secret', url: 'https://token:secret@example.test', stack: 'customer phone' });
  const entry = JSON.parse(fs.readFileSync(path.join(directory, 'desktop.log'), 'utf8'));
  assert.equal(entry.code, -102);
  assert.equal(entry.reason, 'crashed');
  assert.equal(JSON.stringify(entry).includes('secret'), false);
  assert.deepEqual(Object.keys(entry).sort(), ['code', 'event', 'reason', 'time', 'version']);
  fs.writeFileSync(path.join(directory, 'desktop.log'), 'x'.repeat(LIMIT));
  log('retry');
  assert.equal(fs.statSync(path.join(directory, 'desktop.log.1')).size, LIMIT);
  assert.ok(fs.statSync(path.join(directory, 'desktop.log')).size < 1024);

  const windows = [];
  class Window extends EventEmitter {
    constructor() {
      super(); this.dead = false;
      this.webContents = Object.assign(new EventEmitter(), { getURL: () => this.url, setWindowOpenHandler() {} });
      windows.push(this);
    }
    isDestroyed() { return this.dead; }
    setMenu() {} show() {} focus() {}
    async loadFile(file) { this.url = (await import('node:url')).pathToFileURL(file).href; }
    close() { this.dead = true; this.emit('closed'); }
  }
  const handlers = {};
  const app = Object.assign(new EventEmitter(), { getPath: () => directory, getVersion: () => 'test' });
  const recovery = installRecovery({ app, BrowserWindow: Window,
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; } },
    shell: { openPath: async () => '' }, dialog: { showMessageBox: async () => ({ response: 0 }), showErrorBox() {} },
  });
  const main = new Window();
  let failure = true;
  const load = recovery.attach(main, async () => { if (failure) throw Object.assign(new Error('secret'), { code: 'ERR_CONNECTION_REFUSED' }); });
  await load();
  const screen = windows.at(-1);
  assert.notEqual(screen, main);
  assert.deepEqual(await handlers['pos:recovery-retry']({ sender: main.webContents }), { ok: false });
  assert.deepEqual(await handlers['pos:recovery-retry']({ sender: screen.webContents }), { ok: false });
  assert.equal(main.isDestroyed(), false);
  failure = false;
  assert.deepEqual(await handlers['pos:recovery-retry']({ sender: screen.webContents }), { ok: true });
  assert.equal(screen.isDestroyed(), true);
  assert.equal(main.isDestroyed(), false, 'successful retry must preserve the application window');

  // Execute the real storage functions against an isolated temp profile.
  const source = fs.readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8');
  const storage = source.slice(source.indexOf('function storageFilePath()'), source.indexOf("ipcMain.handle('pos:vault-encrypt'"));
  const save = source.slice(source.indexOf("ipcMain.handle('pos:storage-save'"), source.indexOf('let stoppedRuntime'));
  const calls = {};
  let failWrite = false;
  const context = vm.createContext({ ...fs, join: path.join, app, desktopRecovery: recovery,
    writeFileSync: (...args) => { if (failWrite) throw new Error('disk full'); return fs.writeFileSync(...args); },
    ipcMain: { handle: (name, fn) => { calls[name] = fn; } },
  });
  vm.runInContext(storage + save, context);
  const file = path.join(directory, 'pos-erp-storage.json');
  fs.writeFileSync(file, '{broken');
  assert.throws(() => vm.runInContext('readStorageFile()', context), /could not be read/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
  fs.writeFileSync(file, JSON.stringify({ orders: 'saved' }));
  failWrite = true;
  assert.throws(() => calls['pos:storage-save']({}, { set: { orders: 'new' } }), /could not be saved/);
  assert.equal(vm.runInContext('diskStoreCache.orders', context), 'saved');
  failWrite = false;
  calls['pos:storage-save']({}, { set: { orders: 'new' } });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).orders, 'new');
  assert.equal(JSON.parse(fs.readFileSync(`${file}.bak`, 'utf8')).orders, 'saved');
  console.log('Desktop recovery and storage checks passed');
} finally {
  for (const listener of process.listeners('uncaughtExceptionMonitor')) {
    if (!monitorBefore.has(listener)) process.removeListener('uncaughtExceptionMonitor', listener);
  }
  fs.rmSync(directory, { recursive: true, force: true });
}
