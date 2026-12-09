import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const pin = process.env.POS_TEST_ADMIN_PIN;
assert.match(pin ?? '', /^\d{6}$/, 'Set POS_TEST_ADMIN_PIN to the local Admin PIN.');
const browser = await chromium.launch({ headless: true });
const errors = [];

async function openOverview(empty = false) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  // Seeded localStorage must stay local: the live sync engine would push it to the
  // cloud and pull other devices' orders back over the empty case.
  await context.route('**/api/sync*', (route) => route.abort());
  await context.route('**/api/orders/sync*', (route) => route.abort());
  await context.addInitScript(empty => {
    const stages = ['served', 'closed', 'kitchen', 'preparing', 'new', 'ready', undefined, 'closed', 'preparing'];
    const orders = empty ? [] : stages.map((stage, index) => ({
      id: `status-check-${index}`, createdAt: Date.parse('2026-11-11T12:00:00Z'),
      timestamp: '11/11/2026', orderNumber: index + 1, tokenNumber: index + 1,
      items: [], subtotal: 100, total: 100, cash: 100, online: 0, card: 0, credit: 0, change: 0,
      status: index >= 7 ? 'CANCELLED' : 'PAID', paymentMethod: 'cash', orderType: 'dine-in', kitchenStatus: stage,
    }));
    if (!empty) orders.push(
      { ...orders[0], id: 'older-status-check', createdAt: Date.parse('2026-10-25T12:00:00Z') },
      { ...orders[0], id: 'outside-status-check', createdAt: Date.parse('2026-08-01T12:00:00Z') },
    );
    localStorage.setItem('pos:orders', JSON.stringify(orders));
  }, empty);
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.setFixedTime(new Date('2026-11-11T12:00:00Z'));
  await page.goto(process.env.POS_TEST_URL ?? 'http://localhost:3000/', { timeout: 120000 });
  await page.waitForTimeout(3000);
  await page.getByRole('button', { name: /admin/i }).first().click();
  await page.waitForTimeout(1200);
  for (let i = 0; i < pin.length; i++) await page.locator('input[maxlength="1"]').nth(i).fill(pin[i]);
  await page.waitForTimeout(6000);
  const card = page.locator('[data-slot="card"]').filter({ hasText: 'Order Status' });
  await card.waitFor({ timeout: 30000 });
  return { context, page, card };
}

async function checkTiles(card, expected) {
  const tiles = card.locator('.grid.grid-cols-4 > div');
  assert.equal(await tiles.count(), 4);
  assert.deepEqual(await tiles.locator('span.text-black.tabular-nums').allTextContents(), expected.counts);
  assert.deepEqual(await tiles.locator('span.text-black.font-semibold').allTextContents(), ['Completed', 'Preparing', 'Pending', 'Cancelled']);
  assert.deepEqual(await tiles.locator('span.flex').allTextContents(), expected.percentages);
}

try {
  const full = await openOverview();
  await full.page.locator('[aria-label="Filter by period"]').click();
  await full.page.getByRole('option', { name: 'Last 7 Days', exact: true }).click();
  await full.page.waitForTimeout(2200);
  await checkTiles(full.card, { counts: ['2', '2', '3', '2'], percentages: ['22%', '22%', '33%', '22%'] });
  assert.equal(await full.card.locator('svg path').count(), 5);
  if (process.env.POS_TEST_SCREENSHOT) await full.card.screenshot({ path: process.env.POS_TEST_SCREENSHOT });
  // The service cards and the storage dial share the overview-main grid under the money
  // tier, so the old tier-separation claim becomes: same row as the dial, one height,
  // and the whole grid below the money strip.
  const placement = await full.card.evaluate((e) => {
    const grid = e.closest('[data-overview-grid="overview-main"]');
    const storage = Array.from(grid.querySelectorAll('[data-slot="card"]')).find(el => el.textContent.includes('Data Storage'));
    const money = document.querySelector('[data-overview-tier="money"]');
    const r = e.getBoundingClientRect(), s = storage.getBoundingClientRect(), m = money.getBoundingClientRect();
    return { top: r.top, height: r.height, storageTop: s.top, storageHeight: s.height, moneyBottom: m.bottom, gridTop: grid.getBoundingClientRect().top };
  });
  assert.ok(Math.abs(placement.top - placement.storageTop) < 0.1, 'shares its row with the storage dial');
  assert.ok(Math.abs(placement.height - placement.storageHeight) < 0.1, 'the row is one height');
  assert.ok(placement.gridTop > placement.moneyBottom, 'service state sits below the money on purpose');
  await full.page.locator('[aria-label="Filter by period"]').click();
  await full.page.getByRole('option', { name: 'Last 30 Days', exact: true }).click();
  await full.page.waitForTimeout(2200);
  await checkTiles(full.card, { counts: ['3', '2', '3', '2'], percentages: ['30%', '20%', '30%', '20%'] });
  await full.page.setViewportSize({ width: 768, height: 1000 });
  await full.page.waitForTimeout(1000);
  assert.ok(await full.card.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
  await full.context.close();

  const empty = await openOverview(true);
  await checkTiles(empty.card, { counts: ['0', '0', '0', '0'], percentages: ['0%', '0%', '0%', '0%'] });
  assert.equal(await empty.card.locator('svg path').count(), 1);
  assert.ok(!(await empty.card.innerHTML()).includes('NaN'));
  await empty.context.close();
  assert.deepEqual(errors, []);
  console.log('Order Status: live stages, cancellation priority, filters, placement, responsive layout, and empty state passed.');
} finally {
  await browser.close();
}
