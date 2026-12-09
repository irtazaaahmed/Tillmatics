'use client';

import { useSyncExternalStore } from 'react';

export type Allergen = { id: string; name: string; isActive: boolean; icon?: string };
const KEY = 'pos:allergens';
const extraNames = ['Fish', 'Tree Nuts', 'Sesame', 'Mustard', 'Celery', 'Lupin', 'Molluscs', 'Sulphites'];
const defaults: Allergen[] = ['Peanuts', 'Shellfish', 'Dairy', 'Gluten', 'Eggs', 'Soy', ...extraNames].map(name => ({ id: `ALL-${name.toLowerCase()}`, name, isActive: true }));
let snapshot = defaults;
let hydrated = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());
export function parseAllergenRegister(raw: string | null): Allergen[] {
  if (!raw) return defaults;
  const entries: unknown = JSON.parse(raw);
  if (!Array.isArray(entries)) throw new Error('Invalid allergen register');
  const saved = entries.filter((entry): entry is Allergen => !!entry && typeof entry.id === 'string' && typeof entry.name === 'string' && !!entry.name.trim()).map(entry => ({ ...entry, isActive: entry.isActive !== false }));
  const names = new Set(saved.map(entry => entry.name.trim().toLowerCase()));
  return [...saved, ...defaults.filter(entry => extraNames.includes(entry.name) && !names.has(entry.name.toLowerCase()) && !saved.some(existing => existing.id === entry.id))];
}
function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const raw = window.localStorage.getItem(KEY);
    snapshot = parseAllergenRegister(raw);
    window.localStorage.setItem(KEY, JSON.stringify(snapshot));
  } catch { /* Keep available data if storage cannot be read or written. */ }
  window.addEventListener('storage', event => {
    if (event.key !== KEY && event.key !== null) return;
    try { snapshot = parseAllergenRegister(event.key === null ? null : event.newValue); emit(); } catch { /* Preserve last valid register. */ }
  });
}
export function setAllergens(next: Allergen[]) {
  hydrate();
  window.localStorage.setItem(KEY, JSON.stringify(next));
  snapshot = next;
  emit();
}
function subscribe(listener: () => void) {
  hydrate();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function useAllergens() {
  return useSyncExternalStore(subscribe, () => snapshot, () => defaults);
}
