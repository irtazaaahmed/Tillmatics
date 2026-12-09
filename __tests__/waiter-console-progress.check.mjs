// Runs the actual screen with deterministic store snapshots and hook updates.
// node __tests__/waiter-console-progress.check.mjs
// Covers the rebuilt floor board's three live contracts: occupancy comes from the
// shared heldOrderByTable rule (held + live on the filtered board), a narrowed
// search renders the honest empty panel, and kitchen readiness follows the
// cross-tab pos:kds-item-done storage key — including its clearing.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const at = Date.now() - 60_000;
const held = { id: 'held', tableNumber: '1', invoiceLabel: 'BP-00001', createdAt: at, total: 100, orderItems: [] };
const live = { orderNumber: 2, createdAt: at, orderType: 'dine-in', tableNumber: '2', status: 'UNPAID', total: 200, items: [{ name: 'Meal', quantity: 1 }] };
const tables = [1, 2].map((number) => ({ id: String(number), name: String(number), area: 'Main', seats: 4, isActive: true, sortOrder: number }));
let stored = '{}';
const listeners = new Map();
const state = [];
const memos = [];
let cursor = 0;
let memoCursor = 0;
let mounted = false;
const module = { exports: {} };
const source = ts.transpileModule(readFileSync('components/foh/waiter-console.tsx', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
runInNewContext(source, {
  module, exports: module.exports, Date, Map, Set,
  // The board keeps one elapsed-clock interval open; the sandbox never lets it fire.
  setInterval: () => 0,
  clearInterval: () => {},
  window: { localStorage: { getItem: () => stored }, addEventListener: (name, listener) => listeners.set(name, listener), removeEventListener: (name) => listeners.delete(name) },
  require(name) {
    if (name === 'react') return {
      useMemo: (fn, deps) => {
        const index = memoCursor++;
        const previous = memos[index];
        if (previous && deps.every((value, offset) => Object.is(value, previous.deps[offset]))) return previous.value;
        const value = fn();
        memos[index] = { deps, value };
        return value;
      },
      useEffect: (fn) => { if (!mounted) fn(); },
      useState: (initial) => {
        const index = cursor++;
        if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [state[index], (value) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
      },
    };
    if (name === 'lucide-react') return new Proxy({}, { get: (_, key) => String(key) });
    if (name.endsWith('/csv-export')) return { registerExportProvider: () => () => {} };
    if (name.endsWith('/report-ui')) return { StatCard: 'StatCard' };
    if (name.endsWith('/popover')) return { Popover: 'Popover', PopoverContent: 'PopoverContent', PopoverTrigger: 'PopoverTrigger' };
    if (name.endsWith('/inventory-ui')) return {
      Button: 'Button',
      EmptyPanel: 'EmptyPanel',
      FieldLabel: 'FieldLabel',
      Modal: 'Modal',
      useToast: () => ({ push: () => {} }),
    };
    if (name.endsWith('/utils')) return { cn: (...values) => values.filter(Boolean).join(' ') };
    if (name.endsWith('/kds-item-done')) return { KDS_ITEM_DONE_KEY: 'pos:kds-item-done', parseItemDoneMap: (raw) => JSON.parse(raw || '{}'), itemDoneKey: (order, index) => `${order.orderNumber}-${order.createdAt}-${index}` };
    if (name.endsWith('/pos-store')) return {
      usePosTables: () => tables, usePosHeldOrders: () => [held], usePosOrders: () => [live],
      heldOrderByTable: (orders) => new Map(orders.map((order) => [order.tableNumber, order])),
      businessDateOf: () => '2026-11-30', orderOvertimeMs: () => 20 * 60_000,
      formatMoney: (amount) => `Rs ${amount}`, formatTableLabel: (number) => `Table ${number}`,
      setOrders: () => {}, setHeldOrders: () => {}, setOrderKitchenStatus: () => {},
    };
    if (name.endsWith('/staff-store')) return { useStaff: () => [] };
    return require(name);
  },
});
function render() {
  cursor = 0;
  memoCursor = 0;
  const tree = module.exports.default();
  mounted = true;
  return tree;
}
function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return [tree, ...nodes(tree.props?.children)];
}
const occupancy = (tree) =>
  nodes(tree).find((node) => node.type === 'StatCard' && node.props.label === 'Occupied Tables').props.value;
const text = (tree) => {
  if (Array.isArray(tree)) return tree.map(text).join('');
  if (tree && typeof tree === 'object') return text(tree.props?.children);
  return tree === null || tree === undefined || typeof tree === 'boolean' ? '' : String(tree);
};
let tree = render();
assert.equal(occupancy(tree), '2 / 2', 'one held ticket and one live dine-in occupy both active tables');
assert.match(text(tree), /0\/1 ready/);
nodes(tree).find((node) => node.type === 'input').props.onChange({ target: { value: 'no such table' } });
tree = render();
assert.equal(occupancy(tree), '0 / 0', 'the occupancy KPI reflects the board the operator is looking at');
assert.ok(
  nodes(tree).some((node) => node.type === 'EmptyPanel' && node.props.title === 'No tables match your filters'),
);
nodes(tree).find((node) => node.type === 'input').props.onChange({ target: { value: '' } });
stored = JSON.stringify({ [`2-${at}-0`]: true });
listeners.get('storage')({ key: 'pos:kds-item-done' });
tree = render();
assert.match(text(tree), /1\/1 ready/, 'cross-tab kitchen ticks must update the floor cards');
stored = '{}';
listeners.get('storage')({ key: null });
assert.match(text(render()), /0\/1 ready/, 'clearing storage must clear kitchen progress');
console.log('waiter-console-progress: occupancy, empty panel and kitchen-update regressions passed');
