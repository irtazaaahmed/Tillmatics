import { chromium } from 'playwright';

const browser = await chromium.launch({ headless: true, channel: 'chrome' });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });

await page.goto('http://localhost:3000/', { timeout: 120000 });
await page.waitForTimeout(3000);
await page.getByRole('button', { name: /admin/i }).first().click();
await page.waitForTimeout(1200);
const digits = page.locator('input[maxlength="1"]');
for (let i = 0; i < 6; i++) await digits.nth(i).fill('333333'[i]);
await page.waitForTimeout(7000);
await page.screenshot({ path: 'ovd-light-1.tmp.png' });

// scroll the board's own scroll container to see lower tiers
await page.evaluate(() => { const el = document.querySelector('.overview-scroll-content'); if (el) el.scrollTop = 900; });
await page.waitForTimeout(600);
await page.screenshot({ path: 'ovd-light-2.tmp.png' });
await page.evaluate(() => { const el = document.querySelector('.overview-scroll-content'); if (el) el.scrollTop = 1900; });
await page.waitForTimeout(600);
await page.screenshot({ path: 'ovd-light-3.tmp.png' });

// dark mode
await page.evaluate(() => { document.documentElement.classList.add('dark'); const el = document.querySelector('.overview-scroll-content'); if (el) el.scrollTop = 0; });
await page.waitForTimeout(800);
await page.screenshot({ path: 'ovd-dark-1.tmp.png' });

// narrow
await page.evaluate(() => document.documentElement.classList.remove('dark'));
await page.setViewportSize({ width: 1000, height: 900 });
await page.waitForTimeout(800);
await page.screenshot({ path: 'ovd-narrow.tmp.png' });

console.log('errors:', errors.length ? errors : 'none');
await browser.close();
