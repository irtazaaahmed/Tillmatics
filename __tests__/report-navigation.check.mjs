import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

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
const navigation = readSource('../lib/report-navigation.ts');
const navigationDeclaration = navigation.statements.find(ts.isVariableStatement).declarationList.declarations[0];
const popupCategories = Function(`return (${navigationDeclaration.initializer.expression.getText(navigation)});`)();
for (const statement of reports.statements) {
  if (!ts.isVariableStatement(statement)) continue;
  for (const declaration of statement.declarationList.declarations) {
    const name = declaration.name.getText(reports);
    if (['REPORT_CATEGORIES', 'GROUPS', 'META'].includes(name)) {
      declarations[name] = Function('REPORT_NAVIGATION', 'REPORT_CATEGORIES', `return (${declaration.initializer.getText(reports)});`)(popupCategories, declarations.REPORT_CATEGORIES);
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
const categories = declarations.REPORT_CATEGORIES;
const assigned = categories.flatMap((group) => group.reports);
assert.equal(categories.length, 6);
assert.deepEqual(categories.map((category) => category.reports.length), [5, 4, 7, 3, 4, 4]);
assert.equal(assigned.length, 27);
assert.equal(new Set(assigned).size, 27, 'Each report belongs to exactly one dropdown');
assert.deepEqual([...assigned].sort(), Object.keys(META).sort());
assert.deepEqual(popupCategories.map((category) => ({
  id: category.id, label: category.label, reports: category.reports.map((report) => report.id),
})), categories, 'The Reports popup and page must expose the same categories and reports');
for (const category of popupCategories) {
  for (const report of category.reports) assert.equal(report.label, META[report.id].title);
}
// Render the actual sidebar tree with controlled hook state, then exercise its
// hover and report click handlers without a browser or persisted business data.
const require = createRequire(import.meta.url);
const react = require('react');
const sidebarSource = readFileSync(new URL('../components/admin/admin-sidebar.tsx', import.meta.url), 'utf8');
const compiled = ts.transpileModule(sidebarSource, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX,
} }).outputText;
const Icon = () => null;
const items = [{ id: 'reports', label: 'Reports', icon: Icon, children: popupCategories.map((category) => ({
  id: category.id, label: category.label, icon: Icon,
  children: category.reports.map((report) => ({ ...report, icon: Icon })),
})) }];
const nodesOf = (node) => !node || typeof node !== 'object' ? [] : Array.isArray(node)
  ? node.flatMap(nodesOf) : [node, ...nodesOf(node.props?.children)];
for (const category of popupCategories) {
  let hook = 0;
  let hovered;
  let navigated;
  let flyout;
  const refs = [];
  const effects = [];
  const timers = new Map();
  const listeners = new Map();
  class TestElement { closest() { return null; } }
  const state = [false, 'reports', category.id];
  const exports = {};
  runInNewContext(compiled, { exports, Element: TestElement,
    document: { addEventListener: (name, handler) => listeners.set(name, handler), removeEventListener: (name) => listeners.delete(name) },
    setTimeout: (callback) => { const id = timers.size + 1; timers.set(id, callback); return id; },
    clearTimeout: (id) => timers.delete(id),
    require: (id) => {
    if (id === 'react') return { ...react, useCallback: (callback) => callback, useEffect: (effect) => effects.push(effect), useLayoutEffect() {}, useRef: () => { const ref = { current: null }; refs.push(ref); return ref; },
      useState(initial) { const index = hook++; return [index < state.length ? state[index] : initial, (value) => { if (index === 2) hovered = value; if (index === 1) flyout = value; }]; },
    };
    if (id === '@/lib/brand-store') return { useBrand: () => ({ name: 'Test' }) };
    if (id === 'lucide-react') return new Proxy({}, { get: () => Icon });
    return require(id);
  } });
  const props = { items, activeId: category.reports[0].id, collapsed: false,
    expandedGroups: [], onNavigate: (id) => { navigated = id; }, onLogout() {}, onToggleCollapse() {}, onToggleGroup() {},
  };
  const render = (expanded) => {
    hook = 0;
    state[2] = expanded;
    refs.length = 0;
    effects.length = 0;
    return exports.default(props);
  };
  const closedNodes = nodesOf(render(null));
  const closedRow = closedNodes.find((node) => node.type === 'li' && react.Children.toArray(node.props.children).some((child) => child.props?.['aria-controls'] === `nav-dropdown-${category.id}`));
  closedRow.props.onMouseEnter();
  assert.equal(hovered, category.id, 'Hovering a closed category opens it');
  const closedMenu = closedNodes.find((node) => node.type === 'li' && react.Children.toArray(node.props.children).some((child) => child.props?.['data-sidebar-flyout-trigger'] === 'reports'));
  closedMenu.props.onMouseLeave();
  assert.equal(timers.size, 0, 'Hover-opening a report list keeps the black popup open without an extra click');
  const tree = render(category.id);
  const nodes = nodesOf(tree);
  const row = nodes.find((node) => node.type === 'li' && react.Children.toArray(node.props.children).some((child) => child.props?.['aria-controls'] === `nav-dropdown-${category.id}`));
  assert.ok(row, `${category.label} must have an expandable popup row`);
  row.props.onMouseEnter();
  assert.equal(hovered, category.id);
  row.props.onMouseLeave?.();
  row.props.onBlur?.({ currentTarget: { contains: () => false }, relatedTarget: {} });
  const otherRow = nodes.find((node) => node.type === 'li' && react.Children.toArray(node.props.children).some((child) => child.props?.['aria-controls']?.startsWith('nav-dropdown-') && child.props['aria-controls'] !== `nav-dropdown-${category.id}`));
  otherRow.props.onMouseEnter();
  assert.equal(hovered, category.id, 'Moving anywhere across the black popup must not collapse or switch the open list');
  const categoryButton = nodes.find((node) => node.type === 'button' && node.props['aria-controls'] === `nav-dropdown-${category.id}`);
  refs.at(-1).current = 'reports';
  categoryButton.props.onClick();
  assert.equal(hovered, null, 'The open category collapses when its arrow is clicked');
  refs.at(-1).current = null;
  assert.ok(nodes.some((node) => node.type === 'ul' && node.props.id === `nav-dropdown-${category.id}`));
  for (const report of category.reports) {
    const button = nodes.find((node) => node.type === 'button' && node.props.children === report.label);
    assert.ok(button, `${report.label} must appear beneath its category`);
    button.props.onClick();
    assert.equal(navigated, report.id);
  }
  const trigger = nodes.find((node) => node.type === 'button' && node.props['data-sidebar-flyout-trigger'] === 'reports');
  const triggerEvent = { currentTarget: { getBoundingClientRect: () => ({ top: 0, bottom: 40, right: 80 }) } };
  trigger.props.onClick(triggerEvent);
  assert.equal(flyout, 'reports', 'Clicking an already hovered trigger pins the menu instead of dismissing it');
  const menuRow = nodes.find((node) => node.type === 'li' && react.Children.toArray(node.props.children).some((child) => child.props?.['data-sidebar-flyout-trigger'] === 'reports'));
  menuRow.props.onMouseLeave();
  assert.equal(timers.size, 0, 'A pinned popup must not schedule dismissal on mouse leave');
  hovered = category.id;
  row.props.onMouseEnter();
  row.props.onMouseLeave?.();
  assert.equal(hovered, category.id, 'An expanded report group stays visible inside the pinned popup');
  trigger.props.onClick(triggerEvent);
  assert.equal(flyout, null, 'Clicking the pinned trigger again closes it');
  trigger.props.onClick(triggerEvent);
  const cleanup = effects.find((effect) => effect.toString().includes('pointerdown'))();
  refs[0].current = { contains: (target) => target?.inside === true };
  listeners.get('pointerdown')({ target: { inside: true } });
  assert.equal(flyout, 'reports', 'Interacting inside the popup must keep it open');
  listeners.get('pointerdown')({ target: new TestElement() });
  assert.equal(flyout, null, 'Clicking outside closes the popup');
  trigger.props.onClick(triggerEvent);
  listeners.get('keydown')({ key: 'Escape' });
  assert.equal(flyout, null, 'Escape closes the popup');
  cleanup();
}
console.log('PASS: six hover groups, 27 report links, legacy routes, click-to-pin, pointer movement, outside click and Escape.');
