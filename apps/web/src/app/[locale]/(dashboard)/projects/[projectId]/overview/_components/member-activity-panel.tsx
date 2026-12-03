"use client";

import { useQuery } from "@tanstack/react-query";
import type { MemberStatusList } from "@teamlens/schema";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { api } from "@/lib/api/client";
import type { Leaderboard } from "@/lib/api/types";
import { Link } from "@/i18n/navigation";
import { MemberAvatar } from "./member-avatar";

export function MemberActivityPanel({
  projectId,
  viewerId,
}: {
  projectId: string;
  viewerId: string;
}) {
  const t = useTranslations("memberActivity");
  const format = useFormatter();
  const [all, setAll] = useState(false);
  const query = useQuery({
    queryKey: ["overview-member-status", viewerId, projectId],
    queryFn: () =>
      api.get<MemberStatusList>(`/projects/${projectId}/member-status`),
    refetchInterval: 30_000,
  });
  // Điểm tổng tuần hiện tại, cùng nguồn với Bảng xếp hạng (leader luôn xem được).
  const scores = useQuery({
    queryKey: ["overview-member-scores", viewerId, projectId],
    queryFn: () => api.get<Leaderboard>(`/projects/${projectId}/leaderboard?period=week&category=overall`),
    staleTime: 60_000,
  });
  const scoreOf = new Map((scores.data?.entries ?? []).flatMap((e) => (e.userId ? [[e.userId, e] as const] : [])));
  const items = [...(query.data?.items ?? [])].sort(
    (a, b) =>
      (Date.parse(b.lastSessionAt ?? "") || 0) -
      (Date.parse(a.lastSessionAt ?? "") || 0),
  );
  return (
    <section aria-label={t("title")} className="rounded-xl border p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">
          {t("title")}
          {query.data ? ` (${items.length})` : ""}
        </h2>
        <Link
          href={`/projects/${projectId}/members`}
          prefetch={false}
          className="text-xs text-primary hover:underline"
        >
          {t("manage")}
        </Link>
      </div>
      {query.isPending && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("loading")}
        </p>
      )}
      {query.isError && (
        <p role="alert" className="text-sm">
          {t("error")}{" "}
          <button className="underline" onClick={() => query.refetch()}>
            {t("retry")}
          </button>
        </p>
      )}
      {query.data && items.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {(all ? items : items.slice(0, 6)).map((member) => {
          const connected = member.devices.filter(
            (device) => !device.revokedAt && device.status === "online",
          ).length;
          return (
            <Link
              key={member.userId}
              prefetch={false}
              href={`/projects/${projectId}/members/${member.userId}`}
              aria-label={t("profile", { name: member.name })}
              className="flex min-w-0 items-center gap-3 rounded-xl border bg-card p-3 hover:border-primary/50 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
            >
              <MemberAvatar id={member.userId} name={member.name} />
              <div className="min-w-0 flex-1">
                <p
                  className="truncate text-sm font-semibold"
                  title={member.name}
                >
                  {member.name}
                </p>
                <p
                  className={`mt-1 text-xs ${connected ? "text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}`}
                >
                  {connected
                    ? t("connected", { count: connected })
                    : t("disconnected")}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {member.lastSessionAt
                    ? t("lastSession", {
                        date: format.dateTime(new Date(member.lastSessionAt), {
                          day: "2-digit",
                          month: "2-digit",
                          hour: "2-digit",
                          minute: "2-digit",
                        }),
                      })
                    : t("noSession")}
                </p>
              </div>
              {(() => {
                const entry = scoreOf.get(member.userId);
                return (
                  <div className="shrink-0 text-right" title={t("scoreHint")}>
                    <p className={`text-xl font-semibold tabular-nums ${entry?.overall == null ? "text-muted-foreground" : ""}`}>
                      {entry?.overall == null ? "—" : format.number(entry.overall, { maximumFractionDigits: 0 })}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {entry?.overall == null ? t("noScore") : t("rank", { rank: entry.rank })}
                    </p>
                  </div>
                );
              })()}
            </Link>
          );
        })}
      </div>
      {items.length > 6 && (
        <button
          className="mt-3 text-xs text-primary underline"
          onClick={() => setAll(!all)}
        >
          {all ? t("less") : t("all", { count: items.length })}
        </button>
      )}
    </section>
  );
}
