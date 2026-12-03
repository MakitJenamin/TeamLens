"use client";

import { useQueries } from "@tanstack/react-query";
import type { ProjectPrompt, ProjectPromptPage } from "@teamlens/schema";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { MemberAvatar } from "./member-avatar";
import { promptKey } from "./reading-state";
import { Skeleton } from "@/components/ui/skeleton";
import { Link } from "@/i18n/navigation";
import { api } from "@/lib/api/client";

type Member = { id: string; name: string };

/** Mỗi thành viên một ô với prompt mới nhất trong khoảng đang xem, để lướt nhanh ai đang làm gì. */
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
          `/projects/${projectId}/prompts?${new URLSearchParams({ from, to, userId: member.id, limit: "1" })}`,
        ),
      refetchOnWindowFocus: false,
    })),
  });
  const cards = members
    .map((member, index) => ({
      member,
      pending: latest[index]?.isPending ?? true,
      prompt: latest[index]?.data?.items[0] as ProjectPrompt | undefined,
    }))
    // Người có prompt mới nhất lên đầu; người chưa có prompt trong khoảng này xuống cuối.
    .sort(
      (a, b) =>
        (b.prompt ? Date.parse(b.prompt.timestamp) : 0) -
        (a.prompt ? Date.parse(a.prompt.timestamp) : 0),
    );
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {cards.map(({ member, pending, prompt }) => {
        const unread = prompt ? !read[promptKey(prompt)] : false;
        return (
          <li
            key={member.id}
            className={`bg-card relative flex min-w-0 flex-col gap-2 rounded-xl border p-3 ${prompt ? "hover:bg-muted/40" : ""}`}
          >
            <div className="flex min-w-0 items-center gap-2">
              <MemberAvatar id={member.id} name={member.name} small />
              <button
                type="button"
                onClick={() => onMember(member.id)}
                aria-label={t("filterMember", { name: member.name })}
                className="relative z-10 min-w-0 truncate text-sm font-semibold hover:underline"
                title={member.name}
              >
                {member.name}
              </button>
              {unread && (
                <span
                  aria-label={t("unread")}
                  title={t("unread")}
                  className="bg-primary size-1.5 shrink-0 rounded-full"
                />
              )}
              {prompt && (
                <time
                  className="text-muted-foreground ml-auto shrink-0 text-xs"
                  dateTime={prompt.timestamp}
                  title={format.dateTime(new Date(prompt.timestamp), {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                >
                  {format.relativeTime(new Date(prompt.timestamp), now)}
                </time>
              )}
            </div>
            {pending ? (
              <Skeleton className="h-10 w-full" />
            ) : prompt ? (
              <Link
                href={`/projects/${projectId}/sessions/${prompt.sessionId}#turn-${prompt.turnSeq}`}
                prefetch={false}
                onClick={() => onOpen(prompt)}
                className={`line-clamp-2 text-sm leading-5 break-words [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-xl ${unread ? "" : "text-muted-foreground"}`}
              >
                {prompt.text}
              </Link>
            ) : (
              <p className="text-muted-foreground text-sm">—</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
