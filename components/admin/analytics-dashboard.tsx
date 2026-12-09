'use client';

import { useMemo, useState } from 'react';
import { Inbox, Receipt } from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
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
  renderLegend,
} from '@/components/reports/chart-ui';
import { getRangeWindow, type RangeId } from '@/lib/dashboard-filters';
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
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border bg-card p-4 shadow-sm ${className}`}>
      <div className="-mx-4 mb-3 shrink-0 border-b border-gray-200 px-4 pb-3">
        <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
        {subtitle && <p className="text-[11px] text-gray-500">{subtitle}</p>}
      </div>
      {children}
    </div>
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
    const window = getRangeWindow(range);
    const refunded = refunds.filter((refund) => refund.status === 'completed' && refund.createdAt >= window.start && refund.createdAt <= window.end);
    const reversed = ordersInRange(orders.filter((order) => order.status !== 'CANCELLED'), range);
    return [
      { name: 'Refunds', amount: refunded.reduce((sum, refund) => sum + refund.amount, 0) },
      { name: 'Reversals', amount: reversed.reduce((sum, order) => sum + (order.reversalAmount || 0), 0) },
    ];
  }, [orders, refunds, range]);
  const data = useMemo(() => computeAnalytics(orders, range), [orders, range]);
  const [tab, setTab] = useState<AnalyticsTabId>('operations');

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

      {/* View mode tabs */}
      <div className="flex w-full shrink-0 items-center gap-2 overflow-x-auto">
        {ANALYTICS_TABS.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex-1 whitespace-nowrap rounded-lg border px-4 py-2 text-sm font-semibold shadow-sm transition-colors ${
                active
                  ? 'border-black bg-black text-white'
                  : 'border-gray-300 bg-white text-black hover:bg-gray-50'
              }`}
            >
              {t.label}
            </button>
          );
        })}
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

      {/* Empty state for order-based tabs (Operations / Financials / Order Insights) */}
      {data.empty && (tab === 'operations' || tab === 'financials' || tab === 'insights') && (
        <div className="flex min-h-[240px] flex-1 flex-col items-center justify-center rounded-xl border-2 border-dashed border-gray-200 bg-white p-4 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-gray-100">
            <Receipt className="h-7 w-7 text-gray-500" />
          </div>
          <h3 className="mt-4 text-base font-bold">No data for this period yet</h3>
          <p className="mt-1 max-w-sm text-sm text-gray-500">
            Operational analytics are computed live from POS orders. Complete a few orders and
            channel mix, margins and payment insights populate here automatically.
          </p>
        </div>
      )}

      {/* Operations */}
      {!data.empty && tab === 'operations' && (
        <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-1 gap-3 lg:grid-cols-2">
          <Panel title="Order Channel Mix" subtitle="Dine-in, takeaway and delivery orders per day">
            <div className="min-h-0 w-full flex-1">
              {data.channelMix.length === 0 ? (
                <ChartEmpty label="No orders in this period" />
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <BarChart data={data.channelMix} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
                    <XAxis dataKey="day" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
                    <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={36} allowDecimals={false} />
                    <Tooltip
                      cursor={TOOLTIP_CURSOR}
                      content={(p) => (
                        <ChartTooltip {...p} nameMap={{ dineIn: 'Dine-in', takeaway: 'Takeaway', delivery: 'Delivery' }} />
                      )}
                    />
                    <Legend
                      verticalAlign="bottom"
                      height={28}
                      iconType="circle"
                      iconSize={8}
                      formatter={renderLegend({ dineIn: 'Dine-in', takeaway: 'Takeaway', delivery: 'Delivery' })}
                    />
                    <Bar dataKey="dineIn" stackId="ch" fill={CHART_INK} maxBarSize={30} />
                    <Bar dataKey="takeaway" stackId="ch" fill={CHART_MID} maxBarSize={30} />
                    <Bar dataKey="delivery" stackId="ch" fill={CHART_LIGHT} radius={[4, 4, 0, 0]} maxBarSize={30} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>

          <Panel title="Order Type Share" subtitle="Split of orders across service channels">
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
                      outerRadius={96}
                      paddingAngle={3}
                      cornerRadius={4}
                      stroke="#fff"
                      strokeWidth={2}
                    >
                      {data.orderTypeShare.map((entry, i) => (
                        <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                      ))}
                    </Pie>
                    <Tooltip content={(p) => <ChartTooltip {...p} nameMap={{ value: 'Orders' }} />} />
                    <Legend verticalAlign="bottom" height={28} iconType="circle" iconSize={8} formatter={renderLegend()} />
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
                  <LineChart data={data.orderVolume} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
                    <XAxis dataKey="day" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
                    <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={40} allowDecimals={false} />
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
                      dot={{ r: 3, fill: CHART_INK, stroke: '#fff', strokeWidth: 1.5 }}
                      activeDot={{ r: 5, fill: CHART_INK, stroke: '#fff', strokeWidth: 2 }}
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
          <Panel title="Gross vs Net Revenue" subtitle="Revenue before and after discounts">
            <div className="min-h-0 w-full flex-1">
              {data.grossVsNet.length === 0 ? (
                <ChartEmpty label="No revenue in this period" />
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <ComposedChart data={data.grossVsNet} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
                    <XAxis dataKey="day" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
                    <YAxis
                      tick={AXIS_TICK}
                      axisLine={false}
                      tickLine={false}
                      width={48}
                      tickFormatter={(v) => `${getCurrency().symbol} ${(v / 1000).toFixed(1)}k`}
                    />
                    <Tooltip
                      cursor={TOOLTIP_CURSOR}
                      content={(p) => (
                        <ChartTooltip {...p} nameMap={{ gross: 'Gross', net: 'Net' }} valueMap={{ gross: currency, net: currency }} />
                      )}
                    />
                    <Legend
                      verticalAlign="bottom"
                      height={28}
                      iconType="circle"
                      iconSize={8}
                      formatter={renderLegend({ gross: 'Gross', net: 'Net' })}
                    />
                    <Bar dataKey="gross" fill={CHART_LIGHT} radius={[4, 4, 0, 0]} maxBarSize={24} />
                    <Line
                      type="monotone"
                      dataKey="net"
                      stroke={CHART_INK}
                      strokeWidth={2.5}
                      dot={false}
                      activeDot={{ r: 4, fill: CHART_INK, stroke: '#fff', strokeWidth: 2 }}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>

          <Panel title="Discounts & Credit" subtitle="Revenue leakage tracked over time">
            <div className="min-h-0 w-full flex-1">
              {data.leakage.length === 0 ? (
                <ChartEmpty label="No discounts or credit yet" />
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <LineChart data={data.leakage} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
                    <XAxis dataKey="day" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
                    <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={52} tickFormatter={(v) => `${getCurrency().symbol} ${v}`} />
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
                    <Legend
                      verticalAlign="bottom"
                      height={28}
                      iconType="circle"
                      iconSize={8}
                      formatter={renderLegend({ discounts: 'Discounts', credit: 'Credit' })}
                    />
                    <Line
                      type="monotone"
                      dataKey="discounts"
                      stroke={CHART_INK}
                      strokeWidth={2.5}
                      dot={{ r: 3, fill: CHART_INK, stroke: '#fff', strokeWidth: 1.5 }}
                      activeDot={{ r: 5, fill: CHART_INK, stroke: '#fff', strokeWidth: 2 }}
                    />
                    <Line
                      type="monotone"
                      dataKey="credit"
                      stroke={CHART_MID}
                      strokeWidth={2.5}
                      strokeDasharray="5 4"
                      dot={{ r: 3, fill: CHART_MID, stroke: '#fff', strokeWidth: 1.5 }}
                      activeDot={{ r: 5, fill: CHART_MID, stroke: '#fff', strokeWidth: 2 }}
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
                  <AreaChart data={data.marginTrend} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="marginFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={CHART_INK} stopOpacity={0.18} />
                        <stop offset="100%" stopColor={CHART_INK} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
                    <XAxis dataKey="day" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} dy={4} />
                    <YAxis
                      tick={AXIS_TICK}
                      axisLine={false}
                      tickLine={false}
                      width={40}
                      domain={[0, 100]}
                      tickFormatter={(v) => `${v}%`}
                    />
                    <Tooltip
                      cursor={TOOLTIP_LINE_CURSOR}
                      content={(p) => <ChartTooltip {...p} nameMap={{ margin: 'Net margin' }} valueMap={{ margin: (v) => `${v}%` }} />}
                    />
                    <Area
                      type="monotone"
                      dataKey="margin"
                      stroke={CHART_INK}
                      strokeWidth={2.5}
                      fill="url(#marginFill)"
                      dot={false}
                      activeDot={{ r: 4, fill: CHART_INK, stroke: '#fff', strokeWidth: 2 }}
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
          <Panel title="Payment Method Mix" subtitle="Money collected by payment channel">
            <div className="min-h-0 w-full flex-1">
              {data.paymentMethods.every((p) => p.amount === 0) ? (
                <ChartEmpty label="No payments collected yet" />
              ) : (
                <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                  <BarChart data={data.paymentMethods} layout="vertical" margin={{ top: 8, right: 16, left: 8, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} horizontal={false} />
                    <XAxis
                      type="number"
                      tick={AXIS_TICK}
                      axisLine={AXIS_LINE}
                      tickLine={false}
                      tickFormatter={(v) => `${getCurrency().symbol} ${(v / 1000).toFixed(0)}k`}
                    />
                    <YAxis type="category" dataKey="method" width={110} tick={AXIS_TICK} axisLine={false} tickLine={false} />
                    <Tooltip
                      cursor={TOOLTIP_CURSOR}
                      content={(p) => <ChartTooltip {...p} nameMap={{ amount: 'Collected' }} valueMap={{ amount: currency }} />}
                    />
                    <Bar dataKey="amount" radius={[0, 4, 4, 0]} maxBarSize={24}>
                      {data.paymentMethods.map((entry, i) => (
                        <Cell key={entry.method} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>

          <Panel title="Order Status Breakdown" subtitle="Paid, partial and unpaid orders">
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
                      innerRadius={54}
                      outerRadius={96}
                      paddingAngle={3}
                      cornerRadius={4}
                      stroke="#fff"
                      strokeWidth={2}
                    >
                      {data.statusBreakdown.map((entry, i) => (
                        <Cell key={entry.name} fill={CHART_SERIES[i % CHART_SERIES.length]} />
                      ))}
                    </Pie>
                    <Tooltip content={(p) => <ChartTooltip {...p} nameMap={{ value: 'Orders' }} />} />
                    <Legend verticalAlign="bottom" height={28} iconType="circle" iconSize={8} formatter={renderLegend()} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>
          <Panel title="Refunds & Reversals" subtitle="Completed refunds and recorded reversals" className="lg:col-span-2">
            <div className="min-h-0 w-full flex-1">
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={0}>
                <BarChart data={giveBacks} margin={{ top: 8, right: 16, left: 8, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="4 4" stroke={GRID_STROKE} vertical={false} />
                  <XAxis dataKey="name" tick={AXIS_TICK} axisLine={AXIS_LINE} tickLine={false} />
                  <YAxis tick={AXIS_TICK} axisLine={false} tickLine={false} width={64} />
                  <Tooltip cursor={TOOLTIP_CURSOR} content={(p) => <ChartTooltip {...p} nameMap={{ amount: 'Amount' }} valueMap={{ amount: currency }} />} />
                  <Bar dataKey="amount" fill={CHART_INK} radius={[4, 4, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>
        </div>
      )}
    </div>
  );
}
