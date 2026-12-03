"use client";

import {
  AiButton,
  AiCard,
  AiFooter,
  AiKeyLink,
  AiList,
  AiListItem,
  AiSection,
  aiSelectClass,
  SeverityText,
} from "@/components/ai";
import { Link } from "@/i18n/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AiResult, TeamReportResult, TeamReportSaved } from "@teamlens/schema";
import { AlertCircleIcon, LightbulbIcon } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { api, ApiError } from "@/lib/api/client";
import { useLlmKeyStatus } from "../../sessions/_components/session-ai";
import type { OverviewWeek } from "./overview-types";
import { useRuleName } from "@/lib/use-rule-name";

type AiLocale = "vi" | "en";


function ApiMessage({ error }: { error: unknown }) {
  const t = useTranslations("teamReport");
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

function Preview({ result }: { result: AiResult }) {
  const r = result.result as unknown as TeamReportResult;
  return <p className="line-clamp-2 text-sm leading-relaxed break-words">{r.headline}</p>;
}

function Report({ result }: { result: AiResult }) {
  const t = useTranslations("teamReport");
  const tProfile = useTranslations("profile");
  const ruleName = useRuleName();
  const format = useFormatter();
  const r = result.result as unknown as TeamReportResult;
  return (
    <div className="flex flex-col gap-5" data-testid="team-report">
      <p className="text-sm leading-relaxed break-words">{r.headline}</p>
      {r.vsLastWeek && (
        <AiSection title={t("vsLastWeek")}>
          <p className="text-muted-foreground text-sm leading-relaxed break-words">{r.vsLastWeek}</p>
        </AiSection>
      )}
      {r.topIssues.length > 0 && (
        <AiSection title={t("topIssues")}>
          <AiList>
            {r.topIssues.map((issue) => (
              <AiListItem key={issue.ruleKey}>
                <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="font-medium">{ruleName(issue.ruleKey)}</span>
                  <SeverityText severity={issue.severity} label={tProfile(`patterns.severity.${issue.severity}`)} />
                  <span className="text-muted-foreground text-xs">
                    {t("issueStats", { count: issue.count, members: issue.memberCount })}
                  </span>
                </div>
                <p className="text-muted-foreground line-clamp-2 text-sm break-words">{issue.comment}</p>
              </AiListItem>
            ))}
          </AiList>
        </AiSection>
      )}
      {r.improved.length > 0 && (
        <AiSection title={t("improved")}>
          <AiList>
            {r.improved.map((m) => (
              <AiListItem key={m.userId}>
                <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
                  <span className="font-medium break-words">{m.name}</span>
                  {m.change !== null && (
                    <span className="tabular-nums">
                      {t("change", { change: format.number(m.change, { signDisplay: "exceptZero" }) })}
                    </span>
                  )}
                </div>
                <p className="text-muted-foreground line-clamp-2 text-sm break-words">{m.comment}</p>
              </AiListItem>
            ))}
          </AiList>
        </AiSection>
      )}
      <AiSection
        title={
          <span className="flex items-center gap-1.5">
            <LightbulbIcon className="size-3.5" aria-hidden />
            {t("sharing")}
          </span>
        }
      >
        <div data-testid="team-sharing" className="flex flex-col gap-0.5">
          <p className="text-sm font-medium break-words">{r.sharingSession.topic}</p>
          <p className="text-muted-foreground text-sm break-words">{r.sharingSession.detail}</p>
        </div>
      </AiSection>
      <AiFooter label={t("footer")} model={result.model} createdAt={result.createdAt} />
    </div>
  );
}

/**
 * Báo cáo tuần của team do AI viết (B2, M6.9), chỉ leader, bằng key của chính leader. Chọn tuần trong các tuần có
 * session của Tổng quan. AI chỉ nhận số liệu tổng hợp ẩn danh (không prompt, không tên); tên người trong kết quả do
 * server điền.
 */
export function TeamReportCard({ projectId, weeks }: { projectId: string; weeks: OverviewWeek[] }) {
  const t = useTranslations("teamReport");
  const format = useFormatter();
  const locale: AiLocale = useLocale() === "en" ? "en" : "vi";
  const queryClient = useQueryClient();
  const weekId = useId();
  const withData = weeks.filter((w) => w.sessions > 0).sort((a, b) => (a.week < b.week ? 1 : -1));
  const [chosen, setChosen] = useState<string | null>(null);
  const week = chosen ?? withData[0]?.week;
  const keyStatus = useLlmKeyStatus();
  const hasKey = keyStatus.data?.hasKey === true;
  const queryKey = ["team-report", projectId, week, locale] as const;
  const saved = useQuery({
    queryKey,
    queryFn: () => api.get<TeamReportSaved>(`/projects/${projectId}/ai/weekly-report?week=${week}&locale=${locale}`),
    enabled: hasKey && week !== undefined,
    retry: false,
    staleTime: 60_000,
  });
  const run = useMutation({
    mutationFn: () => api.post<AiResult>(`/projects/${projectId}/ai/weekly-report`, { week, locale }),
    onSuccess: (result) => queryClient.setQueryData<TeamReportSaved>(queryKey, { result }),
  });
  if (withData.length === 0 || week === undefined) return null;
  const result = saved.data?.result ?? null;

  return (
    <AiCard
      data-testid="team-report-card"
      title={t("title")}
      note={hasKey ? t("privateNote") : undefined}
      actions={
        keyStatus.data &&
        (hasKey ? (
          <>
            <label htmlFor={weekId} className="sr-only">
              {t("week")}
            </label>
            <select id={weekId} className={aiSelectClass} value={week} onChange={(e) => setChosen(e.target.value)}>
                {withData.map((w) => (
                  <option key={w.week} value={w.week}>
                    {t("weekOption", {
                      date: format.dateTime(new Date(`${w.week}T00:00:00Z`), { dateStyle: "medium", timeZone: "UTC" }),
                      sessions: w.sessions,
                    })}
                  </option>
                ))}
              </select>
            <AiButton
              pending={run.isPending}
              done={result !== null}
              label={result ? t("redo") : t("write")}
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
      {hasKey && result && <Report result={result} />}
    </AiCard>
  );
}
