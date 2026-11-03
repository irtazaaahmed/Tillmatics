'use client';

import { useMemo, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Inbox, Receipt } from 'lucide-react';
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
import { type RangeId } from '@/lib/dashboard-filters';
import { getCurrency, usePosOrders } from '@/lib/pos-store';
import { computeAnalytics } from '@/lib/pos-analytics';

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

function StatCard({
  label,
  value,
  delta,
  positive,
  hint,
}: {
  label: string;
  value: string;
  delta: string;
  positive: boolean;
  hint: string;
}) {
  return (
    <div className="flex flex-col rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between">
        <p className="text-xs font-bold text-gray-900">{label}</p>
        <span
          className={`flex items-center gap-0.5 text-xs font-semibold ${
            positive ? 'text-emerald-600' : 'text-red-600'
          }`}
        >
          {positive ? <ArrowUpRight className="h-3.5 w-3.5" /> : <ArrowDownRight className="h-3.5 w-3.5" />}
          {delta}
        </span>
      </div>
      <p className="mt-3 text-xl font-bold text-gray-900">{value}</p>
      <p className="mt-2 text-xs text-gray-500">{hint}</p>
    </div>
  );
}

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
    <div className={`flex flex-col rounded-xl border border-gray-200 bg-white p-5 shadow-sm ${className}`}>
      <div className="mb-4">
        <h3 className="text-sm font-bold text-gray-900">{title}</h3>
        {subtitle && <p className="text-xs text-gray-500">{subtitle}</p>}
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
] as const;
type AnalyticsTabId = (typeof ANALYTICS_TABS)[number]['id'];

/* ----------------------------- Main dashboard ----------------------------- */

export default function AnalyticsDashboard({ range = '7d' }: { range?: RangeId }) {
  const orders = usePosOrders();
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

  if (data.empty) {
    return (
      <div className="flex flex-col gap-5">
        <div className="grid w-full grid-cols-2 gap-2 sm:grid-cols-4">
          {kpis.map((k) => (
            <StatCard key={k.label} {...k} />
          ))}
        </div>
        <div className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-gray-200 bg-white py-20 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-lg bg-gray-100">
            <Receipt className="h-7 w-7 text-gray-500" />
          </div>
          <h3 className="mt-4 text-base font-bold">No data for this period yet</h3>
          <p className="mt-1 max-w-sm text-sm text-gray-500">
            Operational analytics are computed live from POS orders. Complete a few orders and
            channel mix, margins and payment insights populate here automatically.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* KPI row (operational metrics, distinct from Overview sales totals) */}
      <div className="grid w-full grid-cols-2 gap-2 sm:grid-cols-4">
        {kpis.map((k) => (
          <StatCard key={k.label} {...k} />
        ))}
      </div>

      {/* View mode tabs */}
      <div className="flex w-full items-center gap-1 overflow-x-auto rounded-xl border border-gray-300 bg-white p-1 shadow-sm">
        {ANALYTICS_TABS.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`flex-1 whitespace-nowrap rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                active ? 'bg-black text-white shadow-sm' : 'text-black hover:bg-black/5'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Operations */}
      {tab === 'operations' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Panel title="Order Channel Mix" subtitle="Dine-in, takeaway and delivery orders per day">
            <div className="h-[276px] w-full">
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
            <div className="h-[276px] w-full">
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
            <div className="h-[232px] w-full">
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
      {tab === 'financials' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Panel title="Gross vs Net Revenue" subtitle="Revenue before and after discounts">
            <div className="h-[276px] w-full">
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
            <div className="h-[276px] w-full">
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
            <div className="h-[232px] w-full">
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
      {tab === 'insights' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Panel title="Payment Method Mix" subtitle="Money collected by payment channel">
            <div className="h-[276px] w-full">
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
            <div className="h-[276px] w-full">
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
        </div>
      )}
    </div>
  );
}
