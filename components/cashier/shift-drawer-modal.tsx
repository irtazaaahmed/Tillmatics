'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOpenShift, salesForShift, expectedCashOf, movementTotals, addMovement, closeShift, startBreak, endBreak, openBreakOf, breakMinutes, CASH_DENOMINATIONS, denominationTotal, type DenominationCount, type MovementType } from '@/lib/shift-store';
import { getCurrency, type PosOrder } from '@/lib/pos-store';
import { logActivity } from '@/lib/audit-store';
import { ShiftGateDialog } from '@/components/operations/shift-gate';
import ManagerPinDialog from '@/components/operations/manager-pin-dialog';
import { useManagers, validateManagerAuth } from '@/lib/manager-store';
import { useShiftWindows } from '@/lib/shift-windows';
import { Wallet, X, ArrowUpRight, ArrowDownLeft, ShieldCheck, CheckCircle2, Clock, ChevronLeft, ChevronRight } from 'lucide-react';
import { RegisterDialog } from './register-dialog';
import s from './register-dialog.module.css';

interface ShiftDrawerModalProps {
  open: boolean; onClose: () => void; orders: PosOrder[]; operatorName: string;
  operatorId?: string; onNotify?: (title: string, message: string) => void; zoomScale?: number;
}
type Tab = 'summary' | 'movement' | 'breaks' | 'close';
const movementLabel = (type: MovementType) => type === 'drop' ? 'Safe drop' : type === 'payout' ? 'Paid-out' : 'Cash-in';

