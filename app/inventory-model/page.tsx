import type { Metadata } from 'next';
import React from 'react';
import {
  seedModel,
  stockOnHand,
  weightedAvgCost,
  fifoBatches,
  costRecipe,
} from '@/lib/inventory-model';

export const metadata: Metadata = {
  title: 'Inventory Model — Raw State Review',
  description:
    'Underlying data model and seed data for the Inventory module, shown as raw structured state.',
};

const ENTITY_ORDER = [
  { key: 'stockItems' as const, label: 'Stock Items' },
  { key: 'batches' as const, label: 'Batches' },
  { key: 'products' as const, label: 'Products' },
  { key: 'recipes' as const, label: 'Recipes' },
  { key: 'suppliers' as const, label: 'Suppliers' },
  { key: 'purchaseOrders' as const, label: 'Purchase Orders' },
  { key: 'payments' as const, label: 'Payments' },
  { key: 'wastage' as const, label: 'Wastage Entries' },
  { key: 'saleLog' as const, label: 'Sale Log' },
];

export default function InventoryModelReviewPage() {
  const model = seedModel;

  const computedItems = model.stockItems.map((item) => ({
    id: item.id,
    name: item.name,
    trackingType: item.trackingType,
    storedQtyOnHand: item.quantityOnHand,
    computedStockOnHand: stockOnHand(item.id, model.batches),
    computedWeightedAvgCost: weightedAvgCost(item.id, model.batches),
    fifoConsumptionOrder: fifoBatches(item.id, model.batches).map((b) => b.id),
  }));

  const computedRecipes = model.recipes.map((r) => ({
    id: r.id,
    name: r.name,
    linkedProduct: r.linkedProduct,
    sellingPrice: r.sellingPrice,
    ...costRecipe(r, model),
  }));

  const recipeProductsWithoutRecipe = model.products
    .filter(
      (p) =>
        p.type === 'recipe' &&
        !model.recipes.some((r) => r.linkedProduct === p.name)
    )
    .map((p) => p.name);

  return (
    <main className="min-h-screen bg-background text-foreground font-mono">
      <div className="mx-auto max-w-5xl px-6 py-10">
        <header className="mb-10 border-b border-border pb-6">
          <p className="text-xs uppercase tracking-widest text-muted-foreground">
            Inventory Module
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-balance">
            Data Model &amp; Seed Data — Raw State
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground text-pretty">
            The underlying model and seed records, shown as raw structured state
            for review. No tab UIs are built yet. Derived values (stock on hand,
            weighted-average cost, FIFO order, recipe costing) are computed live
            and shown separately from the stored records.
          </p>
        </header>

        {/* Computed / derived section first, since it validates the model rules */}
        <Section label="Computed — Stock On Hand & Weighted-Avg Cost (live)">
          <Json value={computedItems} />
        </Section>

        <Section label="Computed — Recipe Costing (live, never stored)">
          <Json value={computedRecipes} />
          <p className="mt-3 text-xs text-muted-foreground">
            {'Recipe products with no saved recipe ("No recipe" state): '}
            {recipeProductsWithoutRecipe.length
              ? recipeProductsWithoutRecipe.join(', ')
              : 'none'}
          </p>
        </Section>

        {/* Stored records, entity by entity */}
        {ENTITY_ORDER.map(({ key, label }) => (
          <Section
            key={key}
            label={`Stored — ${label} (${model[key].length})`}
          >
            <Json value={model[key]} />
          </Section>
        ))}
      </div>
    </main>
  );
}

function Section({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-8">
      <h2 className="mb-3 text-sm font-semibold text-foreground">{label}</h2>
      <div className="rounded-md border border-border bg-card p-4">
        {children}
      </div>
    </section>
  );
}

function Json({ value }: { value: unknown }) {
  return (
    <pre className="overflow-x-auto text-xs leading-relaxed text-card-foreground">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
