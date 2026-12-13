'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { PeriodOption } from '@/components/reports/report-ui';
import styles from './report-workspace.module.css';

export type ReportRow = Record<string, string | number>;
export type ReportColumn = { key: string; label: string; format?: 'money' | 'num' | 'pct' | 'dec'; align?: 'right' };
export type ReportResult = {
  stats: { label: string; value: string; hint?: string }[];
  columns: ReportColumn[];
  rows: ReportRow[];
  note?: string;
};

type Category = { id: string; label: string; reports: readonly { id: string; label: string }[] };
type Props = {
  reportId: string;
  meta: { title: string; blurb: string; snapshot?: boolean };
  result: ReportResult;
  categories: readonly Category[];
  onReportChange: (id: string) => void;
  periodId: string;
  periods: PeriodOption[];
  onPeriodChange: (id: string) => void;
  formatCell: (value: string | number, column: ReportColumn) => string;
};

export default function ReportWorkspace({ reportId, meta, categories, onReportChange }: Props) {
  const [openCategory, setOpenCategory] = useState<string | null>(null);
  const navigationRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!openCategory) return;
    const outside = (event: PointerEvent) => {
      if (!navigationRef.current?.contains(event.target as Node)) setOpenCategory(null);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [openCategory]);

  const activeCategory = categories.find((category) => category.reports.some((report) => report.id === reportId));
  return (
    <section className={styles.page} aria-label={`${meta.title} report`}>
      <header className={styles.heading}>
        <div className={styles.headingCopy}>
          <h2>{meta.title}</h2>
        </div>
      </header>

      <div className={styles.navigationRow}>
        <nav ref={navigationRef} aria-label="Report categories" className={styles.navigation} onKeyDown={(event) => { if (event.key === 'Escape') setOpenCategory(null); }}>
          {categories.map((category) => {
            const active = category.id === activeCategory?.id;
            const open = category.id === openCategory;
            return (
              <div className={styles.category} key={category.id} onMouseEnter={() => { if (!openCategory) setOpenCategory(category.id); }}>
                <button type="button" className={styles.categoryButton} data-active={active} aria-expanded={open} aria-controls={`report-options-${category.id}`} onClick={() => setOpenCategory(open ? null : category.id)} onKeyDown={(event) => { if (event.key === 'ArrowDown') { event.preventDefault(); setOpenCategory(category.id); } }}>
                  {category.label}<ChevronDown aria-hidden="true" className={open ? styles.chevronOpen : undefined} />
                </button>
                {open && (
                  <div className={styles.dropdown} id={`report-options-${category.id}`}>
                    <p>{category.label}</p>
                    {category.reports.map((report) => <button key={report.id} type="button" aria-current={report.id === reportId ? 'page' : undefined} className={styles.reportOption} onClick={() => { setOpenCategory(null); onReportChange(report.id); }}><span>{report.label}</span>{report.id === reportId && <Check aria-hidden="true" />}</button>)}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
        <select className={styles.mobileReportSelect} aria-label="Choose report" value={reportId} onChange={(event) => onReportChange(event.target.value)}>
          {categories.map((category) => <optgroup key={category.id} label={category.label}>{category.reports.map((report) => <option key={report.id} value={report.id}>{report.label}</option>)}</optgroup>)}
        </select>
      </div>
    </section>
  );
}