export default function ShiftDrawerModal({ open, onClose, orders, operatorName, operatorId, onNotify }: ShiftDrawerModalProps) {
  const shift = useOpenShift();
  const managers = useManagers();
  const windows = useShiftWindows();
  const [tab, setTab] = useState<Tab>('summary');
  const [view, setView] = useState<'normal' | 'reading' | 'nosale'>('normal');
  const [pinAction, setPinAction] = useState<'reading' | 'nosale' | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [moveType, setMoveType] = useState<MovementType>('drop');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [noSaleReason, setNoSaleReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [page, setPage] = useState(0);
  const [useDenoms, setUseDenoms] = useState(true);
  const [denoms, setDenoms] = useState<DenominationCount>({});
  const [direct, setDirect] = useState('');
  const [note, setNote] = useState('');
  const [review, setReview] = useState(false);
  const [closePin, setClosePin] = useState('');
  const [breakPage, setBreakPage] = useState(0);
  const [done, setDone] = useState<{ number: string; counted: number; expected: number; variance: number } | null>(null);
  const [openGate, setOpenGate] = useState(false);
  const saving = useRef(false);
  const symbol = getCurrency().symbol;
  const fmt = (n: number) => `${symbol} ${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
  const clock = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const stats = useMemo(() => {
    if (!shift) return null;
    const sales = salesForShift(orders, shift);
    return { sales, moves: movementTotals(shift.movements), expected: expectedCashOf(shift.openingFloat, sales.cash, shift.movements) };
  }, [shift, orders]);
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(timer);
  }, [open]);
  useEffect(() => {
    setDenoms({}); setDirect(''); setNote(''); setReview(false); setError(''); setPage(0);
    setAmount(''); setReason(''); setNotice(''); setView('normal'); setPinAction(null);
    setClosePin(''); setBreakPage(0); setNoSaleReason('');
  }, [shift?.id]);
  const dismiss = () => { setTab('summary'); setView('normal'); setPinAction(null); setReview(false); setDone(null); setOpenGate(false); setError(''); onClose(); };
  const counted = useDenoms ? denominationTotal(denoms) : Number(direct);
  const countEntered = useDenoms ? Object.keys(denoms).length > 0 : direct.trim() !== '';
  const validCount = countEntered && Number.isFinite(counted) && counted >= 0;
  const variance = Math.round((counted - (stats?.expected ?? 0)) * 100) / 100;
  const activeBreak = shift ? openBreakOf(shift) : undefined;
  const lastPage = Math.max(0, Math.ceil((shift?.movements.length ?? 0) / 5) - 1);
  const currentPage = Math.min(page, lastPage);
  const recent = [...(shift?.movements ?? [])].reverse().slice(currentPage * 5, currentPage * 5 + 5);
  const discounts = shift ? orders.filter(o => o.status === 'PAID' && (o.shiftId !== undefined ? o.shiftId === shift.id : o.createdAt >= shift.openedAt)).reduce((sum, o) => sum + (o.discount?.amount || 0), 0) : 0;
  const window_ = windows.find(w => w.id === shift?.windowId);
  const requiredManagerId = shift?.openApprovedById ?? window_?.managerId;
  const needsCloseApproval = !!requiredManagerId || window_?.managerMode === 'dedicated';
  const closingManager = managers.find(m => m.id === requiredManagerId && m.active);
  const breaks = [...(shift?.breaks ?? [])].reverse();
  const lastBreakPage = Math.max(0, Math.ceil(breaks.length / 3) - 1);
  const currentBreakPage = Math.min(breakPage, lastBreakPage);
  const duration = (minutes: number) => `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  const toggleBreak = () => {
    if (!shift) return;
    if (activeBreak) { endBreak(shift.id); logActivity('break-end', `${operatorName} ended break on ${shift.number}`, { module: 'pos' }); }
    else { startBreak(shift.id, operatorName); logActivity('break-start', `${operatorName} started break on ${shift.number}`, { module: 'pos' }); }
    setNow(Date.now());
    onNotify?.(activeBreak ? 'Break ended' : 'Break started', operatorName);
  };

  const recordMovement = () => {
    if (!shift || !stats || saving.current) return;
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) { setError('Enter an amount greater than zero.'); return; }
    if (!reason.trim()) { setError('Add a reason for this cash movement.'); return; }
    if (moveType !== 'cash-in' && value > stats.expected) { setError('This amount exceeds the expected cash in the drawer.'); return; }
    saving.current = true;
    try {
      addMovement(shift.id, { type: moveType, amount: value, reason: reason.trim(), byId: operatorId, byName: operatorName });
      onNotify?.(`${movementLabel(moveType)} recorded`, `${fmt(value)} · ${reason.trim()}`);
      setNotice(`${movementLabel(moveType)} of ${fmt(value)} recorded.`); setAmount(''); setReason(''); setError(''); setPage(0);
    } finally { saving.current = false; }
  };
  const finish = () => {
    if (!shift || !stats || !validCount || saving.current) return;
    if (variance !== 0 && !note.trim()) { setError('Add a handover note to explain the variance.'); return; }
    const approval = needsCloseApproval ? validateManagerAuth('dedicated', requiredManagerId, requiredManagerId ?? '', closePin) : null;
    if (needsCloseApproval && !approval?.ok) { setError(approval?.reason ?? 'Manager approval is required.'); return; }
    saving.current = true;
    try {
      closeShift(shift.id, stats.sales, counted, note.trim(), { closedById: operatorId, closeApprovedById: approval?.managerId, closeApprovedByName: approval?.managerName, denominations: useDenoms ? denoms : undefined, countedFromDenoms: useDenoms });
      setDone({ number: shift.number, counted, expected: stats.expected, variance });
      onNotify?.('Shift closed', `${shift.number} · Counted ${fmt(counted)} · Variance ${fmt(variance)}`);
      setReview(false);
    } finally { saving.current = false; }
  };
  const approve = () => {
    if (pinAction === 'reading') setView('reading');
    if (pinAction === 'nosale' && shift && noSaleReason.trim()) {
      logActivity('no-sale', `${operatorName} requested a no-sale drawer opening on ${shift.number} — ${noSaleReason.trim()}`, { module: 'pos', severity: 'warning' });
      setNotice('No-sale request authorised and logged.');
      onNotify?.('No-sale authorised', 'Drawer request recorded in the activity log.');
      setNoSaleReason(''); setView('normal');
    }
    setPinAction(null);
  };
  if (!open) return null;
  if ((!shift && !done) || openGate) return <ShiftGateDialog onClose={dismiss} onOpened={() => { setOpenGate(false); setDone(null); setTab('summary'); setNotice('Register opened. You can start trading.'); onNotify?.('Shift opened', 'Opening cash float saved.'); }} />;
  const row = (label: string, value: React.ReactNode, className = '') => <div key={label} className={`${s.row} ${className}`}><span>{label}</span><strong>{value}</strong></div>;
  const switchTab = (next: Tab) => { setTab(next); setView('normal'); setReview(false); setError(''); setNotice(''); setClosePin(''); };
  const reviewPanel = shift && stats && <div className={s.review}>
    <h3 className={s.title}>Review and close register · {shift.number}</h3>
    <div className={s.grid}><div className={s.hero}><p className={s.eyebrow}>Counted cash</p><div className={s.amount}>{fmt(counted)}</div></div><div className={s.hero}><p className={s.eyebrow}>Cash variance</p><div className={`${s.amount} ${variance === 0 ? s.positive : s.negative}`}>{variance > 0 ? '+' : ''}{fmt(variance)}</div></div></div>
    <div className={s.columns}>
      <div className={s.card}>{row('Expected cash', fmt(stats.expected))}{row('Paid orders', stats.sales.orderCount)}{row('Gross sales', fmt(stats.sales.gross))}{row('Count method', useDenoms ? 'Notes / coins' : 'Direct total')}<p className={s.muted}>{shift.cashierName || shift.cashier}</p></div>
      <div className={s.stack}><div className={s.notice}><strong>Handover note</strong><p className={s.muted} style={{ overflowWrap: 'anywhere' }}>{note || 'No handover note added.'}</p></div>
      {needsCloseApproval ? <label className={s.field}>Approval · {closingManager?.name ?? shift.openApprovedByName ?? 'Assigned manager'}<input aria-label="Closing manager PIN" className={s.input} type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={closePin} onChange={e => { setClosePin(e.target.value.replace(/\D/g, '')); setError(''); }} placeholder="Opening manager's 6-digit PIN" /><span className={s.muted}>The opening manager must approve closing.</span></label> : <div className={s.notice}>No manager approval required for this shift.</div>}</div>
    </div>
    <p className={s.error} role="alert">{error}</p>
    <p className={s.muted}>Confirming saves the Z-report and ends any active break.</p>
  </div>;
  const breaksPanel = <>
    <div className={s.grid}><div className={s.hero}><p className={s.eyebrow}>Break status</p><strong>{activeBreak ? `On break · ${Math.max(0, Math.floor((now - activeBreak.startAt) / 60000))} min` : 'Cashier on duty'}</strong></div><div className={s.hero}><p className={s.eyebrow}>Unpaid time</p><strong>{shift ? duration(breakMinutes(shift, now)) : '0h 0m'} · {breaks.length} breaks</strong></div></div>
    <div className={s.row}><h3 className={s.title}>Break history</h3><button className={s.primary} onClick={toggleBreak}>{activeBreak ? 'End break' : 'Take break'}</button></div>
    {breaks.length ? <table className={s.table}><thead><tr><th>Cashier</th><th>Started / ended</th><th>Duration</th></tr></thead><tbody>{breaks.slice(currentBreakPage * 3, currentBreakPage * 3 + 3).map(b => <tr key={b.id}><td><span className={s.truncate} title={b.byName}>{b.byName ?? operatorName}</span></td><td>{clock(b.startAt)} / {b.endAt ? clock(b.endAt) : 'Ongoing'}</td><td>{Math.max(0, Math.floor(((b.endAt ?? now) - b.startAt) / 60000))} min</td></tr>)}</tbody></table> : <div className={s.empty}><Clock size={28} /><p>No breaks recorded this shift</p></div>}
    <div className={`${s.row} ${s.push}`}><span className={s.muted}>Page {currentBreakPage + 1} of {lastBreakPage + 1}</span><div className={s.inline}><button className={s.button} disabled={currentBreakPage === 0} onClick={() => setBreakPage(currentBreakPage - 1)}>Previous</button><button className={s.button} disabled={currentBreakPage === lastBreakPage} onClick={() => setBreakPage(currentBreakPage + 1)}>Next</button></div></div>
  </>;
  return <>
    <RegisterDialog onClose={dismiss} label="Shift and cash register">
      <header className={s.header}>
        <div className={s.inline}><Wallet size={23} /><div><h2>Shift &amp; cash register</h2><p>{shift ? `${shift.number} · ${shift.cashierName || shift.cashier} · ${shift.period} · Opened ${clock(shift.openedAt)}` : `Register ${done?.number} closed`}</p></div></div>
        <div className={s.inline}><span className={s.badge}><i className={s.dot} />{shift ? activeBreak ? 'On break' : 'Register open' : 'Shift saved'}</span><button className={s.iconButton} onClick={dismiss} aria-label="Close register dialog"><X size={16} /></button></div>
      </header>
      <nav className={s.tabs} aria-label="Register screens" role="tablist">
        {([['summary', '01  Overview'], ['movement', '02  Cash'], ['breaks', '03  Breaks'], ['close', '04  Close shift']] as const).map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} disabled={!shift} onClick={() => switchTab(id)}>{label}</button>)}
      </nav>
      {!shift && done ? <>
        <div className={s.body}><div className={s.empty}><CheckCircle2 size={44} className={s.positive} /><h3>Shift closed successfully</h3><p>{done.number} · Z-report saved to Register Shifts</p><div className={s.card} style={{ width: 360 }}>{row('Expected cash', fmt(done.expected))}{row('Counted cash', fmt(done.counted))}{row('Final variance', fmt(done.variance), done.variance === 0 ? s.positive : s.negative)}</div><p>Cash totals and the note tally are saved with this shift.</p></div></div>
        <footer className={s.footer}><span className={s.muted}>Ready for the next cashier</span><button className={s.primary} onClick={() => setOpenGate(true)}>Open next shift <ArrowUpRight size={14} /></button></footer>
      </> : shift && stats ? <>
        <div className={s.body} role="tabpanel">
          {tab === 'close' && review ? reviewPanel : tab === 'breaks' ? breaksPanel : view === 'reading' ? <>
            <div className={s.row}><h3 className={s.title}>Manager X-reading · {shift.number}</h3><button className={s.button} onClick={() => setView('normal')}>Back to overview</button></div>
            <div className={s.columns}><div className={s.card}><p className={s.eyebrow}>Sales performance</p>{row('Gross sales', fmt(stats.sales.gross))}{row('Cash payments', fmt(stats.sales.cash))}{row('Card payments', fmt(stats.sales.card))}{row('Online payments', fmt(stats.sales.online))}{row('Discounts', fmt(discounts))}{row('Paid orders', stats.sales.orderCount)}</div><div className={s.card}><p className={s.eyebrow}>Cash accountability</p>{row('Opening float', fmt(shift.openingFloat))}{row('Cash-in', fmt(stats.moves.cashIns))}{row('Safe drops', fmt(stats.moves.drops))}{row('Paid-outs', fmt(stats.moves.payouts))}{row('Expected cash', fmt(stats.expected), s.divider)}{row('Unpaid breaks', `${breakMinutes(shift, now)} min`)}</div></div><div className={s.notice}>Mid-shift reading. Trading continues and the register stays open.</div>
          </> : view === 'nosale' ? <div className={s.columns}><div className={s.hero}><ShieldCheck size={28} /><h3 className={s.title} style={{ marginTop: 16 }}>No-sale drawer request</h3><p className={s.muted}>Record why the drawer needs to be opened without a sale. Manager approval is required and the action is added to the audit log.</p></div><div className={s.stack}><label className={s.field}>Reason<input className={s.input} value={noSaleReason} maxLength={200} onChange={e => setNoSaleReason(e.target.value)} placeholder="e.g. Change for a customer" /></label><div className={s.notice}>Records an authorised request. Open the physical drawer through your connected printer controls.</div><button className={s.primary} disabled={!noSaleReason.trim()} onClick={() => setPinAction('nosale')}>Continue with manager PIN</button><button className={s.button} onClick={() => setView('normal')}>Back to overview</button></div></div>
          : tab === 'summary' ? <div className={s.columns}>
            <div className={s.stack}><div className={s.hero}><p className={s.eyebrow}>Expected cash in drawer</p><div className={s.amount}>{fmt(stats.expected)}</div><p className={s.muted}>Live balance from this shift’s sales and movements</p></div><div className={s.card}>{row('Opening float', fmt(shift.openingFloat))}{row('Cash sales', `+ ${fmt(stats.sales.cash)}`)}{row('Cash-in', `+ ${fmt(stats.moves.cashIns)}`)}{row('Safe drops', `− ${fmt(stats.moves.drops)}`)}{row('Paid-outs', `− ${fmt(stats.moves.payouts)}`)}</div></div>
            <div className={s.stack}><div className={s.grid}>{[['Paid orders', stats.sales.orderCount], ['Gross sales', fmt(stats.sales.gross)], ['Card payments', fmt(stats.sales.card)], ['Online payments', fmt(stats.sales.online)]].map(([label, value]) => <div key={String(label)} className={s.metric}><span className={s.muted}>{label}</span><strong>{value}</strong></div>)}</div><div className={s.card}><div className={s.row}><span className={s.inline}><Clock size={15} />{activeBreak ? `On break · ${Math.max(0, Math.floor((now - activeBreak.startAt) / 60000))} min` : 'Cashier on duty'}</span><button className={s.button} onClick={toggleBreak}>{activeBreak ? 'End break' : 'Take break'}</button></div><p className={s.muted}>{shift.breaks?.length ?? 0} breaks · {breakMinutes(shift, now)} unpaid minutes</p></div><div className={s.grid}><button className={s.button} onClick={() => setPinAction('reading')}><ShieldCheck size={14} /> X-reading</button><button className={s.button} onClick={() => setView('nosale')}>No-sale request</button></div><div className={s.notice}><strong>Opening approval</strong><p className={s.muted}>{shift.openApprovedByName || 'No approval required'}</p>{shift.openNote && <p className={`${s.muted} ${s.truncate}`} title={shift.openNote}>{shift.openNote}</p>}</div></div>
          </div> : tab === 'movement' ? <div className={s.columns}>
            <div className={s.stack}><div className={s.segments}>{(['drop', 'payout', 'cash-in'] as const).map(type => <button key={type} aria-pressed={moveType === type} onClick={() => { setMoveType(type); setError(''); setNotice(''); }}>{movementLabel(type)}</button>)}</div><div className={s.grid}><label className={s.field}>Amount ({symbol})<input className={s.input} type="number" min="0.01" step="0.01" value={amount} onChange={e => { setAmount(e.target.value); setError(''); }} placeholder="0.00" /></label><label className={s.field}>Reason / reference<input className={s.input} value={reason} maxLength={200} onChange={e => { setReason(e.target.value); setError(''); }} placeholder="Movement reference" /></label></div><div className={s.card}>{row('Current expected', fmt(stats.expected))}{row('After movement', fmt(stats.expected + (moveType === 'cash-in' ? 1 : -1) * (Number.isFinite(Number(amount)) ? Number(amount) : 0)))}</div><p className={s.error} role="alert">{error}</p><button className={s.primary} onClick={recordMovement}>{moveType === 'cash-in' ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}Record {movementLabel(moveType).toLowerCase()}</button></div>
            <div className={s.stack}><div className={s.row}><h3 className={s.title}>Movement history</h3><span className={s.muted}>{shift.movements.length} entries</span></div>{recent.length ? <table className={s.table}><thead><tr><th style={{ width: '66%' }}>Type / reason</th><th>Amount</th></tr></thead><tbody>{recent.map(m => <tr key={m.id}><td><strong>{movementLabel(m.type)}</strong><span className={`${s.truncate} ${s.muted}`} title={`${m.reason} · ${m.byName || 'Cashier'} · ${clock(m.at)}`}>{clock(m.at)} · {m.reason}</span></td><td className={m.type === 'cash-in' ? s.positive : s.negative}>{m.type === 'cash-in' ? '+' : '−'}{fmt(m.amount)}</td></tr>)}</tbody></table> : <div className={s.empty}><Wallet size={28} /><p>No cash movements yet</p></div>}<div className={`${s.row} ${s.push}`}><span className={s.muted}>Page {currentPage + 1} of {lastPage + 1}</span><div className={s.inline}><button className={s.button} disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)} aria-label="Previous movements"><ChevronLeft size={14} /></button><button className={s.button} disabled={currentPage >= lastPage} onClick={() => setPage(currentPage + 1)} aria-label="Next movements"><ChevronRight size={14} /></button></div></div></div>
          </div> : <div className={s.columns}>
            <div className={s.stack}><div className={s.segments}><button aria-pressed={useDenoms} disabled={review} onClick={() => { setUseDenoms(true); setError(''); }}>Notes &amp; coins</button><button aria-pressed={!useDenoms} disabled={review} onClick={() => { setUseDenoms(false); setError(''); }}>Direct total</button></div>{useDenoms ? <div className={s.card} style={{ padding: '8px 12px' }}><div className={s.tally}><span className={s.eyebrow}>Denomination</span><span className={s.eyebrow}>Quantity</span><span className={s.eyebrow} style={{ textAlign: 'right' }}>Subtotal</span></div>{CASH_DENOMINATIONS.map(d => <label key={d.key} className={s.tally}><span>{d.label}{d.key === 'coins' ? ' (total value)' : ''}</span><input aria-label={`${d.label} ${d.key === 'coins' ? 'total value' : 'quantity'}`} className={s.input} type="number" min={0} step={d.key === 'coins' ? '0.01' : '1'} disabled={review} value={denoms[d.key] ?? ''} placeholder="0" onChange={e => {
              const value = e.target.value;
              setDenoms(prev => { const next = { ...prev }; if (value === '') delete next[d.key]; else next[d.key] = Math.max(0, d.key === 'coins' ? Number(value) || 0 : Math.floor(Number(value) || 0)); return next; }); setError('');
            }} /><strong>{fmt((denoms[d.key] ?? 0) * d.value)}</strong></label>)}</div> : <div className={s.hero}><p className={s.eyebrow}>Physical cash counted</p><label className={s.field}>Total ({symbol})<input className={s.input} type="number" min={0} step="0.01" disabled={review} value={direct} onChange={e => { setDirect(e.target.value); setError(''); }} placeholder="0.00" style={{ fontSize: 28, padding: 18 }} /></label><p className={s.muted}>Include the opening float in your physical count.</p></div>}<p className={s.muted}>Enter 0 explicitly when the drawer is empty.</p></div>
            <div className={s.stack}><div><p className={s.eyebrow}>{review ? 'Review before closing' : 'Live cash reconciliation'}</p><div className={s.amount} style={{ fontSize: 24 }}>{countEntered ? fmt(counted) : 'Awaiting count'}</div></div><div className={s.card}>{row('Expected cash', fmt(stats.expected))}{row('Counted cash', countEntered ? fmt(counted) : '—')}{row('Variance', countEntered ? `${variance > 0 ? '+' : ''}${fmt(variance)}` : '—', `${s.divider} ${variance === 0 ? s.positive : s.negative}`)}</div><label className={s.field}>Handover note {countEntered && variance !== 0 ? '(required for variance)' : '(optional)'}<input className={s.input} value={note} maxLength={240} disabled={review} onChange={e => { setNote(e.target.value); setError(''); }} placeholder="Count details or handover reference" /></label>{review && <div className={s.warning}>Confirming closes {shift.number} and saves its Z-report. Check your physical count before proceeding.</div>}<p className={s.error} role="alert">{error}</p></div>
          </div>}
        </div>
        <footer className={s.footer}><span className={s.muted} role="status">{notice || (tab === 'close' ? 'Count physical cash before closing the register.' : `Shift ${shift.number} · All amounts in ${symbol}`)}</span><div className={s.inline}>{tab === 'close' && view === 'normal' ? review ? <><button className={s.button} onClick={() => setReview(false)}>Edit count</button><button className={s.primary} onClick={finish}>Confirm &amp; save Z-report</button></> : <button className={s.primary} disabled={!validCount} onClick={() => { if (variance !== 0 && !note.trim()) { setError('Add a handover note to explain the variance.'); return; } setReview(true); setError(''); }}>Review closing <ArrowUpRight size={14} /></button> : <button className={s.button} onClick={dismiss}>Done</button>}</div></footer>
      </> : null}
    </RegisterDialog>
    {pinAction && typeof document !== 'undefined' && createPortal(<div style={{ position: 'fixed', inset: 0, zIndex: 110 }}><ManagerPinDialog open title={pinAction === 'reading' ? 'X-reading approval' : 'No-sale approval'} onApprove={approve} onCancel={() => setPinAction(null)} /></div>, document.body)}
  </>;
}
