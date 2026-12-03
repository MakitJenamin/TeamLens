"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertCircleIcon, ChevronRightIcon, InboxIcon, LightbulbIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Fragment, useId, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Link } from "@/i18n/navigation";
import { api } from "@/lib/api/client";
import type { SessionPage } from "@/lib/api/types";
import { sessionDuration } from "../../../sessions/_components/format";
import { rangeFrom, RANGE_WEEKS } from "../../../overview/_components/overview-range";
import { SCORE_CATEGORIES } from "../../../overview/_components/overview-types";
import { ScoreCards } from "../../../overview/_components/score-cards";
import { VIZ_VARS } from "../../../overview/_components/viz-colors";
import { ScoresChart } from "../../../overview/_components/weekly-charts";
import { type MemberProfile, type ProfilePattern, PROFILE_DEFAULT_WEEKS, RECENT_SESSIONS } from "./profile-types";
import { WeeklyReportCard } from "./weekly-report";
import { displayExcerpt } from "@/lib/excerpt";
import { useRuleName } from "@/lib/use-rule-name";

const selectClass =
  "border-input bg-background dark:bg-input/30 h-8 rounded-lg border px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** Hồ sơ thành viên (M2.10). Một request `GET /users/{id}/profile`, thêm 5 session gần nhất từ API session. */
export function ProfileDashboard({ projectId, userId }: { projectId: string; userId: string }) {
  const t = useTranslations("profile");
  const format = useFormatter();
  const [weeks, setWeeks] = useState<number>(PROFILE_DEFAULT_WEEKS);
  // Cố định thời điểm mở trang để query key và `from` không đổi theo từng lần render.
  const [now] = useState(() => new Date());
  const rangeId = useId();

  const query = useQuery({
    queryKey: ["profile", projectId, userId, weeks],
    queryFn: () =>
      api.get<MemberProfile>(
        `/users/${userId}/profile?project=${projectId}&from=${encodeURIComponent(rangeFrom(weeks, now))}`,
      ),
  });

  const compact = (value: number) => format.number(value, { notation: "compact", maximumFractionDigits: 1 });
  const weekLabel = (week: string) =>
    format.dateTime(new Date(`${week}T00:00:00Z`), { day: "2-digit", month: "2-digit", timeZone: "UTC" });

  const profile = query.data;
  const hasData = profile !== undefined && (profile.totals.sessions > 0 || profile.patterns.length > 0);
  const hasScores = profile !== undefined && Object.keys(profile.scores).length > 0;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {profile && hasData ? (
          <p className="text-muted-foreground flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
            <span>
              <span className="text-foreground text-lg font-semibold tabular-nums">
                {format.number(profile.totals.sessions)}
              </span>{" "}
              {t("totals.sessions")}
            </span>
            <span>
              <span className="text-foreground text-lg font-semibold tabular-nums">
                {compact(profile.totals.tokens)}
              </span>{" "}
              {t("totals.tokens")}
            </span>
          </p>
        ) : (
          <span />
        )}
        <select
          id={rangeId}
          aria-label={t("range.label")}
          className={`${selectClass} w-fit`}
          value={weeks}
          onChange={(e) => setWeeks(Number(e.target.value))}
        >
          {RANGE_WEEKS.map((count) => (
            <option key={count} value={count}>
              {t("range.weeks", { count })}
            </option>
          ))}
        </select>
      </div>

      {query.isPending && <ProfileSkeleton />}

      {query.isError && (
        <Alert variant="destructive">
          <AlertCircleIcon />
          <AlertTitle>{t("error.title")}</AlertTitle>
          <AlertDescription>{query.error.message}</AlertDescription>
        </Alert>
      )}

      {profile && !hasData && (
        <Card className="border-dashed">
          <CardContent className="text-muted-foreground flex flex-col items-center gap-2 py-12 text-center text-sm">
            <InboxIcon className="size-6" />
            <p className="text-foreground font-medium">{t("empty.title")}</p>
          </CardContent>
        </Card>
      )}

      {profile && hasData && (
        <div className={`flex flex-col gap-6 ${VIZ_VARS}`}>
          {hasScores ? (
            <ScoreCards
              items={SCORE_CATEGORIES.map((key) => {
                const own = profile.scores[key];
                const team = profile.teamScores[key];
                return {
                  key,
                  label: t(`categories.${key}`),
                  value: own,
                  delta: own !== undefined && team !== undefined ? own - team : undefined,
                  compare: team,
                  note: team === undefined ? undefined : t("scores.team", { value: team }),
                };
              })}
            />
          ) : (
            <p className="text-muted-foreground text-sm">{t("radar.noScore")}</p>
          )}

          <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
            <PatternList projectId={projectId} patterns={profile.patterns} />
            <div className="flex min-w-0 flex-col gap-6">
              <WeeklyReportCard projectId={projectId} userId={userId} weeks={profile.weeks} />
              <RecentSessions projectId={projectId} userId={userId} />
            </div>
          </div>

          <TrendBlock profile={profile} weekLabel={weekLabel} compact={compact} />
        </div>
      )}

      {/* Chưa có dữ liệu hồ sơ thì vẫn cho xem session gần nhất. */}
      {profile && !hasData && <RecentSessions projectId={projectId} userId={userId} />}
    </div>
  );
}

