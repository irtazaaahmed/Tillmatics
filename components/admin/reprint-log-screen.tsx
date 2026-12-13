'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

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

import { useMemo, useState } from 'react';
import { Printer, ReceiptText, Search, ShieldAlert, Tickets } from 'lucide-react';
import { FloatingSelect } from '@/components/cashier/floating-select';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import {
  BTN_GHOST,
  Metric,
  Panel,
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
  { label: 'What printed', width: 150, align: 'center' },
  { label: 'Print #', width: 120, align: 'center' },
  { label: 'By', width: 140, align: 'center' },
  { label: 'Sheets', width: 84, align: 'center' },
  { label: 'Order total', width: 130, align: 'center' },
  { label: 'Reason', width: 200 },
  { label: 'Order', width: 96, align: 'center' },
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
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState('all');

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
  const visibleRows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => (kindFilter === 'all' || row.kind === kindFilter) &&
      (!needle || [row.invoiceNo, String(row.orderNumber), row.actor, row.reason ?? '', row.orderType, REPRINT_KIND_LABEL[row.kind]].some((text) => text.toLowerCase().includes(needle))));
  }, [rows, query, kindFilter]);

  const openOrder = () => {
    if (onOpen) onOpen('order-history');
    else window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab: 'order-history' } }));
  };

  const cell = (r: PrintRow) => {
    const total = priced.get(r.orderNumber);
    return (
      <tr key={r.id} className={cn(TABLE_ROW, 'even:bg-gray-50/40 hover:bg-gray-50/90 transition-colors', r.reprint && 'bg-red-50/30 hover:bg-red-50/60')}>
        <td className={cn(TABLE_CELL, 'whitespace-nowrap tabular-nums text-muted-foreground')}>{when(r.ts)}</td>
        <td className={cn(TABLE_CELL, 'font-semibold text-foreground')}>
          <div className="flex flex-col leading-tight">
            <span className="tabular-nums">{r.invoiceNo}</span>
            <span className="mt-0.5 text-[11px] font-normal capitalize text-muted-foreground">
              {r.orderType}
              {r.tokenNumber ? ` · token ${r.tokenNumber}` : ''}
            </span>
          </div>
        </td>
        <td className={cn(TABLE_CELL, 'text-center text-foreground')}>
          <span className="inline-flex items-center justify-center rounded-md bg-gray-100 px-2.5 py-1 text-[12px] font-normal text-gray-600 dark:bg-muted dark:text-muted-foreground">
            {REPRINT_KIND_LABEL[r.kind]}
          </span>
        </td>
        <td className={cn(TABLE_CELL, 'text-center')}>
          <span
            className={cn(
              'inline-flex w-24 items-center justify-center rounded-md px-2.5 py-1 text-[12px] font-normal',
              r.reprint ? 'bg-red-600 text-white' : 'bg-gray-100 text-gray-600 dark:bg-muted dark:text-muted-foreground',
            )}
          >
            {r.reprint ? `Reprint ${r.printNo - 1}` : 'First print'}
          </span>
        </td>
        <td className={cn(TABLE_CELL, 'text-center text-foreground')}>{r.actor}</td>
        <td className={cn(TABLE_CELL, 'text-center tabular-nums text-foreground')}>{r.tickets}</td>
        <td className={cn(TABLE_CELL, 'text-center font-semibold tabular-nums text-foreground')}>
          {total !== undefined ? formatMoney(total) : '—'}
        </td>
        <td className={cn(TABLE_CELL, 'text-muted-foreground')}>{r.reason ?? '—'}</td>
        <td className={cn(TABLE_CELL, 'text-center')}>
          <button type="button" onClick={openOrder} className={cn(BTN_GHOST, 'mx-auto h-7 w-7 justify-center px-0 text-[11px]')} title="Open Order History" aria-label={`Open Order History for ${r.invoiceNo}`}>
            <img src="/link.png" alt="" aria-hidden="true" className="h-4 w-4 object-contain" />
          </button>
        </td>
      </tr>
    );
  };

  return (
    <div className="dashboard-subpage flex h-full min-h-0 min-w-0 flex-col gap-3">
      <div className="grid shrink-0 grid-cols-2 gap-3 xl:grid-cols-4">
        <Metric label="Print events" value={summary.events} hint={win ? 'Inside the selected period' : 'All recorded prints'} icon={Printer} />
        <Metric label="Reprints" value={summary.reprints} hint="Repeat prints of an existing ticket" icon={ShieldAlert} tone={summary.reprints ? 'bad' : 'neutral'} />
        <Metric label="Invoices printed" value={summary.invoices} hint="Distinct invoice labels" icon={ReceiptText} />
        <Metric label="Printed sheets" value={summary.sheets} hint="Across recorded print events" icon={Tickets} />
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-sm">
        <div className="relative min-w-0 flex-1 basis-56"><Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" /><input aria-label="Search print log" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search invoice, staff or reason..." className="w-full rounded-lg border border-border bg-background py-2.5 pl-9 pr-3 text-sm outline-none focus:border-foreground" /></div>
        <SubtabFilters>
<span className="inline-flex w-full shrink-0 sm:w-44"><FloatingSelect value={kindFilter} placeholder="All print types" ariaLabel="Filter by print type" hideCheck liveOrdersTrigger options={[{ value: 'all', label: 'All print types' }, ...Object.entries(REPRINT_KIND_LABEL).map(([value, label]) => ({ value, label }))]} onChange={setKindFilter} /></span>
</SubtabFilters>
      </div>
      <Panel className="min-h-0 flex-1 rounded-2xl shadow-sm" bodyClassName="flex min-h-0 flex-col">
        <Table columns={COLUMNS} caption="Recorded print events" ariaLabel="Recorded reprints" empty={visibleRows.length === 0} className="[&>table>thead>tr]:border-white/10 [&>table>thead>tr]:bg-gradient-to-b [&>table>thead>tr]:from-neutral-900 [&>table>thead>tr]:to-black [&>table>thead>tr]:text-[12px] [&>table>thead>tr]:font-normal [&>table>thead>tr]:normal-case [&>table>thead>tr]:tracking-normal [&>table>thead>tr]:text-white/90 [&>table>thead>tr]:shadow-sm [&_tbody_td]:border-r [&_tbody_td]:border-gray-100/80 [&_tbody_td:last-child]:border-r-0 [&_tbody_td]:text-[12px] [&_tbody_td]:font-normal">
          {visibleRows.length === 0 && (
            <tr>
              <td colSpan={COLUMNS.length} className="px-3 py-0 align-middle">
                <EmptyPanel row title={all.length ? 'No matching print events' : 'No prints recorded yet'} />
              </td>
            </tr>
          )}
          {visibleRows.map(cell)}
        </Table>
      </Panel>
    </div>
  );
}