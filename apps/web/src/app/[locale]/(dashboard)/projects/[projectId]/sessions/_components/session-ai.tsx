"use client";

import { AiButton, AiKeyLink } from "@/components/ai";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  AiResult,
  FindingExplainResult,
  LlmKey,
  SessionAiResults,
  SessionOutcomeResult,
  SessionSummaryResult,
} from "@teamlens/schema";
import { AlertCircleIcon, LightbulbIcon, SparklesIcon } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { OutcomeGauge } from "./outcome-gauge";
import { api, ApiError } from "@/lib/api/client";

type AiLocale = "vi" | "en";
type TurnRef = { seq: number; note: string };

/**
 * Key AI của người xem (chỉ đọc, trang Cài đặt AI quản lý). Lỗi thì `undefined` để ẩn thẻ AI.
 * Dùng chung cache `["me", "llm-key"]` với trang Cài đặt AI, nên dữ liệu trong cache phải cùng
 * dạng `LlmKey | null`; `hasKey` chỉ tính ở `select`.
 */
export function useLlmKeyStatus() {
  return useQuery({
    queryKey: ["me", "llm-key"],
    queryFn: async () => (await api.get<{ key?: LlmKey | null }>("/me/llm-key"))?.key ?? null,
    select: (key: LlmKey | null) => ({ hasKey: Boolean(key) }),
    retry: false,
    staleTime: 60_000,
  });
}

function useAiLocale(): AiLocale {
  return useLocale() === "en" ? "en" : "vi";
}

const aiQueryKey = (sessionId: string, locale: AiLocale) => ["sessions", sessionId, "ai", locale] as const;

/** Kết quả AI đã lưu của chính người xem cho session (và các finding), theo ngôn ngữ giao diện. */
export function useSessionAi(sessionId: string, enabled: boolean) {
  const locale = useAiLocale();
  return useQuery({
    queryKey: aiQueryKey(sessionId, locale),
    queryFn: () => api.get<SessionAiResults>(`/sessions/${sessionId}/ai?locale=${locale}`),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}

type RunTarget = { kind: "summary" } | { kind: "outcome" } | { kind: "explain"; findingId: string };

/** Chạy một nút AI rồi ghi đè kết quả vào cache của `GET .../ai`. */
function useRunAi(sessionId: string, target: RunTarget) {
  const locale = useAiLocale();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => {
      const path =
        target.kind === "explain"
          ? `/findings/${target.findingId}/ai/explain`
          : `/sessions/${sessionId}/ai/${target.kind}`;
      return api.post<AiResult>(path, { locale });
    },
    onSuccess: (result) => {
      queryClient.setQueryData<SessionAiResults>(aiQueryKey(sessionId, locale), (old) => {
        const base: SessionAiResults = old ?? { summary: null, outcome: null, findingExplains: [] };
        if (result.kind === "session_summary") return { ...base, summary: result };
        if (result.kind === "session_outcome") return { ...base, outcome: result };
        return {
          ...base,
          findingExplains: [...base.findingExplains.filter((r) => r.subjectId !== result.subjectId), result],
        };
      });
    },
  });
}

/** Thông báo lỗi dễ hiểu theo mã `llm_*`; lỗi về key gợi ý vào Cài đặt AI. */
function AiError({ error }: { error: unknown }) {
  const t = useTranslations("sessions.ai");
  const code = error instanceof ApiError ? error.code : "unknown";
  const key = `errors.${code}`;
  const keyProblem = code === "llm_key_missing" || code === "llm_key_invalid" || code === "llm_model_not_found";
  return (
    <Alert variant="destructive">
      <AlertCircleIcon />
      <AlertDescription>
        <p>{t.has(key) ? t(key) : t("errors.unknown")}</p>
        {keyProblem && (
          <Link href="/settings/ai" className="underline underline-offset-4">
            {t("openSettings")}
          </Link>
        )}
      </AlertDescription>
    </Alert>
  );
}

function TurnLinks({ refs }: { refs: TurnRef[] }) {
  const t = useTranslations("sessions.ai");
  if (refs.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1">
      {refs.map((ref, i) => (
        <li key={`${ref.seq}-${i}`} className="flex gap-2 text-sm">
          <a
            href={`#turn-${ref.seq}`}
            className="text-muted-foreground hover:text-foreground shrink-0 font-mono text-xs leading-5 underline underline-offset-4"
          >
            {t("turn", { seq: ref.seq })}
          </a>
          <span className="min-w-0 break-words">{ref.note}</span>
        </li>
      ))}
    </ul>
  );
}

