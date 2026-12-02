"use client";

import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  ProjectPrompt,
  ProjectPromptPage,
  PromptDigest,
  PromptDigestRequest,
} from "@teamlens/schema";
import {
  ArrowUpRightIcon,
  Loader2Icon,
  SearchIcon,
  SparklesIcon,
} from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Link } from "@/i18n/navigation";
import { api, ApiError } from "@/lib/api/client";
import { useLlmKeyStatus } from "../../sessions/_components/session-ai";

const selectClass =
  "border-input bg-background h-9 min-w-0 rounded-lg border px-3 text-sm focus-visible:outline-ring";
const promptHref = (
  projectId: string,
  p: { sessionId: string; turnSeq: number },
) => `/projects/${projectId}/sessions/${p.sessionId}#turn-${p.turnSeq}`;

function PromptRow({
  prompt,
  projectId,
}: {
  prompt: ProjectPrompt;
  projectId: string;
}) {
  const t = useTranslations("promptOverview");
  const format = useFormatter();
  const [expanded, setExpanded] = useState(false);
  const long = prompt.text.length > 300 || prompt.text.split("\n").length > 4;
  return (
    <article className="group py-6 first:pt-2">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        <span className="text-foreground text-sm font-semibold">
          {prompt.userName}
        </span>
        <time className="text-muted-foreground" dateTime={prompt.timestamp}>
          {format.dateTime(new Date(prompt.timestamp), {
            day: "2-digit",
            month: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
      </div>
      <p
        className={`whitespace-pre-wrap break-words text-[15px] leading-7 [overflow-wrap:anywhere] ${long && !expanded ? "line-clamp-4" : ""}`}
      >
        {prompt.text}
      </p>
      <div className="mt-2 flex items-center gap-4 text-xs">
        {long && (
          <button
            className="text-muted-foreground hover:text-foreground underline-offset-4 hover:underline"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? t("collapse") : t("expand")}
          </button>
        )}
        <Link
          href={promptHref(projectId, prompt)}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 underline-offset-4 hover:underline"
        >
          {t("openSession")}
          <ArrowUpRightIcon className="size-3" />
        </Link>
      </div>
    </article>
  );
}

function PromptSummary({
  projectId,
  filter,
  hasPrompts,
}: {
  projectId: string;
  filter: PromptDigestRequest;
  hasPrompts: boolean;
}) {
  const t = useTranslations("promptOverview");
  const errors = useTranslations("teamReport");
  const client = useQueryClient();
  const key = useLlmKeyStatus();
  const queryKey = ["prompt-summary", projectId, filter] as const;
  const saved = useQuery({
    queryKey,
    queryFn: () =>
      api.get<{ result: PromptDigest | null }>(
        `/projects/${projectId}/ai/prompt-summary?${new URLSearchParams(filter)}`,
      ),
    retry: false,
  });
  const run = useMutation({
    mutationFn: () =>
      api.post<PromptDigest>(
        `/projects/${projectId}/ai/prompt-summary`,
        filter,
      ),
    onSuccess: (result) => client.setQueryData(queryKey, { result }),
  });
  const result = saved.data?.result;
  const error = run.error ?? saved.error ?? key.error;
  const errorCode = error instanceof ApiError ? error.code : "unknown";
  const errorText =
    errorCode === "no_prompts"
      ? t("empty")
      : errors.has(`errors.${errorCode}`)
        ? errors(`errors.${errorCode}`)
        : errors("errors.unknown");
  return (
    <section aria-label={t("summary")} className="border-b pb-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {key.data?.hasKey === false ? (
            <Button
              variant="outline"
              size="sm"
              render={<Link href="/settings/ai" />}
            >
              <SparklesIcon className="size-4" />
              {t("addKey")}
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => run.mutate()}
              disabled={!hasPrompts || !key.data?.hasKey || run.isPending}
              aria-busy={run.isPending}
            >
              {run.isPending ? (
                <Loader2Icon className="size-4 animate-spin" />
              ) : (
                <SparklesIcon className="size-4" />
              )}
              {run.isPending
                ? t("summarizing")
                : result
                  ? t("summarizeAgain")
                  : t("summarize")}
            </Button>
          )}
          <span className="text-muted-foreground text-xs">
            {t("disclosure")}
          </span>
        </div>
        <details className="relative text-xs">
          <summary className="text-muted-foreground hover:text-foreground cursor-pointer">
            {t("moreAi")}
          </summary>
          <div className="bg-popover absolute right-0 z-10 mt-2 flex w-48 flex-col rounded-lg border p-2 shadow-md">
            <Link
              className="hover:bg-muted rounded px-3 py-2"
              href={`/projects/${projectId}/skills`}
            >
              {t("findSkills")}
            </Link>
            <Link
              className="hover:bg-muted rounded px-3 py-2"
              href={`/projects/${projectId}/prompt-library`}
            >
              {t("promptLibrary")}
            </Link>
          </div>
        </details>
      </div>
      {error && (
        <p role="alert" className="text-destructive mt-3 text-sm">
          {errorText}
        </p>
      )}
      {result && (
        <div className="mt-4 space-y-3" aria-live="polite">
          {result.items.map((item, index) => (
            <div key={index} className="border-primary/30 border-l-2 pl-3">
              <p className="text-sm leading-6">{item.text}</p>
              <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                {item.sources.map((source) => (
                  <Link
                    key={`${source.sessionId}-${source.turnSeq}`}
                    href={promptHref(projectId, source)}
                    className="text-muted-foreground hover:text-foreground text-xs underline underline-offset-4"
                  >
                    {source.userName}
                  </Link>
                ))}
              </div>
            </div>
          ))}
          {result.hasMore && (
            <p className="text-muted-foreground text-xs">
              {t("sample", { count: result.sampledCount })}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** Tổng quan dành phần lớn diện tích cho prompt, cùng bộ lọc cho danh sách và AI. */
export function OverviewDashboard({ projectId }: { projectId: string }) {
  const t = useTranslations("promptOverview");
  const locale = useLocale() === "en" ? "en" : "vi";
  const [days, setDays] = useState(7);
  const [member, setMember] = useState("");
  const [search, setSearch] = useState("");
  const [q, setQ] = useState("");
  const [today] = useState(() => new Date());
  const end = new Date(today);
  end.setHours(24, 0, 0, 0);
  const start = new Date(end);
  start.setDate(start.getDate() - days);
  const filter: PromptDigestRequest = {
    from: start.toISOString(),
    to: end.toISOString(),
    locale,
    ...(member ? { userId: member } : {}),
    ...(q ? { q } : {}),
  };
  const feedFilter = {
    from: filter.from,
    to: filter.to,
    ...(member ? { userId: member } : {}),
    ...(q ? { q } : {}),
  };
  const feed = useInfiniteQuery({
    queryKey: ["project-prompts", projectId, feedFilter],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      api.get<ProjectPromptPage>(
        `/projects/${projectId}/prompts?${new URLSearchParams({ ...feedFilter, limit: "20", ...(pageParam ? { cursor: pageParam } : {}) })}`,
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });
  const prompts = feed.isPlaceholderData
    ? []
    : (feed.data?.pages.flatMap((page) => page.items) ?? []);
  const members = feed.data?.pages[0]?.members ?? [];
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setQ(search.trim());
        }}
      >
        <div className="relative min-w-48 flex-1">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute top-2.5 left-3 size-4" />
          <Input
            aria-label={t("search")}
            placeholder={t("search")}
            className="pl-9"
            maxLength={200}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <Button type="submit" variant="outline" size="sm">
          {t("searchButton")}
        </Button>
        <select
          aria-label={t("member")}
          className={selectClass}
          value={member}
          onChange={(event) => setMember(event.target.value)}
        >
          <option value="">{t("allMembers")}</option>
          {members.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <select
          aria-label={t("range")}
          className={selectClass}
          value={days}
          onChange={(event) => setDays(Number(event.target.value))}
        >
          {[1, 7, 30, 90].map((count) => (
            <option key={count} value={count}>
              {count === 1 ? t("today") : t("days", { count })}
            </option>
          ))}
        </select>
      </form>
      <PromptSummary
        key={JSON.stringify(filter)}
        projectId={projectId}
        filter={filter}
        hasPrompts={prompts.length > 0}
      />
      <section aria-label={t("recent")}>
        <h2 className="mb-4 text-sm font-semibold">{t("recent")}</h2>
        {(feed.isPending || feed.isPlaceholderData) && (
          <div aria-busy="true" aria-label={t("loading")} className="space-y-8">
            {[1, 2, 3].map((i) => (
              <div key={i} className="space-y-3">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-3/4" />
              </div>
            ))}
          </div>
        )}
        {feed.isError && (
          <div role="alert" className="flex items-center gap-3 text-sm">
            <span>{t("loadError")}</span>
            <Button size="sm" variant="outline" onClick={() => feed.refetch()}>
              {t("retry")}
            </Button>
          </div>
        )}
        {!feed.isPending &&
          !feed.isPlaceholderData &&
          !feed.isError &&
          prompts.length === 0 && (
            <div className="py-12 text-center">
              <p className="text-muted-foreground text-sm">{t("empty")}</p>
              <Button
                variant="ghost"
                size="sm"
                className="mt-2"
                onClick={() => {
                  setDays(90);
                  setMember("");
                  setSearch("");
                  setQ("");
                }}
              >
                {t("reset")}
              </Button>
            </div>
          )}
        <div className="divide-y">
          {prompts.map((prompt) => (
            <PromptRow
              key={`${prompt.sessionId}-${prompt.turnSeq}-${prompt.timestamp}`}
              prompt={prompt}
              projectId={projectId}
            />
          ))}
        </div>
        {feed.hasNextPage && !feed.isPlaceholderData && (
          <Button
            variant="outline"
            className="mt-4 w-full"
            disabled={feed.isFetchingNextPage}
            onClick={() => feed.fetchNextPage()}
          >
            {feed.isFetchingNextPage ? t("loading") : t("loadMore")}
          </Button>
        )}
      </section>
    </div>
  );
}
