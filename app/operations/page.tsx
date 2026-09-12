import type { Metadata } from 'next';
import React from 'react';
import RmsDashboard from '@/components/rms/rms-dashboard';

export const metadata: Metadata = {
  title: 'BistroOS — Staff & Operations',
  description:
    'Restaurant staff management, scheduling, payroll, rider dispatch, and live delivery tracking.',
};

const FONT_STYLE: React.CSSProperties = {
  fontFamily: "'Rubik', sans-serif",
  ['--font-rms' as any]: "'Rubik', sans-serif",
};

export default function OperationsPage() {
  return (
    <div style={FONT_STYLE}>
      <RmsDashboard />
    </div>
  );
}
