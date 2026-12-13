'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Production & Prep Inventory — rebuilt cleanly from scratch.
//
// Converts raw ingredients into prepared inventory (e.g. Raw Chicken -> Marinated Chicken)
// via FIFO drawdown (PRODUCTION_OUT) and creates a costed output batch (PRODUCTION_IN).

import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  ChefHat,
  ChevronDown,
  Coins,
  Factory,
  Percent,
  Search,
} from 'lucide-react';
import {
  useProductionBatches,
  useProductionRecipes,
  useInventoryItems,
  useBatches,
  computeProductionPreview,
  createProductionBatch,
  type ProductionBatch,
} from '@/lib/inventory-store';
import { registerExportProvider } from '@/lib/csv-export';
import {
  Button,
  Card,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  goToInventoryTab,
  money,
  moneyExact,
  useToast,
} from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

/* --------------------------------- Helpers -------------------------------- */

const STATUS_OPTIONS = [
  { key: 'all', label: 'All Statuses' },
  { key: 'Completed', label: 'Completed' },
  { key: 'Cancelled', label: 'Cancelled' },
];

const PROD_COL_WIDTHS = [145, 200, 95, 95, 95, 115, 115, 110, 75];
const PROD_TABLE_MIN_W = PROD_COL_WIDTHS.reduce((a, b) => a + b, 0);

function ProductionColGroup() {
  return (
    <colgroup>
      {PROD_COL_WIDTHS.map((w, i) => (
        <col key={i} style={{ width: w }} />
      ))}
    </colgroup>
  );
}

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: '2-digit' });
}

function yieldTone(pct: number): string {
  if (pct >= 100) return 'bg-emerald-100 text-emerald-700';
  if (pct >= 85) return 'bg-amber-100 text-amber-700';
  return 'bg-red-100 text-red-700';
}

/* ---------------------------------- Root ---------------------------------- */

