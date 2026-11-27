/**
 * Marketing campaigns — the plan record for a push aimed at one real CRM segment
 * and, optionally, one real till deal.
 *
 * A campaign is a *plan*, not a delivery channel: this app has no way to message
 * anyone, so nothing here pretends to know who was reached. What IS computable is
 * derived live and never stored: the audience is the segment's current member
 * count via crm-store's own `segmentMembers`, and a deal-linked campaign's
 * tracked sales are the deal lines that actually came across the till inside the
 * campaign's own window. Numbers are read at render time, not frozen at launch —
 * the same rule the reviews screen follows for attendance evidence.
 *
 * The register starts EMPTY and seeds nothing. Lifecycle is stored minimal
 * (`endedEarlyAt` / `cancelledAt`) and the visible state is derived from the
 * dates, so a scheduled campaign rolls to live on its own day without anyone
 * clicking. Every mutation refuses with a reason and writes nothing.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope via
 * staff-storage, module-level state, listeners + emit + subscribe, SSR-guarded
 * read, cross-tab `storage` sync, useSyncExternalStore.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { getSegments, type Segment } from '@/lib/crm-store';
import { getDeals } from '@/lib/pos-deals';
import { isLegacySeedOrder, type PosOrder, type PosOrderItem } from '@/lib/pos-store';

const KEY = 'rms:campaigns';
/** Same retention ceiling as the other registers. */
const MAX_CAMPAIGNS = 5000;

/** Stored lifecycle. `scheduled` / `live` are DERIVED from the dates (stateOf),
 *  never written — a clock advances a campaign, only a person ends or cancels one. */
export type CampaignLifecycle = 'active' | 'ended' | 'cancelled';
export type CampaignState = 'scheduled' | 'live' | 'ended' | 'cancelled';

export interface Campaign {
  id: string;
  name: string;
  /** What the push is meant to do, in the owner's words. */
  brief: string;
  /** CRM segment record id — the audience is resolved live from it. */
  segmentId: number;
  /** Optional till deal (pos:deals id) the campaign pushes. */
  dealId: number | null;
  /** Inclusive day bounds, YYYY-MM-DD. */
  startISO: string;
  endISO: string;
  lifecycle: CampaignLifecycle;
  /** Local day the campaign was ended early; null unless lifecycle is 'ended'. */
  endedEarlyAt: string | null;
  createdAt: number;
  updatedAt: number;
}

interface CampaignsState {
  campaigns: Campaign[];
}

const EMPTY: CampaignsState = { campaigns: [] };

let state: CampaignsState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): CampaignsState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<CampaignsState>(window.localStorage.getItem(KEY), EMPTY);
    return { campaigns: Array.isArray(stored?.campaigns) ? stored.campaigns : [] };
  } catch {
    return EMPTY;
  }
}

if (typeof window !== 'undefined') {
  state = read();
  window.addEventListener('storage', (e) => {
    if (e.key === KEY && e.newValue) {
      state = read();
      emit();
    }
  });
}

function commit(next: CampaignsState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the record still lives in this tab's memory */
  }
  emit();
}

/* -------------------------------- date rules ------------------------------- */

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Local `YYYY-MM-DD` — the same day-key convention dashboard-filters uses, so a
 *  campaign is live on the owner's calendar day, not on a UTC shift. */
export function localDayKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const orderTimeMs = (o: PosOrder): number =>
  typeof o.createdAt === 'number' && o.createdAt > 0 ? o.createdAt : Date.parse(o.timestamp) || 0;

/**
 * The order a marketing figure may be built from. One rule, three screens
 * (campaigns, offers, channels) reading it so they can never disagree:
 * cancelled/reversed/refunded tickets settled for nothing, held-ticket kitchen
 * mirrors would double-count, and the deleted demo seeder's leftovers are not
 * real sales (pos-store's own exclusion).
 */
export function isReportableOrder(o: PosOrder): boolean {
  if (['CANCELLED', 'REVERSED', 'REFUNDED'].includes(o.status)) return false;
  if (o.onHold === true) return false;
  return !isLegacySeedOrder(o);
}

/** Day key of an order's own day, local — same reading as `localDayKey`. */
export function orderDayKey(o: PosOrder): string {
  return localDayKey(new Date(orderTimeMs(o)));
}

