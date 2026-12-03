"use client";

import { useMutation } from "@tanstack/react-query";
import type { RequestBody, ResponseBody } from "@teamlens/schema";
import { useCallback, useId, useState, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AiButton, AiKeyLink } from "@/components/ai";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { api, ApiError } from "@/lib/api/client";
import { useLlmKeyStatus } from "../../sessions/_components/session-ai";
import { AiError } from "./skill-ai";

type Analysis = ResponseBody<"analyzeMemberSkillHabits", 200>;
type Source = NonNullable<
  RequestBody<"generateCustomSkillDraft">["habitSource"]
>;
export function MemberSkillHabits({
  projectId,
  members,
  onCancel,
  onBusyChange,
  renderDraft,
}: {
  projectId: string;
  members: { id: string; name: string }[];
  onCancel: () => void;
  onBusyChange: (busy: boolean) => void;
  renderDraft: (
    requirement: string,
    source: Source,
    onBusy: (busy: boolean) => void,
  ) => ReactNode;
}) {
  const t = useTranslations("skillDraft");
  const library = useTranslations("skillLibrary");
  const locale = useLocale() === "en" ? "en" : "vi";
  const id = useId();
  const key = useLlmKeyStatus();
  const [userId, setUserId] = useState("");
  const [days, setDays] = useState<7 | 30 | 90>(30);
  const [selected, setSelected] = useState<number | null>(null);
  const [draftBusy, setDraftBusy] = useState(false);
  const analysis = useMutation({
    mutationFn: () =>
      api.post<Analysis>(`/projects/${projectId}/custom-skills/habits`, {
        userId,
        days,
        locale,
      }),
    onMutate: () => {
      setSelected(null);
      onBusyChange(true);
    },
    onSettled: () => onBusyChange(false),
  });
  const reportDraftBusy = useCallback(
    (value: boolean) => {
      setDraftBusy(value);
      onBusyChange(value);
    },
    [onBusyChange],
  );
  const busy = analysis.isPending || draftBusy;
  function reset() {
    setSelected(null);
    analysis.reset();
  }
  const code = analysis.error instanceof ApiError ? analysis.error.code : "";
  const item =
    selected !== null ? analysis.data?.suggestions[selected] : undefined;
  const selectClass = "h-9 w-full rounded-lg border bg-background px-3 text-sm";
  return (
    <div className="space-y-4 rounded-xl border bg-card p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <label htmlFor={`${id}-member`} className="text-xs font-medium">
            {t("member")}
          </label>
          <select
            id={`${id}-member`}
            className={selectClass}
            value={userId}
            disabled={busy}
            onChange={(e) => {
              reset();
              setUserId(e.target.value);
            }}
          >
            <option value="">{t("chooseMember")}</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <label htmlFor={`${id}-days`} className="text-xs font-medium">
            {t("range")}
          </label>
          <select
            id={`${id}-days`}
            className={selectClass}
            value={days}
            disabled={busy}
            onChange={(e) => {
              reset();
              setDays(Number(e.target.value) as 7 | 30 | 90);
            }}
          >
            {[7, 30, 90].map((d) => (
              <option key={d} value={d}>
                {t("days", { count: d })}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t("habitDisclosure")}</p>
      <div className="flex flex-wrap gap-2">
        {key.data?.hasKey ? (
          <AiButton
            label={t("analyze")}
            pendingLabel={t("analyzing")}
            pending={analysis.isPending}
            done={!!analysis.data}
            disabled={busy || !userId}
            onClick={() => analysis.mutate()}
          />
        ) : key.isPending ? (
          <span role="status" className="text-xs text-muted-foreground">
            {t("checkingKey")}
          </span>
        ) : key.isError ? (
          <Button size="sm" variant="outline" onClick={() => key.refetch()}>
            {t("keyError")}
          </Button>
        ) : (
          <AiKeyLink label={t("addKey")} />
        )}
        {!item && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
            {library("cancel")}
          </Button>
        )}
      </div>
      {analysis.isError &&
        (code === "insufficient_habit_data" ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {t("insufficient")}
          </p>
        ) : (
          <AiError error={analysis.error} />
        ))}
      {analysis.data && !analysis.data.suggestions.length && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("noHabits")}
        </p>
      )}
      {!!analysis.data?.suggestions.length && (
        <div className="space-y-2">
          {analysis.data.suggestions.map((s, i) => (
            <article
              key={i}
              className={`rounded-lg border p-3 ${selected === i ? "border-primary/50 bg-primary/5" : "bg-background"}`}
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-sm font-semibold">{s.name}</h3>
                <Button
                  size="sm"
                  variant={selected === i ? "secondary" : "outline"}
                  disabled={busy}
                  aria-pressed={selected === i}
                  onClick={() => setSelected(i)}
                >
                  {t(selected === i ? "selected" : "chooseSuggestion")}
                </Button>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">{s.reason}</p>
              <div className="mt-2 flex flex-wrap gap-3 text-xs">
                {s.sessionIds.map((sessionId, n) => (
                  <Link
                    key={sessionId}
                    className="text-primary underline underline-offset-2"
                    href={`/projects/${projectId}/sessions/${sessionId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t("evidence", { count: n + 1 })}
                  </Link>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}
      {item && analysis.data && (
        <div key={`${analysis.data.analysisId}-${selected}`}>
          {renderDraft(
            item.requirement,
            {
              userId: analysis.data.userId,
              analysisId: analysis.data.analysisId,
              suggestionIndex: selected!,
            },
            reportDraftBusy,
          )}
        </div>
      )}
    </div>
  );
}
