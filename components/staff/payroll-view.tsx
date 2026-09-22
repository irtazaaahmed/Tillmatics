'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { StatCard } from '@/components/reports/report-ui';
import { SearchInput } from '@/components/operations/operations-ui';
import { FloatingSelect } from '@/components/cashier/floating-select';
import { Field, Modal, inputClass } from '@/components/staff/erp-ui';
import {
  PAY_TYPE_LABEL,
  ROLE_META,
  fullName,
  periodLabel,
  periodOf,
  rupees,
  type StaffMember,
} from '@/components/staff/staff-data';
import type { PayRates } from '@/lib/salary-history';
import type { OvertimeRequest } from '@/lib/overtime-rule';
import {
  applySalaryRevision,
  monthScope,
  payrollForScope,
  rangeScope,
  setOvertimeRequests,
  useAdjustments,
  useAttendance,
  useLeave,
  useOvertimeRequests,
  useOvertimeRule,
  useSalaryHistory,
  useStaff,
  type PayComponent,
  type PayrollLine,
  type PayrollScope,
} from '@/lib/staff-store';
import { actorName, canApprove } from '@/lib/session-store';
import { cn } from '@/lib/utils';

function currentPeriod() {
  return periodOf(new Date().toISOString().slice(0, 10));
}

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const csvCell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;

