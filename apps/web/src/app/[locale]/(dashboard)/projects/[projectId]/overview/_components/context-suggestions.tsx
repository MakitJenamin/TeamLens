"use client";

import {
  AiButton,
  AiCard,
  AiFooter,
  AiKeyLink,
  AiList,
  AiListItem,
  aiSelectClass,
  SeverityText,
} from "@/components/ai";
import { Link } from "@/i18n/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AiResult, ContextSuggestionsResult, ContextSuggestionsSaved } from "@teamlens/schema";
import {
  AlertCircleIcon,
  CheckIcon,
  ChevronRightIcon,
  CopyIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api/client";
import { useLlmKeyStatus } from "../../sessions/_components/session-ai";
import { useRuleName } from "@/lib/use-rule-name";

type AiLocale = "vi" | "en";
const RANGE_DAYS = [7, 30, 90] as const;
const DEFAULT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;


function ApiMessage({ error }: { error: unknown }) {
  const t = useTranslations("contextSuggestions");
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

function CopyButton({ text }: { text: string }) {
  const t = useTranslations("contextSuggestions");
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className="text-muted-foreground hover:text-foreground"
      onClick={copy}
      aria-label={copied ? t("copied") : t("copy")}
      title={copied ? t("copied") : t("copy")}
    >
      {copied ? <CheckIcon /> : <CopyIcon />}
    </Button>
  );
}

function Preview({ result }: { result: AiResult }) {
  const t = useTranslations("contextSuggestions");
  const r = result.result as unknown as ContextSuggestionsResult;
  return (
    <div className="flex flex-col gap-1">
      <p className="line-clamp-2 text-sm leading-relaxed break-words">{r.summary}</p>
      {r.suggestions.length > 0 && (
        <p className="text-muted-foreground truncate text-xs">
          {t("suggestionCount", { count: r.suggestions.length })} · {r.suggestions.map((x) => x.title).join(" · ")}
        </p>
      )}
    </div>
  );
}

function Result({ projectId, result }: { projectId: string; result: AiResult }) {
  const t = useTranslations("contextSuggestions");
  const tProfile = useTranslations("profile");
  const ruleName = useRuleName();
  const r = result.result as unknown as ContextSuggestionsResult;
  return (
    <div className="flex flex-col gap-5" data-testid="context-result">
      <div className="flex flex-col gap-1">
        <p className="line-clamp-3 text-sm leading-relaxed break-words">{r.summary}</p>
        <p className="text-muted-foreground text-xs">
          {t("coverage", {
            sessions: r.instructionFiles.sessions,
            withFile: r.instructionFiles.withFile,
            withoutFile: r.instructionFiles.withoutFile,
          })}
        </p>
      </div>
      {r.suggestions.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("noSuggestions")}</p>
      ) : (
        <AiList>
          {r.suggestions.map((s) => (
            <AiListItem key={`${s.title}-${s.target}`} data-testid="context-suggestion">
              <details className="group">
                <summary className="hover:bg-muted/40 -mx-2 flex cursor-pointer list-none items-center gap-2 rounded-md px-2 py-1 [&::-webkit-details-marker]:hidden">
                  <ChevronRightIcon
                    className="text-muted-foreground size-4 shrink-0 transition-transform group-open:rotate-90"
                    aria-hidden
                  />
                  <h3 className="min-w-0 flex-1 truncate text-sm font-medium">{s.title}</h3>
                  <span className="text-muted-foreground shrink-0 font-mono text-xs">
                    {s.target === "both" ? t("targetBoth") : s.target}
                  </span>
                </summary>
                <div className="flex flex-col gap-2 pt-2 pl-6">
                  <div className="relative">
                    <pre className="bg-muted/50 rounded-md py-2 pr-10 pl-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
                      {s.text}
                    </pre>
                    <div className="absolute top-1 right-1">
                      <CopyButton text={s.text} />
                    </div>
                  </div>
                  <p className="text-muted-foreground text-xs break-words">{s.reason}</p>
                  <ul className="flex flex-col gap-0.5 text-xs">
                    {s.rules.map((rule) => (
                      <li key={rule.ruleKey} className="flex flex-wrap items-baseline gap-x-2">
                        <span className="font-medium">{ruleName(rule.ruleKey)}</span>
                        <SeverityText severity={rule.severity} label={tProfile(`patterns.severity.${rule.severity}`)} />
                        <span className="text-muted-foreground">
                          {t("ruleStats", { count: rule.count, sessions: rule.sessionCount, members: rule.memberCount })}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </details>
            </AiListItem>
          ))}
        </AiList>
      )}
      {r.examples.length > 0 && (
        <details className="group text-sm">
          <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-xs font-medium">
            {t("examples")} ({r.examples.length})
          </summary>
          <p className="text-muted-foreground mt-2 text-xs">{t("examplesNote")}</p>
          <AiList>
            {r.examples.map((e) => (
              <AiListItem key={`${e.ruleKey}-${e.sessionId}-${e.turnSeq}`}>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-medium">{ruleName(e.ruleKey)}</span>
                  <Link
                    href={`/projects/${projectId}/sessions/${e.sessionId}#turn-${e.turnSeq}`}
                    className="text-muted-foreground underline underline-offset-4"
                  >
                    {t("openTurn", { seq: e.turnSeq })}
                  </Link>
                </div>
                <p className="text-muted-foreground text-sm break-words">{e.excerpt}</p>
              </AiListItem>
            ))}
          </AiList>
        </details>
      )}
      <AiFooter label={t("footer")} model={result.model} createdAt={result.createdAt} />
    </div>
  );
}

/**
 * Đề xuất bổ sung CLAUDE.md/AGENTS.md từ lỗi lặp lại của project (C3, M6.10), chỉ leader, bằng key của chính leader.
 * Server không có nội dung repo và không ghi file: leader sao chép đoạn đề xuất, hoặc nhờ agent áp dụng qua MCP
 * (prompt `improve-agents-md`) sau khi đồng ý.
 */
export function ContextSuggestionsCard({ projectId }: { projectId: string }) {
  const t = useTranslations("contextSuggestions");
  const locale: AiLocale = useLocale() === "en" ? "en" : "vi";
  const queryClient = useQueryClient();
  const rangeId = useId();
  const [days, setDays] = useState<number>(DEFAULT_DAYS);
  const keyStatus = useLlmKeyStatus();
  const hasKey = keyStatus.data?.hasKey === true;
  const key = ["context-suggestions", projectId, locale] as const;
  const saved = useQuery({
    queryKey: key,
    queryFn: () => api.get<ContextSuggestionsSaved>(`/projects/${projectId}/ai/context-suggestions?locale=${locale}`),
    enabled: hasKey,
    retry: false,
    staleTime: 60_000,
  });
  const run = useMutation({
    mutationFn: () =>
      api.post<AiResult>(`/projects/${projectId}/ai/context-suggestions`, {
        locale,
        from: new Date(Date.now() - days * DAY_MS).toISOString(),
      }),
    onSuccess: (result) => queryClient.setQueryData<ContextSuggestionsSaved>(key, { result }),
  });
  const result = saved.data?.result ?? null;

  return (
    <AiCard
      data-testid="context-suggestions-card"
      title={t("title")}
      note={hasKey ? t("privateNote") : undefined}
      actions={
        keyStatus.data &&
        (hasKey ? (
          <>
            <label htmlFor={rangeId} className="sr-only">
              {t("range")}
            </label>
            <select id={rangeId} className={aiSelectClass} value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {RANGE_DAYS.map((d) => (
                  <option key={d} value={d}>
                    {t("days", { days: d })}
                  </option>
                ))}
              </select>
            <AiButton
              pending={run.isPending}
              done={result !== null}
              label={result ? t("redo") : t("suggest")}
              pendingLabel={t("running")}
              onClick={() => run.mutate()}
            />
          </>
        ) : (
          <AiKeyLink label={t("addKey")} />
        ))
      }
      alert={hasKey && run.isError ? <ApiMessage error={run.error} /> : undefined}
      openSignal={run.data?.id}
      preview={hasKey && result ? <Preview result={result} /> : undefined}
    >
      {hasKey && result && <Result projectId={projectId} result={result} />}
    </AiCard>
  );
}
