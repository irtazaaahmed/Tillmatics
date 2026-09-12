import type { Metadata } from 'next';
import React from 'react';

export const metadata: Metadata = {
  title: 'Suppliers Directory & Vendor Management',
  description:
    'Vendor profiles, contact records, payment terms, and supply chain tracking for restaurant inventory procurement.',
  openGraph: {
    title: 'Suppliers Directory & Vendor Management | Restaurant POS',
    description:
      'Manage vendor contacts, payment agreements, and inventory purchase sources.',
  },
};

export default function SuppliersLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
