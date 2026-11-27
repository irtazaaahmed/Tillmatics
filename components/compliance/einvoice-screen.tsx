'use client';

import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  FileText,
  Loader2,
  Plus,
  ReceiptText,
  RotateCcw,
  Settings2,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  EmptyState,
  FIELD,
  Metric,
  Panel,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  Toolbar,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  queueInvoiceFromOrder,
  requeuePending,
  retryInvoice,
  setFbrSettings,
  useEInvoice,
  type EInvoiceRecord,
  type EInvoiceStatus,
} from '@/lib/einvoice-store';
import { formatMoney, usePosOrders } from '@/lib/pos-store';
import { cn } from '@/lib/utils';

const STATUS_META: Record<EInvoiceStatus, { label: string; tone: 'good' | 'warn' | 'bad' | 'idle'; icon: typeof Clock3 }> = {
  pending: { label: 'Pending', tone: 'idle', icon: Clock3 },
  queued: { label: 'Queued', tone: 'warn', icon: Loader2 },
  accepted: { label: 'Accepted', tone: 'good', icon: CheckCircle2 },
  rejected: { label: 'Rejected', tone: 'bad', icon: XCircle },
  retrying: { label: 'Retrying', tone: 'warn', icon: RotateCcw },
};

const FILTERS = [
  { id: 'all', label: 'All', match: () => true },
  { id: 'open', label: 'Open', match: (s: EInvoiceStatus) => s === 'pending' || s === 'queued' || s === 'retrying' },
  { id: 'accepted', label: 'Accepted', match: (s: EInvoiceStatus) => s === 'accepted' },
  { id: 'rejected', label: 'Rejected', match: (s: EInvoiceStatus) => s === 'rejected' },
] as const;

type Feedback = { kind: 'ok' | 'bad' | 'warn'; text: string } | null;

function StatusCell({ record }: { record: EInvoiceRecord }) {
  const m = STATUS_META[record.status];
  const Icon = m.icon;
  return (
    <span title={record.errorText ?? undefined}>
      <StatusChip tone={m.tone} label={m.label} icon={Icon} />
    </span>
  );
}

/**
 * FBR e-invoice register. Records are prepared locally from real POS orders.
 * There is no live FBR integration in this build — the screen says so plainly
 * and never claims a transmission it did not perform.
 */