export default function PayrollView() {
  const staff = useStaff();
  const attendance = useAttendance();
  const leave = useLeave();
  const adjustments = useAdjustments();
  const otRule = useOvertimeRule();
  const otRequests = useOvertimeRequests();
  const history = useSalaryHistory();

  const [mode, setMode] = useState<'month' | 'range'>('month');
  const [period, setPeriod] = useState(currentPeriod);
  const [range, setRange] = useState(() => {
    const p = currentPeriod();
    return { from: `${p}-01`, to: new Date().toISOString().slice(0, 10) };
  });
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [revising, setRevising] = useState<StaffMember | null>(null);
  const [slip, setSlip] = useState<{ member: StaffMember; line: PayrollLine } | null>(null);

  const scope: PayrollScope = useMemo(
    () => (mode === 'month' ? monthScope(period) : rangeScope(range.from, range.to)),
    [mode, period, range],
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return staff
      .filter((s) => s.status !== 'inactive')
      .filter((s) => !q || fullName(s).toLowerCase().includes(q) || s.role.includes(q))
      .map((s) => ({
        member: s,
        line: payrollForScope(s, attendance, adjustments, leave, scope, undefined, undefined, {
          otRule,
          history,
          otRequests,
        }),
      }));
  }, [staff, attendance, adjustments, leave, scope, otRule, history, otRequests, query]);

  const totals = useMemo(() => {
    const t = { gross: 0, net: 0, overtime: 0, cut: 0 };
    for (const r of rows) {
      t.gross += r.line.gross;
      t.net += r.line.net;
      t.overtime += r.line.overtimePay;
      t.cut += r.line.absentDeduction + r.line.lateDeduction + r.line.extraDeduction + r.line.advance;
    }
    return t;
  }, [rows]);

  const pendingOt = otRequests.filter((r) => r.status === 'pending');
  const periods = useMemo(() => {
    const seen = new Set<string>([currentPeriod()]);
    for (const a of attendance) seen.add(periodOf(a.date));
    return [...seen].sort().reverse();
  }, [attendance]);

  const exportCsv = () => {
    const head = [
      'Employee', 'Role', 'Pay type', 'Regular hours', 'Overtime hours', 'Base pay', 'Overtime pay',
      'Bonus', 'Advance', 'Other deductions', 'Late minutes', 'Late deduction', 'Absent days',
      'Unpaid absent days', 'Absence deduction', 'Gross', 'Net',
    ];
    const body = rows.map(({ member, line }) => [
      fullName(member), ROLE_META[member.role]?.label ?? member.role, PAY_TYPE_LABEL[member.employmentType],
      line.regularHours, line.overtimeHours, line.regularPay, line.overtimePay, line.bonus, line.advance,
      line.extraDeduction, line.lateMinutes, line.lateDeduction, line.absentDays, line.unpaidAbsentDays,
      line.absentDeduction, line.gross, line.net,
    ]);
    download(
      `payroll-${scope.key.replace(/[:]/g, '-')}.csv`,
      [head, ...body].map((r) => r.map(csvCell).join(',')).join('\n'),
    );
  };

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 grid-cols-2 gap-2 lg:grid-cols-4">
        <StatCard label="Gross pay" value={rupees(totals.gross)} delta="" positive hint={`${rows.length} employees`} />
        <StatCard label="Deductions" value={rupees(totals.cut)} delta="" positive={false} hint="Lateness, absence, advances" />
        <StatCard label="Overtime" value={rupees(totals.overtime)} delta="" positive hint={`${otRule.multiplier}× past ${otRule.dailyThresholdHours}h`} />
        <StatCard label="Net payable" value={rupees(totals.net)} delta="" positive hint={scope.label} />
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="flex overflow-hidden rounded-lg border border-gray-200">
          {(['month', 'range'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              aria-pressed={mode === m}
              className={cn(
                'px-3 py-1.5 text-[12px] font-semibold transition-colors',
                mode === m ? 'bg-indigo-700 text-white' : 'bg-white text-gray-700 hover:bg-gray-50',
              )}
            >
              {m === 'month' ? 'Calendar month' : 'Custom range'}
            </button>
          ))}
        </div>
        {mode === 'month' ? (
          <div className="w-44">
            <FloatingSelect
              value={period}
              onChange={setPeriod}
              placeholder="Month"
              hideCheck
              hideSelectedHighlight
              options={periods.map((p) => ({ value: p, label: periodLabel(p) }))}
            />
          </div>
        ) : (
          <>
            <input
              type="date"
              value={range.from}
              onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))}
              className={cn(inputClass, 'w-40')}
            />
            <input
              type="date"
              value={range.to}
              onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))}
              className={cn(inputClass, 'w-40')}
            />
          </>
        )}
        <SearchInput
          value={query}
          onChange={setQuery}
          placeholder="Search employee…"
          className="min-w-[200px] flex-1"
        />
        <Button variant="outline" size="sm" onClick={exportCsv}>
          Export CSV
        </Button>
      </div>

      {pendingOt.length > 0 && (
        <OtQueue requests={pendingOt} staff={staff} />
      )}

      <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-gray-200 bg-white shadow-sm">
        <table className="w-full text-[12px]">
          <thead>
            <tr className="bg-gradient-to-b from-neutral-900 to-black text-left font-normal text-white">
              <th className="w-[200px] px-3 py-3">Employee</th>
              <th className="px-3 py-3 text-right">Base</th>
              <th className="px-3 py-3 text-right">Overtime</th>
              <th className="px-3 py-3 text-right">Adjustments</th>
              <th className="px-3 py-3 text-right">Late cut</th>
              <th className="px-3 py-3 text-right">Absence cut</th>
              <th className="px-3 py-3 text-right">Net pay</th>
              <th className="w-[150px] px-3 py-3 text-center">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map(({ member, line }) => (
              <LineRow
                key={member.id}
                member={member}
                line={line}
                expanded={open.has(member.id)}
                onToggle={() => toggle(member.id)}
                onRevise={() => setRevising(member)}
                onPayslip={() => setSlip({ member, line })}
              />
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={8} className="px-3 py-10 text-center text-gray-500">
                  Nobody matches this search. Clear it to price the full roster.
                </td>
              </tr>
            )}
          </tbody>
          {rows.length > 0 && (
            <tfoot>
              <tr className="sticky bottom-0 bg-gray-50 font-semibold">
                <td className="px-3 py-2.5">{scope.label}</td>
                <td colSpan={5} className="px-3 py-2.5 text-right text-gray-500">
                  {rows.length} employee{rows.length === 1 ? '' : 's'} · gross {rupees(totals.gross)}
                </td>
                <td className="px-3 py-2.5 text-right tabular-nums">{rupees(totals.net)}</td>
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {revising && <RevisionDialog member={revising} onClose={() => setRevising(null)} />}
      {slip && <Payslip member={slip.member} line={slip.line} scope={scope} onClose={() => setSlip(null)} />}
    </div>
  );
}

