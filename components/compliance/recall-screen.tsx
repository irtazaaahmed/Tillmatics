'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, Ban, Boxes, Check, ChevronRight, Circle, ClipboardList, PackageX, Search } from 'lucide-react';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyState,
  FIELD,
  Metric,
  Panel,
  Rail,
  Scroll,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  type TableColumn,
} from '@/components/shared/module-ui';
import { batchAvailableQty, batchQuarantinedQty, useBatches, useInventoryItems, type ItemBatch } from '@/lib/inventory-store';
import { daysToExpiry, expiryBucket } from '@/lib/batch-expiry';
import { formatMoney } from '@/lib/pos-store';
import {
  addRecallAction, advanceRecall, closeRecall, isOpenRecall, isRecallable, matchLots, nextRecallStatus, openRecallCase,
  recallUnitsAtRisk, recallValueAtRisk, severityTone, statusTone, useRecall,
  RECALL_SEVERITIES, RECALL_STATUSES, RECALL_STATUS_LABEL, RECALL_STATUS_STEP_HELP, SEVERITY_HELP,
  type RecallCase, type RecallMutation, type RecallSeverity,
} from '@/lib/recall-store';
import { cn } from '@/lib/utils';

const qty = (n: number) => n.toLocaleString('en-PK', { maximumFractionDigits: 3 });
const day = (ts: number) => new Date(ts).toLocaleDateString('en-PK', { day: '2-digit', month: 'short', year: 'numeric' });
const stamp = (ts: number) => new Date(ts).toLocaleString('en-PK');
const plural = (n: number) => (n === 1 ? '' : 's');

const LABEL = 'mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground';

type Feedback = { kind: 'ok' | 'bad' | 'warn'; text: string } | null;

function FeedbackLine({ feedback }: { feedback: Feedback }) {
  const tone = !feedback
    ? ''
    : feedback.kind === 'ok'
      ? 'text-emerald-700 dark:text-emerald-300'
      : feedback.kind === 'warn'
        ? 'text-amber-700 dark:text-amber-300'
        : 'text-red-700 dark:text-red-300';
  return (
    <p role="status" aria-live="polite" className={cn('min-h-[16px] text-[11px] leading-relaxed', tone)}>
      {feedback?.text}
    </p>
  );
}

/** Monitoring → investigating → recalled → closed, as icon plus word — never colour alone. */
function Stepper({ status }: { status: RecallCase['status'] }) {
  const at = RECALL_STATUSES.indexOf(status);
  return (
    <ol className="flex flex-wrap items-center gap-1" aria-label="Recall lifecycle">
      {RECALL_STATUSES.map((stage, i) => (
        <li key={stage} className="flex items-center gap-1" aria-current={i === at ? 'step' : undefined}>
          {i < at ? (
            <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
          ) : i === at ? (
            <span className="h-3.5 w-3.5 rounded-full bg-foreground" aria-hidden="true" />
          ) : (
            <Circle className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
          )}
          <span
            className={cn('text-[11px] tabular-nums', i === at ? 'font-bold text-foreground' : i < at ? 'font-medium' : 'text-muted-foreground')}
            title={RECALL_STATUS_STEP_HELP[stage]}
          >
            {RECALL_STATUS_LABEL[stage]}
          </span>
          {i < RECALL_STATUSES.length - 1 && <ChevronRight className="h-3 w-3 text-muted-foreground" aria-hidden="true" />}
        </li>
      ))}
    </ol>
  );
}

function CaseCard({ recall, selected, onSelect }: { recall: RecallCase; selected: boolean; onSelect: () => void }) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        'flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors motion-reduce:transition-none',
        selected ? 'border-indigo-300 bg-indigo-50/60 dark:border-indigo-800 dark:bg-indigo-950/30' : 'border-border bg-card hover:bg-muted/60',
      )}
    >
      <Rail tone={recall.status === 'closed' ? 'idle' : severityTone(recall.severity)} className="self-stretch" />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="truncate text-[12.5px] font-semibold text-foreground">{recall.lotQuery}</span>
          <StatusChip tone={severityTone(recall.severity)} label={recall.severity} />
          <StatusChip tone={statusTone(recall.status)} label={RECALL_STATUS_LABEL[recall.status]} />
        </span>
        <span className="mt-1 block truncate text-[11px] text-muted-foreground">{recall.reason || 'No reason recorded'}</span>
        <span className="mt-1 flex flex-wrap gap-x-3 text-[11px] tabular-nums text-muted-foreground">
          <span title={`${qty(recall.qtyAffected)} units on hand when filed`}>{qty(recall.qtyAffected)} units</span>
          <span>{formatMoney(recall.valueAtRisk)}</span>
          <span title={stamp(recall.openedAt)}>{day(recall.openedAt)}</span>
        </span>
      </span>
    </button>
  );
}

