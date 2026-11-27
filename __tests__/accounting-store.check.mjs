// Runnable check for the accounting ledger core: the balancing rules, the
// header/leaf posting rule, period close, the posting bridge (once-only import,
// no invented counterparty accounts, reconciliation against lib/finance-rollup
// for the same window), and the derived trial balance / P&L / cost-centre views.
//   node --experimental-strip-types __tests__/accounting-store.check.mjs
//
// The store's money math is integer paisa — same posture as the e-invoice
// register. A journal that silently unbalances or double-imports a day's takings
// is the specific disaster, so those two are asserted as data.

import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./ts-alias-loader.mjs', import.meta.url);

const {
  toPaisa,
  postEntry,
  postProposal,
  closePeriod,
  reopenPeriod,
  buildProposals,
  trialBalance,
  profitLoss,
  ledgerRows,
  costCentreRollup,
  getAccounting,
  SEED_ACCOUNTS,
} = await import('../lib/accounting-store.ts');
const { windowDays, rollupByDay, sumRows } = await import('../lib/finance-rollup.ts');

const PAYROLL_PREFIX = 'Payroll run — ';
const localNoon = (iso) => new Date(`${iso}T12:00:00`).getTime();
const order = (over) => ({
  orderNumber: 1, tokenNumber: 1, orderType: 'dine-in', paymentMethod: 'cash', status: 'PAID',
  items: [], subtotal: 0, total: 0, cash: 0, card: 0, online: 0, credit: 0, change: 0,
  timestamp: '', createdAt: localNoon('2026-11-17'), ...over,
});

/* ------------------------- the chart is a fixture ------------------------- */

assert.ok(SEED_ACCOUNTS.some((a) => a.code === '1000' && a.name === 'Cash at Till'), 'a fresh venue starts with a real COA');
assert.ok(SEED_ACCOUNTS.some((a) => a.code === '2100' && a.type === 'liability'), 'GST Payable is a liability');
assert.ok(SEED_ACCOUNTS.every((a) => a.isHeader || a.parentCode), 'every leaf hangs under a header');
assert.equal(getAccounting().entries.length, 0, 'but NOT one seeded journal entry — balances are posted, never shipped');

/* ------------------------------ paisa rounding ----------------------------- */

assert.equal(toPaisa(0.1 + 0.2), 30, 'binary noise collapses to the exact paisa');
assert.equal(toPaisa(1.005), 101, 'half a paisa rounds away from zero');
assert.equal(toPaisa(123456.789), 12345679, 'rupee-scale amounts stay exact');

/* --------------------------- the balancing firewall ------------------------ */

const refused = (out, re, why) => {
  assert.equal(out.ok, false, why);
  assert.match(out.error ?? '', re, `${why} — and the message must be the one that names it`);
};

refused(
  postEntry({ date: '2026-12-01', memo: 'lopsided', lines: [{ accountId: '1000', debit: 100000, credit: 0 }, { accountId: '4000', debit: 0, credit: 99700 }] }),
  /difference 3\.00 .*debit side/,
  'an unbalanced entry is refused and the difference is named',
);
refused(
  postEntry({ date: '2026-12-01', memo: 'one line', lines: [{ accountId: '1000', debit: 5000, credit: 0 }] }),
  /at least two lines/,
  'a single-line entry is refused',
);
refused(
  postEntry({ date: '2026-12-01', memo: 'zero filler', lines: [{ accountId: '1000', debit: 5000, credit: 0 }, { accountId: '4000', debit: 0, credit: 0 }] }),
  /moves no money/,
  'a zero-amount line is refused',
);
refused(
  postEntry({ date: '2026-12-01', memo: 'into the header', lines: [{ accountId: '1', debit: 5000, credit: 0 }, { accountId: '4000', debit: 0, credit: 5000 }] }),
  /group header/,
  'posting to a header-only account is refused',
);
refused(
  postEntry({ date: '2026-12-01', memo: 'float paisa', lines: [{ accountId: '1000', debit: 100.5, credit: 0 }, { accountId: '4000', debit: 0, credit: 100.5 }] }),
  /whole paisa/,
  'fractional paisa is refused',
);
refused(
  postEntry({ date: '2026-12-01', memo: 'both sides', lines: [{ accountId: '1000', debit: 5000, credit: 5000 }, { accountId: '4000', debit: 0, credit: 0 }] }),
  /both a debit and a credit/,
  'a two-sided line is refused',
);
assert.equal(getAccounting().entries.length, 0, 'every refusal wrote nothing');