/* --------------------------------- state ----------------------------------- */

/** The visible state, derived: stored lifecycle wins, otherwise the clock decides. */
export function campaignStateOf(c: Campaign, today = localDayKey()): CampaignState {
  if (c.lifecycle === 'cancelled') return 'cancelled';
  if (c.lifecycle === 'ended') return 'ended';
  if (today < c.startISO) return 'scheduled';
  if (today > c.endISO) return 'ended';
  return 'live';
}

/** The last day the campaign counts sales for: its end, or the early-stop day. */
export function campaignWindowEnd(c: Campaign): string {
  if (c.lifecycle === 'cancelled') return c.startISO;
  if (c.endedEarlyAt) return c.endedEarlyAt;
  return c.endISO;
}

/* -------------------------------- validation ------------------------------- */

type WriteResult = { ok: true } | { ok: false; error: string };

interface CampaignFields {
  name: string;
  brief: string;
  segmentId: number;
  dealId: number | null;
  startISO: string;
  endISO: string;
}

/** Every trust-boundary rule create and edit share. A reason, never a throw. */
function validateFields(f: CampaignFields): string | null {
  if (!f.name.trim()) return 'Give the campaign a name you would recognise on a report.';
  if (!ISO_DAY.test(f.startISO) || !ISO_DAY.test(f.endISO)) return 'Both dates must be real days (YYYY-MM-DD).';
  if (f.endISO < f.startISO) return 'The campaign cannot end before it starts.';
  if (!getSegments().some((s) => s.id === f.segmentId)) return 'Pick a real CRM segment — the audience is that segment, live.';
  if (f.dealId !== null && !getDeals().some((d) => d.id === f.dealId)) return 'The linked deal no longer exists at the till — pick one from Catalog ▸ Combos or unlink it.';
  return null;
}

/** A campaign is only retargetable before its first day — retouching dates or a
 *  segment mid-flight would rewrite what the campaign actually was. */
function editable(c: Campaign): string | null {
  const st = campaignStateOf(c);
  if (st !== 'scheduled') {
    return st === 'live'
      ? 'This campaign has started — its window and audience are history now. End it early if it must stop.'
      : 'This campaign is closed. History stays as it happened.';
  }
  return null;
}

/* --------------------------------- actions --------------------------------- */

