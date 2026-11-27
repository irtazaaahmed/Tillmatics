/**
 * Accounting — chart of accounts, journal, and the derived reports over them.
 *
 * What lives here:
 *  • A chart of accounts and a cost-centre list. These are SEEDED FIXTURES, the
 *    same way HACCP's eight control points are fixtures in lib/haccp-store.ts: a
 *    PKR restaurant with a GST/PST regime has these accounts whether or not
 *    anyone has typed them in. Journal entries, balances and transactions are
 *    NEVER seeded — a venue that has posted nothing has an empty journal and an
 *    honest zero. Money gets into the ledger only two ways: posted by the venue,
 *    or imported from the real operational stores through the bridge below.
 *  • Posted journal entries. Every entry is >= 2 lines, balances debits to
 *    credits exactly, and is immutable once posted (corrections are mirroring
 *    entries — that is how a journal survives an audit).
 *  • A posting bridge that TURNS SETTLED FACTS INTO PROPOSALS: a business day's
 *    live orders, each expense line (a finalised payroll run is one of these —
 *    see PAYROLL_EXPENSE_PREFIX in staff-store, so payroll is never a separate
 *    source), and each supplier payment. The bridge proposes; a human reviews
 *    and posts; nothing is ever auto-written into the ledger. `sourceRef` is the
 *    once-only guard: a source fact already on an entry can never be imported a
 *    second time, which is what stops a day's takings being posted twice.
 *  • Trial balance, general ledger, P&L and the cost-centre rollup are DERIVED
 *    views over posted entries for the selected window — no stored balance
 *    exists anywhere here, so none can drift.
 *
 * Money is integer PAISA. Source amounts (float rupees, straight out of the POS
 * and expense ledgers) enter through `toPaisa`, the documented rounding rule:
 * roundMoney from lib/einvoice-store.ts — 2dp, half away from zero, float-safe —
 * then × 100. Every balance check below is exact integer arithmetic.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope
 * via staff-storage, module-level state, cross-tab `storage` sync,
 * useSyncExternalStore for React, every sensitive write audited.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
// The register's float-safe paisa rounding and the rollup's tender expressions
// are reused on purpose: the ledger and the Financial tab must agree on every
// rupee, so they must share the arithmetic, not each have their own.
import { roundMoney } from '@/lib/einvoice-store';
import { collectedOf, creditOf } from '@/lib/finance-rollup';
import { businessDateOf, type PosOrder } from '@/lib/pos-store';
// Type-only, per the einvoice-store precedent: the bridge binds to these shapes
// without dragging the whole inventory ledger into a plain-node check run.
import type { Expense, SupplierPayment } from '@/lib/inventory-store';

const KEY = 'rms:accounting';

/* --------------------------------- Types ---------------------------------- */

export type AccountType = 'asset' | 'liability' | 'revenue' | 'expense';

export interface Account {
  /** The account code IS the id — '1000', '4000'. Stable across devices. */
  code: string;
  name: string;
  type: AccountType;
  /** Header rows group accounts on the chart and can never take a posting. */
  isHeader: boolean;
  parentCode: string | null;
}

export interface CostCentre {
  id: string;
  name: string;
  active: boolean;
}

export interface JournalLine {
  accountId: string;
  /** Integer paisa. Exactly one of debit/credit is > 0 — a line is one-sided. */
  debit: number;
  credit: number;
  memo: string;
  costCentreId: string | null;
}

export type EntrySource = 'manual' | 'sales-day' | 'expense' | 'supplier-payment';

export interface JournalEntry {
  id: string;
  /** ISO business day (YYYY-MM-DD), bucketed the way finance-rollup buckets it. */
  date: string;
  memo: string;
  source: EntrySource;
  /** The source fact this entry was imported from, e.g. 'sales-day:2026-11-20'.
   *  Null on hand-typed entries. Unique — the duplicate-import guard keys on it. */
  sourceRef: string | null;
  lines: JournalLine[];
  createdBy: string;
  createdAt: number;
}

export interface AccountingState {
  accounts: Account[];
  entries: JournalEntry[];
  /** 'YYYY-MM' months the venue has closed; nothing posts into them. */
  closedPeriods: string[];
  costCentres: CostCentre[];
}

/* ------------------------------ Seeded fixture ----------------------------- */

