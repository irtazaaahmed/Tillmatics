import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const layout = readFileSync('app/layout.tsx', 'utf8');
const boot = layout.match(/__html: `(\(function\(\).*?)`/)[1];
for (const saved of ['dark', 'light', null]) {
  const classes = new Set(['dark', 'bg-background']);
  runInNewContext(boot, {
    localStorage: { getItem: () => saved },
    window: { matchMedia: () => ({ matches: true }) },
    document: { documentElement: { classList: {
      remove: (name) => classes.delete(name),
      add: (name) => classes.add(name),
    } } },
  });
  assert.ok(classes.has('light'));
  assert.ok(!classes.has('dark'));
  assert.ok(classes.has('bg-background'));
}
console.log('Light mode startup checks passed');