export default function Production() {
  const batches = useProductionBatches();
  const recipes = useProductionRecipes();
  const { push } = useToast();

  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [recipeFilter, setRecipeFilter] = useState<string>('all');
  const [recipeOpen, setRecipeOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [statusOpen, setStatusOpen] = useState(false);
  const [search, setSearch] = useState('');

  useEffect(() => {
    const onNew = () => setCreating(true);
    window.addEventListener('pos:new-production', onNew as EventListener);
    return () => window.removeEventListener('pos:new-production', onNew as EventListener);
  }, []);

  const open = batches.find((b) => b.id === openId) ?? null;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return batches.filter((b) => {
      if (recipeFilter !== 'all' && String(b.recipeId) !== recipeFilter) return false;
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (q) {
        const hay = [
          b.batchNumber,
          b.outputItemName,
          b.createdBy,
          b.approvedBy,
          b.notes,
          ...b.lines.map((l) => l.itemName),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [batches, recipeFilter, statusFilter, search]);

  const stats = useMemo(() => {
    const completed = filtered.filter((b) => b.status === 'Completed');
    const outputValue = completed.reduce((s, b) => s + b.inputCost, 0);
    const totalOutput = completed.reduce((s, b) => s + b.actualQty, 0);
    const avgYield = completed.length
      ? +(completed.reduce((s, b) => s + b.yieldPct, 0) / completed.length).toFixed(1)
      : 0;
    return {
      runs: completed.length,
      outputValue: +outputValue.toFixed(2),
      totalOutput: +totalOutput.toFixed(2),
      avgYield,
    };
  }, [filtered]);

  useEffect(
    () =>
      registerExportProvider('production', () => ({
        filename: 'production-batches',
        headers: ['Batch No', 'Output Item', 'Planned', 'Actual', 'Unit', 'Yield %', 'Input Cost', 'Cost/Unit', 'Produced By', 'Date'],
        rows: filtered.map((b) => [
          b.batchNumber,
          b.outputItemName,
          b.plannedQty,
          b.actualQty,
          b.unit,
          b.yieldPct,
          b.inputCost,
          b.costPerOutputUnit,
          b.createdBy,
          fmtDate(b.createdAt),
        ]),
      })),
    [filtered],
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-5">
      {/* KPI Summary */}
      <div className="grid w-full shrink-0 grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          label="Production Runs"
          value={String(stats.runs)}
          delta=""
          positive
          hint="Completed batches"
          icon={Factory}
        />
        <StatCard
          label="Output Produced"
          value={String(stats.totalOutput)}
          delta=""
          positive
          hint="Units of prepared stock"
          icon={Boxes}
        />
        <StatCard
          label="Input Cost"
          value={money(stats.outputValue)}
          delta=""
          positive
          hint="Raw stock consumed"
          icon={Coins}
        />
        <StatCard
          label="Avg Yield"
          value={`${stats.avgYield}%`}
          delta=""
          positive={stats.runs === 0 || stats.avgYield >= 85}
          hint="Actual vs planned output"
          icon={Percent}
        />
      </div>

      {/* Search & Filters */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search batch no., output, ingredient or staff..."
            aria-label="Search production batches"
            className="w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-[13px] text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={recipeOpen} onOpenChange={setRecipeOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by preparation"
              className="relative w-auto min-w-[10.5rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {recipeFilter === 'all'
                ? 'All Preparations'
                : (recipes.find((r) => String(r.id) === recipeFilter)?.name ?? 'All Preparations')}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="start"
            side="bottom"
            sideOffset={4}
          >
            <button
              type="button"
              onClick={() => {
                setRecipeFilter('all');
                setRecipeOpen(false);
              }}
              className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                recipeFilter === 'all' ? 'font-semibold text-gray-900' : 'text-gray-700'
              }`}
            >
              All Preparations
            </button>
            {recipes.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => {
                  setRecipeFilter(String(r.id));
                  setRecipeOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  recipeFilter === String(r.id) ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {r.name}
              </button>
            ))}
          </PopoverContent>
        </Popover>
<Popover open={statusOpen} onOpenChange={setStatusOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="Filter by status"
              className="relative w-auto min-w-[9rem] rounded-lg border border-gray-300 bg-white py-2 pl-3 pr-9 text-left text-[13px] text-gray-900 outline-none transition-colors hover:border-gray-400 focus:border-gray-400"
            >
              {STATUS_OPTIONS.find((o) => o.key === statusFilter)?.label ?? 'All Statuses'}
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
            align="end"
            side="bottom"
            sideOffset={4}
          >
            {STATUS_OPTIONS.map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => {
                  setStatusFilter(o.key);
                  setStatusOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-gray-100 ${
                  statusFilter === o.key ? 'font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {o.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>

        
      </div>

      {/* Fixed-height ERP Table */}
      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg">
        <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-hidden">
          <table
            data-erp-table="true"
            className="w-full table-fixed border-collapse text-[12px]"
            style={{ minWidth: PROD_TABLE_MIN_W }}
          >
            <ProductionColGroup />
            <thead>
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-left text-[12px] font-normal text-white/90 shadow-sm">
                <th className="px-3 py-3 text-[11px] font-normal">Batch</th>
                <th className="px-3 py-3 text-[11px] font-normal">Output</th>
                <th className="px-3 py-3 text-right text-[11px] font-normal">Planned</th>
                <th className="px-3 py-3 text-right text-[11px] font-normal">Actual</th>
                <th className="px-3 py-3 text-center text-[11px] font-normal">Yield</th>
                <th className="px-3 py-3 text-right text-[11px] font-normal">Input Cost</th>
                <th className="px-3 py-3 text-right text-[11px] font-normal">Cost / Unit</th>
                <th className="px-3 py-3 text-[11px] font-normal">Produced</th>
                <th className="px-3 py-3 text-right text-[11px] font-normal">Actions</th>
              </tr>
            </thead>
          </table>
          <div
            className="inv-no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
            style={{ minWidth: PROD_TABLE_MIN_W }}
          >
            <table
              data-erp-table="true"
              className={`w-full table-fixed border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
              style={{ minWidth: PROD_TABLE_MIN_W }}
            >
              <ProductionColGroup />
              <tbody className="divide-y divide-gray-100">
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={PROD_COL_WIDTHS.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title={batches.length === 0 ? 'No production batches yet' : 'No batches match your filters'} />
                    </td>
                  </tr>
                )}
                {filtered.map((b) => (
                  <tr key={b.id} className="group text-[12px] text-gray-700 transition-colors hover:bg-gray-50">
                    <td className="px-3 py-3 font-normal">
                      <div className="font-mono font-medium text-gray-900">{b.batchNumber}</div>
                      <div className="text-gray-400">{b.lines.length} ingredients</div>
                    </td>
                    <td className="px-3 py-3 font-normal">
                      <div className="truncate font-medium text-gray-900" title={b.outputItemName}>
                        {b.outputItemName}
                      </div>
                      <div className="truncate text-gray-400">{b.createdBy}</div>
                    </td>
                    <td className="px-3 py-3 text-right font-normal tabular-nums text-gray-600">
                      {b.plannedQty} {b.unit}
                    </td>
                    <td className="px-3 py-3 text-right font-normal tabular-nums text-gray-900">
                      {b.actualQty} {b.unit}
                    </td>
                    <td className="px-3 py-3 text-center font-normal">
                      <span
                        className={`inline-flex w-[64px] items-center justify-center rounded-sm px-2 py-1 text-[10.5px] font-medium tabular-nums ${yieldTone(b.yieldPct)}`}
                      >
                        {b.yieldPct}%
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right font-normal tabular-nums text-gray-900">
                      {money(b.inputCost)}
                    </td>
                    <td className="px-3 py-3 text-right font-normal tabular-nums text-gray-700">
                      {moneyExact(b.costPerOutputUnit)}/{b.unit}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-normal tabular-nums text-gray-500">
                      {fmtDate(b.createdAt)}
                    </td>
                    <td className="px-3 py-3 text-right font-normal">
                      <span className="inline-flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => setOpenId(b.id)}
                          title={`Open ${b.batchNumber}`}
                          aria-label={`Open ${b.batchNumber}`}
                          className="rounded-md p-1.5 text-gray-900 transition-colors hover:bg-gray-100"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src="/link.png" alt="" aria-hidden="true" className="h-4 w-4 object-contain" />
                        </button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      {creating && (
        <NewProductionModal
          onClose={() => setCreating(false)}
          onCreated={(batch) => {
            setCreating(false);
            setOpenId(batch.id);
            push(`Created ${batch.batchNumber} — ${batch.actualQty} ${batch.unit} ${batch.outputItemName}`, 'success');
          }}
        />
      )}

      {open && <ProductionDetailModal batch={open} onClose={() => setOpenId(null)} />}
    </div>
  );
}

/* --------------------------- New Production Modal ------------------------- */

function NewProductionModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (b: ProductionBatch) => void;
}) {
  const recipes = useProductionRecipes().filter((r) => r.active);
  const items = useInventoryItems();
  const batches = useBatches();
  const { push } = useToast();

  const [recipeId, setRecipeId] = useState<number>(recipes[0]?.id ?? 0);
  const [recipeOpen, setRecipeOpen] = useState(false);
  const [plannedQty, setPlannedQty] = useState<string>(String(recipes[0]?.outputQty ?? 10));
  const [actualQty, setActualQty] = useState<string>('');
  const [expiryDate, setExpiryDate] = useState<string>('');
  const [notes, setNotes] = useState('');

  const recipe = recipes.find((r) => r.id === recipeId) ?? null;
  const outputItem = recipe ? items.find((i) => i.id === recipe.outputItemId) ?? null : null;
  const plannedNum = Math.max(0, Number(plannedQty) || 0);
  const actualNum = actualQty.trim() === '' ? plannedNum : Math.max(0, Number(actualQty) || 0);

  const preview = useMemo(() => {
    if (!recipe || plannedNum <= 0) return null;
    return computeProductionPreview(recipe, plannedNum, items, batches);
  }, [recipe, plannedNum, items, batches]);

  const handleSelectRecipe = (id: number) => {
    setRecipeId(id);
    setRecipeOpen(false);
    const next = recipes.find((r) => r.id === id);
    if (next) {
      setPlannedQty(String(next.outputQty));
      setActualQty('');
    }
  };

  const canSubmit = !!recipe && plannedNum > 0 && actualNum > 0 && !!preview && !preview.hasShortage;

  const submit = () => {
    if (!recipe || !canSubmit) return;
    const res = createProductionBatch({
      recipeId: recipe.id,
      plannedQty: plannedNum,
      actualQty: actualNum,
      expiryDate: expiryDate || null,
      notes: notes.trim() || undefined,
    });
    if (!res.ok || !res.batch) {
      push(res.error ?? 'Could not create production batch.', 'error');
      return;
    }
    onCreated(res.batch);
  };

  const estUnitCost = preview && actualNum > 0 ? +(preview.inputCost / actualNum).toFixed(2) : 0;

  return (
    <Modal
      open
      onClose={onClose}
      title="New Production Batch"
      subtitle="Consume raw ingredients FIFO and book prepared stock"
      icon={<ChefHat className="h-5 w-5" />}
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <span className="text-[12px] tabular-nums text-gray-500">
            Est. cost:{' '}
            <strong className="text-gray-900">{preview ? money(preview.inputCost) : '—'}</strong>
            {preview && actualNum > 0 && (
              <span className="ml-1.5 text-gray-400">
                ({moneyExact(estUnitCost)}/{outputItem?.unit ?? 'unit'})
              </span>
            )}
          </span>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={submit} disabled={!canSubmit}>
              Confirm Production
            </Button>
          </div>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Recipe selector (detached popover) */}
        <div>
          <FieldLabel>Preparation Recipe</FieldLabel>
          <Popover open={recipeOpen} onOpenChange={setRecipeOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="relative w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-3 pr-9 text-left text-[12px] font-normal text-gray-900 outline-none transition-colors hover:border-gray-300 focus:border-gray-400"
              >
                {recipe ? `${recipe.name} (std ${recipe.outputQty} ${outputItem?.unit ?? ''})` : 'Select recipe...'}
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-500" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              className="inv-no-scrollbar z-[140] w-[var(--radix-popover-trigger-width)] overflow-hidden rounded-lg border border-gray-200 bg-white p-1 shadow-lg"
              align="start"
              side="bottom"
              sideOffset={4}
            >
              {recipes.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => handleSelectRecipe(r.id)}
                  className={`flex w-full items-center justify-between whitespace-nowrap rounded-md px-3 py-2 text-left text-[12px] transition-colors hover:bg-gray-100 ${
                    recipeId === r.id ? 'font-semibold text-gray-900' : 'font-normal text-gray-700'
                  }`}
                >
                  <span>{r.name}</span>
                  <span className="text-[11px] text-gray-400">{r.lines.length} inputs</span>
                </button>
              ))}
            </PopoverContent>
          </Popover>
        </div>

        {/* Quantities & Expiry */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <FieldLabel>Planned Qty ({outputItem?.unit ?? 'unit'})</FieldLabel>
            <Input
              type="number"
              min={0}
              step="any"
              value={plannedQty}
              onChange={(e) => setPlannedQty(e.target.value)}
            />
          </div>
          <div>
            <FieldLabel>Actual Output (optional)</FieldLabel>
            <Input
              type="number"
              min={0}
              step="any"
              value={actualQty}
              onChange={(e) => setActualQty(e.target.value)}
              placeholder={plannedQty || 'Same as planned'}
            />
          </div>
          <div>
            <FieldLabel>Expiry Date (optional)</FieldLabel>
            <Input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />
          </div>
        </div>

        {/* FIFO Ingredient Preview */}
        {preview && (
          <div>
            <FieldLabel>FIFO Ingredient Drawdown</FieldLabel>
            <div className="overflow-hidden rounded-lg border border-gray-200">
              <table data-erp-table="true" className="w-full border-collapse text-[12px]">
                <thead>
                  <tr className="bg-black text-left text-[11px] font-normal text-white">
                    <th className="px-3 py-2 font-normal">Ingredient</th>
                    <th className="px-3 py-2 text-right font-normal">Required</th>
                    <th className="px-3 py-2 text-right font-normal">Available</th>
                    <th className="px-3 py-2 text-right font-normal">FIFO Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {preview.lines.map((l) => {
                    const isShort = l.available < l.requiredQty;
                    return (
                      <tr key={l.itemId} className={isShort ? 'bg-red-50/50' : ''}>
                        <td className="px-3 py-2 text-gray-900">{l.itemName}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-700">
                          {l.requiredQty} {l.unit}
                        </td>
                        <td
                          className={`px-3 py-2 text-right tabular-nums ${
                            isShort ? 'font-semibold text-red-600' : 'text-gray-600'
                          }`}
                        >
                          {l.available} {l.unit}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-gray-900">{money(l.totalCost)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {preview?.hasShortage && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-800">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
              Not enough raw stock to complete this run.
            </span>
            <button
              type="button"
              onClick={() => {
                onClose();
                goToInventoryTab('smart-buying');
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-black px-2.5 py-1 text-[11px] font-medium text-white hover:bg-gray-800"
            >
              Smart Buying <ArrowRight className="h-3 w-3" />
            </button>
          </div>
        )}

        <div>
          <FieldLabel>Notes</FieldLabel>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional prep note..." />
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------- Production Detail Modal ------------------------ */

function ProductionDetailModal({ batch, onClose }: { batch: ProductionBatch; onClose: () => void }) {
  return (
    <Modal
      open
      onClose={onClose}
      title={batch.batchNumber}
      subtitle={`${batch.outputItemName} · ${fmtDate(batch.createdAt)}`}
      icon={<Factory className="h-5 w-5" />}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {/* Output KPI Strip */}
        <div className="grid grid-cols-2 gap-3 rounded-lg border border-gray-200 bg-gray-50/70 p-3 text-[12px] sm:grid-cols-4">
          <div>
            <FieldLabel>Planned</FieldLabel>
            <p className="font-semibold tabular-nums text-gray-900">
              {batch.plannedQty} {batch.unit}
            </p>
          </div>
          <div>
            <FieldLabel>Actual Output</FieldLabel>
            <p className="font-semibold tabular-nums text-gray-900">
              {batch.actualQty} {batch.unit}
            </p>
          </div>
          <div>
            <FieldLabel>Yield</FieldLabel>
            <span
              className={`inline-flex rounded-sm px-2 py-0.5 text-[11px] font-medium tabular-nums ${yieldTone(batch.yieldPct)}`}
            >
              {batch.yieldPct}%
            </span>
          </div>
          <div>
            <FieldLabel>Cost / Unit</FieldLabel>
            <p className="font-semibold tabular-nums text-gray-900">
              {moneyExact(batch.costPerOutputUnit)}/{batch.unit}
            </p>
          </div>
        </div>

        {/* Ingredients Consumed */}
        <div className="overflow-hidden rounded-lg border border-gray-200">
          <table data-erp-table="true" className="w-full border-collapse text-[12px]">
            <thead>
              <tr className="bg-black text-left text-[11px] font-normal text-white">
                <th className="px-3 py-2.5 font-normal">Raw Ingredient</th>
                <th className="px-3 py-2.5 text-right font-normal">Drawn</th>
                <th className="px-3 py-2.5 text-right font-normal">Unit Cost</th>
                <th className="px-3 py-2.5 text-right font-normal">Total Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {batch.lines.map((l, idx) => (
                <tr key={`${l.itemId}-${idx}`} className="text-[12px]">
                  <td className="px-3 py-2.5 text-gray-900">{l.itemName}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-700">
                    {l.actualQty} {l.unit}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums text-gray-600">{moneyExact(l.unitCost)}</td>
                  <td className="px-3 py-2.5 text-right font-medium tabular-nums text-gray-900">
                    {money(l.totalCost)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Metadata */}
        <div className="grid grid-cols-2 gap-3 rounded-lg border border-gray-200 bg-white p-3 text-[12px] sm:grid-cols-3">
          <div>
            <FieldLabel>Produced By</FieldLabel>
            <p className="text-gray-900">{batch.createdBy}</p>
          </div>
          <div>
            <FieldLabel>Approved By</FieldLabel>
            <p className="text-gray-900">{batch.approvedBy || '—'}</p>
          </div>
          <div>
            <FieldLabel>Expiry Date</FieldLabel>
            <p className="tabular-nums text-gray-900">{batch.expiryDate ?? '—'}</p>
          </div>
        </div>

        {batch.notes && (
          <div className="rounded-lg border border-gray-200 bg-gray-50/50 p-3 text-[12px] text-gray-600">
            <span className="font-medium text-gray-800">Notes:</span> {batch.notes}
          </div>
        )}
      </div>
    </Modal>
  );
}
