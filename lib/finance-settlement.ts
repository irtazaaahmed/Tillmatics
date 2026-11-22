/**
 * Petty-float and bank-settlement arithmetic for the Finance group.
 *
 * Pure and storage-free on purpose: the Petty Cash tab's balance line, the
 * Settlement tab's expected-credit column and its variance, the KPI strip and the
 * CSV exports all read these, so "what should the bank have paid us" has exactly
 * one definition in the app. `__tests__/finance-settlement.check.mjs` pins the
 * boundaries as data.
 *
 * The rule that matters most: **cash never settles through the bank**. Only the
 * card and online tenders are deposited, so the volume a settlement is measured
 * against excludes cash entirely — including it would make every settlement look
 * over-credited by exactly the day's cash takings.
 */

const round2 = (n: number) => +n.toFixed(2);

export type PettyKind = 'Opening' | 'Top-up' | 'Payout';

export interface PettyMovementLike {
  kind: PettyKind;
  amount: number;
}

export interface PettyTotals {
  in: number;
  out: number;
  balance: number;
}

/** Money into the box (opening float + every top-up) and out of it (payouts). */
export function pettyTotals(rows: PettyMovementLike[]): PettyTotals {
  let inSum = 0;
  let outSum = 0;
  for (const r of rows) {
    if (r.kind === 'Payout') outSum += r.amount;
    else inSum += r.amount;
  }
  return { in: round2(inSum), out: round2(outSum), balance: round2(inSum - outSum) };
}

export function pettyBalance(rows: PettyMovementLike[]): number {
  return pettyTotals(rows).balance;
}

export interface TenderLike {
  cash?: number;
  card?: number;
  online?: number;
}

/** What the acquirer/gateway will actually deposit for one paid order. */
export function bankVolumeOf(order: TenderLike): number {
  return round2((order.card ?? 0) + (order.online ?? 0));
}

export function bankVolumeOfAll(orders: TenderLike[]): number {
  return round2(orders.reduce((t, o) => t + bankVolumeOf(o), 0));
}

/** Merchant discount charged on the deposited volume. */
export function mdrCost(volume: number, mdrPct: number): number {
  return round2((volume * mdrPct) / 100);
}

/** What should land in the bank after the MDR comes off. */
export function expectedCredit(volume: number, mdrPct: number): number {
  return round2(volume - mdrCost(volume, mdrPct));
}

/**
 * Declared credit minus expected credit. Negative is a shortfall — the bank paid
 * less than the volume and the fee say — and positive is an over-credit.
 */
export function settlementVariance(credited: number, volume: number, mdrPct: number): number {
  return round2(credited - expectedCredit(volume, mdrPct));
}
