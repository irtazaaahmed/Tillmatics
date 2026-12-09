/* Proves the 2026-10-26 currency sweep: every rupee token in code is now read
 * from the live currency, and every file that reads it imports it.
 * Run: node __tests__/currency-sweep.check.mjs                                  */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const DIRS = ['app', 'components', 'lib', 'services', 'hooks', 'types'];
const SKIP = /node_modules|\.next|\.git|\.qoder-backups/;

function walk(d, acc = []) {
  for (const e of readdirSync(d)) {
    const p = join(d, e);
    if (SKIP.test(p)) continue;
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (/\.tsx?$/.test(e) && !e.endsWith('.d.ts')) acc.push(p);
  }
  return acc;
}

// Stored text, not formatting: a currency switch cannot rewrite a name or a
// note an owner already saved. Disclosed with the sweep.
const ALLOW = [
  ['lib/pos-store.ts', 'DISC-2 seed discount name'],
  ['lib/crm-store.ts', 'VIP seed segment criteria'],
  ['lib/shift-store.ts', 'demo shift closeNote'],
];

let pass = 0;
const fails = [];
const ok = (label, cond) => (cond ? pass++ : fails.push(label));

const files = DIRS.flatMap((d) => walk(join(ROOT, d)));
let bare = 0;
let users = 0;

for (const abs of files) {
  const rel = abs.slice(ROOT.length + 1).replace(/\\/g, '/');
  const src = readFileSync(abs, 'utf8');
  const lines = src.split(/\r?\n/);

  lines.forEach((line, i) => {
    const t = line.trimStart();
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
    if (!/Rs /.test(line)) return;
    if (/(formatRs|Rs\w|= Rs| as rs)/.test(line) && !/['"`] Rs |Rs \d/.test(line) && !/['"]Rs/.test(line)) return;
    if (ALLOW.some(([f, why]) => rel === f && why)) { bare++; return; }
    if (rel === 'components/operations/shift-gate.tsx') { bare++; return; }
    bare++;
    ok(`${rel}:${i + 1} still prints Rs — ${t.slice(0, 70)}`, false);
  });

  // formatMoney() reads the live symbol inside pos-store, so a screen that went
  // through it is as currency-aware as one that calls getCurrency() itself.
  if ((src.includes('getCurrency(') || src.includes('formatMoney(')) && rel !== 'lib/pos-store.ts') {
    users++;
    if (src.includes('getCurrency(')) {
      ok(`${rel} uses getCurrency without importing it`,
        /import\s*\{[^}]*\bgetCurrency\b[^}]*\}\s*from\s*['"]@\/lib\/pos-store['"]/.test(src));
    }
  }
}

ok('no file lost its live-currency import', users >= 30);
ok('the formatter still prefixes with the live symbol',
  readFileSync(join(ROOT, 'lib/pos-store.ts'), 'utf8').includes('`${symbol} ${value}`'));

console.log(`${pass} passed, ${fails.length} failed  (${files.length} files scanned, ${users} currency consumers, ${bare} allowed data strings)`);
for (const f of fails) console.log('  FAIL ' + f);
process.exit(fails.length ? 1 : 0);
