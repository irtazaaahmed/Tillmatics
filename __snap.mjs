import { chromium } from 'playwright';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
await page.route('**/api/sync**', r => r.abort());
await page.addInitScript(() => {
  localStorage.setItem('pos:demo-purged-v4', '1');
  localStorage.setItem('pos:register-shifts', JSON.stringify([{
    id: 'sh1', number: 1, period: 'AM', cashier: 'c1', cashierName: 'Probe Cashier',
    openedAt: new Date().toISOString(), openingFloat: 5000, status: 'OPEN', movements: [],
  }]));
});
await page.goto('http://localhost:3000/');
await page.waitForTimeout(1500);
await page.getByRole('button', { name: 'Cashier' }).first().click();
await page.waitForTimeout(800);
const pins = page.locator('input[maxlength="1"]');
for (let i = 0; i < 6; i++) await pins.nth(i).fill('1');
await page.waitForTimeout(6000);
await page.getByRole('button', { name: /SHIFT OPEN/ }).click();
await page.waitForTimeout(1000);
await page.getByRole('button', { name: 'Close Shift', exact: true }).click();
await page.waitForTimeout(800);
const m = await page.evaluate(() => {
  const card = [...document.querySelectorAll('div')].find(d =>
    (d.className || '').toString().includes('h-[min(770px'));
  const body = [...card.querySelectorAll(':scope > div')].find(d =>
    (d.className || '').toString().includes('flex-1'));
  const wrap = body.children[0];
  const up = s => s.toUpperCase();
  const g = (a, b) => +(b.top - a.bottom).toFixed(1);
  const switcher = [...wrap.querySelectorAll('button')].find(b => b.textContent.trim() === 'Notes Tally').parentElement.getBoundingClientRect();
  const tallyLabel = [...wrap.querySelectorAll('label')].find(l => up(l.textContent).includes('NOTES & COINS')).getBoundingClientRect();
  const firstRow = [...wrap.querySelectorAll('span')].find(s => s.textContent.trim() === 'Rs 5,000').closest('div').getBoundingClientRect();
  const coinsRow = [...wrap.querySelectorAll('span')].find(s => s.textContent.trim() === 'Coins').closest('div').getBoundingClientRect();
  const sumLabelEl = [...wrap.querySelectorAll('label')].find(l => up(l.textContent).includes('CASH SUMMARY'));
  const noteLabelEl = [...wrap.querySelectorAll('label')].find(l => up(l.textContent).includes('CLOSING NOTE'));
  const closeButton = [...wrap.querySelectorAll('button')].find(b => b.textContent.includes('Close Shift & Save')).getBoundingClientRect();
  return {
    gaps: [
      g(switcher, tallyLabel),
      g(tallyLabel, firstRow),
      g(coinsRow, sumLabelEl.getBoundingClientRect()),
      g(sumLabelEl.getBoundingClientRect(), sumLabelEl.nextElementSibling.getBoundingClientRect()),
      g(sumLabelEl.nextElementSibling.getBoundingClientRect(), noteLabelEl.getBoundingClientRect()),
      g(noteLabelEl.getBoundingClientRect(), noteLabelEl.nextElementSibling.getBoundingClientRect()),
      g(noteLabelEl.nextElementSibling.getBoundingClientRect(), closeButton),
    ],
    overflow: body.scrollHeight - body.clientHeight,
  };
});
console.log('GAPS', JSON.stringify(m));
await browser.close();
