'use client';

/**
 * Marketing ▸ Commissions — percentage rules attached to things that already
 * exist: a staff member, one of the three till order types, or a live combo.
 *
 * The store (`rms:commissions`) persists RULES ONLY. No payout is ever recorded
 * as "paid" here — what is owed is computed live from real tickets, and paying
 * it stays a Staff ▸ Payroll adjustment decision (the one pay path the app has).
 * A second ledger that tracked payments would be a second truth the drawer
 * cannot reconcile with.
 *
 * Attribution is strict:
 *   · staff rules: order.shiftId → RegisterShift.cashierId. Orders whose drawer
 *     has no cashier are counted and SHOWN as unattributed — never guessed;
 *   · channel rules: the ticket's own orderType;
 *   · deal rules: a ticket carrying a deal line for that combo's current name.
 * Payouts are integer paisa (house money rule from expense-claims), and every
 * figure on screen is the sum of the order-level rows, so it foots by
 * construction.
 */

import { useMemo, useState } from 'react';
import {
  Banknote,
  Percent,
  Pizza,
  Settings2,
  Store,
  Trophy,
  UserRound,
  UserX,
  ZapOff,
} from 'lucide-react';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyState,
  FIELD,
  Metric,
  Panel,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  Toolbar,
  type TableColumn,
} from '@/components/shared/module-ui';
import { isReportableOrder, orderDayKey } from '@/lib/campaigns-store';
import {
  addRule,
  commissionRows,
  editRule,
  paisaToRupees,
  ruleTargetLabel,
  setRuleActive,
  unattributedOrders,
  useCommissionRules,
  CHANNEL_ORDER_TYPES,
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
import { cn } from '@/lib/utils';

const KIND_META: Record<CommissionKind, { label: string; icon: typeof Store }> = {
  staff: { label: 'Cashier', icon: UserRound },
  channel: { label: 'Channel', icon: Store },
  deal: { label: 'Deal', icon: Pizza },
};

type Feedback = { kind: 'ok' | 'bad'; text: string } | null;

const BLANK = { kind: 'staff' as CommissionKind, targetId: '', rate: '', basis: 'net' as CommissionBasis, note: '' };

const COLUMNS: TableColumn[] = [
  { label: 'Rule', width: 250 },
  { label: 'Pays', width: 140 },
  { label: 'On', width: 100, srLabel: 'Basis the percentage is taken off' },
  { label: 'State', width: 110 },
  { label: 'Tickets matched', width: 130, align: 'right' },
  { label: 'Payout this window', width: 160, align: 'right' },
  { label: '', width: 190, srLabel: 'Actions' },
];

export default function CommissionsScreen() {
  const { rules } = useCommissionRules();
  const orders = usePosOrders();
  const shifts = useRegisterShifts();
  const staff = useStaff();
  const deals = usePosDeals();
  const [rangeId, setRangeId] = useState<RangeId>(RANGES[0]?.id ?? '');

  const [form, setForm] = useState({ ...BLANK });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const windowOrders = useMemo(
    () => orders.filter((o) => isReportableOrder(o) && isDayInListWindow(orderDayKey(o), rangeId)),
    [orders, rangeId],
  );

  const ctx = useMemo(() => ({ orders: windowOrders, shifts, deals }), [windowOrders, shifts, deals]);
  const rows = useMemo(() => commissionRows(rules, ctx), [rules, ctx]);

  const byRule = useMemo(() => {
    const m = new Map<string, { paisa: number; tickets: number }>();
    for (const r of rules) m.set(r.id, { paisa: 0, tickets: 0 });
    for (const row of rows) {
      const cur = m.get(row.ruleId)!;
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
  const activeRules = rules.filter((r) => r.active);

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const rate = Number.parseFloat(form.rate.replace(/,/g, ''));
    if (editingId) {
      const out = editRule(editingId, { ratePercent: rate, basis: form.basis, note: form.note });
      if (!out.ok) return setFeedback({ kind: 'bad', text: out.error });
      setFeedback({ kind: 'ok', text: 'Rule updated — past windows will read the new rate; the app never froze an old one.' });
    } else {
      const out = addRule({ kind: form.kind, targetId: form.targetId, ratePercent: rate, basis: form.basis, note: form.note });
      if (!out.ok) return setFeedback({ kind: 'bad', text: out.error });
      setFeedback({ kind: 'ok', text: 'Rule active — it starts earning on the next matching ticket.' });
    }
    setEditingId(null);
    setForm({ ...BLANK });
  }

  function startEdit(r: CommissionRule) {
    setEditingId(r.id);
    setForm({ kind: r.kind, targetId: r.targetId, rate: String(r.ratePercent), basis: r.basis, note: r.note });
    setFeedback(null);
  }

  function toggle(r: CommissionRule) {
    const out = setRuleActive(r.id, !r.active);
    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error });
    setFeedback({ kind: 'ok', text: r.active ? 'Rule disabled — it earns nothing going forward; history keeps it.' : 'Rule re-activated.' });
  }

  const targetOptions = useMemo(() => {
    if (form.kind === 'staff') {
      return staff.map((s) => ({ value: s.id, label: `${fullName(s)} · ${s.role}` }));
    }
    if (form.kind === 'channel') {
      return CHANNEL_ORDER_TYPES.map((c) => ({ value: c, label: c }));
    }
    return deals.map((d) => ({ value: String(d.id), label: `${d.code} · ${d.name}` }));
  }, [form.kind, staff, deals]);

  const editingRule = editingId ? rules.find((r) => r.id === editingId) ?? null : null;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Active rules" value={activeRules.length} hint={`${rules.length - activeRules.length} disabled rule${rules.length - activeRules.length === 1 ? '' : 's'} kept for history`} icon={Settings2} tone={activeRules.length ? 'good' : 'neutral'} />
        <Metric label="Payout this window" value={formatMoney(paisaToRupees(totalPaisa))} hint="Sum of per-ticket rows — a computation, not a payment: settle it via Staff ▸ Payroll adjustments" icon={Banknote} />
        <Metric
          label="Top earner"
          value={top ? ruleTargetLabel(top.r, { staff, deals }) : '—'}
          hint={top ? `${formatMoney(paisaToRupees(top.agg.paisa))} across ${top.agg.tickets} ticket${top.agg.tickets === 1 ? '' : 's'}` : 'No active rule has matched a ticket in this window'}
          icon={Trophy}
        />
        <Metric
          label="Unattributed tickets"
          value={unattributed.length}
          hint={unattributed.length ? `${formatMoney(unattributed.reduce((s, o) => s + (o.total ?? 0), 0))} of sales no staff rule could reach — its drawer had no cashier id` : 'Every ticket in the window belongs to a named drawer'}
          icon={UserX}
          tone={unattributed.length ? 'warn' : 'good'}
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          {feedback && (
            <Toolbar>
              <p className={cn('text-[12px] font-medium', feedback.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300')}>{feedback.text}</p>
            </Toolbar>
          )}
          <Panel
            className="min-h-0 flex-1"
            title="Commission rules"
            subtitle="Payout is computed from real tickets in the window; disabling a rule stops it earning, it never erases what it earned."
            action={
              <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                <label htmlFor="comm-range">Window</label>
                <select id="comm-range" className={FIELD} value={rangeId} onChange={(e) => setRangeId(e.target.value)}>
                  {RANGES.map((r) => (
                    <option key={r.id} value={r.id}>{r.label}</option>
                  ))}
                </select>
              </span>
            }
          >
            {rules.length === 0 ? (
              <EmptyState
                icon={Percent}
                title="No commission rules yet"
                description="A rule attaches a percentage to one real thing: a cashier on the roster (via their drawer at the till), one of the three order types, or a live combo from Catalog ▸ Combos. Add the first one on the right — nothing earns until you do."
              />
            ) : (
              <Table columns={COLUMNS} caption="Commission rules with payouts computed from matching till tickets" ariaLabel="Commission rules" empty={false}>
                {rules.map((r) => {
                  const agg = byRule.get(r.id) ?? { paisa: 0, tickets: 0 };
                  const meta = KIND_META[r.kind];
                  return (
                    <tr key={r.id} className={cn(TABLE_ROW, !r.active && 'opacity-60')}>
                      <td className={TABLE_CELL}>
                        <p className="flex items-center gap-2 truncate font-semibold text-foreground" title={r.note || undefined}>
                          <meta.icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                          {ruleTargetLabel(r, { staff, deals })}
                        </p>
                        {r.note && <p className="mt-0.5 truncate text-[10.5px] text-muted-foreground">{r.note}</p>}
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums font-semibold text-foreground')}>{r.ratePercent}%</td>
                      <td className={cn(TABLE_CELL, 'text-[11px] text-muted-foreground')}>{r.basis === 'net' ? 'net sales' : 'grand total'}</td>
                      <td className={TABLE_CELL}>
                        <StatusChip tone={r.active ? 'good' : 'idle'} label={r.active ? 'Active' : 'Disabled'} icon={r.active ? undefined : ZapOff} />
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-foreground')}>{r.active ? agg.tickets : '—'}</td>
                      <td className={cn(TABLE_CELL, 'tabular-nums font-semibold text-foreground')}>
                        {formatMoney(paisaToRupees(agg.paisa))}
                        <p className="text-[10px] font-normal text-muted-foreground">
                          {`off ${formatMoney(
                            rows.filter((row) => row.ruleId === r.id).reduce((s, row) => s + row.basisAmount, 0),
                          )} basis`}
                        </p>
                      </td>
                      <td className={cn(TABLE_CELL, 'text-right')}>
                        <div className="flex justify-end gap-1.5">
                          <button type="button" className={BTN_GHOST} onClick={() => startEdit(r)}>Edit</button>
                          <button type="button" className={BTN_GHOST} onClick={() => toggle(r)}>
                            {r.active ? 'Disable' : 'Enable'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Panel>
        </div>

        <Panel
          title={editingRule ? `Edit rule — ${ruleTargetLabel(editingRule, { staff, deals })}` : 'Add a rule'}
          subtitle={editingRule ? 'The target is fixed — what past payouts pointed at must stay readable. Change rate, basis or note.' : 'One rule per target at a time — a second active rule on the same thing is refused, because double-pay is never intended.'}
          action={editingRule && <button type="button" className={BTN_GHOST} onClick={() => { setEditingId(null); setForm({ ...BLANK }); setFeedback(null); }}>Discard</button>}
          bodyClassName="p-4"
        >
          <form onSubmit={onSubmit} className="flex flex-col gap-3">
            <label className="block text-[11px] font-semibold text-muted-foreground">
              Commission on
              <select
                className={cn(FIELD, 'mt-1 w-full')}
                value={form.kind}
                disabled={!!editingRule}
                onChange={(e) => setForm((f) => ({ ...f, kind: e.target.value as CommissionKind, targetId: '' }))}
              >
                <option value="staff">A cashier (Staff ▸ My Team)</option>
                <option value="channel">An order channel (the till's three order types)</option>
                <option value="deal">A combo (Catalog ▸ Combos)</option>
              </select>
            </label>
            <label className="block text-[11px] font-semibold text-muted-foreground">
              Target
              <select
                className={cn(FIELD, 'mt-1 w-full')}
                value={form.targetId}
                disabled={!!editingRule}
                onChange={(e) => setForm((f) => ({ ...f, targetId: e.target.value }))}
              >
                <option value="">{form.kind === 'staff' && staff.length === 0 ? 'No team members yet' : 'Choose…'}</option>
                {targetOptions.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[11px] font-semibold text-muted-foreground">
                Rate %
                <input className={cn(FIELD, 'mt-1 w-full')} value={form.rate} onChange={(e) => setForm((f) => ({ ...f, rate: e.target.value }))} placeholder="e.g. 3" inputMode="decimal" />
              </label>
              <label className="block text-[11px] font-semibold text-muted-foreground">
                Basis
                <select className={cn(FIELD, 'mt-1 w-full')} value={form.basis} onChange={(e) => setForm((f) => ({ ...f, basis: e.target.value as CommissionBasis }))}>
                  <option value="net">Net sales (subtotal − discount)</option>
                  <option value="total">Grand total</option>
                </select>
              </label>
            </div>
            <label className="block text-[11px] font-semibold text-muted-foreground">
              Note (why this rate)
              <input className={cn(FIELD, 'mt-1 w-full')} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder="Delivery riders get 4% for the winter push" />
            </label>
            <button
              type="submit"
              className={BTN_PRIMARY}
              disabled={!form.rate || (!editingRule && !form.targetId)}
            >
              <Percent className="h-3.5 w-3.5" /> {editingRule ? 'Save the rule' : 'Activate rule'}
            </button>
            <p className="text-[10.5px] leading-relaxed text-muted-foreground">
              This screen computes what rules would pay against real tickets — it never records a payment.
              Paying is one bonus line in Staff ▸ Payroll adjustments, so there is exactly one path money leaves by.
            </p>
          </form>
        </Panel>
      </div>
    </div>
  );
}
