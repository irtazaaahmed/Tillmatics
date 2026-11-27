'use client';

/**
 * Marketing ▸ Campaigns.
 *
 * A campaign here is a PLAN bound to two things that already exist in this app:
 * a CRM segment (the audience, resolved live through crm-store's own membership
 * rules) and, optionally, one till deal (Catalog ▸ Combos). There is no send
 * button and no reach number, because this app cannot message anyone — claiming
 * "customers reached" would be fabricated. What IS shown as fact:
 *   · audience  = segmentMembers(segment, live customer list) — the same matcher
 *                 the CRM screen itself uses;
 *   · sales     = deal lines that actually came across the till inside the
 *                 campaign's own window (pos:orders, reportable tickets only).
 *
 * Lifecycle is derived from dates: a scheduled plan rolls to live on its own
 * day. Only a person ends or cancels one, and every refusal comes back with a
 * reason and writes nothing (lib/campaigns-store.ts).
 */

import { useMemo, useState } from 'react';
import {
  CalendarClock,
  Megaphone,
  Pencil,
  Radio,
  StopCircle,
  TrendingUp,
  Users,
  XOctagon,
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
import {
  campaignOutcome,
  campaignSegment,
  campaignStateOf,
  cancelCampaign,
  createCampaign,
  endCampaign,
  localDayKey,
  updateCampaign,
  useCampaigns,
  type Campaign,
  type CampaignState,
} from '@/lib/campaigns-store';
import { segmentMembers, useCustomers, useSegments } from '@/lib/crm-store';
import { usePosDeals } from '@/lib/pos-deals';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { cn } from '@/lib/utils';

const STATE_META: Record<CampaignState, { label: string; tone: 'good' | 'warn' | 'bad' | 'idle'; icon: typeof Radio }> = {
  live: { label: 'Live', tone: 'good', icon: Radio },
  scheduled: { label: 'Scheduled', tone: 'warn', icon: CalendarClock },
  ended: { label: 'Ended', tone: 'idle', icon: StopCircle },
  cancelled: { label: 'Cancelled', tone: 'bad', icon: XOctagon },
};

type Feedback = { kind: 'ok' | 'bad'; text: string } | null;

const BLANK_FORM = { name: '', brief: '', segmentId: '', dealId: '', startISO: '', endISO: '' };

const COLUMNS: TableColumn[] = [
  { label: 'Campaign', width: 250 },
  { label: 'State', width: 120 },
  { label: 'Audience', width: 110, align: 'right', srLabel: 'Live audience (customers in the segment today)' },
  { label: 'Tracked deal sales', width: 200, align: 'right', srLabel: 'Deal revenue on reportable till tickets inside the campaign window' },
  { label: '', width: 200, srLabel: 'Actions' },
];

export default function CampaignsScreen() {
  const { campaigns } = useCampaigns();
  const segments = useSegments();
  const customers = useCustomers();
  const deals = usePosDeals();
  const orders = usePosOrders();
  const today = localDayKey();

  const [form, setForm] = useState({ ...BLANK_FORM });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback>(null);

  const audienceOf = (c: Campaign): number | null => {
    const seg = campaignSegment(c, segments);
    return seg ? segmentMembers(seg, customers).length : null;
  };

  const rows = useMemo(
    () =>
      campaigns.map((c) => ({
        c,
        state: campaignStateOf(c, today),
        audience: audienceOf(c),
        deal: c.dealId === null ? null : deals.find((d) => d.id === c.dealId) ?? null,
        outcome: c.dealId === null ? null : campaignOutcome(c, deals.find((d) => d.id === c.dealId)?.name ?? '', orders, today),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [campaigns, segments, customers, deals, orders, today],
  );

  const live = rows.filter((r) => r.state === 'live');
  const scheduled = rows.filter((r) => r.state === 'scheduled');
  const closed = rows.filter((r) => r.state === 'ended' || r.state === 'cancelled');
  const trackedSales = rows.reduce((sum, r) => sum + (r.outcome?.revenue ?? 0), 0);
  const trackedTickets = rows.reduce((sum, r) => sum + (r.outcome?.orders ?? 0), 0);

  // Audience of live campaigns, deduplicated across segments — a VIP who is also
  // in "Weekend spenders" is one customer, not two reached people.
  const liveAudience = useMemo(() => {
    const ids = new Set<number>();
    for (const r of live) {
      const seg = campaignSegment(r.c, segments);
      if (!seg) continue;
      for (const cust of segmentMembers(seg, customers)) ids.add(cust.id);
    }
    return ids.size;
  }, [live, segments, customers]);

  function startEdit(c: Campaign) {
    setEditingId(c.id);
    setForm({
      name: c.name,
      brief: c.brief,
      segmentId: String(c.segmentId),
      dealId: c.dealId === null ? '' : String(c.dealId),
      startISO: c.startISO,
      endISO: c.endISO,
    });
    setFeedback(null);
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    const fields = {
      name: form.name,
      brief: form.brief,
      segmentId: Number(form.segmentId),
      dealId: form.dealId === '' ? null : Number(form.dealId),
      startISO: form.startISO,
      endISO: form.endISO,
    };
    const out = editingId ? updateCampaign(editingId, fields) : createCampaign(fields);
    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error });
    setFeedback({
      kind: 'ok',
      text: editingId ? 'Plan updated — it still has not started, so the change is allowed.' : 'Campaign planned. It goes live on its own start day.',
    });
    setEditingId(null);
    setForm({ ...BLANK_FORM });
  }

  function act(id: string, action: 'cancel' | 'end') {
    const out = action === 'cancel' ? cancelCampaign(id) : endCampaign(id);
    setFeedback(out.ok ? { kind: 'ok', text: action === 'cancel' ? 'Cancelled — it never ran, so nothing was counted.' : 'Ended through today. Its sales stay on the books.' } : { kind: 'bad', text: out.error });
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Live now"
          value={live.length}
          hint={live.length ? `${liveAudience} customer${liveAudience === 1 ? '' : 's'} sit in the live campaigns' segments` : 'Nothing is running — plans go live on their start day by themselves'}
          icon={Radio}
          tone={live.length ? 'good' : 'neutral'}
        />
        <Metric label="Scheduled" value={scheduled.length} hint={scheduled.length ? `Next up: ${scheduled.map((r) => r.c.name).slice(0, 2).join(', ')}${scheduled.length > 2 ? '…' : ''}` : 'No future plans on the board'} icon={CalendarClock} tone={scheduled.length ? 'warn' : 'neutral'} />
        <Metric
          label="Deal sales tracked"
          value={formatMoney(trackedSales)}
          hint={`${trackedTickets} till ticket${trackedTickets === 1 ? '' : 's'} carried a campaign deal inside its own window`}
          icon={TrendingUp}
        />
        <Metric label="Closed plans" value={closed.length} hint="Ended or cancelled — history stays as it happened" icon={StopCircle} tone="neutral" />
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
            title="Campaign register"
            subtitle="Audience and tracked sales are computed live from CRM segments and till tickets — they can never drift from those records."
          >
            {campaigns.length === 0 ? (
              <EmptyState
                icon={Megaphone}
                title="No campaigns planned yet"
                description={
                  segments.length === 0
                    ? 'A campaign aims at one CRM segment. Build segments first (CRM ▸ Segments), then come back and plan a push.'
                    : 'Plan a push for one of your segments. Pick the audience segment, optionally a deal from Catalog ▸ Combos, and the days it runs — the sales report writes itself from real tickets.'
                }
                action={segments.length === 0 ? undefined : (
                  <button type="button" className={BTN_PRIMARY} onClick={() => document.getElementById('cmp-name')?.focus()}>
                    Plan a campaign
                  </button>
                )}
              />
            ) : (
              <Table columns={COLUMNS} caption="Marketing campaigns with live audience and tracked deal sales" ariaLabel="Campaigns" empty={rows.length === 0}>
                {rows.map(({ c, state, audience, deal, outcome }) => {
                  const meta = STATE_META[state];
                  return (
                    <tr key={c.id} className={cn(TABLE_ROW, state === 'cancelled' && 'opacity-60')}>
                      <td className={TABLE_CELL}>
                        <p className="truncate font-semibold text-foreground" title={c.brief || c.name}>{c.name}</p>
                        <p className="mt-0.5 text-[10.5px] tabular-nums text-muted-foreground">
                          {c.startISO} → {c.endedEarlyAt ?? c.endISO}
                          {deal ? ` · deal: ${deal.name}` : ' · no linked deal'}
                        </p>
                      </td>
                      <td className={TABLE_CELL}>
                        <StatusChip tone={meta.tone} label={meta.label} icon={meta.icon} />
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-foreground')}>
                        {audience === null ? <span className="text-[11px] text-muted-foreground" title="The audience segment was deleted in CRM — the campaign keeps its plan, the count is gone">segment removed</span> : audience}
                      </td>
                      <td className={cn(TABLE_CELL, 'tabular-nums text-foreground')}>
                        {outcome ? (
                          state === 'cancelled' ? (
                            <span className="text-[11px] text-muted-foreground">never ran</span>
                          ) : (
                            <>
                              <p>{formatMoney(outcome.revenue)}</p>
                              <p className="mt-0.5 text-[10.5px] text-muted-foreground">
                                {outcome.orders} ticket{outcome.orders === 1 ? '' : 's'} · {outcome.qty} sold
                                {outcome.excluded > 0 ? ` · ${outcome.excluded} line${outcome.excluded === 1 ? '' : 's'} on voided tickets excluded` : ''}
                              </p>
                            </>
                          )
                        ) : (
                          <span className="text-[11px] text-muted-foreground">no deal — nothing to count at the till</span>
                        )}
                      </td>
                      <td className={cn(TABLE_CELL, 'text-right')}>
                        <div className="flex justify-end gap-1.5">
                          {state === 'scheduled' && (
                            <>
                              <button type="button" className={BTN_GHOST} onClick={() => startEdit(c)} title="This campaign has not started, so its plan can still change">
                                <Pencil className="h-3.5 w-3.5" /> Edit
                              </button>
                              <button type="button" className={BTN_GHOST} onClick={() => act(c.id, 'cancel')}>Cancel</button>
                            </>
                          )}
                          {(state === 'live' || state === 'scheduled') && (
                            <button type="button" className={BTN_GHOST} onClick={() => act(c.id, 'end')} title="Stops the plan through today; sales already counted stay">
                              <StopCircle className="h-3.5 w-3.5" /> End
                            </button>
                          )}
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
          title={editingId ? 'Edit the plan' : 'Plan a campaign'}
          subtitle="Audience and tracked sales are read live — a campaign is a plan bound to real segments and real till deals."
          action={editingId && <button type="button" className={BTN_GHOST} onClick={() => { setEditingId(null); setForm({ ...BLANK_FORM }); setFeedback(null); }}>Discard</button>}
          bodyClassName="p-4"
        >
          <form onSubmit={onSubmit} className="flex flex-col gap-3">
            <label className="block text-[11px] font-semibold text-muted-foreground">
              Name
              <input id="cmp-name" className={cn(FIELD, 'mt-1 w-full')} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Friday family deal push" />
            </label>
            <label className="block text-[11px] font-semibold text-muted-foreground">
              Brief (what this push is for)
              <textarea className={cn(FIELD, 'mt-1 h-16 w-full resize-none py-2')} value={form.brief} onChange={(e) => setForm((f) => ({ ...f, brief: e.target.value }))} placeholder="Bring weekend families back for the value bundle" />
            </label>
            <label className="block text-[11px] font-semibold text-muted-foreground">
              Audience — CRM segment
              <select className={cn(FIELD, 'mt-1 w-full')} value={form.segmentId} onChange={(e) => setForm((f) => ({ ...f, segmentId: e.target.value }))}>
                <option value="">Choose a segment…</option>
                {segments.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {segmentMembers(s, customers).length} customer{segmentMembers(s, customers).length === 1 ? '' : 's'}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[11px] font-semibold text-muted-foreground">
              Deal at the till <span className="font-normal">(optional)</span>
              <select className={cn(FIELD, 'mt-1 w-full')} value={form.dealId} onChange={(e) => setForm((f) => ({ ...f, dealId: e.target.value }))}>
                <option value="">No deal — audience-only plan</option>
                {deals.map((d) => (
                  <option key={d.id} value={d.id}>{d.code} · {d.name}</option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-[11px] font-semibold text-muted-foreground">
                Runs from
                <input type="date" className={cn(FIELD, 'mt-1 w-full')} value={form.startISO} onChange={(e) => setForm((f) => ({ ...f, startISO: e.target.value }))} />
              </label>
              <label className="block text-[11px] font-semibold text-muted-foreground">
                Runs until
                <input type="date" className={cn(FIELD, 'mt-1 w-full')} value={form.endISO} onChange={(e) => setForm((f) => ({ ...f, endISO: e.target.value }))} />
              </label>
            </div>
            <button type="submit" className={BTN_PRIMARY} disabled={!form.name || !form.segmentId || !form.startISO || !form.endISO}>
              <Users className="h-3.5 w-3.5" /> {editingId ? 'Save the plan' : 'Plan it'}
            </button>
            <p className="text-[10.5px] leading-relaxed text-muted-foreground">
              This app cannot send messages, so nothing here claims reach or opens. The audience is who the segment contains;
              tracked sales are the linked deal's lines on real tickets inside the window.
            </p>
          </form>
        </Panel>
      </div>
    </div>
  );
}
