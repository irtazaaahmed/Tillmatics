import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

function filesIn(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesIn(path.join(dir, entry.name)) : entry.name.endsWith('.tsx') ? [path.join(dir, entry.name)] : []);
}
const component = fs.readFileSync('components/shared/subtab-filters.tsx', 'utf8');
const { outputText } = ts.transpileModule(component, {
  compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
});
const { createRequire } = await import('node:module');
const require = createRequire(import.meta.url);
const { createElement } = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const exports = {};
new Function('exports', 'require', outputText)(exports, require);
const html = renderToStaticMarkup(createElement(exports.SubtabFilters, null,
  createElement('button', null, 'All Types'), createElement('button', null, 'All Statuses')));
assert.match(html, /All Types/);
assert.match(html, /All Statuses/);
assert.equal(html.match(/<button/g)?.length, 2, 'Unexpected extra filter trigger');
let checked = 0;
for (const file of filesIn('components')) {
  const source = fs.readFileSync(file, 'utf8');
  if (!source.includes('<SubtabFilters>')) continue;
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  assert.equal(tree.parseDiagnostics.length, 0, `${file}: invalid TSX`);
  function visit(node) {
    if (ts.isJsxElement(node) && node.openingElement.tagName.getText(tree) === 'SubtabFilters') {
      assert(node.children.some((child) => !ts.isJsxText(child)), `${file}: empty filters`);
      assert(!/placeholder=["']Search/.test(node.getText(tree)), `${file}: search moved into filters`);
      const siblings = node.parent.children ?? [];
      assert.equal(siblings.filter((child) => ts.isJsxElement(child) && child.openingElement.tagName.getText(tree) === 'SubtabFilters').length, 1, `${file}: duplicate Filter buttons`);
      checked++;
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  const baseline = path.join('.run/filter-baseline', file.replace(/[\\/]/g, '__'));
  if (fs.existsSync(baseline)) {
    const before = fs.readFileSync(baseline, 'utf8');
    for (const attribute of ['onChange', 'onClick', 'onKeyDown', 'placeholder']) {
      const count = (text) => (text.match(new RegExp(`\\b${attribute}=`, 'g')) ?? []).length;
      assert.equal(count(source), count(before), `${file}: ${attribute} changed`);
    }
  }
}
assert(checked > 0, 'No consolidated toolbars found');
console.log(`${checked} toolbars passed: direct filters, search outside, existing handlers preserved.`);
