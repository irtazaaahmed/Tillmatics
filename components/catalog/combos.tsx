'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { registerExportProvider } from '@/lib/csv-export';
import { getCurrency } from '@/lib/pos-store';
import {
  Gift,
  CheckCircle2,
  Package,
  Percent,
  Search,
  Plus,
  Pencil,
  Trash2,
  X,
  UploadCloud,
  ImagePlus,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Eye,
} from 'lucide-react';
import { Panel, StatCard, currency } from '@/components/reports/report-ui';
import { StatusBadge } from '@/components/operations/operations-ui';
import {
  usePosDeals,
  addDeal,
  updateDeal,
  removeDeal,
  choiceCountOfItems,
  itemCountOfItems,
  buildLinesFromItems,
  choiceSlotsOfItems,
  optionsForItem,
  productsForCategories,
  describeItem,
  PIZZA_OPTION_CATEGORIES,
  type PosDeal,
  type DealItem,
} from '@/lib/pos-deals';
import { usePosCatalogProducts, variantLabelsForCategories } from '@/lib/pos-products';

// The deals shown and edited here are the exact same deals the cashier sells
// (they read/write the shared deals store in `@/lib/pos-deals`), and every deal
// follows the till's deal logic: any item flagged as a "choice" asks the cashier
// to pick an option at checkout. The options can come from ANY product category
// or a custom list — nothing here is pizza-specific. Create / edit / delete here
// flows to the till live.

const emptyItem = (): DealItem => ({ qty: 1, label: '', choice: false });

// A small black quantity badge, matching the cashier's deal modal exactly.
function QtyBadge({ qty }: { qty: number }) {
  return (
    <span className="inline-flex h-6 min-w-[2.25rem] items-center justify-center rounded-[7px] bg-black px-1.5 text-[11px] font-bold text-white">
      {`(${qty}x)`}
    </span>
  );
}

// The itemized "Deal includes" list, rendered identically to the till modal.
function DealIncludes({ items }: { items: DealItem[] }) {
  return (
    <div className="rounded-[7px] border border-gray-200 bg-gray-50 p-3">
      <ul className="space-y-1.5">
        {items.map((item, idx) => (
          <li key={idx} className="flex items-center gap-2 text-sm font-semibold text-gray-900">
            <QtyBadge qty={item.qty} />
            {describeItem(item)}
          </li>
        ))}
        {items.length === 0 && <li className="text-xs text-gray-400">No items yet</li>}
      </ul>
    </div>
  );
}

