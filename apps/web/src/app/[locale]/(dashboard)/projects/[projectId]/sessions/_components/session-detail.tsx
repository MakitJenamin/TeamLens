"use client";

import { useQuery } from "@tanstack/react-query";
import type { SessionChild, SessionNote } from "@teamlens/schema";
import {
  ArrowLeftIcon,
  BotIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  FlagIcon,
  ScissorsIcon,
  ZapOffIcon,
} from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { api } from "@/lib/api/client";
import type { SessionDetail, SessionTurn } from "@/lib/api/types";
import { placeChildSessions } from "./child-sessions";
import { DiffView } from "./diff-view";
import {
  FindingExplain,
  AiActions,
  hasOutcomePanel,
  SessionOutcomePanel,
  SessionSummaryPanel,
  useSessionAiActions,
} from "./session-ai";
import { parseFindings, sessionDuration, summarizeToolInput, type SessionFinding, totalTokens } from "./format";
import { groupNotes, type NoteViewer, TurnNotes, useSessionNotes } from "./session-notes";
import { SessionRhythm } from "./session-rhythm";
import {
  countKinds,
  EMPTY_FILTER,
  filterTurns,
  type TimelineFilter,
  writeFilterUrl,
} from "./timeline-filter";
import { PromptHighlights, TimelineFilterBar } from "./timeline-filter-bar";
import { TimelinePager, TURNS_PER_PAGE, useTimelinePage } from "./timeline-pages";
import { useRuleName } from "@/lib/use-rule-name";

/**
 * Finding của session (API của Người 2, contract M1.9). Lỗi, 404 hay dạng lạ đều trả null để ẩn khu vực,
 * không làm hỏng trang.
 */
function useSessionFindings(sessionId: string) {
  return useQuery({
    queryKey: ["sessions", sessionId, "findings"],
    queryFn: async () => {
      try {
        return parseFindings(await api.get<unknown>(`/sessions/${sessionId}/findings`));
      } catch {
        return null;
      }
    },
    retry: false,
    staleTime: 60_000,
  });
}

/** Chi tiết session con khi mở khối lồng trong session cha. */
function useChildSession(sessionId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["sessions", sessionId],
    queryFn: () => api.get<SessionDetail>(`/sessions/${sessionId}`),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}

/** Thông tin để gắn ghi chú vào turn; null với session con lồng trong trang cha (ghi chú xem ở trang riêng). */
interface NotesContext {
  sessionId: string;
  viewer: NoteViewer | null;
  byTurn: Map<number | null, SessionNote[]>;
}

