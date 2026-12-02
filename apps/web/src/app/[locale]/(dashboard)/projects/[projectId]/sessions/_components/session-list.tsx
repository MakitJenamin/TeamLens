"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { AlertCircleIcon, BotIcon, ChevronDownIcon, ChevronRightIcon, InboxIcon, SearchIcon, SearchXIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { Fragment, useEffect, useId, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Link } from "@/i18n/navigation";
import { api } from "@/lib/api/client";
import type { AgentKind, SessionPage, SessionSummary } from "@/lib/api/types";
import { sessionDuration, totalTokens } from "./format";

export const AGENT_KINDS: AgentKind[] = [
  "claude_code",
  "codex",
  "copilot_vscode",
  "copilot_cli",
  "antigravity",
  "hermes",
  "kilo_code",
  "kiro",
];
const PAGE_SIZE = 50;
/** Chờ người dùng ngừng gõ rồi mới tìm (Enter tìm ngay). */
const SEARCH_DEBOUNCE_MS = 300;
/** Khớp giới hạn `q` của API (1–200 ký tự sau trim). */
const SEARCH_MAX_LENGTH = 200;

export interface SnippetPart {
  text: string;
  highlight: boolean;
}

/**
 * Tách đoạn trích của API (từ khớp bao bởi «…») thành các phần thường và phần đánh dấu.
 * Chỉ tạo text node, không render HTML từ dữ liệu.
 */
export function splitSnippet(snippet: string): SnippetPart[] {
  const parts: SnippetPart[] = [];
  let last = 0;
  for (const m of snippet.matchAll(/«([^«»]*)»/g)) {
    if (m.index > last) parts.push({ text: snippet.slice(last, m.index), highlight: false });
    if (m[1]) parts.push({ text: m[1], highlight: true });
    last = m.index + m[0].length;
  }
  if (last < snippet.length) parts.push({ text: snippet.slice(last), highlight: false });
  return parts;
}

export interface MemberOption {
  id: string;
  name: string;
}

interface SessionFilters {
  agent: string;
  workType: string;
  userId: string;
  q: string;
  /** Ngày dạng yyyy-mm-dd theo giờ máy người xem. */
  from: string;
  to: string;
  includeSubagents: boolean;
}

/** Đầu hoặc cuối ngày theo giờ máy người xem, đổi sang ISO 8601 cho API. */
function dayBoundary(day: string, end: boolean): string {
  return new Date(`${day}T${end ? "23:59:59.999" : "00:00:00.000"}`).toISOString();
}

export const WORK_TYPES = ["bugfix", "feature", "refactor", "question", "ops", "docs", "test", "other"] as const;

function sessionsUrl(
  projectId: string,
  filters: SessionFilters,
  cursor?: string,
) {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
  if (filters.agent) params.set("agent", filters.agent);
  if (filters.workType) params.set("workType", filters.workType);
  if (filters.userId) params.set("userId", filters.userId);
  if (filters.q) params.set("q", filters.q);
  if (filters.from) params.set("from", dayBoundary(filters.from, false));
  if (filters.to) params.set("to", dayBoundary(filters.to, true));
  if (filters.includeSubagents) params.set("includeSubagents", "true");
  if (cursor) params.set("cursor", cursor);
  return `/projects/${projectId}/sessions?${params.toString()}`;
}

const selectClass =
  "border-input bg-background dark:bg-input/30 h-8 rounded-lg border px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** Bảng session của project, tìm full-text, lọc agent/người và "Tải thêm" theo cursor. */