export default function Combos() {
  const deals = usePosDeals();
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'grid' | 'list'>('grid');
  const [editing, setEditing] = useState<PosDeal | null>(null);
  const [creating, setCreating] = useState(false);
  const [previewing, setPreviewing] = useState<PosDeal | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<PosDeal | null>(null);

  useEffect(() => {
    const openCreate = () => setCreating(true);
    window.addEventListener('pos:new-deal', openCreate);
    return () => window.removeEventListener('pos:new-deal', openCreate);
  }, []);

  const stats = useMemo(() => {
    const total = deals.length;
    const totalItems = deals.reduce((sum, d) => sum + itemCountOfItems(d.items), 0);
    const avgItems = total ? Math.round(totalItems / total) : 0;
    const avgPrice = total ? Math.round(deals.reduce((sum, d) => sum + d.price, 0) / total) : 0;
    return { total, totalItems, avgItems, avgPrice };
  }, [deals]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return deals.filter(
      (d) =>
        !q ||
        d.name.toLowerCase().includes(q) ||
        d.items.some(
          (i) =>
            i.label.toLowerCase().includes(q) ||
            optionsForItem(i).some((o) => o.toLowerCase().includes(q)),
        ),
    );
  }, [deals, query]);

  // The banner's Export writes the deals the search leaves. The table's "Status"
  // column is a hardcoded Active badge and `PosDeal` carries no status field, so it
  // is left OUT rather than exported as a figure that is always the same word.
  // Price is raw; the screen prints it through currency().
  useEffect(
    () =>
      registerExportProvider('combos', () => ({
        filename: 'combos',
        headers: ['Code', 'Deal', 'Items', 'Contents', 'Price', 'Description'],
        rows: visible.map((d) => [
          d.code,
          d.name,
          itemCountOfItems(d.items),
          d.items.map((i) => `${i.qty} × ${describeItem(i)}`).join('; '),
          d.price,
          d.description,
        ]),
      })),
    [visible],
  );

  const kpis = [
    { label: 'Combos & Deals', value: String(stats.total), delta: '', positive: true, hint: 'Deals live on the POS', icon: Gift },
    { label: 'Active', value: String(stats.total), delta: '', positive: true, hint: 'Selling at the till now', icon: CheckCircle2 },
    { label: 'Avg. Items', value: String(stats.avgItems), delta: '', positive: true, hint: 'Items bundled per deal', icon: Package },
    { label: 'Avg. Price', value: currency(stats.avgPrice), delta: '', positive: true, hint: 'Average deal price', icon: Percent },
  ];

  return (
    <div className="flex h-full flex-col gap-5">
      <div className="sticky top-0 z-20 -mb-5 flex flex-col gap-5 pb-5">
      <div className="grid w-full grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search deals or items..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-10 pr-3 text-sm text-gray-900 outline-none placeholder:text-gray-400 transition-colors focus:border-gray-400"
          />
        </div>
      </div>
      </div>

      <Panel
        title="Combos & Deals"
        subtitle="Bundle products into combos and time-limited deals"
        hideHeader
        className="scrollbar-hide min-h-0 flex-1 overflow-y-auto"
      >
        {view === 'list' ? (
          <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
            <table data-erp-table="true" className="w-full min-w-[880px] border-collapse text-[12px] [&_td]:!text-center [&_th]:!text-center">
              <thead>
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] font-normal text-white/90 shadow-sm">
                  <th className="px-3 py-3 font-normal">Deal</th>
                  <th className="px-3 py-3 font-normal">Items</th>
                  <th className="px-3 py-3 font-normal">Contents</th>
                  <th className="px-3 py-3 font-normal">Price</th>
                  <th className="px-3 py-3 font-normal">Status</th>
                  <th className="px-3 py-3 font-normal">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {visible.map((d) => (
                  <tr key={d.id} className="bg-white transition-colors even:bg-gray-50/40 hover:bg-gray-50/90 [&>td]:border-r [&>td]:border-gray-100/80 [&>td:last-child]:border-r-0">
                    <td className="px-3 py-3 font-semibold text-gray-900">{d.name}</td>
                    <td className="px-3 py-3 tabular-nums text-gray-700">{itemCountOfItems(d.items)}</td>
                    <td className="px-3 py-3 text-left text-gray-600">
                      {d.items.map((i) => `${i.qty} × ${describeItem(i)}`).join(', ')}
                    </td>
                    <td className="px-3 py-3 font-semibold tabular-nums text-gray-900">{currency(d.price)}</td>
                    <td className="px-3 py-3">
                      <StatusBadge label="Active" tone="success" />
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPreviewing(d)}
                          className="flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-600 transition-colors hover:border-gray-400 hover:bg-gray-50 hover:text-gray-900"
                          aria-label={`Preview ${d.name} at the till`}
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditing(d)}
                          className="flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-600 transition-colors hover:border-gray-400 hover:bg-gray-50 hover:text-gray-900"
                          aria-label={`Edit ${d.name}`}
                        >
                          <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(d)}
                          className="flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 bg-white text-red-600 transition-colors hover:border-red-300 hover:bg-red-50"
                          aria-label={`Delete ${d.name}`}
                        >
                          <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-[7px] gap-y-11 pt-12 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {visible.map((d) => (
              <div
                key={d.id}
                className="group relative text-left text-white transition-transform duration-200 ease-out scale-[0.98] hover:-translate-y-0.5 hover:scale-100"
              >
                {/* Black card with sloped top and rounded corners — matches the cashier deal tile */}
                <div className="relative h-[9.5rem]">
                  <svg
                    viewBox="0 0 200 160"
                    preserveAspectRatio="none"
                    className="absolute inset-0 h-full w-full drop-shadow-[0_12px_34px_rgba(0,0,0,0.22)]"
                  >
                    <defs>
                      <linearGradient id={`deal-card-grad-${d.id}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#232323" />
                        <stop offset="55%" stopColor="#161616" />
                        <stop offset="100%" stopColor="#0c0c0c" />
                      </linearGradient>
                    </defs>
                    <path
                      d="M 16,17 L 184,44.7 Q 200,47.2 200,63.3 L 200,144 Q 200,160 184,160 L 16,160 Q 0,160 0,144 L 0,33 Q 0,17 16,17 Z"
                      fill={`url(#deal-card-grad-${d.id})`}
                      stroke="rgba(255,255,255,0.08)"
                      strokeWidth="1"
                    />
                  </svg>
                  <img
                    src={d.image || `/products/p${d.id}.png?v=11`}
                    alt={d.name}
                    onError={(e) => {
                      // Deals created in admin have no bundled image; fall back
                      // to the generic deal image instead of a broken one.
                      const img = e.currentTarget;
                      if (!img.dataset.fallback) {
                        img.dataset.fallback = '1';
                        img.src = '/products/p41.png?v=11';
                      }
                    }}
                    className="pointer-events-none absolute -top-[3.15rem] left-[0.5rem] h-[8.6rem] w-[8.6rem] object-contain drop-shadow-[0_10px_20px_rgba(0,0,0,0.35)]"
                  />
                  {/* Preview + edit + delete buttons — same overlay style as the product tile */}
                  <div className="absolute right-2 -top-1 z-10 flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setPreviewing(d)}
                      aria-label={`Preview ${d.name} at the till`}
                      title={`Preview ${d.name} at the till`}
                      className="flex h-8 w-8 items-center justify-center text-neutral-700 transition-transform hover:scale-105 active:scale-95"
                    >
                      <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/image-VwGPdR37cjmLAF7jWstiRBxGOqZNYk.png" alt="" aria-hidden="true" className="h-5 w-5 object-contain" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditing(d)}
                      aria-label={`Edit ${d.name}`}
                      className="flex h-8 w-8 items-center justify-center text-neutral-900 transition-transform hover:scale-105 active:scale-95"
                    >
                      <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-5 w-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(d)}
                      aria-label={`Delete ${d.name}`}
                      className="flex h-8 w-8 items-center justify-center transition-transform hover:scale-105 active:scale-95"
                    >
                      <img
                        src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png"
                        alt=""
                        aria-hidden="true"
                        className="h-5 w-5"
                      />
                    </button>
                  </div>
                  {/* Name + description grouped in one container */}
                  <div className="absolute bottom-3 left-3 right-[44px] flex flex-col gap-1">
                    <div className="flex h-[18px] items-center">
                      <span className="w-full truncate text-[13.5px] font-bold leading-tight tracking-tight text-white">
                        {d.name}
                      </span>
                    </div>
                    <div className="flex h-[30px]">
                      <span className="line-clamp-2 text-pretty text-[10px] leading-snug text-white/55">
                        {d.description ?? ''}
                      </span>
                    </div>
                  </div>
                  {/* Price bubble + bag icon grouped in one container */}
                  <div className="absolute bottom-1 right-1 flex flex-col items-center gap-1">
                    <div className="relative">
                      <div className="whitespace-nowrap rounded-[3px] bg-white px-2 py-[3px] text-[10px] font-bold tracking-tight text-neutral-900 shadow-[0_2px_8px_rgba(0,0,0,0.45)]">
                        {currency(d.price)}
                      </div>
                      <div
                        aria-hidden="true"
                        className="absolute -bottom-[3px] left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 rounded-[2px] bg-white"
                      />
                    </div>
                    <div>
                      <img
                        src="/products/cart-bag.png"
                        alt=""
                        aria-hidden="true"
                        className="pointer-events-none h-10 w-10 object-contain dark:invert"
                      />
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        {visible.length === 0 && (
          <p className="py-8 text-center text-sm text-gray-500">No deals match your search.</p>
        )}
      </Panel>

      {(creating || editing) && (
        <DealEditor
          deal={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
        />
      )}

      {previewing && (
        <DealPreview deal={previewing} onClose={() => setPreviewing(null)} />
      )}

      {confirmDelete && (
        <DeleteConfirm
          deal={confirmDelete}
          onCancel={() => setConfirmDelete(null)}
          onConfirm={() => {
            removeDeal(confirmDelete.id);
            setConfirmDelete(null);
          }}
        />
      )}
    </div>
  );
}

/* ---------------------------- Deal card preview --------------------------- */

// Live preview of the deal as a cashier tile — the same black sloped card the
// till renders, so image/name/price edits are seen in context.
function DealCardPreview({
  name,
  price,
  description,
  image,
}: {
  name: string;
  price: number;
  description: string;
  image: string;
}) {
  return (
    <div className="relative mt-5 h-[9.5rem] w-full">
      <svg
        viewBox="0 0 200 160"
        preserveAspectRatio="none"
        className="absolute inset-0 h-full w-full translate-y-1 overflow-visible drop-shadow-[0_12px_34px_rgba(0,0,0,0.22)]"
      >
        <defs>
          <linearGradient id="deal-preview-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#232323" />
            <stop offset="55%" stopColor="#161616" />
            <stop offset="100%" stopColor="#0c0c0c" />
          </linearGradient>
        </defs>
        <path
          d="M 16,17 L 184,44.7 Q 200,47.2 200,63.3 L 200,144 Q 200,160 184,160 L 16,160 Q 0,160 0,144 L 0,33 Q 0,17 16,17 Z"
          fill="url(#deal-preview-grad)"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="1"
        />
      </svg>
      {image ? (
        <img
          src={image || '/placeholder.svg'}
          alt={name || 'Deal preview'}
          className="pointer-events-none absolute -top-[3.15rem] left-0 h-[8.6rem] w-[8.6rem] object-contain drop-shadow-[0_10px_20px_rgba(0,0,0,0.35)]"
        />
      ) : (
        <div className="pointer-events-none absolute -top-[2.4rem] left-2 flex h-[7rem] w-[7rem] items-center justify-center rounded-full bg-white/5 text-white/30">
          <ImagePlus className="h-8 w-8" />
        </div>
      )}
      <div className="absolute bottom-3 left-3 right-[44px] flex flex-col gap-1">
        <div className="flex h-[18px] items-center">
          <span className="w-full truncate text-[13.5px] font-bold leading-tight tracking-tight text-white">
            {name || 'Deal name'}
          </span>
        </div>
        <div className="flex h-[30px]">
          <span className="line-clamp-2 text-pretty text-[10px] leading-snug text-white/55">{description}</span>
        </div>
      </div>
      <div className="absolute bottom-1 right-1 flex flex-col items-center gap-1">
        <div className="relative">
          <div className="whitespace-nowrap rounded-[3px] bg-white px-2 py-[3px] text-[10px] font-bold tracking-tight text-neutral-900 shadow-[0_2px_8px_rgba(0,0,0,0.45)]">
            {currency(price)}
          </div>
          <div aria-hidden="true" className="absolute -bottom-[3px] left-1/2 h-2 w-2 -translate-x-1/2 rotate-45 rounded-[2px] bg-white" />
        </div>
        <div>
          <img src="/products/cart-bag.png" alt="" aria-hidden="true" className="pointer-events-none h-10 w-10 object-contain dark:invert" />
        </div>
      </div>
    </div>
  );
}

/* ------------------------------- Deal editor ------------------------------ */

// Create / edit modal. Its look mirrors the cashier's deal modal — black header,
// a "Deal includes" section and a black primary action — and it writes the same
// deal record the till reads, using the till's generic deal logic (choice items
// need an option picked at checkout, sourced from any category or a custom list).
function DealEditor({ deal, onClose }: { deal: PosDeal | null; onClose: () => void }) {
  const isEdit = !!deal;
  const [name, setName] = useState(deal?.name ?? '');
  const [price, setPrice] = useState(deal ? String(deal.price) : '');
  const [description, setDescription] = useState(deal?.description ?? '');
  const [items, setItems] = useState<DealItem[]>(
    deal ? deal.items.map((i) => ({ ...i })) : [emptyItem()],
  );
  const [image, setImage] = useState<string>(
    deal ? deal.image ?? `/products/p${deal.id}.png?v=11` : '',
  );
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const readFile = (file: File | undefined) => {
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => setImage(String(reader.result));
    reader.readAsDataURL(file);
  };

  const choices = choiceCountOfItems(items);
  const priceNum = Number(price);
  const valid =
    name.trim() !== '' &&
    Number.isFinite(priceNum) &&
    priceNum > 0 &&
    items.length > 0 &&
    items.every((i) =>
      i.qty > 0 && (i.choice ? optionsForItem(i).length > 0 : i.label.trim() !== ''),
    );

  const patchItem = (index: number, patch: Partial<DealItem>) =>
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, ...patch } : it)));

  const save = () => {
    if (!valid) return;
    const cleaned: DealItem[] = items.map((i) =>
      i.choice
        ? {
            qty: i.qty,
            label: i.label.trim(),
            choice: true,
            ...(i.options && i.options.length ? { options: i.options } : {}),
            ...(i.optionCategories && i.optionCategories.length
              ? { optionCategories: i.optionCategories }
              : {}),
            ...(i.optionProducts && i.optionProducts.length
              ? { optionProducts: i.optionProducts }
              : {}),
            ...(i.size ? { size: i.size } : {}),
          }
        : { qty: i.qty, label: i.label.trim() },
    );
    if (isEdit && deal) {
      updateDeal(deal.id, { name: name.trim(), price: priceNum, description: description.trim(), items: cleaned, image: image || undefined });
    } else {
      addDeal({ name: name.trim(), price: priceNum, description: description.trim(), items: cleaned, image: image || undefined });
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="mt-12 flex h-[640px] w-[880px] max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header — matches Add Product modal */}
        <div className="flex shrink-0 items-center justify-between bg-black px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
              {isEdit ? <Pencil className="h-4 w-4 text-white" /> : <Plus className="h-5 w-5 text-white" />}
            </div>
            <div>
              <h3 className="text-base font-bold text-white">{isEdit ? name || deal?.name : 'New Deal'}</h3>
              <p className="text-xs text-gray-300">
                {choices === 0
                  ? 'Confirm deal contents'
                  : `${choices} selection${choices > 1 ? 's' : ''} picked at the till`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Content — image upload on the left, scrollable deal details on the right */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-5 px-5 py-4 md:grid-cols-[240px_1fr]">
          {/* Image upload column */}
          <div className="flex flex-col gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Deal Image</span>
            <div
              role="button"
              tabIndex={0}
              onClick={() => fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                readFile(e.dataTransfer.files?.[0]);
              }}
              className={`flex h-[260px] w-full flex-col items-center justify-center gap-2 overflow-hidden rounded-lg border-2 border-dashed p-4 text-center transition-colors ${
                dragOver ? 'border-gray-900 bg-gray-50' : 'border-gray-300 hover:border-gray-400 hover:bg-gray-50'
              }`}
            >
              {image ? (
                <img src={image || '/placeholder.svg'} alt="Selected deal" className="h-full w-full object-contain" />
              ) : (
                <>
                  <UploadCloud className="h-8 w-8 text-gray-400" />
                  <p className="text-xs font-semibold text-gray-700">Click or drag an image</p>
                  <p className="text-[11px] text-gray-400">PNG or JPG, transparent works best</p>
                </>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => readFile(e.target.files?.[0] ?? undefined)}
            />
            {/* Live tile preview — the black sloped card the till shows */}
              <div className="rounded-lg border border-gray-200/80 bg-gradient-to-b from-gray-50 to-white px-3 py-5">
              <DealCardPreview name={name} price={Number(price) || 0} description={description} image={image} />
            </div>
          </div>

          {/* Scrollable deal details */}
          <div className="scrollbar-hide flex min-h-0 flex-col space-y-4 overflow-y-auto pr-1">
          {/* Basic fields */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1.5 sm:col-span-2">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Deal name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Deal # 6"
                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-900 outline-none focus:border-gray-400 focus:bg-white"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Price (Rs)</label>
              <input
                type="number"
                min={0}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="0"
                className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-900 outline-none focus:border-gray-400 focus:bg-white"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Description</label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Short summary shown on the deal tile"
              className="w-full rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-900 outline-none focus:border-gray-400 focus:bg-white"
            />
          </div>

          {/* Item editor */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Deal includes</label>
              <button
                type="button"
                onClick={() => setItems((prev) => [...prev, emptyItem()])}
                className="flex items-center gap-1 rounded-lg border border-black bg-black px-2 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-gray-800"
              >
                <Plus className="h-3.5 w-3.5" />
                Add item
              </button>
            </div>

            <div className="space-y-2">
              {items.map((item, index) => (
                <div
                  key={index}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 p-2"
                >
                  {/* Qty stepper */}
                  <div className="flex items-center overflow-hidden rounded-lg border border-gray-200 bg-white">
                    <button
                      type="button"
                      onClick={() => patchItem(index, { qty: Math.max(1, item.qty - 1) })}
                      className="px-2 py-1.5 text-sm font-bold text-gray-600 hover:bg-gray-100"
                      aria-label="Decrease quantity"
                    >
                      −
                    </button>
                    <span className="min-w-[1.75rem] text-center text-sm font-bold text-gray-900">{item.qty}</span>
                    <button
                      type="button"
                      onClick={() => patchItem(index, { qty: item.qty + 1 })}
                      className="px-2 py-1.5 text-sm font-bold text-gray-600 hover:bg-gray-100"
                      aria-label="Increase quantity"
                    >
                      +
                    </button>
                  </div>

                  {/* Label — item name for a fixed item, or the group noun
                      (e.g. "Pizza", "Drink") that's appended to the choice */}
                  <input
                    value={item.label}
                    onChange={(e) => patchItem(index, { label: e.target.value })}
                    placeholder={item.choice ? 'Choice name (e.g. Pizza, Drink)' : 'Item name (e.g. Zinger Burger)'}
                    className="min-w-[8rem] flex-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-sm text-gray-900 outline-none focus:border-gray-400"
                  />

                  {/* Choice toggle — when on, the cashier picks an option at the till */}
                  <button
                    type="button"
                    onClick={() =>
                      patchItem(index, {
                        choice: !item.choice,
                        ...(item.choice
                          ? { options: undefined, optionCategories: undefined, size: undefined }
                          : { optionCategories: item.optionCategories ?? [] }),
                      })
                    }
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      item.choice
                        ? 'border-black bg-black text-white'
                        : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400'
                    }`}
                  >
                    Choice
                  </button>

                  {/* Remove */}
                  <button
                    type="button"
                    onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))}
                    className="p-1 hover:bg-gray-200 rounded-[7px]"
                    aria-label="Remove item"
                  >
                    <img src="https://hebbkx1anhila5yf.public.blob.vercel-storage.com/delete-ZKJjDp9I3PXnL48Dv8SIfu5Mu9JsqR.png" alt="Delete" className="w-4 h-4" />
                  </button>

                  {/* Choice configuration — option source + optional size */}
                  {item.choice && <ChoiceConfig item={item} onPatch={(p) => patchItem(index, p)} />}
                </div>
              ))}
            </div>
            <p className="text-[11px] text-gray-400">
              Turn on <span className="font-semibold">Choice</span> when the cashier must pick an option at checkout
              (e.g. a pizza flavour, a drink, a side). Options can come from any category or a custom list.
            </p>
          </div>
          </div>
        </div>

        {/* Footer */}
        <div className="shrink-0 border-t border-gray-100 p-4">
          <button
            onClick={save}
            disabled={!valid}
            className="flex w-full items-center justify-center rounded-lg bg-black px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-gray-800 disabled:cursor-not-allowed disabled:bg-gray-300"
          >
            {isEdit ? 'Save changes' : 'Create deal'}
            {Number.isFinite(priceNum) && priceNum > 0 ? ` · ${getCurrency().symbol} ${priceNum}` : ''}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ Deal preview ------------------------------ */

// A faithful preview of what the cashier sees at the till for this deal:
// the black-header modal, the "Deal includes" list and one picker per at-till
// choice — identical to the cashier's deal modal. It's read-only (no order is
// placed); picking options shows the exact order lines the till would build via
// the shared `buildLinesFromItems` logic. Fully generic; not pizza-specific.
function DealPreview({ deal, onClose }: { deal: PosDeal; onClose: () => void }) {
  const slots = choiceSlotsOfItems(deal.items);
  const choiceCount = slots.length;
  const [flavours, setFlavours] = useState<string[]>([]);
  const allSelected = slots.every((_, i) => flavours[i]);
  const lines = allSelected ? buildLinesFromItems(deal.items, flavours) : [];

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-[7px] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header — matches Add Product modal */}
        <div className="flex shrink-0 items-center justify-between bg-black px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 ring-1 ring-white/15">
              <Gift className="h-5 w-5 text-white" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">{deal.name}</h3>
              <p className="text-xs text-gray-300">
                Till preview ·{' '}
                {choiceCount === 0
                  ? 'Confirm deal contents'
                  : choiceCount > 1
                    ? `Make ${choiceCount} selections`
                    : 'Make a selection'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-300 transition-colors hover:bg-white/10 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {/* Deal contents list */}
          <div className="space-y-2">
            <label className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
              Deal includes
            </label>
            <DealIncludes items={deal.items} />
          </div>

          {/* Choice pickers, one per at-till selection the deal defines */}
          {slots.map((slot, i) => {
            const sameLabelCount = slots.filter((s) => s.label === slot.label).length;
            const ordinal =
              sameLabelCount > 1
                ? slots.slice(0, i + 1).filter((s) => s.label === slot.label).length
                : 0;
            return (
              <div key={i} className="space-y-2">
                <label className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  {`${slot.label}${ordinal ? ` ${ordinal}` : ''}`}
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {slot.options.map((option) => {
                    const selected = flavours[i] === option;
                    return (
                      <button
                        key={option}
                        onClick={() => {
                          const next = [...flavours];
                          next[i] = option;
                          setFlavours(next);
                        }}
                        className={`rounded-[7px] border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                          selected
                            ? 'border-black bg-black text-white'
                            : 'border-gray-200 bg-white text-gray-900 hover:border-gray-400'
                        }`}
                      >
                        {option}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Resulting order lines — exactly what the till would add */}
          {allSelected && (
            <div className="space-y-2">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                Order lines at the till
              </label>
              <div className="rounded-[7px] border border-gray-200 bg-gray-50 p-3">
                <ul className="space-y-1.5">
                  {lines.map((line, idx) => (
                    <li key={idx} className="text-sm font-semibold text-gray-900">
                      {line}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>

        {/* Footer — preview only, no order placed */}
        <div className="shrink-0 border-t border-gray-100 p-4">
          <button
            onClick={onClose}
            disabled={choiceCount > 0 && !allSelected}
            className="flex w-full items-center justify-center rounded-[7px] bg-black px-4 py-3 text-sm font-bold text-white transition-colors hover:bg-gray-800 disabled:cursor-not-allowed disabled:bg-gray-300"
          >
            {choiceCount > 0 && !allSelected ? 'Make selections to preview' : `Done · ${getCurrency().symbol} ${deal.price}`}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------- Choice config ------------------------------- */

// Per-item panel shown when an item is a "choice". Lets the admin set an
// optional size and where the options come from — either a set of product
// categories (e.g. "regular pizza", "drinks") or a custom comma-separated list.
// This is what makes the deal logic generic: nothing here is pizza-specific.
function ChoiceConfig({
  item,
  onPatch,
}: {
  item: DealItem;
  onPatch: (patch: Partial<DealItem>) => void;
}) {
  const [mode, setMode] = useState<'category' | 'custom'>(
    item.options && item.options.length ? 'custom' : 'category',
  );

  // Every product category available to source choice options from, derived
  // LIVE from the shared catalog (Active products only, deals excluded) — so a
  // category or product the admin just added on the Catalog screens shows up
  // here, and a deactivated one drops out, with no redeploy. Subscribing to the
  // catalog also re-renders this panel whenever the catalog changes.
  const catalog = usePosCatalogProducts();
  const categoryOptions = useMemo(
    () =>
      Array.from(
        new Set(
          catalog.filter((p) => p.status === 'Active').map((p) => p.category),
        ),
      )
        .filter((c) => c !== 'deals')
        .sort(),
    [catalog],
  );

  const resolved = optionsForItem(item);

  // Sizes are STRICTLY variant-driven and only surface when the chosen products
  // actually have variants: pizzas -> Small/Medium/Large/X-Large, pasta -> F1/F2,
  // wings -> 5/10 piece, fries -> Half/Full. Categories whose products have no
  // variants (burgers, shawarmas, single-portion items) get NO size control at
  // all — they're simply a list of products the cashier picks from. There is no
  // generic S/M/L/XL fallback, so a size never appears for a product that can't
  // have one. A size already saved on the item is kept selectable so editing an
  // existing deal never silently loses it.
  const derivedSizes = mode === 'category' ? variantLabelsForCategories(item.optionCategories ?? []) : [];
  const sizeOptions =
    item.size && !derivedSizes.includes(item.size) ? [item.size, ...derivedSizes] : derivedSizes;
  const showSize = sizeOptions.length > 0;

  // All products available across the currently-selected categories, and the
  // active selection. The selection mirrors the till: it's the exact list the
  // cashier gets to choose from. `optionProducts` is tri-state:
  //   • undefined → legacy/seed "all" (shown as everything selected).
  //   • []        → explicitly nothing selected yet (new deals start here).
  //   • [names]   → exactly those products.
  const categoryProducts = productsForCategories(item.optionCategories ?? []);
  const explicit = item.optionProducts !== undefined;
  // What reads as selected in the grid. Legacy "all" (undefined) shows every
  // product as selected so editing a shipped deal doesn't silently drop items.
  const selected = explicit ? (item.optionProducts as string[]) : categoryProducts;

  const toggleCategory = (cat: string) => {
    const current = item.optionCategories ?? [];
    const adding = !current.includes(cat);
    const next = adding ? [...current, cat] : current.filter((c) => c !== cat);
    // Keep the size tag consistent with the new variant type. The size is only
    // kept if it's a real variant of the newly-selected categories; otherwise
    // it's dropped — including when the categories have no variants at all, so a
    // size never lingers on a product type that can't have one.
    const variants = variantLabelsForCategories(next);
    const size = item.size && variants.includes(item.size) ? item.size : undefined;
    // Products are chosen explicitly. Start a brand-new selection empty (nothing
    // preselected). When a category is added to an existing explicit selection,
    // keep what's already picked; when one is removed, prune products that no
    // longer belong. Legacy "all" (undefined) stays all until the admin edits it.
    const stillValid = productsForCategories(next);
    let optionProducts: string[] | undefined;
    if (!next.length) {
      optionProducts = undefined; // no categories -> nothing to whitelist
    } else if (explicit) {
      optionProducts = (item.optionProducts as string[]).filter((p) => stillValid.includes(p));
    } else if (adding && !current.length) {
      optionProducts = []; // first category on a fresh choice -> start empty
    } else {
      optionProducts = undefined; // leave legacy "all" untouched
    }
    onPatch({ optionCategories: next, options: undefined, optionProducts, size });
  };

  // Toggle one product in the selection. The stored list is always explicit
  // (even empty) so what the admin picks is exactly what the till offers — no
  // silent "select all" behaviour.
  const toggleProduct = (name: string) => {
    const base = explicit ? (item.optionProducts as string[]) : categoryProducts;
    const next = base.includes(name) ? base.filter((p) => p !== name) : [...base, name];
    onPatch({ optionProducts: next });
  };

  const setCustom = (text: string) => {
    const opts = text.split(',').map((s) => s.trim()).filter(Boolean);
    onPatch({ options: opts.length ? opts : undefined, optionCategories: undefined, optionProducts: undefined });
  };

  // Which category's size dropdown is currently open (one at a time), mirroring
  // the cashier screen's attached dropdown behaviour.
  const [openSizeCat, setOpenSizeCat] = useState<string | null>(null);

  // Horizontal category scroller, mirroring the cashier screen's category tabs.
  const categoryScrollRef = useRef<HTMLDivElement>(null);
  const scrollCategories = (direction: 'left' | 'right') => {
    const el = categoryScrollRef.current;
    if (!el) return;
    el.scrollTo({ left: el.scrollLeft + (direction === 'left' ? -180 : 180), behavior: 'smooth' });
  };

  return (
    <div className="w-full divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white shadow-sm">
      {mode === 'category' ? (
        <div className="space-y-3 p-3">
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => scrollCategories('left')}
                className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg border border-black bg-black text-white transition-all hover:bg-gray-900 active:scale-95"
                aria-label="Scroll categories left"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <div
                ref={categoryScrollRef}
                className="scrollbar-hide flex flex-1 gap-1.5 overflow-x-auto"
                style={{ scrollBehavior: 'smooth', scrollbarWidth: 'none', msOverflowStyle: 'none' }}
              >
                {categoryOptions.map((cat) => {
                  const on = (item.optionCategories ?? []).includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => toggleCategory(cat)}
                      className={`flex-shrink-0 whitespace-nowrap rounded-lg border px-2.5 py-1 text-[11px] font-semibold capitalize transition-colors ${
                        on
                          ? 'border-black bg-black text-white'
                          : 'border-gray-200 bg-white text-gray-700 hover:border-gray-400'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() => scrollCategories('right')}
                className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-lg border border-black bg-black text-white transition-all hover:bg-gray-900 active:scale-95"
                aria-label="Scroll categories right"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* After a category is chosen, pick exactly which of its products the
              cashier gets to choose from at the till. Same grid-picker logic as
              the till's deal modal, and nothing is preselected — the admin taps
              in each product that should be offered. */}
          {categoryProducts.length > 0 && (
            <div className="space-y-2 rounded-lg bg-gray-50 p-2.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                  Products offered
                  <span className="rounded-full bg-gray-200 px-1.5 py-0.5 text-[10px] font-semibold normal-case tracking-normal text-gray-600">
                    {`${selected.length}/${categoryProducts.length}`}
                  </span>
                </span>
              </div>
              {/* Products are clustered by their category: each selected
                  category shows its name, then only its own products grid, so
                  multiple categories read as distinct groups instead of one
                  mixed list. Selection logic is unchanged. */}
              <div className="space-y-2.5">
                {categoryOptions.filter((cat) =>
                  (item.optionCategories ?? []).includes(cat),
                ).map((cat) => {
                  const catProducts = productsForCategories([cat]);
                  if (!catProducts.length) return null;
                  const catSelected = catProducts.filter((n) => selected.includes(n)).length;
                  // Size options are variant-driven: only categories whose
                  // products actually have variants (e.g. Pizza, Pasta) get an
                  // inline size picker in front of the header. Categories without
                  // variants render the header exactly as before.
                  const catVariants = variantLabelsForCategories([cat]);
                  return (
                    <div key={cat} className="space-y-1.5">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-bold capitalize text-gray-700">{cat}</span>
                        <span className="h-px flex-1 bg-gray-200" />
                        <span className="text-[10px] font-semibold text-gray-400">
                          {`${catSelected}/${catProducts.length}`}
                        </span>
                        {catVariants.length > 0 && (
                          <div className="relative">
                            <button
                              type="button"
                              onClick={() =>
                                setOpenSizeCat((c) => (c === cat ? null : cat))
                              }
                              className="flex min-w-[72px] items-center justify-between gap-1 whitespace-nowrap rounded-lg border border-black bg-black px-2 py-1 text-[10px] font-bold text-white transition-colors hover:bg-gray-800"
                            >
                              <span>{item.size ?? 'Any size'}</span>
                              <ChevronDown className="h-3 w-3 flex-shrink-0 text-white" />
                            </button>
                            {openSizeCat === cat && (
                              <div className="absolute right-0 top-full z-50 mt-1 min-w-[72px] rounded-lg border border-gray-300 bg-white shadow-lg">
                                <button
                                  type="button"
                                  onClick={() => {
                                    onPatch({ size: undefined });
                                    setOpenSizeCat(null);
                                  }}
                                  className="w-full px-2.5 py-1.5 text-left text-[10px] font-semibold text-gray-500 hover:bg-gray-100"
                                >
                                  Any size
                                </button>
                                {catVariants.map((sz) => (
                                  <button
                                    key={sz}
                                    type="button"
                                    onClick={() => {
                                      onPatch({ size: sz });
                                      setOpenSizeCat(null);
                                    }}
                                    className={`w-full px-2.5 py-1.5 text-left text-[10px] font-semibold hover:bg-gray-100 ${
                                      item.size === sz ? 'text-black' : 'text-gray-700'
                                    }`}
                                  >
                                    {sz}
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                        {catProducts.map((name) => {
                          const on = selected.includes(name);
                          return (
                            <button
                              key={name}
                              type="button"
                              onClick={() => toggleProduct(name)}
                              className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold transition-colors ${
                                on
                                  ? 'border-black bg-black text-white'
                                  : 'border-gray-200 bg-white text-gray-900 hover:border-gray-400'
                              }`}
                            >
                              {name}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-gray-400">
                {selected.length === 0
                  ? 'Tap the products the cashier can choose from.'
                  : `Cashier picks from ${selected.length}${showSize ? ' · size chosen above' : ''}.`}
              </p>
            </div>
          )}
        </div>
      ) : (
        <div className="p-3">
          <input
            key="custom"
            defaultValue={(item.options ?? []).join(', ')}
            onChange={(e) => setCustom(e.target.value)}
            placeholder="Comma-separated options, e.g. Coke, Sprite, Fanta"
            className="w-full rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-sm text-gray-900 outline-none transition-colors focus:border-gray-400 focus:bg-white"
          />
        </div>
      )}

      <p className="flex items-center gap-1.5 px-3 py-2 text-[11px] font-medium text-gray-400">
        {resolved.length ? `Cashier picks 1 of ${resolved.length}` : 'No options yet.'}
      </p>
    </div>
  );
}

/* ----------------------------- Delete confirm ----------------------------- */

function DeleteConfirm({
  deal,
  onCancel,
  onConfirm,
}: {
  deal: PosDeal;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4" onClick={onCancel}>
      <div
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-[7px] bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-black px-4 py-3">
          <h3 className="text-sm font-bold text-white">Delete deal</h3>
        </div>
        <div className="space-y-1 p-4">
          <p className="text-sm text-gray-900">
            Remove <span className="font-semibold">{deal.name}</span> from the till?
          </p>
          <p className="text-xs text-gray-500">This deal will stop selling at the cashier immediately.</p>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-gray-100 p-4">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-[7px] border border-gray-200 px-4 py-2 text-sm font-semibold text-gray-700 transition-colors hover:border-gray-400"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="rounded-[7px] bg-red-600 px-4 py-2 text-sm font-bold text-white transition-colors hover:bg-red-700"
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}