assert.equal(closePeriod('2026-10').ok, true);
refused(
  postEntry({ date: '2026-10-15', memo: 'too late', lines: [{ accountId: '1000', debit: 1000, credit: 0 }, { accountId: '4000', debit: 0, credit: 1000 }] }),
  /closed period/,
  'posting into a closed period is refused',
);
assert.match(reopenPeriod('2026-09').error ?? '', /not closed/, 'you cannot reopen what was never closed');
assert.equal(reopenPeriod('2026-10').ok, true);

/* --------------------------- hand-built P&L set ---------------------------- */

assert.ok(postEntry({ date: '2026-12-01', memo: 'Nov-takings posted in Dec', lines: [{ accountId: '1000', debit: 100000, credit: 0, memo: 'takings' }, { accountId: '4000', debit: 0, credit: 100000, memo: 'food' }] }).ok);
assert.ok(postEntry({ date: '2026-12-02', memo: 'takings', lines: [{ accountId: '1000', debit: 100000, credit: 0 }, { accountId: '4000', debit: 0, credit: 60000 }, { accountId: '4100', debit: 0, credit: 40000 }] }).ok);
assert.ok(postEntry({ date: '2026-12-02', memo: 'rent + stock', lines: [{ accountId: '6100', debit: 25000, credit: 0 }, { accountId: '5000', debit: 15000, credit: 0 }, { accountId: '1100', debit: 0, credit: 40000 }] }).ok);
assert.ok(postEntry({ date: '2026-12-02', memo: 'refund on 4000', lines: [{ accountId: '4000', debit: 10000, credit: 0 }, { accountId: '1000', debit: 0, credit: 10000 }] }).ok);

const dec2 = new Set(['2026-12-02']);
const pl = profitLoss(getAccounting().entries, dec2);
assert.equal(pl.revenueTotal, 90000, 'revenue = credits minus refund-debits to 4xxx (600+400-100 paisa)');
assert.equal(pl.expenseTotal, 40000, 'expenses = 6100 + 5000 debits for the day');
assert.equal(pl.net, 50000, 'net = revenue - expenses');
const tbHand = trialBalance(getAccounting().entries, dec2);
assert.equal(tbHand.debitTotal, tbHand.creditTotal, 'trial balance foots for the same window');
assert.equal(tbHand.balanced, true);

const gl = ledgerRows(getAccounting().entries, '1000', new Set(['2026-12-01', '2026-12-02']));
assert.equal(gl.length, 3, 'three movements on Cash at Till across the two days');
assert.equal(gl[gl.length - 1].running, 190000, 'running balance: 1000 + 1000 - 100 paisa');

const allTb = trialBalance(getAccounting().entries, null);
assert.equal(allTb.debitTotal, allTb.creditTotal, 'and the whole ledger foots, every day included');

/* ----------------------------- the posting bridge -------------------------- */

const days = windowDays(2, 0, '2026-11-19');
const daySet = new Set(days);
assert.deepEqual(days, ['2026-11-17', '2026-11-18', '2026-11-19']);

const orders = [
  order({ createdAt: localNoon('2026-11-17'), subtotal: 500, total: 550, cash: 550, tax: { name: 'GST', rate: 10, amount: 50 } }),
  order({ createdAt: localNoon('2026-11-17'), subtotal: 300, total: 330, card: 330, tax: { name: 'GST', rate: 10, amount: 30 } }),
  order({ createdAt: localNoon('2026-11-18'), subtotal: 400, total: 440, credit: 440, status: 'PARTIAL', tax: { name: 'GST', rate: 10, amount: 40 } }),
  order({ createdAt: localNoon('2026-11-16'), subtotal: 100, total: 100, cash: 120 }), // unlogged change — outside the window
];
const expenses = [
  { id: 1, date: '2026-11-17', category: 'Rent', description: 'Shop rent', amount: 12000, paymentMethod: 'Bank Transfer', status: 'Paid', approvedBy: '', vendor: '' },
  { id: 2, date: '2026-11-18', category: 'Staff', description: `${PAYROLL_PREFIX}Nov 2026`, amount: 45500.5, paymentMethod: 'Cash', status: 'Paid', approvedBy: '', vendor: '' },
  { id: 3, date: '2026-11-19', category: 'Quantum Lease', description: 'Time-machine hire', amount: 900, paymentMethod: 'Card', status: 'Pending', approvedBy: '', vendor: '' },
];
const payments = [{ id: 7, supplierId: 3, amount: 2500, method: 'Cheque', date: '2026-11-18', reference: 'CHQ-001', linkedReceiptIds: [], notes: '' }];

