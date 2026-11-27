'use client';

import { useMemo, useState } from 'react';
import {
  BadgePercent,
  Ban,
  CircleDollarSign,
  Clock3,
  FileText,
  Pause,
  Play,
  Plus,
  Send,
  ShieldAlert,
  Ticket,
} from 'lucide-react';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyState,
  FIELD,
  Meter,
  Metric,
  Panel,
  Scroll,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  Toolbar,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  capUsedPct,
  createCoupon,
  describeOffer,
  fromPaisa,
  isWithinValidity,
  redemptionTotals,
  retireCoupon,
  setCouponLive,
  issueTillRule,
  useCoupons,
  type Coupon,
  type CouponStatus,
  type CouponType,
} from '@/lib/coupon-store';
import { formatMoney, usePosDiscounts, usePosOrders } from '@/lib/pos-store';
import { currency } from '@/components/reports/report-ui';
import { todayISO } from '@/components/staff/staff-data';
import { actorName } from '@/lib/session-store';
import { cn } from '@/lib/utils';

const FILTERS = [
  { id: 'all', label: 'All', match: (_: CouponStatus, c: Coupon) => true },
  { id: 'live', label: 'Live', match: (_: CouponStatus, c: Coupon) => c.status === 'live' },
  { id: 'draft', label: 'Drafts', match: (_: CouponStatus, c: Coupon) => c.status === 'draft' },
  { id: 'retired', label: 'Retired', match: (_: CouponStatus, c: Coupon) => c.status === 'retired' },
] as const;

type FilterId = (typeof FILTERS)[number]['id'];
type Feedback = { kind: 'ok' | 'bad' | 'warn'; text: string } | null;

const fmtDate = (ts: number) =>
  new Date(ts).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' });
const fmtFull = (ts: number) => new Date(ts).toLocaleString();

/** The status the register shows: the till rule decides whether "live" means anything. */
function stateOf(c: Coupon): { tone: 'good' | 'warn' | 'bad' | 'idle'; label: string } {
  if (c.status === 'retired') return { tone: 'bad', label: 'Retired' };
  if (!c.discountId) return { tone: 'idle', label: 'Draft' };
  if (c.status === 'live') return isWithinValidity(c) ? { tone: 'good', label: 'Live' } : { tone: 'warn', label: 'Out of window' };
  return { tone: 'warn', label: 'Paused' };
}

function lifecycleTitle(c: Coupon): string {
  const parts = [`Issued ${fmtFull(c.createdAt)} by ${c.createdBy}`];
  if (c.discountId) parts.push(`till rule ${c.discountId}`);
  if (c.retiredAt) parts.push(`retired ${fmtFull(c.retiredAt)}`);
  return parts.join(' · ');
}

const EMPTY_FORM = {
  code: '',
  label: '',
  type: 'percentage' as CouponType,
  percent: '',
  fixedAmount: '',
  minOrderAmount: '',
  startDate: '',
  endDate: '',
  maxUses: '',
  note: '',
};

/**
 * Coupon codes — the CRM's promotional register.
 *
 * Every usage figure here is borrowed from real tickets: `redemptionTotals` counts
 * settled POS orders that carry the coupon's till-rule id, so a number on this
 * screen is a number that already exists on a receipt. The till's own per-rule
 * counter is never shown, because nothing in the app writes it. Register writes go
 * through the coupon store's validated mutators; each one records its own audit
 * entry in the staff activity log, so this screen makes no audit calls.
 */
