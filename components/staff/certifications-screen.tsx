'use client';

/**
 * Training — person-level compliance certificates.
 *
 * The licence register says the ROOM may trade; this screen says the HANDS may
 * work. The board ranks lapsed and soon-to-lapse certificates, the register
 * groups them by person ("show me this kid's papers") and by kind, and the
 * training-risk panel states the HACCP consequence: a control point nobody on
 * tonight's roster is certified to log is an unmonitored critical limit.
 *
 * HACCP readings in this build ARE attributed to a person — every TempReading
 * carries `byStaffId` (lib/haccp-store.ts) — so the panel can rank training
 * against the roster for tonight AND check the existing log against the
 * renewal chains, instead of guessing.
 */

import { useMemo, useState } from 'react';
import { AlertTriangle, BadgeCheck, CalendarClock, GraduationCap, History, ShieldCheck, Users, XCircle } from 'lucide-react';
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
  Toolbar,
  type TableColumn,
} from '@/components/shared/module-ui';
import {
  addCert,
  CERT_KINDS,
  certKindMeta,
  certState,
  daysRemaining,
  holdsCurrent,
  HYGIENE_KINDS,
  kindLabel,
  pointNeedsAwareness,
  pointsWithoutTrainedHands,
  readingsLoggedWhileUntrained,
  renewCert,
  setCertStatus,
  updateCert,
  useCertifications,
  type CertInput,
  type CertKind,
  type CertState,
  type StaffCertification,
} from '@/lib/certification-store';
import { useStaff } from '@/lib/staff-store';
import { fullName } from '@/components/staff/staff-data';
import { useHaccp } from '@/lib/haccp-store';
import { formatMoney } from '@/lib/pos-store';
import { cn } from '@/lib/utils';

/** Word + tone + sort rank per band. Same vocabulary as the licence register. */
const STATE_META: Record<CertState, { label: string; tone: 'good' | 'warn' | 'bad' | 'idle'; rank: number; icon: typeof BadgeCheck }> = {
  expired: { label: 'Expired', tone: 'bad', rank: 0, icon: AlertTriangle },
  due: { label: 'Due ≤7 days', tone: 'bad', rank: 1, icon: CalendarClock },
  soon: { label: 'Due ≤30 days', tone: 'warn', rank: 2, icon: CalendarClock },
  valid: { label: 'Current', tone: 'good', rank: 3, icon: BadgeCheck },
  'no-expiry': { label: 'No expiry', tone: 'good', rank: 4, icon: BadgeCheck },
  withdrawn: { label: 'Withdrawn', tone: 'idle', rank: 5, icon: XCircle },
  superseded: { label: 'Superseded', tone: 'idle', rank: 6, icon: History },
};

const fmtDate = (iso: string | null) =>
  iso ? new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

function daysText(days: number | null): string {
  if (days === null) return 'never expires';
  if (days < 0) return `${-days}d overdue`;
  if (days === 0) return 'expires today';
  return `${days}d left`;
}

const isCurrent = (s: CertState) => s === 'valid' || s === 'due' || s === 'soon' || s === 'no-expiry';

interface FormShape {
  staffId: string;
  kind: CertKind;
  issuer: string;
  referenceNo: string;
  issuedOn: string;
  expiresOn: string;
  cost: string;
  renewalLeadDays: string;
  notes: string;
}

const BLANK_FORM: FormShape = {
  staffId: '',
  kind: 'food-hygiene',
  issuer: '',
  referenceNo: '',
  issuedOn: '',
  expiresOn: '',
  cost: '',
  renewalLeadDays: '30',
  notes: '',
};

