'use client';

/**
 * Waitlist — the walk-in queue.
 *
 * This screen is deliberately NOT a booking book: advance tables are held in
 * Bookings (pos:reservations, the till's fourth cell). What lives here is the
 * list of parties standing in the restaurant right now. "Seat" records where
 * the host actually put them; the free-table suggestions are derived live from
 * the SAME three stores the floor already agrees on — pos:tables, the till's
 * held tickets (heldOrderByTable) and the booking holds that are covering the
 * table at this minute (holdIsLive) — so the queue can never claim a table the
 * Tables screen or the till would disagree with.
 *
 * Every number on this screen is arithmetic over stored queue rows (queuedAt /
 * seatedAt / leftAt). No historical average, no projected wait time, no
 * invented conversion rate — a venue that has not seated anyone today reads
 * "—", not a guess.
 */

import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  Clock,
  LogOut,
  Phone,
  Users,
  UserRoundX,
} from 'lucide-react';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyState,
  FIELD,
  Metric,
  Panel,
  Rail,
  Scroll,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  addToWaitlist,
  averageWaitToSeatMins,
  longestWaitMins,
  markGone,
  peopleWaiting,
  sameLocalDay,
  seatParty,
  useWaitlist,
  waitToSeatMins,
  waitingRows,
  type WaitlistParty,
} from '@/lib/waitlist-store';
import { heldOrderByTable, usePosHeldOrders, usePosTables } from '@/lib/pos-store';
import { holdIsLive, todayKey, useReservations } from '@/lib/reservation-store';
import { findCustomerByPhone, normalizePhone } from '@/lib/crm-store';
import { cn } from '@/lib/utils';

/** Display convention for the queue rail, matching the urgency colours the
 *  rest of the app uses — 15/30 minutes, not a data claim. */
function waitTone(mins: number): 'idle' | 'warn' | 'bad' {
  if (mins >= 30) return 'bad';
  if (mins >= 15) return 'warn';
  return 'idle';
}

