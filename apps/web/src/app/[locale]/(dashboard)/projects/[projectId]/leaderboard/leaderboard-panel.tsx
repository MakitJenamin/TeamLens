"use client";

import { useQuery } from "@tanstack/react-query";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { api, ApiError } from "@/lib/api/client";
import type { Leaderboard, Project } from "@/lib/api/types";
import { LeaderboardChart } from "./leaderboard-chart";
import { leaderboardRange } from "./leaderboard-range";

const categories = ["overall", "prompt_quality", "context", "correction_loop", "session_management", "verification"] as const;
const selectClass = "border-input bg-background h-9 rounded-md border px-3";
const actionClass = "hover:bg-muted rounded-md border px-3 py-2 text-sm";

/** Ngày liền trước mốc bắt đầu kỳ (UTC), dạng yyyy-mm-dd: mở kỳ trước đó. */
function dayBefore(from: string): string {
  return new Date(new Date(from).getTime() - 86_400_000).toISOString().slice(0, 10);
}

export function LeaderboardPanel({ projectId, isLeader }: { projectId: string; isLeader: boolean }) {
  const t = useTranslations("leaderboard");
  const format = useFormatter();
  const [period, setPeriod] = useState<"week" | "month">("week");
  const [category, setCategory] = useState<(typeof categories)[number]>("overall");
  const [at, setAt] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const query = useQuery({
    queryKey: ["leaderboard", projectId, period, category, at],
    queryFn: () => api.get<Leaderboard>(`/projects/${projectId}/leaderboard?period=${period}&category=${category}${at ? `&at=${at}` : ""}`),
  });
  const data = query.data;
  // Member khi leader chưa công khai bảng: chỉ hiện một dòng, không hiện bộ lọc vô dụng.
  const hidden = query.error instanceof ApiError && query.error.code === "leaderboard_disabled";

  /** Ngày đầu và cuối kỳ theo UTC, viết theo ngôn ngữ đang xem. */
  function rangeText(from: string, to: string) {
    const range = leaderboardRange(from, to);
    const day = (value: string) => format.dateTime(new Date(`${value}T00:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
    return { from: day(range.from), to: day(range.to) };
  }

  function formatScore(score: number | null | undefined) {
    return score == null ? "—" : format.number(score, { maximumFractionDigits: 1 });
  }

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

  const nameOf = (entry: Leaderboard["entries"][number]) =>
    `${entry.name ?? t("anonymous")}${entry.isSelf ? ` (${t("you")})` : ""}`;
  const scoreOf = (entry: Leaderboard["entries"][number]) =>
    category === "overall" ? entry.overall : entry.scores[category];
  const bars = (data?.entries ?? []).flatMap((entry) => {
    const score = scoreOf(entry);
    return score == null ? [] : [{ key: String(entry.rank), label: `${entry.rank}. ${nameOf(entry)}`, score, sessions: entry.sessions, isSelf: entry.isSelf }];
  });

  return <div className="space-y-5">
    <div className="flex flex-wrap items-end gap-3">
      <label className="space-y-1 text-sm"><span className="block">{t("period")}</span>
        <select className={selectClass} value={period} onChange={(event) => setPeriod(event.target.value as "week" | "month")}>
          <option value="week">{t("week")}</option><option value="month">{t("month")}</option>
        </select>
      </label>
      <label className="space-y-1 text-sm"><span className="block">{t("at")}</span>
        <input className={selectClass} type="date" value={at} onChange={(event) => setAt(event.target.value)} />
      </label>
      <label className="space-y-1 text-sm"><span className="block">{t("categoryLabel")}</span>
        <select className={selectClass} value={category} onChange={(event) => setCategory(event.target.value as typeof category)}>
          {categories.map((item) => <option key={item} value={item}>{t(`categories.${item}`)}</option>)}
        </select>
      </label>
      {isLeader && data && <div className="flex h-9 flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={data.leaderboardEnabled} disabled={saving} onChange={(event) => void setSetting("leaderboardEnabled", event.target.checked)} />{t("enabled")}</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={data.leaderboardPublic} disabled={saving} onChange={(event) => void setSetting("leaderboardPublic", event.target.checked)} />{t("public")}</label>
      </div>}
    </div>
    {saveError && <p className="text-destructive" role="alert">{saveError}</p>}
    {query.isPending && <Skeleton className="h-64 w-full rounded-lg" />}
    {query.error && !hidden && <p className="text-destructive" role="alert">{query.error.message}</p>}
    {data && data.leaderboardEnabled && <>
      <p className="text-muted-foreground text-sm">{t("range", rangeText(data.from, data.to))}</p>
      {data.entries.length === 0 ? <div className="flex flex-wrap gap-2">
        <button type="button" className={actionClass} onClick={() => setAt(dayBefore(data.from))}>{t("previous")}</button>
        {period === "week" && <button type="button" className={actionClass} onClick={() => setPeriod("month")}>{t("byMonth")}</button>}
      </div> : <>
        <section className="rounded-lg border p-4">
          <h2 className="mb-3 text-sm font-medium">{t(`categories.${category}`)}</h2>
          <LeaderboardChart data={bars} scoreName={t(`categories.${category}`)} sessionsName={t("sessions")} formatScore={(value) => formatScore(value)} />
        </section>
        <div className="overflow-x-auto rounded-lg border"><table className="w-full min-w-3xl text-sm">
          <thead className="bg-muted/50"><tr><th className="px-4 py-3 text-left">{t("rank")}</th><th className="px-4 py-3 text-left">{t("member")}</th><th className="px-4 py-3 text-right">{t("sessions")}</th>{categories.map((item) => <th key={item} aria-current={item === category ? "true" : undefined} className="aria-[current]:bg-muted px-4 py-3 text-right">{t(`categories.${item}`)}</th>)}</tr></thead>
          <tbody>{data.entries.map((entry) => <tr key={entry.rank} className={`border-t ${entry.isSelf ? "font-medium" : ""}`}><td className="px-4 py-3 tabular-nums">{entry.rank}</td><td className="px-4 py-3">{nameOf(entry)}</td><td className="px-4 py-3 text-right tabular-nums">{entry.sessions}</td>{categories.map((item) => <td key={item} className={`px-4 py-3 text-right tabular-nums ${item === category ? "bg-muted/50 font-semibold" : ""}`}>{formatScore(item === "overall" ? entry.overall : entry.scores[item])}</td>)}</tr>)}</tbody>
        </table></div>
      </>}
    </>}
  </div>;
}