function toInput(form: FormShape): CertInput {
  const meta = certKindMeta(form.kind);
  const cost = form.cost.trim();
  return {
    staffId: form.staffId,
    kind: form.kind,
    issuer: form.issuer,
    referenceNo: form.referenceNo.trim() || null,
    issuedOn: form.issuedOn || null,
    // A never-expiring kind is stored undated — the store refuses an invented date.
    expiresOn: meta?.expiry === 'never' ? null : form.expiresOn || null,
    cost: cost ? Number.parseFloat(cost.replace(',', '.')) : null,
    renewalLeadDays: meta?.expiry === 'never' ? 0 : Number.parseInt(form.renewalLeadDays, 10),
    notes: form.notes || null,
    status: 'active',
  };
}

function fromCert(c: StaffCertification): FormShape {
  return {
    staffId: c.staffId,
    kind: c.kind,
    issuer: c.issuer,
    referenceNo: c.referenceNo ?? '',
    issuedOn: c.issuedOn ?? '',
    expiresOn: c.expiresOn ?? '',
    cost: c.cost === null ? '' : String(c.cost),
    renewalLeadDays: String(c.renewalLeadDays),
    notes: c.notes ?? '',
  };
}

const Label = ({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) => (
  <label htmlFor={htmlFor} className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
    {children}
  </label>
);

type GroupBy = 'person' | 'kind';

export default function CertificationsScreen() {
  const certs = useCertifications();
  const staff = useStaff();
  const haccp = useHaccp();
  const [now, setNow] = useState(() => new Date());
  const [form, setForm] = useState<FormShape>(BLANK_FORM);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [groupBy, setGroupBy] = useState<GroupBy>('person');
  const [renewingId, setRenewingId] = useState<string | null>(null);
  const [renew, setRenew] = useState({ issuedOn: '', expiresOn: '', cost: '' });
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);

  const touch = () => setNow(new Date());
  const set = (patch: Partial<FormShape>) => setForm((f) => ({ ...f, ...patch }));

  const nameOf = useMemo(() => {
    const byId = new Map(staff.map((s) => [s.id, fullName(s)]));
    return (id: string) => byId.get(id) ?? `${id} (no longer on the roster)`;
  }, [staff]);

  const rows = useMemo(
    () =>
      certs
        .map((cert) => ({ cert, state: certState(cert, now), days: daysRemaining(cert, now) }))
        .sort(
          (a, b) =>
            STATE_META[a.state].rank - STATE_META[b.state].rank ||
            (a.days ?? Number.MAX_SAFE_INTEGER) - (b.days ?? Number.MAX_SAFE_INTEGER),
        ),
    [certs, now],
  );

  const attention = rows.filter((r) => r.state === 'expired' || r.state === 'due' || r.state === 'soon');
  const expiredCount = rows.filter((r) => r.state === 'expired').length;
  const due30Count = rows.filter((r) => r.state === 'due' || r.state === 'soon').length;
  const activeStaff = staff.filter((s) => s.status === 'active');
  const certifiedPeople = new Set(rows.filter((r) => r.cert.status === 'active' && isCurrent(r.state)).map((r) => r.cert.staffId)).size;
  const noHygiene = activeStaff.filter((s) => !holdsCurrent(certs, s.id, HYGIENE_KINDS, now));
  const renewing = rows.find((r) => r.cert.id === renewingId) ?? null;

  const kindExpires = certKindMeta(form.kind)?.expiry !== 'never';

  /* ---- The HACCP consequence: trained hands behind the active control points ---- */
  const activePoints = haccp.points.filter((p) => p.active);
  const uncovered = pointsWithoutTrainedHands(certs, activeStaff, activePoints, now);
  const flaggedReadings = readingsLoggedWhileUntrained(certs, haccp.points, haccp.readings, now);

  const grouped = useMemo(() => {
    const keyOf = (r: (typeof rows)[number]) => (groupBy === 'person' ? r.cert.staffId : r.cert.kind);
    const labelOf = (key: string) => (groupBy === 'person' ? nameOf(key) : kindLabel(key as CertKind));
    const byKey = new Map<string, typeof rows>();
    for (const r of rows) {
      const k = keyOf(r);
      byKey.set(k, [...(byKey.get(k) ?? []), r]);
    }
    const worstRank = (list: typeof rows) => Math.min(...list.map((r) => STATE_META[r.state].rank));
    return [...byKey.entries()]
      .map(([key, list]) => ({ key, label: labelOf(key), list }))
      .sort((a, b) => worstRank(a.list) - worstRank(b.list) || a.label.localeCompare(b.label));
  }, [rows, groupBy, nameOf]);

  const columns: TableColumn[] = [
    { label: 'Person', width: 140 },
    { label: 'Certificate', width: 160 },
    { label: 'Issuing body', width: 140 },
    { label: 'Reference', width: 110 },
    { label: 'Expires', width: 100 },
    { label: 'Days left', width: 90, align: 'right' },
    { label: 'Cost', width: 90, align: 'right' },
    { label: 'Status', width: 115 },
    { label: 'Actions', width: 150, srLabel: 'Renew, edit or withdraw this certificate' },
  ];

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const input = toInput(form);
    const result = editingId ? updateCert(editingId, input) : addCert(input);
    if (!result.ok) {
      setFeedback({ kind: 'bad', text: result.errors.join(' ') });
      return;
    }
    setFeedback({
      kind: 'ok',
      text: editingId ? `${nameOf(input.staffId)} — ${kindLabel(input.kind)} updated.` : `${nameOf(input.staffId)} — ${kindLabel(input.kind)} added to the register.`,
    });
    setForm(BLANK_FORM);
    setEditingId(null);
    touch();
  }

  function submitRenew(e: React.FormEvent) {
    e.preventDefault();
    if (!renewing) return;
    const cost = renew.cost.trim() ? Number.parseInt(renew.cost.replace(/[^0-9-]/g, ''), 10) : null;
    const result = renewCert(renewing.cert.id, {
      issuedOn: renew.issuedOn || null,
      expiresOn: renew.expiresOn,
      cost: Number.isFinite(cost) ? cost : null,
    });
    if (!result.ok) {
      setFeedback({ kind: 'bad', text: result.errors.join(' ') });
      return;
    }
    setFeedback({
      kind: 'ok',
      text: `${nameOf(renewing.cert.staffId)} — ${kindLabel(renewing.cert.kind)} renewed to ${fmtDate(renew.expiresOn)}. The lapsed paper stays on the register as superseded.`,
    });
    setRenewingId(null);
    setRenew({ issuedOn: '', expiresOn: '', cost: '' });
    touch();
  }

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="grid shrink-0 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="People certified" value={certifiedPeople} hint={`of ${activeStaff.length} active on the roster`} icon={GraduationCap} tone="neutral" />
        <Metric
          label="Expired certificates"
          value={expiredCount}
          hint={expiredCount ? 'A person working under a lapsed paper is the finding an EHO writes up' : 'Nothing on the register has lapsed'}
          icon={AlertTriangle}
          tone={expiredCount ? 'bad' : 'good'}
        />
        <Metric label="Due within 30 days" value={due30Count} hint={due30Count ? 'Book these renewals now, before the shift needs them' : 'Nothing else falls due in a month'} icon={CalendarClock} tone={due30Count ? 'warn' : 'good'} />
        <Metric
          label="No current food hygiene"
          value={noHygiene.length}
          hint={noHygiene.length ? `${noHygiene.map((s) => fullName(s)).join(', ')} — cannot lawfully handle food tonight` : 'Every active staff member has current hygiene cover'}
          icon={Users}
          tone={noHygiene.length ? 'bad' : 'good'}
        />
      </div>

      <div className="grid min-h-0 flex-1 gap-3 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="flex min-h-0 flex-col gap-3">
          <Panel title="Renew in this order" subtitle="Most urgent first. An expired certificate outranks everything on this list." className="shrink-0">
            {certs.length === 0 ? (
              <EmptyState
                icon={BadgeCheck}
                title="No staff certificates on file"
                description="This register holds the papers a person must hold to legally do their job: Food Hygiene (L1/L2), Allergen Awareness, HACCP awareness, First Aid at Work, Fire Marshal, food handler cards. Add each with the dates printed on it — an empty register is honest, a seeded one puts real staff against invented paper."
              />
            ) : attention.length === 0 ? (
              <div className="flex items-center gap-3 px-4 py-6">
                <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                <p className="text-[12px] text-muted-foreground">Nothing expired and nothing due in the next 30 days.</p>
              </div>
            ) : (
              <Scroll className="max-h-[280px]">
                {attention.map(({ cert, state, days }) => (
                  <div key={cert.id} className="group grid grid-cols-[3px_minmax(0,1fr)_auto_auto] items-center gap-x-4 border-b border-gray-100 px-4 py-2.5 transition-colors last:border-b-0 hover:bg-gray-50 dark:border-border dark:hover:bg-muted/50 motion-reduce:transition-none">
                    <Rail tone={STATE_META[state].tone} className="self-stretch" />
                    <div className="min-w-0">
                      <p className="truncate text-[12.5px] font-semibold text-foreground">{nameOf(cert.staffId)}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                        <span>{kindLabel(cert.kind)}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{cert.issuer}</span>
                        {days !== null && <span aria-hidden="true">· <span className="tabular-nums">expires {fmtDate(cert.expiresOn)}</span></span>}
                      </p>
                    </div>
                    <StatusChip tone={STATE_META[state].tone} label={STATE_META[state].label} icon={STATE_META[state].icon} className="justify-self-end" />
                    <div className="flex items-center gap-3 justify-self-end">
                      <p className={cn('text-[13px] font-bold tabular-nums', state === 'expired' || state === 'due' ? 'text-red-700 dark:text-red-300' : 'text-amber-700 dark:text-amber-300')} title={cert.expiresOn ? `Expires ${fmtDate(cert.expiresOn)}` : undefined}>
                        {daysText(days)}
                      </p>
                      <button type="button" onClick={() => { setRenewingId(cert.id); setRenew({ issuedOn: '', expiresOn: '', cost: '' }); setFeedback(null); }} className={cn(BTN_GHOST, 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100')}>
                        Renew
                      </button>
                    </div>
                  </div>
                ))}
              </Scroll>
            )}
          </Panel>

          <Panel
            title="Full register"
            subtitle="Every certificate on file. Grouped by person — an EHO asks “show me this kid's papers” — or by kind."
            className="min-h-0 flex-1"
            action={
              <Toolbar className="border-0 bg-transparent p-0 shadow-none">
                {(['person', 'kind'] as GroupBy[]).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGroupBy(g)}
                    aria-pressed={groupBy === g}
                    className={cn('h-7 rounded-lg px-2.5 text-[11px] font-semibold transition-colors motion-reduce:transition-none', groupBy === g ? 'bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-900' : 'text-muted-foreground hover:bg-muted')}
                  >
                    By {g}
                  </button>
                ))}
              </Toolbar>
            }
          >
            <Table columns={columns} caption="Staff certification register" ariaLabel="Staff certifications register" empty={rows.length === 0}>
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="px-4 py-10 text-center text-[12px] text-muted-foreground">
                    Nothing on file yet. Every certificate you add stays here until withdrawn or superseded — that is the point.
                  </td>
                </tr>
              ) : (
                grouped.map((group) => (
                  <tbody key={group.key}>
                    <tr className="bg-muted/50">
                      <td colSpan={columns.length} className="px-4 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
                        {group.label} · {group.list.length} {group.list.length === 1 ? 'record' : 'records'}
                      </td>
                    </tr>
                    {group.list.map(({ cert, state, days }) => (
                      <tr key={cert.id} className={cn(TABLE_ROW, state === 'expired' && 'bg-red-50/70 dark:bg-red-950/30', state === 'superseded' && 'opacity-60')}>
                        <td className={cn(TABLE_CELL, 'truncate font-medium text-foreground')} title={nameOf(cert.staffId)}>
                          {nameOf(cert.staffId)}
                        </td>
                        <td className={cn(TABLE_CELL, 'truncate text-muted-foreground')} title={cert.supersedesId ? 'Renewal in a chain — this replaced an earlier paper' : kindLabel(cert.kind)}>
                          {kindLabel(cert.kind)}
                        </td>
                        <td className={cn(TABLE_CELL, 'truncate text-muted-foreground')}>{cert.issuer}</td>
                        <td className={cn(TABLE_CELL, 'truncate tabular-nums text-muted-foreground')}>{cert.referenceNo ?? '—'}</td>
                        <td className={cn(TABLE_CELL, 'tabular-nums')} title={cert.expiresOn ? `Expires at midnight starting ${new Date(`${cert.expiresOn}T00:00:00`).toLocaleString()}` : 'This kind never expires'}>
                          {fmtDate(cert.expiresOn)}
                        </td>
                        <td className={cn(TABLE_CELL, 'text-right font-bold tabular-nums', state === 'expired' || state === 'due' ? 'text-red-700 dark:text-red-300' : 'text-foreground')}>
                          {state === 'withdrawn' || state === 'superseded' ? '—' : daysText(days)}
                        </td>
                        <td className={cn(TABLE_CELL, 'text-right tabular-nums text-muted-foreground')}>{cert.cost === null ? '—' : formatMoney(cert.cost)}</td>
                        <td className={TABLE_CELL}>
                          <StatusChip tone={STATE_META[state].tone} label={STATE_META[state].label} icon={STATE_META[state].icon} />
                        </td>
                        <td className={cn(TABLE_CELL, 'whitespace-nowrap')}>
                          <div className="flex items-center gap-1.5">
                            {cert.expiresOn && state !== 'withdrawn' && state !== 'superseded' && (
                              <button type="button" onClick={() => { setRenewingId(cert.id); setRenew({ issuedOn: '', expiresOn: '', cost: '' }); setFeedback(null); }} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}>Renew</button>
                            )}
                            {state !== 'superseded' && (
                              <button type="button" onClick={() => { setEditingId(cert.id); setForm(fromCert(cert)); setFeedback(null); }} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}>Edit</button>
                            )}
                            {state !== 'withdrawn' && state !== 'superseded' ? (
                              <button type="button" onClick={() => { setCertStatus(cert.id, 'withdrawn'); touch(); }} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')} title="Keep the record, drop it from the board">Withdraw</button>
                            ) : state === 'withdrawn' ? (
                              <button type="button" onClick={() => { setCertStatus(cert.id, 'active'); touch(); }} className={cn(BTN_GHOST, 'h-7 px-2 text-[11px]')}>Restore</button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                ))
              )}
            </Table>
          </Panel>
        </div>

        <div className="flex min-h-0 flex-col gap-3">
          {renewing && (
            <Panel title={`Renew — ${nameOf(renewing.cert.staffId)}`} subtitle={`${kindLabel(renewing.cert.kind)} · enter what the renewed paper actually says. The old record stays as superseded.`}>
              <form onSubmit={submitRenew} className="flex flex-col gap-3 p-4">
                <div>
                  <Label htmlFor="cert-renew-issued">New issue date <span className="font-normal normal-case">(optional)</span></Label>
                  <input id="cert-renew-issued" type="date" value={renew.issuedOn} onChange={(e) => setRenew((r) => ({ ...r, issuedOn: e.target.value }))} className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
                <div>
                  <Label htmlFor="cert-renew-expiry">New expiry date</Label>
                  <input id="cert-renew-expiry" type="date" value={renew.expiresOn} onChange={(e) => setRenew((r) => ({ ...r, expiresOn: e.target.value }))} className={cn(FIELD, 'w-full tabular-nums')} required />
                </div>
                <div>
                  <Label htmlFor="cert-renew-cost">Cost paid (Rs) <span className="font-normal normal-case">(optional)</span></Label>
                  <input id="cert-renew-cost" inputMode="numeric" value={renew.cost} onChange={(e) => setRenew((r) => ({ ...r, cost: e.target.value }))} placeholder="e.g. 5000" className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
                <div className="flex gap-2">
                  <button type="submit" className={cn(BTN_PRIMARY, 'flex-1 justify-center')}>Confirm renewal</button>
                  <button type="button" onClick={() => setRenewingId(null)} className={BTN_GHOST}>Cancel</button>
                </div>
              </form>
            </Panel>
          )}

          <Panel title="Training risk" subtitle="Why this register is not paperwork for its own sake.">
            <div className="flex flex-col gap-3 p-4 text-[12px] leading-relaxed text-muted-foreground">
              <p>
                HACCP readings in this build are attributed to a person — every logged reading carries
                {' '}<span className="font-semibold text-foreground">byStaffId</span>. So the gap below is real: it names the
                control points nobody on tonight&apos;s roster is certified to log, and the readings already on file that
                were taken without cover.
              </p>
              <div className="rounded-lg border border-border p-3">
                <p className="flex items-center justify-between">
                  <span>Active control points</span>
                  <span className="font-bold tabular-nums text-foreground">{activePoints.length}</span>
                </p>
                <p className={cn('mt-1.5 flex items-center justify-between', uncovered.length && 'text-red-700 dark:text-red-300')}>
                  <span>With no certified hand tonight</span>
                  <span className="font-bold tabular-nums">{uncovered.length}</span>
                </p>
                <p className={cn('mt-1.5 flex items-center justify-between', flaggedReadings.length && 'text-amber-700 dark:text-amber-300')}>
                  <span>Readings taken without cover that day</span>
                  <span className="font-bold tabular-nums">{flaggedReadings.length} of {haccp.readings.length}</span>
                </p>
              </div>
              {uncovered.length > 0 && (
                <ul className="flex flex-col gap-1.5">
                  {uncovered.map((p) => (
                    <li key={p.id} className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600 dark:text-red-400" aria-hidden="true" />
                      <span>
                        <span className="font-semibold text-foreground">{p.name}</span> · {p.location} — needs{' '}
                        {pointNeedsAwareness(p.kind) ? 'a current Food Hygiene holder with HACCP or Allergen awareness' : 'a current Food Hygiene / handler-card holder'}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {uncovered.length === 0 && activePoints.length > 0 && (
                <p className="flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" /> Every active control point has at least one certified pair of hands.
                </p>
              )}
              {activePoints.length === 0 && <p>No active control points are registered, so nothing depends on trained hands yet. Set the points up under Compliance → HACCP.</p>}
              <p className="text-[11px]">
                A venue can be fully licensed and still be breaking the law tonight because the only trained person on
                shift let their certificate expire. Process points (cooking, hot holding, cooling) additionally require
                that the hand judging the deviation holds HACCP or allergen awareness, not just hygiene cover.
              </p>
            </div>
          </Panel>

          <Panel title={editingId ? `Edit — ${nameOf(form.staffId) || 'certificate'}` : 'Add certificate'} subtitle="Person first. The register only holds what the paper says.">
            <form onSubmit={submit} className="flex flex-col gap-3 p-4">
              <div>
                <Label htmlFor="cert-person">Person</Label>
                <select id="cert-person" value={form.staffId} onChange={(e) => set({ staffId: e.target.value })} className={cn(FIELD, 'w-full')} required>
                  <option value="" disabled>Choose a staff member</option>
                  {staff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {fullName(s)}{s.status !== 'active' ? ` (${s.status})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <Label htmlFor="cert-kind">Certificate</Label>
                <select
                  id="cert-kind"
                  value={form.kind}
                  onChange={(e) => {
                    const kind = e.target.value as CertKind;
                    const meta = certKindMeta(kind);
                    set({ kind, expiresOn: meta?.expiry === 'never' ? '' : form.expiresOn, renewalLeadDays: String(meta?.defaultLeadDays ?? 14) });
                  }}
                  className={cn(FIELD, 'w-full')}
                >
                  {CERT_KINDS.map((k) => (
                    <option key={k.id} value={k.id}>{k.label}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="cert-issuer">Issuing body</Label>
                  <input id="cert-issuer" value={form.issuer} onChange={(e) => set({ issuer: e.target.value })} placeholder="e.g. Punjab Food Authority" className={cn(FIELD, 'w-full')} autoComplete="off" />
                </div>
                <div>
                  <Label htmlFor="cert-ref">Reference no.</Label>
                  <input id="cert-ref" value={form.referenceNo} onChange={(e) => set({ referenceNo: e.target.value })} className={cn(FIELD, 'w-full tabular-nums')} autoComplete="off" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="cert-issued">Issued on</Label>
                  <input id="cert-issued" type="date" value={form.issuedOn} onChange={(e) => set({ issuedOn: e.target.value })} className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
                <div>
                  <Label htmlFor="cert-expires">Expires on</Label>
                  <input
                    id="cert-expires"
                    type="date"
                    value={form.expiresOn}
                    onChange={(e) => set({ expiresOn: e.target.value })}
                    disabled={!kindExpires}
                    aria-describedby="cert-expires-hint"
                    className={cn(FIELD, 'w-full tabular-nums', !kindExpires && 'opacity-50')}
                  />
                  <p id="cert-expires-hint" className="mt-1 text-[10.5px] text-muted-foreground">
                    {kindExpires ? certKindMeta(form.kind)?.expiry === 'required' ? 'This kind always carries a printed expiry.' : 'Optional — enter it only if the paper shows one.' : 'This kind never expires — leave it blank rather than inventing a date.'}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="cert-cost">Cost paid (Rs)</Label>
                  <input id="cert-cost" inputMode="numeric" value={form.cost} onChange={(e) => set({ cost: e.target.value })} placeholder="blank = unknown" className={cn(FIELD, 'w-full tabular-nums')} />
                </div>
                <div>
                  <Label htmlFor="cert-lead">Start renewal (days early)</Label>
                  <input id="cert-lead" inputMode="numeric" value={kindExpires ? form.renewalLeadDays : '0'} onChange={(e) => set({ renewalLeadDays: e.target.value })} disabled={!kindExpires} className={cn(FIELD, 'w-full tabular-nums', !kindExpires && 'opacity-50')} />
                </div>
              </div>
              <div>
                <Label htmlFor="cert-notes">Notes <span className="font-normal normal-case">(optional)</span></Label>
                <input id="cert-notes" value={form.notes} onChange={(e) => set({ notes: e.target.value })} placeholder="Refresher course booked for March…" className={cn(FIELD, 'w-full')} />
              </div>
              <div className="flex gap-2">
                <button type="submit" className={cn(BTN_PRIMARY, 'flex-1 justify-center')}>{editingId ? 'Save changes' : 'Add to register'}</button>
                {editingId && (
                  <button type="button" onClick={() => { setEditingId(null); setForm(BLANK_FORM); setFeedback(null); }} className={BTN_GHOST}>Cancel</button>
                )}
              </div>
              <p role="status" aria-live="polite" className="min-h-[16px] text-[11px] leading-relaxed">
                {feedback && (
                  <span className={feedback.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}>
                    {feedback.text}
                  </span>
                )}
              </p>
            </form>
          </Panel>
        </div>
      </div>
    </div>
  );
}
