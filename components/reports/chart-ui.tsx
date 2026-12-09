'use client';

import type { TooltipPayload } from 'recharts';

/**
 * Shared chart primitives for a professional, RMS-grade look
 * (refined monochrome palette, card tooltip, soft gridlines/axes).
 * Used by both the Overview and Analytics dashboards.
 */

/* ------------------------------- Palette ------------------------------- */

export const CHART_INK = 'light-dark(#000000, #fafafa)';
export const CHART_SLATE = 'light-dark(#525252, #bfbfbf)';
export const CHART_MID = 'light-dark(#737373, #a3a3a3)';
export const CHART_LIGHT = 'light-dark(#a3a3a3, #737373)';
export const CHART_SERIES = [CHART_INK, 'light-dark(#404040, #d4d4d4)', CHART_MID, CHART_LIGHT, 'light-dark(#d4d4d4, #525252)'];

// Axis / grid tokens shared across every chart.
export const GRID_STROKE = 'light-dark(#eeeeee, #333333)';
export const AXIS_LINE = { stroke: 'var(--border)' } as const;
export const AXIS_TICK = { fill: CHART_MID, fontSize: 11, fontWeight: 500 } as const;
export const TOOLTIP_CURSOR = { fill: 'light-dark(rgb(0 0 0 / 5%), rgb(255 255 255 / 8%))' } as const;
export const TOOLTIP_LINE_CURSOR = { stroke: '#a3a3a3', strokeWidth: 1, strokeDasharray: '4 4' } as const;

/* ------------------------------- Tooltip ------------------------------- */

export function ChartTooltip({
  active,
  payload,
  label,
  nameMap = {},
  valueMap = {},
  hideIndicators = false,
}: {
  active?: boolean;
  payload?: TooltipPayload;
  label?: string | number;
  nameMap?: Partial<Record<string, string>>;
  valueMap?: Partial<Record<string, (v: number) => string>>;
  hideIndicators?: boolean;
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
                {!hideIndicators && <span className="h-2 w-2 rounded-[3px]" style={{ backgroundColor: color }} />}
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
