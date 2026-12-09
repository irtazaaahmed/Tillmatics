import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Execute the production map projection without importing browser-only Leaflet.
const path = new URL('../components/fleet/delivery-map.tsx', import.meta.url);
const source = fs.readFileSync(path, 'utf8');
const ast = ts.createSourceFile('delivery-map.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const declaration = ast.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === 'locatedOrderPoints');
assert.ok(declaration, 'Map projection must exist');
const compiled = ts.transpileModule(declaration.getText(ast), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const context = { exports: {} };
vm.runInNewContext(compiled, context);
const project = context.exports.locatedOrderPoints;
const orders = [{ key: 'unknown', address: 'Unresolved address' }, { key: 'known', address: ' Real Address ' }, { key: 'invalid', address: 'invalid address' }];
const result = project(orders, { 'real address': { lat: 33.7, lng: 73.1 }, 'invalid address': { lat: 150, lng: 73 } });
assert.deepEqual(Array.from(result, point => point.order.key), ['known']);
assert.equal(result[0].pos[0], 33.7);
assert.equal(result[0].pos[1], 73.1);
assert.equal(project([{ address: '' }], {}).length, 0);
assert.equal(project([{ address: 'bad' }], { bad: { lat: NaN, lng: 0 } }).length, 0);
console.log('Fleet map checks passed: normalized addresses, unresolved and invalid locations.');
