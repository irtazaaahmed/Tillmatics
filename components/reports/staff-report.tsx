'use client';

/**
 * REPORTS — Staff.
 *
 * Hours, lateness and overtime come from the attendance records the clock
 * actually wrote (`lib/staff-store`, `statsForAttendance` — the same rollup the
 * Attendance and Payroll tabs read). Sales attribution comes from the operator
 * name the till stamps on each settled order (`PosOrder.cashier`); orders with
 * no stamp, or a name no longer on the roster, stay in an "Unattributed" row
 * rather than being smeared across staff.
 *
 * The old screen hardcoded six people and scaled them by the period. Its
 * "Sales / Hour" productivity figure had no source (orders were never linked to
 * shifts), so it is cut — not re-derived. Payroll cost here is the window's
 * FINALIZED runs, the same expense slice the Financial tab splits out.
 */

import { useMemo, useState } from 'react';
import { Clock, Timer, UserCheck, Users } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import {
  AXIS_LINE,
  AXIS_TICK,
  CHART_INK,
  ChartTooltip,
  GRID_STROKE,
  TOOLTIP_CURSOR,
} from '@/components/reports/chart-ui';
import {
  currency,
  Panel,
  PERIODS,
  ReportControls,
  StatCard,
  type PeriodId,
} from '@/components/reports/report-ui';
import { businessDateOf, usePosOrders } from '@/lib/pos-store';
import { useExpenses } from '@/lib/inventory-store';
import {
  PAYROLL_EXPENSE_PREFIX,
  statsForAttendance,
  useAttendance,
  useStaff,
} from '@/lib/staff-store';
import { STANDARD_DAY_HOURS } from '@/components/staff/staff-data';
import { windowDays } from '@/lib/finance-rollup';
import { attributedByOperator } from '@/lib/report-queries';

