'use client';

// Reports ▸ 27 management reports, built fresh from the data the ERP already
// captures. One generic shell (period selector + stat cards + table); each
// sub-tab is a small computation over the live stores. Snapshot reports
// (stock, balance sheet, compliance, stored value) ignore the period and
// say so, instead of pretending a filter did something.

import { useMemo, useState } from 'react';
import { ChevronDown, Download, Search } from 'lucide-react';
import { REPORT_NAVIGATION } from '@/lib/report-navigation';
import { Bar, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AXIS_TICK, ChartTooltip, TOOLTIP_CURSOR } from '@/components/reports/chart-ui';
import { Panel, ReportControls, StatCard, type PeriodOption } from '@/components/reports/report-ui';
import { balanceSheet, useAccounting } from '@/lib/accounting-store';
import { downloadCsv } from '@/lib/csv-export';
import { usePosDeals } from '@/lib/pos-deals';
import { useActivity } from '@/lib/audit-store';
import { useCampaigns } from '@/lib/campaigns-store';
import { useCatering } from '@/lib/catering-store';
import { useCertifications } from '@/lib/certification-store';
import { commissionRows, useCommissionRules } from '@/lib/commissions-store';
import { useContracts } from '@/lib/contract-store';
import { redemptionsFor, useCoupons } from '@/lib/coupon-store';
import { useCustomers, useCreditTransactions, useFeedback, useComplaints, useSegments } from '@/lib/crm-store';
import { useEInvoice } from '@/lib/einvoice-store';
import { useEquipment } from '@/lib/equipment-store';
import { useExpenseClaims } from '@/lib/expense-claim-store';
import {
  discountOf,
  givenBackOf,
  orderTypeSplit,
  paymentSplit,
  rollupByDay,
  salesByDay,
  sumSalesRows,
  windowDays,
} from '@/lib/finance-rollup';
import { bankVolumeOfAll, pettyBalance } from '@/lib/finance-settlement';
import { useGiftCards } from '@/lib/gift-card-store';
import { useHaccp } from '@/lib/haccp-store';
import {
  useBatches,
  useExpenses,
  useInventoryItems,
  useMovements,
  usePettyMovements,
  usePurchaseOrders,
  useRecipes,
  useSettlements,
  useStockCounts,
  useSupplierPayments,
  useSuppliers,
  useWastage,
} from '@/lib/inventory-store';
import { useLicences } from '@/lib/licence-store';
import { customerMix, categorySales, deliveryOverview, peakHour, salesByHour, topDishes } from '@/lib/overview-metrics';
import { businessDateOf, getCurrency, getOldestOrderAge, usePosOrders, type PosOrder } from '@/lib/pos-store';
import { useRecall } from '@/lib/recall-store';
import { useReprintLog, type ReprintEntry } from '@/lib/reprint-log-store';
import { normLineName } from '@/lib/report-queries';
import { useReservations } from '@/lib/reservation-store';
import { useRiderPayouts } from '@/lib/rider-payout-store';
import { useRegisterShifts } from '@/lib/shift-store';
import { PAYROLL_EXPENSE_PREFIX, useAttendance, usePayrollRuns, useStaff } from '@/lib/staff-store';
import { taxRowsByDay, taxTotalsOf, type TaxableOrder } from '@/lib/tax-rollup';
import { useWaitlist } from '@/lib/waitlist-store';

/* ------------------------------- shared bits ------------------------------ */

type Row = Record<string, string | number>;
type Col = { key: string; label: string; format?: 'money' | 'num' | 'pct' | 'dec'; align?: 'right' };
type Stat = { label: string; value: string; hint?: string };
type Result = { stats: Stat[]; columns: Col[]; rows: Row[]; note?: string };

const money = (n: number) => `${getCurrency().symbol} ${Math.round(n).toLocaleString('en-PK')}`;
const num = (n: number) => Math.round(n).toLocaleString('en-PK');
const pct = (n: number) => `${(Number.isFinite(n) ? n : 0).toFixed(1)}%`;
const sum = <T,>(arr: T[], fn: (x: T) => number) => arr.reduce((s, x) => s + (fn(x) || 0), 0);
const DAY = 86_400_000;
const parseDay = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);

function fmtCell(v: string | number, c: Col): string {
  if (typeof v !== 'number') return v;
  if (c.format === 'money') return money(v);
  if (c.format === 'pct') return pct(v);
  if (c.format === 'dec') return v.toFixed(1);
  if (c.format === 'num') return num(v);
  return String(v);
}

const META: Record<string, { title: string; blurb: string; snapshot?: boolean }> = {
  'rpt-sales': { title: 'Sales Summary', blurb: 'How much we sold each day — gross, discounts, tax, net and average ticket.' },
  'rpt-items': { title: 'Item & Category Sales', blurb: 'What sold, dish by dish and category by category, ranked by revenue.' },
  'rpt-channels': { title: 'Order Type & Channel Sales', blurb: 'Dine-in, takeaway and delivery split, delivery fees, and the catering pipeline not yet billed.' },
  'rpt-leakage': { title: 'Discounts, Refunds & Voids', blurb: 'Where money went back out — discounts given and refunds/reversals by ticket.' },
  'rpt-payments': { title: 'Payments, Cash-Up & Shift Variance', blurb: 'Tender mix plus each register shift: expected cash vs counted, and the variance explained.' },
  'rpt-foodcost': { title: 'Food Cost & Recipe Variance', blurb: 'Plate cost from recipes vs selling price, units sold, and what stock actually cost to issue.' },
  'rpt-stock': { title: 'Stock Valuation & Movements', blurb: 'What is on the shelf right now and what it is worth.', snapshot: true },
  'rpt-wastage': { title: 'Wastage, Expiry & Recalls', blurb: 'What was thrown away and why, plus stock expiring in the next 30 days.' },
  'rpt-purchases': { title: 'Purchases & Supplier Spend', blurb: 'Purchase orders by supplier, what was paid, and what is still owed.' },
  'rpt-pnl': { title: 'Profit & Loss Statement', blurb: 'Revenue and expenses from the ledger for the period, account by account.' },
  'rpt-balance': { title: 'Balance Sheet', blurb: 'Assets, liabilities and posted trading results as of the last day in the selected period.' },
  'rpt-ledger': { title: 'Trial Balance & General Ledger', blurb: 'Every account’s debits and credits in the period — debits must equal credits.' },
  'rpt-settlement': { title: 'Bank Settlement & Reconciliation', blurb: 'Card/online volume the till expects in the bank vs settlements actually credited.' },
  'rpt-ageing': { title: 'Receivables & Payables Ageing', blurb: 'Who owes us and who we owe, bucketed by how long since last activity.' },
  'rpt-tax': { title: 'Tax & E-Invoice Summary', blurb: 'Tax collected by day for filing, plus e-invoice submission status.' },
  'rpt-petty': { title: 'Petty Cash & Expense Claims', blurb: 'The small-cash book and staff claims waiting to be paid.' },
  'rpt-attendance': { title: 'Attendance & Muster Roll', blurb: 'Who turned up, how late, and the hours worked, per person.' },
  'rpt-payroll': { title: 'Payroll Summary', blurb: 'Finalized pay runs in the period: base, overtime, deductions and net pay.' },
  'rpt-labour': { title: 'Labour Cost %', blurb: 'Payroll as a share of net sales, day by day.' },
  'rpt-customers': { title: 'Customer & Credit Activity', blurb: 'Spend per customer and segment, credit balances, new vs returning trade.' },
  'rpt-loyalty': { title: 'Loyalty, Gift Cards & Coupons', blurb: 'Points and stored value owed to guests, plus coupon redemptions in the period.', snapshot: true },
  'rpt-campaigns': { title: 'Campaign, Offer & Commission Performance', blurb: 'Campaigns run, commission earned in the period, and the rules behind it.' },
  'rpt-feedback': { title: 'Feedback & Complaints Summary', blurb: 'Ratings, sentiment and complaints — and whether anyone answered them.' },
  'rpt-delivery': { title: 'Delivery & Rider Performance', blurb: 'Completed deliveries, fees earned, and rider payouts due vs paid.' },
  'rpt-reservations': { title: 'Reservations, Waitlist & Table Use', blurb: 'Bookings seated or cancelled, and how long parties waited.' },
  'rpt-compliance': { title: 'Compliance & Expiry Register', blurb: 'Open HACCP deviations, licences/certs/contracts expiring, equipment due for service.', snapshot: true },
  'rpt-audit': { title: 'Audit, Reprints & Activity', blurb: 'Who did what — every recorded action, plus receipt/token reprints.' },
};

