'use client';

/**
 * Admin → Actions
 *
 * The manager's to-do list, derived live from the stores that own each record
 * (see lib/action-rollup.ts for every signal and the export it reads). There
 * is deliberately no acknowledgement state: a checklist you can tick is a
 * second record of what is outstanding, and it starts disagreeing with the
 * HACCP log, the licence register and the claim register the day it is saved.
 * A row leaves this screen when the work behind it leaves the store — a
 * corrective action recorded, a licence renewed, a claim paid.
 *
 * Every row is navigable: the deep link goes to the tab that OWNS the record,
 * through the same `pos:navigate` the sidebar and the Notifications feed use.
 */

import { useMemo } from 'react';
import {
  AlertTriangle,
  ClipboardList,
  Coins,
  PackageX,
  ShieldCheck,
} from 'lucide-react';
import {
  BTN_GHOST,
  EmptyState,
  Metric,
  Panel,
  Rail,
  Scroll,
  StatusChip,
  type TableColumn,
  TABLE_CELL,
  TABLE_ROW,
  Table,
} from '@/components/shared/module-ui';
import { ACTION_GROUP_LABEL, deriveActions, type ActionGroup, type ActionRow } from '@/lib/action-rollup';
import { getListWindow, type RangeId } from '@/lib/dashboard-filters';
import { useHaccp } from '@/lib/haccp-store';
import { useCertifications } from '@/lib/certification-store';
import { useLicences } from '@/lib/licence-store';
import { useRecall } from '@/lib/recall-store';
import { useExpenseClaims } from '@/lib/expense-claim-store';
import { useReviews } from '@/lib/review-store';
import { useStaff } from '@/lib/staff-store';
import { useInventoryItems, useSupplierAlerts } from '@/lib/inventory-store';
import { formatMoney, usePosNotifications } from '@/lib/pos-store';
import { resolveKind } from '@/lib/notifications';
import { cn } from '@/lib/utils';

const GROUP_ORDER: ActionGroup[] = ['quality', 'people', 'stock', 'till'];

const TONE_LABEL: Record<ActionRow['tone'], string> = { bad: 'Act now', warn: 'Due', idle: 'Watch' };

const COLUMNS: TableColumn[] = [
  { label: 'Signal', width: 300 },
  { label: 'Waiting', width: 96, align: 'right' },
  { label: 'Money', width: 130, align: 'right' },
  { label: 'Go to', width: 160 },
];

