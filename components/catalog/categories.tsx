'use client';

import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { registerExportProvider } from '@/lib/csv-export';
import { createPortal } from 'react-dom';
import {
  TagsIcon,
  Eye,
  EyeOff,
  ShoppingBag,
  Plus,
  Pencil,
  Trash2,
  Search,
  ChevronDown,
  X,
  AlertTriangle,
  Pizza,
  Beef,
  Sandwich,
  Wheat,
  UtensilsCrossed,
  Drumstick,
  Cookie,
  Soup,
  Croissant,
  Coffee,
  IceCream,
  Salad,
  Fish,
  Cake,
  MoreVertical,
  ChevronRight,
  LayoutGrid,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import {
  usePosCategoriesState,
  type PosCategory,
  type CategoryChannel,
} from '@/lib/pos-store';
import {
  usePosCatalogProducts,
  getCategoryProductCounts,
  setCatalogProducts,
} from '@/lib/pos-products';
import { reslugDealCategory } from '@/lib/pos-deals';

/* ------------------------------ Icon registry ----------------------------- */

// Category icons are stored by key on the record so the same set powers both the
// cards and the form's icon picker. Add to this map to offer more choices.
const CATEGORY_ICONS: Record<string, ComponentType<{ className?: string }>> = {
  Pizza,
  Beef,
  Sandwich,
  Wheat,
  UtensilsCrossed,
  Drumstick,
  Cookie,
  Soup,
  Croissant,
  Coffee,
  IceCream,
  Salad,
  Fish,
  Cake,
  Tags: TagsIcon,
};
const DEFAULT_ICON = 'Tags';

const CATEGORY_ICON = (key?: string) => CATEGORY_ICONS[key ?? DEFAULT_ICON] ?? TagsIcon;

/* ---------------------------------- Channel -------------------------------- */

const CHANNEL_LABEL: Record<CategoryChannel, string> = {
  pos: 'POS',
  online: 'Online',
  both: 'Both',
};
const CHANNEL_OPTIONS: CategoryChannel[] = ['pos', 'online', 'both'];

const uid = () => `CAT-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

/** Re-number a list into a clean 1..n `sortOrder` after any move / removal. */
const renumber = (list: PosCategory[]): PosCategory[] =>
  list.map((c, i) => ({ ...c, sortOrder: i + 1 }));

type FormState = {
  id?: string;
  name: string;
  parentId: string | null;
  sortOrder: number;
  isActive: boolean;
  channel: CategoryChannel;
  icon: string;
  image?: string;
};

export default function Categories() {
  const [categories, setCategories] = usePosCategoriesState();

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<PosCategory | null>(null);
  const [deleting, setDeleting] = useState<PosCategory | null>(null);

  // Toolbar state (search only). Categories always render as a grid.
  const [query, setQuery] = useState('');

  // Sort/reorder mode — enables drag handles to reorder the grid.
  const [sortActive, setSortActive] = useState(false);

  // Live drag-reorder state (index being dragged / hovered over).
  const dragIndex = useRef<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);

  // Live, variant-inclusive product counts derived from the shared catalog store
  // (all managed products, active and inactive), keyed by lowercase category
  // slug. Every variant counts as its own product — the same rule the Products
  // screen's "Total Products" KPI uses — so the two screens never disagree, and
  // adding/removing/reassigning a product updates these counts instantly.
  // Categories with no catalog products fall back to their stored `productCount`
  // (e.g. brand-new, still-empty categories).
  const catalogProducts = usePosCatalogProducts();
  const catalogCounts = useMemo(() => {
    const asPos = catalogProducts.map((p) => ({
      id: Number(p.id.replace(/\D/g, '')) || 0,
      name: p.name,
      category: p.category,
      price: p.price,
      variants: p.variants.length ? p.variants : undefined,
    }));
    return getCategoryProductCounts(asPos);
  }, [catalogProducts]);
  const countFor = (c: PosCategory) =>
    catalogCounts[c.name.toLowerCase()] ?? c.productCount;

  const ordered = useMemo(() => {
    const sorted = categories.slice().sort((a, b) => a.sortOrder - b.sortOrder);
    const q = query.trim().toLowerCase();
    return q ? sorted.filter((c) => c.name.toLowerCase().includes(q)) : sorted;
  }, [categories, query]);

  // The banner's Export writes the categories the search leaves, in the same
  // sortOrder the cards use. Item counts come from `countFor` — the live
  // catalog-derived number the card prints — NOT the stored `productCount`, which
  // drifts once products move between categories.
  useEffect(
    () =>
      registerExportProvider('categories', () => ({
        filename: 'categories',
        headers: ['Category', 'Items', 'Order', 'Status', 'Channel', 'Parent'],
        rows: ordered.map((c) => [
          c.name,
          countFor(c),
          c.sortOrder,
          c.isActive ? 'Active' : 'Hidden',
          c.channel,
          c.parentId ?? '',
        ]),
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ordered, catalogCounts],
  );

  const stats = useMemo(() => {
    const total = categories.length;
    const active = categories.filter((c) => c.isActive).length;
    const products = categories.reduce(
      (sum, c) => sum + (catalogCounts[c.name.toLowerCase()] ?? c.productCount),
      0,
    );
    return { total, active, hidden: total - active, products };
  }, [categories, catalogCounts]);

  const kpis = [
    { label: 'Categories', value: String(stats.total), delta: '', positive: true, hint: 'Menu categories', icon: TagsIcon },
    { label: 'Active', value: String(stats.active), delta: '', positive: true, hint: 'Shown at the till', icon: Eye },
    { label: 'Inactive', value: String(stats.hidden), delta: '', positive: false, hint: 'Hidden from menus', icon: EyeOff },
    { label: 'Total Products', value: String(stats.products), delta: '', positive: true, hint: 'Across all categories', icon: ShoppingBag },
  ];

  /* --------------------------------- Actions ------------------------------- */

  const openNew = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (c: PosCategory) => {
    setEditing(c);
    setFormOpen(true);
  };

  // The "New Category" action now lives in the admin panel header. It fires a
  // `pos:new-category` event which we handle here to open the create form.
  useEffect(() => {
    const onNew = () => openNew();
    window.addEventListener('pos:new-category', onNew as EventListener);
    return () => window.removeEventListener('pos:new-category', onNew as EventListener);
  }, []);

  const toggleActive = (id: string) =>
    setCategories((prev) =>
      prev.map((c) => (c.id === id ? { ...c, isActive: !c.isActive } : c)),
    );

  const saveForm = (form: FormState) => {
    if (form.id) {
      // Rename cascade: a category's slug is its lowercased name, and products
      // and deals reference categories by that slug. When the name changes we
      // must re-slug those references too, or the products/deals get orphaned
      // from the renamed category. This reuses the exact re-slug the
      // delete-reassign path already performs (product.category from → to, and
      // deal optionCategories from → to). We commit these BEFORE the category
      // record so the products, deals and category update as one logical edit.
      const existing = categories.find((c) => c.id === form.id);
      const oldSlug = existing ? existing.name.trim().toLowerCase() : '';
      const newSlug = form.name.trim().toLowerCase();

      if (oldSlug && oldSlug !== newSlug) {
        setCatalogProducts((prev) =>
          prev.map((p) => (p.category === oldSlug ? { ...p, category: newSlug } : p)),
        );
        reslugDealCategory(oldSlug, newSlug);
      }

      setCategories((prev) =>
        prev.map((c) =>
          c.id === form.id
            ? {
                ...c,
                name: form.name.trim(),
                parentId: form.parentId,
                sortOrder: form.sortOrder,
                isActive: form.isActive,
                channel: form.channel,
                icon: form.icon,
                image: form.image,
              }
            : c,
        ),
      );
    } else {
      const category: PosCategory = {
        id: uid(),
        name: form.name.trim(),
        parentId: form.parentId,
        sortOrder: form.sortOrder,
        isActive: form.isActive,
        channel: form.channel,
        productCount: 0,
        icon: form.icon,
        image: form.image,
      };
      setCategories((prev) => [...prev, category]);
    }
    setFormOpen(false);
  };

  // Delete resolution:
  //  • reassign  → move this category's products to `targetId`, then hard-delete.
  //  • soft      → keep the record but set isActive=false (products stay put).
  //  • hard      �� only offered when the category has no products.
  // Children of a removed category are reparented to its parent to avoid orphans.
  const resolveDelete = (mode: 'reassign' | 'soft' | 'hard', targetId?: string) => {
    if (!deleting) return;
    const victim = deleting;

    if (mode === 'soft') {
      setCategories((prev) =>
        prev.map((c) => (c.id === victim.id ? { ...c, isActive: false } : c)),
      );
      setDeleting(null);
      return;
    }

    // Reassign moves the victim's actual catalog products onto the target
    // category (matched by lowercase slug) in the shared products store, so the
    // live counts on both this screen and the Products screen update at once and
    // nothing is orphaned.
    if (mode === 'reassign' && targetId) {
      const target = categories.find((c) => c.id === targetId);
      if (target) {
        const from = victim.name.toLowerCase();
        const to = target.name.toLowerCase();
        setCatalogProducts((prev) =>
          prev.map((p) => (p.category === from ? { ...p, category: to } : p)),
        );
      }
    }

    setCategories((prev) => {
      const next = prev
        // Reparent any sub-categories onto the victim's parent.
        .map((c) =>
          c.parentId === victim.id ? { ...c, parentId: victim.parentId ?? null } : c,
        )
        // Drop the victim.
        .filter((c) => c.id !== victim.id);
      return renumber(next.sort((a, b) => a.sortOrder - b.sortOrder));
    });
    setDeleting(null);
  };

  /* ------------------------------- Drag reorder ---------------------------- */

  const handleDrop = (dropIndex: number) => {
    const from = dragIndex.current;
    dragIndex.current = null;
    setDragOver(null);
    if (from === null || from === dropIndex) return;
    const next = ordered.slice();
    const [moved] = next.splice(from, 1);
    next.splice(dropIndex, 0, moved);
    setCategories(renumber(next));
  };

  /* ---------------------------------- View --------------------------------- */

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      {/* KPIs — fixed: stay pinned while the cards below scroll. */}
      <div className="grid w-full shrink-0 grid-cols-2 gap-2 lg:grid-cols-4">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      {/* Toolbar — fixed: pinned above the scrolling card area. */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search categories..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <button
          type="button"
          onClick={() => setSortActive((v) => !v)}
          aria-pressed={sortActive}
          className={`flex shrink-0 items-center gap-2 rounded-lg border px-4 py-2.5 text-sm font-semibold shadow-sm transition-all duration-150 active:scale-[0.97] ${
            sortActive
              ? 'border-black bg-black text-white shadow-md ring-2 ring-black/10 hover:bg-gray-800'
              : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50 hover:shadow'
          }`}
        >
          <LayoutGrid className="h-4 w-4" />
          {sortActive ? 'Finish Sorting' : 'Sort Grid'}
        </button>
      </div>

      {/* Cards — fill the remaining height (down to where the sidebar ends) and
          scroll internally with the scrollbar hidden. */}
      <div className="inv-no-scrollbar min-h-0 flex-1 overflow-y-auto">
      <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-4">
        {ordered.map((cat, index) => {
          const Icon = CATEGORY_ICON(cat.icon);
          const isOver = dragOver === index;

          const dragProps = sortActive
            ? {
                draggable: true,
                onDragStart: () => {
                  dragIndex.current = index;
                },
                onDragOver: (e: React.DragEvent) => {
                  e.preventDefault();
                  if (dragOver !== index) setDragOver(index);
                },
                onDragLeave: () => setDragOver((v) => (v === index ? null : v)),
                onDrop: () => handleDrop(index),
                onDragEnd: () => {
                  dragIndex.current = null;
                  setDragOver(null);
                },
              }
            : {};

          return (
            <CategoryGridCard
              key={cat.id}
              cat={cat}
              count={countFor(cat)}
              Icon={Icon}
              isOver={isOver}
              sortActive={sortActive}
              dragProps={dragProps}
              onManage={() =>
                window.dispatchEvent(
                  new CustomEvent('pos:navigate', { detail: { tab: 'products' } }),
                )
              }
              onEdit={() => openEdit(cat)}
              onDelete={() => setDeleting(cat)}
              onToggle={() => toggleActive(cat.id)}
            />
          );
        })}
      </div>
      </div>

      {formOpen && (
        <CategoryForm
          editing={editing}
          categories={categories}
          onCancel={() => setFormOpen(false)}
          onSave={saveForm}
        />
      )}

      {deleting && (
        <DeleteDialog
          category={deleting}
          count={countFor(deleting)}
          categories={categories}
          onCancel={() => setDeleting(null)}
          onResolve={resolveDelete}
        />
      )}
    </div>
  );
}

/* ---------------------------------- Toggle -------------------------------- */

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onChange}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
        checked ? 'bg-black' : 'bg-gray-300'
      }`}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-4' : 'translate-x-0.5'
        }`}
      />
    </button>
  );
}

/* ------------------------------ Grid card --------------------------------- */

function CategoryGridCard({
  cat,
  count,
  Icon,
  isOver,
  sortActive,
  dragProps,
  onManage,
  onEdit,
  onDelete,
  onToggle,
}: {
  cat: PosCategory;
  count: number;
  Icon: ComponentType<{ className?: string }>;
  isOver: boolean;
  sortActive: boolean;
  dragProps: React.HTMLAttributes<HTMLDivElement> & { draggable?: boolean };
  onManage: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onToggle: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div
      {...dragProps}
      className={`group relative flex flex-col rounded-xl border bg-white p-4 shadow-sm transition-all ${
        isOver
          ? 'border-black ring-2 ring-black/10'
          : sortActive
            ? 'border-2 border-dashed border-gray-600'
            : 'border-gray-200'
      } ${sortActive ? 'cursor-grab active:cursor-grabbing' : ''} ${cat.isActive ? '' : 'opacity-60'}`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-lg font-bold text-gray-900">{cat.name}</p>
          </div>
          <div className="mt-2 flex items-center gap-1.5 text-sm text-gray-500">
            <span>{count} items</span>
          </div>
        </div>

        {/* Menu */}
        <div className="relative shrink-0">
          <button
            type="button"
            aria-label={`Options for ${cat.name}`}
            onClick={() => setMenuOpen((v) => !v)}
            className="rounded-md p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-700"
          >
            <MoreVertical className="h-4 w-4" />
          </button>
          {menuOpen && (
            <>
              <div
                className="fixed inset-0 z-10"
                aria-hidden
                onClick={() => setMenuOpen(false)}
              />
              <div className="absolute right-0 z-20 mt-1 w-40 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 shadow-lg">
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onEdit();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-gray-700 transition-colors hover:bg-gray-100"
                >
                  <Pencil className="h-4 w-4" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onDelete();
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-600 transition-colors hover:bg-red-50"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete
                </button>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Action */}
      <button
        type="button"
        onClick={onManage}
        className="mt-[24.2px] inline-flex items-center justify-center gap-1 rounded-lg bg-black px-3 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-gray-800"
      >
        Manage Products
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
}

/* --------------------------------- Modal ---------------------------------- */

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden />
      <div className="relative z-10 flex max-h-[90vh] w-[880px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex shrink-0 items-center justify-between bg-black px-5 py-4">
          <h3 className="text-sm font-bold text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------- Category form ---------------------------- */

function CategoryForm({
  editing,
  categories,
  onCancel,
  onSave,
}: {
  editing: PosCategory | null;
  categories: PosCategory[];
  onCancel: () => void;
  onSave: (form: FormState) => void;
}) {
  const nextOrder = categories.length + 1;
  const [form, setForm] = useState<FormState>(
    editing
      ? {
          id: editing.id,
          name: editing.name,
          parentId: editing.parentId ?? null,
          sortOrder: editing.sortOrder,
          isActive: editing.isActive,
          channel: editing.channel,
          icon: editing.icon ?? DEFAULT_ICON,
          image: editing.image,
        }
      : {
          name: '',
          parentId: null,
          sortOrder: nextOrder,
          isActive: true,
          channel: 'both',
          icon: DEFAULT_ICON,
          image: undefined,
        },
  );

  // A category cannot be its own parent (prevents the most common cycle).
  const parentOptions = categories.filter((c) => c.id !== editing?.id);
  const canSave = form.name.trim().length > 0;

  const [parentDropdownOpen, setParentDropdownOpen] = useState(false);
  const parentDropdownRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!parentDropdownOpen) return;
    const handle = (e: MouseEvent) => {
      if (
        parentDropdownRef.current &&
        !parentDropdownRef.current.contains(e.target as Node)
      ) {
        setParentDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, [parentDropdownOpen]);
  const selectedParentName = form.parentId
    ? (parentOptions.find((c) => c.id === form.parentId)?.name ??
      'None (top-level)')
    : 'None (top-level)';

  return (
    <Modal title={editing ? 'Edit Category' : 'New Category'} onClose={onCancel}>
      <div className="px-5 py-4">
        <div className="flex flex-col gap-4">
          {/* Name */}
          <Field label="Name">
            <input
              autoFocus
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="e.g. Beverages"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-black focus:outline-none focus:ring-1 focus:ring-black"
            />
          </Field>

          {/* Parent */}
          <Field label="Parent Category (optional)">
            <div className="relative" ref={parentDropdownRef}>
              <button
                type="button"
                onClick={() => setParentDropdownOpen((o) => !o)}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 pr-9 text-left text-sm text-gray-900 focus:border-black focus:outline-none focus:ring-1 focus:ring-black"
              >
                {selectedParentName}
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
              </button>
              {parentDropdownOpen && (
                <div className="scrollbar-hide absolute top-full left-0 right-0 z-50 mt-1 max-h-60 overflow-y-auto rounded-lg border border-gray-300 bg-white shadow-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setForm((f) => ({ ...f, parentId: null }));
                      setParentDropdownOpen(false);
                    }}
                    className="w-full px-3 py-2 text-left text-sm text-gray-900 hover:bg-gray-100"
                  >
                    None (top-level)
                  </button>
                  {parentOptions.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        setForm((f) => ({ ...f, parentId: c.id }));
                        setParentDropdownOpen(false);
                      }}
                      className="w-full px-3 py-2 text-left text-sm text-gray-900 hover:bg-gray-100"
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Field>

          {/* Display order */}
          <Field label="Display Order">
            <input
              type="number"
              min={1}
              value={form.sortOrder}
              onChange={(e) =>
                setForm((f) => ({ ...f, sortOrder: Math.max(1, Number(e.target.value) || 1) }))
              }
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-black focus:outline-none focus:ring-1 focus:ring-black"
            />
          </Field>

          {/* Visible on */}
          <Field label="Visible On">
            <div className="flex items-center gap-1 rounded-lg border border-gray-300 p-1">
              {CHANNEL_OPTIONS.map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => setForm((f) => ({ ...f, channel: ch }))}
                  className={`flex-1 rounded-md px-3 py-1.5 text-sm font-semibold transition-colors ${
                    form.channel === ch ? 'bg-black text-white' : 'text-gray-700 hover:bg-gray-100'
                  }`}
                >
                  {CHANNEL_LABEL[ch]}
                </button>
              ))}
            </div>
          </Field>

          {/* Active */}
          <div className="flex items-center justify-between rounded-lg border border-gray-200 px-3 py-2.5">
            <div>
              <p className="text-sm font-semibold text-gray-900">Active</p>
              <p className="text-xs text-gray-500">Inactive categories are hidden from the till.</p>
            </div>
            <Toggle
              checked={form.isActive}
              onChange={() => setForm((f) => ({ ...f, isActive: !f.isActive }))}
              label="Active"
            />
          </div>
        </div>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-gray-100 px-5 py-4">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!canSave}
          onClick={() => onSave(form)}
          className="rounded-lg bg-black px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {editing ? 'Save Changes' : 'Create Category'}
        </button>
      </div>
    </Modal>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-xs font-semibold text-gray-700">{label}</span>
      {children}
    </label>
  );
}

/* ------------------------------ Delete dialog ----------------------------- */

function DeleteDialog({
  category,
  count,
  categories,
  onCancel,
  onResolve,
}: {
  category: PosCategory;
  /** Live product count for this category (from the shared catalog store). */
  count: number;
  categories: PosCategory[];
  onCancel: () => void;
  onResolve: (mode: 'reassign' | 'soft' | 'hard', targetId?: string) => void;
}) {
  const hasProducts = count > 0;
  // Valid reassignment targets: any other category (active first for convenience).
  const targets = categories
    .filter((c) => c.id !== category.id)
    .sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.sortOrder - b.sortOrder);
  const [targetId, setTargetId] = useState<string>(targets[0]?.id ?? '');

  return (
    <Modal title="Delete Category" onClose={onCancel}>
      <div className="px-5 py-4">
        <div className="flex items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-50">
            <AlertTriangle className="h-5 w-5 text-red-600" />
          </div>
          <div className="text-sm text-gray-700">
            <p>
              Delete <span className="font-bold text-gray-900">{category.name}</span>?
            </p>
            {hasProducts ? (
              <p className="mt-1 text-gray-600">
                This category still has{' '}
                <span className="font-semibold text-gray-900">
                  {count} product{count === 1 ? '' : 's'}
                </span>{' '}
                assigned. Reassign them to another category, or deactivate the category
                instead so nothing is orphaned.
              </p>
            ) : (
              <p className="mt-1 text-gray-600">This category has no products and can be removed safely.</p>
            )}
          </div>
        </div>

        {hasProducts && (
          <div className="mt-4 flex flex-col gap-3">
            <Field label="Reassign products to">
              <select
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-black focus:outline-none focus:ring-1 focus:ring-black"
              >
                {targets.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.isActive ? '' : ' (inactive)'}
                  </option>
                ))}
              </select>
            </Field>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 px-5 py-4">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50"
        >
          Cancel
        </button>
        {hasProducts ? (
          <>
            <button
              type="button"
              onClick={() => onResolve('soft')}
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:bg-gray-50"
            >
              Deactivate Instead
            </button>
            <button
              type="button"
              disabled={!targetId}
              onClick={() => onResolve('reassign', targetId)}
              className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-40"
            >
              Reassign & Delete
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => onResolve('hard')}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-700"
          >
            Delete
          </button>
        )}
      </div>
    </Modal>
  );
}
