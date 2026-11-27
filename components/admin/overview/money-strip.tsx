'use client';

/**
 * Tier 1 — the money strip. Eight tiles, all of them the same columns
 * `rollupByDay`/`sumRows` already produce for the Financials screen, each with the previous
 * window's equivalent so the delta is a comparison and not an opinion.
 *
 * The wording is the contract: `Net position` is collected less expenses and never called
 * profit, `Avg order value` says it is gross over tickets because no covers field exists on an
 * order, and a ticket count is always "cancelled excluded".
 */

import { Activity, Banknote, CircleDollarSign, ClipboardList, Receipt, Scale, TrendingDown, Wallet } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { pctChange } from '@/lib/expense-model';
import type { FinanceDayRow } from '@/lib/finance-rollup';
import { formatKpiMoney } from './shell';

type Totals = Omit<FinanceDayRow, 'day'>;

/** The strip's one height: every tile, linked or not, occupies the same 110px band. */
const TILE = 'h-[110px] overflow-hidden pt-[13px]';

/** StatCard with no link, or the same card inside a button that raises `pos:navigate`. */
function StripTile({
  tab,
  ...props
}: Parameters<typeof StatCard>[0] & { tab?: string }) {
  const card = <StatCard {...props} className={TILE} />;
  if (!tab) return card;
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab } }))}
      className="rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
      title={`Open ${tab}`}
    >
      {card}
    </button>
  );
}

export function MoneyStrip({
  totals,
  previous,
  lineCount,
  rangeLabel,
}: {
  totals: Totals;
  previous: Totals;
  /** Expense lines posted inside the window — the disclosure behind "expenses". */
  lineCount: number;
  rangeLabel: string;
}) {
  const avg = totals.tickets ? totals.gross / totals.tickets : 0;
  const prevAvg = previous.tickets ? previous.gross / previous.tickets : 0;
  const short = rangeLabel.replace(/^Last /, '');

  return (
    <div data-overview="money-strip" className="grid w-full grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
      <StripTile
        label="Sales"
        value={formatKpiMoney(totals.gross)}
        delta={pctChange(totals.gross, previous.gross)}
        positive={totals.gross >= previous.gross}
        hint={`${short} · less ${formatKpiMoney(totals.discounts)}`}
        icon={CircleDollarSign}
      />
      <StripTile
        label="Discounts"
        value={formatKpiMoney(totals.discounts)}
        delta={pctChange(totals.discounts, previous.discounts)}
        positive={totals.discounts <= previous.discounts}
        hint="given on live tickets"
        icon={TrendingDown}
        tab="rpt-discounts"
      />
      <StripTile
        label="Collected"
        value={formatKpiMoney(totals.collected)}
        delta={pctChange(totals.collected, previous.collected)}
        positive={totals.collected >= previous.collected}
        hint="cash + card + online at the till"
        icon={Banknote}
        tab="register-cashup"
      />
      <StripTile
        label="On account"
        value={formatKpiMoney(totals.onAccount)}
        delta={pctChange(totals.onAccount, previous.onAccount)}
        positive={totals.onAccount <= previous.onAccount}
        hint="owed to you — credit ledger"
        icon={Wallet}
        tab="credit-ledger"
      />
      <StripTile
        label="Expenses"
        value={formatKpiMoney(totals.expenses)}
        delta={pctChange(totals.expenses, previous.expenses)}
        positive={totals.expenses <= previous.expenses}
        hint={lineCount === 1 ? '1 line posted' : `${lineCount} lines posted`}
        icon={Receipt}
        tab="fin-expenses"
      />
      <StripTile
        label="Net position"
        value={formatKpiMoney(totals.net)}
        delta={pctChange(totals.net, previous.net)}
        positive={totals.net >= previous.net}
        hint="collected − expenses, not profit"
        icon={Scale}
        tab="rpt-financial"
      />
      <StripTile
        label="Avg order value"
        value={avg ? formatKpiMoney(avg) : '—'}
        delta={pctChange(avg, prevAvg)}
        positive={avg >= prevAvg}
        hint="gross ÷ tickets — no covers field"
        icon={Activity}
      />
      <StripTile
        label="Tickets"
        value={String(totals.tickets)}
        delta={pctChange(totals.tickets, previous.tickets)}
        positive={totals.tickets >= previous.tickets}
        hint="cancelled excluded"
        icon={ClipboardList}
        tab="order-history"
      />
    </div>
  );
}
