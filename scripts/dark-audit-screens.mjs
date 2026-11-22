// Dark-mode audit for the surfaces that are not admin tabs: the login screen,
// the POS cashier, the KDS and every standalone route.
//
//   node scripts/dark-audit-screens.mjs [--out=dark-audit-screens]
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SCAN } from './lib/dark-scan.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, process.argv.find((a) => a.startsWith('--out='))?.split('=').slice(1).join('=') || 'dark-audit-screens');
const pin = process.env.POS_TEST_ADMIN_PIN || '333333';
mkdirSync(OUT, { recursive: true });

const ROUTES = [
  ['inventory', '/inventory'],
  ['operations', '/operations'],
  ['suppliers', '/suppliers'],
  ['supplier-ledger', '/supplier-ledger'],
  ['fleet', '/fleet'],
  ['stock-level-updates', '/stock-level-updates'],
  ['item-quantities', '/item-quantities'],
  ['restock-status', '/restock-status'],
  ['procurement-status', '/procurement-status'],
  ['inventory-model', '/inventory-model'],
  ['kds', '/kds/kitchen'],
];

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
await context.addInitScript(() => {
  localStorage.setItem('theme', 'dark');
  const orders = [];
  const base = { timestamp: '11/11/2026', items: [], subtotal: 100, total: 100, cash: 100, online: 0, card: 0, credit: 0, change: 0, status: 'PAID', paymentMethod: 'cash', orderType: 'dine-in' };
  for (let i = 0; i < 21; i++) {
    const date = new Date('2026-11-21T12:00:00Z');
    date.setDate(date.getDate() - i);
    for (let k = 0; k < (i < 7 ? [3, 5, 2, 9, 4, 6, 1][i] : 2); k++) {
      orders.push({ ...base, id: `t-${i}-${k}`, orderNumber: orders.length + 1, tokenNumber: orders.length + 1, createdAt: date.getTime() });
    }
  }
  localStorage.setItem('pos:orders', JSON.stringify(orders));
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 160)));

const results = [];
const audit = async (name, note = '') => {
  await page.evaluate(() => {
    window.__darkScan = (fn) => fn();
  });
  const scan = await page.evaluate(SCAN).catch((e) => ({ fatal: String(e).slice(0, 140) }));
  // A route that redirected leaves the previous page on screen; recording the
  // real pathname keeps a finding from being blamed on the wrong route.
  const landed = await page.evaluate(() => location.pathname).catch(() => '?');
  const c = scan.counts || {};
  const row = { name, note, landed, ...scan };
  const shot = `${name}.png`;
  await page.screenshot({ path: join(OUT, shot) }).catch(() => {});
  row.shot = `${OUT.split(/[\\/]/).pop()}/${shot}`;
  results.push(row);
  const broken = [...(scan.ink || []), ...(scan.icon || [])].filter((x) => x.sev === 'broken').length;
  console.log(`${name.padEnd(22)} nodes=${String(c.nodes ?? '-').padStart(5)} ink=${String(c.ink ?? '-').padStart(3)} icon=${String(c.icon ?? '-').padStart(3)} light=${String(c.lightSurface ?? '-').padStart(3)} broken=${broken}`);
};

// --- login screen ---
await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 180000 });
const adminBtn = page.getByRole('button', { name: /admin/i }).first();
await adminBtn.waitFor({ timeout: 120000 });
await page.waitForTimeout(2000);
await audit('00-login');

// --- admin panel, then the POS cashier ---
// Clicking the role before React attaches its handler loses the PIN, so run
// the whole login again rather than just waiting longer.
let navOk = 0;
for (let attempt = 1; attempt <= 3 && !navOk; attempt++) {
  if (attempt > 1) {
    await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 120000 }).catch(() => {});
    await page.waitForTimeout(3000);
  }
  const btn = page.getByRole('button', { name: /admin/i }).first();
  await btn.waitFor({ timeout: 120000 });
  await page.waitForTimeout(3000);
  await btn.click();
  await page.waitForTimeout(1500);
  await page.locator('input[maxlength="1"]').first().click();
  await page.keyboard.type(pin, { delay: 120 });
  await page.waitForTimeout(10000);
  for (let i = 0; i < 8 && !navOk; i++) {
    navOk = await page.evaluate(() => document.querySelectorAll('aside nav button').length).catch(() => 0);
    if (!navOk) await page.waitForTimeout(2000);
  }
  if (!navOk) console.log('LOGIN ATTEMPT', attempt, 'failed');
}
if (!navOk) { console.log('LOGIN FAILED'); await browser.close(); process.exit(1); }
await page.evaluate(() => {
  document.querySelector('button[aria-label="Expand sidebar"]')?.click();
});
await page.waitForTimeout(800);
await page.getByRole('button', { name: 'Launch POS' }).first().click();
await page.waitForTimeout(6000);
await audit('01-cashier');

// KDS / waiter / rider consoles reachable from the POS shell
const posTabs = await page.evaluate(() =>
  [...document.querySelectorAll('button')].map((b) => b.textContent.trim().replace(/\s+/g, ' ')).filter((t) => t && t.length < 24).slice(0, 40),
);
console.log('POS BUTTONS', JSON.stringify(posTabs));
for (const label of ['Kitchen', 'Waiter', 'Rider', 'Delivery']) {
  const btn = page.getByRole('button', { name: label, exact: true }).first();
  if (!(await btn.count())) continue;
  await btn.click();
  await page.waitForTimeout(4500);
  await audit(`02-pos-${label.toLowerCase()}`);
}

// --- standalone routes ---
for (const [name, path] of ROUTES) {
  // Some of these routes redirect (auth or a layout guard), which Playwright
  // reports as ERR_ABORTED; the page that lands is still what we must audit.
  await page.goto(`http://localhost:3000${path}`, { waitUntil: 'domcontentloaded', timeout: 120000 }).catch((e) =>
    console.log('GOTO', path, String(e.message).slice(0, 60)),
  );
  const deadline = Date.now() + 60000;
  let nodes = 0;
  do {
    await page.waitForTimeout(1200);
    nodes = await page.evaluate(() => document.querySelectorAll('body *').length).catch(() => 0);
  } while (nodes < 60 && Date.now() < deadline);
  await audit(`10-${name}`, path);
}

writeFileSync(join(OUT, 'findings.json'), JSON.stringify(results, null, 1));
console.log('\nSCREENS SCANNED', results.length, '->', join(OUT, 'findings.json'));
console.log('PAGEERRORS', JSON.stringify(errors.slice(0, 10)));
await browser.close();