export function createCampaign(input: CampaignFields): { ok: true; campaign: Campaign } | { ok: false; error: string } {
  const error = validateFields(input);
  if (error) return { ok: false, error };
  const now = Date.now();
  const campaign: Campaign = {
    id: `cmp-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: input.name.trim(),
    brief: input.brief.trim(),
    segmentId: input.segmentId,
    dealId: input.dealId,
    startISO: input.startISO,
    endISO: input.endISO,
    lifecycle: 'active',
    endedEarlyAt: null,
    createdAt: now,
    updatedAt: now,
  };
  commit({ ...state, campaigns: [...state.campaigns, campaign].slice(0, MAX_CAMPAIGNS) });
  logActivity('Planned a marketing campaign', `${campaign.name} · ${campaign.startISO} → ${campaign.endISO}`, {
    module: 'crm',
    severity: 'info',
  });
  return { ok: true, campaign };
}

export function updateCampaign(id: string, patch: Partial<CampaignFields>): WriteResult {
  const found = state.campaigns.find((c) => c.id === id);
  if (!found) return { ok: false, error: 'Unknown campaign.' };
  const locked = editable(found);
  if (locked) return { ok: false, error: locked };
  const merged: CampaignFields = {
    name: patch.name ?? found.name,
    brief: patch.brief ?? found.brief,
    segmentId: patch.segmentId ?? found.segmentId,
    dealId: patch.dealId !== undefined ? patch.dealId : found.dealId,
    startISO: patch.startISO ?? found.startISO,
    endISO: patch.endISO ?? found.endISO,
  };
  const error = validateFields(merged);
  if (error) return { ok: false, error };
  commit({
    ...state,
    campaigns: state.campaigns.map((c) =>
      c.id === id ? { ...c, ...merged, name: merged.name.trim(), brief: merged.brief.trim(), updatedAt: Date.now() } : c,
    ),
  });
  logActivity('Updated a planned campaign', `${merged.name.trim()} · ${merged.startISO} → ${merged.endISO}`, {
    module: 'crm',
    severity: 'info',
  });
  return { ok: true };
}

/** Stop a running campaign at the end of today. Terminal. */
export function endCampaign(id: string): WriteResult {
  const found = state.campaigns.find((c) => c.id === id);
  if (!found) return { ok: false, error: 'Unknown campaign.' };
  const st = campaignStateOf(found);
  if (st === 'ended') return { ok: false, error: 'Already ended — there is nothing to stop.' };
  if (st === 'cancelled') return { ok: false, error: 'A cancelled campaign was never run; ending it would rewrite that.' };
  commit({
    ...state,
    campaigns: state.campaigns.map((c) => (c.id === id ? { ...c, lifecycle: 'ended', endedEarlyAt: localDayKey(), updatedAt: Date.now() } : c)),
  });
  logActivity('Ended a marketing campaign early', `${found.name} · through ${localDayKey()}`, { module: 'crm', severity: 'warning' });
  return { ok: true };
}

/** Discard a campaign that has not started. A started one is history — it ends, it
 *  is not un-run, so `cancelCampaign` refuses mid-flight and past campaigns too. */
export function cancelCampaign(id: string): WriteResult {
  const found = state.campaigns.find((c) => c.id === id);
  if (!found) return { ok: false, error: 'Unknown campaign.' };
  const st = campaignStateOf(found);
  if (st !== 'scheduled') return { ok: false, error: 'Only a campaign that has not started can be cancelled — a running one is ended instead, so its sales stay on the books.' };
  commit({
    ...state,
    campaigns: state.campaigns.map((c) => (c.id === id ? { ...c, lifecycle: 'cancelled', updatedAt: Date.now() } : c)),
  });
  logActivity('Cancelled a marketing campaign', found.name, { module: 'crm', severity: 'warning' });
  return { ok: true };
}

/* -------------------------- derived, pure, assertable ---------------------- */

export interface DealOutcome {
  /** Till orders in the window carrying at least one line for this deal. */
  orders: number;
  qty: number;
  /** Sum of the matched line totals (sold prices, not today's price). */
  revenue: number;
  /** Deal lines ignored because they live on unreportable tickets — shown, not hidden. */
  excluded: number;
  lastDay: string | null;
}

/** Is this an order line for the named deal? The till writes deal lines with
 *  `category: 'deals'` and the deal's name; matching is on both, trimmed. */
export function isDealLine(item: PosOrderItem, dealName: string): boolean {
  const name = (dealName ?? '').trim().toLowerCase();
  return item.category === 'deals' && (item.name ?? '').trim().toLowerCase() === name && name !== '';
}

/**
 * What the till actually sold of this deal inside the campaign's own window.
 * Pure over the passed orders — the screen feeds it `usePosOrders()`, so the
 * figure refreshes with every ticket and cannot freeze into a stale claim.
 */
export function campaignOutcome(
  c: Campaign,
  dealName: string,
  orders: PosOrder[],
  today = localDayKey(),
): DealOutcome {
  const st = campaignStateOf(c, today);
  const out: DealOutcome = { orders: 0, qty: 0, revenue: 0, excluded: 0, lastDay: null };
  if (st === 'cancelled') return out;
  const from = c.startISO;
  const to = campaignWindowEnd(c);
  for (const o of orders) {
    const day = orderDayKey(o);
    if (day < from || day > to) continue;
    const lines = (o.items ?? []).filter((it) => isDealLine(it, dealName));
    if (lines.length === 0) continue;
    if (!isReportableOrder(o)) {
      out.excluded += lines.length;
      continue;
    }
    out.orders += 1;
    for (const line of lines) {
      out.qty += line.quantity || 0;
      out.revenue += line.total ?? (line.price ?? 0) * (line.quantity || 1);
    }
    if (!out.lastDay || day > out.lastDay) out.lastDay = day;
  }
  return out;
}

/** The segment record a campaign aims at, resolved live (null once deleted). */
export function campaignSegment(c: Campaign, segments: Segment[]): Segment | null {
  return segments.find((s) => s.id === c.segmentId) ?? null;
}

/* --------------------------------- exports --------------------------------- */

export const getCampaigns = (): CampaignsState => state;

export function useCampaigns(): CampaignsState {
  return useSyncExternalStore(subscribe, getCampaigns, () => EMPTY);
}
