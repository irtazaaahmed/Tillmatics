'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

import { useMemo, useState, useTransition, type ReactNode } from 'react';
import { FloatingSelect } from '@/components/cashier/floating-select';
import { Percent, Tag, Package, Gift, RefreshCw, Edit3, Plus, Search } from 'lucide-react';
import { StatCard, currency } from '@/components/reports/report-ui';
import { Panel } from '@/components/shared/module-ui';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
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

  const pricingFilter = (
    <div className="w-full shrink-0 sm:w-48">
      <FloatingSelect
        value={tab}
        placeholder="Pricing type"
        ariaLabel="Pricing type"
        options={PRICING_TABS.map((item) => ({ value: item.key, label: item.label }))}
        onChange={(value) => startTransition(() => setTab(value as PricingTab))}
        hideCheck
        liveOrdersTrigger
      />
    </div>
  );

  return (
    <div className="dashboard-subpage flex h-full min-h-0 min-w-0 flex-col gap-3">
      <div className="grid w-full shrink-0 grid-cols-2 gap-3 lg:grid-cols-5">
        {kpis.map((c) => (
          <StatCard key={c.label} {...c} />
        ))}
      </div>

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex min-h-0 w-full flex-1 flex-col">
          {tab === 'products' && <ProductPrices products={products} pricingFilter={pricingFilter} />}
          {tab === 'variants' && <VariantPrices products={products} pricingFilter={pricingFilter} />}
          {tab === 'deals' && <DealPrices deals={deals} pricingFilter={pricingFilter} />}
          {tab === 'rules' && (
            <div className="flex min-h-0 flex-1 flex-col gap-3">
              <div className="shrink-0 rounded-xl border border-border bg-card p-3 shadow-sm">{pricingFilter}</div>
              <PriceRulesPlaceholder />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================== Product Prices ============================== */

function ProductPrices({ products, pricingFilter }: { products: ReturnType<typeof usePosCatalogProducts>; pricingFilter: ReactNode }) {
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
    <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3 shadow-sm">
          <div className="relative min-w-0 flex-1 basis-56">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search products..."
              className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 outline-none transition-colors focus:border-gray-400"
            />
          </div>
          <SubtabFilters>
{pricingFilter}
</SubtabFilters>
          <span className="text-xs font-semibold text-gray-500">
            {visible.length} of {products.length} products
          </span>
        </div>
    <Panel
      className="min-h-0 flex-1"
      bodyClassName="flex min-h-0 flex-col"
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
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table data-erp-table="true" className={`w-full min-w-[720px] border-collapse text-sm${visible.length === 0 ? ' h-full' : ''}`}>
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
                  <td colSpan={8} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No products match your search." />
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
                          <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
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
    </div>
  );
}

/* ============================== Variant Prices ============================== */

function VariantPrices({ products, pricingFilter }: { products: ReturnType<typeof usePosCatalogProducts>; pricingFilter: ReactNode }) {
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
    <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3 shadow-sm">
          <div className="relative min-w-0 flex-1 basis-56">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search variants..."
              className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 outline-none transition-colors focus:border-gray-400"
            />
          </div>
          <SubtabFilters>
{pricingFilter}
</SubtabFilters>
          <span className="text-xs font-semibold text-gray-500">
            {rows.length} variant prices
          </span>
        </div>
    <Panel
      className="min-h-0 flex-1"
      bodyClassName="flex min-h-0 flex-col"
      title="Variant Prices"
      subtitle="Set per-variant (size / portion / option) prices for products with variants"
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table data-erp-table="true" className={`w-full min-w-[720px] border-collapse text-sm${rows.length === 0 ? ' h-full' : ''}`}>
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
                  <td colSpan={5} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No variant prices match your search." />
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
                          <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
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
    </div>
  );
}

/* ============================== Deal Prices ============================== */

function DealPrices({ deals, pricingFilter }: { deals: ReturnType<typeof usePosDeals>; pricingFilter: ReactNode }) {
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
    <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3 shadow-sm">
          <div className="relative min-w-0 flex-1 basis-56">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search deals..."
              className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 outline-none transition-colors focus:border-gray-400"
            />
          </div>
          <SubtabFilters>
{pricingFilter}
</SubtabFilters>
          <span className="text-xs font-semibold text-gray-500">
            {visible.length} of {deals.length} deals
          </span>
        </div>
    <Panel
      className="min-h-0 flex-1"
      bodyClassName="flex min-h-0 flex-col"
    >
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table data-erp-table="true" className={`w-full min-w-[720px] border-collapse text-sm${visible.length === 0 ? ' h-full' : ''}`}>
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
                  <td colSpan={4} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No deals match your search." />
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
                        <img src="/icons/edit.png" alt="" aria-hidden="true" className="h-[15px] w-[15px]" />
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
    </div>
  );
}

/* ============================== Price Rules ============================== */

function PriceRulesPlaceholder() {
  return (
    <Panel
      className="min-h-0 flex-1"
      bodyClassName="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-12 text-center"
      title="Price Rules"
      subtitle="Scheduled discounts, happy-hour pricing and rule-based price adjustments"

    >
      <RefreshCw className="mb-4 h-10 w-10 text-muted-foreground" />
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
      className="w-28 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs font-medium tabular-nums text-foreground outline-none transition-colors hover:border-foreground/30 focus:border-foreground focus:bg-background focus:ring-1 focus:ring-foreground"
    />
  );
}