/** Ghi chú cuối kết quả: chỉ người xem thấy, model và thời điểm tạo. */
function ResultFooter({ result }: { result: AiResult }) {
  const t = useTranslations("sessions.ai");
  const format = useFormatter();
  return (
    <p className="text-muted-foreground text-xs">
      {t("privateNote")} · {result.model} ·{" "}
      <time dateTime={result.createdAt}>
        {format.dateTime(new Date(result.createdAt), { dateStyle: "short", timeStyle: "short" })}
      </time>
    </p>
  );
}

function RunButton({
  pending,
  hasResult,
  label,
  onClick,
  compact = false,
}: {
  pending: boolean;
  hasResult: boolean;
  label: string;
  onClick: () => void;
  /** Nút nhỏ nằm cùng dòng (danh sách vấn đề). */
  compact?: boolean;
}) {
  const t = useTranslations("sessions.ai");
  return (
    <AiButton
      pending={pending}
      done={hasResult}
      compact={compact}
      label={label}
      pendingLabel={t("running")}
      ariaLabel={hasResult ? t("redo", { action: label }) : undefined}
      onClick={onClick}
    />
  );
}

function SummaryView({ result }: { result: AiResult }) {
  const t = useTranslations("sessions.ai");
  const r = result.result as unknown as SessionSummaryResult;
  return (
    <div className="flex flex-col gap-3" data-testid="ai-summary">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold break-words">{r.title}</h3>
        <Badge variant="outline">{t(`workType.${r.workType}`)}</Badge>
      </div>
      <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{r.summary}</p>
      {r.outcome && (
        <p className="text-sm break-words">
          <span className="text-muted-foreground">{t("outcomeLabel")}: </span>
          {r.outcome}
        </p>
      )}
      {r.filesTouched.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">{t("filesTouched")}</span>
          <ul className="flex flex-wrap gap-1">
            {r.filesTouched.map((file) => (
              <li key={file}>
                <code className="bg-muted rounded px-1.5 py-0.5 text-xs break-all">{file}</code>
              </li>
            ))}
          </ul>
        </div>
      )}
      {r.keyTurns.length > 0 && (
        <div className="flex flex-col gap-1">
          <span className="text-muted-foreground text-xs">{t("keyTurns")}</span>
          <TurnLinks refs={r.keyTurns} />
        </div>
      )}
      <ResultFooter result={result} />
    </div>
  );
}

function OutcomeView({ result }: { result: AiResult | null }) {
  const t = useTranslations("sessions.ai");
  const r = result ? (result.result as unknown as SessionOutcomeResult) : null;
  return (
    <div className="flex flex-col gap-4" data-testid="ai-outcome">
      <OutcomeGauge status={r?.status ?? null} />
      {result && r && (
        <>
          <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{r.explanation}</p>
          {r.evidence.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="text-muted-foreground text-xs">{t("evidence")}</span>
              <TurnLinks refs={r.evidence} />
            </div>
          )}
          <ResultFooter result={result} />
        </>
      )}
    </div>
  );
}

/**
 * Trạng thái AI của một session cho người xem: key, kết quả đã lưu, và hai thao tác tóm tắt (A1)
 * và chấm kết quả (A5). Trang dùng một lần rồi chia cho thanh nút và các thẻ kết quả.
 */
export function useSessionAiActions(sessionId: string) {
  const keyStatus = useLlmKeyStatus();
  const hasKey = keyStatus.data?.hasKey === true;
  const results = useSessionAi(sessionId, hasKey);
  const summaryRun = useRunAi(sessionId, { kind: "summary" });
  const outcomeRun = useRunAi(sessionId, { kind: "outcome" });
  return {
    /** Đã biết người xem có key hay không (lỗi khi hỏi key thì ẩn mọi thứ AI). */
    ready: Boolean(keyStatus.data),
    hasKey,
    summary: { result: results.data?.summary ?? null, run: summaryRun },
    outcome: { result: results.data?.outcome ?? null, run: outcomeRun },
  };
}

