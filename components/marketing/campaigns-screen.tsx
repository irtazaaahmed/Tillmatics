'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Marketing ▸ Campaigns — Segment-Targeted Campaign Plans & Live Till Deal Sales.

import { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  ChevronDown,
  Radio,
  Search,
  StopCircle,
  TrendingUp,
  Users,
  XOctagon,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DateField } from '@/components/ui/date-field';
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

/* -------------------------------- Constants ------------------------------- */

const rs = (n: number) => formatMoney(n, true);

type StateFilter = 'all' | CampaignState;

const STATE_OPTIONS: { key: StateFilter; label: string }[] = [
  { key: 'all', label: 'All States' },
  { key: 'live', label: 'Live' },
  { key: 'scheduled', label: 'Scheduled' },
  { key: 'ended', label: 'Ended' },
  { key: 'cancelled', label: 'Cancelled' },
];

const STATE_TONE: Record<CampaignState, string> = {
  live: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15',
  scheduled: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20',
  ended: 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15',
  cancelled: 'bg-red-50 text-red-700 ring-1 ring-inset ring-red-600/15',
};

const STATE_LABEL: Record<CampaignState, string> = {
  live: 'Live',
  scheduled: 'Scheduled',
  ended: 'Ended',
  cancelled: 'Cancelled',
};

const COL_WIDTHS = [240, 150, 150, 100, 100, 145, 115];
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