function waitLabel(mins: number): string {
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

const minutesSince = (ts: number, now: number) => Math.max(0, Math.round((now - ts) / 60_000));

function QueueRow({
  party,
  now,
  freeTables,
  bookingsToday,
  knownGuest,
  seating,
  onOpenSeat,
  onCloseSeat,
  onConfirmSeat,
  onGone,
}: {
  party: WaitlistParty;
  now: number;
  freeTables: { name: string; seats: number }[];
  bookingsToday: string | null;
  knownGuest: boolean;
  seating: boolean;
  onOpenSeat: () => void;
  onCloseSeat: () => void;
  onConfirmSeat: (table: string) => void;
  onGone: () => void;
}) {
  const mins = minutesSince(party.queuedAt, now);
  const tone = waitTone(mins);
  const [table, setTable] = useState('');
  const biggest = freeTables.length ? freeTables[freeTables.length - 1].seats : 0;

  return (
    <div className={cn('border-b border-gray-100 last:border-b-0', tone !== 'idle' && 'bg-red-50/20 dark:bg-red-950/10')}>
      <div className="grid grid-cols-[3px_minmax(0,1fr)_auto] items-center gap-x-4 px-4 py-2.5 transition-colors hover:bg-gray-50 dark:border-border dark:hover:bg-muted/50 motion-reduce:transition-none">
        <Rail tone={tone} className="self-stretch" />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 text-[12.5px] font-semibold text-foreground">
            {party.name}
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground tabular-nums">
              <Users className="h-3 w-3" aria-hidden="true" />
              {party.partySize}
            </span>
            {party.phone && (
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground" title={party.phone}>
                <Phone className="h-3 w-3" aria-hidden="true" />
                {party.phone}
              </span>
            )}
            {knownGuest && <StatusChip tone="idle" label="Known guest" className="lowercase tracking-normal" />}
            {bookingsToday && <StatusChip tone="warn" label={`Held today ${bookingsToday}`} />}
          </p>
          {party.note && <p className="mt-0.5 truncate text-[11px] italic text-muted-foreground">{party.note}</p>}
        </div>
        <div className="flex items-center gap-3">
          <p
            className={cn(
              'text-[13px] font-bold tabular-nums leading-none',
              tone === 'bad' ? 'text-red-700 dark:text-red-300' : tone === 'warn' ? 'text-amber-700 dark:text-amber-300' : 'text-foreground',
            )}
            title={`Joined ${new Date(party.queuedAt).toLocaleTimeString()}`}
          >
            {waitLabel(mins)}
          </p>
          {!seating ? (
            <span className="flex items-center gap-1.5">
              <button type="button" onClick={onOpenSeat} disabled={freeTables.length === 0} className={BTN_GHOST} title={freeTables.length === 0 ? 'No table is free right now' : undefined}>
                Seat
              </button>
              <button type="button" onClick={onGone} className={cn(BTN_GHOST, 'text-red-700 dark:text-red-300')} title="They walked away or were called and never came">
                <UserRoundX className="h-3.5 w-3.5" aria-hidden="true" />
                Gone
              </button>
            </span>
          ) : (
            <span className="flex items-center gap-1.5">
              <label className="sr-only" htmlFor={`seat-${party.id}`}>Table for {party.name}</label>
              <select
                id={`seat-${party.id}`}
                value={table}
                onChange={(e) => setTable(e.target.value)}
                className={cn(FIELD, 'max-w-[210px]')}
                autoFocus
              >
                <option value="">Free table…</option>
                {freeTables.map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.name} · {t.seats} seats{t.seats < party.partySize ? ' (small)' : ''}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => table && onConfirmSeat(table)} disabled={!table} className={BTN_PRIMARY}>
                Confirm
              </button>
              <button type="button" onClick={onCloseSeat} className={BTN_GHOST}>
                Cancel
              </button>
            </span>
          )}
        </div>
      </div>
      {seating && freeTables.length > 0 && party.partySize > biggest && (
        <p className="px-4 pb-2.5 pl-11 text-[11px] text-amber-700 dark:text-amber-300">
          Every free table seats fewer than {party.partySize} — seat them only where the floor genuinely fits.
        </p>
      )}
      {seating && freeTables.length === 0 && (
        <p className="px-4 pb-2.5 pl-11 text-[11px] text-muted-foreground">Nothing is free right now — the row stays queued until the floor plan clears.</p>
      )}
    </div>
  );
}

