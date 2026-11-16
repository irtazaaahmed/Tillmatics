/**
 * Self-check: components/crm/crm-module.tsx sub-tab wiring
 *
 * The in-page pill bar was removed by request — the sidebar's CRM group is now
 * the only navigator between Segments / Customers / Credit Ledger. This asserts
 * the wiring that must survive:
 *   1. the in-page pill bar is gone (SUB_TABS is only the SubTabId type source)
 *   2. SUB_TABS still lists the three sections
 *   3. every sub-tab id is a CRM child in admin-panel.tsx (sidebar can select it)
 *   4. every sub-tab id is routed by admin-panel's CRM mount condition
 *   5. the module follows the shell-passed initialTab on sidebar navigation
 *   6. the shell passes the active id into CRMModule
 *   7. the shell listens on `pos:navigate` and navigates from it (deep links)
 *
 * Run: node scripts/crm-subtabs-check.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));
const crm = readFileSync(at('components/crm/crm-module.tsx'), 'utf8');
const shell = readFileSync(at('components/admin/admin-panel.tsx'), 'utf8');
const nav = shell;
const store = readFileSync(at('lib/crm-store.ts'), 'utf8');
const cashier = readFileSync(at('components/cashier/cashier-screen.tsx'), 'utf8');

let checks = 0;
const check = (label, ok, detail) => {
  checks += 1;
  if (!ok) {
    console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
    process.exit(1);
  }
  console.log(`ok ${checks} - ${label}`);
};

const ids = (s) => [...s.matchAll(/id: '([^']+)'/g)].map((m) => m[1]);

const declared = /const SUB_TABS = \[([\s\S]*?)\] as const;/.exec(crm);
check('SUB_TABS is defined', !!declared);
const subTabIds = ids(declared[1]);
check('SUB_TABS lists the three CRM sections', subTabIds.length === 3, subTabIds.join(', '));

const crmGroup = /id: 'crm',[\s\S]*?children: \[([\s\S]*?)\n\s*\],/.exec(nav);
check('the sidebar declares a CRM group', !!crmGroup);
const navIds = ids(crmGroup[1]);

// 1. The in-page pill bar was removed by request — the sidebar is the only
//    navigator. SUB_TABS survives as the SubTabId type source, but the module
//    must not render it as tabs anymore.
check(
  'the in-page sub-tab pill bar is removed from the module JSX',
  !/SUB_TABS\.map\(/.test(crm) && !/activeTab === id \?/.test(crm) && !!declared,
  'SUB_TABS must exist only as the type source — no in-page bar',
);

// 2. Every in-page tab must also be a sidebar entry the shell can select.
const missingNav = subTabIds.filter((id) => !navIds.includes(id));
check('every sub-tab id is a sidebar CRM child', missingNav.length === 0, `missing: ${missingNav}`);

// 3. And the shell must route it to CRMModule (condition and mount span lines).
const mountMatch = /activeTab === 'segments'([\s\S]{0,600}?)CRMModule/.exec(shell);
const mountText = mountMatch ? `activeTab === 'segments'${mountMatch[1]}` : '';
check('the shell routes CRM tabs to CRMModule', !!mountMatch, 'CRM mount condition not found');
const missingRoute = subTabIds.filter((id) => !mountText.includes(`'${id}'`));
check('the mount condition covers every sub-tab id', missingRoute.length === 0, `missing: ${missingRoute}`);

// 4. With the bar gone, the module must follow the shell's active tab.
check(
  'the module follows the shell-passed initialTab',
  /useState<SubTabId>\(initialTab\)/.test(crm) &&
    /if \(initialTab !== prevInitialTab\) \{\s*setPrevInitialTab\(initialTab\);\s*setActiveTab\(initialTab\);\s*\}/.test(crm),
);

// 5. And the shell hands it the active id on every sidebar navigation.
check(
  'the shell passes the active tab into CRMModule',
  /<CRMModule key="crm" initialTab=\{activeTab\} range=\{range\} \/>/.test(shell),
);

// 5. The shell actually acts on it.
check(
  "the shell navigates from 'pos:navigate'",
  /addEventListener\('pos:navigate'/.test(shell) && /handleNavigate\(detail\.tab\)/.test(shell),
);

// 6. The CRM store keeps its seeding scaffold — the sub-tabs must still flow
//    through loadState()'s seeded path, only the seed *data* is gone.
const SEED_NAMES = ['SEED_CUSTOMERS', 'SEED_SEGMENTS', 'SEED_CREDIT', 'SEED_FEEDBACK', 'SEED_COMPLAINTS'];
const undefinedSeeds = SEED_NAMES.filter((n) => !new RegExp(`const ${n}: \\w+\\[\\] =`).test(store));
check('the store defines all five seed constants', undefinedSeeds.length === 0, `missing: ${undefinedSeeds}`);

const unfedFallbacks = SEED_NAMES.filter((n) => (store.match(new RegExp(n, 'g')) || []).length < 2);
check(
  'loadState() still routes through the seeds',
  unfedFallbacks.length === 0,
  `not wired into loadState: ${unfedFallbacks}`,
);

// 7. No demo *records* left in the sub-tabs' data path. Matched as record
//    literals (`name: 'X'`) so the store's own comments about the deleted seed
//    don't trip it; the legacy emails/phones are expected to appear once, in the
//    purge lists asserted below, so they are not needles here.
const DUMMY_NAMES = [
  'John Doe', 'Jane Smith', 'Mike Johnson', 'Sarah Lee', 'Tom Brown',
  'Anna White', 'Robert Chen', 'Maria Garcia', 'Alex Turner', 'Nina Patel',
  'Chris Martin', 'Emma Wilson', 'Daniel Kim', 'Lisa Wong', 'James Miller',
  'Customer (...4708)', 'Customer (...4567)',
];
const leftover = DUMMY_NAMES.filter((n) => store.includes(`name: '${n}'`) || crm.includes(`name: '${n}'`));
check('no dummy customer records remain', leftover.length === 0, `still present: ${leftover}`);

// 8. Record seed arrays are EMPTY; the built-in segment definitions remain real data.
const nonEmpty = SEED_NAMES.filter((n) => n !== 'SEED_SEGMENTS' && !new RegExp(`const ${n}: \\w+\\[\\] = \\[\\];`).test(store));
check('every record seed array is empty', nonEmpty.length === 0, `not empty: ${nonEmpty}`);
check(
  'the built-in segment definitions are preserved',
  ['Lost', 'At Risk', 'VIP', 'New'].every((name) => store.includes(`name: '${name}'`)),
);

// 9. A device that already persisted the old demo rows is cleaned inside the
//    shared load path by a ONE-TIME versioned marker (mirrors SHIFT_SEED_KEY in
//    lib/pos-store.ts). Both lists must cover every demo identity, or rows
//    outlive the purge.
const emails = /DEMO_CUSTOMER_EMAILS = new Set\(\[([\s\S]*?)\]\)/.exec(store);
const phones = /DEMO_CUSTOMER_PHONES = new Set\(\[([\s\S]*?)\]\)/.exec(store);
const count = (m) => (m ? (m[1].match(/'[^']+'/g) || []).length : 0);
check('the purge lists all 17 legacy demo emails', count(emails) === 17, `found ${count(emails)}`);
check('the purge lists all 17 legacy demo phones', count(phones) === 17, `found ${count(phones)}`);

check(
  'the purge runs once from loadState() behind a versioned marker',
  /SEED_MARKER_KEY = 'bistro_crm_seed'/.test(store) &&
    /SEED_MARKER_VERSION = '[^']+'/.test(store) &&
    /getItem\(SEED_MARKER_KEY\) !== SEED_MARKER_VERSION/.test(store) &&
    /purgeDemoRows\(loaded\)/.test(store),
  'loadState() must purge stale persisted demo rows exactly once',
);

// 10. The delete-customer button is wired end to end. The customers row must
//     call the store's deleteCustomer, and the store must sweep every dependent
//     collection with the customer, or orphan rows outlive the delete.
const delFn = /export function deleteCustomer\(id: number\) \{([\s\S]*?)\n\}/.exec(store);
const dependentSweeps = ['creditTransactions', 'feedback', 'complaints'].filter(
  (k) => !delFn || !new RegExp(`state\\.${k} = state\\.${k}\\.filter\\([\\s\\S]*?customerId !== id\\);`).test(delFn[1]),
);
check('deleteCustomer() sweeps every dependent collection', dependentSweeps.length === 0, `not swept: ${dependentSweeps}`);

check(
  'the customer row renders a delete button wired to the store',
  /storeDeleteCustomer\(c\.id\)/.test(crm) &&
    /src="https:\/\/hebbkx1anhila5yf\.public\.blob\.vercel-storage\.com\/delete-/.test(crm) &&
    /src="\/icons\/edit\.png"/.test(crm),
  'the row must use the stock-table image icons, wired to the store delete',
);

check(
  'the row click still opens the customer drawer — no separate view button',
  /<tr key=\{c\.id\} onClick=\{\(\) => openCustomer\(c\.id\)\}/.test(crm) && !/>View<\/button>/.test(crm),
);

check(
  'the customer delete action runs silently (no toast)',
  !/Customer deleted/.test(crm),
);

check(
  'cashier phone suggestions come from the Customers tab only (no past-order numbers)',
  !/orderMatches/.test(cashier) && /setCustomerSuggestions\(results\.slice\(0, 6\)\)/.test(cashier),
);

// The Segments tab is back: a sub-tab entry, a tab component, a "New Segment"
// toolbar button and a sidebar child — all four must be wired, or the page is
// unreachable while still compiling.
check(
  'the Segments page is wired end to end (sub-tab, component, toolbar button, sidebar)',
  /id: 'segments'/.test(crm) &&
    /function SegmentsTab\(/.test(crm) &&
    /activeTab === 'segments' && <SegmentsTab/.test(crm) &&
    /crm:add-segment/.test(crm) &&
    /crm:add-segment/.test(shell) &&
    /'segments'/.test(shell) &&
    /id: 'segments'/.test(nav),
);

check(
  'segment authoring is a page, not a modal',
  /function SegmentEditorPage\(/.test(crm) && !/function SegmentModal\(/.test(crm),
  'SegmentEditorPage owns create + edit-rules; no modal variant may linger',
);

// A segment's stored `criteria` label is derived from its structured rules, so
// the card text and the live matcher can never disagree.
check(
  'saving a segment derives its criteria label from the rules',
  /criteria: describeRules\(seg\.rules\)/.test(crm) && /function describeRules\(/.test(crm),
);

// 11. Behavioural check on the segment matcher. The pure helpers are module
//     local, so they are extracted, type-stripped and executed for real — these
//     assertions fail the moment the matching logic drifts.
const labels = Object.fromEntries(
  [...crm.matchAll(/\{ value: '(\w+)', label: '([^']+)', numeric: (?:true|false) \}/g)].map((m) => [m[1], m[2]]),
);
check('RULE_FIELDS is a well-formed field/label table', Object.keys(labels).length === 7, JSON.stringify(labels));
check(
  "describeRules resolves field names through RULE_FIELDS",
  /const ruleFieldLabel = \(f: SegmentRule\['field'\]\) => RULE_FIELDS\.find/.test(crm),
);

const grab = (from, to) => {
  const i = crm.indexOf(from);
  const j = crm.indexOf(to, i);
  return i >= 0 && j > i ? crm.slice(i, j) : '';
};
const segJs = [
  grab('function compareNumbers', '/** Evaluate a single rule'),
  grab('function matchesRule', 'function autoSegment'),
  grab('function describeRules', 'const emptySegment'),
  grab('function segmentMembers', 'function segmentMetrics'),
  grab('function segmentMetrics', 'function RuleRow'),
]
  .join('\n')
  .replace(/([A-Za-z_$][\w$]*)\s*:\s*(?:SegmentRule\['operator'\]|SegmentRule|SegmentType|Segment|Customer|string|number|boolean)(\[\])?/g, '$1')
  .replace(/\)\s*:\s*(?:boolean|number|string|Customer\[\])\s*\{/g, ') {')
  .replace(/\s+as\s+(?:number|string|SegmentType|Customer|SegmentRule)\b/g, '');

let seg;
try {
  seg = new Function(
    'ruleFieldLabel',
    `${segJs}\nreturn { matchesRule, segmentMembers, segmentMetrics, describeRules };`,
  )((f) => labels[f] ?? f);
} catch (e) {
  check('the segment matcher extracts and runs', false, String(e));
}
check('the segment matcher extracts and runs', !!seg);

const C = (over = {}) => ({ id: 1, name: 'A', segment: 'Regular', totalSpent: 0, totalOrders: 0, averageOrderValue: 0, loyaltyPoints: 0, city: '', tags: [], creditBalance: 0, status: 'Inactive', ...over });
const rule = (field, operator, value) => ({ field, operator, value });

check(
  'numeric rules compare against the customer field',
  seg.matchesRule(C({ totalSpent: 5000 }), rule('totalSpent', '>', 1000)) &&
    !seg.matchesRule(C({ totalSpent: 500 }), rule('totalSpent', '>', 1000)) &&
    seg.matchesRule(C({ totalSpent: 1000 }), rule('totalSpent', '>=', 1000)) &&
    seg.matchesRule(C({ loyaltyPoints: 40 }), rule('loyaltyPoints', '==', 40)),
);
check(
  'city matches by equality and by substring',
  seg.matchesRule(C({ city: 'Karachi' }), rule('city', '==', 'Karachi')) &&
    !seg.matchesRule(C({ city: 'Karachi' }), rule('city', '==', 'Lahore')) &&
    seg.matchesRule(C({ city: 'Karachi' }), rule('city', 'contains', 'kar')),
);
check(
  'tags match case-insensitively',
  seg.matchesRule(C({ tags: ['Halal'] }), rule('tags', '==', 'halal')) &&
    !seg.matchesRule(C({ tags: ['Halal'] }), rule('tags', '==', 'Vegan')),
);

const vips = [C({ id: 1, segment: 'VIP' }), C({ id: 2, segment: 'VIP' })];
const others = [C({ id: 3, segment: 'Regular', totalSpent: 9000 }), C({ id: 4, segment: 'New' })];
check(
  'a built-in type is its own roster, rules ignored',
  seg.segmentMembers({ type: 'VIP', rules: [rule('totalSpent', '>', 1e9)] }, [...vips, ...others]).length === 2,
);
check(
  'a custom segment is whoever satisfies every rule',
  seg.segmentMembers({ type: 'Custom', rules: [rule('totalSpent', '>', 1000)] }, [...vips, ...others]).length === 1 &&
    seg.segmentMembers({ type: 'Custom', rules: [rule('totalSpent', '>', 1000), rule('city', '==', 'Lahore')] }, [...vips, ...others]).length === 0,
);
check('a rule-less custom segment matches nobody', seg.segmentMembers({ type: 'Custom', rules: [] }, others).length === 0);

check(
  'describeRules joins the rules with AND',
  seg.describeRules([rule('totalSpent', '>', 1000), rule('city', 'contains', 'Karachi')]) ===
    'Total Spent > 1000 AND City contains Karachi' &&
    seg.describeRules([]) === 'No rules — add customers manually',
);

const m = seg.segmentMetrics([
  C({ totalSpent: 1000, totalOrders: 2, creditBalance: -300, status: 'Active' }),
  C({ totalSpent: 500, totalOrders: 3, creditBalance: 100 }),
]);
check(
  'segmentMetrics derives spend, orders, AOV, credit and active count',
  m.count === 2 && m.spend === 1500 && m.orders === 5 && m.aov === 300 && m.credit === 300 && m.active === 1,
  JSON.stringify(m),
);

console.log(`\n${checks}/${checks} checks passed.`);