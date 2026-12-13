'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Marketing ▸ Commissions — Percentage Rules for Cashiers, Channels & Deals.

import { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  ChevronDown,
  Pause,
  Percent,
  Play,
  Search,
  Trophy,
  UserX,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Select,
  Textarea,
  useToast,
} from '@/components/inventory/inventory-ui';
import { isReportableOrder, orderDayKey } from '@/lib/campaigns-store';
import {
  addRule,
  CHANNEL_ORDER_TYPES,
  commissionRows,
  editRule,
  paisaToRupees,
  ruleTargetLabel,
  setRuleActive,
  unattributedOrders,
  useCommissionRules,
  type CommissionBasis,
  type CommissionKind,
  type CommissionRule,
} from '@/lib/commissions-store';
import { RANGES, isDayInListWindow, type RangeId } from '@/lib/dashboard-filters';
import { useRegisterShifts } from '@/lib/shift-store';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { usePosDeals } from '@/lib/pos-deals';
import { useStaff } from '@/lib/staff-store';
import { fullName } from '@/components/staff/staff-data';

/* -------------------------------- Constants ------------------------------- */

const rs = (n: number) => formatMoney(n, true);

const KIND_LABEL: Record<CommissionKind, string> = {
  staff: 'Cashier',
  channel: 'Channel',
  deal: 'Deal',
};

const COL_WIDTHS = [240, 105, 110, 100, 100, 110, 140, 96];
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

