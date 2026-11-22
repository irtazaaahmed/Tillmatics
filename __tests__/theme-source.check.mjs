// Source guard for the dark scheme wiring.
//   node --experimental-strip-types __tests__/theme-source.check.mjs
// Three things must stay true or dark mode breaks quietly:
//   1. the palette remaps live INSIDE `@layer utilities` — unlayered CSS beats
//      every layer, so moving them out would override the `dark:bg-*` classes
//      that screens tune by hand;
//   2. the scheme is on the document before first paint (the inline script in
//      app/layout.tsx), otherwise a dark session flashes light surfaces;
//   3. the switch writes the same two classes the CSS answers to, and persists
//      under the key the script reads.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync('app/globals.css', 'utf8');
const layout = readFileSync('app/layout.tsx', 'utf8');
const hook = readFileSync('hooks/useThemeChoice.ts', 'utf8');
const panel = readFileSync('components/admin/admin-panel.tsx', 'utf8');
const toggle = readFileSync('components/admin/theme-toggle.tsx', 'utf8');

/* 1 — the remap layer. */
const layerAt = css.indexOf('@layer utilities {');
assert.ok(layerAt >= 0, 'globals.css keeps a utilities layer for the scheme remaps');
const remapAt = css.indexOf(':where(.dark) :is(.bg-white)');
assert.ok(remapAt >= layerAt, 'the dark palette remaps sit inside @layer utilities, not above it');
assert.ok(
  !/^\s*\.dark\s+\.bg-white\s*\{/m.test(css),
  'no unlayered `.dark .bg-white` rule — it would beat every hand-written dark: utility',
);
assert.ok(/:where\(\.dark\)/.test(css), 'remaps use :where() so they stay at utility specificity');

/* 2 — decided before paint. */
assert.ok(/dangerouslySetInnerHTML/.test(layout), 'layout.tsx carries the pre-paint scheme script');
assert.match(layout, /classList\.toggle\('dark'/, 'the script sets the dark class');
assert.match(layout, /classList\.toggle\('light'/, 'and the light class, so a pinned light beats the media fallback');
assert.match(layout, /localStorage\.getItem\('theme'\)/, "the script reads the key the switch writes");

/* 3 — one writer of the scheme. */
assert.match(hook, /localStorage\.setItem\(THEME_KEY/, 'the hook persists the choice');
assert.match(hook, /const THEME_KEY = 'theme'/, 'under the key the pre-paint script reads');
assert.match(hook, /matchMedia\('\(prefers-color-scheme: dark\)'\)/, 'and follows the OS when nothing is saved');
assert.match(panel, /<ThemeToggle \/>/, 'the admin header mounts the switch');
assert.match(toggle, /aria-label=\{dark \? 'Switch to light mode' : 'Switch to dark mode'\}/, 'with an honest accessible label');

/* Black chrome is left alone on purpose — assert that promise holds. */
assert.ok(!/:\.bg-black/.test(css), 'bg-black is not remapped: the black bars stay black in dark mode');

console.log('theme-source: all guards passed');
