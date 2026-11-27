import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const pin = process.env.POS_TEST_ADMIN_PIN;
assert.match(pin ?? '', /^\d{6}$/, 'Set POS_TEST_ADMIN_PIN to the local Admin PIN before running this browser check.');
const browser = await chromium.launch({ headless: true });
const errors = [];

async function openOverview(historyDays, now = '2026-11-11T12:00:00Z', unit = 1000) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'America/New_York' });
  await context.addInitScript(({ historyDays, now, unit }) => {
    const orders = [];
    const expenses = [];
    for (let i = 0; i < historyDays; i++) {
      const date = new Date(now);
      date.setHours(12, 0, 0, 0);
      date.setDate(date.getDate() - i);
      const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
      const total = (i >= 7 && i <= 13 ? 2 : 1) * unit;
      orders.push({ id: `window-check-${i}`, createdAt: date.getTime(), timestamp: date.toLocaleString(), orderNumber: i + 1, tokenNumber: i + 1, items: [], subtotal: total, total, cash: total, online: 0, card: 0, credit: 0, change: 0, status: 'PAID', paymentMethod: 'cash', orderType: 'dine-in' });
      expenses.push({ id: `window-cost-${i}`, date: day, amount: unit / 10, category: 'Utilities', description: 'Isolated window test', paymentMethod: 'cash', approvedBy: '', vendor: '', status: 'Paid' });
    }
    localStorage.setItem('pos:orders', JSON.stringify(orders));
    localStorage.setItem('pos:inventory-state-v2', JSON.stringify({ expenses }));
  }, { historyDays, now, unit });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.setFixedTime(new Date(now));
  const chart = page.locator('[data-slot="card"]').filter({ hasText: 'Financial Overview' });
  // The dev server intermittently serves a blank first paint, so the whole
  // login walk is retried rather than diagnosed from one empty read.
  for (let attempt = 0; attempt < 4; attempt++) {
    await page.goto(process.env.POS_TEST_URL ?? 'http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForTimeout(3500);
    const admin = page.getByRole('button', { name: /admin/i }).first();
    if (!(await admin.count())) continue;
    await admin.click();
    await page.waitForTimeout(1500);
    await page.locator('input[maxlength="1"]').first().click();
    await page.keyboard.type(pin, { delay: 110 });
    await page.waitForTimeout(6000);
    if (await chart.count()) break;
  }
  await chart.waitFor({ timeout: 20000 });
  return { context, page, chart };
}

/** The eight tiles, read by their own label so a reorder inside the strip fails loudly instead of
 *  silently comparing the wrong column. Inside a StatCard the label is the `p` in the header row,
 *  then the value and the caption are its two direct `p` children; a linked tile is the same card
 *  one level deeper, inside the button that raises `pos:navigate`. */
async function kpis(page) {
  return page.locator('[data-overview="money-strip"]').evaluate(el => Object.fromEntries(
    Array.from(el.children, (tile) => {
      const card = tile.matches('div') ? tile : tile.querySelector(':scope > div');
      const label = card.querySelector(':scope > div > p').textContent;
      const [value, hint] = Array.from(card.querySelectorAll(':scope > p'));
      return [label, { value: value.textContent, hint: hint?.textContent, delta: card.querySelector(':scope > div > span')?.textContent }];
    }),
  ));
}

async function checkPeriod(view, label, count, dates, sales) {
  const { page, chart } = view;
  await page.locator('[aria-label="Filter by period"]').click();
  await page.getByRole('option', { name: label, exact: true }).click();
  await page.waitForTimeout(2200);
  assert.equal(await chart.locator('.recharts-line-dots circle').count(), count, label);
  const titleRange = chart.locator('[data-slot="card-title"] span');
  assert.equal(await titleRange.count(), dates ? 1 : 0, label);
  if (dates) {
    assert.equal(await titleRange.innerText(), dates, label);
    assert.equal(await titleRange.evaluate(el => getComputedStyle(el).color), 'oklch(0.577 0.245 27.325)', label);
  }
  const axis = await chart.evaluate(el => ({
    labels: Array.from(el.querySelectorAll('svg.recharts-surface text')).map(t => ({ text: t.textContent, x: Number(t.getAttribute('x')) })),
    points: Array.from(el.querySelectorAll('.recharts-line-dots circle')).map(c => Number(c.getAttribute('cx'))),
  }));
  assert.ok(axis.labels.length > 0, label);
  for (const tick of axis.labels) {
    assert.match(tick.text, /^\d{2}$/, label);
    assert.ok(axis.points.some(x => Math.abs(x - tick.x) < 0.1), `${label}: label must align with a data point`);
  }
  const strip = await kpis(page);
  assert.deepEqual(Object.keys(strip), ['Sales', 'Discounts', 'Collected', 'On account', 'Expenses', 'Net position', 'Avg order value', 'Tickets'], label);
  assert.equal(strip['Sales'].value, sales, label);
  assert.equal(strip['Tickets'].value, String(count), label);
  assert.equal(strip['Collected'].value, sales, `${label}: every ticket is settled in cash, so collected equals gross`);
  assert.equal(strip['Sales'].hint, `${label.replace(/^Last /, '')} · less Rs 0`, label);
  assert.equal(strip['Tickets'].hint, 'cancelled excluded', label);
  assert.equal(strip['Net position'].hint, 'collected − expenses, not profit', label);
  assert.equal(strip['Avg order value'].hint, 'gross ÷ tickets — no covers field', label);
  assert.deepEqual(await page.locator('[data-overview-grid="needs"] .grid.grid-cols-3 > [data-slot="card"] > span.tabular-nums').allTextContents(), [String(count).padStart(2, '0'), '00', '00'], label);
  if (label === 'Last 7 Days') assert.equal(strip['Sales'].delta, '-50%', label);
  console.log(`ok - ${label}: ${count} days ${dates ?? ''}`);
}

