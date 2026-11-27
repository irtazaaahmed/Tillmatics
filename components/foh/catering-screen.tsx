'use client';

/**
 * Catering — large advance orders, managed off the till but tied to it only
 * where a ticket genuinely exists.
 *
 * The register (rms:catering) starts empty — orders AND packages. No invented
 * "Box Menu — Rs 950/head" ships with the app: the owner defines their own
 * packages with their own agreed prices, and until they do, an order can only
 * be quoted manually. The headline figures here are plain arithmetic over the
 * stored rows (sum of depositPaid, quotedTotal − depositPaid per row); the one
 * cross-store figure — "billed through the till" — counts only catering rows
 * whose link resolves to a real pos:orders ticket, verified at write time by
 * the store. A day with nothing booked reads zero and an honest empty state,
 * never a demo event.
 */

import { useMemo, useState } from 'react';
import {
  Banknote,
  CalendarClock,
  ChefHat,
  Link2,
  PartyPopper,
  Users,
} from 'lucide-react';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyState,
  FIELD,
  Metric,
  Panel,
  Scroll,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  CATERING_STATUSES,
  addCateringOrder,
  addPackage,
  balanceDue,
  cateringTotals,
  daysToEvent,
  linkCateringOrder,
  recordDeposit,
  setCateringStatus,
  setQuotedTotal,
  useCatering,
  type CateringOrder,
  type CateringStatus,
} from '@/lib/catering-store';
import { formatMoney, usePosOrders, type PosOrder } from '@/lib/pos-store';
import { cn } from '@/lib/utils';

const STATUS_META: Record<CateringStatus, { label: string; tone: 'good' | 'warn' | 'bad' | 'idle' }> = {
  quote: { label: 'Quoting', tone: 'idle' },
  confirmed: { label: 'Confirmed', tone: 'good' },
  delivered: { label: 'Delivered', tone: 'warn' },
  settled: { label: 'Settled', tone: 'good' },
  cancelled: { label: 'Cancelled', tone: 'bad' },
};

