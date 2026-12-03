"use client";

import { AiButton, AiKeyLink } from "@/components/ai";
import {
  keepPreviousData,
  useInfiniteQuery,
  useIsFetching,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type {
  ProjectPrompt,
  ProjectPromptPage,
  PromptDigest,
  PromptDigestRequest,
  SessionDetail,
} from "@teamlens/schema";
import {
  ArrowUpRightIcon,
  SearchIcon,
} from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useState, useSyncExternalStore } from "react";
import { groupPrompts, promptKey } from "./reading-state";
import { useReadingState } from "./use-reading-state";
import { MemberAvatar, memberBorder } from "./member-avatar";
import { MemberPromptBoard } from "./member-prompt-board";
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
  expanded,
  onExpand,
  unread,
  onOpen,
  showIdentity,
  onMemberOpen,
}: {
  prompt: ProjectPrompt;
  projectId: string;
  expanded: boolean;
  onExpand: () => void;
  unread: boolean;
  onOpen: () => void;
  showIdentity: boolean;
  onMemberOpen: () => void;
}) {
  const t = useTranslations("promptOverview");
  const format = useFormatter();
  const long = prompt.text.length > 300 || prompt.text.split("\n").length > 4;
  return (
    <article className="group py-3 first:pt-1">
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {showIdentity && (
          <Link
            href={`/projects/${projectId}/members/${prompt.userId}`}
            prefetch={false}
            onClick={onMemberOpen}
            aria-label={t("profileOf", { name: prompt.userName })}
            className="group/member inline-flex min-w-0 items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-ring"
          >
            <MemberAvatar id={prompt.userId} name={prompt.userName} />
            <span
              className="text-foreground group-hover/member:text-primary max-w-64 truncate text-base font-bold"
              title={prompt.userName}
            >
              {prompt.userName}
            </span>
          </Link>
        )}
        {unread && (
          <span
            aria-label={t("unread")}
            title={t("unread")}
            className="bg-primary size-1.5 rounded-full"
          />
        )}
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
            onClick={onExpand}
          >
            {expanded ? t("collapse") : t("expand")}
          </button>
        )}
        <Link
          href={promptHref(projectId, prompt)}
          prefetch={false}
          onClick={onOpen}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1 underline-offset-4 hover:underline"
        >
          {t("openSession")}
          <ArrowUpRightIcon className="size-3" />
        </Link>
      </div>
    </article>
  );
}

