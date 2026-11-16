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
  const stats = await chart.evaluate(el => Array.from(el.parentElement.children).slice(0, 8).map(card => ({ value: card.querySelector(':scope > p')?.textContent, delta: card.querySelector(':scope > div > span')?.textContent })));
  assert.equal(stats[0].value, sales, label);
  assert.equal(stats[1].value, String(count), label);
  assert.equal(stats[3].value, ({ 1: 'Rs 100', 7: 'Rs 700', 14: 'Rs 1.4K', 30: 'Rs 3K', 60: 'Rs 6K', 90: 'Rs 9K' })[count], label);
  const salesHint = await chart.evaluate(el => el.parentElement.children[0].querySelectorAll(':scope > p')[1].textContent);
  assert.equal(salesHint, `${label.replace(/^Last /, '')} · less Rs 0`);
  assert.deepEqual(await page.locator('div.grid.grid-cols-3.self-start > [data-slot="card"] > span.tabular-nums').allTextContents(), [String(count).padStart(2, '0'), '00', '00']);
  if (label === 'Last 7 Days') assert.equal(stats[0].delta, '-50%');
  console.log(`ok - ${label}: ${count} days ${dates ?? ''}`);
}

try {
  const full = await openOverview(100);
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
  assert.equal(await empty.chart.locator('.recharts-line-dots circle').count(), 1);
  assert.equal(await empty.chart.locator('[data-slot="card-title"]').innerText(), 'Financial Overview');
  assert.ok(!(await empty.chart.innerHTML()).includes('NaN'));

  const millions = await openOverview(7, '2026-11-11T12:00:00Z', 1_000_000);
  const money = await millions.chart.evaluate(el => Array.from(el.parentElement.children).slice(0, 5).map(card => card.querySelector(':scope > p')?.textContent));
  assert.deepEqual(money, ['Rs 7M', '7', 'Rs 6.3M', 'Rs 700K', 'Rs 1M']);
  await millions.context.close();

  const hundreds = await openOverview(1, '2026-11-11T12:00:00Z', 999);
  assert.equal(await hundreds.chart.evaluate(el => el.parentElement.children[0].querySelector(':scope > p')?.textContent), 'Rs 999');
  await hundreds.context.close();

  assert.deepEqual(errors, []);
  console.log('Overview date windows, prior comparison, compact K/M money, DST, year boundary, and empty state passed.');
} finally {
  await browser.close();
}
