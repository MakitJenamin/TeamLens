"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api/client";
import type { Leaderboard, Project } from "@/lib/api/types";
import { MemberAvatar } from "../overview/_components/member-avatar";
import { leaderboardRange } from "./leaderboard-range";
import { Podium } from "./leaderboard-podium";

const categories = ["overall", "prompt_quality", "context", "correction_loop", "session_management", "verification"] as const;
type Category = (typeof categories)[number];
type Entry = Leaderboard["entries"][number];
const selectClass = "border-input bg-background h-8 rounded-md border px-2 text-sm";

/** Ngày liền trước mốc bắt đầu kỳ (UTC), dạng yyyy-mm-dd: mở kỳ trước đó. */
function dayBefore(from: string): string {
  return new Date(new Date(from).getTime() - 86_400_000).toISOString().slice(0, 10);
}

export function LeaderboardPanel({ projectId, isLeader }: { projectId: string; isLeader: boolean }) {
  const t = useTranslations("leaderboard");
  const format = useFormatter();
  const [period, setPeriod] = useState<"week" | "month">("week");
  const [category, setCategory] = useState<Category>("overall");
  const [at, setAt] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [now] = useState(() => Date.now());
  const query = useQuery({
    queryKey: ["leaderboard", projectId, period, category, at],
    queryFn: () => api.get<Leaderboard>(`/projects/${projectId}/leaderboard?period=${period}&category=${category}${at ? `&at=${at}` : ""}`),
  });
  const data = query.data;
  // Member khi leader chưa công khai bảng: chỉ hiện một dòng, không hiện bộ lọc vô dụng.
  const hidden = query.error instanceof ApiError && query.error.code === "leaderboard_disabled";

  function rangeText(from: string, to: string) {
    const range = leaderboardRange(from, to);
    const day = (value: string) => format.dateTime(new Date(`${value}T00:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
    return { from: day(range.from), to: day(range.to) };
  }

  const formatScore = (score: number | null | undefined) =>
    score == null ? "—" : format.number(score, { maximumFractionDigits: 1 });

  async function setSetting(key: "leaderboardEnabled" | "leaderboardPublic", value: boolean) {
    setSaving(true);
    setSaveError("");
    try {
      await api.patch<Project>(`/projects/${projectId}`, { settings: { [key]: value } });
      await query.refetch();
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : t("error"));
    } finally {
      setSaving(false);
    }
  }

  if (hidden) return <p className="text-muted-foreground rounded-lg border p-6 text-center">{t("private")}</p>;

  const nameOf = (entry: Entry) => `${entry.name ?? t("anonymous")}${entry.isSelf ? ` (${t("you")})` : ""}`;
  const scoreOf = (entry: Entry) => (category === "overall" ? entry.overall : entry.scores[category]);
  const ranked = (data?.entries ?? []).filter((entry) => scoreOf(entry) != null);
  const avatarId = (entry: Entry) => entry.userId ?? `rank-${entry.rank}`;
  // Kỳ sau chỉ mở được khi kỳ đang xem đã kết thúc.
  const hasNext = data ? new Date(data.to).getTime() <= now : false;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label={t("period")} className="bg-muted inline-flex rounded-lg p-0.5">
          {(["week", "month"] as const).map((p) => (
            <button
              key={p}
              type="button"
              role="radio"
              aria-checked={period === p}
              onClick={() => {
                setPeriod(p);
                setAt("");
              }}
              className="text-muted-foreground aria-checked:bg-background aria-checked:text-foreground rounded-md px-3 py-1 text-sm font-medium aria-checked:shadow-sm"
            >
              {t(p)}
            </button>
          ))}
        </div>
        {data && (
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="icon-sm" aria-label={t("prevPeriod")} onClick={() => setAt(dayBefore(data.from))}>
              <ChevronLeftIcon />
            </Button>
            <span className="min-w-44 text-center text-sm tabular-nums">{t("range", rangeText(data.from, data.to))}</span>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("nextPeriod")}
              disabled={!hasNext}
              onClick={() => setAt(data.to.slice(0, 10))}
            >
              <ChevronRightIcon />
            </Button>
          </div>
        )}
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t("categoryLabel")}</span>
          <select className={selectClass} value={category} onChange={(event) => setCategory(event.target.value as Category)}>
            {categories.map((item) => (
              <option key={item} value={item}>
                {t(`categories.${item}`)}
              </option>
            ))}
          </select>
        </label>
        {isLeader && data && (
          <div className="text-muted-foreground ml-auto flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={data.leaderboardEnabled} disabled={saving} onChange={(event) => void setSetting("leaderboardEnabled", event.target.checked)} />
              {t("enabled")}
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={data.leaderboardPublic} disabled={saving} onChange={(event) => void setSetting("leaderboardPublic", event.target.checked)} />
              {t("public")}
            </label>
          </div>
        )}
      </div>
      {saveError && <p className="text-destructive" role="alert">{saveError}</p>}
      {query.isPending && <Skeleton className="h-72 w-full rounded-2xl" />}
      {query.error && !hidden && <p className="text-destructive" role="alert">{query.error.message}</p>}
      {data && data.leaderboardEnabled && (
        ranked.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed py-12">
            <p className="text-muted-foreground text-sm">{t("empty")}</p>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setAt(dayBefore(data.from))}>{t("previous")}</Button>
              {period === "week" && <Button variant="outline" size="sm" onClick={() => setPeriod("month")}>{t("byMonth")}</Button>}
            </div>
          </div>
        ) : (
          <>
            <Podium
              entries={ranked.slice(0, 3).map((entry) => ({
                key: String(entry.rank),
                id: avatarId(entry),
                name: nameOf(entry),
                score: formatScore(scoreOf(entry)),
                sessions: t("sessionCount", { count: entry.sessions }),
                isSelf: entry.isSelf,
              }))}
            />
            {ranked.length > 3 && (
              <ol className="divide-y rounded-2xl border" start={4}>
                {ranked.slice(3).map((entry) => {
                  const score = scoreOf(entry) ?? 0;
                  return (
                    <li key={entry.rank} className={`flex items-center gap-3 px-4 py-3 ${entry.isSelf ? "bg-muted/50" : ""}`}>
                      <span className="text-muted-foreground w-6 text-right text-sm font-semibold tabular-nums">{entry.rank}</span>
                      <MemberAvatar id={avatarId(entry)} name={nameOf(entry)} small />
                      <div className="min-w-0 flex-1">
                        <p className={`truncate text-sm ${entry.isSelf ? "font-semibold" : "font-medium"}`}>{nameOf(entry)}</p>
                        <p className="text-muted-foreground text-xs">{t("sessionCount", { count: entry.sessions })}</p>
                      </div>
                      <div className="bg-muted hidden h-1.5 w-40 overflow-hidden rounded-full sm:block" aria-hidden>
                        <div className="bg-foreground/60 h-full rounded-full" style={{ width: `${Math.min(100, score)}%` }} />
                      </div>
                      <span className="w-12 text-right text-sm font-semibold tabular-nums">{formatScore(scoreOf(entry))}</span>
                    </li>
                  );
                })}
              </ol>
            )}
            <details className="group rounded-2xl border">
              <summary className="text-muted-foreground hover:text-foreground cursor-pointer px-4 py-3 text-sm font-medium">
                {t("details")}
              </summary>
              <div className="overflow-x-auto border-t">
                <table className="w-full text-sm whitespace-nowrap">
                  <thead className="text-muted-foreground text-xs">
                    <tr>
                      <th className="px-4 py-2 text-left font-medium">{t("rank")}</th>
                      <th className="px-4 py-2 text-left font-medium">{t("member")}</th>
                      <th className="px-4 py-2 text-right font-medium">{t("sessions")}</th>
                      {categories.map((item) => (
                        <th key={item} aria-current={item === category ? "true" : undefined} className="aria-[current]:text-foreground px-4 py-2 text-right font-medium">
                          {t(`categories.${item}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.entries.map((entry) => (
                      <tr key={entry.rank} className={`border-t ${entry.isSelf ? "font-medium" : ""}`}>
                        <td className="px-4 py-2 tabular-nums">{entry.rank}</td>
                        <td className="px-4 py-2">{nameOf(entry)}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{entry.sessions}</td>
                        {categories.map((item) => (
                          <td key={item} className={`px-4 py-2 text-right tabular-nums ${item === category ? "font-semibold" : "text-muted-foreground"}`}>
                            {formatScore(item === "overall" ? entry.overall : entry.scores[item])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </>
        )
      )}
    </div>
  );
}
