"use client";

import { AiButton, AiCard, AiKeyLink, aiSelectClass } from "@/components/ai";
import { Link } from "@/i18n/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AiResult, ContextSuggestionsResult, ContextSuggestionsSaved } from "@teamlens/schema";
import {
  AlertCircleIcon,
  CheckIcon,
  CopyIcon,
} from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api/client";
import { useLlmKeyStatus } from "../../sessions/_components/session-ai";
import { useRuleName } from "@/lib/use-rule-name";

type AiLocale = "vi" | "en";
const RANGE_DAYS = [7, 30, 90] as const;
const DEFAULT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const SEVERITY_VARIANT = { low: "outline", medium: "secondary", high: "destructive" } as const;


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
    <Button variant="outline" size="sm" onClick={copy}>
      {copied ? <CheckIcon data-icon="inline-start" /> : <CopyIcon data-icon="inline-start" />}
      {copied ? t("copied") : t("copy")}
    </Button>
  );
}

function Result({ projectId, result }: { projectId: string; result: AiResult }) {
  const t = useTranslations("contextSuggestions");
  const tProfile = useTranslations("profile");
  const ruleName = useRuleName();
  const format = useFormatter();
  const r = result.result as unknown as ContextSuggestionsResult;
  return (
    <div className="flex flex-col gap-4" data-testid="context-result">
      <p className="text-muted-foreground text-xs">
        {t("coverage", { sessions: r.instructionFiles.sessions, withFile: r.instructionFiles.withFile, withoutFile: r.instructionFiles.withoutFile })}
      </p>
      <p className="text-sm leading-relaxed break-words">{r.summary}</p>
      {r.suggestions.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("noSuggestions")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {r.suggestions.map((s) => (
            <li key={`${s.title}-${s.target}`} className="flex flex-col gap-2 rounded-md border p-3" data-testid="context-suggestion">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-semibold break-words">{s.title}</h3>
                <Badge variant="secondary">{s.target === "both" ? t("targetBoth") : s.target}</Badge>
              </div>
              <pre className="bg-muted rounded-md p-3 text-sm break-words whitespace-pre-wrap">{s.text}</pre>
              <p className="text-sm break-words">{s.reason}</p>
              <ul className="flex flex-wrap items-center gap-2 text-xs">
                {s.rules.map((rule) => (
                  <li key={rule.ruleKey} className="flex flex-wrap items-center gap-1">
                    <span className="font-medium">{ruleName(rule.ruleKey)}</span>
                    <Badge variant={SEVERITY_VARIANT[rule.severity]}>{tProfile(`patterns.severity.${rule.severity}`)}</Badge>
                    <span className="text-muted-foreground">
                      {t("ruleStats", { count: rule.count, sessions: rule.sessionCount, members: rule.memberCount })}
                    </span>
                  </li>
                ))}
              </ul>
              <div>
                <CopyButton text={s.text} />
              </div>
            </li>
          ))}
        </ul>
      )}
      {r.examples.length > 0 && (
        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-medium">{t("examples")}</h4>
          <p className="text-muted-foreground text-xs">{t("examplesNote")}</p>
          <ul className="flex flex-col gap-2">
            {r.examples.map((e) => (
              <li key={`${e.ruleKey}-${e.sessionId}-${e.turnSeq}`} className="flex flex-col gap-1 rounded-md border p-2">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-medium">{ruleName(e.ruleKey)}</span>
                  <Link
                    href={`/projects/${projectId}/sessions/${e.sessionId}#turn-${e.turnSeq}`}
                    className="text-muted-foreground underline-offset-4 hover:underline"
                  >
                    {t("openTurn", { seq: e.turnSeq })}
                  </Link>
                </div>
                <p className="text-sm break-words">{e.excerpt}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        {t("footer")} · {result.model} ·{" "}
        <time dateTime={result.createdAt}>
          {format.dateTime(new Date(result.createdAt), { dateStyle: "short", timeStyle: "short" })}
        </time>
      </p>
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
    >
      {hasKey && run.isError && <ApiMessage error={run.error} />}
      {hasKey && result && <Result projectId={projectId} result={result} />}
    </AiCard>
  );
}
