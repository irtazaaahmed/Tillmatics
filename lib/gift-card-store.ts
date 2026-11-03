'use client';

// Gift cards — a thin record over money that already lives in the CRM credit ledger.
//
// There is no second balance here. Issuing a card calls the CRM's own
// `addCreditTransaction('Credit Added')`, which is the same writer the Credit Ledger
// screen and the till's settle path use, so the value lands in the customer's
// `creditBalance` exactly once and is spent by the existing FIFO bill settlement.
// Voiding reverses it through the same writer with a 'Credit Used' row. A card
// therefore has two honest states: Active (the credit is in the wallet) and Void
// (the credit has been taken back). Anything beyond that — "partly spent",
// "claimed at the counter" — is not knowable from this record, so it is not faked.

import { useSyncExternalStore } from 'react';
import { getCurrency } from '@/lib/pos-store';
import { logActivity } from '@/lib/audit-store';
import {
  addCreditTransaction,
  findCustomerByPhone,
  normalizePhone,
  upsertCustomer,
  type CreditTransaction,
  type Customer,
} from '@/lib/crm-store';
import { actorName } from '@/lib/session-store';

export type GiftCardStatus = 'Active' | 'Void';

export interface GiftCard {
  code: string;
  amount: number;
  customerId: number;
  customerName: string;
  customerPhone: string;
  status: GiftCardStatus;
  createdAt: string;
  createdBy: string;
  /** The ledger row this card posted. The single proof that money moved. */
  txnId: number;
  voidedAt: string | null;
  voidedBy: string | null;
  voidReason: string;
  note: string;
}

export type GiftCardResult =
  | { ok: true; card: GiftCard; txn: CreditTransaction }
  | { ok: false; error: string };

const GIFT_CARDS_KEY = 'pos:gift-cards';

let cards: GiftCard[] = [];
let hydrated = false;
const listeners = new Set<() => void>();

function persist() {
  try {
    window.localStorage.setItem(GIFT_CARDS_KEY, JSON.stringify(cards));
  } catch {
    /* quota / private mode — this tab keeps its own copy */
  }
}

const emit = () => listeners.forEach((l) => l());

function hydrate() {
  if (hydrated || typeof window === 'undefined') return;
  hydrated = true;
  try {
    const raw = window.localStorage.getItem(GIFT_CARDS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      cards = Array.isArray(parsed) ? parsed : [];
    }
    window.addEventListener('storage', (e) => {
      if (e.key === GIFT_CARDS_KEY && e.newValue) {
        try {
          const next = JSON.parse(e.newValue);
          cards = Array.isArray(next) ? next : cards;
          emit();
        } catch {
          /* ignore malformed cross-tab payload */
        }
      }
    });
    emit();
  } catch {
    /* ignore malformed storage */
  }
}

/* -------------------------------- Pure rules ------------------------------- */

/** What an issue must reject before any money is touched. */
export function validateIssue(input: { phone: string; amount: number }): string | null {
  if (!normalizePhone(input.phone)) return 'Enter the recipient phone number.';
  if (!Number.isFinite(input.amount) || input.amount <= 0) return `Card value must be more than ${getCurrency().symbol} 0.`;
  if (input.amount > 1_000_000) return 'Card value is too large.';
  return null;
}

/** `GC-1234-5678`, retried until it is not already in use. */
export function makeCardCode(taken: Set<string>, random = Math.random): string {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const block = () => String(Math.floor(random() * 9000) + 1000);
    const code = `GC-${block()}-${block()}`;
    if (!taken.has(code)) return code;
  }
  // 50 collisions on a 9000x9000 space is not a real risk; the timestamp tail
  // keeps the card unique rather than letting the loop hand back a used code.
  return `GC-${Date.now().toString().slice(-8)}`;
}