export default function ActionsScreen({
  range,
  onOpen,
}: {
  range?: RangeId;
  /** Opens the admin tab the signal belongs to — the shell's own handler. */
  onOpen?: (tab: string) => void;
}) {
  const haccp = useHaccp();
  const certs = useCertifications();
  const staff = useStaff();
  const licences = useLicences();
  const { cases } = useRecall();
  const { claims } = useExpenseClaims();
  const reviews = useReviews();
  const stock = useInventoryItems();
  const supplierAlerts = useSupplierAlerts();
  const notifications = usePosNotifications();

  const rows = useMemo(() => {
    // `urgent` is the Notifications screen's own rule: unread, critical or
    // warning, resolved through the one registry — never a second opinion.
    const tillAlerts = notifications.map((n) => {
      const priority = resolveKind(n.type).priority;
      return { ts: n.timestamp, urgent: !n.read && (priority === 'critical' || priority === 'warning') };
    });
    return deriveActions(
      {
        points: haccp.points,
        readings: haccp.readings,
        certs,
        staff,
        licences,
        recalls: cases,
        claims,
        reviews,
        stock: stock.map((i) => ({ name: i.name, status: i.status })),
        supplierAlerts,
        tillAlerts,
      },
      { eventWindow: getListWindow(range) },
    );
  }, [haccp.points, haccp.readings, certs, staff, licences, cases, claims, reviews, stock, supplierAlerts, notifications, range]);

  const open = (tab: string) => {
    if (onOpen) onOpen(tab);
    else window.dispatchEvent(new CustomEvent('pos:navigate', { detail: { tab } }));
  };

  const byId = (id: string) => rows.find((r) => r.id === id);
  const badCount = rows.filter((r) => r.tone === 'bad').length;
  const claimsOwed = (byId('claims-payout')?.amount ?? 0) + (byId('claims-pending')?.amount ?? 0);
  const reorderBreaches = (byId('stock-out')?.count ?? 0) + (byId('stock-low')?.count ?? 0);

  const grouped = useMemo(() => {
    const rank = { bad: 0, warn: 1, idle: 2 } as const;
    return GROUP_ORDER.map((group) => ({
      group,
      rows: rows
        .filter((r) => r.group === group)
        .sort((a, b) => rank[a.tone] - rank[b.tone] || b.count - a.count),
    })).filter((g) => g.rows.length > 0);
  }, [rows]);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Open actions"
          value={rows.length}
          hint="Live signals from the module stores — a row clears when the record behind it is settled"
          icon={ClipboardList}
          tone={rows.length === 0 ? 'good' : badCount > 0 ? 'bad' : 'warn'}
        />
        <Metric
          label="Act now"
          value={badCount}
          hint={badCount ? 'Expired paper, open deviations, unpaid breaches' : 'Nothing is past a hard line'}
          icon={AlertTriangle}
          tone={badCount > 0 ? 'bad' : 'good'}
        />
        <Metric
          label="Claims in the queue"
          value={claimsOwed > 0 ? formatMoney(claimsOwed) : '—'}
          hint="Submitted plus approved-unpaid, straight from the claims register"
          icon={Coins}
          tone={claimsOwed > 0 ? 'warn' : 'good'}
        />
        <Metric
          label="Below reorder point"
          value={reorderBreaches}
          hint="Low and out-of-stock items on the live stock list"
          icon={PackageX}
          tone={reorderBreaches > 0 ? 'warn' : 'good'}
        />
      </div>

      {grouped.length === 0 ? (
        <Panel className="min-h-0 flex-1">
          <EmptyState
            icon={ShieldCheck}
            title="Nothing is waiting"
            description="Every temperature check is in its window, every licence and certificate is current, no claim is undecided, no supplier payment is past due. This list is derived from the stores themselves — it empties as the work is done, and it cannot be ticked off by hand."
          />
        </Panel>
      ) : (
        <Scroll className="min-h-0 flex-1">
          <div className="flex flex-col gap-3 pb-2">
            {grouped.map(({ group, rows: groupRows }) => (
              <Panel
                key={group}
                title={ACTION_GROUP_LABEL[group]}
                subtitle={
                  group === 'quality'
                    ? 'Checks, paper and cases — each row opens the register it was read from.'
                    : group === 'people'
                      ? 'Claims and reviews waiting on a manager.'
                      : group === 'stock'
                        ? 'Reorder breaches and money owed to suppliers.'
                        : 'Unread critical alerts from the checkout feed.'
                }
              >
                <Table columns={COLUMNS} caption={`${ACTION_GROUP_LABEL[group]} — actions waiting`} ariaLabel={`${ACTION_GROUP_LABEL[group]} actions`}>
                  {groupRows.map((row) => (
                    <tr key={row.id} className={TABLE_ROW}>
                      <td className={cn(TABLE_CELL, 'pl-4')}>
                        <div className="flex items-start gap-3">
                          <Rail tone={row.tone} className="self-stretch" />
                          <div className="min-w-0">
                            <p className="truncate text-[12.5px] font-semibold text-foreground">{row.title}</p>
                            <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground">{row.detail}</p>
                          </div>
                        </div>
                      </td>
                      <td className={cn(TABLE_CELL, 'text-right')}>
                        <StatusChip tone={row.tone === 'idle' ? 'idle' : row.tone} label={`${row.count} ${TONE_LABEL[row.tone]}`} />
                      </td>
                      <td className={cn(TABLE_CELL, 'text-right font-semibold tabular-nums text-foreground')}>
                        {row.amount !== undefined ? formatMoney(row.amount) : '—'}
                      </td>
                      <td className={cn(TABLE_CELL, 'pr-4')}>
                        <button type="button" onClick={() => open(row.tab)} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}>
                          {row.actionLabel}
                        </button>
                      </td>
                    </tr>
                  ))}
                </Table>
              </Panel>
            ))}
          </div>
        </Scroll>
      )}
    </div>
  );
}