/* --------------------------- umbrella groups ------------------------------ */
// One sidebar sub-tab per main tab ("Staff Report", "CRM Report", …); inside
// the page, that area's reports show as tabs at the top. Individual rpt-*
// ids still resolve to their group, so deep links keep working.
const REPORT_CATEGORIES: { id: string; label: string; reports: string[] }[] = REPORT_NAVIGATION.map((category) => ({
  ...category, reports: category.reports.map((report) => report.id),
}));

const GROUPS: { id: string; label: string; reports: string[] }[] = [
  ...REPORT_CATEGORIES,
  { id: 'rptgrp-orders', label: 'Orders Report', reports: ['rpt-sales', 'rpt-items', 'rpt-channels', 'rpt-leakage', 'rpt-payments'] },
  { id: 'rptgrp-inventory', label: 'Inventory Report', reports: ['rpt-foodcost', 'rpt-stock', 'rpt-wastage', 'rpt-purchases'] },
  { id: 'rptgrp-finance', label: 'Finance Report', reports: ['rpt-settlement', 'rpt-ageing', 'rpt-tax', 'rpt-petty'] },
  { id: 'rptgrp-accounting', label: 'Accounting Report', reports: ['rpt-pnl', 'rpt-balance', 'rpt-ledger'] },
  { id: 'rptgrp-staff', label: 'Staff Report', reports: ['rpt-attendance', 'rpt-payroll', 'rpt-labour'] },
  { id: 'rptgrp-crm', label: 'CRM Report', reports: ['rpt-customers', 'rpt-loyalty', 'rpt-feedback'] },
  { id: 'rptgrp-marketing', label: 'Marketing Report', reports: ['rpt-campaigns'] },
  { id: 'rptgrp-foh', label: 'Front of House Report', reports: ['rpt-reservations'] },
  { id: 'rptgrp-fleet', label: 'Fleet Report', reports: ['rpt-delivery'] },
  { id: 'rptgrp-compliance', label: 'COM Report', reports: ['rpt-compliance'] },
  { id: 'rptgrp-admin', label: 'Admin Report', reports: ['rpt-audit'] },
  // Report dropdowns partition all 27 reports; legacy group ids above keep
  // existing sidebar links working.
  { id: 'rptg-payroll', label: 'Payroll Report', reports: ['rpt-payroll', 'rpt-labour'] },
  { id: 'rptg-marketing', label: 'Marketing Report', reports: ['rpt-campaigns'] },
  { id: 'rptg-delivery', label: 'Delivery Report', reports: ['rpt-delivery'] },
  { id: 'rptg-foh', label: 'FOH Report', reports: ['rpt-reservations'] },
  { id: 'rptg-compliance', label: 'COM Report', reports: ['rpt-compliance'] },
  { id: 'rptg-admin', label: 'Admin Report', reports: ['rpt-audit'] },
];



const initialFor = (id: string) => {
  const g = GROUPS.find((x) => x.id === id);
  return g ? (g.reports[0] ?? id) : id;
};

/* --------------------------------- screen --------------------------------- */

