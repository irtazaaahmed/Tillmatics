'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

// Accounting ▸ Fixed Assets — Capital Asset Register & Straight-Line Depreciation Projections.

import { useEffect, useMemo, useState } from 'react';
import { Building2,
  CalendarClock,
  ChevronDown,
  CircleDollarSign,
  HardDrive,
  RotateCcw,
  Search } from 'lucide-react';
import { StatCard } from '@/components/reports/report-ui';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DateField } from '@/components/ui/date-field';
import {
  Button,
  EmptyPanel,
  FieldLabel,
  Input,
  Modal,
  Select,
  useToast,
} from '@/components/inventory/inventory-ui';
import {
  addFixedAsset,
  projectAsset,
  projectRegister,
  setFixedAssetActive,
  useFixedAssets,
} from '@/lib/fixed-asset-store';
import { toPaisa, useAccounting } from '@/lib/accounting-store';
import { todayIsoDate, useEquipment } from '@/lib/equipment-store';
import { RANGE_OPTIONS, type RangeId } from '@/lib/dashboard-filters';
import { dayShort } from '@/lib/expense-model';
import { windowDays } from '@/lib/finance-rollup';
import { formatMoney } from '@/lib/pos-store';

/* -------------------------------- Constants ------------------------------- */

const rs = (paisa: number) => formatMoney(paisa / 100, true);

const parsePaisa = (v: string): number | null => {
  const n = Number.parseFloat(v.replace(/,/g, ''));
  return Number.isFinite(n) ? toPaisa(n) : null;
};

type ScopeFilter = 'all' | 'active' | 'retired';

const SCOPE_OPTIONS: { key: ScopeFilter; label: string }[] = [
  { key: 'all', label: 'All Assets' },
  { key: 'active', label: 'Active Only' },
  { key: 'retired', label: 'Retired Only' },
];

const COL_WIDTHS = [220, 115, 130, 165, 155, 145, 95, 68];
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

/* ---------------------------------- Root ---------------------------------- */

