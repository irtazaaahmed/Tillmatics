import type { Metadata } from 'next';
import React from 'react';
import RmsDashboard from '@/components/rms/rms-dashboard';

export const metadata: Metadata = {
  title: 'Staff & Operations',
  description:
    'Restaurant staff management, scheduling, payroll, rider dispatch, and live delivery tracking.',
};

const FONT_STYLE: React.CSSProperties & { '--font-rms': string } = {
  fontFamily: "'Poppins', sans-serif",
  '--font-rms': "'Poppins', sans-serif",
};

export default function OperationsPage() {
  return (
    <div style={FONT_STYLE}>
      <RmsDashboard />
    </div>
  );
}