/**
 * A starter PKR-restaurant chart, 1:1 with the codes a venue's accountant will
 * recognise. This is domain knowledge (a fixture), NOT fake data: no opening
 * balance, no journal entry, no transaction ships with any of it. Accounts and
 * cost centres are the setup a venue confirms and extends; the ledger beneath
 * them stays empty until real money is posted.
 */
export const SEED_ACCOUNTS: Account[] = [
  { code: '1', name: 'Assets', type: 'asset', isHeader: true, parentCode: null },
  { code: '1000', name: 'Cash at Till', type: 'asset', isHeader: false, parentCode: '1' },
  { code: '1100', name: 'Bank', type: 'asset', isHeader: false, parentCode: '1' },
  { code: '1200', name: 'Accounts Receivable / Udhaar', type: 'asset', isHeader: false, parentCode: '1' },
  { code: '1300', name: 'Inventory', type: 'asset', isHeader: false, parentCode: '1' },
  { code: '1400', name: 'Fixed Assets', type: 'asset', isHeader: false, parentCode: '1' },
  { code: '2', name: 'Liabilities', type: 'liability', isHeader: true, parentCode: null },
  { code: '2000', name: 'Accounts Payable', type: 'liability', isHeader: false, parentCode: '2' },
  { code: '2100', name: 'GST Payable', type: 'liability', isHeader: false, parentCode: '2' },
  { code: '2200', name: 'Salaries Payable', type: 'liability', isHeader: false, parentCode: '2' },
  { code: '4', name: 'Revenue', type: 'revenue', isHeader: true, parentCode: null },
  { code: '4000', name: 'Food Sales', type: 'revenue', isHeader: false, parentCode: '4' },
  { code: '4100', name: 'Beverage Sales', type: 'revenue', isHeader: false, parentCode: '4' },
  { code: '4200', name: 'Service Charge', type: 'revenue', isHeader: false, parentCode: '4' },
  { code: '5', name: 'Cost of Goods', type: 'expense', isHeader: true, parentCode: null },
  { code: '5000', name: 'Cost of Goods', type: 'expense', isHeader: false, parentCode: '5' },
  { code: '6', name: 'Operating Expenses', type: 'expense', isHeader: true, parentCode: null },
  { code: '6000', name: 'Salaries', type: 'expense', isHeader: false, parentCode: '6' },
  { code: '6100', name: 'Rent', type: 'expense', isHeader: false, parentCode: '6' },
  { code: '6200', name: 'Utilities', type: 'expense', isHeader: false, parentCode: '6' },
  { code: '6300', name: 'Repairs', type: 'expense', isHeader: false, parentCode: '6' },
  { code: '6400', name: 'Marketing', type: 'expense', isHeader: false, parentCode: '6' },
  { code: '6500', name: 'Other Expenses', type: 'expense', isHeader: false, parentCode: '6' },
  { code: '7', name: 'Waste & Losses', type: 'expense', isHeader: true, parentCode: null },
  { code: '7000', name: 'Waste/Shrinkage', type: 'expense', isHeader: false, parentCode: '7' },
];

/** The centres a restaurant kitchen actually costs by. A tag on a line, nothing more. */
export const SEED_COST_CENTRES: CostCentre[] = [
  { id: 'cc-kitchen', name: 'Kitchen', active: true },
  { id: 'cc-bar', name: 'Bar / Beverages', active: true },
  { id: 'cc-delivery', name: 'Delivery', active: true },
  { id: 'cc-admin', name: 'Admin', active: true },
  { id: 'cc-maintenance', name: 'Maintenance', active: true },
];

const EMPTY: AccountingState = {
  accounts: SEED_ACCOUNTS,
  entries: [],
  closedPeriods: [],
  costCentres: SEED_COST_CENTRES,
};

/* ------------------------------ Store plumbing ----------------------------- */

let state: AccountingState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

/** Accounts and centres merge the seed forward (a venue gains a new fixture
 *  account on an update); entries and closed periods come only from the venue. */
function read(): AccountingState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<AccountingState>(window.localStorage.getItem(KEY), EMPTY);
    const accounts = Array.isArray(stored?.accounts) && stored.accounts.length
      ? SEED_ACCOUNTS.reduce<Account[]>((all, seed) => (all.some((a) => a.code === seed.code) ? all : [...all, seed]), stored.accounts)
      : SEED_ACCOUNTS;
    return {
      accounts,
      entries: Array.isArray(stored?.entries) ? stored.entries : [],
      closedPeriods: Array.isArray(stored?.closedPeriods) ? stored.closedPeriods : [],
      costCentres: Array.isArray(stored?.costCentres) && stored.costCentres.length ? stored.costCentres : SEED_COST_CENTRES,
    };
  } catch {
    return EMPTY;
  }
}

