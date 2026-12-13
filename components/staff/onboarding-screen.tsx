'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Staff ▸ Onboarding — Hospitality Induction Checklists, Overdue Alerts & Auto-Verified Readiness.

import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  ClipboardCheck,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Modal,
  Select,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  BUILTIN_TEMPLATES,
  completeTask,
  deriveView,
  reopenTask,
  startOnboarding,
  useOnboarding,
} from '@/lib/onboarding-store';
import { useCurrentUserId, useCustomRoles, useStaff } from '@/lib/staff-store';
import { fullName } from '@/components/staff/staff-data';
import { registerExportProvider } from '@/lib/csv-export';

/* -------------------------------- Constants ------------------------------- */

type StatusFilter = 'all' | 'in-progress' | 'overdue' | 'complete';

const STATUS_OPTIONS: { key: StatusFilter; label: string }[] = [
  { key: 'all', label: 'All Plans' },
  { key: 'in-progress', label: 'In Progress' },
  { key: 'overdue', label: 'Has Overdue Tasks' },
  { key: 'complete', label: 'Completed' },
];

const COL_WIDTHS = [220, 155, 95, 95, 165, 110, 120];
const TABLE_MIN_W = COL_WIDTHS.reduce((a, b) => a + b, 0);

function ColGroup({ widths }: { widths: number[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: `${w}px` }} />
      ))}
    </colgroup>
  );
}

/* ---------------------------------- Root ---------------------------------- */