export type SessionAiActions = ReturnType<typeof useSessionAiActions>;

/** Thẻ kết quả (đồng hồ) luôn hiện khi đã biết trạng thái key; chưa chấm thì đồng hồ trống. */
export function hasOutcomePanel(ai: SessionAiActions): boolean {
  return ai.ready;
}

/** Thanh nút AI của session: nhãn "AI" rồi các nút chính. Chưa có key thì một nút tới Cài đặt AI. */
export function AiActions({ ai }: { ai: SessionAiActions }) {
  const t = useTranslations("sessions.ai");
  if (!ai.ready) return null;
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("label")}>
      <span className="text-muted-foreground mr-1 flex items-center gap-1.5 text-xs font-medium">
        <SparklesIcon className="size-3.5" aria-hidden />
        {t("label")}
      </span>
      {ai.hasKey ? (
        <>
          <RunButton
            pending={ai.summary.run.isPending}
            hasResult={ai.summary.result !== null}
            label={t("summarize")}
            onClick={() => ai.summary.run.mutate()}
          />
          <RunButton
            pending={ai.outcome.run.isPending}
            hasResult={ai.outcome.result !== null}
            label={t("evaluate")}
            onClick={() => ai.outcome.run.mutate()}
          />
        </>
      ) : (
        <AiKeyLink label={t("addKey")} />
      )}
    </div>
  );
}

export function SessionSummaryPanel({ ai }: { ai: SessionAiActions }) {
  const t = useTranslations("sessions.ai");
  const { result, run } = ai.summary;
  if (!ai.hasKey || (!result && !run.isError)) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("summaryTitle")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {run.isError && <AiError error={run.error} />}
        {result && <SummaryView result={result} />}
      </CardContent>
    </Card>
  );
}

/** Thẻ kết quả (A5): đồng hồ 4 nấc, giải thích và bằng chứng. Nút chấm nằm ở thanh AI. */
export function SessionOutcomePanel({ ai }: { ai: SessionAiActions }) {
  const t = useTranslations("sessions.ai");
  if (!hasOutcomePanel(ai)) return null;
  const { result, run } = ai.outcome;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("outcomeTitle")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <OutcomeView result={result} />
        {run.isError && <AiError error={run.error} />}
      </CardContent>
    </Card>
  );
}

/** Thanh nút và các thẻ kết quả đặt liền nhau (dùng khi không cần tách chỗ). */
export function SessionAiSection({ sessionId }: { sessionId: string }) {
  const ai = useSessionAiActions(sessionId);
  return (
    <>
      <AiActions ai={ai} />
      <SessionSummaryPanel ai={ai} />
      <SessionOutcomePanel ai={ai} />
    </>
  );
}


/** Nút "Giải thích" (A4) cho một finding và kết quả ngay bên dưới. Ẩn khi người xem chưa có key. */
export function FindingExplain({ sessionId, findingId }: { sessionId: string; findingId: string }) {
  const t = useTranslations("sessions.ai");
  const keyStatus = useLlmKeyStatus();
  const hasKey = keyStatus.data?.hasKey === true;
  const results = useSessionAi(sessionId, hasKey);
  const run = useRunAi(sessionId, { kind: "explain", findingId });
  if (!hasKey) return null;
  const result = results.data?.findingExplains.find((r) => r.subjectId === findingId) ?? null;
  const r = result ? (result.result as unknown as FindingExplainResult) : null;

  return (
    // `contents`: nút nằm cuối dòng vấn đề, kết quả xuống một dòng riêng bên dưới.
    <div className="contents">
      <RunButton
        compact
        pending={run.isPending}
        hasResult={result !== null}
        label={t("explain")}
        onClick={() => run.mutate()}
      />
      {run.isError && (
        <div className="w-full">
          <AiError error={run.error} />
        </div>
      )}
      {result && r && (
        <div className="bg-muted/40 flex w-full flex-col gap-2 rounded-md border p-3" data-testid="ai-explain">
          <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{r.why}</p>
          <p className="flex gap-2 text-sm break-words">
            <LightbulbIcon className="text-muted-foreground mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 whitespace-pre-wrap">{r.advice}</span>
          </p>
          <TurnLinks refs={r.turns} />
          <ResultFooter result={result} />
        </div>
      )}
    </div>
  );
}
