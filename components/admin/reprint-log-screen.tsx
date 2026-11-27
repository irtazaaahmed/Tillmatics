'use client';

/**
 * Admin → Reprint log
 *
 * Every recorded print of a settled ticket, newest first. The point of this
 * screen is control, not convenience: a second copy of a paid slip lets a
 * kitchen double-serve a ticket or lets a paper trail be manufactured after
 * the close, so the questions an owner asks here are "how many times did this
 * invoice hit the paper, who was standing at the till, and how does that
 * square with the order history".
 *
 * Nothing here is invented. Rows exist only because the till's own print
 * handlers called `recordReprint` while printing (see lib/reprint-log-store.ts
 * and the write sites in components/cashier/cashier-screen.tsx). The "Print #"
 * ordinal is computed over the FULL log before the period filter is applied —
 * a ticket's third sheet stays "Reprint 2" even when the first two fall
 * outside the open range. Order totals are read live from `pos:orders` by
 * `orderNumber`; a row whose order is no longer in the store shows "—" for the
 * total rather than a guessed one.
 */

import { useMemo } from 'react';
import { Printer, ReceiptText, ShieldAlert, Tickets } from 'lucide-react';
import {
  BTN_GHOST,
  EmptyState,
  Metric,
  Panel,
  Scroll,
  StatusChip,
  Table,
  type TableColumn,
  TABLE_CELL,
  TABLE_ROW,
} from '@/components/shared/module-ui';
import {
  REPRINT_KIND_LABEL,
  annotatePrints,
  summarisePrints,
  useReprintLog,
  type PrintRow,
} from '@/lib/reprint-log-store';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { getListWindow, type RangeId } from '@/lib/dashboard-filters';
import { cn } from '@/lib/utils';

const COLUMNS: TableColumn[] = [
  { label: 'When', width: 168 },
  { label: 'Ticket', width: 190 },
  { label: 'What printed', width: 150 },
  { label: 'Print #', width: 116 },
  { label: 'By', width: 150 },
  { label: 'Sheets', width: 84, align: 'right' },
  { label: 'Order total', width: 130, align: 'right' },
  { label: 'Reason', width: 200 },
  { label: 'Order', width: 118 },
];

function when(ts: number): string {
  return new Date(ts).toLocaleString([], {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function ReprintLogScreen({
  range,
  onOpen,
}: {
  range?: RangeId;
  /** Opens an admin tab — used for the jump to Order History per row. */
  onOpen?: (tab: string) => void;
}) {
  const { entries } = useReprintLog();
  const orders = usePosOrders();

  const priced = useMemo(() => {
    const m = new Map<number, number>();
    for (const o of orders) if (!m.has(o.orderNumber)) m.set(o.orderNumber, o.total);
    return m;
  }, [orders]);

  // Ordinals over the FULL log first — then the header period trims which rows
  // are listed, never what a row says about itself.
  const all = useMemo(() => annotatePrints(entries), [entries]);
  const win = useMemo(() => getListWindow(range), [range]);
  const rows = useMemo(
    () => (win ? all.filter((r) => r.ts >= win.start && r.ts <= win.end) : all),
    [all, win],
  );
  const summary = useMemo(() => summarisePrints(rows), [rows]);

  const openOrder = () => {
    if (onOpen) onOpen('order-history');
    else window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab: 'order-history' } }));
  };

  const cell = (r: PrintRow) => {
    const total = priced.get(r.orderNumber);
    return (
      <tr key={r.id} className={TABLE_ROW}>
        <td className={cn(TABLE_CELL, 'whitespace-nowrap tabular-nums text-muted-foreground')}>{when(r.ts)}</td>
        <td className={cn(TABLE_CELL, 'font-semibold text-foreground')}>
          <div className="flex flex-col leading-tight">
            <span className="tabular-nums">{r.invoiceNo}</span>
            <span className="text-[10.5px] font-normal capitalize text-muted-foreground">
              {r.orderType}
              {r.tokenNumber ? ` · token ${r.tokenNumber}` : ''}
            </span>
          </div>
        </td>
        <td className={cn(TABLE_CELL, 'text-foreground')}>{REPRINT_KIND_LABEL[r.kind]}</td>
        <td className={cn(TABLE_CELL, 'pr-4')}>
          <StatusChip
            tone={r.reprint ? 'bad' : 'idle'}
            label={r.reprint ? `Reprint ${r.printNo - 1}` : 'First print'}
          />
        </td>
        <td className={cn(TABLE_CELL, 'text-foreground')}>{r.actor}</td>
        <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>{r.tickets}</td>
        <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>
          {total !== undefined ? formatMoney(total) : '—'}
        </td>
        <td className={cn(TABLE_CELL, 'text-muted-foreground')}>{r.reason ?? '—'}</td>
        <td className={cn(TABLE_CELL, 'pr-2')}>
          <button type="button" onClick={openOrder} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')} title="Find this ticket in Order History">
            Open
          </button>
        </td>
      </tr>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Print events"
          value={summary.events}
          hint={win ? 'Recorded prints inside the open period' : 'Every recorded print since the log began'}
          icon={Printer}
        />
        <Metric
          label="Reprints"
          value={summary.reprints}
          hint={
            summary.reprints
              ? 'Second or later sheet for the same ticket — the ones to cross-check against Order History'
              : 'No ticket has hit the paper twice in this view'
          }
          icon={ShieldAlert}
          tone={summary.reprints > 0 ? 'bad' : 'good'}
        />
        <Metric
          label="Invoices touched"
          value={summary.invoices}
          hint="Distinct printed invoice labels among these rows"
          icon={ReceiptText}
        />
        <Metric
          label="Sheets on paper"
          value={summary.sheets}
          hint="One token batch prints a ticket per routed category — counted as its own rows"
          icon={Tickets}
        />
      </div>

      <Panel
        className="min-h-0 flex-1"
        title="Reprint ledger"
        subtitle="Written by the till's own print buttons — a row appears the moment paper comes out, and nothing edits it afterwards."
      >
        {all.length === 0 ? (
          <EmptyState
            icon={Printer}
            title="The log begins with this build"
            description="Nothing has been recorded yet because nothing recorded this before the print path was wired: slips reprinted earlier are genuinely unknown, and this screen will not guess at them. Two honest gaps to know about — KDS reprints come from a screen outside this build's reach and are not logged yet, and the till never asks for a reason, so the Reason column stays empty until a reason prompt is built."
          />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={ReceiptText}
            title="No prints in this period"
            description="The ledger has rows, but none fall inside the open period. Switch the header range to All time to see the whole log."
          />
        ) : (
          <Scroll className="min-h-0 flex-1">
            <Table columns={COLUMNS} caption="Reprint ledger" ariaLabel="Recorded reprints">{rows.map(cell)}</Table>
          </Scroll>
        )}
      </Panel>
    </div>
  );
}