export function cardTotals(list: GiftCard[]) {
  const active = list.filter((c) => c.status === 'Active');
  const voided = list.filter((c) => c.status === 'Void');
  return {
    issuedValue: list.reduce((s, c) => s + c.amount, 0),
    outstanding: active.reduce((s, c) => s + c.amount, 0),
    voidedValue: voided.reduce((s, c) => s + c.amount, 0),
    activeCount: active.length,
    voidedCount: voided.length,
  };
}

/* --------------------------------- Writes --------------------------------- */

/**
 * Issue a card: find-or-create the customer by phone (the same upsert the till
 * uses for a walk-in), then post the value as prepaid credit. If the ledger
 * refuses — blacklisted, or the customer's credit limit would be breached — no
 * card is written, so the two stores can never disagree.
 */
export function issueGiftCard(input: {
  phone: string;
  name?: string;
  amount: number;
  note?: string;
  staffName?: string;
}): GiftCardResult {
  const error = validateIssue(input);
  if (error) return { ok: false, error };

  hydrate();
  const phone = normalizePhone(input.phone);
  const existing = findCustomerByPhone(phone);
  const customer: Customer = upsertCustomer(
    existing && input.name?.trim() ? { phone, name: input.name.trim() } : { phone, name: input.name },
  );

  const txn = addCreditTransaction({
    customerId: customer.id,
    type: 'Credit Added',
    amount: input.amount,
    description: `Gift card issued to ${customer.name}`,
    staffName: input.staffName ?? actorName(),
  });
  if (!txn) {
    return { ok: false, error: 'The credit ledger refused this card (blacklisted or over the credit limit).' };
  }

  const card: GiftCard = {
    code: makeCardCode(new Set(cards.map((c) => c.code))),
    amount: input.amount,
    customerId: customer.id,
    customerName: customer.name,
    customerPhone: customer.phone,
    status: 'Active',
    createdAt: new Date().toISOString(),
    createdBy: txn.staffName,
    txnId: txn.id,
    voidedAt: null,
    voidedBy: null,
    voidReason: '',
    note: input.note?.trim() ?? '',
  };

  cards = [card, ...cards];
  persist();
  emit();
  return { ok: true, card, txn };
}

/**
 * Void an Active card by clawing its value back through the same ledger writer.
 * The customer's balance can go negative (they may have spent the gift), which is
 * the truth of that situation rather than a bug — so the ledger's own credit-limit
 * guard is what decides, and a refusal leaves the card Active.
 */
export function voidGiftCard(code: string, reason: string, staffName?: string): GiftCardResult {
  hydrate();
  const card = cards.find((c) => c.code === code);
  if (!card) return { ok: false, error: 'That card no longer exists.' };
  if (card.status === 'Void') return { ok: false, error: 'This card is already void.' };

  const txn = addCreditTransaction({
    customerId: card.customerId,
    type: 'Credit Used',
    amount: card.amount,
    description: `Gift card ${card.code} voided${reason.trim() ? ` — ${reason.trim()}` : ''}`,
    staffName: staffName ?? actorName(),
  });
  if (!txn) {
    return { ok: false, error: 'The ledger refused the reversal (credit limit breached), so the card is unchanged.' };
  }

  // The ledger row above is logged by the credit writer; this names the card itself,
  // because "a credit was used" does not tell you a gift card was destroyed.
  logActivity(
    'Gift card voided',
    `${card.code} · ${card.amount} · ${reason.trim() || 'no reason given'}`,
    { module: 'crm', severity: 'critical' },
  );

  const voided: GiftCard = {
    ...card,
    status: 'Void',
    voidedAt: new Date().toISOString(),
    voidedBy: txn.staffName,
    voidReason: reason.trim(),
  };
  cards = cards.map((c) => (c.code === code ? voided : c));
  persist();
  emit();
  return { ok: true, card: voided, txn };
}

/* --------------------------------- Reads ---------------------------------- */

export function getGiftCards(): GiftCard[] {
  hydrate();
  return cards;
}

export function useGiftCards(): GiftCard[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => {
      hydrate();
      return cards;
    },
    () => cards,
  );
}
