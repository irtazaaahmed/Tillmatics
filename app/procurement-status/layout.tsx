import type { Metadata } from 'next';
import React from 'react';

export const metadata: Metadata = {
  title: 'Procurement Status & Purchase Orders',
  description:
    'Real-time procurement order workflows, supplier approvals, GRN verification, and delivery milestones.',
};

export default function ProcurementStatusLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