if (typeof window !== 'undefined') {
  state = read();
  window.addEventListener('storage', (e) => {
    if (e.key === KEY && e.newValue) {
      state = read();
      emit();
    }
  });
}

// ponytail: journal entries are capped at 20 000 — same posture as the HACCP
// trail's 5 000. Ceiling: a multi-year venue would need an archive file; the
// upgrade is export-and-prune, deliberately not built here.
function commit(next: AccountingState) {
  state = { ...next, entries: next.entries.slice(0, 20_000) };
  try {
    window.localStorage.setItem(KEY, wrap(state));
  } catch {
    /* quota / privacy mode — the entry still lives in this tab's memory */
  }
  emit();
}

/* -------------------------------- Money math ------------------------------- */

/** Float rupees → integer paisa, half-away-from-zero, via the register's rule. */
export const toPaisa = (rupees: number): number => Math.round(roundMoney(rupees) * 100);

/** Paisa → plain rupee text for store-level error messages (screens use formatMoney). */
const rs = (paisa: number) => (paisa / 100).toFixed(2);

export const entryTotals = (lines: JournalLine[]) => ({
  debit: lines.reduce((s, l) => s + l.debit, 0),
  credit: lines.reduce((s, l) => s + l.credit, 0),
});

/* --------------------------------- Actions --------------------------------- */

export interface JournalLineInput {
  accountId: string;
  debit: number;
  credit: number;
  memo?: string;
  costCentreId?: string | null;
}

/**
 * Post one balanced entry. This is the trust boundary: every rule that keeps the
 * ledger honest is enforced here, in this order, and a refusal names the exact
 * difference so the fix is obvious.
 */