export function SessionDetailView({
  session,
  viewer = null,
  initialPage,
  initialFilter = EMPTY_FILTER,
}: {
  session: SessionDetail;
  viewer?: NoteViewer | null;
  /** `?page` của URL lúc tải trang (trang dòng thời gian). */
  initialPage?: string;
  /** `?kind` và `?q` của URL lúc tải trang. */
  initialFilter?: TimelineFilter;
}) {
  const t = useTranslations("sessions");
  const findings = useSessionFindings(session.id).data ?? null;
  const ai = useSessionAiActions(session.id);
  const findingsByTurn = new Map<number, SessionFinding[]>();
  for (const f of findings ?? []) {
    if (f.turnSeq === null) continue;
    findingsByTurn.set(f.turnSeq, [...(findingsByTurn.get(f.turnSeq) ?? []), f]);
  }
  const notesQuery = useSessionNotes(session.id);
  const notes: NotesContext = {
    sessionId: session.id,
    viewer,
    byTurn: groupNotes(notesQuery.data?.items ?? []),
  };
  const placement = placeChildSessions(session.turns, session.children);
  const sessionNotes = notes.byTurn.get(null) ?? [];

  const [filter, setFilter] = useState(initialFilter);
  const flagged: ReadonlySet<number> = new Set(findingsByTurn.keys());
  const noted: ReadonlySet<number> = new Set([...notes.byTurn.keys()].filter((seq): seq is number => seq !== null));
  const counts = countKinds(session.turns, flagged, noted);
  const visibleTurns = filterTurns(session.turns, filter, flagged, noted);
  const seqs = visibleTurns.map((turn) => turn.seq);
  // Effect `#turn-N` phụ thuộc vào chuỗi này, không phụ thuộc mảng `seqs` (mảng mới mỗi lần render làm
  // effect chạy lại, đặt lệnh cuộn mới và render không dừng, trang không cuộn được).
  const seqKey = seqs.join(",");
  const pages = useTimelinePage(seqs, initialPage);
  const pageTurns = visibleTurns.slice((pages.page - 1) * TURNS_PER_PAGE, pages.page * TURNS_PER_PAGE);
  const changePage = (next: number) => pages.goTo(next, "timeline-heading");
  const changeFilter = (next: TimelineFilter) => {
    setFilter(next);
    writeFilterUrl(next);
    pages.reset();
  };

  // Link `#turn-N` tới lượt đang bị lọc ẩn: bỏ lọc để lượt hiện ra.
  useEffect(() => {
    const all = new Set(session.turns.map((turn) => turn.seq));
    const visible = new Set(seqKey ? seqKey.split(",").map(Number) : []);
    const reveal = () => {
      const match = /^#turn-(\d+)$/.exec(window.location.hash);
      const seq = match ? Number(match[1]) : null;
      if (seq !== null && all.has(seq) && !visible.has(seq)) {
        setFilter(EMPTY_FILTER);
        writeFilterUrl(EMPTY_FILTER);
      }
    };
    const first = window.setTimeout(reveal, 0);
    window.addEventListener("hashchange", reveal);
    return () => {
      window.clearTimeout(first);
      window.removeEventListener("hashchange", reveal);
    };
  }, [session.turns, seqKey]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 w-fit"
          nativeButton={false}
          render={<Link href={`/projects/${session.projectId}/sessions`} />}
        >
          <ArrowLeftIcon data-icon="inline-start" />
          {t("detail.back")}
        </Button>
        <h1
          className="line-clamp-2 text-xl font-semibold tracking-tight break-words sm:text-2xl"
          title={session.title ?? undefined}
        >
          {session.title ?? t("detail.untitled")}
        </h1>
      </div>

      <div className={`grid items-start gap-6 ${hasOutcomePanel(ai) ? "lg:grid-cols-[minmax(0,1fr)_22rem]" : ""}`}>
        {/* Cột trái: thông tin session rồi tóm tắt AI; cột phải: đồng hồ kết quả. */}
        <div className="flex min-w-0 flex-col gap-6">
          <SessionSummaryStrip
            session={session}
            findingCount={findings?.length ?? null}
            flagged={new Set(findingsByTurn.keys())}
            actions={<AiActions ai={ai} />}
          />
          <SessionSummaryPanel ai={ai} />
        </div>
        <SessionOutcomePanel ai={ai} />
      </div>

      {findings && <FindingsPanel sessionId={session.id} findings={findings} />}

      <section className="flex flex-col gap-3" aria-labelledby="timeline-heading">
        <h2 id="timeline-heading" className="scroll-mt-16 text-lg font-semibold">
          {t("detail.timeline")}
        </h2>
        {session.turns.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("detail.noTurns")}</p>
        ) : (
          <>
            <PromptHighlights turns={session.turns} />
            <TimelineFilterBar
              filter={filter}
              counts={counts}
              shown={visibleTurns.length}
              total={session.turns.length}
              onChange={changeFilter}
            />
            <TimelinePager page={pages.page} count={pages.count} total={visibleTurns.length} onChange={changePage} />
            <TurnTimeline
              projectId={session.projectId}
              turns={pageTurns}
              findingsByTurn={findingsByTurn}
              childrenByTurn={placement.byTurn}
              notes={notes}
            />
            <TimelinePager page={pages.page} count={pages.count} total={visibleTurns.length} onChange={changePage} />
          </>
        )}
      </section>

      {placement.unplaced.length > 0 && (
        <section id="child-sessions" className="flex scroll-mt-16 flex-col gap-3" aria-labelledby="children-heading">
          <h2 id="children-heading" className="text-lg font-semibold">
            {t("detail.childrenSection")}
          </h2>
          {placement.unplaced.map((child) => (
            <ChildSessionBlock key={child.id} child={child} projectId={session.projectId} />
          ))}
        </section>
      )}

      {(sessionNotes.length > 0 || viewer?.isLeader) && (
        <Card>
          <CardHeader>
            <CardTitle>{t("notes.sessionTitle")}</CardTitle>
          </CardHeader>
          <CardContent>
            <TurnNotes sessionId={session.id} turnSeq={null} notes={sessionNotes} viewer={viewer} />
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function MetaRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-sm break-words">{children}</dd>
    </div>
  );
}