export default function FixedAssetsScreen({ range = '7d' }: { range?: RangeId }) {
  const { assets } = useFixedAssets();
  const { accounts } = useAccounting();
  const { assets: equipmentAssets } = useEquipment();
  const { push } = useToast();

  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [scopeOpen, setScopeOpen] = useState(false);

  // Add Asset modal
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState('');
  const [acquiredOn, setAcquiredOn] = useState(() => todayIsoDate());
  const [cost, setCost] = useState('');
  const [accountId, setAccountId] = useState('');
  const [equipmentId, setEquipmentId] = useState('');
  const [depreciate, setDepreciate] = useState(false);
  const [lifeYears, setLifeYears] = useState('5');
  const [residual, setResidual] = useState('0');
  const [note, setNote] = useState('');
  const [formErr, setFormErr] = useState<string | null>(null);

  const assetLeaves = useMemo(
    () => accounts.filter((a) => !a.isHeader && a.type === 'asset'),
    [accounts],
  );
  const accountByCode = useMemo(() => new Map(accounts.map((a) => [a.code, a])), [accounts]);
  const equipmentById = useMemo(
    () => new Map(equipmentAssets.map((e) => [e.id, e])),
    [equipmentAssets],
  );

  useEffect(() => {
    const onNew = () => {
      setName('');
      setAcquiredOn(todayIsoDate());
      setCost('');
      setAccountId(assetLeaves[0]?.code ?? '');
      setEquipmentId('');
      setDepreciate(false);
      setLifeYears('5');
      setResidual('0');
      setNote('');
      setFormErr(null);
      setAddOpen(true);
    };
    window.addEventListener('pos:acc-new-asset', onNew as EventListener);
    return () => window.removeEventListener('pos:acc-new-asset', onNew as EventListener);
  }, [assetLeaves]);

  const opt = RANGE_OPTIONS.find((o) => o.id === range) ?? RANGE_OPTIONS[0];
  const startOffset = opt.type === 'range' ? opt.startOffset - 1 : opt.startOffset;
  const endOffset = opt.type === 'range' ? 0 : opt.endOffset;
  const days = useMemo(() => windowDays(startOffset, endOffset), [startOffset, endOffset]);
  const asOf = days[days.length - 1] ?? todayIsoDate();

  const register = useMemo(() => projectRegister(assets, asOf), [assets, asOf]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (scope === 'active' && !a.active) return false;
      if (scope === 'retired' && a.active) return false;
      if (!q) return true;
      const accName = accountByCode.get(a.accountId)?.name ?? '';
      return [a.name, a.accountId, accName, a.note ?? ''].some((v) =>
        v.toLowerCase().includes(q),
      );
    });
  }, [assets, scope, search, accountByCode]);

  const filteredTotals = useMemo(() => {
    let costPaisa = 0;
    let bookPaisa = 0;
    for (const a of filtered) {
      costPaisa += a.costPaisa;
      const proj = projectAsset(a, asOf);
      bookPaisa += proj ? proj.bookValuePaisa : a.costPaisa;
    }
    return { costPaisa, bookPaisa };
  }, [filtered, asOf]);

  const handleSave = () => {
    const costPaisa = parsePaisa(cost);
    if (!costPaisa || costPaisa <= 0) {
      setFormErr('Enter a valid positive cost.');
      return;
    }
    const years = depreciate ? Number(lifeYears) : 0;
    const resPaisa = depreciate ? parsePaisa(residual) ?? 0 : 0;
    const out = addFixedAsset({
      name: name.trim(),
      acquiredOn,
      costPaisa,
      accountId: accountId || assetLeaves[0]?.code || '',
      equipmentId: equipmentId || null,
      note: note.trim() || undefined,
      depreciation:
        depreciate && years > 0
          ? { method: 'straight-line', usefulLifeYears: Math.round(years), residualPaisa: resPaisa, from: acquiredOn }
          : null,
    });
    if (!out.ok) {
      setFormErr(out.error ?? 'Could not add fixed asset.');
      return;
    }
    push(`Registered asset "${name.trim()}"`);
    setAddOpen(false);
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-hidden">
      {/* Row 1: 4-Card KPI Strip */}
      <div className="grid shrink-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Active Assets"
          value={String(assets.filter((a) => a.active).length)}
          delta=""
          positive
          hint={`${assets.length} total registered`}
          icon={Building2}
        />
        <StatCard
          label="Recorded Cost"
          value={rs(register.costPaisa)}
          delta=""
          positive
          hint="Capitalised acquisition cost"
          icon={CircleDollarSign}
        />
        <StatCard
          label="Projected Book Value"
          value={rs(register.projectedBookPaisa)}
          delta=""
          positive
          hint={`As of ${dayShort(asOf)} (straight-line)`}
          icon={CalendarClock}
        />
        <StatCard
          label="Projected Depreciation"
          value={rs(register.projectedAccumulatedPaisa)}
          delta=""
          positive
          hint="Memo projection (not posted to GL)"
          icon={HardDrive}
        />
      </div>

      {/* Row 2: Streamlined Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search asset name, ledger account, or note..."
            className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 outline-none transition-colors focus:border-gray-400"
          />
        </div>

        <SubtabFilters>
<Popover open={scopeOpen} onOpenChange={setScopeOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              className="inline-flex h-9 shrink-0 items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white px-3 text-xs font-medium text-gray-800 transition-colors hover:border-gray-300"
            >
              <span>{SCOPE_OPTIONS.find((s) => s.key === scope)?.label}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-gray-400 transition-transform ${scopeOpen ? 'rotate-180' : ''}`}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className="inv-no-scrollbar z-[120] w-auto min-w-[var(--radix-popover-trigger-width)] rounded-lg border border-gray-200 bg-white p-1 shadow-xl"
          >
            {SCOPE_OPTIONS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => {
                  setScope(s.key);
                  setScopeOpen(false);
                }}
                className={`flex w-full items-center whitespace-nowrap rounded-md px-3 py-2 text-left text-xs transition-colors hover:bg-gray-100 ${
                  scope === s.key ? 'bg-gray-100 font-semibold text-gray-900' : 'text-gray-700'
                }`}
              >
                {s.label}
              </button>
            ))}
          </PopoverContent>
        </Popover>
</SubtabFilters>
      </div>

      {/* Row 3: Clean ERP Table with Pinned Bottom Total */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-gray-200 bg-white shadow-sm">
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-auto">
          <table
            data-erp-table="true"
            className={`w-full border-collapse text-[12px]${filtered.length === 0 ? ' h-full' : ''}`}
            style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
          >
            <ColGroup widths={COL_WIDTHS} />
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-white/10 bg-gradient-to-b from-neutral-900 to-black text-[12px] text-white/90 shadow-sm">
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Asset</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Acquired</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Recorded Cost</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Ledger Account</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Equipment Link</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Projected Book</th>
                <th className="whitespace-nowrap px-3 py-3 text-left font-normal">Status</th>
                <th className="whitespace-nowrap px-3 py-3 text-right font-normal">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COL_WIDTHS.length} className="px-3 py-0 align-middle">
                    <EmptyPanel row title="No fixed assets registered" />
                  </td>
                </tr>
              ) : (
                filtered.map((a) => {
                  const proj = projectAsset(a, asOf);
                  const acc = accountByCode.get(a.accountId);
                  const eq = a.equipmentId ? equipmentById.get(a.equipmentId) : null;
                  return (
                    <tr key={a.id} className="transition-colors hover:bg-gray-50">
                      <td className="px-3 py-2.5 align-middle">
                        <p
                          className={`truncate font-semibold ${
                            a.active ? 'text-gray-900' : 'text-gray-400 line-through'
                          }`}
                        >
                          {a.name}
                        </p>
                        {a.note && <p className="truncate text-[10px] text-gray-400">{a.note}</p>}
                      </td>
                      <td className="px-3 py-2.5 align-middle tabular-nums text-gray-700">
                        {dayShort(a.acquiredOn)}
                      </td>
                      <td className="px-3 py-2.5 align-middle font-semibold tabular-nums text-gray-900">
                        {rs(a.costPaisa)}
                      </td>
                      <td className="px-3 py-2.5 align-middle truncate text-gray-600">
                        <span className="font-mono text-[11px] text-gray-400">{a.accountId}</span>{' '}
                        {acc?.name ?? ''}
                      </td>
                      <td className="px-3 py-2.5 align-middle truncate text-gray-600">
                        {eq ? eq.name : '—'}
                      </td>
                      <td className="px-3 py-2.5 align-middle font-medium tabular-nums text-gray-900">
                        {proj ? rs(proj.bookValuePaisa) : rs(a.costPaisa)}
                      </td>
                      <td className="px-3 py-2.5 align-middle">
                        <span
                          className={`inline-flex items-center justify-center rounded-sm px-2.5 py-1 text-[11px] font-medium ${
                            a.active
                              ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/15'
                              : 'bg-gray-100 text-gray-700 ring-1 ring-inset ring-gray-500/15'
                          }`}
                        >
                          {a.active ? 'Active' : 'Retired'}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right align-middle">
                        <button
                          type="button"
                          onClick={() => {
                            setFixedAssetActive(a.id, !a.active);
                            push(a.active ? `Retired "${a.name}"` : `Restored "${a.name}"`);
                          }}
                          title={a.active ? 'Retire asset' : 'Restore asset'}
                          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                            a.active
                              ? 'text-red-600 hover:bg-red-50'
                              : 'text-emerald-700 hover:bg-emerald-50'
                          }`}
                        >
                          {a.active ? (
                            <img src="/icons/delete.png" alt="" aria-hidden="true" className="h-[15px] w-[15px] object-contain" />
                          ) : (
                            <RotateCcw className="h-4 w-4" />
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {filtered.length > 0 && (
          <div className="shrink-0 overflow-x-hidden border-t border-gray-200 bg-gray-50">
            <table
              data-erp-table="true"
              className="w-full border-collapse text-[12px]"
              style={{ tableLayout: 'fixed', minWidth: TABLE_MIN_W }}
            >
              <ColGroup widths={COL_WIDTHS} />
              <tfoot className="font-semibold">
                <tr className="tabular-nums">
                  <td className="text-gray-900">Total ({filtered.length})</td>
                  <td />
                  <td className="text-gray-900">{rs(filteredTotals.costPaisa)}</td>
                  <td />
                  <td />
                  <td className="text-gray-900">{rs(filteredTotals.bookPaisa)}</td>
                  <td />
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Add Fixed Asset Modal */}
      {addOpen && (
        <Modal
          open={addOpen}
          onClose={() => setAddOpen(false)}
          title="Register Fixed Asset"
          subtitle="Record capitalised equipment, furniture, or hardware with optional depreciation"
          maxWidth="max-w-lg"
          footer={
            <>
              <Button variant="secondary" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button onClick={handleSave}>Register Asset</Button>
            </>
          }
        >
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <FieldLabel>Asset Name *</FieldLabel>
              <Input
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setFormErr(null);
                }}
                placeholder="e.g. Rational Combi Oven, Walk-in Freezer"
              />
            </div>
            <div>
              <FieldLabel>Acquisition Date *</FieldLabel>
              <DateField
                value={acquiredOn}
                onChange={setAcquiredOn}
                placeholder="Pick date"
                ariaLabel="Acquisition date"
              />
            </div>
            <div>
              <FieldLabel>Cost *</FieldLabel>
              <Input
                type="number"
                min="1"
                value={cost}
                onChange={(e) => {
                  setCost(e.target.value);
                  setFormErr(null);
                }}
                placeholder="0"
              />
            </div>
            <div>
              <FieldLabel>Asset Ledger Account *</FieldLabel>
              <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                {assetLeaves.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} — {a.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <FieldLabel>Link Equipment (Optional)</FieldLabel>
              <Select value={equipmentId} onChange={(e) => setEquipmentId(e.target.value)}>
                <option value="">None</option>
                {equipmentAssets.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
            <label className="flex items-center gap-2 text-xs text-gray-700 sm:col-span-2">
              <input
                type="checkbox"
                checked={depreciate}
                onChange={(e) => setDepreciate(e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 accent-black"
              />
              Track straight-line depreciation projection
            </label>
            {depreciate && (
              <>
                <div>
                  <FieldLabel>Useful Life (Years)</FieldLabel>
                  <Input
                    type="number"
                    min="1"
                    value={lifeYears}
                    onChange={(e) => setLifeYears(e.target.value)}
                  />
                </div>
                <div>
                  <FieldLabel>Residual Value</FieldLabel>
                  <Input
                    type="number"
                    min="0"
                    value={residual}
                    onChange={(e) => setResidual(e.target.value)}
                  />
                </div>
              </>
            )}
            <div className="sm:col-span-2">
              <FieldLabel>Note (Optional)</FieldLabel>
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Serial number, warranty, or supplier note"
              />
            </div>
            {formErr && <p className="text-xs font-medium text-red-600 sm:col-span-2">{formErr}</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}
