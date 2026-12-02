"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { ProjectPromptCharts, ProjectPromptPage } from "@teamlens/schema";
import { useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { api } from "@/lib/api/client";
import { Link } from "@/i18n/navigation";
import { Button } from "@/components/ui/button";
import { MemberAvatar } from "./member-avatar";

function DayPrompts({
  projectId,
  viewerId,
  selected,
  close,
}: {
  projectId: string;
  viewerId: string;
  selected: { userId: string; name: string; date: string };
  close: () => void;
}) {
  const t = useTranslations("overviewCharts");
  const from = `${selected.date}T00:00:00.000Z`;
  const to = new Date(Date.parse(from) + 86400000).toISOString();
  const query = useInfiniteQuery({
    queryKey: [
      "member-day-prompts",
      viewerId,
      projectId,
      selected.userId,
      from,
    ],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.get<ProjectPromptPage>(
        `/projects/${projectId}/prompts?${new URLSearchParams({ from, to, userId: selected.userId, limit: "20", ...(pageParam ? { cursor: pageParam } : {}) })}`,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  });
  return (
    <section aria-label={t("dayPrompts")} className="mt-4 border-t pt-4">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-medium">
          {selected.name} · {selected.date}
        </h4>
        <Button size="sm" variant="ghost" onClick={close}>
          {t("close")}
        </Button>
      </div>
      {query.isPending && (
        <p role="status" className="py-4 text-sm">
          {t("loading")}
        </p>
      )}
      {query.isError && (
        <p role="alert" className="py-4 text-sm">
          {t("error")}{" "}
          <button className="underline" onClick={() => query.refetch()}>
            {t("retry")}
          </button>
        </p>
      )}
      <div className="max-h-80 overflow-y-auto divide-y">
        {query.data?.pages
          .flatMap((page) => page.items)
          .map((prompt) => (
            <article
              key={`${prompt.sessionId}:${prompt.turnSeq}:${prompt.timestamp}`}
              className="py-3"
            >
              <p className="whitespace-pre-wrap break-words text-sm leading-6 [overflow-wrap:anywhere]">
                {prompt.text}
              </p>
              <Link
                prefetch={false}
                className="text-muted-foreground mt-2 inline-block text-xs underline"
                href={`/projects/${projectId}/sessions/${prompt.sessionId}#turn-${prompt.turnSeq}`}
              >
                {t("openSession")}
              </Link>
            </article>
          ))}
      </div>
      {query.data?.pages[0]?.items.length === 0 && (
        <p className="py-4 text-sm text-muted-foreground">{t("empty")}</p>
      )}
      {query.hasNextPage && (
        <Button
          className="mt-3"
          variant="outline"
          size="sm"
          disabled={query.isFetchingNextPage}
          onClick={() => query.fetchNextPage()}
        >
          {t("morePrompts")}
        </Button>
      )}
    </section>
  );
}

export function MemberDailyActivity({
  projectId,
  viewerId,
  now,
}: {
  projectId: string;
  viewerId: string;
  now: Date;
}) {
  const t = useTranslations("overviewCharts");
  const format = useFormatter();
  const [range, setRange] = useState(14);
  const [selected, setSelected] = useState<{
    userId: string;
    name: string;
    date: string;
  } | null>(null);
  const end = new Date(now);
  end.setUTCHours(24, 0, 0, 0);
  const from = new Date(end.getTime() - range * 86400000).toISOString();
  const to = end.toISOString();
  const query = useQuery({
    queryKey: ["overview-charts", viewerId, projectId, from, to],
    queryFn: () =>
      api.get<ProjectPromptCharts>(
        `/projects/${projectId}/prompt-charts?${new URLSearchParams({ from, to })}`,
      ),
    staleTime: 60_000,
  });
  const data = query.data;
  const counts = new Map(
    data?.memberDays?.map((row) => [`${row.userId}:${row.date}`, row.prompts]),
  );
  const levels = [
    "bg-muted",
    "bg-primary/20",
    "bg-primary/40",
    "bg-primary/65",
    "bg-primary",
  ];
  const level = (count: number) =>
    count === 0 ? 0 : count <= 3 ? 1 : count <= 9 ? 2 : count <= 19 ? 3 : 4;
  const dates = Array.from({ length: range }, (_, i) =>
    new Date(Date.parse(from) + i * 86400000).toISOString().slice(0, 10),
  );
  return (
    <section
      aria-label={t("activity")}
      className="mt-6 min-w-0 rounded-xl border p-4"
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-medium">{t("activity")}</h3>
        <select
          aria-label={t("activityRange")}
          value={range}
          onChange={(event) => {
            setRange(Number(event.target.value));
            setSelected(null);
          }}
          className="h-8 rounded-lg border bg-background px-2 text-xs"
        >
          {[7, 14, 30].map((days) => (
            <option key={days} value={days}>
              {t("days", { count: days })}
            </option>
          ))}
        </select>
      </div>
      {query.isPending && (
        <p role="status" className="py-8 text-sm text-muted-foreground">
          {t("loading")}
        </p>
      )}
      {query.isError && (
        <p role="alert" className="py-4 text-sm">
          {t("error")}{" "}
          <button className="underline" onClick={() => query.refetch()}>
            {t("retry")}
          </button>
        </p>
      )}
      {data &&
        !query.isError &&
        (data.memberDays === undefined ? (
          <p className="py-4 text-sm">{t("error")}</p>
        ) : data.members.length === 0 ? (
          <p className="py-8 text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <>
            <div className="max-h-96 overflow-auto pb-2">
              <table className="w-full border-separate border-spacing-x-1 border-spacing-y-2 text-xs">
                <thead>
                  <tr>
                    <th className="sticky left-0 z-10 min-w-32 bg-background text-left font-medium">
                      {t("member")}
                    </th>
                    {dates.map((date) => (
                      <th
                        key={date}
                        className="min-w-8 text-center text-[10px] font-normal text-muted-foreground"
                      >
                        {format.dateTime(new Date(`${date}T00:00:00Z`), {
                          day: "2-digit",
                          month: "2-digit",
                          timeZone: "UTC",
                        })}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.members.map((member) => (
                    <tr key={member.userId}>
                      <th
                        scope="row"
                        className="sticky left-0 z-10 bg-background pr-3 text-left font-medium"
                      >
                        <span className="flex items-center gap-2">
                          <MemberAvatar
                            id={member.userId}
                            name={member.userName}
                            small
                          />
                          <span
                            className="max-w-28 truncate"
                            title={member.userName}
                          >
                            {member.userName}
                          </span>
                        </span>
                      </th>
                      {dates.map((date) => {
                        const count =
                          counts.get(`${member.userId}:${date}`) ?? 0;
                        const label = t("cell", {
                          name: member.userName,
                          date,
                          count,
                        });
                        return (
                          <td key={date} className="p-0">
                            <button
                              type="button"
                              title={label}
                              aria-label={label}
                              aria-pressed={
                                selected?.userId === member.userId &&
                                selected.date === date
                              }
                              onClick={() =>
                                setSelected({
                                  userId: member.userId,
                                  name: member.userName,
                                  date,
                                })
                              }
                              className={`h-8 w-full min-w-8 rounded border border-transparent text-[10px] tabular-nums hover:border-primary focus-visible:outline-2 focus-visible:outline-ring aria-pressed:ring-2 aria-pressed:ring-primary ${levels[level(count)]} ${count >= 20 ? "text-primary-foreground" : "text-foreground"}`}
                            >
                              {count || <span aria-hidden="true">·</span>}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-[10px] text-muted-foreground">
              <span>{t("daily")}</span>
              <div className="flex flex-wrap items-center gap-3">
                {["0", "1–3", "4–9", "10–19", "20+"].map((label, i) => (
                  <span key={label} className="flex items-center gap-1">
                    <span
                      aria-hidden="true"
                      className={`size-3 rounded-sm ${levels[i]}`}
                    />
                    {label}
                  </span>
                ))}
                <span>prompt</span>
              </div>
            </div>
          </>
        ))}
      {selected && (
        <DayPrompts
          key={`${selected.userId}:${selected.date}`}
          projectId={projectId}
          viewerId={viewerId}
          selected={selected}
          close={() => setSelected(null)}
        />
      )}
    </section>
  );
}
