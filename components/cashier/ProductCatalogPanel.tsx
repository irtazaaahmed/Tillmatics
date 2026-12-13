'use client';

import React from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { getCurrency } from '@/lib/pos-store';
import type { Product } from '@/components/cashier/cashier-types';

interface ProductCatalogPanelProps {
    searchInputRef: React.RefObject<HTMLInputElement | null>;
    categoryScrollRef: React.RefObject<HTMLDivElement | null>;
    searchQuery: string;
    onSearchChange: (q: string) => void;
    categories: string[];
    selectedCategory: string;
    onSelectCategory: (cat: string) => void;
    onScrollCategories: (dir: 'left' | 'right') => void;
    filteredProducts: Product[];
    favorites?: Product[];
    onSearchEnter?: () => void;
    outOfStockProductIds: Set<number>;
    productColumns: number;
    finalScale: number;
    onProductClick: (product: Product) => void;
}

export const ProductCatalogPanel = React.memo(function ProductCatalogPanel({
    searchInputRef,
    categoryScrollRef,
    searchQuery,
    onSearchChange,
    categories,
    selectedCategory,
    onSelectCategory,
    onScrollCategories,
    filteredProducts,
    favorites,
    onSearchEnter,
    outOfStockProductIds,
    productColumns,
    finalScale,
    onProductClick,
}: ProductCatalogPanelProps) {
    const currencySymbol = getCurrency().symbol;

    return (
        <div className="flex-1 min-w-0 min-h-[55vh] lg:min-h-0 flex flex-col bg-white rounded-lg border border-gray-200 overflow-hidden">
            {/* Search Bar */}
            <div className="p-3" style={{ zoom: 0.93 }}>
                <div className="flex gap-1.5 mb-3 items-center border border-gray-300 px-3 py-2 focus-within:border-gray-400 rounded-lg transition-colors">
                    <Search className="w-4 h-4 text-gray-400" />
                    <input
                        ref={searchInputRef}
                        type="text"
                        placeholder="Search products... (Press '/' to focus)"
                        value={searchQuery}
                        onChange={(e) => onSearchChange(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') onSearchEnter?.(); }}
                        className="flex-1 text-sm focus:outline-none bg-transparent"
                    />
                </div>

                {/* Category Tabs with Horizontal Scroll */}
                <div className="flex items-center gap-2">
                    <button
                        onClick={() => onScrollCategories('left')}
                        className="flex-shrink-0 w-8 h-8 rounded-lg bg-black hover:bg-gray-900 border border-black shadow-sm flex items-center justify-center transition-all hover:shadow-md active:scale-95"
                    >
                        <ChevronLeft className="w-4 h-4 text-white" />
                    </button>

                    <div
                        ref={categoryScrollRef}
                        className="overflow-x-auto flex gap-2 scrollbar-hide flex-1"
                        style={{ scrollBehavior: 'smooth', scrollbarWidth: 'none', msOverflowStyle: 'none' }}
                    >
                        {categories.map((cat) => (
                            <button
                                key={cat}
                                onClick={() => onSelectCategory(cat)}
                                className={`px-3 py-2 text-xs font-medium whitespace-nowrap transition-all flex-shrink-0 border rounded-lg ${selectedCategory === cat
                                    ? 'bg-black text-white border-black shadow-md'
                                    : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50 hover:border-gray-400'
                                    }`}
                            >
                                {cat === 'Deals' ? '% ' + cat : cat}
                            </button>
                        ))}
                    </div>

                    <button
                        onClick={() => onScrollCategories('right')}
                        className="flex-shrink-0 w-8 h-8 rounded-lg bg-black hover:bg-gray-900 border border-black shadow-sm flex items-center justify-center transition-all hover:shadow-md active:scale-95"
                    >
                        <ChevronRight className="w-4 h-4 text-white" />
                    </button>
                </div>
            </div>

            {favorites && favorites.length > 0 && (
                <div className="px-3 pb-1 flex flex-wrap gap-1.5">
                    <span className="text-[10px] font-bold uppercase text-gray-400 self-center">Favorites</span>
                    {favorites.map((p) => (
                        <button key={p.id} type="button" onClick={() => onProductClick(p)} className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 transition-colors">
                            {p.name} · {currencySymbol} {p.price}
                        </button>
                    ))}
                </div>
            )}

            {/* Products Grid — counter-scales .access-root zoom so card & content sizes match Catalog Products 1:1 */}
            <div
                className="flex-1 overflow-y-auto p-3 scrollbar-hide"
                style={{ scrollbarWidth: 'none', msOverflowStyle: 'none', zoom: 1 / finalScale }}
            >
                <div
                    className="grid gap-x-[7px] gap-y-11 pt-12"
                    style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}
                >
                    {filteredProducts.length === 0 && (
                        <div className="col-span-full flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-gray-300 bg-white/60 px-6 py-12 text-center">
                            <p className="text-sm font-bold text-gray-800">No menu items yet</p>
                            <p className="max-w-sm text-xs text-gray-500">
                                This till sells what you enter in Catalog → Products and Catalog → Combos. Saved items appear here right away.
                            </p>
                        </div>
                    )}
                    {filteredProducts.map((product) => (
                        <button
                            key={product.id}
                            onClick={() => onProductClick(product)}
                            className="group relative text-white text-left transition-transform duration-300 ease-out scale-[0.98] active:translate-y-0 active:scale-[0.93]"
                        >
                            <div className="relative h-[9.5rem]">
                                {outOfStockProductIds.has(product.id) && (
                                    <span className="pointer-events-none absolute right-2 top-[44px] z-10 rounded bg-red-600/95 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white shadow">
                                        Out of Stock
                                    </span>
                                )}
                                <svg
                                    viewBox="0 0 280 152"
                                    preserveAspectRatio="none"
                                    shapeRendering="geometricPrecision"
                                    className="absolute inset-0 h-full w-full drop-shadow-[0_12px_34px_rgba(0,0,0,0.22)]"
                                >
                                    <defs>
                                        <linearGradient id={`card-grad-${product.id}`} x1="0" y1="0" x2="0" y2="1">
                                            <stop offset="0%" stopColor="#232323" />
                                            <stop offset="55%" stopColor="#161616" />
                                            <stop offset="100%" stopColor="#0c0c0c" />
                                        </linearGradient>
                                    </defs>
                                    <path
                                        d="M 15.9,17.6 L 264.1,42.4 Q 280,44 280,60 L 280,136 Q 280,152 264,152 L 16,152 Q 0,152 0,136 L 0,32 Q 0,16 15.9,17.6 Z"
                                        fill={`url(#card-grad-${product.id})`}
                                        stroke="rgba(255,255,255,0.08)"
                                        strokeWidth="1"
                                    />
                                </svg>
                                <img
                                    src={product.image ?? `/products/p${product.id}.png?v=11`}
                                    alt={product.name}
                                    loading="lazy"
                                    decoding="async"
                                    onError={(e) => {
                                        const img = e.currentTarget;
                                        if (product.category === 'deals' && !img.dataset.fallback) {
                                            img.dataset.fallback = '1';
                                            img.src = '/products/p41.png?v=11';
                                        }
                                    }}
                                    className={`pointer-events-none absolute object-contain drop-shadow-[0_10px_20px_rgba(0,0,0,0.35)] ${product.id === 40
                                        ? '-left-[1.5rem] -top-[3.9rem] h-[10rem] w-[10rem]'
                                        : product.category === 'deals'
                                            ? 'left-[0.5rem] -top-[3.15rem] h-[8.6rem] w-[8.6rem]'
                                            : 'left-0 -top-[3.15rem] h-[8.6rem] w-[8.6rem]'
                                        }`}
                                />
                                <div className="absolute bottom-3 left-3 right-[44px] flex flex-col gap-1">
                                    <div className="flex min-h-[18px] items-start">
                                        <span
                                            className="w-full line-clamp-2 text-[14px] font-bold leading-[1.15] tracking-tight text-white"
                                        >
                                            {product.name}
                                        </span>
                                    </div>
                                    <div className="flex h-[28px]">
                                        <span className="text-[10px] leading-snug text-white/55 line-clamp-2 text-pretty">
                                            {product.description ?? ''}
                                        </span>
                                    </div>
                                </div>
                                <div className="absolute bottom-1 right-1 flex flex-col items-center gap-1">
                                    <div className="relative">
                                        <div className="rounded-[3px] bg-white px-2 py-[3px] text-[10px] font-bold tracking-tight text-neutral-900 whitespace-nowrap shadow-[0_2px_8px_rgba(0,0,0,0.45)]">
                                            {currencySymbol} {product.price}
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
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
});

