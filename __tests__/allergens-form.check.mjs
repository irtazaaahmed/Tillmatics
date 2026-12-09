// node __tests__/allergens-form.check.mjs
// Runs the actual allergen register screen with the real store contract stubbed at the
// same seam the store owns (useAllergens / setAllergens persisting a bare JSON array).
// Pins: rendering never mutates storage, typing never creates partial records, the
// add-dialog validates duplicates and blanks, toggles persist, and search never writes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const state = [];
const memos = [];
let cursor = 0;
let memoCursor = 0;
let mounted = false;
let stored = JSON.stringify([{ id: 'existing', name: 'Dairy', isActive: true }]);
let writes = 0;
const module = { exports: {} };
const code = ts.transpileModule(readFileSync('components/catalog/allergens.tsx', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
runInNewContext(code, {
  module, exports: module.exports, Date, Array, JSON,
  window: {
    localStorage: { getItem: () => stored, setItem: (_key, value) => { stored = value; writes++; } },
    addEventListener: () => {},
    removeEventListener: () => {},
  },
  document: { addEventListener: () => {}, removeEventListener: () => {} },
  require(name) {
    if (name === 'react') return {
      useState(initial) {
        const index = cursor++;
        if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial;
        return [state[index], (value) => { state[index] = typeof value === 'function' ? value(state[index]) : value; }];
      },
      useRef: (initial) => ({ current: initial }),
      useEffect: (fn) => { if (!mounted) fn(); },
      useMemo: (fn, deps) => {
        const index = memoCursor++;
        const previous = memos[index];
        if (previous && deps.every((value, offset) => Object.is(value, previous.deps[offset]))) return previous.value;
        const value = fn();
        memos[index] = { deps, value };
        return value;
      },
    };
    if (name === 'lucide-react') return new Proxy({}, { get: (_target, key) => String(key) });
    if (name.endsWith('/allergen-store')) return {
      useAllergens: () => JSON.parse(stored),
      setAllergens: (next) => { stored = JSON.stringify(next); writes++; },
    };
    if (name.endsWith('/pos-products')) return { usePosCatalogProducts: () => [] };
    if (name.endsWith('/crm-store')) return { useCustomers: () => [] };
    if (name.endsWith('/allergen-check')) return { allergenKey: (name2) => String(name2).trim().toLowerCase() };
    if (name.endsWith('/report-ui')) return { StatCard: 'StatCard' };
    if (name.endsWith('/switch')) return { Switch: 'Switch' };
    if (name.endsWith('/dialog')) return {
      Dialog: 'Dialog', DialogContent: 'DialogContent', DialogHeader: 'DialogHeader',
      DialogTitle: 'DialogTitle', DialogDescription: 'DialogDescription',
    };
    if (name.endsWith('/utils')) return { cn: (...values) => values.filter(Boolean).join(' ') };
    return require(name);
  },
});
function render() { cursor = 0; memoCursor = 0; const tree = module.exports.default(); mounted = true; return tree; }
function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  return [tree, ...nodes(tree.props?.children)];
}
const nameInput = () => nodes(render()).find((node) => node.type === 'input' && node.props.id === 'allergen-name');
function enter(value) { nameInput().props.onChange({ target: { value } }); }
function submit() { nodes(render()).find((node) => node.type === 'form').props.onSubmit({ preventDefault() {} }); }
const text = (tree) => {
  if (Array.isArray(tree)) return tree.map(text).join('');
  if (tree && typeof tree === 'object') return text(tree.props?.children);
  return tree === null || tree === undefined || typeof tree === 'boolean' ? '' : String(tree);
};
render();
assert.equal(writes, 0, 'rendering must not mutate storage');
enter('S'); enter('Se'); enter('Sesame');
assert.equal(JSON.parse(stored).length, 1, 'typing must not create partial allergen records');
assert.equal(writes, 0);
submit();
assert.equal(JSON.parse(stored).length, 2);
assert.equal(JSON.parse(stored)[1].name, 'Sesame');
assert.equal(nameInput().props.value, '', 'a saved allergen clears the draft field');
enter(' sesame '); submit();
assert.equal(JSON.parse(stored).length, 2, 'duplicate names must not create another record');
enter('   '); submit();
assert.equal(JSON.parse(stored).length, 2, 'blank names must not create records');
nodes(render()).find((node) => node.type === 'Switch' && node.props['aria-label'] === 'Deactivate Sesame').props.onCheckedChange(false);
assert.equal(JSON.parse(stored)[1].isActive, false, 'status changes must persist');
nodes(render()).find((node) => node.props?.['aria-label'] === 'Search allergens').props.onChange({ target: { value: 'no match' } });
assert.match(text(render()), /No allergens found/, 'an empty search states itself');
assert.equal(JSON.parse(stored).length, 2, 'search must never add or remove records');
console.log('allergens-form: add, duplicate/blank validation, status and search checks passed');
