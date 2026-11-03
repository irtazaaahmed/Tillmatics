'use client';

// Marketing → Gift Cards.
//
// A card is a record, not a wallet: issuing one calls the gift-card store, which
// posts the value into the CRM credit ledger — the same money the till already
// settles against. So "Outstanding" here is the value of cards whose credit is
// still sitting on a customer account, and voiding one reverses it through the same
// writer rather than editing a number in two places.

import { useMemo, useState } from 'react';
import { Ban, CreditCard, Plus, Search, Ticket } from 'lucide-react';
import {
  ActionCell,
  ActionIconBtn,
  Badge,
  Button,
  Card,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Textarea,
  money,
} from '@/components/inventory/inventory-ui';
import { StatCard } from '@/components/reports/report-ui';
import { FilterSelect } from '@/components/marketing/filter-select';
import {
  cardTotals,
  issueGiftCard,
  useGiftCards,
  voidGiftCard,
  type GiftCard,
} from '@/lib/gift-card-store';

const COLS = [
  { key: 'code', label: 'Card code', cls: 'text-left pl-16' },
  { key: 'recipient', label: 'Recipient', cls: 'text-left' },
  { key: 'value', label: 'Value', cls: 'text-center' },
  { key: 'status', label: 'Status', cls: 'text-center' },
  { key: 'issued', label: 'Issued', cls: 'text-center' },
  { key: 'by', label: 'By', cls: 'text-center' },
  { key: 'ledger', label: 'Ledger row', cls: 'text-center' },
  { key: 'actions', label: 'Actions', cls: 'text-right pr-3' },
] as const;

const TABLE_MIN_WIDTH = 1040;

function CardColGroup() {
  return (
    <colgroup>
      <col style={{ width: '15%' }} />
      <col style={{ width: '22%' }} />
      <col style={{ width: '11%' }} />
      <col style={{ width: '10%' }} />
      <col style={{ width: '13%' }} />
      <col style={{ width: '11%' }} />
      <col style={{ width: '9%' }} />
      <col style={{ width: '9%' }} />
    </colgroup>
  );
}

const stamp = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

