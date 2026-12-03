"use client";

import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from "recharts";
import { useQuery } from "@tanstack/react-query";
import type { ProjectPromptCharts } from "@teamlens/schema";
import { ChevronDownIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { api } from "@/lib/api/client";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { MemberDailyActivity } from "./member-daily-activity";
import { MemberAvatar } from "./member-avatar";

/** Khối riêng cuối trang; không đọc hay thay đổi bộ lọc của danh sách prompt. */
export function OverviewCharts({
  projectId,
  viewerId,
}: {
  projectId: string;
  viewerId: string;
}) {
  const t = useTranslations("overviewCharts");
  const sessionText = useTranslations("sessions");
  const format = useFormatter();
  const [range, setRange] = useState(30);
  const [expanded, setExpanded] = useState(true);
  const [allMembers, setAllMembers] = useState(false);
  const [now] = useState(() => new Date());
  const end = new Date(now);
  end.setUTCHours(24, 0, 0, 0);
  const from = new Date(end.getTime() - range * 86_400_000).toISOString();
  const to = end.toISOString();
  const query = useQuery({
    queryKey: ["overview-charts", viewerId, projectId, from, to],
    queryFn: () =>
      api.get<ProjectPromptCharts>(
        `/projects/${projectId}/prompt-charts?${new URLSearchParams({ from, to })}`,
      ),
    enabled: expanded,
    staleTime: 60_000,
  });
  const data = query.data;
  const members = data?.members ?? [];
  const workTypes = data?.workTypes ?? [];
  const promptMax = Math.max(1, ...members.map((row) => row.prompts));
  const workData = workTypes.map((row) => ({
    ...row,
    label:
      row.workType && sessionText.has(`workTypes.${row.workType}`)
        ? sessionText(`workTypes.${row.workType}`)
        : t("unclassified"),
    color: row.workType ? WORK_COLORS[stableColor(row.workType)] : "#94a3b8",
  }));
  const totalSessions = workTypes.reduce((sum, row) => sum + row.sessions, 0);
  return (
    <section aria-label={t("title")} className="mt-6 border-t pt-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls="overview-chart-content"
          onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-2 rounded text-sm font-semibold focus-visible:outline-2 focus-visible:outline-ring"
        >
          {t("title")}
          <ChevronDownIcon
            aria-hidden="true"
            className={`size-4 transition-transform ${expanded ? "" : "-rotate-90"}`}
          />
        </button>
        <select
          aria-label={t("range")}
          value={range}
          onChange={(e) => setRange(Number(e.target.value))}
          className="border-input bg-background h-8 rounded-lg border px-2 text-xs"
        >
          {[7, 30, 90].map((days) => (
            <option key={days} value={days}>
              {t("days", { count: days })}
            </option>
          ))}
        </select>
      </div>
      <div id="overview-chart-content" hidden={!expanded}>
        {query.isPending && (
          <p role="status" className="text-muted-foreground py-8 text-sm">
            {t("loading")}
          </p>
        )}
        {query.isError && (
          <div role="alert" className="flex items-center gap-3 py-6 text-sm">
            {t("error")}
            <Button size="sm" variant="outline" onClick={() => query.refetch()}>
              {t("retry")}
            </Button>
          </div>
        )}
        {data && !query.isError && (
          <>
            <div className="mt-5 grid gap-6 md:grid-cols-2">
              <section
                aria-label={t("members")}
                className="min-w-0 rounded-xl border p-4"
              >
                <div className="mb-4 flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-medium">{t("members")}</h3>
                  <span className="text-muted-foreground text-xs">
                    {t("promptCount", {
                      count: members.reduce((sum, row) => sum + row.prompts, 0),
                    })}
                  </span>
                </div>
                {members.length === 0 ? (
                  <p className="text-muted-foreground py-6 text-sm">
                    {t("empty")}
                  </p>
                ) : (
                  <ul className="space-y-4">
                    {(allMembers ? members : members.slice(0, 5)).map((row) => (
                      <li key={row.userId}>
                        <Link
                          prefetch={false}
                          href={`/projects/${projectId}/members/${row.userId}`}
                          className="group block rounded focus-visible:outline-2 focus-visible:outline-ring"
                          aria-label={t("memberLink", {
                            name: row.userName,
                            count: row.prompts,
                          })}
                        >
                          <div className="mb-1.5 flex items-center gap-2">
                            <MemberAvatar
                              id={row.userId}
                              name={row.userName}
                              small
                            />
                            <span
                              className="min-w-0 flex-1 truncate text-xs font-medium group-hover:underline"
                              title={row.userName}
                            >
                              {row.userName}
                            </span>
                            <span className="text-xs tabular-nums">
                              {format.number(row.prompts)}
                            </span>
                          </div>
                          <div
                            aria-hidden="true"
                            className="bg-muted ml-8 h-1.5 overflow-hidden rounded-full"
                          >
                            <div
                              className="bg-primary/70 h-full rounded-full"
                              style={{
                                width: `${(row.prompts / promptMax) * 100}%`,
                              }}
                            />
                          </div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {members.length > 5 && (
                  <button
                    type="button"
                    aria-expanded={allMembers}
                    onClick={() => setAllMembers(!allMembers)}
                    className="text-muted-foreground mt-4 text-xs underline underline-offset-4"
                  >
                    {t(allMembers ? "less" : "allMembers", {
                      count: members.length,
                    })}
                  </button>
                )}
                <p className="text-muted-foreground mt-4 text-[11px]">
                  {t("volumeNote")}
                </p>
              </section>
              <section
                aria-label={t("work")}
                className="min-w-0 rounded-xl border p-4"
              >
                <div className="mb-4 flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-medium">{t("work")}</h3>
                  <span className="text-muted-foreground text-xs">
                    {t("sessionCount", { count: totalSessions })}
                  </span>
                </div>
                {totalSessions === 0 ? (
                  <p className="text-muted-foreground py-6 text-sm">
                    {t("empty")}
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center justify-center gap-5">
                    <div className="relative h-48 w-48 shrink-0">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={workData}
                            dataKey="sessions"
                            nameKey="label"
                            innerRadius={58}
                            outerRadius={84}
                            paddingAngle={2}
                            stroke="var(--card)"
                            isAnimationActive={false}
                          >
                            {workData.map((row) => (
                              <Cell
                                key={row.workType ?? "unknown"}
                                fill={row.color}
                              />
                            ))}
                          </Pie>
                          <Tooltip
                            formatter={(value) =>
                              t("sessionCount", { count: Number(value) })
                            }
                            contentStyle={{
                              background: "var(--popover)",
                              color: "var(--popover-foreground)",
                              border: "1px solid var(--border)",
                              borderRadius: 8,
                              fontSize: 12,
                            }}
                            itemStyle={{ color: "var(--popover-foreground)" }}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-center">
                        <span className="max-w-24 text-sm font-semibold tabular-nums">
                          {t("sessionCount", { count: totalSessions })}
                        </span>
                      </div>
                    </div>
                    <ul className="min-w-36 flex-1 space-y-2.5">
                      {workData.map((row) => (
                        <li
                          key={row.workType ?? "unknown"}
                          className="flex items-center gap-2 text-xs"
                        >
                          <span
                            aria-hidden="true"
                            className="size-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: row.color }}
                          />
                          <span className="flex-1">{row.label}</span>
                          <span
                            className="tabular-nums text-muted-foreground"
                            title={t("sessionCount", { count: row.sessions })}
                          >
                            {format.number(row.sessions / totalSessions, {
                              style: "percent",
                              maximumFractionDigits: 0,
                            })}
                          </span>
                          <span className="sr-only">
                            {t("sessionCount", { count: row.sessions })}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="text-muted-foreground mt-4 text-[11px]">
                  {t("classificationNote")}
                </p>
              </section>
            </div>
            <MemberDailyActivity
              projectId={projectId}
              viewerId={viewerId}
              now={now}
            />
          </>
        )}
      </div>
    </section>
  );
}

const WORK_COLORS = [
  "#3b82f6",
  "#14b8a6",
  "#f59e0b",
  "#a78bfa",
  "#f472b6",
  "#06b6d4",
  "#84cc16",
  "#fb7185",
];
function stableColor(value: string) {
  return Math.max(
    0,
    [
      "bugfix",
      "feature",
      "refactor",
      "question",
      "ops",
      "docs",
      "test",
      "other",
    ].indexOf(value),
  );
}
