"use client";

import { useState } from "react";
import {
  BarChart,
  Bar,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  LabelList,
} from "recharts";
import { useFormatter, useTranslations } from "next-intl";
import { SCORE_CATEGORIES, type ProjectOverview } from "./overview-types";

const cell = "px-3 py-3 text-right tabular-nums whitespace-nowrap";

export function UsageDetails({
  data,
}: {
  data: Pick<ProjectOverview, "weeks" | "byAgent" | "byModel">;
}) {
  const t = useTranslations("overview");
  const agents = useTranslations("sessions");
  const [metric, setMetric] = useState<"sessions" | "tokens">("sessions");
  const format = useFormatter();
  const compact = (n: number) =>
    format.number(n, { notation: "compact", maximumFractionDigits: 1 });
  const money = (n: number | null) =>
    n === null
      ? t("distribution.noPrice")
      : format.number(n, {
          style: "currency",
          currency: "USD",
          maximumFractionDigits: 2,
        });
  const weeks = data.weeks.filter(
    (week) =>
      week.sessions > 0 ||
      SCORE_CATEGORIES.some((key) => typeof week.scores[key] === "number"),
  );
  const byAgent = [...(data.byAgent ?? [])].sort(
    (a, b) => b.sessions - a.sessions,
  );
  const byModel = [...(data.byModel ?? [])].sort((a, b) => b.turns - a.turns);
  return (
    <div className="min-w-0 space-y-5">
      <section
        className="min-w-0 rounded-xl border p-4"
        aria-label={t("weekly.tableCaption")}
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold">{t("weekly.title")}</h3>
          <select
            aria-label={t("weekly.metric")}
            value={metric}
            onChange={(event) =>
              setMetric(event.target.value as "sessions" | "tokens")
            }
            className="h-8 rounded-lg border bg-background px-2 text-xs"
          >
            <option value="sessions">{t("weekly.columns.sessions")}</option>
            <option value="tokens">{t("totals.tokens")}</option>
          </select>
        </div>
        {weeks.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">
            {t("distribution.empty")}
          </p>
        ) : (
          <>
            <div className="h-56 min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={[...data.weeks].sort((a, b) =>
                    a.week.localeCompare(b.week),
                  )}
                  margin={{ top: 12, right: 12, left: 0, bottom: 0 }}
                  accessibilityLayer
                >
                  <CartesianGrid
                    vertical={false}
                    stroke="var(--border)"
                    strokeDasharray="3 3"
                  />
                  <XAxis
                    dataKey="week"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                    tickFormatter={(value: string) =>
                      format.dateTime(new Date(`${value}T00:00:00Z`), {
                        day: "2-digit",
                        month: "2-digit",
                        timeZone: "UTC",
                      })
                    }
                  />
                  <YAxis
                    allowDecimals={false}
                    axisLine={false}
                    tickLine={false}
                    width={48}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                    tickFormatter={compact}
                  />
                  <Tooltip
                    cursor={{ fill: "var(--muted)", opacity: 0.5 }}
                    formatter={(value) => format.number(Number(value))}
                    labelFormatter={(value) =>
                      format.dateTime(new Date(`${value}T00:00:00Z`), {
                        day: "2-digit",
                        month: "2-digit",
                        timeZone: "UTC",
                      })
                    }
                    contentStyle={{
                      background: "var(--popover)",
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      fontSize: 12,
                    }}
                    labelStyle={{ color: "var(--popover-foreground)" }}
                  />
                  <Bar
                    dataKey={metric}
                    name={
                      metric === "tokens"
                        ? t("totals.tokens")
                        : t("weekly.columns.sessions")
                    }
                    fill="var(--primary)"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={40}
                    isAnimationActive={false}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
            <details className="mt-3">
              <summary className="w-fit cursor-pointer rounded text-xs font-medium text-primary focus-visible:outline-2 focus-visible:outline-ring">
                {t("weekly.showData")}
              </summary>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-xs">
                  <caption className="sr-only">
                    {t("weekly.tableCaption")}
                  </caption>
                  <thead className="border-b text-muted-foreground">
                    <tr>
                      <th className="px-3 py-3 text-left">
                        {t("weekly.columns.week")}
                      </th>
                      {["sessions", "tokens", "cost"].map((key) => (
                        <th key={key} className={cell}>
                          {t(`weekly.columns.${key}`)}
                        </th>
                      ))}
                      {SCORE_CATEGORIES.map((key) => (
                        <th key={key} className={cell}>
                          {t(`categories.${key}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {weeks.map((week) => (
                      <tr key={week.week} className="hover:bg-muted/40">
                        <th
                          scope="row"
                          className="whitespace-nowrap px-3 py-3 text-left font-medium"
                        >
                          {format.dateTime(new Date(`${week.week}T00:00:00Z`), {
                            day: "2-digit",
                            month: "2-digit",
                            timeZone: "UTC",
                          })}
                        </th>
                        <td className={cell}>{format.number(week.sessions)}</td>
                        <td className={cell}>{compact(week.tokens)}</td>
                        <td className={cell}>{money(week.estimatedCostUsd)}</td>
                        {SCORE_CATEGORIES.map((key) => (
                          <td key={key} className={cell}>
                            {typeof week.scores[key] === "number"
                              ? format.number(week.scores[key], {
                                  maximumFractionDigits: 1,
                                })
                              : "—"}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )}
      </section>
      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <UsageBars
          title={t("distribution.agentTitle")}
          unit={t("distribution.agentColumns.sessions")}
          rows={byAgent.map((row) => ({
            key: row.agent,
            label: agents.has(`agents.${row.agent}`)
              ? agents(`agents.${row.agent}`)
              : row.agent,
            value: row.sessions,
            detail: `${t("distribution.agentColumns.tokens")} ${compact(row.tokens)}`,
          }))}
        />
        <UsageBars
          title={t("distribution.modelTitle")}
          unit={t("distribution.modelColumns.turns")}
          rows={byModel.map((row) => ({
            key: row.model ?? "unknown",
            label: row.model ?? t("distribution.unknownModel"),
            value: row.turns,
            detail: `${t("distribution.modelColumns.tokens")} ${compact(row.tokens)} · ${t("distribution.modelColumns.cost")} ${money(row.estimatedCostUsd)}`,
          }))}
        />
      </div>
    </div>
  );
}

function UsageBars({
  title,
  unit,
  rows,
}: {
  title: string;
  unit: string;
  rows: { key: string; label: string; value: number; detail: string }[];
}) {
  const t = useTranslations("overview");
  const format = useFormatter();
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? rows : rows.slice(0, 5);
  return (
    <section
      className="min-w-0 rounded-xl border bg-card p-4"
      aria-label={title}
    >
      <div className="mb-5 flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-xs text-muted-foreground">{unit}</span>
      </div>
      {rows.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">
          {t("distribution.empty")}
        </p>
      ) : (
        <>
          <div
            style={{ height: Math.max(248, visible.length * 44 + 32) }}
            className="w-full min-w-0"
          >
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={visible}
                layout="vertical"
                margin={{ top: 8, right: 40, bottom: 0, left: 0 }}
                accessibilityLayer
              >
                <CartesianGrid
                  horizontal={false}
                  stroke="var(--border)"
                  strokeDasharray="3 3"
                />
                <XAxis
                  type="number"
                  allowDecimals={false}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                  tickFormatter={(value: number) =>
                    format.number(value, { notation: "compact" })
                  }
                />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={124}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fill: "var(--foreground)", fontSize: 11 }}
                  tickFormatter={(value: string) =>
                    value.length > 19 ? `${value.slice(0, 18)}…` : value
                  }
                  interval={0}
                />
                <Tooltip
                  cursor={{ fill: "var(--muted)", opacity: 0.5 }}
                  content={({ active, payload }) => {
                    const row = payload?.[0]?.payload as
                      (typeof rows)[number] | undefined;
                    return active && row ? (
                      <div className="max-w-72 rounded-lg border bg-popover p-3 text-xs text-popover-foreground shadow-md">
                        <p className="break-words font-semibold">{row.label}</p>
                        <p className="mt-1">
                          {unit} {format.number(row.value)}
                        </p>
                        <p className="mt-1 text-muted-foreground">
                          {row.detail}
                        </p>
                      </div>
                    ) : null;
                  }}
                />
                <Bar
                  dataKey="value"
                  name={unit}
                  fill="var(--primary)"
                  radius={[0, 4, 4, 0]}
                  maxBarSize={24}
                  isAnimationActive={false}
                >
                  <LabelList
                    dataKey="value"
                    position="right"
                    fill="var(--foreground)"
                    fontSize={11}
                    formatter={(value) =>
                      typeof value === "number"
                        ? format.number(value, {
                            notation: "compact",
                            maximumFractionDigits: 1,
                          })
                        : String(value)
                    }
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <ul className="sr-only">
            {visible.map((row) => (
              <li key={row.key}>
                {row.label} {unit} {format.number(row.value)} {row.detail}
              </li>
            ))}
          </ul>
        </>
      )}
      {rows.length > 5 && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="mt-4 rounded-sm text-xs font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
        >
          {expanded
            ? t("findings.less")
            : t("findings.all", { count: rows.length })}
        </button>
      )}
    </section>
  );
}
