// Which raw palette utilities do the screens use that the dark compatibility
// layer in app/globals.css does not remap? Ranked by call sites.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const rel = (p) => p.slice(ROOT.length + 1).replace(/\\/g, '/');

const walk = (dir, acc = []) => {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, acc);
    else if (/\.(tsx|ts)$/.test(name)) acc.push(p);
  }
  return acc;
};

const PALETTE = 'white|black|gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose';
const UTIL = 'bg|text|border|from|to|via|fill|stroke|ring|divide|outline|placeholder|decoration|accent|caret|shadow|underline';

// 1. Base utilities the compatibility layer already remaps (variant prefixes
//    and /opacity suffixes are compared separately below).
const cssAll = readFileSync(join(ROOT, 'app/globals.css'), 'utf8');
// Only the compatibility block counts as coverage — not stray palette selectors
// elsewhere in the stylesheet.
const from = cssAll.indexOf('Dark scheme compatibility');
const to = cssAll.indexOf('Dark scheme: hardcoded-hex module rules');
const css = cssAll.slice(from, to > from ? to : cssAll.length);
const covered = new Set();
for (const m of css.matchAll(new RegExp(`(?:${UTIL})-(?:${PALETTE})(?:-[0-9]{2,3})?`, 'g'))) covered.add(m[0]);
// Which variant+opacity forms it lists verbatim, e.g. hover:bg-gray-100, bg-white/70
const coveredExact = new Set();
for (const m of css.matchAll(/\.((?:[\w-]+\\?:)*[\w-]+(?:\/\d+)?)\s*(?=[,{])/g)) coveredExact.add(m[1].replace(/\\/g, ''));

// 2. Every colour utility the screens use.
const RE = new RegExp(
  String.raw`((?:[\w-]+:)*(?:${UTIL})-(?:${PALETTE})-(?:[0-9]{2,3})(?:/\d{1,3})?)` +
    String.raw`|((?:[\w-]+:)*(?:${UTIL})-(?:white|black)(?:/\d{1,3})?)` +
    String.raw`|((?:[\w-]+:)*(?:bg|text|border|fill|stroke|from|to|via)-\[[^\]\s'"]+\])`,
  'g',
);
const used = new Map();
const bump = (cls, file, line, kind) => {
  if (!used.has(cls)) used.set(cls, { count: 0, kind, sites: [] });
  const hit = used.get(cls);
  hit.count++;
  if (hit.sites.length < 4) hit.sites.push(`${rel(file)}:${line}`);
};
for (const file of [...walk(join(ROOT, 'app')), ...walk(join(ROOT, 'components')), ...walk(join(ROOT, 'lib'))]) {
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    for (const m of line.matchAll(RE)) bump(m[1] || m[2] || m[3], file, i + 1, 'class');
    for (const m of line.matchAll(/(?:color|background|backgroundColor|borderColor|fill|stroke|stopColor)\s*:\s*(['"])(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)|hsla?\([^)]*\))\1/g))
      bump(`inline ${m[2]}`, file, i + 1, 'inline-style');
    for (const m of line.matchAll(/\b(?:fill|stroke|color)\s*=\s*(['"])(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\))\1/g))
      bump(`attr ${m[1] ? m[0].slice(m[0].indexOf('=') + 1) : ''}`, file, i + 1, 'svg-attr');
  });
}

// 3. Gaps = used but not covered at the base-utility level.
const base = (cls) => cls.replace(/^(?:[\w-]+:)+/, '').replace(/\/\d+$/, '');
const gaps = [...used.entries()].filter(([cls]) => !covered.has(base(cls))).map(([cls, v]) => ({ cls, ...v }));
gaps.sort((a, b) => b.count - a.count);

const LIGHT = new RegExp(`(?:bg|border|from|to|via|ring|fill|divide)-(?:${PALETTE})-(?:50|100|200|300)(?:/\\d+)?$`);
const DARKINK = new RegExp(`(?:text|stroke|fill)-(?:${PALETTE})-(?:800|900|950)(?:/\\d+)?$`);
const LIGHTINK = new RegExp(`(?:text|fill)-(?:${PALETTE})-(?:500|600|700)(?:/\\d+)?$`);

const bucket = (g) =>
  g.kind !== 'class' ? 'hardcoded-colour' :
  /-\[/.test(g.cls) ? 'arbitrary-value' :
  /\/\d+$/.test(g.cls) ? 'opacity-variant' :
  LIGHT.test(g.cls) ? 'light-surface' :
  DARKINK.test(g.cls) ? 'dark-ink' :
  LIGHTINK.test(g.cls) ? 'mid-ink' :
  /^(?:[\w-]+:)/.test(g.cls) ? 'variant-only' : 'other';

const byBucket = new Map();
for (const g of gaps) {
  const b = bucket(g);
  if (!byBucket.has(b)) byBucket.set(b, []);
  byBucket.get(b).push(g);
}
console.log(`layer covers ${covered.size} base utilities | screens use ${used.size} distinct | gaps ${gaps.length} (${gaps.reduce((a, g) => a + g.count, 0)} call sites)\n`);
for (const [b, list] of [...byBucket.entries()].sort((a, x) => x[1].reduce((s, g) => s + g.count, 0) - a[1].reduce((s, g) => s + g.count, 0))) {
  const total = list.reduce((s, g) => s + g.count, 0);
  console.log(`### ${b} — ${list.length} classes, ${total} sites`);
  for (const g of list.slice(0, b === 'variant-only' || b === 'opacity-variant' ? 22 : 18))
    console.log(`  ${String(g.count).padStart(4)}  ${g.cls.padEnd(34)} ${g.sites[0] || ''}`);
  console.log('');
}
