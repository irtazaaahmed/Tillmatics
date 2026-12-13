'use client';

import { SubtabFilters } from '@/components/shared/subtab-filters';

import { useMemo, useState } from 'react';
import { Inbox, Search } from 'lucide-react';
import { FloatingSelect } from '@/components/cashier/floating-select';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AXIS_LINE,
  AXIS_TICK,
  CHART_INK,
  CHART_LIGHT,
  CHART_MID,
  CHART_SERIES,
  ChartTooltip,
  GRID_STROKE,
  TOOLTIP_CURSOR,
  TOOLTIP_LINE_CURSOR,
} from '@/components/reports/chart-ui';
import { getDashboardWindow, type RangeId } from '@/lib/dashboard-filters';
import { getCurrency, usePosOrders, usePosRefunds } from '@/lib/pos-store';
import { computeAnalytics, ordersInRange } from '@/lib/pos-analytics';
import { StatCard } from '@/components/reports/report-ui';
import { MenuIntelPanel, StockBatchRiskStrip } from '@/components/shared/decision-panels';
import { SmartBuyingInsightsPanel } from '@/components/inventory/smart-buying';

/* ----------------------------- Formatting ----------------------------- */

const currency = (n: number) => {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  const compact = (v: number, suffix: string) => `${getCurrency().symbol} ${sign}${v.toFixed(1).replace(/\.0$/, '')}${suffix}`;
  if (abs >= 1e9) return compact(abs / 1e9, 'B');
  if (abs >= 1e6) return compact(abs / 1e6, 'M');
  if (abs >= 1e3) return compact(abs / 1e3, 'K');
  return `${getCurrency().symbol} ${sign}${abs.toLocaleString('en-PK', { maximumFractionDigits: 0 })}`;
};

/* ----------------------------- Small pieces ----------------------------- */

