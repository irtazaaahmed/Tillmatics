// Turn the measured findings into a ranked fix list. The colour that fails is
// often inherited, so a class list like `text-[11px]` is a font size, not ink —
// only real colour utilities are reported as the offender.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const INK = /(?:^|\s)((?:(?:hover|focus|group-hover|dark|placeholder|disabled|peer-checked|data-\w+|aria-\[[^\]]+\]|has-\[[^\]]+\]|odd|even|first|last|sm|md|lg|xl|2xl):)*(?:text|fill|stroke)-(?:white|black|gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-[0-9]{2,3})?(?:\/[0-9.]+)?|(?:(?:hover|dark):)?(?:text|fill|stroke)-\[(?!px|rem|em|%|#?[\d.]+\w*\])([^\]]+)\])/g;
const SURF = /(?:^|\s)((?:(?:hover|focus|dark|group-hover|sm|md|lg|xl|border-b|border-t|border-l|border-r):)*(?:bg|border|ring|from|to|via|divide)-(?:white|black|gray|slate|zinc|neutral|stone|red|orange|amber|yellow|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|pink|rose)(?:-[0-9]{2,3})?(?:\/[0-9.]+)?|(?:(?:hover|dark):)?(?:bg|border|ring)-\[(?!auto|none|cover|contain|transparent)([^\]]+)\])/g;

const files = process.argv.slice(2);
const rows = [];
for (const f of files) {
  if (!existsSync(f)) continue;
  for (const t of JSON.parse(readFileSync(f, 'utf8'))) {
    if (t.empty) continue;
    const screen = t.tab || t.name;
    for (const x of t.ink || []) rows.push({ kind: 'ink', sev: x.sev, screen, cr: x.cr, bg: x.bg, fg: x.fg, cls: x.cls, txt: x.txt });
    for (const x of t.icon || []) rows.push({ kind: 'icon', sev: x.sev, screen, cr: x.cr, bg: x.bg, fg: x.fg, cls: x.cls, txt: '(svg)' });
    for (const x of t.lightSurface || []) rows.push({ kind: 'surface', sev: 'light', screen, cr: x.lum, bg: x.lum, fg: '', cls: x.cls, txt: `${x.w}x${x.h}` });
  }
}

const colourOf = (cls, re) => {
  const hits = [...cls.matchAll(re)].map((m) => m[1].trim());
  return hits.length ? hits.join(' + ') : 'INHERITED';
};
const agg = new Map();
for (const r of rows) {
  const key = `${r.kind} ${r.sev} ${colourOf(r.cls, r.kind === 'surface' ? SURF : INK)}`;
  if (!agg.has(key)) agg.set(key, { n: 0, screens: new Set(), worst: 99, ex: r });
  const a = agg.get(key);
  a.n++;
  a.screens.add(r.screen);
  a.worst = Math.min(a.worst, r.cr);
}
const rank = { broken: 0, light: 1, weak: 2 };
const out = [...agg.entries()].sort((a, b) => rank[a[0].split(' ')[1]] - rank[b[0].split(' ')[1]] || b[1].screens.size - a[1].screens.size || b[1].n - a[1].n);

console.log(`screens with content: ${new Set(rows.map((r) => r.screen)).size} | findings: ${rows.length} | distinct offenders: ${out.length}\n`);
for (const [k, v] of out) {
  const [kind, sev, colour] = k.split(/ (.*)/s);
  console.log(
    `${sev.padEnd(7)}${kind.padEnd(8)}${String(v.worst).padStart(5)}  ${colour.padEnd(34)} x${String(v.n).padStart(3)} on ${String(v.screens.size).padStart(2)} screens  ${[...v.screens].slice(0, 5).join(', ')}`,
  );
  if (sev === 'broken') console.log(`          e.g. "${(v.ex.txt || '').slice(0, 42)}" bg=${v.ex.bg} fg=${v.ex.fg}`);
}
