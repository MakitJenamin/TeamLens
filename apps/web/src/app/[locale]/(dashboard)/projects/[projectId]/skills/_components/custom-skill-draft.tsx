"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { RequestBody, ResponseBody } from "@teamlens/schema";
import { useEffect, useId, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { AiButton, AiKeyLink } from "@/components/ai";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "@/lib/api/client";
import { useLlmKeyStatus } from "../../sessions/_components/session-ai";
import { AiError } from "./skill-ai";
import { MemberSkillHabits } from "./member-skill-habits";

type Draft = ResponseBody<"generateCustomSkillDraft", 200>;
type HabitSource = RequestBody<"generateCustomSkillDraft">["habitSource"];
type Props = {
  projectId: string;
  onSaved: () => void;
  onCancel: () => void;
  members?: { id: string; name: string }[];
};
export function CustomSkillDraft(props: Props) {
  const t = useTranslations("skillDraft");
  const [mode, setMode] = useState<"request" | "habits">("request");
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1" role="group" aria-label={t("mode")}>
        {(["request", "habits"] as const).map((value) => (
          <Button
            key={value}
            size="sm"
            variant={mode === value ? "secondary" : "ghost"}
            aria-pressed={mode === value}
            disabled={busy}
            onClick={() => setMode(value)}
          >
            {t(value === "request" ? "requestMode" : "habitMode")}
          </Button>
        ))}
      </div>
      {mode === "request" ? (
        <CustomSkillDraftForm {...props} onBusyChange={setBusy} />
      ) : (
        <MemberSkillHabits
          {...props}
          members={props.members ?? []}
          onBusyChange={setBusy}
          renderDraft={(requirement, source, onDraftBusy) => (
            <CustomSkillDraftForm
              {...props}
              initialRequirement={requirement}
              habitSource={source}
              onBusyChange={onDraftBusy}
            />
          )}
        />
      )}
    </div>
  );
}