const bridge = () => buildProposals({ orders, expenses, payments, payrollPrefix: PAYROLL_PREFIX });
const proposals = bridge();

const sales17 = proposals.find((p) => p.sourceRef === 'sales-day:2026-11-17');
assert.ok(sales17, 'a settled day yields exactly one proposal');
assert.deepEqual(
  sales17.lines.map((l) => [l.accountId, l.debit, l.credit]),
  [['1000', 55000, 0], ['1100', 33000, 0], [null, 0, 80000], ['2100', 0, 8000]],
  'tender debits, the net revenue line, and GST — no invented food/beverage split',
);
assert.equal(sales17.lines[2].needs, 'revenue', 'the revenue line needs a human to pick the account');
assert.equal(sales17.problems.length, 0, 'and the day balances');

const bad16 = proposals.find((p) => p.sourceRef === 'sales-day:2026-11-16');
assert.ok(bad16.problems.length && /difference 20\.00/.test(bad16.problems[0]), 'the unbalanced day is flagged, not plugged');

const payroll = proposals.find((p) => p.sourceRef === 'expense:2');
assert.equal(payroll.lines[0].accountId, '6000', 'the payroll-prefixed expense routes to Salaries by the established prefix');
const unknown = proposals.find((p) => p.sourceRef === 'expense:3');
assert.equal(unknown.lines[0].accountId, null, 'an unmapped category is NOT guessed into 6500');
assert.equal(unknown.lines[0].needs, 'expense', 'it comes back needing a human pick, surfaced on its own line');
assert.match(unknown.lines[0].label, /Quantum Lease/, 'and the line names the category it cannot place');
assert.equal(unknown.lines[1].accountId, '2000', 'the pending expense accrues to payables, not cash');

const pendingEntryCount = getAccounting().entries.length;
assert.ok(postProposal(bad16, {}, 'check').ok === false, 'an unbalanced proposal cannot be forced in');

// Post everything the window offers, making the two account picks a human owns.
const picks = {};
for (const p of proposals) for (const l of p.lines) if (!l.accountId) picks[l.id] = l.needs === 'revenue' ? '4000' : '6500';
assert.match(postProposal(sales17, {}, 'check').error ?? '', /Choose the revenue account/, 'a proposal missing its pick is refused until a human chooses');
for (const p of proposals) {
  if (p.alreadyImported || p.problems.length) continue;
  const out = postProposal(p, picks, 'check');
  assert.equal(out.ok, true, `proposal ${p.sourceRef} posts: ${out.error ?? ''}`);
}

/* once-only guard — the specific disaster is posting a day's takings twice */
const again = bridge();
assert.ok(again.filter((p) => !p.problems.length).every((p) => p.alreadyImported), 'a second pass marks every posted source fact already imported');
assert.equal(again.find((p) => p.sourceRef === 'sales-day:2026-11-16').alreadyImported, false, 'the unbalanced day was never posted, and stays open for review');
assert.equal(getAccounting().entries.length, pendingEntryCount + proposals.filter((p) => !p.problems.length).length, 'and re-running the bridge wrote nothing new');
refused(
  postEntry({ date: '2026-11-17', memo: 'takings again', sourceRef: 'sales-day:2026-11-17', lines: [{ accountId: '1000', debit: 88000, credit: 0 }, { accountId: '4000', debit: 0, credit: 88000 }] }),
  /only once/,
  'a direct re-post under the same sourceRef is refused by name',
);

/* the ledger and the Financial tab must agree to the paisa */
const live = orders.filter((o) => o.status !== 'CANCELLED');
const totals = sumRows(rollupByDay(days, live, expenses, PAYROLL_PREFIX));
const windowEntries = getAccounting().entries.filter((e) => daySet.has(e.date));
const salesDebits = (accountId) =>
  windowEntries
    .filter((e) => e.source === 'sales-day')
    .flatMap((e) => e.lines)
    .filter((l) => l.accountId === accountId)
    .reduce((s, l) => s + l.debit, 0);
