"use client";

import { useQueries } from "@tanstack/react-query";
import type { ProjectPrompt, ProjectPromptPage } from "@teamlens/schema";
import { ChevronRightIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { MemberAvatar } from "./member-avatar";
import { promptKey } from "./reading-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Link } from "@/i18n/navigation";
import { api } from "@/lib/api/client";

type Member = { id: string; name: string };
const PER_MEMBER = 5;

/** Mỗi thành viên một thẻ với vài prompt mới nhất trong khoảng đang xem, để lướt nhanh ai đang làm gì. */
export function MemberPromptBoard({
  projectId,
  viewerId,
  members,
  from,
  to,
  read,
  onOpen,
  onMember,
}: {
  projectId: string;
  viewerId: string;
  members: Member[];
  from: string;
  to: string;
  read: Record<string, number>;
  onOpen: (prompt: ProjectPrompt) => void;
  onMember: (id: string) => void;
}) {
  const t = useTranslations("promptOverview");
  const format = useFormatter();
  const [now] = useState(() => new Date());
  const latest = useQueries({
    queries: members.map((member) => ({
      queryKey: ["member-latest-prompt", viewerId, projectId, member.id, from, to],
      queryFn: () =>
        api.get<ProjectPromptPage>(
          `/projects/${projectId}/prompts?${new URLSearchParams({ from, to, userId: member.id, limit: String(PER_MEMBER) })}`,
        ),
      refetchOnWindowFocus: false,
    })),
  });
  const cards = members
    .map((member, index) => ({
      member,
      pending: latest[index]?.isPending ?? true,
      prompts: (latest[index]?.data?.items ?? []) as ProjectPrompt[],
      more: Boolean(latest[index]?.data?.nextCursor),
    }))
    // Người có prompt mới nhất lên đầu; người chưa có prompt trong khoảng này xuống cuối.
    .sort(
      (a, b) =>
        (b.prompts[0] ? Date.parse(b.prompts[0].timestamp) : 0) -
        (a.prompts[0] ? Date.parse(a.prompts[0].timestamp) : 0),
    );
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {cards.map(({ member, pending, prompts, more }) => (
        <li
          key={member.id}
          className="bg-card flex min-w-0 flex-col rounded-xl border"
        >
          <button
            type="button"
            onClick={() => onMember(member.id)}
            aria-label={t("filterMember", { name: member.name })}
            className="hover:bg-muted/50 flex min-w-0 items-center gap-2 rounded-t-xl border-b px-3 py-2.5 text-left"
          >
            <MemberAvatar id={member.id} name={member.name} small />
            <span className="min-w-0 truncate text-sm font-semibold" title={member.name}>
              {member.name}
            </span>
            {prompts.some((prompt) => !read[promptKey(prompt)]) && (
              <span
                aria-label={t("unread")}
                title={t("unread")}
                className="bg-primary size-1.5 shrink-0 rounded-full"
              />
            )}
            <ChevronRightIcon className="text-muted-foreground ml-auto size-4 shrink-0" />
          </button>
          {pending ? (
            <div className="space-y-2 p-3">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-4/5" />
              <Skeleton className="h-4 w-3/5" />
            </div>
          ) : prompts.length === 0 ? (
            <p className="text-muted-foreground px-3 py-3 text-sm">—</p>
          ) : (
            <ol className="py-1">
              {prompts.map((prompt) => {
                const unread = !read[promptKey(prompt)];
                return (
                  <li key={promptKey(prompt)}>
                    <Link
                      href={`/projects/${projectId}/sessions/${prompt.sessionId}#turn-${prompt.turnSeq}`}
                      prefetch={false}
                      onClick={() => onOpen(prompt)}
                      title={prompt.text}
                      className="hover:bg-muted/50 flex min-w-0 items-baseline gap-3 px-3 py-1.5 text-sm"
                    >
                      <span
                        className={`min-w-0 flex-1 truncate ${unread ? "" : "text-muted-foreground"}`}
                      >
                        {prompt.text}
                      </span>
                      <time
                        className="text-muted-foreground shrink-0 text-xs tabular-nums"
                        dateTime={prompt.timestamp}
                      >
                        {format.relativeTime(new Date(prompt.timestamp), now)}
                      </time>
                    </Link>
                  </li>
                );
              })}
            </ol>
          )}
          {more && (
            <button
              type="button"
              onClick={() => onMember(member.id)}
              className="text-muted-foreground hover:text-foreground mt-auto border-t px-3 py-2 text-left text-xs"
            >
              {t("seeAll")}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
