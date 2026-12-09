'use client';

import { useMemo, useState } from 'react';
import {
  Building,
  Building2,
  CheckCircle2,
  FileDown,
  Landmark,
  Settings2,
  ShieldAlert,
} from 'lucide-react';
import { EmptyPanel } from '@/components/inventory/inventory-ui';
import {
  BTN_GHOST,
  BTN_PRIMARY,
  FIELD,
  Panel,
  StatusChip,
  Table,
  TABLE_CELL,
  TABLE_ROW,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  setRegistration,
  setTaxMapping,
  useTaxAuthorities,
  type AuthorityId,
} from '@/lib/tax-authority-store';
import { invoiceLabel } from '@/lib/einvoice-store';
import { formatMoney, usePosOrders, type PosOrder } from '@/lib/pos-store';
import { cn } from '@/lib/utils';

const AUTHORITIES: { id: AuthorityId; name: string; scope: string; icon: typeof Landmark }[] = [
  { id: 'fbr', name: 'FBR', scope: 'Federal Board of Revenue — GST & direct taxes', icon: Landmark },
  { id: 'pra', name: 'PRA', scope: 'Punjab Revenue Authority — PST on services', icon: Building2 },
  { id: 'sra', name: 'SRA', scope: 'Sindh Revenue Authority — PST on services', icon: Building },
];

type Feedback = { kind: 'ok' | 'bad' | 'warn'; text: string } | null;

interface AuthorityTotals {
  count: number;
  taxable: number;
  tax: number;
  orders: PosOrder[];
}

function attributedOrders(orders: PosOrder[], taxMap: Record<string, AuthorityId>, id: AuthorityId, from: number, to: number) {
  return orders.filter(
    (o) => o.status === 'PAID' && o.tax && taxMap[o.tax.name] === id && o.createdAt >= from && o.createdAt < to,
  );
}

function csvCell(v: string | number): string {
  return `"${String(v).replace(/"/g, '""')}"`;
}

/**
 * Tax authorities register for FBR / PRA / SRA. Registrations are the numbers
 * the venue holds; attribution is what the owner declares. Nothing is
 * transmitted to any authority from this build — the totals below are real
 * order math over the declared mapping, and unattributed tax is shown as
 * unattributed rather than quietly filed somewhere.
 */
