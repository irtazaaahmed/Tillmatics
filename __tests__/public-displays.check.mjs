import assert from 'node:assert/strict';
import { register, createRequire } from 'node:module';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
register('./ts-alias-loader.mjs', import.meta.url);
const { additionalDisplayCharges, publicCustomerSnapshot, parseCustomerDisplay, visibleCustomerDisplay, DISPLAY_STALE_MS } = await import('../lib/customer-display.ts');
const { collectionTickets } = await import('../lib/collection-display.ts');
const now = Date.now();
const cart = { items: [{ name: 'Item', quantity: 2, total: 150, notes: 'private instruction' }], subtotal: 150, discount: 10, tax: 7, service: 0, total: 147, currency: 'PKR', view: 'cart', customerPhone: 'private phone' };
const bill = publicCustomerSnapshot(cart, 'owner', now, null);
assert.equal(additionalDisplayCharges(150, 10, 7, 161), 14);
assert.equal(additionalDisplayCharges(150, 10, 7, 147), 0);
assert.equal(JSON.stringify(bill).includes('private'), false, 'only public fields may leave the till');
assert.equal(parseCustomerDisplay(bill).total, 147);
assert.equal(parseCustomerDisplay({ ...bill, total: -1 }), null);
assert.equal(parseCustomerDisplay({ ...bill, items: [{ name: 'bad', quantity: 0, total: 1 }] }), null);
assert.equal(visibleCustomerDisplay(bill, now + DISPLAY_STALE_MS + 1), null);
const receipt = { ...bill, view: 'receipt', expiresAt: now + 20000, status: 'PARTIAL' };
assert.equal(visibleCustomerDisplay(receipt, now + 20000).view, 'idle');
assert.equal(visibleCustomerDisplay(receipt, now + 20000).items.length, 0);
assert.equal(visibleCustomerDisplay(receipt, now + 1000).status, 'PARTIAL');

