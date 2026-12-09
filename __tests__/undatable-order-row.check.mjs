import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const pin = process.env.POS_TEST_ADMIN_PIN;
assert.match(pin ?? '', /^\d{6}$/, 'Set POS_TEST_ADMIN_PIN to the local Admin PIN before running this browser check.');

// One ticket whose `createdAt` is not a real instant used to blank the whole board:
// `Intl.formatToParts` and `toISOString` both raise `RangeError: Invalid time value`
// on an Invalid Date. Such a row can arrive from a restored backup or an older build,
// and the store parses rows without validating them, so every reader has to skip it.
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  // Seeded localStorage must stay local: the live sync engine would push it to the
  // cloud and pull other devices' orders back over the fixture.
  await context.route('**/api/sync*', (route) => route.abort());
  await context.route('**/api/orders/sync*', (route) => route.abort());
  await context.addInitScript(() => {
    localStorage.setItem('pos:demo-purged-v4', '1');
    const now = new Date().setHours(13, 0, 0, 0);
    const line = { id: 'l1', name: 'Pizza', category: 'Pizza', price: 500, quantity: 1, total: 500 };
    const base = {
      timestamp: new Date(now).toLocaleString(), subtotal: 500, total: 500, cash: 500, online: 0, card: 0,
      credit: 0, change: 0, status: 'PAID', paymentMethod: 'cash', orderType: 'dine-in', items: [line],
    };
    localStorage.setItem('pos:orders', JSON.stringify([
      { ...base, id: 'good-a', createdAt: now, orderNumber: 9001, tokenNumber: 1 },
      { ...base, id: 'good-b', createdAt: now - 3_600_000, orderNumber: 9002, tokenNumber: 2 },
      // Omitting the key and holding an unparseable string are the two shapes seen.
      { ...base, id: 'missing-created', orderNumber: 9003, tokenNumber: 3 },
      { ...base, id: 'string-created', createdAt: 'yesterday', orderNumber: 9004, tokenNumber: 4 },
    ]));
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  // Frozen one hour after the fixtures' 13:00 ticket so the board's window holds either way.
  await page.clock.setFixedTime(new Date(new Date().setHours(14, 0, 0, 0)));
  await page.goto(process.env.POS_TEST_URL ?? 'http://localhost:3000/', { timeout: 120000 });
  await page.waitForTimeout(3000);
  await page.getByRole('button', { name: 'Admin', exact: true }).click();
  await page.locator('input[maxlength="1"]').first().click();
  await page.keyboard.type(pin, { delay: 90 });
  await page.waitForTimeout(9000);

  const money = page.locator('[data-overview-tier="money"]').first();
  await money.waitFor({ timeout: 30000 });
  const text = await money.evaluate((el) => el.innerText.replace(/\s+/g, ' ').trim());
  assert.equal(await page.locator('[data-nextjs-dialog]').count(), 0, 'the board threw into an error overlay');
  assert.deepEqual(errors, [], `page errors: ${errors.join(' | ')}`);
  // 2 not 4: the undatable rows are skipped rather than counted or invented a day for.
  assert.match(text, /Tickets 2\b/, text);
  assert.match(text, /Rs 1K/, text);
  console.log('undatable-order-row: board renders, 2 of 4 tickets counted, no RangeError');
} finally {
  await browser.close();
}