export default function WaitlistScreen() {
  const { parties } = useWaitlist();
  const tables = usePosTables();
  const held = usePosHeldOrders();
  const reservations = useReservations();

  const [now, setNow] = useState(() => Date.now());
  const [seatingId, setSeatingId] = useState<string | null>(null);
  const [form, setForm] = useState({ name: '', phone: '', partySize: '', note: '' });
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  // Wait ages without a write, so a 28-minute queue doesn't advertise 12.
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const touch = () => setNow(Date.now());

  // The SAME occupancy rule the Tables screen uses — one held ticket per table.
  const orderByTable = useMemo(() => heldOrderByTable(held), [held]);
  const liveHolds = useMemo(() => reservations.filter((r) => holdIsLive(r, new Date(now))), [reservations, now]);

  const freeTables = useMemo(() => {
    const heldNames = new Set(liveHolds.map((r) => r.tableNumber).filter(Boolean));
    return tables
      .filter((t) => t.isActive && !orderByTable.has(t.name) && !heldNames.has(t.name))
      .map((t) => ({ name: t.name, seats: t.seats }))
      .sort((a, b) => a.seats - b.seats || a.name.localeCompare(b.name));
  }, [tables, orderByTable, liveHolds]);

  const waiting = waitingRows(parties);
  const covers = peopleWaiting(parties);
  const longest = longestWaitMins(parties, now);

  const day = new Date(now);
  const seatedToday = parties.filter((p) => p.status === 'seated' && p.seatedAt !== null && sameLocalDay(p.seatedAt, day));
  const goneToday = parties.filter((p) => p.status === 'gone' && p.leftAt !== null && sameLocalDay(p.leftAt, day));
  const avgWait = averageWaitToSeatMins(parties, day);

  const today = todayKey();
  const bookingsByPhone = useMemo(() => {
    const map = new Map<string, string>();
    for (const r of reservations) {
      if (!r.phone || r.date < today || r.status === 'Cancelled') continue;
      const key = normalizePhone(r.phone);
      if (key.length >= 3 && !map.has(key)) map.set(key, `${r.startTime}${r.tableNumber ? ` · ${r.tableNumber}` : ''}`);
    }
    return map;
  }, [reservations, today]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const res = addToWaitlist({
      name: form.name,
      phone: form.phone,
      partySize: form.partySize,
      note: form.note,
    });
    if (!res.ok) return setFeedback({ kind: 'bad', text: res.error });
    touch();
    setFeedback({ kind: 'ok', text: `${res.party.name} · ${res.party.partySize} guests — in the queue.` });
    setForm({ name: '', phone: '', partySize: '', note: '' });
  }

  function confirmSeat(party: WaitlistParty, table: string) {
    const res = seatParty(party.id, table);
    setSeatingId(null);
    touch();
    setFeedback(res.ok ? { kind: 'ok', text: `${party.name} seated at ${table}.` } : { kind: 'bad', text: res.error });
  }

  function gone(party: WaitlistParty) {
    const res = markGone(party.id);
    touch();
    setFeedback(res.ok ? { kind: 'ok', text: `${party.name} marked as walked out.` } : { kind: 'bad', text: res.error });
  }

  const closedColumns: TableColumn[] = [
    { label: 'Party', width: 220 },
    { label: 'Size', width: 70, align: 'right' },
    { label: 'Waited', width: 90, align: 'right' },
    { label: 'Outcome', width: 200 },
    { label: 'By', width: 150 },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Parties waiting" value={waiting.length} hint={`${covers} covers standing`} icon={ClipboardList} tone={waiting.length ? 'warn' : 'neutral'} />
        <Metric
          label="Longest wait"
          value={longest === null ? '—' : waitLabel(longest)}
          hint={longest === null ? 'Nobody in the queue' : 'front of the queue, from its own timestamp'}
          icon={Clock}
          tone={longest !== null && longest >= 30 ? 'bad' : longest !== null && longest >= 15 ? 'warn' : 'neutral'}
        />
        <Metric label="Seated today" value={seatedToday.length} hint="from a real seat confirmation" icon={CheckCircle2} tone="neutral" />
        <Metric
          label="Avg wait to seat"
          value={avgWait === null ? '—' : waitLabel(avgWait)}
          hint={avgWait === null ? 'No row has closed today yet' : `mean of the ${seatedToday.length + goneToday.length} rows closed today`}
          icon={Users}
          tone="neutral"
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Panel
            title="In the queue"
            subtitle="Walk-ins standing in the restaurant now. Advance tables are held in Bookings — this queue never blocks one."
            className="min-h-[260px] flex-1"
          >
            {waiting.length === 0 ? (
              <EmptyState
                icon={ClipboardList}
                title="Nobody is waiting"
                description="Add a party the moment they walk in — every wait figure on this screen comes from the row's own clock, so a queue that was never written cannot be measured afterwards."
              />
            ) : (
              <Scroll className="flex-1">
                {waiting.map((p) => (
                  <QueueRow
                    key={p.id}
                    party={p}
                    now={now}
                    freeTables={freeTables}
                    bookingsToday={p.phone && bookingsByPhone.get(normalizePhone(p.phone)) ? bookingsByPhone.get(normalizePhone(p.phone))! : null}
                    knownGuest={!!p.phone && !!findCustomerByPhone(p.phone)}
                    seating={seatingId === p.id}
                    onOpenSeat={() => setSeatingId(p.id)}
                    onCloseSeat={() => setSeatingId(null)}
                    onConfirmSeat={(table) => confirmSeat(p, table)}
                    onGone={() => gone(p)}
                  />
                ))}
              </Scroll>
            )}
          </Panel>

          <Panel title="Closed out today" subtitle="Where the queue went — seated parties and walk-outs, from their own rows." className="min-h-0 flex-1">
            {seatedToday.length + goneToday.length === 0 ? (
              <EmptyState
                icon={LogOut}
                title="No row has closed today"
                description="Seated and walked-out parties land here with the wait each one actually stood, once you close them out above."
              />
            ) : (
              <Table columns={closedColumns} caption="Waitlist rows closed out today" ariaLabel="Closed out today">
                {[...seatedToday, ...goneToday]
                  .sort((a, b) => (b.seatedAt ?? b.leftAt ?? 0) - (a.seatedAt ?? a.leftAt ?? 0))
                  .map((p) => (
                    <tr key={p.id} className={TABLE_ROW}>
                      <td className={cn(TABLE_CELL, 'truncate font-medium text-foreground')}>{p.name}</td>
                      <td className={cn(TABLE_CELL, 'text-right tabular-nums')}>{p.partySize}</td>
                      <td className={cn(TABLE_CELL, 'text-right tabular-nums text-muted-foreground')}>
                        {waitToSeatMins(p) === null ? '—' : waitLabel(waitToSeatMins(p)!)}
                      </td>
                      <td className={TABLE_CELL}>
                        {p.status === 'seated' ? (
                          <StatusChip tone="good" label={`Seated · ${p.seatedTable ?? '—'}`} />
                        ) : (
                          <StatusChip tone="idle" label="Walked out" />
                        )}
                      </td>
                      <td className={cn(TABLE_CELL, 'truncate text-muted-foreground')}>{p.seatedBy ?? p.addedBy}</td>
                    </tr>
                  ))}
              </Table>
            )}
          </Panel>
        </div>

        <Panel title="Add a walk-in" subtitle="Only parties who are physically here. Bookings belong in Bookings.">
          <form onSubmit={submit} className="flex flex-col gap-3 p-4">
            <div>
              <label htmlFor="wl-name" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                Party name
              </label>
              <input id="wl-name" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. The 4 in grey jackets" className={cn(FIELD, 'w-full')} autoComplete="off" />
            </div>
            <div>
              <label htmlFor="wl-phone" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                Phone <span className="font-normal normal-case text-muted-foreground">(optional — links their booking & CRM card)</span>
              </label>
              <input id="wl-phone" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} inputMode="tel" className={cn(FIELD, 'w-full')} autoComplete="off" />
            </div>
            <div>
              <label htmlFor="wl-size" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                Guests
              </label>
              <input id="wl-size" value={form.partySize} onChange={(e) => setForm((f) => ({ ...f, partySize: e.target.value }))} inputMode="numeric" placeholder="e.g. 4" className={cn(FIELD, 'w-full tabular-nums')} autoComplete="off" />
            </div>
            <div>
              <label htmlFor="wl-note" className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                Note <span className="font-normal normal-case text-muted-foreground">(optional)</span>
              </label>
              <input id="wl-note" value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} placeholder="Birthday, high chair…" className={cn(FIELD, 'w-full')} autoComplete="off" />
            </div>
            <button type="submit" className={cn(BTN_PRIMARY, 'w-full justify-center')}>
              <ClipboardList className="h-3.5 w-3.5" aria-hidden="true" /> Add to queue
            </button>
            <p role="status" aria-live="polite" className="min-h-[16px] text-[11px] leading-relaxed">
              {feedback && (
                <span className={feedback.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>{feedback.text}</span>
              )}
            </p>
            <p className="border-t border-border pt-3 text-[11px] leading-relaxed text-muted-foreground">
              {freeTables.length === 0
                ? 'No table is free right now — every active table is held by a till ticket or an open booking.'
                : `${freeTables.length} active ${freeTables.length === 1 ? 'table is' : 'tables are'} free right now, checked against the held tickets and today’s booking holds.`}
            </p>
          </form>
        </Panel>
      </div>
    </div>
  );
}
