import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const pin = process.env.POS_TEST_ADMIN_PIN;
assert.match(pin ?? '', /^\d{6}$/, 'Set POS_TEST_ADMIN_PIN to the local Admin PIN before running this browser check.');

// `Segment.rules` is required by the type, but the store loads `bistro_crm_state_v1`
// straight out of localStorage with no shape check, and segments saved before the rule
// editor existed carry no `rules` key at all. Reading one then threw
// `TypeError: Cannot read properties of undefined (reading 'length')` inside
// `segmentMembers`, which the Segments tab calls for every row on mount — one legacy
// segment blanked the whole tab. The loader now restores the array, so this fixture
// holds exactly that legacy shape.
const browser = await chromium.launch({ headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  // Keep the fixture local: the sync engine would push it to the cloud and pull
  // other devices' CRM rows back over it.
  await context.route('**/api/sync*', (route) => route.abort());
  await context.route('**/api/orders/sync*', (route) => route.abort());
  await context.addInitScript(() => {
    localStorage.setItem('pos:demo-purged-v4', '1');
    // Pin the seed marker so the built-in append cannot rewrite the fixture.
    localStorage.setItem('bistro_crm_seed', 'builtin-segments-appended-v2');
    localStorage.setItem(
      'bistro_crm_state_v1',
      JSON.stringify({
        customers: [],
        segments: [
          {
            id: 11,
            name: 'Lapsed big spenders',
            type: 'Custom',
            description: 'Saved before the rule editor existed.',
            criteria: 'Manual assignment',
            customerCount: 0,
            totalRevenue: 0,
            avgOrderValue: 0,
            color: '#111111',
            autoAssign: false,
            // No `rules` key — the legacy shape that used to throw.
          },
          {
            id: 12,
            name: 'Weekend regulars',
            type: 'Custom',
            description: '',
            criteria: 'totalSpent > 500',
            customerCount: 0,
            totalRevenue: 0,
            avgOrderValue: 0,
            color: '#111111',
            autoAssign: false,
            rules: [{ field: 'totalSpent', operator: '>', value: 500 }],
          },
        ],
        creditTransactions: [],
        feedback: [],
        complaints: [],
      }),
    );
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto(process.env.POS_TEST_URL ?? 'http://localhost:3000/', { timeout: 120000 });
  await page.waitForTimeout(3000);
  await page.getByRole('button', { name: 'Admin', exact: true }).click();
  await page.locator('input[maxlength="1"]').first().click();
  await page.keyboard.type(pin, { delay: 90 });
  await page.waitForTimeout(9000);

  await page.evaluate(() => {
    const group = [...document.querySelectorAll('aside nav button')].find((b) => b.textContent.trim().startsWith('CRM'));
    group?.click();
  });
  await page.waitForTimeout(500);
  const opened = await page.evaluate(() => {
    const flyout = [...document.querySelectorAll('div[class*="z-50"]')]
      .filter((d) => d.querySelector('ul'))
      .find((d) => d.querySelector('p')?.textContent.trim().startsWith('CRM'));
    const child = [...(flyout?.querySelectorAll('ul li > button') ?? [])].find((b) => b.textContent.trim().startsWith('Segments'));
    if (!child) return false;
    child.click();
    return true;
  });
  assert.ok(opened, 'CRM ▸ Segments is not in the live sidebar');
  // The membership memo runs on mount, which is where the throw used to happen.
  await page.waitForTimeout(6000);
  assert.deepEqual(errors, [], `page errors: ${errors.join(' | ')}`);
  assert.equal(await page.locator('[data-nextjs-dialog]').count(), 0, 'the Segments tab threw into an error overlay');
  // Both cohorts are rows in the one table: the legacy rules-less segment is listed
  // and matched like any other, not skipped and not fatal.
  const rows = await page.evaluate(() => {
    const table = [...document.querySelectorAll('table')].find((t) => t.innerText.includes('Lapsed big spenders'));
    return table ? [...table.querySelectorAll('tbody tr')].map((r) => r.innerText.split('\n')[0].trim()) : [];
  });
  assert.deepEqual(rows.sort(), ['Lapsed big spenders', 'Weekend regulars'], `segment rows: ${JSON.stringify(rows)}`);
  console.log('crm-segment-shape: legacy rules-less segment renders, both cohorts listed, no TypeError');
} finally {
  await browser.close();
}
