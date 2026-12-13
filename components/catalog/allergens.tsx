'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import { useAllergens, setAllergens, type Allergen } from '@/lib/allergen-store';
import { usePosCatalogProducts } from '@/lib/pos-products';
import { useCustomers } from '@/lib/crm-store';
import { allergenKey } from '@/lib/allergen-check';
import { StatCard } from '@/components/reports/report-ui';
import { Switch } from '@/components/ui/switch';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';

import { cn } from '@/lib/utils';


export default function Allergens() {
  const allergens = useAllergens();
  const products = usePosCatalogProducts();
  const customers = useCustomers();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [filterOpen, setFilterOpen] = useState(false);
  const filterRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!filterOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) setFilterOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [filterOpen]);
  useEffect(() => {
    const open = () => { setDraft(''); setMessage(''); setAddOpen(true); };
    window.addEventListener('pos:new-allergen', open);
    return () => window.removeEventListener('pos:new-allergen', open);
  }, []);
  const activeCount = allergens.filter((allergen) => allergen.isActive).length;
  const visible = allergens.filter((allergen) => (filter === 'all' || allergen.isActive === (filter === 'active')) && allergen.name.toLowerCase().includes(query.trim().toLowerCase()));

  function saveAllergens(next: Allergen[] = allergens) {
    try {
      setAllergens(next);
      setMessage('Changes saved.');
      return true;
    } catch { setMessage('Changes could not be saved. Please try again.'); return false; }
  }
  function toggle(id: string) {
    const next = allergens.map((allergen) => allergen.id === id ? { ...allergen, isActive: !allergen.isActive } : allergen);
    saveAllergens(next);
  }
  function addAllergen(event: FormEvent) {
    event.preventDefault();
    const name = draft.trim();
    if (!name) { setMessage('Enter an allergen name.'); return; }
    if (allergens.some((allergen) => allergen.name.trim().toLowerCase() === name.toLowerCase())) { setMessage('This allergen is already in the list.'); return; }
    const next = [...allergens, { id: `ALL-${Date.now()}`, name, isActive: true }];
    if (!saveAllergens(next)) return;
    setDraft('');
    setAddOpen(false);
  }

  return (
    <div className="dashboard-subpage flex h-full min-h-0 min-w-0 flex-col gap-3">
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-3">
        <StatCard label="Allergens tracked" value={allergens.length} delta="" positive hint="All registered allergens" />
        <StatCard label="Active" value={activeCount} delta="" positive hint="Enabled in register" />
        <StatCard label="Inactive" value={allergens.length - activeCount} delta="" positive hint="Available to reactivate" />
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-sm">
        <div className="relative min-w-0 flex-1 basis-56">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <input aria-label="Search allergens" placeholder="Search allergens..." value={query} onChange={(event) => setQuery(event.target.value)} className="h-10 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm outline-none focus:border-foreground" />
        </div>
        <SubtabFilters>
<div className="relative w-40 shrink-0" ref={filterRef}>
          <button
            type="button"
            aria-label="Filter allergen status"
            aria-haspopup="listbox"
            aria-expanded={filterOpen}
            onClick={() => setFilterOpen((o) => !o)}
            className="relative w-full min-w-0 appearance-none rounded-lg border border-gray-200 bg-white py-[8px] pl-3 pr-9 text-left text-sm text-gray-900 outline-none transition-colors focus:border-gray-400"
          >
            {filter === 'all' ? 'All' : filter === 'active' ? 'Active' : 'Inactive'}
            <ChevronDown className={`pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400 transition-transform ${filterOpen ? 'rotate-180' : ''}`} />
          </button>
          {filterOpen && (
            <div role="listbox" className="absolute left-0 right-0 top-full z-50 mt-1 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
              {[
                { value: 'all', label: 'All' },
                { value: 'active', label: 'Active' },
                { value: 'inactive', label: 'Inactive' },
              ].map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  role="option"
                  aria-selected={opt.value === filter}
                  onClick={() => {
                    setFilter(opt.value);
                    setFilterOpen(false);
                  }}
                  className={`block w-full px-3 py-2 text-left text-sm hover:bg-gray-100 ${opt.value === filter ? 'font-semibold text-gray-900' : 'text-gray-700'}`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}
        </div>
</SubtabFilters>
      </div>

      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          {visible.length === 0 ? (
            <div className="flex h-full min-h-48 flex-col items-center justify-center gap-2 p-6 text-center">
              <h3 className="text-sm font-semibold text-foreground">No allergens found</h3>
              <p className="text-xs text-muted-foreground">Try another search or use Add Allergen.</p>
              {(query || filter !== 'all') && <button type="button" onClick={() => { setQuery(''); setFilter('all'); }} className="mt-1 rounded-md border border-border px-3 py-2 text-xs font-semibold text-foreground hover:bg-muted">Clear filters</button>}
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-2 p-3 md:grid-cols-2" aria-label="Allergen register">
              {visible.map((allergen) => {
                const key = allergenKey(allergen.name);
                const productCount = products.filter(product => product.allergenNames?.some(name => allergenKey(name) === key)).length;
                const customerCount = customers.filter(customer => customer.allergies?.some(name => allergenKey(name) === key)).length;
                return (
                  <li key={allergen.id} className={cn('flex min-w-0 items-center gap-3 rounded-lg border border-border px-3 py-2.5 transition-colors hover:bg-muted/50', allergen.isActive ? 'bg-card' : 'bg-muted/30')}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-foreground" title={allergen.name}>{allergen.name}</p>
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        {productCount} tagged {productCount === 1 ? 'product' : 'products'} · {customerCount} {customerCount === 1 ? 'customer' : 'customers'} with this allergy
                      </p>
                    </div>
                    <Switch className="data-[state=checked]:bg-black" checked={allergen.isActive} onCheckedChange={() => toggle(allergen.id)} aria-label={`${allergen.isActive ? 'Deactivate' : 'Activate'} ${allergen.name}`} />
                  </li>
                );
              })}
            </ul>
          )}
        </div>

      </section>
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add Allergen</DialogTitle>
            <DialogDescription>Add a name to your allergen register.</DialogDescription>
          </DialogHeader>
          <form onSubmit={addAllergen} className="space-y-4">
            <div>
              <label htmlFor="allergen-name" className="mb-1.5 block text-xs font-semibold">Allergen name</label>
              <input id="allergen-name" autoFocus required value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="e.g. Sesame" className="h-10 w-full rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-foreground" />
            </div>
            {message && <p role="status" className="text-xs text-muted-foreground">{message}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setAddOpen(false)} className="rounded-lg border border-border px-4 py-2 text-sm font-semibold">Cancel</button>
              <button type="submit" className="rounded-lg bg-foreground px-4 py-2 text-sm font-semibold text-background">Add Allergen</button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
