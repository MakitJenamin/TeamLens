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
} from "@/components/ai";
import { Link } from "@/i18n/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AiResult, WeeklyReportResult, WeeklyReportSaved } from "@teamlens/schema";
import { AlertCircleIcon, TargetIcon } from "lucide-react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { api, ApiError } from "@/lib/api/client";
import { useLlmKeyStatus } from "../../../sessions/_components/session-ai";
import type { ProfileWeek } from "./profile-types";

type AiLocale = "vi" | "en";


function ApiMessage({ error }: { error: unknown }) {
  const t = useTranslations("weeklyReport");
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

function List({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <AiSection title={title}>
      <ul className="text-muted-foreground flex list-disc flex-col gap-1 pl-5 text-sm">
        {items.map((item, i) => (
          <li key={`${i}-${item}`} className="break-words">
            {item}
          </li>
        ))}
      </ul>
    </AiSection>
  );
}

function Preview({ result }: { result: AiResult }) {
  const r = result.result as unknown as WeeklyReportResult;
  return <p className="line-clamp-2 text-sm leading-relaxed break-words">{r.headline}</p>;
}

function Report({ projectId, result }: { projectId: string; result: AiResult }) {
  const t = useTranslations("weeklyReport");
  const r = result.result as unknown as WeeklyReportResult;
  return (
    <div className="flex flex-col gap-5" data-testid="weekly-report">
      <p className="text-sm leading-relaxed break-words">{r.headline}</p>
      <div className="grid gap-5 sm:grid-cols-2">
        <List title={t("strengths")} items={r.strengths} />
        <List title={t("weaknesses")} items={r.weaknesses} />
      </div>
      {r.vsLastWeek && (
        <AiSection title={t("vsLastWeek")}>
          <p className="text-muted-foreground text-sm leading-relaxed break-words">{r.vsLastWeek}</p>
        </AiSection>
      )}
      <AiSection
        title={
          <span className="flex items-center gap-1.5">
            <TargetIcon className="size-3.5" aria-hidden />
            {t("focus")}
          </span>
        }
      >
        <div data-testid="weekly-focus" className="flex flex-col gap-0.5">
          <p className="text-sm font-medium break-words">{r.focus.title}</p>
          <p className="text-muted-foreground text-sm break-words">{r.focus.detail}</p>
        </div>
      </AiSection>
      {r.examples.length > 0 && (
        <AiSection title={t("examples")}>
          <AiList>
            {r.examples.map((e) => (
              <AiListItem key={`${e.sessionId}-${e.turnSeq}`}>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className={e.kind === "good" ? "font-medium" : "text-destructive font-medium"}>
                    {t(`kind.${e.kind}`)}
                  </span>
                  <Link
                    href={`/projects/${projectId}/sessions/${e.sessionId}#turn-${e.turnSeq}`}
                    className="text-muted-foreground underline underline-offset-4"
                  >
                    {t("openTurn", { seq: e.turnSeq })}
                  </Link>
                </div>
                <pre className="bg-muted/50 line-clamp-3 rounded-md px-3 py-2 font-mono text-xs break-words whitespace-pre-wrap">
                  {e.excerpt}
                </pre>
                <p className="text-muted-foreground line-clamp-2 text-sm break-words">{e.comment}</p>
              </AiListItem>
            ))}
          </AiList>
        </AiSection>
      )}
      <AiFooter label={t("footer")} model={result.model} createdAt={result.createdAt} />
    </div>
  );
}

/**
 * Báo cáo tuần của một thành viên do AI viết (B1, M6.8), bằng key của chính người xem. Chọn tuần trong các tuần có
 * session của hồ sơ; kết quả chỉ người bấm thấy. Ví dụ prompt trong báo cáo do server chọn và điền.
 */
export function WeeklyReportCard({
  projectId,
  userId,
  weeks,
}: {
  projectId: string;
  userId: string;
  weeks: ProfileWeek[];
}) {
  const t = useTranslations("weeklyReport");
  const format = useFormatter();
  const locale: AiLocale = useLocale() === "en" ? "en" : "vi";
  const queryClient = useQueryClient();
  const weekId = useId();
  const withData = weeks.filter((w) => w.sessions > 0).sort((a, b) => (a.week < b.week ? 1 : -1));
  const [chosen, setChosen] = useState<string | null>(null);
  const week = chosen ?? withData[0]?.week;
  const keyStatus = useLlmKeyStatus();
  const hasKey = keyStatus.data?.hasKey === true;
  const queryKey = ["weekly-report", projectId, userId, week, locale] as const;
  const saved = useQuery({
    queryKey,
    queryFn: () =>
      api.get<WeeklyReportSaved>(`/users/${userId}/ai/weekly-report?project=${projectId}&week=${week}&locale=${locale}`),
    enabled: hasKey && week !== undefined,
    retry: false,
    staleTime: 60_000,
  });
  const run = useMutation({
    mutationFn: () => api.post<AiResult>(`/users/${userId}/ai/weekly-report`, { project: projectId, week, locale }),
    onSuccess: (result) => queryClient.setQueryData<WeeklyReportSaved>(queryKey, { result }),
  });
  if (withData.length === 0 || week === undefined) return null;
  const result = saved.data?.result ?? null;

  return (
    <AiCard
      data-testid="weekly-report-card"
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
      {hasKey && result && <Report projectId={projectId} result={result} />}
    </AiCard>
  );
}