function SessionPromptGroup({
  items,
  projectId,
  viewerId,
  reading,
}: {
  items: ProjectPrompt[];
  projectId: string;
  viewerId: string;
  reading: ReturnType<typeof useReadingState>;
}) {
  const t = useTranslations("promptOverview");
  const latest = items[0];
  const preview = reading.filters.unread
    ? (items.find((p) => !reading.read[promptKey(p)]) ?? latest)
    : latest;
  const open = reading.openSessions.includes(latest.sessionId);
  const detail = useQuery({
    queryKey: ["overview-session", viewerId, projectId, latest.sessionId],
    queryFn: () => api.get<SessionDetail>(`/sessions/${latest.sessionId}`),
    enabled: open,
    staleTime: 30_000,
  });
  const conversation: ProjectPrompt[] =
    detail.data?.turns
      .filter(
        (turn) =>
          turn.role === "user" &&
          turn.kind === "prompt" &&
          turn.text?.trim() &&
          !/^\s*<command-(name|message|args)>/u.test(turn.text),
      )
      .map((turn) => ({
        sessionId: latest.sessionId,
        turnSeq: turn.seq,
        timestamp: turn.ts,
        text: turn.text!,
        userId: latest.userId,
        userName: latest.userName,
      }))
      .sort((a, b) => a.turnSeq - b.turnSeq) ?? [];
  const visible = open && conversation.length ? conversation : [preview];
  const known = open && detail.data ? conversation : items;
  const unread = known.some((p) => !reading.read[promptKey(p)]);
  return (
    <div
      className={`rounded-xl border border-l-4 bg-card p-4 sm:p-5 ${memberBorder(latest.userId)}`}
      data-session-id={latest.sessionId}
    >
      <div className={open ? "border-l border-border pl-4" : ""}>
        {visible.map((prompt, index) => (
          <PromptRow
            key={promptKey(prompt)}
            prompt={prompt}
            projectId={projectId}
            showIdentity={index === 0}
            onMemberOpen={reading.save}
            unread={open ? !reading.read[promptKey(prompt)] : unread}
            expanded={reading.expandedPrompts.includes(promptKey(prompt))}
            onExpand={() =>
              reading.setExpandedPrompts((previous) =>
                previous.includes(promptKey(prompt))
                  ? previous.filter((key) => key !== promptKey(prompt))
                  : [...previous, promptKey(prompt)],
              )
            }
            onOpen={() => {
              reading.markRead(known);
              reading.save();
            }}
          />
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted-foreground">
        <button
          aria-expanded={open}
          className="hover:text-foreground"
          onClick={() =>
            reading.setOpenSessions((previous) =>
              open
                ? previous.filter((id) => id !== latest.sessionId)
                : [...previous, latest.sessionId],
            )
          }
        >
          {open ? t("collapseSession") : t("conversation")}
        </button>
        {unread && (
          <button
            className="hover:text-foreground"
            onClick={() => reading.markRead(known)}
          >
            {t("markRead")}
          </button>
        )}
      </div>
      {open && detail.isPending && (
        <p className="text-muted-foreground mt-3 text-xs" role="status">
          {t("loading")}
        </p>
      )}
      {open && detail.isError && (
        <p role="alert" className="mt-3 text-sm">
          {t("loadError")}{" "}
          <button className="underline" onClick={() => detail.refetch()}>
            {t("retry")}
          </button>
        </p>
      )}
    </div>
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
            <AiKeyLink label={t("addKey")} />
          ) : (
            <AiButton
              pending={run.isPending}
              done={Boolean(result)}
              disabled={!hasPrompts || !key.data?.hasKey}
              label={result ? t("summarizeAgain") : t("summarize")}
              pendingLabel={t("summarizing")}
              onClick={() => run.mutate()}
            />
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
function ReadingDashboard({
  projectId,
  viewerId,
}: {
  projectId: string;
  viewerId: string;
}) {
  const t = useTranslations("promptOverview");
  const locale = useLocale() === "en" ? "en" : "vi";
  const reading = useReadingState(viewerId, projectId);
  const { days, member, q, unread } = reading.filters;
  const [search, setSearch] = useState(q);
  const [today] = useState(() => new Date());
  const [view, setView] = useState<"board" | "list">(() => {
    try {
      return localStorage.getItem(viewKey) === "list" ? "list" : "board";
    } catch {
      return "board";
    }
  });
  const changeView = (next: "board" | "list") => {
    setView(next);
    try {
      localStorage.setItem(viewKey, next);
    } catch {
      // Không lưu được thì chỉ nhớ trong lần xem này.
    }
  };
  const end = new Date(today);
  end.setHours(24, 0, 0, 0);
  const start = new Date(end.getTime() - days * 86_400_000);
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
    queryKey: ["project-prompts", viewerId, projectId, feedFilter],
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
  // Bảng theo người chỉ dùng khi chưa lọc; lọc người, tìm hay chưa đọc thì xem dòng thời gian.
  const board =
    view === "board" && !member && !q && !unread && members.length > 0;
  const groups = groupPrompts(prompts).filter(
    (group) =>
      !unread || group.items.some((prompt) => !reading.read[promptKey(prompt)]),
  );
  const pageCount = feed.data?.pages.length ?? 0;
  const { restorePosition, save } = reading;
  const loadingConversations = useIsFetching({
    queryKey: ["overview-session", viewerId, projectId],
  });
  const {
    isPending,
    isPlaceholderData,
    isError,
    isFetching,
    hasNextPage,
    fetchNextPage,
  } = feed;
  useEffect(() => {
    return restorePosition({
      ready: !isPending && !isPlaceholderData && !isError,
      pages: pageCount,
      hasNextPage,
      fetching: isFetching,
      loadingConversations,
      fetchNextPage,
    });
  }, [
    isPending,
    isPlaceholderData,
    isError,
    isFetching,
    hasNextPage,
    fetchNextPage,
    pageCount,
    loadingConversations,
    restorePosition,
  ]);
  return (
    <div className="flex w-full min-w-0 flex-col gap-5" onClickCapture={save}>
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          reading.changeFilters({ q: search.trim() });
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
          onChange={(event) =>
            reading.changeFilters({ member: event.target.value })
          }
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
          onChange={(event) =>
            reading.changeFilters({ days: Number(event.target.value) })
          }
        >
          {[1, 7, 30, 90].map((count) => (
            <option key={count} value={count}>
              {count === 1 ? t("today") : t("days", { count })}
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant={unread ? "secondary" : "ghost"}
          size="sm"
          aria-pressed={unread}
          onClick={() => reading.changeFilters({ unread: !unread })}
        >
          {t("unread")}
        </Button>
      </form>
      {members.length > 0 && (
        <nav
          aria-label={t("quickMembers")}
          className="-mt-2 flex min-w-0 gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <button
            type="button"
            aria-pressed={!member}
            onClick={() => reading.changeFilters({ member: "" })}
            className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium ${!member ? "border-primary/25 bg-primary/10 text-primary" : "border-transparent text-muted-foreground hover:bg-muted"}`}
          >
            {t("allMembers")}
          </button>
          {members
            .filter((person, index) => index < 6 || person.id === member)
            .map((person) => (
              <button
                key={person.id}
                type="button"
                aria-label={t("filterMember", { name: person.name })}
                aria-pressed={member === person.id}
                onClick={() => reading.changeFilters({ member: person.id })}
                className={`inline-flex shrink-0 items-center gap-2 rounded-xl border py-2 pr-4 pl-2 text-sm font-semibold ${member === person.id ? "border-primary/25 bg-primary/10 text-primary" : "border-border bg-card hover:bg-muted"}`}
              >
                <MemberAvatar id={person.id} name={person.name} small />
                <span className="max-w-40 truncate" title={person.name}>
                  {person.name}
                </span>
              </button>
            ))}
        </nav>
      )}
      {!unread && (
        <PromptSummary
          key={JSON.stringify(filter)}
          projectId={projectId}
          filter={filter}
          hasPrompts={prompts.length > 0}
        />
      )}
      <section aria-label={t("recent")}>
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{t("recent")}</h2>
          {!member && !q && !unread && (
            <div
              role="radiogroup"
              aria-label={t("view")}
              className="bg-muted inline-flex rounded-lg p-0.5"
            >
              {(["board", "list"] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  role="radio"
                  aria-checked={view === item}
                  onClick={() => changeView(item)}
                  className="text-muted-foreground aria-checked:bg-background aria-checked:text-foreground rounded-md px-3 py-1 text-xs font-medium aria-checked:shadow-sm"
                >
                  {t(item === "board" ? "byMember" : "byTime")}
                </button>
              ))}
            </div>
          )}
        </div>
        {board && (
          <MemberPromptBoard
            projectId={projectId}
            viewerId={viewerId}
            members={members}
            from={filter.from}
            to={filter.to}
            read={reading.read}
            onOpen={(prompt) => {
              reading.markRead([prompt]);
              reading.save();
            }}
            onMember={(id) => reading.changeFilters({ member: id })}
          />
        )}
        {!board && (
        <>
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
          groups.length === 0 && (
            <div className="py-12 text-center">
              <p className="text-muted-foreground text-sm">
                {unread
                  ? t(feed.hasNextPage ? "noUnreadLoaded" : "allRead")
                  : t("empty")}
              </p>
              <Button
                variant="ghost"
                size="sm"
                className="mt-2"
                onClick={() => {
                  if (unread) {
                    reading.changeFilters({ unread: false });
                    return;
                  }
                  reading.changeFilters({
                    days: 90,
                    member: "",
                    q: "",
                    unread: false,
                  });
                  setSearch("");
                }}
              >
                {t(unread ? "showAll" : "reset")}
              </Button>
            </div>
          )}
        <div className="space-y-3">
          {groups.map((group) => (
            <SessionPromptGroup
              key={group.id}
              items={group.items}
              projectId={projectId}
              viewerId={viewerId}
              reading={reading}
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
            {feed.isFetchingNextPage
              ? t("loading")
              : unread
                ? t("loadUnread")
                : t("loadMore")}
          </Button>
        )}
        </>
        )}
      </section>
    </div>
  );
}

const viewKey = "teamlens:prompt-view";
const subscribeHydration = () => () => {};
/** Lưu trữ trình duyệt chỉ được đọc sau hydration, tách theo tài khoản và project. */
export function OverviewDashboard({
  projectId,
  viewerId,
}: {
  projectId: string;
  viewerId: string;
}) {
  const mounted = useSyncExternalStore(
    subscribeHydration,
    () => true,
    () => false,
  );
  return mounted ? (
    <ReadingDashboard
      key={`${viewerId}:${projectId}`}
      projectId={projectId}
      viewerId={viewerId}
    />
  ) : (
    <Skeleton className="h-64 w-full" />
  );
}
