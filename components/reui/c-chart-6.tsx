"use client"

import { SVGProps } from "react"
import { formatMoney } from "@/lib/pos-store"
import { Bar, BarChart, XAxis } from "recharts"

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from "@/components/ui/chart"


const chartConfig = {
  revenue: { label: "Revenue", color: "#10b981" },
} satisfies ChartConfig
type ReuiChartProps = {
  data: Record<string, string | number>[]
  title: string
  description: string
  className?: string
}


const True3DBar = (
  props: SVGProps<SVGRectElement> & {
    dataKey?: string
    payload?: unknown
    index?: number
  }
) => {
  const { fill, x, y, width, height } = props
  const barX = x as number
  const barY = y as number
  const barWidth = width as number
  const barHeight = height as number

  // 3D perspective parameters
  const depth = Math.min(barWidth * 0.3, 15) // Maximum depth of 15px
  const angle = 30 // Isometric angle

  return (
    <g>
      {/* Back face */}
      <rect
        x={barX + depth}
        y={barY - depth}
        width={barWidth}
        height={barHeight}
        fill="url(#bar-gradient-back)"
        rx="3"
      />

      {/* Right side face */}
      <polygon
        points={`${barX + barWidth + 3},${barY - 3} ${barX + barWidth + depth - 3},${barY - depth + 3} ${barX + barWidth + depth - 3},${barY + barHeight - depth - 3} ${barX + barWidth + 3},${barY + barHeight - 3}`}
        fill="url(#bar-gradient-side)"
      />

      {/* Top face */}
      <polygon
        points={`${barX + 3},${barY - 3} ${barX + barWidth - 3},${barY - 3} ${barX + barWidth + depth - 3},${barY - depth + 3} ${barX + depth + 3},${barY - depth + 3}`}
        fill="url(#bar-gradient-top)"
      />

      {/* Front face */}
      <rect
        x={barX}
        y={barY}
        width={barWidth}
        height={barHeight}
        fill="url(#bar-gradient-front)"
        rx="3"
      />
    </g>
  )
}

export function Chart3D({ data, title, description, className = "" }: ReuiChartProps) {
  return (
    <Card className={`w-full min-h-0 ${className}`}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <ChartContainer config={chartConfig}>
          <BarChart
            accessibilityLayer
            data={data}
            margin={{
              top: 40,
              right: 40,
              bottom: 20,
              left: 20,
            }}
            barCategoryGap="20%"
          >
            <defs>
              <linearGradient
                id="bar-gradient-front"
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="0%"
                  stopColor="var(--color-revenue)"
                  stopOpacity="0.9"
                />
                <stop
                  offset="100%"
                  stopColor="var(--color-revenue)"
                  stopOpacity="0.7"
                />
              </linearGradient>
              <linearGradient
                id="bar-gradient-back"
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop
                  offset="0%"
                  stopColor="var(--color-revenue)"
                  stopOpacity="0.5"
                />
                <stop
                  offset="100%"
                  stopColor="var(--color-revenue)"
                  stopOpacity="0.3"
                />
              </linearGradient>
              <linearGradient
                id="bar-gradient-side"
                x1="0"
                y1="0"
                x2="1"
                y2="0"
              >
                <stop
                  offset="0%"
                  stopColor="var(--color-revenue)"
                  stopOpacity="0.6"
                />
                <stop
                  offset="100%"
                  stopColor="var(--color-revenue)"
                  stopOpacity="0.4"
                />
              </linearGradient>
              <linearGradient id="bar-gradient-top" x1="0" y1="0" x2="1" y2="1">
                <stop
                  offset="0%"
                  stopColor="var(--color-revenue)"
                  stopOpacity="0.7"
                />
                <stop
                  offset="100%"
                  stopColor="var(--color-revenue)"
                  stopOpacity="0.5"
                />
              </linearGradient>
            </defs>
            <XAxis
              dataKey="item"
              tickLine={false}
              axisLine={false}
              tickMargin={12}
            />
            <ChartTooltip
              cursor={false}
              content={
                <ChartTooltipContent
                  indicator="dot"
                  className="min-w-40 gap-2.5"
                  labelFormatter={(value) => {
                    return (
                      <div className="border-border/50 mb-0.5 flex flex-col gap-0.5 border-b pb-2">
                        <span className="text-xs font-medium">
                          {value}
                        </span>
                      </div>
                    )
                  }}
                  formatter={(value, name) => (
                    <div className="flex w-full items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <div className="bg-chart-1 h-2.5 w-2.5 shrink-0 rounded-xs" />
                        <span className="text-muted-foreground">
                          {chartConfig[name as keyof typeof chartConfig]
                            ?.label || name}
                        </span>
                      </div>
                      <span className="text-foreground font-semibold">
                        {formatMoney(Number(value))}
                      </span>
                    </div>
                  )}
                />
              }
            />
            <Bar
              dataKey="revenue"
              fill="url(#bar-gradient-front)"
              shape={<True3DBar />}
            />
          </BarChart>
        </ChartContainer>
      </CardContent>
    </Card>
  )
}