// Exercise the actual publisher's lifecycle without touching browser storage.
const entries = new Map();
let clock = now;
const hookCode = ts.transpileModule(readFileSync(new URL('../components/cashier/use-customer-display.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
function publisher(id) {
  const slots = [], effects = [], timers = new Set(), events = new EventEmitter();
  let index = 0;
  const hooks = {
    useRef(value) { const slot = index++; return slots[slot] ||= { current: value }; },
    useEffect(callback, deps) {
      const slot = index++, old = slots[slot];
      if (!old || deps.some((value, i) => value !== old.deps[i])) effects.push(() => { old?.cleanup?.(); slots[slot] = { deps, cleanup: callback() }; });
    },
  };
  const exports = {};
  runInNewContext(hookCode, { exports, require: name => name === 'react' ? hooks : { CUSTOMER_DISPLAY_KEY: 'display:customer:C-1', RECEIPT_VISIBLE_MS: 20000, publicCustomerSnapshot },
    crypto: id ? { randomUUID: () => id } : undefined, Date: { now: () => clock }, Event,
    localStorage: { getItem: key => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value), removeItem: key => entries.delete(key) },
    setInterval: callback => { timers.add(callback); return callback; }, clearInterval: callback => timers.delete(callback),
    window: { addEventListener: (name, callback) => events.on(name, callback), removeEventListener: (name, callback) => events.off(name, callback), dispatchEvent: event => events.emit(event.type) },
  });
  return { render(input) { index = 0; exports.useCustomerDisplay(input); while (effects.length) effects.shift()(); }, heartbeat() { for (const callback of timers) callback(); }, unmount() { for (const slot of slots) slot.cleanup?.(); } };
}
const readPublished = () => JSON.parse(entries.get('display:customer:C-1') || 'null');
entries.set('display:customer:C-1', '{broken');
const first = publisher('first');
first.render(cart);
assert.equal(readPublished().items[0].quantity, 2, 'a new till recovers a corrupt transient feed');
first.render({ ...cart, items: [{ name: 'Updated', quantity: 3, total: 225 }] });
assert.equal(readPublished().items[0].quantity, 3, 'cart edits publish immediately');
first.render({ ...cart, view: 'receipt', status: 'PARTIAL' });
const deadline = readPublished().expiresAt;
clock += 10000;
first.heartbeat();
assert.equal(readPublished().expiresAt, deadline, 'heartbeat must not keep the last receipt visible forever');
const second = publisher('second');
second.render(cart);
first.heartbeat();
first.unmount();
assert.equal(readPublished().owner, 'second', 'older tills cannot replace or clear a newer display session');
second.unmount();
assert.equal(readPublished(), null, 'logout clears the guest receipt');
const insecure = publisher();
insecure.render(cart);
assert.ok(readPublished().owner, 'LAN HTTP without randomUUID must not crash the cashier');
insecure.unmount();

const ticket = { orderNumber: 15, orderType: 'takeaway', createdAt: now - 5000, status: 'UNPAID', kitchenStatus: 'preparing', customerName: 'private guest', total: 150 };
assert.equal(collectionTickets([ticket], now)[0].stage, 'preparing');
assert.equal(collectionTickets([{ ...ticket, kitchenStatus: 'ready' }], now)[0].stage, 'ready');
assert.equal(JSON.stringify(collectionTickets([ticket], now)).includes('private'), false);
for (const change of [{ onHold: true }, { completedAt: now }, { status: 'CANCELLED' }, { status: 'REVERSED' }, { status: 'REFUNDED' }, { kitchenStatus: 'served' }, { kitchenStatus: 'closed' }, { orderType: 'delivery' }, { createdAt: now - 13 * 3600000 }, { createdAt: now + 10000 }, { status: 'invalid' }]) {
  assert.deepEqual(collectionTickets([{ ...ticket, ...change }], now), [], JSON.stringify(change));
}
assert.equal(collectionTickets([ticket, ticket], now).length, 1);
assert.equal(collectionTickets([{ ...ticket, createdAt: now - 13 * 3600000, kitchenStatus: 'ready', kitchenStatusChangedAt: now }], now).length, 1, 'recent kitchen work stays visible in the same KDS window');
assert.equal(collectionTickets([{ ...ticket, status: 'REFUNDED', refundStatus: 'PARTIAL' }], now).length, 1);

const require = createRequire(import.meta.url);
const { installPublicDisplays } = require('../electron/public-displays.cjs');
const frame = {};
const main = { isDestroyed: () => false, getBounds: () => ({}), webContents: { mainFrame: frame, getURL: () => 'http://localhost:3000/' } };
const created = [];
class Window extends EventEmitter {
  constructor(options) { super(); this.options = options; this.webContents = new EventEmitter(); this.webContents.setWindowOpenHandler = handler => { this.popup = handler; }; created.push(this); }
  setMenu() {} maximize() {} show() {} focus() {} restore() {} isMinimized() { return false; }
  getBounds() { return this.options; }
  isDestroyed() { return !!this.destroyed; }
  async loadURL(url) { this.url = url; if (this.fail) throw new Error('offline'); }
  destroy() { this.destroyed = true; this.emit('closed'); }
}
let open;
installPublicDisplays({ BrowserWindow: Window, ipcMain: { handle: (_name, handler) => { open = handler; } },
  screen: { getDisplayMatching: bounds => ({ id: bounds.x === 1920 ? 2 : bounds.x === 3200 ? 3 : 1 }), getAllDisplays: () => [{ id: 1 }, { id: 2, workArea: { x: 1920, y: 0, width: 1280, height: 720 } }, { id: 3, workArea: { x: 3200, y: 0, width: 1280, height: 720 } }] }, getMainWindow: () => main });
const event = { sender: main.webContents, senderFrame: frame };
assert.equal((await open({ ...event, sender: {} }, 'customer')).ok, false);
assert.equal((await open({ ...event, senderFrame: {} }, 'customer')).ok, false);
for (const kind of ['__proto__', 'https://other-site/', ['customer']]) assert.equal((await open(event, kind)).ok, false);
assert.equal((await open(event, 'customer')).ok, true);
assert.equal(created[0].url, 'http://localhost:3000/pole');
assert.equal(created[0].options.x, 1920);
assert.equal(created[0].options.webPreferences.sandbox, true);
assert.equal(created[0].options.webPreferences.preload, undefined, 'public windows cannot access staff IPC');
assert.deepEqual(created[0].popup(), { action: 'deny' });
let blocked = false;
created[0].webContents.emit('will-navigate', { preventDefault() { blocked = true; } }, 'https://other-site/');
assert.equal(blocked, true);
await open(event, 'customer');
assert.equal(created.length, 1, 'reuse the same customer window');
await open(event, 'collection');
assert.equal(created[1].url, 'http://localhost:3000/collection');
assert.equal(created[1].options.x, 3200, 'use another free monitor rather than covering the first public display');
created[0].webContents.emit('render-process-gone');
assert.equal(created[0].isDestroyed(), true);
await open(event, 'customer');
assert.equal(created.length, 3, 'a crashed public display can be reopened without restarting the till');
console.log('Public displays passed: privacy, expiry, live kitchen stages, cancellation, IPC authorization, secondary monitor, window reuse.');
