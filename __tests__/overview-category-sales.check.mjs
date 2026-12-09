import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const pin = process.env.POS_TEST_ADMIN_PIN;
assert.match(pin ?? '', /^\d{6}$/, 'Set POS_TEST_ADMIN_PIN to the local Admin PIN before running this browser check.');
const browser = await chromium.launch({ headless: true });
try {
  for (const empty of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    // Seeded localStorage must stay local: the live sync engine would push it to the
    // cloud and pull other devices' orders back over the empty case.
    await context.route('**/api/sync*', (route) => route.abort());
    await context.route('**/api/orders/sync*', (route) => route.abort());
    await context.addInitScript(empty => {
      const now = new Date().setHours(13, 0, 0, 0);
      const line = (category, total) => ({ id: `${category}-${total}`, name: category || 'Other', category, price: total, quantity: category === 'Burger' ? 5 : 1, total });
      const base = { timestamp: new Date(now).toLocaleString(), subtotal: 100, total: 100, cash: 100, online: 0, card: 0, credit: 0, change: 0, status: 'PAID', paymentMethod: 'cash', orderType: 'dine-in', createdAt: now, orderNumber: 1, tokenNumber: 1 };
      localStorage.setItem('pos:orders', JSON.stringify(empty ? [] : [
        { ...base, id: 'category-a', items: [line('Pizza', 300), line('Burger', 200), line(undefined, 50)] },
        { ...base, id: 'category-b', items: [line('Pizza', 100)] },
        { ...base, id: 'cancelled', status: 'CANCELLED', items: [line('Cancelled', 9000)] },
        { ...base, id: 'old', createdAt: now - 90 * 86400000, items: [line('Old', 8000)] },
      ]));
    }, empty);
    const page = await context.newPage();
    // Frozen one hour after the fixture's 13:00 ticket: run at any wall-clock time, the
    // board's business date is the one the fixture stamped. Unfrozen, a run before the
    // 04:00 `dayCutoffMin` sees a ticket dated ahead of the window and correctly prints
    // nothing — a false red, not a broken board.
    await page.clock.setFixedTime(new Date(new Date().setHours(14, 0, 0, 0)));
    await page.goto(process.env.POS_TEST_URL ?? 'http://localhost:3000/', { timeout: 120000 });
    await page.waitForTimeout(3000);
    await page.getByRole('button', { name: 'Admin', exact: true }).click();
    await page.locator('input[maxlength="1"]').first().click();
    await page.keyboard.type(pin, { delay: 90 });
    await page.waitForTimeout(6000);
    const card = page.locator('[data-slot="card"]').filter({ hasText: 'Business Insights' }).first();
    await card.waitFor({ timeout: 30000 });
    // The tier is the parity contract now: dishes, insights, cash position and channel mix share
    // one row height, where the flat board used to measure itself against an ops tile in another row.
    const heights = await card.evaluate(el => Array.from(el.closest('[data-overview-grid="overview-menu"]').children, child => Math.round(child.getBoundingClientRect().height)));
    assert.equal(heights.length, 4);
    assert.ok(Math.max(...heights) - Math.min(...heights) < 1, `menu row is level (${heights.join('/')})`);
    assert.equal(await page.getByText('Top Selling Dishes', { exact: true }).count(), 1, 'the promised dishes card is back on the board');
    if (empty) {
      assert.ok((await card.innerText()).includes('No insights yet'), 'an empty card says what it needs');
      assert.equal(await card.locator('li').count(), 0, 'an empty card invents no rows');
      assert.ok(!(await card.innerText()).includes('%'), 'no share is printed when there is nothing to share');
    } else {
      const cats = await card.evaluate(el => Array.from(el.querySelectorAll('section li'), (li) => {
        const spans = Array.from(li.querySelectorAll('span'));
        return { name: spans[0]?.textContent, money: spans[1]?.textContent };
      }));
      assert.deepEqual(cats.map(c => c.name), ['Pizza', 'Burger', 'Uncategorised']);
      assert.deepEqual(cats.map(c => c.money), ['Rs 400', 'Rs 200', 'Rs 50']);
      assert.equal(await card.locator('.recharts-surface').count(), 0, 'the insights card stays out of the chart library');
      assert.equal(await card.locator('section').filter({ hasText: 'Category sales' }).first().getByText('Pizza', { exact: true }).count(), 1, 'a category listed twice collapses to one row');
      assert.equal(await card.getByText('1:00 PM – 2:00 PM', { exact: true }).count(), 1);
      assert.ok((await card.innerText()).includes('2 tickets'), 'the peak hour counts its tickets');
      assert.ok((await card.innerText()).includes('Rs 200'), 'and carries the gross on those tickets');
      // Guest honesty moved to the performance band's Customer summary card. Neither live ticket
      // carries a phone, so both sit in Unidentified: a guest the records cannot name is never
      // counted as a new acquisition.
      const ratios = await page.locator('[data-slot="card"]').filter({ hasText: 'Customer summary' }).first().evaluate(el => Array.from(el.querySelectorAll('.overview-stat'), (cell) => {
        const paras = Array.from(cell.querySelectorAll('p'));
        return { label: paras[0]?.textContent, value: paras[1]?.textContent, hint: paras[2]?.textContent };
      }));
      assert.deepEqual(ratios.map(r => [r.label, r.value]), [['New', '0'], ['Returning', '0'], ['Unidentified', '2']]);
      assert.equal(ratios[2].hint, 'No phone recorded');
      // Dev resolves the token to rgb, the built bundle to oklch — both are white, and the claim
      // is about the surface, not about which notation Tailwind emitted for this build.
      const surface = await card.evaluate(el => getComputedStyle(el).backgroundColor);
      assert.ok(['rgb(255, 255, 255)', 'oklch(1 0 0)'].includes(surface), `the insights card keeps its white surface (${surface})`);
      assert.ok(!(await card.innerText()).includes('Cancelled'));
      assert.ok(!(await card.innerText()).includes('Old'));
    }
    for (const width of [768, 390]) {
      await page.setViewportSize({ width, height: 1000 });
      await page.waitForTimeout(600);
      assert.ok(await card.evaluate(el => el.getBoundingClientRect().right <= innerWidth + 0.5), `no overflow at ${width}px`);
      // Narrower viewports stack the row, so parity no longer applies here. What must survive is
      // the money column: a wrapped figure is a card the owner cannot read.
      assert.ok(
        await card.evaluate(el => Array.from(el.querySelectorAll('li span:last-child'), (s) => s.getBoundingClientRect().width).every((w) => w > 30)),
        `figures keep their column at ${width}px`,
      );
    }
    await context.close();
  }
  console.log('Business Insights: category aggregation, uncategorised bucket, peak hour, unidentified guests, cancellation/date exclusion, empty state and responsive layout passed.');
} finally {
  await browser.close();
}