/** One received lot, with what recalling it would cost the venue. */
function LotRow({ lot, name, sku, location, reachable }: { lot: ItemBatch; name: string; sku: string; location: string; reachable: boolean }) {
  const held = batchQuarantinedQty(lot);
  const days = lot.expiryDate ? daysToExpiry(lot.expiryDate) : null;
  return (
    <tr className={TABLE_ROW}>
      <td className={cn(TABLE_CELL, reachable ? 'font-medium text-foreground' : 'text-muted-foreground')}>
        <span className="block truncate">{lot.batchNo}</span>
        {lot.supplierLotNumber
          ? <span className="block truncate text-[10.5px] text-muted-foreground">sup. {lot.supplierLotNumber}</span>
          : !reachable && <span className="block text-[10.5px]">out of reach</span>}
      </td>
      <td className={cn(TABLE_CELL, 'text-foreground')}>
        <span className="block truncate">{name}</span>
        <span className="block text-[10.5px] tabular-nums text-muted-foreground">{sku}</span>
      </td>
      <td className={cn(TABLE_CELL, 'text-right font-semibold tabular-nums')}>{qty(lot.qtyRemaining)}</td>
      <td className={cn(TABLE_CELL, 'truncate')}>
        {held > 0 ? (
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300" title={`${qty(held)} units already on a QA hold`}>
            <Ban className="h-3.5 w-3.5" aria-hidden="true" /> {qty(held)} held
          </span>
        ) : (
          <span className="text-muted-foreground">{location}</span>
        )}
      </td>
      <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')} title={days === null ? 'This lot carries no expiry date' : `${days} calendar days to expiry`}>
        {expiryBucket(lot.expiryDate)}
      </td>
      <td className={cn(TABLE_CELL, 'text-right font-semibold tabular-nums')}>{formatMoney(recallValueAtRisk([lot]))}</td>
    </tr>
  );
}

