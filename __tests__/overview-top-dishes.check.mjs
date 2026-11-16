import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const pin = process.env.POS_TEST_ADMIN_PIN;
assert.match(pin ?? '', /^\d{6}$/);
const browser = await chromium.launch({ headless: true });
const errors = [];
async function open(empty = false) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(empty => {
    const names = ['Chicken Tikka', 'Zinger Burger', 'Nuggets', 'Regular Fries', 'Creamy Pasta', 'Kabab Roll'];
    const line = (name, total = 100) => ({ id: name, name, productName: name, price: 100, quantity: total / 100, total });
    const base = { timestamp: '11/11/2026', subtotal: 100, total: 100, cash: 100, online: 0, card: 0, credit: 0, change: 0, status: 'PAID', paymentMethod: 'cash', orderType: 'dine-in' };
    const orders = empty ? [] : Array.from({ length: 6 }, (_, i) => ({ ...base, id: `dish-${i}`, orderNumber: i + 1, tokenNumber: i + 1, createdAt: Date.parse('2026-11-11T12:00:00Z'), items: names.slice(0, 6 - i).map(name => line(name)) }));
    if (!empty) {
      orders[0].items.push({ ...line(names[0], 200), name: 'Chicken Tikka Large', variant: 'Large' });
      orders.push({ ...base, id: 'cancelled', createdAt: Date.parse('2026-11-11T12:00:00Z'), status: 'CANCELLED', items: [line('Cancelled dish', 9000)] });
      orders.push({ ...base, id: 'older', createdAt: Date.parse('2026-10-25T12:00:00Z'), items: [line('Older dish', 300)] });
      orders.push({ ...base, id: 'outside', createdAt: Date.parse('2026-08-01T12:00:00Z'), items: [line('Outside dish', 300)] });
    }
    localStorage.setItem('pos:orders', JSON.stringify(orders));
  }, empty);
  const page = await context.newPage();
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-11-11T12:00:00Z'));
  await page.goto(process.env.POS_TEST_URL ?? 'http://localhost:3000/', { timeout: 120000 });
  await page.waitForTimeout(3000);
  await page.getByRole('button', { name: /admin/i }).first().click();
  await page.waitForTimeout(1200);
  for (let i = 0; i < pin.length; i++) await page.locator('input[maxlength="1"]').nth(i).fill(pin[i]);
  await page.waitForTimeout(6000);
  const card = page.locator('[data-slot="card"]').filter({ hasText: 'Top Selling Dishes' });
  await card.waitFor({ timeout: 30000 });
  return { context, page, card };
}
async function cardHeights(card) {
  return card.evaluate(el => Array.from(el.parentElement.children, child => child.getBoundingClientRect().height));
}

try {
  const full = await open();
  await full.page.locator('[aria-label="Filter by period"]').click();
  await full.page.getByRole('option', { name: 'Last 7 Days', exact: true }).click();
  await full.page.waitForTimeout(1500);
  const populatedHeights = await cardHeights(full.card);
  assert.deepEqual(populatedHeights.slice(0, 8), Array(8).fill(110));
  assert.equal(populatedHeights.at(-1), 242);
  assert.equal(await full.card.locator('li').count(), 5);
  assert.deepEqual(await full.card.locator('li p:first-child').allTextContents(), ['Chicken Tikka', 'Zinger Burger', 'Nuggets', 'Regular Fries', 'Creamy Pasta']);
  assert.deepEqual(await full.card.locator('li p:last-child').allTextContents(), ['6 Orders', '5 Orders', '4 Orders', '3 Orders', '2 Orders']);
  assert.deepEqual(await full.card.locator('li > span:last-child').allTextContents(), ['Rs 800', 'Rs 500', 'Rs 400', 'Rs 300', 'Rs 200']);
  assert.equal(await full.card.locator('img').count(), 5);
  assert.ok(await full.card.locator('img').evaluateAll(images => images.every(img => img.complete && img.naturalWidth > 0)));
  const geometry = await full.card.evaluate(el => {
    const channels = Array.from(el.parentElement.children).find(e => e.classList.contains('grid-cols-3'));
    const a = el.getBoundingClientRect(), b = channels.getBoundingClientRect();
    return { x: a.x, width: a.width, top: a.top, channelX: b.x, channelWidth: b.width, channelBottom: b.bottom };
  });
  assert.ok(Math.abs(geometry.x - geometry.channelX) < 0.1);
  assert.ok(Math.abs(geometry.width - geometry.channelWidth) < 0.1);
  assert.ok(geometry.top > geometry.channelBottom);
  if (process.env.POS_TEST_SCREENSHOT) await full.card.screenshot({ path: process.env.POS_TEST_SCREENSHOT });
  await full.card.getByRole('button', { name: 'View All' }).click();
  assert.equal(await full.card.locator('li').count(), 6);
  assert.equal(await full.card.locator('li').last().locator('p:last-child').textContent(), '1 Order');
  await full.card.getByRole('button', { name: 'Show Less' }).click();
  assert.equal(await full.card.locator('li').count(), 5);
  await full.page.locator('[aria-label="Filter by period"]').click();
  await full.page.getByRole('option', { name: 'Last 30 Days', exact: true }).click();
  await full.page.waitForTimeout(1200);
  await full.card.getByRole('button', { name: 'View All' }).click();
  assert.equal(await full.card.locator('li').count(), 7);
  assert.deepEqual(await cardHeights(full.card), populatedHeights);
  assert.ok(await full.card.locator('[data-slot="card-content"]').evaluate(el => el.scrollHeight > el.clientHeight));
  assert.ok((await full.card.textContent()).includes('Older dish'));
  assert.ok(!(await full.card.textContent()).includes('Cancelled dish'));
  assert.ok(!(await full.card.textContent()).includes('Outside dish'));
  for (const width of [768, 390]) {
    await full.page.setViewportSize({ width, height: 1000 });
    await full.page.waitForTimeout(700);
    assert.ok(await full.card.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
  }
  await full.context.close();
  const empty = await open(true);
  assert.deepEqual(await cardHeights(empty.card), populatedHeights);
  assert.equal(await empty.card.locator('li').count(), 0);
  assert.ok((await empty.card.textContent()).includes('No dishes ordered in this period'));
  await empty.card.getByRole('button', { name: 'View All' }).click();
  assert.equal(await empty.card.locator('li').count(), 0);
  await empty.context.close();
  assert.deepEqual(errors, []);
  console.log('Top dishes: ranking, distinct tickets, variant grouping, line totals, photos, expansion, periods, cancellation, empty state and responsive placement passed.');
  console.log(geometry);
} finally {
  await browser.close();
}
