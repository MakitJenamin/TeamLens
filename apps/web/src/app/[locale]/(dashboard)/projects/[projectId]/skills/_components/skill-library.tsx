"use client";

import { CustomSkillDraft } from "./custom-skill-draft";
import { SparklesIcon } from "lucide-react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { RequestBody, ResponseBody } from "@teamlens/schema";
import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import {
  BookOpenIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  PlusIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { api, ApiError } from "@/lib/api/client";

type CustomSkill = ResponseBody<"createCustomSkill", 201>;
type Catalog = ResponseBody<"browseSkillCatalog", 200>;
const CATALOG_KEY = ["skill-library-catalog"];
const repoName = (url: string) => url.replace("https://github.com/", "");
const TEMPLATE = "---\nname: my-skill\ndescription: \n---\n\n";

export function SkillLibrary({
  projectId,
  isLeader,
}: {
  projectId: string;
  isLeader: boolean;
}) {
  const t = useTranslations("skillLibrary");
  const client = useQueryClient();
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("all");
  const [limit, setLimit] = useState(6);
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const groupId = useId();
  const [adding, setAdding] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const draftText = useTranslations("skillDraft");
  const [removing, setRemoving] = useState<CustomSkill | null>(null);
  const customKey = ["custom-skills", projectId];
  const catalog = useQuery({
    queryKey: CATALOG_KEY,
    queryFn: () => api.get<Catalog>("/skill-catalog"),
    staleTime: 60000,
    retry: false,
  });
  const custom = useQuery({
    queryKey: customKey,
    queryFn: () =>
      api.get<CustomSkill[]>(`/projects/${projectId}/custom-skills`),
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api.delete(`/projects/${projectId}/custom-skills/${id}`),
    onSuccess: () => client.invalidateQueries({ queryKey: customKey }),
  });
  const sources = [
    ...new Set((catalog.data?.entries ?? []).map((entry) => entry.sourceUrl)),
  ];
  const needle = search.trim().toLocaleLowerCase();
  const entries = [
    ...(custom.data ?? []).map((skill) => ({
      key: skill.id,
      name: skill.name,
      description: skill.description,
      source: "custom",
      url: skill.sourceUrl,
      custom: skill,
    })),
    ...(catalog.data?.entries ?? []).map((skill) => ({
      key: skill.skillUrl,
      name: skill.name,
      description: skill.description,
      source: skill.sourceUrl,
      url: skill.skillUrl,
      custom: null,
    })),
  ].filter(
    (entry) =>
      (source === "all" || entry.source === source) &&
      `${entry.name} ${entry.description}`.toLocaleLowerCase().includes(needle),
  );
  const groupSources = ["custom", ...sources].filter(
    (key) =>
      (source === "all" || source === key) &&
      (!needle || entries.some((entry) => entry.source === key)),
  );
  const activeGroup =
    openGroup ?? (needle || source !== "all" ? groupSources[0] : null);
  const sourceLabel = (key: string) =>
    key === "custom"
      ? t("custom")
      : key === "https://github.com/anthropics/skills"
        ? "Anthropic"
        : key === "https://github.com/github/awesome-copilot"
          ? "GitHub Copilot"
          : repoName(key);
  return (
    <section className="space-y-4" aria-label={t("title")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <BookOpenIcon className="size-4" />
          {t("title")}
          <span className="text-xs font-normal text-muted-foreground">
            {entries.length}
          </span>
        </h2>
        {isLeader && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              className="bg-foreground text-background hover:bg-foreground/85"
              disabled={drafting}
              aria-expanded={drafting}
              onClick={() => {
                setDrafting(!drafting);
                setAdding(false);
              }}
            >
              <SparklesIcon className="size-4" />
              {draftText("title")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={drafting}
              aria-expanded={adding}
              onClick={() => {
                setAdding(!adding);
                setDrafting(false);
              }}
            >
              <PlusIcon className="size-4" />
              {t("add")}
            </Button>
          </div>
        )}
      </div>
      {drafting && isLeader && (
        <CustomSkillDraft
          projectId={projectId}
          onCancel={() => setDrafting(false)}
          onSaved={() => {
            setDrafting(false);
            setSource("custom");
            setSearch("");
            setLimit(6);
            setOpenGroup(null);
          }}
        />
      )}
      {adding && isLeader && (
        <AddSkill
          projectId={projectId}
          onAdded={() => {
            setAdding(false);
            setSource("custom");
            setSearch("");
            setLimit(6);
            setOpenGroup(null);
          }}
          onCancel={() => setAdding(false)}
        />
      )}
      <div className="flex flex-wrap gap-2">
        <Input
          aria-label={t("search")}
          placeholder={t("search")}
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setLimit(6);
            setOpenGroup(null);
          }}
          className="min-w-48 flex-1"
        />
        <select
          aria-label={t("source")}
          value={source}
          onChange={(event) => {
            setSource(event.target.value);
            setLimit(6);
            setOpenGroup(null);
          }}
          className="h-8 max-w-full rounded-lg border bg-background px-2 text-sm"
        >
          <option value="all">{t("allSources")}</option>
          <option value="custom">{t("custom")}</option>
          {sources.map((url) => (
            <option key={url} value={url}>
              {repoName(url)}
            </option>
          ))}
        </select>
      </div>
      {catalog.isPending && (
        <p role="status" className="text-xs text-muted-foreground">
          {t("loadingCatalog")}
        </p>
      )}
      {(catalog.isError || !!catalog.data?.failedSources.length) && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-xs text-destructive"
        >
          <span>
            {t("catalogError")}
            {catalog.data?.failedSources.map((url) => (
              <span key={url} className="ml-2">
                {repoName(url)}
              </span>
            ))}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => catalog.refetch()}
            disabled={catalog.isFetching}
          >
            {t("retry")}
          </Button>
        </div>
      )}
      {custom.isError && (
        <button
          type="button"
          onClick={() => custom.refetch()}
          className="text-xs text-destructive underline"
        >
          {t("customError")}
        </button>
      )}
      {remove.isError && (
        <p role="alert" className="text-xs text-destructive">
          {t("removeError")}
        </p>
      )}
      {!catalog.isPending && !custom.isPending && entries.length === 0 && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          {t("empty")}
        </p>
      )}
      <div className="divide-y rounded-xl border bg-card">
        {groupSources.map((key, index) => {
          const items = entries.filter((entry) => entry.source === key);
          const open = activeGroup === key;
          const panelId = `${groupId}-${index}`;
          return (
            <div key={key}>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={panelId}
                onClick={() => {
                  setOpenGroup(open ? "__closed__" : key);
                  setLimit(6);
                }}
                className="flex w-full items-center gap-3 rounded-xl p-4 text-left hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
              >
                <ChevronDownIcon
                  aria-hidden="true"
                  className={`size-4 shrink-0 text-muted-foreground ${open ? "" : "-rotate-90"}`}
                />
                <span className="min-w-0 flex-1 truncate text-sm font-semibold">
                  {sourceLabel(key)}
                </span>
                <span className="rounded-md bg-muted px-2 py-0.5 text-xs tabular-nums text-muted-foreground">
                  {items.length}
                </span>
              </button>
              {open && (
                <div id={panelId} className="space-y-3 px-4 pb-4">
                  {items.length === 0 && (
                    <p className="py-2 text-xs text-muted-foreground">
                      {t("emptyGroup")}
                    </p>
                  )}
                  <div className="grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {items.slice(0, limit).map((entry) => (
                      <article
                        key={entry.key}
                        className="min-w-0 rounded-xl border bg-card p-4"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="break-words text-sm font-semibold [overflow-wrap:anywhere]">
                            {entry.name}
                          </h3>
                          <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                            {entry.custom
                              ? t("custom")
                              : repoName(entry.source).split("/")[0]}
                          </span>
                        </div>
                        <p className="mt-2 line-clamp-2 break-words text-xs leading-relaxed text-muted-foreground">
                          {entry.description}
                        </p>
                        <details className="mt-3 text-xs">
                          <summary className="w-fit cursor-pointer rounded font-medium text-primary focus-visible:outline-2 focus-visible:outline-ring">
                            {t("details")}
                          </summary>
                          <p className="mt-3 break-words text-muted-foreground">
                            {entry.description}
                          </p>
                          {entry.custom && (
                            <>
                              <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted p-3 text-xs [overflow-wrap:anywhere]">
                                {entry.custom.markdown}
                              </pre>
                              <DownloadSkill skill={entry.custom} />
                            </>
                          )}
                          {entry.url && (
                            <a
                              href={entry.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="mt-3 inline-flex items-center gap-1 text-primary underline underline-offset-4"
                            >
                              {t("github")}
                              <ExternalLinkIcon className="size-3" />
                            </a>
                          )}
                          {entry.custom && isLeader && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="mt-2 text-destructive"
                              disabled={remove.isPending}
                              onClick={() => setRemoving(entry.custom)}
                            >
                              {t("remove")}
                            </Button>
                          )}
                        </details>
                      </article>
                    ))}
                  </div>
                  {items.length > limit && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setLimit(limit + 6)}
                    >
                      {t("more", { count: items.length - limit })}
                    </Button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={t("removeTitle", { name: removing?.name ?? "" })}
        confirmLabel={t("remove")}
        onConfirm={() => {
          if (removing) remove.mutate(removing.id);
        }}
      />
    </section>
  );
}

function DownloadSkill({ skill }: { skill: CustomSkill }) {
  const t = useTranslations("skillLibrary");
  return (
    <Button
      variant="outline"
      size="sm"
      className="mt-2"
      onClick={() => {
        const url = URL.createObjectURL(
          new Blob([skill.markdown], { type: "text/markdown;charset=utf-8" }),
        );
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = "SKILL.md";
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }}
    >
      {t("download")}
    </Button>
  );
}

function AddSkill({
  projectId,
  onAdded,
  onCancel,
}: {
  projectId: string;
  onAdded: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("skillLibrary");
  const client = useQueryClient();
  const id = useId();
  const [mode, setMode] = useState<"markdown" | "url">("markdown");
  const [markdown, setMarkdown] = useState(TEMPLATE);
  const [url, setUrl] = useState("");
  const add = useMutation({
    mutationFn: (body: RequestBody<"createCustomSkill">) =>
      api.post<CustomSkill>(`/projects/${projectId}/custom-skills`, body),
    onSuccess: async () => {
      await client.invalidateQueries({
        queryKey: ["custom-skills", projectId],
      });
      onAdded();
    },
  });
  const code = add.error instanceof ApiError ? add.error.code : "unknown";
  return (
    <form
      className="space-y-3 rounded-xl border bg-card p-4"
      onSubmit={(event) => {
        event.preventDefault();
        add.mutate(mode === "markdown" ? { markdown } : { url: url.trim() });
      }}
    >
      <div className="flex gap-2">
        {(["markdown", "url"] as const).map((item) => (
          <Button
            key={item}
            type="button"
            size="sm"
            variant={mode === item ? "secondary" : "ghost"}
            aria-pressed={mode === item}
            disabled={add.isPending}
            onClick={() => {
              setMode(item);
              add.reset();
            }}
          >
            {t(item)}
          </Button>
        ))}
      </div>
      <label htmlFor={id} className="block text-xs font-medium">
        {mode === "markdown" ? "SKILL.md" : t("githubLink")}
      </label>
      {mode === "markdown" ? (
        <textarea
          id={id}
          value={markdown}
          onChange={(event) => setMarkdown(event.target.value)}
          maxLength={65536}
          rows={9}
          spellCheck={false}
          className="w-full rounded-lg border bg-background p-3 font-mono text-xs"
          required
        />
      ) : (
        <Input
          id={id}
          type="url"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          placeholder="https://github.com/owner/repo/blob/main/skills/my-skill/SKILL.md"
          maxLength={1000}
          required
        />
      )}
      <p className="text-xs text-muted-foreground">
        {t(mode === "markdown" ? "formatHint" : "urlHint")}
      </p>
      <p className="text-xs text-muted-foreground">{t("shared")}</p>
      {add.isError && (
        <p role="alert" className="text-xs text-destructive">
          {t(
            code === "skill_exists"
              ? "duplicate"
              : code === "skill_fetch_failed"
                ? "fetchError"
                : code === "invalid_skill" || code === "validation_error"
                  ? "invalid"
                  : "saveError",
          )}
        </p>
      )}
      <div className="flex gap-2">
        <Button size="sm" type="submit" disabled={add.isPending}>
          {t(add.isPending ? "saving" : "save")}
        </Button>
        <Button
          size="sm"
          type="button"
          variant="ghost"
          onClick={onCancel}
          disabled={add.isPending}
        >
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
