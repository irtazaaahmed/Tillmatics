import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const pin = process.env.POS_TEST_ADMIN_PIN;
assert.match(pin ?? '', /^\d{6}$/);
const browser = await chromium.launch({ headless: true });
try {
  for (const empty of [false, true]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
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
    await page.goto(process.env.POS_TEST_URL ?? 'http://localhost:3000/', { timeout: 120000 });
    await page.waitForTimeout(3000);
    await page.getByRole('button', { name: 'Admin', exact: true }).click();
    await page.locator('input[maxlength="1"]').first().click();
    await page.keyboard.type(pin, { delay: 90 });
    await page.waitForTimeout(6000);
    const card = page.locator('[data-slot="card"]').filter({ has: page.getByText('Business Insights', { exact: true }) });
    await card.waitFor({ timeout: 30000 });
    const statusCard = page.locator('[data-slot="card"]').filter({ has: page.getByText('Order Status', { exact: true }) });
    assert.equal(await card.evaluate(el => el.getBoundingClientRect().height), await statusCard.evaluate(el => el.getBoundingClientRect().height));
    assert.equal(await page.getByText('Top Selling Dishes', { exact: true }).count(), 0);
    if (empty) {
      assert.equal(await card.getByText('—', { exact: true }).count(), 4);
      assert.ok((await card.innerText()).includes('Insights will appear when orders are recorded.'));
    } else {
      assert.equal(await card.getByText('Pizza', { exact: true }).count(), 1);
      assert.equal(await card.getByText('Burger', { exact: true }).count(), 1);
      assert.equal(await card.getByText('1:00 PM – 2:00 PM', { exact: true }).count(), 1);
      assert.equal(await card.getByText('New sales', { exact: true }).count(), 1);
      assert.equal(await card.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)');
      assert.ok(!(await card.innerText()).includes('Cancelled'));
      assert.ok(!(await card.innerText()).includes('Old'));
      for (const width of [768, 390]) {
        await page.setViewportSize({ width, height: 1000 });
        assert.ok(await card.evaluate(el => el.getBoundingClientRect().right <= innerWidth));
      }
    }
    await context.close();
  }
  console.log('Category sales: aggregation, proportions, cancellation/date exclusion, uncategorised, empty state and responsive layout passed.');
} finally {
  await browser.close();
}