function CustomSkillDraftForm({
  projectId,
  onSaved,
  onCancel,
  initialRequirement = "",
  habitSource,
  onBusyChange,
}: Props & {
  initialRequirement?: string;
  habitSource?: HabitSource;
  onBusyChange: (busy: boolean) => void;
}) {
  const t = useTranslations("skillDraft");
  const library = useTranslations("skillLibrary");
  const locale = useLocale() === "en" ? "en" : "vi";
  const client = useQueryClient();
  const id = useId();
  const key = useLlmKeyStatus();
  const [requirement, setRequirement] = useState(initialRequirement);
  const [useTeamPrompts, setUseTeamPrompts] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [markdown, setMarkdown] = useState("");
  const [revision, setRevision] = useState("");
  const generate = useMutation({
    mutationFn: (body: RequestBody<"generateCustomSkillDraft">) =>
      api.post<Draft>(`/projects/${projectId}/custom-skills/draft`, body),
    onSuccess: (result) => {
      setDraft(result);
      setMarkdown(result.markdown);
      setRevision("");
    },
  });
  const save = useMutation({
    mutationFn: () =>
      api.post(`/projects/${projectId}/custom-skills`, { markdown }),
    onSuccess: async () => {
      await client.invalidateQueries({
        queryKey: ["custom-skills", projectId],
      });
      onSaved();
    },
  });
  const busy = generate.isPending || save.isPending;
  useEffect(() => {
    onBusyChange(busy);
  }, [busy, onBusyChange]);
  const saveCode = save.error instanceof ApiError ? save.error.code : "unknown";
  const noPrompts =
    generate.error instanceof ApiError &&
    generate.error.code === "no_team_prompts";
  return (
    <div
      className="space-y-4 rounded-xl border bg-card p-4"
      aria-label={t("title")}
    >
      <div className="space-y-2">
        <label htmlFor={`${id}-request`} className="text-sm font-medium">
          {t("requirement")}
        </label>
        <textarea
          id={`${id}-request`}
          rows={3}
          value={requirement}
          maxLength={3000}
          disabled={busy}
          onChange={(event) => setRequirement(event.target.value)}
          placeholder={t("placeholder")}
          className="w-full rounded-lg border bg-background p-3 text-sm"
        />
        {!habitSource && (
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={useTeamPrompts}
              disabled={busy}
              onChange={(event) => {
                setUseTeamPrompts(event.target.checked);
                setDraft(null);
                setMarkdown("");
                setRevision("");
                generate.reset();
                save.reset();
              }}
            />
            {t("team")}
          </label>
        )}
        <p className="text-xs text-muted-foreground">
          {t(
            habitSource
              ? "habitDraftDisclosure"
              : useTeamPrompts
                ? "teamDisclosure"
                : "requestDisclosure",
          )}
        </p>
      </div>
      {draft && (
        <div className="space-y-2 border-t pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor={`${id}-draft`} className="text-sm font-semibold">
              {t("preview")}
            </label>
            <span className="text-xs text-muted-foreground">
              {habitSource
                ? t("habitMode")
                : draft.promptsUsed > 0
                  ? t("usedPrompts", { count: draft.promptsUsed })
                  : t("requestOnly")}
            </span>
          </div>
          <textarea
            id={`${id}-draft`}
            rows={12}
            value={markdown}
            maxLength={65536}
            disabled={busy}
            onChange={(event) => {
              setMarkdown(event.target.value);
              save.reset();
            }}
            className="w-full rounded-lg border bg-background p-3 font-mono text-xs"
            spellCheck={false}
          />
          <label htmlFor={`${id}-revision`} className="text-xs font-medium">
            {t("revision")}
          </label>
          <textarea
            id={`${id}-revision`}
            rows={2}
            value={revision}
            maxLength={800}
            disabled={busy}
            onChange={(event) => setRevision(event.target.value)}
            placeholder={t("revisionPlaceholder")}
            className="w-full rounded-lg border bg-background p-3 text-sm"
          />
        </div>
      )}
      {generate.isError &&
        (generate.error instanceof ApiError &&
        generate.error.code === "habit_analysis_expired" ? (
          <p role="alert" className="text-xs text-destructive">
            {t("expired")}
          </p>
        ) : noPrompts ? (
          <p role="alert" className="text-xs text-destructive">
            {t("noPrompts")}
          </p>
        ) : (
          <AiError error={generate.error} />
        ))}
      {save.isError && (
        <p role="alert" className="text-xs text-destructive">
          {library(
            saveCode === "skill_exists"
              ? "duplicate"
              : saveCode === "invalid_skill"
                ? "invalid"
                : "saveError",
          )}
        </p>
      )}
      {key.isError && (
        <button
          type="button"
          className="text-xs text-destructive underline"
          onClick={() => key.refetch()}
        >
          {t("keyError")}
        </button>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {key.data?.hasKey ? (
          <AiButton
            pending={generate.isPending}
            done={!!draft}
            label={t(draft ? "revise" : "generate")}
            pendingLabel={t("generating")}
            disabled={
              save.isPending ||
              requirement.trim().length < 10 ||
              (!!draft && !markdown.trim())
            }
            onClick={() =>
              generate.mutate({
                requirement:
                  requirement.trim() +
                  (revision.trim() ? `\n${revision.trim()}` : ""),
                useTeamPrompts: habitSource ? false : useTeamPrompts,
                ...(habitSource ? { habitSource } : {}),
                locale,
                ...(draft ? { previousMarkdown: markdown } : {}),
              })
            }
          />
        ) : key.isPending ? (
          <span role="status" className="text-xs text-muted-foreground">
            {t("checkingKey")}
          </span>
        ) : (
          key.data && <AiKeyLink label={t("addKey")} />
        )}
        {draft && (
          <>
            <Button
              size="sm"
              disabled={busy || !markdown.trim()}
              onClick={() => save.mutate()}
            >
              {t(save.isPending ? "saving" : "save")}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !markdown.trim()}
              onClick={() => {
                const url = URL.createObjectURL(
                  new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
                );
                const link = document.createElement("a");
                link.href = url;
                link.download = "SKILL.md";
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
            >
              {library("download")}
            </Button>
          </>
        )}
        <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
          {library("cancel")}
        </Button>
      </div>
      {draft && (
        <p className="text-xs text-muted-foreground">{t("saveDisclosure")}</p>
      )}
    </div>
  );
}
