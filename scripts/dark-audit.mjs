// Dark-mode audit: walk every admin tab in an isolated Chromium profile and
// measure real rendered contrast, not class names.
//
//   node scripts/dark-audit.mjs [--out=dark-audit] [--tabs=overview,stock-levels]
//
// Credentials: the app's own first-run owner seed (INITIAL_STAFF in
// components/staff/staff-data.ts), overridable with POS_TEST_ADMIN_PIN.
// The user's real Electron profile is never touched.
import { chromium } from 'playwright';
import { SCAN } from './lib/dark-scan.mjs';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : fallback;
};
const OUT = join(ROOT, arg('out', 'dark-audit'));
const ONLY = arg('tabs', '').split(',').filter(Boolean);
const pin = process.env.POS_TEST_ADMIN_PIN || '333333';
const NAV = JSON.parse(readFileSync(join(ROOT, 'scripts/dark-audit-tabs.json'), 'utf8'));

mkdirSync(OUT, { recursive: true });

// The in-page contrast scanner lives in scripts/lib/dark-scan.mjs.
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 950 } });
await context.addInitScript(() => {
  localStorage.setItem('theme', 'dark');
  // Same order seeding as the other probes so charts and money rows have live figures.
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

// Login can race React hydration: clicking the role before its handler is
// attached leaves the PIN typed into nothing, so verify and retry.
const login = async () => {
  const adminBtn = page.getByRole('button', { name: /admin/i }).first();
  await adminBtn.waitFor({ timeout: 120000 });
  await page.waitForTimeout(2500);
  await adminBtn.click();
  await page.waitForTimeout(1500);
  await page.locator('input[maxlength="1"]').first().click();
  await page.keyboard.type(pin, { delay: 110 });
  await page.waitForTimeout(9000);
  // The panel mounts through a client navigation, which can destroy the
  // execution context mid-read; retry rather than crash the whole sweep.
  for (let i = 0; i < 5; i++) {
    const n = await page.evaluate(() => document.querySelectorAll('aside nav button').length).catch(() => -1);
    if (n >= 0) return n;
    await page.waitForTimeout(1500);
  }
  return 0;
};
await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded', timeout: 180000 });
let navCount = await login();
if (!navCount) {
  console.log('RETRY LOGIN');
  await page.goto('http://localhost:3000/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  navCount = await login();
}
console.log('NAV BUTTONS', navCount);

const dark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
console.log('DARK CLASS', dark);
console.log(
  'AFTER LOGIN',
  JSON.stringify(
    await page.evaluate(() => ({
      path: location.pathname,
      navBtn: document.querySelectorAll('aside nav button').length,
      body: document.body.innerText.replace(/\s+/g, ' ').slice(0, 160),
    })),
  ),
);
if (!dark) { console.log('ABORT: not in dark mode'); await browser.close(); process.exit(1); }

await page.evaluate(() => {
  window.__darkScan = (fn) => fn();
});
// The sidebar boots icon-only and its collapse state is persisted, so the
// group/child rows only carry text once expanded. Click until it takes.
const navState = () =>
  page.evaluate(() => ({
    n: document.querySelectorAll('aside nav button').length,
    labelled: [...document.querySelectorAll('aside nav button')].filter((x) => x.textContent.trim()).length,
  }));
for (let attempt = 0; attempt < 4; attempt++) {
  const st = await navState();
  if (st.labelled > 3) break;
  await page.evaluate(() => {
    const b = document.querySelector('button[aria-label="Expand sidebar"]') ||
      [...document.querySelectorAll('aside button')].find((x) => /sidebar/i.test(x.getAttribute('aria-label') || ''));
    b?.click();
  });
  await page.waitForTimeout(900);
}
console.log('NAV', JSON.stringify(await navState()));

const results = [];
const header = () => page.locator('h1').first().textContent().catch(() => null);
// A group's children are not in the nav list — they render in a fixed flyout
// popover that opens on click/hover. Address a tab as (group row, index inside
// its flyout), because labels repeat across groups.
const flyoutOpen = (label) =>
  page.evaluate((groupLabel) => {
    const mine = [...document.querySelectorAll('div[class*="z-50"]')]
      .filter((d) => d.querySelector('ul'))
      .find((d) => d.querySelector('p')?.textContent.trim().startsWith(groupLabel));
    return mine ? mine.querySelectorAll('ul li > button').length : 0;
  }, label).catch(() => 0);

// Clicking an already-open group row closes its flyout, so only click when the
// flyout we want is not on screen.
const openGroup = async (label) => {
  const have = await flyoutOpen(label);
  if (have) return have;
  const res = await page.evaluate((groupLabel) => {
    const btn = [...document.querySelectorAll('aside nav button')].find(
      (b) => b.textContent.trim().replace(/\s+/g, ' ').startsWith(groupLabel) || (b.getAttribute('aria-label') || '').trim() === groupLabel,
    );
    if (!btn) return 0;
    btn.click();
    return 1;
  }, label);
  if (!res) return 0;
  await page.waitForTimeout(400);
  return flyoutOpen(label);
};

const clickChild = ([label, idx]) =>
  page.evaluate(([groupLabel, i]) => {
    const flyouts = [...document.querySelectorAll('div[class*="z-50"]')].filter((d) => d.querySelector('ul'));
    const mine = flyouts.find((d) => d.querySelector('p')?.textContent.trim().startsWith(groupLabel));
    if (!mine) return 'no-flyout';
    const b = mine.querySelectorAll('ul li > button')[i];
    if (!b) return 'no-child';
    b.click();
    return 'ok';
  }, [label, idx]);

for (const group of NAV) {
  const rows = await openGroup(group.label);
  if (!rows) {
    console.log('GROUP MISS', group.id, 'no flyout rows');
    continue;
  }
  for (const child of group.children || []) {
    if (ONLY.length && !ONLY.includes(child.id)) continue;
    const ci = (group.children || []).indexOf(child);
    // The flyout closes on every navigation, so reopen it for each tab.
    if (!(await flyoutOpen(group.label))) {
      await openGroup(group.label);
      await page.waitForTimeout(320);
    }
    const clicked = await clickChild([group.label, ci]);
    if (clicked !== 'ok') { console.log('TAB MISS', group.id, child.id, clicked); continue; }
    // The dev server compiles each screen lazily, so wait for the tab's own
    // header rather than a fixed delay; a 1.4s sleep scans the previous screen.
    const deadline = Date.now() + 60000;
    let h = '';
    do {
      await page.waitForTimeout(700);
      h = ((await header()) || '').trim();
    } while (h !== child.label && Date.now() < deadline);
    const scan = await page.evaluate(SCAN).catch((e) => ({ fatal: String(e).slice(0, 120) }));
    const shot = `${OUT.split(/[\\/]/).pop()}/${group.id}--${child.id}.png`;
    await page.screenshot({ path: join(OUT, `${group.id}--${child.id}.png`) }).catch(() => {});
    const row = { group: group.id, tab: child.id, label: child.label, h1: h, shot, ...scan };
    // 58 of the 103 nav slots render the TabSlot placeholder; a clean scan of an
    // empty screen proves nothing, so mark them apart from real screens.
    row.empty = await page.evaluate(() => document.body.innerText.includes('Screen not built yet')).catch(() => false);
    // A header that never matched means we scanned a different screen.
    if (h !== child.label) row.h1Mismatch = h;
    results.push(row);
    const c = scan.counts || {};
    console.log(
      `${(group.id + '/' + child.id).padEnd(30)} h1=${String(row.h1).padEnd(18)}${row.empty ? 'EMPTY' : row.h1Mismatch ? '??   ' : '     '} ink=${c.ink ?? '-'} icon=${c.icon ?? '-'} light=${c.lightSurface ?? '-'}`,
    );
  }
}

writeFileSync(join(OUT, 'findings.json'), JSON.stringify(results, null, 1));
console.log('\nTABS SCANNED', results.length, '-> ', join(OUT, 'findings.json'));
console.log('TOTALS', JSON.stringify(results.reduce((a, r) => {
  a.ink += r.counts?.ink || 0; a.icon += r.counts?.icon || 0; a.lightSurface += r.counts?.lightSurface || 0; return a;
}, { ink: 0, icon: 0, lightSurface: 0 })));
console.log('PAGEERRORS', JSON.stringify(errors.slice(0, 10)));
await browser.close();
