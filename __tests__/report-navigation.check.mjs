import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const readSource = (path) => ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const panel = readSource('../components/admin/admin-panel.tsx');
const reports = readSource('../components/reports/reports-screen.tsx');

// Exercise the actual shell branch that mounts ReportsScreen. Category IDs
// previously fell through to TabSlot even though their dropdowns existed.
let condition;
function visit(node) {
  if (ts.isConditionalExpression(node) && /^\(\s*<ReportsScreen\b/.test(node.whenTrue.getText(panel))) {
    condition = node.condition.getText(panel);
  }
  ts.forEachChild(node, visit);
}
visit(panel);
assert.ok(condition, 'The shell must route to ReportsScreen');
const routesToReports = Function('activeTab', `return (${condition});`);
const declarations = {};
for (const statement of reports.statements) {
  if (!ts.isVariableStatement(statement)) continue;
  for (const declaration of statement.declarationList.declarations) {
    const name = declaration.name.getText(reports);
    if (name === 'GROUPS' || name === 'META') {
      declarations[name] = Function(`return (${declaration.initializer.getText(reports)});`)();
    }
  }
}
const { GROUPS, META } = declarations;
for (const id of [...GROUPS.map((group) => group.id), ...Object.keys(META)]) {
  assert.equal(routesToReports(id), true, `${id} must open ReportsScreen, not the placeholder`);
}
for (const id of ['overview', 'products', 'reports', 'team']) {
  assert.equal(routesToReports(id), false, `${id} must keep its own screen`);
}
const categories = GROUPS.filter((group) => group.id.startsWith('rptg-'));
const assigned = categories.flatMap((group) => group.reports);
assert.equal(categories.length, 11);
assert.equal(assigned.length, 27);
assert.equal(new Set(assigned).size, 27, 'Each report belongs to exactly one dropdown');
assert.deepEqual([...assigned].sort(), Object.keys(META).sort());
console.log('PASS: all 11 categories, legacy groups and 27 reports open ReportsScreen; dropdown coverage is complete.');
