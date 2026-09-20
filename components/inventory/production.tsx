'use client';

// Production & Prep Inventory.
//
// Convert raw ingredients into prepared inventory (e.g. Raw Chicken ->
// Marinated Chicken, Flour + Oil -> Pizza Dough). A production run picks a
// preparation recipe, scales it to a target output quantity, previews the FIFO
// ingredient requirement + cost, and — on confirm — consumes the raw inputs
// FIFO (PRODUCTION_OUT) and creates a new output batch on the prepared item
// (PRODUCTION_IN) through the shared store. Impossible runs (more than is on
// hand) are blocked with a clear warning. Every run is fully traceable: the
// exact lots consumed, the input cost, the yield %, the cost per output unit,
// and the source production batch are all recorded. Reads/writes only the
// shared store.

import { useMemo, useState } from 'react';
import {
  Factory,
  Plus,
  Search,
  ChefHat,
  Package,
  ArrowRight,
  AlertTriangle,
  Layers,
  Coins,
  Percent,
  Boxes,
  Info,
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
import {
  Button,
  Card,
  SummaryCard,
  Badge,
  Input,
  Textarea,
  Select,
  Modal,
  EmptyPanel,
  FieldLabel,
  useToast,
  money,
  moneyExact,
} from '@/components/inventory/inventory-ui';

/* --------------------------------- Helpers -------------------------------- */

const STATUS_BADGE: Record<string, string> = {
  Completed: 'bg-emerald-100 text-emerald-700',
  Cancelled: 'bg-gray-100 text-gray-400',
};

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

/* -------------------------------- Component ------------------------------- */

export default function Production() {
  const batches = useProductionBatches();
  const recipes = useProductionRecipes();

  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const [recipeFilter, setRecipeFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  const open = batches.find((b) => b.id === openId) ?? null;

  const stats = useMemo(() => {
    const completed = batches.filter((b) => b.status === 'Completed');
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
  }, [batches]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return batches.filter((b) => {
      if (recipeFilter !== 'all' && String(b.recipeId) !== recipeFilter) return false;
      if (q) {
        const hay = [
          b.batchNumber,
          b.outputItemName,
          b.createdBy,
          b.approvedBy,
          ...b.lines.map((l) => l.itemName),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [batches, recipeFilter, search]);

  return (
    <div className="flex flex-col gap-4">
      <div className="sticky top-0 z-20 -mb-4 flex flex-col gap-4 bg-gray-50 pb-4">
      {/* SUMMARY */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard label="Production Runs" value={stats.runs} hint="completed batches" icon={Factory} />
        <SummaryCard label="Output Produced" value={stats.totalOutput} hint="units of prepared stock" icon={Boxes} />
        <SummaryCard label="Input Cost" value={money(stats.outputValue)} hint="raw stock consumed" icon={Coins} />
        <SummaryCard
          label="Avg Yield"
          value={`${stats.avgYield}%`}
          hint="actual vs planned output"
          danger={stats.runs > 0 && stats.avgYield < 85}
          icon={Percent}
        />
      </div>

      {/* TOOLBAR */}
      <Card className="p-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search batch no., output, ingredient, staff…"
              className="pl-9"
              aria-label="Search production batches"
            />
          </div>
          <div className="flex items-center gap-2">
            <Select
              value={recipeFilter}
              onChange={(e) => setRecipeFilter(e.target.value)}
              aria-label="Filter by preparation"
              className="w-48"
            >
              <option value="all">All Preparations</option>
              {recipes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
            <Button onClick={() => setCreating(true)}>
              <Plus className="h-4 w-4" />
              New Production Batch
            </Button>
          </div>
        </div>
      </Card>
      </div>

      {/* HISTORY */}
      {filtered.length === 0 ? (
        <EmptyPanel
          icon={Factory}
          title={batches.length === 0 ? 'No production batches yet' : 'No batches match your filters'}
          hint={
            batches.length === 0
              ? 'Convert raw ingredients into prepared inventory. A completed run consumes raw stock FIFO and creates a costed output batch you can trace end to end.'
              : 'Try clearing the search or preparation filter.'
          }
        />
      ) : (
        <Card className="overflow-hidden">
          <div className="inv-no-scrollbar overflow-x-auto">
            <table className="w-full min-w-[980px] table-fixed border-collapse text-left">
              <colgroup>
                {[140, 180, 90, 90, 80, 110, 110, 110, 70].map((w, i) => (
                  <col key={i} style={{ width: w }} />
                ))}
              </colgroup>
              <thead>
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[13px] text-white/90 shadow-sm">
                  <th className="text-[11px] px-3 py-3 font-normal">Batch</th>
                  <th className="text-[11px] px-3 py-3 font-normal">Output</th>
                  <th className="text-[11px] px-3 py-3 text-right font-normal">Planned</th>
                  <th className="text-[11px] px-3 py-3 text-right font-normal">Actual</th>
                  <th className="text-[11px] px-3 py-3 text-center font-normal">Yield</th>
                  <th className="text-[11px] px-3 py-3 text-right font-normal">Input Cost</th>
                  <th className="text-[11px] px-3 py-3 text-right font-normal">Cost / Unit</th>
                  <th className="text-[11px] px-3 py-3 font-normal">Produced</th>
                  <th className="text-[11px] font-normal px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((b) => (
                  <tr key={b.id} className="text-[13px] text-gray-700 transition-colors hover:bg-gray-50">
                    <td className="text-[13px] font-normal px-3 py-2.5">
                      <div className="font-mono text-[13px] font-normal text-gray-900">{b.batchNumber}</div>
                      <div className="text-[13px] text-gray-400">
                        {b.lines.length} ingredient{b.lines.length === 1 ? '' : 's'}
                      </div>
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2.5">
                      <span className="inline-flex items-center gap-1.5 font-normal text-gray-900">
                        <ChefHat className="h-3.5 w-3.5 text-gray-400" />
                        {b.outputItemName}
                      </span>
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2.5 text-right tabular-nums text-gray-500">
                      {b.plannedQty} {b.unit}
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2.5 text-right tabular-nums text-gray-900">
                      {b.actualQty} {b.unit}
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2.5 text-center">
                      <Badge className={yieldTone(b.yieldPct)}>{b.yieldPct}%</Badge>
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2.5 text-right tabular-nums text-gray-900">
                      {money(b.inputCost)}
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2.5 text-right tabular-nums text-gray-600">
                      {moneyExact(b.costPerOutputUnit)}
                    </td>
                    <td className="text-[13px] font-normal whitespace-nowrap px-3 py-2.5 text-gray-500">{fmtDate(b.completedAt)}</td>
                    <td className="text-[13px] font-normal px-3 py-2.5 text-right">
                      <Button variant="secondary" onClick={() => setOpenId(b.id)}>
                        Open
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {creating && (
        <NewProductionModal
          onClose={() => setCreating(false)}
          onCreated={(b) => {
            setCreating(false);
            setOpenId(b.id);
          }}
        />
      )}

      {open && <ProductionDetail batch={open} onClose={() => setOpenId(null)} />}
    </div>
  );
}

/* ------------------------------ Create wizard ----------------------------- */

function NewProductionModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (b: ProductionBatch) => void;
}) {
  const recipes = useProductionRecipes();
  const items = useInventoryItems();
  const batches = useBatches();
  const { push } = useToast();

  const activeRecipes = useMemo(() => recipes.filter((r) => r.active), [recipes]);
  const [recipeId, setRecipeId] = useState<number | null>(activeRecipes[0]?.id ?? null);
  const [qty, setQty] = useState<string>(String(activeRecipes[0]?.outputQty ?? ''));
  const [actual, setActual] = useState<string>('');
  const [expiry, setExpiry] = useState<string>('');
  const [notes, setNotes] = useState('');

  const recipe = recipes.find((r) => r.id === recipeId) ?? null;

  const preview = useMemo(() => {
    if (!recipe) return null;
    const planned = Number(qty);
    if (!Number.isFinite(planned) || planned <= 0) return null;
    return computeProductionPreview(recipe, planned, items, batches);
  }, [recipe, qty, items, batches]);

  const plannedNum = Number(qty);
  const actualNum = actual.trim() === '' ? plannedNum : Number(actual);
  const yieldPct =
    Number.isFinite(plannedNum) && plannedNum > 0 && Number.isFinite(actualNum)
      ? +((actualNum / plannedNum) * 100).toFixed(1)
      : 0;
  const costPerUnit =
    preview && Number.isFinite(actualNum) && actualNum > 0
      ? +(preview.inputCost / actualNum).toFixed(2)
      : 0;

  const changeRecipe = (id: number) => {
    setRecipeId(id);
    const r = recipes.find((x) => x.id === id);
    setQty(String(r?.outputQty ?? ''));
    setActual('');
  };

  const valid = !!preview && preview.valid && (actual.trim() === '' || (Number.isFinite(actualNum) && actualNum > 0));

  const submit = () => {
    if (!recipe || !preview) return;
    if (!valid) {
      push('Fix the highlighted issues before producing', 'error');
      return;
    }
    const res = createProductionBatch({
      recipeId: recipe.id,
      plannedQty: Number(qty),
      actualQty: actual.trim() === '' ? undefined : Number(actual),
      expiryDate: expiry || null,
      notes: notes.trim() || undefined,
    });
    if (!res.ok || !res.batch) {
      push(res.error ?? 'Could not create production batch', 'error');
      return;
    }
    push(`Produced ${res.batch.actualQty} ${res.batch.unit} of ${res.batch.outputItemName}`, 'success');
    onCreated(res.batch);
  };

  const outputItem = recipe ? items.find((i) => i.id === recipe.outputItemId) : undefined;

  return (
    <Modal
      open
      onClose={onClose}
      title="New Production Batch"
      subtitle="Convert raw ingredients into prepared inventory"
      icon={<Factory className="h-5 w-5" />}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit} disabled={!valid}>
            Confirm &amp; Produce{preview ? ` · ${money(preview.inputCost)}` : ''}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        {/* Recipe + quantities */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FieldLabel>Preparation Recipe</FieldLabel>
            <Select
              value={recipeId == null ? '' : String(recipeId)}
              onChange={(e) => changeRecipe(Number(e.target.value))}
            >
              {activeRecipes.length === 0 && <option value="">No preparation recipes</option>}
              {activeRecipes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} → {items.find((i) => i.id === r.outputItemId)?.name ?? 'output'}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <FieldLabel>Planned Output ({outputItem?.unit ?? '—'})</FieldLabel>
            <Input
              type="number"
              step="any"
              min={0}
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              placeholder="e.g. 10"
              className="text-right tabular-nums"
            />
          </div>
          <div>
            <FieldLabel>Actual Output (optional)</FieldLabel>
            <Input
              type="number"
              step="any"
              min={0}
              value={actual}
              onChange={(e) => setActual(e.target.value)}
              placeholder={`Defaults to planned`}
              className="text-right tabular-nums"
            />
          </div>
        </div>

        {/* Output preview flow */}
        {recipe && outputItem && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-[13px]">
            <span className="inline-flex items-center gap-1.5 font-normal text-gray-700">
              <Layers className="h-4 w-4 text-gray-400" />
              {recipe.lines.length} raw input{recipe.lines.length === 1 ? '' : 's'}
            </span>
            <ArrowRight className="h-4 w-4 text-gray-400" />
            <span className="inline-flex items-center gap-1.5 font-normal text-gray-900">
              <ChefHat className="h-4 w-4 text-gray-500" />
              {actualNum || plannedNum || 0} {outputItem.unit} {outputItem.name}
            </span>
          </div>
        )}

        {/* Requirements */}
        <div>
          <FieldLabel>Ingredient Requirements (FIFO)</FieldLabel>
          {!preview ? (
            <div className="rounded-xl border border-dashed border-gray-200 px-3 py-6 text-center text-[13px] text-gray-400">
              Select a recipe and enter a production quantity to calculate ingredient requirements.
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-gray-200">
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="bg-gray-100 text-[13px] text-gray-500">
                    <th className="text-[11px] px-3 py-2 font-normal">Ingredient</th>
                    <th className="text-[11px] px-3 py-2 text-right font-normal">Required</th>
                    <th className="text-[11px] px-3 py-2 text-right font-normal">Available</th>
                    <th className="text-[11px] px-3 py-2 text-right font-normal">Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {preview.lines.map((l) => {
                    const short = l.shortBy > 0;
                    return (
                      <tr key={l.itemId} className={short ? 'bg-red-50' : ''}>
                        <td className="text-[13px] font-normal px-3 py-2 text-gray-800">{l.itemName}</td>
                        <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums text-gray-900">
                          {l.requiredQty} {l.unit}
                        </td>
                        <td
                          className={`text-[13px] font-normal px-3 py-2 text-right tabular-nums ${ short ? ' text-red-600' : 'text-gray-500' }`}
                        >
                          {l.available} {l.unit}
                          {short && (
                            <span className="ml-1 text-[13px] font-normal">
                              (short {l.shortBy})
                            </span>
                          )}
                        </td>
                        <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums text-gray-700">{money(l.totalCost)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-gray-200 bg-gray-50 text-[13px] font-normal text-gray-900">
                    <td className="text-[13px] font-normal px-3 py-2" colSpan={3}>
                      Total Input Cost
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums">{money(preview.inputCost)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>

        {/* Shortage warning */}
        {preview?.hasShortage && (
          <div className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-normal">Not enough raw stock</div>
              <div className="text-[13px]">
                {preview.shortages
                  .map((s) => `${s.itemName} (short ${s.shortBy} ${s.unit})`)
                  .join(', ')}
                . Reduce the planned quantity or restock these ingredients before producing.
              </div>
            </div>
          </div>
        )}

        {/* Costing summary */}
        {preview && !preview.hasShortage && (
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl border border-gray-200 p-3">
              <div className="text-[13px] font-normal uppercase tracking-widest text-gray-400">Cost / Unit</div>
              <div className="mt-1 text-[13px] font-normal text-gray-900">{moneyExact(costPerUnit)}</div>
            </div>
            <div className="rounded-xl border border-gray-200 p-3">
              <div className="text-[13px] font-normal uppercase tracking-widest text-gray-400">Yield</div>
              <div className="mt-1 text-[13px] font-normal text-gray-900">{yieldPct}%</div>
            </div>
            <div className="rounded-xl border border-gray-200 p-3">
              <div className="text-[13px] font-normal uppercase tracking-widest text-gray-400">Output</div>
              <div className="mt-1 text-[13px] font-normal text-gray-900">
                {actualNum || plannedNum || 0} {outputItem?.unit}
              </div>
            </div>
          </div>
        )}

        {/* Optional fields */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <FieldLabel>Output Expiry (optional)</FieldLabel>
            <Input type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
          </div>
          <div>
            <FieldLabel>Notes (optional)</FieldLabel>
            <Textarea
              rows={1}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Prep notes, batch remarks…"
            />
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------ Batch detail ------------------------------ */

function ProductionDetail({ batch, onClose }: { batch: ProductionBatch; onClose: () => void }) {
  const b = batch;
  const allBatches = useBatches();

  return (
    <Modal
      open
      onClose={onClose}
      title={b.batchNumber}
      subtitle={`${b.outputItemName} · ${fmtDate(b.completedAt)}`}
      icon={<Factory className="h-5 w-5" />}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        {/* Header stats */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatBox label="Planned" value={`${b.plannedQty} ${b.unit}`} />
          <StatBox label="Actual" value={`${b.actualQty} ${b.unit}`} />
          <StatBox label="Yield" value={`${b.yieldPct}%`} tone={yieldTone(b.yieldPct)} />
          <StatBox label="Status" value={b.status} tone={STATUS_BADGE[b.status]} />
        </div>

        {/* Output */}
        <div className="rounded-xl border border-gray-200 p-4">
          <div className="mb-2 flex items-center gap-2 text-[13px] font-normal text-gray-900">
            <ChefHat className="h-4 w-4 text-gray-500" />
            Output Batch
          </div>
          <div className="grid grid-cols-2 gap-3 text-[13px] sm:grid-cols-4">
            <Field label="Prepared Item" value={b.outputItemName} />
            <Field label="Quantity" value={`${b.actualQty} ${b.unit}`} />
            <Field label="Cost / Unit" value={moneyExact(b.costPerOutputUnit)} />
            <Field label="Expiry" value={b.expiryDate ? fmtDate(b.expiryDate) : 'None'} />
          </div>
          {b.outputBatchId != null && (
            <div className="mt-3 flex items-center gap-1.5 text-[13px] text-gray-500">
              <Package className="h-3.5 w-3.5 text-gray-400" />
              Output lot{' '}
              <span className="rounded-md bg-gray-100 px-1.5 py-0.5 font-mono text-[13px] text-gray-700">
                {allBatches.find((x) => x.id === b.outputBatchId)?.batchNo ?? `#${b.outputBatchId}`}
              </span>
            </div>
          )}
        </div>

        {/* Consumed ingredients + lot traceability */}
        <div>
          <div className="mb-2 flex items-center gap-2 text-[13px] font-normal text-gray-900">
            <Layers className="h-4 w-4 text-gray-500" />
            Raw Inputs Consumed (FIFO)
          </div>
          <div className="overflow-hidden rounded-xl border border-gray-200">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="bg-gray-100 text-[13px] text-gray-500">
                  <th className="text-[11px] px-3 py-2 font-normal">Ingredient</th>
                  <th className="text-[11px] px-3 py-2 text-right font-normal">Qty Used</th>
                  <th className="text-[11px] px-3 py-2 font-normal">Lots (batch × qty)</th>
                  <th className="text-[11px] px-3 py-2 text-right font-normal">Cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {b.lines.map((l) => (
                  <tr key={l.itemId}>
                    <td className="text-[13px] font-normal px-3 py-2 text-gray-800">{l.itemName}</td>
                    <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums text-gray-900">
                      {l.actualQty} {l.unit}
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2">
                      <div className="flex flex-wrap gap-1">
                        {l.drawn.length === 0 ? (
                          <span className="text-gray-400">—</span>
                        ) : (
                          l.drawn.map((c, i) => (
                            <span
                              key={i}
                              className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-1.5 py-0.5 font-mono text-[13px] text-gray-600"
                            >
                              <Layers className="h-3 w-3 text-gray-400" />
                              {allBatches.find((x) => x.id === c.batchId)?.batchNo ?? `#${c.batchId}`} ×{' '}
                              {c.qty}
                            </span>
                          ))
                        )}
                      </div>
                    </td>
                    <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums text-gray-700">{money(l.totalCost)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-gray-200 bg-gray-50 text-[13px] font-bold text-gray-900">
                  <td className="text-[13px] font-normal px-3 py-2" colSpan={3}>
                    Total Input Cost
                  </td>
                  <td className="text-[13px] font-normal px-3 py-2 text-right tabular-nums">{money(b.inputCost)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        {/* Meta */}
        <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <Field label="Created By" value={b.createdBy} />
          <Field label="Approved By" value={b.approvedBy || '—'} />
          <Field label="Created" value={fmtDate(b.createdAt)} />
          <Field label="Completed" value={fmtDate(b.completedAt)} />
        </div>

        {b.notes && (
          <div className="flex items-start gap-2 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-[13px] text-gray-600">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
            {b.notes}
          </div>
        )}
      </div>
    </Modal>
  );
}

/* --------------------------------- Bits ----------------------------------- */

function StatBox({ label, value, tone }: { label: string; value: React.ReactNode; tone?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 p-3">
      <div className="text-[10px] font-semibold uppercase tracking-widest text-gray-400">{label}</div>
      {tone ? (
        <div className="mt-1.5">
          <Badge className={tone}>{value}</Badge>
        </div>
      ) : (
        <div className="mt-1 text-base font-bold text-gray-900">{value}</div>
      )}
    </div>
  );
}

function Field({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <div className="text-[10px] font-semibold uppercase tracking-widest text-gray-400">{label}</div>
      <div className="mt-0.5 font-medium text-gray-800">{value}</div>
    </div>
  );
}
