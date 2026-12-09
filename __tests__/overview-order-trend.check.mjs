import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const pin = process.env.POS_TEST_ADMIN_PIN;
assert.match(pin ?? '', /^\d{6}$/, 'Set POS_TEST_ADMIN_PIN to the local Admin PIN before running this browser check.');
const browser = await chromium.launch({ headless: true });
const errors = [];

/** Tickets per day, indexed by days-ago. The chart draws oldest first, so the
 *  expectations below are this array reversed — written as data, never recomputed
 *  from the component. Four cancelled tickets sit on today and must not count. */
const PER_DAY = [3, 5, 2, 9, 4, 6, 1];
const WEEK = [...PER_DAY].reverse();
const WEEK_TOTAL = WEEK.reduce((s, n) => s + n, 0);
const MONTH = [...Array(23).fill(2), ...WEEK];
const MONTH_TOTAL = MONTH.reduce((s, n) => s + n, 0);

async function open(empty = false) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'America/New_York' });
  // Seeded localStorage must stay local: the live sync engine would push it to the
  // cloud and pull other devices' orders back over the empty case.
  await context.route('**/api/sync*', (route) => route.abort());
  await context.route('**/api/orders/sync*', (route) => route.abort());
  await context.addInitScript(({ empty, perDay }) => {
    const orders = [];
    const base = { timestamp: '11/11/2026', items: [], subtotal: 100, total: 100, cash: 100, online: 0, card: 0, credit: 0, change: 0, status: 'PAID', paymentMethod: 'cash', orderType: 'dine-in' };
    const at = (daysAgo) => { const d = new Date('2026-11-11T12:00:00Z'); d.setDate(d.getDate() - daysAgo); return d.getTime(); };
    if (!empty) {
      for (let i = 0; i < 30; i++) {
        const count = i < perDay.length ? perDay[i] : 2;
        for (let k = 0; k < count; k++) orders.push({ ...base, id: `trend-${i}-${k}`, orderNumber: orders.length + 1, tokenNumber: orders.length + 1, createdAt: at(i) });
      }
      for (let k = 0; k < 4; k++) orders.push({ ...base, id: `trend-void-${k}`, status: 'CANCELLED', createdAt: at(0) });
      orders.push({ ...base, id: 'trend-outside', createdAt: at(120) });
    }
    localStorage.setItem('pos:orders', JSON.stringify(orders));
  }, { empty, perDay: PER_DAY });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.setFixedTime(new Date('2026-11-11T12:00:00Z'));
  const card = page.locator('[data-slot="card"]').filter({ hasText: 'Order Trend' });
  // The dev server intermittently serves a blank first paint, so the whole login
  // walk is retried rather than diagnosed from one empty read.
  for (let attempt = 0; attempt < 6; attempt++) {
    await page.goto(process.env.POS_TEST_URL ?? 'http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForTimeout(3500);
    const admin = page.getByRole('button', { name: /admin/i }).first();
    if (!(await admin.count())) continue;
    await admin.click();
    await page.waitForTimeout(1500);
    await page.locator('input[maxlength="1"]').first().click();
    await page.keyboard.type(pin, { delay: 110 });
    await page.waitForTimeout(6000);
    if (await card.count()) break;
    console.log(`login attempt ${attempt}: ${(await page.locator('body').innerText()).slice(0, 120).replace(/\n/g, ' | ')} ${errors.join(' ; ')}`);
    console.log(await page.evaluate((expected) => {
      const raw = localStorage.getItem('rms:staff');
      const v = raw ? JSON.parse(raw) : null;
      const arr = Array.isArray(v) ? v : Array.isArray(v?.data) ? v.data : [];
      return { staff: arr.length, admin: arr.filter(s => s.role === 'owner' || s.role === 'admin').map(s => ({ role: s.role, status: s.status, matches: (s.pin ?? '') === expected })), cells: Array.from(document.querySelectorAll('input[maxlength="1"]')).map(i => i.value) };
    }, pin));
  }
  await card.waitFor({ timeout: 30000 });
  await page.waitForTimeout(1200);
  return { context, page, card };
}

const shape = (card) => card.evaluate(el => {
  const svg = el.querySelector('svg.recharts-surface');
  const dots = Array.from(svg.querySelectorAll('.recharts-area-dots circle')).map(c => ({ x: Number(c.getAttribute('cx')), y: Number(c.getAttribute('cy')) }));
  const mean = svg.querySelector('path.recharts-line-curve');
  const curve = svg.querySelector('path.recharts-area-curve');
  return {
    dots,
    curve: curve?.getAttribute('d') ?? '',
    fill: svg.querySelector('path.recharts-area-area')?.getAttribute('fill') ?? '',
    meanY: mean ? Number(/M[\d.]+,([\d.]+)/.exec(mean.getAttribute('d'))[1]) : null,
    meanStroke: mean?.getAttribute('stroke'),
    meanDash: mean?.getAttribute('stroke-dasharray') ?? '',
    ticks: Array.from(svg.querySelectorAll('text')).map(t => ({ text: t.textContent, x: Number(t.getAttribute('x')) })),
    ink: curve ? getComputedStyle(curve).stroke : null,
  };
});

