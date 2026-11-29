"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AiResult, ContextSuggestionsResult, ContextSuggestionsSaved } from "@teamlens/schema";
import {
  AlertCircleIcon,
  CheckIcon,
  CopyIcon,
  FileTextIcon,
  Loader2Icon,
  RotateCcwIcon,
  SparklesIcon,
} from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { api, ApiError } from "@/lib/api/client";
import { useLlmKeyStatus } from "../../sessions/_components/session-ai";

type AiLocale = "vi" | "en";
const RANGE_DAYS = [7, 30, 90] as const;
const DEFAULT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const SEVERITY_VARIANT = { low: "outline", medium: "secondary", high: "destructive" } as const;

const selectClass =
  "border-input bg-background dark:bg-input/30 h-8 rounded-lg border px-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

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
                    <code className="bg-muted rounded px-1.5 py-0.5 break-all">{rule.ruleKey}</code>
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
                  <code className="bg-muted rounded px-1.5 py-0.5 break-all">{e.ruleKey}</code>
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
    <Card data-testid="context-suggestions-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FileTextIcon className="size-4" />
          {t("title")}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p className="text-muted-foreground text-sm">{t("description")}</p>
        {keyStatus.data &&
          (hasKey ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor={rangeId} className="text-muted-foreground text-xs font-medium">
                    {t("range")}
                  </label>
                  <select id={rangeId} className={selectClass} value={days} onChange={(e) => setDays(Number(e.target.value))}>
                    {RANGE_DAYS.map((d) => (
                      <option key={d} value={d}>
                        {t("days", { days: d })}
                      </option>
                    ))}
                  </select>
                </div>
                <Button
                  variant={result ? "outline" : "default"}
                  size="sm"
                  disabled={run.isPending}
                  aria-busy={run.isPending || undefined}
                  onClick={() => run.mutate()}
                >
                  {run.isPending ? (
                    <Loader2Icon data-icon="inline-start" className="animate-spin" />
                  ) : result ? (
                    <RotateCcwIcon data-icon="inline-start" />
                  ) : (
                    <SparklesIcon data-icon="inline-start" />
                  )}
                  {run.isPending ? t("running") : result ? t("redo") : t("suggest")}
                </Button>
              </div>
              <p className="text-muted-foreground text-xs">{t("privateNote")}</p>
              {run.isError && <ApiMessage error={run.error} />}
              {result && <Result projectId={projectId} result={result} />}
            </div>
          ) : (
            <p className="text-muted-foreground text-sm">
              <Link href="/settings/ai" className="text-primary underline underline-offset-4">
                {t("addKey")}
              </Link>
            </p>
          ))}
      </CardContent>
    </Card>
  );
}
