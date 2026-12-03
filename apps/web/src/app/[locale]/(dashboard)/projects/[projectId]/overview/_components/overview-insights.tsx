"use client";

import { useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { api } from "@/lib/api/client";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ContextSuggestionsCard } from "./context-suggestions";
import { TeamReportCard } from "./team-report";
import { ScoreCards } from "./score-cards";
import { CoachingCharts } from "./coaching-charts";
import { UsageDetails } from "./usage-details";
import {
  SCORE_CATEGORIES,
  type ProjectOverview,
  type OverviewWeek,
} from "./overview-types";

export function latestScoreWeeks(weeks: OverviewWeek[]) {
  const sorted = [...weeks].sort((a, b) => b.week.localeCompare(a.week));
  const latest = sorted.find((week) =>
    SCORE_CATEGORIES.some((key) => typeof week.scores[key] === "number"),
  );
  const previousDate = latest
    ? new Date(Date.parse(`${latest.week}T00:00:00Z`) - 7 * 86400000)
        .toISOString()
        .slice(0, 10)
    : undefined;
  return {
    latest,
    previous: sorted.find((week) => week.week === previousDate),
  };
}

/** Khôi phục các khối cũ ở cuối trang, không thay đổi luồng đọc prompt. */
export function OverviewInsights({
  projectId,
  viewerId,
}: {
  projectId: string;
  viewerId: string;
}) {
  const t = useTranslations("overview");
  const status = useTranslations("overviewCharts");
  const format = useFormatter();
  const query = useQuery({
    queryKey: ["overview-insights", viewerId, projectId],
    queryFn: () => api.get<ProjectOverview>(`/projects/${projectId}/overview`),
    staleTime: 60_000,
  });
  const weeks = query.data?.weeks ?? [];
  const { latest, previous } = latestScoreWeeks(weeks);
  const date = (week: string) =>
    format.dateTime(new Date(`${week}T00:00:00Z`), {
      day: "2-digit",
      month: "2-digit",
      timeZone: "UTC",
    });
  return (
    <div className="flex flex-col gap-5">
      <section aria-label={t("scores.title")}>
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold">{t("scores.title")}</h2>
          {latest && (
            <p className="text-muted-foreground text-xs">
              {t("scores.week", { week: date(latest.week) })}
              {previous &&
              SCORE_CATEGORIES.some(
                (key) => typeof previous.scores[key] === "number",
              )
                ? ` · ${t("scores.compare", { week: date(previous.week) })}`
                : ""}
            </p>
          )}
        </div>
        {query.isPending ? (
          <Skeleton className="h-28 w-full" />
        ) : query.isError ? (
          <div role="alert" className="flex items-center gap-3 text-sm">
            {t("error.title")}
            <Button variant="outline" size="sm" onClick={() => query.refetch()}>
              {status("retry")}
            </Button>
          </div>
        ) : (
          <ScoreCards
            items={SCORE_CATEGORIES.map((key) => {
              const value = latest?.scores[key];
              const before = previous?.scores[key];
              return {
                key,
                label: t(`categories.${key}`),
                value: typeof value === "number" ? value : undefined,
                delta:
                  typeof value === "number" && typeof before === "number"
                    ? value - before
                    : undefined,
              };
            })}
          />
        )}
      </section>
      {query.data && !query.isError && (
        <CoachingCharts
          weeks={weeks}
          findings={query.data.topFindings ?? []}
        />
      )}
    </div>
  );
}

/** Số liệu dùng agent (theo tuần, agent, model), đặt cuối trang; dùng chung cache với dải điểm. */
export function OverviewUsage({
  projectId,
  viewerId,
}: {
  projectId: string;
  viewerId: string;
}) {
  const query = useQuery({
    queryKey: ["overview-insights", viewerId, projectId],
    queryFn: () => api.get<ProjectOverview>(`/projects/${projectId}/overview`),
    staleTime: 60_000,
  });
  if (!query.data || query.isError) return null;
  return (
    <div className="border-t pt-6">
      <UsageDetails data={query.data} />
    </div>
  );
}

/** Hai công cụ AI đặt đầu trang, dùng chung cache thống kê với dải điểm. */
export function OverviewAi({
  projectId,
  viewerId,
}: {
  projectId: string;
  viewerId: string;
}) {
  const t = useTranslations("overview");
  const status = useTranslations("overviewCharts");
  const query = useQuery({
    queryKey: ["overview-insights", viewerId, projectId],
    queryFn: () => api.get<ProjectOverview>(`/projects/${projectId}/overview`),
    staleTime: 60_000,
  });
  return (
    <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
      {query.isPending ? (
        <Skeleton className="h-28 w-full" />
      ) : query.isError ? (
        <div role="alert" className="rounded-xl border p-4 text-sm">
          {t("error.title")}{" "}
          <Button variant="outline" size="sm" onClick={() => query.refetch()}>
            {status("retry")}
          </Button>
        </div>
      ) : (
        <TeamReportCard projectId={projectId} weeks={query.data?.weeks ?? []} />
      )}
      <ContextSuggestionsCard projectId={projectId} />
    </div>
  );
}