/** Every plotted point must sit on the straight line through the seeded busiest and
 *  quietest day — that checks the drawing against the data, not against itself. */
function assertPlotted(dots, values, mean, label) {
  assert.equal(dots.length, values.length, `${label}: one dot per day`);
  const hi = values.indexOf(Math.max(...values));
  const lo = values.indexOf(Math.min(...values));
  const perOrder = (dots[lo].y - dots[hi].y) / (values[hi] - values[lo]);
  values.forEach((value, i) => {
    const expected = dots[hi].y + (values[hi] - value) * perOrder;
    assert.ok(Math.abs(dots[i].y - expected) < 0.01, `${label}: day ${i} plotted ${value} orders (y ${dots[i].y} vs ${expected})`);
  });
  return dots[hi].y + (values[hi] - mean) * perOrder;
}

async function period(view, label) {
  await view.page.locator('[aria-label="Filter by period"]').click();
  await view.page.getByRole('option', { name: label, exact: true }).click();
  await view.page.waitForTimeout(1800);
}

try {
  const view = await open();
  const { page, card } = view;
  // A fresh board opens on the Today period (the shell's default), so the weekly
  // contract is measured after switching to the window it is written against.
  await period(view, 'Last 7 Days');

  assert.equal(await card.locator('[data-slot="card-title"]').innerText(), 'Order Trend(05 Nov - 11 Nov)');
  assert.equal(await card.locator('[data-slot="card-title"] span').evaluate(el => getComputedStyle(el).color), 'oklch(0.577 0.245 27.325)');
  assert.deepEqual(await card.locator('[data-slot="card-header"] > div:last-child > span').allTextContents(), ['Orders', 'Average']);
  assert.ok((await card.innerText()).includes(`Daily orders · Last 7 Days · Peak 9 on 08 Nov`));

  // Placement is asserted through the tier/grid hooks the board actually renders: the
  // trend card lives in the main money-and-ops grid under the channels tier, while the
  // Financial Overview occupies its own sales-costs row. Both are pinned at the same
  // 352px card height, so neither chart can silently collapse.
  const place = await card.evaluate(el => {
    const grid = el.closest('[data-overview-grid="overview-main"]');
    const tier = el.closest('section[data-overview-tier="channels"]');
    const fin = Array.from(document.querySelectorAll('[data-overview-grid="overview-sales-costs"] [data-slot="card"]'))
      .find(k => k.textContent.includes('Financial Overview'));
    const a = el.getBoundingClientRect(), f = fin.getBoundingClientRect();
    return { inMain: Boolean(grid), inTier: Boolean(tier), height: a.height, fHeight: f.height };
  });
  assert.ok(place.inMain, 'the trend card lives in the overview-main grid');
  assert.ok(place.inTier, 'and under the channels tier hook');
  assert.ok(Math.abs(place.height - place.fHeight) < 0.1, 'same card height as Financial Overview');

  const week = await shape(card);
  assert.ok(week.curve.startsWith('M'), 'the trend curve is drawn');
  assert.equal(week.fill, 'url(#overview-order-trend-fill)');
  assert.equal(week.ink, 'rgb(0, 0, 0)');
  assert.equal(week.meanStroke, '#dc2626');
  assert.ok(week.meanDash.startsWith('5px, 4px'), `the mean is dashed (${week.meanDash.slice(0, 12)})`);
  const meanY = assertPlotted(week.dots, WEEK, WEEK_TOTAL / 7, 'Last 7 Days');
  assert.ok(Math.abs(week.meanY - meanY) < 0.01, `mean line at ${WEEK_TOTAL / 7} orders/day`);
  assert.deepEqual(week.ticks.map(t => t.text), ['05', '06', '07', '08', '09', '10', '11']);
  for (const tick of week.ticks) assert.ok(week.dots.some(d => Math.abs(d.x - tick.x) < 0.1), 'each day label sits under its point');

  // The board is taller than one viewport and the trend card sits below the fold;
  // mouse coordinates are viewport-relative, so the card must be scrolled in first.
  await card.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(1000);
  const peak = await card.locator('.recharts-area-dots circle').nth(3).boundingBox();
  await page.mouse.move(peak.x + peak.width / 2 - 4, peak.y + peak.height / 2);
  await page.mouse.move(peak.x + peak.width / 2, peak.y + peak.height / 2);
  await page.waitForTimeout(500);
  const tip = (await card.locator('.recharts-tooltip-wrapper').last().innerText()).replace(/\s+/g, ' ');
  assert.ok(tip.includes('08 NOV'), `tooltip names the day: ${tip}`);
  assert.ok(tip.includes('Orders 9'), `tooltip counts the day: ${tip}`);
  assert.ok(tip.includes('Daily average 4.3'), `tooltip carries the mean: ${tip}`);
  assert.equal(await card.locator('.recharts-area-dots circle').count(), 7, 'hovering adds no points');

  await period(view, 'Last 30 Days');
  assert.equal(await card.locator('[data-slot="card-title"] span').innerText(), '(13 Oct - 11 Nov)');
  assert.ok((await card.innerText()).includes(`Daily orders · Last 30 Days · Peak 9 on 08 Nov`));
  const month = await shape(card);
  const monthMeanY = assertPlotted(month.dots, MONTH, MONTH_TOTAL / 30, 'Last 30 Days');
  assert.ok(Math.abs(month.meanY - monthMeanY) < 0.01, 'the mean follows the filter');
  assert.ok(month.ticks.length > 7 && month.ticks.every(t => /^\d{2}$/.test(t.text)));

  await period(view, 'Today');
  assert.equal(await card.locator('[data-slot="card-title"] span').count(), 0, 'a single day carries no range');
  assert.ok((await card.innerText()).includes('Daily orders · Today · Peak 3 on 11 Nov'));
  assert.deepEqual(await card.locator('[data-slot="card-header"] > div:last-child > span').allTextContents(), ['Orders'], 'no mean is promised when none is drawn');
  const today = await shape(card);
  assert.equal(today.dots.length, 0, 'a lone day is a bar, not a stray dot');
  assert.equal(today.meanY, null);
  const bar = await card.locator('.recharts-bar-rectangles path').boundingBox();
  const plot = await card.locator('svg.recharts-surface').boundingBox();
  assert.ok(Math.abs(bar.x + bar.width / 2 - (plot.x + plot.width / 2)) < 1, 'the single day sits in the middle of the plot');
  assert.ok(bar.height > 20, `the bar carries the day's 3 orders (${bar.height}px)`);
  assert.ok(!(await card.innerHTML()).includes('NaN'));

  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await page.waitForTimeout(300);
  assert.equal(await card.locator('.recharts-bar-rectangles path').first().evaluate(el => getComputedStyle(el).fill), 'rgb(255, 255, 255)', 'the single-day bar stays visible in dark mode');
  await page.evaluate(() => document.documentElement.classList.remove('dark'));

  await period(view, 'Last 7 Days');
  await page.evaluate(() => document.documentElement.classList.add('dark'));
  await page.waitForTimeout(300);
  assert.equal(await card.locator('path.recharts-area-curve').evaluate(el => getComputedStyle(el).stroke), 'rgb(255, 255, 255)', 'the trend stays visible in dark mode');
  await page.evaluate(() => document.documentElement.classList.remove('dark'));
  await page.waitForTimeout(300);

  for (const width of [768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    await page.waitForTimeout(800);
    assert.ok(await card.evaluate(el => el.getBoundingClientRect().right <= innerWidth + 0.5), `no overflow at ${width}px`);
    assert.ok(await card.locator('path.recharts-area-curve').evaluate(el => el.getBoundingClientRect().width > 0), `chart still drawn at ${width}px`);
  }
  await view.context.close();

  const empty = await open(true);
  // With no tickets at all the panel offers Today and nothing else — a window with no history is not
  // offered to filter into — so the empty contract is written on that lone day. That a quiet window
  // inside a longer range stays flat and mean-lined is the job of the assertions above, which read
  // the days the till recorded nothing.
  assert.ok((await empty.card.innerText()).includes('No orders in this period'));
  assert.ok((await empty.card.innerText()).includes('Daily orders · Today'));
  assert.ok(!(await empty.card.innerText()).includes('Peak'));
  assert.equal(await empty.card.locator('[data-slot="card-title"] span').count(), 0, 'a quiet day claims no range');
  assert.equal(await empty.card.locator('.recharts-area-dots circle').count(), 0, 'an empty period draws no points to read');
  assert.equal(await empty.card.locator('path.recharts-line-curve').count(), 0, 'and no mean across nothing');
  assert.ok(!(await empty.card.innerHTML()).includes('NaN'));
  const quietRow = await empty.card.evaluate(el => {
    const fin = Array.from(document.querySelectorAll('[data-overview-grid="overview-sales-costs"] [data-slot="card"]'))
      .find(k => k.textContent.includes('Financial Overview'));
    return [Math.round(el.getBoundingClientRect().height), Math.round(fin.getBoundingClientRect().height)];
  });
  assert.ok(Math.abs(quietRow[0] - quietRow[1]) < 1, `the trend stays level with Financial Overview even when quiet (${quietRow.join('/')})`);
  assert.ok(quietRow[0] > 300, `and the card does not collapse to a strip (${quietRow[0]}px)`);
  await empty.context.close();

  assert.deepEqual(errors, []);
  console.log('Order Trend: daily counts, cancelled excluded, mean line, peak, tooltip, filters, dark mode, responsive and empty state passed.');
} finally {
  await browser.close();
}