'use client';

import { useMemo, useState, useTransition } from 'react';
import { Percent, Tag, Package, Gift, RefreshCw, Edit3, Plus, Search } from 'lucide-react';
import { Panel, StatCard, currency } from '@/components/reports/report-ui';
import { StatusBadge } from '@/components/operations/operations-ui';
import {
  usePosCatalogProducts,
  updateCatalogProduct,
} from '@/lib/pos-products';
import { usePosDeals, updateDeal } from '@/lib/pos-deals';

const PRICING_TABS = [
  { key: 'products', label: 'Product Prices', icon: Tag },
  { key: 'variants', label: 'Variant Prices', icon: Package },
  { key: 'deals', label: 'Deal Prices', icon: Gift },
  { key: 'rules', label: 'Price Rules', icon: Percent },
] as const;

type PricingTab = (typeof PRICING_TABS)[number]['key'];

export default function PricingRules() {
  const [tab, setTab] = useState<PricingTab>('products');
  const [, startTransition] = useTransition();

  const products = usePosCatalogProducts();
  const deals = usePosDeals();

  const stats = useMemo(() => {
    const activeProducts = products.filter((p) => p.status === 'Active');
    const avgPrice =
      activeProducts.length > 0
        ? activeProducts.reduce((sum, p) => sum + p.price, 0) / activeProducts.length
        : 0;
    const totalVariants = products.reduce((sum, p) => sum + p.variants.length, 0);
    return {
      products: products.length,
      active: activeProducts.length,
      variants: totalVariants,
      deals: deals.length,
      avgPrice,
    };
  }, [products, deals]);

  const kpis = [
    {
      label: 'Catalog Products',
      value: String(stats.products),
      delta: '',
      positive: true,
      hint: 'Products with a base price',
      icon: Tag,
    },
    {
      label: 'Active',
      value: String(stats.active),
      delta: '',
      positive: true,
      hint: 'Selling at the till now',
      icon: Tag,
    },
    {
      label: 'Price Variants',
      value: String(stats.variants),
      delta: '',
      positive: true,
      hint: 'Size / portion / F-option prices',
      icon: Package,
    },
    {
      label: 'Combos & Deals',
      value: String(stats.deals),
      delta: '',
      positive: true,
      hint: 'Bundle prices on the till',
      icon: Gift,
    },
    {
      label: 'Avg Product Price',
      value: currency(stats.avgPrice),
      delta: '',
      positive: true,
      hint: 'Across active catalog products',
      icon: Percent,
    },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      <div className="grid w-full shrink-0 grid-cols-2 gap-2 lg:grid-cols-5">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      <div className="sticky top-0 z-20 border-b border-gray-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex w-full max-w-[1280px] flex-wrap gap-x-1 gap-y-0.5 px-4 py-1 sm:px-6 lg:px-8">
          {PRICING_TABS.map((t) => {
            const Icon = t.icon;
            const active = tab === t.key;
            return (
              <button
                key={t.key}
                data-active={active}
                onClick={() => startTransition(() => setTab(t.key))}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-[13px] font-semibold transition-colors duration-150 ${
                  active
                    ? 'border-gray-900 bg-gray-900 text-white'
                    : 'border-transparent text-gray-500 hover:bg-gray-100 hover:text-gray-900'
                }`}
              >
                <Icon size={16} />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 sm:px-6 lg:px-8">
        <div className="mx-auto w-full max-w-[1280px]">
          {tab === 'products' && <ProductPrices products={products} />}
          {tab === 'variants' && <VariantPrices products={products} />}
          {tab === 'deals' && <DealPrices deals={deals} />}
          {tab === 'rules' && <PriceRulesPlaceholder />}
        </div>
      </div>
    </div>
  );
}

/* ============================== Product Prices ============================== */

function ProductPrices({ products }: { products: ReturnType<typeof usePosCatalogProducts> }) {
  const [query, setQuery] = useState('');

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q),
    );
  }, [products, query]);

  return (
    <Panel
      title="Product Prices"
      subtitle="Set the base price and cost for every catalog product"
      action={
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent('pos:new-product'))}
          className="flex items-center gap-1.5 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-black shadow-sm transition-colors hover:bg-gray-100"
        >
          <Plus className="h-4 w-4" /> New Product
        </button>
      }
    >
      <div className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-200 bg-gray-50 px-4 py-2 flex items-center justify-between">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 text-gray-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search products..."
              className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 outline-none transition-colors focus:border-gray-400"
            />
          </div>
          <span className="text-xs font-semibold text-gray-500">
            {visible.length} of {products.length} products
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm [&_td]:!text-center [&_th]:!text-center">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Base Price</th>
                <th className="px-4 py-3">Cost</th>
                <th className="px-4 py-3">Margin</th>
                <th className="px-4 py-3">Variants</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-sm text-gray-500">
                    No products match your search.
                  </td>
                </tr>
              ) : (
                visible.map((p) => {
                  const margin =
                    p.price > 0
                      ? Math.round(((p.price - p.cost) / p.price) * 100)
                      : 0;
                  return (
                    <tr
                      key={p.id}
                      className="border-b border-gray-100 hover:bg-gray-50 group"
                    >
                      <td className="px-4 py-3 text-left">
                        <p className="font-semibold text-gray-900">{p.name}</p>
                        <p className="text-[11px] text-gray-500">{p.id}</p>
                      </td>
                      <td className="px-4 py-3 text-gray-700">{p.category}</td>
                      <td className="px-4 py-3">
                        <PriceInput
                          value={p.price}
                          onChange={(v) =>
                            updateCatalogProduct({ ...p, price: v })
                          }
                        />
                      </td>
                      <td className="px-4 py-3">
                        <PriceInput
                          value={p.cost}
                          onChange={(v) => updateCatalogProduct({ ...p, cost: v })}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`font-semibold text-xs ${
                            margin >= 40
                              ? 'text-emerald-600'
                              : margin >= 20
                                ? 'text-amber-600'
                                : 'text-red-600'
                          }`}
                        >
                          {margin}%
                        </span>
                      </td>
                      <td className="px-4 py-3 text-gray-700">
                        {p.variants.length || '—'}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge
                          label={p.status}
                          tone={p.status === 'Active' ? 'success' : 'neutral'}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() =>
                            window.dispatchEvent(
                              new CustomEvent('pos:edit-product', {
                                detail: p,
                              }),
                            )
                          }
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 text-gray-600 transition-colors hover:border-gray-400 hover:text-gray-900"
                          aria-label={`Edit ${p.name}`}
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Panel>
  );
}

/* ============================== Variant Prices ============================== */

function VariantPrices({ products }: { products: ReturnType<typeof usePosCatalogProducts> }) {
  const [query, setQuery] = useState('');

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list: {
      productId: string;
      productName: string;
      category: string;
      variantLabel: string;
      variantPrice: number;
    }[] = [];
    for (const p of products) {
      if (p.variants.length === 0) continue;
      for (const v of p.variants) {
        if (q && !p.name.toLowerCase().includes(q) && !v.label.toLowerCase().includes(q)) continue;
        list.push({
          productId: p.id,
          productName: p.name,
          category: p.category,
          variantLabel: v.label,
          variantPrice: v.price,
        });
      }
    }
    return list;
  }, [products, query]);

  return (
    <Panel
      title="Variant Prices"
      subtitle="Set per-variant (size / portion / option) prices for products with variants"
    >
      <div className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-200 bg-gray-50 px-4 py-2 flex items-center justify-between">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 text-gray-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search variants..."
              className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 outline-none transition-colors focus:border-gray-400"
            />
          </div>
          <span className="text-xs font-semibold text-gray-500">
            {rows.length} variant prices
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm [&_td]:!text-center [&_th]:!text-center">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                <th className="px-4 py-3">Product</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Variant</th>
                <th className="px-4 py-3">Price</th>
                <th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-sm text-gray-500">
                    No variant prices match your search.
                  </td>
                </tr>
              ) : (
                rows.map((r, i) => {
                  const product = products.find((p) => p.id === r.productId)!;
                  return (
                    <tr
                      key={`${r.productId}-${i}`}
                      className="border-b border-gray-100 hover:bg-gray-50 group"
                    >
                      <td className="px-4 py-3 text-left">
                        <p className="font-semibold text-gray-900">{r.productName}</p>
                        <p className="text-[11px] text-gray-500">{product.id}</p>
                      </td>
                      <td className="px-4 py-3 text-gray-700">{r.category}</td>
                      <td className="px-4 py-3 font-semibold text-gray-900">
                        {r.variantLabel}
                      </td>
                      <td className="px-4 py-3">
                        <PriceInput
                          value={r.variantPrice}
                          onChange={(v) => {
                            const next = product.variants.map((vv) =>
                              vv.label === r.variantLabel ? { ...vv, price: v } : vv,
                            );
                            updateCatalogProduct({ ...product, variants: next });
                          }}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() =>
                            window.dispatchEvent(
                              new CustomEvent('pos:edit-product', {
                                detail: product,
                              }),
                            )
                          }
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 text-gray-600 transition-colors hover:border-gray-400 hover:text-gray-900"
                          aria-label={`Edit ${r.productName}`}
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Panel>
  );
}

/* ============================== Deal Prices ============================== */

function DealPrices({ deals }: { deals: ReturnType<typeof usePosDeals> }) {
  const [query, setQuery] = useState('');

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return deals.filter(
      (d) =>
        !q ||
        d.name.toLowerCase().includes(q) ||
        d.items.some((i) => i.label.toLowerCase().includes(q)),
    );
  }, [deals, query]);

  return (
    <Panel
      title="Deal Prices"
      subtitle="Set prices for combos and deals sold at the till"
    >
      <div className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-200 bg-gray-50 px-4 py-2 flex items-center justify-between">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 text-gray-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search deals..."
              className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 outline-none transition-colors focus:border-gray-400"
            />
          </div>
          <span className="text-xs font-semibold text-gray-500">
            {visible.length} of {deals.length} deals
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm [&_td]:!text-center [&_th]:!text-center">
            <thead>
              <tr className="border-b border-gray-200 bg-black text-left text-xs font-bold uppercase tracking-wide text-gray-100">
                <th className="px-4 py-3">Deal</th>
                <th className="px-4 py-3">Contents</th>
                <th className="px-4 py-3">Price</th>
                <th className="px-4 py-3">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {visible.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-sm text-gray-500">
                    No deals match your search.
                  </td>
                </tr>
              ) : (
                visible.map((d) => (
                  <tr
                    key={d.id}
                    className="border-b border-gray-100 hover:bg-gray-50 group"
                  >
                    <td className="px-4 py-3 text-left">
                      <p className="font-semibold text-gray-900">{d.name}</p>
                      <p className="text-[11px] text-gray-500">{d.code}</p>
                    </td>
                    <td className="px-4 py-3 text-left text-gray-700">
                      {d.items
                        .map((i) => `${i.qty} × ${i.label}`)
                        .join(', ')}
                    </td>
                    <td className="px-4 py-3">
                      <PriceInput
                        value={d.price}
                        onChange={(v) =>
                          updateDeal(d.id, { ...d, price: v })
                        }
                      />
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() =>
                          window.dispatchEvent(
                            new CustomEvent('pos:edit-deal', { detail: d }),
                          )
                        }
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-gray-200 text-gray-600 transition-colors hover:border-gray-400 hover:text-gray-900"
                        aria-label={`Edit ${d.name}`}
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Panel>
  );
}

/* ============================== Price Rules ============================== */

function PriceRulesPlaceholder() {
  return (
    <Panel
      title="Price Rules"
      subtitle="Scheduled discounts, happy-hour pricing and rule-based price adjustments"
      bare
      className="min-h-[400px] flex flex-col items-center justify-center text-center"
    >
      <RefreshCw className="h-12 w-12 text-gray-300 mb-3" />
      <h3 className="text-base font-bold text-gray-900">Price Rules</h3>
      <p className="mt-1 text-sm text-gray-500">
        Coming soon — schedule time-based discounts and rule-driven price changes.
      </p>
    </Panel>
  );
}

/* ============================== Shared pieces ============================== */

function PriceInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <input
      type="number"
      min={0}
      step={0.01}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-[110px] rounded-lg border border-gray-200 bg-gray-50 px-2.5 py-1.5 text-sm text-gray-900 outline-none focus:border-gray-400 focus:bg-white"
    />
  );
}