export default function GiftCardsScreen() {
  const cards = useGiftCards();
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [issuing, setIssuing] = useState(false);
  const [voiding, setVoiding] = useState<GiftCard | null>(null);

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

  return (
    <div className="flex h-full flex-col gap-5">
      <div className="grid w-full grid-cols-2 gap-2 lg:grid-cols-4">
        <StatCard label="Cards issued" value={String(cards.length)} delta="" positive hint="Every card on this device" />
        <StatCard label="Value issued" value={money(totals.issuedValue)} delta="" positive hint="Including cards later voided" />
        <StatCard
          label="Outstanding credit"
          value={money(totals.outstanding)}
          delta=""
          positive={totals.activeCount === 0}
          hint={`${totals.activeCount} card${totals.activeCount === 1 ? '' : 's'} still on account`}
        />
        <StatCard
          label="Voided"
          value={money(totals.voidedValue)}
          delta=""
          positive={totals.voidedCount === 0}
          hint={`${totals.voidedCount} reversed with credit taken back`}
        />
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 bg-white p-3 shadow-sm">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search code, recipient name or phone..."
            className="w-full rounded-lg border border-gray-200 bg-white py-2.5 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <FilterSelect
          value={status}
          onChange={setStatus}
          options={[
            { key: 'all', label: 'All Statuses' },
            { key: 'active', label: 'Active' },
            { key: 'void', label: 'Void' },
          ]}
        />

        <Button onClick={() => setIssuing(true)}>
          <Plus className="h-4 w-4" />
          Issue card
        </Button>
      </div>

      <Card className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {cards.length === 0 ? (
          <EmptyPanel
            icon={Ticket}
            title="No gift cards issued yet"
            hint="Issuing a card puts its value on the recipient's account as credit they can spend at the till."
          />
        ) : rows.length === 0 ? (
          <EmptyPanel icon={Search} title="No cards match your filters" />
        ) : (
          <div className="inv-no-scrollbar flex min-h-0 flex-1 flex-col overflow-x-auto overflow-y-hidden" style={{ minWidth: TABLE_MIN_WIDTH }}>
            <table className="w-full table-fixed border-collapse text-[12px]" style={{ minWidth: TABLE_MIN_WIDTH }}>
              <CardColGroup />
              <thead>
                <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                  {COLS.map((c) => (
                    <th key={c.key} className={`whitespace-nowrap px-3 py-3 font-normal ${c.cls}`}>
                      <div className={`flex items-center ${c.cls.startsWith('text-left') ? 'justify-start' : c.cls.startsWith('text-right') ? 'justify-end' : 'justify-center'}`}>
                        {c.label}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
            </table>

            <div className="inv-no-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto" style={{ minWidth: TABLE_MIN_WIDTH }}>
              <table className="w-full table-fixed border-collapse text-[12px]" style={{ minWidth: TABLE_MIN_WIDTH }}>
                <CardColGroup />
                <tbody>
                  {rows.map((c) => (
                    <tr key={c.code} className="group cursor-default border-b border-gray-100 transition-colors hover:bg-gray-50">
                      <td className="px-3 py-3 pl-16 text-left">
                        <span className="font-mono text-[12px] font-bold text-gray-900">{c.code}</span>
                        {c.note && <span className="mt-0.5 block truncate text-[11px] text-gray-500">{c.note}</span>}
                      </td>
                      <td className="px-3 py-3 text-left">
                        <div className="truncate text-[12px] font-semibold text-gray-900">{c.customerName}</div>
                        <div className="text-[11px] text-gray-500">{c.customerPhone}</div>
                      </td>
                      <td className="px-3 py-3 text-center font-semibold tabular-nums text-gray-900">{money(c.amount)}</td>
                      <td className="px-3 py-3 text-center">
                        <Badge className={c.status === 'Active' ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}>
                          {c.status}
                        </Badge>
                      </td>
                      <td className="px-3 py-3 text-center text-gray-500">{stamp(c.createdAt)}</td>
                      <td className="px-3 py-3 text-center text-gray-700">{c.createdBy || '—'}</td>
                      <td className="px-3 py-3 text-center tabular-nums text-gray-500">#{c.txnId}</td>
                      <td className="px-3 py-3 text-right">
                        <ActionCell>
                          <ActionIconBtn
                            label="Void this card"
                            tone="danger"
                            disabled={c.status === 'Void'}
                            title={c.status === 'Void' ? `Voided by ${c.voidedBy || '—'} on ${stamp(c.voidedAt || '')}` : 'Void this card'}
                            onClick={() => setVoiding(c)}
                          >
                            <Ban className="h-3.5 w-3.5" />
                          </ActionIconBtn>
                        </ActionCell>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Card>

      {issuing && <IssueModal onClose={() => setIssuing(false)} />}
      {voiding && <VoidModal card={voiding} onClose={() => setVoiding(null)} />}
    </div>
  );
}

/* --------------------------------- issuing --------------------------------- */

function IssueModal({ onClose }: { onClose: () => void }) {
  const [phone, setPhone] = useState('');
  const [name, setName] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const submit = () => {
    setError('');
    const result = issueGiftCard({ phone, name, amount: Number(amount), note });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      icon={<CreditCard className="h-5 w-5" />}
      title="Issue a gift card"
      subtitle="The value is added to the recipient's account credit, which the till spends in the normal way."
      panelClassName="mt-12"
      bodyClassName="overflow-hidden"
      maxWidth="420px"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={submit}>Issue card</Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <FieldLabel className="text-[10px]">
              Recipient phone <span className="text-red-500">*</span>
            </FieldLabel>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="0300 1234567" autoFocus />
          </div>
          <div>
            <FieldLabel className="text-[10px]">Recipient name</FieldLabel>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Optional — saved with the customer" />
          </div>
        </div>

        <div>
          <FieldLabel className="text-[10px]">
            Card value (Rs) <span className="text-red-500">*</span>
          </FieldLabel>
          <Input type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="2500" />
        </div>

        <div>
          <FieldLabel className="text-[10px]">Note</FieldLabel>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Sold at counter, corporate gift, apology..." />
        </div>

        <p className="rounded-lg bg-gray-50 px-3 py-2 text-[11px] text-gray-500">
          A phone number the CRM has never seen becomes a new customer, exactly as it does at the till.
        </p>

        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] font-semibold text-red-700">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/* ---------------------------------- void ----------------------------------- */

function VoidModal({ card, onClose }: { card: GiftCard; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');

  const submit = () => {
    setError('');
    const result = voidGiftCard(card.code, reason);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onClose();
  };

  return (
    <Modal
      open
      onClose={onClose}
      icon={<Ban className="h-5 w-5" />}
      title={`Void ${card.code}`}
      subtitle={`${money(card.amount)} on ${card.customerName}'s account will be taken back.`}
      panelClassName="mt-12"
      bodyClassName="overflow-hidden"
      maxWidth="420px"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="danger" onClick={submit}>
            Void card
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <div>
          <FieldLabel className="text-[10px]">Reason</FieldLabel>
          <Textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            placeholder="Why is this card being reversed? It is written into the ledger row."
            autoFocus
          />
        </div>

        <div className="rounded-lg bg-gray-50 px-3 py-2 text-[11px] text-gray-500">
          Reversing posts one credit-ledger row of {money(card.amount)} against{' '}
          {card.customerName}. If they have already spent part of it, their balance drops by the full
          card value — the ledger will refuse the reversal rather than push them past their credit
          limit, and the card stays active.
        </div>

        {error && (
          <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[12px] font-semibold text-red-700">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