export default function OnboardingScreen() {
  const { records } = useOnboarding();
  const staff = useStaff();
  const customRoles = useCustomRoles();
  const actorId = useCurrentUserId();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [statusOpen, setStatusOpen] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Start Onboarding Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [staffId, setStaffId] = useState('');
  const [templateId, setTemplateId] = useState(BUILTIN_TEMPLATES[0]?.id ?? '');
  const [formErr, setFormErr] = useState<string | null>(null);

  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);
  const nameOf = (id: string) => {
    const m = staffById.get(id);
    return m ? fullName(m) : id;
  };
  const startedIds = useMemo(() => new Set(records.map((r) => r.staffId)), [records]);
  const eligibleStaff = useMemo(
    () => staff.filter((s) => s.status === 'active' && !startedIds.has(s.id)),
    [staff, startedIds],
  );
  const tplLabel = (id: string) => BUILTIN_TEMPLATES.find((t) => t.id === id)?.label ?? id;

  const rows = useMemo(() => {
    return records.map((rec) => {
      const member = staffById.get(rec.staffId);
      const view = member ? deriveView(rec, member, customRoles) : null;
      const done = view?.done ?? 0;
      const total = view?.total ?? rec.tasks.length;
      const overdue = view?.overdueKeys.length ?? 0;
      const pct = total > 0 ? Math.round((done / total) * 100) : 0;
      return {
        rec,
        name: member ? fullName(member) : rec.staffId,
        role: member?.role ?? 'staff',
        view,
        done,
        total,
        overdue,
        pct,
        complete: total > 0 && done >= total,
      };
    });
  }, [records, staffById, customRoles]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (statusFilter === 'in-progress' && r.complete) return false;
      if (statusFilter === 'overdue' && r.overdue === 0) return false;
      if (statusFilter === 'complete' && !r.complete) return false;
      if (!q) return true;
      return [r.name, r.role, tplLabel(r.rec.templateId)].some((v) => v.toLowerCase().includes(q));
    });
  }, [rows, statusFilter, search]);

  const completedCount = rows.filter((r) => r.complete).length;
  const totalOverdue = rows.reduce((s, r) => s + r.overdue, 0);
  const pendingTasks = rows.reduce((s, r) => s + Math.max(0, r.total - r.done), 0);
  const avgPct = rows.length > 0 ? Math.round(rows.reduce((s, r) => s + r.pct, 0) / rows.length) : 0;

  useEffect(() => {
    return registerExportProvider('onboarding', () => ({
      filename: 'staff-onboarding',
      headers: ['Staff', 'Role', 'Template', 'Start Date', 'Completed', 'Total', 'Overdue', 'Progress %', 'Status'],
      rows: filtered.map((r) => [
        r.name,
        r.role,
        tplLabel(r.rec.templateId),
        r.rec.startISO,
        r.done,
        r.total,
        r.overdue,
        `${r.pct}%`,
        r.complete ? 'Completed' : r.overdue > 0 ? 'Overdue' : 'In Progress',
      ]),
    }));
  }, [filtered]);

  const openStartModal = (preselectId?: string) => {
    setStaffId(preselectId ?? eligibleStaff[0]?.id ?? '');
    setTemplateId(BUILTIN_TEMPLATES[0]?.id ?? '');
    setFormErr(null);
    setModalOpen(true);
  };

  const handleStart = () => {
    setFormErr(null);
    const tpl = BUILTIN_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) {
      setFormErr('Select an onboarding template.');
      return;
    }
    const out = startOnboarding({ staffId, templateId: tpl.id });
    if (!out.ok) {
      setFormErr(out.error);
      return;
    }
    push(`Started "${tpl.label}" induction for ${nameOf(staffId)}`, 'success');
    setExpandedId(staffId);
    setModalOpen(false);
  };

  const handleCompleteAllManual = (targetStaffId: string) => {
    const row = rows.find((r) => r.rec.staffId === targetStaffId);
    if (!row?.view) return;
    let count = 0;
    for (const t of row.view.tasks) {
      if (t.kind === 'manual' && !t.done) {
        const res = completeTask(targetStaffId, t.key, actorId);
        if (res.ok) count += 1;
      }
    }
    if (count > 0) push(`Marked ${count} manual induction tasks complete for ${row.name}`, 'success');
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active Inductions"
          value={String(rows.length - completedCount)}
          delta=""
          positive
          hint={`${completedCount} completed · ${rows.length} total`}
          icon={UserPlus}
        />
        <StatCard
          label="Overdue Tasks"
          value={String(totalOverdue)}
          delta=""
          positive={totalOverdue === 0}
          valueClassName={totalOverdue > 0 ? 'text-red-600' : 'text-gray-900'}
          hint="Past target induction day"
          icon={AlertTriangle}
        />
        <StatCard
          label="Open Tasks"
          value={String(pendingTasks)}
          delta=""
          positive={pendingTasks === 0}
          hint="Auto + manual steps remaining"
          icon={ClipboardCheck}
        />
        <StatCard
          label="Avg Readiness"
          value={rows.length > 0 ? `${avgPct}%` : '—'}
          delta=""
          positive={avgPct >= 75}
          hint={`${eligibleStaff.length} staff not yet onboarded`}
          icon={ShieldCheck}
        />
      </div>

      {/* Unboarded Staff Quick-Start Strip */}
      {eligibleStaff.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2 text-xs text-gray-700 shadow-sm">
          <UserPlus className="h-3.5 w-3.5 shrink-0 text-gray-500" />
          <span className="font-semibold text-gray-900">Ready for onboarding ({eligibleStaff.length}):</span>
          {eligibleStaff.slice(0, 6).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => openStartModal(m.id)}
              className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-gray-50 px-2.5 py-1 text-[11px] font-semibold text-gray-800 transition-colors hover:bg-gray-900 hover:text-white"
            >
              <Plus className="h-3 w-3" />
              {fullName(m)} ({m.role})
            </button>
          ))}
        </div>
      )}

      {/* Row 2: Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search staff member, role, or checklist template..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={statusOpen} onOpenChange={setStatusOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{STATUS_OPTIONS.find((s) => s.key === statusFilter)?.label}</span>
              <ChevronDown className={`h-3.5 w-3.5 text-gray-400 transition-transform ${statusOpen ? 'rotate-180' : ''}`} />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" sideOffset={6} className="z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl">
            {STATUS_OPTIONS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => {
                  setStatusFilter(s.key);
                  setStatusOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  statusFilter === s.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {s.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>

        <Button onClick={() => openStartModal()} disabled={eligibleStaff.length === 0} title={eligibleStaff.length === 0 ? 'No staff are currently eligible to start onboarding' : undefined} className="h-9 shrink-0">
          <Plus className="h-3.5 w-3.5" /> Start Onboarding
        </Button>
      </div>

      {/* Row 3: ERP Table with Rich Grouped Checklists */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <ColGroup widths={COL_WIDTHS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Staff Member</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Induction Template</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Tasks</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Overdue</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Readiness</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Checklist</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title={records.length === 0 ? 'No onboarding plans started' : 'No plans match your filter'} />
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const open = expandedId === r.rec.staffId;
                  const autoTasks = r.view?.tasks.filter((t) => t.kind === 'auto') ?? [];
                  const manualTasks = r.view?.tasks.filter((t) => t.kind === 'manual') ?? [];
                  const hasOpenManual = manualTasks.some((t) => !t.done);
                  return (
                    <Fragment key={r.rec.staffId}>
                      <tr className="transition-colors hover:bg-gray-50">
                        <td className="px-3 py-2.5 align-middle">
                          <button
                            type="button"
                            onClick={() => setExpandedId(open ? null : r.rec.staffId)}
                            className="flex w-full items-center gap-2 text-left"
                          >
                            {open ? (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-gray-400" />
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-gray-900">{r.name}</p>
                              <p className="truncate text-[10px] capitalize text-gray-400">
                                {r.role} · started {r.rec.startISO}
                              </p>
                            </div>
                          </button>
                        </td>
                        <td className="px-3 py-2.5 align-middle font-medium text-gray-800">
                          {tplLabel(r.rec.templateId)}
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle font-semibold tabular-nums text-gray-900">
                          {r.done} / {r.total}
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle font-semibold tabular-nums">
                          <span className={r.overdue > 0 ? 'text-red-600' : 'text-gray-400'}>
                            {r.overdue}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-100">
                              <div
                                className={`h-full rounded-full ${r.complete ? 'bg-emerald-600' : r.overdue > 0 ? 'bg-red-600' : 'bg-gray-900'}`}
                                style={{ width: `${r.pct}%` }}
                              />
                            </div>
                            <span className="w-8 text-right text-[11px] font-semibold tabular-nums text-gray-700">
                              {r.pct}%
                            </span>
                          </div>
                        </td>
                        <td className="px-3 py-2.5 align-middle">
                          <span
                            className={`inline-flex items-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${
                              r.complete
                                ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15'
                                : r.overdue > 0
                                  ? 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15'
                                  : 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20'
                            }`}
                          >
                            {r.complete ? 'Ready' : r.overdue > 0 ? 'Overdue' : 'In Progress'}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right align-middle">
                          <button
                            type="button"
                            onClick={() => setExpandedId(open ? null : r.rec.staffId)}
                            className="rounded-md border border-gray-200 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-50"
                          >
                            {open ? 'Hide' : 'Checklist'}
                          </button>
                        </td>
                      </tr>

                      {open && r.view && (
                        <tr className="bg-gray-50/80">
                          <td colSpan={COL_WIDTHS.length} className="space-y-3 px-6 py-4">
                            {/* System Auto-Verified Checks */}
                            <div>
                              <p className="mb-1.5 text-[10.5px] font-bold uppercase tracking-wider text-gray-500">
                                Auto-Verified Roster &amp; POS Checks
                              </p>
                              <div className="grid gap-2 sm:grid-cols-3">
                                {autoTasks.map((task) => (
                                  <div
                                    key={task.key}
                                    className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${
                                      task.done
                                        ? 'border-emerald-200 bg-emerald-50/50'
                                        : 'border-amber-200 bg-amber-50/50'
                                    }`}
                                  >
                                    {task.done ? (
                                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                                    ) : (
                                      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                                    )}
                                    <div className="min-w-0">
                                      <p className="truncate text-xs font-semibold text-gray-900">{task.label}</p>
                                      <p className="truncate text-[10px] text-gray-500">
                                        {task.done ? 'Verified on staff profile' : task.hint ?? 'Complete under Staff ▸ Team'}
                                      </p>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>

                            {/* Manual Induction Steps */}
                            <div>
                              <div className="mb-1.5 flex items-center justify-between">
                                <p className="text-[10.5px] font-bold uppercase tracking-wider text-gray-500">
                                  Manual HR &amp; Kitchen Induction Tasks
                                </p>
                                {hasOpenManual && (
                                  <button
                                    type="button"
                                    onClick={() => handleCompleteAllManual(r.rec.staffId)}
                                    className="inline-flex items-center gap-1 rounded-md bg-black px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-gray-800"
                                  >
                                    <CheckCheck className="h-3.5 w-3.5" /> Complete All Manual
                                  </button>
                                )}
                              </div>
                              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                                {manualTasks.map((task) => (
                                  <div
                                    key={task.key}
                                    className={`flex items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 ${
                                      task.overdue ? 'border-red-200' : 'border-gray-200'
                                    }`}
                                  >
                                    <div className="flex min-w-0 items-center gap-2">
                                      {task.done ? (
                                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                                      ) : (
                                        <Circle className="h-4 w-4 shrink-0 text-gray-300" />
                                      )}
                                      <div className="min-w-0">
                                        <p className={`truncate text-xs font-medium ${task.done ? 'text-gray-500 line-through' : 'text-gray-900'}`}>
                                          {task.label}
                                        </p>
                                        <p className={`truncate text-[10px] ${task.overdue ? 'font-semibold text-red-600' : 'text-gray-400'}`}>
                                          {task.done && task.completedBy
                                            ? `Done by ${nameOf(task.completedBy)}`
                                            : task.overdue
                                              ? `Overdue · due ${task.dueISO}`
                                              : `Due ${task.dueISO}`}
                                        </p>
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const out = task.done
                                          ? reopenTask(r.rec.staffId, task.key)
                                          : completeTask(r.rec.staffId, task.key, actorId);
                                        if (!out.ok) push(out.error, 'error');
                                      }}
                                      title={task.done ? 'Reopen task' : 'Mark complete'}
                                      className="inline-flex h-7 items-center gap-1 rounded-md border border-gray-200 bg-white px-2 text-[11px] font-medium text-gray-700 hover:bg-gray-100"
                                    >
                                      {task.done ? <RotateCcw className="h-3 w-3" /> : 'Done'}
                                    </button>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filtered.length > 0 && (
          <div className="shrink-0 border-t border-gray-200 bg-gray-50 px-4 py-2.5 text-xs font-semibold text-gray-700">
            Showing {filtered.length} of {rows.length} plans · {completedCount} ready · {totalOverdue} overdue tasks · Avg readiness {avgPct}%
          </div>
        )}
      </div>

      {/* Start Onboarding Modal */}
      {modalOpen && (
        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          title="Start Staff Onboarding"
          subtitle="Assign a hospitality induction checklist. Roster fields auto-verify."
          footer={
            <div className="flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleStart} disabled={!staffId}>
                Start Plan
              </Button>
            </div>
          }
        >
          <div className="space-y-4">
            {formErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {formErr}
              </div>
            )}
            <div>
              <FieldLabel>Staff Member</FieldLabel>
              <Select value={staffId} onChange={(e) => setStaffId(e.target.value)}>
                {eligibleStaff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {fullName(s)} ({s.role})
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Checklist Template</FieldLabel>
              <Select value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
                {BUILTIN_TEMPLATES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label} ({t.tasks.length} tasks)
                  </option>
                ))}
              </Select>
              {BUILTIN_TEMPLATES.find((t) => t.id === templateId)?.blurb && (
                <p className="mt-1.5 text-[11px] text-gray-500">
                  {BUILTIN_TEMPLATES.find((t) => t.id === templateId)?.blurb}
                </p>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