export default function StaffReport({ period = '7d' }: { period?: PeriodId }) {
  const staff = useStaff();
  const attendance = useAttendance();
  const orders = usePosOrders();
  const expenses = useExpenses();

  const live = useMemo(() => orders.filter((o) => o.status !== 'CANCELLED'), [orders]);

  const [range, setRange] = useState<PeriodId>(period);

  const opt = PERIODS.find((p) => p.id === range) ?? PERIODS[0];
  const days = useMemo(() => windowDays(opt.startOffset, opt.endOffset), [opt]);
  const daySet = useMemo(() => new Set(days), [days]);

  const windowOrders = useMemo(
    () => live.filter((o) => daySet.has(businessDateOf(o.createdAt))),
    [live, daySet],
  );

  // The window is empty when no clock-in, no attributed ticket and no payroll
  // run falls inside it — the page then says so instead of printing zeros.
  const empty =
    !attendance.some((a) => daySet.has(a.date)) &&
    windowOrders.length === 0 &&
    !expenses.some((e) => daySet.has(e.date) && e.description.startsWith(PAYROLL_EXPENSE_PREFIX));

  const attribution = useMemo(
    () => attributedByOperator(windowOrders, staff),
    [windowOrders, staff],
  );
  const byStaff = useMemo(
    () => new Map(attribution.rows.map((r) => [r.staffId, r])),
    [attribution],
  );

  // One rollup per roster member, off their own attendance rows in the window.
  const rows = useMemo(
    () =>
      staff
        .filter((m) => m.status !== 'inactive')
        .map((m) => {
          const mine = attendance.filter((a) => a.staffId === m.id && daySet.has(a.date));
          const stats = statsForAttendance(mine);
          const punched = byStaff.get(m.id);
          return {
            member: m,
            name: `${m.firstName} ${m.lastName}`,
            stats,
            tickets: punched?.tickets ?? 0,
            value: punched?.value ?? 0,
          };
        })
        .sort((a, b) => b.stats.totalHours - a.stats.totalHours || b.value - a.value),
    [staff, attendance, daySet, byStaff],
  );

  const totals = useMemo(() => {
    const t = { days: 0, late: 0, lateMinutes: 0, absent: 0, regularHours: 0, overtimeHours: 0 };
    for (const r of rows) {
      t.days += r.stats.present + r.stats.halfDays;
      t.late += r.stats.late;
      t.lateMinutes += r.stats.lateMinutes;
      t.absent += r.stats.absent;
      t.regularHours += r.stats.regularHours;
      t.overtimeHours += r.stats.overtimeHours;
    }
    return t;
  }, [rows]);

  // Payroll cost = the finalized runs posting inside this window — one expense
  // line per run, exactly the slice the Financial tab prints.
  const payrollInWindow = useMemo(
    () =>
      expenses
        .filter((e) => daySet.has(e.date) && e.description.startsWith(PAYROLL_EXPENSE_PREFIX))
        .reduce((s, e) => s + e.amount, 0),
    [expenses, daySet],
  );
  const payrollRunsInWindow = useMemo(
    () =>
      expenses.filter((e) => daySet.has(e.date) && e.description.startsWith(PAYROLL_EXPENSE_PREFIX)).length,
    [expenses, daySet],
  );

  const noAttendance = rows.every((r) => r.stats.recorded === 0);
  const chartData = attribution.rows
    .filter((r) => r.value > 0)
    .slice(0, 8)
    .map((r) => ({ name: r.name.split(' ')[0], value: Math.round(r.value) }));

  const kpis = [
    { label: 'On Roster', value: String(rows.length), delta: `${staff.length} total`, positive: true, hint: 'Staff visible to this report' },
    { label: 'Days Worked', value: String(totals.days), delta: `${totals.absent} absent`, positive: totals.absent === 0, hint: 'Attendance marked in the window' },
    { label: 'Hours Logged', value: `${Math.round(totals.regularHours + totals.overtimeHours)}h`, delta: `+${Math.round(totals.overtimeHours)}h OT`, positive: true, hint: 'From clock-in/clock-out records' },
    { label: 'Lateness', value: String(totals.late), delta: `${Math.round(totals.lateMinutes)} min`, positive: totals.late === 0, hint: 'Late arrivals past grace' },
    { label: 'Payroll Cost', value: currency(payrollInWindow), delta: `${payrollRunsInWindow} run${payrollRunsInWindow === 1 ? '' : 's'}`, positive: true, hint: 'Finalized runs posted in window' },
    { label: 'Tickets Rung Up', value: String(windowOrders.length), delta: `${attribution.unattributed.tickets} unattributed`, positive: attribution.unattributed.tickets === 0, hint: 'By signed-in operator stamp' },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 bg-gray-50 pb-5">
        <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {kpis.map((c) => (
            <StatCard key={c.label} {...c} />
          ))}
        </div>
      </div>

      <ReportControls
        description="Attendance, overtime and finalized payroll for the people on the roster, plus the sales each operator rang up — read from the clock records and the cashier stamp on settled orders."
        period={range}
        onPeriodChange={setRange}
      />

      {empty ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <p className="text-sm font-semibold text-gray-900">No data yet</p>
          <p className="max-w-md text-xs leading-relaxed text-gray-500">
            Once staff clock in or ring up tickets in this window, their hours and sales appear here.
          </p>
        </div>
      ) : (
        <>
      <Panel
        title="Order Value by Operator"
        subtitle="Settled orders attributed to the name the till stamped at checkout"
        bare
      >
        {chartData.length === 0 ? (
          <p className="py-10 text-center text-sm text-gray-400">
            No attributed sales in this window. Orders get attributed when staff sign in on the till —
            tickets rung up before stamping existed stay unattributed.
          </p>
        ) : (
          <div className="h-[300px] w-full">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
                <XAxis dataKey="name" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
                <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => `${Math.round(v / 1000)}k`} />
                <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} nameMap={{ value: 'Order value' }} valueMap={{ value: currency }} />} />
                <Bar dataKey="value" fill={CHART_INK} radius={[4, 4, 0, 0]} maxBarSize={44} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>

      <Panel
        title="Staff Record"
        subtitle="Attendance stats from the clock · order value from the cashier stamp · no figures are estimated"
      >
          <div className="-mx-1 overflow-x-auto">
            <table data-erp-table="true" className="w-full min-w-[720px] border-collapse text-sm">
              <thead>
                <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                  <th className="px-3 py-2.5 text-left">Staff</th>
                  <th className="px-3 py-2.5 text-left">Role</th>
                  <th className="px-3 py-2.5 text-right">Days</th>
                  <th className="px-3 py-2.5 text-right">Late</th>
                  <th className="px-3 py-2.5 text-right">Reg h</th>
                  <th className="px-3 py-2.5 text-right">OT h</th>
                  <th className="px-3 py-2.5 text-right">Tickets</th>
                  <th className="px-3 py-2.5 text-right">Order value</th>
                </tr>
              </thead>
              <tbody>
                {noAttendance && attribution.rows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="Nothing to show yet: no attendance marked and no orders attributed in this window." />
                    </td>
                  </tr>
                ) : (
                  <>
                {rows.map((r) => (
                  <tr key={r.member.id} className="border-b border-gray-100 hover:bg-gray-50">
                    <td className="px-3 py-2.5 text-left font-semibold text-gray-900">
                      {r.name}
                      {r.member.status === 'on-leave' && (
                        <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-700">On leave</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-left text-gray-500">{r.member.role}</td>
                    {r.stats.recorded === 0 ? (
                      <td className="px-3 py-2.5 text-right text-gray-300" colSpan={4}>
                        no attendance marked
                      </td>
                    ) : (
                      <>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{r.stats.present + r.stats.halfDays}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-amber-700">
                          {r.stats.late ? `${r.stats.late} · ${Math.round(r.stats.lateMinutes)}m` : <span className="text-gray-300">—</span>}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{r.stats.regularHours.toFixed(1)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{r.stats.overtimeHours ? r.stats.overtimeHours.toFixed(1) : <span className="text-gray-300">—</span>}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{r.tickets || <span className="text-gray-300">—</span>}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-gray-900">{r.value ? currency(r.value) : <span className="text-gray-300">—</span>}</td>
                      </>
                    )}
                  </tr>
                ))}
                {attribution.unattributed.tickets > 0 && (
                  <tr className="border-b border-gray-100 bg-gray-50">
                    <td className="px-3 py-2.5 text-left text-gray-600" colSpan={2}>
                      <span className="font-semibold">Unattributed tickets</span>
                      <span className="ml-2 text-[11px] text-gray-400">no operator stamp, or the name left the roster</span>
                    </td>
                    <td className="px-3 py-2.5" colSpan={4} />
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">{attribution.unattributed.tickets}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-gray-900">{currency(attribution.unattributed.value)}</td>
                  </tr>
                )}
                  </>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-gray-900 font-bold text-gray-900">
                  <td className="px-3 py-3 text-left" colSpan={2}>Total</td>
                  <td className="px-3 py-3 text-right tabular-nums">{totals.days}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{totals.late || '—'}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{totals.regularHours.toFixed(1)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{totals.overtimeHours.toFixed(1)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{windowOrders.length}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{currency(windowOrders.reduce((s, o) => s + (o.total || 0), 0))}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-gray-400">
          <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" /> Hours are clock-in to clock-out; the first {STANDARD_DAY_HOURS}h a day counts as regular, the rest as OT.</span>
          <span className="inline-flex items-center gap-1"><Timer className="h-3.5 w-3.5" /> "Late" applies the venue's grace rule at punch time.</span>
          <span className="inline-flex items-center gap-1"><UserCheck className="h-3.5 w-3.5" /> Payroll only counts FINALIZED runs — nothing here projects a salary.</span>
        </p>
      </Panel>
        </>
      )}

      {payrollInWindow === 0 && (
        <p className="flex items-center gap-2 text-xs text-gray-500">
          <Users className="h-3.5 w-3.5" />
          No payroll run has been finalized inside this window, so staff cost reads zero. Finalize one
          under Staff ▸ Payroll and it posts here and on the Financial tab as the same number.
        </p>
      )}
    </div>
  );
}