/** `2026-12-06` → `Sun 6 Dec`; an unparseable value shows as it was stored. */
function dayLabel(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

function countdown(order: CateringOrder): string {
  const days = daysToEvent(order);
  if (days === 0) return 'today';
  if (days > 0) return `in ${days}d`;
  return `${-days}d ago`;
}

const money = (n: number | null) => (n === null ? <span className="italic text-muted-foreground">unquoted</span> : formatMoney(n));

const Label = ({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) => (
  <label htmlFor={htmlFor} className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
    {children}
  </label>
);

export default function CateringScreen() {
  const { orders, packages } = useCatering();
  const posOrders = usePosOrders();

  const [form, setForm] = useState({
    customerName: '',
    phone: '',
    eventDate: '',
    eventTime: '',
    venue: '',
    headcount: '',
    packageId: '',
    quotedTotal: '',
    depositPaid: '',
    note: '',
  });
  const [pkgForm, setPkgForm] = useState({ label: '', perHead: '' });
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editor, setEditor] = useState({ deposit: '', quote: '', link: '' });

  const totals = useMemo(() => cateringTotals(orders), [orders]);
  // Reactive on purpose: the link figure must move when the till's order list moves.
  const linked = useMemo(() => linkedTicketsFor(orders, posOrders), [orders, posOrders]);

  const selected = orders.find((o) => o.id === selectedId) ?? null;
  const pkgLabel = (id: string | null) => packages.find((p) => p.id === id)?.label ?? '—';

  function submitOrder(e: React.FormEvent) {
    e.preventDefault();
    const res = addCateringOrder(form);
    if (!res.ok) return setFeedback({ kind: 'bad', text: res.error });
    setFeedback({ kind: 'ok', text: `${res.order.customerName} — ${res.order.eventDate}, ${res.order.headcount} guests, logged as a quote.` });
    setForm({ customerName: '', phone: '', eventDate: '', eventTime: '', venue: '', headcount: '', packageId: '', quotedTotal: '', depositPaid: '', note: '' });
  }

  function submitPackage(e: React.FormEvent) {
    e.preventDefault();
    const res = addPackage(pkgForm);
    if (!res.ok) return setFeedback({ kind: 'bad', text: res.error });
    setFeedback({ kind: 'ok', text: 'Package added — pick it on an order now.' });
    setPkgForm({ label: '', perHead: '' });
  }

  function move(id: string, status: CateringStatus) {
    const res = setCateringStatus(id, status);
    if (!res.ok) setFeedback({ kind: 'bad', text: res.error });
  }
  function saveDeposit(id: string) {
    const res = recordDeposit(id, editor.deposit);
    setFeedback(res.ok ? { kind: 'ok', text: 'Deposit recorded.' } : { kind: 'bad', text: res.error });
    if (res.ok) setEditor((e) => ({ ...e, deposit: '' }));
  }
  function saveQuote(id: string) {
    const res = setQuotedTotal(id, editor.quote);
    setFeedback(res.ok ? { kind: 'ok', text: 'Quote saved.' } : { kind: 'bad', text: res.error });
    if (res.ok) setEditor((e) => ({ ...e, quote: '' }));
  }
  function saveLink(id: string) {
    const res = linkCateringOrder(id, editor.link);
    setFeedback(res.ok ? { kind: 'ok', text: 'Linked to the till ticket.' } : { kind: 'bad', text: res.error });
    if (res.ok) setEditor((e) => ({ ...e, link: '' }));
  }

  const sorted = useMemo(() => {
    const rank = (o: CateringOrder) => (o.status === 'cancelled' ? 1 : 0);
    return orders.slice().sort((a, b) => rank(a) - rank(b) || a.eventDate.localeCompare(b.eventDate));
  }, [orders]);

  const columns: TableColumn[] = [
    { label: 'Event', width: 220 },
    { label: 'Date', width: 150 },
    { label: 'In', width: 76 },
    { label: 'Guests', width: 72, align: 'right' },
    { label: 'Package', width: 140 },
    { label: 'Quoted', width: 110, align: 'right' },
    { label: 'Deposits', width: 110, align: 'right' },
    { label: 'Balance', width: 110, align: 'right' },
    { label: 'Till', width: 70, align: 'center' },
    { label: 'Status', width: 140 },
  ];

  const hasQuotes = orders.some((o) => o.status !== 'cancelled' && o.quotedTotal !== null);

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Upcoming events" value={totals.upcomingEvents} hint="quote + confirmed, dated today or later" icon={CalendarClock} tone={totals.upcomingEvents ? 'good' : 'neutral'} />
        <Metric label="Expected covers" value={totals.upcomingCovers} hint={totals.upcomingEvents ? `summed from those ${totals.upcomingEvents} events' headcounts` : 'the stored headcount is the only source'} icon={Users} />
        <Metric
          label="Deposits collected"
          value={formatMoney(totals.depositsCollected)}
          hint={`money actually taken across ${totals.openOrders} ${totals.openOrders === 1 ? 'order' : 'orders'}`}
          icon={Banknote}
          tone={totals.depositsCollected > 0 ? 'good' : 'neutral'}
        />
        <Metric
          label="Balance to collect"
          value={hasQuotes ? formatMoney(totals.balanceOutstanding) : '—'}
          hint={
            !totals.openOrders
              ? 'no catering orders yet'
              : hasQuotes
                ? `${totals.unquotedOpen > 0 ? `${totals.unquotedOpen} still unquoted, not counted` : 'quoted − deposits, per row'}`
                : 'nothing quoted yet — enter agreed totals to see this'
          }
          icon={PartyPopper}
          tone="neutral"
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Panel
            title="Catering orders"
            subtitle="Every event ever logged. Money columns are stored facts; “Till” shows a link only when that ticket exists in pos:orders."
            className="min-h-[300px] flex-1"
          >
            {sorted.length === 0 ? (
              <EmptyState
                icon={ChefHat}
                title="No catering orders yet"
                description="Log an event when a real enquiry lands — customer, date, headcount. Define your packages first if you want per-head pricing; the app ships none on purpose."
              />
            ) : (
              <Table columns={columns} caption="Catering orders" ariaLabel="Catering orders">
                {sorted.map((o) => {
                  const balance = balanceDue(o);
                  const isLinked = linked.some((l) => l.order.id === o.id);
                  return (
                    <tr
                      key={o.id}
                      className={cn(TABLE_ROW, 'cursor-pointer', selectedId === o.id && 'bg-indigo-50/60 dark:bg-indigo-950/30')}
                      onClick={() => {
                        setSelectedId(o.id);
                        setEditor({ deposit: String(o.depositPaid), quote: o.quotedTotal === null ? '' : String(o.quotedTotal), link: o.orderNumber === null ? '' : String(o.orderNumber) });
                      }}
                    >
                      <td className={cn(TABLE_CELL, 'min-w-0')}>
                        <p className="truncate font-semibold text-foreground">{o.customerName}</p>
                        <p className="truncate text-[11px] text-muted-foreground">{o.venue || (o.phone ? o.phone : '—')}</p>
                      </td>
                      <td className={cn(TABLE_CELL, 'whitespace-nowrap tabular-nums')}>
                        {dayLabel(o.eventDate)}
                        {o.eventTime && <span className="text-muted-foreground"> · {o.eventTime}</span>}
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground', daysToEvent(o) < 0 && o.status !== 'cancelled' && 'text-red-700 dark:text-red-300')}>
                        {countdown(o)}
                      </td>
                      <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>{o.headcount}</td>
                      <td className={cn(TABLE_CELL, 'truncate text-muted-foreground')}>{pkgLabel(o.packageId)}</td>
                      <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>{money(o.quotedTotal)}</td>
                      <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>{formatMoney(o.depositPaid)}</td>
                      <td className={cn(TABLE_CELL, 'text-right font-semibold tabular-nums', (balance ?? 0) > 0 ? 'text-amber-700 dark:text-amber-300' : 'text-foreground')}>
                        {balance === null ? '—' : formatMoney(balance)}
                      </td>
                      <td className={cn(TABLE_CELL, 'text-center')}>
                        {o.orderNumber !== null ? (
                          <span className="text-[11px] font-semibold tabular-nums text-emerald-700 dark:text-emerald-300" title={isLinked ? 'Verified against pos:orders' : 'Ticket no longer exists in pos:orders'}>
                            #{o.orderNumber}{!isLinked && ' ⚠'}
                          </span>
                        ) : (
                          <span className="text-[11px] text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className={TABLE_CELL} onClick={(e) => e.stopPropagation()}>
                        <label className="sr-only" htmlFor={`st-${o.id}`}>Status for {o.customerName}</label>
                        <select id={`st-${o.id}`} value={o.status} onChange={(e) => move(o.id, e.target.value as CateringStatus)} className={cn(FIELD, 'w-full max-w-[120px]')}>
                          {CATERING_STATUSES.map((s) => (
                            <option key={s} value={s}>{STATUS_META[s].label}</option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </Table>
            )}
          </Panel>

          {selected && (
            <Panel
              title={`Edit — ${selected.customerName} · ${dayLabel(selected.eventDate)}`}
              subtitle="Money facts land here as the floor records them: deposits actually taken, the agreed quote, the till ticket once billed."
              action={
                <button type="button" onClick={() => setSelectedId(null)} className={BTN_GHOST}>
                  Close
                </button>
              }
              className="shrink-0"
            >
              <div className="grid gap-3 p-4 sm:grid-cols-3">
                <form
                  className="flex items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveQuote(selected.id);
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <Label htmlFor={`quote-${selected.id}`}>Quoted total</Label>
                    <input id={`quote-${selected.id}`} value={editor.quote} onChange={(e) => setEditor((x) => ({ ...x, quote: e.target.value }))} inputMode="decimal" placeholder={selected.quotedTotal === null ? 'blank = unquoted' : ''} className={cn(FIELD, 'w-full tabular-nums')} />
                  </div>
                  <button type="submit" className={BTN_PRIMARY}>Save</button>
                </form>
                <form
                  className="flex items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveDeposit(selected.id);
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <Label htmlFor={`dep-${selected.id}`}>Deposits taken (total)</Label>
                    <input id={`dep-${selected.id}`} value={editor.deposit} onChange={(e) => setEditor((x) => ({ ...x, deposit: e.target.value }))} inputMode="decimal" className={cn(FIELD, 'w-full tabular-nums')} />
                  </div>
                  <button type="submit" className={BTN_PRIMARY}>Record</button>
                </form>
                <form
                  className="flex items-end gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    saveLink(selected.id);
                  }}
                >
                  <div className="min-w-0 flex-1">
                    <Label htmlFor={`link-${selected.id}`}>Till order no.</Label>
                    <input id={`link-${selected.id}`} value={editor.link} onChange={(e) => setEditor((x) => ({ ...x, link: e.target.value }))} inputMode="numeric" placeholder="e.g. 142" className={cn(FIELD, 'w-full tabular-nums')} />
                  </div>
                  <button type="submit" className={cn(BTN_PRIMARY, 'gap-1')} disabled={!editor.link.trim()}>
                    <Link2 className="h-3.5 w-3.5" aria-hidden="true" /> Link
                  </button>
                </form>
              </div>
              <p className="px-4 pb-3 text-[11px] text-muted-foreground">
                Headcount {selected.headcount} · balance {selected.quotedTotal === null ? 'not quotable yet' : formatMoney(balanceDue(selected) ?? 0)} · taken by {selected.createdBy}
              </p>
            </Panel>
          )}
        </div>

        <div className="flex min-h-0 flex-col gap-3">
          <Panel title="Log an event" subtitle="A real enquiry, dated. Nothing here pre-fills — the store carries no demo events.">
            <form onSubmit={submitOrder} className="flex flex-col gap-3 p-4">
              <div className="grid grid-cols-2 gap-2">
                <div className="col-span-2">
                  <Label htmlFor="cat-name">Customer</Label>
                  <input id="cat-name" value={form.customerName} onChange={(e) => setForm((f) => ({ ...f, customerName: e.target.value }))} className={cn(FIELD, 'w-full')} autoComplete="off" />
                </div>
                <div>
                  <Label htmlFor="cat-phone">Phone</Label>
                  <input id="cat-phone" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} inputMode="tel" className={cn(FIELD, 'w-full')} autoComplete="off" />
                </div>
                <div>
                  <Label htmlFor="cat-heads">Guests</Label>
                  <input id="cat-heads" value={form.headcount} onChange={(e) => setForm((f) => ({ ...f, headcount: e.target.value }))} inputMode="numeric" placeholder="e.g. 60" className={cn(FIELD, 'w-full tabular-nums')} autoComplete="off" />
                </div>
                <div>
                  <Label htmlFor="cat-date">Event date</Label>
                  <input id="cat-date" type="date" value={form.eventDate} onChange={(e) => setForm((f) => ({ ...f, eventDate: e.target.value }))} className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
                <div>
                  <Label htmlFor="cat-time">Service time</Label>
                  <input id="cat-time" type="time" value={form.eventTime} onChange={(e) => setForm((f) => ({ ...f, eventTime: e.target.value }))} className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
                <div className="col-span-2">
                  <Label htmlFor="cat-venue">Venue / delivery address</Label>
                  <input id="cat-venue" value={form.venue} onChange={(e) => setForm((f) => ({ ...f, venue: e.target.value }))} className={cn(FIELD, 'w-full')} autoComplete="off" />
                </div>
                <div>
                  <Label htmlFor="cat-pkg">Package</Label>
                  <select id="cat-pkg" value={form.packageId} onChange={(e) => setForm((f) => ({ ...f, packageId: e.target.value }))} className={cn(FIELD, 'w-full')}>
                    <option value="">None (quote manually)</option>
                    {packages.map((p) => (
                      <option key={p.id} value={p.id}>{p.label} — {formatMoney(p.perHead)}/head</option>
                    ))}
                  </select>
                </div>
                <div>
                  <Label htmlFor="cat-note">Note</Label>
                  <input id="cat-note" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} className={cn(FIELD, 'w-full')} autoComplete="off" />
                </div>
                <div>
                  <Label htmlFor="cat-quote">Quoted total</Label>
                  <input id="cat-quote" value={form.quotedTotal} onChange={(e) => setForm((f) => ({ ...f, quotedTotal: e.target.value }))} inputMode="decimal" className={cn(FIELD, 'w-full tabular-nums')} autoComplete="off" />
                </div>
                <div>
                  <Label htmlFor="cat-deposit">Deposit taken</Label>
                  <input id="cat-deposit" value={form.depositPaid} onChange={(e) => setForm((f) => ({ ...f, depositPaid: e.target.value }))} inputMode="decimal" className={cn(FIELD, 'w-full tabular-nums')} autoComplete="off" />
                </div>
              </div>
              <button type="submit" className={cn(BTN_PRIMARY, 'w-full justify-center')}>
                <ChefHat className="h-3.5 w-3.5" aria-hidden="true" /> Log event
              </button>
            </form>
          </Panel>

          <Panel title="Packages" subtitle="You set the names and the agreed per-head prices — the app ships none.">
            {packages.length === 0 ? (
              <p className="px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
                No packages defined. Add the menus you actually sell and their real prices; orders can quote against a package or stay manual.
              </p>
            ) : (
              <Scroll className="max-h-[140px] px-4 py-2">
                {packages.map((p) => {
                  const used = orders.filter((o) => o.packageId === p.id && o.status !== 'cancelled').length;
                  return (
                    <p key={p.id} className="flex items-center justify-between gap-2 border-b border-gray-100 py-1.5 text-[12px] last:border-b-0 dark:border-border">
                      <span className="truncate font-medium text-foreground">{p.label}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{formatMoney(p.perHead)}/head · {used} {used === 1 ? 'order' : 'orders'}</span>
                    </p>
                  );
                })}
              </Scroll>
            )}
            <form onSubmit={submitPackage} className="flex items-end gap-2 border-t border-border p-4 pt-3">
              <div className="min-w-0 flex-1">
                <Label htmlFor="pkg-label">Name</Label>
                <input id="pkg-label" value={pkgForm.label} onChange={(e) => setPkgForm((x) => ({ ...x, label: e.target.value }))} className={cn(FIELD, 'w-full')} autoComplete="off" />
              </div>
              <div className="w-28">
                <Label htmlFor="pkg-price">Per head</Label>
                <input id="pkg-price" value={pkgForm.perHead} onChange={(e) => setPkgForm((x) => ({ ...x, perHead: e.target.value }))} inputMode="decimal" className={cn(FIELD, 'w-full tabular-nums')} autoComplete="off" />
              </div>
              <button type="submit" className={BTN_PRIMARY}>Add</button>
            </form>
          </Panel>

          <Panel title="Billed through the till" subtitle="Only events whose linked ticket exists in pos:orders — never a projection." className="min-h-0 flex-1">
            {linked.length === 0 ? (
              <p className="px-4 py-3 text-[11px] leading-relaxed text-muted-foreground">
                {orders.some((o) => o.orderNumber !== null)
                  ? 'Some events carry an order number, but no linked ticket is in the till records — the figure stays empty until one resolves.'
                  : 'No catering event has been billed on a till ticket yet. When the party is rung up at the cashier, link its order number on the event row.'}
              </p>
            ) : (
              <Scroll className="max-h-[180px] px-4 py-2">
                {linked.map(({ order, total }) => (
                  <p key={order.id} className="flex items-center justify-between gap-2 border-b border-gray-100 py-1.5 text-[12px] last:border-b-0 dark:border-border">
                    <span className="truncate text-foreground">{order.customerName} <span className="text-muted-foreground">· #{order.orderNumber}</span></span>
                    <span className="shrink-0 font-semibold tabular-nums text-foreground">{formatMoney(total)}</span>
                  </p>
                ))}
                <p className="mt-2 flex items-center justify-between gap-2 border-t border-border pt-2 text-[12px] font-bold tabular-nums text-foreground">
                  <span>{linked.length} linked {linked.length === 1 ? 'ticket' : 'tickets'}</span>
                  <span>{formatMoney(linked.reduce((n, l) => n + l.total, 0))}</span>
                </p>
              </Scroll>
            )}
          </Panel>
        </div>
      </div>

      <p role="status" aria-live="polite" className="shrink-0 min-h-[16px] text-[11px]">
        {feedback && <span className={feedback.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>{feedback.text}</span>}
      </p>
    </div>
  );
}

/**
 * The linked-ticket pair list, recomputed against the CURRENT pos:orders list.
 * The store's own `linkedTickets` reads the same records synchronously; this
 * wrapper exists so the panel repaints when the till changes underneath it.
 */
function linkedTicketsFor(orders: CateringOrder[], posOrders: PosOrder[]): { order: CateringOrder; total: number }[] {
  const live = new Map(posOrders.map((o) => [o.orderNumber, o.total]));
  return orders.flatMap((o) => {
    if (o.orderNumber === null) return [];
    const total = live.get(o.orderNumber);
    return total === undefined ? [] : [{ order: o, total }];
  });
}
