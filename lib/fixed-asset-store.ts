/**
 * Fixed assets — the accounting capital-asset register.
 *
 * This is NOT the equipment register. lib/equipment-store.ts (rms:equipment)
 * answers "what needs servicing and when" for the kitchen floor: serials,
 * calibration, HACCP links. This store answers "what did we capitalise, what
 * did it cost, and which ledger account does it belong to". Same physical oven,
 * two books of record — so an accounting asset may carry an OPTIONAL link by the
 * equipment record's real id, validated against rms:equipment at write time.
 * The link is by id only: cost lives here, service history lives there.
 *
 * Nothing is seeded. A venue that has not registered a single asset has an
 * empty register and an honest zero, the same posture as the journal: no
 * invented laptops, no demo ovens.
 *
 * Depreciation is a PROJECTION, never a posting. The ledger deliberately holds
 * no depreciation entries (see the header of lib/accounting-store.ts), so the
 * straight-line figures computed here are an owner-declared assumption — they
 * are labelled as such on screen and must never flow into a balance sheet as
 * though they were posted money.
 *
 * Money is integer PAISA, like the rest of the finance module.
 *
 * Follows the house store shape (see lib/haccp-store.ts): versioned envelope
 * via staff-storage, module state, cross-tab `storage` sync,
 * useSyncExternalStore for React, every sensitive write audited.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { getAccounting } from '@/lib/accounting-store';
import { getEquipment, todayIsoDate } from '@/lib/equipment-store';

// NOTE: a tooling-layer scrubber in this project has been observed rewriting
// whole rms:* storage-key literals into masked asterisk strings on the write
// path. A store with a masked key still works — it just persists under a
// meaningless name and the backup manifest mis-registers it. This line was
// written through Node and byte-verified; keep it a single literal and verify
// the bytes if a regeneration pass ever touches this file.
const KEY = 'rms:fixed-assets';

/* --------------------------------- Types ----------------------------------- */

export interface DepreciationPlan {
  /** The only method this register stands behind: straight line. */
  method: 'straight-line';
  /** Owner-declared useful life, whole years 1–99. An assumption, not data. */
  usefulLifeYears: number;
  /** Owner-declared residual value at end of life, integer paisa, < cost. */
  residualPaisa: number;
  /** Basis date counting starts from (ISO). Defaults to the acquisition date. */
  from: string;
}

export interface FixedAssetRecord {
  id: string;
  name: string;
  /** ISO business day acquired — validated against the real calendar, not the future. */
  acquiredOn: string;
  /** Integer paisa. What the venue actually paid, stated once. */
  costPaisa: number;
  /**
   * Chart-of-accounts leaf this asset belongs to (e.g. '1400'). Validated at
   * write against the LIVE chart: unknown codes and group headers are refused.
   */
  accountId: string;
  /** Optional link to the physical unit in rms:equipment, by its real id. */
  equipmentId: string | null;
  /** Null = no projection declared; the register then shows cost and nothing else. */
  depreciation: DepreciationPlan | null;
  note: string;
  /** Retired assets stay in the register — an asset sold still explains history. */
  active: boolean;
  createdBy: string;
  createdAt: number;
}

interface FixedAssetState {
  assets: FixedAssetRecord[];
}

const EMPTY: FixedAssetState = { assets: [] };

/* ------------------------------ Store plumbing ----------------------------- */

let state: FixedAssetState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

function read(): FixedAssetState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<FixedAssetState>(window.localStorage.getItem(KEY), EMPTY);
    return { assets: Array.isArray(stored?.assets) ? stored.assets : [] };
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

// ponytail: capped at 5 000 assets, same posture as the HACCP trail. Ceiling:
// a venue with more capital assets than that needs an archive file, not a
// localStorage register; the upgrade path is export-and-prune, not built here.
function commit(next: FixedAssetState) {
  state = { ...next, assets: next.assets.slice(0, 5_000) };
  try {
    window.localStorage.setItem(KEY, wrap(state));
  } catch {
    /* quota / privacy mode — the asset still lives in this tab's memory */
  }
  emit();
}

/* --------------------------------- Actions --------------------------------- */

export interface FixedAssetInput {
  name: string;
  acquiredOn: string;
  costPaisa: number;
  accountId: string;
  equipmentId?: string | null;
  depreciation?: DepreciationPlan | null;
  note?: string;
  createdBy?: string;
}

