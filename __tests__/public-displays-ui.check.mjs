// All writes below live in a disposable headless browser context, never the till.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
const origin = process.env.POS_TEST_URL || 'http://localhost:3000';
const executablePath = [chromium.executablePath(), 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(file => fs.existsSync(file));
assert.ok(executablePath, 'A local Chromium browser is required for the isolated UI check');
const browser = await chromium.launch({ executablePath, headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 360, height: 640 } });
  await context.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  const customer = await context.newPage();
  const errors = [];
  customer.on('pageerror', error => errors.push(error.message));
  await customer.goto(origin + '/pole', { waitUntil: 'networkidle' });
  await customer.getByRole('heading', { name: 'Welcome', exact: true }).waitFor();
  assert.deepEqual(await customer.evaluate(() => Object.keys(localStorage).filter(key => /^(pos:|rms:)/.test(key))), [], 'public routes must not create business data');
  assert.equal(await customer.getByRole('button', { name: /Log|Theme|Launch POS/i }).count(), 0);
  const publisher = await context.newPage();
  await publisher.goto(origin + '/pole', { waitUntil: 'networkidle' });
  const set = (key, value) => publisher.evaluate(([key, value]) => localStorage.setItem(key, JSON.stringify(value)), [key, value]);
  const bill = { version: 1, owner: 'isolated-test', updatedAt: Date.now(), expiresAt: null, view: 'cart', currency: 'PKR', subtotal: 150, discount: 10, tax: 7, service: 0, total: 147, items: [{ name: 'Checkout item', quantity: 2, total: 150 }], customerPhone: 'PRIVATE-CONTACT' };
  await set('display:customer:C-1', bill);
  await customer.getByText('Checkout item', { exact: false }).waitFor();
  assert.equal((await customer.locator('body').innerText()).includes('PRIVATE-CONTACT'), false);
  assert.match(await customer.locator('footer').innerText(), /147/);
  await set('display:customer:C-1', { ...bill, view: 'receipt', status: 'PARTIAL', expiresAt: Date.now() + 20000 });
  await customer.getByText('Partial payment recorded.', { exact: false }).waitFor();
  assert.equal(await customer.getByText('Payment recorded. Thank you!', { exact: true }).count(), 0);
  await set('display:customer:C-1', { ...bill, view: 'receipt', status: 'PAID', expiresAt: Date.now() + 20000 });
  await customer.getByText('Payment recorded. Thank you!', { exact: true }).waitFor();
  for (const viewport of [{ width: 360, height: 640 }, { width: 1280, height: 720 }]) {
    await customer.setViewportSize(viewport);
    assert.equal(await customer.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'customer screen must not overflow horizontally');
  }
  await set('display:customer:C-1', { ...bill, updatedAt: Date.now() - 40000 });
  await customer.getByRole('heading', { name: 'Welcome', exact: true }).waitFor();
  await publisher.evaluate(() => localStorage.setItem('display:customer:C-1', '{broken'));
  await customer.getByText('Display unavailable — ask your cashier', { exact: true }).waitFor();
  const collection = await context.newPage();
  collection.on('pageerror', error => errors.push(error.message));
  await collection.goto(origin + '/collection', { waitUntil: 'networkidle' });
  const ticket = { orderNumber: 7301, orderType: 'takeaway', createdAt: Date.now(), status: 'UNPAID', kitchenStatus: 'preparing', customerName: 'PRIVATE-GUEST' };
  await set('pos:orders', [ticket]);
  await collection.getByRole('region', { name: 'Preparing', exact: true }).getByText('#7301', { exact: true }).waitFor();
  await set('pos:orders', [{ ...ticket, kitchenStatus: 'ready' }]);
  await collection.getByRole('region', { name: 'Ready for collection', exact: true }).getByText('#7301', { exact: true }).waitFor();
  assert.equal((await collection.locator('body').innerText()).includes('PRIVATE-GUEST'), false);
  await set('pos:orders', [{ ...ticket, kitchenStatus: 'served' }]);
  await collection.getByText('#7301', { exact: true }).waitFor({ state: 'detached' });
  for (const viewport of [{ width: 360, height: 640 }, { width: 1280, height: 720 }]) {
    await collection.setViewportSize(viewport);
    assert.equal(await collection.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, 'collection screen must not overflow horizontally');
  }
  assert.deepEqual(errors, []);
  console.log('Display UI passed: empty/read-only startup, live cross-window updates, payment states, privacy, stale data, kitchen transitions and narrow/wide layouts.');
} finally { await browser.close(); }