/**
 * Điều cần biết trước khi đọc session: ai, agent nào, lúc nào, tốn bao nhiêu, có mấy vấn đề, và dải nhịp.
 * Các trường còn lại nằm trong "Thông tin kỹ thuật".
 */
function SessionSummaryStrip({
  session,
  findingCount,
  flagged,
  actions,
}: {
  session: SessionDetail;
  findingCount: number | null;
  flagged: ReadonlySet<number>;
  /** Thanh nút AI, nằm cuối thẻ. */
  actions?: React.ReactNode;
}) {
  const t = useTranslations("sessions");
  const format = useFormatter();
  const duration = sessionDuration(session);
  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <dl className="flex flex-wrap gap-x-8 gap-y-3">
          <MetaRow label={t("detail.meta.user")}>{session.user.name}</MetaRow>
          <MetaRow label={t("detail.meta.agent")}>{t(`agents.${session.agent}`)}</MetaRow>
          <MetaRow label={t("detail.meta.startedAt")}>
            {format.dateTime(new Date(session.startedAt), { dateStyle: "medium", timeStyle: "short" })}
          </MetaRow>
          <MetaRow label={t("detail.meta.duration")}>
            {duration ? t(`duration.${duration.key}`, duration.values) : t("list.running")}
          </MetaRow>
          <MetaRow label={t("detail.meta.turns")}>{format.number(session.turnCount)}</MetaRow>
          <MetaRow label={t("list.columns.tokens")}>
            {format.number(totalTokens(session.usage), { notation: "compact" })}
          </MetaRow>
          {findingCount !== null && (
            <MetaRow label={t("detail.findingCount")}>
              <span className={findingCount > 0 ? "text-destructive font-semibold" : ""}>{findingCount}</span>
            </MetaRow>
          )}
          {session.permissionMode === "bypass" && (
            <MetaRow label={t("detail.meta.permissionMode")}>
              <span className="text-destructive font-medium">{t("permissionModes.bypass")}</span>
            </MetaRow>
          )}
        </dl>
        <SessionRhythm turns={session.turns} flagged={flagged} />
        <details>
          <summary className="cursor-pointer text-sm font-medium">{t("detail.technical")}</summary>
          <div className="mt-3">
            <SessionMeta session={session} />
          </div>
        </details>
        {actions && <div className="border-t pt-4 empty:hidden">{actions}</div>}
      </CardContent>
    </Card>
  );
}

function SessionMeta({ session }: { session: SessionDetail }) {
  const t = useTranslations("sessions");
  const format = useFormatter();
  const tokens = session.usage;

  return (
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <MetaRow label={t("detail.meta.agent")}>
            {t(`agents.${session.agent}`)}
            {session.agentVersion && <span className="text-muted-foreground"> {session.agentVersion}</span>}
          </MetaRow>
          <MetaRow label={t("detail.meta.workType")}>
            {session.workType ? t(`workTypes.${session.workType}`) : <span className="text-muted-foreground">—</span>}
          </MetaRow>
          <MetaRow label={t("detail.meta.model")}>
            <span className="font-mono text-xs">{session.model ?? "—"}</span>
          </MetaRow>
          <MetaRow label={t("detail.meta.repo")}>
            <span className="font-mono text-xs">{session.repoRemote}</span>
          </MetaRow>
          <MetaRow label={t("detail.meta.branch")}>
            <span className="font-mono text-xs">{session.branch ?? "—"}</span>
          </MetaRow>
          <MetaRow label={t("detail.meta.cwd")}>
            <span className="font-mono text-xs">
              {session.cwdRelative === null ? "—" : session.cwdRelative || t("detail.meta.cwdRoot")}
            </span>
          </MetaRow>
          <MetaRow label={t("detail.meta.tokens")}>
            {t("list.tokensDetail", {
              input: format.number(tokens.input),
              output: format.number(tokens.output),
              cacheRead: format.number(tokens.cacheRead),
              cacheWrite: format.number(tokens.cacheWrite),
            })}
          </MetaRow>
          {session.device && <MetaRow label={t("detail.meta.device")}>{session.device.name}</MetaRow>}
          {session.permissionMode && (
            <MetaRow label={t("detail.meta.permissionMode")}>
              <span className={session.permissionMode === "bypass" ? "text-destructive font-medium" : ""}>
                {t(`permissionModes.${session.permissionMode}`)}
              </span>
            </MetaRow>
          )}
          {session.instructionFiles && (
            <MetaRow label={t("detail.meta.instructionFiles")}>
              {session.instructionFiles.length === 0 ? (
                t("detail.meta.noInstructionFiles")
              ) : (
                <ul className="flex flex-col gap-0.5">
                  {session.instructionFiles.map((f) => (
                    <li key={f.path} className="font-mono text-xs">
                      {f.path}{" "}
                      <span className="text-muted-foreground">({t("detail.meta.bytes", { bytes: format.number(f.bytes) })})</span>
                    </li>
                  ))}
                </ul>
              )}
            </MetaRow>
          )}
          {session.parentSessionId && (
            <MetaRow label={t("detail.meta.parent")}>
              <Link
                href={`/projects/${session.projectId}/sessions/${session.parentSessionId}`}
                className="underline underline-offset-4"
              >
                {t("detail.openParent")}
              </Link>
            </MetaRow>
          )}
          {session.children.length > 0 && (
            <MetaRow label={t("detail.meta.children")}>
              <ul className="flex flex-col gap-0.5">
                {session.children.map(({ id }, index) => (
                  <li key={id}>
                    <Link
                      href={`/projects/${session.projectId}/sessions/${id}`}
                      className="underline underline-offset-4"
                    >
                      {t("detail.openChild", { index: index + 1 })}
                    </Link>
                  </li>
                ))}
              </ul>
            </MetaRow>
          )}
        </dl>
  );
}