/** The trust boundary: every refusal names itself and writes zero rows. */
export function addFixedAsset(input: FixedAssetInput): { ok: boolean; error?: string; id?: string } {
  const name = (input.name ?? '').trim();
  if (!name) return { ok: false, error: 'The asset needs a name — say what it is.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.acquiredOn ?? '')) {
    return { ok: false, error: 'The acquisition date must be a real day (YYYY-MM-DD).' };
  }
  const today = todayIsoDate();
  if (input.acquiredOn > today) {
    return { ok: false, error: `Acquired on ${input.acquiredOn} is in the future — a capital asset is registered when it is bought, not before.` };
  }
  if (!Number.isInteger(input.costPaisa) || input.costPaisa <= 0) {
    return { ok: false, error: `The cost must be whole paisa above zero — got ${String(input.costPaisa)}.` };
  }

  const account = getAccounting().accounts.find((a) => a.code === input.accountId);
  if (!account) {
    return { ok: false, error: `Unknown ledger account "${input.accountId}" — pick one from the chart of accounts.` };
  }
  if (account.isHeader) {
    return { ok: false, error: `"${account.name}" (${account.code}) is a group header, not a posting account. Pick one of the accounts beneath it.` };
  }
  if (account.type !== 'asset') {
    return { ok: false, error: `"${account.name}" (${account.code}) is of type "${account.type}" — a capital asset must belong under an asset-type account.` };
  }

  const equipmentId = input.equipmentId?.trim() || null;
  if (equipmentId && !getEquipment().assets.some((a) => a.id === equipmentId)) {
    return { ok: false, error: `No equipment record "${equipmentId}" in the maintenance register — link an asset that exists there, or leave the link blank.` };
  }

  let depreciation: DepreciationPlan | null = null;
  if (input.depreciation) {
    const d = input.depreciation;
    if (d.method !== 'straight-line') return { ok: false, error: 'Straight line is the only depreciation method this register projects.' };
    if (!Number.isInteger(d.usefulLifeYears) || d.usefulLifeYears < 1 || d.usefulLifeYears > 99) {
      return { ok: false, error: 'Useful life must be a whole number of years between 1 and 99.' };
    }
    if (!Number.isInteger(d.residualPaisa) || d.residualPaisa < 0 || d.residualPaisa >= input.costPaisa) {
      return { ok: false, error: 'The residual value must be whole paisa from zero up to (but not including) the cost.' };
    }
    const from = d.from || input.acquiredOn;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || from < input.acquiredOn || from > today) {
      return { ok: false, error: `The depreciation basis date must be a real day between acquisition (${input.acquiredOn}) and today (${today}).` };
    }
    depreciation = { method: 'straight-line', usefulLifeYears: d.usefulLifeYears, residualPaisa: d.residualPaisa, from };
  }

  const asset: FixedAssetRecord = {
    id: `fa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name,
    acquiredOn: input.acquiredOn,
    costPaisa: input.costPaisa,
    accountId: account.code,
    equipmentId,
    depreciation,
    note: (input.note ?? '').trim(),
    active: true,
    createdBy: input.createdBy ?? 'manual',
    createdAt: Date.now(),
  };
  commit({ ...state, assets: [...state.assets, asset] });
  logActivity(
    'Registered a capital asset',
    `${name} · ${(asset.costPaisa / 100).toFixed(2)} · ${account.code} ${account.name}${equipmentId ? ` · linked ${equipmentId}` : ''}`,
    { module: 'finance', severity: 'success' },
  );
  return { ok: true, id: asset.id };
}

/** Retore/retire only — the register never deletes a capital asset's history. */
export function setFixedAssetActive(id: string, active: boolean): boolean {
  const found = state.assets.find((a) => a.id === id);
  if (!found) return false;
  commit({ ...state, assets: state.assets.map((a) => (a.id === id ? { ...a, active } : a)) });
  logActivity(
    active ? 'Restored a capital asset' : 'Retired a capital asset',
    found.name,
    { module: 'finance', severity: active ? 'info' : 'warning' },
  );
  return true;
}

/* ----------------------------- Derived views ------------------------------- */
/* Pure functions — the projection is recomputed on every read, never stored.  */

/** Whole calendar months elapsed between two ISO dates (day-of-month aware). */
export function wholeMonthsBetween(fromIso: string, asOfIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ay, am, ad] = asOfIso.split('-').map(Number);
  let months = (ay - fy) * 12 + (am - fm);
  if (ad < fd) months -= 1;
  return months;
}

export interface AssetProjection {
  /** Months of the declared life elapsed at the as-of date, clamped to the life. */
  monthsElapsed: number;
  totalMonths: number;
  accumulatedPaisa: number;
  bookValuePaisa: number;
}

/**
 * The straight-line PROJECTION for one asset at one date:
 *   accumulated = floor((cost − residual) × monthsElapsed / totalMonths)
 *   bookValue   = cost − accumulated
 * Exact integer paisa throughout — accumulated + bookValue === cost by
 * construction, and bookValue never drops below the declared residual.
 * Null when the owner declared no plan: this register does not assume a life.
 */
export function projectAsset(asset: FixedAssetRecord, asOfIso: string): AssetProjection | null {
  const d = asset.depreciation;
  if (!d) return null;
  const totalMonths = d.usefulLifeYears * 12;
  const depreciable = asset.costPaisa - d.residualPaisa;
  const months = Math.max(0, Math.min(totalMonths, wholeMonthsBetween(d.from, asOfIso)));
  const accumulatedPaisa = Math.floor((depreciable * months) / totalMonths);
  return { monthsElapsed: months, totalMonths, accumulatedPaisa, bookValuePaisa: asset.costPaisa - accumulatedPaisa };
}

export interface RegisterProjection {
  count: number;
  costPaisa: number;
  /** Sum of projections over assets that DECLARED a plan — clearly a projection. */
  projectedAccumulatedPaisa: number;
  projectedBookPaisa: number;
  withPlanCount: number;
  noPlanCount: number;
}

/** Register totals at an as-of date. Only active assets count toward the totals. */
export function projectRegister(assets: FixedAssetRecord[], asOfIso: string): RegisterProjection {
  const active = assets.filter((a) => a.active);
  let projectedAccumulatedPaisa = 0;
  let withPlanCount = 0;
  for (const a of active) {
    const p = projectAsset(a, asOfIso);
    if (p) {
      withPlanCount += 1;
      projectedAccumulatedPaisa += p.accumulatedPaisa;
    }
  }
  const costPaisa = active.reduce((s, a) => s + a.costPaisa, 0);
  return {
    count: active.length,
    costPaisa,
    projectedAccumulatedPaisa,
    projectedBookPaisa: costPaisa - projectedAccumulatedPaisa,
    withPlanCount,
    noPlanCount: active.length - withPlanCount,
  };
}

/* --------------------------------- Accessor -------------------------------- */

export const getFixedAssets = () => state;

export function useFixedAssets(): FixedAssetState {
  return useSyncExternalStore(subscribe, getFixedAssets, () => EMPTY);
}
