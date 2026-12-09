'use client';

/**
 * Verified savings & business experiments register.
 *
 * Follows the house store shape (see lib/campaigns-store.ts): versioned envelope
 * via staff-storage, module state, listeners + emit + subscribe, SSR-guarded read,
 * cross-tab storage sync, and audit logging. Starts empty — every rupee of verified
 * savings or experiment result comes from a real action recorded by the operator.
 */

import { useSyncExternalStore } from 'react';
import { readStored, wrap } from '@/lib/staff-storage';
import { logActivity } from '@/lib/audit-store';
import { actorName } from '@/lib/session-store';

const KEY = 'rms:decision-savings-v1';

export type SavingCategory =
  | 'buying'
  | 'waste'
  | 'transfer'
  | 'margin'
  | 'staffing'
  | 'marketing';

export interface VerifiedSaving {
  id: string;
  date: string; // ISO yyyy-mm-dd
  category: SavingCategory;
  title: string;
  amount: number; // verified rupees saved
  sourceTab: string;
  note: string;
  createdBy: string;
  createdAt: number;
}

export type ExperimentStatus = 'planned' | 'running' | 'won' | 'inconclusive';

export interface BusinessExperiment {
  id: string;
  name: string;
  hypothesis: string;
  offerLabel: string;
  startDate: string;
  endDate: string;
  status: ExperimentStatus;
  notes: string;
  createdAt: number;
}

interface SavingsState {
  savings: VerifiedSaving[];
  experiments: BusinessExperiment[];
}

const EMPTY: SavingsState = { savings: [], experiments: [] };

let state: SavingsState = EMPTY;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function read(): SavingsState {
  if (typeof window === 'undefined') return EMPTY;
  try {
    const stored = readStored<SavingsState>(window.localStorage.getItem(KEY), EMPTY);
    return {
      savings: Array.isArray(stored?.savings) ? stored.savings : [],
      experiments: Array.isArray(stored?.experiments) ? stored.experiments : [],
    };
  } catch {
    return EMPTY;
  }
}

function write(next: SavingsState) {
  state = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(KEY, wrap(next));
    } catch {
      /* ignore quota / privacy-mode errors */
    }
  }
  emit();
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

const todayISO = () => new Date().toISOString().slice(0, 10);
const uid = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

export function recordVerifiedSaving(input: {
  category: SavingCategory;
  title: string;
  amount: number;
  sourceTab: string;
  note?: string;
  date?: string;
}): VerifiedSaving {
  const row: VerifiedSaving = {
    id: uid('sav'),
    date: input.date ?? todayISO(),
    category: input.category,
    title: input.title.trim(),
    amount: Math.max(0, Math.round(input.amount * 100) / 100),
    sourceTab: input.sourceTab,
    note: (input.note ?? '').trim(),
    createdBy: actorName(),
    createdAt: Date.now(),
  };
  write({ ...state, savings: [row, ...state.savings].slice(0, 1000) });
  logActivity('savings', `Verified saving: ${row.title} (${row.amount})`);
  return row;
}

export function deleteVerifiedSaving(id: string) {
  write({ ...state, savings: state.savings.filter((s) => s.id !== id) });
}

export function addBusinessExperiment(input: {
  name: string;
  hypothesis: string;
  offerLabel: string;
  startDate: string;
  endDate: string;
  status?: ExperimentStatus;
  notes?: string;
}): BusinessExperiment {
  const row: BusinessExperiment = {
    id: uid('exp'),
    name: input.name.trim(),
    hypothesis: input.hypothesis.trim(),
    offerLabel: input.offerLabel.trim(),
    startDate: input.startDate || todayISO(),
    endDate: input.endDate || todayISO(),
    status: input.status ?? 'running',
    notes: (input.notes ?? '').trim(),
    createdAt: Date.now(),
  };
  write({ ...state, experiments: [row, ...state.experiments].slice(0, 200) });
  logActivity('experiment', `Started experiment: ${row.name}`);
  return row;
}

export function updateBusinessExperiment(
  id: string,
  patch: Partial<Pick<BusinessExperiment, 'status' | 'notes' | 'endDate'>>,
) {
  write({
    ...state,
    experiments: state.experiments.map((e) => (e.id === id ? { ...e, ...patch } : e)),
  });
}

export function deleteBusinessExperiment(id: string) {
  write({ ...state, experiments: state.experiments.filter((e) => e.id !== id) });
}

const getSavingsSnap = () => state.savings;
const getExperimentsSnap = () => state.experiments;
const EMPTY_SAVINGS: VerifiedSaving[] = [];
const EMPTY_EXPERIMENTS: BusinessExperiment[] = [];

export function useVerifiedSavings(): VerifiedSaving[] {
  return useSyncExternalStore(subscribe, getSavingsSnap, () => EMPTY_SAVINGS);
}

export function useBusinessExperiments(): BusinessExperiment[] {
  return useSyncExternalStore(subscribe, getExperimentsSnap, () => EMPTY_EXPERIMENTS);
}

export function getVerifiedSavings(): VerifiedSaving[] {
  return state.savings;
}