/** Màu chấm mức độ: cao đỏ, trung bình vàng, thấp xám. */
const SEVERITY_DOT = { low: "bg-muted-foreground", medium: "bg-warning", high: "bg-destructive" } as const;

/**
 * Thói quen cần sửa: mỗi thói quen một dòng (mức độ, tên, nhóm điểm, số lần); mở ra mới thấy lời
 * khuyên và ví dụ, mỗi ví dụ một dòng dẫn thẳng tới lượt trong session.
 */
function PatternList({ projectId, patterns }: { projectId: string; patterns: ProfilePattern[] }) {
  const t = useTranslations("profile");
  const ruleName = useRuleName();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("patterns.title")}</CardTitle>
      </CardHeader>
      <CardContent>
        {patterns.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("patterns.empty")}</p>
        ) : (
          <ol className="-mx-2 flex flex-col">
            {patterns.map((pattern) => (
              <li key={pattern.ruleKey}>
                <details className="group rounded-lg open:bg-muted/40">
                  <summary className="hover:bg-muted/50 flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-2 [&::-webkit-details-marker]:hidden">
                    <ChevronRightIcon
                      className="text-muted-foreground size-4 shrink-0 transition-transform group-open:rotate-90"
                      aria-hidden
                    />
                    <span
                      className={`size-2 shrink-0 rounded-full ${SEVERITY_DOT[pattern.severity]}`}
                      title={t(`patterns.severity.${pattern.severity}`)}
                      aria-hidden
                    />
                    <span className="sr-only">{t(`patterns.severity.${pattern.severity}`)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{ruleName(pattern.ruleKey)}</span>
                      <span className="text-muted-foreground block truncate text-xs">
                        {t(`categories.${pattern.category}`)}
                      </span>
                    </span>
                    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                      {t("patterns.count", { count: pattern.count })}
                    </span>
                  </summary>
                  <div className="flex flex-col gap-2 px-2 pb-3 pl-10">
                    {pattern.advice && (
                      <p className="flex items-start gap-1.5 text-sm">
                        <LightbulbIcon className="text-warning mt-0.5 size-3.5 shrink-0" aria-hidden />
                        {pattern.advice}
                      </p>
                    )}
                    {pattern.examples.length > 0 && (
                      <ul className="flex flex-col">
                        {pattern.examples.map((example) => (
                          <li key={`${example.sessionId}-${example.turnSeq ?? "session"}`}>
                            <Link
                              href={`/projects/${projectId}/sessions/${example.sessionId}${example.turnSeq !== null ? `#turn-${example.turnSeq}` : ""}`}
                              className="hover:bg-background flex min-w-0 items-baseline gap-3 rounded-md px-2 py-1.5"
                            >
                              <span className="min-w-0 flex-1">
                                {example.excerpt ? (
                                  <q className="block truncate font-mono text-xs">{displayExcerpt(example.excerpt)}</q>
                                ) : (
                                  <span className="text-muted-foreground block text-xs italic">
                                    {t("patterns.noExcerpt")}
                                  </span>
                                )}
                                {example.message && (
                                  <span className="text-muted-foreground block truncate text-xs">{example.message}</span>
                                )}
                              </span>
                              <span className="text-muted-foreground shrink-0 text-xs underline-offset-4 group-hover:underline">
                                {example.turnSeq !== null
                                  ? t("patterns.turn", { seq: example.turnSeq })
                                  : t("patterns.openSession")}
                              </span>
                            </Link>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </details>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

/** Xu hướng theo tuần: cùng số liệu, xem bằng biểu đồ hoặc bảng. */
function TrendBlock({
  profile,
  weekLabel,
  compact,
}: {
  profile: MemberProfile;
  weekLabel: (week: string) => string;
  compact: (value: number) => string;
}) {
  const t = useTranslations("profile");
  const [view, setView] = useState<"chart" | "table">("chart");
  return (
    <section className="flex flex-col gap-3" aria-labelledby="profile-trend">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="profile-trend" className="text-lg font-semibold tracking-tight">
          {t("trend.title")}
        </h2>
        <div className="bg-muted flex rounded-lg p-0.5">
          {(["chart", "table"] as const).map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={view === item}
              className="aria-pressed:bg-background rounded-md px-3 py-1 text-sm aria-pressed:font-medium aria-pressed:shadow-sm"
              onClick={() => setView(item)}
            >
              {t(`trend.${item}`)}
            </button>
          ))}
        </div>
      </div>
      {view === "chart" ? (
        <Card>
          <CardContent>
            <ScoresChart
              data={profile.weeks.map((w) => ({ label: weekLabel(w.week), ...w.scores }))}
              series={SCORE_CATEGORIES.map((key) => ({ key, name: t(`categories.${key}`) }))}
            />
          </CardContent>
        </Card>
      ) : (
        <TrendTable profile={profile} weekLabel={weekLabel} compact={compact} />
      )}
    </section>
  );
}

/** Bảng số liệu theo tuần: điểm của thành viên, kèm trung bình team (số nhỏ bên dưới), để đọc chính xác. */
function TrendTable({
  profile,
  weekLabel,
  compact,
}: {
  profile: MemberProfile;
  weekLabel: (week: string) => string;
  compact: (value: number) => string;
}) {
  const t = useTranslations("profile");
  const cell = (own: number | undefined, team: number | undefined) => (
    <TableCell className="text-right tabular-nums">
      <div>{own ?? t("trend.noValue")}</div>
      {team !== undefined && (
        <div className="text-muted-foreground text-xs">{t("trend.team", { value: team })}</div>
      )}
    </TableCell>
  );
  return (
    <Card>
      <CardContent>
        <Table>
          <TableCaption>{t("trend.tableCaption")}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>{t("trend.columns.week")}</TableHead>
              <TableHead className="text-right">{t("trend.columns.sessions")}</TableHead>
              <TableHead className="text-right">{t("trend.columns.tokens")}</TableHead>
              {SCORE_CATEGORIES.map((key) => (
                <TableHead key={key} className="text-right">
                  {t(`categories.${key}`)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {profile.weeks.map((w) => (
              <TableRow key={w.week}>
                <TableCell>{weekLabel(w.week)}</TableCell>
                <TableCell className="text-right tabular-nums">{w.sessions}</TableCell>
                <TableCell className="text-right tabular-nums">{compact(w.tokens)}</TableCell>
                {SCORE_CATEGORIES.map((key) => (
                  <Fragment key={key}>{cell(w.scores[key], w.teamScores[key])}</Fragment>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/** 5 session gần nhất của thành viên, dùng API session (Người 1) với `userId`. */
function RecentSessions({ projectId, userId }: { projectId: string; userId: string }) {
  const t = useTranslations("profile");
  const tSessions = useTranslations("sessions");
  const format = useFormatter();
  const query = useQuery({
    queryKey: ["profile-sessions", projectId, userId],
    queryFn: () =>
      api.get<SessionPage>(`/projects/${projectId}/sessions?userId=${userId}&limit=${RECENT_SESSIONS}`),
  });
  const items = query.data?.items ?? [];
  const durationText = (session: SessionPage["items"][number]) => {
    const duration = sessionDuration(session);
    return duration ? tSessions(`duration.${duration.key}`, duration.values) : tSessions("list.running");
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("recent.title")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {query.isPending && <Skeleton className="h-24 rounded-lg" />}
        {query.isError && <p className="text-muted-foreground text-sm">{t("recent.error")}</p>}
        {query.data && items.length === 0 && <p className="text-muted-foreground text-sm">{t("recent.empty")}</p>}
        {items.length > 0 && (
          <ul className="-mx-2 flex flex-col">
            {items.map((session) => (
              <li key={session.id}>
                <Link
                  href={`/projects/${projectId}/sessions/${session.id}`}
                  className="hover:bg-muted/50 flex min-w-0 items-center gap-3 rounded-lg px-2 py-2"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      {session.title ?? tSessions("list.untitled")}
                    </span>
                    <span className="text-muted-foreground block truncate text-xs">
                      {format.dateTime(new Date(session.startedAt), { dateStyle: "short", timeStyle: "short" })}
                      {" · "}
                      {tSessions(`agents.${session.agent}`)}
                      {" · "}
                      {durationText(session)}
                    </span>
                  </span>
                  {session.workType && (
                    <Badge variant="secondary" className="shrink-0">
                      {tSessions(`workTypes.${session.workType}`)}
                    </Badge>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link
          href={`/projects/${projectId}/sessions`}
          className="text-muted-foreground hover:text-foreground w-fit text-xs font-medium underline-offset-4 hover:underline"
        >
          {t("recent.viewAll")}
        </Link>
      </CardContent>
    </Card>
  );
}

function ProfileSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <Skeleton className="h-28 rounded-xl" />
      <Skeleton className="h-96 rounded-xl" />
    </div>
  );
}
