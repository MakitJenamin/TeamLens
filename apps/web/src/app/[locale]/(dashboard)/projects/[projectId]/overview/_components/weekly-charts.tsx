"use client";

import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { VIZ_COLOR_BY_INDEX } from "./viz-colors";

const axisTick = { fill: "var(--muted-foreground)", fontSize: 12 };
const tooltipStyle = {
  background: "var(--popover)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  color: "var(--popover-foreground)",
  fontSize: 12,
};

export interface TokensPoint {
  label: string;
  tokens: number;
}

/** Cột token theo tuần: một chuỗi, nên không cần chú giải (tiêu đề đã nêu). */
export function TokensChart({
  data,
  seriesName,
  formatValue,
}: {
  data: TokensPoint[];
  seriesName: string;
  formatValue: (value: number) => string;
}) {
  return (
    <ResponsiveContainer width="100%" height={240}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
        <XAxis dataKey="label" tick={axisTick} tickLine={false} axisLine={{ stroke: "var(--border)" }} />
        <YAxis tick={axisTick} tickLine={false} axisLine={false} width={48} tickFormatter={formatValue} />
        <Tooltip
          cursor={{ fill: "var(--muted)", opacity: 0.4 }}
          contentStyle={tooltipStyle}
          formatter={(value) => [formatValue(Number(value)), seriesName]}
        />
        <Bar
          dataKey="tokens"
          name={seriesName}
          fill={VIZ_COLOR_BY_INDEX[0]}
          radius={[4, 4, 0, 0]}
          maxBarSize={48}
          isAnimationActive={false}
        />
      </BarChart>
    </ResponsiveContainer>
  );
}

export interface ScoreSeries {
  key: string;
  name: string;
}

/**
 * Điểm 5 nhóm theo tuần (0–100), mỗi nhóm một biểu đồ nhỏ: các nhóm cùng điểm không che nhau.
 * Tuần chưa có điểm để trống, không nối qua khoảng trống.
 */
export function ScoresChart({
  data,
  series,
}: {
  data: Array<Record<string, string | number | undefined>>;
  series: ScoreSeries[];
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {series.map((s, index) => (
        <figure key={s.key} className="flex min-w-0 flex-col gap-1">
          <figcaption className="text-xs font-medium">{s.name}</figcaption>
          <ResponsiveContainer width="100%" height={110}>
            <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="3 3" />
              <XAxis
                dataKey="label"
                tick={axisTick}
                tickLine={false}
                axisLine={{ stroke: "var(--border)" }}
                interval="preserveStartEnd"
              />
              <YAxis domain={[0, 100]} ticks={[0, 50, 100]} tick={axisTick} tickLine={false} axisLine={false} width={32} />
              <Tooltip contentStyle={tooltipStyle} />
              <Line
                type="monotone"
                dataKey={s.key}
                name={s.name}
                stroke={VIZ_COLOR_BY_INDEX[index]}
                strokeWidth={2}
                dot={{ r: 3, stroke: "var(--background)", strokeWidth: 1, fill: VIZ_COLOR_BY_INDEX[index] }}
                activeDot={{ r: 4 }}
                connectNulls={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </figure>
      ))}
    </div>
  );
}
