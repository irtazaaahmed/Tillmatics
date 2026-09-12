import type { Metadata } from 'next';
import React from 'react';

export const metadata: Metadata = {
  title: 'Inventory & Stock Management',
  description:
    'Live inventory control, real-time stock levels, automated low-stock reorder thresholds, wastage tracking, and procurement workflows.',
  openGraph: {
    title: 'Inventory & Stock Management | Restaurant POS',
    description:
      'Manage multi-item inventory stock, track supplier procurement, and monitor real-time consumption.',
  },
};

export default function InventoryLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
