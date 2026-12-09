// Source guard for the one-line table empty state.
//   node __tests__/table-empty-state.check.mjs
// Every ERP table shows the same thing when it has no rows: its real header
// stays put and the body holds one quiet, centred line — the Stock Levels
// shape. This guard keeps that true project-wide:
//   1. an empty state rendered inside a <td> is the `row` variant of EmptyPanel
//      and the cell reads exactly className="px-3 py-0 align-middle";
//   2. no artwork panel is ever placed inside a <tbody> in place of rows;
//   3. the handful of big EmptyPanels that legitimately survive in table
//      screens (chart panels, card-only views, the Low Stock all-clear card) are
//      pinned by file, so a new table-swapping panel fails the check;
//   4. EmptyPanel still has the `row` branch every screen renders through.
// Source files are CRLF on this machine; regexes run on LF-normalised text.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const COMPONENTS = path.resolve(process.cwd(), 'components');
const CELL_CLASS = 'px-3 py-0 align-middle';
// Self-closing panel call, tolerating element props such as glyph={<Bell … />}.
const PANEL_RE = /<(EmptyPanel|LiveEmptyState)\b((?:[^<]|<[^>]*>)*?)\/>/g;

/* Screen-level panels that are NOT a table's empty state, by file. Each one sits
   beside a table rather than instead of it: a chart with nothing to plot, a
   card/grid/map branch, or (Low Stock) an all-clear card whose stat tiles are
   the point. Adding a file here means deciding that a table header is allowed to
   disappear, so it should stay short. */
const NON_TABLE_PANELS = new Set([
  'finance/revenue-screen.tsx', // tender-mix donut
  'finance/taxes-screen.tsx', // tax-mix donut
  'inventory/expenses.tsx', // category-breakdown bars
  'inventory/wastage.tsx', // reason-breakdown bars
  'inventory/receiving.tsx', // delivery-attempt cards in the drawer
  'inventory/low-stock.tsx', // "All items well stocked" all-clear card
  'fleet/fleet-command.tsx', // riders card view
  'foh/tables.tsx', // floor card view
  'operations/live-orders.tsx', // md:hidden card grid + LiveEmptyState feed
]);

/* `<EmptyState>` belongs to the shared module-ui primitives, so it is policed
   separately: it may never stand in for an empty table. The three files below do
   put it in front of a table, but their condition is "this screen has not read
   or searched yet" (server render, localStorage read, blank lot-code box), not
   "there are no rows" — those tables have no rows to show either way. */
const PRE_READ_GATES = new Set([
  'admin/api-screen.tsx', // connections === null during server render
  'admin/offline-sync-screen.tsx', // !entries — the device audit has not run
  'compliance/recall-screen.tsx', // !query.trim() — no lot code typed yet
]);
const EMPTY_STATE_RE = /<EmptyState\b(?:[^<]|<[^>]*>)*?\/>/g;

const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full);
    else if (name.endsWith('.tsx')) files.push(full);
  }
})(COMPONENTS);
assert.ok(files.length > 100, `expected a large component tree, found ${files.length} files`);

const read = (p) => readFileSync(p, 'utf8').replace(/\r/g, '');
const rel = (p) => path.relative(COMPONENTS, p).replace(/\\/g, '/');

/** True when `head` (source up to a position) sits inside an unclosed tag pair. */
function inside(head, tag) {
  return head.lastIndexOf(`<${tag}`) > head.lastIndexOf(`</${tag}>`);
}

let standardCells = 0;
const offPatternCells = [];
const artworkInBody = [];
const emptyStateSwaps = [];
const strayPanels = [];
const panelFiles = new Set();

for (const file of files) {
  const src = read(file);
  const where = rel(file);
  const hasErpTable = src.includes('data-erp-table');

  for (const match of src.matchAll(PANEL_RE)) {
    const [call, tag, props] = match;
    const head = src.slice(0, match.index);
    const inCell = inside(head, 'td') && inside(head, 'table');
    const isRow = /\brow\b/.test(props);

    if (inCell) {
      standardCells += 1;
      const cellStart = head.lastIndexOf('<td');
      const cellTag = src.slice(cellStart, src.indexOf('>', cellStart) + 1);
      if (!cellTag.includes(`className="${CELL_CLASS}"`)) offPatternCells.push(`${where}: ${cellTag}`);
      if (!isRow || tag !== 'EmptyPanel') artworkInBody.push(`${where}: <${tag}> in a table cell`);
      continue;
    }
    if (inside(head, 'tbody') && inside(head, 'table') && !isRow) {
      artworkInBody.push(`${where}: <${tag}> artwork panel inside <tbody>`);
      continue;
    }
    if (!isRow && hasErpTable && (tag === 'EmptyPanel' || tag === 'LiveEmptyState')) {
      panelFiles.add(where);
      if (!NON_TABLE_PANELS.has(where)) strayPanels.push(`${where}:${head.split('\n').length} <${tag}>`);
    }
  }

  /* 3b — `<EmptyState>` standing in front of a table. */
  for (const m of src.matchAll(EMPTY_STATE_RE)) {
    const after = src.slice(m.index + m[0].length, m.index + m[0].length + 160);
    const branch = after.replace(/^\s*\)\s*:\s*\(\s*/, '');
    if (/^<table\b|^<Table\b|^<div[^>]*>\s*<table/.test(branch) && !PRE_READ_GATES.has(where)) {
      emptyStateSwaps.push(`${where}:${src.slice(0, m.index).split('\n').length}`);
    }
  }
}

assert.ok(standardCells > 100, `only ${standardCells} standard empty cells found — a mass regression?`);
assert.ok(offPatternCells.length === 0, `off-pattern empty cells:\n  ${offPatternCells.join('\n  ')}`);
assert.ok(emptyStateSwaps.length === 0, `an EmptyState card is hiding a table header in:\n  ${emptyStateSwaps.join('\n  ')}`);
assert.ok(artworkInBody.length === 0, `artwork inside table bodies:\n  ${artworkInBody.join('\n  ')}`);
assert.ok(
  strayPanels.length === 0,
  `a table screen now shows an artwork panel where a one-line empty row belongs:\n  ${strayPanels.join('\n  ')}`,
);

const ui = read(path.join(COMPONENTS, 'inventory/inventory-ui.tsx'));
assert.match(
  ui,
  /if \(row\) return <p className="text-center text-\[11px\] font-medium text-slate-500">\{title\}<\/p>/,
  'EmptyPanel lost its row variant — every table empty state renders through it',
);

console.log(
  `table empty-state guard: ${standardCells} standard cells across ${files.length} component files, ` +
    `${panelFiles.size} files keep a deliberate non-table panel, 0 off-pattern cells`,
);
