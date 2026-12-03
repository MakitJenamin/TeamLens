"use client";

import { useFormatter, useTranslations } from "next-intl";
import { SCORE_CATEGORIES, type ProjectOverview } from "./overview-types";

const cell = "px-3 py-3 text-right tabular-nums whitespace-nowrap";

export function UsageDetails({ data }: { data: Pick<ProjectOverview, "weeks" | "byAgent" | "byModel"> }) {
  const t = useTranslations("overview");
  const agents = useTranslations("sessions");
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
  const byAgent = [...(data.byAgent ?? [])].sort((a, b) => b.tokens - a.tokens);
  const maxTokens = Math.max(1, ...byAgent.map((row) => row.tokens));
  return (
    <div className="min-w-0 space-y-5">
      <section
        className="min-w-0 rounded-xl border p-4"
        aria-label={t("weekly.tableCaption")}
      >
        <h3 className="mb-3 text-sm font-semibold">
          {t("weekly.tableCaption")}
        </h3>
        {weeks.length === 0 ? (
          <p className="py-6 text-sm text-muted-foreground">
            {t("distribution.empty")}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <caption className="sr-only">{t("weekly.tableCaption")}</caption>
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
        )}
      </section>
      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <section
          className="min-w-0 rounded-xl border p-4"
          aria-label={t("distribution.agentTitle")}
        >
          <h3 className="mb-5 text-sm font-semibold">
            {t("distribution.agentTitle")}
          </h3>
          {byAgent.length === 0 ? (
            <p className="py-6 text-sm text-muted-foreground">
              {t("distribution.empty")}
            </p>
          ) : (
            <ul className="space-y-4">
              {byAgent.map((row) => (
                <li key={row.agent}>
                  <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2 text-xs">
                    <span className="font-medium">
                      {agents.has(`agents.${row.agent}`)
                        ? agents(`agents.${row.agent}`)
                        : row.agent}
                    </span>
                    <span className="text-muted-foreground">
                      {t("distribution.agentColumns.sessions")}{" "}
                      {format.number(row.sessions)} ·{" "}
                      {t("distribution.agentColumns.tokens")}{" "}
                      {compact(row.tokens)}
                    </span>
                  </div>
                  <div
                    aria-hidden="true"
                    className="h-1.5 rounded-full bg-muted"
                  >
                    <div
                      className="h-full rounded-full bg-primary/70"
                      style={{ width: `${(row.tokens / maxTokens) * 100}%` }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section
          className="min-w-0 rounded-xl border p-4"
          aria-label={t("distribution.modelTitle")}
        >
          <h3 className="mb-3 text-sm font-semibold">
            {t("distribution.modelTitle")}
          </h3>
          {!data.byModel?.length ? (
            <p className="py-6 text-sm text-muted-foreground">
              {t("distribution.empty")}
            </p>
          ) : (
            <div className="max-h-80 overflow-auto">
              <table className="w-full text-xs">
                <thead className="border-b text-muted-foreground">
                  <tr>
                    {["model", "turns", "tokens", "cost"].map((key) => (
                      <th
                        key={key}
                        className={`${cell} ${key === "model" ? "text-left" : ""}`}
                      >
                        {t(`distribution.modelColumns.${key}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.byModel.map((row) => (
                    <tr
                      key={row.model ?? "unknown"}
                      className="hover:bg-muted/40"
                    >
                      <th
                        scope="row"
                        className="max-w-64 break-words px-3 py-3 text-left font-medium [overflow-wrap:anywhere]"
                      >
                        {row.model ?? t("distribution.unknownModel")}
                      </th>
                      <td className={cell}>{format.number(row.turns)}</td>
                      <td className={cell}>{compact(row.tokens)}</td>
                      <td className={cell}>{money(row.estimatedCostUsd)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