export default function CommissionsScreen({ range = '7d' }: { range?: RangeId }) {
  const { rules } = useCommissionRules();
  const orders = usePosOrders();
  const shifts = useRegisterShifts();
  const staff = useStaff();
  const deals = usePosDeals();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | CommissionKind>('all');
  const [kindOpen, setKindOpen] = useState(false);

  // Add / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CommissionRule | null>(null);
  const [kind, setKind] = useState<CommissionKind>('staff');
  const [targetId, setTargetId] = useState('');
  const [rate, setRate] = useState('');
  const [basis, setBasis] = useState<CommissionBasis>('net');
  const [note, setNote] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  const openNew = () => {
    setEditing(null);
    setKind('staff');
    setTargetId(staff[0] ? String(staff[0].id) : '');
    setRate('');
    setBasis('net');
    setNote('');
    setFormErr(null);
    setModalOpen(true);
  };

  const openEdit = (r: CommissionRule) => {
    setEditing(r);
    setKind(r.kind);
    setTargetId(r.targetId);
    setRate(String(r.ratePercent));
    setBasis(r.basis);
    setNote(r.note ?? '');
    setFormErr(null);
    setModalOpen(true);
  };

  useEffect(() => {
    const onAdd = () => openNew();
    window.addEventListener('pos:mkt-add-commission', onAdd as EventListener);
    return () => window.removeEventListener('pos:mkt-add-commission', onAdd as EventListener);
  }, [staff]);

  const windowOrders = useMemo(
    () => orders.filter((o) => isReportableOrder(o) && isDayInListWindow(orderDayKey(o), range)),
    [orders, range],
  );

  const ctx = useMemo(() => ({ orders: windowOrders, shifts, deals }), [windowOrders, shifts, deals]);
  const rows = useMemo(() => commissionRows(rules, ctx), [rules, ctx]);

  const byRule = useMemo(() => {
    const m = new Map<string, { paisa: number; tickets: number }>();
    for (const r of rules) m.set(r.id, { paisa: 0, tickets: 0 });
    for (const row of rows) {
      const cur = m.get(row.ruleId);
      if (!cur) continue;
      cur.paisa += row.payoutPaisa;
      cur.tickets += 1;
    }
    return m;
  }, [rules, rows]);

  const totalPaisa = rows.reduce((s, r) => s + r.payoutPaisa, 0);
  const ranked = rules
    .filter((r) => r.active)
    .map((r) => ({ r, agg: byRule.get(r.id) ?? { paisa: 0, tickets: 0 } }))
    .sort((a, b) => b.agg.paisa - a.agg.paisa);
  const top = ranked.find((x) => x.agg.paisa > 0) ?? null;
  const unattributed = useMemo(() => unattributedOrders(windowOrders, shifts), [windowOrders, shifts]);
  const activeCount = rules.filter((r) => r.active).length;
  const rangeLabel = RANGES.find((r) => r.id === range)?.label ?? 'Selected period';

  const labelCtx = useMemo(() => ({ staff, deals }), [staff, deals]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rules.filter((r) => {
      if (kindFilter !== 'all' && r.kind !== kindFilter) return false;
      if (!q) return true;
      const lbl = ruleTargetLabel(r, labelCtx);
      return [lbl, KIND_LABEL[r.kind], r.note ?? ''].some((v) => v.toLowerCase().includes(q));
    });
  }, [rules, kindFilter, search, labelCtx]);

  const footerTotals = useMemo(() => {
    let tickets = 0;
    let paisa = 0;
    for (const r of filtered) {
      const agg = byRule.get(r.id);
      if (agg) {
        tickets += agg.tickets;
        paisa += agg.paisa;
      }
    }
    return { tickets, paisa };
  }, [filtered, byRule]);

  const handleSave = () => {
    setFormErr(null);
    const rateNum = Number.parseFloat(rate.replace(/,/g, ''));
    const out = editing
      ? editRule(editing.id, { ratePercent: rateNum, basis, note: note.trim() })
      : addRule({ kind, targetId, ratePercent: rateNum, basis, note: note.trim() });
    if (!out.ok) {
      setFormErr(out.error);
      return;
    }
    push(editing ? 'Updated commission rule' : 'Added commission rule');
    setModalOpen(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active Rules"
          value={String(activeCount)}
          delta=""
          positive
          hint={`${rules.length} total rules defined`}
          icon={Percent}
        />
        <StatCard
          label="Window Payout"
          value={rs(paisaToRupees(totalPaisa))}
          delta=""
          positive
          hint={`${rows.length} matched tickets · ${rangeLabel}`}
          icon={Banknote}
        />
        <StatCard
          label="Top Earner"
          value={top ? ruleTargetLabel(top.r, labelCtx) : '—'}
          delta=""
          positive
          hint={top ? `${rs(paisaToRupees(top.agg.paisa))} accrued` : 'No payouts matched yet'}
          icon={Trophy}
        />
        <StatCard
          label="Unattributed"
          value={String(unattributed.length)}
          delta=""
          positive={unattributed.length === 0}
          hint="Orders with no cashier shift stamped"
          icon={UserX}
        />
      </div>

      {/* Row 2: Streamlined Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search staff, channel, deal, or note..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={kindOpen} onOpenChange={setKindOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{kindFilter === 'all' ? 'All Targets' : KIND_LABEL[kindFilter]}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${kindOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {(
              [
                ['all', 'All Targets'],
                ['staff', 'Cashier'],
                ['channel', 'Channel'],
                ['deal', 'Deal'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setKindFilter(k);
                  setKindOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  kindFilter === k ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {lbl}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>
      </div>

      {/* Row 3: ERP Table with Pinned Bottom Total */}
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
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Target</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Type</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Rate</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Basis</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Tickets</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Accrued Payout</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title={rules.length === 0 ? 'No commission rules defined' : 'No rules match your filter'} />
                  </td>
                </tr>
              ) : (
                filtered.map((r) => {
                  const agg = byRule.get(r.id) ?? { paisa: 0, tickets: 0 };
                  return (
                    <tr key={r.id} className="transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2.5 align-middle">
                        <p className="truncate font-semibold text-gray-900">
                          {ruleTargetLabel(r, labelCtx)}
                        </p>
                        {r.note && <p className="truncate text-[10px] text-gray-400">{r.note}</p>}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span className="inline-flex items-center justify-center rounded-sm bg-gray-100 px-2.5 py-1 text-[11px] font-medium text-gray-700 ring-1 ring-inset ring-gray-500/15">
                          {KIND_LABEL[r.kind]}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {r.ratePercent}%
                      </td>
                      <td className="px-3 py-2.5 align-middle text-gray-600">{r.basis}</td>
                      <td className="px-3 py-2.5 align-middle">
                        <span
                          className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${
                            r.active
                              ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15'
                              : 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15'
                          }`}
                        >
                          {r.active ? 'Active' : 'Paused'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {agg.tickets}
                      </td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {rs(paisaToRupees(agg.paisa))}
                      </td>
                      <td className="px-3 py-2.5 text-right align-middle">
                        <div className="inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(r)}
                            title="Edit rule"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100"
                          >
                            <img src="/icons/edit.png" alt="Edit" className="h-[15px] w-[15px] object-contain" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRuleActive(r.id, !r.active);
                              push(r.active ? 'Paused rule' : 'Activated rule');
                            }}
                            title={r.active ? 'Pause rule' : 'Activate rule'}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-700 transition-colors hover:bg-gray-100"
                          >
                            {r.active ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filtered.length > 0 && (
          <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
            <table
              data-erp-table="true"
              className="w-full border-collapse text-[12px]"
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <ColGroup widths={COL_WIDTHS} />
              <tfoot className="font-semibold">
                <tr className="tabular-nums">
                  <td className="text-gray-900">Total ({filtered.length})</td>
                  <td />
                  <td />
                  <td />
                  <td />
                  <td className="text-gray-900">{footerTotals.tickets}</td>
                  <td className="text-gray-900">{rs(paisaToRupees(footerTotals.paisa))}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Rule Modal */}
      {modalOpen && (
        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          title={editing ? 'Edit Commission Rule' : 'Add Commission Rule'}
          subtitle="Computed live from reportable till orders — paid out via Staff ▸ Payroll"
          maxWidth="480px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave}>{editing ? 'Save Changes' : 'Create Rule'}</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {formErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {formErr}
              </div>
            )}
            {!editing && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <FieldLabel>Rule Type</FieldLabel>
                  <Select
                    value={kind}
                    onChange={(e) => {
                      const next = e.target.value as CommissionKind;
                      setKind(next);
                      setTargetId('');
                    }}
                  >
                    <option value="staff">Cashier</option>
                    <option value="channel">Channel</option>
                    <option value="deal">Deal</option>
                  </Select>
                </div>
                <div>
                  <FieldLabel>Target *</FieldLabel>
                  <Select value={targetId} onChange={(e) => setTargetId(e.target.value)}>
                    <option value="">Select target…</option>
                    {kind === 'staff' &&
                      staff.map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          {fullName(s)}
                        </option>
                      ))}
                    {kind === 'channel' &&
                      CHANNEL_ORDER_TYPES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    {kind === 'deal' &&
                      deals.map((d) => (
                        <option key={d.id} value={String(d.id)}>
                          {d.name}
                        </option>
                      ))}
                  </Select>
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Rate (%) *</FieldLabel>
                <Input
                  type="number"
                  min="0.1"
                  max="100"
                  step="0.1"
                  value={rate}
                  onChange={(e) => setRate(e.target.value)}
                  placeholder="2.5"
                />
              </div>
              <div>
                <FieldLabel>Basis</FieldLabel>
                <Select value={basis} onChange={(e) => setBasis(e.target.value as CommissionBasis)}>
                  <option value="net">Net Sales</option>
                  <option value="gross">Gross Sales</option>
                </Select>
              </div>
            </div>
            <div>
              <FieldLabel>Note</FieldLabel>
              <Textarea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Incentive description or terms..."
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
