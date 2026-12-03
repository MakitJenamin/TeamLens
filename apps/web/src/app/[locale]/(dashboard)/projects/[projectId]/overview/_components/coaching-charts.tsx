"use client";

import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { useRuleName } from "@/lib/use-rule-name";
import {
  SCORE_CATEGORIES,
  type OverviewWeek,
  type ProjectOverview,
  type ScoreCategory,
} from "./overview-types";

export function scoreWindow(weeks: OverviewWeek[], category: ScoreCategory) {
  const sorted = [...weeks].sort((a, b) => a.week.localeCompare(b.week));
  const first = sorted.findIndex(
    (week) => typeof week.scores[category] === "number",
  );
  if (first < 0) return [];
  let last = sorted.length - 1;
  while (typeof sorted[last].scores[category] !== "number") last--;
  return sorted
    .slice(first, last + 1)
    .map((week) => ({ week: week.week, score: week.scores[category] ?? null }));
}

export function CoachingCharts({
  weeks,
  findings,
}: {
  weeks: OverviewWeek[];
  findings: ProjectOverview["topFindings"];
}) {
  const t = useTranslations("overview");
  const format = useFormatter();
  const ruleName = useRuleName();
  const [category, setCategory] = useState<ScoreCategory>("prompt_quality");
  const points = scoreWindow(weeks, category);
  const observed = points.filter((point) => point.score !== null);
  const top = [...findings]
    .sort(
      (a, b) =>
        b.count - a.count ||
        b.memberCount - a.memberCount ||
        a.ruleKey.localeCompare(b.ruleKey),
    )
    .slice(0, 5);
  const max = Math.max(1, ...top.map((item) => item.count));
  const date = (value: string) =>
    format.dateTime(new Date(`${value}T00:00:00Z`), {
      day: "2-digit",
      month: "2-digit",
      timeZone: "UTC",
    });
  return (
    <div className="grid min-w-0 gap-5 lg:grid-cols-2">
      <section
        aria-label={t("coaching.trend")}
        className="min-w-0 rounded-xl border p-4"
      >
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-semibold">{t("coaching.trend")}</h3>
          <select
            aria-label={t("coaching.category")}
            value={category}
            onChange={(event) =>
              setCategory(event.target.value as ScoreCategory)
            }
            className="h-8 max-w-full rounded-lg border bg-background px-2 text-xs"
          >
            {SCORE_CATEGORIES.map((key) => (
              <option key={key} value={key}>
                {t(`categories.${key}`)}
              </option>
            ))}
          </select>
        </div>
        {observed.length === 0 ? (
          <p className="flex h-52 items-center justify-center text-sm text-muted-foreground">
            {t("coaching.emptyScores")}
          </p>
        ) : (
          <>
            <div className="h-52 w-full" aria-hidden="true">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart
                  data={points}
                  margin={{ top: 12, right: 16, bottom: 0, left: 0 }}
                >
                  <CartesianGrid
                    vertical={false}
                    stroke="var(--border)"
                    strokeDasharray="3 3"
                  />
                  <XAxis
                    dataKey="week"
                    tickFormatter={date}
                    tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                    axisLine={false}
                    tickLine={false}
                    interval="preserveStartEnd"
                  />
                  <YAxis
                    domain={[0, 100]}
                    ticks={[0, 25, 50, 75, 100]}
                    width={30}
                    tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    labelFormatter={(value) => date(String(value))}
                    formatter={(value) => [
                      format.number(Number(value), {
                        maximumFractionDigits: 1,
                      }),
                      t(`categories.${category}`),
                    ]}
                    contentStyle={{
                      background: "var(--popover)",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      fontSize: 12,
                      color: "var(--popover-foreground)",
                    }}
                  />
                  <Line
                    type="linear"
                    dataKey="score"
                    stroke="var(--primary)"
                    strokeWidth={2}
                    dot={{
                      r: 4,
                      fill: "var(--primary)",
                      stroke: "var(--background)",
                      strokeWidth: 2,
                    }}
                    activeDot={{ r: 5 }}
                    connectNulls={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
            <table className="sr-only">
              <caption>{t(`categories.${category}`)}</caption>
              <thead>
                <tr>
                  <th>{t("coaching.week")}</th>
                  <th>{t("coaching.score")}</th>
                </tr>
              </thead>
              <tbody>
                {points.map((point) => (
                  <tr key={point.week}>
                    <td>{point.week}</td>
                    <td>
                      {point.score === null ? "—" : format.number(point.score)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 text-xs text-muted-foreground">
              {observed.length < 3
                ? t("coaching.fewWeeks", { count: observed.length })
                : t("coaching.scoredWeeks", { count: observed.length })}
            </p>
          </>
        )}
      </section>
      <section
        aria-label={t("coaching.findings")}
        className="min-w-0 rounded-xl border p-4"
      >
        <div className="mb-5 flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">{t("coaching.findings")}</h3>
          <span className="text-xs text-muted-foreground">
            {t("coaching.period")}
          </span>
        </div>
        {top.length === 0 ? (
          <p className="flex h-52 items-center justify-center text-sm text-muted-foreground">
            {t("findings.empty")}
          </p>
        ) : (
          <ol className="space-y-4">
            {top.map((item) => (
              <li key={`${item.ruleKey}:${item.severity}`}>
                <div className="mb-1.5 flex items-start justify-between gap-3 text-xs">
                  <span className="min-w-0 font-medium">
                    {ruleName(item.ruleKey)}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {t("findings.count", { count: item.count })}
                  </span>
                </div>
                <div
                  aria-hidden="true"
                  className="h-1.5 overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className="h-full rounded-full bg-primary/65"
                    style={{ width: `${(item.count / max) * 100}%` }}
                  />
                </div>
                <div className="mt-1.5 flex items-center gap-2 text-[11px] text-muted-foreground">
                  <span
                    className={
                      item.severity === "high" ? "text-destructive" : ""
                    }
                  >
                    {t(`findings.severity.${item.severity}`)}
                  </span>
                  <span>·</span>
                  <span>
                    {t("findings.members", { count: item.memberCount })}
                  </span>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}