export default function EInvoiceScreen() {
  const { records, settings } = useEInvoice();
  const orders = usePosOrders();
  const [filterId, setFilterId] = useState<(typeof FILTERS)[number]['id']>('all');
  const [showConfig, setShowConfig] = useState(false);
  const [form, setForm] = useState({ pin: settings.pin, stn: settings.stn });
  const [feedback, setFeedback] = useState<Feedback>(null);

  const configured = !!settings.pin && !!settings.stn;

  const accepted = records.filter((r) => r.status === 'accepted');
  const rejected = records.filter((r) => r.status === 'rejected');
  const openValue = records
    .filter((r) => r.status !== 'accepted')
    .reduce((sum, r) => sum + r.amounts.gross, 0);

  const visible = useMemo(() => {
    const f = FILTERS.find((x) => x.id === filterId)!;
    return records.filter((r) => f.match(r.status));
  }, [records, filterId]);

  const unqueuedCount = useMemo(
    () => orders.filter((o) => o.status === 'PAID' && !records.some((r) => r.posOrderId === (o.id ?? `${o.orderNumber}-${o.createdAt}`))).length,
    [orders, records],
  );

  function queueUnreported() {
    let queued = 0;
    let refused = 0;
    // ponytail: naive O(open orders × records) scan; the register caps at 5k
    // records, so a map is only worth it if this ever runs against real FBR.
    for (const o of orders) {
      if (o.status !== 'PAID') continue;
      if (queueInvoiceFromOrder(o).ok) queued += 1;
      else refused += 1;
    }
    setFeedback(
      refused
        ? { kind: 'warn', text: `${queued} invoice${queued === 1 ? '' : 's'} added to the register; ${refused} refused (already present or amounts did not reconcile).` }
        : { kind: 'ok', text: queued ? `${queued} invoice${queued === 1 ? '' : 's'} added to the register.` : 'Every settled order is already in the register.' },
    );
  }

  function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    const out = setFbrSettings(form.pin, form.stn);
    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error ?? 'Could not save the seller details.' });
    const moved = requeuePending();
    setShowConfig(false);
    setFeedback({
      kind: 'warn',
      text: `Seller details saved. ${moved} pending record${moved === 1 ? '' : 's'} moved to queued. Nothing has been transmitted — this build has no live FBR connection.`,
    });
  }

  function retry(record: EInvoiceRecord) {
    const out = retryInvoice(record.id);
    setFeedback(out.ok ? { kind: 'ok', text: `${record.invoiceNo} re-queued for the register.` } : { kind: 'bad', text: out.error ?? 'Retry refused.' });
  }

  const columns: TableColumn[] = [
    { label: 'Invoice', width: 116 },
    { label: 'Date', width: 108 },
    { label: 'Items', width: 200 },
    { label: 'Net', width: 108, align: 'right' },
    { label: 'GST', width: 92, align: 'right' },
    { label: 'Gross', width: 112, align: 'right' },
    { label: 'Status', width: 132 },
    { label: 'Attempted', width: 108 },
    { label: '', width: 88, srLabel: 'Actions' },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Records" value={records.length} hint="Invoices prepared from settled POS orders" icon={ReceiptText} tone="neutral" />
        <Metric label="Accepted" value={accepted.length} hint={accepted.length ? 'Confirmed by a submission outcome' : 'Nothing accepted yet'} icon={CheckCircle2} tone={accepted.length ? 'good' : 'neutral'} />
        <Metric label="Rejected" value={rejected.length} hint={rejected.length ? 'Each can be retried from the register' : 'No failures outstanding'} icon={XCircle} tone={rejected.length ? 'bad' : 'good'} />
        <Metric label="Unreported value" value={formatMoney(openValue)} hint="Gross of every record short of accepted" icon={AlertTriangle} tone={openValue > 0 ? 'warn' : 'good'} />
      </div>

      <Toolbar>
        <div role="group" aria-label="Status filter" className="flex rounded-lg border border-border p-0.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterId(f.id)}
              aria-pressed={filterId === f.id}
              className={cn(
                'rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors motion-reduce:transition-none',
                filterId === f.id ? 'bg-foreground text-background' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {f.label}
            </button>
          ))}
        </div>
        <button type="button" onClick={queueUnreported} disabled={unqueuedCount === 0} className={BTN_GHOST} title="Builds register records from PAID orders">
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          Add settled orders{unqueuedCount ? ` (${unqueuedCount})` : ''}
        </button>
        <button type="button" onClick={() => setShowConfig((v) => !v)} aria-expanded={showConfig} className={cn(BTN_GHOST, 'ml-auto')}>
          <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
          {configured ? 'Edit seller PIN / STN' : 'Configure PIN / STN'}
        </button>
      </Toolbar>

      {showConfig && (
        <form onSubmit={saveSettings} className="flex shrink-0 flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-3 shadow-sm">
          <div>
            <label htmlFor="einv-pin" className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              Seller PIN (NTN)
            </label>
            <input
              id="einv-pin"
              value={form.pin}
              onChange={(e) => setForm((f) => ({ ...f, pin: e.target.value }))}
              placeholder="1234567-8"
              autoComplete="off"
              className={cn(FIELD, 'w-[180px] tabular-nums')}
            />
          </div>
          <div>
            <label htmlFor="einv-stn" className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              Seller STN
            </label>
            <input
              id="einv-stn"
              value={form.stn}
              onChange={(e) => setForm((f) => ({ ...f, stn: e.target.value }))}
              placeholder="1234567-8"
              autoComplete="off"
              className={cn(FIELD, 'w-[180px] tabular-nums')}
            />
          </div>
          <button type="submit" className={BTN_PRIMARY}>
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Save
          </button>
          <p className="max-w-[380px] text-[11px] leading-relaxed text-muted-foreground">
            Identifiers are stored on this device only. Saving them prepares records for submission; it does not transmit anything.
          </p>
        </form>
      )}

      {!configured && (
        <div className="flex shrink-0 items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-[11.5px] leading-relaxed text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p>
            No seller PIN / STN is configured, so every record stays <strong>local to this till</strong> and none has been
            transmitted. This build has <strong>no live FBR connection</strong>: the register prepares the invoice fields and
            tracks statuses so a later integration has a truthful queue to work from.
          </p>
        </div>
      )}

      <Panel
        title="Submission register"
        subtitle="One row per POS invoice prepared for FBR. Amounts come from the settled order and must reconcile to net + GST = gross."
        className="min-h-0 flex-1"
      >
        {visible.length === 0 ? (
          <EmptyState
            icon={FileText}
            title={records.length ? 'No records match this filter' : 'Nothing in the register yet'}
            description={
              records.length
                ? 'Widen the status filter to see the rest of the trail.'
                : 'Settled PAID orders become invoice records here. Use “Add settled orders” to prepare the ones already rung up.'
            }
          />
        ) : (
          <Table columns={columns} caption="FBR e-invoice submission register" ariaLabel="E-invoice register">
            {visible.map((r) => (
              <tr key={r.id} className={TABLE_ROW}>
                <td className={cn(TABLE_CELL, 'truncate font-semibold text-foreground tabular-nums')}>{r.invoiceNo}</td>
                <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')} title={new Date(r.attemptedAt).toLocaleString()}>
                  {new Date(r.attemptedAt).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })}
                </td>
                <td className={cn(TABLE_CELL, 'truncate text-muted-foreground')}>
                  {r.lines.filter((l) => l.description !== 'Discount').length} line{r.lines.length === 1 ? '' : 's'}
                  {r.lines.some((l) => l.description === 'Discount') ? ' · discounted' : ''}
                </td>
                <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>{formatMoney(r.amounts.net)}</td>
                <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>{formatMoney(r.amounts.gst)}</td>
                <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums text-foreground')}>{formatMoney(r.amounts.gross)}</td>
                <td className={TABLE_CELL}>
                  <StatusCell record={r} />
                </td>
                <td className={cn(TABLE_CELL, 'tabular-nums text-muted-foreground')} title={new Date(r.attemptedAt).toLocaleString()}>
                  {new Date(r.attemptedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                </td>
                <td className={cn(TABLE_CELL, 'text-right')}>
                  {r.status === 'rejected' && (
                    <button type="button" onClick={() => retry(r)} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')} title={`Retry ${r.invoiceNo}`}>
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Retry
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>

      <p role="status" aria-live="polite" className="min-h-[16px] shrink-0 text-[11px] leading-relaxed">
        {feedback && (
          <span
            className={
              feedback.kind === 'ok'
                ? 'text-emerald-700 dark:text-emerald-300'
                : feedback.kind === 'warn'
                  ? 'text-amber-700 dark:text-amber-300'
                  : 'text-red-700 dark:text-red-300'
            }
          >
            {feedback.text}
          </span>
        )}
      </p>
    </div>
  );
}
