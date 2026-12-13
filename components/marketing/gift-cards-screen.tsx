'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// CRM ▸ Gift Cards — Issued Gift Cards backed by the CRM Credit Ledger.

import { useEffect, useMemo, useState } from 'react';
import {
  Ban,
  ChevronDown,
  CircleDollarSign,
  Copy,
  Gift,
  Search,
  Send,
  Ticket,
} from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Textarea,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  cardTotals,
  issueGiftCard,
  useGiftCards,
  voidGiftCard,
  type GiftCard,
} from '@/lib/gift-card-store';
import { normalizePhone, useCustomers } from '@/lib/crm-store';
import { formatMoney } from '@/lib/pos-store';
import { registerExportProvider } from '@/lib/csv-export';
import { clickToChatLink } from '@/lib/whatsapp-store';

/* -------------------------------- Constants ------------------------------- */

const rs = (n: number) => formatMoney(n, true);

const COL_WIDTHS = [165, 220, 120, 100, 125, 115, 95, 100];
const TABLE_MIN_W = COL_WIDTHS.reduce((a, b) => a + b, 0);

function ColGroup({ widths }: { widths: number[] }) {
  return (
    <colgroup>
      {widths.map((w, i) => (
        <col key={i} style={{ width: `${w}px` }} />
      ))}
    </colgroup>
  );
}

const stamp = (iso: string | null) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

/* ---------------------------------- Root ---------------------------------- */

