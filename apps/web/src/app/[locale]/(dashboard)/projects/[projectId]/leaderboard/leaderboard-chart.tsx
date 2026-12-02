"use client";

import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { VIZ_COLOR_BY_INDEX, VIZ_VARS } from "../overview/_components/viz-colors";

const axisTick = { fill: "var(--muted-foreground)", fontSize: 12 };
const tooltipStyle = {
  background: "var(--popover)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  color: "var(--popover-foreground)",
  fontSize: 12,
};
const ROW_HEIGHT = 36;

export interface LeaderboardBar {
  key: string;
  label: string;
  score: number;
  sessions: number;
  isSelf: boolean;
}

/**
 * Cột ngang theo hạng (0–100) của nhóm điểm đang chọn: một chuỗi nên không cần chú giải,
 * điểm ghi ở đầu cột, tooltip thêm số session. Bảng số liệu bên dưới là bản không màu.
 */
export function LeaderboardChart({
  data,
  scoreName,
  sessionsName,
  formatScore,
}: {
  data: LeaderboardBar[];
  scoreName: string;
  sessionsName: string;
  formatScore: (value: number) => string;
}) {
  return (
    <div className={VIZ_VARS} role="img" aria-label={scoreName}>
      <ResponsiveContainer width="100%" height={data.length * ROW_HEIGHT + 32}>
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 40, bottom: 4, left: 0 }} barCategoryGap={8}>
          <CartesianGrid horizontal={false} stroke="var(--border)" strokeDasharray="3 3" />
          <XAxis type="number" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={axisTick} tickLine={false} axisLine={false} />
          <YAxis
            type="category"
            dataKey="label"
            width={160}
            tickLine={false}
            axisLine={{ stroke: "var(--border)" }}
            tick={({ x, y, payload, index }) => (
              <text x={x} y={y} dy={4} textAnchor="end" fontSize={12}
                fill={data[index]?.isSelf ? "var(--foreground)" : "var(--muted-foreground)"}
                fontWeight={data[index]?.isSelf ? 600 : 400}>
                {payload.value}
              </text>
            )}
          />
          <Tooltip
            cursor={{ fill: "var(--muted)", opacity: 0.4 }}
            content={({ active, payload }) => {
              const bar = active ? (payload?.[0]?.payload as LeaderboardBar | undefined) : undefined;
              if (!bar) return null;
              return (
                <div style={tooltipStyle} className="space-y-0.5 px-2.5 py-1.5">
                  <p className="font-medium">{bar.label}</p>
                  <p>{scoreName} <span className="font-semibold tabular-nums">{formatScore(bar.score)}</span></p>
                  <p className="text-muted-foreground">{sessionsName} <span className="tabular-nums">{bar.sessions}</span></p>
                </div>
              );
            }}
          />
          <Bar dataKey="score" name={scoreName} fill={VIZ_COLOR_BY_INDEX[0]} radius={[0, 4, 4, 0]} maxBarSize={20} isAnimationActive={false}>
            <LabelList dataKey="score" position="right" fill="var(--foreground)" fontSize={12} formatter={(value) => formatScore(Number(value))} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
