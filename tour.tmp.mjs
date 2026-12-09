import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message.slice(0, 150)));
await page.goto('http://localhost:3000/', { timeout: 120000 });
await page.waitForTimeout(3000);
await page.getByRole('button', { name: /admin/i }).first().click();
await page.waitForTimeout(1200);
const digits = page.locator('input[maxlength="1"]');
for (let i = 0; i < 6; i++) await digits.nth(i).fill('333333'[i]);
await page.waitForTimeout(7000);

// open Reports group flyout and visit each leaf
const targets = ['rpt-summary', 'rpt-sales', 'rpt-tax', 'rpt-vendor'];
for (const t of targets) {
  await page.getByRole('button', { name: 'Reports', exact: true }).first().hover();
  await page.waitForTimeout(500);
  const leaf = page.locator(`button:has-text("")`).filter({ has: page.locator(`[aria-current]`) });
  // click by visible label from NAV labels map
  const labelMap = { 'rpt-summary': 'BSR', 'rpt-sales': 'Sales', 'rpt-tax': 'Tax', 'rpt-vendor': 'Vendors' };
  await page.getByRole('button', { name: labelMap[t], exact: true }).last().click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `tour-${t}.tmp.png` });
  const text = await page.locator('main, body').first().innerText();
  console.log(`--- ${t}: chars=${text.length} | empty-ish=${/nothing|no .*yet|empty/i.test(text)}`);
}
console.log('page errors:', errors.length ? errors.slice(0, 4) : 'none');
await browser.close();