export default function ReportsScreen({ reportId }: { reportId: string }) {
  const [periodId, setPeriodId] = useState('30d');
  const [query, setQuery] = useState('');
  const [tablePage, setTablePage] = useState(0);
  const [selected, setSelected] = useState(() => initialFor(reportId));
  const [openReportGroup, setOpenReportGroup] = useState<string | null>(null);
  const [prevReportId, setPrevReportId] = useState(reportId);
  if (prevReportId !== reportId) {
    setPrevReportId(reportId);
    setQuery('');
    setTablePage(0);
    setSelected(initialFor(reportId));
    setOpenReportGroup(null);
  }
  const group = GROUPS.find((g) => g.id === reportId) ?? GROUPS.find((g) => g.reports.includes(reportId));
  const effectiveId = group ? selected : reportId;
  const age = Math.max(1, Math.floor(getOldestOrderAge()));
  const periods: PeriodOption[] = useMemo(
    () => [
      { id: 'today', label: 'Today', type: 'single', days: 1, startOffset: 0, endOffset: 0 },
      { id: '7d', label: 'Last 7 days', type: 'range', days: 7, startOffset: 6, endOffset: 0 },
      { id: '30d', label: 'Last 30 days', type: 'range', days: 30, startOffset: 29, endOffset: 0 },
      { id: 'all', label: 'All time', type: 'range', days: age, startOffset: age - 1, endOffset: 0 },
    ],
    [age],
  );
  const sel = periods.find((p) => p.id === periodId) ?? periods[2];
  const { days, daySet } = useMemo(
    () => {
      const d = windowDays(sel.startOffset, sel.endOffset);
      return { days: d, daySet: new Set(d) };
    },
    [sel],
  );
  const inWin = (iso: string) => daySet.has(iso.slice(0, 10));
  const [todayIso] = useState(() => businessDateOf(Date.now()));
  const todayMs = parseDay(todayIso);

  // Every store this report set reads, subscribed unconditionally.
  const orders = usePosOrders();
  const expenses = useExpenses();
  const items = useInventoryItems();
  const movements = useMovements();
  const wastage = useWastage();
  const batches = useBatches();
  const suppliers = useSuppliers();
  const purchaseOrders = usePurchaseOrders();
  const supplierPayments = useSupplierPayments();
  const petty = usePettyMovements();
  const settlements = useSettlements();
  const recipes = useRecipes();
  const stockCounts = useStockCounts();
  const registerShifts = useRegisterShifts();
  const accounting = useAccounting();
  const staff = useStaff();
  const attendance = useAttendance();
  const payrollRuns = usePayrollRuns();
  const customers = useCustomers();
  const creditTxns = useCreditTransactions();
  const feedback = useFeedback();
  const complaints = useComplaints();
  const segments = useSegments();
  const campaigns = useCampaigns().campaigns;
  const coupons = useCoupons().coupons;
  const giftCards = useGiftCards();
  const commissionRules = useCommissionRules().rules;
  const deals = usePosDeals();
  const cateringOrders = useCatering().orders;
  const reservations = useReservations();
  const waitlist = useWaitlist().parties;
  const riderPayouts = useRiderPayouts().payouts;
  const haccp = useHaccp();
  const recalls = useRecall().cases;
  const licences = useLicences();
  const certifications = useCertifications();
  const contracts = useContracts();
  const equipment = useEquipment().assets;
  const einvoice = useEInvoice().records;
  const claims = useExpenseClaims().claims;
  const activity = useActivity();
  const reprintRaw = useReprintLog();
  const reprints: ReprintEntry[] = Array.isArray(reprintRaw) ? reprintRaw : ((reprintRaw as { entries?: ReprintEntry[] })?.entries ?? []);

  const valid = orders.filter((o) => o.status !== 'CANCELLED' && !o.onHold);
  const win = valid.filter((o) => daySet.has(businessDateOf(o.createdAt)));
  const cancelledWin = orders.filter((o) => o.status === 'CANCELLED' && daySet.has(businessDateOf(o.createdAt)));
  const staffName = (id: string) => {
    const m = staff.find((s) => s.id === id);
    return m ? `${m.firstName} ${m.lastName}`.trim() : id || '—';
  };
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const supplierName = (id: number) => suppliers.find((s) => s.id === id)?.name ?? `#${id}`;

  const builders: Record<string, () => Result> = {
    /* ------------------------------- Sales ------------------------------- */
    'rpt-sales': () => {
      const rowsDay = salesByDay(days, valid);
      const t = sumSalesRows(rowsDay);
      const peak = peakHour(salesByHour(win, daySet));
      return {
        stats: [
          { label: 'Net sales', value: money(t.net), hint: `Gross ${money(t.gross)}` },
          { label: 'Tax collected', value: money(t.tax) },
          { label: 'Tickets', value: num(t.tickets), hint: peak ? `Peak ${peak.label}` : undefined },
          { label: 'Average ticket', value: money(t.aov) },
        ],
        columns: [
          { key: 'Day', label: 'Day' },
          { key: 'Tickets', label: 'Tickets', format: 'num', align: 'right' },
          { key: 'Gross', label: 'Gross', format: 'money', align: 'right' },
          { key: 'Discounts', label: 'Discounts', format: 'money', align: 'right' },
          { key: 'Tax', label: 'Tax', format: 'money', align: 'right' },
          { key: 'Net', label: 'Net', format: 'money', align: 'right' },
          { key: 'Given back', label: 'Given back', format: 'money', align: 'right' },
        ],
        rows: rowsDay.map((r) => ({ Day: r.day, Tickets: r.tickets, Gross: r.gross, Discounts: r.discounts, Tax: r.tax, Net: r.net, 'Given back': r.givenBack })),
      };
    },
    'rpt-items': () => {
      const dishes = topDishes(win, daySet, Infinity);
      const cats = categorySales(win, daySet);
      return {
        stats: [
          { label: 'Dishes sold', value: num(dishes.length) },
          { label: 'Units sold', value: num(sum(dishes, (d) => d.units)) },
          { label: 'Item revenue', value: money(sum(dishes, (d) => d.revenue)) },
          { label: 'Top category', value: cats[0]?.name ?? '—', hint: cats[0] ? `${pct(cats[0].share)} of revenue` : undefined },
        ],
        columns: [
          { key: 'Dish', label: 'Dish' },
          { key: 'Category', label: 'Category' },
          { key: 'Tickets', label: 'Tickets', format: 'num', align: 'right' },
          { key: 'Units', label: 'Units', format: 'num', align: 'right' },
          { key: 'Revenue', label: 'Revenue', format: 'money', align: 'right' },
        ],
        rows: dishes.map((d) => ({ Dish: d.name, Category: d.category || 'Uncategorised', Tickets: d.tickets, Units: d.units, Revenue: d.revenue })),
      };
    },
    'rpt-channels': () => {
      const split = orderTypeSplit(win);
      const fees = sum(win.filter((o) => o.orderType === 'delivery'), (o) => o.deliveryFee || 0);
      const cats = cateringOrders.filter((c) => c.status !== 'cancelled' && inWin(c.eventDate));
      const pipeline = sum(cats, (c) => c.quotedTotal || 0);
      const byName = (n: string) => split.find((s) => s.name === n)?.net ?? 0;
      return {
        stats: [
          { label: 'Dine-in', value: money(byName('Dine-in')) },
          { label: 'Takeaway', value: money(byName('Takeaway')) },
          { label: 'Delivery', value: money(byName('Delivery')), hint: `Fees ${money(fees)}` },
          { label: 'Catering pipeline', value: money(pipeline), hint: `${cats.length} events in period` },
        ],
        columns: [
          { key: 'Channel', label: 'Channel' },
          { key: 'Tickets', label: 'Tickets', format: 'num', align: 'right' },
          { key: 'Net', label: 'Net sales', format: 'money', align: 'right' },
        ],
        rows: split.map((s) => ({ Channel: s.name, Tickets: s.tickets, Net: s.net })),
        note: 'Catering quotes/deposits sit in Catering orders until the event is billed on a till ticket.',
      };
    },
    'rpt-leakage': () => {
      const disc = sum(win, discountOf);
      const back = sum(win, givenBackOf);
      const gross = sum(win, (o) => o.subtotal || o.total || 0);
      const affected = win.filter((o) => discountOf(o) > 0 || givenBackOf(o) > 0);
      return {
        stats: [
          { label: 'Discounts given', value: money(disc), hint: gross ? `${pct((disc / gross) * 100)} of gross` : undefined },
          { label: 'Refunds & reversals', value: money(back) },
          { label: 'Tickets affected', value: num(affected.length) },
          { label: 'Cancelled tickets', value: num(cancelledWin.length) },
        ],
        columns: [
          { key: 'Order', label: 'Order', format: 'num', align: 'right' },
          { key: 'Type', label: 'Type' },
          { key: 'Discount', label: 'Discount', format: 'money', align: 'right' },
          { key: 'Given back', label: 'Given back', format: 'money', align: 'right' },
          { key: 'By', label: 'Refunded/reversed by' },
        ],
        rows: affected.map((o) => ({
          Order: o.orderNumber,
          Type: o.orderType,
          Discount: discountOf(o),
          'Given back': givenBackOf(o),
          By: o.refundedBy || o.reversedBy || '—',
        })),
      };
    },
    'rpt-payments': () => {
      const split = new Map(paymentSplit(win).map((s) => [s.name, s.amount]));
      const closed = registerShifts
        .filter((s) => s.closedAt && daySet.has(businessDateOf(s.closedAt)))
        .sort((a, b) => (b.closedAt || 0) - (a.closedAt || 0));
      const variance = sum(closed, (s) => s.variance || 0);
      const moveNet = closed.reduce((acc, s) => {
        for (const m of s.movements) acc += m.type === 'cash-in' ? m.amount : -(m.amount || 0);
        return acc;
      }, 0);
      const cash = split.get('Cash') ?? 0;
      const collected = sum(win, (o) => (o.cash || 0) + (o.card || 0) + (o.online || 0));
      return {
        stats: [
          { label: 'Cash', value: money(cash), hint: collected ? `${pct((cash / collected) * 100)} of collected` : undefined },
          { label: 'Card + Online', value: money((split.get('Card') ?? 0) + (split.get('Online') ?? 0)) },
          { label: 'On account (credit)', value: money(split.get('On account') ?? 0) },
          { label: 'Shift variance', value: money(variance), hint: `Cash movements net ${money(moveNet)}` },
        ],
        columns: [
          { key: 'Shift', label: 'Shift' },
          { key: 'Cashier', label: 'Cashier' },
          { key: 'Orders', label: 'Orders', format: 'num', align: 'right' },
          { key: 'Cash sales', label: 'Cash sales', format: 'money', align: 'right' },
          { key: 'Expected', label: 'Expected', format: 'money', align: 'right' },
          { key: 'Counted', label: 'Counted', format: 'money', align: 'right' },
          { key: 'Variance', label: 'Variance', format: 'money', align: 'right' },
          { key: 'Status', label: 'Status' },
        ],
        rows: closed.map((s) => ({
          Shift: s.number,
          Cashier: s.cashierName || s.cashier || '—',
          Orders: s.orderCount ?? 0,
          'Cash sales': s.cashSales || 0,
          Expected: s.expectedCash || 0,
          Counted: s.countedCash || 0,
          Variance: s.variance || 0,
          Status: s.status,
        })),
      };
    },

    /* ----------------------------- Inventory ------------------------------ */
    'rpt-foodcost': () => {
      const dishes = topDishes(win, daySet, Infinity);
      const unitsByName = new Map(dishes.map((d) => [normLineName(d.name), d.units]));
      const rows: Row[] = recipes
        .filter((r) => r.active)
        .map((r) => {
          const cost = r.lines.reduce((s, l) => s + (l.qty || 0) * (itemById.get(l.itemId)?.unitCost || 0), 0);
          const units = unitsByName.get(normLineName(r.linkedProduct || r.name)) || 0;
          return {
            Recipe: r.linkedProduct || r.name,
            Variant: r.variant || '—',
            'Sell price': r.sellingPrice,
            'Plate cost': cost,
            'Margin %': r.sellingPrice > 0 ? (1 - cost / r.sellingPrice) * 100 : 0,
            Units: units,
          };
        })
        .sort((a, b) => Number(a['Margin %']) - Number(b['Margin %']));
      const issued = sum(
        movements.filter((m) => m.qtyChange < 0 && inWin(m.date)),
        (m) => -m.qtyChange * (itemById.get(m.itemId)?.unitCost || 0),
      );
      const weighted = rows.reduce((acc, r) => {
        const u = Number(r.Units);
        return u > 0 ? acc + Number(r['Margin %']) * u : acc;
      }, 0);
      const wUnits = sum(rows, (r) => Number(r.Units));
      return {
        stats: [
          { label: 'Avg dish margin', value: wUnits ? pct(weighted / wUnits) : '—', hint: 'Weighted by units sold' },
          { label: 'Stock issued (cost)', value: money(issued), hint: 'Negative movements at unit cost' },
          { label: 'Wastage cost', value: money(sum(wastage.filter((w) => inWin(w.date)), (w) => w.costImpact || 0)) },
          { label: 'Ingredient stock value', value: money(sum(items.filter((i) => i.itemType === 'Ingredient'), (i) => i.totalValue || 0)) },
        ],
        columns: [
          { key: 'Recipe', label: 'Recipe' },
          { key: 'Variant', label: 'Variant' },
          { key: 'Sell price', label: 'Sell price', format: 'money', align: 'right' },
          { key: 'Plate cost', label: 'Plate cost', format: 'money', align: 'right' },
          { key: 'Margin %', label: 'Margin %', format: 'pct', align: 'right' },
          { key: 'Units', label: 'Units sold', format: 'num', align: 'right' },
        ],
        rows,
      };
    },
    'rpt-stock': () => {
      const expired = batches.filter((b) => b.qtyRemaining > 0 && b.expiryDate && parseDay(b.expiryDate) < todayMs).length;
      return {
        stats: [
          { label: 'Stock value', value: money(sum(items, (i) => i.totalValue || 0)) },
          { label: 'Items tracked', value: num(items.length) },
          { label: 'Low / out of stock', value: num(items.filter((i) => i.status !== 'In Stock').length) },
          { label: 'Expired batches', value: num(expired), hint: 'Still holding quantity' },
        ],
        columns: [
          { key: 'Item', label: 'Item' },
          { key: 'Category', label: 'Category' },
          { key: 'On hand', label: 'On hand', format: 'num', align: 'right' },
          { key: 'Unit cost', label: 'Unit cost', format: 'money', align: 'right' },
          { key: 'Value', label: 'Value', format: 'money', align: 'right' },
          { key: 'Status', label: 'Status' },
        ],
        rows: [...items]
          .sort((a, b) => (b.totalValue || 0) - (a.totalValue || 0))

          .map((i) => ({ Item: i.name, Category: String(i.category), 'On hand': i.currentStock, 'Unit cost': i.unitCost, Value: i.totalValue || 0, Status: i.status })),
        note: stockCounts.length ? `Latest physical count: ${stockCounts[stockCounts.length - 1].createdAt?.slice(0, 10)} — variances flow through stock movements.` : undefined,
      };
    },
    'rpt-wastage': () => {
      const logs = wastage.filter((w) => inWin(w.date));
      const expiring = batches.filter((b) => {
        if (!(b.qtyRemaining > 0) || !b.expiryDate) return false;
        const d = (parseDay(b.expiryDate) - todayMs) / DAY;
        return d >= 0 && d <= 30;
      });
      return {
        stats: [
          { label: 'Wastage cost', value: money(sum(logs, (w) => w.costImpact || 0)) },
          { label: 'Lines wasted', value: num(logs.length) },
          { label: 'Expiring ≤30d value', value: money(sum(expiring, (b) => b.qtyRemaining * (b.unitCost || 0))) },
          { label: 'Batches expiring ≤30d', value: num(expiring.length) },
        ],
        columns: [
          { key: 'Date', label: 'Date' },
          { key: 'Item', label: 'Item' },
          { key: 'Qty', label: 'Qty' },
          { key: 'Cost', label: 'Cost impact', format: 'money', align: 'right' },
          { key: 'Reason', label: 'Reason' },
          { key: 'By', label: 'Reported by' },
        ],
        rows: [...logs]
          .sort((a, b) => b.date.localeCompare(a.date))

          .map((w) => ({ Date: w.date, Item: w.itemName, Qty: `${w.qtyWasted} ${w.unit}`, Cost: w.costImpact || 0, Reason: String(w.reason), By: w.reportedBy })),
      };
    },
    'rpt-purchases': () => {
      const pos = purchaseOrders.filter((p) => inWin(p.createdAt));
      const paid = sum(supplierPayments.filter((p) => inWin(p.date)), (p) => p.amount || 0);
      return {
        stats: [
          { label: 'PO value in period', value: money(sum(pos, (p) => p.totalCost || 0)) },
          { label: 'Purchase orders', value: num(pos.length) },
          { label: 'Paid to suppliers', value: money(paid) },
          { label: 'Still owed', value: money(sum(suppliers, (s) => s.outstanding || 0)) },
        ],
        columns: [
          { key: 'PO', label: 'PO' },
          { key: 'Supplier', label: 'Supplier' },
          { key: 'Status', label: 'Status' },
          { key: 'Items', label: 'Lines', format: 'num', align: 'right' },
          { key: 'Total', label: 'Total', format: 'money', align: 'right' },
          { key: 'Created', label: 'Created' },
        ],
        rows: [...pos]
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))

          .map((p) => ({ PO: p.poNumber, Supplier: supplierName(p.supplierId), Status: String(p.status), Items: p.items.length, Total: p.totalCost || 0, Created: p.createdAt })),
      };
    },

    /* ------------------------- Finance & Accounting ------------------------ */
    'rpt-pnl': () => {
      const acc = accounting;
      const byAccount = new Map<string, { debit: number; credit: number }>();
      for (const e of acc.entries) {
        if (!daySet.has(e.date)) continue;
        for (const l of e.lines) {
          const cur = byAccount.get(l.accountId) ?? { debit: 0, credit: 0 };
          cur.debit += l.debit || 0;
          cur.credit += l.credit || 0;
          byAccount.set(l.accountId, cur);
        }
      }
      const netFor = (code: string, type: string) => {
        const v = byAccount.get(code);
        if (!v) return 0;
        return type === 'revenue' ? (v.credit - v.debit) / 100 : (v.debit - v.credit) / 100;
      };
      const revenue = sum(acc.accounts.filter((a) => a.type === 'revenue' && !a.isHeader), (a) => netFor(a.code, a.type));
      const expense = sum(acc.accounts.filter((a) => a.type === 'expense' && !a.isHeader), (a) => netFor(a.code, a.type));
      const profit = revenue - expense;
      return {
        stats: [
          { label: 'Revenue', value: money(revenue) },
          { label: 'Expenses', value: money(expense) },
          { label: 'Profit', value: money(profit) },
          { label: 'Margin', value: revenue ? pct((profit / revenue) * 100) : '—' },
        ],
        columns: [
          { key: 'Code', label: 'Code' },
          { key: 'Account', label: 'Account' },
          { key: 'Type', label: 'Type' },
          { key: 'Debit', label: 'Debit', format: 'money', align: 'right' },
          { key: 'Credit', label: 'Credit', format: 'money', align: 'right' },
        ],
        rows: acc.accounts
          .filter((a) => !a.isHeader && (a.type === 'revenue' || a.type === 'expense') && byAccount.has(a.code))
          .map((a) => {
            const v = byAccount.get(a.code) ?? { debit: 0, credit: 0 };
            return { Code: a.code, Account: a.name, Type: a.type, Debit: v.debit / 100, Credit: v.credit / 100 };
          }),
        note: 'Read from journal entries: sales days, expenses and supplier payments as posted in Accounting.',
      };
    },
    'rpt-balance': () => {
      const sheet = balanceSheet(accounting.entries, daySet);
      const equity = (sheet.retainedForward + sheet.currentResult) / 100;
      return {
        stats: [
          { label: 'Total assets', value: money(sheet.assets / 100) },
          { label: 'Total liabilities', value: money(sheet.liabilities / 100) },
          { label: 'Posted trading result', value: money(equity) },
          { label: 'Balance check', value: money(sheet.difference / 100), hint: 'Assets less liabilities and posted result' },
        ],
        columns: [
          { key: 'Code', label: 'Code' },
          { key: 'Account', label: 'Account' },
          { key: 'Type', label: 'Type' },
          { key: 'Balance', label: 'Balance', format: 'money', align: 'right' },
        ],
        rows: [...sheet.assetRows, ...sheet.liabilityRows].map((row) => ({
          Code: row.account.code, Account: row.account.name, Type: row.account.type,
          Balance: (row.account.type === 'asset' ? row.debit - row.credit : row.credit - row.debit) / 100,
        })),
        note: 'As of ' + (sheet.cutoff ?? '-') + '. Equity reflects cumulative posted trading results; the ledger has no separate capital accounts.',
      };
    },
    'rpt-ledger': () => {
      const byAccount = new Map<string, { debit: number; credit: number }>();
      let entryCount = 0;
      for (const e of accounting.entries) {
        if (!daySet.has(e.date)) continue;
        entryCount += 1;
        for (const l of e.lines) {
          const cur = byAccount.get(l.accountId) ?? { debit: 0, credit: 0 };
          cur.debit += l.debit || 0;
          cur.credit += l.credit || 0;
          byAccount.set(l.accountId, cur);
        }
      }
      const td = sum([...byAccount.values()], (v) => v.debit) / 100;
      const tc = sum([...byAccount.values()], (v) => v.credit) / 100;
      return {
        stats: [
          { label: 'Journal entries', value: num(entryCount) },
          { label: 'Total debits', value: money(td) },
          { label: 'Total credits', value: money(tc) },
          { label: 'Difference', value: money(td - tc), hint: '0 means balanced' },
        ],
        columns: [
          { key: 'Code', label: 'Code' },
          { key: 'Account', label: 'Account' },
          { key: 'Type', label: 'Type' },
          { key: 'Debit', label: 'Debit', format: 'money', align: 'right' },
          { key: 'Credit', label: 'Credit', format: 'money', align: 'right' },
        ],
        rows: accounting.accounts
          .filter((a) => !a.isHeader && byAccount.has(a.code))
          .map((a) => {
            const v = byAccount.get(a.code) ?? { debit: 0, credit: 0 };
            return { Code: a.code, Account: a.name, Type: a.type, Debit: v.debit / 100, Credit: v.credit / 100 };
          }),
      };
    },
    'rpt-settlement': () => {
      const first = days[0];
      const last = days[days.length - 1];
      const rowsWin = settlements.filter((s) => s.from <= last && s.to >= first);
      const expected = bankVolumeOfAll(win);
      const credited = sum(rowsWin, (s) => s.credited || 0);
      return {
        stats: [
          { label: 'Expected in bank', value: money(expected), hint: 'Card + online volume in period' },
          { label: 'Credited (declared)', value: money(credited) },
          { label: 'Difference', value: money(expected - credited) },
          { label: 'Settlements', value: num(rowsWin.length), hint: rowsWin.length ? `Avg MDR ${pct(sum(rowsWin, (s) => s.mdrPct || 0) / rowsWin.length)}` : undefined },
        ],
        columns: [
          { key: 'Period', label: 'Period' },
          { key: 'Bank', label: 'Bank' },
          { key: 'Reference', label: 'Reference' },
          { key: 'Credited', label: 'Credited', format: 'money', align: 'right' },
          { key: 'MDR %', label: 'MDR %', format: 'pct', align: 'right' },
        ],
        rows: rowsWin.map((s) => ({ Period: `${s.from} → ${s.to}`, Bank: s.bank, Reference: s.reference, Credited: s.credited || 0, 'MDR %': s.mdrPct || 0 })),
      };
    },
    'rpt-ageing': () => {
      const bucket = (iso: string | null) => {
        if (!iso) return '—';
        const d = Math.floor((todayMs - parseDay(iso)) / DAY);
        if (d <= 30) return '0–30d';
        if (d <= 60) return '31–60d';
        if (d <= 90) return '61–90d';
        return '90d+';
      };
      const rec: Row[] = customers
        .filter((c) => (c.creditBalance || 0) > 0)
        .map((c) => {
          const txns = creditTxns.filter((t) => t.customerId === c.id);
          const last = txns.length ? txns.map((t) => t.date).sort().pop() || null : c.lastOrderDate;
          return { Type: 'Receivable', Name: c.name, Balance: c.creditBalance, Limit: c.creditLimit || 0, Age: bucket(last), 'Last activity': last || '—' };
        });
      const pay: Row[] = suppliers
        .filter((s) => (s.outstanding || 0) > 0)
        .map((s) => {
          const last = purchaseOrders.filter((p) => p.supplierId === s.id).map((p) => p.createdAt).sort().pop() || null;
          return { Type: 'Payable', Name: s.name, Balance: s.outstanding, Limit: s.creditLimit || 0, Age: bucket(last), 'Last activity': last || '—' };
        });
      const receivables = sum(rec, (r) => Number(r.Balance));
      const payables = sum(pay, (r) => Number(r.Balance));
      return {
        stats: [
          { label: 'Receivables', value: money(receivables), hint: `${rec.length} customers owe` },
          { label: 'Payables', value: money(payables), hint: `${pay.length} suppliers owed` },
          { label: 'Net position', value: money(receivables - payables) },
          { label: 'Over 90 days', value: num([...rec, ...pay].filter((r) => r.Age === '90d+').length) },
        ],
        columns: [
          { key: 'Type', label: 'Type' },
          { key: 'Name', label: 'Name' },
          { key: 'Balance', label: 'Balance', format: 'money', align: 'right' },
          { key: 'Limit', label: 'Credit limit', format: 'money', align: 'right' },
          { key: 'Age', label: 'Age bucket' },
          { key: 'Last activity', label: 'Last activity' },
        ],
        rows: [...rec, ...pay].sort((a, b) => Number(b.Balance) - Number(a.Balance)),
        note: 'Age is measured from the last credit/order activity on the account.',
      };
    },
    'rpt-tax': () => {
      const trows = taxRowsByDay(win as unknown as TaxableOrder[], (o) => businessDateOf((o as unknown as PosOrder).createdAt));
      const totals = taxTotalsOf(trows);
      const orderIds = new Set(win.map((order) => order.id ?? `${order.orderNumber}-${order.createdAt}`));
      const count = (st: string) => einvoice.filter((r) => orderIds.has(r.posOrderId) && r.status === st).length;
      return {
        stats: [
          { label: 'Tax collected', value: money(totals.taxCollected) },
          { label: 'Taxable base', value: money(totals.taxableBase) },
          { label: 'Untaxed tickets', value: num(totals.untaxedOrders) },
          { label: 'E-invoices accepted', value: num(count('accepted')), hint: `${count('rejected')} rejected · ${count('pending') + count('queued')} pending` },
        ],
        columns: [
          { key: 'Date', label: 'Date' },
          { key: 'Orders', label: 'Orders', format: 'num', align: 'right' },
          { key: 'Untaxed', label: 'Untaxed', format: 'num', align: 'right' },
          { key: 'Taxable base', label: 'Taxable base', format: 'money', align: 'right' },
          { key: 'Tax', label: 'Tax collected', format: 'money', align: 'right' },
          { key: 'Eff. rate %', label: 'Eff. rate %', format: 'pct', align: 'right' },
        ],
        rows: trows.map((r) => ({ Date: r.date, Orders: r.orders, Untaxed: r.untaxedOrders, 'Taxable base': r.taxableBase, Tax: r.taxCollected, 'Eff. rate %': r.effectiveRatePct })),
      };
    },
    'rpt-petty': () => {
      const moves = petty.filter((p) => inWin(p.date));
      const topups = sum(moves.filter((p) => p.kind !== 'Payout'), (p) => p.amount || 0);
      const outs = sum(moves.filter((p) => p.kind === 'Payout'), (p) => p.amount || 0);
      const openClaims = claims.filter((c) => c.status === 'submitted' || c.status === 'approved');
      const paidClaims = claims.filter((c) => c.status === 'paid');
      return {
        stats: [
          { label: 'Float balance', value: money(pettyBalance(petty)) },
          { label: 'Top-ups in period', value: money(topups) },
          { label: 'Payouts in period', value: money(outs) },
          { label: 'Claims outstanding', value: money(sum(openClaims, (c) => (c.paisa || 0) / 100)), hint: `${paidClaims.length} paid · ${money(sum(paidClaims, (c) => (c.paisa || 0) / 100))}` },
        ],
        columns: [
          { key: 'Date', label: 'Date' },
          { key: 'Kind', label: 'Kind' },
          { key: 'Description', label: 'Description' },
          { key: 'Category', label: 'Category' },
          { key: 'By', label: 'By' },
          { key: 'Amount', label: 'Amount', format: 'money', align: 'right' },
        ],
        rows: [...moves]
          .sort((a, b) => b.date.localeCompare(a.date))

          .map((p) => ({ Date: p.date, Kind: p.kind, Description: p.description, Category: p.category || '—', By: p.by, Amount: p.kind === 'Payout' ? -(p.amount || 0) : p.amount || 0 })),
      };
    },

    /* ------------------------------- People ------------------------------- */
    'rpt-attendance': () => {
      const recs = attendance.filter((a) => daySet.has(a.date));
      const byStaff = new Map<string, { days: number; hours: number; absent: number; late: number }>();
      for (const a of recs) {
        const cur = byStaff.get(a.staffId) ?? { days: 0, hours: 0, absent: 0, late: 0 };
        cur.days += 1;
        cur.hours += a.totalHours || 0;
        if (/absent/i.test(String(a.status))) cur.absent += 1;
        if (/late/i.test(String(a.status))) cur.late += 1;
        byStaff.set(a.staffId, cur);
      }
      return {
        stats: [
          { label: 'Attendance records', value: num(recs.length) },
          { label: 'Hours worked', value: num(sum(recs, (a) => a.totalHours || 0)) },
          { label: 'Absent days', value: num(sum([...byStaff.values()], (v) => v.absent)) },
          { label: 'Late days', value: num(sum([...byStaff.values()], (v) => v.late)) },
        ],
        columns: [
          { key: 'Staff', label: 'Staff' },
          { key: 'Days', label: 'Days', format: 'num', align: 'right' },
          { key: 'Hours', label: 'Hours', format: 'dec', align: 'right' },
          { key: 'Absent', label: 'Absent', format: 'num', align: 'right' },
          { key: 'Late', label: 'Late', format: 'num', align: 'right' },
        ],
        rows: [...byStaff.entries()]
          .map(([id, v]) => ({ Staff: staffName(id), Days: v.days, Hours: v.hours, Absent: v.absent, Late: v.late }))
          .sort((a, b) => Number(b.Hours) - Number(a.Hours)),
      };
    },
    'rpt-payroll': () => {
      const runs = Object.values(payrollRuns)
        .filter((r) => daySet.has(businessDateOf(r.finalizedAt)))
        .sort((a, b) => b.finalizedAt - a.finalizedAt);
      const lines = runs.flatMap((r) => r.lines);
      return {
        stats: [
          { label: 'Pay runs', value: num(runs.length), hint: runs[0]?.label },
          { label: 'Gross pay', value: money(sum(lines, (l) => l.basePay + l.overtimePay + l.adjustments)) },
          { label: 'Deductions', value: money(sum(lines, (l) => l.deductions || 0)) },
          { label: 'Net pay', value: money(sum(lines, (l) => l.netPay || 0)), hint: `${money(sum(lines.filter((l) => !l.paid), (l) => l.netPay || 0))} unpaid` },
        ],
        columns: [
          { key: 'Staff', label: 'Staff' },
          { key: 'Role', label: 'Role' },
          { key: 'Basis', label: 'Basis' },
          { key: 'Base', label: 'Base', format: 'money', align: 'right' },
          { key: 'Overtime', label: 'Overtime', format: 'money', align: 'right' },
          { key: 'Deductions', label: 'Deductions', format: 'money', align: 'right' },
          { key: 'Adjustments', label: 'Adjustments', format: 'money', align: 'right' },
          { key: 'Net', label: 'Net', format: 'money', align: 'right' },
          { key: 'Paid', label: 'Paid' },
        ],
        rows: lines.map((l) => ({
          Staff: l.name,
          Role: l.role,
          Basis: l.daysOrHours,
          Base: l.basePay,
          Overtime: l.overtimePay,
          Deductions: l.deductions,
          Adjustments: l.adjustments,
          Net: l.netPay,
          Paid: l.paid ? 'Paid' : 'Unpaid',
        })),
      };
    },
    'rpt-labour': () => {
      const fin = rollupByDay(days, valid, expenses, PAYROLL_EXPENSE_PREFIX);
      const sales = salesByDay(days, valid);
      const labour = sum(fin, (r) => r.payroll);
      const net = sum(sales, (r) => r.net);
      const expTotal = sum(fin, (r) => r.expenses);
      return {
        stats: [
          { label: 'Labour cost', value: money(labour) },
          { label: 'Labour % of net sales', value: net ? pct((labour / net) * 100) : '—' },
          { label: 'Net sales', value: money(net) },
          { label: 'Payroll share of expenses', value: expTotal ? pct((labour / expTotal) * 100) : '—' },
        ],
        columns: [
          { key: 'Day', label: 'Day' },
          { key: 'Labour cost', label: 'Labour cost', format: 'money', align: 'right' },
          { key: 'Net sales', label: 'Net sales', format: 'money', align: 'right' },
          { key: 'Labour %', label: 'Labour %', format: 'pct', align: 'right' },
        ],
        rows: fin.map((r, i) => ({ Day: r.day, 'Labour cost': r.payroll, 'Net sales': sales[i]?.net ?? 0, 'Labour %': sales[i]?.net ? (r.payroll / sales[i].net) * 100 : 0 })),
        note: 'Payroll is read from the posted payroll expense lines, the same slice Finance uses.',
      };
    },

    /* --------------------------- Customers/Marketing ----------------------- */
    'rpt-customers': () => {
      const mix = customerMix(win, daySet);
      return {
        stats: [
          { label: 'Customers on file', value: num(customers.length), hint: `${customers.filter((c) => c.status === 'Active').length} active` },
          { label: 'Credit outstanding', value: money(sum(customers, (c) => c.creditBalance || 0)) },
          { label: 'Returning tickets', value: num(mix.returningTickets), hint: `${num(mix.newTickets)} new · ${num(mix.unidentified)} unidentified` },
          { label: 'Segments in use', value: num(new Set(customers.map((c) => c.segment)).size) },
        ],
        columns: [
          { key: 'Customer', label: 'Customer' },
          { key: 'Segment', label: 'Segment' },
          { key: 'Orders', label: 'Orders', format: 'num', align: 'right' },
          { key: 'Spent', label: 'Total spent', format: 'money', align: 'right' },
          { key: 'Avg ticket', label: 'Avg ticket', format: 'money', align: 'right' },
          { key: 'Credit bal', label: 'Credit bal', format: 'money', align: 'right' },
          { key: 'Last visit', label: 'Last visit' },
        ],
        rows: [...customers]
          .sort((a, b) => (b.totalSpent || 0) - (a.totalSpent || 0))

          .map((c) => ({ Customer: c.name, Segment: String(c.segment), Orders: c.totalOrders || 0, Spent: c.totalSpent || 0, 'Avg ticket': c.averageOrderValue || 0, 'Credit bal': c.creditBalance || 0, 'Last visit': c.lastVisitDate || c.lastOrderDate || '—' })),
      };
    },
    'rpt-loyalty': () => {
      const activeCards = giftCards.filter((g) => g.status === 'Active');
      const redeemed = coupons.reduce((acc, c) => {
        const s = redemptionsFor(c, win);
        return { count: acc.count + s.count, paisa: acc.paisa + s.paisa };
      }, { count: 0, paisa: 0 });
      return {
        stats: [
          { label: 'Loyalty points owed', value: num(sum(customers, (c) => c.loyaltyPoints || 0)) },
          { label: 'Active gift cards', value: num(activeCards.length), hint: `${money(sum(activeCards, (g) => g.amount || 0))} issued value` },
          { label: 'Coupons redeemed', value: num(redeemed.count), hint: `${money(redeemed.paisa / 100)} given in period` },
          { label: 'Live coupons', value: num(coupons.filter((c) => c.status === 'live').length) },
        ],
        columns: [
          { key: 'Code', label: 'Code' },
          { key: 'Customer', label: 'Customer' },
          { key: 'Amount', label: 'Amount', format: 'money', align: 'right' },
          { key: 'Status', label: 'Status' },
          { key: 'Created', label: 'Created' },
        ],
        rows: [...giftCards]
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))

          .map((g) => ({ Code: g.code, Customer: g.customerName || '—', Amount: g.amount || 0, Status: g.status, Created: g.createdAt?.slice(0, 10) || '—' })),
      };
    },
    'rpt-campaigns': () => {
      const segName = (id: number) => segments.find((s) => s.id === id)?.name ?? '—';
      const rowsComm = commissionRows(commissionRules, { orders: win, shifts: registerShifts, deals });
      const payable = sum(rowsComm, (r) => (r.payoutPaisa || 0) / 100);
      return {
        stats: [
          { label: 'Live campaigns', value: num(campaigns.filter((c) => c.lifecycle === 'active').length) },
          { label: 'Campaigns total', value: num(campaigns.length) },
          { label: 'Commission payable', value: money(payable), hint: 'In selected period' },
          { label: 'Commission rules', value: num(commissionRules.length), hint: `${commissionRules.filter((r) => r.active).length} active` },
        ],
        columns: [
          { key: 'Campaign', label: 'Campaign' },
          { key: 'Status', label: 'Status' },
          { key: 'Window', label: 'Window' },
          { key: 'Segment', label: 'Segment' },
          { key: 'Deal', label: 'Deal' },
        ],
        rows: [...campaigns]
          .sort((a, b) => b.startISO.localeCompare(a.startISO))
          .map((c) => ({ Campaign: c.name, Status: c.lifecycle, Window: `${c.startISO} → ${c.endISO}`, Segment: segName(c.segmentId), Deal: c.dealId ? `#${c.dealId}` : '—' })),
      };
    },
    'rpt-feedback': () => {
      const fb = feedback.filter((f) => inWin(f.date));
      const comp = complaints.filter((c) => inWin(c.date));
      const open = comp.filter((c) => !/resolv/i.test(String(c.status))).length;
      const positive = fb.filter((f) => String(f.sentiment) === 'Positive').length;
      return {
        stats: [
          { label: 'Feedback in period', value: num(fb.length) },
          { label: 'Average rating', value: fb.length ? (sum(fb, (f) => f.rating || 0) / fb.length).toFixed(1) : '—' },
          { label: 'Positive', value: fb.length ? pct((positive / fb.length) * 100) : '—' },
          { label: 'Open complaints', value: num(open), hint: `${comp.length} in period` },
        ],
        columns: [
          { key: 'Date', label: 'Date' },
          { key: 'Customer', label: 'Customer' },
          { key: 'Category', label: 'Category' },
          { key: 'Rating', label: 'Rating', format: 'num', align: 'right' },
          { key: 'Sentiment', label: 'Sentiment' },
          { key: 'Responded', label: 'Responded' },
        ],
        rows: [...fb]
          .sort((a, b) => b.date.localeCompare(a.date))

          .map((f) => ({ Date: f.date, Customer: f.customerName, Category: String(f.category), Rating: f.rating || 0, Sentiment: String(f.sentiment), Responded: f.response ? 'Yes' : 'No' })),
      };
    },

    /* ---------------------- Delivery / FOH / Control ----------------------- */
    'rpt-delivery': () => {
      const ov = deliveryOverview(win, daySet);
      const payouts = riderPayouts.filter((p) => daySet.has(businessDateOf(p.recordedAt)));
      const due = sum(payouts.filter((p) => p.status !== 'paid'), (p) => (p.paisa || 0) / 100);
      const paid = sum(payouts.filter((p) => p.status === 'paid'), (p) => (p.paisa || 0) / 100);
      return {
        stats: [
          { label: 'Completed deliveries', value: num(ov.completed), hint: `${num(ov.tickets)} tickets in period` },
          { label: 'Delivery fees earned', value: money(ov.fees) },
          { label: 'Rider payout due', value: money(due) },
          { label: 'Rider payout paid', value: money(paid) },
        ],
        columns: [
          { key: 'Rider', label: 'Rider' },
          { key: 'Drops', label: 'Drops', format: 'num', align: 'right' },
          { key: 'Amount', label: 'Amount', format: 'money', align: 'right' },
          { key: 'Status', label: 'Status' },
          { key: 'Recorded', label: 'Recorded' },
        ],
        rows: [...payouts]
          .sort((a, b) => b.recordedAt - a.recordedAt)

          .map((p) => ({ Rider: p.riderName, Drops: p.count || 0, Amount: (p.paisa || 0) / 100, Status: p.status, Recorded: new Date(p.recordedAt).toISOString().slice(0, 10) })),
      };
    },
    'rpt-reservations': () => {
      const res = reservations.filter((r) => daySet.has(r.date));
      const seated = res.filter((r) => r.status === 'Seated' || r.status === 'Completed').length;
      const cancelled = res.filter((r) => r.status === 'Cancelled').length;
      const seatedParties = waitlist.filter((w) => w.status === 'seated' && w.seatedAt && daySet.has(businessDateOf(w.seatedAt)));
      const avgWait = seatedParties.length
        ? sum(seatedParties, (w) => ((w.seatedAt || 0) - w.queuedAt) / 60000) / seatedParties.length
        : 0;
      return {
        stats: [
          { label: 'Bookings', value: num(res.length) },
          { label: 'Seated / completed', value: num(seated) },
          { label: 'Cancelled', value: num(cancelled) },
          { label: 'Avg wait', value: seatedParties.length ? `${Math.round(avgWait)} min` : '—', hint: `${seatedParties.length} parties seated` },
        ],
        columns: [
          { key: 'Date', label: 'Date' },
          { key: 'Guest', label: 'Guest' },
          { key: 'Party', label: 'Party', format: 'num', align: 'right' },
          { key: 'Table', label: 'Table' },
          { key: 'Status', label: 'Status' },
        ],
        rows: [...res]
          .sort((a, b) => `${b.date}T${b.startTime}`.localeCompare(`${a.date}T${a.startTime}`))

          .map((r) => ({ Date: r.date, Guest: r.guestName, Party: r.partySize || 0, Table: r.tableNumber || '—', Status: r.status })),
      };
    },
    'rpt-compliance': () => {
      const dueIn = (iso: string | null) => (iso ? Math.floor((parseDay(iso) - todayMs) / DAY) : Infinity);
      const rows: Row[] = [];
      for (const d of licences) {
        const dd = dueIn(d.expiresOn);
        if (dd <= 30) rows.push({ Type: 'Licence', Item: d.name, Detail: d.expiresOn ? `Expires ${d.expiresOn} (${dd < 0 ? 'overdue' : `${dd}d`})` : '', Holder: d.holder });
      }
      for (const c of certifications) {
        const dd = dueIn(c.expiresOn);
        if (dd <= 30) rows.push({ Type: 'Certification', Item: `${staffName(c.staffId)} · ${String(c.kind)}`, Detail: c.expiresOn ? `Expires ${c.expiresOn} (${dd < 0 ? 'overdue' : `${dd}d`})` : '', Holder: c.issuer });
      }
      for (const c of contracts) {
        if (!c.signedOn) rows.push({ Type: 'Contract', Item: c.ref, Detail: 'Unsigned', Holder: staffName(c.staffId) });
        else if (dueIn(c.endDate) <= 30) rows.push({ Type: 'Contract ending', Item: c.ref, Detail: `Ends ${c.endDate}`, Holder: staffName(c.staffId) });
      }
      for (const a of equipment) {
        if (!a.serviceIntervalDays) continue;
        const base = a.lastServicedOn || a.installedOn;
        if (!base) continue;
        const due = parseDay(base) + a.serviceIntervalDays * DAY;
        const dd = Math.floor((due - todayMs) / DAY);
        if (dd <= 30) rows.push({ Type: 'Equipment service', Item: a.name, Detail: `Due ${new Date(due).toISOString().slice(0, 10)} (${dd < 0 ? 'overdue' : `${dd}d`})`, Holder: a.location || a.status });
      }
      const pointName = (id: string) => haccp.points.find((p) => p.id === id)?.name ?? id;
      const openDev = haccp.readings.filter((r) => r.deviation && !r.correctiveAction);
      for (const r of openDev) {
        rows.push({
          Type: 'HACCP deviation',
          Item: pointName(r.pointId),
          Detail: `${r.tempC}°C at ${new Date(r.loggedAt).toISOString().slice(0, 10)} — no corrective action`,
          Holder: staffName(r.byStaffId),
        });
      }
      const openRecalls = recalls.filter((r) => !/closed/i.test(String(r.status)));
      for (const r of openRecalls) rows.push({ Type: 'Recall', Item: r.lotQuery, Detail: `${r.reason} · ${r.qtyAffected} units · ${money(r.valueAtRisk || 0)} at risk`, Holder: String(r.status) });
      return {
        stats: [
          { label: 'Items needing attention', value: num(rows.length) },
          { label: 'Open HACCP deviations', value: num(openDev.length), hint: 'All unresolved readings' },
          { label: 'Open recalls', value: num(openRecalls.length) },
          { label: 'Licences expiring ≤30d', value: num(rows.filter((r) => r.Type === 'Licence').length) },
        ],
        columns: [
          { key: 'Type', label: 'Type' },
          { key: 'Item', label: 'Item' },
          { key: 'Detail', label: 'Detail' },
          { key: 'Holder', label: 'Holder / status' },
        ],
        rows: rows,
      };
    },
    'rpt-audit': () => {
      const dayOf = businessDateOf;
      const acts = activity.filter((a) => daySet.has(dayOf(a.ts)));
      const reps = reprints.filter((r) => daySet.has(dayOf(r.ts)));
      return {
        stats: [
          { label: 'Events recorded', value: num(acts.length) },
          { label: 'Critical', value: num(acts.filter((a) => a.severity === 'critical').length) },
          { label: 'Warnings', value: num(acts.filter((a) => a.severity === 'warning').length) },
          { label: 'Reprints', value: num(reps.length), hint: `${num(sum(reps, (r) => r.tickets || 0))} sheets` },
        ],
        columns: [
          { key: 'When', label: 'When' },
          { key: 'Actor', label: 'Actor' },
          { key: 'Action', label: 'Action' },
          { key: 'Detail', label: 'Detail' },
          { key: 'Severity', label: 'Severity' },
        ],
        rows: [...acts]
          .sort((a, b) => b.ts - a.ts)

          .map((a) => ({
            When: new Date(a.ts).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }),
            Actor: staffName(a.actorId),
            Action: a.action,
            Detail: a.detail,
            Severity: a.severity ? String(a.severity) : '—',
          })),
      };
    },
  };

  const meta = META[effectiveId] ?? META['rpt-sales'];
  const build = builders[effectiveId] ?? builders['rpt-sales'];
  const result = build();

  // Finance-style presentation, derived from the tab's own rows: search
  // filters the ledger, and the chart plots the first money column (bars)
  // with the second as the red line — the Revenue screen's grammar.
  const q = query.trim().toLowerCase();
  const filteredRows = q ? result.rows.filter((r) => Object.values(r).join(' ').toLowerCase().includes(q)) : result.rows;
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / 50));
  const currentPage = Math.min(tablePage, pageCount - 1);
  const visibleRows = filteredRows.slice(currentPage * 50, (currentPage + 1) * 50);
  const chartLabelCol = result.columns.find((c) => !c.format) ?? result.columns[0];
  const chartDaily = chartLabelCol?.key === 'Day' || chartLabelCol?.key === 'Date';
  const moneyCols = result.columns.filter((c) => c.format === 'money');
  const valueCols = result.columns.filter((c) => c.format === 'money' || c.format === 'num' || c.format === 'pct' || c.format === 'dec');
  let barCol: Col | undefined = moneyCols[0] ?? valueCols[0];
  let lineCol: Col | undefined = chartDaily ? valueCols.find((c) => c !== barCol) : undefined;
  let chartLabelKey = chartLabelCol?.key ?? '';
  let chartSeries: { label: string; bar: number; line?: number }[] = [];
  if (barCol && chartLabelCol) {
    const bc = barCol;
    const lc = lineCol;
    chartSeries = filteredRows.map((r) => ({
      label: String(r[chartLabelKey] ?? '—').slice(0, 18),
      bar: Number(r[bc.key]) || 0,
      ...(lc ? { line: Number(r[lc.key]) || 0 } : {}),
    }));
    chartSeries = chartDaily ? chartSeries.slice(-31) : [...chartSeries].sort((a, b) => Math.abs(b.bar) - Math.abs(a.bar)).slice(0, 12);
  } else if (filteredRows.length) {
    const keyCol = chartLabelCol?.key === 'Type' ? result.columns[0] : (result.columns[2] ?? result.columns[0]);
    chartLabelKey = keyCol?.key ?? '';
    const counts = new Map<string, number>();
    for (const r of filteredRows) {
      const k = String(r[chartLabelKey] ?? '—');
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    chartSeries = [...counts.entries()].map(([label, bar]) => ({ label: label.slice(0, 18), bar })).sort((a, b) => b.bar - a.bar).slice(0, 12);
    barCol = { key: 'bar', label: 'Count' };
    lineCol = undefined;
  }
  const fmtFor = (c?: Col) => (c?.format === 'money' ? money : c?.format === 'pct' ? pct : c?.format === 'dec' ? (v: number) => v.toFixed(1) : num);
  const barLabel = barCol?.label ?? 'Count';
  const chartTitle = `${barLabel} by ${result.columns.find((c) => c.key === chartLabelKey)?.label ?? ''}`;
  const barFmt = fmtFor(barCol);
  const lineFmt = fmtFor(lineCol);

  return (
    <div className="flex flex-col gap-4">
      {group ? (
        <nav aria-label="Report categories" className="relative z-20 flex flex-wrap gap-1.5">
          {REPORT_CATEGORIES.map((category) => {
            const open = openReportGroup === category.id;
            const active = category.reports.includes(effectiveId);
            return (
              <div
                key={category.id}
                className="relative"
                onMouseEnter={() => setOpenReportGroup(category.id)}
                onMouseLeave={() => setOpenReportGroup(null)}
                onBlur={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget)) setOpenReportGroup(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    setOpenReportGroup(null);
                    event.currentTarget.querySelector('button')?.focus();
                  }
                }}
              >
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={`report-dropdown-${category.id}`}
                  onClick={() => setOpenReportGroup(open ? null : category.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'ArrowDown') {
                      event.preventDefault();
                      setOpenReportGroup(category.id);
                    }
                  }}
                  className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${active ? 'bg-black text-white shadow-sm' : 'border border-gray-300 bg-white text-black hover:bg-black/5'}`}
                >
                  {category.label}
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
                </button>
                {open && (
                  <div id={`report-dropdown-${category.id}`} className="absolute left-0 top-full z-30 w-72 max-w-[calc(100vw-2rem)] pt-1.5">
                    <div className="max-h-80 overflow-y-auto rounded-lg border border-gray-300 bg-white p-1.5 shadow-lg">
                      {category.reports.map((rid) => (
                        <button
                          key={rid}
                          type="button"
                          aria-current={rid === effectiveId ? 'page' : undefined}
                          onClick={() => {
                            setSelected(rid);
                            setQuery('');
                            setTablePage(0);
                            setOpenReportGroup(null);
                          }}
                          className={`block w-full rounded-md px-3 py-2 text-left text-xs font-semibold transition-colors ${rid === effectiveId ? 'bg-black text-white' : 'text-black hover:bg-black/5 focus-visible:bg-black/5'}`}
                        >
                          {META[rid]?.title ?? rid}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </nav>
      ) : null}
      <ReportControls description={meta.blurb} period={periodId} onPeriodChange={(id) => { setPeriodId(id); setTablePage(0); }} periods={periods} />
      <p className="text-xs text-gray-500">Current till{meta.snapshot ? ' · Current snapshot; period does not apply to balances and open items.' : ''}</p>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {result.stats.map((s) => (
          <StatCard key={s.label} label={s.label} value={s.value} delta="" positive hint={s.hint} compact />
        ))}
      </div>
      {chartSeries.length >= 2 && barCol ? (
        <Panel title={chartTitle} subtitle={chartDaily ? 'Per day in the selected period' : 'Top entries by value'}>
          <div className="h-[260px] w-full text-black">
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
              <ComposedChart data={chartSeries} margin={{ top: 12, right: 8, left: 8, bottom: 0 }} barCategoryGap="16%">
                <CartesianGrid yAxisId="left" strokeDasharray="3 5" stroke="currentColor" className="text-gray-100" vertical={false} syncWithTicks />
                <XAxis dataKey="label" tick={{ ...AXIS_TICK, fontWeight: 400 }} axisLine={false} tickLine={false} dy={8} interval="equidistantPreserveStart" minTickGap={4} />
                <YAxis yAxisId="left" hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} />
                {lineCol ? <YAxis yAxisId="line" hide width={0} domain={['auto', 'auto']} padding={{ top: 6, bottom: 8 }} /> : null}
                <Tooltip
                  cursor={TOOLTIP_CURSOR}
                  content={(p) => (
                    <ChartTooltip {...p} nameMap={{ bar: barLabel, ...(lineCol ? { line: lineCol?.label ?? '' } : {}) }} valueMap={{ bar: barFmt, ...(lineCol ? { line: lineFmt } : {}) }} />
                  )}
                />
                <Bar yAxisId="left" dataKey="bar" fill="currentColor" radius={[3.2256, 3.2256, 0, 0]} maxBarSize={32} activeBar={false} />
                {lineCol ? (
                  <Line yAxisId="line" type="monotone" dataKey="line" stroke="#dc2626" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" dot={{ r: 3.5, fill: '#ffffff', fillOpacity: 1, stroke: '#dc2626', strokeWidth: 2 }} activeDot={{ r: 5, fill: '#ffffff', fillOpacity: 1, stroke: '#dc2626', strokeWidth: 2 }} />
                ) : null}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      ) : null}
      <Panel
        title={meta.title}
        subtitle={meta.snapshot ? 'Current snapshot — the period filter does not apply.' : result.note}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => downloadCsv(`${effectiveId}-${periodId}`, result.columns.map((column) => column.label), filteredRows.map((row) => result.columns.map((column) => row[column.key] ?? '')))} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 text-xs font-semibold text-gray-900 hover:bg-gray-50">
              <Download className="h-3.5 w-3.5" /> Export CSV
            </button>
          <div className="relative w-56">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
            <input type="text" value={query} aria-label="Search report records" onChange={(e) => { setQuery(e.target.value); setTablePage(0); }} placeholder="Search…" className="h-9 w-full rounded-lg border border-gray-200 bg-white pl-9 pr-3 text-sm text-gray-900 outline-none transition-colors placeholder:text-gray-400 focus:border-gray-400" />
          </div>
          </div>
        }
      >
        {result.rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-gray-500">No records in this period.</p>
        ) : filteredRows.length === 0 ? (
          <p className="py-8 text-center text-sm text-gray-500">No rows match your search.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr>
                  {result.columns.map((c) => (
                    <th key={c.key} className={`border-b border-gray-200 px-3 py-2 text-xs font-semibold text-gray-500 ${c.align === 'right' ? 'text-right' : 'text-left'}`}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r, i) => (
                  <tr key={i} className="border-b border-gray-100 last:border-0">
                    {result.columns.map((c) => (
                      <td key={c.key} className={`px-3 py-2 tabular-nums text-gray-800 ${c.align === 'right' ? 'text-right' : ''}`}>
                        {c.key === 'Code' && ['rpt-ledger', 'rpt-pnl', 'rpt-balance'].includes(effectiveId) ? (
                          <button type="button" className="font-semibold underline underline-offset-2" onClick={() => window.dispatchEvent(new CustomEvent('pos:acc-open-ledger', { detail: { accountCode: String(r.Code) } }))}>
                            {fmtCell(r[c.key] ?? '-', c)}
                          </button>
                        ) : fmtCell(r[c.key] ?? '-', c)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {filteredRows.length > 0 && (
          <div className="flex items-center justify-between gap-3 border-t border-gray-200 px-3 py-2 text-xs text-gray-500">
            <span>{currentPage * 50 + 1}–{Math.min((currentPage + 1) * 50, filteredRows.length)} of {filteredRows.length} records</span>
            <div className="flex items-center gap-2">
              <button type="button" disabled={currentPage === 0} onClick={() => setTablePage(currentPage - 1)} className="rounded border border-gray-200 px-2 py-1 disabled:opacity-40">Previous</button>
              <span>{currentPage + 1} / {pageCount}</span>
              <button type="button" disabled={currentPage + 1 >= pageCount} onClick={() => setTablePage(currentPage + 1)} className="rounded border border-gray-200 px-2 py-1 disabled:opacity-40">Next</button>
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
