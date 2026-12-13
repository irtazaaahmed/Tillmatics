'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

import { useMemo, useState } from 'react';
import {
  Banknote,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  Layers,
  Printer,
  ReceiptText,
  Search,
  Wallet,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import {
  ActionCell,
  ActionHeaderLabel,
  ActionIconBtn,
  Button,
  Drawer,
  EmptyPanel,
  FilterSelect,
} from '@/components/inventory/inventory-ui';
import { VEHICLE_LABEL, useFleetRiders, type FleetRider } from '@/lib/fleet-rider-store';
import {
  deliveredTicketsFor,
  recordPayout,
  recordedOrderKeys,
  recordedUnpaidPaisa,
  settlePayout,
  settledThisMonthPaisa,
  useRiderPayouts,
  type RiderPayout,
} from '@/lib/rider-payout-store';
import { usePosOrders, type PosOrder } from '@/lib/pos-store';
import { useCurrentUserId, useStaff } from '@/lib/staff-store';
import { fullName } from '@/components/staff/staff-data';
import { fromPaisa } from '@/lib/expense-claim-store';
import {
  FleetNotice,
  SLA_TARGET_MIN,
  StatusPill,
  computeSlaStats,
  exportCsv,
  fmtDateTime,
  fmtPaisa,
  fmtRupees,
  orderDurationMin,
} from '@/components/fleet/fleet-ui';

interface PendingRow {
  rider: FleetRider;
  name: string;
  tickets: PosOrder[];
  count: number;
  paisa: number;
  orderValue: number;
  onTimePct: number | null;
  avgMin: number | null;
}

export default function RiderPayoutsScreen() {
  const { riders: liveRiders } = useFleetRiders();
  const { payouts: livePayouts } = useRiderPayouts();
  const liveOrders = usePosOrders();
  const staff = useStaff();
  const currentUserId = useCurrentUserId();

  const orders = liveOrders;
  const payouts = livePayouts;

  const [tab, setTab] = useState<'ready' | 'statements'>('ready');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [feedback, setFeedback] = useState<{ tone: 'emerald' | 'red'; text: string } | null>(null);

  const [inspectPending, setInspectPending] = useState<PendingRow | null>(null);
  const [inspectStatement, setInspectStatement] = useState<RiderPayout | null>(null);

  const staffNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of staff) map.set(m.id, fullName(m));
    return map;
  }, [staff]);

  const actingManagerId = useMemo(() => {
    if (currentUserId && staff.some((s) => s.id === currentUserId)) return currentUserId;
    const mgr = staff.find((s) => ['owner', 'admin', 'manager'].includes(String(s.role ?? '').toLowerCase()));
    return mgr?.id ?? staff[0]?.id ?? '';
  }, [currentUserId, staff]);

  const pendingRows: PendingRow[] = useMemo(() => {
    const locked = recordedOrderKeys(payouts);
    const source: { rider: FleetRider; name: string }[] = liveRiders.map((r) => ({
      rider: r,
      name: staffNameMap.get(r.staffId) ?? r.staffId,
    }));

    return source
      .map(({ rider, name }) => {
        const tickets = deliveredTicketsFor(name, orders, locked);
        const sla = computeSlaStats(tickets);
        const orderValue = tickets.reduce((s, t) => s + Number(t.total ?? 0), 0);
        return {
          rider,
          name,
          tickets,
          count: tickets.length,
          paisa: tickets.length * rider.ratePaisa,
          orderValue,
          onTimePct: sla.onTimePct,
          avgMin: sla.avgMin,
        };
      })
      .filter((r) => r.count > 0)
      .sort((a, b) => b.paisa - a.paisa);
  }, [liveRiders, orders, payouts, staffNameMap]);

  const filteredPending = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return pendingRows;
    return pendingRows.filter((r) => r.name.toLowerCase().includes(q));
  }, [pendingRows, search]);

  const filteredStatements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return payouts.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      return (
        p.riderName.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        (p.adjustmentId ?? '').toLowerCase().includes(q)
      );
    });
  }, [payouts, statusFilter, search]);

  const kpis = useMemo(() => {
    const unrecordedPaisa = pendingRows.reduce((s, r) => s + r.paisa, 0);
    const unrecordedDrops = pendingRows.reduce((s, r) => s + r.count, 0);
    const unpaidStatementsPaisa = recordedUnpaidPaisa(payouts);
    const unpaidStatementsCount = payouts.filter((p) => p.status === 'recorded').length;
    const paidThisMonthPaisa = settledThisMonthPaisa(payouts);
    const totalStatementDrops = payouts.reduce((s, p) => s + p.count, 0);
    const totalStatementPaisa = payouts.reduce((s, p) => s + p.paisa, 0);
    const avgPerDropPaisa = totalStatementDrops > 0 ? Math.round(totalStatementPaisa / totalStatementDrops) : 0;
    return {
      unrecordedPaisa,
      unrecordedDrops,
      unpaidStatementsPaisa,
      unpaidStatementsCount,
      paidThisMonthPaisa,
      totalStatements: payouts.length,
      avgPerDropPaisa,
    };
  }, [pendingRows, payouts]);

  const pendingTotals = useMemo(
    () => ({
      drops: filteredPending.reduce((s, r) => s + r.count, 0),
      orderValue: filteredPending.reduce((s, r) => s + r.orderValue, 0),
      paisa: filteredPending.reduce((s, r) => s + r.paisa, 0),
    }),
    [filteredPending],
  );

  const statementTotals = useMemo(
    () => ({
      drops: filteredStatements.reduce((s, p) => s + p.count, 0),
      paisa: filteredStatements.reduce((s, p) => s + p.paisa, 0),
    }),
    [filteredStatements],
  );

  function handleRecord(row: PendingRow) {
    if (!actingManagerId) {
      setFeedback({ tone: 'red', text: 'No staff member found on the roster to sign off this statement.' });
      return;
    }
    const res = recordPayout(row.rider.staffId, actingManagerId);
    if (!res.ok) {
      setFeedback({ tone: 'red', text: res.error ?? 'Could not record payout.' });
      return;
    }
    setInspectPending(null);
    setFeedback({
      tone: 'emerald',
      text: `Recorded statement for ${row.name} (${row.count} drops · ${fmtPaisa(row.paisa)}). Ready to settle into Payroll.`,
    });
    setTab('statements');
  }

  function handleRecordAll() {
    if (!actingManagerId) {
      setFeedback({ tone: 'red', text: 'No staff member found on the roster to sign off statements.' });
      return;
    }
    let okCount = 0;
    const eligible = pendingRows.filter((r) => r.rider.active && r.rider.ratePaisa > 0);
    for (const row of eligible) {
      const res = recordPayout(row.rider.staffId, actingManagerId);
      if (res.ok) okCount += 1;
    }
    if (okCount === 0) {
      setFeedback({ tone: 'red', text: 'No eligible riders with per-drop rates to record.' });
      return;
    }
    setFeedback({ tone: 'emerald', text: `Recorded ${okCount} rider payout ${okCount === 1 ? 'statement' : 'statements'}.` });
    setTab('statements');
  }

  function handleSettle(statement: RiderPayout) {
    if (!actingManagerId) {
      setFeedback({ tone: 'red', text: 'No staff member found on the roster to settle this statement.' });
      return;
    }
    const res = settlePayout(statement.id, actingManagerId);
    if (!res.ok) {
      setFeedback({ tone: 'red', text: res.error ?? 'Could not settle payout.' });
      return;
    }
    setInspectStatement(null);
    setFeedback({
      tone: 'emerald',
      text: `Settled ${fmtPaisa(statement.paisa)} for ${statement.riderName} as a payroll bonus (${res.adjustmentId}).`,
    });
  }

  function handleSettleAll() {
    if (!actingManagerId) {
      setFeedback({ tone: 'red', text: 'No staff member found on the roster to settle statements.' });
      return;
    }
    const unpaid = payouts.filter((p) => p.status === 'recorded');
    let okCount = 0;
    for (const st of unpaid) {
      const res = settlePayout(st.id, actingManagerId);
      if (res.ok) okCount += 1;
    }
    if (okCount === 0) {
      setFeedback({ tone: 'red', text: 'No eligible recorded statements could be settled.' });
      return;
    }
    setFeedback({
      tone: 'emerald',
      text: `Settled ${okCount} rider payout ${okCount === 1 ? 'statement' : 'statements'} into Staff Payroll.`,
    });
  }

  function handlePrintStatement(st: RiderPayout) {
    if (typeof window === 'undefined') return;
    const win = window.open('', '_blank', 'width=440,height=640');
    if (!win) return;
    win.document.write(`
      <html><head><title>Rider Payout ${st.id}</title>
      <style>body{font-family:system-ui,sans-serif;padding:20px;color:#111;font-size:13px;}h2{margin:0 0 4px;}table{width:100%;border-collapse:collapse;margin-top:14px;}td{padding:6px 0;border-bottom:1px solid #e5e7eb;}td:last-child{text-align:right;font-weight:600;}</style>
      </head><body>
      <h2>Rider Payout Statement</h2>
      <div style="color:#666;font-family:monospace;">${st.id}</div>
      <table>
        <tr><td>Rider</td><td>${st.riderName}</td></tr>
        <tr><td>Delivered Drops</td><td>${st.count}</td></tr>
        <tr><td>Rate Snapshot</td><td>${fmtPaisa(st.ratePaisa)}</td></tr>
        <tr><td>Total Payout</td><td>${fmtPaisa(st.paisa)}</td></tr>
        <tr><td>Status</td><td>${st.status.toUpperCase()}</td></tr>
        <tr><td>Recorded</td><td>${fmtDateTime(st.recordedAt)}</td></tr>
        ${st.paidAt ? `<tr><td>Settled</td><td>${fmtDateTime(st.paidAt)}</td></tr>` : ''}
        ${st.adjustmentId ? `<tr><td>Payroll Adjustment</td><td>${st.adjustmentId}</td></tr>` : ''}
      </table>
      </body></html>
    `);
    win.document.close();
    win.focus();
    win.print();
  }

  function handleExportCsv() {
    if (tab === 'ready') {
      exportCsv(
        'fleet-unrecorded-payouts.csv',
        ['Rider', 'Vehicle', 'Rate', 'Unrecorded Drops', 'On-Time SLA %', 'Order Value', 'Amount Owed'],
        filteredPending.map((r) => [
          r.name,
          VEHICLE_LABEL[r.rider.vehicleType],
          fromPaisa(r.rider.ratePaisa),
          r.count,
          r.onTimePct !== null ? `${r.onTimePct}%` : '—',
          r.orderValue,
          fromPaisa(r.paisa),
        ]),
      );
    } else {
      exportCsv(
        'fleet-payout-statements.csv',
        ['Statement ID', 'Rider', 'Drops', 'Rate Snapshot', 'Amount', 'Status', 'Recorded At', 'Paid At', 'Payroll Adj ID'],
        filteredStatements.map((s) => [
          s.id,
          s.riderName,
          s.count,
          fromPaisa(s.ratePaisa),
          fromPaisa(s.paisa),
          s.status,
          fmtDateTime(s.recordedAt),
          fmtDateTime(s.paidAt),
          s.adjustmentId ?? '',
        ]),
      );
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card Payouts KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Unrecorded Earnings"
          value={fmtPaisa(kpis.unrecordedPaisa)}
          delta=""
          positive={kpis.unrecordedPaisa === 0}
          hint={`${kpis.unrecordedDrops} delivered ${kpis.unrecordedDrops === 1 ? 'drop' : 'drops'} awaiting lock`}
          icon={Wallet}
        />
        <StatCard
          label="Awaiting Payroll Settlement"
          value={fmtPaisa(kpis.unpaidStatementsPaisa)}
          delta=""
          positive={kpis.unpaidStatementsPaisa === 0}
          hint={`${kpis.unpaidStatementsCount} recorded ${kpis.unpaidStatementsCount === 1 ? 'statement' : 'statements'}`}
          icon={Clock}
        />
        <StatCard
          label="Settled This Month"
          value={fmtPaisa(kpis.paidThisMonthPaisa)}
          delta=""
          positive
          hint="Posted to Staff Payroll bonuses"
          icon={Banknote}
        />
        <StatCard
          label="Statements Ledger"
          value={String(kpis.totalStatements)}
          delta=""
          positive
          hint={kpis.avgPerDropPaisa > 0 ? `Avg ${fmtPaisa(kpis.avgPerDropPaisa)} / drop` : 'Zero double-payment guarantee'}
          icon={ReceiptText}
        />
      </div>

      {feedback && (
        <FleetNotice
          tone={feedback.tone}
          action={
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-xs font-semibold underline opacity-80 hover:opacity-100"
            >
              Dismiss
            </button>
          }
        >
          {feedback.text}
        </FleetNotice>
      )}

      {/* Row 2: Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="flex items-center rounded-lg border border-gray-200 bg-gray-50 p-0.5">
          <button
            type="button"
            onClick={() => setTab('ready')}
            className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === 'ready' ? 'bg-gray-900 text-white shadow-sm' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            Ready to Record ({pendingRows.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('statements')}
            className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              tab === 'statements' ? 'bg-gray-900 text-white shadow-sm' : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            Payout Statements ({payouts.length})
          </button>
        </div>

        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tab === 'ready' ? 'Search rider name...' : 'Search rider, statement ID, or adjustment ID...'}
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
{tab === 'statements' && (
          <FilterSelect
            value={statusFilter}
            onChange={setStatusFilter}
            width="w-[155px]"
            ariaLabel="Filter by statement status"
            options={[
              { key: 'all', label: 'All Status' },
              { key: 'recorded', label: 'Recorded (Unpaid)' },
              { key: 'paid', label: 'Paid' },
            ]}
          />
        )}
</SubtabFilters>

        <Button variant="secondary" onClick={handleExportCsv} className="h-9 shrink-0">
          <Download className="h-3.5 w-3.5" />
          Export
        </Button>

        {tab === 'ready' && pendingRows.length > 1 && (
          <Button onClick={handleRecordAll} className="h-9 shrink-0">
            <Layers className="h-3.5 w-3.5" />
            Record All
          </Button>
        )}

        {tab === 'statements' && kpis.unpaidStatementsCount > 1 && (
          <Button onClick={handleSettleAll} className="h-9 shrink-0">
            <CheckCircle2 className="h-3.5 w-3.5" />
            Settle All ({kpis.unpaidStatementsCount})
          </Button>
        )}
      </div>

      {/* Row 3: ERP Ledger Table with Pinned Totals Footer */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        {tab === 'ready' ? (
          <>
              <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
                <table data-erp-table="true" className={`w-full min-w-[880px] border-collapse text-left text-sm${filteredPending.length === 0 ? ' h-full' : ''}`}>
                  <thead className="sticky top-0 z-10 border-b border-gray-200 bg-gray-50/95 backdrop-blur-sm">
                    <tr className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                      <th className="px-4 py-3">Rider</th>
                      <th className="px-4 py-3 text-right">Current Rate</th>
                      <th className="px-4 py-3 text-right">Unrecorded Drops</th>
                      <th className="px-4 py-3 text-right">Batch SLA</th>
                      <th className="px-4 py-3 text-right">Order Value</th>
                      <th className="px-4 py-3 text-right">Amount Owed</th>
                      <th className="px-4 py-3 text-right">
                        <ActionHeaderLabel />
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {filteredPending.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-3 py-0 align-middle">
                          <EmptyPanel
                            row
                            title={liveRiders.length === 0 ? 'No riders linked yet' : 'All caught up'}
                          />
                        </td>
                      </tr>
                    )}
                    {filteredPending.map((row) => (
                      <tr
                        key={row.rider.staffId}
                        onClick={() => setInspectPending(row)}
                        className="cursor-pointer transition-colors hover:bg-gray-50/80"
                      >
                        <td className="px-4 py-3">
                          <div>
                            <div className="font-semibold text-gray-900">{row.name}</div>
                            <div className="text-xs text-gray-500">
                              {VEHICLE_LABEL[row.rider.vehicleType]} · {row.rider.licensePlate || 'No plate'}
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3 text-right font-medium tabular-nums text-gray-700">
                          {row.rider.ratePaisa > 0 ? fmtPaisa(row.rider.ratePaisa) : 'Salary only'}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold tabular-nums text-gray-900">{row.count}</td>
                        <td className="px-4 py-3 text-right tabular-nums text-xs">
                          {row.onTimePct !== null ? (
                            <span className={row.onTimePct >= 85 ? 'font-semibold text-emerald-700' : 'font-semibold text-amber-700'}>
                              {row.onTimePct}% · {row.avgMin}m
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-gray-700">{fmtRupees(row.orderValue)}</td>
                        <td className="px-4 py-3 text-right font-bold tabular-nums text-gray-900">
                          {fmtPaisa(row.paisa)}
                        </td>
                        <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                          <ActionCell>
                            <ActionIconBtn label="Inspect drops" onClick={() => setInspectPending(row)}>
                              <Eye className="h-3.5 w-3.5" />
                            </ActionIconBtn>
                            <button
                              type="button"
                              onClick={() => handleRecord(row)}
                              disabled={row.rider.ratePaisa <= 0}
                              title={row.rider.ratePaisa <= 0 ? 'Set a per-drop or per-order rate for this rider first' : undefined}
                              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-gray-900 px-3 text-xs font-semibold text-white transition-colors hover:bg-black disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              Record Statement
                            </button>
                          </ActionCell>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex shrink-0 items-center justify-between border-t border-gray-200 bg-gray-50 px-4 py-2.5 text-xs">
                <span className="font-semibold text-gray-600">
                  {filteredPending.length} {filteredPending.length === 1 ? 'rider' : 'riders'} · {pendingTotals.drops}{' '}
                  unrecorded drops · Order value {fmtRupees(pendingTotals.orderValue)}
                </span>
                <span className="font-bold tabular-nums text-gray-900">
                  Total Owed: {fmtPaisa(pendingTotals.paisa)}
                </span>
              </div>
          </>
        ) : (
          <>
            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
              <table data-erp-table="true" className={`w-full min-w-[980px] border-collapse text-left text-sm${filteredStatements.length === 0 ? ' h-full' : ''}`}>
                <thead className="sticky top-0 z-10 border-b border-gray-200 bg-gray-50/95 backdrop-blur-sm">
                  <tr className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                    <th className="px-4 py-3">Statement ID</th>
                    <th className="px-4 py-3">Rider</th>
                    <th className="px-4 py-3 text-right">Drops</th>
                    <th className="px-4 py-3 text-right">Rate Snapshot</th>
                    <th className="px-4 py-3 text-right">Amount</th>
                    <th className="px-4 py-3">Recorded</th>
                    <th className="px-4 py-3">Payroll Settlement</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">
                      <ActionHeaderLabel />
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredStatements.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-3 py-0 align-middle">
                        <EmptyPanel row title="No payout statements found" />
                      </td>
                    </tr>
                  )}
                  {filteredStatements.map((st) => (
                    <tr
                      key={st.id}
                      onClick={() => setInspectStatement(st)}
                      className="cursor-pointer transition-colors hover:bg-gray-50/80"
                    >
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-gray-700">{st.id}</td>
                      <td className="px-4 py-3 font-semibold text-gray-900">{st.riderName}</td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums text-gray-800">{st.count}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-gray-600">{fmtPaisa(st.ratePaisa)}</td>
                      <td className="px-4 py-3 text-right font-bold tabular-nums text-gray-900">{fmtPaisa(st.paisa)}</td>
                      <td className="px-4 py-3 text-xs text-gray-600">
                        <div>{fmtDateTime(st.recordedAt)}</div>
                        <div className="text-[11px] text-gray-400">
                          by {staffNameMap.get(st.recordedBy) ?? st.recordedBy}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-600">
                        {st.paidAt ? (
                          <>
                            <div>{fmtDateTime(st.paidAt)}</div>
                            <div className="font-mono text-[10.5px] text-emerald-700">{st.adjustmentId}</div>
                          </>
                        ) : (
                          <span className="text-gray-400">Pending</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill tone={st.status === 'paid' ? 'emerald' : 'amber'}>
                          {st.status === 'paid' ? 'Paid' : 'Recorded'}
                        </StatusPill>
                      </td>
                      <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <ActionCell>
                          <ActionIconBtn label="View audit trail" onClick={() => setInspectStatement(st)}>
                            <Eye className="h-3.5 w-3.5" />
                          </ActionIconBtn>
                          {st.status === 'recorded' && (
                            <button
                              type="button"
                              onClick={() => handleSettle(st)}
                              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-emerald-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-emerald-700"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Settle
                            </button>
                          )}
                        </ActionCell>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex shrink-0 items-center justify-between border-t border-gray-200 bg-gray-50 px-4 py-2.5 text-xs">
              <span className="font-semibold text-gray-600">
                {filteredStatements.length} {filteredStatements.length === 1 ? 'statement' : 'statements'} ·{' '}
                {statementTotals.drops} locked drops
              </span>
              <span className="font-bold tabular-nums text-gray-900">
                Total Statements: {fmtPaisa(statementTotals.paisa)}
              </span>
            </div>
          </>
        )}
      </div>

      {/* Inspect Unrecorded Drops Drawer */}
      <Drawer
        open={Boolean(inspectPending)}
        onClose={() => setInspectPending(null)}
        title={inspectPending ? `${inspectPending.name} — Pending Drops` : 'Pending Drops'}
        width="w-[460px]"
        footer={
          inspectPending && (
            <div className="flex w-full items-center justify-between gap-2">
              <div className="text-xs font-semibold text-gray-600">
                Total: <span className="text-sm font-bold text-gray-900">{fmtPaisa(inspectPending.paisa)}</span>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="secondary" onClick={() => setInspectPending(null)}>
                  Close
                </Button>
                <Button onClick={() => handleRecord(inspectPending)} disabled={inspectPending.rider.ratePaisa <= 0} title={inspectPending.rider.ratePaisa <= 0 ? 'Set a per-drop or per-order rate for this rider first' : undefined}>
                  Record Statement
                </Button>
              </div>
            </div>
          )
        }
      >
        {inspectPending && (
          <div className="space-y-3">
            <p className="text-xs text-gray-600">
              Recording locks these <strong>{inspectPending.count}</strong> delivered tickets at{' '}
              <strong>{fmtPaisa(inspectPending.rider.ratePaisa)}</strong>/drop so they can never be double-paid.
            </p>
            <div className="space-y-2">
              {inspectPending.tickets.map((t) => {
                const mins = orderDurationMin(t);
                return (
                  <div key={`${t.orderNumber}-${t.createdAt}`} className="rounded-lg border border-gray-200 p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-gray-900">Order #{t.orderNumber}</span>
                      <div className="flex items-center gap-2">
                        <StatusPill tone={mins <= SLA_TARGET_MIN ? 'emerald' : 'amber'}>{mins}m</StatusPill>
                        <span className="font-semibold tabular-nums text-gray-900">
                          {fmtPaisa(inspectPending.rider.ratePaisa)}
                        </span>
                      </div>
                    </div>
                    <div className="mt-1 truncate text-gray-600">{t.deliveryAddress || 'No address'}</div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-gray-400">
                      <span>Completed {fmtDateTime(t.completedAt)}</span>
                      <span>Order {fmtRupees(Number(t.total ?? 0))}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Drawer>

      {/* Immutable Statement Audit Drawer */}
      <Drawer
        open={Boolean(inspectStatement)}
        onClose={() => setInspectStatement(null)}
        title={inspectStatement ? `Statement ${inspectStatement.id}` : 'Statement'}
        width="w-[460px]"
        footer={
          inspectStatement && (
            <div className="flex w-full items-center justify-between gap-2">
              <Button variant="secondary" onClick={() => handlePrintStatement(inspectStatement)}>
                <Printer className="h-3.5 w-3.5" />
                Print
              </Button>
              <div className="flex items-center gap-2">
                <Button variant="secondary" onClick={() => setInspectStatement(null)}>
                  Close
                </Button>
                {inspectStatement.status === 'recorded' && (
                  <Button onClick={() => handleSettle(inspectStatement)}>Settle to Payroll</Button>
                )}
              </div>
            </div>
          )
        }
      >
        {inspectStatement && (
          <div className="space-y-4">
            <div className="flex items-center justify-between rounded-lg border border-gray-200 bg-gray-50 p-3.5">
              <div>
                <div className="text-sm font-bold text-gray-900">{inspectStatement.riderName}</div>
                <div className="text-xs text-gray-500">
                  {inspectStatement.count} drops × {fmtPaisa(inspectStatement.ratePaisa)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-base font-bold tabular-nums text-gray-900">{fmtPaisa(inspectStatement.paisa)}</div>
                <StatusPill tone={inspectStatement.status === 'paid' ? 'emerald' : 'amber'}>
                  {inspectStatement.status === 'paid' ? 'Paid' : 'Recorded'}
                </StatusPill>
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-gray-200 p-3.5 text-xs">
              <div className="flex justify-between">
                <span className="text-gray-500">Recorded At</span>
                <span className="font-medium text-gray-900">{fmtDateTime(inspectStatement.recordedAt)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Recorded By</span>
                <span className="font-medium text-gray-900">
                  {staffNameMap.get(inspectStatement.recordedBy) ?? inspectStatement.recordedBy}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Paid At</span>
                <span className="font-medium text-gray-900">{fmtDateTime(inspectStatement.paidAt)}</span>
              </div>
              {inspectStatement.paidBy && (
                <div className="flex justify-between">
                  <span className="text-gray-500">Paid By</span>
                  <span className="font-medium text-gray-900">
                    {staffNameMap.get(inspectStatement.paidBy) ?? inspectStatement.paidBy}
                  </span>
                </div>
              )}
              {inspectStatement.adjustmentId && (
                <div className="flex justify-between">
                  <span className="text-gray-500">Payroll Bonus ID</span>
                  <span className="font-mono font-semibold text-emerald-700">{inspectStatement.adjustmentId}</span>
                </div>
              )}
            </div>

            <div>
              <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-gray-500">
                Locked Order Keys ({inspectStatement.orderKeys.length})
              </h4>
              <div className="flex flex-wrap gap-1.5">
                {inspectStatement.orderKeys.map((k) => (
                  <span
                    key={k}
                    className="rounded-md border border-gray-200 bg-gray-50 px-2 py-1 font-mono text-[11px] text-gray-700"
                  >
                    {k}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}
