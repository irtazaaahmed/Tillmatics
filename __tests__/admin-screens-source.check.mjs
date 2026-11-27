// Source guard for the three new admin screens' honesty contract.
//   node --experimental-strip-types __tests__/admin-screens-source.check.mjs
// Screens may only show what the app actually records:
//   1. outlets-screen is a configuration register — it imports no transactional
//      store, so no per-outlet sales/orders/revenue figure can exist to render;
//   2. api-screen maps over integration field NAMES and never interpolates a
//      config value into JSX (the values are unencrypted secrets);
//   3. offline-sync-screen is a storage audit — no invented sync clock, and it
//      reads localStorage without ever writing it.
// Source files are CRLF on this machine; every regex runs on LF-normalised text.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(p, 'utf8').replace(/\r/g, '');

const outlets = read('components/admin/outlets-screen.tsx');
const sync = read('components/admin/offline-sync-screen.tsx');
const api = read('components/admin/api-screen.tsx');
const integrations = read('components/admin/integrations.tsx');
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/* 1 — outlets: no order/sales/revenue rollup can be shown.
   Identifier bans run on the code (comments may NAME the forbidden figures to
   explain their absence); the "every sales mention is a negation" rule runs on
   what the user actually sees, i.e. everything outside comments. */
const outletsCode = strip(outlets);
const apiCode = strip(api);
assert.match(outlets, /from '@\/lib\/outlet-store'/, 'the register is backed by the real outlet store');
assert.match(outlets, /outletRecords|tradingLength/, 'and by its only derived facts');
assert.ok(!/from '@\/lib\/pos-store'/.test(outletsCode), 'outlets-screen imports nothing from the POS order store');
assert.ok(!/usePosOrders|PosOrder|getOrders/.test(outletsCode), 'no order data is reachable from this screen');
assert.ok(!/revenue|avgTicket|averageTicket|revenueShare|salesShare|turnover/i.test(outletsCode), 'no revenue-rollup identifier in code');
const salesLines = outletsCode.split('\n').filter((l) => /sales/i.test(l));
assert.ok(salesLines.length > 0, 'the single-till limitation is stated on the screen');
assert.ok(
  salesLines.every((l) => /\bno\b|not |never/i.test(l)),
  'every visible mention of "sales" is a negation, never a column or figure',
);
assert.match(outlets, /single till/i, 'the limitation sentence names the single till');
assert.ok(!/logActivity/.test(outlets), 'the screen never writes the audit log itself — store mutators do');

/* 2 — api: field names only, values never rendered. */
assert.match(integrations, /^export const INTEGRATIONS/m, 'integrations.tsx exports the card list (additive only)');
assert.match(integrations, /^export interface IntegrationDef/m, 'and the card type');
assert.match(integrations, /^export const HARDWARE_LIVE/m, 'and the genuinely-live set');
assert.match(api, /import \{ HARDWARE_LIVE, INTEGRATIONS/, 'api-screen reads both from the single source — the views cannot drift');
assert.match(api, /def\.fields\.map/, 'the ledger maps over the DEFINED field list');
assert.match(api, /\{f\.label\}/, 'and renders the field label');
assert.ok(!/\{[^}\n]*\bconfig\b[^}\n]*\}/.test(apiCode), 'no config object or value is ever interpolated into JSX');
assert.ok(!/\{f\.value\}|\{rec\.[^}]*\}|\{draft/.test(apiCode), 'no stored value is rendered');
assert.ok(!/\bfetch\(/.test(apiCode), 'the screen makes no network call either');
assert.match(api, /not wired/i, 'it states the keys configure integrations that are not wired');
assert.match(api, /FBR/, 'and names the FBR position explicitly');
assert.match(api, /\['admin', 'integrations', 'v1'\]\.join\('-'\)/, 'the record key is built to equal the Integrations tab STORAGE_KEY without a mangled literal');

/* 3 — offline-sync: an audit, not a fake sync status. */
assert.match(sync, /from '@\/lib\/storage-audit'/, 'all numbers come from the pure audit module');
assert.match(sync, /snapshot\(window\.localStorage\)/, 'measured from the device itself');
assert.match(sync, /from '@\/lib\/backup-core'/, 'backup recency reuses rpoStatus/scanHealth');
assert.match(sync, /QUOTA_ESTIMATE_BYTES/, 'headroom is the same 5 MB figure as the Backup screen');
assert.match(sync, /tabLocalPresent/, 'it surfaces the genuinely-real tab-locality warning');
assert.ok(!/last[- ]?sync|lastSynced|sync queue|retry/i.test(sync), 'no invented sync clock, queue, or retry machinery');
assert.ok(!/localStorage\.setItem|localStorage\.removeItem/.test(sync), 'measuring storage never writes it');
assert.match(sync, /no server to sync with/i, 'and says plainly there is nothing to sync with');

/* Shared house shape: every screen is client-only and uses the primitives. */
for (const [name, src] of [['outlets', outlets], ['sync', sync], ['api', api]]) {
  assert.match(src, /^'use client';/, `${name}-screen is a client component`);
  assert.match(src, /from '@\/components\/shared\/module-ui'/, `${name}-screen builds on the shared primitives`);
  assert.match(src, /EmptyState/, `${name}-screen has a stated empty state instead of zeros`);
}

console.log('admin-screens-source: all guards passed');