export function postEntry(input: {
  date: string;
  memo: string;
  lines: JournalLineInput[];
  source?: EntrySource;
  sourceRef?: string | null;
  createdBy?: string;
}): { ok: boolean; error?: string; id?: string } {
  const { date, lines } = input;
  const memo = (input.memo ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return { ok: false, error: 'The entry date must be a real business day (YYYY-MM-DD).' };
  if (!memo) return { ok: false, error: 'A journal entry needs a memo saying what it is.' };
  if (!Array.isArray(lines) || lines.length < 2) return { ok: false, error: `A journal entry needs at least two lines — this one has ${Array.isArray(lines) ? lines.length : 0}. One-sided money is not double entry.` };
  if (state.closedPeriods.includes(date.slice(0, 7))) {
    return { ok: false, error: `${date.slice(0, 7)} is a closed period. Reopen it first if this month genuinely has to change.` };
  }
  const ref = input.sourceRef ?? null;
  if (ref && state.entries.some((e) => e.sourceRef === ref)) {
    return { ok: false, error: `Source "${ref}" has already been imported — the same source fact can be posted only once. Check the journal before importing a day again.` };
  }

  const clean: JournalLine[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const account = state.accounts.find((a) => a.code === l.accountId);
    if (!account) return { ok: false, error: `Line ${i + 1}: unknown account "${l.accountId}".` };
    if (account.isHeader) return { ok: false, error: `Line ${i + 1}: "${account.name}" (${account.code}) is a group header, not a posting account. Pick one of the accounts beneath it.` };
    if (!Number.isInteger(l.debit) || !Number.isInteger(l.credit) || l.debit < 0 || l.credit < 0) {
      return { ok: false, error: `Line ${i + 1}: amounts must be non-negative whole paisa.` };
    }
    if (l.debit === 0 && l.credit === 0) return { ok: false, error: `Line ${i + 1} moves no money — remove it or give it an amount.` };
    if (l.debit > 0 && l.credit > 0) return { ok: false, error: `Line ${i + 1} carries both a debit and a credit — split it into two lines.` };
    if (l.costCentreId && !state.costCentres.some((c) => c.id === l.costCentreId)) {
      return { ok: false, error: `Line ${i + 1}: unknown cost centre "${l.costCentreId}".` };
    }
    clean.push({
      accountId: account.code,
      debit: l.debit,
      credit: l.credit,
      memo: (l.memo ?? '').trim(),
      costCentreId: l.costCentreId ?? null,
    });
  }

  const { debit, credit } = entryTotals(clean);
  if (debit !== credit) {
    return {
      ok: false,
      error: `Entry does not balance: debits ${rs(debit)} against credits ${rs(credit)} — difference ${rs(Math.abs(debit - credit))} (${Math.abs(debit - credit)} paisa on the ${debit > credit ? 'debit' : 'credit'} side).`,
    };
  }

  const entry: JournalEntry = {
    id: `je-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    date,
    memo,
    source: input.source ?? 'manual',
    sourceRef: ref,
    lines: clean,
    createdBy: input.createdBy ?? 'manual',
    createdAt: Date.now(),
  };
  commit({ ...state, entries: [entry, ...state.entries] });
  logActivity(
    ref ? 'Imported a journal entry' : 'Posted a journal entry',
    `${date} · ${memo} · ${rs(debit)}`,
    { module: 'finance', severity: 'success' },
  );
  return { ok: true, id: entry.id };
}

/** Close a month against further postings. Reversible until it isn't needed. */
export function closePeriod(month: string): { ok: boolean; error?: string } {
  if (!/^\d{4}-\d{2}$/.test(month)) return { ok: false, error: 'Enter the month as YYYY-MM.' };
  if (state.closedPeriods.includes(month)) return { ok: false, error: `${month} is already closed.` };
  commit({ ...state, closedPeriods: [...state.closedPeriods, month].sort() });
  logActivity('Closed an accounting period', month, { module: 'finance', severity: 'critical' });
  return { ok: true };
}

export function reopenPeriod(month: string): { ok: boolean; error?: string } {
  if (!state.closedPeriods.includes(month)) return { ok: false, error: `${month} is not closed.` };
  commit({ ...state, closedPeriods: state.closedPeriods.filter((m) => m !== month) });
  logActivity('Reopened an accounting period', month, { module: 'finance', severity: 'warning' });
  return { ok: true };
}

/** Extend the chart with a venue-specific account. Codes stay unique. */
export function addAccount(input: { code: string; name: string; type: AccountType; isHeader?: boolean; parentCode?: string | null }): { ok: boolean; error?: string } {
  const code = input.code.trim();
  const name = input.name.trim();
  if (!/^\d{1,4}$/.test(code)) return { ok: false, error: 'The account code must be up to 4 digits.' };
  if (!name) return { ok: false, error: 'The account needs a name.' };
  if (state.accounts.some((a) => a.code === code)) return { ok: false, error: `Account ${code} already exists.` };
  if (input.isHeader && input.parentCode) return { ok: false, error: 'A group header cannot sit under another account.' };
  if (!input.isHeader && input.parentCode) {
    const parent = state.accounts.find((a) => a.code === input.parentCode);
    if (!parent?.isHeader) return { ok: false, error: `Parent "${input.parentCode}" is not a group header.` };
  }
  commit({
    ...state,
    accounts: [...state.accounts, { code, name, type: input.type, isHeader: !!input.isHeader, parentCode: input.parentCode ?? null }],
  });
  logActivity('Added a ledger account', `${code} ${name}`, { module: 'finance', severity: 'info' });
  return { ok: true };
}

export function addCostCentre(name: string): { ok: boolean; error?: string; id?: string } {
  const trimmed = name.trim();
  if (!trimmed) return { ok: false, error: 'A cost centre needs a name.' };
  if (state.costCentres.some((c) => c.name.toLowerCase() === trimmed.toLowerCase())) return { ok: false, error: `A centre called "${trimmed}" already exists.` };
  const id = `cc-${Date.now().toString(36)}`;
  commit({ ...state, costCentres: [...state.costCentres, { id, name: trimmed, active: true }] });
  logActivity('Added a cost centre', trimmed, { module: 'finance', severity: 'info' });
  return { ok: true, id };
}

export function setCostCentreActive(id: string, active: boolean) {
  commit({ ...state, costCentres: state.costCentres.map((c) => (c.id === id ? { ...c, active } : c)) });
}

/* ----------------------------- Derived views ------------------------------- */
/* Pure functions over entries — nothing here is stored, so nothing can drift.  */

const inDays = (entry: JournalEntry, days: Set<string> | null) => !days || days.has(entry.date);
const accountOf = (code: string) => state.accounts.find((a) => a.code === code);

export interface BalanceRow {
  account: Account;
  /** Net movement inside the window, one side only (double-entry convention). */
  debit: number;
  credit: number;
}

/** Per-account movement over the window (null days = all time), code-sorted. */
export function accountBalances(entries: JournalEntry[], days: Set<string> | null): BalanceRow[] {
  const totals = new Map<string, { debit: number; credit: number }>();
  for (const e of entries) {
    if (!inDays(e, days)) continue;
    for (const l of e.lines) {
      const t = totals.get(l.accountId) ?? { debit: 0, credit: 0 };
      t.debit += l.debit;
      t.credit += l.credit;
      totals.set(l.accountId, t);
    }
  }
  return [...totals.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([code, t]) => {
      const account = accountOf(code) ?? { code, name: `(deleted ${code})`, type: 'expense' as AccountType, isHeader: false, parentCode: null };
      const net = t.debit - t.credit;
      return { account, debit: Math.max(0, net), credit: Math.max(0, -net) };
    });
}

export interface TrialBalanceResult {
  rows: BalanceRow[];
  debitTotal: number;
  creditTotal: number;
  balanced: boolean;
}

/** Trial balance: every account's net movement, with the one line that matters. */
export function trialBalance(entries: JournalEntry[], days: Set<string> | null): TrialBalanceResult {
  const rows = accountBalances(entries, days);
  const debitTotal = rows.reduce((s, r) => s + r.debit, 0);
  const creditTotal = rows.reduce((s, r) => s + r.credit, 0);
  return { rows, debitTotal, creditTotal, balanced: debitTotal === creditTotal };
}

export interface LedgerRow {
  entry: JournalEntry;
  line: JournalLine;
  /** Running balance in the account's normal direction, paisa. */
  running: number;
}

/** One account's movements over the window, oldest first, with running balance. */
export function ledgerRows(entries: JournalEntry[], accountCode: string, days: Set<string> | null): LedgerRow[] {
  const account = accountOf(accountCode);
  // Normal side: assets and expenses grow with debits; liabilities and revenue with credits.
  const normalDebit = !account || account.type === 'asset' || account.type === 'expense';
  const hit = entries
    .filter((e) => inDays(e, days) && e.lines.some((l) => l.accountId === accountCode))
    .slice()
    .sort((a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date < b.date ? -1 : 1));
  let running = 0;
  return hit.map((entry) => {
    const line = entry.lines.find((l) => l.accountId === accountCode)!;
    running += normalDebit ? line.debit - line.credit : line.credit - line.debit;
    return { entry, line, running };
  });
}

export interface ProfitLossResult {
  revenueRows: BalanceRow[];
  expenseRows: BalanceRow[];
  revenueTotal: number;
  expenseTotal: number;
  net: number;
}

/** P&L: revenue accounts minus expense accounts over the window. Revenue rows
 *  keep the trial-balance convention (a normal sale shows in `credit`); screens
 *  read revenue as credit − debit and expense as debit − credit. */
export function profitLoss(entries: JournalEntry[], days: Set<string> | null): ProfitLossResult {
  const rows = accountBalances(entries, days);
  const revenueRows = rows.filter((r) => r.account.type === 'revenue');
  const expenseRows = rows.filter((r) => r.account.type === 'expense');
  const revenueTotal = revenueRows.reduce((s, r) => s + r.credit - r.debit, 0);
  const expenseTotal = expenseRows.reduce((s, r) => s + r.debit - r.credit, 0);
  return { revenueRows, expenseRows, revenueTotal, expenseTotal, net: revenueTotal - expenseTotal };
}

export interface CostCentreRow {
  id: string;
  name: string;
  lines: number;
  debit: number;
  credit: number;
}

/** Per-centre totals of posted lines. Lines with no centre land in 'unallocated'. */
export function costCentreRollup(entries: JournalEntry[], days: Set<string> | null): CostCentreRow[] {
  const rows = new Map<string, CostCentreRow>(
    state.costCentres.map((c) => [c.id, { id: c.id, name: c.name, lines: 0, debit: 0, credit: 0 }]),
  );
  const unallocated: CostCentreRow = { id: 'unallocated', name: 'Unallocated', lines: 0, debit: 0, credit: 0 };
  for (const e of entries) {
    if (!inDays(e, days)) continue;
    for (const l of e.lines) {
      // A centre can only be retired, never deleted, so the id lookup hits; the
      // fallback row is for a corrupt store, and unallocated is honest, not dropped.
      let target = l.costCentreId ? rows.get(l.costCentreId) : unallocated;
      if (!target && l.costCentreId) {
        target = { id: l.costCentreId, name: `(retired ${l.costCentreId})`, lines: 0, debit: 0, credit: 0 };
        rows.set(l.costCentreId, target);
      }
      target ??= unallocated;
      target.lines += 1;
      target.debit += l.debit;
      target.credit += l.credit;
    }
  }
  return [...rows.values(), unallocated];
}

/**
 * Balance sheet: positions as of the newest day in the window, built ONLY from
 * the same pure rollups the other screens use — `accountBalances` for the asset
 * and liability sides, `profitLoss`'s exact arithmetic for the equity movement,
 * split into what was posted before the window (carried-forward result) and
 * inside it (current-period result). The three buckets partition the entries
 * dated up to the cutoff, so when every posted entry balances, difference is
 * zero paisa; a nonzero difference is a real out-of-balance ledger and screens
 * must print it, not round it away.
 *
 * There are no equity accounts in the chart and no opening balances are ever
 * seeded, so "equity" here IS the cumulative posted trading result — the honest
 * statement of what this ledger actually holds. Nothing is estimated to fill it out.
 */
export interface BalanceSheetResult {
  /** Latest business day covered — positions are cumulative to this date. */
  cutoff: string | null;
  /** First day of the window (null for all-time); movement before it is carried forward. */
  windowStart: string | null;
  assetRows: BalanceRow[];
  liabilityRows: BalanceRow[];
  /** Net debit paisa of asset-type rows up to the cutoff. */
  assets: number;
  /** Net credit paisa of liability-type rows up to the cutoff. */
  liabilities: number;
  /** Revenue-less-expenses posted BEFORE the window, paisa (may be negative). */
  retainedForward: number;
  /** The window's own result, computed exactly as profitLoss does, paisa. */
  currentResult: number;
  /** assets − (liabilities + retainedForward + currentResult). Must be 0. */
  difference: number;
  hasPostings: boolean;
}

export function balanceSheet(entries: JournalEntry[], days: Set<string> | null): BalanceSheetResult {
  const windowList = days && days.size ? [...days].sort() : null;
  const windowStart = windowList ? windowList[0] : null;
  const cutoff = windowList
    ? windowList[windowList.length - 1]
    : entries.reduce((max, e) => (e.date > max ? e.date : max), '');
  const upto = windowList ? entries.filter((e) => e.date <= cutoff) : entries;
  const inWindow = (e: JournalEntry) => !!windowList && days!.has(e.date);
  const currentEntries = windowList ? upto.filter(inWindow) : upto;
  const beforeEntries = windowList ? upto.filter((e) => !inWindow(e)) : [];

  const rows = accountBalances(upto, null);
  const assetRows = rows.filter((r) => r.account.type === 'asset');
  const liabilityRows = rows.filter((r) => r.account.type === 'liability');
  const assets = assetRows.reduce((s, r) => s + r.debit - r.credit, 0);
  const liabilities = liabilityRows.reduce((s, r) => s + r.credit - r.debit, 0);
  const retainedForward = profitLoss(beforeEntries, null).net;
  const currentResult = profitLoss(currentEntries, null).net;
  return {
    cutoff: cutoff || null,
    windowStart,
    assetRows,
    liabilityRows,
    assets,
    liabilities,
    retainedForward,
    currentResult,
    difference: assets - (liabilities + retainedForward + currentResult),
    hasPostings: upto.length > 0,
  };
}

/* ------------------------------ Posting bridge ------------------------------ */
/*
 * Proposals, never writes. Each one carries the source fact it came from; the
 * venue reviews the list and posts them one by one. Fields the source data does
 * not carry (a revenue split by menu category, a cost centre) are NOT invented:
 * the line comes with `needs` and the proposal is incomplete until a human picks
 * the account. Sources deliberately absent, because the app has no data for
 * them: COGS/wastage from the inventory consumption ledger (per-lot FIFO — the
 * honest number needs a period close the inventory module does not model),
 * service charges (no such field exists on an order), depreciation, opening
 * balances, and payroll runs as a separate source (a finalised run already
 * posts exactly one expense line with PAYROLL_EXPENSE_PREFIX — importing it
 * again would double-count the month).
 */

export interface ProposalLine {
  /** Stable key the UI stores its account pick against. */
  id: string;
  /** Null when the source data cannot say which account this belongs to. */
  accountId: string | null;
  /** Which kind of account the human must pick before posting. */
  needs: 'revenue' | 'expense' | null;
  label: string;
  debit: number;
  credit: number;
}

export interface Proposal {
  kind: Exclude<EntrySource, 'manual'>;
  sourceRef: string;
  date: string;
  memo: string;
  lines: ProposalLine[];
  /** Hard problems (unbalanced day…). Non-empty means the venue must fix the source records first. */
  problems: string[];
  /** An entry already carries this sourceRef — the once-only guard. */
  alreadyImported: boolean;
}

/** 'Cash' tenders land in the till drawer; every other settled method is bank. */
const cashAccountFor = (method: string) => (method === 'Cash' ? '1000' : '1100');

/**
 * The expense categories whose ledger account is unambiguous. Anything else —
 * including 'Equipment' (asset movement vs expense is the venue's call) — comes
 * back needing a pick rather than guessed, per the module rule above.
 */
const EXPENSE_CATEGORY_ACCOUNT: Record<string, string> = {
  Payroll: '6000',
  Rent: '6100',
  Utilities: '6200',
  'Electricity Bills': '6200',
  'Gas Bills': '6200',
  'Water Bills': '6200',
  'Internet Bills': '6200',
  Maintenance: '6300',
  'Maintenance and Repairs': '6300',
  Marketing: '6400',
  'Marketing and Advertising': '6400',
};

export function buildProposals(input: {
  orders: PosOrder[];
  expenses: Expense[];
  payments: SupplierPayment[];
  payrollPrefix: string;
}): Proposal[] {
  const { payrollPrefix } = input;
  const posted = new Set(state.entries.map((e) => e.sourceRef).filter(Boolean) as string[]);
  const out: Proposal[] = [];

  /* --- A business day's settled orders, exactly the population and tender
   *     expressions finance-rollup uses, so the two can never disagree. --- */
  const byDay = new Map<string, PosOrder[]>();
  for (const o of input.orders ?? []) {
    if (o.status === 'CANCELLED') continue;
    const d = businessDateOf(Number(o.createdAt));
    const list = byDay.get(d);
    if (list) list.push(o);
    else byDay.set(d, [o]);
  }
  for (const [day, orders] of [...byDay.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const cashP = toPaisa(orders.reduce((s, o) => s + (o.cash || 0), 0));
    const bankP = toPaisa(orders.reduce((s, o) => s + (o.card || 0) + (o.online || 0), 0));
    const arP = toPaisa(orders.reduce((s, o) => s + creditOf(o), 0));
    const grossP = toPaisa(orders.reduce((s, o) => s + (o.total || 0), 0));
    const taxP = toPaisa(orders.reduce((s, o) => s + (o.tax?.amount || 0), 0));
    if (grossP === 0) continue;
    const ref = `sales-day:${day}`;
    const lines: ProposalLine[] = [];
    const push = (label: string, accountId: string | null, debit: number, credit: number, needs: ProposalLine['needs'] = null) => {
      if (debit === 0 && credit === 0) return;
      lines.push({ id: `${ref}:${lines.length}`, accountId, needs, label, debit, credit });
    };
    push('Cash taken at the till', '1000', cashP, 0);
    push('Card & online settled to bank', '1100', bankP, 0);
    push('Udhaar taken on the day', '1200', arP, 0);
    // Order items carry no reliable menu category (it is optional on TillOrderItem),
    // so Food-vs-Beverage is the venue's pick, not the bridge's guess.
    push('Net revenue', null, 0, grossP - taxP, 'revenue');
    push('GST collected', '2100', 0, taxP);
    const problems: string[] = [];
    const debited = cashP + bankP + arP;
    if (debited !== grossP) {
      problems.push(
        `Tenders recorded for ${day} (${rs(debited)}) do not add up to the tickets' totals (${rs(grossP)}) — difference ${rs(Math.abs(debited - grossP))}. ` +
        'Unlogged change, refunds or reversals sit in that gap; settle them on the tickets before importing the day.',
      );
    }
    out.push({ kind: 'sales-day', sourceRef: ref, date: day, memo: `Takings for ${day} (${orders.length} ticket${orders.length === 1 ? '' : 's'})`, lines, problems, alreadyImported: posted.has(ref) });
  }

  /* --- Expense lines. A finalised payroll run IS one of these (staff-store
   *     posts exactly one line with the payroll prefix), so payroll is covered
   *     here and never imported a second time as its own source. --- */
  for (const e of input.expenses ?? []) {
    const amountP = toPaisa(e.amount);
    if (amountP === 0) continue;
    const ref = `expense:${e.id}`;
    const isPayroll = (e.description ?? '').startsWith(payrollPrefix);
    const mapped = isPayroll ? '6000' : EXPENSE_CATEGORY_ACCOUNT[e.category] ?? null;
    const lines: ProposalLine[] = [
      { id: `${ref}:0`, accountId: mapped, needs: mapped ? null : 'expense', label: isPayroll ? 'Salaries (finalised payroll run)' : `Expense — ${e.category}`, debit: amountP, credit: 0 },
      // Unpaid lines accrue against Accounts Payable — cash has not left, and a
      // bridge that credited the till for money the drawer never lost would be wrong.
      { id: `${ref}:1`, accountId: e.status === 'Paid' ? cashAccountFor(e.paymentMethod) : '2000', needs: null, label: e.status === 'Paid' ? `Paid by ${e.paymentMethod}` : 'Unpaid — accrued to payables', debit: 0, credit: amountP },
    ];
    const problems: string[] = [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) problems.push(`The expense line dated "${e.date}" has no usable business day.`);
    // An unmapped category is NOT a hard problem: its line comes back with
    // `needs: 'expense'` and the proposal is incomplete until a human picks the
    // account in the review panel. Guessing 6500 would be inventing a number.
    out.push({ kind: 'expense', sourceRef: ref, date: e.date, memo: `Expense — ${e.description || e.category}`, lines, problems, alreadyImported: posted.has(ref) });
  }

  /* --- Supplier payments settle accounts payable; they are NOT an expense --- */
  for (const p of input.payments ?? []) {
    const amountP = toPaisa(p.amount);
    if (amountP === 0) continue;
    const ref = `supplier-payment:${p.id}`;
    out.push({
      kind: 'supplier-payment',
      sourceRef: ref,
      date: p.date,
      memo: `Supplier payment${p.reference ? ` ${p.reference}` : ` to #${p.supplierId}`}`,
      lines: [
        { id: `${ref}:0`, accountId: '2000', needs: null, label: 'Settles accounts payable', debit: amountP, credit: 0 },
        { id: `${ref}:1`, accountId: cashAccountFor(p.method), needs: null, label: `Paid by ${p.method}`, debit: 0, credit: amountP },
      ],
      problems: /^\d{4}-\d{2}-\d{2}$/.test(p.date) ? [] : [`The payment dated "${p.date}" has no usable business day.`],
      alreadyImported: posted.has(ref),
    });
  }

  return out.sort((a, b) => (a.date === b.date ? a.sourceRef.localeCompare(b.sourceRef) : a.date < b.date ? -1 : 1));
}