function Panel({
  title,
  subtitle,
  children,
  className = '',
  action,
}: {
  title: React.ReactNode;
  subtitle?: string;
  children: React.ReactNode;
  className?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card p-4 shadow-sm ${className}`}>
      <div className="-mx-4 mb-3 flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-gray-200 px-4 pb-3">
        <div className="grid gap-1">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white">{title}</h3>
          {subtitle && <p className="text-[11px] text-gray-500">{subtitle}</p>}
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

/* Header legend swatches, drawn in each series' own grammar — a pill for bars,
   a ringed dot on a stroke for lines, a dot for pie slices — so the key sits
   top-right beside the title (the Gross vs Net header) instead of under the
   chart. */
function HeaderLegend({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center gap-x-4 gap-y-1">{children}</div>;
}

function BarLegend({ label, color }: { label: string; color: string }) {
  return (
    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
      <span className="h-3 w-2 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}

function LineLegend({ label, color, dashed = false }: { label: string; color: string; dashed?: boolean }) {
  return (
    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
      <span className="relative flex h-3 w-5 items-center">
        <span
          className="h-[2px] w-full rounded-full"
          style={dashed ? { backgroundImage: `repeating-linear-gradient(90deg, ${color} 0 4px, transparent 4px 7px)` } : { background: color }}
        />
        <span className="absolute left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full border-2 bg-white" style={{ borderColor: color }} />
      </span>
      {label}
    </span>
  );
}

function DotLegend({ label, color }: { label: string; color: string }) {
  return (
    <span className="flex items-center gap-1.5 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
      {label}
    </span>
  );
}

function ChartEmpty({ label }: { label: string }) {
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-center">
      <Inbox className="h-6 w-6 text-gray-300" />
      <p className="text-xs font-medium text-gray-400">{label}</p>
    </div>
  );
}

const ANALYTICS_TABS = [
  { id: 'operations', label: 'Operations' },
  { id: 'financials', label: 'Financials' },
  { id: 'insights', label: 'Order Insights' },
  { id: 'menu', label: 'Menu Insights' },
  { id: 'inventory', label: 'Inventory Insights' },
  { id: 'smart-buying', label: 'Smart Buying' },
] as const;
type AnalyticsTabId = (typeof ANALYTICS_TABS)[number]['id'];

/* ----------------------------- Main dashboard ----------------------------- */

export default function AnalyticsDashboard({ range = '7d' }: { range?: RangeId }) {
  const orders = usePosOrders();
  const refunds = usePosRefunds();
  const giveBacks = useMemo(() => {
    const window = getDashboardWindow(range);
    const refunded = refunds.filter((refund) => refund.status === 'completed' && refund.createdAt >= window.start && refund.createdAt <= window.end);
    const reversed = ordersInRange(orders.filter((order) => order.status !== 'CANCELLED'), range);
    return [
      { name: 'Refunds', amount: refunded.reduce((sum, refund) => sum + refund.amount, 0) },
      { name: 'Reversals', amount: reversed.reduce((sum, order) => sum + (order.reversalAmount || 0), 0) },
    ];
  }, [orders, refunds, range]);
  const data = useMemo(() => computeAnalytics(orders, range), [orders, range]);
  const [tab, setTab] = useState<AnalyticsTabId>('operations');
  const [viewSearch, setViewSearch] = useState('');
  const submitViewSearch = () => {
    const q = viewSearch.trim().toLowerCase();
    if (!q) return;
    const hit = ANALYTICS_TABS.find((t) => t.label.toLowerCase().includes(q));
    if (hit) {
      setTab(hit.id);
      setViewSearch('');
    }
  };

  const kpis = useMemo(
    () => [
      {
        label: 'Avg Order Value',
        value: `${getCurrency().symbol} ${data.kpis.aov.value.toFixed(0)}`,
        delta: data.kpis.aov.delta.label,
        positive: data.kpis.aov.delta.positive,
        hint: 'net revenue per order',
      },
      {
        label: 'Discount Rate',
        value: `${data.kpis.discountRate.value.toFixed(1)}%`,
        delta: data.kpis.discountRate.delta.label,
        positive: data.kpis.discountRate.delta.positive,
        hint: 'of gross revenue',
      },
      {
        label: 'Credit (Udhaar) Rate',
        value: `${data.kpis.creditRate.value.toFixed(1)}%`,
        delta: data.kpis.creditRate.delta.label,
        positive: data.kpis.creditRate.delta.positive,
        hint: 'unsettled vs revenue',
      },
      {
        label: 'Fully Paid',
        value: `${data.kpis.paidRate.value.toFixed(1)}%`,
        delta: data.kpis.paidRate.delta.label,
        positive: data.kpis.paidRate.delta.positive,
        hint: 'of orders settled in full',
      },
    ],
    [data],
  );

  return (
    <div className="dashboard-subpage analytics-dashboard flex h-full min-h-0 flex-col gap-3 overflow-hidden">
      {/* KPI row (operational metrics, distinct from Overview sales totals) */}
      <div className="grid w-full shrink-0 grid-cols-2 gap-3 sm:grid-cols-4">
        {kpis.map((k) => (
          <StatCard key={k.label} {...k} />
        ))}
      </div>

      {/* Search + view mode dropdown filter, one row */}
      <div className="flex w-full shrink-0 items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" aria-hidden="true" />
          <input
            type="text"
            value={viewSearch}
            onChange={(e) => setViewSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') submitViewSearch(); }}
            placeholder="Search analytics view..."
            aria-label="Search analytics view"
            className="h-9 w-full rounded-lg border border-gray-300 bg-white py-2 pl-9 pr-3 text-sm text-gray-900 placeholder:text-gray-400 focus:border-gray-400 focus:outline-none"
          />
        </div>
        <SubtabFilters>
<div className="w-48 shrink-0">
          <FloatingSelect
            value={tab}
            placeholder="Operations"
            ariaLabel="Analytics view"
            filterTrigger
            hideCheck
            className="h-9"
            options={ANALYTICS_TABS.map((t) => ({ value: t.id, label: t.label }))}
            onChange={(v) => setTab(v as AnalyticsTabId)}
          />
        </div>
</SubtabFilters>
      </div>

      {/* Menu & Inventory Insights work even when no orders exist in the selected period */}
      {tab === 'menu' && (
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-y-auto">
          <MenuIntelPanel className="min-h-full auto-rows-fr [&>section]:min-h-0 [&>section]:overflow-auto" />
        </div>
      )}
      {tab === 'inventory' && (
        <div className="inv-no-scrollbar min-h-0 flex-1 overflow-y-auto">
          <StockBatchRiskStrip />
        </div>
      )}
      {tab === 'smart-buying' && (
        <div className="min-h-0 flex-1 overflow-hidden">
          <SmartBuyingInsightsPanel />
        </div>
      )}

      {/* Empty state for order-based tabs (Operations / Financials / Order Insights) —
          the quiet one-line form the Stock Levels empty row uses: no plate, no icon. */}
      {data.empty && (tab === 'operations' || tab === 'financials' || tab === 'insights') && (
        <div className="flex min-h-[240px] flex-1 items-center justify-center rounded-[var(--radius-sm)] bg-white p-4">
          <p className="text-center text-[11px] font-medium text-slate-500">
            No data for this period yet — operational analytics are computed live from POS orders.
          </p>
        </div>
      )}

      {/* Operations */}
      {!data.empty && tab === 'operations' && (
        <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-1 gap-3 lg:grid-cols-2">
          <Panel
            title="Order Channel Mix"
            subtitle="Dine-in, takeaway and delivery orders per day"
            action={
              <HeaderLegend>
                <BarLegend label="Dine-in" color={CHART_INK} />
                <BarLegend label="Takeaway" color={CHART_MID} />
                <BarLegend label="Delivery" color={CHART_LIGHT} />
              </HeaderLegend>
            }
          >
            <div className="min-h-0 w-full flex-1">
              {data.channelMix.length === 0 ? (
                <ChartEmpty label="No orders in this period" />
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <BarChart data={data.channelMix} margin={{ top: 12, right: 8, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 5" stroke={GRID_STROKE} vertical={false} />
                    <XAxis dataKey="day" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={8} />
                    <YAxis hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} allowDecimals={false} />
                    <Tooltip
                      cursor={TOOLTIP_CURSOR}
                      content={(p) => (
                        <ChartTooltip {...p} nameMap={{ dineIn: 'Dine-in', takeaway: 'Takeaway', delivery: 'Delivery' }} />
                      )}
                    />
                    {/* Corner radius by stack position, not by series: the bottom
                        segment rounds its lower corners, the top segment its
                        upper corners, and the joins in between stay square. */}
                    {[
                      { dataKey: 'dineIn', fill: CHART_INK },
                      { dataKey: 'takeaway', fill: CHART_MID },
                      { dataKey: 'delivery', fill: CHART_LIGHT },
                    ].map((bar, i, bars) => (
                      <Bar
                        key={bar.dataKey}
                        dataKey={bar.dataKey}
                        stackId="ch"
                        fill={bar.fill}
                        maxBarSize={32}
                        activeBar={false}
                        radius={
                          bars.length === 1
                            ? [3.2256, 3.2256, 3.2256, 3.2256]
                            : i === bars.length - 1
                              ? [3.2256, 3.2256, 0, 0]
                              : i === 0
                                ? [0, 0, 3.2256, 3.2256]
                                : 0
                        }
                      />
                    ))}
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>

          <Panel
            title="Order Type Share"
            subtitle="Split of orders across service channels"
            action={
              <HeaderLegend>
                {data.orderTypeShare.map((entry, i) => (
                  <DotLegend key={entry.name} label={entry.name} color={CHART_SERIES[i % CHART_SERIES.length]} />
                ))}
              </HeaderLegend>
            }
          >
            <div className="min-h-0 w-full flex-1">
              {data.orderTypeShare.length === 0 ? (
                <ChartEmpty label="No orders in this period" />
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <PieChart>
                    <Pie
                      data={data.orderTypeShare}
                      dataKey="value"
                      nameKey="name"
                      outerRadius="92%"
                      paddingAngle={2}
                      cornerRadius={3}
                      stroke="#fff"
                      strokeWidth={0}
                    >
                      {data.orderTypeShare.map((entry, i) => (
                        <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                      ))}
                    </Pie>
                    <Tooltip content={(p) => <ChartTooltip {...p} nameMap={{ value: 'Orders' }} />} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>

          <Panel title="Daily Order Volume" subtitle="Total orders handled across all channels" className="lg:col-span-2">
            <div className="min-h-0 w-full flex-1">
              {data.orderVolume.length === 0 ? (
                <ChartEmpty label="No orders in this period" />
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <LineChart data={data.orderVolume} margin={{ top: 12, right: 8, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 5" stroke={GRID_STROKE} vertical={false} />
                    <XAxis dataKey="day" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={8} />
                    <YAxis hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} allowDecimals={false} />
                    <Tooltip
                      cursor={TOOLTIP_LINE_CURSOR}
                      content={(p) => (
                        <ChartTooltip {...p} nameMap={{ orders: 'Orders' }} valueMap={{ orders: (v) => v.toLocaleString() }} />
                      )}
                    />
                    <Line
                      type="monotone"
                      dataKey="orders"
                      stroke={CHART_INK}
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: '#ffffff', fillOpacity: 1, stroke: '#dc2626', strokeWidth: 2 }}
                      activeDot={{ r: 5, fill: '#ffffff', fillOpacity: 1, stroke: '#dc2626', strokeWidth: 2 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>

        </div>
      )}

      {/* Financials */}
      {!data.empty && tab === 'financials' && (
        <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-1 gap-3 lg:grid-cols-2">
          <Panel
            title="Gross vs Net Revenue"
            subtitle="Revenue before and after discounts"
            action={
              <HeaderLegend>
                <BarLegend label="Gross" color={CHART_INK} />
                <LineLegend label="Net" color="#dc2626" />
              </HeaderLegend>
            }
          >
            <div className="min-h-0 w-full flex-1">
              {data.grossVsNet.length === 0 ? (
                <ChartEmpty label="No revenue in this period" />
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <ComposedChart data={data.grossVsNet} margin={{ top: 12, right: 8, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 5" stroke={GRID_STROKE} vertical={false} />
                    <XAxis dataKey="day" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={8} />
                    <YAxis hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} />
                    <Tooltip
                      cursor={TOOLTIP_CURSOR}
                      content={(p) => (
                        <ChartTooltip {...p} nameMap={{ gross: 'Gross', net: 'Net' }} valueMap={{ gross: currency, net: currency }} />
                      )}
                    />
                    <Bar dataKey="gross" fill={CHART_INK} radius={[3.2256, 3.2256, 0, 0]} maxBarSize={32} activeBar={false} />
                    <Line
                      type="monotone"
                      dataKey="net"
                      stroke="#dc2626"
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: '#ffffff', fillOpacity: 1, stroke: '#dc2626', strokeWidth: 2 }}
                      activeDot={{ r: 5, fill: '#ffffff', fillOpacity: 1, stroke: '#dc2626', strokeWidth: 2 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>

          <Panel
            title="Discounts & Credit"
            subtitle="Revenue leakage tracked over time"
            action={
              <HeaderLegend>
                <LineLegend label="Discounts" color={CHART_INK} />
                <LineLegend label="Credit" color={CHART_MID} />
              </HeaderLegend>
            }
          >
            <div className="min-h-0 w-full flex-1">
              {data.leakage.length === 0 ? (
                <ChartEmpty label="No discounts or credit yet" />
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <LineChart data={data.leakage} margin={{ top: 12, right: 8, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 5" stroke={GRID_STROKE} vertical={false} />
                    <XAxis dataKey="day" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={8} />
                    <YAxis hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} />
                    <Tooltip
                      cursor={TOOLTIP_LINE_CURSOR}
                      content={(p) => (
                        <ChartTooltip
                          {...p}
                          nameMap={{ discounts: 'Discounts', credit: 'Credit' }}
                          valueMap={{ discounts: currency, credit: currency }}
                        />
                      )}
                    />
                    <Line
                      type="monotone"
                      dataKey="discounts"
                      stroke={CHART_INK}
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: '#ffffff', fillOpacity: 1, stroke: '#dc2626', strokeWidth: 2 }}
                      activeDot={{ r: 5, fill: '#ffffff', fillOpacity: 1, stroke: '#dc2626', strokeWidth: 2 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="credit"
                      stroke={CHART_MID}
                      strokeWidth={2.5}
                      dot={{ r: 3.5, fill: '#ffffff', fillOpacity: 1, stroke: '#dc2626', strokeWidth: 2 }}
                      activeDot={{ r: 5, fill: '#ffffff', fillOpacity: 1, stroke: '#fff', strokeWidth: 2 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>

          <Panel title="Net Margin Trend" subtitle="Net revenue as a share of gross, by day" className="lg:col-span-2">
            <div className="min-h-0 w-full flex-1">
              {data.marginTrend.length === 0 ? (
                <ChartEmpty label="No revenue in this period" />
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <AreaChart data={data.marginTrend} margin={{ top: 12, right: 8, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 5" stroke={GRID_STROKE} vertical={false} />
                    <XAxis dataKey="day" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={8} />
                    <YAxis hide width={0} domain={[0, 100]} padding={{ top: 6, bottom: 8 }} />
                    <Tooltip
                      cursor={TOOLTIP_LINE_CURSOR}
                      content={(p) => <ChartTooltip {...p} nameMap={{ margin: 'Net margin' }} valueMap={{ margin: (v) => `${v}%` }} />}
                    />
                    <Area
                      type="monotone"
                      dataKey="margin"
                      stroke={CHART_INK}
                      strokeWidth={2.5}
                      fill="none"
                      dot={{ r: 3.5, fill: '#ffffff', fillOpacity: 1, stroke: '#dc2626', strokeWidth: 2 }}
                      activeDot={{ r: 5, fill: '#ffffff', fillOpacity: 1, stroke: '#dc2626', strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>

        </div>
      )}

      {/* Order Insights */}
      {!data.empty && tab === 'insights' && (
        <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-1 gap-3 lg:grid-cols-2">
          <Panel
            title="Payment Method Mix"
            subtitle="Money collected by payment channel"
            action={
              <HeaderLegend>
                {data.paymentMethods
                  .filter((p) => p.amount > 0)
                  .map((p) => (
                    <DotLegend
                      key={p.method}
                      label={p.method}
                      color={CHART_SERIES[data.paymentMethods.indexOf(p) % CHART_SERIES.length]}
                    />
                  ))}
              </HeaderLegend>
            }
          >
            <div className="min-h-0 w-full flex-1">
              {data.paymentMethods.every((p) => p.amount === 0) ? (
                <ChartEmpty label="No payments collected yet" />
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <BarChart data={data.paymentMethods} layout="vertical" margin={{ top: 12, right: 8, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 5" stroke={GRID_STROKE} horizontal={false} />
                    <XAxis type="number" hide />
                    <YAxis type="category" dataKey="method" width={110} tick={AXIS_TICK} axisLine={false} tickLine={false} />
                    <Tooltip
                      cursor={TOOLTIP_CURSOR}
                      content={(p) => <ChartTooltip {...p} nameMap={{ amount: 'Collected' }} valueMap={{ amount: currency }} />}
                    />
                    <Bar dataKey="amount" radius={[0, 3.2256, 3.2256, 0]} maxBarSize={32} activeBar={false}>
                      {data.paymentMethods.map((entry, i) => (
                        <Cell key={entry.method} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>

          <Panel
            title="Order Status Breakdown"
            subtitle="Paid, partial and unpaid orders"
            action={
              <HeaderLegend>
                {data.statusBreakdown.map((entry, i) => (
                  <DotLegend key={entry.name} label={entry.name} color={CHART_SERIES[i % CHART_SERIES.length]} />
                ))}
              </HeaderLegend>
            }
          >
            <div className="min-h-0 w-full flex-1">
              {data.statusBreakdown.length === 0 ? (
                <ChartEmpty label="No orders in this period" />
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <PieChart>
                    <Pie
                      data={data.statusBreakdown}
                      dataKey="value"
                      nameKey="name"
                      innerRadius="62%"
                      outerRadius="92%"
                      paddingAngle={2}
                      cornerRadius={3}
                      stroke="#fff"
                      strokeWidth={0}
                    >
                      {data.statusBreakdown.map((entry, i) => (
                        <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                      ))}
                    </Pie>
                    <Tooltip content={(p) => <ChartTooltip {...p} nameMap={{ value: 'Orders' }} />} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>
          <Panel title="Refunds & Reversals" subtitle="Completed refunds and recorded reversals" className="lg:col-span-2">
            <div className="min-h-0 w-full flex-1">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <BarChart data={giveBacks} margin={{ top: 12, right: 8, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 5" stroke={GRID_STROKE} vertical={false} />
                  <XAxis dataKey="name" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={8} />
                  <YAxis hide width={0} domain={[0, 'auto']} padding={{ top: 6, bottom: 8 }} />
                  <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} nameMap={{ amount: 'Amount' }} valueMap={{ amount: currency }} />} />
                  <Bar dataKey="amount" fill={CHART_INK} radius={[3.2256, 3.2256, 0, 0]} maxBarSize={32} activeBar={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>

        </div>
      )}
    </div>
  );
}