export function SessionList({ projectId, members }: { projectId: string; members: MemberOption[] | null }) {
  const t = useTranslations("sessions");
  const [agent, setAgent] = useState("");
  const [workType, setWorkType] = useState("");
  const [userId, setUserId] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [q, setQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [includeSubagents, setIncludeSubagents] = useState(false);
  const fromId = useId();
  const toId = useId();
  const agentId = useId();
  const workTypeId = useId();
  const userSelectId = useId();
  const searchId = useId();

  useEffect(() => {
    const next = searchInput.trim();
    if (next === q) return;
    const timer = setTimeout(() => setQ(next), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput, q]);

  const filters: SessionFilters = { agent, workType, userId, q, from, to, includeSubagents };

  const query = useInfiniteQuery({
    queryKey: ["sessions", projectId, filters],
    queryFn: ({ pageParam }) => api.get<SessionPage>(sessionsUrl(projectId, filters, pageParam)),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  const sessions = query.data?.pages.flatMap((p) => p.items) ?? [];
  const nextPageError = query.isFetchNextPageError ? query.error : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <form
          role="search"
          className="flex min-w-56 flex-1 flex-col gap-1 sm:max-w-sm"
          onSubmit={(e) => {
            e.preventDefault();
            setQ(searchInput.trim());
          }}
        >
          <label htmlFor={searchId} className="text-muted-foreground text-xs font-medium">
            {t("list.filters.search")}
          </label>
          <div className="relative">
            <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2" />
            <Input
              id={searchId}
              type="search"
              className="pl-8"
              value={searchInput}
              maxLength={SEARCH_MAX_LENGTH}
              placeholder={t("list.filters.searchPlaceholder")}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
        </form>
        <div className="flex flex-col gap-1">
          <label htmlFor={agentId} className="text-muted-foreground text-xs font-medium">
            {t("list.filters.agent")}
          </label>
          <select id={agentId} className={selectClass} value={agent} onChange={(e) => setAgent(e.target.value)}>
            <option value="">{t("list.filters.allAgents")}</option>
            {AGENT_KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {t(`agents.${kind}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={workTypeId} className="text-muted-foreground text-xs font-medium">
            {t("list.filters.workType")}
          </label>
          <select id={workTypeId} className={selectClass} value={workType} onChange={(e) => setWorkType(e.target.value)}>
            <option value="">{t("list.filters.allWorkTypes")}</option>
            {WORK_TYPES.map((type) => (
              <option key={type} value={type}>
                {t(`workTypes.${type}`)}
              </option>
            ))}
          </select>
        </div>
        {members && members.length > 0 && (
          <div className="flex flex-col gap-1">
            <label htmlFor={userSelectId} className="text-muted-foreground text-xs font-medium">
              {t("list.filters.user")}
            </label>
            <select id={userSelectId} className={selectClass} value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">{t("list.filters.allUsers")}</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex flex-col gap-1">
          <label htmlFor={fromId} className="text-muted-foreground text-xs font-medium">
            {t("list.filters.from")}
          </label>
          <Input id={fromId} type="date" className="w-fit" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={toId} className="text-muted-foreground text-xs font-medium">
            {t("list.filters.to")}
          </label>
          <Input id={toId} type="date" className="w-fit" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
        </div>
        <label className="flex h-8 items-center gap-2 text-sm">
          <input type="checkbox" checked={includeSubagents} onChange={(e) => setIncludeSubagents(e.target.checked)} />
          {t("list.filters.includeSubagents")}
        </label>
      </div>

      {query.isPending ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : query.isError ? (
        <Alert variant="destructive">
          <AlertCircleIcon />
          <AlertTitle>{t("list.errorTitle")}</AlertTitle>
          <AlertDescription>{query.error.message}</AlertDescription>
        </Alert>
      ) : sessions.length === 0 && (q || agent || workType || userId || from || to) ? (
        <Card className="border-dashed">
          <CardContent className="text-muted-foreground flex flex-col items-center gap-2 py-12 text-center text-sm">
            <SearchXIcon className="size-6" />
            <span className="text-foreground font-medium">{t("list.noResultsTitle")}</span>
          </CardContent>
        </Card>
      ) : sessions.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="text-muted-foreground flex flex-col items-center gap-2 py-12 text-center text-sm">
            <InboxIcon className="size-6" />
            <span className="text-foreground font-medium">{t("list.emptyTitle")}</span>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* Đang tìm kiếm thì không gộp: mọi kết quả khớp phải thấy được. */}
          <SessionTable projectId={projectId} sessions={sessions} groupAuto={!q} />
          {query.hasNextPage && (
            <div className="flex justify-center">
              <Button variant="outline" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}>
                {query.isFetchingNextPage ? t("list.loadingMore") : t("list.loadMore")}
              </Button>
            </div>
          )}
          {nextPageError && (
            <p role="alert" className="text-destructive text-center text-sm">
              {nextPageError.message}
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Model của session do công cụ tự mở để duyệt thay đổi, không phải người gõ. */
const AUTO_REVIEW_MODEL = "codex-auto-review";
const COLUMN_COUNT = 7;

function SessionTable({
  projectId,
  sessions,
  groupAuto,
}: {
  projectId: string;
  sessions: SessionSummary[];
  groupAuto: boolean;
}) {
  const t = useTranslations("sessions");
  const format = useFormatter();
  const [showAuto, setShowAuto] = useState(false);
  const isAuto = (s: SessionSummary) => groupAuto && s.model === AUTO_REVIEW_MODEL;
  const auto = sessions.filter(isAuto);
  const days: { day: string; items: SessionSummary[] }[] = [];
  for (const session of sessions.filter((s) => !isAuto(s))) {
    const day = format.dateTime(new Date(session.startedAt), { dateStyle: "full" });
    const last = days.at(-1);
    if (last?.day === day) last.items.push(session);
    else days.push({ day, items: [session] });
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{t("list.columns.startedAt")}</TableHead>
          <TableHead>{t("list.columns.user")}</TableHead>
          <TableHead className="hidden sm:table-cell">{t("list.columns.agent")}</TableHead>
          <TableHead className="hidden md:table-cell">{t("list.columns.workType")}</TableHead>
          <TableHead className="hidden lg:table-cell">{t("list.columns.branch")}</TableHead>
          <TableHead className="text-right">{t("list.columns.turns")}</TableHead>
          <TableHead className="hidden text-right sm:table-cell">{t("list.columns.tokens")}</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {days.map((group) => (
          <Fragment key={group.day}>
            <TableRow className="bg-muted/50 hover:bg-muted/50">
              <TableCell colSpan={COLUMN_COUNT} className="text-muted-foreground py-1.5 text-xs font-medium">
                {group.day}
              </TableCell>
            </TableRow>
            {group.items.map((s) => (
              <SessionRow key={s.id} projectId={projectId} session={s} />
            ))}
          </Fragment>
        ))}
        {auto.length > 0 && (
          <>
            <TableRow className="bg-muted/50">
              <TableCell colSpan={COLUMN_COUNT} className="py-1.5">
                <button
                  type="button"
                  className="flex items-center gap-1 text-sm font-medium"
                  aria-expanded={showAuto}
                  onClick={() => setShowAuto((v) => !v)}
                >
                  {showAuto ? <ChevronDownIcon className="size-4" /> : <ChevronRightIcon className="size-4" />}
                  {t("list.autoGroup", { count: auto.length })}
                </button>
              </TableCell>
            </TableRow>
            {showAuto && auto.map((s) => <SessionRow key={s.id} projectId={projectId} session={s} showDate />)}
          </>
        )}
      </TableBody>
    </Table>
  );
}

function SessionRow({
  projectId,
  session: s,
  showDate = false,
}: {
  projectId: string;
  session: SessionSummary;
  /** Dòng nằm ngoài nhóm ngày thì hiện cả ngày. */
  showDate?: boolean;
}) {
  const t = useTranslations("sessions");
  const format = useFormatter();
  const duration = sessionDuration(s);
  const started = new Date(s.startedAt);
  const full = format.dateTime(started, { dateStyle: "short", timeStyle: "short" });
  const durationText = duration ? t(`duration.${duration.key}`, duration.values) : t("list.running");

  return (
    <TableRow>
      <TableCell className="max-w-96 align-top whitespace-normal">
        <Link
          href={`/projects/${projectId}/sessions/${s.id}`}
          className="font-medium underline-offset-4 hover:underline"
          aria-label={full}
        >
          {showDate ? full : format.dateTime(started, { timeStyle: "short" })}
        </Link>
        <span className="text-muted-foreground ml-2 text-xs" title={t("list.columns.duration")}>
          {durationText}
        </span>
        <p className="text-muted-foreground line-clamp-2 text-xs break-words">{s.title ?? t("list.untitled")}</p>
        {s.match && (
          <Link
            href={`/projects/${projectId}/sessions/${s.id}#turn-${s.match.turnSeq}`}
            className="hover:bg-muted mt-1 block rounded text-xs break-words"
          >
            <span className="text-muted-foreground">{t("list.matchTurn", { seq: s.match.turnSeq })} </span>
            <SnippetText snippet={s.match.snippet} />
          </Link>
        )}
        {/* Màn hình hẹp ẩn bớt cột, nên gộp các giá trị đó vào đây. */}
        <p className="text-muted-foreground mt-1 text-xs md:hidden">
          {[
            t(`agents.${s.agent}`),
            s.workType ? t(`workTypes.${s.workType}`) : null,
            `${format.number(totalTokens(s.usage), { notation: "compact" })} token`,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {s.childCount > 0 && (
          <Badge variant="outline" className="mt-1">
            <BotIcon />
            {t("list.children", { count: s.childCount })}
          </Badge>
        )}
      </TableCell>
      <TableCell className="align-top">{s.user.name}</TableCell>
      <TableCell className="hidden align-top sm:table-cell">
        <Badge variant="secondary">{t(`agents.${s.agent}`)}</Badge>
        <span className="text-muted-foreground mt-1 block font-mono text-xs">{s.model ?? "—"}</span>
      </TableCell>
      <TableCell className="hidden align-top md:table-cell">
        {s.workType ? <Badge variant="outline">{t(`workTypes.${s.workType}`)}</Badge> : <span className="text-muted-foreground">—</span>}
      </TableCell>
      <TableCell className="hidden max-w-56 align-top lg:table-cell">
        <span className="block truncate font-mono text-xs" title={s.repoRemote}>
          {s.branch ?? "—"}
        </span>
      </TableCell>
      <TableCell className="text-right align-top tabular-nums">{s.turnCount}</TableCell>
      <TableCell
        className="hidden text-right align-top tabular-nums sm:table-cell"
        title={t("list.tokensDetail", {
          input: format.number(s.usage.input),
          output: format.number(s.usage.output),
          cacheRead: format.number(s.usage.cacheRead),
          cacheWrite: format.number(s.usage.cacheWrite),
        })}
      >
        {format.number(totalTokens(s.usage), { notation: "compact" })}
      </TableCell>
    </TableRow>
  );
}

/** Đoạn trích có từ khớp đánh dấu bằng `<mark>`; toàn bộ là text node, không render HTML từ API. */
function SnippetText({ snippet }: { snippet: string }) {
  return (
    <span>
      {splitSnippet(snippet).map((part, i) =>
        part.highlight ? (
          <mark key={i} className="rounded-sm bg-yellow-200 px-0.5 text-inherit dark:bg-yellow-500/40">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </span>
  );
}