/** Mức độ dạng chữ: nặng thì đỏ, còn lại xám. */
function SeverityLabel({ severity }: { severity: string }) {
  const t = useTranslations("sessions.findings");
  const key = `severity.${severity}`;
  const danger = severity === "high" || severity === "critical";
  return (
    <span className={`shrink-0 font-medium ${danger ? "text-destructive" : "text-foreground"}`}>
      {t.has(key) ? t(key) : severity}
    </span>
  );
}

function FindingsPanel({ sessionId, findings }: { sessionId: string; findings: SessionFinding[] }) {
  const t = useTranslations("sessions.findings");
  const ruleName = useRuleName();
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        {findings.length === 0 ? (
          <p className="text-muted-foreground text-sm">{t("empty")}</p>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {findings.map((f) => (
              <li key={f.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
                <SeverityLabel severity={f.severity} />
                <span className="font-medium">{ruleName(f.ruleId)}</span>
                <span className="text-muted-foreground min-w-0 flex-1 break-words">{f.message}</span>
                {f.turnSeq !== null && (
                  <a
                    href={`#turn-${f.turnSeq}`}
                    className="text-muted-foreground hover:text-foreground text-xs underline underline-offset-4"
                  >
                    {t("turn", { seq: f.turnSeq })}
                  </a>
                )}
                <FindingExplain sessionId={sessionId} findingId={f.id} />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/** Văn bản thô giữ xuống dòng (không render HTML từ nội dung session). */
function PlainText({ text }: { text: string }) {
  return <div className="text-sm leading-relaxed break-words whitespace-pre-wrap">{text}</div>;
}

function OutputBlock({ output }: { output: NonNullable<SessionTurn["output"]> }) {
  const t = useTranslations("sessions.detail");
  const format = useFormatter();
  return (
    <div className="flex flex-col gap-1">
      <pre className="bg-muted max-h-80 overflow-auto rounded-md p-3 font-mono text-xs whitespace-pre-wrap break-words">
        {output.text}
      </pre>
      {output.truncated && (
        <p className="text-muted-foreground flex items-center gap-1 text-xs">
          <ScissorsIcon className="size-3.5" />
          {output.originalBytes !== null
            ? t("truncatedBytes", { bytes: format.number(output.originalBytes) })
            : t("truncated")}
        </p>
      )}
    </div>
  );
}

/** Trả lời dài của agent: chỉ hiện vài dòng đầu, bấm để mở hết. */
function ClampedText({ text }: { text: string }) {
  const t = useTranslations("sessions.detail");
  const [open, setOpen] = useState(false);
  const long = text.length > 320 || text.split("\n").length > 4;
  return (
    <div className="flex flex-col items-start gap-0.5">
      <div
        className={`text-sm leading-relaxed break-words whitespace-pre-wrap ${long && !open ? "line-clamp-3" : ""}`}
      >
        {text}
      </div>
      {long && (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground text-xs underline-offset-4 hover:underline"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? t("hideDetails") : t("showMore")}
        </button>
      )}
    </div>
  );
}

/**
 * Tool call (kèm tool result ghép ngay sau nó): một dòng gọn gồm tên tool và tóm tắt input,
 * bấm để xem input/output.
 */
function ToolTurnBody({ turn, result, badges }: { turn: SessionTurn; result?: SessionTurn; badges?: React.ReactNode }) {
  const t = useTranslations("sessions.detail");
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const tool = turn.tool;
  const summary = summarizeToolInput(tool?.input ?? null);
  const hasDetails = Boolean(tool?.input || turn.output || turn.text || result?.output || result?.text);
  const failed = tool?.status === "error" || result?.tool?.status === "error";
  const truncated = turn.output?.truncated || result?.output?.truncated;
  const outputs = [turn.output, result?.output].filter((o): o is NonNullable<SessionTurn["output"]> => Boolean(o));

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-w-0 items-center gap-2">
        {hasDetails ? (
          <button
            type="button"
            className="hover:bg-muted -ml-1 flex shrink-0 items-center gap-1 rounded px-1 text-left"
            aria-expanded={open}
            aria-controls={contentId}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <ChevronDownIcon className="size-3.5 shrink-0" /> : <ChevronRightIcon className="size-3.5 shrink-0" />}
            <span className="font-mono text-xs font-medium">{tool?.name ?? "?"}</span>
            <span className="sr-only">{open ? t("hideDetails") : t("showDetails")}</span>
          </button>
        ) : (
          <span className="shrink-0 font-mono text-xs font-medium">{tool?.name ?? "?"}</span>
        )}
        {summary && <span className="min-w-0 truncate font-mono text-xs opacity-70">{summary}</span>}
        {failed && <span className="text-destructive text-xs font-medium">{t("toolError")}</span>}
        {truncated && !open && <ScissorsIcon className="size-3.5 shrink-0" aria-label={t("truncated")} />}
        {badges}
      </div>
      {open && (
        <div id={contentId} className="text-foreground flex flex-col gap-2">
          {turn.text && <PlainText text={turn.text} />}
          {tool?.input && (
            <div className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs font-medium">{t("input")}</span>
              <pre className="bg-muted max-h-80 overflow-auto rounded-md p-3 font-mono text-xs whitespace-pre-wrap break-words">
                {JSON.stringify(tool.input, null, 2)}
              </pre>
            </div>
          )}
          {result?.text && <PlainText text={result.text} />}
          {outputs.map((output, i) => (
            <div key={i} className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs font-medium">{t("output")}</span>
              <OutputBlock output={output} />
            </div>
          ))}
        </div>
      )}
      {turn.diff && <DiffView diff={turn.diff} />}
      {result?.diff && <DiffView diff={result.diff} />}
    </div>
  );
}

/** Danh sách turn; session con ghép được thì lồng ngay dưới turn tool đã sinh ra nó. */
function TurnTimeline({
  projectId,
  turns,
  findingsByTurn,
  childrenByTurn,
  notes,
}: {
  projectId: string;
  turns: SessionTurn[];
  findingsByTurn?: Map<number, SessionFinding[]>;
  childrenByTurn: Map<number, SessionChild[]>;
  notes: NotesContext | null;
}) {
  return (
    <ol className="flex flex-col gap-1">
      {pairToolResults(turns).map(({ turn, result }) => (
        <li key={turn.seq} className={isPrompt(turn) ? "mt-4 mb-1 first:mt-0" : ""}>
          <TurnItem
            turn={turn}
            result={result}
            findings={[
              ...(findingsByTurn?.get(turn.seq) ?? []),
              ...(result ? (findingsByTurn?.get(result.seq) ?? []) : []),
            ]}
            footer={
              <>
                {footerOf(turn, true)}
                {/* Kết quả tool gộp vào dòng gọi tool; chỉ hiện ghi chú của nó khi đã có. */}
                {result && footerOf(result, false)}
              </>
            }
          />
        </li>
      ))}
    </ol>
  );

  function footerOf(turn: SessionTurn, canAdd: boolean) {
    const turnNotes = notes?.byTurn.get(turn.seq) ?? [];
    return (
      <>
        {(childrenByTurn.get(turn.seq) ?? []).map((child) => (
          <ChildSessionBlock key={child.id} child={child} projectId={projectId} />
        ))}
        {notes && (canAdd || turnNotes.length > 0) && (
          <TurnNotes sessionId={notes.sessionId} turnSeq={turn.seq} notes={turnNotes} viewer={notes.viewer} />
        )}
      </>
    );
  }
}

/** Ghép mỗi `tool_result` vào `tool_call` ngay trước nó (cùng tool) để đọc một lần. */
function pairToolResults(turns: SessionTurn[]): { turn: SessionTurn; result?: SessionTurn }[] {
  const rows: { turn: SessionTurn; result?: SessionTurn }[] = [];
  for (const turn of turns) {
    const last = rows.at(-1);
    if (
      turn.kind === "tool_result" &&
      last &&
      !last.result &&
      last.turn.kind === "tool_call" &&
      last.turn.tool?.name === turn.tool?.name
    )
      last.result = turn;
    else rows.push({ turn });
  }
  return rows;
}

/** Session con (subagent) lồng trong session cha: thu gọn mặc định, mở thì tải turn của session con. */
export function ChildSessionBlock({ child, projectId }: { child: SessionChild; projectId: string }) {
  const t = useTranslations("sessions.detail");
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const detail = useChildSession(child.id, open);
  const placement = detail.data ? placeChildSessions(detail.data.turns, detail.data.children) : null;

  return (
    <div className="bg-muted/30 text-foreground mt-2 rounded-lg border" data-testid="child-session">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <button
          type="button"
          className="hover:bg-background/60 -ml-1 flex min-w-0 flex-1 items-center gap-1.5 rounded px-1 text-left"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? <ChevronDownIcon className="size-4 shrink-0" /> : <ChevronRightIcon className="size-4 shrink-0" />}
          <BotIcon className="text-muted-foreground size-4 shrink-0" aria-hidden />
          <span className="shrink-0 text-xs font-medium">{t("childLabel")}</span>
          <span className="min-w-0 truncate text-sm">{child.title ?? t("untitled")}</span>
        </button>
        <span className="text-muted-foreground text-xs">{t("childTurns", { count: child.turnCount })}</span>
        <Link
          href={`/projects/${projectId}/sessions/${child.id}`}
          className="text-muted-foreground hover:text-foreground flex items-center gap-1 text-xs underline underline-offset-4"
        >
          {t("openChildPage")}
          <ExternalLinkIcon className="size-3" aria-hidden />
        </Link>
      </div>
      {open && (
        <div id={contentId} className="border-t p-2 sm:p-3">
          {detail.isPending ? (
            <p className="text-muted-foreground text-sm">{t("childLoading")}</p>
          ) : detail.isError || !detail.data || !placement ? (
            <p className="text-destructive text-sm">{t("childError")}</p>
          ) : detail.data.turns.length === 0 ? (
            <p className="text-muted-foreground text-sm">{t("noTurns")}</p>
          ) : (
            <>
              {/* Lồng trong trang cha chỉ hiện trang đầu; xem hết ở trang riêng (có phân trang). */}
              <TurnTimeline
                projectId={projectId}
                turns={detail.data.turns.slice(0, TURNS_PER_PAGE)}
                childrenByTurn={placement.byTurn}
                notes={null}
              />
              {detail.data.turns.length > TURNS_PER_PAGE && (
                <p className="text-muted-foreground mt-3 flex flex-wrap items-center gap-2 text-sm">
                  {t("childMore", { count: detail.data.turns.length - TURNS_PER_PAGE })}
                  <Link
                    href={`/projects/${projectId}/sessions/${child.id}`}
                    className="text-foreground flex items-center gap-1 underline underline-offset-4"
                  >
                    {t("openChildPage")}
                    <ExternalLinkIcon className="size-3" aria-hidden />
                  </Link>
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function isPrompt(turn: SessionTurn): boolean {
  return turn.role === "user" && turn.kind === "prompt";
}

/**
 * Một lượt. Prompt của người dùng là khối nổi bật; trả lời, tool, hệ thống của agent hiện nhạt và gọn
 * (thụt vào, chữ mờ, không khung). Model, token, giờ của agent nằm trong tooltip.
 */
export function TurnItem({
  turn,
  result,
  findings = [],
  footer,
}: {
  turn: SessionTurn;
  /** Kết quả tool ghép vào lượt gọi tool này. */
  result?: SessionTurn;
  findings?: SessionFinding[];
  footer?: React.ReactNode;
}) {
  const t = useTranslations("sessions");
  const format = useFormatter();
  const isTool = turn.kind === "tool_call" || turn.kind === "tool_result";
  const prompt = isPrompt(turn);
  const redacted = [turn, result].reduce((n, x) => n + (x?.redactions.reduce((m, r) => m + r.count, 0) ?? 0), 0);
  const attached = turn.attachments.reduce((n, a) => n + a.count, 0);
  const time = format.dateTime(new Date(turn.ts), { timeStyle: "medium" });
  const details = [
    `#${turn.seq}`,
    time,
    turn.model,
    turn.usage &&
      t("list.tokensDetail", {
        input: format.number(turn.usage.input),
        output: format.number(turn.usage.output),
        cacheRead: format.number(turn.usage.cacheRead),
        cacheWrite: format.number(turn.usage.cacheWrite),
      }),
    turn.reasoningEffort && t("detail.reasoningEffort", { effort: turn.reasoningEffort }),
  ]
    .filter(Boolean)
    .join(" · ");

  // Nhãn chỉ là chữ nhỏ, không nền; màu chỉ dùng cho lỗi/vấn đề.
  const badges = (
    <>
      {turn.interrupted && (
        <span className="flex items-center gap-1 text-xs">
          <ZapOffIcon className="size-3" aria-hidden />
          {t("detail.interrupted")}
        </span>
      )}
      {redacted > 0 && <span className="text-xs">{t("detail.redactions", { count: redacted })}</span>}
      {attached > 0 && <span className="text-xs">{t("detail.attachments", { count: attached })}</span>}
      {findings.length > 0 && (
        <span className="text-destructive flex items-center gap-1 text-xs font-medium">
          <FlagIcon className="size-3" aria-hidden />
          {t("findings.flagged")}
        </span>
      )}
    </>
  );

  const findingList = findings.length > 0 && (
    <ul className="mt-1.5 flex flex-col gap-1">
      {findings.map((f) => (
        <li key={f.id} className="text-muted-foreground flex flex-wrap items-baseline gap-2 text-xs">
          <SeverityLabel severity={f.severity} />
          <span className="break-words">{f.message}</span>
        </li>
      ))}
    </ul>
  );

  if (prompt) {
    return (
      <article
        id={`turn-${turn.seq}`}
        data-interrupted={turn.interrupted || undefined}
        className={[
          "group/turn bg-muted/40 relative scroll-mt-16 rounded-lg border p-3 sm:p-4",
          findings.length > 0 ? "border-destructive/40" : "",
        ].join(" ")}
      >
        <header className="text-muted-foreground mb-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="text-foreground font-medium">{t("detail.roles.user")}</span>
          <time dateTime={turn.ts} title={`#${turn.seq}`}>
            {time}
          </time>
          {badges}
        </header>
        <div className="text-foreground text-[15px] leading-relaxed font-medium break-words whitespace-pre-wrap">
          {turn.text}
        </div>
        {turn.output && <OutputBlock output={turn.output} />}
        {turn.diff && <DiffView diff={turn.diff} />}
        {findingList}
        {footer}
      </article>
    );
  }

  return (
    <article
      id={`turn-${turn.seq}`}
      data-interrupted={turn.interrupted || undefined}
      title={details}
      className={[
        "group/turn text-muted-foreground relative ml-3 scroll-mt-16 border-l py-0.5 pl-3 sm:ml-5 sm:pr-28",
        findings.length > 0 ? "border-l-destructive" : "border-l-border",
      ].join(" ")}
    >
      {/* Mốc cuộn cho link `#turn-N` tới kết quả tool đã gộp vào dòng này. */}
      {result && <span id={`turn-${result.seq}`} className="absolute top-0 scroll-mt-16" aria-hidden />}
      {isTool ? (
        <ToolTurnBody turn={turn} result={result} badges={badges} />
      ) : (
        <div className="flex flex-col gap-1">
          {turn.kind !== "reply" && (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span>{t(`detail.kinds.${turn.kind}`)}</span>
              {badges}
            </div>
          )}
          {turn.kind === "reply" && (
            <div className="flex flex-wrap items-center gap-2 empty:hidden">{badges}</div>
          )}
          {turn.text && <ClampedText text={turn.text} />}
          {turn.output && <OutputBlock output={turn.output} />}
          {turn.diff && <DiffView diff={turn.diff} />}
        </div>
      )}
      {findingList}
      {footer}
    </article>
  );
}
