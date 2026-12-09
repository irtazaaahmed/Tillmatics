/**
 * Tax authorities — FBR / PRA / SRA registrations and tax attribution.
 *
 * A Pakistani venue can answer to three revenue authorities at once: the
 * Federal Board of Revenue (FBR), the Punjab Revenue Authority (PRA) and the
 * Sindh Revenue Authority (SRA). There is NO live connection to any of them in
 * this build and this store does not pretend there is: it holds the
 * registration numbers the venue actually has, plus a user-declared mapping
 * from the tax names stamped at checkout to the authority they belong to.
 * Orders carry exactly one tax stamp and no authority field, so attribution is
 * a declared fact, never an inference — a tax nobody has mapped shows as
 * unattributed instead of being guessed into a return.
 *
 * House store shape (see lib/einvoice-store.ts): versioned envelope via
 * staff-storage, module-level state, cross-tab `storage` sync,
 * useSyncExternalStore for React.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';

const KEY = 'rms:tax-authorities';

export type AuthorityId = 'fbr' | 'pra' | 'sra';

export interface AuthorityRegistration {
  /** NTN as printed on the registration certificate. */
  ntn: string;
  /** STRN / PSTN — the sales-tax registration number of the authority. */
  strn: string;
}

interface TaxAuthorityState {
  registrations: Record<AuthorityId, AuthorityRegistration>;
  /** Checkout tax stamp name -> authority it must be filed under. */
  taxMap: Record<string, AuthorityId>;
}

/**
 * NTN is issued as 7 digits, a hyphen and a 1-2 digit check digit. The
 * provincial STRN/PSTN formats vary with the issue year, so it is validated as
 * a 6-20 character uppercase alphanumeric-with-hyphen token — strict enough to
 * catch typing slips, loose enough not to refuse a real number.
 */
export const NTN_PATTERN = /^\d{7}-\d{1,2}$/;
export const STRN_PATTERN = /^[0-9A-Z-]{6,20}$/;

const EMPTY: TaxAuthorityState = {
  registrations: { fbr: { ntn: '', strn: '' }, pra: { ntn: '', strn: '' }, sra: { ntn: '', strn: '' } },
  taxMap: {},
};

function cleanRegistrations(raw: unknown): Record<AuthorityId, AuthorityRegistration> {
  const out = { ...EMPTY.registrations };
  for (const id of ['fbr', 'pra', 'sra'] as const) {
    const r = (raw as Partial<TaxAuthorityState> | null)?.registrations?.[id];
    out[id] = {
      ntn: typeof r?.ntn === 'string' ? r.ntn : '',
      strn: typeof r?.strn === 'string' ? r.strn : '',
    };
  }
  return out;
}

let state: TaxAuthorityState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function read(): TaxAuthorityState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<TaxAuthorityState>(window.localStorage.getItem(KEY), EMPTY);
    const taxMap: Record<string, AuthorityId> = {};
    for (const [name, id] of Object.entries(stored?.taxMap ?? {})) {
      if (id === 'fbr' || id === 'pra' || id === 'sra') taxMap[name] = id;
    }
    return { registrations: cleanRegistrations(stored), taxMap };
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

function commit(next: TaxAuthorityState) {
  state = next;
  try {
    window.localStorage.setItem(KEY, wrap(next));
  } catch {
    /* quota / privacy mode — the record still lives in this tab's memory */
  }
  emit();
}

export function setRegistration(id: AuthorityId, ntn: string, strn: string): { ok: boolean; error?: string } {
  const n = ntn.trim();
  const s = strn.trim().toUpperCase();
  if (!n && !s) {
    // Clearing is only honest when nothing was registered; blanking a stored
    // certificate number would silently drop a filing obligation.
    if (state.registrations[id].ntn || state.registrations[id].strn) {
      return { ok: false, error: 'A stored registration cannot be blanked. Correct the number instead.' };
    }
    return { ok: true };
  }
  if (!n || !s) return { ok: false, error: 'Both the NTN and the sales-tax registration number are required.' };
  if (!NTN_PATTERN.test(n)) return { ok: false, error: 'An NTN is 7 digits, a hyphen and a 1-2 digit check digit (e.g. 1234567-8).' };
  if (!STRN_PATTERN.test(s)) return { ok: false, error: 'A sales-tax registration number is 6-20 characters of digits, letters or hyphens.' };
  commit({ ...state, registrations: { ...state.registrations, [id]: { ntn: n, strn: s } } });
  logActivity(`Saved ${id.toUpperCase()} registration`, `NTN ${n}`, { module: 'administration', severity: 'info' });
  return { ok: true };
}

export function setTaxMapping(taxName: string, authority: AuthorityId | null) {
  const next = { ...state.taxMap };
  if (authority === null) delete next[taxName];
  else next[taxName] = authority;
  commit({ ...state, taxMap: next });
  logActivity(
    authority ? `Mapped tax “${taxName}” to ${authority.toUpperCase()}` : `Unmapped tax “${taxName}”`,
    'Tax attribution',
    { module: 'administration', severity: 'info' },
  );
}

export const getTaxAuthorities = () => state;

export function useTaxAuthorities(): TaxAuthorityState {
  return useSyncExternalStore(subscribe, getTaxAuthorities, () => EMPTY);
}
