import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

register('./ts-alias-loader.mjs', import.meta.url);
const { balanceSheet } = await import('../lib/accounting-store.ts');
const { businessDateOf } = await import('../lib/pos-store.ts');
const { taxRowsByDay, taxTotalsOf } = await import('../lib/tax-rollup.ts');
const source = ts.createSourceFile('reports-screen.tsx', readFileSync(new URL('../components/reports/reports-screen.tsx', import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let builders;
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'builders') builders = node.initializer;
  ts.forEachChild(node, visit);
}
visit(source);
const money = (value) => String(value);
const sum = (rows, valueOf) => rows.reduce((total, row) => total + valueOf(row), 0);
const daySet = new Set(['2026-12-13']);
const stamp = (day) => new Date(`${day}T12:00:00`).getTime();
function build(id, scope) {
  const property = builders.properties.find((node) => node.name.text === id);
  assert.ok(property, `${id} must have a real builder`);
  const compiled = ts.transpileModule(`const build = ${property.initializer.getText(source)}; build();`, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText;
  return runInNewContext(compiled, { money, num: money, pct: money, sum, daySet, businessDateOf, ...scope });
}

const entries = [
  { date: '2026-12-12', lines: [{ accountId: '1000', debit: 10000, credit: 0 }, { accountId: '4000', debit: 0, credit: 10000 }] },
  { date: '2026-12-13', lines: [{ accountId: '5000', debit: 2000, credit: 0 }, { accountId: '1000', debit: 0, credit: 2000 }] },
  { date: '2026-12-14', lines: [{ accountId: '1000', debit: 90000, credit: 0 }, { accountId: '4000', debit: 0, credit: 90000 }] },
];
const balance = build('rpt-balance', { accounting: { entries }, balanceSheet });
assert.equal(balance.stats.find((stat) => stat.label === 'Total assets').value, '80');
assert.equal(balance.stats.find((stat) => stat.label === 'Posted trading result').value, '80');
assert.equal(balance.stats.find((stat) => stat.label === 'Balance check').value, '0');
assert.ok(balance.note.includes('2026-12-13'));
const pnl = build('rpt-pnl', { accounting: { entries, accounts: [
  { code: '1000', name: 'Cash', type: 'asset' },
  { code: '4000', name: 'Sales', type: 'revenue' },
  { code: '5000', name: 'Costs', type: 'expense' },
] } });
assert.equal(pnl.rows.length, 1);
assert.equal(pnl.rows[0].Code, '5000', 'P&L must exclude asset/liability account rows');
assert.equal(pnl.stats.find((stat) => stat.label === 'Profit').value, '-20');

const payouts = Array.from({ length: 125 }, (_, index) => ({ recordedAt: stamp('2026-12-13'), riderName: `Rider ${index}`, paisa: 100, count: 1, status: 'paid' }));
payouts.push({ recordedAt: stamp('2026-12-12'), riderName: 'Older payout', paisa: 900000, status: 'paid' });
const delivery = build('rpt-delivery', { win: [], riderPayouts: payouts, deliveryOverview: () => ({ completed: 0, tickets: 0, fees: 0 }) });
assert.equal(delivery.rows.length, 125, 'Report data must retain every matching row, including beyond row 100');
assert.equal(delivery.stats.find((stat) => stat.label === 'Rider payout paid').value, '125');
assert.ok(delivery.rows.every((row) => row.Rider !== 'Older payout'));

const reservations = build('rpt-reservations', { reservations: [], waitlist: [
  { status: 'seated', queuedAt: stamp('2026-12-12') - 600000, seatedAt: stamp('2026-12-12') },
  { status: 'seated', queuedAt: stamp('2026-12-13') - 300000, seatedAt: stamp('2026-12-13') },
] });
assert.equal(reservations.stats.find((stat) => stat.label === 'Avg wait').value, '5 min');

const tax = build('rpt-tax', { win: [], taxRowsByDay, taxTotalsOf, einvoice: [{ posOrderId: 'outside-period', status: 'accepted' }] });
assert.equal(tax.stats.find((stat) => stat.label === 'E-invoices accepted').value, '0');
console.log('PASS: balance-sheet cutoff and signs, period-filtered payouts/wait times/e-invoices, and complete report rows.');
