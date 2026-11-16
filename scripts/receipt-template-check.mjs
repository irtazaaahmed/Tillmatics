/**
 * Self-check: components/cashier/ReceiptTemplate.tsx
 *
 * Settings → Receipt toggles ride on this template's optional `hiddenSections`
 * prop, so this asserts the prop is purely additive and the toggles behave:
 *   1. no `hiddenSections` → markup is byte-identical to the committed
 *      (HEAD) cashier template, i.e. the cashier screen is untouched
 *   2. hiding every section → empty receipt shell, not one stray divider
 *   3. hiding one section → only that section leaves
 *   4. hiding every sub-total row → TOTAL keeps exactly one divider, no orphan
 *
 * Run: node scripts/receipt-template-check.mjs
 */
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { resolve as tsAliasResolve } from '../__tests__/ts-alias-loader.mjs';

registerHooks({ resolve: tsAliasResolve });
const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

const root = fileURLToPath(new URL('../', import.meta.url));
const TEMPLATE = fileURLToPath(new URL('components/cashier/ReceiptTemplate.tsx', new URL('../', import.meta.url)));

/** Transpile .tsx source to CJS and evaluate it against a real `react`. */
function evalTsx(source) {
  const js = ts.transpileModule(source, {
    compilerOptions: {
      jsx: ts.JsxEmit.React,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', js)(require, mod, mod.exports);
  return mod.exports;
}

const data = {
  orderNumber: 42,
  tokenNumber: 17,
  items: [
    { name: 'Chicken Biryani', quantity: 2, price: 450 },
    { name: 'Seekh Kebab', quantity: 1, price: 380, notes: 'extra spicy' },
  ],
  subtotal: 1280,
  discount: { type: 'percentage', value: 10, amount: 128 },
  tax: { name: 'GST', rate: 5, amount: 57.6 },
  total: 1209.6,
  cash: 2000,
  online: 0,
  card: 0,
  credit: 0,
  change: 790.4,
  orderType: 'dine-in',
  paymentMethod: 'cash',
  status: 'PAID',
  timestamp: '2026-09-15T20:45:00',
  tableNumber: 'T-07',
  waiterName: 'Bilal',
  businessName: 'The Copper Fork',
  businessTagline: 'Halal · Fresh · Fast',
  businessPhone: '+92 300 1234567',
  businessAddress: '12 Canal Road, Faisalabad',
  taxNumber: 'NTN: 1234567-8',
  receiptNumber: 1042,
};

let checks = 0;
const check = (label, ok, detail) => {
  checks += 1;
  if (!ok) {
    console.error(`FAIL: ${label}${detail ? `\n  ${detail}` : ''}`);
    process.exit(1);
  }
  console.log(`ok ${checks} - ${label}`);
};

const ReceiptTemplate = evalTsx(readFileSync(TEMPLATE, 'utf8')).ReceiptTemplate;
const render = (props) => renderToStaticMarkup(React.createElement(ReceiptTemplate, { data, ...props }));

/** Dashed rules only come from sections, so a stray one shows up as a count. */
const dashed = (html) => html.split('1px dashed').length - 1;

// 1. Additive: the committed template and the current one render the same.
const head = evalTsx(
  execSync('git show HEAD:components/cashier/ReceiptTemplate.tsx', { cwd: root, encoding: 'utf8' }),
).ReceiptTemplate;
const full = render({});
const headHtml = renderToStaticMarkup(React.createElement(head, { data }));
check(
  'no hiddenSections → identical to the committed cashier template',
  full === headHtml,
  `HEAD ${headHtml.length}b vs current ${full.length}b`,
);

// 2. Everything hidden → empty shell, no orphan dividers.
const ALL = [
  'header',
  'orderInfo',
  'items',
  'subtotal',
  'discount',
  'tax',
  'total',
  'payments',
  'footer',
];
const empty = render({ hiddenSections: ALL });
check(
  'all sections hidden → nothing but the receipt shell',
  !/Copper Fork|Order:|Subtotal|TOTAL|Thank you/.test(empty) && dashed(empty) === 0,
  empty,
);
check('empty shell keeps the 288px receipt frame', /width:288px/.test(empty));

// 3. One toggle removes only its own section (items carries two dashed rules).
const noItems = render({ hiddenSections: ['items'] });
check(
  'items hidden → items gone, totals kept',
  !noItems.includes('Chicken Biryani') && noItems.includes('TOTAL') && dashed(noItems) === dashed(full) - 2,
);
const noHeader = render({ hiddenSections: ['header'] });
check(
  'header hidden → header gone, rest intact',
  !noHeader.includes('Copper Fork') && noHeader.includes('TOTAL') && noHeader.includes('Subtotal'),
);

// 4. Every sub-total row gone → TOTAL is not preceded by a doubled/empty divider.
const noSubTotals = render({ hiddenSections: ['subtotal', 'discount', 'tax'] });
check(
  'sub-total rows hidden → TOTAL keeps exactly one divider',
  noSubTotals.includes('TOTAL') && dashed(noSubTotals) === dashed(full) - 1,
  `${dashed(full)} dashed in full vs ${dashed(noSubTotals)}`,
);

console.log(`\n${checks}/${checks} checks passed.`);