'use client';

const SURFACES: Record<string, { bg: string; ink: string; sub: string }> = {
  'gray-dark': { bg: 'bg-gradient-to-br from-[#525a68] via-[#3b4250] to-[#22262e]', ink: 'text-white', sub: 'text-white/60' },
  'gray-light': { bg: 'bg-gradient-to-br from-[#f3f4f6] via-[#e5e7eb] to-[#c9ced6]', ink: 'text-gray-900', sub: 'text-gray-500' },
  black: { bg: 'bg-gradient-to-br from-[#1f2937] via-[#111827] to-black', ink: 'text-white', sub: 'text-white/55' },
  gold: { bg: 'bg-gradient-to-br from-[#f6d98a] via-[#d9a531] to-[#8f6a12]', ink: 'text-[#3a2c05]', sub: 'text-[#3a2c05]/70' },
};

export type CreditCardType = keyof typeof SURFACES;

/** Lighter steps than the table's -600s, because they sit on a dark surface. */
const BALANCE_TONE: Record<string, string> = {
  pos: 'text-emerald-300',
  neg: 'text-red-300',
};

export default function CreditCard({
  type = 'gray-dark',
  holder,
  number,
  balance,
  balanceLabel = 'Current Balance',
  balanceTone = 'neutral',
  limit,
  limitLabel = 'Credit Limit',
}: {
  type?: CreditCardType;
  holder?: string;
  number?: string;
  balance?: string;
  balanceLabel?: string;
  balanceTone?: 'pos' | 'neg' | 'neutral';
  limit?: string;
  limitLabel?: string;
}) {
  const s = SURFACES[type] ?? SURFACES['gray-dark'];
  const balanceInk = BALANCE_TONE[balanceTone] ?? s.ink;
  return (
    <div className={`relative aspect-[8/5] w-full overflow-hidden rounded-2xl p-5 shadow-lg ${s.bg}`}>
      <div className="pointer-events-none absolute -right-10 -top-16 h-44 w-44 rounded-full bg-white/10 blur-2xl" />
      <div className="relative flex h-full flex-col justify-between">
        <div className="flex items-start justify-between">
          <div className="h-8 w-11 rounded-md bg-gradient-to-br from-[#e8c877] to-[#b7903a] shadow-inner">
            <div className="mt-2 h-px w-full bg-black/20" />
            <div className="mt-1.5 h-px w-2/3 bg-black/20" />
          </div>
          <span className={`text-[11px] font-semibold uppercase tracking-[0.18em] ${s.sub}`}>Credit</span>
        </div>

        <div className={`font-mono text-[15px] tracking-[0.12em] ${s.ink}`}>
          {number ?? '•••• •••• •••• ••••'}
        </div>

        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0">
            <p className={`text-[9px] uppercase tracking-[0.16em] ${s.sub}`}>{limitLabel}</p>
            <p className={`truncate text-[15px] font-bold ${s.ink}`}>{limit ?? '—'}</p>
          </div>
          <div className="min-w-0 text-right">
            <p className={`text-[9px] uppercase tracking-[0.16em] ${s.sub}`}>{balanceLabel}</p>
            <p className={`truncate text-[15px] font-bold ${balanceInk}`}>{balance ?? '—'}</p>
          </div>
        </div>

        {holder && (
          <p className={`truncate text-[11px] font-semibold uppercase tracking-wide ${s.sub}`}>{holder}</p>
        )}
      </div>
    </div>
  );
}