export default function CouponsScreen() {
  const { coupons } = useCoupons();
  const orders = usePosOrders();
  const discounts = usePosDiscounts();

  const [filterId, setFilterId] = useState<FilterId>('all');
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [retiring, setRetiring] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const totals = useMemo(() => redemptionTotals(coupons, orders), [coupons, orders]);
  const ruleById = useMemo(() => new Map(discounts.map((d) => [d.id, d])), [discounts]);
  const zero = { count: 0, paisa: 0, lastAt: null } as const;
  const statsFor = (c: Coupon) => totals.perCoupon.get(c.id) ?? zero;

  const liveUsable = coupons.filter((c) => c.status === 'live' && isWithinValidity(c)).length;
  const unissued = coupons.filter((c) => c.status === 'draft' && !c.discountId);
  const couponRules = discounts.filter((d) => d.id.startsWith('DISC-coupon-'));

  const visible = useMemo(() => {
    const f = FILTERS.find((x) => x.id === filterId)!;
    return coupons.filter((c) => f.match(c.status, c));
  }, [coupons, filterId]);

  function act(run: () => { ok: boolean; error?: string }, done: string) {
    const out = run();
    setFeedback(out.ok ? { kind: 'ok', text: done } : { kind: 'bad', text: out.error ?? 'That action was refused.' });
    setRetiring(null);
  }

  function submitCoupon(e: React.FormEvent) {
    e.preventDefault();
    const out = createCoupon(
      {
        code: form.code,
        label: form.label,
        type: form.type,
        percent: form.type === 'percentage' ? form.percent : null,
        fixedAmount: form.type === 'fixed' ? form.fixedAmount : null,
        minOrderAmount: form.minOrderAmount,
        startDate: form.startDate,
        endDate: form.endDate,
        maxUses: form.maxUses,
        note: form.note,
      },
      actorName(),
    );
    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error });
    setFeedback({ kind: 'ok', text: `${out.coupon.code} saved as a draft. It redeems nothing until you issue it to the till.` });
    setForm((f) => ({ ...f, code: '', label: '', percent: '', fixedAmount: '', minOrderAmount: '', startDate: '', endDate: '', maxUses: '', note: '' }));
  }

  const columns: TableColumn[] = [
    { label: 'Code', width: 148 },
    { label: 'Offer', width: 112 },
    { label: 'Validity', width: 148 },
    { label: 'Till rule', width: 124 },
    { label: 'Cap · used', width: 104 },
    { label: 'Given away', width: 108, align: 'right' },
    { label: 'Last used', width: 96 },
    { label: 'Status', width: 124 },
    { label: 'Actions', width: 168 },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Live at the till"
          value={liveUsable}
          hint="Codes whose rule is on the till and whose window is open today — the cashier can offer these right now."
          icon={Ticket}
          tone={liveUsable ? 'good' : 'neutral'}
        />
        <Metric
          label="Tickets redeemed"
          value={totals.orders}
          hint={`Settled orders in the till's own history carrying a coupon rule id. Counted from tickets, never from a counter.`}
          icon={BadgePercent}
          tone={totals.orders ? 'good' : 'neutral'}
        />
        <Metric
          label="Money given away"
          value={currency(fromPaisa(totals.paisa))}
          hint={`Sum of the discount actually applied on those ${totals.orders === 1 ? 'ticket' : 'tickets'} — ${formatMoney(fromPaisa(totals.paisa))} exact.`}
          icon={CircleDollarSign}
          tone={totals.paisa ? 'warn' : 'neutral'}
        />
        <Metric
          label="Drafts, no till rule"
          value={unissued.length}
          hint="A coupon the till cannot apply yet reports zero redemptions, because nothing can redeem it."
          icon={Clock3}
          tone={unissued.length ? 'warn' : 'good'}
        />
      </div>

      <div className="flex shrink-0 items-start gap-2.5 rounded-xl border border-border bg-muted/40 px-4 py-2.5 text-[11.5px] leading-relaxed text-muted-foreground">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          <strong className="text-foreground">Redemptions are counted from tickets.</strong> Every count and money figure on this
          screen is read from settled POS orders that carry the coupon&apos;s till-rule id — the same rows the receipts print. The
          per-rule counter the till keeps is never updated by the register, so it appears nowhere here.{' '}
          <strong className="text-foreground">Issuing a code</strong> writes one rule into the till&apos;s discount list;{' '}
          <strong className="text-foreground">retiring it</strong> withdraws that rule, and the offer disappears from the
          cashier&apos;s picker the same moment.
        </p>
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Toolbar>
            <div role="group" aria-label="Status filter" className="flex rounded-lg border border-border p-0.5">
              {FILTERS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setFilterId(f.id)}
                  aria-pressed={filterId === f.id}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors motion-reduce:transition-none',
                    filterId === f.id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <p className="ml-auto text-[11px] text-muted-foreground">
              {coupons.length} code{coupons.length === 1 ? '' : 's'} in the register
            </p>
          </Toolbar>

          <Panel
            title="Coupon register"
            subtitle="One row per code, newest first. Usage figures come only from settled tickets that name the code's rule."
            className="min-h-0 flex-1"
          >
            {coupons.length === 0 ? (
              <EmptyState
                icon={Ticket}
                title="The register is empty — on purpose"
                description={
                  <>
                    Nothing here is seeded, so an empty register is an honest one: a code appears only when someone writes it, and its
                    redemption count moves only when a real ticket settles at the till with that code applied. Write your first code on
                    the right — it starts as a draft and stays inert until you issue it to the till.
                  </>
                }
              />
            ) : visible.length === 0 ? (
              <EmptyState
                icon={FileText}
                title="No codes match this filter"
                description="Widen the status filter to see the rest of the register."
              />
            ) : (
              <Table columns={columns} caption="Coupon code register" ariaLabel="Coupon register">
                {visible.map((c) => {
                  const s = stateOf(c);
                  const st = statsFor(c);
                  const rule = c.discountId ? ruleById.get(c.discountId) : undefined;
                  const pct = capUsedPct(c, st);
                  return (
                    <tr key={c.id} className={TABLE_ROW}>
                      <td className={TABLE_CELL}>
                        <p className="truncate font-semibold text-foreground" title={lifecycleTitle(c)}>{c.code}</p>
                        <p className="mt-0.5 truncate text-[10.5px] text-muted-foreground" title={c.label}>{c.label}</p>
                      </td>
                      <td className={TABLE_CELL}>
                        <p className="text-foreground">{describeOffer(c)}</p>
                        <p className="mt-0.5 text-[10.5px] text-muted-foreground">
                          {c.minOrderPaisa > 0 ? `on ${formatMoney(fromPaisa(c.minOrderPaisa))}+` : 'no minimum'}
                        </p>
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')}>
                        {c.startDate || c.endDate ? (
                          <>
                            <span>{c.startDate ?? 'open'}</span>
                            <span aria-hidden="true"> → </span>
                            <span>{c.endDate ?? 'open'}</span>
                            {!isWithinValidity(c) && c.status !== 'retired' && (
                              <p className="mt-0.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-amber-700 dark:text-amber-300">
                                window closed
                              </p>
                            )}
                          </>
                        ) : (
                          'always'
                        )}
                      </td>
                      <td className={TABLE_CELL}>
                        {!c.discountId ? (
                          <span className="text-[11px] text-muted-foreground">not issued</span>
                        ) : rule ? (
                          <span title={`Rule ${rule.id}`}>
                            <StatusChip tone={rule.active && !rule.archived ? 'good' : 'idle'} label={rule.active && !rule.archived ? 'at the till' : 'withdrawn'} />
                          </span>
                        ) : (
                          <span title={`Rule ${c.discountId} is not in the till's list`}>
                            <StatusChip tone="bad" label="rule missing" />
                          </span>
                        )}
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums')}>
                        {c.maxUses === null ? (
                          <span className="text-[11px] text-muted-foreground">uncapped</span>
                        ) : (
                          <>
                            <p className="text-foreground">
                              {st.count} / {c.maxUses}
                            </p>
                            <Meter className="mt-1.5" value={pct ?? 0} tone={pct !== null && pct >= 100 ? 'red' : 'indigo'} />
                          </>
                        )}
                      </td>
                      <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums text-foreground')}>
                        {c.discountId ? formatMoney(fromPaisa(st.paisa)) : <span className="font-normal text-muted-foreground">—</span>}
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')}>
                        {st.lastAt ? (
                          <span title={fmtFull(st.lastAt)}>{fmtDate(st.lastAt)}</span>
                        ) : c.discountId ? (
                          <span className="text-[11px]">no tickets yet</span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className={TABLE_CELL}>
                        <span title={lifecycleTitle(c)}>
                          <StatusChip tone={s.tone} label={s.label} icon={s.tone === 'bad' ? Ban : s.tone === 'good' ? Play : Clock3} />
                        </span>
                      </td>
                      <td className={TABLE_CELL}>
                        <div className="flex items-center gap-1.5">
                          {c.status === 'draft' && !c.discountId && (
                            <button
                              type="button"
                              onClick={() => act(() => issueTillRule(c.id, actorName()), `${c.code} is live — its till rule now appears in the cashier's picker.`)}
                              className={cn(BTN_PRIMARY, 'h-7 px-2 text-[11px]')}
                            >
                              <Send className="h-3.5 w-3.5" aria-hidden="true" /> Issue
                            </button>
                          )}
                          {c.status === 'draft' && c.discountId && (
                            <button
                              type="button"
                              onClick={() => act(() => setCouponLive(c.id, true, actorName()), `${c.code} is live again at the till.`)}
                              className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}
                            >
                              <Play className="h-3.5 w-3.5" aria-hidden="true" /> Go live
                            </button>
                          )}
                          {c.status === 'live' && (
                            <button
                              type="button"
                              onClick={() => act(() => setCouponLive(c.id, false, actorName()), `${c.code} paused — the till stops offering it, its history stays.`)}
                              className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}
                            >
                              <Pause className="h-3.5 w-3.5" aria-hidden="true" /> Pause
                            </button>
                          )}
                          {c.status !== 'retired' &&
                            (retiring === c.id ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    act(
                                      () => retireCoupon(c.id, actorName()),
                                      `${c.code} retired${c.discountId ? ' and withdrawn from the till — cashier tickets can no longer apply it' : ''}. Retiring is final.`,
                                    )
                                  }
                                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-red-600 px-2 text-[11px] font-semibold text-white hover:bg-red-700"
                                >
                                  <Ban className="h-3.5 w-3.5" aria-hidden="true" /> Confirm retire
                                </button>
                                <button type="button" onClick={() => setRetiring(null)} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}>
                                  Keep
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setRetiring(c.id)}
                                className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}
                                title={c.discountId ? 'Retiring also withdraws the linked till rule from the cashier picker.' : undefined}
                              >
                                <Ban className="h-3.5 w-3.5" aria-hidden="true" /> Retire
                              </button>
                            ))}
                          {c.status === 'retired' && <span className="text-[11px] text-muted-foreground">final</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Panel>
        </div>

        <Scroll className="flex min-h-0 flex-col gap-3 xl:overflow-y-auto">
          <Panel title="Write a coupon code" subtitle="Saved as a draft. The code itself cannot be renamed once issued.">
            <form onSubmit={submitCoupon} className="flex flex-col gap-3 p-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cp-code" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Code
                  </label>
                  <input
                    id="cp-code"
                    value={form.code}
                    onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
                    autoComplete="off"
                    placeholder="FRIDAY-25"
                    className={cn(FIELD, 'w-full uppercase')}
                  />
                </div>
                <div>
                  <label htmlFor="cp-label" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Name the offer
                  </label>
                  <input
                    id="cp-label"
                    value={form.label}
                    onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))}
                    autoComplete="off"
                    placeholder="Friday 25% off"
                    className={cn(FIELD, 'w-full')}
                  />
                </div>
              </div>
              <div>
                <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Type</span>
                <div role="group" aria-label="Coupon type" className="flex rounded-lg border border-border p-0.5">
                  {(['percentage', 'fixed'] as CouponType[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, type: t }))}
                      aria-pressed={form.type === t}
                      className={cn(
                        'flex-1 rounded-md px-2 py-1 text-[11px] font-semibold capitalize transition-colors motion-reduce:transition-none',
                        form.type === t ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
                      )}
                    >
                      {t === 'percentage' ? 'Percent off' : 'Money off'}
                    </button>
                  ))}
                </div>
              </div>
              {form.type === 'percentage' ? (
                <div>
                  <label htmlFor="cp-percent" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Percentage (1–100)
                  </label>
                  <input
                    id="cp-percent"
                    value={form.percent}
                    onChange={(e) => setForm((f) => ({ ...f, percent: e.target.value }))}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="25"
                    className={cn(FIELD, 'w-full tabular-nums')}
                  />
                </div>
              ) : (
                <div>
                  <label htmlFor="cp-fixed" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Money off
                  </label>
                  <input
                    id="cp-fixed"
                    value={form.fixedAmount}
                    onChange={(e) => setForm((f) => ({ ...f, fixedAmount: e.target.value }))}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="150"
                    className={cn(FIELD, 'w-full tabular-nums')}
                  />
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cp-min" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Min order <span className="font-normal normal-case">(optional)</span>
                  </label>
                  <input
                    id="cp-min"
                    value={form.minOrderAmount}
                    onChange={(e) => setForm((f) => ({ ...f, minOrderAmount: e.target.value }))}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="1000"
                    className={cn(FIELD, 'w-full tabular-nums')}
                  />
                </div>
                <div>
                  <label htmlFor="cp-cap" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Usage cap <span className="font-normal normal-case">(blank = unlimited)</span>
                  </label>
                  <input
                    id="cp-cap"
                    value={form.maxUses}
                    onChange={(e) => setForm((f) => ({ ...f, maxUses: e.target.value }))}
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder="100"
                    className={cn(FIELD, 'w-full tabular-nums')}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="cp-start" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    From <span className="font-normal normal-case">(optional)</span>
                  </label>
                  <input
                    id="cp-start"
                    type="date"
                    value={form.startDate}
                    onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))}
                    className={cn(FIELD, 'w-full tabular-nums')}
                  />
                </div>
                <div>
                  <label htmlFor="cp-end" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                    Until <span className="font-normal normal-case">(optional)</span>
                  </label>
                  <input
                    id="cp-end"
                    type="date"
                    value={form.endDate}
                    max={todayISO()}
                    onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))}
                    className={cn(FIELD, 'w-full tabular-nums')}
                  />
                </div>
              </div>
              <div>
                <label htmlFor="cp-note" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Internal note <span className="font-normal normal-case">(optional)</span>
                </label>
                <input
                  id="cp-note"
                  value={form.note}
                  onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                  autoComplete="off"
                  placeholder="Why this offer exists, who asked for it…"
                  className={cn(FIELD, 'w-full')}
                />
              </div>
              <button type="submit" className={cn(BTN_PRIMARY, 'w-full justify-center')}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Save draft
              </button>
              <p className="text-[10.5px] leading-relaxed text-muted-foreground">
                The store refuses duplicate codes, dead windows, and a money-off that meets or beats the minimum order — the reason
                comes back in the line at the bottom of the screen.
              </p>
            </form>
          </Panel>

          <Panel
            title="Awaiting issue to the till"
            subtitle="Drafts own no rule yet, so nothing can redeem them and their totals stay honestly at zero."
          >
            {unissued.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                No draft is waiting. Every issued code appears in the register with its rule status.
              </p>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                {unissued.map((c) => (
                  <div key={c.id} className="rounded-lg border border-border bg-background/60 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[12px] font-semibold text-foreground">{c.code}</p>
                        <p className="mt-0.5 truncate text-[11px] text-muted-foreground" title={c.label}>
                          {c.label} · {describeOffer(c)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => act(() => issueTillRule(c.id, actorName()), `${c.code} issued — the cashier can apply it at checkout now.`)}
                        className={cn(BTN_PRIMARY, 'h-7 shrink-0 px-2 text-[11px]')}
                      >
                        <Send className="h-3.5 w-3.5" aria-hidden="true" /> Issue
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel
            title="Coupon rules on the till"
            subtitle="Only rules this register issued. The till's built-in discount rules are not coupons and stay out of this list."
          >
            {couponRules.length === 0 ? (
              <p className="px-4 py-6 text-center text-[11px] leading-relaxed text-muted-foreground">
                No coupon has been issued yet, so the till carries no coupon rules. This list fills the moment you issue one above.
              </p>
            ) : (
              <div className="flex flex-col gap-2 p-2">
                {couponRules.map((d) => (
                  <div key={d.id} className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/60 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-[12px] font-semibold text-foreground">{d.name}</p>
                      <p className="truncate text-[10.5px] text-muted-foreground" title={d.id}>{d.id}</p>
                    </div>
                    <StatusChip tone={d.active && !d.archived ? 'good' : 'idle'} label={d.active && !d.archived ? 'active' : 'withdrawn'} />
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </Scroll>
      </div>

      <p role="status" aria-live="polite" className="min-h-[16px] shrink-0 text-[11px] leading-relaxed">
        {feedback && (
          <span
            className={
              feedback.kind === 'ok'
                ? 'text-emerald-700 dark:text-emerald-300'
                : feedback.kind === 'warn'
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-red-700 dark:text-red-300'
            }
          >
            {feedback.text}
          </span>
        )}
      </p>
    </div>
  );
}
