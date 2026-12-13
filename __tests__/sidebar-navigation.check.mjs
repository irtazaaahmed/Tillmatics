import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const parse = (path) => ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const source = parse('../components/admin/admin-panel.tsx');
const registry = parse('../lib/report-navigation.ts');
const reportDeclaration = registry.statements.find(ts.isVariableStatement).declarationList.declarations[0];
const reportNavigation = Function(`return (${reportDeclaration.initializer.expression.getText(registry)});`)();
const context = { REPORT_NAVIGATION: reportNavigation, ReservationIcon: () => null };
for (const statement of source.statements) {
  if (ts.isImportDeclaration(statement) && statement.importClause?.namedBindings && ts.isNamedImports(statement.importClause.namedBindings)) {
    for (const entry of statement.importClause.namedBindings.elements) context[entry.name.text] ??= () => null;
  }
}
let navigation;
let screenChain;
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'NAV_ITEMS') navigation = node.initializer;
  if (ts.isConditionalExpression(node) && node.whenTrue.getText(source).includes('<OverviewDashboard')) screenChain = node;
  ts.forEachChild(node, visit);
}
visit(source);
const items = runInNewContext(`(${navigation.getText(source)})`, context);
const expected = {
  dashboard: ['overview', 'analytics', 'notifications', 'actions'],
  pos: ['live-orders', 'held-orders', 'order-history', 'whatsapp-orders', 'refunds', 'reprint-log'],
  catalog: ['categories', 'products', 'recipes', 'combos', 'menu-engineering', 'allergens'],
  inventory: ['stock-levels', 'smart-buying', 'stock-movements', 'purchase-orders', 'receiving', 'stock-count', 'stock-transfer', 'production', 'batches-expiry', 'par-levels', 'suppliers', 'wastage'],
  finance: ['fin-expenses', 'fin-revenue', 'fin-invoices', 'fin-categories', 'fin-tax-summary', 'payables', 'receivables', 'register-cashup', 'petty-cash', 'bank-settlement', 'reconciliation'],
  accounting: ['chart-of-accounts', 'journal', 'general-ledger', 'trial-balance', 'pnl', 'balance-sheet', 'fixed-assets', 'cost-centres'],
  crm: ['segments', 'customers', 'credit-ledger', 'loyalty', 'gift-cards', 'coupons', 'feedback'],
  marketing: ['campaigns', 'discounts', 'offers', 'channels', 'commissions'],
  foh: ['tables', 'reservations', 'kds-settings', 'waiter-console', 'waitlist', 'floor-plan', 'catering'],
  fleet: ['delivery', 'riders', 'live-map', 'zone-map', 'rider-payouts', 'zones-fees', 'rider-console'],
  staff: ['team', 'shift-windows', 'attendance', 'payroll', 'roles', 'contracts', 'onboarding', 'expense-claims', 'reviews', 'certifications'],
  compliance: ['haccp', 'lot-recall', 'fbr', 'tax-authorities', 'equipment', 'documents'],
  administration: ['settings', 'integrations', 'audit-log', 'outlets', 'offline-sync', 'api'],
};
assert.equal(items.length, 14, 'All 13 operational modules plus Reports must remain');
const ids = new Set();
const leaves = [];
function walk(entries, owner) {
  const labels = new Set();
  for (const entry of entries) {
    assert.ok(!ids.has(entry.id), `Duplicate navigation ID: ${entry.id}`);
    assert.ok(!labels.has(entry.label), `Duplicate label in ${owner}: ${entry.label}`);
    ids.add(entry.id);
    labels.add(entry.label);
    if (entry.children) walk(entry.children, owner ?? entry.id);
    else {
      assert.ok(!entry.id.startsWith('rptgrp-'), 'Legacy report shortcuts must not duplicate the Reports module');
      if (entry.id.startsWith('rpt-')) assert.equal(owner, 'reports');
      leaves.push(entry);
    }
  }
}
walk(items);
for (const [owner, expectedIds] of Object.entries(expected)) {
  assert.deepEqual(Array.from(items.find((item) => item.id === owner).children, (child) => child.id).sort(), [...expectedIds].sort(), `Subtabs must belong to ${owner}`);
}
const conditions = [];
for (let branch = screenChain; ts.isConditionalExpression(branch); branch = branch.whenFalse) conditions.push(Function('activeTab', `return (${branch.condition.getText(source)});`));
for (const leaf of leaves) assert.ok(conditions.some((condition) => condition(leaf.id)), `${leaf.id} must mount a screen instead of a placeholder`);
console.log(`PASS: ${items.length} modules, ${leaves.length} unique screens, correct subtab ownership, no duplicate report shortcuts or missing routes.`);