export default function RecallScreen() {
  const { cases } = useRecall();
  const batches = useBatches();
  const items = useInventoryItems();

  const [query, setQuery] = useState('');
  const [severity, setSeverity] = useState<RecallSeverity | ''>('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lookupMsg, setLookupMsg] = useState<Feedback>(null);
  const [caseMsg, setCaseMsg] = useState<Feedback>(null);

  const matched = useMemo(() => matchLots(batches, query), [batches, query]);
  const reachable = useMemo(() => matched.filter((b) => isRecallable(b)), [matched]);
  const open = useMemo(() => cases.filter(isOpenRecall), [cases]);
  const heldLotIds = useMemo(() => new Set(open.flatMap((c) => c.affectedBatchIds)), [open]);
  // Live, not as filed: what the lots under an open recall still hold in the building today.
  const heldLots = useMemo(() => batches.filter((b) => heldLotIds.has(b.id)), [batches, heldLotIds]);
  const heldUnits = recallUnitsAtRisk(heldLots);
  const heldValue = recallValueAtRisk(heldLots);

  const selected = cases.find((c) => c.id === selectedId) ?? null;

  function submitCase(e: React.FormEvent) {
    e.preventDefault();
    const result = openRecallCase({ lotQuery: query, reason, severity, lots: reachable });
    if (!result.ok) return setLookupMsg({ kind: 'bad', text: result.error });
    setSelectedId(result.recall.id);
    setCaseMsg(null);
    setLookupMsg({ kind: 'warn', text: `${result.recall.severity} case filed on ${qty(result.recall.qtyAffected)} units. Put the physical hold on them, then log it.` });
    setSeverity('');
    setReason('');
  }

  const lotColumns: TableColumn[] = [
    { label: 'Lot', width: 140 },
    { label: 'Product', width: 172 },
    { label: 'On hand', width: 90, align: 'right' },
    { label: 'Location', width: 126 },
    { label: 'Expiry', width: 112 },
    { label: 'Value at risk', width: 128, align: 'right' },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Open cases" value={open.length} icon={AlertTriangle} tone={open.length ? 'bad' : 'good'}
          hint={open.length ? `${cases.length - open.length} closed on record` : 'No recall is running right now'} />
        <Metric label="Lots under recall" value={heldLots.length} icon={PackageX} tone={heldLots.length ? 'warn' : 'neutral'}
          hint={heldLots.length ? `across ${open.length} open case${plural(open.length)}` : 'nothing under a recall notice'} />
        <Metric label="Units affected" value={qty(heldUnits)} icon={Boxes} tone={heldUnits > 0 ? 'warn' : 'neutral'}
          hint="on hand today, from batch ledger" />
        <Metric label="Value at risk" value={formatMoney(heldValue)} icon={AlertTriangle} tone={heldValue > 0 ? 'bad' : 'good'}
          hint="units × each lot's landed cost" />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <Panel title="Lot lookup" className="min-h-0 flex-1"
          subtitle="Type the code exactly as the notice prints it. The internal batch number and the supplier lot code are both searched.">
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="shrink-0 border-b border-border p-3">
              <label htmlFor="recall-query" className={LABEL}>Batch or supplier lot code</label>
              <input id="recall-query" value={query} autoComplete="off" placeholder="e.g. BN-2026-0417" className={cn(FIELD, 'w-full')}
                onChange={(e) => { setQuery(e.target.value); setLookupMsg(null); }} />
              <p className="mt-2 text-[11px] tabular-nums text-muted-foreground">
                {query.trim()
                  ? `${matched.length} lot${plural(matched.length)} matched · ${reachable.length} reachable · ${qty(recallUnitsAtRisk(reachable))} units on hand · ${formatMoney(recallValueAtRisk(reachable))} at risk`
                  : 'Search a received lot to see what a notice against it would cover.'}
              </p>
            </div>

            {!query.trim() ? (
              <EmptyState icon={Search} title="No lot code entered"
                description="A recall notice quotes a lot code, not a product name. Enter it and every received lot carrying it appears, with the stock and the money each holds." />
            ) : (
              <Table columns={lotColumns} caption="Received lots matching the recall query" ariaLabel="Matching lots" className="min-h-0 flex-1" empty={matched.length === 0}>
                {matched.length === 0 && (
                  <tr>
                    <td colSpan={lotColumns.length} className="px-3 py-0 align-middle">
                      <EmptyPanel row title="No lots match that code" />
                    </td>
                  </tr>
                )}
                {matched.map((lot) => {
                  const item = items.find((i) => i.id === lot.itemId);
                  return <LotRow key={lot.id} lot={lot} name={item?.name ?? `Item #${lot.itemId}`} sku={item?.sku ?? 'no SKU'}
                    location={lot.location ?? item?.location ?? 'Unassigned'} reachable={isRecallable(lot)} />;
                })}
              </Table>
            )}

            {matched.length > 0 && reachable.length === 0 && (
              <p className="shrink-0 border-t border-border px-3 py-2 text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">
                None of these lots can still be reached — no stock left, nothing received, or received outside the recall window. There is nothing to file.
              </p>
            )}

            {reachable.length > 0 && (
              <form onSubmit={submitCase} className="shrink-0 space-y-2.5 border-t border-border bg-muted/40 p-3">
                <div className="grid gap-3 sm:grid-cols-[150px_minmax(0,1fr)]">
                  <div>
                    <label htmlFor="recall-severity" className={LABEL}>Recall class</label>
                    <select id="recall-severity" value={severity} className={cn(FIELD, 'w-full')}
                      onChange={(e) => setSeverity(e.target.value as RecallSeverity | '')}>
                      <option value="">Choose…</option>
                      {RECALL_SEVERITIES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="recall-reason" className={LABEL}>Reason on the notice</label>
                    <input id="recall-reason" value={reason} className={cn(FIELD, 'w-full')} placeholder="e.g. undeclared allergen in 1L packs"
                      onChange={(e) => setReason(e.target.value)} />
                  </div>
                </div>
                {severity && <p className="text-[11px] leading-relaxed text-muted-foreground">{SEVERITY_HELP[severity]}</p>}
                <div className="flex items-center justify-between gap-3">
                  <p className="text-[11px] tabular-nums text-muted-foreground">
                    Files against {reachable.length} of {matched.length} matched lot{plural(matched.length)} · {formatMoney(recallValueAtRisk(reachable))}
                  </p>
                  <button type="submit" className={BTN_PRIMARY}>Open recall</button>
                </div>
                <FeedbackLine feedback={lookupMsg} />
              </form>
            )}
          </div>
        </Panel>

        <div className="flex min-h-0 flex-col gap-3">
          <Panel title="Recall cases" className="min-h-[210px] flex-1" subtitle="Filed cases, newest first. A closed case stays on the record.">
            {cases.length === 0 ? (
              <EmptyState icon={ClipboardList} title="No recall has been filed"
                description="This list stays empty until a notice is filed against a real received lot. Nothing in it is pre-filled." />
            ) : (
              <Scroll className="flex-1 space-y-2 p-2">
                {cases.map((c) => (
                  <CaseCard key={c.id} recall={c} selected={c.id === selectedId}
                    onSelect={() => { setSelectedId(c.id); setCaseMsg(null); setNote(''); }} />
                ))}
              </Scroll>
            )}
          </Panel>

          <Panel title={selected ? `Case · ${selected.lotQuery}` : 'Case detail'} className="min-h-[300px] flex-1">
            {!selected ? (
              <EmptyState icon={ClipboardList} title="No case selected"
                description="Pick a case to see its lots, where it stands in the lifecycle and every action logged against it." />
            ) : (
              <SelectedCase recall={selected} note={note} feedback={caseMsg} onNote={setNote} onFeedback={setCaseMsg}
                lots={selected.affectedBatchIds.map((id) => batches.find((b) => b.id === id)).filter((b): b is ItemBatch => Boolean(b))} />
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

/** One case: where it stands, what it covers, what has been done about it. */
function SelectedCase({
  recall,
  lots,
  note,
  feedback,
  onNote,
  onFeedback,
}: {
  recall: RecallCase;
  lots: ItemBatch[];
  note: string;
  feedback: Feedback;
  onNote: (v: string) => void;
  onFeedback: (f: Feedback) => void;
}) {
  const next = nextRecallStatus(recall.status);
  const closed = recall.status === 'closed';
  const toHold = recallUnitsAtRisk(lots.map((b) => ({ qtyRemaining: batchAvailableQty(b) })));

  function run(result: RecallMutation, okText: string) {
    if (!result.ok) return onFeedback({ kind: 'bad', text: result.error });
    onNote('');
    onFeedback({ kind: 'ok', text: okText });
  }

  return (
    <Scroll className="flex-1">
      <div className="space-y-4 p-4">
        <div className="space-y-2">
          <Stepper status={recall.status} />
          <p className="text-[11px] leading-relaxed text-muted-foreground">{RECALL_STATUS_STEP_HELP[recall.status]}</p>
          {recall.reason && <p className="text-[12px] leading-relaxed text-foreground"><span className="font-semibold">Reason · </span>{recall.reason}</p>}
        </div>

        <dl className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-muted/40 p-3 sm:grid-cols-4">
          {([
            ['Class', recall.severity],
            ['Filed', day(recall.openedAt)],
            ['Units at filing', qty(recall.qtyAffected)],
            ['Value at filing', formatMoney(recall.valueAtRisk)],
          ] as const).map(([label, value]) => (
            <div key={label}>
              <dt className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{label}</dt>
              <dd className="mt-1 text-[12.5px] font-bold tabular-nums text-foreground" title={label === 'Filed' ? stamp(recall.openedAt) : undefined}>{value}</dd>
            </div>
          ))}
        </dl>

        {lots.length > 0 ? (
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            <span className="font-semibold text-foreground">{lots.map((l) => l.batchNo).join(', ')}</span> — {qty(toHold)} units are still freely
            available and need a physical hold. A recall case never moves quantity: log the hold here, then the supplier return or write-off on
            Stock ▸ Batches.
          </p>
        ) : (
          <p className="text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">
            No lot this case was filed against is still on the ledger — they have been consumed, returned or written off since it opened.
          </p>
        )}

        <div className="rounded-lg border border-border">
          <p className="border-b border-border px-3 py-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Action log · {recall.actions.length}
          </p>
          <ol className="divide-y divide-border">
            {recall.actions.map((a) => (
              <li key={a.id} className="flex gap-3 px-3 py-2">
                <span className="mt-0.5 shrink-0 text-[11px] tabular-nums text-muted-foreground" title={stamp(a.at)}>{day(a.at)}</span>
                <span className="text-[11.5px] leading-relaxed text-foreground">{a.text}</span>
              </li>
            ))}
          </ol>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[190px] flex-1">
            <label htmlFor="recall-note" className={LABEL}>{closed ? 'The record is final' : 'Action taken, or disposition on closing'}</label>
            <input id="recall-note" value={note} disabled={closed} className={cn(FIELD, 'w-full')}
              placeholder="e.g. 48 units returned to supplier, credit note 2214" onChange={(e) => onNote(e.target.value)} />
          </div>
          <button type="button" disabled={!note.trim()} className={BTN_GHOST} onClick={() => run(addRecallAction(recall.id, note), 'Action logged on the case.')}>
            Log
          </button>
          {next && (
            <button type="button" className={BTN_PRIMARY} onClick={() => run(advanceRecall(recall.id), `Case moved to ${RECALL_STATUS_LABEL[next]}.`)}>
              {next === 'closed' ? 'Close case' : `Move to ${RECALL_STATUS_LABEL[next]}`}
            </button>
          )}
          {next && next !== 'closed' && (
            <button type="button" className={BTN_GHOST} onClick={() => run(closeRecall(recall.id, note), 'Case closed early and documented.')}>
              Close now
            </button>
          )}
        </div>

        <FeedbackLine feedback={feedback} />
      </div>
    </Scroll>
  );
}
