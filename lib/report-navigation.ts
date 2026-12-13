// One canonical home for each management report. Used by both navigation surfaces.
export const REPORT_NAVIGATION = [
  { id: 'rptg-sales', label: 'Sales & Till', reports: [
    { id: 'rpt-sales', label: "Sales Summary" },
    { id: 'rpt-items', label: "Item & Category Sales" },
    { id: 'rpt-channels', label: "Order Type & Channel Sales" },
    { id: 'rpt-leakage', label: "Discounts, Refunds & Voids" },
    { id: 'rpt-payments', label: "Payments, Cash-Up & Shift Variance" },
  ] },
  { id: 'rptg-inventory', label: 'Inventory & Purchases', reports: [
    { id: 'rpt-foodcost', label: "Food Cost & Recipe Variance" },
    { id: 'rpt-stock', label: "Stock Valuation & Movements" },
    { id: 'rpt-wastage', label: "Wastage, Expiry & Recalls" },
    { id: 'rpt-purchases', label: "Purchases & Supplier Spend" },
  ] },
  { id: 'rptg-finance', label: 'Finance & Accounting', reports: [
    { id: 'rpt-pnl', label: "Profit & Loss Statement" },
    { id: 'rpt-balance', label: "Balance Sheet" },
    { id: 'rpt-ledger', label: "Trial Balance & General Ledger" },
    { id: 'rpt-settlement', label: "Bank Settlement & Reconciliation" },
    { id: 'rpt-ageing', label: "Receivables & Payables Ageing" },
    { id: 'rpt-tax', label: "Tax & E-Invoice Summary" },
    { id: 'rpt-petty', label: "Petty Cash & Expense Claims" },
  ] },
  { id: 'rptg-staff', label: 'Staff & Payroll', reports: [
    { id: 'rpt-attendance', label: "Attendance & Muster Roll" },
    { id: 'rpt-payroll', label: "Payroll Summary" },
    { id: 'rpt-labour', label: "Labour Cost %" },
  ] },
  { id: 'rptg-customers', label: 'Customers & Marketing', reports: [
    { id: 'rpt-customers', label: "Customer & Credit Activity" },
    { id: 'rpt-loyalty', label: "Loyalty, Gift Cards & Coupons" },
    { id: 'rpt-campaigns', label: "Campaign, Offer & Commission Performance" },
    { id: 'rpt-feedback', label: "Feedback & Complaints Summary" },
  ] },
  { id: 'rptg-control', label: 'Delivery, FOH & Control', reports: [
    { id: 'rpt-delivery', label: "Delivery & Rider Performance" },
    { id: 'rpt-reservations', label: "Reservations, Waitlist & Table Use" },
    { id: 'rpt-compliance', label: "Compliance & Expiry Register" },
    { id: 'rpt-audit', label: "Audit, Reprints & Activity" },
  ] },
] as const;