export default function TaxAuthoritiesScreen() {
  const { registrations, taxMap } = useTaxAuthorities();
  const orders = usePosOrders();
  const [editing, setEditing] = useState<AuthorityId | null>(null);
  const [form, setForm] = useState({ ntn: '', strn: '' });
  const [feedback, setFeedback] = useState<Feedback>(null);

  const settled = useMemo(() => orders.filter((o) => o.status === 'PAID'), [orders]);

  const monthStart = useMemo(() => {
    const d = new Date();
    d.setDate(1);
    d.setHours(0, 0, 0, 0);
    return d;
  }, []);
  const monthEnd = useMemo(() => {
    const d = new Date(monthStart);
    d.setMonth(d.getMonth() + 1);
    return d;
  }, [monthStart]);

  const totals = useMemo(() => {
    const out: Record<AuthorityId, AuthorityTotals> = {
      fbr: { count: 0, taxable: 0, tax: 0, orders: [] },
      pra: { count: 0, taxable: 0, tax: 0, orders: [] },
      sra: { count: 0, taxable: 0, tax: 0, orders: [] },
    };
    for (const a of AUTHORITIES) {
      const list = attributedOrders(settled, taxMap, a.id, monthStart.getTime(), monthEnd.getTime());
      out[a.id] = {
        count: list.length,
        taxable: list.reduce((s, o) => s + o.subtotal - (o.discount?.amount ?? 0), 0),
        tax: list.reduce((s, o) => s + (o.tax?.amount ?? 0), 0),
        orders: list,
      };
    }
    return out;
  }, [settled, taxMap, monthStart, monthEnd]);

  const taxNames = useMemo(
    () => [...new Set(settled.map((o) => o.tax?.name).filter((n): n is string => !!n))].sort(),
    [settled],
  );

  const unattributed = useMemo(() => {
    const list = settled.filter((o) => o.tax && !taxMap[o.tax.name]);
    return { count: list.length, tax: list.reduce((s, o) => s + (o.tax?.amount ?? 0), 0) };
  }, [settled, taxMap]);

  function openForm(id: AuthorityId) {
    setEditing(id);
    setForm({ ntn: registrations[id].ntn, strn: registrations[id].strn });
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    const out = setRegistration(editing, form.ntn, form.strn);
    if (!out.ok) return setFeedback({ kind: 'bad', text: out.error ?? 'Could not save the registration.' });
    const name = AUTHORITIES.find((a) => a.id === editing)!.name;
    setEditing(null);
    setFeedback({
      kind: 'ok',
      text: `${name} registration saved on this device. Nothing has been transmitted — this build has no live connection to any authority.`,
    });
  }

  function exportCsv(id: AuthorityId) {
    const list = totals[id].orders;
    if (!list.length) return;
    const rows = [
      ['Invoice', 'Date', 'Taxable', 'Tax', 'Rate %', 'Tax amount'].map(csvCell).join(','),
      ...list.map((o) =>
        [
          invoiceLabel(o.orderNumber),
          new Date(o.createdAt).toLocaleDateString(),
          (o.subtotal - (o.discount?.amount ?? 0)).toFixed(2),
          o.tax!.name,
          o.tax!.rate,
          o.tax!.amount.toFixed(2),
        ].map(csvCell).join(','),
      ),
    ].join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows], { type: 'text/csv' }));
    a.download = `${id}-attributed-${monthStart.getFullYear()}-${String(monthStart.getMonth() + 1).padStart(2, '0')}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    setFeedback({ kind: 'warn', text: `${list.length} attributed invoices exported. This file is prepared for filing; it was not sent anywhere.` });
  }

  const columns: TableColumn[] = [
    { label: 'Tax', width: 160 },
    { label: 'Rate', width: 80, align: 'right' },
    { label: 'Settled orders', width: 120, align: 'right' },
    { label: 'Tax collected', width: 140, align: 'right' },
    { label: 'Filed under', width: 170 },
  ];

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex shrink-0 items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-[11.5px] leading-relaxed text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          Nothing is transmitted from this build to the FBR, PRA or SRA. This register stores the registrations the venue
          holds and attributes collected tax to authorities <strong>as declared here</strong>; a later integration has an
          honest, reconciled queue to work from.
        </p>
      </div>

      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {AUTHORITIES.map((a) => {
          const reg = registrations[a.id];
          const t = totals[a.id];
          const Icon = a.icon;
          return (
            <div key={a.id} className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <Icon className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-bold text-foreground">{a.name}</p>
                    <p className="text-[11px] text-muted-foreground">{a.scope}</p>
                  </div>
                </div>
                <StatusChip
                  tone={reg.ntn ? 'good' : 'idle'}
                  label={reg.ntn ? 'Registered' : 'Not configured'}
                  icon={reg.ntn ? CheckCircle2 : undefined}
                />
              </div>
              {reg.ntn && (
                <p className="text-[11px] tabular-nums text-muted-foreground">
                  NTN {reg.ntn} · STRN {reg.strn}
                </p>
              )}
              <div className="grid grid-cols-3 gap-2 border-t border-border pt-3 text-center">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Invoices</p>
                  <p className="text-sm font-bold tabular-nums text-foreground">{t.count}</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Taxable</p>
                  <p className="text-sm font-bold tabular-nums text-foreground">{formatMoney(t.taxable)}</p>
                </div>
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Tax</p>
                  <p className="text-sm font-bold tabular-nums text-foreground">{formatMoney(t.tax)}</p>
                </div>
              </div>
              <p className="text-[10px] text-muted-foreground">
                {monthStart.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}, attributed by the mapping below
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={() => openForm(a.id)} className={cn(BTN_GHOST, 'flex-1')}>
                  <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {reg.ntn ? 'Edit registration' : 'Register'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {editing && (
        <form onSubmit={save} className="flex shrink-0 flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-3 shadow-sm">
          <div>
            <label htmlFor="ta-ntn" className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              NTN — {AUTHORITIES.find((a) => a.id === editing)?.name}
            </label>
            <input
              id="ta-ntn"
              value={form.ntn}
              onChange={(e) => setForm((f) => ({ ...f, ntn: e.target.value }))}
              placeholder="1234567-8"
              autoComplete="off"
              className={cn(FIELD, 'w-[180px] tabular-nums')}
            />
          </div>
          <div>
            <label htmlFor="ta-strn" className="mb-1 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              STRN / PSTN
            </label>
            <input
              id="ta-strn"
              value={form.strn}
              onChange={(e) => setForm((f) => ({ ...f, strn: e.target.value }))}
              placeholder="Registration number"
              autoComplete="off"
              className={cn(FIELD, 'w-[200px] tabular-nums')}
            />
          </div>
          <button type="submit" className={BTN_PRIMARY}>
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Save
          </button>
          <button type="button" onClick={() => setEditing(null)} className={BTN_GHOST}>
            Cancel
          </button>
          <p className="max-w-[360px] text-[11px] leading-relaxed text-muted-foreground">
            Identifiers are stored on this device only and recorded in the audit trail. Saving them registers the number;
            it does not transmit anything.
          </p>
        </form>
      )}

      <Panel
        title="Tax attribution"
        subtitle={
          taxNames.length === 0
            ? 'Taxes appear in this table as they are stamped at checkout.'
            : unattributed.count
              ? `${unattributed.count} settled order${unattributed.count === 1 ? '' : 's'} carrying ${formatMoney(unattributed.tax)} of tax collected are not yet attributed to any authority.`
              : 'Every settled order carrying tax is attributed to an authority.'
        }
        className="min-h-0 flex-1"
        bodyClassName="flex flex-col"
      >
        <Table columns={columns} caption="Collected taxes and the authority each is filed under" ariaLabel="Tax attribution" empty={taxNames.length === 0}>
          {taxNames.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="px-3 py-0 align-middle">
                <EmptyPanel row title="No tax has been collected yet" />
              </td>
            </tr>
          )}
            {taxNames.map((name) => {
              const list = settled.filter((o) => o.tax?.name === name);
              const sum = list.reduce((s, o) => s + (o.tax?.amount ?? 0), 0);
              return (
                <tr key={name} className={TABLE_ROW}>
                  <td className={cn(TABLE_CELL, 'font-semibold text-foreground')}>{name}</td>
                  <td className={cn(TABLE_CELL, 'text-right tabular-nums text-muted-foreground')}>
                    {list[0]?.tax?.rate != null ? `${list[0].tax.rate}%` : '—'}
                  </td>
                  <td className={cn(TABLE_CELL, 'text-right tabular-nums text-muted-foreground')}>{list.length}</td>
                  <td className={cn(TABLE_CELL, 'text-right tabular-nums text-foreground')}>{formatMoney(sum)}</td>
                  <td className={TABLE_CELL}>
                    <select
                      value={taxMap[name] ?? ''}
                      onChange={(e) => setTaxMapping(name, (e.target.value || null) as AuthorityId | null)}
                      aria-label={`Authority for ${name}`}
                      className={cn(FIELD, 'h-8 w-[150px]')}
                    >
                      <option value="">Unassigned</option>
                      {AUTHORITIES.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              );
            })}
        </Table>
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
