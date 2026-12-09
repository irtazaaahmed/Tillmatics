// Runnable source guard for the Overview rebuild. Node only, no test framework, no browser:
//   node --experimental-strip-types __tests__/overview-source.check.mjs
//
// The five Playwright overview checks need a browser binary this machine may not have, and a
// screenshot cannot prove that a tile stopped rendering fictional riders. These assertions read
// the source instead: the fabricated delivery map must stay deleted, every figure must go through
// a named rollup, and the honest-empty-state wording the board depends on must survive the next
// edit that "improves" a caption.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// fileURLToPath, not `.pathname` — this repo lives under a directory with spaces, which a URL
// would leave percent-encoded and every existsSync below would silently miss.
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BOARD = join(ROOT, 'components', 'admin', 'overview');

/** Comments are stripped so a banned shape cannot hide inside prose. */
function code(file) {
  return readFileSync(file, 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

let ran = 0;
const test = (name, fn) => {
  fn();
  ran += 1;
  console.log(`ok - ${name}`);
};

assert.ok(existsSync(BOARD), 'components/admin/overview must exist');
const files = readdirSync(BOARD).filter((f) => f.endsWith('.tsx') || f.endsWith('.ts'));
const all = files.map((f) => ({ name: f, src: code(join(BOARD, f)) }));
const joined = all.map((f) => f.src).join('\n');

test('the board is split into the tier files it was rebuilt as', () => {
  for (const expected of ['index.tsx', 'shell.tsx', 'money-strip.tsx', 'margin-band.tsx', 'money-charts.tsx', 'menu-insights.tsx', 'housekeeping-rail.tsx', 'ops-cards.tsx']) {
    assert.ok(files.includes(expected), `missing ${expected}`);
  }
});

test('no fixture riders, orders or map reach the Overview', () => {
  for (const banned of ['INITIAL_ORDERS', 'INITIAL_RIDERS', 'FleetMap', 'fleet-map-lazy', 'components/fleet/data']) {
    assert.ok(!joined.includes(banned), `the board still references ${banned}`);
  }
});

test('the old single-file board is gone and the shell mounts the new one', () => {
  assert.ok(!existsSync(join(ROOT, 'components', 'admin', 'overview-dashboard.tsx')), 'overview-dashboard.tsx should be deleted, not kept as a second board');
  const panel = readFileSync(join(ROOT, 'components', 'admin', 'admin-panel.tsx'), 'utf8');
  assert.match(panel, /components\/admin\/overview['"]/,'admin-panel must lazy-load components/admin/overview');
});

test('money is derived through the tested rollups, never recomputed in a card', () => {
  assert.match(joined, /from '@\/lib\/finance-rollup'/, 'the strip and charts must read lib/finance-rollup');
  assert.match(joined, /from '@\/lib\/overview-metrics'/, 'the tiles must read lib/overview-metrics');
  assert.match(joined, /from '@\/lib\/report-queries'/, 'food cost must come from the one bucket rule in lib/report-queries');
  assert.ok(!/subtotal\s*[-+]\s*.*discount/i.test(joined), 'a card must not re-derive gross from subtotal minus discount');
});

test('a screen never writes business data: no audit logging from the board', () => {
  assert.ok(!joined.includes('logActivity'), 'screens read stores; the store owns its own audit');
  // The board persists exactly two user preferences — the card layout and the
  // owner's daily sales target. Any further write must be a preference key too,
  // never a business record or an audit entry.
  const writes = [...joined.matchAll(/localStorage\.setItem\(([^,]+)/g)].map((m) => m[1].trim()).sort();
  assert.deepEqual(writes, ['TARGET_KEY', 'storageKey'], 'a new board write needs a preference key, not a data store');
});

test('the honesty captions that make a dash readable are present', () => {
  const strip = all.find((f) => f.name === 'money-strip.tsx').src;
  assert.match(strip, /Collected less expenses/, 'net position must say what it is');
  assert.match(strip, /Cancelled excluded/, 'the ticket count must disclose cancelled tickets');
  assert.match(strip, /Sales per ticket/, 'AOV must disclose its per-ticket base');
  const band = all.find((f) => f.name === 'margin-band.tsx').src;
  assert.match(band, /No payroll posted/, 'labour must distinguish an unposted run from free labour');
  assert.match(band, /Booked stock cost/, 'food cost must disclose its base');
  assert.match(band, /No stock draw recorded/, 'and say so when nothing was consumed');
});

test('no fabricated ops data, no random values, no timers', () => {
  for (const banned of ['Math.random', 'setInterval', 'seedDemo', 'DEMO_', 'mock']) {
    assert.ok(!joined.includes(banned), `the board contains ${banned}`);
  }
});

test('currency comes from the formatter, never a literal symbol', () => {
  assert.ok(!/["'`][^"'`]*Rs\s/.test(joined), 'a literal Rs was written into the board');
  assert.match(joined, /formatMoney|formatKpiMoney/, 'money must render through the currency formatter');
});

test('the order trend keeps its area fill and mean line', () => {
  const charts = all.find((f) => f.name === 'money-charts.tsx').src;
  assert.match(charts, /id="overview-order-trend-fill"/, 'the gradient definition must exist');
  assert.match(charts, /fill="url\(#overview-order-trend-fill\)"/, 'the area must paint with it');
  assert.match(charts, /strokeDasharray="5 4"/, 'the period mean is the dashed reference line');
});

test('the empty states the checks promise are literal strings', () => {
  assert.match(joined, /No dishes ordered/);
  assert.match(joined, /No insights yet/);
  assert.match(joined, /No orders in this period/);
  assert.match(joined, /No sales and no expenses in this period/);
  assert.match(joined, /Nothing needs you right now/);
});

test('a tile with no previous window claims no direction', () => {
  // pctChange returns '' when there is nothing to compare against, and the strip used to paint a
  // green arrow anyway. The arrow must follow the number's own sign and stay hidden with no delta.
  const ui = code(join(ROOT, 'components', 'reports', 'report-ui.tsx'));
  assert.match(ui, /delta\.trim\(\)\.startsWith\('-'\)/, 'the arrow no longer follows the good/bad colour');
  assert.match(ui, /delta\.trim\(\) \?/, 'an empty delta renders no trend chip');
});

test('the DOM hooks the browser checks select through are stamped on the board', () => {
  // Renaming one of these silently turns the Playwright overview checks into `waitFor`
  // timeouts. A source guard is the only place left where the pairing can be stated while
  // both sides are visible.
  const index = all.find((f) => f.name === 'index.tsx').src;
  for (const tier of ['money', 'channels', 'menu']) {
    assert.match(index, new RegExp(`data-overview-tier="${tier}"`), `tier ${tier} lost its hook`);
  }
  for (const grid of ['overview-sales-costs', 'overview-alerts', 'overview-main', 'overview-menu']) {
    assert.match(index, new RegExp(`<Grid name="${grid}">`), `grid ${grid} lost its name`);
  }
  assert.match(all.find((f) => f.name === 'money-strip.tsx').src, /<OverviewGrid name="money">/, 'the strip must render through the money grid');
  assert.match(all.find((f) => f.name === 'layout-editor.tsx').src, /data-overview=\{money \? 'money-strip' : undefined\}/, 'the money grid must stamp the strip hook');
});

console.log(`\n${ran} source guards passed`);
