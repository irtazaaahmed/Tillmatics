'use client';

import type { ReactNode } from 'react';
import { Bike, Car, Motorbike, Truck } from 'lucide-react';
import { formatMoney, type PosOrder } from '@/lib/pos-store';
import { fromPaisa } from '@/lib/expense-claim-store';
import type { VehicleType } from '@/lib/fleet-rider-store';

/* ------------------------------ SLA Constants --------------------------- */

/** Standard restaurant delivery SLA target in minutes. */
export const SLA_TARGET_MIN = 30;
/** Warning threshold before an active delivery breaches SLA. */
export const SLA_WARN_MIN = 22;

/* ------------------------------ Formatters ------------------------------ */

export const fmtPaisa = (paisa: number, exact = false): string =>
  formatMoney(fromPaisa(paisa), exact);

export const fmtRupees = (amount: number, exact = false): string =>
  formatMoney(amount, exact);

export function fmtDateTime(ts: number | null | undefined): string {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function fmtElapsed(createdAt: number, now = Date.now()): string {
  const mins = Math.max(0, Math.round((now - createdAt) / 60_000));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/* -------------------------- Restaurant ERP Metrics ---------------------- */

export function orderDurationMin(o: PosOrder, now = Date.now()): number {
  const end = typeof o.completedAt === 'number' ? o.completedAt : now;
  return Math.max(0, Math.round((end - o.createdAt) / 60_000));
}

export function paymentModeOf(o: PosOrder): 'COD' | 'Card' | 'Online' | 'Credit' | 'Mixed' {
  const cash = Number(o.cash ?? 0);
  const card = Number(o.card ?? 0);
  const online = Number(o.online ?? 0);
  const credit = Number(o.credit ?? 0);
  const modes = [cash > 0, card > 0, online > 0, credit > 0].filter(Boolean).length;
  if (modes > 1) return 'Mixed';
  if (card > 0) return 'Card';
  if (online > 0) return 'Online';
  if (credit > 0) return 'Credit';
  return 'COD';
}

export function codCashOf(o: PosOrder): number {
  const cash = Number(o.cash ?? 0);
  if (cash > 0) return cash;
  if (paymentModeOf(o) === 'COD') return Number(o.total ?? 0);
  return 0;
}

export function computeSlaStats(orders: PosOrder[]): {
  completed: number;
  onTime: number;
  onTimePct: number | null;
  avgMin: number | null;
} {
  const done = orders.filter((o) => typeof o.completedAt === 'number');
  if (done.length === 0) {
    return { completed: 0, onTime: 0, onTimePct: null, avgMin: null };
  }
  let onTime = 0;
  let totalMin = 0;
  for (const o of done) {
    const mins = Math.max(1, Math.round(((o.completedAt as number) - o.createdAt) / 60_000));
    totalMin += mins;
    if (mins <= SLA_TARGET_MIN) onTime += 1;
  }
  return {
    completed: done.length,
    onTime,
    onTimePct: Math.round((onTime / done.length) * 100),
    avgMin: Math.round(totalMin / done.length),
  };
}

/* ------------------------------- CSV Export ----------------------------- */

export function exportCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  if (typeof window === 'undefined') return;
  const esc = (v: string | number) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ----------------------------- Vehicle icon ----------------------------- */

export function VehicleIcon({ type, className = 'h-3.5 w-3.5' }: { type: VehicleType; className?: string }) {
  switch (type) {
    case 'bicycle':
      return <Bike className={className} />;
    case 'car':
      return <Car className={className} />;
    case 'van':
      return <Truck className={className} />;
    case 'motorcycle':
    default:
      return <Motorbike className={className} />;
  }
}

/* ----------------------------- Status badges ---------------------------- */

export type PillTone = 'emerald' | 'amber' | 'red' | 'blue' | 'slate';

const PILL_STYLES: Record<PillTone, string> = {
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
  amber: 'bg-amber-50 text-amber-700 ring-amber-600/20',
  red: 'bg-red-50 text-red-700 ring-red-600/20',
  blue: 'bg-sky-50 text-sky-700 ring-sky-600/20',
  slate: 'bg-gray-100 text-gray-600 ring-gray-500/20',
};

const DOT_STYLES: Record<PillTone, string> = {
  emerald: 'bg-emerald-500',
  amber: 'bg-amber-500',
  red: 'bg-red-500',
  blue: 'bg-sky-500',
  slate: 'bg-gray-400',
};

export function StatusPill({
  tone,
  children,
  dot = false,
}: {
  tone: PillTone;
  children: ReactNode;
  dot?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${PILL_STYLES[tone]}`}
    >
      {dot && <span className={`h-1.5 w-1.5 rounded-full ${DOT_STYLES[tone]}`} />}
      {children}
    </span>
  );
}

/* --------------------------- SLA Progress Bar --------------------------- */

export function SlaProgressBar({ minutes, delivered }: { minutes: number; delivered: boolean }) {
  const pct = Math.min(100, Math.max(6, Math.round((minutes / SLA_TARGET_MIN) * 100)));
  const color = delivered
    ? minutes <= SLA_TARGET_MIN
      ? 'bg-emerald-500'
      : 'bg-amber-500'
    : minutes >= SLA_TARGET_MIN
      ? 'bg-red-500'
      : minutes >= SLA_WARN_MIN
        ? 'bg-amber-500'
        : 'bg-sky-500';
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
      <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

/* --------------------------- Inline notice bar -------------------------- */

export function FleetNotice({
  tone = 'amber',
  children,
  action,
}: {
  tone?: 'amber' | 'red' | 'emerald' | 'slate';
  children: ReactNode;
  action?: ReactNode;
}) {
  const styles = {
    amber: 'border-amber-200 bg-amber-50/80 text-amber-900',
    red: 'border-red-200 bg-red-50/80 text-red-900',
    emerald: 'border-emerald-200 bg-emerald-50/80 text-emerald-900',
    slate: 'border-gray-200 bg-gray-50 text-gray-700',
  }[tone];

  return (
    <div className={`flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-xs ${styles}`}>
      <div className="min-w-0 flex-1">{children}</div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