assert.equal(salesDebits('1000') + salesDebits('1100'), toPaisa(totals.collected), 'till+bank debits equal the rollup collected for the window');
assert.equal(salesDebits('1200'), toPaisa(totals.onAccount), 'and the udhaar debit equals the rollup on-account');
const expenseSourced = windowEntries.filter((e) => e.source === 'expense').flatMap((e) => e.lines).filter((l) => l.debit > 0).reduce((s, l) => s + l.debit, 0);
assert.equal(expenseSourced, toPaisa(totals.expenses), 'posted expense debits (incl. the payroll run) equal the rollup money-out');

const windowTb = trialBalance(getAccounting().entries, new Set(days));
assert.equal(windowTb.balanced, true, 'the bridge, once posted, still balances');
assert.equal(windowTb.debitTotal, windowTb.creditTotal, 'trial balance nets every account onto one side, and the two sides foot');
const grossDebits = windowEntries.flatMap((e) => e.lines).reduce((s, l) => s + l.debit, 0);
assert.equal(grossDebits, toPaisa(totals.collected + totals.onAccount) + toPaisa(totals.expenses) + 250000, 'gross debits for the window are takings + expenses + the supplier payment, to the paisa');

/* cost centres: tags and honest unallocated, no invented allocation */
assert.ok(postEntry({
  date: '2026-12-03', memo: 'gas bill tagged kitchen',
  lines: [
    { accountId: '6200', debit: 30000, credit: 0, costCentreId: 'cc-kitchen' },
    { accountId: '1000', debit: 0, credit: 20000, costCentreId: 'cc-kitchen' },
    { accountId: '1000', debit: 0, credit: 10000 },
  ],
}).ok);
refused(
  postEntry({ date: '2026-12-03', memo: 'ghost centre', lines: [{ accountId: '6200', debit: 100, credit: 0, costCentreId: 'cc-nope' }, { accountId: '1000', debit: 0, credit: 100 }] }),
  /unknown cost centre/,
  'a line cannot be tagged with a centre that does not exist',
);
const roll = costCentreRollup(getAccounting().entries, new Set(['2026-12-03']));
const kitchen = roll.find((r) => r.id === 'cc-kitchen');
const unalloc = roll.find((r) => r.id === 'unallocated');
assert.equal(kitchen.debit, 30000, 'the kitchen centre carries its tagged line');
assert.equal(kitchen.credit, 20000, 'and so does its tagged credit');
assert.equal(unalloc.lines, 1, 'the untagged credit shows as unallocated instead of vanishing');
assert.equal(unalloc.credit, 10000);

/* balance sheet: the same posted money read as a position — pure, additive,
   asserted on synthetic entries so no real state is touched */
const { balanceSheet } = await import('../lib/accounting-store.ts');

const bsEmpty = balanceSheet([], new Set(['2026-12-05']));
assert.equal(bsEmpty.hasPostings, false, 'a sheet built from nothing reports no postings instead of posing as a position');
assert.equal(bsEmpty.difference, 0, 'and an empty ledger is not "out of balance"');

const je = (date, lines) => ({ id: `chk-${date}-${lines[0].accountId}`, date, memo: 'check', source: 'manual', sourceRef: null, lines, createdBy: 'check', createdAt: 0 });
const jl = (accountId, debit, credit) => ({ accountId, debit, credit, memo: '', costCentreId: null });
const bsSyn = balanceSheet(
  [je('2026-11-15', [jl('1000', 50000, 0), jl('4000', 0, 50000)]), je('2026-12-02', [jl('6100', 10000, 0), jl('1000', 0, 10000)])],
  new Set(['2026-12-02']),
);
assert.equal(bsSyn.assets, 40000, 'assets are cumulative to the window end: the November takings cash plus the December rent out');
assert.equal(bsSyn.liabilities, 0, 'nothing accrued');
assert.equal(bsSyn.retainedForward, 50000, 'the pre-window result is carried forward, derived exactly as profitLoss computes it');
assert.equal(bsSyn.currentResult, -10000, 'the window shows only its own movement');
assert.equal(bsSyn.difference, 0, 'assets = liabilities + carried result + current result, to the paisa');

const bsBroken = balanceSheet([je('2026-12-01', [jl('1000', 1000, 0), jl('4000', 0, 900)])], null);
assert.equal(bsBroken.difference, 100, 'an entry hand-broken past postEntry surfaces the exact paisa gap, never rounded away');
assert.equal(balanceSheet(getAccounting().entries, null).difference, 0, 'and the real, posted-everything store ledger balances as a position too');

console.log('accounting-store: all assertions passed');
