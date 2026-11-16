'use client';

import type { TooltipPayload } from 'recharts';

/**
 * Shared chart primitives for a professional, RMS-grade look
 * (refined monochrome palette, card tooltip, soft gridlines/axes).
 * Used by both the Overview and Analytics dashboards.
 */

/* ------------------------------- Palette ------------------------------- */

// True black-and-white monochrome ramp (black -> faint grey).
export const CHART_SERIES = ['#000000', '#404040', '#737373', '#a3a3a3', '#d4d4d4'];

export const CHART_INK = '#000000';
export const CHART_SLATE = '#525252';
export const CHART_MID = '#737373';
export const CHART_LIGHT = '#a3a3a3';

// Axis / grid tokens shared across every chart.
export const GRID_STROKE = '#eeeeee';
export const AXIS_LINE = { stroke: '#e5e5e5' as const };
export const AXIS_TICK = { fill: '#737373', fontSize: 11, fontWeight: 500 } as const;
export const TOOLTIP_CURSOR = { fill: 'rgba(0,0,0,0.05)' } as const;
export const TOOLTIP_LINE_CURSOR = { stroke: '#a3a3a3', strokeWidth: 1, strokeDasharray: '4 4' } as const;

/* ------------------------------- Tooltip ------------------------------- */

export function ChartTooltip({
  active,
  payload,
  label,
  nameMap = {},
  valueMap = {},
}: {
  active?: boolean;
  payload?: TooltipPayload;
  label?: string | number;
  nameMap?: Partial<Record<string, string>>;
  valueMap?: Partial<Record<string, (v: number) => string>>;
}) {
  if (!active || !payload || payload.length === 0) return null;

  return (
    <div className="min-w-[9.5rem] rounded-lg border border-gray-200/80 bg-white/95 px-3 py-2 shadow-lg backdrop-blur-sm dark:border-neutral-700 dark:bg-neutral-900/95">
      {label !== undefined && label !== '' && (
        <p className="mb-1.5 border-b border-gray-100 pb-1.5 text-[11px] font-bold uppercase tracking-wide text-gray-900 dark:border-neutral-800 dark:text-gray-100">
          {label}
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        {payload.map((entry, i) => {
          const key = String(entry.dataKey ?? entry.name ?? i);
          const color = entry.color || entry.stroke || entry.fill || CHART_INK;
          const fmt = valueMap[key];
          const value =
            fmt && typeof entry.value === 'number'
              ? fmt(entry.value)
              : (entry.value ?? 0).toLocaleString();
          return (
            <div key={`${key}-${i}`} className="flex items-center justify-between gap-6 text-xs">
              <span className="flex items-center gap-1.5 text-gray-500 dark:text-gray-400">
                <span className="h-2 w-2 rounded-[3px]" style={{ backgroundColor: color }} />
                {nameMap[key] ?? entry.name ?? key}
              </span>
              <span className="font-bold tabular-nums text-gray-900 dark:text-gray-50">{value}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------- Legend -------------------------------- */

export function renderLegend(nameMap: Record<string, string> = {}) {
  return function LegendLabel(value: string) {
    return <span className="text-xs font-medium text-gray-600">{nameMap[value] ?? value}</span>;
  };
}
