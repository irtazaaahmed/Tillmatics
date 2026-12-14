'use client';

/**
 * Tier 1 — the money strip. Eight tiles, all of them the same columns
 * `rollupByDay`/`sumRows` already produce for the Financials screen, each with the previous
 * window's equivalent so the delta is a comparison and not an opinion.
 *
 * The tiles use the same white StatCard language as the Categories page — label, delta
 * arrow beside it, value, caption — so the whole board reads as one document.
 *
 * The wording is the contract: `Net position` is collected less expenses and never called
 * profit, `Avg order value` says it is gross over tickets because no covers field exists on an
 * order, and a ticket count is always "cancelled excluded".
 */

import { StatCard } from '@/components/reports/report-ui';
import { pctChange } from '@/lib/expense-model';
import type { FinanceDayRow } from '@/lib/finance-rollup';
import { formatKpiMoney, gotoTab } from './shell';

import { OverviewGrid } from './layout-editor';

type Totals = Omit<FinanceDayRow, 'day'>;

function StripTile({ tab, label, value, delta, positive, hint, hero = false }: { tab?: string; label: string; value: string; delta: string; positive: boolean; hint: string; hero?: boolean }) {
  const card = (
    <StatCard
      label={label}
      value={value}
      delta={delta}
      positive={positive}
      hint={hint}
      valueClassName={hero ? 'tabular-nums text-2xl text-gray-900' : 'tabular-nums text-gray-900'}
      className="overview-kpi h-full"
    />
  );
  if (!tab) return card;
  return (
    <button
      type="button"
      onClick={() => gotoTab(tab)}
      className="h-full min-w-0 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-gray-400"
      title={`Open ${label} details`}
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
    <OverviewGrid name="money">
      <StripTile key="Net position" hero
        label="Net position"
        value={formatKpiMoney(totals.net)}
        delta={pctChange(totals.net, previous.net)}
        positive={totals.net >= previous.net}
        hint="Collected less expenses"
        tab="fin-revenue"
      />
      <StripTile key="Sales"
        label="Sales"
        value={formatKpiMoney(totals.gross)}
        delta={pctChange(totals.gross, previous.gross)}
        positive={totals.gross >= previous.gross}
        hint={short}
        tab="analytics"
      />
      <StripTile key="Collected"
        label="Collected"
        value={formatKpiMoney(totals.collected)}
        delta={pctChange(totals.collected, previous.collected)}
        positive={totals.collected >= previous.collected}
        hint="Cash, card & online"
        tab="register-cashup"
      />
      <StripTile key="Expenses"
        label="Expenses"
        value={formatKpiMoney(totals.expenses)}
        delta={pctChange(totals.expenses, previous.expenses)}
        positive={totals.expenses <= previous.expenses}
        hint={lineCount === 1 ? "1 entry" : `${lineCount} entries`}
        tab="fin-expenses"
      />
      <StripTile key="Tickets"
        label="Tickets"
        value={String(totals.tickets)}
        delta={pctChange(totals.tickets, previous.tickets)}
        positive={totals.tickets >= previous.tickets}
        hint="Cancelled excluded"
        tab="order-history"
      />
      <StripTile key="Avg order value"
        label="Avg order value"
        value={avg ? formatKpiMoney(avg) : '—'}
        delta={pctChange(avg, prevAvg)}
        positive={avg >= prevAvg}
        hint="Sales per ticket"
        tab="analytics"
      />
      <StripTile key="Discounts"
        label="Discounts"
        value={formatKpiMoney(totals.discounts)}
        delta={pctChange(totals.discounts, previous.discounts)}
        positive={totals.discounts <= previous.discounts}
        hint="Live tickets"
        tab="order-history"
      />
      <StripTile key="On account"
        label="On account"
        value={formatKpiMoney(totals.onAccount)}
        delta={pctChange(totals.onAccount, previous.onAccount)}
        positive={totals.onAccount <= previous.onAccount}
        hint="Credit owed"
        tab="credit-ledger"
      />
    </OverviewGrid>
  );
}