/**
 * Post a reviewed proposal. `picks` maps a needs-account line id to the account
 * the human chose — without that pick the proposal is not postable, and nothing
 * is guessed on the venue's behalf.
 */
export function postProposal(p: Proposal, picks: Record<string, string>, createdBy: string): { ok: boolean; error?: string; id?: string } {
  if (p.alreadyImported) return { ok: false, error: `${p.sourceRef} is already in the journal — the same source fact can be imported only once.` };
  if (p.problems.length) return { ok: false, error: p.problems[0] };
  const lines: JournalLineInput[] = [];
  for (const l of p.lines) {
    let accountId = l.accountId;
    if (!accountId) {
      const picked = picks[l.id];
      const account = picked ? accountOf(picked) : undefined;
      if (!account) return { ok: false, error: `Choose the ${l.needs ?? 'ledger'} account for "${l.label}" before posting.` };
      if (account.isHeader) return { ok: false, error: `"${account.name}" is a group header — pick a posting account for "${l.label}".` };
      if (l.needs && account.type !== l.needs) return { ok: false, error: `"${account.name}" is a ${account.type} account; "${l.label}" needs a ${l.needs} account.` };
      accountId = account.code;
    }
    lines.push({ accountId, debit: l.debit, credit: l.credit, memo: l.label });
  }
  return postEntry({ date: p.date, memo: p.memo, lines, source: p.kind, sourceRef: p.sourceRef, createdBy });
}

/* --------------------------------- Accessor -------------------------------- */

export const getAccounting = () => state;

export function useAccounting(): AccountingState {
  return useSyncExternalStore(subscribe, getAccounting, () => EMPTY);
}
