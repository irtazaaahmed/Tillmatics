'use client';

import { useState } from 'react';
import { AlertTriangle, CheckCircle2, X, Plus } from 'lucide-react';
import { Panel } from '@/components/reports/report-ui';
import { StatusBadge } from '@/components/operations/operations-ui';

const ALLERGENS = [
  { name: 'Peanuts', icon: '🥜' },
  { name: 'Shellfish', icon: '🦞' },
  { name: 'Dairy', icon: '🧀' },
  { name: 'Gluten', icon: '🌾' },
  { name: 'Eggs', icon: '🥚' },
  { name: 'Soy', icon: '🫘' },
];

type Allergen = { id: string; name: string; isActive: boolean; icon?: string };

const ICON_FOR_NAME = new Map(ALLERGENS.map((a) => [a.name, a.icon]));

export default function Allergens() {
  const [allergens, setAllergens] = useState<Allergen[]>(() => {
    const stored = typeof window !== 'undefined' && window.localStorage.getItem('pos:allergens');
    if (stored) {
      return JSON.parse(stored).map((a: any) => ({
        id: a.id,
        name: a.name,
        isActive: a.isActive !== false,
        icon: a.icon ?? ICON_FOR_NAME.get(a.name),
      }));
    }
    return ALLERGENS.map((a) => ({
      id: `ALL-${a.name.replace(/\s+/g, '-').toLowerCase()}`,
      name: a.name,
      isActive: true,
      icon: a.icon,
    }));
  });

  const saveAllergens = () => {
    try {
      typeof window !== 'undefined' && window.localStorage.setItem('pos:allergens', JSON.stringify(allergens));
    } catch {
      /* ignore */
    }
  };

  const handleToggle = (id: string) =>
    setAllergens(allergens.map((a) => (a.id === id ? { ...a, isActive: !a.isActive } : a)));

  saveAllergens();

  return (
    <Panel
      title="Allergens"
      subtitle="Manage allergen information for customer safety"
      className="min-h-[340px] flex flex-col items-start justify-start p-6"
    >
      <div className="flex items-center justify-between mb-6">
        <div>
          <AlertTriangle className="h-5 w-5 text-emerald-500 mb-1" />
          <span className="text-base font-semibold text-gray-900">Allergens</span>
        </div>
        <div className="text-right">
          <span className="text-sm font-medium text-gray-500">
            {allergens.length} allergen{allergens.length !== 1 && 's'} tracked
          </span>
        </div>
      </div>

      <div className="space-y-3">
        {allergens.length === 0 ? (
          <div className="p-4 bg-gray-50 rounded-lg text-center text-sm text-gray-500">
            No allergens configured yet.
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {allergens.map((a) => (
              <div
                key={a.id}
                className={`flex items-center justify-between px-3 py-2 rounded-lg border ${
                  a.isActive ? 'border-emerald-500/20 text-emerald-400' : 'border-gray-200/30 text-gray-400'
                } transition-colors hover:${
                  a.isActive ? 'border-emerald-200/50' : 'border-gray-300/50'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="text-lg font-bold text-gray-900">{a.icon}</span>
                  <span className="font-medium text-gray-800">{a.name}</span>
                </div>
                <div className="flex items-center gap-1">
                  <StatusBadge
                    label={a.isActive ? 'Active' : 'Inactive'}
                    tone={a.isActive ? 'success' : 'neutral'}
                  />
                  <button
                    onClick={() => handleToggle(a.id)}
                    className="p-1 rounded bg-white/20 hover:bg-white/30 transition-colors"
                    aria-label={`{a.isActive ? 'Deactivate' : 'Activate'} ${a.name}`}
                  >
                    {a.isActive ? <X className="h-3 w-3 text-red-400" /> : <CheckCircle2 className="h-3 w-3 text-emerald-400" />}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-4 flex items-center justify-between">
        <div>
          <h4 className="font-medium text-gray-800">Add New Allergen</h4>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() =>
              setAllergens((prev) => [...prev, { id: `ALL-${Date.now()}`, name: '', isActive: true }])
            }
            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500"
          >
            + Add
          </button>
        </div>
      </div>

      <div className="mt-4">
        <input
          type="text"
          placeholder="Search or add allergen name..."
          onChange={(e) => {
            setAllergens((prev) => {
              const q = e.target.value.trim().toLowerCase();
              if (!q) return prev;
              const exists = prev.some(
                (a) => a.name.trim().toLowerCase().includes(q),
              );
              if (exists) return prev;
              return [{ id: `ALL-${Date.now()}`, name: e.target.value, isActive: true }, ...prev];
            });
          }}
          className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-500 outline-none focus:border-emerald-400 focus:bg-gray-50 transition-colors"
        />
      </div>

      <div className="mt-6 text-right">
        <button
          onClick={() => {
            saveAllergens();
            window.dispatchEvent(new CustomEvent('pos:navigate', { detail: 'allergens' }));
          }}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-500"
        >
          Save Allergens
        </button>
      </div>
    </Panel>
  );
}