function LineRow({
  member,
  line,
  expanded,
  onToggle,
  onRevise,
  onPayslip,
}: {
  member: StaffMember;
  line: PayrollLine;
  expanded: boolean;
  onToggle: () => void;
  onRevise: () => void;
  onPayslip: () => void;
}) {
  return (
    <>
      <tr className="group hover:bg-gray-50">
        <td className="px-3 py-3">
          <button type="button" onClick={onToggle} className="flex flex-col text-left" aria-expanded={expanded}>
            <span className="font-semibold text-gray-900">{fullName(member)}</span>
            <span className="text-[10px] uppercase tracking-wide text-gray-500">
              {ROLE_META[member.role]?.label ?? member.role} · {PAY_TYPE_LABEL[member.employmentType]}
              {line.rateSplit && <span className="ml-1 rounded bg-indigo-50 px-1 py-px text-[10px] font-semibold text-indigo-800">pay changed</span>}
            </span>
          </button>
        </td>
        <td className="px-3 py-3 text-right tabular-nums">{rupees(line.regularPay)}</td>
        <td className="px-3 py-3 text-right tabular-nums">
          {rupees(line.overtimePay)}
          {line.otUnpaidMinutes > 0 && (
            <span className="block text-[10px] text-amber-700">
              {Math.round(line.otUnpaidMinutes / 60)}h unpaid
            </span>
          )}
        </td>
        <td className="px-3 py-3 text-right tabular-nums">
          {line.adjustmentsNet === 0 ? (
            <span className="text-gray-300">—</span>
          ) : (
            <span className={line.adjustmentsNet > 0 ? 'text-emerald-700' : 'text-rose-700'}>
              {rupees(line.adjustmentsNet)}
            </span>
          )}
        </td>
        <td className="px-3 py-3 text-right tabular-nums">
          {line.lateDeduction > 0 ? (
            <span className="text-amber-700">{rupees(-line.lateDeduction)}</span>
          ) : (
            <span className="text-gray-300">—</span>
          )}
        </td>
        <td className="px-3 py-3 text-right tabular-nums">
          {line.absentDeduction > 0 ? (
            <span className="text-rose-700">
              {rupees(-line.absentDeduction)}
              <span className="block text-[10px] text-gray-500">{line.unpaidAbsentDays} day(s)</span>
            </span>
          ) : (
            <span className="text-gray-300">—</span>
          )}
        </td>
        <td className="px-3 py-3 text-right font-semibold tabular-nums">{rupees(line.net)}</td>
        <td className="px-3 py-3">
          <div className="flex items-center justify-center gap-0.5 opacity-60 group-hover:opacity-100">
            <Button variant="ghost" size="xs" onClick={onRevise}>
              Pay
            </Button>
            <Button variant="ghost" size="xs" onClick={onPayslip}>
              Payslip
            </Button>
          </div>
        </td>
      </tr>
      {expanded && (
        <tr>
          <td colSpan={8} className="bg-gray-50/70 px-3 py-3">
            <div className="grid gap-4 sm:grid-cols-2">
              <Breakdown title="Earnings" components={line.earnings} tone="text-emerald-700" />
              <Breakdown title="Deductions" components={line.deductions} tone="text-rose-700" />
            </div>
            {line.warnings.length > 0 && (
              <ul className="mt-3 flex flex-col gap-1">
                {line.warnings.map((w) => (
                  <li key={w} className="rounded-md bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                    {w}
                  </li>
                ))}
              </ul>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function Breakdown({ title, components, tone }: { title: string; components: PayComponent[]; tone: string }) {
  return (
    <div>
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-gray-500">{title}</p>
      {components.length === 0 ? (
        <p className="text-[12px] text-gray-400">Nothing on this side.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {components.map((c) => (
            <li key={c.key} className="flex items-baseline justify-between gap-3 border-b border-gray-200/70 pb-1">
              <span className="flex flex-col">
                <span className="text-[12px] text-gray-900">{c.label}</span>
                {c.why && <span className="text-[10px] text-gray-500">{c.why}</span>}
              </span>
              <span className={cn('shrink-0 text-[12px] font-semibold tabular-nums', tone)}>{rupees(c.amount)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OtQueue({ requests, staff }: { requests: OvertimeRequest[]; staff: StaffMember[] }) {
  const me = staff.find((s) => canApprove(s.role) && s.status !== 'inactive');
  const decide = (id: string, status: 'approved' | 'rejected') =>
    setOvertimeRequests((prev) => prev.map((r) => (r.id === id ? { ...r, status } : r)));

  return (
    <div className="shrink-0 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
        Overtime awaiting approval · {requests.length}
      </p>
      <ul className="mt-2 flex flex-col gap-1.5">
        {requests.map((r) => {
          const person = staff.find((s) => s.id === r.staffId);
          return (
            <li key={r.id} className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="font-semibold text-gray-900">{person ? fullName(person) : 'Unknown employee'}</span>
              <span className="text-gray-500">
                {r.date} · {Math.floor(r.minutes / 60)}h {r.minutes % 60 ? `${r.minutes % 60}m` : ''}
              </span>
              <span className="flex-1 truncate text-gray-500">{r.reason}</span>
              <Button variant="outline" size="sm" disabled={!me} onClick={() => decide(r.id, 'rejected')}>
                Reject
              </Button>
              <Button size="sm" disabled={!me} onClick={() => decide(r.id, 'approved')}>
                Approve
              </Button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function RevisionDialog({ member, onClose }: { member: StaffMember; onClose: () => void }) {
  const [rates, setRates] = useState<PayRates>({
    employmentType: member.employmentType,
    monthlySalary: member.monthlySalary,
    hourlyRate: member.hourlyRate,
    dailyRate: member.dailyRate ?? 0,
  });
  const [effectiveFrom, setEffectiveFrom] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const save = () => {
    const made = applySalaryRevision(member.id, rates, effectiveFrom, reason || 'Adjustment');
    if (!made) {
      setError('That employee could not be found, so nothing was changed.');
      return;
    }
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Pay change · ${fullName(member)}`}
      subtitle={`Takes effect ${effectiveFrom}. Every day from that date prices at the new rate; days before it keep the old one.`}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" onClick={save}>
            Apply change
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Field label="Effective from">
          <input type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} className={inputClass} />
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Monthly (Rs)">
            <input
              type="number"
              value={rates.monthlySalary}
              onChange={(e) => setRates({ ...rates, monthlySalary: Number(e.target.value) || 0 })}
              className={inputClass}
            />
          </Field>
          <Field label="Hourly (Rs)">
            <input
              type="number"
              value={rates.hourlyRate}
              onChange={(e) => setRates({ ...rates, hourlyRate: Number(e.target.value) || 0 })}
              className={inputClass}
            />
          </Field>
          <Field label="Daily (Rs)">
            <input
              type="number"
              value={rates.dailyRate}
              onChange={(e) => setRates({ ...rates, dailyRate: Number(e.target.value) || 0 })}
              className={inputClass}
            />
          </Field>
        </div>
        <Field label="Reason" hint="Stored on the revision so a later audit can read why the pay moved.">
          <input value={reason} onChange={(e) => setReason(e.target.value)} className={inputClass} placeholder="Annual increase, promotion…" />
        </Field>
        {error && <p className="text-[11px] text-rose-700">{error}</p>}
      </div>
    </Modal>
  );
}

function Payslip({
  member,
  line,
  scope,
  onClose,
}: {
  member: StaffMember;
  line: PayrollLine;
  scope: PayrollScope;
  onClose: () => void;
}) {
  return (
    <Modal
      open
      onClose={onClose}
      wide
      title={`Payslip · ${fullName(member)}`}
      subtitle={`${scope.label} · ${PAY_TYPE_LABEL[member.employmentType]}`}
      footer={
        <>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button size="sm" onClick={() => window.print()}>
            Print
          </Button>
        </>
      }
    >
      <div id="payslip" className="flex flex-col gap-3 text-[12px] text-gray-900">
        <div className="flex items-baseline justify-between border-b border-gray-200 pb-2">
          <span className="font-semibold">{fullName(member)}</span>
          <span className="text-gray-500">
            {ROLE_META[member.role]?.label ?? member.role} · {member.id}
          </span>
        </div>
        <Breakdown title="Earnings" components={line.earnings} tone="text-emerald-700" />
        <Breakdown title="Deductions" components={line.deductions} tone="text-rose-700" />
        <div className="flex items-baseline justify-between border-t-2 border-gray-900 pt-2">
          <span className="font-semibold">Net pay for {scope.label}</span>
          <span className="text-[16px] font-bold tabular-nums">{rupees(line.net)}</span>
        </div>
        <p className="text-[10px] text-gray-500">
          Prepared {new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })} by{' '}
          {actorName()}. Hours worked {line.regularHours.toFixed(1)} · overtime {line.overtimeHours.toFixed(1)}.
        </p>
      </div>
    </Modal>
  );
}