try {
  const full = await openOverview(100);
  assert.deepEqual(
    await full.page.locator('[data-overview="money-strip"]').evaluate(el => Array.from(el.children, (tile) => {
      const card = tile.matches('div') ? tile : tile.querySelector(':scope > div');
      return Math.round(card.getBoundingClientRect().height);
    })),
    Array(8).fill(110),
    'the money strip is one even band of tiles, linked or not',
  );
  await checkPeriod(full, 'Last 7 Days', 7, '(05 Nov - 11 Nov)', 'Rs 7K');
  assert.deepEqual(await full.chart.locator('svg.recharts-surface text').allTextContents(), ['05', '06', '07', '08', '09', '10', '11']);
  await checkPeriod(full, 'Last 30 Days', 30, '(13 Oct - 11 Nov)', 'Rs 37K');
  assert.equal(await full.chart.locator('svg.recharts-surface text').count(), 30);
  await checkPeriod(full, 'Last 60 Days', 60, '(13 Sept - 11 Nov)', 'Rs 67K');
  await checkPeriod(full, 'Last 90 Days', 90, '(14 Aug - 11 Nov)', 'Rs 97K');
  await checkPeriod(full, 'Today', 1, null, 'Rs 1K');
  await checkPeriod(full, 'Yesterday', 1, null, 'Rs 1K');
  await full.context.close();

  const rolling = await openOverview(14);
  await checkPeriod(rolling, 'Last 14 Days', 14, '(29 Oct - 11 Nov)', 'Rs 21K');
  await rolling.context.close();

  const yearEnd = await openOverview(100, '2027-01-03T12:00:00Z');
  await checkPeriod(yearEnd, 'Last 7 Days', 7, '(28 Dec - 03 Jan)', 'Rs 7K');
  await yearEnd.context.close();

  const empty = await openOverview(0);
  // A period with nothing on either scale no longer draws a one-point line pretending to be a
  // trend: the card says the period is empty instead. The header and the money stay, the plot goes.
  assert.equal(await empty.chart.locator('.recharts-line-dots circle').count(), 0, 'an empty period draws no trend line');
  assert.ok((await empty.chart.innerText()).includes('No sales and no expenses in this period'));
  assert.equal(await empty.chart.locator('[data-slot="card-title"]').innerText(), 'Financial Overview');
  assert.ok(!(await empty.chart.innerHTML()).includes('NaN'));

  const millions = await openOverview(7, '2026-11-11T12:00:00Z', 1_000_000);
  const bigMoney = await kpis(millions.page);
  assert.deepEqual(
    ['Sales', 'Discounts', 'Collected', 'On account', 'Expenses'].map((k) => bigMoney[k].value),
    ['Rs 7M', 'Rs 0', 'Rs 7M', 'Rs 0', 'Rs 700K'],
  );
  assert.equal(bigMoney['Net position'].value, 'Rs 6.3M', 'collected less expenses');
  await millions.context.close();

  const hundreds = await openOverview(1, '2026-11-11T12:00:00Z', 999);
  assert.equal((await kpis(hundreds.page))['Sales'].value, 'Rs 999');
  await hundreds.context.close();

  assert.deepEqual(errors, []);
  console.log('Overview date windows, prior comparison, compact K/M money, DST, year boundary, and empty state passed.');
} finally {
  await browser.close();
}
