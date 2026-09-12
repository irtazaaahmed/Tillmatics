import type { Metadata } from 'next';
import React from 'react';

export const metadata: Metadata = {
  title: 'Supplier Financial Ledger & Payables',
  description:
    'Comprehensive double-entry supplier ledger, GRN invoice tracking, payments, credits, debit notes, and outstanding balances.',
  openGraph: {
    title: 'Supplier Financial Ledger & Payables | Restaurant POS',
    description:
      'Track accounts payable, invoice reconciliation, payments, and supplier credit lines in real time.',
  },
};

export default function SupplierLedgerLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
