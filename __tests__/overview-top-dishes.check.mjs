import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const pin = process.env.POS_TEST_ADMIN_PIN;
assert.match(pin ?? '', /^\d{6}$/, 'Set POS_TEST_ADMIN_PIN to the local Admin PIN before running this browser check.');
const browser = await chromium.launch({ headless: true });
const errors = [];

async function open(empty = false) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  // Seeded localStorage must stay local: the live sync engine would push it to the
  // cloud and pull other devices' orders back over the empty case.
  await context.route('**/api/sync*', (route) => route.abort());
  await context.route('**/api/orders/sync*', (route) => route.abort());
  await context.addInitScript(empty => {
    // Every fixture line is named after a dish the shipped menu used to carry, which is
    // exactly what PURGE_FLAG in lib/demo-data.ts deletes at boot. This is a fixture, not
    // demo data, so stamp the marker (bump it in the same commit as the flag).
    localStorage.setItem('pos:demo-purged-v4', '1');
    // The card ranks only dishes the venue sells (pos:catalog-products), so the seeded
    // menu must list every dish the scenario exercises — the cancelled and out-of-window
    // ones included, so their exclusion tests the window and status, not the catalog.
    localStorage.setItem('pos:catalog-products', JSON.stringify(
      ['Chicken Tikka', 'Zinger Burger', 'Nuggets', 'Regular Fries', 'Creamy Pasta', 'Kabab Roll', 'Older dish', 'Outside dish', 'Cancelled dish'].map((name, i) => ({ id: i + 1, name, category: 'test', price: 100 })),
    ));
    const names = ['Chicken Tikka', 'Zinger Burger', 'Nuggets', 'Regular Fries', 'Creamy Pasta', 'Kabab Roll'];
    let seq = 0;
    const line = (name, total = 100, variant) => ({
      id: `line-${(seq += 1)}`, name: variant ? `${name} ${variant}` : name, productName: name,
      variant, price: 100, quantity: total / 100, total,
    });
    const base = { timestamp: '11/11/2026', subtotal: 100, total: 100, cash: 100, online: 0, card: 0, credit: 0, change: 0, status: 'PAID', paymentMethod: 'cash', orderType: 'dine-in' };
    const at = (iso) => Date.parse(iso);
    const orders = empty ? [] : Array.from({ length: 6 }, (_, i) => ({ ...base, id: `dish-${i}`, orderNumber: i + 1, tokenNumber: i + 1, createdAt: at('2026-11-11T12:00:00Z'), items: names.slice(0, 6 - i).map(name => line(name)) }));
    if (!empty) {
      // One ticket, three ways the same dish can be written: folded under one name, counted once.
      orders[0].items.push(line('Chicken Tikka', 200, 'Large'));
      orders[0].items.push(line('Regular Fries', 100, 'Large'), line('Regular Fries', 100, 'Small'));
      orders.push({ ...base, id: 'cancelled', createdAt: at('2026-11-11T12:00:00Z'), status: 'CANCELLED', items: [line('Cancelled dish', 9000)] });
      // Two tickets on 25 Oct: inside the 30-day window, outside the 7-day one, and tied with
      // Creamy Pasta on tickets so only revenue separates them.
      orders.push({ ...base, id: 'older', createdAt: at('2026-10-25T12:00:00Z'), items: [line('Older dish', 300)] });
      orders.push({ ...base, id: 'older-2', createdAt: at('2026-10-25T13:00:00Z'), items: [line('Older dish', 300)] });
      orders.push({ ...base, id: 'outside', createdAt: at('2026-08-01T12:00:00Z'), items: [line('Outside dish', 300)] });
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
  const card = page.locator('[data-slot="card"]').filter({ hasText: 'Top Selling Dishes' }).first();
  await card.waitFor({ timeout: 30000 });
  return { context, page, card };
}

async function rows(card) {
  return card.evaluate(el => Array.from(el.querySelectorAll('li'), (li) => {
    const spans = Array.from(li.querySelectorAll('span'));
    const paras = Array.from(li.querySelectorAll('p'));
    return { rank: spans[0]?.textContent, name: paras[0]?.textContent, sub: paras[2]?.textContent, tickets: paras[1]?.textContent, money: spans[1]?.textContent };
  }));
}

/** The board's tiered row keeps its cards level; this is the parity contract the flat board used to
 *  assert against a sibling tile, retargeted to the three tile wrappers of the overview-menu grid. */
const tierHeights = (card) => card.evaluate(el => Array.from(el.closest('[data-overview-grid="overview-menu"]').children, child => Math.round(child.getBoundingClientRect().height)));
const period = async (view, label) => {
  await view.page.locator('[aria-label="Filter by period"]').click();
  await view.page.getByRole('option', { name: label, exact: true }).click();
  await view.page.waitForTimeout(1500);
};

try {
  const full = await open();
  await period(full, 'Last 7 Days');

  const heights = await tierHeights(full.card);
  assert.equal(heights.length, 4, 'the menu tier is the dishes, the insights, the cash position and the channel mix');
  assert.ok(Math.max(...heights) - Math.min(...heights) < 1, `menu cards are level (${heights.join('/')})`);

  const week = await rows(full.card);
  assert.deepEqual(week.map(r => r.rank), ['1', '2', '3', '4', '5'], 'the rank column is the render order');
  assert.deepEqual(week.map(r => r.name), ['Chicken Tikka', 'Zinger Burger', 'Nuggets', 'Regular Fries', 'Creamy Pasta']);
  assert.ok(!week.some(r => r.name.includes('Large')), 'a variant is not its own dish');
  assert.deepEqual(week.map(r => r.tickets), ['6 Orders', '5 Orders', '4 Orders', '3 Orders', '2 Orders']);
  assert.deepEqual(week.map(r => r.money), ['Rs 800', 'Rs 500', 'Rs 400', 'Rs 500', 'Rs 200']);
  // Five lines of Fries on three tickets: the count is "how many tables ordered it", the money is
  // every line's total. Both are true of the same rows, which is the whole point of the card.
  assert.equal(week[3].tickets, '3 Orders', 'five lines across three tickets is still three orders');
  assert.equal(week[3].sub, 'Large · Small', 'a dish with two sizes names both');
  assert.equal(week[0].sub, undefined, 'a single size needs no sub-line');

  assert.equal(await full.card.locator('img').count(), 0, 'no photography the item record does not carry');
  assert.ok(!(await full.card.innerText()).includes('Cancelled dish'), 'a cancelled ticket never sells a dish');
  assert.ok(!(await full.card.innerText()).includes('Outside dish'), 'a ticket outside the window stays out');
  assert.ok(!(await full.card.innerText()).includes('Older dish'), 'the 7-day window has not reached 25 Oct');

  const geometry = await full.card.evaluate(el => {
    const grid = el.closest('[data-overview-grid="overview-menu"]');
    const insights = Array.from(grid.children).find(e => e.textContent.includes('Business Insights'));
    const a = el.getBoundingClientRect(), b = insights.getBoundingClientRect();
    return { x: a.x, width: a.width, insightsX: b.x, top: a.top };
  });
  assert.ok(geometry.x < geometry.insightsX, 'the dishes read before the insights');
  assert.ok(geometry.width > 200, 'and get a real column, not a sliver');
  if (process.env.POS_TEST_SCREENSHOT) await full.card.screenshot({ path: process.env.POS_TEST_SCREENSHOT });

  await full.page.evaluate(() => {
    window.__nav = [];
    window.addEventListener('pos:navigate', (event) => window.__nav.push(event.detail));
  });
  await full.card.getByRole('button', { name: 'Menu engineering' }).click();
  assert.deepEqual(await full.page.evaluate(() => window.__nav), [{ tab: 'menu-engineering' }], 'the card hands the write to the tab it links');

  const wide = await open();
  await period(wide, 'Last 30 Days');
  const month = await rows(wide.card);
  assert.equal(month.length, 5, 'the card stays a top five, whatever the window');
  assert.ok(month.some(r => r.name === 'Older dish'), 'a dish inside the wider window joins the ranking');
  assert.deepEqual(month.slice(0, 3).map(r => r.name), week.slice(0, 3).map(r => r.name), 'the leaders do not reshuffle');
  assert.ok(!(await wide.card.innerText()).includes('Cancelled dish'));
  assert.ok(!(await wide.card.innerText()).includes('Outside dish'), '1 Aug is older than every range the filter offers');

  for (const width of [768, 390]) {
    await wide.page.setViewportSize({ width, height: 1000 });
    await wide.page.waitForTimeout(700);
    assert.ok(await wide.card.evaluate(el => el.getBoundingClientRect().right <= innerWidth + 0.5), `no overflow at ${width}px`);
  }
  await wide.context.close();

  const empty = await open(true);
  assert.equal(await empty.card.locator('li').count(), 0);
  assert.ok((await empty.card.innerText()).includes('No dishes ordered'));
  assert.ok((await empty.card.innerText()).includes('By tickets'), 'an empty card still says how it would rank');
  // The row is content-driven, so an empty tier is shorter than a populated one — that is honest,
  // not a regression. What must survive is that the three cards still share one height and that an
  // empty card keeps its header and message instead of collapsing to a strip.
  const emptyHeights = await tierHeights(empty.card);
  assert.ok(Math.max(...emptyHeights) - Math.min(...emptyHeights) < 1, `the empty row is still level (${emptyHeights.join('/')})`);
  assert.ok(emptyHeights.every((h) => h > 120), `no card collapses when there is nothing to show (${emptyHeights.join('/')})`);
  await empty.context.close();
  assert.deepEqual(errors, []);
  console.log('Top dishes: ranking by tickets, variant folding, line totals, window exclusion, cancellation, deep link, empty state and responsive placement passed.');
} finally {
  await browser.close();
}