export default function CampaignsScreen() {
  const { campaigns } = useCampaigns();
  const segments = useSegments();
  const customers = useCustomers();
  const deals = usePosDeals();
  const orders = usePosOrders();
  const { push } = useToast();
  const today = localDayKey();

  const [search, setSearch] = useState('');
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [stateOpen, setStateOpen] = useState(false);

  // Add / Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Campaign | null>(null);
  const [name, setName] = useState('');
  const [brief, setBrief] = useState('');
  const [segmentId, setSegmentId] = useState('');
  const [dealId, setDealId] = useState('');
  const [startISO, setStartISO] = useState(today);
  const [endISO, setEndISO] = useState(today);
  const [formErr, setFormErr] = useState<string | null>(null);

  const openNew = () => {
    setEditing(null);
    setName('');
    setBrief('');
    setSegmentId(segments[0] ? String(segments[0].id) : '');
    setDealId('');
    setStartISO(today);
    setEndISO(today);
    setFormErr(null);
    setModalOpen(true);
  };

  const openEdit = (c: Campaign) => {
    setEditing(c);
    setName(c.name);
    setBrief(c.brief);
    setSegmentId(String(c.segmentId));
    setDealId(c.dealId === null ? '' : String(c.dealId));
    setStartISO(c.startISO);
    setEndISO(c.endISO);
    setFormErr(null);
    setModalOpen(true);
  };

  useEffect(() => {
    const onNew = () => openNew();
    window.addEventListener('pos:mkt-new-campaign', onNew as EventListener);
    return () => window.removeEventListener('pos:mkt-new-campaign', onNew as EventListener);
  }, [segments, today]);

  const rows = useMemo(
    () =>
      campaigns.map((c) => {
        const seg = campaignSegment(c, segments);
        const deal = c.dealId === null ? null : deals.find((d) => d.id === c.dealId) ?? null;
        return {
          c,
          state: campaignStateOf(c, today),
          segName: seg?.name ?? `Segment #${c.segmentId}`,
          audience: seg ? segmentMembers(seg, customers).length : 0,
          deal,
          outcome: deal ? campaignOutcome(c, deal.name, orders, today) : null,
        };
      }),
    [campaigns, segments, customers, deals, orders, today],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (stateFilter !== 'all' && r.state !== stateFilter) return false;
      if (!q) return true;
      return [r.c.name, r.c.brief, r.segName, r.deal?.name ?? ''].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [rows, stateFilter, search]);

  const live = rows.filter((r) => r.state === 'live');
  const scheduled = rows.filter((r) => r.state === 'scheduled');
  const liveAudience = useMemo(() => {
    const ids = new Set<number>();
    for (const r of live) {
      const seg = campaignSegment(r.c, segments);
      if (!seg) continue;
      for (const cust of segmentMembers(seg, customers)) ids.add(cust.id);
    }
    return ids.size;
  }, [live, segments, customers]);

  const trackedSales = rows.reduce((s, r) => s + (r.outcome?.revenue ?? 0), 0);
  const trackedTickets = rows.reduce((s, r) => s + (r.outcome?.orders ?? 0), 0);
  const footerAudience = filtered.reduce((s, r) => s + r.audience, 0);
  const footerSales = filtered.reduce((s, r) => s + (r.outcome?.revenue ?? 0), 0);

  const handleSave = () => {
    setFormErr(null);
    const payload = {
      name: name.trim(),
      brief: brief.trim(),
      segmentId: Number(segmentId),
      dealId: dealId ? Number(dealId) : null,
      startISO,
      endISO,
    };
    const out = editing ? updateCampaign(editing.id, payload) : createCampaign(payload);
    if (!out.ok) {
      setFormErr(out.error);
      return;
    }
    push(editing ? `Updated campaign "${payload.name}"` : `Created campaign "${payload.name}"`);
    setModalOpen(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Live Campaigns"
          value={String(live.length)}
          delta=""
          positive
          hint={`${scheduled.length} scheduled · ${campaigns.length} total`}
          icon={Radio}
        />
        <StatCard
          label="Live Audience"
          value={String(liveAudience)}
          delta=""
          positive
          hint="Unique customers in live segments"
          icon={Users}
        />
        <StatCard
          label="Tracked Deal Sales"
          value={rs(trackedSales)}
          delta=""
          positive
          hint={`${trackedTickets} reportable tickets matched`}
          icon={TrendingUp}
        />
        <StatCard
          label="Scheduled Plans"
          value={String(scheduled.length)}
          delta=""
          positive
          hint="Auto-activates on start date"
          icon={CalendarClock}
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
            placeholder="Search campaign name, segment, or linked deal..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={stateOpen} onOpenChange={setStateOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{STATE_OPTIONS.find((s) => s.key === stateFilter)?.label}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${stateOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {STATE_OPTIONS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => {
                  setStateFilter(s.key);
                  setStateOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  stateFilter === s.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {s.label}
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
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Campaign</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Segment &amp; Deal</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Window</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">State</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Audience</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Tracked Sales</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title={campaigns.length === 0 ? 'No campaigns planned yet' : 'No campaigns match your filter'} />
                  </td>
                </tr>
              ) : (
                filtered.map(({ c, state, segName, audience, deal, outcome }) => (
                  <tr key={c.id} className="transition-colors hover:bg-gray-50">
                    <td className="px-3 py-2.5 align-middle">
                      <p className="truncate font-semibold text-gray-900">{c.name}</p>
                      {c.brief && <p className="truncate text-[10px] text-gray-400">{c.brief}</p>}
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <p className="truncate font-medium text-gray-800">{segName}</p>
                      <p className="truncate text-[10px] text-gray-400">
                        {deal ? `Deal: ${deal.name}` : 'No linked deal'}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 align-middle text-[11px] text-gray-600">
                      {c.startISO} → {c.endISO}
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <span
                        className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${STATE_TONE[state]}`}
                      >
                        {STATE_LABEL[state]}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                      {audience}
                    </td>
                    <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                      {outcome ? `${rs(outcome.revenue)} (${outcome.orders})` : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right align-middle">
                      <div className="inline-flex items-center justify-end gap-1">
                        {(state === 'live' || state === 'scheduled') && (
                          <button
                            type="button"
                            onClick={() => openEdit(c)}
                            title="Edit campaign"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100"
                          >
                            <img src="/icons/edit.png" alt="Edit" className="h-[15px] w-[15px] object-contain" />
                          </button>
                        )}
                        {state === 'live' && (
                          <button
                            type="button"
                            onClick={() => {
                              const out = endCampaign(c.id);
                              push(out.ok ? `Ended "${c.name}"` : out.error ?? 'Failed');
                            }}
                            title="End campaign early"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-amber-700 transition-colors hover:bg-amber-50"
                          >
                            <StopCircle className="h-4 w-4" />
                          </button>
                        )}
                        {(state === 'live' || state === 'scheduled') && (
                          <button
                            type="button"
                            onClick={() => {
                              const out = cancelCampaign(c.id);
                              push(out.ok ? `Cancelled "${c.name}"` : out.error ?? 'Failed');
                            }}
                            title="Cancel campaign"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600 transition-colors hover:bg-red-50"
                          >
                            <XOctagon className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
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
                  <td className="text-gray-900">{footerAudience}</td>
                  <td className="text-gray-900">{rs(footerSales)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Campaign Modal */}
      {modalOpen && (
        <Modal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          title={editing ? `Edit Campaign — ${editing.name}` : 'New Marketing Campaign'}
          subtitle="Bind a live CRM audience segment and optional till combo deal"
          maxWidth="520px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave}>{editing ? 'Save Changes' : 'Create Campaign'}</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {formErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {formErr}
              </div>
            )}
            <div>
              <FieldLabel>Campaign Name *</FieldLabel>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Weekend Family Platter Push"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Target Segment *</FieldLabel>
                <Select value={segmentId} onChange={(e) => setSegmentId(e.target.value)}>
                  <option value="">Select segment…</option>
                  {segments.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <FieldLabel>Linked Till Deal</FieldLabel>
                <Select value={dealId} onChange={(e) => setDealId(e.target.value)}>
                  <option value="">None (awareness only)</option>
                  {deals.map((d) => (
                    <option key={d.id} value={String(d.id)}>
                      {d.name} ({rs(d.price)})
                    </option>
                  ))}
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <FieldLabel>Start Date *</FieldLabel>
                <DateField value={startISO} onChange={setStartISO} />
              </div>
              <div>
                <FieldLabel>End Date *</FieldLabel>
                <DateField value={endISO} onChange={setEndISO} />
              </div>
            </div>
            <div>
              <FieldLabel>Campaign Brief</FieldLabel>
              <Textarea
                rows={2}
                value={brief}
                onChange={(e) => setBrief(e.target.value)}
                placeholder="Objective, channel, or call-to-action..."
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
