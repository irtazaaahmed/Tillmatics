// Transitive liveness for the vendored primitive directories.
//
// A file is LIVE if an app-owned root reaches it through import/require
// specifiers, where roots are everything outside components/ui and
// components/reui (app code, lib, hooks, tests, scripts, electron).
// A ui file imported only by another dead ui file is still dead.
//
// Then, because an import graph cannot see a check script that reads a file by
// path, every dead basename is also swept as a plain string across the repo.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const rel = (p) => p.slice(ROOT.length + 1).replace(/\\/g, '/');

const walk = (dir, acc = []) => {
  if (!existsSync(dir)) return acc;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.next' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (/\.(tsx|ts|mjs|cjs)$/.test(name)) acc.push(rel(p));
  }
  return acc;
};

const files = ['app', 'components', 'lib', 'hooks', 'services', 'types', '__tests__', 'scripts', 'electron']
  .flatMap((d) => walk(join(ROOT, d)));

const VENDORED = /^(components\/ui|components\/reui)\//;
const roots = files.filter((f) => !VENDORED.test(f));

// Resolve a specifier to a repo-relative file, trying the extensions TS does.
const resolveSpec = (from, spec) => {
  if (!spec.startsWith('.') && !spec.startsWith('@/')) return null;
  const base = spec.startsWith('@/')
    ? join(ROOT, spec.slice(2))
    : resolve(join(ROOT, dirname(from)), spec);
  const relBase = base.slice(ROOT.length + 1).replace(/\\/g, '/');
  for (const cand of [relBase, `${relBase}.tsx`, `${relBase}.ts`, `${relBase}.mjs`, `${relBase}/index.tsx`, `${relBase}/index.ts`]) {
    if (files.includes(cand)) return cand;
  }
  return null;
};

const SPEC_RE = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]|require\(\s*['"]([^'"]+)['"]\s*\)/g;

const edges = new Map();
for (const f of files) {
  const src = readFileSync(join(ROOT, f), 'utf8');
  const deps = new Set();
  for (const m of src.matchAll(SPEC_RE)) {
    const hit = resolveSpec(f, m[1] || m[2]);
    if (hit) deps.add(hit);
  }
  edges.set(f, deps);
}

const live = new Set();
const stack = [...roots];
while (stack.length) {
  const f = stack.pop();
  if (live.has(f)) continue;
  live.add(f);
  for (const d of edges.get(f) || []) if (!live.has(d)) stack.push(d);
}

const vendored = files.filter((f) => VENDORED.test(f));
const dead = vendored.filter((f) => !live.has(f));

console.log(`files scanned: ${files.length} | roots: ${roots.length} | vendored: ${vendored.length} | dead by graph: ${dead.length}\n`);

// String sweep: a dead file can still be read by path from a check script.
// Match only (a) the exact file path, or (b) the basename as a whole word
// inside a quote — `badge` must not match a `badge:` property.
const allText = files.map((f) => ({ f, src: readFileSync(join(ROOT, f), 'utf8') }));
for (const d of dead) {
  const base = d.split('/').pop().replace(/\.(tsx|ts)$/, '');
  const refs = [];
  for (const { f, src } of allText) {
    if (f === d) continue;
    const lineOf = (i) => src.slice(0, i).split('\n').length;
    for (const m of src.matchAll(new RegExp(`['"\`][^'"\`]*\\b${base}\\b[^'"\`]*['"\`]`, 'g'))) {
      if (!/[\\/]/.test(m[0]) && !/from|import|require/i.test(src.slice(Math.max(0, m.index - 40), m.index))) continue;
      refs.push(`${f}:${lineOf(m.index)}  ${m[0].trim().slice(0, 70)}`);
    }
    for (const m of src.matchAll(new RegExp(d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'))) {
      refs.push(`${f}:${lineOf(m.index)}  exact path`);
    }
  }
  const uniq = [...new Set(refs)];
  console.log(`${d.padEnd(44)} ${uniq.length ? `REAL REFS ${uniq.length}` : 'no reference'}`);
  for (const r of uniq.slice(0, 3)) console.log(`     ${r}`);
}