export default function GiftCardsScreen() {
  const cards = useGiftCards();
  const customers = useCustomers();
  const { push } = useToast();

  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'void'>('all');
  const [statusOpen, setStatusOpen] = useState(false);

  // Card preview / share modal
  const [previewCard, setPreviewCard] = useState<GiftCard | null>(null);

  // Issue modal
  const [issuing, setIssuing] = useState(false);
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [issueErr, setIssueErr] = useState<string | null>(null);

  // Void modal
  const [voiding, setVoiding] = useState<GiftCard | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidErr, setVoidErr] = useState<string | null>(null);

  useEffect(() => {
    const onIssue = () => {
      setPhone('');
      setName('');
      setAmount('');
      setNote('');
      setIssueErr(null);
      setIssuing(true);
    };
    window.addEventListener('pos:crm-issue-card', onIssue as EventListener);
    return () => window.removeEventListener('pos:crm-issue-card', onIssue as EventListener);
  }, []);

  const totals = useMemo(() => cardTotals(cards), [cards]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return cards.filter((c) => {
      if (status !== 'all' && c.status.toLowerCase() !== status) return false;
      if (!q) return true;
      return (
        c.code.toLowerCase().includes(q) ||
        c.customerName.toLowerCase().includes(q) ||
        c.customerPhone.toLowerCase().includes(q)
      );
    });
  }, [cards, query, status]);

  const filteredValue = useMemo(() => rows.reduce((s, c) => s + c.amount, 0), [rows]);

  const matchedCustomer = useMemo(() => {
    const norm = normalizePhone(phone);
    if (!norm || norm.length < 7) return null;
    return customers.find((c) => normalizePhone(c.phone) === norm) ?? null;
  }, [phone, customers]);

  useEffect(() => {
    return registerExportProvider('gift-cards', () => ({
      filename: 'crm-gift-cards',
      headers: ['Card Code', 'Recipient', 'Phone', 'Value', 'Status', 'Issued', 'Issued By', 'Ledger Txn', 'Note'],
      rows: rows.map((c) => [
        c.code,
        c.customerName,
        c.customerPhone,
        c.amount,
        c.status,
        c.createdAt,
        c.createdBy ?? '',
        `#${c.txnId}`,
        c.note ?? '',
      ]),
    }));
  }, [rows]);

  const handleIssue = () => {
    setIssueErr(null);
    const result = issueGiftCard({ phone, name, amount: Number(amount), note });
    if (!result.ok) {
      setIssueErr(result.error);
      return;
    }
    push(`Issued gift card ${result.card.code} (${rs(result.card.amount)})`);
    setIssuing(false);
  };

  const handleVoid = () => {
    if (!voiding) return;
    setVoidErr(null);
    const result = voidGiftCard(voiding.code, voidReason);
    if (!result.ok) {
      setVoidErr(result.error);
      return;
    }
    push(`Voided gift card ${voiding.code}`);
    setVoiding(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Cards Issued"
          value={String(cards.length)}
          delta=""
          positive
          hint={`${totals.activeCount} active · ${totals.voidedCount} voided`}
          icon={Ticket}
        />
        <StatCard
          label="Value Issued"
          value={rs(totals.issuedValue)}
          delta=""
          positive
          hint="Total value issued on this device"
          icon={Gift}
        />
        <StatCard
          label="Outstanding Credit"
          value={rs(totals.outstanding)}
          delta=""
          positive={totals.activeCount === 0}
          hint={`${totals.activeCount} card${totals.activeCount === 1 ? '' : 's'} still on account`}
          icon={CircleDollarSign}
        />
        <StatCard
          label="Voided Value"
          value={rs(totals.voidedValue)}
          delta=""
          positive={totals.voidedCount === 0}
          hint={`${totals.voidedCount} reversed from ledger`}
          icon={Ban}
        />
      </div>

      {/* Row 2: Streamlined Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search card code, recipient name, or phone..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={statusOpen} onOpenChange={setStatusOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>
                {status === 'all' ? 'All Statuses' : status === 'active' ? 'Active' : 'Void'}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${statusOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {(
              [
                ['all', 'All Statuses'],
                ['active', 'Active'],
                ['void', 'Void'],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setStatus(k);
                  setStatusOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  status === k ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {lbl}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>
      </div>

      {/* Row 3: ERP Table with Pinned Bottom Total */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${rows.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <ColGroup widths={COL_WIDTHS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Card Code</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Recipient</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Value</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Issued</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Issued By</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Ledger</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title={cards.length === 0 ? 'No gift cards issued yet' : 'No cards match your filter'} />
                  </td>
                </tr>
              ) : (
                rows.map((c) => (
                  <tr key={c.code} className="transition-colors hover:bg-gray-50">
                    <td className="px-3 py-2.5 align-middle">
                      <p className="font-mono text-[11px] font-semibold text-gray-900">{c.code}</p>
                      {c.note && <p className="truncate text-[10px] text-gray-400">{c.note}</p>}
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <p className="truncate font-semibold text-gray-900">{c.customerName}</p>
                      <p className="text-[10px] text-gray-400">{c.customerPhone}</p>
                    </td>
                    <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                      {rs(c.amount)}
                    </td>
                    <td className="px-3 py-2.5 align-middle">
                      <span
                        className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${
                          c.status === 'Active'
                            ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15'
                            : 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15'
                        }`}
                      >
                        {c.status}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 align-middle text-gray-600">{stamp(c.createdAt)}</td>
                    <td className="px-3 py-2.5 align-middle text-gray-600">{c.createdBy || '—'}</td>
                    <td className="px-3 py-2.5 align-middle font-mono text-[11px] text-gray-500">
                      #{c.txnId}
                    </td>
                    <td className="px-3 py-2.5 text-right align-middle">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => setPreviewCard(c)}
                          title="Preview & share gift card"
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-gray-600 transition-colors hover:bg-gray-100 hover:text-gray-900"
                        >
                          <Send className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={c.status === 'Void'}
                          onClick={() => {
                            setVoiding(c);
                            setVoidReason('');
                            setVoidErr(null);
                          }}
                          title={
                            c.status === 'Void'
                              ? `Voided by ${c.voidedBy || '—'} on ${stamp(c.voidedAt)}`
                              : 'Void gift card'
                          }
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-red-600 transition-colors hover:bg-red-50 disabled:opacity-30"
                        >
                          <Ban className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {rows.length > 0 && (
          <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
            <table
              data-erp-table="true"
              className="w-full border-collapse text-[12px]"
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <ColGroup widths={COL_WIDTHS} />
              <tfoot className="font-semibold">
                <tr className="tabular-nums">
                  <td className="text-gray-900">Total ({rows.length})</td>
                  <td />
                  <td className="text-gray-900">{rs(filteredValue)}</td>
                  <td />
                  <td />
                  <td />
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Issue Gift Card Modal */}
      {issuing && (
        <Modal
          open={issuing}
          onClose={() => setIssuing(false)}
          title="Issue Gift Card"
          subtitle="Adds prepaid credit directly to the recipient's CRM wallet"
          maxWidth="440px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setIssuing(false)}>
                Cancel
              </Button>
              <Button onClick={handleIssue}>Issue Card</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {issueErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {issueErr}
              </div>
            )}
            <div>
              <FieldLabel>Recipient Phone *</FieldLabel>
              <Input
                value={phone}
                onChange={(e) => {
                  const v = e.target.value;
                  setPhone(v);
                  const norm = normalizePhone(v);
                  const hit = norm.length >= 7 ? customers.find((c) => normalizePhone(c.phone) === norm) : null;
                  if (hit && !name.trim()) setName(hit.name);
                }}
                placeholder="0300-1234567"
              />
              {matchedCustomer && (
                <p className={`mt-1 text-[11px] ${matchedCustomer.status === 'Blacklisted' ? 'text-red-600 font-medium' : 'text-gray-500'}`}>
                  Matched: <strong className="text-gray-900">{matchedCustomer.name}</strong> · Wallet: {rs(matchedCustomer.creditBalance)}
                  {matchedCustomer.status === 'Blacklisted' ? ' (Blacklisted)' : ''}
                </p>
              )}
            </div>
            <div>
              <FieldLabel>Recipient Name</FieldLabel>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Optional — auto-matched if existing customer"
              />
            </div>
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <FieldLabel>Card Value (Rs) *</FieldLabel>
                <div className="flex items-center gap-1">
                  {[1000, 2500, 5000, 10000].map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setAmount(String(v))}
                      className="rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[10px] font-medium text-gray-700 hover:bg-gray-100"
                    >
                      {v.toLocaleString()}
                    </button>
                  ))}
                </div>
              </div>
              <Input
                type="number"
                min="1"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="2500"
              />
            </div>
            <div>
              <FieldLabel>Note</FieldLabel>
              <Textarea
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Birthday gift, corporate voucher..."
              />
            </div>
          </div>
        </Modal>
      )}

      {/* Digital Gift Card Preview & Share Modal */}
      {previewCard && (
        <Modal
          open
          onClose={() => setPreviewCard(null)}
          title={`Gift Card · ${previewCard.code}`}
          subtitle={`${previewCard.customerName} · ${previewCard.customerPhone}`}
          maxWidth="460px"
          footer={
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  navigator.clipboard?.writeText(previewCard.code).then(
                    () => push(`Copied code ${previewCard.code}`, 'success'),
                    () => push('Could not copy code'),
                  );
                }}
              >
                <Copy className="h-3.5 w-3.5" />
                Copy Code
              </Button>
              {previewCard.customerPhone && previewCard.status === 'Active' && (
                <Button
                  onClick={() => {
                    const msg = `🎁 Gift Card for ${previewCard.customerName}!\nCode: ${previewCard.code}\nValue: ${rs(previewCard.amount)}${previewCard.note ? `\nNote: ${previewCard.note}` : ''}\nCredited to your restaurant wallet — present at checkout anytime.`;
                    const url = clickToChatLink(previewCard.customerPhone, msg);
                    if (url) window.open(url, '_blank', 'noopener,noreferrer');
                  }}
                >
                  <Send className="h-3.5 w-3.5" />
                  Share on WhatsApp
                </Button>
              )}
              <Button variant="secondary" onClick={() => setPreviewCard(null)}>
                Close
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="rounded-xl bg-gradient-to-br from-neutral-900 to-black p-5 text-white shadow-md">
              <div className="flex items-center justify-between text-[11px] text-white/60">
                <span>DIGITAL GIFT VOUCHER</span>
                <span>{previewCard.status.toUpperCase()}</span>
              </div>
              <p className="mt-3 text-2xl font-bold tabular-nums">{rs(previewCard.amount)}</p>
              <p className="mt-1 font-mono text-sm tracking-widest text-white/90">{previewCard.code}</p>
              <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3 text-xs text-white/80">
                <span>{previewCard.customerName}</span>
                <span>Issued {stamp(previewCard.createdAt)}</span>
              </div>
            </div>

            {(() => {
              const cust = customers.find((x) => x.id === previewCard.customerId);
              return (
                <div className="divide-y divide-gray-100 rounded-lg border border-gray-200 text-xs">
                  <div className="flex items-center justify-between px-3.5 py-2">
                    <span className="text-gray-500">Current Customer Wallet</span>
                    <span className="font-semibold tabular-nums text-gray-900">
                      {cust ? rs(cust.creditBalance) : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between px-3.5 py-2">
                    <span className="text-gray-500">Ledger Reference</span>
                    <span className="font-mono text-gray-800">#{previewCard.txnId}</span>
                  </div>
                  {previewCard.note && (
                    <div className="flex items-center justify-between px-3.5 py-2">
                      <span className="text-gray-500">Note</span>
                      <span className="text-gray-800">{previewCard.note}</span>
                    </div>
                  )}
                  {previewCard.status === 'Void' && (
                    <div className="flex items-center justify-between px-3.5 py-2 text-red-600">
                      <span>Voided by {previewCard.voidedBy || '—'}</span>
                      <span>{previewCard.voidReason || stamp(previewCard.voidedAt)}</span>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        </Modal>
      )}

      {/* Void Gift Card Modal */}
      {voiding && (
        <Modal
          open={!!voiding}
          onClose={() => setVoiding(null)}
          title={`Void Gift Card — ${voiding.code}`}
          subtitle={`Reverses ${rs(voiding.amount)} from ${voiding.customerName}'s credit ledger`}
          maxWidth="420px"
          footer={
            <>
              <Button variant="secondary" onClick={() => setVoiding(null)}>
                Cancel
              </Button>
              <Button onClick={handleVoid}>Confirm Void</Button>
            </>
          }
        >
          <div className="space-y-3.5">
            {voidErr && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {voidErr}
              </div>
            )}
            <div>
              <FieldLabel>Reason for Voiding</FieldLabel>
              <Textarea
                rows={2}
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Issued in error, refunded at counter..."
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
